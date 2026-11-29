import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'SUPABASE_URL or SUPABASE_ANON_KEY environment variables are missing.'
  );
}

if (process.env.NODE_ENV === 'production' && !supabaseServiceKey) {
  throw new Error(
    'SUPABASE_SERVICE_KEY is required in production. Refusing to start without privileged database access.'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Privileged database client. Never fall back to the anon client for log operations.
export const supabaseAdmin = supabaseServiceKey
  ? createClient(supabaseUrl, supabaseServiceKey)
  : null;

export function requireSupabaseAdmin() {
  if (!supabaseAdmin) {
    throw new Error('Privileged Supabase database client is not configured.');
  }

  return supabaseAdmin;
}

export const verifyCloudEnvironmentState = () => {
  const deploymentContext = {
    databaseConfigured: Boolean(supabaseUrl && supabaseServiceKey),
    environmentMode: process.env.NODE_ENV || 'development',
    gatewayRouteURL: process.env.RENDER_EXTERNAL_URL || 'http://localhost:5000',
    timestamp: new Date().toISOString()
  };

  console.log('[CLOUD AGENT] Deployment environment metrics initialized:', deploymentContext);
  return deploymentContext;
};

verifyCloudEnvironmentState();
