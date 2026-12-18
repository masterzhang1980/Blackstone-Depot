// Real handler/database tests. No provider network, production data or secrets.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase, listenerEmailCodesMysqlSchema } from '../server/database.mjs';

const origin = 'https://radio.example', password = 'test-only-listener-password', newPassword = password + '-changed';
const options = { codeSecret: 'explicit-test-only-otp-secret-'.repeat(3) };
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
let sequence = 0;
const call = (auth, action, input, extra = {}) => auth.handle(new Request(origin + '/api/listener/' + action, {
  method: input === undefined ? 'GET' : 'POST',
  headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json', ...extra },
  ...(input === undefined ? {} : { body: JSON.stringify(input) }),
}), 'code-fixture-' + sequence++);
const expect = async (response, status, body) => {
  assert.equal(response.status, status);
  if (body) assert.deepEqual(await response.json(), body);
  return response;
};
const invalid = response => expect(response, 400, { error: 'CODE_INVALID_OR_EXPIRED' });
const exhausted = response => expect(response, 400, { error: 'CODE_ATTEMPTS_EXCEEDED' });

if (process.argv[2] === '--attempt-worker') {
  // Each worker has its own process, SQLite connection, auth maps and queue.
  const [file, email, code, now] = process.argv.slice(3);
  Date.now = () => Number(now);
  const db = openDatabase(file), auth = createListenerAuth(db, origin, { enabled: false }, options);
  process.send({ ready: true });
  process.once('message', async () => {
    try {
      const errors = [];
      for (let i = 0; i < 3; i++) {
        const response = await call(auth, 'verify-email', { email, code });
        assert.equal(response.status, 400); errors.push((await response.json()).error);
      }
      process.send({ errors });
    } catch { process.exitCode = 1; }
    finally { await db.close(); process.disconnect(); }
  });
} else {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-email-codes-')), file = path.join(temp, 'test.sqlite');
  const originalNow = Date.now, originalRandomInt = crypto.randomInt, originalError = console.error;
  let now = originalNow(), db, other;
  const sent = [], workers = [];
  const mailer = { enabled: true,
    verification: async (email, name, code) => sent.push({ email, name, code, purpose: 'verify' }),
    passwordReset: async (email, name, code) => sent.push({ email, name, code, purpose: 'reset' }),
  };
  const messages = (email, purpose) => sent.filter(mail => mail.email === email && mail.purpose === purpose);
  const latest = (email, purpose = 'verify') => messages(email, purpose).at(-1).code;
  const wrong = code => code === '999999' ? '999998' : '999999';
  const authFor = (database = db, provider = mailer, config = options) => createListenerAuth(database, origin, provider, config);
  const rowFor = email => db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
  const challengeFor = (email, purpose = 'verify') => db.prepare('SELECT * FROM listener_email_codes WHERE email=? AND purpose=? ORDER BY created_at DESC LIMIT 1').get(email, purpose);
  const register = async (email, auth = authFor()) => {
    const response = await call(auth, 'register', { email, password, displayName: '验证码测试', consent: true });
    await expect(response, 201);
    assert.equal(response.headers.has('Set-Cookie'), true);
    // Explicitly exercise the retained legacy verification API; registration
    // itself must neither create a challenge nor contact the mail provider.
    await expect(await call(auth, 'resend-verification', { email }), 202);
    return rowFor(email.trim().toLowerCase());
  };
  const requestCode = async (email, purpose = 'verify', auth = authFor()) =>
    expect(await call(auth, purpose === 'verify' ? 'resend-verification' : 'forgot-password', { email }), 202, { ok: true });
  const verify = (email, code = latest(email), auth = authFor()) => call(auth, 'verify-email', { email, code });
  const reset = (email, code = latest(email, 'reset'), auth = authFor()) => call(auth, 'reset-password', { email, code, password: newPassword });
  const legacyToken = async (row, purpose, expires = now + 600000) => {
    const raw = crypto.randomBytes(32).toString('hex');
    await db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(digest(raw), row.id, purpose, expires, now - 60001);
    return raw;
  };
  async function fixedRandom(values, task) {
    crypto.randomInt = (min, max) => {
      assert.equal(min, 0); assert.equal(max, 1000000);
      assert.ok(values.length, 'unexpected RNG invocation');
      return values.shift();
    };
    syncBuiltinESMExports();
    try { await task(); assert.equal(values.length, 0); }
    finally { crypto.randomInt = originalRandomInt; syncBuiltinESMExports(); }
  }
  try {
    Date.now = () => now;
    // An old database can upgrade without rewriting its account or link token.
    const seed = new DatabaseSync(file);
    seed.exec(`CREATE TABLE listener_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);
      CREATE TABLE listener_email_tokens (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, purpose TEXT NOT NULL, expires INTEGER NOT NULL, created_at INTEGER NOT NULL);`);
    const oldAccount = ['legacy-id', 'legacy@example.com', '老听众', 'fixture-salt', crypto.scryptSync(password, 'fixture-salt', 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex'), '保留资料', 'night', now, '2026-11-27'];
    const oldLink = 'a'.repeat(64);
    seed.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(...oldAccount);
    seed.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(digest(oldLink), oldAccount[0], 'verify', now + 600000, now - 60001);
    seed.close();
    db = openDatabase(file); other = openDatabase(file);
    assert.deepEqual(Object.values(await rowFor(oldAccount[1])), oldAccount);
    assert.equal((await db.prepare('PRAGMA table_info(listener_accounts)').all()).length, 9);
    assert.ok(await db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=?').get(digest(oldLink)));
    assert.equal(listenerEmailCodesMysqlSchema.length, 1);
    assert.match(listenerEmailCodesMysqlSchema[0], /^CREATE TABLE IF NOT EXISTS listener_email_codes /);
    assert.throws(() => createListenerAuth(db, origin, mailer), /require codeSecret/);
    assert.throws(() => createListenerAuth(db, origin, mailer, { codeSecret: '' }), /require codeSecret/);
    assert.throws(() => createListenerAuth(db, origin, mailer, { codeSecret: 'x'.repeat(31) }), /at least 32/);
    assert.doesNotThrow(() => createListenerAuth(db, origin, mailer, { codeSecret: 'x'.repeat(32) }));
    const disabled = createListenerAuth(db, origin);
    await expect(await call(disabled, 'forgot-password', { email: oldAccount[1] }), 503);
    await expect(await call(disabled, 'login', { email: oldAccount[1], password }), 200);
    for (const enabled of [false, true]) await expect(await call(authFor(db, { ...mailer, enabled }), 'config'), 200, {
      emailVerificationEnabled: false, emailPasswordResetEnabled: enabled, emailVerificationMethod: 'code', emailCodeLength: 6, emailCodeExpiresIn: 600,
    });
    await expect(await call(disabled, 'verify-email', { token: oldLink }), 200);
    await expect(await call(disabled, 'verify-email', { token: oldLink }), 400, { error: 'TOKEN_INVALID_OR_EXPIRED' });
    const toggled = { ...mailer, enabled: false }, noSecret = createListenerAuth(db, origin, toggled);
    toggled.enabled = true;
    const beforeToggle = sent.length;
    await expect(await call(noSecret, 'register', { email: 'missing-secret@example.com', password, displayName: '密钥测试', consent: true }), 201);
    assert.ok(await rowFor('missing-secret@example.com'), 'registration does not depend on the mail issuance secret');
    assert.equal(sent.length, beforeToggle);
    const withSecretMailer = { ...mailer, enabled: false }, withSecret = authFor(db, withSecretMailer);
    withSecretMailer.enabled = true;
    await register('explicit-secret@example.com', withSecret);
    assert.match(latest('explicit-secret@example.com'), /^[0-9]{6}$/);
    console.log('PASS: additive migration, untouched legacy account/link, disabled legacy login, required secret and API config.');

    const zeroEmail = 'zero@example.com';
    await fixedRandom([7], async () => register(' ZERO@Example.com '));
    const zero = await challengeFor(zeroEmail);
    assert.equal(latest(zeroEmail), '000007'); assert.equal(sent.at(-1).name, '验证码测试');
    assert.equal(zero.expires - zero.created_at, 600000); assert.equal(zero.attempts, 0);
    assert.match(zero.code_hash, /^[0-9a-f]{64}$/); assert.notEqual(zero.code_hash, digest('000007'));
    assert.ok(!Object.values(zero).includes('000007'));
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_tokens WHERE account_id=?').get(zero.account_id)).n, 0);
    for (const code of [7, '00007', '0000007', ' 000007', '１２３４５６', null])
      await expect(await verify(zeroEmail, code), 400, { error: 'INVALID_CODE' });
    assert.equal((await challengeFor(zeroEmail)).attempts, 0, 'malformed input is not a six-digit guess');
    await expect(await call(authFor(), 'login', { email: zeroEmail, password }), 200);
    await invalid(await verify('unknown@example.com', '000007'));
    await invalid(await verify(zeroEmail, '000007', authFor(other, mailer, { codeSecret: 'another-explicit-fixture-secret'.repeat(2) })));
    assert.equal((await challengeFor(zeroEmail)).attempts, 1, 'wrong secret cannot authenticate a valid code');
    await expect(await verify(' ZERO@EXAMPLE.COM ', '000007'), 200, { ok: true });
    await invalid(await verify(zeroEmail, '000007'));
    console.log('PASS: leading zeros, normalized mailbox, keyed hash, strict code syntax, single use and login without verification.');

    await fixedRandom([123456, 654321, 432100], async () => {
      await register('alice@example.com'); await register('bob@example.com');
      await requestCode('alice@example.com', 'reset');
    });
    await invalid(await verify('bob@example.com', latest('alice@example.com')));
    await invalid(await reset('alice@example.com', latest('alice@example.com')));
    await invalid(await verify('alice@example.com', latest('alice@example.com', 'reset')));
    // A database hash copied from another account/purpose must not authenticate.
    const alice = await challengeFor('alice@example.com'), bob = await challengeFor('bob@example.com');
    await db.prepare('UPDATE listener_email_codes SET code_hash=? WHERE id=?').run(alice.code_hash, bob.id);
    await invalid(await verify('bob@example.com', latest('alice@example.com')));
    await db.prepare('UPDATE listener_email_codes SET code_hash=? WHERE id=?').run(bob.code_hash, bob.id);
    await expect(await verify('bob@example.com'), 200);
    const aliceReset = await challengeFor('alice@example.com', 'reset');
    await db.prepare('UPDATE listener_email_codes SET code_hash=? WHERE id=?').run(alice.code_hash, aliceReset.id);
    await invalid(await reset('alice@example.com', latest('alice@example.com')));
    await db.prepare('UPDATE listener_email_codes SET code_hash=? WHERE id=?').run(aliceReset.code_hash, aliceReset.id);
    await expect(await reset('alice@example.com'), 200);
    await invalid(await verify('alice@example.com'));
    console.log('PASS: email/purpose binding including hash transplant rejection; reset verifies pending ownership and retires verification codes.');

    await register('attempts@example.com');
    const attemptAuth = authFor(), bad = wrong(latest('attempts@example.com'));
    const attempts = await Promise.all(Array.from({ length: 12 }, () => verify('attempts@example.com', bad, attemptAuth)));
    const errors = await Promise.all(attempts.map(async response => { assert.equal(response.status, 400); return (await response.json()).error; }));
    assert.equal(errors.filter(error => error === 'CODE_INVALID_OR_EXPIRED').length, 4);
    assert.equal(errors.filter(error => error === 'CODE_ATTEMPTS_EXCEEDED').length, 8);
    assert.equal((await challengeFor('attempts@example.com')).attempts, 5);
    await exhausted(await verify('attempts@example.com'));
    await db.close(); await other.close(); db = openDatabase(file); other = openDatabase(file);
    await exhausted(await verify('attempts@example.com', latest('attempts@example.com'), authFor(other)));
    assert.equal((await challengeFor('attempts@example.com')).attempts, 5);

    await register('handles@example.com');
    const handleGuesses = await Promise.all(Array.from({ length: 10 }, (_, i) => verify('handles@example.com', wrong(latest('handles@example.com')), authFor(i % 2 ? db : other))));
    assert.ok(handleGuesses.every(response => response.status === 400));
    assert.equal((await challengeFor('handles@example.com')).attempts, 5);
    await register('processes@example.com');
    const childErrors = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), ['--attempt-worker', file, 'processes@example.com', wrong(latest('processes@example.com')), String(now)], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      workers.push(child);
      let received;
      const timer = setTimeout(() => { child.kill(); reject(new Error('attempt worker timed out')); }, 15000);
      child.on('error', reject);
      child.on('message', message => {
        if (message.ready) {
          child.readyForGuesses = true;
          if (workers.length === 4 && workers.every(worker => worker.readyForGuesses)) workers.forEach(worker => worker.send('go'));
        } else received = message.errors;
      });
      child.on('exit', code => { clearTimeout(timer); if (code === 0 && received) resolve(received); else reject(new Error('attempt worker failed')); });
    })));
    assert.equal(childErrors.flat().filter(error => error === 'CODE_INVALID_OR_EXPIRED').length, 4);
    assert.equal(childErrors.flat().filter(error => error === 'CODE_ATTEMPTS_EXCEEDED').length, 8);
    assert.equal((await challengeFor('processes@example.com')).attempts, 5);
    await exhausted(await verify('processes@example.com'));
    await register('reset-attempts@example.com'); await requestCode('reset-attempts@example.com', 'reset');
    const resetCode = latest('reset-attempts@example.com', 'reset');
    await expect(await call(authFor(), 'reset-password', { email: 'reset-attempts@example.com', code: resetCode, password: 'short' }), 400, { error: 'INVALID_PASSWORD' });
    assert.equal((await challengeFor('reset-attempts@example.com', 'reset')).attempts, 0);
    for (let i = 0; i < 5; i++) {
      const response = await reset('reset-attempts@example.com', wrong(resetCode), authFor(i % 2 ? db : other));
      await (i < 4 ? invalid(response) : exhausted(response));
    }
    await exhausted(await reset('reset-attempts@example.com', resetCode));
    assert.equal((await challengeFor('reset-attempts@example.com', 'reset')).attempts, 5);
    console.log('PASS: parallel five-guess cap, failure increments committed, separate SQLite handles/processes and reopen persistence.');

    await fixedRandom([42], async () => register('resend@example.com'));
    const firstCode = latest('resend@example.com'), firstChallenge = await challengeFor('resend@example.com');
    now += 59999; await requestCode('resend@example.com', 'verify', authFor(other));
    assert.equal(messages('resend@example.com', 'verify').length, 1);
    now++;
    await fixedRandom([42, 43], async () => {
      const requested = await Promise.all([requestCode('resend@example.com'), requestCode('resend@example.com', 'verify', authFor(other))]);
      assert.equal(requested.length, 2);
    });
    assert.equal(messages('resend@example.com', 'verify').length, 2);
    assert.equal(latest('resend@example.com'), '000043', 'resend rerolls accidental reuse');
    assert.ok((await db.prepare('SELECT invalidated_at FROM listener_email_codes WHERE id=?').get(firstChallenge.id)).invalidated_at);
    await invalid(await verify('resend@example.com', firstCode));
    await expect(await verify('resend@example.com'), 200);
    await register('expiry@example.com');
    const expires = (await challengeFor('expiry@example.com')).expires;
    now = expires;
    await invalid(await verify('expiry@example.com'));
    assert.equal((await challengeFor('expiry@example.com')).attempts, 0);
    await requestCode('expiry@example.com');
    assert.equal((await challengeFor('expiry@example.com')).attempts, 0);
    await expect(await verify('expiry@example.com'), 200);
    now += 60000;
    await requestCode('attempts@example.com');
    assert.equal((await challengeFor('attempts@example.com')).attempts, 0, 'new challenge starts a fresh budget after cooldown');
    await expect(await verify('attempts@example.com'), 200);
    console.log('PASS: exact 60-second cooldown, concurrent resend, collision reroll, invalidation, exact ten-minute expiry and new challenge recovery.');

    for (const purpose of ['verify', 'reset']) {
      const email = `hourly-${purpose}@example.com`;
      await register(email);
      if (purpose === 'reset') await requestCode(email, purpose);
      const start = now;
      for (let count = 1; count <= 5; count++) {
        if (count > 1) { now += 60000; await requestCode(email, purpose, authFor(other)); }
        assert.equal(messages(email, purpose).length, count);
        if (purpose === 'reset') await expect(await reset(email), 200);
      }
      now += 60000;
      await db.close(); db = openDatabase(file);
      await requestCode(email, purpose);
      assert.equal(messages(email, purpose).length, 5, 'restarts/consumption must not reset rolling quota');
      now = start + 3600000 - 1;
      await requestCode(email, purpose);
      assert.equal(messages(email, purpose).length, 5);
      now++;
      await requestCode(email, purpose);
      assert.equal(messages(email, purpose).length, 6, 'oldest send exits the rolling hour at boundary');
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE email=? AND purpose=?').get(email, purpose)).n, 6);
    }
    const unknownCount = sent.length;
    await requestCode('unknown@example.com'); await requestCode('unknown@example.com', 'reset');
    assert.equal(sent.length, unknownCount);
    console.log('PASS: five sends per rolling hour per account/purpose persist through expiry, reset consumption and restarts; uniform request responses.');

    const revocation = await register('revocation@example.com');
    await expect(await verify(revocation.email), 200);
    const login = await expect(await call(authFor(), 'login', { email: revocation.email, password }), 200);
    const cookie = login.headers.get('Set-Cookie').split(';')[0];
    const native = await expect(await call(authFor(), 'login', { email: revocation.email, password }, { 'X-Blackstone-Client': 'ios' }), 200);
    const nativeToken = (await native.json()).token;
    await requestCode(revocation.email, 'reset');
    const oldReset = await legacyToken(revocation, 'reset'), oldVerify = await legacyToken(revocation, 'verify');
    const raced = await Promise.all([reset(revocation.email, latest(revocation.email, 'reset'), authFor(db)), reset(revocation.email, latest(revocation.email, 'reset'), authFor(other))]);
    assert.deepEqual(raced.map(response => response.status).sort(), [200, 400]);
    for (const table of ['listener_sessions', 'listener_email_tokens'])
      assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id=?`).get(revocation.id)).n, 0);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE account_id=? AND invalidated_at IS NULL').get(revocation.id)).n, 0);
    await expect(await call(authFor(), 'session', undefined, { Cookie: cookie }), 401);
    await expect(await call(authFor(), 'session', undefined, { 'X-Blackstone-Client': 'ios', Authorization: 'Bearer ' + nativeToken }), 401);
    await expect(await call(authFor(), 'reset-password', { token: oldReset, password }), 400);
    await expect(await call(authFor(), 'verify-email', { token: oldVerify }), 400);
    await expect(await call(authFor(), 'login', { email: revocation.email, password }), 401);
    await expect(await call(authFor(), 'login', { email: revocation.email, password: newPassword }), 200);
    await invalid(await reset(revocation.email));

    const old = await register('legacy-links@example.com');
    const expiredLink = await legacyToken(old, 'verify', now);
    await expect(await call(authFor(), 'verify-email', { token: expiredLink }), 400, { error: 'TOKEN_INVALID_OR_EXPIRED' });
    const verifyLink = await legacyToken(old, 'verify');
    await expect(await call(authFor(), 'reset-password', { token: verifyLink, password: newPassword }), 400);
    await expect(await call(authFor(), 'verify-email', { token: verifyLink, email: zeroEmail }), 400);
    await expect(await call(authFor(), 'verify-email', { token: verifyLink }), 200);
    await invalid(await verify(old.email));
    await requestCode(old.email, 'reset');
    const resetLink = await legacyToken(old, 'reset');
    await expect(await call(authFor(), 'reset-password', { token: resetLink, password: newPassword }), 200);
    await invalid(await reset(old.email));
    await expect(await call(authFor(), 'reset-password', { token: resetLink, password }), 400);
    await expect(await call(authFor(), 'login', { email: old.email, password: newPassword }), 200);
    console.log('PASS: concurrent reset has one winner, all web/native sessions and pending code/link challenges revoked, legacy verify/reset accepted until expiry.');

    const logs = [], failingMailer = { enabled: true, verification: async () => { throw new Error('private-provider-payload'); } };
    console.error = (...args) => logs.push(args);
    await register('delivery-failed@example.com', authFor(db, failingMailer));
    console.error = originalError;
    assert.deepEqual(logs, [['LISTENER_EMAIL_DELIVERY_FAILED']]);
    const failedDelivery = await challengeFor('delivery-failed@example.com');
    assert.ok(failedDelivery); await requestCode('delivery-failed@example.com');
    assert.equal((await challengeFor('delivery-failed@example.com')).id, failedDelivery.id, 'delivery failure retains cooldown');
    console.log('PASS: failed mail delivery preserves challenge/cooldown with redacted diagnostics.');

    const superseded = await register('superseded@example.com');
    const verifyLinkBeforeResend = await legacyToken(superseded, 'verify');
    const resetLinkBeforeResend = await legacyToken(superseded, 'reset');
    now += 60000;
    await requestCode(superseded.email);
    await expect(await call(authFor(), 'verify-email', { token: verifyLinkBeforeResend }), 400, { error: 'TOKEN_INVALID_OR_EXPIRED' });
    assert.ok(await db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=?').get(digest(resetLinkBeforeResend)), 'verification resend preserves other-purpose links');
    await expect(await call(authFor(), 'reset-password', { token: resetLinkBeforeResend, password: newPassword }), 200);
    now += 86400001;
    await requestCode(superseded.email, 'reset');
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE account_id=?').get(superseded.id)).n, 1, 'issuance prunes expired history older than 24h');
    now += 60000;
    await requestCode(superseded.email, 'reset');
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE account_id=?').get(superseded.id)).n, 2, 'recent quota history remains retained');
    console.log('PASS: replacement retires same-purpose legacy links and prunes only expired history older than 24 hours.');
  } finally {
    Date.now = originalNow; crypto.randomInt = originalRandomInt; syncBuiltinESMExports(); console.error = originalError;
    workers.forEach(worker => { if (worker.exitCode === null) worker.kill(); });
    await db?.close(); await other?.close(); fs.rmSync(temp, { recursive: true, force: true });
  }
}
