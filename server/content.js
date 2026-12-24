import { createRemoteJWKSet, jwtVerify } from './vendor/jose/dist/webapi/index.js';

export const CHANNELS = ['blackstone', 'jazz', 'hiphop', 'retro', 'instrumental'];
export const BOARDS = [...CHANNELS, 'collection', 'news', 'originals', 'events', 'listening'];
export const moderatorBoards = user => ['moderator', 'channel_host'].includes(user?.role) && Array.isArray(user.boards) ? [...new Set(user.boards.filter(board => BOARDS.includes(board)))] : [];
export const hostChannels = user => user?.role === 'channel_host' && Array.isArray(user.channels) ? [...new Set(user.channels.filter(channel => CHANNELS.includes(channel)))] : [];
const stateKey = 'cms/state.json';
export const ROLE_PERMISSIONS = {
  administrator: ['episodes', 'products', 'users', 'audit', 'community', 'listeners', 'messages', 'words'],
  editor: ['episodes'], store_manager: ['products'],
  episode_manager: ['episodes'],
  listener: [], creator: [], moderator: ['community'],
  channel_host: ['episodes', 'community'],
};
export function permissionsFor(actor) {
  const permissions = (ROLE_PERMISSIONS[actor.role] || []).filter(permission => permission !== 'community' || actor.role !== 'channel_host' || moderatorBoards(actor).length);
  // Only the member session bound to the private reviewer ID can carry this grant.
  if (actor.role === 'episode_manager' && actor.memberSession && actor.stationBroadcaster) permissions.push('station_broadcast');
  return permissions;
}
export const canDeleteEpisodes = actor => ['administrator', 'episode_manager'].includes(actor?.role);
export async function assertLinkedListener(env, user) {
  if (!user.listenerId) return;
  if (!env.listenerForAdministration) fail('会员身份核验服务尚未配置。', 503);
  const listener = await env.listenerForAdministration(user.listenerId, { allowBanned: user.status !== 'active' || !(ROLE_PERMISSIONS[user.role] || []).length });
  if (!listener || listener.email !== user.email) fail('关联会员已注销或身份不匹配。', 403);
}
function requireChannel(actor, channel) {
  requirePermission(actor, 'episodes');
  if (actor.role === 'channel_host' && !hostChannels(actor).includes(channel)) fail('不能管理未分配的频道。', 403);
}
export const owners = env => (env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
export function visibleState(data, actor) {
  const permissions = permissionsFor(actor);
  return { ...data, episodes: permissions.includes('episodes') ? data.episodes.filter(row => actor.role !== 'channel_host' || hostChannels(actor).includes(row.draft.channel)) : [], products: permissions.includes('products') ? data.products : [], users: permissions.includes('users') ? (data.users || []) : [], audit: permissions.includes('audit') ? (data.audit || []) : [] };
}
export function requirePermission(actor, kind) {
  if (!permissionsFor(actor).includes(kind)) fail('当前角色没有此项操作权限。', 403);
}
const jwks = new Map();
const maxAudio = 90 * 1024 * 1024;
export const securityHeaders = {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' } });
}
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export async function authenticate(request, env) {
  const team = env.CF_ACCESS_TEAM_DOMAIN, aud = env.CF_ACCESS_AUD;
  const allow = owners(env);
  if (!team || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !aud || !allow.length) fail('管理员身份服务尚未配置，后台保持关闭。', 503);
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) fail('请通过管理员安全登录入口登录。', 401);
  try {
    if (!jwks.has(team)) jwks.set(team, createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`)));
    const { payload } = await jwtVerify(token, jwks.get(team), { issuer: `https://${team}`, audience: aud, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'email'], maxTokenAge: '24h' });
    if (typeof payload.email !== 'string') fail('此账户没有管理权限。', 403);
    const email = payload.email.toLowerCase();
    if (allow.includes(email)) return { email, role: 'administrator', owner: true };
    const { data } = await readState(env);
    const user = (data.users || []).find(u => u.email === email);
    if (!user || user.status !== 'active' || !ROLE_PERMISSIONS[user.role]?.length) fail('此账户没有管理权限或已停用。', 403);
    if (user.role === 'moderator' && !moderatorBoards(user).length) fail('尚未分配管理板块。', 403);
    if (user.role === 'channel_host' && !hostChannels(user).length) fail('尚未分配管理频道。', 403);
    await assertLinkedListener(env, user);
    return { email, role: user.role, owner: false, ...(['moderator', 'channel_host'].includes(user.role) ? { boards: moderatorBoards(user) } : {}), ...(user.role === 'channel_host' ? { channels: hostChannels(user) } : {}) };
  } catch (e) { if (e.status) throw e; fail('管理员登录已失效，请重新登录。', 401); }
}
function bucket(env) { if (!env.RADIO_AUDIO) fail('私有存储尚未配置。', 503); return env.RADIO_AUDIO; }
export async function readState(env) {
  const obj = await bucket(env).get(stateKey);
  if (!obj) return { data: { version: 1, episodes: [], products: [], users: [], audit: [] }, etag: null };
  const data = await obj.json();
  if (data.version !== 1 || !Array.isArray(data.episodes) || !Array.isArray(data.products)) fail('内容数据格式错误，请联系维护人员。', 503);
  return { data, etag: obj.etag };
}
const text = (v, max = 300) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const assetPattern = /^uploads\/[0-9a-f-]{36}\.(mp3|jpg|png|webp)$/;
function asset(v) { const value = text(v); if (value && !assetPattern.test(value)) fail('文件引用无效。'); return value; }
export function checkoutURL(value, env) {
  if (!value) return '';
  let url; try { url = new URL(value); } catch { fail('结账地址格式不正确。'); }
  const hosts = (env.STORE_CHECKOUT_HOSTS || 'buy.stripe.com').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.includes(url.hostname)) fail('请使用已批准的支付服务域名。');
  return url.href;
}
function validate(kind, body, env) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('资料格式错误。');
  const common = { title: text(body.title, 120), titleEn: text(body.titleEn, 160), description: text(body.description, 3000), descriptionEn: text(body.descriptionEn, 4000), coverKey: asset(body.coverKey), rightsConfirmed: body.rightsConfirmed === true };
  if (!common.title) fail('请填写标题。');
  if (kind === 'episodes') {
    if (!CHANNELS.includes(body.channel) || !/^\d{3,6}$/.test(body.number || '')) fail('请选择频道，并填写三至六位期号。');
    return { ...common, channel: body.channel, number: body.number, host: text(body.host, 100), hostEn: text(body.hostEn, 100), audioKey: asset(body.audioKey), rssEnabled: body.rssEnabled === true };
  }
  if (!['physical', 'digital'].includes(body.type) || !['available', 'soldout'].includes(body.availability)) fail('请选择商品类型和在售状态。');
  if (!Number.isSafeInteger(body.price) || body.price < 0 || body.price > 100000000 || !['USD', 'EUR', 'GBP', 'CNY', 'HKD'].includes(body.currency)) fail('请填写有效的价格和币种。');
  return { ...common, type: body.type, price: body.price, currency: body.currency, availability: body.availability, fulfillment: text(body.fulfillment, 1000), fulfillmentEn: text(body.fulfillmentEn, 1500), checkoutUrl: checkoutURL(text(body.checkoutUrl, 1500), env) };
}
async function checkAsset(env, key, kind, required = false) {
  if (!key) { if (required) fail('请先上传所需文件。'); return; }
  const found = await bucket(env).head(key);
  if (!found || found.customMetadata?.kind !== kind) fail('文件不存在或类型不匹配，请重新上传。');
  return found;
}
async function bodyJSON(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail('需要 JSON 请求。', 415);
  const length = Number(request.headers.get('Content-Length'));
  if (length > 24000) fail('资料内容过长。', 413);
  const reader = request.body?.getReader(); if (!reader) fail('缺少请求内容。');
  const chunks = []; let size = 0;
  for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > 24000) { reader.cancel().catch(() => {}); fail('资料内容过长。', 413); } chunks.push(value); }
  const bytes = new Uint8Array(size); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { fail('无法读取资料。'); }
}
export async function mutate(request, env, actor) {
  const body = await bodyJSON(request);
  if (!['episodes', 'products', 'users'].includes(body.kind) || !['save', 'submit', 'approve', 'publish', 'unpublish', 'delete'].includes(body.action)) fail('不支持的操作。');
  requirePermission(actor, body.kind);
  if (body.action === 'delete' && (body.kind !== 'episodes' || !canDeleteEpisodes(actor))) fail('只有管理员或电台节目管理员可以删除节目。', 403);
  const { data, etag } = await readState(env);
  if ((body.revision || null) !== etag) fail('内容已被其他管理员修改。请刷新后重新编辑，当前输入尚未清除。', 409);
  const beforeDelete = body.action === 'delete' ? JSON.stringify(data) : null;
  const rows = data[body.kind] || (data[body.kind] = []);
  let record = body.id ? rows.find(row => row.id === body.id) : null;
  if (body.id && !record) fail('记录不存在。', 404);
  if (body.kind === 'episodes') {
    requireChannel(actor, record?.draft.channel || body.data?.channel);
    if (actor.role === 'channel_host' && ['approve', 'publish', 'unpublish'].includes(body.action)) fail('频道主持提交节目后，由暗地在站内信确认发布。', 403);
  }
  if (body.action === 'submit' && body.kind !== 'episodes') fail('仅节目可以提交审核。');
  const reviewing = body.action === 'approve';
  if (reviewing) {
    if (body.kind !== 'episodes' || actor.role !== 'administrator' || !actor.reviewListenerId || actor.reviewListenerId !== record?.submission?.reviewerId || actor.reviewListenerId !== env.EPISODE_REVIEWER_LISTENER_ID) fail('请由暗地在自己的站内信中确认。', 403);
    if (!record?.submission || body.submissionId !== (record.submission.id || record.submission.at)) fail('这封审核来信已失效，请刷新站内信。', 409);
  }
  if (body.action === 'publish' && record?.submission) fail('请在站内信中确认这期节目的审核。', 409);
  if (body.action === 'submit' && record?.submission?.reviewerId) fail('节目已送审，请等待站内信通知。', 409);
  const submission = record?.submission;
  let reviewNotice;
  const notify = body.notifyListeners === true;
  if (notify) {
    requirePermission(actor, 'messages');
    if (!bucket(env).supportsEpisodeNotice || body.kind !== 'episodes' || body.action !== 'publish' ||
        !record || record.wasPublished || record.published) fail('仅支持在节目首次发布时发送站内信。');
  }
  if (body.action !== 'save' && !record) fail('请先保存草稿。');
  if (body.action === 'delete' && body.confirmTitle !== record.draft.title) fail('请输入完整节目标题确认删除。');
  if (body.kind === 'users' && body.data?.role === 'episode_manager') fail('电台节目管理员由私有账号配置指定。', 403);
  const now = new Date().toISOString();
  if (body.action === 'save') {
    let draft;
    if (body.kind === 'users') {
      const fields = body.data || {};
      const email = text(fields.email, 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !Object.hasOwn(ROLE_PERMISSIONS, fields.role) || !['active', 'suspended'].includes(fields.status)) fail('请填写有效邮箱、角色和状态。');
      if (owners(env).includes(email) || record && owners(env).includes(record.email)) fail('站点所有者由部署设置管理，不能在这里修改。', 403);
      if (email === actor.email || record?.email === actor.email) fail('不能修改自己的管理权限。', 403);
      if (rows.some(u => u.id !== body.id && u.email === email)) fail('该邮箱已存在。');
      if (record && record.email !== email) fail('已保存的身份邮箱不可更改。');
      if (fields.role === 'moderator' && (!Array.isArray(fields.boards) || !fields.boards.length || fields.boards.some(board => !BOARDS.includes(board)))) fail('请为版主选择至少一个有效板块。');
      if (fields.role === 'channel_host' && (!Array.isArray(fields.channels) || !fields.channels.length || fields.channels.some(channel => !CHANNELS.includes(channel)) || fields.boards !== undefined && (!Array.isArray(fields.boards) || fields.boards.some(board => !BOARDS.includes(board))))) fail('请选择至少一个有效频道及有效的管理板块。');
      const listenerId = record?.listenerId || fields.listenerId;
      if (record?.listenerId && fields.listenerId && fields.listenerId !== record.listenerId) fail('关联会员不可更换。');
      draft = { email, role: fields.role, status: fields.status, displayName: text(fields.displayName, 80), notes: text(fields.notes, 500), boards: moderatorBoards(fields), channels: hostChannels(fields), ...(listenerId ? { listenerId } : {}) };
      if (listenerId) {
        if (typeof listenerId !== 'string' || !/^[0-9a-f-]{36}$/.test(listenerId)) fail('会员账号无效。');
        await assertLinkedListener(env, draft);
      }
    } else draft = validate(body.kind, body.data, env);
    if (body.kind === 'episodes' && rows.some(row => row.id !== body.id && row.draft.channel === draft.channel && row.draft.number === draft.number)) fail('同一频道的期号不能重复。');
    if (record && body.kind === 'episodes' && (draft.channel !== record.draft.channel || draft.number !== record.draft.number)) fail('已保存节目的频道与期号不可变更，请新建节目。');
    if (body.kind !== 'users') await checkAsset(env, draft.coverKey, 'image');
    if (body.kind === 'episodes') {
      await checkAsset(env, draft.audioKey, 'audio');
      if (actor.role === 'channel_host') for (const key of [draft.audioKey, draft.coverKey].filter(Boolean)) await requireHostAsset(env, actor, key);
    }
    if (!record) { if (rows.length >= 1000) fail('已达到当前内容容量，请联系维护人员。'); record = { id: crypto.randomUUID(), published: null, createdAt: now }; rows.push(record); }
    if (body.kind === 'users') Object.assign(record, draft);
    else { record.draft = draft; delete record.submission; delete record.review; }
  }
  if (body.kind === 'users' && body.action !== 'save') fail('用户权限通过保存生效。');
  if (['publish', 'submit', 'approve'].includes(body.action)) {
    const draft = validate(body.kind, record.draft, env);
    if (!draft.rightsConfirmed || !draft.description) fail('发布前请补充介绍，并确认内容使用权。');
    if (body.kind === 'episodes' && !draft.coverKey) fail('发布前请上传节目封面。');
    await checkAsset(env, draft.coverKey, 'image');
    if (body.kind === 'episodes') {
      const audio = await checkAsset(env, draft.audioKey, 'audio', true);
      if (draft.rssEnabled) {
        draft.audioBytes = Number(audio.size);
        draft.rssPublishedAt = record.published?.rssPublishedAt || record.published?.publishedAt || now;
      }
    }
    if (body.kind === 'products' && !draft.fulfillment) fail('发布前请填写配送或数字内容交付说明。');
    if (body.action === 'submit') {
      const reviewerId = env.EPISODE_REVIEWER_LISTENER_ID;
      if (!reviewerId || !await env.listenerForAdministration?.(reviewerId)) fail('暗地的站内信审核账号尚未配置，请联系管理员。', 503);
      const member = (data.users || []).find(user => user.email === actor.email);
      record.submission = { id: crypto.randomUUID(), at: now, by: actor.email, listenerId: member?.listenerId || '', reviewerId };
      reviewNotice = { submission: record.submission, action: 'submit' };
    }
    else {
      record.published = { ...draft, publishedAt: now };
      record.wasPublished = true;
      delete record.submission;
    }
  }
  if (reviewing) {
    record.review = { action: body.action, at: now, by: actor.email, reviewerId: submission.reviewerId, submissionId: submission.id || submission.at };
    reviewNotice = { submission: { ...submission, listenerId: submission.listenerId || (data.users || []).find(user => user.email === submission.by)?.listenerId || '' }, action: body.action };
    delete record.submission;
  }
  if (body.action === 'unpublish') record.published = null;
  if (body.action === 'delete') {
    // Keep an explicit managed marker so removing the final record cannot revive samples.
    data.managedChannels = [...new Set([...(data.managedChannels || []), record.draft.channel])];
    rows.splice(rows.indexOf(record), 1);
    delete record.submission;
  }
  record.updatedAt = now;
  data.audit = [...(data.audit || []), { at: now, actor: actor.email, action: body.action, kind: body.kind, id: record.id, title: record.draft?.title || record.email }].slice(-200);
  const serialized = JSON.stringify(data);
  if (new TextEncoder().encode(serialized).length > 4 * 1024 * 1024) fail('内容容量已满，请联系维护人员。', 413);
  // Immutable snapshots are private; concurrent losers cannot overwrite the live manifest.
  const backupKey = `cms/history/${Date.now()}-${crypto.randomUUID()}.json`;
  if (body.action === 'delete') {
    await bucket(env).put(`cms/history/${Date.now()}-${crypto.randomUUID()}.json`, beforeDelete, { httpMetadata: { contentType: 'application/json' } });
  }
  await bucket(env).put(backupKey, serialized, { httpMetadata: { contentType: 'application/json' } });
  const stored = await bucket(env).put(stateKey, serialized, {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
    ...(notify ? {episodeNotice: {id: record.id, episode: record.published, sender: actor.email}} : {}),
    ...(reviewNotice && bucket(env).supportsEpisodeReview ? {episodeReview: { ...reviewNotice, episode: record.draft, sender: actor.email }} : {}),
  });
  if (!stored) fail('保存冲突，请刷新后重试，当前输入尚未清除。', 409);
  return json({ ...visibleState(data, actor), revision: stored.etag, savedId: record.id });
}
async function requireHostAsset(env, actor, key) {
  const metadata = await bucket(env).head(key);
  if (metadata?.customMetadata?.uploadedBy === actor.email) return;
  const { data } = await readState(env);
  if (!data.episodes.some(row => hostChannels(actor).includes(row.draft.channel) && [row.draft.audioKey, row.draft.coverKey, row.published?.audioKey, row.published?.coverKey].includes(key))) fail('不能使用其他频道的私有素材。', 403);
}
function sniff(bytes, kind) {
  const starts = list => list.every((value, i) => bytes[i] === value);
  if (kind === 'audio' && (starts([73, 68, 51]) || bytes[0] === 255 && (bytes[1] & 224) === 224)) return ['mp3', 'audio/mpeg'];
  if (kind === 'image') {
    if (starts([255, 216, 255])) return ['jpg', 'image/jpeg'];
    if (starts([137, 80, 78, 71, 13, 10, 26, 10])) return ['png', 'image/png'];
    if (starts([82, 73, 70, 70]) && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') return ['webp', 'image/webp'];
  }
  fail('文件内容不符合格式：音频仅 MP3，图片仅 JPG / PNG / WebP。', 415);
}
export async function upload(request, env, actor) {
  const kind = new URL(request.url).searchParams.get('kind');
  if (!['audio', 'image'].includes(kind)) fail('请选择上传类型。');
  if (kind === 'audio') requirePermission(actor, 'episodes');
  else if (!['episodes', 'products'].some(p => ROLE_PERMISSIONS[actor.role]?.includes(p))) fail('当前角色不能上传文件。', 403);
  const limit = kind === 'audio' ? maxAudio : 6 * 1024 * 1024;
  const size = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(size) || size < 12 || size > limit) fail(`文件需在 12 字节至 ${limit / 1024 / 1024}MB 之间。`, 413);
  const copy = request.clone(), reader = copy.body.getReader();
  let prefix = new Uint8Array();
  try { while (prefix.length < 12) { const { done, value } = await reader.read(); if (done) break; const joined = new Uint8Array(prefix.length + Math.min(12, value.length)); joined.set(prefix); joined.set(value.subarray(0, 12), prefix.length); prefix = joined; } }
  finally { reader.cancel().catch(() => {}); }
  const [ext, contentType] = sniff(prefix, kind), key = `uploads/${crypto.randomUUID()}.${ext}`;
  const object = await bucket(env).put(key, request.body, { httpMetadata: { contentType }, customMetadata: { kind, uploadedBy: actor.email, uploadedAt: new Date().toISOString() } });
  if (object.size !== size) { await bucket(env).delete(key); fail('上传不完整，请重试。'); }
  return json({ key, size, kind, contentType }, 201);
}
export function publicData(data, env) {
  const image = key => key ? `/api/content/image/${key.split('/')[1]}` : '';
  return {
    episodes: data.episodes.filter(r => r.published && CHANNELS.includes(r.published.channel)).map(r => { const p = r.published; return { id: r.id, channel: p.channel, number: p.number, title: p.title, titleEn: p.titleEn, description: p.description, descriptionEn: p.descriptionEn, host: p.host, hostEn: p.hostEn, cover: image(p.coverKey), audio: `/api/radio/episode/${r.id}`, fingerprint: r.id + ':' + p.publishedAt, publishedAt: p.publishedAt }; }),
    // A managed, unpublished channel must not fall back to the old public sample.
    managedChannels: [...new Set([...(data.managedChannels || []), ...data.episodes.filter(r => r.wasPublished || r.published).map(r => r.draft.channel)].filter(channel => CHANNELS.includes(channel)))],
    products: data.products.filter(r => r.published).map(r => { const p = r.published; let checkout = ''; try { checkout = checkoutURL(p.checkoutUrl, env); } catch {} return { id: r.id, title: p.title, titleEn: p.titleEn, description: p.description, descriptionEn: p.descriptionEn, type: p.type, price: p.price, currency: p.currency, availability: p.availability, fulfillment: p.fulfillment, fulfillmentEn: p.fulfillmentEn, cover: image(p.coverKey), checkoutUrl: p.availability === 'available' ? checkout : '' }; }),
  };
}
export async function publicAssignments(data, env) {
  const channelHosts=Object.fromEntries(CHANNELS.map(id=>[id,[]])), boardManagers=Object.fromEntries(BOARDS.map(id=>[id,[]]));
  for (const user of data.users || []) {
    if (user.status !== 'active' || !['channel_host','moderator'].includes(user.role)) continue;
    let name=user.displayName || '管理员';
    if (user.listenerId) {
      let member;try { member=await env.listenerForAdministration?.(user.listenerId); } catch(error) { if(error.status===403)continue;throw error; }
      if (!member || member.email!==user.email) continue;
      name=member.display_name;
    }
    for (const id of hostChannels(user)) channelHosts[id].push(name);
    for (const id of moderatorBoards(user)) boardManagers[id].push(name);
  }
  return {channelHosts,boardManagers};
}
export async function handleContent(context) {
  const { request, env, next } = context, url = new URL(request.url), path = url.pathname;
  try {
    const adminPage = path === '/admin' || path.startsWith('/admin/');
    const adminAPI = path.startsWith('/api/admin/');
    if (adminPage || adminAPI) {
      const actor = await (context.authenticate || authenticate)(request, env);
      if (adminPage) { const result = await next(); const out = new Response(result.body, result); for (const [k, v] of Object.entries(securityHeaders)) out.headers.set(k, v); return out; }
      if (request.method !== 'GET') {
        if (request.headers.get('Origin') !== url.origin || request.headers.get('X-Blackstone-Admin') !== '1' || ![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site'))) fail('请求来源验证失败。', 403);
      }
      if (path === '/api/admin/session' && request.method === 'GET') return json({ ...actor, authMode: env.AUTH_MODE || 'cloudflare', permissions: permissionsFor(actor), canPublishEpisodes: actor.role !== 'channel_host' && permissionsFor(actor).includes('episodes'), canDeleteEpisodes: canDeleteEpisodes(actor), owners: actor.owner ? owners(env) : [], listenerAuthReady: env.AUTH_MODE === 'password', storageReady: !!env.RADIO_AUDIO, checkoutHosts: (env.STORE_CHECKOUT_HOSTS || 'buy.stripe.com').split(',') });
      if (path === '/api/admin/content' && request.method === 'GET') { const state = await readState(env); return json({ ...visibleState(state.data, actor), revision: state.etag }); }
      if (path === '/api/admin/content' && request.method === 'POST') return await mutate(request, env, actor);
      if (path === '/api/admin/upload' && request.method === 'POST') return await upload(request, env, actor);
      if (path.startsWith('/api/admin/asset/') && request.method === 'GET') {
        if (!['episodes', 'products'].some(p => ROLE_PERMISSIONS[actor.role]?.includes(p))) fail('当前角色不能读取媒体素材。', 403);
        const key = `uploads/${path.slice('/api/admin/asset/'.length)}`; if (!assetPattern.test(key)) fail('文件不存在。', 404);
        if (actor.role === 'channel_host') await requireHostAsset(env, actor, key);
        const object = await bucket(env).get(key); if (!object) fail('文件不存在。', 404);
        return new Response(object.body, { headers: { ...securityHeaders, 'Content-Type': object.httpMetadata.contentType, 'Content-Disposition': 'inline' } });
      }
      return json({ error: '接口不存在或请求方法错误。' }, 404);
    }
    if (path === '/api/content' && request.method === 'GET') { const {data}=await readState(env);return json({...publicData(data,env),...await publicAssignments(data,env)}); }
    if (path.startsWith('/api/content/image/') && ['GET', 'HEAD'].includes(request.method)) {
      const key = `uploads/${path.slice('/api/content/image/'.length)}`;
      if (!assetPattern.test(key) || key.endsWith('.mp3')) fail('图片不存在。', 404);
      const { data } = await readState(env);
      if (![...data.episodes, ...data.products].some(r => r.published?.coverKey === key)) fail('图片不存在。', 404);
      const object = request.method === 'HEAD' ? await bucket(env).head(key) : await bucket(env).get(key);
      if (!object || object.customMetadata?.kind !== 'image') fail('图片不存在。', 404);
      return new Response(request.method === 'HEAD' ? null : object.body, { headers: { 'Content-Type': object.httpMetadata.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' } });
    }
    return json({ error: '接口不存在。' }, 404);
  } catch (error) { return json({ error: error.status ? error.message : '服务暂时不可用，请稍后重试。' }, error.status || 503); }
}
