// v1.04 additive migration. Run once with a DDL-capable account before starting
// the new application. The production application account needs DML only.
// Usage: node scripts/migrate-listener-email.mjs /private/path/mysql-ddl.json
// Or emit SQL for a DBA: node scripts/migrate-listener-email.mjs --print-sql
// Rollback: leave these tables in place; the old account schema is unchanged.
import fs from 'node:fs';
import { listenerEmailMysqlSchema } from '../server/database.mjs';

const argument = process.argv[2];
if (argument === '--print-sql') {
  console.log('-- v1.04 listener email tables; no account changes or backfill.\n' + listenerEmailMysqlSchema.map(sql => sql + ';').join('\n'));
} else {
  if (!argument || process.argv.length !== 3) throw new Error('Usage: migrate-listener-email.mjs /private/path/mysql-ddl.json | --print-sql');
  if (fs.statSync(argument).mode & 0o077) throw new Error('MySQL configuration must be private (0600)');
  const config = JSON.parse(fs.readFileSync(argument, 'utf8'));
  if (!/^blackstone(?:_[a-z0-9_]+)?$/.test(config.database || '')) throw new Error('Unexpected target database');
  const { createConnection } = await import('mysql2/promise');
  let connection;
  try {
    connection = await createConnection({ ...config, charset: 'utf8mb4_bin', multipleStatements: false });
    // MySQL DDL auto-commits. Each CREATE is idempotent, so an interrupted
    // migration can be rerun safely without touching existing user data.
    for (const sql of listenerEmailMysqlSchema) await connection.query(sql);
    await connection.query('SELECT account_id,verified_at,verification_required FROM listener_email_status LIMIT 0');
    await connection.query('SELECT token_hash,account_id,purpose,expires,created_at FROM listener_email_tokens LIMIT 0');
    console.log('PASS: v1.04 listener email tables ready; listener_accounts unchanged.');
  } catch {
    // Driver errors can carry SQL/configuration: keep CLI diagnostics redacted.
    console.error('Listener email migration failed. Check DDL privileges, connection and table definitions; rerun after correction.');
    process.exitCode = 1;
  } finally { await connection?.end(); }
}
