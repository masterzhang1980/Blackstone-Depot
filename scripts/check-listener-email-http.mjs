// Actual createApplication wiring and loopback HTTP, with an injected fake mailer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createApplication } from '../server/vps-server.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-email-http-'));
const origin = 'https://radio.example', sent = [];
const options = { publicRoot: temp, storageRoot: path.join(temp, 'enabled'), origin, ownerEmails: 'admin@example.com', sessionSecret: 'http-fixture-secret-'.repeat(4) };
fs.writeFileSync(path.join(temp, 'index.html'), '<!doctype html><title>Listener fixture</title>');
const app = createApplication({ ...options, listenerMailer: { enabled: true,
  verification: async (email, name, url) => sent.push({ email, name, url }),
  passwordReset: async (email, name, url) => sent.push({ email, name, url }),
} });
let disabled;
try {
  // Force the real default adapter off, independently of developer credentials.
  const previous = process.env.LISTENER_EMAIL_ENABLED;
  process.env.LISTENER_EMAIL_ENABLED = 'false';
  try { disabled = createApplication({ ...options, storageRoot: path.join(temp, 'disabled') }); }
  finally { if (previous === undefined) delete process.env.LISTENER_EMAIL_ENABLED; else process.env.LISTENER_EMAIL_ENABLED = previous; }
  const config = await disabled.handle(new Request(origin + '/api/listener/config', { headers: { Origin: origin, 'X-Blackstone-Listener': '1' } }));
  assert.equal(config.status, 200); assert.deepEqual(await config.json(), { emailVerificationEnabled: false });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  const endpoint = 'http://127.0.0.1:' + app.server.address().port;
  let sequence = 0;
  const call = (route, body, extra = {}) => new Promise((resolve, reject) => {
    const outgoing = httpRequest(endpoint + route, {
      method: body === undefined ? 'GET' : 'POST', headers: { Host: 'radio.example', Origin: origin, 'X-Blackstone-Listener': '1', 'X-Real-IP': 'http-fixture-' + sequence++,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    }, incoming => {
      const chunks = [];
      incoming.on('data', chunk => chunks.push(chunk)); incoming.on('error', reject);
      incoming.on('end', () => {
        const headers = new Headers();
        for (let i = 0; i < incoming.rawHeaders.length; i += 2) headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
        resolve(new Response(Buffer.concat(chunks), { status: incoming.statusCode, headers }));
      });
    });
    outgoing.on('error', reject); outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
  assert.deepEqual(await (await call('/api/listener/config')).json(), { emailVerificationEnabled: true });
  const credentials = { email: 'http@example.com', password: 'http-test-strong-password', displayName: 'HTTP测试', consent: true };
  const registration = await call('/api/listener/register', credentials);
  assert.equal(registration.status, 202); assert.equal(registration.headers.has('Set-Cookie'), false);
  assert.equal((await call('/api/listener/login', credentials)).status, 403);
  const url = new URL(sent[0].url), token = url.hash.split('=')[1];
  assert.equal(url.origin, origin); assert.equal(url.pathname, '/'); assert.equal(url.search, '');
  // A link scanner receives only the page; fragments never reach the server.
  assert.equal((await call(url.pathname + url.search)).status, 200);
  assert.equal((await call('/api/listener/verify-email')).status, 405);
  const verification = await call('/api/listener/verify-email', { token });
  assert.equal(verification.status, 200); assert.deepEqual(await verification.json(), { ok: true });
  assert.equal(verification.headers.has('Set-Cookie'), false);
  assert.equal((await call('/api/listener/verify-email', { token })).status, 400);
  const login = await call('/api/listener/login', credentials);
  assert.equal(login.status, 200); assert.equal((await login.json()).user.emailVerified, true);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call('/api/listener/session', undefined, { Cookie: cookie })).status, 200);
  assert.equal((await call('/api/admin/session', undefined, { Cookie: cookie, 'X-Blackstone-Admin': '1' })).status, 401);
  assert.equal((await call('/api/listener/forgot-password', { email: credentials.email })).status, 202);
  const resetToken = new URL(sent[1].url).hash.split('=')[1];
  assert.equal((await call('/api/listener/reset-password', { token: resetToken, password: 'new-http-strong-password' })).status, 200);
  assert.equal((await call('/api/listener/session', undefined, { Cookie: cookie })).status, 401);
  console.log('PASS: createApplication injected/default mailer, actual loopback HTTP, config, scanner-safe links, explicit verify/no session, listener/admin isolation and reset revocation.');
} finally {
  if (app.server.listening) await new Promise(resolve => app.server.close(resolve));
  await app.db.close(); await disabled?.db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
