import { jest } from '@jest/globals';

const mockExecuteInference = jest.fn();
const mockJudgeFaithfulness = jest.fn();
const mockCalculateMetrics = jest.fn();
const mockRequireAdmin = jest.fn();

jest.unstable_mockModule('../backend-core/config/config.js', () => ({
  requireSupabaseAdmin: mockRequireAdmin
}));

jest.unstable_mockModule('../backend-core/utils/evalEngine.js', () => ({
  executeInference: mockExecuteInference,
  judgeFaithfulness: mockJudgeFaithfulness,
  calculateEvaluationMetrics: mockCalculateMetrics
}));

const { runSuiteOrchestrator } = await import(
  '../backend-core/authentication/evalController.js'
);

function createResponse() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function createDatabase(insertResult = { error: null }) {
  const insert = jest.fn().mockReturnValue({
    then: undefined
  });

  const insertChain = {
    insert: jest.fn().mockReturnThis()
  };

  insertChain.insert.mockImplementation(() => insertChain);
  insertChain.then = undefined;

  const table = {
    insert: jest.fn().mockResolvedValue(insertResult)
  };

  const database = {
    from: jest.fn().mockReturnValue(table)
  };

  return { database, table };
}

const metrics = {
  accuracy: 0.9,
  gEvalCoTScore: 0.8,
  hallucinationScore: 0.1,
  faithfulnessScore: 0.85,
  answerRelevanceScore: 0.75,
  securityScore: 1,
  verdict: 'PASSED'
};

function configureInference() {
  mockExecuteInference.mockResolvedValue({
    provider: 'Google Gemini',
    output: 'A valid generated response'
  });
  mockJudgeFaithfulness.mockResolvedValue({ score: 0.85 });
  mockCalculateMetrics.mockReturnValue(metrics);
}

describe('Evaluation controller database handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    configureInference();
  });

  test('rejects an unsupported model with HTTP 400 without database access', async () => {
    mockExecuteInference.mockResolvedValue({
      provider: 'Unsupported',
      output: ''
    });

    const req = {
      body: {
        prompt: 'Test prompt',
        modelConfig: { model: 'banana' }
      }
    };

    const res = createResponse();

    await runSuiteOrchestrator(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockRequireAdmin).not.toHaveBeenCalled();
  });

  test('saves a successful evaluation using the privileged database client', async () => {
    const { database, table } = createDatabase();
    mockRequireAdmin.mockReturnValue(database);

    const req = {
      body: {
        prompt: 'Test prompt',
        modelConfig: { model: 'gemini-3.1-flash-lite' },
        groundTruth: 'Expected answer',
        pipeline: 'Test pipeline'
      }
    };

    const res = createResponse();

    await runSuiteOrchestrator(req, res);

    expect(mockRequireAdmin).toHaveBeenCalledTimes(1);
    expect(database.from).toHaveBeenCalledWith('evaluation_logs');
    expect(table.insert).toHaveBeenCalledTimes(1);

    const payload = table.insert.mock.calls[0][0][0];
    expect(payload).toEqual(expect.objectContaining({
      prompt_text: 'Test prompt',
      pipeline: 'Test pipeline',
      model: 'gemini-3.1-flash-lite',
      accuracy: 0.9
    }));

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true })
    );
  });

  test('returns HTTP 502 when database insert fails', async () => {
    const { database } = createDatabase({
      error: { message: 'Database unavailable' }
    });
    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await runSuiteOrchestrator({
      body: { prompt: 'Test prompt' }
    }, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });

  test('returns HTTP 502 when database insert throws an exception', async () => {
    const table = {
      insert: jest.fn().mockRejectedValue(new Error('Connection lost'))
    };

    const database = {
      from: jest.fn().mockReturnValue(table)
    };

    mockRequireAdmin.mockReturnValue(database);

    const res = createResponse();

    await runSuiteOrchestrator({
      body: { prompt: 'Test prompt' }
    }, res);

    expect(database.from).toHaveBeenCalledWith('evaluation_logs');
    expect(table.insert).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
  test('returns HTTP 502 when privileged database client is unavailable', async () => {
    mockRequireAdmin.mockImplementation(() => {
      throw new Error('Admin client missing');
    });

    const res = createResponse();

    await runSuiteOrchestrator({
      body: { prompt: 'Test prompt' }
    }, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });

  test('dry run returns results without accessing the database', async () => {
    const res = createResponse();

    await runSuiteOrchestrator({
      body: {
        prompt: 'Test prompt',
        dryRun: true
      }
    }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        dryRun: true
      })
    );
    expect(mockRequireAdmin).not.toHaveBeenCalled();
  });
});
