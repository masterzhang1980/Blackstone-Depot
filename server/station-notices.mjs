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

// Private review receipts commit with the saved programme. Never broadcast them.
export async function announceEpisodeReview(db, {submission, action, episode, sender}) {
  const subject = names[episode.channel] + '第' + episode.number + '期《' + episode.title + '》';
  if (action === 'submit') {
    const reviewer = await db.prepare('SELECT id FROM listener_accounts WHERE id=?').get(submission.reviewerId);
    if (!reviewer) throw new Error('Episode reviewer account is unavailable');
    const submitter = submission.listenerId ? await db.prepare('SELECT display_name FROM listener_accounts WHERE id=? AND email=?').get(submission.listenerId, submission.by) : null;
    const body = subject + '\n\n' + episode.description + '\n\n主持：' + (episode.host || submitter?.display_name || '频道主持') + '\n\n请暗地确认本期内容。点击下方“确认发布”即完成审核并公开本期节目，无需再次确认。' + (episode.rssEnabled ? '\n\n本期已勾选公开 RSS；确认后也会在 RSS 提供站外收听和下载。' : '');
    const digest = hash(JSON.stringify([submission.id, submission.reviewerId, body]));
    const old = await db.prepare('SELECT request_hash FROM station_messages WHERE id=?').get(submission.id);
    if (old) { if (old.request_hash !== digest) throw new Error('Review request content conflict'); }
    else {
      await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(submission.id, sender, submission.reviewerId, ('请确认节目：' + subject).slice(0,120), body, Date.now(), 1, digest);
      await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run(submission.id, submission.reviewerId, 0);
    }
  }
  const recipient = submission.listenerId;
  if (!recipient || !await db.prepare('SELECT id FROM listener_accounts WHERE id=? AND email=?').get(recipient, submission.by)) return false;
  const key = 'episode-review/' + (submission.id || submission.at) + '/' + action;
  const id = hash(key).slice(0,32).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
  const title = action === 'submit' ? '节目已送审' : '节目审核通过，已发布';
  const body = subject + '\n\n' + (action === 'submit' ? '审核信已发给暗地，确认后会通过站内信通知你。' : '暗地已确认通过，当前送审版本已公开，无需再次确认。');
  const digest = hash(JSON.stringify([key, recipient, title, body]));
  const old = await db.prepare('SELECT request_hash FROM station_messages WHERE id=?').get(id);
  if (old) { if (old.request_hash !== digest) throw new Error('Review receipt content conflict'); return false; }
  await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(id, sender, recipient, title, body, Date.now(), 1, digest);
  await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run(id, recipient, 0);
  return true;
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
