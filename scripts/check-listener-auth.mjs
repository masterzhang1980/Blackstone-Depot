// Real asynchronous SQLite adapter + real listener HTTP handler; no mail network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-listener-test-'));
const origin = 'https://radio.example', file = path.join(temp, 'test.sqlite');
const password = 'correct horse battery staple', changedPassword = 'a different strong password';
const digest = value => createHash('sha256').update(value).digest('hex');
const options = { codeSecret: 'auth-regression-explicit-secret-'.repeat(3) };
const sent = [], mailer = { enabled: true,
  verification: async (email, name, code) => sent.push({ purpose: 'verify', email, name, code }),
  passwordReset: async (email, name, code) => sent.push({ purpose: 'reset', email, name, code }),
};
const proofFrom = mail => {
  assert.match(mail.code, /^[0-9]{6}$/);
  return { email: mail.email, code: mail.code };
};
const seed = new DatabaseSync(file);
// Exactly the pre-v1.04 account schema and positional insert. No false backfill.
seed.exec(`CREATE TABLE listener_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);
CREATE TABLE listener_sessions (token TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires INTEGER NOT NULL);`);
const legacyHash = scryptSync(password, 'legacy-salt', 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
const legacy = ['legacy-id', 'legacy@example.com', '老听众', 'legacy-salt', legacyHash, '保留的简介', 'night', 123456789, '2026-11-27'];
seed.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(...legacy);
const legacySession = 'd'.repeat(64);
seed.prepare('INSERT INTO listener_sessions VALUES (?,?,?)').run(digest(legacySession), legacy[0], Date.now() + 3600000);
seed.close();
let db = openDatabase(file), auth = createListenerAuth(db, origin, mailer, options), sequence = 0;
const call = (action, input, { method = input === undefined ? 'GET' : 'POST', cookie = '', headers = {}, ip = 'test-' + sequence++ } = {}) => auth.handle(new Request(origin + '/api/listener/' + action, {
  method, headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-Blackstone-Listener': '1', ...(input === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...headers },
  ...(input === undefined ? {} : { body: JSON.stringify(input) }),
}), ip);
const check = async (response, status, data) => {
  assert.equal(response.status, status);
  if (data) assert.deepEqual(await response.json(), data);
  return response;
};
const invalid = response => check(response, 400, { error: 'CODE_INVALID_OR_EXPIRED' });
const invalidLink = response => check(response, 400, { error: 'TOKEN_INVALID_OR_EXPIRED' });
const account = (email, displayName = '夜猫子') => ({ email, password, displayName, consent: true });
const login = async (email, suppliedPassword = password, options) => {
  const response = await call('login', { email, password: suppliedPassword }, options);
  await check(response, 200); return response;
};
const cookieFrom = response => response.headers.get('Set-Cookie').split(';')[0];
const rowFor = email => db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
try {
  await check(await call('config'), 200, { emailVerificationEnabled: false, emailPasswordResetEnabled: true, emailVerificationMethod: 'code', emailCodeLength: 6, emailCodeExpiresIn: 600 });
  assert.equal((await db.prepare('PRAGMA table_info(listener_accounts)').all()).length, 9);
  assert.deepEqual(Object.values(await rowFor(legacy[1])), legacy);
  assert.equal(await db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(legacy[0]), undefined);
  const existing = await login(legacy[1]);
  const legacyUser = (await existing.json()).user;
  assert.equal(legacyUser.emailVerified, false); assert.equal(legacyUser.displayName, legacy[2]);
  assert.equal(legacyUser.bio, legacy[5]); assert.equal(legacyUser.avatar, legacy[6]); assert.equal(legacyUser.createdAt, legacy[7]);
  const renewed = await call('session', undefined, { cookie: '__Host-blackstone-account=' + legacySession });
  await check(renewed, 200);
  assert.match(renewed.headers.get('set-cookie'), /Max-Age=31536000/);
  const renewedDb = new DatabaseSync(file, { readOnly: true });
  assert.ok(renewedDb.prepare('SELECT expires FROM listener_sessions WHERE token=?').get(digest(legacySession)).expires > Date.now() + 364 * 86400000);
  renewedDb.close();
  await check(await call('login', { email: legacy[1], password: 'wrong' }), 401);

  const reg = await call('register', account(' Listener@Example.com '));
  await check(reg, 201);
  assert.equal(reg.headers.has('Set-Cookie'), true); assert.equal(sent.length, 0);
  assert.equal((await reg.json()).user.emailVerified, false);
  await check(await call('session', undefined, { cookie: cookieFrom(reg) }), 200);
  await check(await call('resend-verification', { email: 'listener@example.com' }), 202);
  assert.equal(sent[0].email, 'listener@example.com'); assert.equal(sent[0].name, '夜猫子');
  const verify = proofFrom(sent[0]), listener = await rowFor('listener@example.com');
  const stored = await db.prepare('SELECT * FROM listener_email_codes WHERE account_id=? AND purpose=?').get(listener.id, 'verify');
  assert.equal(stored.account_id, listener.id); assert.equal(stored.purpose, 'verify');
  assert.ok(stored.expires > stored.created_at); assert.ok(!Object.values(stored).includes(verify.code));
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(listener.id)).n, 1);
  assert.equal((await db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(listener.id)).verification_required, 0);
  // Simulate an account left pending by an older release; password login is allowed.
  await db.prepare('UPDATE listener_email_status SET verification_required=1 WHERE account_id=?').run(listener.id);
  await check(await call('login', account(listener.email)), 200);
  await check(await call('resend-verification', { email: listener.email }), 202, { ok: true });
  assert.equal(sent.length, 1, 'registration and resend share cooldown');
  // A fresh handler bypasses memory only: stored challenge enforces cross-process cooldown.
  auth = createListenerAuth(db, origin, mailer, options);
  await check(await call('resend-verification', { email: listener.email }), 202);
  assert.equal(sent.length, 1);
  await check(await call('verify-email', undefined, { method: 'GET' }), 405);
  await check(await call('verify-email?code=' + verify.code, undefined), 400);
  await invalid(await call('verify-email', { ...verify, accountId: legacy[0] }));
  await invalid(await call('verify-email', { ...verify, email: legacy[1] }));
  await invalid(await call('reset-password', { ...verify, password: changedPassword }));
  await invalidLink(await call('verify-email', { token: '0'.repeat(64) }));
  await invalidLink(await call('verify-email', { token: '<invalid>' }));
  const verified = await call('verify-email', { ...verify });
  await check(verified, 200, { ok: true }); assert.equal(verified.headers.has('Set-Cookie'), false);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(listener.id)).n, 2);
  await invalid(await call('verify-email', { ...verify }));
  const signedIn = await login(listener.email), cookie = cookieFrom(signedIn);
  assert.equal((await signedIn.json()).user.emailVerified, true);
  assert.match(signedIn.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Strict/);
  const native = await login(listener.email, password, { headers: { 'X-Blackstone-Client': 'ios' } });
  const nativeData = await native.json();
  assert.ok(nativeData.expiresAt > Date.now() + 3650 * 86400000);
  await check(await call('session', undefined, { headers: { 'X-Blackstone-Client': 'ios', Authorization: 'Bearer ' + nativeData.token } }), 200); assert.match(nativeData.token, /^[0-9a-f]{64}$/);
  await check(await call('profile', { displayName: '新昵称', bio: '夜间节目', avatar: 'echo' }, { cookie }), 200);
  assert.equal((await (await call('session', undefined, { cookie })).json()).user.emailVerified, true);
  await check(await call('register', account(listener.email)), 409);
  await check(await call('register', { ...account('bad@example.com'), password: 'short' }), 400);
  await check(await call('resend-verification', { email: listener.email }), 202);
  assert.equal(sent.length, 1, 'verified account receives no redundant verification');

  const known = await call('forgot-password', { email: listener.email });
  const unknown = await call('forgot-password', { email: 'unknown@example.com' });
  await check(known, 202, { ok: true }); await check(unknown, 202, { ok: true });
  assert.deepEqual(Object.fromEntries(known.headers), Object.fromEntries(unknown.headers));
  assert.equal(sent.length, 2); assert.equal(sent[1].purpose, 'reset');
  const reset = proofFrom(sent[1]);
  const resetRow = await db.prepare('SELECT * FROM listener_email_codes WHERE account_id=? AND purpose=?').get(listener.id, 'reset');
  assert.equal(resetRow.expires - resetRow.created_at, 10 * 60000);
  for (let i = 0; i < 7; i++) {
    await check(await call('forgot-password', { email: listener.email }), 202, { ok: true });
    await check(await call('forgot-password', { email: 'unknown@example.com' }), 202, { ok: true });
  }
  assert.equal(sent.length, 2, 'cooldown and mailbox rate limiting never disclose existence');
  await invalid(await call('verify-email', { ...reset }));
  await invalid(await call('reset-password', { ...reset, accountId: legacy[0], password: changedPassword }));
  await invalid(await call('reset-password', { ...reset, email: legacy[1], password: changedPassword }));
  await check(await call('reset-password', { ...reset, password: 'short' }), 400, { error: 'INVALID_PASSWORD' });
  await check(await call('reset-password', { ...reset, password: changedPassword }), 200, { ok: true });
  await invalid(await call('reset-password', { ...reset, password }));
  await check(await call('session', undefined, { cookie }), 401);
  await check(await call('session', undefined, { headers: { 'X-Blackstone-Client': 'ios', Authorization: 'Bearer ' + nativeData.token } }), 401);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_sessions WHERE account_id=?').get(listener.id)).n, 0);
  await check(await call('login', account(listener.email)), 401);
  const afterReset = (await (await login(listener.email, changedPassword)).json()).user;
  assert.equal(afterReset.emailVerified, true); assert.equal(afterReset.displayName, '新昵称'); assert.equal(afterReset.bio, '夜间节目'); assert.equal(afterReset.avatar, 'echo');
  await check(await call('session', undefined, { cookie: cookieFrom(existing) }), 200, undefined);

  // Expiry, resend replacement, reset proving ownership of a pending account.
  await check(await call('register', account('pending@example.com')), 201);
  await check(await call('resend-verification', { email: 'pending@example.com' }), 202);
  const pending = await rowFor('pending@example.com'), expiredVerify = proofFrom(sent.at(-1));
  await db.prepare('UPDATE listener_email_codes SET expires=?,created_at=? WHERE account_id=?').run(Date.now() - 1, Date.now() - 120000, pending.id);
  await invalid(await call('verify-email', { ...expiredVerify }));
  auth = createListenerAuth(db, origin, mailer, options);
  await check(await call('resend-verification', { email: pending.email }), 202);
  const replacedVerify = proofFrom(sent.at(-1)); assert.notEqual(replacedVerify.code, expiredVerify.code);
  await invalid(await call('verify-email', { ...expiredVerify }));
  await check(await call('forgot-password', { email: pending.email }), 202);
  const expiredReset = proofFrom(sent.at(-1));
  await db.prepare('UPDATE listener_email_codes SET expires=?,created_at=? WHERE account_id=? AND purpose=?').run(Date.now() - 1, Date.now() - 120000, pending.id, 'reset');
  await invalid(await call('reset-password', { ...expiredReset, password: changedPassword }));
  auth = createListenerAuth(db, origin, mailer, options);
  await check(await call('forgot-password', { email: pending.email }), 202);
  const pendingReset = proofFrom(sent.at(-1));
  await check(await call('reset-password', { ...pendingReset, password: changedPassword }), 200);
  assert.equal((await (await login(pending.email, changedPassword)).json()).user.emailVerified, true);
  await invalid(await call('verify-email', { ...replacedVerify }));
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_tokens WHERE account_id=?').get(pending.id)).n, 0);

  // Unexpired resend rotates its purpose only; unknown/verified remain uniform.
  await check(await call('register', account('rotate@example.com')), 201);
  await check(await call('resend-verification', { email: 'rotate@example.com' }), 202);
  const rotate = await rowFor('rotate@example.com'), oldVerify = proofFrom(sent.at(-1));
  await db.prepare('UPDATE listener_email_codes SET created_at=? WHERE account_id=?').run(Date.now() - 120000, rotate.id);
  auth = createListenerAuth(db, origin, mailer, options);
  await check(await call('resend-verification', { email: rotate.email }), 202);
  const newVerify = proofFrom(sent.at(-1)); assert.notEqual(newVerify.code, oldVerify.code);
  await invalid(await call('verify-email', { ...oldVerify }));
  await check(await call('verify-email', { ...newVerify }), 200);

  // Mail configuration does not gate registration or password login.
  mailer.enabled = false;
  await check(await call('config'), 200, { emailVerificationEnabled: false, emailPasswordResetEnabled: false, emailVerificationMethod: 'code', emailCodeLength: 6, emailCodeExpiresIn: 600 });
  const disabled = await call('register', account('disabled@example.com'));
  await check(disabled, 201); assert.equal((await disabled.json()).user.emailVerified, false);
  await check(await call('session', undefined, { cookie: cookieFrom(disabled) }), 200);
  await login('disabled@example.com');
  await check(await call('forgot-password', { email: listener.email }), 503, { error: 'EMAIL_SERVICE_UNAVAILABLE' });
  await check(await call('resend-verification', { email: listener.email }), 503, { error: 'EMAIL_SERVICE_UNAVAILABLE' });
  mailer.enabled = true;
  await check(await call('register', account('flag-pending@example.com')), 201);
  mailer.enabled = false;
  await check(await call('login', account('flag-pending@example.com')), 200);
  assert.equal((await (await login(legacy[1])).json()).user.emailVerified, false);
  await login('disabled@example.com');
  mailer.enabled = true;
  await check(await call('login', account('flag-pending@example.com')), 200);
  await login('disabled@example.com');

  // Provider failures have the same forgot response and retain cooldown.
  const failing = { enabled: true, verification: async () => { throw new Error('fixture-provider-error'); }, passwordReset: async () => { throw new Error('fixture-provider-error'); } };
  auth = createListenerAuth(db, origin, failing, options);
  const deliveryLogs = [], originalError = console.error;
  console.error = (...args) => deliveryLogs.push(args);
  try {
    await check(await call('forgot-password', { email: legacy[1] }), 202, { ok: true });
    await check(await call('forgot-password', { email: 'missing@example.com' }), 202, { ok: true });
    await check(await call('register', account('delivery-failure@example.com')), 201);
  } finally { console.error = originalError; }
  assert.deepEqual(deliveryLogs, [['LISTENER_EMAIL_DELIVERY_FAILED']]);
  await check(await call('login', account('delivery-failure@example.com')), 200);
  auth = createListenerAuth(db, origin, mailer, options);
  for (let i = 0; i < 10; i++) await check(await call('forgot-password', { email: `unknown-${i}@example.com` }, { ip: 'mail-flood' }), 202);
  const limited = await call('forgot-password', { email: legacy[1] }, { ip: 'mail-flood' });
  await check(limited, 429); assert.equal(limited.headers.get('Retry-After'), '900');
  await check(await call('verify-email', { token: '1'.repeat(64) }, { headers: { Origin: 'https://evil.example' } }), 403);

  // Restarts preserve legacy and pending distinctions, and old INSERT VALUES works.
  await db.close(); db = openDatabase(file); auth = createListenerAuth(db, origin, mailer, options);
  assert.equal((await (await login(legacy[1])).json()).user.emailVerified, false);
  assert.deepEqual(Object.values(await rowFor(legacy[1])), legacy);
  await check(await call('login', account('flag-pending@example.com')), 200);
  await db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run('rollback-id', 'rollback@example.com', '回滚用户', 'legacy-salt', legacyHash, '', 'stone', 123, 'old');
  assert.equal((await (await login('rollback@example.com')).json()).user.emailVerified, false);
  const simple = await call('register', { email: 'simple@example.com', password, consent: true, consentVersion: '2026-12-18' }, { headers: { 'X-Blackstone-Client': 'android' } });
  await check(simple, 201);
  const simpleData = await simple.json();
  assert.match(simpleData.token, /^[0-9a-f]{64}$/);
  assert.match(simpleData.user.displayName, /^听众[0-9a-f]{6}$/);
  assert.equal(simpleData.user.emailVerified, false);
  assert.equal((await rowFor('simple@example.com')).consent_version, '2026-12-18');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE account_id=?').get(simpleData.user.id)).n, 0);
  await check(await call('register', { email: 'no-consent@example.com', password }), 400, { error: 'CONSENT_REQUIRED' });
  console.log('PASS: immediate web/native registration without mail or nickname; pending/legacy login, config, explicit legacy verification, HMAC-only recovery codes, expiry/binding/replay/cooldown, uniform provider failures, web/native session revocation, restart, limits and origin protection.');
} finally { await db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
