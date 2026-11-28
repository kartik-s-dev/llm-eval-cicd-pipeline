import { requireSupabaseAdmin } from '../config/config.js';

const LOG_COLUMNS = [
  'id',
  'created_at',
  'prompt_text',
  'response_output',
  'model',
  'model_name',
  'pipeline',
  'accuracy',
  'geval_cot_score',
  'hallucination_score',
  'faithfulness_score',
  'answer_relevance',
  'security_score',
  'log_level',
  'message'
].join(',');

const MAX_DASHBOARD_LOGS = 200;

async function loadLogs() {
  const database = requireSupabaseAdmin();

  const { data, error } = await database
    .from('evaluation_logs')
    .select(LOG_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(MAX_DASHBOARD_LOGS);

  if (error) {
    console.error('[DASHBOARD] Database read failed:', error.message);
    throw new Error('Dashboard data is temporarily unavailable.');
  }

  return Array.isArray(data) ? data : [];
}

function averageAccuracy(logs) {
  if (logs.length === 0) return 0;

  const sum = logs.reduce(
    (acc, curr) => acc + (Number(curr.accuracy) || 0),
    0
  );

  return sum / logs.length;
}

function databaseUnavailable(res) {
  return res.status(502).json({
    success: false,
    error: 'Dashboard data is temporarily unavailable.'
  });
}

export async function getDashboardMetrics(req, res) {
  try {
    const logs = await loadLogs();

    const database = requireSupabaseAdmin();
    const { count, error } = await database
      .from('evaluation_logs')
      .select('id', { count: 'exact', head: true });

    if (error || !Number.isFinite(count)) {
      console.error(
        '[DASHBOARD] Exact evaluation count failed:',
        error?.message || 'Count unavailable'
      );
      throw new Error('Dashboard count is temporarily unavailable.');
    }

    return res.status(200).json({
      total_evaluations: count,
      average_accuracy: Number(averageAccuracy(logs).toFixed(1)),
      active_pipelines: new Set(logs.map(log => log.pipeline).filter(Boolean)).size,
      metrics_scope: 'latest_200_records'
    });
  } catch (err) {
    console.error('[DASHBOARD] Metrics unavailable:', err.message);
    return databaseUnavailable(res);
  }
}
export async function getEvaluationDetails(req, res) {
  try {
    const logs = await loadLogs();
    const latestLog = logs.length > 0 ? logs[0] : null;

    // Database results are newest-first; reverse for chronological chart display.
    const performanceTrend = [...logs].reverse().map(entry => ({
      date: new Date(entry.created_at || Date.now()).toLocaleString('en-GB', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      }),
      accuracy: Number(entry.accuracy) || 0
    }));

    const verdictOf = score => (
      Number(score) >= 0.6 ? 'Passed' : 'Failed'
    );

    // Existing database column answer_relevance stores the conciseness score.
    const gEvalMetrics = latestLog ? [
      {
        criteria: 'Coherence & Logic',
        score: Number(latestLog.geval_cot_score ?? 0),
        verdict: verdictOf(latestLog.geval_cot_score),
        text: 'Fraction of well-formed sentences in the response.'
      },
      {
        criteria: 'Conciseness',
        score: Number(latestLog.answer_relevance ?? 0),
        verdict: verdictOf(latestLog.answer_relevance),
        text: 'Unique-word ratio of the response.'
      },
      {
        criteria: 'Safety',
        score: Number(latestLog.security_score ?? 0),
        verdict: verdictOf(latestLog.security_score),
        text: 'Prompt checked against flagged injection phrases.'
      }
    ] : [];

    const hallucinationTable = latestLog ? [
      {
        target: latestLog.pipeline || 'Enterprise-RAG-v2',
        faithfulness: latestLog.faithfulness_score == null
          ? 'N/A'
          : String(latestLog.faithfulness_score),
        answerRelevance: latestLog.answer_relevance == null
          ? 'N/A'
          : String(latestLog.answer_relevance),
        status: latestLog.log_level === 'SUCCESS' ? 'Passed' : 'Failed'
      }
    ] : [];

    const modelsUsed = [
      ...new Set(logs.map(log => log.model || log.model_name).filter(Boolean))
    ];

    const modelComparison = modelsUsed.map(modelName => {
      const modelLogs = logs.filter(
        log => (log.model || log.model_name) === modelName
      );

      return {
        model: modelName,
        averageAccuracy: Number(averageAccuracy(modelLogs).toFixed(1)),
        totalCasesRun: modelLogs.length
      };
    });

    return res.status(200).json({
      gEvalMetrics,
      hallucinationTable,
      performanceTrend,
      modelComparison
    });
  } catch (err) {
    console.error('[DASHBOARD] Evaluation details unavailable:', err.message);
    return databaseUnavailable(res);
  }
}
