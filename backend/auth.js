const { verifyPassword, getDummyHash, MAX_LENGTH } = require('./passwords');
const {
  getSecret, sessionSeconds, signToken, verifyToken, readCookie, sessionCookie, clearedCookie, COOKIE_NAME
} = require('./session');

// Real sign-in: people are stored in the app_users table (see database/supabase_schema.sql),
// passwords are checked against salted hashes, and a signed HttpOnly cookie keeps them signed in.

const MAX_FAILED_ATTEMPTS = 5; // wrong passwords in a row before the account is locked...
const LOCK_MINUTES = 15;       // ...for this long
const BAD_LOGIN = 'Incorrect username or password.';

function createAuth({ db, env = process.env, now = () => Date.now() } = {}) {
  // Loaded lazily so tests (and tools that never touch the database) do not need Supabase.
  const rpc = db ? db.rpc : (...args) => require('./config/database').rpc(...args);
  const nowSeconds = () => Math.floor(now() / 1000);
  const isSecure = (req) => Boolean(req.secure || env.VERCEL);
  const failure = (res, error) => {
    console.error(error);
    // Do not show database error text to people on the public site.
    const message = env.VERCEL ? 'Something went wrong. Please try again.' : error.message;
    return res.status(500).json({ message });
  };

  // Works out who is signed in from the cookie AND the users table. Returns the user, or null.
  async function currentUser(req) {
    const secret = getSecret(env);
    const token = readCookie(req.headers.cookie, COOKIE_NAME);
    const session = secret && token ? verifyToken(token, secret, nowSeconds()) : null;
    if (!session) return null;
    const user = await rpc('ffs_get_user_by_id', { p_id: session.uid });
    if (!user || !user.is_active) return null;
    if (session.iat < Number(user.password_changed || 0)) return null; // password changed since sign-in
    return user;
  }

  // For /api routes: 401 JSON when not signed in. Sets req.actor for the document history.
  async function requireSession(req, res, next) {
    try {
      const user = await currentUser(req);
      if (!user) return res.status(401).json({ message: 'Please sign in.' });
      req.user = user;
      req.actor = user.username;
      return next();
    } catch (error) {
      return failure(res, error);
    }
  }

  // For web pages: send people who are not signed in to the login page.
  async function requirePage(req, res, next) {
    try {
      const user = await currentUser(req);
      if (!user) return res.redirect(302, '/login');
      req.user = user;
      req.actor = user.username;
      res.set('Cache-Control', 'no-store'); // so "Back" after signing out does not show a saved copy
      return next();
    } catch (error) {
      return failure(res, error);
    }
  }

  async function login(req, res) {
    res.set('Cache-Control', 'no-store');
    const secret = getSecret(env);
    if (!secret) {
      return res.status(503).json({ message: 'Sign-in is not set up yet: the SESSION_SECRET setting is missing (see README).' });
    }
    const body = req.body || {};
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password || username.length > 100 || password.length > MAX_LENGTH) {
      return res.status(401).json({ message: BAD_LOGIN });
    }

    try {
      const user = await rpc('ffs_get_user', { p_username: username });

      if (user && user.locked_until && Date.parse(user.locked_until) > now()) {
        const minutes = Math.max(1, Math.ceil((Date.parse(user.locked_until) - now()) / 60000));
        return res.status(429).json({ message: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
      }

      // Always check a hash (a fake one if there is no such user) so timing reveals nothing.
      const passwordOk = await verifyPassword(password, user ? user.password_hash : await getDummyHash());
      const allowed = Boolean(user && user.is_active && passwordOk);

      if (user && user.is_active) {
        await rpc('ffs_record_login', {
          p_id: user.id, p_success: allowed, p_max_attempts: MAX_FAILED_ATTEMPTS, p_lock_minutes: LOCK_MINUTES
        });
      }
      if (!allowed) return res.status(401).json({ message: BAD_LOGIN });

      const issuedAt = nowSeconds();
      const lifetime = sessionSeconds(env);
      const token = signToken({ uid: user.id, u: user.username, iat: issuedAt, exp: issuedAt + lifetime }, secret);
      res.set('Set-Cookie', sessionCookie(token, lifetime, isSecure(req)));
      return res.json({ username: user.username, fullName: user.full_name || null });
    } catch (error) {
      return failure(res, error);
    }
  }

  function logout(req, res) {
    res.set('Cache-Control', 'no-store');
    res.set('Set-Cookie', clearedCookie(isSecure(req)));
    return res.json({ message: 'Signed out.' });
  }

  function me(req, res) {
    res.set('Cache-Control', 'no-store');
    return res.json({ username: req.user.username, fullName: req.user.full_name || null });
  }

  // Blocks other websites from making a signed-in browser send changes to this one.
  function originCheck(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.headers.origin;
    if (origin) {
      let host = null;
      try { host = new URL(origin).host; } catch { /* treated as a mismatch below */ }
      if (host !== req.headers.host) return res.status(403).json({ message: 'Request blocked.' });
    }
    return next();
  }

  return { login, logout, me, requireSession, requirePage, originCheck };
}

module.exports = { createAuth, MAX_FAILED_ATTEMPTS, LOCK_MINUTES };
