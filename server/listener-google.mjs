import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from './vendor/jose/dist/webapi/index.js';
import { json, securityHeaders } from './content.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = '__Host-blackstone-google';
const cookieValue = request => request.headers.get('Cookie')?.split(/;\s*/).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || '';
const flowCookie = (value, age = 600) => `${cookieName}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const fail = code => { throw new Error(code); };

// Provider secrets stay on the server. Inject fetch/JWKS only in local tests.
export function createGoogleProvider({ clientId = process.env.GOOGLE_CLIENT_ID, clientSecret = process.env.GOOGLE_CLIENT_SECRET, fetcher = fetch, keySet } = {}) {
  const enabled = typeof clientId === 'string' && /^[A-Za-z0-9_.-]+\.apps\.googleusercontent\.com$/.test(clientId) && typeof clientSecret === 'string' && clientSecret.length > 0;
  const keys = keySet || createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 10000 });
  return {
    enabled,
    authorization({ state, nonce, verifier, redirectUri }) {
      if (!enabled) fail('GOOGLE_NOT_CONFIGURED');
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }).toString();
      return url.href;
    },
    async exchange({ code, nonce, verifier, redirectUri }) {
      if (!enabled) fail('GOOGLE_NOT_CONFIGURED');
      const response = await fetcher('https://oauth2.googleapis.com/token', { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) fail('GOOGLE_SIGN_IN_FAILED');
      const data = await response.json();
      const { payload } = await jwtVerify(data.id_token, keys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientId, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'nonce', 'email', 'email_verified'], maxTokenAge: '10m', clockTolerance: 5 });
      if (payload.nonce !== nonce || (payload.azp && payload.azp !== clientId) || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255 || payload.email_verified !== true || typeof payload.email !== 'string' || payload.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) fail('GOOGLE_SIGN_IN_FAILED');
      return { subject: payload.sub, email: payload.email.toLowerCase(), name: typeof payload.name === 'string' ? payload.name : '' };
    },
  };
}

export function createListenerGoogle({ db, origin, issue, provider = createGoogleProvider() }) {
  const redirectUri = origin + '/api/listener/google/callback';
  db.exec(`CREATE TABLE IF NOT EXISTS listener_identities (provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL, PRIMARY KEY(provider,subject), UNIQUE(provider,account_id));
    CREATE TABLE IF NOT EXISTS listener_oauth_flows (state_hash TEXT PRIMARY KEY, binding_hash TEXT NOT NULL, nonce TEXT NOT NULL, verifier TEXT NOT NULL, mini INTEGER NOT NULL, expires INTEGER NOT NULL);`);
  function finish(mini, error) {
    return new Response(null, { status: 303, headers: { ...securityHeaders, 'Referrer-Policy': 'no-referrer', Location: origin + (mini ? '/?preview=mini' : '/') + '#account' + (error ? '?oauth_error=' + error : ''), 'Set-Cookie': flowCookie('', 0) } });
  }
  function start(request, input) {
    if (!provider.enabled) return json({ error: 'GOOGLE_NOT_CONFIGURED' }, 503);
    if (request.headers.has('X-Blackstone-Client')) return json({ error: 'NATIVE_GOOGLE_PENDING' }, 503);
    if (input.consent !== true) return json({ error: 'CONSENT_REQUIRED' }, 400);
    const state = randomBytes(32).toString('hex'), binding = randomBytes(32).toString('hex'), nonce = randomBytes(32).toString('hex'), verifier = randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM listener_oauth_flows WHERE expires<=? OR binding_hash=?').run(Date.now(), digest(cookieValue(request)));
    if (db.prepare('SELECT count(*) AS n FROM listener_oauth_flows').get().n >= 10000) return json({ error: 'RATE_LIMITED' }, 429);
    db.prepare('INSERT INTO listener_oauth_flows VALUES (?,?,?,?,?,?)').run(digest(state), digest(binding), nonce, verifier, input.mini === true ? 1 : 0, Date.now() + 600000);
    const result = json({ url: provider.authorization({ state, nonce, verifier, redirectUri }) });
    result.headers.set('Set-Cookie', flowCookie(binding));
    return result;
  }
  async function callback(request) {
    if (request.method !== 'GET') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
    const url = new URL(request.url), state = url.searchParams.get('state'), binding = cookieValue(request);
    if (!provider.enabled) return finish(false, 'GOOGLE_NOT_CONFIGURED');
    if (url.searchParams.getAll('state').length !== 1 || !/^[0-9a-f]{64}$/.test(state || '') || !/^[0-9a-f]{64}$/.test(binding)) return finish(false, 'GOOGLE_FLOW_EXPIRED');
    // Binding cookie prevents login CSRF. DELETE RETURNING consumes the flow before any network await.
    const flow = db.prepare('DELETE FROM listener_oauth_flows WHERE state_hash=? AND binding_hash=? RETURNING *').get(digest(state), digest(binding));
    if (!flow || flow.expires <= Date.now()) return finish(!!flow?.mini, 'GOOGLE_FLOW_EXPIRED');
    if (url.searchParams.has('error')) return finish(!!flow.mini, 'GOOGLE_CANCELLED');
    const code = url.searchParams.get('code');
    if (url.searchParams.getAll('code').length !== 1 || !code || code.length > 4096) return finish(!!flow.mini, 'GOOGLE_SIGN_IN_FAILED');
    try {
      const identity = await provider.exchange({ code, nonce: flow.nonce, verifier: flow.verifier, redirectUri });
      let row;
      db.exec('BEGIN IMMEDIATE');
      try {
        row = db.prepare("SELECT a.* FROM listener_accounts a JOIN listener_identities i ON i.account_id=a.id WHERE i.provider='google' AND i.subject=?").get(identity.subject);
        if (!row) {
          // Never merge by email alone, including verified emails. Preserve existing ownership/data.
          if (db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(identity.email)) fail('ACCOUNT_LINK_REQUIRED');
          row = { id: randomUUID(), email: identity.email, display_name: identity.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16) || 'Listener', bio: '', avatar: 'stone', created_at: Date.now(), email_verified: 1 };
          // Empty salt/hash deliberately disables password authentication for this account.
          db.prepare('INSERT INTO listener_accounts (id,email,display_name,salt,hash,bio,avatar,created_at,consent_version,email_verified) VALUES (?,?,?,?,?,?,?,?,?,?)').run(row.id, row.email, row.display_name, '', '', '', 'stone', row.created_at, '2026-11-28', 1);
          db.prepare("INSERT INTO listener_identities VALUES ('google',?,?)").run(identity.subject, row.id);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      const session = issue(row, false), result = finish(!!flow.mini);
      result.headers.append('Set-Cookie', session.headers.get('Set-Cookie'));
      return result;
    } catch (error) { return finish(!!flow.mini, error.message === 'ACCOUNT_LINK_REQUIRED' ? error.message : 'GOOGLE_SIGN_IN_FAILED'); }
  }
  return { enabled: provider.enabled, start, callback };
}
