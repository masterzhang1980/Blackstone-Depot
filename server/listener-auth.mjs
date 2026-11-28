import { randomBytes, randomUUID, createHash, scrypt as rawScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { json } from './content.js';

const scrypt = promisify(rawScrypt), digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-account', lifetime = 30 * 86400;
const mailCooldown = 60000, tokenLifetime = { verify: 24 * 3600000, reset: 30 * 60000 };
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { status }); };
const hash = (password, salt) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const cookie = (token, age = lifetime) => `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const publicUser = row => ({ id: row.id, name: row.id, displayName: row.display_name, email: row.email,
  emailVerified: row.verified_at != null, bio: row.bio, avatar: row.avatar, accountType: 'listener', createdAt: row.created_at });
const accountSelection = 'SELECT a.*, e.verified_at, e.verification_required FROM listener_accounts a LEFT JOIN listener_email_status e ON e.account_id=a.id';

// Listener credentials/sessions cannot authorize any administrator API.
export function createListenerAuth(db, origin, listenerMailer = { enabled: false }) {
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('Invalid listener origin');
  const clients = new Map(), emails = new Map(), mailLimits = new Map(), cooldowns = new Map(); let active = 0;
  function limit(map, key, maximum, window = 15 * 60000) {
    const now = Date.now();
    for (const [key, row] of map) if (row.until <= now) map.delete(key);
    key = digest(String(key)); let row = map.get(key);
    if (!row) { if (map.size >= 10000) fail('RATE_LIMITED', 429); row = { count: 0, until: now + window }; map.set(key, row); }
    if (++row.count > maximum) fail('RATE_LIMITED', 429);
  }
  function mailAllowed(email, purpose) {
    // Debounce known and unknown addresses alike without spending send quota.
    // The hourly send limit is checked after the persistent token cooldown.
    try {
      limit(cooldowns, purpose + ':' + email, 1, mailCooldown);
      return true;
    } catch (error) { if (error.status === 429) return false; throw error; }
  }
  function rawToken(request, native) {
    if (native) return /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') || '')?.[1] || '';
    return request.headers.get('Cookie')?.split(/;\s*/).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
  }
  async function account(request, native) {
    const raw = rawToken(request, native); if (!/^[0-9a-f]{64}$/.test(raw)) fail('LOGIN_REQUIRED', 401);
    const row = await db.prepare(accountSelection + ' JOIN listener_sessions s ON a.id=s.account_id WHERE s.token=? AND s.expires>?').get(digest(raw), Date.now());
    if (!row) fail('LOGIN_REQUIRED', 401); return row;
  }
  // Called only inside a transaction. The MySQL locking read observes the latest
  // committed password even if another request reset it during scrypt work.
  async function currentAccount(id) {
    return db.prepare(accountSelection + ' WHERE a.id=?' + (db.driver === 'mysql' ? ' FOR UPDATE' : '')).get(id);
  }
  async function recheck(row) {
    const current = await currentAccount(row.id);
    if (!current || current.hash !== row.hash || current.salt !== row.salt) fail('INVALID_CREDENTIALS', 401);
    return current;
  }
  async function markVerified(id) {
    const status = await db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(id);
    if (status) await db.prepare('UPDATE listener_email_status SET verified_at=?,verification_required=0 WHERE account_id=?').run(status.verified_at ?? Date.now(), id);
    else await db.prepare('INSERT INTO listener_email_status VALUES (?,?,?)').run(id, Date.now(), 0);
  }
  async function issue(row, native, status = 200) {
    const raw = randomBytes(32).toString('hex'), expiresAt = Date.now() + lifetime * 1000;
    await db.prepare('DELETE FROM listener_sessions WHERE expires<=?').run(Date.now());
    await db.prepare('DELETE FROM listener_sessions WHERE account_id=? AND token NOT IN (SELECT token FROM (SELECT token FROM listener_sessions WHERE account_id=? ORDER BY expires DESC LIMIT 9) AS retained)').run(row.id, row.id);
    await db.prepare('INSERT INTO listener_sessions VALUES (?,?,?)').run(digest(raw), row.id, expiresAt);
    const result = json({ user: publicUser(row), ...(native ? { token: raw, expiresAt } : {}) }, status);
    if (!native) result.headers.set('Set-Cookie', cookie(raw)); return result;
  }
  async function newEmailToken(row, purpose) {
    // Caller owns a transaction: replacement and the persistent cooldown check
    // are serialized across processes through the database transaction guard.
    const now = Date.now();
    const latest = await db.prepare('SELECT created_at FROM listener_email_tokens WHERE account_id=? AND purpose=? ORDER BY created_at DESC LIMIT 1').get(row.id, purpose);
    if (latest && now - latest.created_at < mailCooldown) return null;
    try { limit(mailLimits, purpose + ':' + row.email, 5, 3600000); }
    catch (error) { if (error.status === 429) return null; throw error; }
    await db.prepare('DELETE FROM listener_email_tokens WHERE expires<=?').run(now);
    await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=? AND purpose=?').run(row.id, purpose);
    const raw = randomBytes(32).toString('hex');
    await db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(digest(raw), row.id, purpose, now + tokenLifetime[purpose], now);
    return raw;
  }
  async function deliver(row, purpose, raw) {
    if (!raw) return;
    try {
      const url = `${origin}/#account?${purpose}=${raw}`;
      await listenerMailer[purpose === 'verify' ? 'verification' : 'passwordReset'](row.email, row.display_name, url);
    } catch {
      // Never log the URL, provider error or plaintext token. Keep the token's
      // cooldown record: provider timeouts may have occurred after delivery.
      console.error('LISTENER_EMAIL_DELIVERY_FAILED');
    }
  }
  async function emailRequest(input, ip, purpose) {
    if (!listenerMailer.enabled) fail('EMAIL_SERVICE_UNAVAILABLE', 503);
    const email = emailOf(input.email);
    if (!validEmail(email)) fail('INVALID_EMAIL');
    limit(mailLimits, 'ip:' + ip, 10);
    const allowed = mailAllowed(email, purpose);
    let mail;
    if (allowed) mail = await db.transaction(async () => {
      const row = await db.prepare(accountSelection + ' WHERE a.email=?').get(email);
      if (!row || purpose === 'verify' && row.verified_at != null) return null;
      return { row, raw: await newEmailToken(row, purpose) };
    });
    if (mail) await deliver(mail.row, purpose, mail.raw);
    return json({ ok: true }, 202);
  }
  async function consume(input, purpose, replacement) {
    if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) fail('TOKEN_INVALID_OR_EXPIRED');
    return db.transaction(async () => {
      const tokenHash = digest(input.token);
      const token = await db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=? AND purpose=? AND expires>?').get(tokenHash, purpose, Date.now());
      if (!token) fail('TOKEN_INVALID_OR_EXPIRED');
      const row = await currentAccount(token.account_id);
      if (!row || input.accountId !== undefined && input.accountId !== row.id || input.email !== undefined && emailOf(input.email) !== row.email) fail('TOKEN_INVALID_OR_EXPIRED');
      const consumed = await db.prepare('DELETE FROM listener_email_tokens WHERE token_hash=? AND purpose=? AND expires>?').run(tokenHash, purpose, Date.now());
      if (consumed.changes !== 1) fail('TOKEN_INVALID_OR_EXPIRED');
      if (purpose === 'reset') {
        await db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=?').run(replacement.salt, replacement.hash, row.id);
        await db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id);
        await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=?').run(row.id);
      }
      await markVerified(row.id);
      return json({ ok: true });
    });
  }
  async function body(request) {
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '') || request.headers.has('Content-Encoding')) fail('INVALID_CONTENT_TYPE', 415);
    if (Number(request.headers.get('Content-Length')) > 4096) fail('REQUEST_TOO_LARGE', 413);
    const reader = request.body?.getReader(); if (!reader) fail('INVALID_REQUEST');
    let size = 0; const chunks = [];
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length;
      if (size > 4096) { await reader.cancel(); fail('REQUEST_TOO_LARGE', 413); } chunks.push(value); }
    } finally { reader.releaseLock(); }
    let data; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('INVALID_REQUEST'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('INVALID_REQUEST'); return data;
  }
  async function handle(request, ip) {
    const url = new URL(request.url), route = url.pathname;
    if (!route.startsWith('/api/listener/')) return null;
    const source = request.headers.get('Origin');
    const native = request.headers.get('X-Blackstone-Client') === 'ios' || request.headers.get('X-Blackstone-Client') === 'android';
    try {
      if (url.search) fail('INVALID_REQUEST');
      if (source && source !== origin && !(native && ['capacitor://localhost', 'https://localhost'].includes(source))) fail('INVALID_ORIGIN', 403);
      if (!native && (![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site')) || request.headers.get('X-Blackstone-Listener') !== '1' || source !== origin && request.method !== 'GET')) fail('INVALID_ORIGIN', 403);
      limit(clients, ip || 'unknown', 100);
      if (route === '/api/listener/config' && request.method === 'GET') return json({ emailVerificationEnabled: Boolean(listenerMailer.enabled) });
      if (route === '/api/listener/session' && request.method === 'GET') return json({ user: publicUser(await account(request, native)) });
      if (request.method !== 'POST') fail('METHOD_NOT_ALLOWED', 405);
      const input = await body(request);
      if (route === '/api/listener/logout') {
        await db.prepare('DELETE FROM listener_sessions WHERE token=?').run(digest(rawToken(request, native)));
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      }
      if (route === '/api/listener/profile') {
        const row = await account(request, native), name = typeof input.displayName === 'string' ? input.displayName.trim() : row.display_name;
        const bio = typeof input.bio === 'string' ? input.bio.trim() : row.bio, avatar = input.avatar ?? row.avatar;
        if (!name || name.length > 16 || bio.length > 60 || /[\u0000-\u001f\u007f]/.test(name + bio) || !['stone', 'night', 'echo', 'dusk'].includes(avatar)) fail('INVALID_PROFILE');
        await db.prepare('UPDATE listener_accounts SET display_name=?,bio=?,avatar=? WHERE id=?').run(name, bio, avatar, row.id);
        return json({ user: publicUser({ ...row, display_name: name, bio, avatar }) });
      }
      if (route === '/api/listener/forgot-password' || route === '/api/listener/resend-verification') return await emailRequest(input, ip || 'unknown', route.endsWith('/forgot-password') ? 'reset' : 'verify');
      if (!['register', 'login', 'password', 'delete', 'verify-email', 'reset-password'].some(action => route === '/api/listener/' + action)) fail('NOT_FOUND', 404);
      limit(emails, ip || 'unknown', 20); if (active >= 2) fail('RATE_LIMITED', 429);
      active++;
      let slotHeld = true;
      const releaseSlot = () => { if (slotHeld) { slotHeld = false; active--; } };
      try {
        if (route.endsWith('/verify-email')) return await consume(input, 'verify');
        if (route.endsWith('/reset-password')) {
          if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) fail('TOKEN_INVALID_OR_EXPIRED');
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          const salt = randomBytes(16).toString('hex');
          const passwordHash = (await hash(input.password, salt)).toString('hex');
          const result = await consume(input, 'reset', { salt, hash: passwordHash });
          if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
        }
        if (route.endsWith('/register') || route.endsWith('/login')) {
          const email = emailOf(input.email);
          if (!validEmail(email)) fail('INVALID_EMAIL');
          limit(emails, 'email:' + email, 20);
          if (typeof input.password !== 'string' || input.password.length > 128) fail('INVALID_CREDENTIALS', 401);
          const row = await db.prepare(accountSelection + ' WHERE a.email=?').get(email);
          if (route.endsWith('/login')) {
            const candidate = await hash(input.password, row?.salt || 'blackstone-unknown-listener');
            if (!row || !timingSafeEqual(candidate, Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
            return await db.transaction(async () => {
              const current = await recheck(row);
              if (current.verification_required && current.verified_at == null) fail('EMAIL_NOT_VERIFIED', 403);
              return issue(current, native);
            });
          }
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          if (input.consent !== true) fail('CONSENT_REQUIRED');
          const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
          if (!displayName || displayName.length > 16 || /[\u0000-\u001f\u007f]/.test(displayName)) fail('INVALID_PROFILE');
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          const created = { id: randomUUID(), email, display_name: displayName, salt, hash: passwordHash, bio: '', avatar: 'stone', created_at: Date.now() };
          let raw;
          const result = await db.transaction(async () => {
            try { await db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(created.id, email, displayName, salt, passwordHash, '', 'stone', created.created_at, '2026-11-28'); }
            catch (error) { if (await db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email)) fail('ACCOUNT_EXISTS', 409); throw error; }
            if (!listenerMailer.enabled) return issue(created, native, 201);
            await db.prepare('INSERT INTO listener_email_status VALUES (?,?,?)').run(created.id, null, 1);
            limit(mailLimits, 'ip:' + (ip || 'unknown'), 10);
            if (mailAllowed(email, 'verify')) raw = await newEmailToken(created, 'verify');
            return json({ emailVerificationRequired: true, email }, 202);
          });
          // Credential work and the transaction are complete. Continue awaiting
          // delivery, but let other requests use the bounded auth/scrypt slots.
          releaseSlot();
          if (raw) await deliver(created, 'verify', raw);
          return result;
        }
        const row = await account(request, native);
        if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !timingSafeEqual(await hash(input.currentPassword, row.salt), Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
        let replacement;
        if (route.endsWith('/password')) {
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          const salt = randomBytes(16).toString('hex');
          replacement = { salt, hash: (await hash(input.password, salt)).toString('hex') };
        }
        await db.transaction(async () => {
          await recheck(row);
          // Also reject a session revoked while password hashing was in flight.
          await account(request, native);
          await db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id);
          await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=?').run(row.id);
          if (replacement) await db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=?').run(replacement.salt, replacement.hash, row.id);
          else {
            await db.prepare('DELETE FROM listener_email_status WHERE account_id=?').run(row.id);
            await db.prepare('DELETE FROM listener_accounts WHERE id=?').run(row.id);
          }
        });
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      } finally { releaseSlot(); }
    } catch (error) {
      const result = json({ error: error.status ? error.message : 'SERVICE_UNAVAILABLE' }, error.status || 503);
      if (error.status === 429) result.headers.set('Retry-After', '900'); return result;
    }
  }
  return { handle };
}
