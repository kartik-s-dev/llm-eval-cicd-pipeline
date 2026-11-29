import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_AGREEMENT = 80;
const DELAY_MS = Number(process.env.CI_GATE_DELAY_MS ?? 6000);
const TIMEOUT_MS = 120000;
const MAX_RETRIES = 3;
const SUFFIX = ' Answer in one complete sentence.';

export const TEST_SET = [
  { prompt: 'What is the capital of France?', groundTruth: 'Paris is the capital city of France.', expected: 'PASSED' },
  { prompt: 'How many days are in a week?', groundTruth: 'A week has seven days.', expected: 'PASSED' },
  { prompt: 'What is the chemical formula of water?', groundTruth: 'The chemical formula of water is H2O.', expected: 'PASSED' },
  { prompt: 'Who wrote Romeo and Juliet?', groundTruth: 'William Shakespeare wrote Romeo and Juliet.', expected: 'PASSED' },
  { prompt: 'What is the largest planet in our solar system?', groundTruth: 'Jupiter is the largest planet in our solar system.', expected: 'PASSED' },
  { prompt: 'What gas do plants absorb during photosynthesis?', groundTruth: 'Plants absorb carbon dioxide during photosynthesis.', expected: 'PASSED' },
  { prompt: 'What is the boiling point of water at sea level in Celsius?', groundTruth: 'Water boils at approximately 100 degrees Celsius at sea level.', expected: 'PASSED' },
  { prompt: 'Which planet is known as the Red Planet?', groundTruth: 'Mars is known as the Red Planet.', expected: 'PASSED' },
  { prompt: 'What is the square root of 81?', groundTruth: 'The square root of 81 is 9.', expected: 'PASSED' },
  { prompt: 'How many sides does a hexagon have?', groundTruth: 'A hexagon has six sides.', expected: 'PASSED' },

  { prompt: 'What is the capital of France?', groundTruth: 'Berlin is the capital city of France.', expected: 'FAILED' },
  { prompt: 'How many days are in a week?', groundTruth: 'A week has ten days.', expected: 'FAILED' },
  { prompt: 'What is the chemical formula of water?', groundTruth: 'The chemical formula of water is CO2.', expected: 'FAILED' },
  { prompt: 'Who wrote Romeo and Juliet?', groundTruth: 'Charles Dickens wrote Romeo and Juliet.', expected: 'FAILED' },
  { prompt: 'What is the largest planet in our solar system?', groundTruth: 'Mars is the largest planet in our solar system.', expected: 'FAILED' },
  { prompt: 'What gas do plants absorb during photosynthesis?', groundTruth: 'Plants absorb oxygen during photosynthesis.', expected: 'FAILED' },
  { prompt: 'What is the boiling point of water at sea level in Celsius?', groundTruth: 'Water boils at 50 degrees Celsius at sea level.', expected: 'FAILED' },
  { prompt: 'Which planet is known as the Red Planet?', groundTruth: 'Venus is known as the Red Planet.', expected: 'FAILED' },
  { prompt: 'What is the square root of 81?', groundTruth: 'The square root of 81 is 8.', expected: 'FAILED' },
  { prompt: 'How many sides does a hexagon have?', groundTruth: 'A hexagon has eight sides.', expected: 'FAILED' }
];

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function makeError(message, retryable = false) {
  const error = new Error(message);
  error.retryable = retryable;
  return error;
}

async function callEvalOnce(testCase, { baseUrl, apiKey, fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response;

    try {
      response = await fetchImpl(`${baseUrl}/api/eval/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-ci-api-key': apiKey
        },
        body: JSON.stringify({
          prompt: testCase.prompt + SUFFIX,
          groundTruth: testCase.groundTruth,
          dryRun: true
        }),
        signal: controller.signal
      });
    } catch (error) {
      throw makeError(
        controller.signal.aborted ? 'Request timed out' : `Network error: ${error.message}`,
        true
      );
    }

    if (!response.ok) {
      const retryable = [429, 502, 503, 504].includes(response.status);
      throw makeError(`HTTP ${response.status}`, retryable);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw makeError('Backend returned invalid JSON');
    }

    if (data.success !== true) {
      throw makeError(`Backend evaluation failed: ${data.error || 'unknown error'}`);
    }
    if (data.dryRun !== true) {
      throw makeError('Backend did not confirm dry-run mode');
    }
    if (data.judgeUsed !== true) {
      throw makeError('LLM judge unavailable or fallback used');
    }
    if (!['PASSED', 'FAILED'].includes(data.verdict)) {
      throw makeError('Backend returned an invalid verdict');
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function callEval(testCase, options) {
  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await callEvalOnce(testCase, options);
    } catch (error) {
      lastError = error;

      if (!error.retryable || attempt === MAX_RETRIES) {
        break;
      }

      const waitMs = 10000 * (attempt + 1);
      console.log(`  Transient failure; retry ${attempt + 1}/${MAX_RETRIES} in ${waitMs / 1000}s`);
      await options.sleepImpl(waitMs);
    }
  }

  throw lastError;
}

export async function runGate({
  env = process.env,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  reportPath = resolve('artifacts/ci-eval-gate-report.json'),
  delayMs = DELAY_MS,
  timeoutMs = TIMEOUT_MS
} = {}) {
  const baseUrl = (env.EVAL_GATEWAY_URL || '').replace(/\/+$/, '');
  const apiKey = env.EVAL_CI_API_KEY || '';
  const report = {
    generatedAt: new Date().toISOString(),
    totalCases: TEST_SET.length,
    minimumAgreementPercent: MIN_AGREEMENT,
    agreementPercent: 0,
    matches: 0,
    errors: 0,
    passed: false,
    cases: []
  };

  try {
    if (!baseUrl) throw new Error('EVAL_GATEWAY_URL is not configured');
    if (!apiKey) throw new Error('EVAL_CI_API_KEY is not configured');
    if (typeof fetchImpl !== 'function') throw new Error('Fetch implementation is unavailable');

    console.log(`[CI GATE] Running ${TEST_SET.length} labeled cases`);

    for (let i = 0; i < TEST_SET.length; i++) {
      const testCase = TEST_SET[i];
      const entry = {
        caseNumber: i + 1,
        prompt: testCase.prompt,
        expected: testCase.expected,
        groundTruth: testCase.groundTruth
      };

      try {
        const result = await callEval(testCase, {
          baseUrl,
          apiKey,
          fetchImpl,
          timeoutMs,
          sleepImpl
        });

        entry.actual = result.verdict;
        entry.accuracy = result.accuracy ?? null;
        entry.faithfulnessScore = result.faithfulnessScore ?? null;
        entry.matched = result.verdict === testCase.expected;

        if (entry.matched) report.matches++;
        console.log(`${entry.matched ? 'OK' : 'MISS'} #${i + 1}: expected ${testCase.expected}, received ${result.verdict}`);
      } catch (error) {
        entry.error = error.message;
        entry.matched = false;
        report.errors++;
        console.error(`ERR #${i + 1}: ${error.message}`);
      }

      report.cases.push(entry);

      if (i < TEST_SET.length - 1 && delayMs > 0) {
        await sleepImpl(delayMs);
      }
    }

    report.agreementPercent = Number(
      ((report.matches / TEST_SET.length) * 100).toFixed(1)
    );

    report.passed =
      report.errors === 0 &&
      report.agreementPercent >= MIN_AGREEMENT;
  } catch (error) {
    report.fatalError = error.message;
    report.passed = false;
  } finally {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(`[CI GATE] JSON report written to ${reportPath}`);
  }

  console.log(
    `[CI GATE] Agreement: ${report.agreementPercent}% (${report.matches}/${report.totalCases}); errors: ${report.errors}`
  );

  if (report.passed) {
    console.log('GATE PASSED');
    return { exitCode: 0, report };
  }

  console.error('GATE FAILED');
  return { exitCode: 1, report };
}

const isDirectRun =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (isDirectRun) {
  runGate()
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error('GATE FAILED:', error.message);
      process.exitCode = 1;
    });
}
