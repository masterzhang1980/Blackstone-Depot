import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {createApplication} from '../server/vps-server.mjs';

const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-channel-upload-'));
const origin='https://radio.example',password='isolated-upload-password',owner='owner@example.invalid';
const app=createApplication({publicRoot:path.join(root,'web'),storageRoot:temp,origin,ownerEmails:owner,sessionSecret:'isolated-upload-secret-'.repeat(4),listenerMailer:{enabled:false}});
let ip=0,browser,admin,host,grantId;
const call=(route,body,cookie='')=>app.handle(new Request(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Blackstone-Admin':'1','X-Blackstone-Listener':'1',Cookie:cookie},...(body===undefined?{}:{body:JSON.stringify(body)})}),'upload-check-'+(++ip));
const check=async(p,status=200)=>{const response=await p,data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data;};
const cookieOf=r=>r.headers.get('set-cookie').split(';')[0];
const register=async email=>{const r=await call('/api/listener/register',{email,password,consent:true});assert.equal(r.status,201);return {...(await r.json()).user,cookie:cookieOf(r)};};
async function grant(fields){
 const cms=await check(call('/api/admin/content',undefined,admin));
 const result=await check(call('/api/admin/content',{kind:'users',action:'save',id:grantId,revision:cms.revision,data:{email:host.email,listenerId:host.id,role:'channel_host',status:'active',channels:['jazz'],boards:[],...fields}},admin));
 grantId=result.savedId;
}
try{
 const invite=new URL(await app.auth.issueInvite(owner)).hash.slice(7);
 await check(call('/api/auth/activate',{token:invite,password}));
 const login=await call('/api/auth/login',{email:owner,password});assert.equal(login.status,200);admin=cookieOf(login);
 host=await register('host@example.invalid');
 const ordinary=await register('listener@example.invalid'),sameOwnerEmail=await register(owner);
 await check(call('/api/listener/publishing',undefined),401);
 assert.deepEqual(await check(call('/api/listener/publishing',undefined,ordinary.cookie)),{canUpload:false,channels:[],applicationPending:false});
 await check(call('/api/admin/session',undefined,sameOwnerEmail.cookie),403);
 app.env.EPISODE_REVIEWER_LISTENER_ID=sameOwnerEmail.id;
 await grant();
 const permission=await check(call('/api/listener/publishing',undefined,host.cookie));assert.deepEqual(permission,{canUpload:true,channels:['jazz'],applicationPending:false});
 const session=await check(call('/api/admin/session',undefined,host.cookie));assert.equal(session.memberSession,true);assert.equal(session.canPublishEpisodes,false);
 assert.deepEqual(session.channels,['jazz']);
 assert.equal((await app.handle(new Request(origin+'/admin/?new=episode&channel=jazz',{headers:{Cookie:host.cookie}}))).status,200);

 const audioFile=path.resolve(root,'../爵士频道-分期试听/爵士第一期/爵士第一期-纯音乐试听.mp3');
 const size=fs.statSync(audioFile).size;assert(size>70_000_000&&size<90*1024*1024);
 const hash=createHash('sha256');for await(const chunk of fs.createReadStream(audioFile))hash.update(chunk);
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 const uploaded=await new Promise((resolve,reject)=>{
  const request=http.request({hostname:'127.0.0.1',port:app.server.address().port,path:'/api/admin/upload?kind=audio',method:'POST',headers:{Host:'radio.example',Origin:origin,Cookie:host.cookie,'X-Blackstone-Admin':'1','Content-Type':'application/octet-stream','Content-Length':size}},response=>{
   const chunks=[];response.on('data',c=>chunks.push(c));response.on('end',()=>{try{const data=JSON.parse(Buffer.concat(chunks));assert.equal(response.statusCode,201,JSON.stringify(data));resolve(data);}catch(error){reject(error);}});
  });request.on('error',reject);fs.createReadStream(audioFile).pipe(request);
 });
 const stored=await app.env.RADIO_AUDIO.head(uploaded.key);assert.equal(stored.size,size);assert.equal(stored.etag,hash.digest('hex'));
 console.log('PASS real HTTP upload: '+size+' bytes; stored SHA-256 matches the jazz episode');
 let cms=await check(call('/api/admin/content',undefined,host.cookie));
 const data={channel:'jazz',number:'001',title:'隔离上传验证',description:'Real streamed audio, unpublished',audioKey:uploaded.key,coverKey:'',rightsConfirmed:true,rssEnabled:false};
 await check(call('/api/admin/content',{kind:'episodes',action:'save',revision:cms.revision,data:{...data,channel:'retro'}},host.cookie),403);
 cms=await check(call('/api/admin/content',{kind:'episodes',action:'save',revision:cms.revision,data},host.cookie));
 await check(call('/api/admin/content',{kind:'episodes',action:'publish',revision:cms.revision,id:cms.savedId},host.cookie),403);
 assert.equal((await check(call('/api/content'))).episodes.length,0);
 const forged=await app.handle(new Request(origin+'/api/admin/content',{method:'POST',headers:{Origin:'https://elsewhere.invalid',Cookie:host.cookie,'X-Blackstone-Admin':'1','Content-Type':'application/json'},body:'{}'}));assert.equal(forged.status,403);

 if(process.env.BLACKSTONE_UPLOAD_UI==='1'){
  const {chromium}=createRequire(import.meta.url)(process.env.BLACKSTONE_PLAYWRIGHT_MODULE||'playwright');
  browser=await chromium.launch({headless:true,timeout:30000,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  for(const width of [320,390,1440]){
   const context=await browser.newContext({viewport:{width,height:1100},serviceWorkers:'block'}),errors=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    const headers=await req.allHeaders(),payload=req.postDataBuffer();
    if(payload)headers['content-length']=String(payload.length);
    const response=await app.handle(new Request(req.url(),{method:req.method(),headers,...(['GET','HEAD'].includes(req.method())?{}:{body:payload||'{}'})}),'browser-'+(++ip));
    let body=Buffer.from(await response.arrayBuffer());if(url.pathname==='/')body=Buffer.from(body.toString().replace('<head>','<head><meta name="blackstone-playback" content="protected">'));
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body});
   });
   await context.addCookies([{name:host.cookie.split('=')[0],value:host.cookie.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
   await context.addInitScript(user=>localStorage.setItem('blackstone-v2-user',JSON.stringify(user)),host);
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/#publish',{waitUntil:'domcontentloaded'});
   const link=page.locator('a[href="/admin/?new=episode&channel=jazz"]');await link.waitFor();
   assert.equal(await page.locator('#upload-form').count(),0,'The local-only upload form is not shown in production');
   await link.click();await page.locator('#editor[open]').waitFor();
   assert.equal(await page.locator('[name=channel]').inputValue(),'jazz');
   assert.deepEqual(await page.locator('[name=channel] option').evaluateAll(options=>options.map(o=>o.value)),['jazz']);
   await page.locator('[name=title]').fill('浏览器上传 '+width);await page.locator('[name=description]').fill('服务器草稿和审核验证');
   await page.locator('[data-upload=audio]').setInputFiles({name:'jazz-test.mp3',mimeType:'audio/mpeg',buffer:Buffer.concat([Buffer.from('ID3'),Buffer.alloc(8192)])});
   await page.waitForFunction(()=>!document.querySelector('[data-status=audio]').textContent.startsWith('正在上传'));
   assert.match(await page.locator('[data-status=audio]').innerText(),/^已上传：/);
   await page.locator('[data-upload=image]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE9sAAAAASUVORK5CYII=','base64')});
   await page.waitForFunction(()=>!document.querySelector('[data-status=image]').textContent.startsWith('正在上传'));
   assert.match(await page.locator('[data-status=image]').innerText(),/^已上传：/);
   await page.locator('[name=rightsConfirmed]').check();await page.locator('#save-button').click();
   await page.waitForFunction(()=>!document.querySelector('#editor').open);
   const current=await check(call('/api/admin/content',undefined,host.cookie));const episode=current.episodes.find(row=>row.draft.title==='浏览器上传 '+width);assert(episode?.draft.audioKey);
   await page.locator('[data-submit="'+episode.id+'"]').click();
   await page.getByText('节目已送审，审核结果将通过站内信通知。',{exact:true}).waitFor();
   const submitted=await check(call('/api/admin/content',undefined,host.cookie));assert(submitted.episodes.find(row=>row.id===episode.id).submission);
   assert.equal((await check(call('/api/content'))).episodes.length,0);assert.deepEqual(errors,[]);
   const directory=process.env.BLACKSTONE_UPLOAD_UI_OUTPUT;if(directory){fs.mkdirSync(directory,{recursive:true});await page.screenshot({path:path.join(directory,'upload-'+width+'.png'),fullPage:true});}
   await context.close();console.log('PASS browser '+width+'px: member login → channel upload → server draft → submit, no publication');
  }
 }
 await grant({status:'suspended'});await check(call('/api/admin/session',undefined,host.cookie),403);
 await grant({status:'active'});await check(call('/api/admin/session',undefined,host.cookie));
 await app.db.prepare('INSERT INTO listener_restrictions(account_id,banned_until,muted_until,reason,updated_at,revision) VALUES (?,?,?,?,?,?)').run(host.id,Date.now()+60000,0,'isolated test',Date.now(),1);
 await check(call('/api/admin/session',undefined,host.cookie),403);
 console.log('PASS explicit account binding, existing independent login, scope, CSRF, review protection, revocation and ban');
}finally{
 await browser?.close();if(app.server.listening)await new Promise(resolve=>app.server.close(resolve));await app.db.close();fs.rmSync(temp,{recursive:true,force:true});
}
