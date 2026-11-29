import { supabase } from '../config/config.js';
import {
  validateSignUpData,
  validateLoginInput
} from '../utils/authValidation.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getAuthErrorResponse(error) {
  const status = Number(error?.status);

  if (status === 429) {
    return {
      status: 429,
      message: 'Too many authentication attempts. Please try again later.'
    };
  }

  if (status >= 400 && status < 500) {
    return {
      status,
      message: error.message || 'Authentication request was rejected.'
    };
  }

  return {
    status: 503,
    message: 'Authentication service is temporarily unavailable.'
  };
}

// Signup Controller
export async function signup(req, res) {
  const {
    username,
    email,
    password,
    confirmPassword
  } = req.body || {};

  const normalizedUsername =
    typeof username === 'string' ? username.trim() : '';

  const normalizedEmail =
    typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (typeof confirmPassword !== 'string' || password !== confirmPassword) {
    return res.status(400).json({
      success: false,
      error: 'Passwords do not match.'
    });
  }

  const validation = validateSignUpData(
    normalizedUsername,
    normalizedEmail,
    password,
    confirmPassword
  );

  if (!validation.isValid) {
    return res.status(400).json({
      success: false,
      error: validation.message
    });
  }

  try {
    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: { username: normalizedUsername }
      }
    });

    if (error) {
      const failure = getAuthErrorResponse(error);
      return res.status(failure.status).json({
        success: false,
        error: failure.message
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Signup successful!',
      user: data.user
    });
  } catch {
    return res.status(503).json({
      success: false,
      error: 'Authentication service is temporarily unavailable.'
    });
  }
}

// Login Controller
export async function login(req, res) {
  const { email, password } = req.body || {};

  const normalizedEmail =
    typeof email === 'string' ? email.trim().toLowerCase() : '';

  const validation = validateLoginInput(normalizedEmail, password);

  if (!validation.isValid) {
    return res.status(400).json({
      success: false,
      error: validation.message
    });
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password
    });

    if (error) {
      const failure = getAuthErrorResponse(error);
      return res.status(failure.status).json({
        success: false,
        error: failure.message
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Login successful!',
      session: data.session,
      user: data.user
    });
  } catch {
    return res.status(503).json({
      success: false,
      error: 'Authentication service is temporarily unavailable.'
    });
  }
}

// Forgot Password Controller
export async function forgotPassword(req, res) {
  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

  if (!email || !EMAIL_REGEX.test(email)) {
    return res.status(400).json({
      success: false,
      error: 'A valid email address is required.'
    });
  }

  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email);

    if (error) {
      const failure = getAuthErrorResponse(error);
      return res.status(failure.status).json({
        success: false,
        error: failure.message
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Password reset link sent to your email.'
    });
  } catch {
    return res.status(503).json({
      success: false,
      error: 'Authentication service is temporarily unavailable.'
    });
  }
}
