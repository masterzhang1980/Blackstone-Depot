// Controlled scheduling around real handler/database transactions. No sleeps,
// production state, mail network or fake password/token implementation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-listener-races-'));
const db = openDatabase(path.join(temp, 'test.sqlite')), origin = 'https://radio.example';
const password = 'race-fixture-old-password', nextPassword = 'race-fixture-new-password';
const digest = value => createHash('sha256').update(value).digest('hex');
const sent = [], mailer = { enabled: true,
  verification: async (email, name, url) => sent.push({ email, token: new URL(url).hash.split('=')[1], purpose: 'verify' }),
  passwordReset: async (email, name, url) => sent.push({ email, token: new URL(url).hash.split('=')[1], purpose: 'reset' }),
};
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
let nextTransactionGate, failWrite, sequence = 0;
const wrapped = {
  driver: db.driver,
  prepare(sql) {
    const statement = db.prepare(sql);
    return { ...statement, async run(...args) {
      if (failWrite && sql.startsWith(failWrite)) { failWrite = null; throw new Error('injected-transaction-failure'); }
      return statement.run(...args);
    } };
  },
  async transaction(task) {
    if (nextTransactionGate) {
      const gate = nextTransactionGate; nextTransactionGate = null;
      gate.entered.resolve(); await gate.resume.promise;
    }
    return db.transaction(task);
  },
};
let auth = createListenerAuth(wrapped, origin, mailer);
const call = (action, body, cookie = '') => auth.handle(new Request(origin + '/api/listener/' + action, {
  method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json', Cookie: cookie },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), 'race-' + sequence++);
const cookieFrom = response => response.headers.get('Set-Cookie').split(';')[0];
const pauseNextTransaction = () => nextTransactionGate = { entered: deferred(), resume: deferred() };
const setup = async email => {
  assert.equal((await call('register', { email, password, displayName: '竞态测试', consent: true })).status, 202);
  assert.equal((await call('verify-email', { token: sent.at(-1).token })).status, 200);
  const login = await call('login', { email, password }); assert.equal(login.status, 200);
  assert.equal((await call('forgot-password', { email })).status, 202);
  return { cookie: cookieFrom(login), token: sent.at(-1).token, row: await db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email) };
};
try {
  const first = await setup('reset-first@example.com');
  const gate = pauseNextTransaction();
  const inFlightLogin = call('login', { email: first.row.email, password });
  // Login already fetched and verified the OLD scrypt hash; stop immediately
  // before it enters the transaction that must recheck and issue the session.
  await gate.entered.promise;
  assert.equal((await call('reset-password', { token: first.token, password: nextPassword })).status, 200);
  gate.resume.resolve();
  const stale = await inFlightLogin;
  assert.equal(stale.status, 401); assert.equal(stale.headers.has('Set-Cookie'), false);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(first.row.id)).n, 0);
  assert.equal((await call('session', undefined, first.cookie)).status, 401);
  assert.equal((await call('login', { email: first.row.email, password: nextPassword })).status, 200);

  const second = await setup('login-first@example.com');
  const resetGate = pauseNextTransaction();
  const inFlightReset = call('reset-password', { token: second.token, password: nextPassword });
  await resetGate.entered.promise;
  const winningLogin = await call('login', { email: second.row.email, password });
  assert.equal(winningLogin.status, 200);
  resetGate.resume.resolve(); assert.equal((await inFlightReset).status, 200);
  assert.equal((await call('session', undefined, cookieFrom(winningLogin))).status, 401);
  assert.equal((await call('session', undefined, second.cookie)).status, 401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(second.row.id)).n, 0);

  const replay = await setup('concurrent-reset@example.com');
  const responses = await Promise.all([
    call('reset-password', { token: replay.token, password: nextPassword }),
    call('reset-password', { token: replay.token, password: nextPassword + '-other' }),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(replay.row.id)).n, 0);

  assert.equal((await call('register', { email: 'concurrent-verify@example.com', password, displayName: '验证并发', consent: true })).status, 202);
  const verifyToken = sent.at(-1).token;
  const verifyResponses = await Promise.all([call('verify-email', { token: verifyToken }), call('verify-email', { token: verifyToken })]);
  assert.deepEqual(verifyResponses.map(response => response.status).sort(), [200, 400]);
  verifyResponses.forEach(response => assert.equal(response.headers.has('Set-Cookie'), false));

  const rollback = await setup('rollback-reset@example.com');
  failWrite = 'DELETE FROM listener_sessions WHERE account_id=';
  assert.equal((await call('reset-password', { token: rollback.token, password: nextPassword })).status, 503);
  assert.ok(await db.prepare('SELECT token_hash FROM listener_email_tokens WHERE token_hash=?').get(digest(rollback.token)), 'failed reset rolls back token consumption');
  assert.equal((await db.prepare('SELECT hash FROM listener_accounts WHERE id=?').get(rollback.row.id)).hash, rollback.row.hash, 'failed reset rolls back password update');
  assert.equal((await call('session', undefined, rollback.cookie)).status, 200, 'failed reset rolls back revocation');
  assert.equal((await call('reset-password', { token: rollback.token, password: nextPassword })).status, 200);

  assert.equal((await call('register', { email: 'rollback-verify@example.com', password, displayName: '事务回滚', consent: true })).status, 202);
  const rollbackVerify = sent.at(-1).token;
  failWrite = 'UPDATE listener_email_status SET verified_at=';
  assert.equal((await call('verify-email', { token: rollbackVerify })).status, 503);
  assert.ok(await db.prepare('SELECT token_hash FROM listener_email_tokens WHERE token_hash=?').get(digest(rollbackVerify)));
  assert.equal((await call('login', { email: 'rollback-verify@example.com', password })).status, 403);
  assert.equal((await call('verify-email', { token: rollbackVerify })).status, 200);

  // An authenticated old-password change cannot overwrite a concurrent reset.
  const change = await setup('change-reset@example.com');
  const changeGate = pauseNextTransaction();
  const inFlightChange = call('password', { currentPassword: password, password: 'stale-change-password' }, change.cookie);
  await changeGate.entered.promise;
  assert.equal((await call('reset-password', { token: change.token, password: nextPassword })).status, 200);
  changeGate.resume.resolve(); assert.equal((await inFlightChange).status, 401);
  const finalLogin = await call('login', { email: change.row.email, password: nextPassword });
  assert.equal(finalLogin.status, 200);
  // Password change and deletion retire all auxiliary tokens/status as needed.
  auth = createListenerAuth(wrapped, origin, mailer);
  assert.equal((await call('forgot-password', { email: change.row.email })).status, 202);
  const beforeChangeToken = sent.at(-1).token;
  assert.equal((await call('password', { currentPassword: nextPassword, password }, cookieFrom(finalLogin))).status, 200);
  assert.equal((await call('reset-password', { token: beforeChangeToken, password: nextPassword })).status, 400);
  const beforeDeleteLogin = await call('login', { email: change.row.email, password });
  assert.equal(beforeDeleteLogin.status, 200);
  auth = createListenerAuth(wrapped, origin, mailer);
  assert.equal((await call('forgot-password', { email: change.row.email })).status, 202);
  const beforeDeleteToken = sent.at(-1).token;
  assert.equal((await call('delete', { currentPassword: password }, cookieFrom(beforeDeleteLogin))).status, 200);
  for (const table of ['listener_sessions', 'listener_email_tokens', 'listener_email_status']) assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id=?`).get(change.row.id)).n, 0);
  assert.equal((await call('reset-password', { token: beforeDeleteToken, password: nextPassword })).status, 400);
  assert.equal(await db.prepare('SELECT id FROM listener_accounts WHERE id=?').get(change.row.id), undefined);
  console.log('PASS: reset/login races in both orders, stale password change, concurrent token replay, transaction rollback of consume/update/revoke, password-change/deletion cleanup (real SQLite).');
} finally { await db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
