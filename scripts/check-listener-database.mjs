import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../server/vps-server.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-listener-db-'));
const mysql = process.env.BLACKSTONE_TEST_MYSQL_CONFIG ? JSON.parse(fs.readFileSync(process.env.BLACKSTONE_TEST_MYSQL_CONFIG, 'utf8')) : undefined;
const options = { publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin: 'https://radio.example', ownerEmails: 'owner@example.com', sessionSecret: 'test-only-secret-'.repeat(4), mysql };
let app = createApplication(options);
const email = 'listener-' + Date.now() + '@example.com', password = 'test-only-listener-password';
const call = (route, body, cookie = '') => app.handle(new Request(options.origin + route, {
  method: body ? 'POST' : 'GET', headers: { Origin: options.origin, 'X-Blackstone-Listener': '1', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', Cookie: cookie },
  ...(body ? { body: JSON.stringify(body) } : {}),
}));
try {
  let response = await call('/api/listener/register', { email, password, displayName: '数据库测试', consent: true });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call('/api/admin/session', undefined, cookie)).status, 401);
  assert.equal((await call('/api/listener/profile', { displayName: '更新资料', bio: 'MySQL migration fixture', avatar: 'night' }, cookie)).status, 200);
  await app.db.close(); app = createApplication(options);
  assert.equal((await (await call('/api/listener/session', undefined, cookie)).json()).user.displayName, '更新资料');
  for (let i = 0; i < 12; i++) assert.equal((await call('/api/listener/login', { email, password })).status, 200);
  assert.ok((await app.db.prepare('SELECT COUNT(*) AS n FROM listener_sessions s JOIN listener_accounts a ON a.id=s.account_id WHERE a.email=?').get(email)).n <= 10);
  response = await call('/api/listener/login', { email, password });
  const active = response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call('/api/listener/password', { currentPassword: password, password: password + '-changed' }, active)).status, 200);
  assert.equal((await call('/api/listener/session', undefined, active)).status, 401);
  response = await call('/api/listener/login', { email, password: password + '-changed' });
  const final = response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call('/api/listener/delete', { currentPassword: password + '-changed' }, final)).status, 200);
  assert.equal((await app.db.prepare('SELECT COUNT(*) AS n FROM listener_accounts WHERE email=?').get(email)).n, 0);
  console.log('PASS: listener registration, Chinese profiles, restart persistence, session limits, password revocation, deletion and admin isolation (' + app.db.driver + ').');
} finally { await app.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
