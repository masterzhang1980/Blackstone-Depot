import { randomBytes, randomUUID, createHash, scrypt as rawScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { json } from './content.js';

const scrypt = promisify(rawScrypt), digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-account', lifetime = 30 * 86400;
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { status }); };
const hash = (password, salt) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const cookie = (token, age = lifetime) => `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const publicUser = row => ({ id: row.id, name: row.id, displayName: row.display_name, email: row.email,
  emailVerified: false, bio: row.bio, avatar: row.avatar, accountType: 'listener', createdAt: row.created_at });

// Listener credentials/sessions cannot authorize any administrator API.
export function createListenerAuth(db, origin) {
  db.exec(`CREATE TABLE IF NOT EXISTS listener_accounts (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS listener_sessions (token TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS listener_session_account ON listener_sessions(account_id);`);
  const clients = new Map(), emails = new Map(); let active = 0;
  function limit(map, key, maximum, window = 15 * 60000) {
    const now = Date.now();
    for (const [key, row] of map) if (row.until <= now) map.delete(key);
    key = digest(String(key)); let row = map.get(key);
    if (!row) { if (map.size >= 10000) fail('RATE_LIMITED', 429); row = { count: 0, until: now + window }; map.set(key, row); }
    if (++row.count > maximum) fail('RATE_LIMITED', 429);
  }
  function rawToken(request, native) {
    if (native) return /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') || '')?.[1] || '';
    return request.headers.get('Cookie')?.split(/;\s*/).find(v => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
  }
  function account(request, native) {
    const raw = rawToken(request, native); if (!/^[0-9a-f]{64}$/.test(raw)) fail('LOGIN_REQUIRED', 401);
    const row = db.prepare('SELECT a.* FROM listener_accounts a JOIN listener_sessions s ON a.id=s.account_id WHERE s.token=? AND s.expires>?').get(digest(raw), Date.now());
    if (!row) fail('LOGIN_REQUIRED', 401); return row;
  }
  function issue(row, native, status = 200) {
    const raw = randomBytes(32).toString('hex'), expiresAt = Date.now() + lifetime * 1000;
    db.prepare('DELETE FROM listener_sessions WHERE expires<=?').run(Date.now());
    // Bound long-lived sessions per account. Newest devices remain valid.
    db.prepare('DELETE FROM listener_sessions WHERE account_id=? AND token NOT IN (SELECT token FROM listener_sessions WHERE account_id=? ORDER BY expires DESC LIMIT 9)').run(row.id, row.id);
    db.prepare('INSERT INTO listener_sessions VALUES (?,?,?)').run(digest(raw), row.id, expiresAt);
    const result = json({ user: publicUser(row), ...(native ? { token: raw, expiresAt } : {}) }, status);
    if (!native) result.headers.set('Set-Cookie', cookie(raw)); return result;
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
      if (route === '/api/listener/session' && request.method === 'GET') return json({ user: publicUser(account(request, native)) });
      if (request.method !== 'POST') fail('METHOD_NOT_ALLOWED', 405);
      const input = await body(request);
      if (route === '/api/listener/logout') {
        db.prepare('DELETE FROM listener_sessions WHERE token=?').run(digest(rawToken(request, native)));
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      }
      if (route === '/api/listener/profile') {
        const row = account(request, native), name = typeof input.displayName === 'string' ? input.displayName.trim() : row.display_name;
        const bio = typeof input.bio === 'string' ? input.bio.trim() : row.bio, avatar = input.avatar ?? row.avatar;
        if (!name || name.length > 16 || bio.length > 60 || /[\u0000-\u001f\u007f]/.test(name + bio) || !['stone', 'night', 'echo', 'dusk'].includes(avatar)) fail('INVALID_PROFILE');
        db.prepare('UPDATE listener_accounts SET display_name=?,bio=?,avatar=? WHERE id=?').run(name, bio, avatar, row.id);
        return json({ user: publicUser({ ...row, display_name: name, bio, avatar }) });
      }
      if (!['register', 'login', 'password', 'delete'].some(action => route === '/api/listener/' + action)) fail('NOT_FOUND', 404);
      limit(emails, ip || 'unknown', 20); if (active >= 2) fail('RATE_LIMITED', 429);
      active++;
      try {
        if (route.endsWith('/register') || route.endsWith('/login')) {
          const email = emailOf(input.email);
          if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('INVALID_EMAIL');
          limit(emails, 'email:' + email, 20);
          if (typeof input.password !== 'string' || input.password.length > 128) fail('INVALID_CREDENTIALS', 401);
          const row = db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
          if (route.endsWith('/login')) {
            const candidate = await hash(input.password, row?.salt || 'blackstone-unknown-listener');
            if (!row || !timingSafeEqual(candidate, Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
            return issue(row, native);
          }
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          if (input.consent !== true) fail('CONSENT_REQUIRED');
          const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
          if (!displayName || displayName.length > 16 || /[\u0000-\u001f\u007f]/.test(displayName)) fail('INVALID_PROFILE');
          // Do equivalent password work even when an address is already registered.
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          const created = { id: randomUUID(), email, display_name: displayName, salt, hash: passwordHash, bio: '', avatar: 'stone', created_at: Date.now() };
          try { db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(created.id, email, displayName, salt, passwordHash, '', 'stone', created.created_at, '2026-11-28'); }
          catch (error) { if (db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email)) fail('ACCOUNT_EXISTS', 409); throw error; }
          return issue(created, native, 201);
        }
        const row = account(request, native);
        if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !timingSafeEqual(await hash(input.currentPassword, row.salt), Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
        if (route.endsWith('/password')) {
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          db.exec('BEGIN IMMEDIATE');
          try { db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=? AND hash=?').run(salt, passwordHash, row.id, row.hash);
            db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id); db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
        } else {
          db.exec('BEGIN IMMEDIATE');
          try { db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id); db.prepare('DELETE FROM listener_accounts WHERE id=?').run(row.id); db.exec('COMMIT'); }
          catch (error) { db.exec('ROLLBACK'); throw error; }
        }
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      } finally { active--; }
    } catch (error) {
      const result = json({ error: error.status ? error.message : 'SERVICE_UNAVAILABLE' }, error.status || 503);
      if (error.status === 429) result.headers.set('Retry-After', '900'); return result;
    }
  }
  return { handle };
}
