import { jest } from '@jest/globals';
import { createAuthMiddleware } from '../backend-core/authentication/authMiddleware.js';

describe('Supabase access-token authentication middleware', () => {
  function createResponse() {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  }

  test('rejects requests without an Authorization header', async () => {
    const getUser = jest.fn();
    const middleware = createAuthMiddleware(getUser);
    const req = { headers: {} };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(getUser).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects invalid or expired tokens', async () => {
    const getUser = jest.fn().mockResolvedValue({
      data: { user: null },
      error: { message: 'Invalid token' }
    });
    const middleware = createAuthMiddleware(getUser);
    const req = { headers: { authorization: 'Bearer invalid-token' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(getUser).toHaveBeenCalledWith('invalid-token');
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  test('accepts a valid token and attaches the verified user', async () => {
    const user = { id: 'user-123', email: 'test@example.com' };
    const getUser = jest.fn().mockResolvedValue({
      data: { user },
      error: null
    });
    const middleware = createAuthMiddleware(getUser);
    const req = { headers: { authorization: 'Bearer valid-token' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(getUser).toHaveBeenCalledWith('valid-token');
    expect(req.user).toEqual(user);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test('returns 503 if the authentication service throws', async () => {
    const getUser = jest.fn().mockRejectedValue(new Error('Network failure'));
    const middleware = createAuthMiddleware(getUser);
    const req = { headers: { authorization: 'Bearer valid-token' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'Authentication service is temporarily unavailable.'
    });
    expect(next).not.toHaveBeenCalled();
  });
});



describe('CI API key authentication', () => {
  function createResponse() {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  }

  test('accepts a valid CI API key without calling Supabase', async () => {
    const getUser = jest.fn();
    const middleware = createAuthMiddleware(getUser, {
      ciApiKey: 'test-ci-secret'
    });
    const req = { headers: { 'x-ci-api-key': 'test-ci-secret' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(getUser).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
  });

  test('rejects an invalid CI API key', async () => {
    const getUser = jest.fn();
    const middleware = createAuthMiddleware(getUser, {
      ciApiKey: 'test-ci-secret'
    });
    const req = { headers: { 'x-ci-api-key': 'wrong-secret' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(getUser).not.toHaveBeenCalled();
  });

  test('does not accept a CI key when CI authentication is unconfigured', async () => {
    const getUser = jest.fn();
    const middleware = createAuthMiddleware(getUser, {
      ciApiKey: ''
    });
    const req = { headers: { 'x-ci-api-key': 'test-ci-secret' } };
    const res = createResponse();
    const next = jest.fn();

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});
