import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { createNativePlayback } from '../server/native-playback.mjs';
import { createApplication } from '../server/vps-server.mjs';

const origin = 'https://blkstone.net';
const secret = 'native-playback-test-secret-not-for-production';
const episodeId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const draftId = '33333333-3333-4333-8333-333333333333';
const audioKey = 'uploads/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp3';
const replacementKey = 'uploads/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp3';
const fixture = Buffer.from('ID3:0123456789ABCDEF');
const sessionPath = '/api/native/radio/session';
const episodePath = `/api/native/radio/episode/${episodeId}`;
const published = { channel: 'blackstone', number: '001', title: 'Published', audioKey, publishedAt: '2026-11-28T00:00:00.000Z' };
const state = { version: 1, products: [], users: [], audit: [], episodes: [
  { id: episodeId, published: { ...published }, draft: { ...published, title: 'Private draft', audioKey: replacementKey } },
  { id: otherId, published: { ...published }, draft: { ...published } },
  { id: draftId, published: null, draft: { ...published } },
] };
const objects = new Map([audioKey, replacementKey].map(key => [key, {
  bytes: fixture, size: fixture.length, etag: createHash('sha256').update(key).digest('hex'),
  customMetadata: { kind: 'audio' }, httpMetadata: { contentType: 'audio/mpeg' },
}]));
const faults = {};
const reads = [];
const bucket = {
  async head(key) { if (faults.head) throw new Error('PRIVATE storage path /secret'); return objects.get(key) || null; },
  async get(key, options = {}) {
    reads.push({ key, options });
    if (key === 'cms/state.json') {
      if (faults.state) throw new Error('PRIVATE state failure /secret');
      return { json: async () => structuredClone(state), etag: 'state' };
    }
    if (faults.get) throw new Error('PRIVATE blob failure /secret');
    const object = objects.get(key);
    if (!object || faults.missingGet) return null;
    if (faults.replacement || options.onlyIf?.etagMatches !== object.etag) return { ...object, body: null };
    const range = options.range;
    return { ...object, body: range ? object.bytes.subarray(range.offset, range.offset + range.length) : object.bytes };
  },
};
let clock = Date.parse('2026-11-28T01:00:00.123Z');
const env = { RADIO_SESSION_SECRET: secret, RADIO_AUDIO: bucket };
// Isolate input/token checks from throttling, which is exercised separately.
const handler = createNativePlayback({ env, origin, now: () => clock, rateLimit: { sessions: 200, requests: 1000 } });
const request = (route, { method = 'GET', headers = {}, body } = {}) => new Request(origin + route, { method, headers, ...(body === undefined ? {} : { body, ...(body?.getReader ? { duplex: 'half' } : {}) }) });
const send = (route, options, ip = 'listener') => handler(request(route, options), ip);
const issue = (id = episodeId, extraHeaders = {}, ip = 'issuer') => send(sessionPath, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify({ episodeId: id }),
}, ip);
const status = async (promise, expected) => {
  const response = await promise;
  assert.equal(response.status, expected, await response.clone().text());
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.notEqual(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'), null);
  return response;
};

let response = await status(issue(), 200);
const session = await response.json();
assert.deepEqual(Object.keys(session).sort(), ['authorization', 'expiresAt', 'url']);
assert.equal(session.url, origin + episodePath);
assert.equal(new URL(session.url).search, '');
assert(!session.authorization.startsWith('Bearer '));
assert(Number.isSafeInteger(session.expiresAt));
assert(session.expiresAt > clock && session.expiresAt - clock <= 8 * 60 * 60 * 1000);
assert.equal(response.headers.get('Set-Cookie'), null);
assert.notEqual((await (await issue()).json()).authorization, session.authorization, 'fresh random nonce');
const claims = JSON.parse(Buffer.from(session.authorization.split('.')[0], 'base64url'));
assert.equal(claims.episodeId, episodeId);
assert.equal(claims.exp * 1000, session.expiresAt);
assert(!JSON.stringify(claims).includes('uploads/'), 'fingerprint does not disclose private key');
const audio = (headers = {}, method = 'GET', route = episodePath) => send(route, { method, headers: { Authorization: `Bearer ${session.authorization}`, ...headers } }, 'player');
response = await status(audio(), 200);
assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture);
assert.equal(response.headers.get('Content-Type'), 'audio/mpeg');
assert.equal(response.headers.get('Content-Disposition'), 'inline');
assert.equal(response.headers.get('Accept-Ranges'), 'bytes');
assert.equal(response.headers.get('Content-Length'), String(fixture.length));
const etag = response.headers.get('ETag');
assert.match(etag, /^"[0-9a-f]{64}"$/);
assert(reads.filter(r => r.key === audioKey).every(r => r.options.onlyIf.etagMatches === objects.get(audioKey).etag));
for (const platform of ['ios', 'android']) {
  response = await status(issue(episodeId, { 'X-Blackstone-Client': platform }), 200);
  const nativeHttpSession = await response.json();
  assert.deepEqual(Object.keys(nativeHttpSession).sort(), ['authorization', 'expiresAt', 'url']);
  assert.equal(nativeHttpSession.url, origin + episodePath);
  assert.match(nativeHttpSession.authorization, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  assert.equal(nativeHttpSession.expiresAt, session.expiresAt);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  await status(audio({ Authorization: `Bearer ${nativeHttpSession.authorization}`, 'X-Blackstone-Client': platform }), 200);
}
console.log('PASS: anonymous native session contract, bounded lifetime, nonce, private published bytes and conditional storage reads.');

for (const clientOrigin of ['capacitor://localhost', 'https://localhost']) {
  response = await status(issue(episodeId, { Origin: clientOrigin, 'X-Blackstone-Client': 'ios' }), 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), clientOrigin);
  assert.match(response.headers.get('Vary'), /Origin/);
  response = await status(send(sessionPath, { method: 'OPTIONS', headers: {
    Origin: clientOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Content-Type, X-Blackstone-Client',
  } }), 204);
  assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'POST');
  response = await status(send(episodePath, { method: 'OPTIONS', headers: {
    Origin: clientOrigin, 'Access-Control-Request-Method': 'HEAD', 'Access-Control-Request-Headers': 'Authorization, Range, If-Range',
  } }), 204);
  assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'GET, HEAD');
  response = await status(audio({ Origin: clientOrigin, 'X-Blackstone-Client': 'android' }), 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), clientOrigin);
  assert.match(response.headers.get('Access-Control-Expose-Headers'), /Content-Range/);
}
assert.equal((await issue()).headers.get('Access-Control-Allow-Origin'), null);
for (const badOrigin of ['https://evil.example', 'null', 'capacitor://evil', 'http://localhost', 'https://localhost:1234', origin]) {
  await status(issue(episodeId, { Origin: badOrigin }), 403);
  response = await status(audio({ Origin: badOrigin }), 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  await status(send(sessionPath, { method: 'OPTIONS', headers: { Origin: badOrigin, 'Access-Control-Request-Method': 'POST' } }), 403);
}
await status(send(sessionPath, { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST' } }), 403);
await status(send(sessionPath, { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'GET' } }), 403);
await status(send(sessionPath, { method: 'OPTIONS', headers: { Origin: 'capacitor://localhost', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Cookie' } }), 403);
const websiteHandler = createNativePlayback({ env, origin, allowWebsiteOrigin: true, now: () => clock });
response = await status(websiteHandler(request(sessionPath, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } })), 204);
assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
await status(handler(new Request('https://foreign.example' + episodePath)), 421);
assert.equal(await send('/api/content'), null, 'handler cannot change public content CORS');
console.log('PASS: explicit native origins/preflight, optional website origin, absent native Origin, foreign origins rejected.');

const audioReadsBefore = reads.filter(r => r.key !== 'cms/state.json').length;
await status(send(episodePath), 401);
await status(send(episodePath, { headers: { Cookie: '__Host-blackstone-listen=anything; __Host-blackstone-admin=anything', 'X-Blackstone-Client': 'ios' } }), 401);
for (const authorization of ['Basic anything', session.authorization, `Bearer ${session.authorization}, other`, 'Bearer short', 'Bearer ' + 'x'.repeat(4096)]) {
  await status(send(episodePath, { headers: { Authorization: authorization } }), 401);
}
const [encoded, mac] = session.authorization.split('.');
await status(audio({ Authorization: `Bearer ${encoded}.${mac[0] === 'a' ? 'b' : 'a'}${mac.slice(1)}` }), 401);
const changedPayload = Buffer.from(JSON.stringify({ ...claims, exp: claims.exp + 60 })).toString('base64url');
await status(audio({ Authorization: `Bearer ${changedPayload}.${mac}` }), 401);
assert.equal(reads.filter(r => r.key !== 'cms/state.json').length, audioReadsBefore, 'bad credentials never read audio');
await status(audio({}, 'GET', `/api/native/radio/episode/${otherId}`), 401);
// Sign deliberately invalid claims with the TEST key: these must be rejected by
// scope/lifetime validation even though their HMAC is authentic.
function signTestClaims(value, signedOrigin = origin) {
  const payload = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
  const key = createHmac('sha256', secret).update(`${claims.purpose}:key`).digest();
  const signature = createHmac('sha256', key).update(`${claims.purpose}\0${signedOrigin}\0${payload}`).digest('base64url');
  return `Bearer ${payload}.${signature}`;
}
for (const override of [
  { purpose: 'admin' }, { episodeId: otherId }, { fingerprint: '0'.repeat(64) },
  { exp: claims.iat }, { exp: claims.iat + 8 * 3600 + 1 }, { iat: claims.iat + 1 },
  { exp: String(claims.exp) }, { exp: claims.exp + 0.1 }, { nonce: '' }, { nonce: [claims.nonce] },
  { fingerprint: [claims.fingerprint] }, { extra: true },
]) await status(audio({ Authorization: signTestClaims({ ...claims, ...override }) }), 401);
await status(audio({ Authorization: signTestClaims('null') }), 401);
await status(audio({ Authorization: signTestClaims('{bad json') }), 401);
await status(audio({ Authorization: signTestClaims(claims, 'https://another.example') }), 401);
const issuedAt = clock;
clock = session.expiresAt - 1;
await status(audio({ Range: 'bytes=2-3' }), 206);
clock = session.expiresAt;
await status(audio(), 401);
await status(audio({}, 'HEAD'), 401);
clock += 1;
await status(audio(), 401);
clock = issuedAt;
console.log('PASS: tampering, purpose/episode/origin scopes, claim constraints, excessive lifetime and exact expiry fail closed.');

const originalPublished = { ...state.episodes[0].published };
state.episodes[0].draft.audioKey = 'uploads/cccccccc-cccc-4ccc-8ccc-cccccccccccc.mp3';
await status(audio(), 200);
state.episodes[0].published = { ...originalPublished, audioKey: replacementKey };
await status(audio(), 401);
state.episodes[0].published = { ...originalPublished, publishedAt: '2026-11-28T00:01:00.000Z' };
await status(audio(), 401);
const fresh = await (await issue()).json();
await status(audio({ Authorization: `Bearer ${fresh.authorization}` }), 200);
state.episodes[0].published = null;
await status(audio(), 404);
await status(issue(), 404);
await status(issue(draftId), 404);
await status(issue('99999999-9999-4999-8999-999999999999'), 404);
state.episodes[0].published = originalPublished;
console.log('PASS: drafts remain private, replaced audio/republishing revokes old tokens, unpublish/unknown episodes denied.');

for (const [range, expected, contentRange] of [
  ['bytes=0-1', fixture.subarray(0, 2), `bytes 0-1/${fixture.length}`],
  ['bytes=4-', fixture.subarray(4), `bytes 4-${fixture.length - 1}/${fixture.length}`],
  ['bytes=-3', fixture.subarray(-3), `bytes ${fixture.length - 3}-${fixture.length - 1}/${fixture.length}`],
  ['bytes=2-999999999999999999999', fixture.subarray(2), `bytes 2-${fixture.length - 1}/${fixture.length}`],
  ['bytes=-99999', fixture, `bytes 0-${fixture.length - 1}/${fixture.length}`],
]) {
  response = await status(audio({ Range: range }), 206);
  assert.equal(response.headers.get('Content-Range'), contentRange);
  assert.equal(response.headers.get('Content-Length'), String(expected.length));
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
}
for (const range of ['bytes=999-', 'bytes=9-3', 'bytes=-0', 'bytes=-', 'bytes=0-1,3-5', 'items=0-1', 'bytes=NaN-1', '', 'bytes=' + '9'.repeat(128) + '-']) {
  response = await status(audio({ Range: range }), 416);
  assert.equal(response.headers.get('Content-Range'), `bytes */${fixture.length}`);
  assert.equal(await response.text(), '');
}
response = await status(audio({ Range: 'bytes=1-2', 'If-Range': etag }), 206);
assert.equal(await response.text(), fixture.subarray(1, 3).toString());
for (const ifRange of ['"old-version"', 'W/' + etag, 'Sat, 28 Nov 2026 00:00:00 GMT', '']) {
  response = await status(audio({ Range: 'bytes=invalid', 'If-Range': ifRange }), 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture);
}
const audioGetsBeforeHead = reads.filter(r => r.key !== 'cms/state.json').length;
for (const headers of [{}, { Range: 'bytes=0-1', 'If-Range': etag }, { Range: 'invalid' }]) {
  response = await status(audio(headers, 'HEAD'), 200);
  assert.equal(response.body, null);
  assert.equal(response.headers.get('Content-Length'), String(fixture.length));
  assert.equal(response.headers.get('Content-Range'), null);
  assert.equal(response.headers.get('ETag'), etag);
}
assert.equal(reads.filter(r => r.key !== 'cms/state.json').length, audioGetsBeforeHead);
response = await status(send(episodePath, { method: 'HEAD' }), 401);
assert.equal(response.body, null);
console.log('PASS: single/suffix/open/clamped ranges, 416, strong If-Range and full metadata/body-free HEAD.');

const malformed = [null, [], {}, { episodeId: 1 }, { episodeId: 'bad' }, { episodeId, extra: true }];
for (const body of malformed.map(JSON.stringify).concat([
  '{bad json', `{"episodeId":"${episodeId}","episodeId":"${otherId}"}`, `{"episodeId":"${episodeId}","__proto__":{}}`,
])) await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 'invalid-input'), 400);
for (const type of ['', 'text/plain', 'application/jsonp', 'application/json; charset=latin1']) {
  await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify({ episodeId }) }, 'invalid-input'), 415);
}
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }, body: '{}' }, 'invalid-input'), 415);
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, 'invalid-input'), 400);
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': '1025' }, body: '{}' }, 'invalid-input'), 413);
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ' '.repeat(1025) }, 'invalid-input'), 413);
for (const length of ['NaN', '-1', '9999999999999999999999', '1']) {
  await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': length }, body: '{}' }, 'invalid-input'), 400);
}
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: Buffer.from([0xff]) }, 'invalid-input'), 400);
let cancelled = false;
const oversized = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(700)); }, cancel() { cancelled = true; } });
await status(send(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: oversized }, 'oversize-stream'), 413);
assert(cancelled, 'oversized stream cancelled without reading an unbounded body');
for (const route of [sessionPath + '?token=secret', episodePath + '?authorization=secret', episodePath + '?unknown=1']) await status(send(route), 400);
for (const route of ['/api/native', '/api/native/radio', sessionPath + '/', episodePath + '/', episodePath.replace(episodeId, 'a'.repeat(36)), episodePath + '%2fextra', episodePath.replace('episode/', 'episode//'), '/api/native/radio/episode/%31' + episodeId.slice(1)]) {
  await status(send(route), 404);
}
response = await status(send(sessionPath), 405);
assert.match(response.headers.get('Allow'), /POST/);
response = await status(send(episodePath, { method: 'POST' }), 405);
assert.match(response.headers.get('Allow'), /GET, HEAD/);
console.log('PASS: strict JSON/schema/duplicate keys/UTF-8, bounded streaming/declared bodies, methods, queries and malformed routes.');

const shortKeyHandler = createNativePlayback({ env: { ...env, RADIO_SESSION_SECRET: 'x'.repeat(31) }, origin });
await status(shortKeyHandler(request(sessionPath, { method: 'POST' })), 503);
await status(shortKeyHandler(request(episodePath)), 503);
const missingKeyHandler = createNativePlayback({ env: { RADIO_AUDIO: bucket }, origin });
await status(missingKeyHandler(request(sessionPath, { method: 'POST' })), 503);
await status(missingKeyHandler(request(episodePath)), 503);
const minimumKeyHandler = createNativePlayback({ env: { ...env, RADIO_SESSION_SECRET: 'x'.repeat(32) }, origin });
await status(minimumKeyHandler(request(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ episodeId }) })), 200);
const noBucketHandler = createNativePlayback({ env: { RADIO_SESSION_SECRET: secret }, origin });
await status(noBucketHandler(request(sessionPath, { method: 'POST' })), 503);
await status(noBucketHandler(request(episodePath)), 503);
const storedAudio = objects.get(audioKey);
objects.delete(audioKey);
await status(audio(), 404);
await status(issue(), 404);
objects.set(audioKey, { ...storedAudio, customMetadata: { kind: 'image' } });
await status(audio(), 404);
objects.set(audioKey, { ...storedAudio, size: -1 });
await status(audio(), 503);
objects.set(audioKey, { ...storedAudio, size: 0, bytes: Buffer.alloc(0) });
await status(audio({ Range: 'bytes=0-' }), 416);
objects.set(audioKey, storedAudio);
for (const fault of ['state', 'head', 'get', 'replacement', 'missingGet']) {
  faults[fault] = true;
  response = await status(audio({ Range: 'bytes=0-2' }), 503);
  assert.equal(response.headers.get('Content-Length'), null);
  assert.equal(response.headers.get('Content-Range'), null);
  assert(!/PRIVATE|secret|uploads/.test(await response.text()));
  if (['state', 'head'].includes(fault)) await status(issue(), 503);
  delete faults[fault];
}
console.log('PASS: missing/short signing key, absent storage/object, bad metadata, storage races/errors fail closed without leaked details.');

let rateClock = clock;
const limited = createNativePlayback({ env, origin, now: () => rateClock, rateLimit: { windowMs: 1000, sessions: 2, requests: 4, maxIPs: 2 } });
const limitedPost = ip => limited(request(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ episodeId }) }), ip);
await status(limitedPost('a'), 200);
await status(limitedPost('a'), 200);
response = await status(limitedPost('a'), 429);
assert.equal(response.headers.get('Retry-After'), '1');
await status(limited(request(episodePath), 'a'), 401);
await status(limited(request(episodePath), 'a'), 401);
await status(limited(request(episodePath), 'a'), 429);
await status(limitedPost('b'), 200);
await status(limitedPost('rotating-c'), 429);
await status(limitedPost('a'), 429); // Capacity does not evict active limits.
rateClock += 1000;
await status(limitedPost('rotating-c'), 200);
await status(limitedPost('a'), 200);
console.log('PASS: independent session/total IP throttles, Retry-After, bounded cache saturation, no eviction bypass and expiry reclamation.');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-native-test-'));
let app;
try {
  const publicRoot = path.join(temp, 'public');
  fs.mkdirSync(publicRoot);
  fs.writeFileSync(path.join(publicRoot, 'index.html'), '<!doctype html><title>Test</title>');
  app = createApplication({ publicRoot, storageRoot: path.join(temp, 'private'), origin, ownerEmails: 'owner@example.com', sessionSecret: secret });
  app.env.RADIO_AUDIO = bucket; // Exercise the real VPS router with a private mock bucket.
  response = await app.handle(request(sessionPath, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Blackstone-Client': 'ios' }, body: JSON.stringify({ episodeId }) }), 'native-integration');
  assert.equal(response.status, 200);
  const integrated = await response.json();
  response = await app.handle(new Request(integrated.url, { headers: { Authorization: `Bearer ${integrated.authorization}`, Range: 'bytes=0-2' } }));
  assert.equal(response.status, 206);
  assert.equal(await response.text(), 'ID3');
  response = await app.handle(request('/api/content'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  const content = await response.json();
  assert.equal(content.episodes.find(e => e.id === episodeId).title, 'Published');
  assert(!JSON.stringify(content).includes('uploads/'));
  const setup = new URL(await app.auth.issueInvite('owner@example.com')).hash.slice('#setup='.length);
  response = await app.handle(request('/api/auth/activate', { method: 'POST', headers: { Origin: origin, 'X-Blackstone-Admin': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: setup, password: 'test-native-admin-password' }) }));
  assert.equal(response.status, 200);
  response = await app.handle(request('/api/auth/login', { method: 'POST', headers: { Origin: origin, 'X-Blackstone-Admin': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.com', password: 'test-native-admin-password' }) }));
  assert.equal(response.status, 200);
  const adminCookie = response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await app.handle(request('/api/admin/session', { headers: { Cookie: adminCookie } }))).status, 200);
  assert.equal((await app.handle(request(episodePath, { headers: { Cookie: adminCookie } }))).status, 401);
  const browserCookie = (await app.handle(request('/'))).headers.get('Set-Cookie').split(';')[0];
  assert.equal((await app.handle(request(episodePath, { headers: { Cookie: browserCookie } }))).status, 401);
  for (const route of ['/api/radio/episode/' + episodeId, '/api/radio/blackstone-001']) {
    assert.equal((await app.handle(request(route))).status, 403);
    assert.equal((await app.handle(request(route, { headers: { Authorization: `Bearer ${integrated.authorization}`, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'audio' } }))).status, 403);
  }
  assert.equal((await app.handle(request('/api/admin/session', { headers: { Authorization: `Bearer ${integrated.authorization}` } }))).status, 401);
  assert.equal((await app.handle(request('/admin/'))).status, 303);
  assert.equal((await app.handle(request('/api/radio/session', { method: 'POST', headers: { Origin: 'capacitor://localhost' } }))).status, 403);
  for (const route of ['/uploads/' + audioKey.split('/')[1], '/assets/example.mp3', '/server/native-playback.mjs', '/api/native/radio/session/extra']) {
    assert.equal((await app.handle(request(route))).status, 404);
  }
  assert.equal((await app.handle(new Request('https://foreign.example' + sessionPath, { method: 'POST' }))).status, 421);
  console.log('PASS: VPS routing, native HTTP content, genuine admin/browser cookie isolation, existing web denial, private files and host checks.');
} finally { await app?.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
console.log('PASS: all native playback checks. No deployment performed.');
