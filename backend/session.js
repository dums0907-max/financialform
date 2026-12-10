const crypto = require('crypto');

// A session is a signed token kept in an HttpOnly cookie. The server needs no session storage
// (which suits Vercel, where every request may run on a different machine): it just checks the
// signature and the expiry time. Every request is ALSO checked against the users table, so
// disabling an account or changing its password ends its sessions straight away.

const COOKIE_NAME = 'ffs_session';
const DEFAULT_HOURS = 8;

let devSecret = null;

// SESSION_SECRET must be a long random string. Locally, if it is missing, a temporary one is
// made up (everyone is signed out whenever the server restarts). On Vercel there is no fallback.
function getSecret(env = process.env) {
  const configured = String(env.SESSION_SECRET || '').trim();
  if (configured.length >= 32) return configured;
  if (env.VERCEL) return null;
  if (!devSecret) {
    devSecret = crypto.randomBytes(32).toString('hex');
    console.warn('SESSION_SECRET is not set (or shorter than 32 characters): using a temporary one. '
      + 'You will be signed out whenever the server restarts. See README.');
  }
  return devSecret;
}

function sessionSeconds(env = process.env) {
  const hours = Number(env.APP_SESSION_HOURS);
  return Math.round((Number.isFinite(hours) && hours > 0 && hours <= 24 * 30 ? hours : DEFAULT_HOURS) * 3600);
}

function signToken(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

// Returns the payload, or null if the token is forged, damaged or expired.
function verifyToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || !secret) return null;
  const dot = token.indexOf('.');
  if (dot < 1 || dot !== token.lastIndexOf('.')) return null;
  const body = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const wanted = Buffer.from(crypto.createHmac('sha256', secret).update(body).digest('base64url'));
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload || !Number.isInteger(payload.uid) || !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp)) return null;
  if (payload.exp <= nowSeconds) return null;
  return payload;
}

function readCookie(header, name = COOKIE_NAME) {
  for (const part of String(header || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try { return decodeURIComponent(part.slice(separator + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function sessionCookie(token, maxAgeSeconds, secure) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? '; Secure' : ''}`;
}

function clearedCookie(secure) {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

module.exports = { COOKIE_NAME, getSecret, sessionSeconds, signToken, verifyToken, readCookie, sessionCookie, clearedCookie };
