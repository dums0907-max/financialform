const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuth, parseUsers } = require('../backend/auth');

function run(env, authorization) {
  const result = { status: null, headers: {}, body: null, nexted: false };
  const req = { headers: authorization ? { authorization } : {} };
  const res = {
    status(code) { result.status = code; return this; },
    set(name, value) { result.headers[name] = value; return this; },
    type() { return this; },
    send(body) { result.body = body; return this; }
  };
  createAuth(env)(req, res, () => { result.nexted = true; });
  return { result, req };
}
const basic = (user, pass) => 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

test('parses username:password pairs, splitting on the first colon', () => {
  const users = parseUsers('alice:pw1, bob:p:w2 ,broken,:nopass,nouser:');
  assert.deepEqual([...users], [['alice', 'pw1'], ['bob', 'p:w2']]);
});

test('asks for sign-in when no credentials are sent', () => {
  const { result } = run({ APP_USERS: 'alice:pw1' });
  assert.equal(result.status, 401);
  assert.match(result.headers['WWW-Authenticate'], /^Basic/);
  assert.equal(result.nexted, false);
});

test('rejects a wrong password and a wrong username', () => {
  assert.equal(run({ APP_USERS: 'alice:pw1' }, basic('alice', 'nope')).result.status, 401);
  assert.equal(run({ APP_USERS: 'alice:pw1' }, basic('mallory', 'pw1')).result.status, 401);
});

test('accepts valid credentials and records who signed in', () => {
  const { result, req } = run({ APP_USERS: 'alice:pw1,bob:pw2' }, basic('bob', 'pw2'));
  assert.equal(result.nexted, true);
  assert.equal(req.actor, 'bob');
});

test('ignores malformed Authorization headers', () => {
  assert.equal(run({ APP_USERS: 'alice:pw1' }, 'Bearer abc').result.status, 401);
  assert.equal(run({ APP_USERS: 'alice:pw1' }, 'Basic !!!').result.status, 401);
});

test('on Vercel with no users configured the site stays closed', () => {
  const { result } = run({ VERCEL: '1' });
  assert.equal(result.status, 503);
  assert.equal(result.nexted, false);
});

test('locally with no users configured the gate is off', () => {
  const { result, req } = run({});
  assert.equal(result.nexted, true);
  assert.equal(req.actor, 'Local workspace');
});
