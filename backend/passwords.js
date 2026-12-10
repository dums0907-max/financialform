const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

// Passwords are stored as "scrypt$N$r$p$salt$hash" (salted, deliberately slow). Nothing here needs
// an extra package: scrypt is built into Node.
const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

const MIN_LENGTH = 8;
const MAX_LENGTH = 200; // stops absurdly long inputs from being used to slow the server down

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt, KEY_LENGTH, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(keyB64, 'base64');
  if (!salt.length || !expected.length) return false;
  try {
    const actual = await scrypt(String(password), salt, expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// A hash of a random password nobody knows. Checking against it when the username does not exist
// makes "wrong username" take as long as "wrong password", so the response time does not reveal
// which usernames are real.
let dummyHash = null;
async function getDummyHash() {
  if (!dummyHash) dummyHash = hashPassword(crypto.randomBytes(18).toString('hex'));
  return dummyHash;
}

// Returns a message if the password is not acceptable for a NEW password, otherwise null.
function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) {
    return `Password must be at least ${MIN_LENGTH} characters.`;
  }
  if (password.length > MAX_LENGTH) return `Password must be at most ${MAX_LENGTH} characters.`;
  if (!password.trim()) return 'Password cannot be only spaces.';
  return null;
}

module.exports = { hashPassword, verifyPassword, getDummyHash, passwordProblem, MAX_LENGTH };
