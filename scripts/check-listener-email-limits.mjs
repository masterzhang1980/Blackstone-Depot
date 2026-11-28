// Real listener handler + SQLite. Fake clock/provider gates make cooldown and
// slow-network regressions deterministic without sleeps or actual email.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openDatabase } from '../server/database.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-email-limits-'));
const db = openDatabase(path.join(temp, 'test.sqlite'));
const origin = 'https://radio.example', password = 'mail-limit-fixture-password';
const originalNow = Date.now, originalError = console.error;
let clock = originalNow(), sequence = 0;
const messages = [], pending = new Set(), releases = [];
const mailer = { enabled: true,
  verification: async email => messages.push({ email, purpose: 'verify' }),
  passwordReset: async email => messages.push({ email, purpose: 'reset' }),
};
const sentCount = (email, purpose) => messages.filter(mail => mail.email === email && mail.purpose === purpose).length;
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); releases.push(resolve); return { promise, resolve }; };
async function bounded(promise, label) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label)), 10000); })]); }
  finally { clearTimeout(timer); }
}
function call(auth, action, input) {
  const running = auth.handle(new Request(origin + '/api/listener/' + action, {
    method: 'POST', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }), 'mail-limits-' + sequence++);
  pending.add(running); running.then(() => pending.delete(running), () => pending.delete(running));
  return running;
}
const registration = email => ({ email, password, displayName: '限流测试', consent: true });
async function accepted(response) {
  assert.equal(response.status, 202); assert.deepEqual(await response.json(), { ok: true });
}
try {
  Date.now = () => clock;
  for (const purpose of ['verify', 'reset']) {
    const route = purpose === 'verify' ? 'resend-verification' : 'forgot-password';
    const auth = createListenerAuth(db, origin, mailer), email = `clicks-${purpose}@example.com`;
    const start = clock;
    assert.equal((await call(auth, 'register', registration(email))).status, 202);
    if (purpose === 'reset') await accepted(await call(auth, route, { email }));
    assert.equal(sentCount(email, purpose), 1);
    for (let i = 0; i < 7; i++) await accepted(await call(auth, route, { email }));
    assert.equal(sentCount(email, purpose), 1, 'rapid clicks must remain suppressed');
    for (let expected = 2; expected <= 5; expected++) {
      clock += 60001;
      await accepted(await call(auth, route, { email }));
      assert.equal(sentCount(email, purpose), expected, 'cooldown clicks must not spend hourly send quota');
    }
    clock += 60001;
    await accepted(await call(auth, route, { email }));
    assert.equal(sentCount(email, purpose), 5, 'five real sends still exhaust the hourly allowance');
    // Known and unknown addresses keep the same response even at the limit.
    await accepted(await call(auth, route, { email: `unknown-${purpose}@example.com` }));
    clock = start + 3600001;
    await accepted(await call(auth, route, { email }));
    assert.equal(sentCount(email, purpose), 6, 'hourly allowance recovers after its window');
  }
  console.log('PASS: repeated verify/reset clicks preserve five-send hourly allowance; cooldown, hourly cap and uniform responses remain enforced.');

  for (const purpose of ['verify', 'reset']) {
    const route = purpose === 'verify' ? 'resend-verification' : 'forgot-password';
    const sender = createListenerAuth(db, origin, mailer), suppressed = createListenerAuth(db, origin, mailer);
    const email = `database-cooldown-${purpose}@example.com`;
    assert.equal((await call(sender, 'register', registration(email))).status, 202);
    if (purpose === 'reset') await accepted(await call(sender, route, { email }));
    // Each request on B is outside B's local cooldown but inside a freshly
    // committed token cooldown from A. DB suppression must spend zero quota.
    for (let cycle = 0; cycle < 5; cycle++) {
      if (cycle) { clock += 60001; await accepted(await call(sender, route, { email })); }
      await accepted(await call(suppressed, route, { email }));
      assert.equal(sentCount(email, purpose), cycle + 1);
    }
    for (let expected = 6; expected <= 10; expected++) {
      clock += 60001;
      await accepted(await call(suppressed, route, { email }));
      assert.equal(sentCount(email, purpose), expected, 'DB cooldown must not consume another handler\'s hourly send quota');
    }
    clock += 60001;
    await accepted(await call(suppressed, route, { email }));
    assert.equal(sentCount(email, purpose), 10);
  }
  console.log('PASS: persistent token cooldown across independent handlers preserves the suppressed handler\'s entire send quota.');
  Date.now = originalNow;

  const mailGate = deferred(), bothSending = deferred(), bothAuthenticating = deferred(), authGate = deferred();
  let started = 0, completed = 0, heldTransactions = 0, holdAuth = false;
  const logs = [];
  const slowMailer = { enabled: false,
    verification: async email => {
      started++; if (started === 2) bothSending.resolve();
      await mailGate.promise;
      if (email === 'slow-failure@example.com') throw new Error('fixture-provider-failure');
    },
  };
  const wrapped = { driver: db.driver, prepare: sql => db.prepare(sql),
    async transaction(task) {
      if (holdAuth) {
        heldTransactions++; if (heldTransactions === 2) bothAuthenticating.resolve();
        await authGate.promise;
      }
      return db.transaction(task);
    },
  };
  const auth = createListenerAuth(wrapped, origin, slowMailer);
  const existingEmail = 'existing-login@example.com';
  assert.equal((await call(auth, 'register', registration(existingEmail))).status, 201);
  slowMailer.enabled = true;
  console.error = (...args) => logs.push(args);
  const registrations = ['slow-success@example.com', 'slow-failure@example.com'].map(email => {
    const running = call(auth, 'register', registration(email));
    running.then(() => completed++); return running;
  });
  await bounded(Promise.race([
    bothSending.promise,
    Promise.all(registrations).then(() => { throw new Error('registrations returned before both mail sends were gated'); }),
  ]), 'both registration deliveries must start');
  assert.equal(completed, 0, 'registration requests must await mail delivery');
  for (let i = 0; i < 3; i++) {
    const response = await bounded(call(auth, 'login', { email: existingEmail, password }), 'login blocked by slow email');
    assert.equal(response.status, 200, 'slow emails must release both auth slots');
  }
  assert.equal(completed, 0, 'login completes while both mail promises remain unresolved');
  mailGate.resolve();
  const registered = await bounded(Promise.all(registrations), 'registration did not finish after mail settled');
  registered.forEach(response => { assert.equal(response.status, 202); assert.equal(response.headers.has('Set-Cookie'), false); });
  assert.equal(completed, 2);
  assert.deepEqual(logs, [['LISTENER_EMAIL_DELIVERY_FAILED']]);
  console.error = originalError;

  // Completion/failure must not double-release the early-released slots. Hold
  // two authenticated requests at their transaction boundary; a third is 429.
  holdAuth = true;
  const logins = [call(auth, 'login', { email: existingEmail, password }), call(auth, 'login', { email: existingEmail, password })];
  await bounded(Promise.race([
    bothAuthenticating.promise,
    Promise.all(logins).then(() => { throw new Error('auth slots did not reach the gate'); }),
  ]), 'two login transactions must reach gate');
  const excess = await bounded(call(auth, 'login', { email: existingEmail, password }), 'excess login must be rejected before entering the held transaction');
  assert.equal(excess.status, 429, 'two-slot limit must survive early release and finally cleanup');
  holdAuth = false; authGate.resolve();
  for (const response of await Promise.all(logins)) assert.equal(response.status, 200);
  assert.equal((await call(auth, 'login', { email: existingEmail, password })).status, 200);
  console.log('PASS: two slow registration deliveries do not block login; mail stays awaited, failure stays redacted, and auth slots are released exactly once.');
} finally {
  Date.now = originalNow;
  for (const release of releases) release();
  await Promise.allSettled([...pending]);
  console.error = originalError;
  await db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
