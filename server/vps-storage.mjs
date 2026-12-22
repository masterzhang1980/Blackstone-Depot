// Private VPS storage. Database commits the object pointer atomically; blobs are immutable.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { openDatabase } from './database.mjs';
import { announceEpisode, announceEpisodeReview } from './station-notices.mjs';

export function openStorage(directory, mysql) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const blobDir = path.join(directory, 'blobs');
  fs.mkdirSync(blobDir, { recursive: true, mode: 0o700 });
  const db = openDatabase(path.join(directory, 'private.sqlite'), mysql);
  const validKey = key => /^(cms\/(state\.json|history\/[0-9a-z.-]+\.json)|avatars\/[A-Za-z0-9_-]{16}\.png|uploads\/[0-9a-f-]{36}\.(mp3|jpg|png|webp)|blackstone\/001\.mp3)$/.test(key);
  const lookup = async key => {
    if (!validKey(key)) throw Object.assign(new Error('Invalid object key'), { status: 404 });
    return await db.prepare('SELECT * FROM objects WHERE `key`=?').get(key);
  };
  const info = row => row && ({ ...JSON.parse(row.metadata), etag: row.etag, httpEtag: '"' + row.etag + '"', size: row.size });
  const bucket = {
    supportsEpisodeNotice: true,
    supportsEpisodeReview: true,
    async head(key) { return info(await lookup(key)) || null; },
    async get(key, options = {}) {
      const row = await lookup(key); if (!row) return null;
      const meta = info(row);
      if (options.onlyIf?.etagMatches && options.onlyIf.etagMatches !== row.etag) return { ...meta, body: null };
      const file = path.join(blobDir, row.blob), range = options.range;
      return { ...meta, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')),
        body: Readable.toWeb(fs.createReadStream(file, range ? { start: range.offset, end: range.offset + range.length - 1 } : {})) };
    },
    async put(key, input, options = {}) {
      await lookup(key);
      const blob = randomUUID(), file = path.join(blobDir, blob), hash = createHash('sha256');
      const fd = fs.openSync(file, 'wx', 0o600); let size = 0;
      try {
        const chunks = typeof input === 'string' ? [Buffer.from(input)] : input?.getReader ? Readable.fromWeb(input) : [Buffer.from(input)];
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > (key.endsWith('.mp3') ? 100 : 6) * 1024 * 1024) throw Object.assign(new Error('文件超过大小限制。'), { status: 413 });
          hash.update(chunk); let offset = 0;
          while (offset < chunk.length) offset += fs.writeSync(fd, chunk, offset, chunk.length - offset);
        }
        fs.fsyncSync(fd);
      } catch (error) { fs.closeSync(fd); fs.unlinkSync(file); throw error; }
      fs.closeSync(fd);
      const etag = hash.digest('hex'), metadata = { httpMetadata: options.httpMetadata || {}, customMetadata: options.customMetadata || {} };
      try {
        const accepted = await db.atomic(async () => {
          const current = await lookup(key), condition = options.onlyIf;
          if (condition && ((condition.etagMatches && current?.etag !== condition.etagMatches) || (condition.etagDoesNotMatch === '*' && current))) return false;
          await db.prepare('INSERT OR REPLACE INTO objects VALUES (?,?,?,?,?)').run(key, blob, etag, size, JSON.stringify(metadata));
          if (key === 'cms/state.json' && options.episodeNotice) await announceEpisode(db, options.episodeNotice);
          if (key === 'cms/state.json' && options.episodeReview) await announceEpisodeReview(db, options.episodeReview);
          return true;
        });
        if (!accepted) { fs.unlinkSync(file); return null; }
      } catch (error) { fs.unlinkSync(file); throw error; }
      return { ...metadata, etag, size };
    },
    // Remove the pointer transactionally. Only unlink its immutable file after commit.
    async detachAvatar(id) {
      const key = 'avatars/' + id + '.png', row = await lookup(key);
      if (!row || !/^[a-f0-9-]{36}$/.test(row.blob)) return;
      await db.prepare('DELETE FROM objects WHERE `key`=?').run(key);
      return () => fs.unlink(path.join(blobDir, row.blob), error => {
        if (error && error.code !== 'ENOENT') console.error('Avatar file cleanup failed:', error.code);
      });
    },
    async delete(key) { await lookup(key); await db.prepare('DELETE FROM objects WHERE `key`=?').run(key); },
  };
  // Unreferenced immutable files are retained for offline recovery/retention maintenance.
  return { db, bucket };
}
