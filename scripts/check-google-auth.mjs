import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createApplication } from '../server/vps-server.mjs';
import { createGoogleProvider } from '../server/listener-google.mjs';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from '../server/vendor/jose/dist/webapi/index.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-google-test-'));
const origin = 'https://radio.example', clientId = 'test.apps.googleusercontent.com';
const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey); jwk.kid = 'test-key';
let currentNonce, claims = {}, exchangeCalls = 0, nextIp = 0;
const provider = createGoogleProvider({ clientId, clientSecret: 'test-only-secret', keySet: createLocalJWKSet({ keys: [jwk] }), fetcher: async (url, options) => {
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  assert.equal(options.redirect, 'error');
  assert.equal(options.body.get('redirect_uri'), origin + '/api/listener/google/callback');
  assert.match(options.body.get('code_verifier'), /^[A-Za-z0-9_-]{43}$/);
  exchangeCalls++;
  const payload = { iss: 'https://accounts.google.com', aud: clientId, sub: 'google-user-1', email: 'listener@gmail.com', email_verified: true, nonce: currentNonce, name: '夜里的朋友', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300, ...claims };
  const token = await new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).sign(privateKey);
  return new Response(JSON.stringify({ id_token: token }));
} });
const options = { publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin, ownerEmails: 'admin@example.com', sessionSecret: 'test-only-secret-'.repeat(4), listenerMailer: { enabled: false }, googleProvider: provider };
const app = createApplication(options);
const send = (route, body, extra = {}) => app.handle(new Request(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'X-Blackstone-Listener': '1', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), 'test-' + nextIp++);
async function start(mini = false) {
  const response = await send('/api/listener/google/start', { consent: true, mini });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Lax/);
  const url = new URL((await response.json()).url);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('client_secret'), null);
  currentNonce = url.searchParams.get('nonce');
  const state = url.searchParams.get('state');
  const flow = app.db.prepare('SELECT * FROM listener_oauth_flows WHERE state_hash=?').get(createHash('sha256').update(state).digest('hex'));
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(flow.verifier).digest('base64url'));
  return { state, cookie: response.headers.get('Set-Cookie').split(';')[0] };
}
const callback = (flow, query = 'code=provider-code', cookie = flow.cookie) => app.handle(new Request(origin + '/api/listener/google/callback?state=' + flow.state + '&' + query, { headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } }), 'callback-' + nextIp++);
const expectError = (response, code) => { assert.equal(response.status, 303); assert.ok(response.headers.get('Location').endsWith('?oauth_error=' + code), response.headers.get('Location')); assert.equal(response.headers.getSetCookie().length, 1); };
try {
  const capabilities = await (await send('/api/listener/providers')).json();
  assert.deepEqual(capabilities, { google: true, phone: false, wechat: false, emailLogin: true, emailRegistration: false, emailRecovery: false });
  assert.equal((await (await send('/api/listener/providers', undefined, { 'X-Blackstone-Client': 'ios' })).json()).google, false);
  assert.equal((await send('/api/listener/google/start', { consent: true }, { 'X-Blackstone-Client': 'ios' })).status, 503);
  assert.equal((await send('/api/listener/google/start', {})).status, 400);
  assert.equal((await send('/api/listener/google/start', { consent: true }, { Origin: 'https://attacker.example' })).status, 403);
  const first = await start(true);
  expectError(await callback(first, 'code=provider-code', ''), 'GOOGLE_FLOW_EXPIRED');
  assert.equal(exchangeCalls, 0);
  const signedIn = await callback(first);
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('Location'), origin + '/?preview=mini#account');
  assert.equal(signedIn.headers.getSetCookie().length, 2);
  const session = signedIn.headers.getSetCookie().find(value => value.startsWith('__Host-blackstone-account=')).split(';')[0];
  const { user } = await (await send('/api/listener/session', undefined, { Cookie: session })).json();
  assert.equal(user.email, 'listener@gmail.com'); assert.equal(user.emailVerified, true);
  assert.equal(user.accountType, 'listener'); assert.equal(user.displayName, '夜里的朋友');
  assert.equal((await send('/api/admin/session', undefined, { Cookie: session })).status, 401);
  assert.equal((await send('/api/listener/login', { email: user.email, password: 'random-password' })).status, 401);
  expectError(await callback(first), 'GOOGLE_FLOW_EXPIRED');
  assert.equal(exchangeCalls, 1);
  const repeat = await callback(await start());
  assert.equal(repeat.headers.get('Location'), origin + '/#account');
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM listener_accounts').get().n, 1);
  expectError(await callback(await start(), 'error=access_denied'), 'GOOGLE_CANCELLED');
  const expired = await start(); app.db.prepare('UPDATE listener_oauth_flows SET expires=0').run();
  expectError(await callback(expired), 'GOOGLE_FLOW_EXPIRED');
  expectError(await callback(await start(), 'code=one&code=two'), 'GOOGLE_SIGN_IN_FAILED');
  for (const bad of [{ nonce: 'wrong-nonce' }, { aud: 'other-client' }, { iss: 'https://attacker.example' }, { azp: 'wrong-client' }, { email_verified: false }, { exp: 1 }, { sub: '' }]) {
    claims = bad; expectError(await callback(await start()), 'GOOGLE_SIGN_IN_FAILED');
  }
  // A different Google subject cannot take over an existing account through the same email.
  claims = { sub: 'different-google-subject' };
  expectError(await callback(await start()), 'ACCOUNT_LINK_REQUIRED');
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM listener_accounts').get().n, 1);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM listener_identities').get().n, 1);
  assert.equal(app.db.prepare('SELECT hash FROM listener_accounts').get().hash, '');
  const disabled = createApplication({ ...options, googleProvider: createGoogleProvider({ clientId: '', clientSecret: '' }) });
  const off = await disabled.handle(new Request(origin + '/api/listener/providers', { headers: { 'X-Blackstone-Listener': '1' } }));
  assert.equal((await off.json()).google, false);
  disabled.db.close();
  console.log('PASS: signed Google ID tokens, PKCE, nonce/issuer/audience/azp/expiry, cookie binding, one-use callbacks, cancellation, collision protection, no-mail registration, capability gating, admin isolation. Mock provider only; no live Google sign-in.');
} finally { app.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
