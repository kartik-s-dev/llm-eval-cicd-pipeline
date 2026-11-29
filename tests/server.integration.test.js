import { jest } from '@jest/globals';

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.EVAL_CI_API_KEY = 'test-ci-secret';

const mockRunSuite = jest.fn(async (req, res) => {
  return res.status(200).json({
    success: true,
    authType: req.authType
  });
});

const mockDashboard = jest.fn((req, res) => {
  return res.status(200).json({ success: true });
});

const mockGetUser = jest.fn(async () => ({
  data: { user: { id: 'test-user' } },
  error: null
}));

const mockSignup = jest.fn((req, res) => {
  return res.status(200).json({ success: true, mocked: true });
});

jest.unstable_mockModule('../backend-core/authentication/authController.js', () => ({
  signup: mockSignup,
  login: jest.fn(),
  forgotPassword: jest.fn()
}));

jest.unstable_mockModule('../backend-core/authentication/evalController.js', () => ({
  runSuiteOrchestrator: mockRunSuite
}));

jest.unstable_mockModule('../backend-core/dashboard/dashboardController.js', () => ({
  getDashboardMetrics: mockDashboard,
  getEvaluationDetails: mockDashboard
}));

jest.unstable_mockModule('../backend-core/config/config.js', () => ({
  supabase: {
    auth: {
      getUser: mockGetUser
    }
  }
}));

const { app } = await import('../backend-core/server.js');

let server;
let baseUrl;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
});

beforeEach(() => {
  mockRunSuite.mockClear();
  mockDashboard.mockClear();
  mockGetUser.mockClear();
});

describe('Express HTTP authentication integration', () => {
  test('rejects evaluation request without credentials', async () => {
    const response = await fetch(`${baseUrl}/api/eval/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'test' })
    });

    expect(response.status).toBe(401);
    expect(mockRunSuite).not.toHaveBeenCalled();
  });

  test('rejects evaluation request with an invalid CI key', async () => {
    const response = await fetch(`${baseUrl}/api/eval/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-ci-api-key': 'wrong-secret'
      },
      body: JSON.stringify({ prompt: 'test' })
    });

    expect(response.status).toBe(401);
    expect(mockRunSuite).not.toHaveBeenCalled();
  });

  test('accepts a valid CI key and reaches the evaluation controller', async () => {
    const response = await fetch(`${baseUrl}/api/eval/run`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-ci-api-key': 'test-ci-secret'
      },
      body: JSON.stringify({ prompt: 'test' })
    });

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toEqual({
      success: true,
      authType: 'ci'
    });
    expect(mockRunSuite).toHaveBeenCalledTimes(1);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  test('does not allow CI key to access protected dashboard', async () => {
    const response = await fetch(`${baseUrl}/api/dashboard/metrics`, {
      headers: { 'x-ci-api-key': 'test-ci-secret' }
    });

    expect(response.status).toBe(401);
    expect(mockDashboard).not.toHaveBeenCalled();
  });

  test('allows a valid Supabase bearer token on protected dashboard', async () => {
    const response = await fetch(`${baseUrl}/api/dashboard/metrics`, {
      headers: { Authorization: 'Bearer test-user-token' }
    });

    expect(response.status).toBe(200);
    expect(mockGetUser).toHaveBeenCalledWith('test-user-token');
    expect(mockDashboard).toHaveBeenCalledTimes(1);
  });

  test('keeps the public system status endpoint accessible', async () => {
    const response = await fetch(`${baseUrl}/api/v1/system/status`);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.gateway).toBe('ONLINE');
  });
  test('limits signup requests after five attempts from the same IP', async () => {
    const sendSignup = () => fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });

    const responses = [];
    for (let i = 0; i < 6; i++) {
      responses.push(await sendSignup());
    }

    expect(responses.slice(0, 5).every(response => response.status === 200)).toBe(true);
    expect(responses[5].status).toBe(429);
    expect(mockRunSuite).not.toHaveBeenCalled();
  });

});
