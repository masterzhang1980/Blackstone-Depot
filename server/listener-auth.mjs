import { randomBytes, randomInt, randomUUID, createHash, createHmac, scrypt as rawScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { json } from './content.js';
import { normalizeAvatar } from './listener-avatar.mjs';
import { assertAccountAllowed } from './community-schema.mjs';
import { deliverWelcome, welcomeLetters } from './welcome-letters.mjs';

const scrypt = promisify(rawScrypt), digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-account', lifetime = 365 * 86400;
// Device sessions are explicitly revocable. Keep the same integer schema as web sessions.
const deviceExpiry = 253402300799000;
const mailCooldown = 60000, codeLifetime = 600000, maxCodeAttempts = 5;
const fail = (code, status = 400) => { throw Object.assign(new Error(code), { status }); };
const hash = (password, salt) => scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const cookie = (token, age = lifetime) => `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const publicUser = row => ({ id: row.id, name: row.id, displayName: row.display_name, email: row.email,
  emailVerified: row.verified_at != null, bio: row.bio, avatar: row.avatar, accountType: 'listener', createdAt: row.created_at });
const accountSelection = 'SELECT a.*, e.verified_at, e.verification_required FROM listener_accounts a LEFT JOIN listener_email_status e ON e.account_id=a.id';

// Called inside the same transaction as revoking all sessions and removing the
// account. Keep other listeners' replies, but hide them with their removed thread.
export async function eraseCommunityData(db, id) {
  const owned = 'SELECT id FROM community_content WHERE author_id=?';
  await db.prepare("UPDATE moderation_audit SET target='',detail='' WHERE target=? OR target IN (" + owned + ") OR target IN (SELECT id FROM station_messages WHERE recipient=?)").run(id,id,id);
  await db.prepare('DELETE FROM community_likes WHERE account_id=? OR post_id IN (' + owned + ')').run(id,id);
  await db.prepare('DELETE FROM community_reports WHERE account_id=? OR content_id IN (' + owned + ')').run(id,id);
  await db.prepare('DELETE FROM community_content WHERE author_id=?').run(id);
  await db.prepare('DELETE FROM message_receipts WHERE account_id=?').run(id);
  await db.prepare('DELETE FROM station_messages WHERE recipient=?').run(id);
  await db.prepare('DELETE FROM listener_restrictions WHERE account_id=?').run(id);
}

// Listener credentials/sessions cannot authorize any administrator API.
export function createListenerAuth(db, origin, listenerMailer = { enabled: false }, { codeSecret, avatarBucket, onAccountDeleted, publicRoot } = {}) {
  const letters = welcomeLetters(publicRoot);
  if (new URL(origin).origin !== origin || !origin.startsWith('https://')) throw new Error('Invalid listener origin');
  const hasCodeSecret = typeof codeSecret === 'string' && codeSecret.trim().length >= 32;
  if (listenerMailer.enabled && !hasCodeSecret) throw new Error('Listener email codes require codeSecret of at least 32 characters');
  // Domain separation and challenge/account/mailbox/purpose binding prevent a
  // database-only six-digit dictionary attack or moving hashes between rows.
  const codeHash = (row, code) => createHmac('sha256', codeSecret)
    .update(JSON.stringify(['blackstone-listener-email-code-v1', row.id, row.account_id, row.email, row.purpose, code])).digest('hex');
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
    if (!row) fail('LOGIN_REQUIRED', 401); await assertAccountAllowed(db, row.id); return row;
  }
  // Called only inside a transaction. The MySQL locking read observes the latest
  // committed password even if another request reset it during scrypt work.
  async function currentAccount(id) {
    return db.prepare(accountSelection + ' WHERE a.id=?' + (db.driver === 'mysql' ? ' FOR UPDATE' : '')).get(id);
  }
  async function recheck(row) {
    const current = await currentAccount(row.id);
    if (!current || current.hash !== row.hash || current.salt !== row.salt) fail('INVALID_CREDENTIALS', 401);
    await assertAccountAllowed(db, current.id);
    return current;
  }
  async function markVerified(id) {
    const status = await db.prepare('SELECT * FROM listener_email_status WHERE account_id=?').get(id);
    if (status) await db.prepare('UPDATE listener_email_status SET verified_at=?,verification_required=0 WHERE account_id=?').run(status.verified_at ?? Date.now(), id);
    else await db.prepare('INSERT INTO listener_email_status VALUES (?,?,?)').run(id, Date.now(), 0);
  }
  async function issue(row, native, status = 200) {
    await assertAccountAllowed(db, row.id);
    const raw = randomBytes(32).toString('hex'), expiresAt = native ? deviceExpiry : Date.now() + lifetime * 1000;
    await db.prepare('DELETE FROM listener_sessions WHERE expires<=?').run(Date.now());
    await db.prepare('DELETE FROM listener_sessions WHERE account_id=? AND token NOT IN (SELECT token FROM (SELECT token FROM listener_sessions WHERE account_id=? ORDER BY expires DESC LIMIT 9) AS retained)').run(row.id, row.id);
    await db.prepare('INSERT INTO listener_sessions VALUES (?,?,?)').run(digest(raw), row.id, expiresAt);
    const result = json({ user: publicUser(row), ...(native ? { token: raw, expiresAt } : {}) }, status);
    if (!native) result.headers.set('Set-Cookie', cookie(raw)); return result;
  }
  async function newEmailCode(row, purpose) {
    if (!hasCodeSecret) fail('EMAIL_SERVICE_UNAVAILABLE', 503);
    // Caller owns the database transaction guard. Retain retired challenges:
    // consuming/resetting a code must never erase cooldown or hourly quota.
    const now = Date.now();
    const latest = await db.prepare('SELECT * FROM listener_email_codes WHERE account_id=? AND purpose=? ORDER BY created_at DESC LIMIT 1').get(row.id, purpose);
    if (latest && now - latest.created_at < mailCooldown) return null;
    const legacy = await db.prepare('SELECT created_at FROM listener_email_tokens WHERE account_id=? AND purpose=? ORDER BY created_at DESC LIMIT 1').get(row.id, purpose);
    if (legacy && now - legacy.created_at < mailCooldown) return null;
    const sends = await db.prepare('SELECT COUNT(*) AS n FROM listener_email_codes WHERE account_id=? AND purpose=? AND created_at>?').get(row.id, purpose, now - 3600000);
    if (sends.n >= 5) return null;
    const challenge = { id: randomUUID(), account_id: row.id, email: emailOf(row.email), purpose };
    let raw;
    // Avoid repeating even an already-consumed previous code. Bound retries so
    // a broken entropy source cannot keep a transaction open indefinitely.
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = randomInt(0, 1000000).toString().padStart(6, '0');
      if (!latest || codeHash(latest, candidate) !== latest.code_hash) { raw = candidate; break; }
    }
    if (!raw) return null;
    await retireCodes(row.id, purpose);
    await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=? AND purpose=?').run(row.id, purpose);
    // Keep ample history for the rolling hour; old inactive accounts are only
    // pruned when they request another code, without a background writer.
    await db.prepare('DELETE FROM listener_email_codes WHERE account_id=? AND expires<=? AND created_at<?').run(row.id, now, now - 86400000);
    await db.prepare('INSERT INTO listener_email_codes (id,account_id,email,purpose,code_hash,attempts,expires,created_at,invalidated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(challenge.id, row.id, challenge.email, purpose, codeHash(challenge, raw), 0, now + codeLifetime, now, null);
    return raw;
  }
  async function retireCodes(id, purpose) {
    await db.prepare('UPDATE listener_email_codes SET invalidated_at=? WHERE account_id=? AND invalidated_at IS NULL' + (purpose ? ' AND purpose=?' : ''))
      .run(Date.now(), id, ...(purpose ? [purpose] : []));
  }
  async function deliver(row, purpose, raw) {
    if (!raw) return;
    try {
      await listenerMailer[purpose === 'verify' ? 'verification' : 'passwordReset'](row.email, row.display_name, raw);
    } catch {
      // Never log the code or provider error. Keep the challenge's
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
      return { row, raw: await newEmailCode(row, purpose) };
    });
    if (mail) await deliver(mail.row, purpose, mail.raw);
    return json({ ok: true }, 202);
  }
  async function completeChallenge(row, purpose, replacement) {
    if (purpose === 'reset') {
      await db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=?').run(replacement.salt, replacement.hash, row.id);
      await db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id);
      await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=?').run(row.id);
      await retireCodes(row.id);
    } else {
      await retireCodes(row.id, purpose);
      await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=? AND purpose=?').run(row.id, purpose);
    }
    await markVerified(row.id);
  }
  function validateChallenge(input) {
    if (input.token !== undefined) {
      if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) fail('TOKEN_INVALID_OR_EXPIRED');
    } else {
      if (typeof input.code !== 'string' || !/^[0-9]{6}$/.test(input.code)) fail('INVALID_CODE');
      if (!validEmail(emailOf(input.email))) fail('INVALID_EMAIL');
    }
  }
  async function consume(input, purpose, replacement) {
    validateChallenge(input);
    if (input.token !== undefined) return consumeLegacy(input, purpose, replacement);
    const email = emailOf(input.email);
    const error = await db.transaction(async () => {
      const candidate = await db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email);
      const row = candidate && await currentAccount(candidate.id);
      if (!row || row.email !== email || input.accountId !== undefined && input.accountId !== row.id || !hasCodeSecret) return 'CODE_INVALID_OR_EXPIRED';
      const challenge = await db.prepare('SELECT * FROM listener_email_codes WHERE account_id=? AND email=? AND purpose=? AND invalidated_at IS NULL AND expires>? ORDER BY created_at DESC LIMIT 1')
        .get(row.id, email, purpose, Date.now());
      if (!challenge) return 'CODE_INVALID_OR_EXPIRED';
      if (challenge.attempts >= maxCodeAttempts) return 'CODE_ATTEMPTS_EXCEEDED';
      if (!timingSafeEqual(Buffer.from(challenge.code_hash, 'hex'), Buffer.from(codeHash(challenge, input.code), 'hex'))) {
        await db.prepare('UPDATE listener_email_codes SET attempts=attempts+1 WHERE id=? AND attempts<? AND invalidated_at IS NULL AND expires>?')
          .run(challenge.id, maxCodeAttempts, Date.now());
        // Return the error as data. Throwing here would roll back the attempt
        // and allow unlimited guesses, including across processes/restarts.
        return challenge.attempts + 1 >= maxCodeAttempts ? 'CODE_ATTEMPTS_EXCEEDED' : 'CODE_INVALID_OR_EXPIRED';
      }
      const consumed = await db.prepare('UPDATE listener_email_codes SET invalidated_at=? WHERE id=? AND attempts<? AND invalidated_at IS NULL AND expires>?')
        .run(Date.now(), challenge.id, maxCodeAttempts, Date.now());
      if (consumed.changes !== 1) return 'CODE_INVALID_OR_EXPIRED';
      await completeChallenge(row, purpose, replacement);
      return null;
    });
    if (error) fail(error);
    return json({ ok: true });
  }
  async function consumeLegacy(input, purpose, replacement) {
    if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) fail('TOKEN_INVALID_OR_EXPIRED');
    return db.transaction(async () => {
      const tokenHash = digest(input.token);
      const token = await db.prepare('SELECT * FROM listener_email_tokens WHERE token_hash=? AND purpose=? AND expires>?').get(tokenHash, purpose, Date.now());
      if (!token) fail('TOKEN_INVALID_OR_EXPIRED');
      const row = await currentAccount(token.account_id);
      if (!row || input.accountId !== undefined && input.accountId !== row.id || input.email !== undefined && emailOf(input.email) !== row.email) fail('TOKEN_INVALID_OR_EXPIRED');
      const consumed = await db.prepare('DELETE FROM listener_email_tokens WHERE token_hash=? AND purpose=? AND expires>?').run(tokenHash, purpose, Date.now());
      if (consumed.changes !== 1) fail('TOKEN_INVALID_OR_EXPIRED');
      await completeChallenge(row, purpose, replacement);
      return json({ ok: true });
    });
  }
  async function body(request, maximum = 4096) {
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '') || request.headers.has('Content-Encoding')) fail('INVALID_CONTENT_TYPE', 415);
    if (Number(request.headers.get('Content-Length')) > maximum) fail('REQUEST_TOO_LARGE', 413);
    const reader = request.body?.getReader(); if (!reader) fail('INVALID_REQUEST');
    let size = 0; const chunks = [];
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length;
      if (size > maximum) { await reader.cancel(); fail('REQUEST_TOO_LARGE', 413); } chunks.push(value); }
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
      // Public immutable image URLs contain 96 random bits; no account IDs or
      // private storage paths. Only a currently selected avatar can be read.
      if (/^\/api\/listener\/avatar\/[A-Za-z0-9_-]{16}$/.test(route) && request.method === 'GET') {
        const token = route.split('/').pop();
        if (!avatarBucket || !await db.prepare('SELECT id FROM listener_accounts WHERE avatar=? LIMIT 1').get(token)) fail('NOT_FOUND', 404);
        const image = await avatarBucket.get('avatars/' + token + '.png');
        if (!image) fail('NOT_FOUND', 404);
        return new Response(image.body, { headers: { 'Content-Type': 'image/png', 'Content-Length': String(image.size), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache', 'Content-Security-Policy': "default-src 'none'" } });
      }

      if (source && source !== origin && !(native && ['capacitor://localhost', 'https://localhost'].includes(source))) fail('INVALID_ORIGIN', 403);
      if (!native && (![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site')) || request.headers.get('X-Blackstone-Listener') !== '1' || source !== origin && request.method !== 'GET')) fail('INVALID_ORIGIN', 403);
      limit(clients, ip || 'unknown', 100);
      if (route === '/api/listener/config' && request.method === 'GET') return json({ emailVerificationEnabled: false, emailPasswordResetEnabled: Boolean(listenerMailer.enabled), emailVerificationMethod: 'code', emailCodeLength: 6, emailCodeExpiresIn: 600 });
      if (route === '/api/listener/session' && request.method === 'GET') {
        const user = publicUser(await account(request, native));
        const raw = rawToken(request, native), now = Date.now();
        const until = native ? deviceExpiry : now + lifetime * 1000;
        // Renew only a still-valid session. Never recreate a revoked row.
        await db.prepare('UPDATE listener_sessions SET expires=? WHERE token=? AND expires>? AND expires<?').run(until, digest(raw), now, until);
        const result = json({ user });
        if (!native) result.headers.set('Set-Cookie', cookie(raw));
        return result;
      }
      if (request.method !== 'POST') fail('METHOD_NOT_ALLOWED', 405);
      if (route === '/api/listener/profile') await account(request, native);
      const input = await body(request, route === '/api/listener/profile' ? 1604096 : 4096);
      if (route === '/api/listener/logout') {
        await db.prepare('DELETE FROM listener_sessions WHERE token=?').run(digest(rawToken(request, native)));
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      }
      if (route === '/api/listener/profile') {
        const row = await account(request, native), name = typeof input.displayName === 'string' ? input.displayName.trim() : row.display_name;
        const bio = typeof input.bio === 'string' ? input.bio.trim() : row.bio; let avatar = input.avatar ?? row.avatar;
        if (!name || name.length > 16 || bio.length > 60 || /[\u0000-\u001f\u007f]/.test(name + bio) || !(typeof avatar === 'string' && (['stone', 'night', 'echo', 'dusk'].includes(avatar) || avatar === row.avatar))) fail('INVALID_PROFILE');
        if (input.avatarImage !== undefined) {
          if (!avatarBucket) fail('SERVICE_UNAVAILABLE', 503);
          const image = normalizeAvatar(input.avatarImage);
          avatar = randomBytes(12).toString('base64url');
          const stored = await avatarBucket.put('avatars/' + avatar + '.png', image, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'image/png' } });
          if (!stored) fail('SERVICE_UNAVAILABLE', 503);
        }
        let purgePrevious;
        try {
          await db.transaction(async () => {
            const current = await account(request, native);
            // Do not restore an avatar that another profile edit just replaced.
            if (input.avatarImage === undefined && (input.avatar == null || avatar === row.avatar)) avatar = current.avatar;
            await db.prepare('UPDATE listener_accounts SET display_name=?,bio=?,avatar=? WHERE id=?').run(name, bio, avatar, row.id);
            if (current.avatar !== avatar && /^[A-Za-z0-9_-]{16}$/.test(current.avatar)) {
              purgePrevious = await avatarBucket?.detachAvatar?.(current.avatar);
            }
          });
        } catch (error) {
          if (input.avatarImage !== undefined && avatarBucket?.detachAvatar) {
            const discard = await db.transaction(async () => {
              if (!await db.prepare('SELECT id FROM listener_accounts WHERE avatar=? LIMIT 1').get(avatar)) return avatarBucket.detachAvatar(avatar);
            });
            discard?.();
          }
          throw error;
        }
        purgePrevious?.();
        return json({ user: publicUser({ ...row, display_name: name, bio, avatar }) });
      }
      if (route === '/api/listener/forgot-password' || route === '/api/listener/resend-verification') return await emailRequest(input, ip || 'unknown', route.endsWith('/forgot-password') ? 'reset' : 'verify');
      if (!['register', 'login', 'password', 'delete', 'verify-email', 'reset-password'].some(action => route === '/api/listener/' + action)) fail('NOT_FOUND', 404);
      limit(emails, ip || 'unknown', 20);
      // Verification has no password hashing; DB serialization bounds attempts
      // without taking either of the expensive scrypt slots.
      if (route.endsWith('/verify-email')) return await consume(input, 'verify');
      if (active >= 2) fail('RATE_LIMITED', 429);
      active++;
      let slotHeld = true;
      const releaseSlot = () => { if (slotHeld) { slotHeld = false; active--; } };
      try {
        if (route.endsWith('/reset-password')) {
          validateChallenge(input);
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
              // Mailbox ownership is only needed for recovery, not signing in.
              // Existing pending accounts can sign in without falsely verifying them.
              return issue(current, native);
            });
          }
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          if (input.consent !== true) fail('CONSENT_REQUIRED');
          const id = randomUUID();
          const displayName = input.displayName === undefined ? '听众' + id.slice(-6) : typeof input.displayName === 'string' ? input.displayName.trim() : '';
          if (!displayName || displayName.length > 16 || /[\u0000-\u001f\u007f]/.test(displayName)) fail('INVALID_PROFILE');
          const salt = randomBytes(16).toString('hex'), passwordHash = (await hash(input.password, salt)).toString('hex');
          const created = { id, email, display_name: displayName, salt, hash: passwordHash, bio: '', avatar: 'stone', created_at: Date.now() };
          const result = await db.transaction(async () => {
            const consentVersion = ['2026-12-16', '2026-12-18'].includes(input.consentVersion) ? input.consentVersion : '2026-11-28';
            try { await db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(created.id, email, displayName, salt, passwordHash, '', 'stone', created.created_at, consentVersion); }
            catch (error) { if (await db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email)) fail('ACCOUNT_EXISTS', 409); throw error; }
            // Do not contact the mail provider or claim ownership at registration.
            await db.prepare('INSERT INTO listener_email_status VALUES (?,?,?)').run(created.id, null, 0);
            await deliverWelcome(db, created, letters);
            return issue(created, native, 201);
          });
          releaseSlot();
          return result;
        }
        const row = await account(request, native);
        if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !timingSafeEqual(await hash(input.currentPassword, row.salt), Buffer.from(row.hash, 'hex'))) fail('INVALID_CREDENTIALS', 401);
        if (route.endsWith('/delete') && input.accountId !== undefined && input.accountId !== row.id) fail('LOGIN_REQUIRED', 401);
        let replacement, purgeAvatar;
        if (route.endsWith('/password')) {
          if (!validPassword(input.password)) fail('INVALID_PASSWORD');
          const salt = randomBytes(16).toString('hex');
          replacement = { salt, hash: (await hash(input.password, salt)).toString('hex') };
        }
        await db.transaction(async () => {
          const current = await recheck(row);
          // Also reject a session revoked while password hashing was in flight.
          await account(request, native);
          await db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(row.id);
          await db.prepare('DELETE FROM listener_email_tokens WHERE account_id=?').run(row.id);
          await retireCodes(row.id);
          if (replacement) await db.prepare('UPDATE listener_accounts SET salt=?,hash=? WHERE id=?').run(replacement.salt, replacement.hash, row.id);
          else {
            await eraseCommunityData(db, row.id);
            await onAccountDeleted?.(current);
            if (/^[A-Za-z0-9_-]{16}$/.test(current.avatar)) {
              purgeAvatar = await avatarBucket?.detachAvatar?.(current.avatar);
            }
            await db.prepare('DELETE FROM listener_email_codes WHERE account_id=?').run(row.id);
            await db.prepare('DELETE FROM listener_email_status WHERE account_id=?').run(row.id);
            await db.prepare('DELETE FROM listener_accounts WHERE id=?').run(row.id);
          }
        });
        purgeAvatar?.();
        const result = json({ ok: true }); if (!native) result.headers.set('Set-Cookie', cookie('', 0)); return result;
      } finally { releaseSlot(); }
    } catch (error) {
      const result = json({ error: error.status ? error.message : 'SERVICE_UNAVAILABLE' }, error.status || 503);
      if (error.status === 429) result.headers.set('Retry-After', '900'); return result;
    }
  }
  return { handle, authenticate: request => account(request, ['android', 'ios'].includes(request.headers.get('X-Blackstone-Client'))) };
}
