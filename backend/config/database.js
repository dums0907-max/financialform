const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

// The server talks to Supabase with the project URL and the SECRET key (also called the
// service_role key). That key can read and write everything, so it must only ever live in
// server environment variables (Vercel settings or a local .env), never in the web page or GitHub.

function secretKey() {
  return (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

function keyProblem(key) {
  if (!key) return 'SUPABASE_SECRET_KEY is not set.';
  if (key.startsWith('sb_publishable_')) {
    return 'SUPABASE_SECRET_KEY holds the publishable key. Use the secret key (starts with sb_secret_) instead.';
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role;
      if (role && role !== 'service_role') {
        return `SUPABASE_SECRET_KEY holds the "${role}" key. Use the secret / service_role key instead.`;
      }
    } catch { /* not a readable JWT; let Supabase decide */ }
  }
  return null;
}

let client = null;
function getClient() {
  if (client) return client;
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/.+/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) {
    throw new Error('SUPABASE_URL is not set. Use your Project URL, e.g. https://abcdefgh.supabase.co');
  }
  const problem = keyProblem(secretKey());
  if (problem) throw new Error(problem);
  client = createClient(url, secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

// Calls one of the database functions defined in database/supabase_schema.sql.
async function rpc(name, args = {}) {
  const { data, error } = await getClient().rpc(name, args);
  if (error) {
    const hint = /Could not find the function|schema cache/i.test(error.message || '')
      ? ' (Did you run database/supabase_schema.sql in the Supabase SQL Editor?)' : '';
    throw new Error(`${error.message || 'Database request failed'}${hint}`);
  }
  return data;
}

module.exports = { rpc, keyProblem };
