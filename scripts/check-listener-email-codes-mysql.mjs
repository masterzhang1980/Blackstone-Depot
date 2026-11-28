// Real MySQL only, two independent pools, no real email and no DDL.
// Pre-create mysqlSchema (including v1.06 codes) in an isolated blackstone_test_* DB.
// BLACKSTONE_TEST_MYSQL_CONFIG=/private/test.json node scripts/check-listener-email-codes-mysql.mjs
// Configuration is a 0600 JSON {host,port,user,password,database}; DML user suffices.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const origin = 'https://radio.example', password = 'mysql-code-fixture-password', nextPassword = password + '-new';
const options = { codeSecret: 'explicit-mysql-code-test-secret-'.repeat(3) };
const originalNow = Date.now, originalRandomInt = crypto.randomInt;
let now = originalNow(), stage = 'configuration', sequence = 0, cleanupAllowed = false;
const run = crypto.randomUUID().replaceAll('-', ''), emails = new Set(), ids = new Set(), pools = [], messages = [];
const tables = ['listener_sessions', 'listener_email_status', 'listener_email_tokens', 'listener_email_codes'];
const mailer = { enabled: true,
  verification: async (email, name, code) => messages.push({ email, purpose: 'verify', code }),
  passwordReset: async (email, name, code) => messages.push({ email, purpose: 'reset', code }),
};
const codeFor = (email, purpose = 'verify') => messages.findLast(mail => mail.email === email && mail.purpose === purpose).code;
const count = (email, purpose) => messages.filter(mail => mail.email === email && mail.purpose === purpose).length;
const safeError = error => /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code || '') ? error.code : 'TEST_FAILURE';
function configFromFile() {
  const file = process.env.BLACKSTONE_TEST_MYSQL_CONFIG;
  assert.ok(file, 'BLACKSTONE_TEST_MYSQL_CONFIG required');
  const stat = fs.statSync(file);
  assert.ok(stat.isFile() && !(stat.mode & 0o077));
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.match(value.database || '', /^blackstone_test_[a-z0-9_]+$/);
  assert.ok(value.database.length <= 64 && typeof value.user === 'string' && value.user && typeof value.password === 'string');
  const port = Number(value.port ?? 3306);
  assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
  assert.ok(value.host === undefined || typeof value.host === 'string' && value.host);
  return { host: value.host || '127.0.0.1', port, user: value.user, password: value.password, database: value.database };
}
function client(db) {
  const control = { failure: false, failures: 0 };
  const wrapped = { driver: db.driver, transaction: task => db.transaction(task), prepare(sql) {
    const statement = db.prepare(sql);
    return { ...statement, async run(...args) {
      const result = await statement.run(...args);
      if (control.failure && sql.startsWith('UPDATE listener_email_status SET verified_at=')) {
        control.failure = false; control.failures++; throw new Error('injected-after-status-write');
      }
      return result;
    } };
  } };
  let auth = createListenerAuth(wrapped, origin, mailer, options);
  return { db, control, restart() { auth = createListenerAuth(wrapped, origin, mailer, options); },
    call(action, body, headers = {}) {
      return auth.handle(new Request(origin + '/api/listener/' + action, {
        method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }), 'mysql-code-fixture-' + sequence++);
    },
  };
}
async function expect(response, status, error) {
  assert.equal(response.status, status);
  if (error) assert.deepEqual(await response.json(), { error });
  return response;
}
async function register(client, label) {
  const email = `otp-${run}-${label}@example.invalid`; emails.add(email);
  await expect(await client.call('register', { email, password, displayName: 'MySQL验证码', consent: true }), 202);
  const row = await client.db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
  ids.add(row.id); return row;
}
const verify = (client, row, code = codeFor(row.email)) => client.call('verify-email', { email: row.email, code });
const reset = (client, row, code = codeFor(row.email, 'reset')) => client.call('reset-password', { email: row.email, code, password: nextPassword });
const challenge = (db, row, purpose = 'verify') => db.prepare('SELECT * FROM listener_email_codes WHERE account_id=? AND purpose=? ORDER BY created_at DESC LIMIT 1').get(row.id, purpose);
const send = (client, row, purpose = 'verify') => client.call(purpose === 'verify' ? 'resend-verification' : 'forgot-password', { email: row.email });
async function snapshot(db, row) {
  const result = { account: await db.prepare('SELECT * FROM listener_accounts WHERE id=?').get(row.id) };
  for (const table of tables) result[table] = await db.prepare(`SELECT * FROM ${table} WHERE account_id=? ORDER BY 1`).all(row.id);
  return result;
}
try {
  const config = configFromFile();
  stage = 'isolated InnoDB schema preflight';
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(undefined, config); pools.push(db);
    assert.equal((await db.prepare('SELECT DATABASE() AS name').get()).name, config.database);
    const definitions = await db.prepare('SELECT TABLE_NAME AS name,TABLE_TYPE AS type,ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=?').all(config.database);
    for (const name of ['storage_guard', 'listener_accounts', ...tables]) {
      const definition = definitions.find(row => row.name === name);
      assert.ok(definition); assert.equal(definition.type, 'BASE TABLE'); assert.equal(definition.engine, 'InnoDB');
    }
    assert.equal((await db.prepare('SELECT id FROM storage_guard WHERE id=1').get()).id, 1);
    await db.prepare('SELECT id,account_id,email,purpose,code_hash,attempts,expires,created_at,invalidated_at FROM listener_email_codes LIMIT 0').all();
  }
  cleanupAllowed = true; Date.now = () => now;
  const a = client(pools[0]), b = client(pools[1]);
  console.log('PASS: MySQL isolated schema preflight, two independent pools, explicit code secret.');

  stage = 'leading zero and parallel verification replay';
  crypto.randomInt = (min, max) => { assert.equal(min, 0); assert.equal(max, 1000000); return 9; };
  syncBuiltinESMExports();
  const basic = await register(a, 'basic');
  crypto.randomInt = originalRandomInt; syncBuiltinESMExports();
  assert.equal(codeFor(basic.email), '000009');
  const stored = await challenge(a.db, basic);
  assert.equal(stored.expires - stored.created_at, 600000);
  assert.notEqual(stored.code_hash, crypto.createHash('sha256').update('000009').digest('hex'));
  const replay = await Promise.all([verify(a, basic), verify(b, basic)]);
  assert.deepEqual(replay.map(response => response.status).sort(), [200, 400]);
  await expect(await verify(b, basic), 400, 'CODE_INVALID_OR_EXPIRED');
  console.log('PASS: MySQL leading zeros, HMAC storage and parallel single-use verification.');

  stage = 'parallel guessing across pools and restart';
  const guessed = await register(a, 'guessed'), bad = codeFor(guessed.email) === '999999' ? '999998' : '999999';
  const attempts = await Promise.all(Array.from({ length: 12 }, (_, i) => verify(i % 2 ? a : b, guessed, bad)));
  const errors = await Promise.all(attempts.map(async response => { assert.equal(response.status, 400); return (await response.json()).error; }));
  assert.equal(errors.filter(error => error === 'CODE_INVALID_OR_EXPIRED').length, 4);
  assert.equal(errors.filter(error => error === 'CODE_ATTEMPTS_EXCEEDED').length, 8);
  assert.equal((await challenge(b.db, guessed)).attempts, 5);
  b.restart(); await expect(await verify(b, guessed), 400, 'CODE_ATTEMPTS_EXCEEDED');
  const restartedDB = openDatabase(undefined, config); pools.push(restartedDB);
  await expect(await verify(client(restartedDB), guessed), 400, 'CODE_ATTEMPTS_EXCEEDED');
  console.log('PASS: MySQL wrong guesses commit on error, cap at five across pools and survive fresh handler/pool.');

  stage = 'binding resend cooldown expiry and rolling quota';
  const other = await register(a, 'other');
  await expect(await verify(b, other, codeFor(basic.email)), 400, 'CODE_INVALID_OR_EXPIRED');
  await expect(await send(b, other, 'reset'), 202);
  await expect(await reset(a, other, codeFor(other.email)), 400, 'CODE_INVALID_OR_EXPIRED');
  const quota = await register(a, 'quota'), first = codeFor(quota.email), start = now;
  now += 59999; await expect(await send(b, quota), 202); assert.equal(count(quota.email, 'verify'), 1);
  now++;
  const sends = await Promise.all([send(a, quota), send(b, quota)]);
  assert.ok(sends.every(response => response.status === 202)); assert.equal(count(quota.email, 'verify'), 2);
  assert.notEqual(codeFor(quota.email), first); await expect(await verify(a, quota, first), 400, 'CODE_INVALID_OR_EXPIRED');
  for (let n = 3; n <= 5; n++) { now += 60000; b.restart(); await expect(await send(b, quota), 202); assert.equal(count(quota.email, 'verify'), n); }
  now += 60000; a.restart(); await expect(await send(a, quota), 202); assert.equal(count(quota.email, 'verify'), 5);
  now = (await challenge(a.db, quota)).expires;
  await expect(await verify(b, quota), 400, 'CODE_INVALID_OR_EXPIRED');
  now = start + 3600000; b.restart(); await expect(await send(b, quota), 202); assert.equal(count(quota.email, 'verify'), 6);
  await expect(await verify(a, quota), 200);
  console.log('PASS: MySQL email/purpose separation, cross-pool resend/cooldown, expiry and persistent rolling send quota.');

  stage = 'reset rollback replay sessions and legacy compatibility';
  const login = await expect(await a.call('login', { email: basic.email, password }), 200);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const nativeLogin = await expect(await b.call('login', { email: basic.email, password }, { 'X-Blackstone-Client': 'ios' }), 200);
  const nativeToken = (await nativeLogin.json()).token;
  await expect(await send(a, basic, 'reset'), 202);
  const legacy = crypto.randomBytes(32).toString('hex');
  await a.db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(crypto.createHash('sha256').update(legacy).digest('hex'), basic.id, 'reset', now + 600000, now - 60001);
  const before = await snapshot(b.db, basic);
  a.control.failure = true; await expect(await reset(a, basic), 503);
  assert.equal(a.control.failures, 1); assert.deepEqual(await snapshot(b.db, basic), before);
  const resets = await Promise.all([reset(a, basic), reset(b, basic)]);
  assert.deepEqual(resets.map(response => response.status).sort(), [200, 400]);
  await expect(await a.call('session', undefined, { Cookie: cookie }), 401);
  await expect(await b.call('session', undefined, { 'X-Blackstone-Client': 'ios', Authorization: 'Bearer ' + nativeToken }), 401);
  const after = await snapshot(a.db, basic);
  assert.equal(after.listener_sessions.length, 0); assert.equal(after.listener_email_tokens.length, 0);
  assert.ok(after.listener_email_codes.every(row => row.invalidated_at !== null));
  await expect(await b.call('reset-password', { token: legacy, password }), 400, 'TOKEN_INVALID_OR_EXPIRED');
  await expect(await a.call('login', { email: basic.email, password: nextPassword }), 200);
  await expect(await send(b, basic, 'reset'), 202); assert.equal(count(basic.email, 'reset'), 1, 'consumption preserves cooldown');
  const link = crypto.randomBytes(32).toString('hex');
  await a.db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(crypto.createHash('sha256').update(link).digest('hex'), other.id, 'reset', now + 600000, now - 60001);
  await expect(await b.call('reset-password', { token: link, password: nextPassword }), 200);
  await expect(await reset(a, other), 400, 'CODE_INVALID_OR_EXPIRED');
  console.log('PASS: MySQL full reset rollback, replay race, all-device revocation, retained cooldown and legacy link consumption.');
} catch (error) {
  // Never print assertions/driver payloads: they may include codes or credentials.
  console.error(`FAIL: MySQL OTP ${stage}; code=${safeError(error)}`); process.exitCode = 1;
} finally {
  Date.now = originalNow; crypto.randomInt = originalRandomInt; syncBuiltinESMExports();
  if (cleanupAllowed) {
    try {
      const db = pools[0];
      for (const email of emails) { const row = await db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email); if (row) ids.add(row.id); }
      await db.transaction(async () => {
        for (const id of ids) {
          for (const table of tables) await db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run(id);
          await db.prepare('DELETE FROM listener_accounts WHERE id=?').run(id);
        }
      });
      for (const id of ids) {
        assert.equal(await db.prepare('SELECT id FROM listener_accounts WHERE id=?').get(id), undefined);
        for (const table of tables) assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id=?`).get(id)).n, 0);
      }
      console.log('PASS: MySQL OTP fixture-only cleanup confirmed.');
    } catch (error) { console.error('FAIL: MySQL OTP fixture cleanup; code=' + safeError(error)); process.exitCode = 1; }
  }
  const closed = await Promise.allSettled(pools.map(db => db.close()));
  if (closed.some(result => result.status === 'rejected')) { console.error('FAIL: MySQL OTP pool cleanup'); process.exitCode = 1; }
}
