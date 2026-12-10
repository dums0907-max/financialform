#!/usr/bin/env node
// Manage the people who can sign in. Run from the project folder (it uses the Supabase settings in .env):
//
//   npm run create-user -- <username> ["Full Name"]    add a person (asks for a password)
//   npm run users -- password <username>               set a new password (also unlocks the account)
//   npm run users -- list                              show everyone
//   npm run users -- disable <username>                stop someone from signing in
//   npm run users -- enable <username>                 let them sign in again
//
// Passwords are typed at a hidden prompt (never put them on the command line, where they would be
// saved in your shell history) and are stored only as salted hashes.

const readline = require('readline');
const { rpc } = require('../backend/config/database');
const { hashPassword, passwordProblem } = require('../backend/passwords');

const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    rl._writeToOutput = (text) => { if (!muted) rl.output.write(text); };
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
    muted = hidden; // the question itself is printed first; everything typed after it stays hidden
  });
}

async function askNewPassword() {
  for (;;) {
    const first = await ask('New password (typing is hidden): ', { hidden: true });
    const problem = passwordProblem(first);
    if (problem) { console.log(problem); continue; }
    const second = await ask('Type it again: ', { hidden: true });
    if (first !== second) { console.log('Those did not match. Try again.'); continue; }
    return first;
  }
}

function needUsername(value) {
  if (!USERNAME_PATTERN.test(value || '')) {
    console.error('Username must be 3-50 characters: letters, numbers, dot, dash or underscore.');
    process.exit(1);
  }
  return value;
}

const commands = {
  async create(username, ...nameParts) {
    needUsername(username);
    const fullName = nameParts.join(' ').trim();
    const hash = await hashPassword(await askNewPassword());
    const { result } = await rpc('ffs_create_user', { p_username: username, p_full_name: fullName, p_hash: hash });
    if (result === 'exists') return console.error(`"${username}" already exists. To change their password: npm run users -- password ${username}`);
    console.log(`Created "${username}". They can now sign in.`);
  },

  async password(username) {
    needUsername(username);
    const hash = await hashPassword(await askNewPassword());
    const { result } = await rpc('ffs_set_password', { p_username: username, p_hash: hash });
    if (result === 'not_found') return console.error(`No user named "${username}".`);
    console.log(`Password changed for "${username}". Any sessions they had are signed out.`);
  },

  async list() {
    const users = await rpc('ffs_list_users');
    if (!users.length) return console.log('No users yet. Create one with: npm run create-user -- <username>');
    for (const u of users) {
      const last = u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'never';
      console.log(`${u.is_active ? 'active  ' : 'DISABLED'}  ${u.username}${u.full_name ? ` (${u.full_name})` : ''}  last sign-in: ${last}`);
    }
  },

  async disable(username) { return setActive(username, false); },
  async enable(username) { return setActive(username, true); }
};

async function setActive(username, active) {
  needUsername(username);
  const { result } = await rpc('ffs_set_user_active', { p_username: username, p_active: active });
  if (result === 'not_found') return console.error(`No user named "${username}".`);
  console.log(`"${username}" is now ${active ? 'enabled' : 'disabled'}.`);
}

(async () => {
  const [command, ...args] = process.argv.slice(2);
  if (!commands[command]) {
    console.log('Usage: npm run create-user -- <username> ["Full Name"]\n'
      + '       npm run users -- password|disable|enable <username>\n'
      + '       npm run users -- list');
    process.exit(command ? 1 : 0);
  }
  try {
    await commands[command](...args);
  } catch (error) {
    console.error(`Failed: ${error.message}`);
    process.exitCode = 1;
  }
})();
