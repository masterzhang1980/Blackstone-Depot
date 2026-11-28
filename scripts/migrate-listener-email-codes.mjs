// v1.06 additive OTP migration. Keep legacy token tables and account rows intact.
// Usage: node scripts/migrate-listener-email-codes.mjs /private/path/mysql-ddl.json
// Or: node scripts/migrate-listener-email-codes.mjs --print-sql
import fs from 'node:fs';
import { listenerEmailCodesMysqlSchema } from '../server/database.mjs';

const argument = process.argv[2];
if (argument === '--print-sql') {
  console.log('-- v1.06 listener email codes; legacy links and accounts unchanged.\n' + listenerEmailCodesMysqlSchema.map(sql => sql + ';').join('\n'));
} else {
  if (!argument || process.argv.length !== 3) throw new Error('Usage: migrate-listener-email-codes.mjs /private/path/mysql-ddl.json | --print-sql');
  if (fs.statSync(argument).mode & 0o077) throw new Error('MySQL configuration must be private (0600)');
  const config = JSON.parse(fs.readFileSync(argument, 'utf8'));
  if (!/^blackstone(?:_[a-z0-9_]+)?$/.test(config.database || '')) throw new Error('Unexpected target database');
  const { createConnection } = await import('mysql2/promise');
  let connection;
  try {
    connection = await createConnection({ ...config, charset: 'utf8mb4_bin', multipleStatements: false });
    // DDL auto-commits; idempotent CREATE permits safe retries after interruption.
    for (const sql of listenerEmailCodesMysqlSchema) await connection.query(sql);
    await connection.query('SELECT id,account_id,email,purpose,code_hash,attempts,expires,created_at,invalidated_at FROM listener_email_codes LIMIT 0');
    console.log('PASS: v1.06 listener email codes ready; legacy links and accounts unchanged.');
  } catch {
    console.error('Listener email code migration failed. Check DDL privileges, connection and table definitions; rerun after correction.');
    process.exitCode = 1;
  } finally { await connection?.end(); }
}
