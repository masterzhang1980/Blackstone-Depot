import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {deliverWelcome,welcomeLetters} from '../server/welcome-letters.mjs';
import {backfill} from './release/welcome-v149.mjs';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
const base=mkdtempSync(path.join(tmpdir(),'radio-v149-'));
writeFileSync(path.join(base,'app-release.json'),JSON.stringify({schemaVersion:1,version:'v1.49',android:{available:true,buildType:'release'},notes:{zh:['更新说明']}}));
const db=openDatabase(':memory:');
const add=id=>db.prepare('INSERT INTO listener_accounts VALUES (?,?,?,?,?,?,?,?,?)').run(id,id+'@example.invalid',id,'x','y','','stone',123,'v');
const signup=id=>db.transaction(async()=>{await add(id);await deliverWelcome(db,{id,created_at:Date.now()},welcomeLetters(base))});
const inbox=async id=>(await db.prepare('SELECT title,read_at FROM message_receipts r JOIN station_messages m ON r.message_id=m.id WHERE account_id=? ORDER BY created_at DESC').all(id)).map(m=>[m.title,m.read_at]);
try {
  await add('old');await add('partial');await signup('new');
  const all=await inbox('new');assert.equal(all.length,5);
  await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run('prior','station:blackstone','all',all[2][0],'earlier',42,1,'x');
  await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run('prior','partial',99);
  const prepare=db.prepare.bind(db);let n=0;
  db.prepare=sql=>{if(sql.startsWith('INSERT INTO moderation_audit')&&++n===2)throw Error('interrupted');return prepare(sql)};
  await assert.rejects(backfill(db,base),/interrupted/);db.prepare=prepare;assert.deepEqual(await inbox('old'),[]);
  assert.deepEqual(await backfill(db,base),{counts:[2,1],duplicate:false});
  assert.deepEqual(await inbox('old'),all.slice(1,3));assert.deepEqual(await inbox('new'),all);
  assert.deepEqual(await inbox('partial'),[all[1],[all[2][0],99]]);
  await signup('later');assert.equal((await backfill(db,base)).duplicate,true);
  assert.deepEqual(await inbox('later'),all);assert.deepEqual(await inbox('old'),all.slice(1,3));
  console.log('PASS: new 5 / old 02+03 / partial skip / rollback / retry / read state');
} finally {await db.close();rmSync(base,{recursive:true,force:true})}
