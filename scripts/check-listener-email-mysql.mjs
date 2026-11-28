// Real MySQL integration; never falls back to SQLite and never sends real mail.
// Prepare an isolated blackstone_test_* database with server/database.mjs
// mysqlSchema (including storage_guard row 1) using a separate DDL account.
// Run with a 0600 JSON file containing {host,port,user,password,database}:
// BLACKSTONE_TEST_MYSQL_CONFIG=/private/mysql-test.json node scripts/check-listener-email-mysql.mjs
// The test account needs SELECT/INSERT/UPDATE/DELETE only. No schema creation,
// DROP/TRUNCATE, production configuration defaults, or broad fixture deletion.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID, createHash, scryptSync } from 'node:crypto';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const origin = 'https://radio.example', password = 'mysql-fixture-old-password', newPassword = 'mysql-fixture-new-password';
const digest = value => createHash('sha256').update(value).digest('hex');
const runId = randomUUID().replaceAll('-', ''), fixtureEmails = new Set(), fixtureIds = new Set();
const tables = ['storage_guard', 'listener_accounts', 'listener_sessions', 'listener_email_status', 'listener_email_tokens'];
const pools = [], clients = [], requests = new Set(), gates = new Set(), messages = [];
let stage = 'configuration', databaseErrorCode = '', cleanupAllowed = false, sequence = 0, groups = 0;
const mailer = { enabled: true,
  verification: async (email, name, url) => messages.push({ email, name, url, purpose: 'verify' }),
  passwordReset: async (email, name, url) => messages.push({ email, name, url, purpose: 'reset' }),
};
function safeErrorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'TEST_FAILURE';
}
function configFromFile() {
  const filename = process.env.BLACKSTONE_TEST_MYSQL_CONFIG;
  assert.ok(filename, 'BLACKSTONE_TEST_MYSQL_CONFIG is required');
  const stat = fs.statSync(filename);
  assert.ok(stat.isFile() && (stat.mode & 0o077) === 0, 'configuration must be a private regular file');
  const input = JSON.parse(fs.readFileSync(filename, 'utf8'));
  assert.ok(input && typeof input === 'object' && !Array.isArray(input));
  assert.match(input.database || '', /^blackstone_test_[a-z0-9_]+$/);
  assert.ok(input.database.length <= 64);
  assert.ok(typeof input.user === 'string' && input.user.length > 0);
  assert.ok(typeof input.password === 'string');
  assert.ok(input.host === undefined || typeof input.host === 'string' && input.host.length > 0);
  const port = Number(input.port ?? 3306);
  assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
  // Deliberately whitelist connection fields. No URI, init SQL, database switch,
  // socket or custom driver options can override the adapter's selected schema.
  return { host: input.host || '127.0.0.1', port, user: input.user, password: input.password, database: input.database };
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function gate() {
  const value = { entered: deferred(), resume: deferred() }; gates.add(value); return value;
}
async function awaitEntered(value, running) {
  let timeout;
  try {
    await Promise.race([
      value.entered.promise,
      running.then(() => { throw new Error('request completed before its transaction gate'); }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('transaction gate timeout')), 15000); }),
    ]);
  } finally { clearTimeout(timeout); }
}
function makeClient(db) {
  const control = { beforeTransaction: null, afterWrite: null, failAfterWrite: null, failures: 0 };
  const wrapped = {
    driver: db.driver,
    prepare(sql) {
      const statement = db.prepare(sql), result = {};
      for (const mode of ['get', 'all', 'run']) result[mode] = async (...args) => {
        let value;
        try { value = await statement[mode](...args); }
        catch (error) { databaseErrorCode = safeErrorCode(error); throw error; }
        if (mode === 'run' && control.afterWrite && sql.startsWith(control.afterWrite.prefix)) {
          const paused = control.afterWrite; control.afterWrite = null;
          paused.gate.entered.resolve(); await paused.gate.resume.promise;
        }
        if (mode === 'run' && control.failAfterWrite && sql.startsWith(control.failAfterWrite)) {
          control.failAfterWrite = null; control.failures++;
          throw new Error('injected failure after actual MySQL write');
        }
        return value;
      };
      return result;
    },
    async transaction(task) {
      if (control.beforeTransaction) {
        const paused = control.beforeTransaction; control.beforeTransaction = null;
        paused.entered.resolve(); await paused.resume.promise;
      }
      try { return await db.transaction(task); }
      catch (error) { if (error.code) databaseErrorCode = safeErrorCode(error); throw error; }
    },
  };
  const client = { db, control, auth: createListenerAuth(wrapped, origin, mailer),
    restart() { this.auth = createListenerAuth(wrapped, origin, mailer); },
    call(action, body, { cookie = '', nativeToken = '', native = false, method = body === undefined ? 'GET' : 'POST' } = {}) {
      const running = this.auth.handle(new Request(origin + '/api/listener/' + action, {
        method, headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Sec-Fetch-Site': 'same-origin',
          'Content-Type': 'application/json', Cookie: cookie,
          ...(native || nativeToken ? { 'X-Blackstone-Client': 'ios' } : {}),
          ...(nativeToken ? { Authorization: 'Bearer ' + nativeToken } : {}),
        }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }), 'mysql-fixture-' + sequence++);
      requests.add(running); running.then(() => requests.delete(running), () => requests.delete(running));
      return running;
    },
  };
  clients.push(client); return client;
}
async function expect(response, status, body) {
  assert.equal(response.status, status);
  if (body !== undefined) assert.deepEqual(await response.json(), body);
  return response;
}
const invalid = response => expect(response, 400, { error: 'TOKEN_INVALID_OR_EXPIRED' });
const cookieFrom = response => { assert.ok(response.headers.get('Set-Cookie')); return response.headers.get('Set-Cookie').split(';')[0]; };
function fixtureEmail(label) {
  const email = `mysql-${runId}-${label}@example.invalid`; fixtureEmails.add(email); return email;
}
function mailToken(email, purpose) {
  const message = messages.findLast(item => item.email === email && item.purpose === purpose);
  assert.ok(message);
  const url = new URL(message.url);
  assert.equal(url.origin, origin); assert.equal(url.pathname, '/'); assert.equal(url.search, '');
  assert.match(url.hash, /^#account\?(verify|reset)=[0-9a-f]{64}$/);
  assert.ok(url.hash.startsWith('#account?' + purpose + '='));
  return url.hash.split('=')[1];
}
async function register(client, label) {
  const email = fixtureEmail(label);
  const response = await client.call('register', { email, password, displayName: 'MySQL听众', consent: true });
  await expect(response, 202, { emailVerificationRequired: true, email });
  assert.equal(response.headers.has('Set-Cookie'), false);
  const row = await client.db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
  assert.ok(row); fixtureIds.add(row.id);
  return { row, verify: mailToken(email, 'verify') };
}
async function setup(client, label) {
  const fixture = await register(client, label);
  await expect(await client.call('verify-email', { token: fixture.verify }), 200, { ok: true });
  const login = await expect(await client.call('login', { email: fixture.row.email, password }), 200);
  await expect(await client.call('forgot-password', { email: fixture.row.email }), 202, { ok: true });
  return { ...fixture, cookie: cookieFrom(login), reset: mailToken(fixture.row.email, 'reset') };
}
async function snapshot(db, id) {
  return {
    account: await db.prepare('SELECT * FROM listener_accounts WHERE id=?').get(id),
    status: await db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(id),
    tokens: await db.prepare('SELECT * FROM listener_email_tokens WHERE account_id=? ORDER BY token_hash').all(id),
    sessions: await db.prepare('SELECT * FROM listener_sessions WHERE account_id=? ORDER BY token').all(id),
  };
}
async function sessionCount(db, id) {
  return Number((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(id)).n);
}
function passed(label) { groups++; console.log('PASS: MySQL ' + label); }

try {
  const config = configFromFile();
  stage = 'read-only database/schema preflight';
  // Two adapter instances mean separate pools, AsyncLocalStorage and JS queues.
  // All cross-client ordering/replay protection must therefore use MySQL locks.
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(undefined, config); pools.push(db);
    assert.equal(db.driver, 'mysql');
    const selected = await db.prepare('SELECT DATABASE() AS name').get();
    assert.equal(selected.name, config.database); assert.match(selected.name, /^blackstone_test_[a-z0-9_]+$/);
    const definitions = await db.prepare('SELECT TABLE_NAME AS name, TABLE_TYPE AS type, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=?').all(selected.name);
    for (const name of tables) {
      const definition = definitions.find(row => row.name === name);
      assert.ok(definition, 'pre-create mysqlSchema in the isolated test database');
      assert.equal(definition.type, 'BASE TABLE', 'views could redirect writes outside the test schema');
      assert.equal(definition.engine, 'InnoDB');
    }
    assert.equal((await db.prepare('SELECT id FROM storage_guard WHERE id=1').get())?.id, 1);
    const columns = await db.prepare('SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? ORDER BY ORDINAL_POSITION').all(selected.name, 'listener_accounts');
    assert.deepEqual(columns.map(row => row.name), ['id', 'email', 'display_name', 'salt', 'hash', 'bio', 'avatar', 'created_at', 'consent_version']);
  }
  cleanupAllowed = true;
  const a = makeClient(pools[0]), b = makeClient(pools[1]);
  passed('isolated schema preflight; two independent connection pools');

  stage = 'legacy account and disabled registration compatibility';
  const legacy = { id: randomUUID(), email: fixtureEmail('legacy'), displayName: '旧版听众', bio: '保留简介', avatar: 'night', createdAt: 1700000000000 };
  fixtureIds.add(legacy.id);
  const salt = 'mysql-legacy-fixture-salt';
  const legacyHash = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
  // The pre-migration nine-value INSERT still works without a status row.
  await a.db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(legacy.id, legacy.email, legacy.displayName, salt, legacyHash, legacy.bio, legacy.avatar, legacy.createdAt, '2026-11-27');
  const legacyBefore = await a.db.prepare('SELECT * FROM listener_accounts WHERE id=?').get(legacy.id);
  for (const client of [a, b]) {
    const logged = await expect(await client.call('login', { email: legacy.email, password }), 200);
    const user = (await logged.json()).user;
    assert.equal(user.emailVerified, false); assert.equal(user.id, legacy.id);
    assert.equal(user.displayName, legacy.displayName); assert.equal(user.bio, legacy.bio);
    assert.equal(user.avatar, legacy.avatar); assert.equal(user.createdAt, legacy.createdAt);
  }
  assert.equal(await b.db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(legacy.id), undefined);
  mailer.enabled = false;
  const offEmail = fixtureEmail('disabled');
  const off = await expect(await a.call('register', { email: offEmail, password, displayName: '关闭邮件', consent: true }), 201);
  assert.equal((await off.json()).user.emailVerified, false);
  await expect(await b.call('session', undefined, { cookie: cookieFrom(off) }), 200);
  mailer.enabled = true;
  await expect(await b.call('login', { email: offEmail, password }), 200);
  assert.deepEqual(await b.db.prepare('SELECT * FROM listener_accounts WHERE id=?').get(legacy.id), legacyBefore);
  passed('legacy profiles/passwords and nine-value inserts; feature-off registration');

  stage = 'verification, expiry, cooldown and recovery';
  const basic = await register(a, 'basic');
  const tokenRow = await b.db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=?').get(digest(basic.verify));
  assert.equal(tokenRow.account_id, basic.row.id); assert.equal(tokenRow.purpose, 'verify');
  assert.equal(tokenRow.expires - tokenRow.created_at, 24 * 3600000);
  assert.ok(!JSON.stringify(tokenRow).includes(basic.verify));
  assert.equal(await sessionCount(b.db, basic.row.id), 0);
  await expect(await b.call('login', { email: basic.row.email, password }), 403, { error: 'EMAIL_NOT_VERIFIED' });
  mailer.enabled = false;
  await expect(await b.call('login', { email: basic.row.email, password }), 403, { error: 'EMAIL_NOT_VERIFIED' });
  await expect(await b.call('login', { email: legacy.email, password }), 200);
  mailer.enabled = true;
  const mailCount = messages.length;
  await expect(await b.call('resend-verification', { email: basic.row.email }), 202, { ok: true });
  assert.equal(messages.length, mailCount, 'persistent cooldown works across pools/handlers');
  await expect(await a.call('verify-email'), 405);
  await invalid(await a.call('verify-email', { token: basic.verify, accountId: legacy.id }));
  await invalid(await a.call('reset-password', { token: basic.verify, password: newPassword }));
  await a.db.prepare('UPDATE listener_email_tokens SET expires=? WHERE token_hash=?').run(Date.now() - 1, digest(basic.verify));
  await invalid(await b.call('verify-email', { token: basic.verify }));
  await a.db.prepare('UPDATE listener_email_tokens SET expires=? WHERE token_hash=?').run(Date.now() + 3600000, digest(basic.verify));
  const verified = await expect(await b.call('verify-email', { token: basic.verify }), 200, { ok: true });
  assert.equal(verified.headers.has('Set-Cookie'), false); assert.equal(await sessionCount(a.db, basic.row.id), 0);
  await invalid(await a.call('verify-email', { token: basic.verify }));
  const webLogin = await expect(await a.call('login', { email: basic.row.email, password }), 200);
  assert.equal((await webLogin.json()).user.emailVerified, true);
  const webCookie = cookieFrom(webLogin);
  const nativeLogin = await expect(await b.call('login', { email: basic.row.email, password }, { native: true }), 200);
  const nativeToken = (await nativeLogin.json()).token; assert.match(nativeToken, /^[0-9a-f]{64}$/);
  await expect(await a.call('profile', { displayName: '更新昵称', bio: '数据库保留资料', avatar: 'echo' }, { cookie: webCookie }), 200);
  const known = await a.call('forgot-password', { email: basic.row.email });
  const unknown = await b.call('forgot-password', { email: fixtureEmail('unknown') });
  await expect(known, 202, { ok: true }); await expect(unknown, 202, { ok: true });
  assert.deepEqual(Object.fromEntries(known.headers), Object.fromEntries(unknown.headers));
  const reset = mailToken(basic.row.email, 'reset');
  const storedReset = await b.db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=?').get(digest(reset));
  assert.equal(storedReset.expires - storedReset.created_at, 30 * 60000);
  await invalid(await b.call('verify-email', { token: reset }));
  await invalid(await b.call('reset-password', { token: reset, accountId: legacy.id, password: newPassword }));
  await a.db.prepare('UPDATE listener_email_tokens SET expires=? WHERE token_hash=?').run(Date.now() - 1, digest(reset));
  await invalid(await b.call('reset-password', { token: reset, password: newPassword }));
  await a.db.prepare('UPDATE listener_email_tokens SET expires=? WHERE token_hash=?').run(Date.now() + 1800000, digest(reset));
  await expect(await b.call('reset-password', { token: reset, password: newPassword }), 200, { ok: true });
  await invalid(await a.call('reset-password', { token: reset, password }));
  assert.equal(await sessionCount(a.db, basic.row.id), 0);
  await expect(await a.call('session', undefined, { cookie: webCookie }), 401);
  await expect(await b.call('session', undefined, { nativeToken }), 401);
  await expect(await a.call('login', { email: basic.row.email, password }), 401);
  const resetUser = (await (await expect(await b.call('login', { email: basic.row.email, password: newPassword }), 200)).json()).user;
  assert.equal(resetUser.emailVerified, true); assert.equal(resetUser.displayName, '更新昵称');
  assert.equal(resetUser.bio, '数据库保留资料'); assert.equal(resetUser.avatar, 'echo');
  // Reset is also proof of mailbox ownership for an account still pending.
  const pending = await register(a, 'reset-pending');
  await expect(await b.call('forgot-password', { email: pending.row.email }), 202);
  await expect(await b.call('reset-password', { token: mailToken(pending.row.email, 'reset'), password: newPassword }), 200);
  await invalid(await a.call('verify-email', { token: pending.verify }));
  const pendingUser = (await (await expect(await a.call('login', { email: pending.row.email, password: newPassword }), 200)).json()).user;
  assert.equal(pendingUser.emailVerified, true);
  passed('verification/replay/expiry/purpose/account checks, cross-pool cooldown, uniform forgot, reset and all-device revocation');

  stage = 'concurrent verification consumption across pools';
  const verifyRace = await register(a, 'verify-race');
  const consumptionGate = gate();
  a.control.afterWrite = { prefix: 'DELETE FROM listener_email_tokens WHERE token_hash=', gate: consumptionGate };
  const firstVerify = a.call('verify-email', { token: verifyRace.verify });
  let secondVerify;
  try {
    await awaitEntered(consumptionGate, firstVerify);
    // A has deleted the token but not committed. B must see the committed
    // preimage, never an uncommitted delete or a prematurely verified status.
    assert.ok(await b.db.prepare('SELECT token_hash FROM listener_email_tokens WHERE token_hash=?').get(digest(verifyRace.verify)));
    assert.equal((await b.db.prepare('SELECT verified_at FROM listener_email_status WHERE account_id=?').get(verifyRace.row.id)).verified_at, null);
    secondVerify = b.call('verify-email', { token: verifyRace.verify });
  } finally { consumptionGate.resume.resolve(); }
  const verifyResults = await Promise.all([firstVerify, secondVerify]);
  assert.deepEqual(verifyResults.map(response => response.status), [200, 400]);
  verifyResults.forEach(response => assert.equal(response.headers.has('Set-Cookie'), false));
  assert.equal(await sessionCount(b.db, verifyRace.row.id), 0);
  passed('concurrent verification has one winner; uncommitted writes remain invisible');

  stage = 'concurrent reset consumption across pools';
  const replay = await setup(a, 'reset-replay');
  const responses = await Promise.all([
    a.call('reset-password', { token: replay.reset, password: newPassword }),
    b.call('reset-password', { token: replay.reset, password: newPassword + '-other' }),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
  const winningPassword = responses[0].status === 200 ? newPassword : newPassword + '-other';
  assert.equal(await sessionCount(b.db, replay.row.id), 0);
  await expect(await a.call('login', { email: replay.row.email, password: winningPassword }), 200);
  await invalid(await b.call('reset-password', { token: replay.reset, password }));
  passed('concurrent reset has one winner across independent pools');

  stage = 'old-password login race: reset commits first';
  const first = await setup(a, 'reset-first');
  const loginGate = gate(); a.control.beforeTransaction = loginGate;
  const staleLogin = a.call('login', { email: first.row.email, password });
  try {
    // Old password already passed scrypt. B commits reset before A's locking
    // recheck/session issuance transaction is allowed to enter.
    await awaitEntered(loginGate, staleLogin);
    await expect(await b.call('reset-password', { token: first.reset, password: newPassword }), 200);
  } finally { loginGate.resume.resolve(); }
  const rejectedLogin = await expect(await staleLogin, 401, { error: 'INVALID_CREDENTIALS' });
  assert.equal(rejectedLogin.headers.has('Set-Cookie'), false);
  assert.equal(await sessionCount(b.db, first.row.id), 0);
  await expect(await b.call('session', undefined, { cookie: first.cookie }), 401);
  await expect(await a.call('login', { email: first.row.email, password: newPassword }), 200);
  passed('reset-first race rejects already-hashed old-password login');

  stage = 'old-password login race: login commits first';
  const second = await setup(a, 'login-first');
  const resetGate = gate(); a.control.beforeTransaction = resetGate;
  const delayedReset = a.call('reset-password', { token: second.reset, password: newPassword });
  let winningLogin;
  try {
    await awaitEntered(resetGate, delayedReset);
    winningLogin = await expect(await b.call('login', { email: second.row.email, password }), 200);
  } finally { resetGate.resume.resolve(); }
  await expect(await delayedReset, 200);
  assert.equal(await sessionCount(b.db, second.row.id), 0);
  await expect(await b.call('session', undefined, { cookie: cookieFrom(winningLogin) }), 401);
  await expect(await a.call('session', undefined, { cookie: second.cookie }), 401);
  passed('login-first race revokes both the existing and newly issued sessions');

  stage = 'reset transaction rollback after all writes';
  const rollback = await setup(a, 'rollback-reset');
  const beforeReset = await snapshot(b.db, rollback.row.id);
  // Throw only AFTER MySQL has consumed the token, changed the password,
  // deleted all sessions/tokens and written email status in one transaction.
  a.control.failAfterWrite = 'UPDATE listener_email_status SET verified_at=';
  const previousFailures = a.control.failures;
  await expect(await a.call('reset-password', { token: rollback.reset, password: newPassword }), 503);
  assert.equal(a.control.failures, previousFailures + 1, 'failure injection must actually run');
  assert.deepEqual(await snapshot(b.db, rollback.row.id), beforeReset);
  await expect(await b.call('session', undefined, { cookie: rollback.cookie }), 200);
  await expect(await b.call('reset-password', { token: rollback.reset, password: newPassword }), 200);
  assert.equal(await sessionCount(a.db, rollback.row.id), 0);
  passed('reset rollback restores password, token, email status and every session');

  stage = 'verification transaction rollback after status update';
  const rollbackVerify = await register(a, 'rollback-verify');
  const beforeVerify = await snapshot(b.db, rollbackVerify.row.id);
  a.control.failAfterWrite = 'UPDATE listener_email_status SET verified_at=';
  const verifyFailures = a.control.failures;
  await expect(await a.call('verify-email', { token: rollbackVerify.verify }), 503);
  assert.equal(a.control.failures, verifyFailures + 1);
  assert.deepEqual(await snapshot(b.db, rollbackVerify.row.id), beforeVerify);
  await expect(await b.call('login', { email: rollbackVerify.row.email, password }), 403);
  await expect(await b.call('verify-email', { token: rollbackVerify.verify }), 200);
  passed('verification rollback restores pending status and reusable token');

  stage = 'legacy reset verifies ownership without changing profile';
  await expect(await a.call('forgot-password', { email: legacy.email }), 202);
  await expect(await b.call('reset-password', { token: mailToken(legacy.email, 'reset'), password: newPassword }), 200);
  const legacyAfter = await b.db.prepare('SELECT * FROM listener_accounts WHERE id=?').get(legacy.id);
  assert.deepEqual({ ...legacyAfter, salt: legacyBefore.salt, hash: legacyBefore.hash }, legacyBefore);
  const legacyStatus = await a.db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(legacy.id);
  assert.ok(legacyStatus.verified_at > 0); assert.equal(legacyStatus.verification_required, 0);
  assert.equal(await sessionCount(a.db, legacy.id), 0);
  b.restart();
  const legacyUser = (await (await expect(await b.call('login', { email: legacy.email, password: newPassword }), 200)).json()).user;
  assert.equal(legacyUser.emailVerified, true); assert.equal(legacyUser.displayName, legacy.displayName);
  passed('legacy reset creates verified status and preserves original profile');
} catch (error) {
  // Assertion objects and driver errors can include raw tokens, credentials,
  // recipients or SQL arguments. Only fixed stage labels and safe codes escape.
  console.error(`FAIL: MySQL ${stage}; code=${safeErrorCode(error)}${databaseErrorCode ? '; database_code=' + databaseErrorCode : ''}`);
  process.exitCode = 1;
} finally {
  for (const paused of gates) paused.resume.resolve();
  await Promise.allSettled([...requests]);
  if (cleanupAllowed) {
    try {
      const db = pools[0];
      // Recover IDs even if a registration committed before its assertion failed.
      for (const email of fixtureEmails) {
        const row = await db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email);
        if (row) fixtureIds.add(row.id);
      }
      await db.transaction(async () => {
        for (const id of fixtureIds) {
          for (const table of ['listener_sessions', 'listener_email_tokens', 'listener_email_status']) await db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run(id);
          await db.prepare('DELETE FROM listener_accounts WHERE id=?').run(id);
        }
      });
      for (const id of fixtureIds) {
        assert.equal(await db.prepare('SELECT id FROM listener_accounts WHERE id=?').get(id), undefined);
        for (const table of ['listener_sessions', 'listener_email_tokens', 'listener_email_status']) assert.equal(Number((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id=?`).get(id)).n), 0);
      }
      console.log('PASS: MySQL cleanup removed only this run\'s fixtures');
    } catch (error) {
      console.error('FAIL: MySQL fixture cleanup; code=' + safeErrorCode(error)); process.exitCode = 1;
    }
  }
  const closed = await Promise.allSettled(pools.map(db => db.close()));
  if (closed.some(result => result.status === 'rejected')) { console.error('FAIL: MySQL connection cleanup'); process.exitCode = 1; }
}
if (!process.exitCode) console.log(`PASS: ${groups} real MySQL test groups completed; fixture cleanup confirmed; no real email sent.`);
