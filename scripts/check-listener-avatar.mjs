// Real listener handler, private storage and SQLite; isolated fixture accounts only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { createListenerAuth } from '../server/listener-auth.mjs';
import { openStorage } from '../server/vps-storage.mjs';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-avatar-'));
const origin='https://radio.example';
let storage=openStorage(temp), auth=createListenerAuth(storage.db,origin,{enabled:false},{avatarBucket:storage.bucket}), sequence=0;
function crc(bytes){let n=0xffffffff;for(const b of bytes){n^=b;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return(n^0xffffffff)>>>0;}
function chunk(type,data){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4);data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,-4)),b.length-4);return b;}
function png(width=512,height=512,filter=0){const ih=Buffer.alloc(13);ih.writeUInt32BE(width);ih.writeUInt32BE(height,4);ih[8]=8;ih[9]=6;const pixels=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)pixels[y*(width*4+1)]=filter;return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ih),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);}
const image=png(), data=b=>'data:image/png;base64,'+b.toString('base64');
const call=(route,input,cookie='',headers={})=>auth.handle(new Request(origin+'/api/listener/'+route,{method:input===undefined?'GET':'POST',headers:{Origin:origin,'X-Blackstone-Listener':'1',...(input===undefined?{}:{'Content-Type':'application/json'}),Cookie:cookie,...headers},...(input===undefined?{}:{body:JSON.stringify(input)})}),'fixture-'+sequence++);
try{
 const reg=await call('register',{email:'avatar@example.com',password:'avatar-fixture-password',displayName:'头像测试',consent:true});assert.equal(reg.status,201);const cookie=reg.headers.get('Set-Cookie').split(';')[0];
 const other=await call('register',{email:'other@example.com',password:'avatar-fixture-password',displayName:'其他听众',consent:true});const otherCookie=other.headers.get('Set-Cookie').split(';')[0];
 assert.equal((await call('profile',{avatarImage:data(image)})).status,401);
 assert.equal((await call('profile',{avatarImage:data(image)},cookie,{Origin:'https://evil.example'})).status,403);
 for(const bad of ['data:image/svg+xml;base64,PHN2Zy8+',data(png(512,511)),data(png(512,512,5)),data(Buffer.concat([image,Buffer.from('trailing')])),data(image.subarray(0,-1))]){
  const response=await call('profile',{avatarImage:bad},cookie);assert.equal(response.status,400);assert.equal((await response.json()).error,'INVALID_AVATAR');
 }
 assert.equal((await call('profile',{avatarImage:'x'.repeat(1605000)},cookie)).status,413);
 const saved=await call('profile',{displayName:'方形头像',bio:'保存后的简介',avatarImage:data(image)},cookie);assert.equal(saved.status,200);const user=(await saved.json()).user;assert.match(user.avatar,/^[A-Za-z0-9_-]{16}$/);
 const img=await auth.handle(new Request(origin+'/api/listener/avatar/'+user.avatar),'image');assert.equal(img.status,200);assert.equal(img.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await img.arrayBuffer()),image);
 assert.equal((await call('profile',{avatar:user.avatar},otherCookie)).status,400,'cannot select another account avatar token');
 assert.equal((await call('profile',{displayName:'再次编辑'},cookie)).status,200,'custom avatar survives text-only changes');
 await storage.db.close();storage=openStorage(temp);auth=createListenerAuth(storage.db,origin,{enabled:false},{avatarBucket:storage.bucket});
 assert.equal((await(await call('session',undefined,cookie)).json()).user.avatar,user.avatar,'survives server restart');
 assert.equal((await call('avatar/'+user.avatar)).status,200);
 assert.equal((await call('profile',{avatar:'night'},cookie)).status,200);
 assert.equal((await call('avatar/'+user.avatar)).status,404,'replaced avatar is no longer exposed');
 assert.equal(await storage.bucket.head('avatars/'+user.avatar+'.png'),null,'replacement removes the previous avatar object');
 assert.equal((await call('avatar/'+'x'.repeat(16))).status,404);
 console.log('PASS: square PNG validation, size limits, auth/origin checks, account isolation, image delivery, profile persistence/restart and preset replacement.');
}finally{await storage.db.close();fs.rmSync(temp,{recursive:true,force:true});}
