// Deterministic gates around real SQLite transactions and password hashing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-code-races-'));
const file = path.join(temp, 'test.sqlite'), db = openDatabase(file), peer = openDatabase(file);
const origin = 'https://radio.example', options = { codeSecret: 'explicit-race-fixture-secret-'.repeat(3) };
const password = 'race-fixture-old-password', nextPassword = 'race-fixture-new-password';
const sent = [], mailer = { enabled: true,
  verification: async (email, name, code) => sent.push({ email, code, purpose: 'verify' }),
  passwordReset: async (email, name, code) => sent.push({ email, code, purpose: 'reset' }),
};
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const gates = [], requests = new Set();
let beforeTransaction, failAfterWrite, sequence = 0, failures = 0;
const wrapped = {
  driver: db.driver,
  prepare(sql) {
    const statement = db.prepare(sql);
    return { ...statement, async run(...args) {
      const result = await statement.run(...args);
      if (failAfterWrite && sql.startsWith(failAfterWrite)) { failAfterWrite = null; failures++; throw new Error('injected-failure-after-write'); }
      return result;
    } };
  },
  async transaction(task) {
    if (beforeTransaction) {
      const gate = beforeTransaction; beforeTransaction = null;
      gate.entered.resolve(); await gate.resume.promise;
    }
    return db.transaction(task);
  },
};
const auth = createListenerAuth(wrapped, origin, mailer, options);
const other = createListenerAuth(peer, origin, mailer, options);
const call = (action, input, cookie = '', handler = auth) => {
  const request = handler.handle(new Request(origin + '/api/listener/' + action, {
    method: input === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json', Cookie: cookie },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  }), 'race-' + sequence++);
  requests.add(request); request.then(() => requests.delete(request), () => requests.delete(request));
  return request;
};
const cookieFrom = response => response.headers.get('Set-Cookie').split(';')[0];
const pause = () => { const gate = { entered: deferred(), resume: deferred() }; gates.push(gate); beforeTransaction = gate; return gate; };
const enter = async (gate, request) => {
  let timer;
  try {
    await Promise.race([gate.entered.promise, request.then(() => { throw new Error('request completed before gate'); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('gate timed out')), 10000); })]);
  } finally { clearTimeout(timer); }
};
const latest = (email, purpose) => sent.filter(mail => mail.email === email && mail.purpose === purpose).at(-1).code;
const setup = async email => {
  assert.equal((await call('register', { email, password, displayName: '并发测试', consent: true })).status, 201);
  assert.equal((await call('resend-verification', { email })).status, 202);
  assert.equal((await call('verify-email', { email, code: latest(email, 'verify') })).status, 200);
  const login = await call('login', { email, password }); assert.equal(login.status, 200);
  assert.equal((await call('forgot-password', { email })).status, 202);
  const row = await db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
  return { row, cookie: cookieFrom(login), payload: { email, code: latest(email, 'reset'), password: nextPassword } };
};
const snapshot = async id => ({
  account: await peer.prepare('SELECT * FROM listener_accounts WHERE id=?').get(id),
  sessions: await peer.prepare('SELECT * FROM listener_sessions WHERE account_id=? ORDER BY token').all(id),
  tokens: await peer.prepare('SELECT * FROM listener_email_tokens WHERE account_id=? ORDER BY token_hash').all(id),
  codes: await peer.prepare('SELECT * FROM listener_email_codes WHERE account_id=? ORDER BY id').all(id),
  status: await peer.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(id),
});
try {
  const first = await setup('reset-first@example.com');
  const loginGate = pause(), staleLogin = call('login', { email: first.row.email, password });
  try {
    await enter(loginGate, staleLogin);
    assert.equal((await call('reset-password', first.payload, '', other)).status, 200);
  } finally { loginGate.resume.resolve(); }
  const stale = await staleLogin;
  assert.equal(stale.status, 401); assert.equal(stale.headers.has('Set-Cookie'), false);
  assert.equal((await call('session', undefined, first.cookie)).status, 401);
  assert.equal((await call('login', { email: first.row.email, password: nextPassword })).status, 200);

  const second = await setup('login-first@example.com');
  const resetGate = pause(), delayedReset = call('reset-password', second.payload);
  let winningLogin;
  try {
    await enter(resetGate, delayedReset);
    winningLogin = await call('login', { email: second.row.email, password }, '', other);
    assert.equal(winningLogin.status, 200);
  } finally { resetGate.resume.resolve(); }
  assert.equal((await delayedReset).status, 200);
  assert.equal((await call('session', undefined, cookieFrom(winningLogin))).status, 401);
  assert.equal((await call('session', undefined, second.cookie)).status, 401);
  console.log('PASS: OTP reset/login races in both commit orders revoke existing/new sessions and reject stale-password login.');

  const rollback = await setup('rollback@example.com');
  const link = randomBytes(32).toString('hex');
  await db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(createHash('sha256').update(link).digest('hex'), rollback.row.id, 'reset', Date.now() + 600000, Date.now());
  const before = await snapshot(rollback.row.id);
  // Inject AFTER password update, session/token deletion, code retirement and
  // status write: every mutation, including code consumption, must roll back.
  failAfterWrite = 'UPDATE listener_email_status SET verified_at=';
  assert.equal((await call('reset-password', rollback.payload)).status, 503);
  assert.equal(failures, 1); assert.deepEqual(await snapshot(rollback.row.id), before);
  assert.equal((await call('session', undefined, rollback.cookie)).status, 200);
  assert.equal((await call('reset-password', rollback.payload, '', other)).status, 200);

  assert.equal((await call('register', { email: 'verify-rollback@example.com', password, displayName: '回滚', consent: true })).status, 201);
  assert.equal((await call('resend-verification', { email: 'verify-rollback@example.com' })).status, 202);
  const verifyRow = await db.prepare('SELECT * FROM listener_accounts WHERE email=?').get('verify-rollback@example.com');
  const verifyPayload = { email: verifyRow.email, code: latest(verifyRow.email, 'verify') };
  const verifyBefore = await snapshot(verifyRow.id);
  failAfterWrite = 'UPDATE listener_email_status SET verified_at=';
  assert.equal((await call('verify-email', verifyPayload)).status, 503);
  assert.equal(failures, 2); assert.deepEqual(await snapshot(verifyRow.id), verifyBefore);
  const verifyRace = await Promise.all([call('verify-email', verifyPayload), call('verify-email', verifyPayload, '', other)]);
  assert.deepEqual(verifyRace.map(response => response.status).sort(), [200, 400]);
  verifyRace.forEach(response => assert.equal(response.headers.has('Set-Cookie'), false));
  console.log('PASS: complete reset/verification rollback on injected failure and single-winner verification across database handles.');

  const change = await setup('change-reset@example.com');
  const changeGate = pause();
  const staleChange = call('password', { currentPassword: password, password: 'stale-change-password' }, change.cookie);
  try {
    await enter(changeGate, staleChange);
    assert.equal((await call('reset-password', change.payload, '', other)).status, 200);
  } finally { changeGate.resume.resolve(); }
  assert.equal((await staleChange).status, 401);
  const confirmed = await call('login', { email: change.row.email, password: nextPassword });
  assert.equal(confirmed.status, 200);

  const passwordChange = await setup('password-cleanup@example.com');
  assert.equal((await call('password', { currentPassword: password, password: nextPassword }, passwordChange.cookie)).status, 200);
  assert.equal((await call('reset-password', passwordChange.payload)).status, 400);
  const passwordState = await snapshot(passwordChange.row.id);
  assert.equal(passwordState.sessions.length, 0); assert.equal(passwordState.tokens.length, 0);
  assert.ok(passwordState.codes.every(code => code.invalidated_at != null));
  assert.ok(passwordState.codes.length, 'password change must retain send history');
  assert.equal((await call('forgot-password', { email: passwordChange.row.email }, '', other)).status, 202);
  assert.equal((await snapshot(passwordChange.row.id)).codes.length, passwordState.codes.length, 'password change must not reset cooldown');
  const deletion = await setup('delete-cleanup@example.com');
  assert.equal((await call('delete', { currentPassword: password }, deletion.cookie)).status, 200);
  assert.equal((await call('reset-password', deletion.payload)).status, 400);
  for (const table of ['listener_accounts', 'listener_sessions', 'listener_email_status', 'listener_email_tokens', 'listener_email_codes'])
    assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'listener_accounts' ? 'id' : 'account_id'}=?`).get(deletion.row.id)).n, 0);
  console.log('PASS: stale password change cannot overwrite reset; password/deletion revoke codes and sessions; password change retains cooldown history.');
} finally {
  gates.forEach(gate => gate.resume.resolve());
  await Promise.allSettled([...requests]);
  await db.close(); await peer.close(); fs.rmSync(temp, { recursive: true, force: true });
}
