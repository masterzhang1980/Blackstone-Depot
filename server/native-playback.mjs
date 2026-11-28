import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readState } from './content.js';

const namespace = '/api/native';
const sessionPath = `${namespace}/radio/session`;
const episodePrefix = `${namespace}/radio/episode/`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const audioKey = /^uploads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp3$/;
const purpose = 'blackstone-native-radio-v1';
const lifetime = 8 * 60 * 60; // Seconds; survives suspended JS, playback and seeking.
const bodyLimit = 1024;
const corsHeaders = new Set(['authorization', 'content-type', 'range', 'if-range', 'x-blackstone-client']);
const digest = value => createHash('sha256').update(value).digest('hex');
class Failure extends Error {
  constructor(status) { super('Native playback request failed'); this.status = status; }
}
const fail = status => { throw new Failure(status); };

async function sessionBody(request) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '') ||
      ![null, 'identity'].includes(request.headers.get('Content-Encoding'))) fail(415);
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)))) fail(400);
  if (Number(declared) > bodyLimit) fail(413);
  const reader = request.body?.getReader();
  if (!reader) fail(400);
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) { reader.cancel().catch(() => {}); fail(413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (declared !== null && Number(declared) !== size) fail(400);
  let body, text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
    body = JSON.parse(text);
  } catch { fail(400); }
  // Exactly one string property, including at the syntax level: JSON.parse alone
  // would silently accept duplicate episodeId keys. Escaped JSON strings are OK.
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 ||
      typeof body.episodeId !== 'string' || !uuid.test(body.episodeId) ||
      !/^\s*\{\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*\}\s*$/.test(text)) fail(400);
  return body.episodeId.toLowerCase();
}

function byteRange(value, size) {
  if (value.length > 128) fail(416);
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) fail(416);
  const total = BigInt(size);
  const first = match[1] ? BigInt(match[1]) : null;
  const last = match[2] ? BigInt(match[2]) : null;
  if (first === null) {
    if (last === 0n) fail(416);
    const length = last > total ? total : last;
    return { offset: Number(total - length), length: Number(length) };
  }
  if (first >= total || (last !== null && last < first)) fail(416);
  const end = last === null || last >= total ? total - 1n : last;
  return { offset: Number(first), length: Number(end - first + 1n) };
}

/** Anonymous published-programme listening, NOT user/app authentication.
 * Native HTTP/media clients may omit Origin ONLY in this namespace. The optional
 * X-Blackstone-Client: ios/android header is informational and never trusted.
 * Cookies (including admin/browser listener cookies) never authorize playback.
 * No query parameters are accepted; tokens travel only in Authorization: Bearer.
 * GET /api/content remains a native HTTP call, with the website CORS unchanged.
 * Use a random RADIO_SESSION_SECRET of at least 32 characters; the derived HMAC
 * key and signed purpose/origin separate these tokens from browser/admin sessions.
 */
export function createNativePlayback({ env, origin, allowWebsiteOrigin = false, now = Date.now, rateLimit = {} }) {
  if (!origin?.startsWith('https://') || new URL(origin).origin !== origin) throw new Error('Invalid native playback origin');
  const secret = env.RADIO_SESSION_SECRET;
  const key = typeof secret === 'string' && secret.length >= 32
    ? createHmac('sha256', secret).update(`${purpose}:key`).digest() : null;
  const allowedOrigins = new Set(['capacitor://localhost', 'https://localhost', ...(allowWebsiteOrigin ? [origin] : [])]);
  const limits = { windowMs: 60000, requests: 240, sessions: 20, maxIPs: 4096, ...rateLimit };
  if (Object.values(limits).some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error('Invalid native rate limit');
  const clients = new Map();
  let nextSweep = 0;
  function throttle(ip, session) {
    const time = now();
    if (time >= nextSweep) {
      for (const [id, entry] of clients) if (entry.until <= time) clients.delete(id);
      nextSweep = time + limits.windowMs;
    }
    // Hash untrusted IP input so the bounded cache also has bounded key sizes.
    const id = digest(String(ip || 'unknown'));
    let entry = clients.get(id);
    if (entry?.until <= time) { clients.delete(id); entry = null; }
    if (!entry) {
      // Reject new IPs at capacity rather than evicting active counters (which
      // would let a rotating-IP caller reset someone else's rate limit).
      if (clients.size >= limits.maxIPs) return Math.ceil(limits.windowMs / 1000);
      entry = { until: time + limits.windowMs, requests: 0, sessions: 0 };
      clients.set(id, entry);
    }
    if (entry.requests >= limits.requests || session && entry.sessions >= limits.sessions) return Math.max(1, Math.ceil((entry.until - time) / 1000));
    entry.requests++;
    if (session) entry.sessions++;
    return 0;
  }
  const signature = payload => createHmac('sha256', key).update(`${purpose}\0${origin}\0${payload}`).digest();
  function verify(request, episodeId) {
    const match = /^Bearer ([A-Za-z0-9_-]{1,1024})\.([A-Za-z0-9_-]{43})$/i.exec(request.headers.get('Authorization') || '');
    if (!match) fail(401);
    const [, payload, encodedSignature] = match;
    const actual = Buffer.from(encodedSignature, 'base64url');
    if (actual.toString('base64url') !== encodedSignature || actual.length !== 32 || !timingSafeEqual(actual, signature(payload))) fail(401);
    let claims;
    try {
      const bytes = Buffer.from(payload, 'base64url');
      if (bytes.toString('base64url') !== payload) fail(401);
      claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch { fail(401); }
    const time = Math.floor(now() / 1000);
    if (!claims || Object.keys(claims).sort().join(',') !== 'episodeId,exp,fingerprint,iat,nonce,purpose' ||
        claims.purpose !== purpose || claims.episodeId !== episodeId ||
        typeof claims.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(claims.fingerprint) ||
        typeof claims.nonce !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(claims.nonce) ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) ||
        claims.iat < 0 || claims.iat > time || claims.exp <= time || claims.exp <= claims.iat || claims.exp - claims.iat > lifetime) fail(401);
    return claims;
  }
  async function publishedEpisode(id) {
    const { data } = await readState(env);
    const published = data.episodes.find(row => row?.id === id)?.published;
    if (!published || typeof published.audioKey !== 'string' || !audioKey.test(published.audioKey) || typeof published.publishedAt !== 'string' ||
        published.publishedAt.length > 64 || !Number.isFinite(Date.parse(published.publishedAt))) fail(404);
    return { key: published.audioKey, fingerprint: digest(JSON.stringify([published.audioKey, published.publishedAt])) };
  }
  async function metadataFor(storageKey) {
    const metadata = await env.RADIO_AUDIO.head(storageKey);
    if (!metadata || metadata.customMetadata?.kind !== 'audio') fail(404);
    if (!Number.isSafeInteger(metadata.size) || metadata.size < 0 || typeof metadata.etag !== 'string' || !metadata.etag) fail(503);
    return metadata;
  }

  return async function handleNativePlayback(request, ip = 'unknown') {
    const url = new URL(request.url);
    if (url.pathname !== namespace && !url.pathname.startsWith(`${namespace}/`)) return null;
    const requestOrigin = request.headers.get('Origin');
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', Vary: 'Origin' };
    if (allowedOrigins.has(requestOrigin)) {
      headers['Access-Control-Allow-Origin'] = requestOrigin;
      headers['Access-Control-Expose-Headers'] = 'Content-Length, Content-Range, Accept-Ranges, ETag, Retry-After';
    }
    const response = (status, extra = {}, body = null) => new Response(body, { status, headers: { ...headers, ...extra } });
    const error = status => response(status, { 'Content-Type': 'application/json; charset=utf-8', ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) },
      request.method === 'HEAD' ? null : JSON.stringify({ error: status === 503 ? 'Service unavailable' : 'Native playback request denied' }));
    try {
      if (url.origin !== origin) return error(421);
      const retry = throttle(ip, url.pathname === sessionPath && request.method === 'POST');
      if (retry) return response(429, { 'Retry-After': String(retry) });
      if (requestOrigin !== null && !allowedOrigins.has(requestOrigin)) return error(403);
      if (url.search || url.href.includes('?') || url.hash) return error(400);
      const isSession = url.pathname === sessionPath;
      const id = url.pathname.startsWith(episodePrefix) ? url.pathname.slice(episodePrefix.length) : '';
      if (!isSession && !uuid.test(id)) return error(404);
      const methods = isSession ? ['POST'] : ['GET', 'HEAD'];
      if (request.method === 'OPTIONS') {
        if (!allowedOrigins.has(requestOrigin) || !methods.includes(request.headers.get('Access-Control-Request-Method'))) return error(403);
        const requested = request.headers.get('Access-Control-Request-Headers');
        if (requested && requested.split(',').some(h => !corsHeaders.has(h.trim().toLowerCase()))) return error(403);
        return response(204, { 'Access-Control-Allow-Methods': methods.join(', '), 'Access-Control-Allow-Headers': [...corsHeaders].join(', ') });
      }
      if (!methods.includes(request.method)) return response(405, { Allow: [...methods, 'OPTIONS'].join(', ') });
      if (!key || !env.RADIO_AUDIO) return error(503);
      if (isSession) {
        const episodeId = await sessionBody(request);
        const episode = await publishedEpisode(episodeId);
        await metadataFor(episode.key);
        const iat = Math.floor(now() / 1000), exp = iat + lifetime;
        const payload = Buffer.from(JSON.stringify({ purpose, episodeId, fingerprint: episode.fingerprint, iat, exp, nonce: randomBytes(16).toString('base64url') })).toString('base64url');
        return response(200, { 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify({
          url: `${origin}${episodePrefix}${episodeId}`, authorization: `${payload}.${signature(payload).toString('base64url')}`, expiresAt: exp * 1000,
        }));
      }
      const episodeId = id.toLowerCase();
      const claims = verify(request, episodeId);
      // Always read the live published snapshot; drafts cannot affect a session,
      // while unpublish/replacement revokes it on the very next request.
      const episode = await publishedEpisode(episodeId);
      if (claims.fingerprint !== episode.fingerprint) return error(401);
      const metadata = await metadataFor(episode.key);
      const etag = `"${digest(JSON.stringify([episode.fingerprint, metadata.etag]))}"`;
      Object.assign(headers, { 'Content-Type': 'audio/mpeg', 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes', ETag: etag });
      // Only our strong ETag can validate If-Range. Dates/weak/unknown validators
      // receive the full representation. RFC Range is ignored for HEAD.
      const rangeHeader = request.headers.get('Range'), ifRange = request.headers.get('If-Range');
      let range = null;
      if (request.method === 'GET' && rangeHeader !== null && (ifRange === null || ifRange === etag)) {
        try { range = byteRange(rangeHeader, metadata.size); }
        catch (e) { if (e instanceof Failure && e.status === 416) return response(416, { 'Content-Range': `bytes */${metadata.size}` }); throw e; }
      }
      headers['Content-Length'] = String(range?.length ?? metadata.size);
      if (range) headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${metadata.size}`;
      if (request.method === 'HEAD') return response(200);
      const object = await env.RADIO_AUDIO.get(episode.key, { ...(range ? { range } : {}), onlyIf: { etagMatches: metadata.etag } });
      if (!object?.body) {
        delete headers['Content-Length']; delete headers['Content-Range'];
        return error(503);
      }
      return response(range ? 206 : 200, {}, object.body);
    } catch (e) {
      delete headers['Content-Length']; delete headers['Content-Range'];
      return error(e instanceof Failure ? e.status : 503);
    }
  };
}
