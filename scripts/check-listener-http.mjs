import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createApplication } from '../server/vps-server.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-listener-http-'));
const origin = 'https://radio.example';
const app = createApplication({ publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin,
  ownerEmails: 'admin@example.com', sessionSecret: 'http-test-secret-'.repeat(4), listenerMailer: { enabled: false },
  googleProvider: { enabled: true,
    authorization: ({ state }) => 'https://accounts.google.com/o/oauth2/v2/auth?state=' + state,
    exchange: async () => ({ subject: 'http-test-subject', email: 'http-test@example.com', name: 'HTTP fixture' }),
  } });
try {
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  const endpoint = 'http://127.0.0.1:' + app.server.address().port;
  const request = (route, body, extra = {}) => new Promise((resolve, reject) => {
    const outgoing = httpRequest(endpoint + route, {
      method: body === undefined ? 'GET' : 'POST', headers: { Host: 'radio.example', Origin: origin,
        'X-Blackstone-Listener': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    }, incoming => {
      const chunks = [];
      incoming.on('data', chunk => chunks.push(chunk));
      incoming.on('error', reject);
      incoming.on('end', () => {
        const headers = new Headers();
        for (let i = 0; i < incoming.rawHeaders.length; i += 2) headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
        resolve(new Response(Buffer.concat(chunks), { status: incoming.statusCode, headers }));
      });
    });
    outgoing.on('error', reject);
    outgoing.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const start = await request('/api/listener/google/start', { consent: true });
  assert.equal(start.status, 200);
  const flow = start.headers.getSetCookie(); assert.equal(flow.length, 1);
  const url = new URL((await start.json()).url);
  const callback = await request('/api/listener/google/callback?code=fixture&state=' + url.searchParams.get('state'), undefined,
    { Cookie: flow[0].split(';')[0] });
  assert.equal(callback.status, 303);
  const cookies = callback.headers.getSetCookie();
  assert.equal(cookies.length, 2, 'HTTP adapter must send separate Set-Cookie fields');
  assert.ok(cookies.some(value => value.startsWith('__Host-blackstone-google=;') && value.includes('Max-Age=0')));
  const session = cookies.find(value => value.startsWith('__Host-blackstone-account='));
  assert.match(session, /Secure; HttpOnly; SameSite=Strict/);
  const authenticated = await request('/api/listener/session', undefined, { Cookie: session.split(';')[0] });
  assert.equal(authenticated.status, 200);
  assert.equal((await authenticated.json()).user.email, 'http-test@example.com');
  assert.equal((await request('/api/admin/session', undefined, { Cookie: session.split(';')[0] })).status, 401);
  assert.equal((await request('/api/listener/logout', {}, { Cookie: session.split(';')[0] })).status, 200);
  assert.equal((await request('/api/listener/session', undefined, { Cookie: session.split(';')[0] })).status, 401);
  console.log('PASS: real loopback HTTP preserves both OAuth cookies, establishes a listener session, rejects admin access and revokes logout. Mock Google; no browser or live Google coverage.');
} finally {
  if (app.server.listening) await new Promise(resolve => app.server.close(resolve));
  app.db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
