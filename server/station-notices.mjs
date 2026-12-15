import {createHash} from 'node:crypto';
import {readFile, stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const names = {blackstone:'黑石精选', jazz:'爵士', hiphop:'电子嘻哈', retro:'复古流行', instrumental:'纯音乐'};

// The caller owns the transaction. A retry must not add later sign-ups or reset reads.
async function broadcast(db, key, sender, title, body) {
  const id = hash(key).slice(0,32).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  const digest = hash(JSON.stringify([key, title, body]));
  const old = await db.prepare('SELECT request_hash FROM station_messages WHERE id=?').get(id);
  if (old) {
    if (old.request_hash !== digest) throw new Error('Announcement already exists with different content');
    return false;
  }
  await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(id, sender, 'all', title, body, Date.now(), 0, digest);
  const result = await db.prepare('INSERT INTO message_receipts(message_id,account_id,read_at) SELECT ?,id,0 FROM listener_accounts').run(id);
  await db.prepare('UPDATE station_messages SET recipient_count=? WHERE id=?').run(result.changes, id);
  return true;
}

export function announceEpisode(db, {id, episode, sender}) {
  const {channel, number, title, description} = episode;
  return broadcast(db, 'episode/' + id, sender, names[channel] + '第' + number + '期上线了',
    '《' + title + '》\n\n' + description + '\n\n打开电台，选择「' + names[channel] + '」收听。');
}

// Only an explicitly activated release of the public distribution can publish a notice.
export async function announceRelease(db, base, version) {
  if (!version) return false;
  const data = JSON.parse(await readFile(path.join(base, 'app-release.json'), 'utf8'));
  if (data.announce !== true) return false;
  const row = data.android, notes = data.notes?.zh;
  if (!/^v\d+\.\d+$/.test(version) || data.version !== version || data.schemaVersion !== 1 ||
      row?.available !== true || row.buildType !== 'release' || !Number.isSafeInteger(row.versionCode) || row.versionCode < 1 ||
      !/^\d+\.\d+\.\d+$/.test(row.versionName) || row.url !== '/downloads/blackstone-' + version + '-android.apk' ||
      !Array.isArray(notes) || notes.length < 1 || notes.length > 8 || notes.some(n => typeof n !== 'string' || !n.trim() || n.length > 300))
    throw new Error('Invalid release announcement');
  const file = path.join(base, row.url);
  const digest = createHash('sha256');
  if ((await stat(file)).size !== row.bytes || row.bytes < 1) throw new Error('Invalid APK size');
  for await (const part of createReadStream(file)) digest.update(part);
  if (digest.digest('hex') !== row.sha256) throw new Error('Invalid APK hash');
  return db.transaction(() => broadcast(db, 'android/' + row.versionCode, 'Blackstone Radio',
    '黑石电台安卓版 ' + row.versionName + ' 更新了',
    notes.join('\n\n') + '\n\n如需更新，请在安卓 App 的「个人中心」进入设置，点击「检查更新」。'));
}
