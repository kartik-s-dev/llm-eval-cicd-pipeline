import { jest } from '@jest/globals';

const mockRequireAdmin = jest.fn();

jest.unstable_mockModule('../backend-core/config/config.js', () => ({
  requireSupabaseAdmin: mockRequireAdmin
}));

const {
  getDashboardMetrics,
  getEvaluationDetails
} = await import('../backend-core/dashboard/dashboardController.js');

function createResponse() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function createDatabase(data = [], error = null, count = data.length, countError = null) {
  const query = {
    select: jest.fn(),
    order: jest.fn(),
    limit: jest.fn()
  };

  query.select.mockImplementation((columns, options) => {
    if (options?.count === 'exact' && options?.head === true) {
      return Promise.resolve({ count, error: countError, data: null });
    }
    return query;
  });

  query.order.mockReturnValue(query);
  query.limit.mockResolvedValue({ data, error });

  const database = {
    from: jest.fn().mockReturnValue(query)
  };

  return { database, query };
}

const sampleLogs = [
  {
    id: 2,
    created_at: '2026-11-27T12:00:00.000Z',
    prompt_text: 'Latest prompt',
    response_output: 'Latest response',
    model: 'gemini-3.1-flash-lite',
    model_name: 'gemini-3.1-flash-lite',
    pipeline: 'Pipeline B',
    accuracy: 0.9,
    geval_cot_score: 0.8,
    hallucination_score: 0.1,
    faithfulness_score: 0.85,
    answer_relevance: 0.75,
    security_score: 1,
    log_level: 'SUCCESS',
    message: 'Latest run'
  },
  {
    id: 1,
    created_at: '2026-11-26T12:00:00.000Z',
    prompt_text: 'Older prompt',
    response_output: 'Older response',
    model: 'gemini-3.1-flash-lite',
    model_name: 'gemini-3.1-flash-lite',
    pipeline: 'Pipeline A',
    accuracy: 0.7,
    geval_cot_score: 0.7,
    hallucination_score: 0.2,
    faithfulness_score: 0.7,
    answer_relevance: 0.7,
    security_score: 0.9,
    log_level: 'SUCCESS',
    message: 'Older run'
  }
];

describe('Dashboard controller database handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('queries explicit columns newest-first with a 200-row limit', async () => {
    const { database, query } = createDatabase(sampleLogs);
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(database.from).toHaveBeenCalledWith('evaluation_logs');
    expect(query.select).toHaveBeenCalledWith(
      expect.not.stringContaining('*')
    );
    expect(query.select).toHaveBeenCalledWith(
      expect.stringContaining('created_at')
    );
    expect(query.order).toHaveBeenCalledWith(
      'created_at',
      { ascending: false }
    );
    expect(query.limit).toHaveBeenCalledWith(200);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  test('returns dashboard metrics from database records', async () => {
    const { database } = createDatabase(sampleLogs);
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(res.json).toHaveBeenCalledWith({
      total_evaluations: 2,
      average_accuracy: 0.8,
      active_pipelines: 2,
      metrics_scope: 'latest_200_records'
    });
  });

  test('returns exact database count even when only the latest 200 logs are loaded', async () => {
    const { database, query } = createDatabase(sampleLogs, null, 250);
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(query.select).toHaveBeenCalledWith(
      'id',
      { count: 'exact', head: true }
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      total_evaluations: 250,
      average_accuracy: 0.8,
      active_pipelines: 2,
      metrics_scope: 'latest_200_records'
    });
  });

  test('returns HTTP 502 when exact database count fails', async () => {
    const { database } = createDatabase(
      sampleLogs,
      null,
      null,
      { message: 'Count query failed' }
    );
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
  test('returns HTTP 502 when database read fails', async () => {
    const { database } = createDatabase([], {
      message: 'Database unavailable'
    });
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });

  test('returns HTTP 502 when privileged database client is missing', async () => {
    mockRequireAdmin.mockImplementation(() => {
      throw new Error('Admin client missing');
    });

    const res = createResponse();

    await getDashboardMetrics({}, res);

    expect(res.status).toHaveBeenCalledWith(502);
  });

  test('uses the newest record for latest evaluation details', async () => {
    const { database } = createDatabase(sampleLogs);
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getEvaluationDetails({}, res);

    expect(res.status).toHaveBeenCalledWith(200);

    const response = res.json.mock.calls[0][0];

    expect(response.gEvalMetrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          criteria: 'Coherence & Logic',
          score: 0.8
        })
      ])
    );

    expect(response.hallucinationTable[0].target).toBe('Pipeline B');

    expect(response.performanceTrend).toHaveLength(2);
    expect(response.modelComparison[0].totalCasesRun).toBe(2);
  });

  test('returns HTTP 502 for evaluation details when database read fails', async () => {
    const { database } = createDatabase([], {
      message: 'Database unavailable'
    });
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await getEvaluationDetails({}, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
});
