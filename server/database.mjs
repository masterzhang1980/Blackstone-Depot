import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { realpathSync } from 'node:fs';
import { communitySqliteSchema, communityMysqlSchema } from './community-schema.mjs';

// Separate handles in one event loop must share the queue. Otherwise a second
// synchronous BEGIN IMMEDIATE blocks the first handle from reaching COMMIT.
// SQLite's file lock still serializes writers in other processes.
const sqliteQueues = new Map();

const sqliteSchema = `PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS objects (key TEXT PRIMARY KEY, blob TEXT NOT NULL, etag TEXT NOT NULL, size INTEGER NOT NULL, metadata TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS credentials (email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invitations (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auth_events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS listener_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT 'stone', created_at INTEGER NOT NULL, consent_version TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS listener_sessions (token TEXT PRIMARY KEY, account_id TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS listener_session_account ON listener_sessions(account_id);
CREATE TABLE IF NOT EXISTS listener_email_status (account_id TEXT PRIMARY KEY, verified_at INTEGER, verification_required INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS listener_email_tokens (token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL, purpose TEXT NOT NULL, expires INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS listener_email_token_account ON listener_email_tokens(account_id,purpose);
CREATE INDEX IF NOT EXISTS listener_email_token_expiry ON listener_email_tokens(expires);
CREATE TABLE IF NOT EXISTS listener_email_codes (id TEXT PRIMARY KEY, account_id TEXT NOT NULL, email TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5), expires INTEGER NOT NULL, created_at INTEGER NOT NULL, invalidated_at INTEGER);
CREATE INDEX IF NOT EXISTS listener_email_code_account ON listener_email_codes(account_id,purpose,created_at);
CREATE INDEX IF NOT EXISTS listener_email_code_active ON listener_email_codes(account_id,purpose,invalidated_at);`;

// Additive migration: never change listener_accounts or backfill email ownership.
export const listenerEmailMysqlSchema = [
  'CREATE TABLE IF NOT EXISTS listener_email_status (account_id CHAR(36) PRIMARY KEY, verified_at BIGINT NULL, verification_required TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB',
  'CREATE TABLE IF NOT EXISTS listener_email_tokens (token_hash CHAR(64) PRIMARY KEY, account_id CHAR(36) NOT NULL, purpose VARCHAR(16) NOT NULL, expires BIGINT NOT NULL, created_at BIGINT NOT NULL, INDEX listener_email_token_account(account_id,purpose), INDEX listener_email_token_expiry(expires)) ENGINE=InnoDB',
];

// v1.06 is additive and intentionally separate from the legacy link migration.
// Retired rows retain send history; never purge them on code consumption/reset.
export const listenerEmailCodesMysqlSchema = [
  'CREATE TABLE IF NOT EXISTS listener_email_codes (id CHAR(36) PRIMARY KEY, account_id CHAR(36) NOT NULL, email VARCHAR(254) NOT NULL, purpose VARCHAR(16) NOT NULL, code_hash CHAR(64) NOT NULL, attempts INT NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5), expires BIGINT NOT NULL, created_at BIGINT NOT NULL, invalidated_at BIGINT NULL, INDEX listener_email_code_account(account_id,purpose,created_at), INDEX listener_email_code_active(account_id,purpose,invalidated_at)) ENGINE=InnoDB',
];

export const mysqlSchema = [
  'CREATE TABLE IF NOT EXISTS storage_guard (id INT PRIMARY KEY) ENGINE=InnoDB',
  'INSERT IGNORE INTO storage_guard VALUES (1)',
  'CREATE TABLE IF NOT EXISTS objects (`key` VARCHAR(512) PRIMARY KEY, `blob` CHAR(36) NOT NULL, etag CHAR(64) NOT NULL, size BIGINT NOT NULL, metadata LONGTEXT NOT NULL) ENGINE=InnoDB',
  'CREATE TABLE IF NOT EXISTS credentials (email VARCHAR(254) PRIMARY KEY, salt VARCHAR(64) NOT NULL, hash VARCHAR(128) NOT NULL) ENGINE=InnoDB',
  'CREATE TABLE IF NOT EXISTS sessions (token CHAR(64) PRIMARY KEY, email VARCHAR(254) NOT NULL, expires BIGINT NOT NULL, INDEX(email)) ENGINE=InnoDB',
  'CREATE TABLE IF NOT EXISTS invitations (token CHAR(64) PRIMARY KEY, email VARCHAR(254) NOT NULL, expires BIGINT NOT NULL, INDEX(email)) ENGINE=InnoDB',
  'CREATE TABLE IF NOT EXISTS auth_events (id BIGINT PRIMARY KEY AUTO_INCREMENT, at VARCHAR(32) NOT NULL, actor VARCHAR(254) NOT NULL, action VARCHAR(100) NOT NULL, target TEXT NOT NULL) ENGINE=InnoDB',
  "CREATE TABLE IF NOT EXISTS listener_accounts (id CHAR(36) PRIMARY KEY, email VARCHAR(254) NOT NULL UNIQUE, display_name VARCHAR(64) NOT NULL, salt VARCHAR(64) NOT NULL, hash VARCHAR(128) NOT NULL, bio TEXT NOT NULL, avatar VARCHAR(16) NOT NULL DEFAULT 'stone', created_at BIGINT NOT NULL, consent_version VARCHAR(32) NOT NULL) ENGINE=InnoDB",
  'CREATE TABLE IF NOT EXISTS listener_sessions (token CHAR(64) PRIMARY KEY, account_id CHAR(36) NOT NULL, expires BIGINT NOT NULL, INDEX listener_session_account(account_id)) ENGINE=InnoDB',
  ...listenerEmailMysqlSchema,
  ...listenerEmailCodesMysqlSchema,
  ...communityMysqlSchema,
];

// A transaction owns one connection across awaits. SQLite operations also queue
// behind its transaction, so concurrent requests cannot enter another request's commit.
export function openDatabase(file, mysql) {
  const context = new AsyncLocalStorage();
  const sqlite = mysql ? null : new DatabaseSync(file);
  if (sqlite) sqlite.exec(sqliteSchema + communitySqliteSchema);
  const queueKey = sqlite && String(file) !== ':memory:' && String(file) !== '' ? realpathSync(file) : null;
  const queue = (queueKey && sqliteQueues.get(queueKey)) || { tail: Promise.resolve(), users: 0 };
  queue.users++;
  if (queueKey) sqliteQueues.set(queueKey, queue);
  const exclusive = task => { const next = queue.tail.then(task); queue.tail = next.catch(() => {}); return next; };
  const ready = mysql ? import('mysql2/promise').then(({ createPool }) => createPool({
    host: mysql.host || '127.0.0.1', port: Number(mysql.port || 3306),
    user: mysql.user, password: mysql.password, database: mysql.database,
    charset: 'utf8mb4_bin', connectionLimit: 8, queueLimit: 100,
    supportBigNumbers: true, bigNumberStrings: false, multipleStatements: false,
    enableKeepAlive: true, connectTimeout: 10000,
  })) : Promise.resolve(null);
  const scope = () => { const state = context.getStore(); if (state && !state.active) throw new Error('Transaction already ended'); return state; };
  async function execute(sql, args, mode) {
    const state = scope();
    if (!mysql) {
      const run = () => sqlite.prepare(sql)[mode](...args);
      return state ? run() : exclusive(run);
    }
    const pool = await ready, connection = state?.connection || pool;
    sql = sql.replace(/INSERT OR REPLACE INTO/g, 'REPLACE INTO');
    const [rows] = await connection.execute(sql, args);
    return mode === 'get' ? rows[0] : mode === 'all' ? rows : { changes: rows.affectedRows, lastInsertRowid: rows.insertId };
  }
  const db = {
    driver: mysql ? 'mysql' : 'sqlite',
    prepare(sql) { return { get: (...args) => execute(sql, args, 'get'), all: (...args) => execute(sql, args, 'all'), run: (...args) => execute(sql, args, 'run') }; },
    // Join the caller's transaction for storage CAS writes and member authorization.
    atomic(task) { return scope() ? task() : db.transaction(task); },
    async transaction(task) {
      if (scope()) throw new Error('Nested transactions are not supported');
      return exclusive(async () => {
        const pool = await ready, connection = pool ? await pool.getConnection() : null;
        const state = { connection, active: true };
        try {
          if (connection) {
            await connection.beginTransaction();
            // Matches SQLite BEGIN IMMEDIATE, including absent object CAS keys.
            await connection.query('SELECT id FROM storage_guard WHERE id=1 FOR UPDATE');
          } else sqlite.exec('BEGIN IMMEDIATE');
          const result = await context.run(state, task);
          if (connection) await connection.commit(); else sqlite.exec('COMMIT');
          return result;
        } catch (error) {
          if (connection) await connection.rollback(); else sqlite.exec('ROLLBACK');
          throw error;
        } finally { state.active = false; connection?.release(); }
      });
    },
    async check() {
      await db.prepare('SELECT id FROM ' + (mysql ? 'storage_guard' : 'listener_accounts') + ' LIMIT 1').get();
      return true;
    },
    async close() {
      await exclusive(async () => { if (sqlite) sqlite.close(); else await (await ready).end(); });
      if (--queue.users === 0 && queueKey) sqliteQueues.delete(queueKey);
    },
  };
  return db;
}
