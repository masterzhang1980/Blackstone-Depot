// Private VPS storage. SQLite commits the object pointer atomically; blobs are immutable.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';

export function openStorage(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const blobDir = path.join(directory, 'blobs');
  fs.mkdirSync(blobDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(directory, 'private.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS objects (key TEXT PRIMARY KEY, blob TEXT NOT NULL, etag TEXT NOT NULL, size INTEGER NOT NULL, metadata TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials (email TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invitations (token TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);`);
  const validKey = key => /^(cms\/(state\.json|history\/[0-9a-z.-]+\.json)|uploads\/[0-9a-f-]{36}\.(mp3|jpg|png|webp)|blackstone\/001\.mp3)$/.test(key);
  const lookup = key => {
    if (!validKey(key)) throw Object.assign(new Error('Invalid object key'), { status: 404 });
    return db.prepare('SELECT * FROM objects WHERE key=?').get(key);
  };
  const info = row => row && ({ ...JSON.parse(row.metadata), etag: row.etag, httpEtag: '"' + row.etag + '"', size: row.size });
  const bucket = {
    async head(key) { return info(lookup(key)) || null; },
    async get(key, options = {}) {
      const row = lookup(key); if (!row) return null;
      const meta = info(row);
      if (options.onlyIf?.etagMatches && options.onlyIf.etagMatches !== row.etag) return { ...meta, body: null };
      const file = path.join(blobDir, row.blob), range = options.range;
      return { ...meta, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')),
        body: Readable.toWeb(fs.createReadStream(file, range ? { start: range.offset, end: range.offset + range.length - 1 } : {})) };
    },
    async put(key, input, options = {}) {
      lookup(key);
      const blob = randomUUID(), file = path.join(blobDir, blob), hash = createHash('sha256');
      const fd = fs.openSync(file, 'wx', 0o600); let size = 0;
      try {
        const chunks = typeof input === 'string' ? [Buffer.from(input)] : input?.getReader ? Readable.fromWeb(input) : [Buffer.from(input)];
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > (key.endsWith('.mp3') ? 90 : 6) * 1024 * 1024) throw Object.assign(new Error('文件超过大小限制。'), { status: 413 });
          hash.update(chunk); let offset = 0;
          while (offset < chunk.length) offset += fs.writeSync(fd, chunk, offset, chunk.length - offset);
        }
        fs.fsyncSync(fd);
      } catch (error) { fs.closeSync(fd); fs.unlinkSync(file); throw error; }
      fs.closeSync(fd);
      const etag = hash.digest('hex'), metadata = { httpMetadata: options.httpMetadata || {}, customMetadata: options.customMetadata || {} };
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = lookup(key), condition = options.onlyIf;
        if (condition && ((condition.etagMatches && current?.etag !== condition.etagMatches) || (condition.etagDoesNotMatch === '*' && current))) {
          db.exec('ROLLBACK'); fs.unlinkSync(file); return null;
        }
        db.prepare('INSERT OR REPLACE INTO objects VALUES (?,?,?,?,?)').run(key, blob, etag, size, JSON.stringify(metadata));
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); fs.unlinkSync(file); throw error; }
      return { ...metadata, etag, size };
    },
    async delete(key) { lookup(key); db.prepare('DELETE FROM objects WHERE key=?').run(key); },
  };
  // Unreferenced immutable files are retained for offline recovery/retention maintenance.
  return { db, bucket };
}
