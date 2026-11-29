import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Creates middleware supporting Supabase user tokens and an optional CI API key.
 * The Supabase verifier is injected for isolated testing.
 */
export function createAuthMiddleware(getUser, options = {}) {
  const configuredCiApiKey =
    typeof options.ciApiKey === 'string' ? options.ciApiKey : '';

  function matchesCiApiKey(candidate) {
    if (!configuredCiApiKey || typeof candidate !== 'string' || !candidate) {
      return false;
    }

    const expectedHash = createHash('sha256')
      .update(configuredCiApiKey, 'utf8')
      .digest();

    const candidateHash = createHash('sha256')
      .update(candidate, 'utf8')
      .digest();

    return timingSafeEqual(expectedHash, candidateHash);
  }

  return async function requireAuth(req, res, next) {
    const ciApiKey = req.headers?.['x-ci-api-key'];

    if (ciApiKey !== undefined) {
      if (!matchesCiApiKey(ciApiKey)) {
        return res.status(401).json({
          success: false,
          error: 'Invalid CI API key.'
        });
      }

      req.authType = 'ci';
      return next();
    }

    const authorization = req.headers?.authorization || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Provide a valid Bearer token.'
      });
    }

    const accessToken = match[1].trim();

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Provide a valid Bearer token.'
      });
    }

    try {
      const { data, error } = await getUser(accessToken);

      if (error || !data?.user) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired access token.'
        });
      }

      req.user = data.user;
      req.authType = 'supabase';
      return next();
    } catch (err) {
      return res.status(503).json({
        success: false,
        error: 'Authentication service is temporarily unavailable.'
      });
    }
  };
}
