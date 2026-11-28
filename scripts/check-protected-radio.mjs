import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { onRequest } from '../functions/_middleware.js';

const origin = 'https://blackstone.example';
const episode = '/api/radio/blackstone-001';
const metadata = { size: 12, etag: 'test-etag', httpEtag: '"test-etag"' };
const fixture = '0123456789AB';
const env = {
  RADIO_SESSION_SECRET: 'local-unit-test-secret-not-valid-on-live-site',
  RADIO_AUDIO: {
    async head(key) { assert.equal(key, 'blackstone/001.mp3'); return metadata; },
    async get(key, options) {
      if (key === "cms/state.json") return null;
      const { range, onlyIf } = options;
      assert.equal(key, 'blackstone/001.mp3');
      assert.deepEqual(onlyIf, { etagMatches: metadata.etag });
      return { body: range ? fixture.slice(range.offset, range.offset + range.length) : fixture };
    },
  },
};
const send = (path, options, bindings = env, host = origin) => onRequest({
  request: new Request(host + path, options), env: bindings,
  next: () => new Response('player', { headers: { 'Content-Type': 'text/html' } }),
});
const html = await send('/');
assert.equal(html.status, 200);
assert.equal(await html.text(), 'player');
assert.match(html.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Strict/);
const cookie = html.headers.get('Set-Cookie').split(';')[0];
const audioHeaders = { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'audio' };
assert.equal((await send(episode, { headers: audioHeaders })).status, 403);
assert.equal((await send(episode, { headers: { Cookie: cookie } })).status, 403);
assert.equal((await send(episode, { headers: { ...audioHeaders, Cookie: cookie, 'Sec-Fetch-Dest': 'document' } })).status, 403);
assert.equal((await send(episode, { headers: { ...audioHeaders, Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
assert.equal((await send(episode, { headers: { ...audioHeaders, Cookie: cookie.replace(/\.([A-Za-z0-9_-])/, (_, c) => c === 'A' ? '.B' : '.A') } })).status, 403);
assert.equal((await send(episode, { headers: { ...audioHeaders, Cookie: cookie } }, env, 'https://other.example')).status, 403);
assert.equal((await send('/api/radio/session', { method: 'POST', headers: { Origin: 'https://other.example' } })).status, 403);
const renewal = await send('/api/radio/session', { method: 'POST', headers: { Origin: origin } });
assert.equal(renewal.status, 204);
assert.notEqual(renewal.headers.get('Set-Cookie').split(';')[0], cookie);
const fakeNow = Date.now;
try {
  const later = fakeNow() + 121 * 60 * 1000;
  Date.now = () => later;
  assert.equal((await send(episode, { headers: { ...audioHeaders, Cookie: cookie } })).status, 403);
} finally { Date.now = fakeNow; }

const fetchAudio = (extra = {}, method = 'GET', bindings) => send(episode, { method, headers: { ...audioHeaders, Cookie: cookie, ...extra } }, bindings);
const first = await fetchAudio({ Range: 'bytes=0-1' });
assert.equal(first.status, 206);
assert.equal(first.headers.get('Content-Range'), 'bytes 0-1/12');
assert.equal(first.headers.get('Content-Length'), '2');
assert.equal(first.headers.get('Cache-Control'), 'private, no-store');
assert.equal(first.headers.get('Content-Disposition'), 'inline');
assert.equal(await first.text(), '01');
const tail = await fetchAudio({ Range: 'bytes=-3' });
assert.equal(tail.status, 206);
assert.equal(await tail.text(), '9AB');
assert.equal(await (await fetchAudio({ Range: 'bytes=9-' })).text(), '9AB');
assert.equal((await fetchAudio({ Range: 'bytes=12-' })).status, 416);
assert.equal((await fetchAudio({ Range: 'bytes=0-1,5-6' })).status, 416);
assert.equal(await (await fetchAudio({ Range: 'bytes=9-', 'If-Range': '"old-version"' })).text(), fixture);
const head = await fetchAudio({}, 'HEAD');
assert.equal(head.status, 200);
assert.equal(head.headers.get('Content-Length'), '12');
assert.equal(await head.text(), '');
assert.equal((await fetchAudio({}, 'GET', { ...env, RADIO_AUDIO: { head: async () => null, get: async () => null } })).status, 404);
assert.equal((await fetchAudio({}, 'GET', {})).status, 503);
assert.equal((await send(episode, { headers: { Cookie: cookie, Referer: `${origin}/` } })).status, 200);

const release = new URL('../.pages-dist/', import.meta.url);
assert.match(readFileSync(new URL('index.html', release), 'utf8'), /name="blackstone-playback" content="protected"/);
assert.equal(existsSync(new URL('assets/continuous-test/', release)), false);
assert.equal(existsSync(new URL('continuous-test.html', release)), false);
assert.equal(existsSync(new URL('mini-preview.html', release)), false);
assert.match(readFileSync(new URL('index.html', release), 'utf8'), /controlslist="nodownload/);
console.log('PASS: release excludes previews and programme files, signed sessions, expiry, direct navigation and offsite denial, private streamed bytes, audio seeking, and missing-object handling.');
