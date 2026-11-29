import { jest } from '@jest/globals';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callEval, runGate, TEST_SET } from '../scripts/ci-eval-gate.js';

const makeResponse = (status, data) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data
});

describe('CI evaluation gate', () => {
  test('contains 20 balanced labeled cases', () => {
    expect(TEST_SET).toHaveLength(20);
    expect(TEST_SET.filter((item) => item.expected === 'PASSED')).toHaveLength(10);
    expect(TEST_SET.filter((item) => item.expected === 'FAILED')).toHaveLength(10);
  });

  test('sends the CI API key and dry-run payload', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      makeResponse(200, {
        success: true,
        dryRun: true,
        judgeUsed: true,
        verdict: 'PASSED'
      })
    );

    await callEval(TEST_SET[0], {
      baseUrl: 'https://example.test',
      apiKey: 'test-secret',
      fetchImpl,
      sleepImpl: jest.fn(),
      timeoutMs: 1000
    });

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://example.test/api/eval/run');
    expect(options.headers['x-ci-api-key']).toBe('test-secret');
    expect(JSON.parse(options.body).dryRun).toBe(true);
  });

  test('does not retry permanent HTTP 401 errors', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      makeResponse(401, { error: 'Unauthorized' })
    );

    await expect(
      callEval(TEST_SET[0], {
        baseUrl: 'https://example.test',
        apiKey: 'test-secret',
        fetchImpl,
        sleepImpl: jest.fn(),
        timeoutMs: 1000
      })
    ).rejects.toThrow('HTTP 401');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('retries a transient HTTP 503 and succeeds', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(makeResponse(503, {}))
      .mockResolvedValueOnce(makeResponse(200, {
        success: true,
        dryRun: true,
        judgeUsed: true,
        verdict: 'PASSED'
      }));

    const sleepImpl = jest.fn().mockResolvedValue(undefined);

    const result = await callEval(TEST_SET[0], {
      baseUrl: 'https://example.test',
      apiKey: 'test-secret',
      fetchImpl,
      sleepImpl,
      timeoutMs: 1000
    });

    expect(result.verdict).toBe('PASSED');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleepImpl).toHaveBeenCalledTimes(1);
  });

  test('fails closed when the judge is unavailable', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(
      makeResponse(200, {
        success: true,
        dryRun: true,
        judgeUsed: false,
        verdict: 'PASSED'
      })
    );

    await expect(
      callEval(TEST_SET[0], {
        baseUrl: 'https://example.test',
        apiKey: 'test-secret',
        fetchImpl,
        sleepImpl: jest.fn(),
        timeoutMs: 1000
      })
    ).rejects.toThrow('LLM judge unavailable');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('writes a passing JSON report when all mocked cases match', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ci-eval-gate-'));
    const reportPath = join(directory, 'report.json');
    let callNumber = 0;

    const fetchImpl = jest.fn().mockImplementation(async () => {
      const expected = TEST_SET[callNumber++].expected;
      return makeResponse(200, {
        success: true,
        dryRun: true,
        judgeUsed: true,
        verdict: expected,
        accuracy: 1,
        faithfulnessScore: 1
      });
    });

    try {
      const result = await runGate({
        env: {
          EVAL_GATEWAY_URL: 'https://example.test',
          EVAL_CI_API_KEY: 'test-secret'
        },
        fetchImpl,
        sleepImpl: jest.fn().mockResolvedValue(undefined),
        reportPath,
        delayMs: 0,
        timeoutMs: 1000
      });

      const savedReport = JSON.parse(await readFile(reportPath, 'utf8'));

      expect(result.exitCode).toBe(0);
      expect(savedReport.passed).toBe(true);
      expect(savedReport.totalCases).toBe(20);
      expect(savedReport.agreementPercent).toBe(100);
      expect(savedReport.errors).toBe(0);
      expect(fetchImpl).toHaveBeenCalledTimes(20);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test('fails without making requests when credentials are missing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ci-eval-gate-'));
    const reportPath = join(directory, 'report.json');
    const fetchImpl = jest.fn();

    try {
      const result = await runGate({
        env: {},
        fetchImpl,
        reportPath,
        delayMs: 0
      });

      expect(result.exitCode).toBe(1);
      expect(result.report.fatalError).toContain('EVAL_GATEWAY_URL');
      expect(fetchImpl).not.toHaveBeenCalled();

      const savedReport = JSON.parse(await readFile(reportPath, 'utf8'));
      expect(savedReport.passed).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
