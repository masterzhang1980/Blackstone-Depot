// Uses isolated test accounts and local SQLite; no live mail, content or database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../server/vps-server.mjs';
const origin='https://radio.example',password='isolated-deletion-test';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-delete-'));
const {handle,db}=createApplication({origin,ownerEmails:'test@example.com',listenerMailer:{enabled:false},sessionSecret:'test-only-'.repeat(5),publicRoot:path.resolve('web'),storageRoot:temp});
const request=(route,body,auth={})=>handle(new Request(origin+'/api/'+route,{
  method:body?'POST':'GET',headers:{Origin:origin,'X-Blackstone-Listener':'1','Content-Type':'application/json',...auth},
  body:body?JSON.stringify(body):undefined
}));
async function register(displayName){
 const email=displayName+'@example.com';
 const response=await request('listener/register',{email,displayName,password,consent:true});
 assert.equal(response.status,201);
 return {email,id:(await response.json()).user.id,auth:{Cookie:response.headers.get('Set-Cookie').split(';')[0]}};
}
async function post(user,data){
 const response=await request('community',data,user.auth);
 assert.ok(response.ok,await response.clone().text());return (await response.json()).id;
}
try {
 const a=await register('alice'),b=await register('bob');
 const headers={'X-Blackstone-Client':'android'};
 const login=await request('listener/login',{email:a.email,password},headers);
 headers.Authorization='Bearer '+(await login.json()).token;
 const images=['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='];
 const first=await post(a,{action:'post',images,board:'collection',title:'A',text:'删除我的帖子'});
 const second=await post(b,{action:'post',images,board:'collection',title:'B',text:'保留我的帖子'});
 await post(a,{action:'reply',parentId:second,text:'删除我的回复'});
 await post(b,{action:'reply',parentId:first,text:'另一位听众的回复'});
 await post(a,{action:'like',id:second,liked:true});
 await post(a,{action:'report',id:second,reason:'测试举报'});
 await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run('direct','admin',a.id,'personal','body',0,1,'hash');
 await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run('direct',a.id,0);
 await db.prepare('INSERT INTO listener_restrictions VALUES (?,?,?,?,?,?)').run(a.id,0,0,'',0,1);
 const avatar='abcdefghijklmnop';
 await db.prepare('UPDATE listener_accounts SET avatar=? WHERE id=?').run(avatar,a.id);
 const file='11111111-2222-3333-4444-555555555555';
 fs.writeFileSync(path.join(temp,'blobs',file),'image');
 await db.prepare('INSERT INTO objects VALUES (?,?,?,?,?)').run('avatars/'+avatar+'.png',file,'etag',5,'{}');
 const remove=(currentPassword,accountId=a.id)=>request('listener/delete',{currentPassword,accountId},headers);
 assert.equal((await remove('incorrect')).status,401);
 assert.equal((await remove(password,b.id)).status,401);
 // A failure late in the transaction must preserve content, login and the avatar.
 await db.prepare("CREATE TRIGGER fail_delete BEFORE DELETE ON listener_accounts BEGIN SELECT RAISE(ABORT,'fixture'); END").run();
 assert.equal((await remove(password)).status,503);
 assert.equal((await request('listener/session',null,a.auth)).status,200);
 assert.equal((await request('community/post?id='+first)).status,200);
 assert.ok(fs.existsSync(path.join(temp,'blobs',file)));
 assert.ok(await db.prepare('SELECT * FROM objects WHERE blob=?').get(file));
 await db.prepare('DROP TRIGGER fail_delete').run();
 assert.equal((await remove(password)).status,200);
 for(const auth of [headers,a.auth])assert.equal((await request('listener/session',null,auth)).status,401);
 assert.equal((await request('community/post?id='+first)).status,404);
 assert.equal((await request('listener/session',null,b.auth)).status,200);
 const remaining=(await (await request('community/post?id='+second)).json()).post;
 assert.equal(remaining.likes,0);assert.equal(remaining.replies.length,0);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM community_content WHERE author_id=?').get(b.id)).n,2);
 for(const [table,column] of Object.entries({listener_accounts:'id',listener_sessions:'account_id',community_content:'author_id',community_reports:'account_id',community_likes:'account_id',station_messages:'recipient',message_receipts:'account_id',listener_restrictions:'account_id'})){
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM '+table+' WHERE '+column+'=?').get(a.id)).n,0,table);
 }
 assert.equal(await db.prepare('SELECT * FROM objects WHERE blob=?').get(file),undefined);
 assert.equal(fs.existsSync(path.join(temp,'blobs',file)),false);
 console.log('PASS: confirmation identity, rollback, avatar, community, inbox, cross-device revocation and other-account isolation.');
}finally{await db.close();fs.rmSync(temp,{recursive:true,force:true});}
