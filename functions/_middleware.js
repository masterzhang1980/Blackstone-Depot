import { handleContent, readState } from '../server/content.js';
import { podcastFeed, isDistributed } from '../server/podcast.js';
const episodePath = '/api/radio/blackstone-001';
const episodeKey = 'blackstone/001.mp3';
const cookieName = '__Host-blackstone-listen';
const sessionLifetime = 2 * 60 * 60;
const encoder = new TextEncoder();

function response(status, extra = {}) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...extra },
  });
}

async function signingKey(env) {
  const secret = env.RADIO_SESSION_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) return null;
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/, '').replaceAll('+', '-').replaceAll('/', '_');
const nowSeconds = () => Math.floor(Date.now() / 1000);

async function sessionCookie(key, origin) {
  const expires = nowSeconds() + sessionLifetime;
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const value = `${expires}.${nonce}`;
  const signature = base64url(await crypto.subtle.sign('HMAC', key, encoder.encode(`${origin}:${value}`)));
  return `${cookieName}=${value}.${signature}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetime}`;
}

async function hasSession(request, key, origin) {
  const token = request.headers.get('Cookie')?.split(/;\s*/).find(cookie => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token || '');
  if (!match || Number(match[1]) <= nowSeconds()) return false;
  const [, expires, nonce, signature] = match;
  const bytes = Uint8Array.from(atob(signature.replaceAll('-', '+').replaceAll('_', '/') + '='), char => char.charCodeAt(0));
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(`${origin}:${expires}.${nonce}`));
}

function isAudioRequest(request, origin) {
  const site = request.headers.get('Sec-Fetch-Site');
  const destination = request.headers.get('Sec-Fetch-Dest');
  const referer = request.headers.get('Referer');
  if (site && site !== 'same-origin') return false;
  if (destination && destination !== 'audio') return false;
  // Support older player webviews that omit Fetch Metadata but send a same-origin referrer.
  return (site === 'same-origin' && destination === 'audio') || !!referer?.startsWith(`${origin}/`);
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size < 1) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ([first, last].some(value => value !== null && !Number.isSafeInteger(value))) return null;
  if (first === null) return last > 0 ? { offset: Math.max(0, size - last), length: Math.min(last, size) } : null;
  if (first >= size || (last !== null && last < first)) return null;
  return { offset: first, length: Math.min(last ?? size - 1, size - 1) - first + 1 };
}

async function playEpisode(request, env, origin, requestedId = null) {
  if (!['GET', 'HEAD'].includes(request.method)) return response(405, { Allow: 'GET, HEAD' });
  if (!isAudioRequest(request, origin)) return response(403);
  const key = await signingKey(env);
  if (!key || !env.RADIO_AUDIO) return response(503);
  if (!await hasSession(request, key, origin)) return response(403);

  let storageKey = episodeKey;
  try {
    const { data } = await readState(env);
    if (requestedId) {
      const published = data.episodes.find(row => row.id === requestedId)?.published;
      if (!published) return response(404);
      storageKey = published.audioKey;
    } else if ((data.managedChannels || []).includes('blackstone') || data.episodes.some(row => row.draft.channel === 'blackstone' && (row.wasPublished || row.published))) {
      return response(404);
    }
  } catch { return response(503); }
  return streamAudio(request, env, storageKey);
}

async function streamAudio(request, env, storageKey, podcast = false) {
  const metadata = await env.RADIO_AUDIO.head(storageKey);
  if (!metadata) return response(404);
  const headers = {
    'Content-Type': 'audio/mpeg',
    'Content-Disposition': 'inline',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': podcast ? 'cross-origin' : 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'ETag': metadata.httpEtag,
  };
  const rangeHeader = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  const useRange = request.method === 'GET' && rangeHeader && (!ifRange || ifRange === metadata.httpEtag);
  const range = useRange ? byteRange(rangeHeader, metadata.size) : null;
  if (useRange && !range) return response(416, { 'Content-Range': `bytes */${metadata.size}` });
  if (range) headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${metadata.size}`;
  headers['Content-Length'] = String(range?.length ?? metadata.size);
  if (request.method === 'HEAD') return new Response(null, { headers });

  const object = await env.RADIO_AUDIO.get(storageKey, {
    ...(range ? { range } : {}),
    onlyIf: { etagMatches: metadata.etag },
  });
  // During an upload replacement, fail cleanly and let the listener retry against the new version.
  if (!object?.body) return response(503);
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

export async function onRequest({ request, env, next, authenticate }) {
  const { origin, pathname } = new URL(request.url);
  if (pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/api/admin/') || pathname === '/api/content' || pathname.startsWith('/api/content/')) return handleContent({ request, env, next, authenticate });
  if (pathname === '/rss.xml' || pathname.startsWith('/podcast/')) {
    if (!['GET', 'HEAD'].includes(request.method)) return response(405, { Allow: 'GET, HEAD' });
    const audio = /^\/podcast\/([0-9a-f-]{36})\.mp3$/.exec(pathname);
    if (!audio && pathname !== '/rss.xml') return response(404);
    try {
      const { data } = await readState(env);
      if (!audio) return podcastFeed(request, data.episodes, env.PODCAST_OWNER_EMAIL);
      const entry = data.episodes.find(row => row.id === audio[1]);
      if (!isDistributed(entry)) return response(404);
      return await streamAudio(request, env, entry.published.audioKey, true);
    } catch { return response(503); }
  }
  const managedEpisode = /^\/api\/radio\/episode\/([0-9a-f-]{36})$/.exec(pathname);
  if (managedEpisode) return playEpisode(request, env, origin, managedEpisode[1]);
  if (pathname === episodePath) return playEpisode(request, env, origin);
  if (pathname === '/api/radio/session') {
    if (request.method !== 'POST') return response(405, { Allow: 'POST' });
    const site = request.headers.get('Sec-Fetch-Site');
    if (request.headers.get('Origin') !== origin || (site && site !== 'same-origin')) return response(403);
    const key = await signingKey(env);
    return key ? response(204, { 'Set-Cookie': await sessionCookie(key, origin) }) : response(503);
  }
  if (pathname.startsWith('/api/radio/')) return response(404);
  if (request.method !== 'GET') return next();
  const page = await next();
  if (page.status !== 200 || !page.headers.get('Content-Type')?.includes('text/html')) return page;
  const key = await signingKey(env);
  if (!key) return page;
  const html = new Response(page.body, page);
  html.headers.set('Cache-Control', 'private, no-store');
  html.headers.append('Set-Cookie', await sessionCookie(key, origin));
  return html;
}
