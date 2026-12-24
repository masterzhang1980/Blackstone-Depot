import { randomBytes, createHash, scrypt as rawScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { json, owners, readState, ROLE_PERMISSIONS, moderatorBoards, hostChannels, assertLinkedListener } from './content.js';
const scrypt = promisify(rawScrypt);
const digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-admin';
const error = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase().slice(0, 254) : '';
const passwordOK = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const hashPassword = (password, salt) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const cookie = (token, lifetime = 28800) => `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${lifetime}`;

export function createAuth(db, env, origin, { authenticateMember } = {}) {
  let activeHashes = 0;
  const failures = new Map();
  const now = () => Date.now();
  async function event(actor, action, target = '') {
    await db.prepare('INSERT INTO auth_events(at,actor,action,target) VALUES (?,?,?,?)').run(new Date().toISOString(), actor, action, target);
    const { cutoff } = await db.prepare('SELECT MAX(id)-2000 AS cutoff FROM auth_events').get();
    if (cutoff !== null) await db.prepare('DELETE FROM auth_events WHERE id < ?').run(cutoff);
  }
  async function actorFor(email) {
    if (owners(env).includes(email)) return { email, role: 'administrator', owner: true };
    const { data } = await readState(env);
    const user = (data.users || []).find(u => u.email === email);
    if (!user || user.status !== 'active' || !ROLE_PERMISSIONS[user.role]?.length) error('账户未启用或没有管理权限。', 403);
    if (user.role === 'moderator' && !moderatorBoards(user).length) error('尚未分配管理板块。', 403);
    if (user.role === 'channel_host' && !hostChannels(user).length) error('尚未分配管理频道。', 403);
    await assertLinkedListener(env, user);
    return { email, role: user.role, owner: false, ...(['moderator', 'channel_host'].includes(user.role) ? { boards: moderatorBoards(user) } : {}), ...(user.role === 'channel_host' ? { channels: hostChannels(user) } : {}) };
  }
  function sessionToken(request) {
    return request.headers.get('Cookie')?.split(/;\s*/).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
  }
  async function authenticate(request) {
    const raw = sessionToken(request);
    const record = /^[0-9a-f]{64}$/.test(raw) ? await db.prepare('SELECT * FROM sessions WHERE token=? AND expires>?').get(digest(raw), now()) : null;
    if (!record) {
      try { return await memberActor(request); }
      catch (e) { if (e.status !== 401) throw e; error('请先登录电台内容后台。', 401); }
    }
    try { return await actorFor(record.email); }
    catch (e) { await db.prepare('DELETE FROM sessions WHERE email=?').run(record.email); throw e; }
  }
  async function memberActor(request) {
    if (!authenticateMember) error('请先登录电台账号。', 401);
    const member = await authenticateMember(request);
    // This is the previously verified private account ID, never a nickname/email match.
    if (env.EPISODE_REVIEWER_LISTENER_ID && member.id === env.EPISODE_REVIEWER_LISTENER_ID) {
      return { email: member.email, role: 'episode_manager', owner: false, memberSession: true, stationBroadcaster: true };
    }
    const { data } = await readState(env);
    // Registration does not verify email; require an explicit link to this account ID.
    const linked = (data.users || []).find(user => user.listenerId === member.id && user.email === member.email);
    if (!linked || linked.status !== 'active' || !ROLE_PERMISSIONS[linked.role]?.length) error('当前账号尚未获得频道管理授权，请联系管理员。', 403);
    return { ...await actorFor(member.email), memberSession: true };
  }
  async function issueInvite(email, issuer = 'server-console') {
    const raw = randomBytes(32).toString('hex');
    await db.transaction(async () => {
      await db.prepare('DELETE FROM invitations WHERE email=? OR expires<?').run(email, now());
      await db.prepare('INSERT INTO invitations VALUES (?,?,?)').run(digest(raw), email, now() + 86400000);
      await event(issuer, '创建密码设置邀请', email);
    });
    return `${origin}/admin/login#setup=${raw}`;
  }
  async function body(request) {
    if (request.headers.get('Origin') !== origin || request.headers.get('X-Blackstone-Admin') !== '1' || ![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site'))) error('请求来源验证失败。', 403);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) error('需要 JSON 请求。', 415);
    const chunks = []; let size = 0;
    for await (const chunk of request.body || []) { size += chunk.length; if (size > 4096) error('请求过大。', 413); chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { error('资料格式错误。'); }
  }
  function throttle(ip) {
    const current = now();
    for (const [key, value] of failures) if (value.until < current) failures.delete(key);
    const key = digest(ip || 'unknown');
    const count = failures.get(key) || { count: 0, until: current + 15 * 60000 };
    if (count.count >= 20 || failures.size >= 10000 || activeHashes >= 2) error('尝试过于频繁，请稍后再试。', 429);
    count.count++; failures.set(key, count);
  }
  async function handle(request, ip) {
    const route = new URL(request.url).pathname;
    if (!route.startsWith('/api/auth/')) return null;
    try {
      if (request.method !== 'POST') error('仅支持 POST 请求。', 405);
      const input = await body(request);
      if (route === '/api/auth/logout') {
        await db.prepare('DELETE FROM sessions WHERE token=?').run(digest(sessionToken(request)));
        const out = json({ ok: true }); out.headers.set('Set-Cookie', cookie('', 0)); return out;
      }
      if (route === '/api/auth/invite') {
        const actor = await authenticate(request), email = emailOf(input.email);
        if (actor.role !== 'administrator' || owners(env).includes(email) || email === actor.email) error('不能为此账户创建邀请。', 403);
        await actorFor(email);
        return json({ url: await issueInvite(email, actor.email), expiresHours: 24 });
      }
      if (!['/api/auth/login', '/api/auth/activate', '/api/auth/password'].includes(route)) error('接口不存在。', 404);
      throttle(ip); activeHashes++;
      try {
        if (route === '/api/auth/login') {
          const email = emailOf(input.email), credential = await db.prepare('SELECT * FROM credentials WHERE email=?').get(email);
          if (typeof input.password !== 'string' || input.password.length > 128) error('邮箱或密码不正确。', 401);
          const candidate = await hashPassword(input.password, credential?.salt || 'blackstone-unknown-account');
          if (!credential || !timingSafeEqual(candidate, Buffer.from(credential.hash, 'hex'))) { await event(email, '登录失败'); error('邮箱或密码不正确。', 401); }
          await actorFor(email);
          const token = randomBytes(32).toString('hex');
          await db.prepare('DELETE FROM sessions WHERE expires<?').run(now());
          await db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), email, now() + 28800000);
          await event(email, '登录成功'); const out = json({ ok: true }); out.headers.set('Set-Cookie', cookie(token)); return out;
        }
        if (!passwordOK(input.password)) error('密码需为 12–128 个字符，请使用独立密码。');
        let email, invitation;
        if (route === '/api/auth/activate') {
          if (!/^[0-9a-f]{64}$/.test(input.token || '')) error('邀请无效或已过期。', 403);
          invitation = await db.prepare('SELECT * FROM invitations WHERE token=? AND expires>?').get(digest(input.token), now());
          if (!invitation) error('邀请无效或已过期。', 403);
          email = invitation.email; await actorFor(email);
        } else {
          email = (await authenticate(request)).email;
          const credential = await db.prepare('SELECT * FROM credentials WHERE email=?').get(email);
          if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128) error('原密码不正确。', 401);
          if (!credential || !timingSafeEqual(await hashPassword(input.currentPassword, credential.salt), Buffer.from(credential.hash, 'hex'))) error('原密码不正确。', 401);
        }
        const salt = randomBytes(16).toString('hex'), hash = (await hashPassword(input.password, salt)).toString('hex');
        // Hashing awaits; recheck permission and invitation validity before committing.
        await actorFor(email);
        await db.transaction(async () => {
          if (invitation && !(await db.prepare('DELETE FROM invitations WHERE token=? AND expires>?').run(invitation.token, now())).changes) error('邀请已使用或过期。', 403);
          await db.prepare('INSERT OR REPLACE INTO credentials VALUES (?,?,?)').run(email, salt, hash);
          await db.prepare('DELETE FROM sessions WHERE email=?').run(email);
          await db.prepare('DELETE FROM invitations WHERE email=?').run(email);
          await event(email, invitation ? '设置密码' : '修改密码');
        });
        const out = json({ ok: true }); out.headers.set('Set-Cookie', cookie('', 0)); return out;
      } finally { activeHashes--; }
    } catch (e) { return json({ error: e.status ? e.message : '登录服务暂时不可用。' }, e.status || 503); }
  }
  async function revokeDisabled() {
    const { data } = await readState(env);
    for (const user of data.users || []) if (user.status !== 'active' || !ROLE_PERMISSIONS[user.role]?.length) {
      await db.prepare('DELETE FROM sessions WHERE email=?').run(user.email);
      await db.prepare('DELETE FROM invitations WHERE email=?').run(user.email);
    }
  }
  return { authenticate, memberActor, handle, issueInvite, revokeDisabled };
}
