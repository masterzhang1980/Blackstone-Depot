import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createApplication } from '../server/vps-server.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-listener-migration-'));
const origin = 'https://radio.example', password = 'local migration test password';
const options = { publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin,
  ownerEmails: 'admin@example.com', sessionSecret: 'migration-test-secret-'.repeat(4),
  listenerMailer: { enabled: false }, googleProvider: { enabled: false } };
const seed = new DatabaseSync(path.join(temp, 'private.sqlite'));
seed.exec(`CREATE TABLE listener_accounts (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);`);
const salt = 'local-test-salt';
const hash = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex');
seed.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)')
  .run('legacy-id', 'legacy@example.com', 'Old listener', salt, hash, '', 'stone', Date.now(), '2026-11-27');
seed.close();
let app;
const login = (email, suppliedPassword = password) => app.handle(new Request(origin + '/api/listener/login', {
  method: 'POST', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: suppliedPassword }),
}));
try {
  app = createApplication(options);
  const migrated = app.db.prepare('SELECT * FROM listener_accounts WHERE id=?').get('legacy-id');
  assert.equal(migrated.email_verified, 0, 'Migration must not assert email ownership');
  assert.equal(migrated.legacy_password_login, 1);
  const existing = await login('legacy@example.com');
  assert.equal(existing.status, 200);
  assert.equal((await existing.json()).user.emailVerified, false);
  assert.equal((await login('legacy@example.com', 'wrong-password')).status, 401);

  app.db.prepare('INSERT INTO listener_accounts (id,email,display_name,salt,hash,created_at,consent_version) VALUES (?,?,?,?,?,?,?)')
    .run('new-id', 'new@example.com', 'New listener', salt, hash, Date.now(), '2026-11-28');
  assert.equal((await login('new@example.com')).status, 403, 'New unverified accounts must stay blocked');
  app.db.close();
  app = createApplication(options);
  assert.equal((await login('legacy@example.com')).status, 200, 'Existing password access survives restart');
  assert.equal((await login('new@example.com')).status, 403, 'Restart must not grandfather new unverified accounts');
  console.log('PASS: pre-verification account migration preserves password access without asserting verified email; new unverified accounts stay blocked across restarts.');
} finally { app?.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
