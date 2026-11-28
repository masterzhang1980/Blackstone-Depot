// Run with the writer stopped, against an empty, pre-created MySQL schema.
// Configuration is a private JSON file on the server, never an argument containing credentials.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';

const source = process.argv[2], configFile = process.argv[3];
if (!source || !configFile) throw new Error('Usage: migrate-sqlite-to-mysql.mjs /private/path/private.sqlite /private/path/mysql.json');
if (fs.statSync(configFile).mode & 0o077) throw new Error('MySQL configuration must be private (0600)');
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
if (!/^blackstone(?:_[a-z0-9_]+)?$/.test(config.database || '')) throw new Error('Unexpected target database');
const tables = ['objects', 'credentials', 'sessions', 'invitations', 'auth_events', 'listener_accounts', 'listener_sessions'];
const sqlite = new DatabaseSync(source, { readOnly: true });
const connection = await mysql.createConnection({ ...config, charset: 'utf8mb4_bin', supportBigNumbers: true });
const quote = name => '`' + name.replaceAll('`', '``') + '`';
const fingerprint = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const report = [];
try {
  sqlite.exec('BEGIN');
  await connection.beginTransaction();
  await connection.query('SELECT id FROM storage_guard WHERE id=1 FOR UPDATE');
  for (const table of tables) {
    const [[{ count }]] = await connection.query('SELECT COUNT(*) AS count FROM ' + quote(table));
    if (Number(count) !== 0) throw new Error('Target table is not empty: ' + table);
  }
  for (const table of tables) {
    const columns = sqlite.prepare('PRAGMA table_info(' + quote(table) + ')').all().map(row => row.name);
    const primary = table === 'objects' ? 'key' : ['credentials'].includes(table) ? 'email' : table === 'auth_events' || table === 'listener_accounts' ? 'id' : 'token';
    const selection = columns.map(quote).join(',');
    const rows = sqlite.prepare('SELECT ' + selection + ' FROM ' + quote(table) + ' ORDER BY ' + quote(primary)).all();
    for (const row of rows) {
      if (table === 'objects') {
        if (!/^[0-9a-f-]{36}$/.test(row.blob)) throw new Error('Invalid blob path');
        const bytes = fs.readFileSync(path.join(path.dirname(source), 'blobs', row.blob));
        if (bytes.length !== row.size || createHash('sha256').update(bytes).digest('hex') !== row.etag) throw new Error('Source blob failed verification');
      }
      await connection.execute('INSERT INTO ' + quote(table) + ' (' + selection + ') VALUES (' + columns.map(() => '?').join(',') + ')', columns.map(column => row[column]));
    }
    const [copied] = await connection.query('SELECT ' + selection + ' FROM ' + quote(table) + ' ORDER BY ' + quote(primary));
    const original = rows.map(row => columns.map(column => row[column]));
    const migrated = copied.map(row => columns.map(column => row[column]));
    if (fingerprint(original) !== fingerprint(migrated)) throw new Error('Row verification failed: ' + table);
    report.push({ table, count: rows.length, verified: true });
  }
  await connection.commit();
  sqlite.exec('ROLLBACK');
  console.log(JSON.stringify({ migrated: true, tables: report }, null, 2));
} catch (error) {
  await connection.rollback();
  throw error;
} finally { sqlite.close(); await connection.end(); }
