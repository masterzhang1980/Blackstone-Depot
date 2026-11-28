import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createListenerEmail } from '../server/listener-email.mjs';

const origin = 'https://blkstone.net';
const env = { LISTENER_EMAIL_ENABLED: 'true', EMAIL_PROVIDER: 'tencent', EMAIL_FROM: 'noreply@mail.example.com',
  TENCENT_SES_SECRET_ID: 'test-id-not-a-credential', TENCENT_SES_SECRET_KEY: 'test-key-not-a-credential',
  TENCENT_SES_VERIFY_TEMPLATE_ID: '101', TENCENT_SES_RESET_TEMPLATE_ID: '102' };
const calls = [], now = () => 1795910400000;
const mailer = createListenerEmail({ env, origin, now, fetchImpl: async (...args) => {
  calls.push(args); return Response.json({ Response: { MessageId: 'fixture-message-id' } });
} });
assert.equal(createListenerEmail({ env: {} }).enabled, false);
for (const value of [undefined, 'false']) {
  assert.deepEqual(createListenerEmail({ env: { LISTENER_EMAIL_ENABLED: value } }), { enabled: false });
  assert.deepEqual(createListenerEmail({ origin, env: { ...env, LISTENER_EMAIL_ENABLED: value } }), { enabled: false });
}
assert.equal(mailer.enabled, true);
for (const value of ['', 'TRUE', 'True', 'FALSE', 'False', '1', '0', ' true', 'true ', 'false ', 'true\n', 'false\n', 'yes', 'no', 'undefined', null, true, false, 1, 0]) {
  for (const settings of [{ LISTENER_EMAIL_ENABLED: value }, { ...env, LISTENER_EMAIL_ENABLED: value }]) {
    assert.throws(() => createListenerEmail({ origin, env: settings }), {
      message: 'Invalid LISTENER_EMAIL_ENABLED configuration',
    });
  }
}
assert.equal(calls.length, 0, 'configuration validation never sends mail');
for (const key of ['EMAIL_PROVIDER', 'EMAIL_FROM', 'TENCENT_SES_SECRET_ID', 'TENCENT_SES_SECRET_KEY', 'TENCENT_SES_VERIFY_TEMPLATE_ID', 'TENCENT_SES_RESET_TEMPLATE_ID']) {
  assert.throws(() => createListenerEmail({ origin, env: { ...env, [key]: '' } }), /Incomplete/);
}
assert.throws(() => createListenerEmail({ env, origin: 'http://radio.example' }), /Incomplete/);
assert.throws(() => createListenerEmail({ env: { ...env, TENCENT_SES_VERIFY_TEMPLATE_ID: '-1' }, origin }), /Incomplete/);
const token = 'ab'.repeat(32), verifyLink = `${origin}/#account?verify=${token}`;
assert.deepEqual(await mailer.verification('listener@example.com', '<img src=x>', verifyLink), { accepted: true });
const [endpoint, request] = calls[0], payload = JSON.parse(request.body);
assert.equal(endpoint, 'https://ses.tencentcloudapi.com/');
assert.equal(request.redirect, 'error'); assert.ok(request.signal instanceof AbortSignal);
assert.equal(request.headers['X-TC-Action'], 'SendEmail'); assert.equal(request.headers['X-TC-Version'], '2020-10-02');
assert.equal(request.headers['X-TC-Region'], 'ap-hongkong');
assert.deepEqual(payload.Destination, ['listener@example.com']);
assert.equal(payload.Template.TemplateID, 101);
assert.deepEqual(JSON.parse(payload.Template.TemplateData), { token });
assert.ok(!request.body.includes(verifyLink), 'template data contains only the token, never a whole URL');
assert.equal(payload.TriggerType, 1); assert.equal(payload.Unsubscribe, '0');
assert.equal(payload.Simple, undefined); assert.equal(payload.Cc, undefined); assert.equal(payload.Bcc, undefined);
assert.ok(!request.body.includes('<img'));

// Independently verify the wire signature using WebCrypto rather than the
// adapter's Node HMAC helper. Includes the exact bytes actually sent to SES.
const enc = new TextEncoder(), hex = value => Buffer.from(value).toString('hex');
const hash = async value => hex(await webcrypto.subtle.digest('SHA-256', enc.encode(value)));
const sign = async (key, value) => {
  const imported = await webcrypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key,
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return webcrypto.subtle.sign('HMAC', imported, enc.encode(value));
};
const timestamp = request.headers['X-TC-Timestamp'], date = new Date(Number(timestamp) * 1000).toISOString().slice(0, 10);
const canonical = ['POST', '/', '', `content-type:${request.headers['Content-Type']}\nhost:ses.tencentcloudapi.com\n`, 'content-type;host', await hash(request.body)].join('\n');
const scope = `${date}/ses/tc3_request`;
const toSign = ['TC3-HMAC-SHA256', timestamp, scope, await hash(canonical)].join('\n');
const key = await sign(await sign(await sign('TC3' + env.TENCENT_SES_SECRET_KEY, date), 'ses'), 'tc3_request');
assert.equal(request.headers.Authorization, `TC3-HMAC-SHA256 Credential=${env.TENCENT_SES_SECRET_ID}/${scope}, SignedHeaders=content-type;host, Signature=${hex(await sign(key, toSign))}`);

await mailer.passwordReset('listener@example.com', 'name', `${origin}/#account?reset=${token}`);
const resetPayload = JSON.parse(calls[1][1].body);
assert.equal(resetPayload.Template.TemplateID, 102);
assert.deepEqual(JSON.parse(resetPayload.Template.TemplateData), { token });
assert.ok(!calls[1][1].body.includes(origin), 'fixed template domain is not passed as a variable');
for (const [method, purpose, otherPurpose] of [['verification', 'verify', 'reset'], ['passwordReset', 'reset', 'verify']]) {
  const link = `${origin}/#account?${purpose}=${token}`;
  for (const invalid of [
    link.replace(origin, 'https://evil.example'),
    link.replace(origin, origin + '.evil.example'),
    link.replace('https://', 'http://'),
    link.replace('/#account', '/other/#account'),
    link.replace('/#account', '/?tracking=1#account'),
    link.replace('#account?', '#other?'),
    `${origin}/#account?${otherPurpose}=${token}`,
    link + '&next=evil', link + '#extra', link + '\n',
    `${origin}/#account?${purpose}=${token.slice(1)}`,
    `${origin}/#account?${purpose}=${token}a`,
    `${origin}/#account?${purpose}=${token.toUpperCase()}`,
    `${origin}/#account?${purpose}=%61${token.slice(1)}`,
    '', null, undefined,
  ]) {
    await assert.rejects(mailer[method]('listener@example.com', 'name', invalid), /EMAIL_SERVICE_UNAVAILABLE/);
  }
}
await assert.rejects(mailer.verification('a@example.com\r\nBcc:other@example.com', 'name', verifyLink));
assert.equal(calls.length, 2, 'invalid recipient and link never reach network');
for (const fetchImpl of [
  async () => new Response('secret provider details', { status: 500 }),
  async () => Response.json({ Response: { Error: { Code: 'Rejected', Message: verifyLink } } }),
  async () => Response.json({ Response: {} }),
  async () => new Response('malformed json'),
  async () => { throw new Error(env.TENCENT_SES_SECRET_KEY); },
]) {
  await assert.rejects(createListenerEmail({ env, origin, fetchImpl }).verification('listener@example.com', '', verifyLink),
    error => error.message === 'EMAIL_SERVICE_UNAVAILABLE' && error.code === 'EMAIL_SERVICE_UNAVAILABLE' && !error.cause);
}
console.log('PASS: Tencent SES request/signature, configuration gating, token-only templates, fixed recipient/link boundaries and redacted provider failures. Mock transport only; real delivery is not asserted.');
