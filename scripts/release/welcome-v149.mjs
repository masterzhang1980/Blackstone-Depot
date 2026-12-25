import {createHash, randomUUID} from 'node:crypto';
import {welcomeLetters, welcomeSender} from '../../server/welcome-letters.mjs';

// One atomic, auditable snapshot. No date cut-off: the new registration path
// commits all five private letters with the account under the same DB guard.
export async function backfill(db, publicRoot) {
  const letters = welcomeLetters(publicRoot).slice(1,3);
  if (letters[0]?.title !== '近期更新｜黑石电台 v1.49' || letters[1]?.title !== '如何成为独立电台主持人') throw Error('Unexpected release');
  const ids = ['2288f9c4-1722-472d-9f88-12881d381402','2288f9c4-1722-472d-9f88-12881d381403'];
  const actor = 'release:v1.49:welcome-02-03';
  return db.transaction(async () => {
    const prior = await db.prepare('SELECT id,recipient_count,request_hash FROM station_messages WHERE id IN (?,?) ORDER BY id').all(...ids);
    const hashes = letters.map(({title,body})=>createHash('sha256').update(JSON.stringify([actor,'all',title,body])).digest('hex'));
    if (prior.length) {
      if (prior.length!==2 || prior.some((row,i)=>row.id!==ids[i] || row.request_hash!==hashes[i])) throw Error('Conflicting previous send');
      return {counts:prior.map(row=>Number(row.recipient_count)),duplicate:true};
    }
    const now=Date.now(), counts=[];
    for (const [i,{title,body}] of letters.entries()) {
      const id=ids[i];
      await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(id,'station:blackstone','all',title,body,now-i,0,hashes[i]);
      const recipients=await db.prepare(`SELECT a.id FROM listener_accounts a WHERE NOT EXISTS (
        SELECT 1 FROM message_receipts r JOIN station_messages m ON m.id=r.message_id
        WHERE r.account_id=a.id AND (m.sender=? OR (m.sender='station:blackstone' AND m.title=?))
      )`).all(welcomeSender,title);
      for(let offset=0;offset<recipients.length;offset+=250){
        const chunk=recipients.slice(offset,offset+250);
        await db.prepare('INSERT INTO message_receipts(message_id,account_id,read_at) VALUES '+chunk.map(()=>'(?,?,0)').join(','))
          .run(...chunk.flatMap(row=>[id,row.id]));
      }
      const count=Number((await db.prepare('SELECT COUNT(*) AS n FROM message_receipts WHERE message_id=?').get(id)).n);
      await db.prepare('UPDATE station_messages SET recipient_count=? WHERE id=?').run(count,id);
      await db.prepare('INSERT INTO moderation_audit VALUES (?,?,?,?,?,?,?)').run(randomUUID(),now,actor,'send-message',id,'',JSON.stringify({recipient:'pre-welcome',count,title}));
      counts.push(count);
    }
    return {counts,duplicate:false};
  });
}
