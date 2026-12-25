import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { openStorage } from './vps-storage.mjs';
import { createAuth } from './vps-auth.mjs';
import { createListenerAuth } from './listener-auth.mjs';
import { createListenerEmail } from './listener-email.mjs';
import { createNativePlayback } from './native-playback.mjs';
import { createAppDownloads } from './app-downloads.mjs';
import { createCommunity } from './community.mjs';
import { announceRelease } from './station-notices.mjs';
import { onRequest } from '../functions/_middleware.js';
import { json, securityHeaders, readState, permissionsFor, hostChannels, CHANNELS, canDeleteEpisodes } from './content.js';
import { assertAccountAllowed } from './community-schema.mjs';
import { createEpisodeReviews } from './episode-reviews.mjs';

export function createApplication({ publicRoot, storageRoot, origin, ownerEmails, sessionSecret, mysql, rssEmail, episodeReviewerId = process.env.EPISODE_REVIEWER_LISTENER_ID, listenerMailer = createListenerEmail({ origin }) }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://') || !ownerEmails || sessionSecret?.length < 32) throw new Error('Missing production configuration');
  const base = fs.realpathSync(publicRoot), { db, bucket } = openStorage(storageRoot, mysql);
  const env = { PODCAST_OWNER_EMAIL: rssEmail, RADIO_AUDIO: bucket, ADMIN_EMAILS: ownerEmails, RADIO_SESSION_SECRET: sessionSecret, AUTH_MODE: 'password', STORE_CHECKOUT_HOSTS: process.env.STORE_CHECKOUT_HOSTS || 'buy.stripe.com' };
  env.EPISODE_REVIEWER_LISTENER_ID = episodeReviewerId;
  env.listenerForAdministration = async (id, { allowBanned = false } = {}) => {
    const account = await db.prepare('SELECT id,email,display_name FROM listener_accounts WHERE id=?').get(id);
    if (account && !allowBanned) await assertAccountAllowed(db, id);
    return account;
  };
  const auth = createAuth(db, env, origin, { authenticateMember: request => listeners.authenticate(request) });
  const listeners = createListenerAuth(db, origin, listenerMailer, { publicRoot: base, codeSecret: sessionSecret, avatarBucket: bucket,
    onAccountDeleted: async account => {
      const {data,etag}=await readState(env);
      const linked=(data.users||[]).filter(user=>user.listenerId===account.id);
      if(!linked.length)return;
      data.users=data.users.filter(user=>user.listenerId!==account.id);
      data.audit=[...(data.audit||[]).filter(entry=>!linked.some(user=>user.id===entry.id)),{at:new Date().toISOString(),actor:'listener:'+account.id,action:'delete-member-access',kind:'users',title:'会员注销，撤销关联授权'}].slice(-200);
      const stored=await bucket.put('cms/state.json',JSON.stringify(data),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
      if(!stored)throw Object.assign(new Error('账号权限已变更，请重试注销。'),{status:409});
      for(const user of linked)for(const table of ['sessions','invitations','credentials'])await db.prepare('DELETE FROM '+table+' WHERE email=?').run(user.email);
    } });
  const community = createCommunity({ db, env, origin, auth, listeners });
  const episodeReviews = createEpisodeReviews({ db, env, listeners, origin });
  const nativePlayback = createNativePlayback({ env, origin });
  const appDownloads = createAppDownloads(base);
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };
  function staticResponse(url) {
    let route;
    try { route = decodeURIComponent(url.pathname); } catch { return json({ error: 'Invalid path' }, 400); }
    if (route === '/') route = '/index.html';
    if (route === '/app' || route === '/app/') route = '/app.html';
    if (route === '/admin' || route === '/admin/') route = '/admin/index.html';
    if (route === '/admin/login') route = '/admin/login.html';
    if (route.split('/').some(part => part.startsWith('.'))) return json({ error: 'Not found' }, 404);
    const file = path.resolve(base, '.' + route), type = types[path.extname(file)];
    if (!type || !file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile() || !fs.realpathSync(file).startsWith(base + path.sep)) return json({ error: 'Not found' }, 404);
    return new Response(Readable.toWeb(fs.createReadStream(file)), { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' } });
  }
  const publicLoginFiles = new Set(['/admin/login', '/admin/login.html', '/admin/login.js', '/admin/admin.css', '/admin/vendor/tabler.min.css']);
  async function handle(request, ip = 'local') {
    const url = new URL(request.url);
    if (url.origin !== origin) return json({ error: 'Unknown origin' }, 421);
    if (url.pathname === '/api/listener/publishing') {
      if (request.method !== 'GET') return json({ error: '仅支持 GET 请求。' }, 405);
      try {
        const listener = await listeners.authenticate(request);
        let actor = null;
        try { actor = await auth.memberActor(request); }
        catch (error) { if (error.status !== 403) throw error; }
        const canUpload = !!actor && permissionsFor(actor).includes('episodes');
        const reviewer = env.EPISODE_REVIEWER_LISTENER_ID;
        const application = !canUpload && reviewer ? await db.prepare("SELECT id FROM station_messages WHERE sender=? AND recipient=? AND title LIKE '主持人申请｜%' AND created_at>? ORDER BY created_at DESC LIMIT 1").get(listener.email, reviewer, Date.now() - 90 * 86400000) : null;
        return json({ canUpload, channels: canUpload ? actor.role === 'channel_host' ? hostChannels(actor) : CHANNELS : [], applicationPending: !!application, ...(actor && canDeleteEpisodes(actor) ? {canManageEpisodes: true} : {}) });
      } catch (error) { return json({ error: error.status ? error.message : '暂时无法核对上传权限，请重试。' }, error.status || 503); }
    }
    const download = appDownloads(request); if (download) return download;
    const reviewResponse = await episodeReviews.handle(request); if (reviewResponse) return reviewResponse;
    const communityResponse = await community.handle(request, ip); if (communityResponse) return communityResponse;
    const listenerResponse = await listeners.handle(request, ip); if (listenerResponse) return listenerResponse;
    const nativeResponse = await nativePlayback(request, ip); if (nativeResponse) return nativeResponse;
    const authResponse = await auth.handle(request, ip); if (authResponse) return authResponse;
    if (publicLoginFiles.has(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
      const result = staticResponse(url);
      for (const [key, value] of Object.entries(securityHeaders)) result.headers.set(key, value);
      return result;
    }
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      try { await auth.authenticate(request); }
      catch { return new Response(null, { status: 303, headers: { Location: '/admin/login', 'Cache-Control': 'no-store' } }); }
    }
    if (url.pathname === '/healthz') { await db.check(); return json({ ok: true }); }
    const contentRequest = () => onRequest({ request, env, authenticate: auth.authenticate, next: async () => ['GET', 'HEAD'].includes(request.method) ? staticResponse(url) : json({ error: 'Method not allowed' }, 405) });
    if (url.pathname === '/api/admin/content' && request.method === 'POST') {
      try { return await db.transaction(async () => {
        const result = await contentRequest();
        if (!result.ok) throw result;
        await auth.revokeDisabled();
        return result;
      }); } catch(error) { if(error instanceof Response)return error;throw error; }
    }
    return contentRequest();
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== new URL(origin).host || !req.url.startsWith('/') || req.url.startsWith('//')) { res.writeHead(421); res.end(); return; }
      const url = new URL(req.url, origin), headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      const request = new Request(url, { method: req.method, headers, ...(!['GET', 'HEAD'].includes(req.method) ? { body: Readable.toWeb(req), duplex: 'half' } : {}) });
      const result = await handle(request, req.headers['x-real-ip'] || req.socket.remoteAddress);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      if (req.method === 'HEAD' || !result.body) { await result.body?.cancel(); res.end(); }
      else { const stream = Readable.fromWeb(result.body); stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res); }
    } catch (error) { if (!res.headersSent) res.writeHead(error.status || 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"error":"服务暂时不可用。"}'); }
  });
  server.requestTimeout = 15 * 60 * 1000; server.headersTimeout = 15000;
  return { server, handle, auth, env, db };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.umask(0o077);
  const app = createApplication({ publicRoot: process.env.PUBLIC_ROOT, rssEmail: process.env.PODCAST_OWNER_EMAIL, storageRoot: process.env.STORAGE_ROOT, origin: process.env.PUBLIC_ORIGIN, ownerEmails: process.env.ADMIN_EMAILS, sessionSecret: process.env.RADIO_SESSION_SECRET,
    mysql: process.env.DATABASE_DRIVER === 'mysql' ? { host: process.env.MYSQL_HOST, port: process.env.MYSQL_PORT, user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE } : undefined });
  if (process.argv.includes('--owner-invite')) {
    // Only usable from the private server console. Never served by a public endpoint.
    const owner = process.env.ADMIN_EMAILS.split(',')[0].trim().toLowerCase();
    console.log(await app.auth.issueInvite(owner)); await app.db.close();
  } else {
    await app.db.check();
    if (process.env.BLACKSTONE_ANNOUNCE_RELEASE) {
      try {
        const sent = await announceRelease(app.db, process.env.PUBLIC_ROOT, process.env.BLACKSTONE_ANNOUNCE_RELEASE);
        console.log(sent ? 'Release notice added to inboxes' : 'No new release notice');
      } catch (error) {
        console.error('Release notice failed; retry after checking the distribution:', error.message);
      }
    }
    app.server.listen(Number(process.env.PORT || 8790), '127.0.0.1', () => console.log('Blackstone service listening on loopback'));
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => app.server.close(async () => { await app.db.close(); process.exit(0); }));
  }
}
