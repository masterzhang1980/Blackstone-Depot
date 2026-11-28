import { randomBytes, randomUUID, createHash, scrypt as rawScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { json } from './content.js';
import { createListenerEmail } from './listener-email.mjs';
import { createListenerGoogle } from './listener-google.mjs';

const scrypt = promisify(rawScrypt), digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-account', lifetime = 30 * 86400, verificationLifetime = 24 * 3600, resetLifetime = 3600;
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { status }); };
const hash = (password, salt) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const cookie = (token, age = lifetime) => `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const publicUser = row => ({ id: row.id, name: row.id, displayName: row.display_name, email: row.email,
  emailVerified: row.email_verified === 1, bio: row.bio, avatar: row.avatar, accountType: 'listener', createdAt: row.created_at });

// Listener credentials/sessions cannot authorize any administrator API.
export function createListenerAuth(db, origin, mailer = createListenerEmail(), googleProvider) {
  db.exec(`CREATE TABLE IF NOT EXISTS listener_accounts (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
    salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS listener_sessions (token TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS listener_session_account ON listener_sessions(account_id);
    CREATE TABLE IF NOT EXISTS listener_email_tokens (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')), expires INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS listener_email_token_account ON listener_email_tokens(account_id,purpose);`);
  // Preserve password access only for accounts from the pre-verification schema.
  // This does not assert email ownership and is never granted to new accounts.
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(listener_accounts)').all().map(column => column.name));
    if (!columns.has('legacy_password_login')) db.exec('ALTER TABLE listener_accounts ADD COLUMN legacy_password_login INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('email_verified')) {
      db.exec('ALTER TABLE listener_accounts ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
      db.exec("UPDATE listener_accounts SET legacy_password_login=1 WHERE hash<>''");
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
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
  const google = createListenerGoogle({ db, origin, issue, provider: googleProvider });
  async function sendToken(row, purpose) {
    if (!mailer.enabled) fail('EMAIL_NOT_CONFIGURED', 503);
    const raw = randomBytes(32).toString('hex'), now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM listener_email_tokens WHERE account_id=? AND purpose=?').run(row.id, purpose);
      db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(digest(raw), row.id, purpose, now + (purpose === 'verify' ? verificationLifetime : resetLifetime) * 1000, now);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    const url = new URL('/#account?' + (purpose === 'verify' ? 'verify=' : 'reset=') + encodeURIComponent(raw), origin).href;
    try {
      await (purpose === 'verify' ? mailer.verification : mailer.passwordReset)(row.email, row.display_name, url);
    } catch { fail('EMAIL_DELIVERY_FAILED', 503); }
  }
  function validToken(input, purpose) {
    if (typeof input !== 'string' || !/^[0-9a-f]{64}$/.test(input)) fail('INVALID_OR_EXPIRED_TOKEN', 400);
    const row = db.prepare('SELECT t.account_id,t.expires,a.email_verified FROM listener_email_tokens t JOIN listener_accounts a ON a.id=t.account_id WHERE t.token_hash=? AND t.purpose=?').get(digest(input), purpose);
    if (!row || row.expires <= Date.now()) fail('INVALID_OR_EXPIRED_TOKEN', 400);
    return row;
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
    const googleCallback = url.pathname === '/api/listener/google/callback';
    try {
      if (url.search && !googleCallback) fail('INVALID_REQUEST');
      if (source && source !== origin && !(native && ['capacitor://localhost', 'https://localhost'].includes(source))) fail('INVALID_ORIGIN', 403);
      if (!googleCallback && !native && (![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site')) || request.headers.get('X-Blackstone-Listener') !== '1' || source !== origin && request.method !== 'GET')) fail('INVALID_ORIGIN', 403);
      limit(clients, ip || 'unknown', 100);
      if (googleCallback) return await google.callback(request);
      if (route === '/api/listener/google/start' && request.method === 'POST') {
        limit(emails, 'google:' + (ip || 'unknown'), 10);
        return google.start(request, await body(request));
      }
      if (route === '/api/listener/providers' && request.method === 'GET') return json({ google: google.enabled && !native, phone: false, wechat: false, emailLogin: true, emailRegistration: mailer.enabled, emailRecovery: mailer.enabled });
      if (route === '/api/listener/session' && request.method === 'GET') return json({ user: publicUser(account(request, native)) });
      if (request.method !== 'POST') fail('METHOD_NOT_ALLOWED', 405);
      const input = await body(request);
      if (route === '/api/listener/verify-email') {
        db.exec('BEGIN IMMEDIATE');
        try {
          const token = validToken(input.token, 'verify');
          db.prepare('UPDATE listener_accounts SET email_verified=1,legacy_password_login=0 WHERE id=?').run(token.account_id);
          db.prepare("DELETE FROM listener_email_tokens WHERE token_hash=? AND purpose='verify'").run(digest(input.token));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return json({ ok: true });
      }
      if (route === '/api/listener/reset-password') {
        if (!validPassword(input.password)) fail('INVALID_PASSWORD');
        const token = validToken(input.token, 'reset');
        const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
        db.exec('BEGIN IMMEDIATE');
        try {
          const currentToken = validToken(input.token, 'reset');
          const updated = db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=? AND email_verified=1').run(salt, passwordHash, currentToken.account_id);
          if (updated.changes !== 1) fail('INVALID_OR_EXPIRED_TOKEN');
          db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(token.account_id);
          db.prepare("DELETE FROM listener_email_tokens WHERE token_hash=? AND purpose='reset'").run(digest(input.token));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return json({ ok: true });
      }
      if (route === '/api/listener/forgot-password' || route === '/api/listener/resend-verification') {
        const email = emailOf(input.email);
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('INVALID_EMAIL');
        if (!mailer.enabled) fail('EMAIL_NOT_CONFIGURED', 503);
        limit(emails, 'action:' + email + ':' + route, 4, 60 * 60000);
        const row = db.prepare('SELECT * FROM listener_accounts WHERE email=?').get(email);
        if (row?.hash && mailer.enabled && (route.endsWith('forgot-password') ? row.email_verified === 1 : row.email_verified !== 1)) {
          await sendToken(row, route.endsWith('forgot-password') ? 'reset' : 'verify');
        }
        return json({ ok: true }, 202);
      }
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
            if (!row?.hash || !timingSafeEqual(candidate, Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
            if (row.email_verified !== 1 && row.legacy_password_login !== 1) fail('EMAIL_NOT_VERIFIED', 403);
            return issue(row, native);
          }
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          if (input.consent !== true) fail('CONSENT_REQUIRED');
          if (!mailer.enabled) fail('EMAIL_NOT_CONFIGURED', 503);
          const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
          if (!displayName || displayName.length > 16 || /[\u0000-\u001f\u007f]/.test(displayName)) fail('INVALID_PROFILE');
          // Do equivalent password work even when an address is already registered.
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          const created = { id: randomUUID(), email, display_name: displayName, salt, hash: passwordHash, bio: '', avatar: 'stone', created_at: Date.now(), email_verified: 0 };
          try { db.prepare('INSERT INTO listener_accounts (id,email,display_name,salt,hash,bio,avatar,created_at,consent_version,email_verified) VALUES (?,?,?,?,?,?,?,?,?,?)').run(created.id, email, displayName, salt, passwordHash, '', 'stone', created.created_at, '2026-11-28', 0); }
          catch (error) { if (db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email)) fail('ACCOUNT_EXISTS', 409); throw error; }
          await sendToken(created, 'verify');
          return json({ ok: true, emailVerificationRequired: true }, 202);
        }
        const row = account(request, native);
        if (!row.hash || typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !timingSafeEqual(await hash(input.currentPassword, row.salt), Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
        if (route.endsWith('/password')) {
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          db.exec('BEGIN IMMEDIATE');
          try { db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=? AND hash=?').run(salt, passwordHash, row.id, row.hash);
            db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id); db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
        } else {
          db.exec('BEGIN IMMEDIATE');
          try { db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id); db.prepare('DELETE FROM listener_email_tokens WHERE account_id=?').run(row.id); db.prepare('DELETE FROM listener_identities WHERE account_id=?').run(row.id); db.prepare('DELETE FROM listener_accounts WHERE id=?').run(row.id); db.exec('COMMIT'); }
          catch (error) { db.exec('ROLLBACK'); throw error; }
        }
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      } finally { active--; }
    } catch (error) {
      const result = json({ error: error.status ? error.message : 'SERVICE_UNAVAILABLE' }, error.status || 503);
      if (error.status === 429) result.headers.set('Retry-After', '900'); return result;
    }
  }
  return { handle, google };
}
