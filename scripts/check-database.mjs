import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../server/database.mjs';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-database-'));
const mysql = process.env.BLACKSTONE_TEST_MYSQL_CONFIG ? JSON.parse(fs.readFileSync(process.env.BLACKSTONE_TEST_MYSQL_CONFIG, 'utf8')) : undefined;
const db = openDatabase(path.join(temp, 'test.sqlite'), mysql);
try {
  const before = await db.prepare('SELECT COUNT(*) AS n FROM invitations').get();
  const token = 'a'.repeat(64), email = 'transaction-test@example.com';
  await assert.rejects(db.transaction(async () => {
    await db.prepare('INSERT INTO invitations VALUES (?,?,?)').run(token, email, 123);
    throw new Error('rollback-fixture');
  }), /rollback-fixture/);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM invitations').get()).n, before.n);
  let entered, resume;
  const gate = new Promise(resolve => { resume = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const write = db.transaction(async () => {
    await db.prepare('INSERT INTO invitations VALUES (?,?,?)').run(token, email, 123);
    entered(); await gate;
    throw new Error('isolation-fixture');
  });
  await started;
  const read = db.prepare('SELECT * FROM invitations WHERE token=?').get(token);
  resume();
  await assert.rejects(write, /isolation-fixture/);
  assert.equal(await read, undefined, 'another request cannot see uncommitted writes');
  assert.deepEqual(await db.prepare('SELECT email FROM invitations WHERE email=?').all("' OR 1=1 --"), []);
  console.log('PASS: ' + db.driver + ' transaction rollback, request isolation, parameter binding and health check.');
  await db.check();
} finally { await db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
