import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
dotenv.config();

import { signup, login, forgotPassword } from './authentication/authController.js';
import { runSuiteOrchestrator } from './authentication/evalController.js';
import { getDashboardMetrics, getEvaluationDetails } from './dashboard/dashboardController.js';
import { createAuthMiddleware } from './authentication/authMiddleware.js';
import { supabase } from './config/config.js';

export const app = express();

// Verify Supabase access tokens on protected API routes.
const requireAuth = createAuthMiddleware((accessToken) =>
  supabase.auth.getUser(accessToken)
);

// CI API key is accepted only on the evaluation endpoint.
const requireEvalAuth = createAuthMiddleware(
  (accessToken) => supabase.auth.getUser(accessToken),
  { ciApiKey: process.env.EVAL_CI_API_KEY }
);
const PORT = process.env.PORT || 5000;

// Recent server log lines, kept in memory (lost when the server restarts)
global.liveSystemLogs = global.liveSystemLogs || [
  `[${new Date().toLocaleTimeString()}] INFO: System Gateway Initialized.`
];

// CORS & Middleware Config
// Only the live dashboard and local testing may call this API from a browser
const allowedOrigins = [
  'https://llm-eval-cicd-pipeline.vercel.app',
  'http://localhost:5000',
  'http://127.0.0.1:5000'
];
app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

// Render runs behind one proxy, so trust 1 hop to see the real client IP
app.set('trust proxy', 1);

// Authentication rate limits (per client IP).
const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Too many signup attempts. Try again later." }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Too many login attempts. Try again later." }
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Too many password reset attempts. Try again later." }
});

// Basic rate limit for the evaluation route (60 requests per 15 min per IP)
const evalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: "Too many requests. Try again later." }
});

// 1. Authentication Routes
app.post('/api/auth/signup', signupLimiter, signup);
app.post('/api/auth/login', loginLimiter, login);
app.post('/api/auth/forgot-password', forgotPasswordLimiter, forgotPassword);

// 2. Evaluation Run Route
app.post('/api/eval/run', requireEvalAuth, evalLimiter, (req, res, next) => {
  const timestamp = new Date().toLocaleTimeString();
  global.liveSystemLogs.push(`[${timestamp}] EVALUATION_RUN: Executing test suite for prompt...`);
  if (global.liveSystemLogs.length > 20) global.liveSystemLogs.shift();
  runSuiteOrchestrator(req, res, next);
});

// 3. Dashboard Analytics & Metrics Routes
app.get('/api/dashboard/metrics', requireAuth, getDashboardMetrics);
app.get('/api/dashboard/evaluation-details', requireAuth, getEvaluationDetails);

// 4. Recent server log lines
app.get('/api/v1/logs/stream', requireAuth, (req, res) => {
  return res.status(200).json({
    success: true,
    logs: global.liveSystemLogs
  });
});

// Gateway Readiness Status Check
app.get('/api/v1/system/status', (req, res) => {
  res.status(200).json({
    success: true,
    gateway: "ONLINE",
    port: PORT,
    timestamp: new Date().toISOString()
  });
});

// Start Server
// Do not bind a port when imported by the automated test suite.
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Gateway online on port ${PORT}`);
  });
}
