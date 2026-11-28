import { jest } from '@jest/globals';

const mockSignUp = jest.fn();
const mockSignIn = jest.fn();
const mockResetPassword = jest.fn();

jest.unstable_mockModule('../backend-core/config/config.js', () => ({
  supabase: {
    auth: {
      signUp: mockSignUp,
      signInWithPassword: mockSignIn,
      resetPasswordForEmail: mockResetPassword
    }
  }
}));

const {
  signup,
  login,
  forgotPassword
} = await import('../backend-core/authentication/authController.js');

function createResponse() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

const validSignup = {
  username: 'kartik_singh',
  email: 'Kartik@Test.com',
  password: 'StrongPassword123!',
  confirmPassword: 'StrongPassword123!'
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Auth controller validation', () => {
  test('rejects signup when password confirmation does not match', async () => {
    const req = {
      body: { ...validSignup, confirmPassword: 'DifferentPassword123!' }
    };
    const res = createResponse();

    await signup(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  test('rejects weak signup password before calling Supabase', async () => {
    const req = {
      body: { ...validSignup, password: 'weak', confirmPassword: 'weak' }
    };
    const res = createResponse();

    await signup(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  test('normalizes signup email and preserves username metadata', async () => {
    mockSignUp.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null
    });

    const req = { body: validSignup };
    const res = createResponse();

    await signup(req, res);

    expect(mockSignUp).toHaveBeenCalledWith({
      email: 'kartik@test.com',
      password: validSignup.password,
      options: { data: { username: 'kartik_singh' } }
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      user: { id: 'user-1' }
    }));
  });

  test('returns 503 when signup service throws', async () => {
    mockSignUp.mockRejectedValue(new Error('Network failure'));

    const req = { body: validSignup };
    const res = createResponse();

    await signup(req, res);

    expect(res.status).toHaveBeenCalledWith(503);
  });

  test('valid login returns Supabase session and user', async () => {
    const session = { access_token: 'test-access-token' };
    const user = { id: 'user-1' };

    mockSignIn.mockResolvedValue({
      data: { session, user },
      error: null
    });

    const req = {
      body: { email: 'Kartik@Test.com', password: 'login-password' }
    };
    const res = createResponse();

    await login(req, res);

    expect(mockSignIn).toHaveBeenCalledWith({
      email: 'kartik@test.com',
      password: 'login-password'
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      session,
      user
    }));
  });

  test('rejects login with invalid email before calling Supabase', async () => {
    const req = {
      body: { email: 'invalid-email', password: 'password123' }
    };
    const res = createResponse();

    await login(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  test('valid forgot-password request calls Supabase', async () => {
    mockResetPassword.mockResolvedValue({ error: null });

    const req = { body: { email: 'Kartik@Test.com' } };
    const res = createResponse();

    await forgotPassword(req, res);

    expect(mockResetPassword).toHaveBeenCalledWith('kartik@test.com');
    expect(res.status).toHaveBeenCalledWith(200);
  });

  test('rejects invalid forgot-password email', async () => {
    const req = { body: { email: 'invalid-email' } };
    const res = createResponse();

    await forgotPassword(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockResetPassword).not.toHaveBeenCalled();
  });
});
