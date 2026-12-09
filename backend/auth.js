const crypto = require('crypto');

// Sign-in gate using the browser's built-in username/password prompt (HTTP Basic auth).
// Configure with APP_USERS="alice:password1,bob:password2" (split on the first colon of each pair;
// passwords cannot contain a comma). The username is recorded in each document's history.
//
// If APP_USERS is not set:
//   - on Vercel the site refuses to serve anything (so it is never accidentally public),
//   - locally the gate is off and actions are attributed to "Local workspace".

function parseUsers(raw) {
  const users = new Map();
  for (const pair of String(raw || '').split(',')) {
    const trimmed = pair.trim();
    const separator = trimmed.indexOf(':');
    if (separator < 1) continue;
    const name = trimmed.slice(0, separator).trim();
    const password = trimmed.slice(separator + 1);
    if (name && password) users.set(name, password);
  }
  return users;
}

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function readCredentials(header) {
  if (typeof header !== 'string' || !/^basic /i.test(header)) return null;
  let decoded;
  try { decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8'); } catch { return null; }
  const separator = decoded.indexOf(':');
  if (separator < 0) return null;
  return { name: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
}

const CHALLENGE = 'Basic realm="Financial Forms System", charset="UTF-8"';

// Browsers remember Basic-auth credentials until they are told they were rejected, so signing out
// means answering 401. The page calls this with throwaway credentials (replacing the remembered
// ones) and then reloads, which brings the sign-in prompt back. Mount it BEFORE createAuth().
function createLogout(env = process.env) {
  const users = parseUsers(env.APP_USERS);
  return function logout(req, res) {
    res.set('Cache-Control', 'no-store');
    if (!users.size) return res.json({ authRequired: false });
    res.set('WWW-Authenticate', CHALLENGE);
    return res.status(401).json({ authRequired: true, message: 'Signed out.' });
  };
}

function createAuth(env = process.env) {
  const users = parseUsers(env.APP_USERS);

  return function auth(req, res, next) {
    if (!users.size) {
      if (env.VERCEL) {
        return res.status(503).type('text/plain')
          .send('This site is not configured yet. Set the APP_USERS environment variable in Vercel (see README), then redeploy.');
      }
      req.actor = 'Local workspace';
      return next();
    }

    const credentials = readCredentials(req.headers.authorization);
    let matched = null;
    if (credentials) {
      // Compare against every user so timing does not reveal which usernames exist.
      for (const [name, password] of users) {
        const nameOk = safeEqual(name, credentials.name);
        const passOk = safeEqual(password, credentials.password);
        if (nameOk && passOk) matched = name;
      }
    }
    if (!matched) {
      res.set('WWW-Authenticate', CHALLENGE);
      return res.status(401).type('text/plain').send('Sign-in required.');
    }
    req.actor = matched;
    return next();
  };
}

module.exports = { createAuth, createLogout, parseUsers };
