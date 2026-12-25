import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';
import { routePendingEpisodeReviews } from '../server/episode-reviews.mjs';

const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-inbox-review-'));
const origin='https://radio.example',password='isolated-review-password',owner='owner@example.invalid';
const app=createApplication({publicRoot:path.join(root,'web'),storageRoot:temp,origin,ownerEmails:owner,sessionSecret:'isolated-review-secret-'.repeat(4),listenerMailer:{enabled:false}});
let ip=0,browser,admin;
const call=(route,body,cookie='',extra={})=>app.handle(new Request(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Blackstone-Admin':'1','X-Blackstone-Listener':'1',Cookie:cookie,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),'review-'+(++ip));
const check=async(p,status=200)=>{const r=await p,v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;};
const cookieOf=r=>r.headers.get('set-cookie').split(';')[0];
const register=async email=>{const r=await call('/api/listener/register',{email,password,consent:true});assert.equal(r.status,201);return {...(await r.json()).user,cookie:cookieOf(r)};};
const cms=()=>check(call('/api/admin/content',undefined,admin));
async function write(action,id,user,data,extra={}){const state=await cms();return check(call('/api/admin/content',{kind:'episodes',action,id,revision:state.revision,...(data?{data}:{}),...extra},user));}
const inbox=user=>check(call('/api/inbox',undefined,user.cookie));
try {
 const invite=new URL(await app.auth.issueInvite(owner)).hash.slice(7);await check(call('/api/auth/activate',{token:invite,password}));
 const login=await call('/api/auth/login',{email:owner,password});assert.equal(login.status,200);admin=cookieOf(login);
 const reviewer=await register(owner),host=await register('host@example.invalid'),other=await register('other@example.invalid');
 const initialOther=(await inbox(other)).messages;
 await app.db.prepare('UPDATE listener_accounts SET display_name=? WHERE id=?').run('暗地',reviewer.id);
 await app.db.prepare('UPDATE listener_accounts SET display_name=? WHERE id=?').run('暗地',other.id);
 app.env.EPISODE_REVIEWER_LISTENER_ID=reviewer.id;
 let state=await cms();await check(call('/api/admin/content',{kind:'users',action:'save',revision:state.revision,data:{email:host.email,listenerId:host.id,role:'channel_host',status:'active',channels:['jazz'],boards:[]}},admin));
 const audio='uploads/'+randomUUID()+'.mp3',cover='uploads/'+randomUUID()+'.png';
 await app.env.RADIO_AUDIO.put(audio,Buffer.from('ID3-isolated-test-audio'),{customMetadata:{kind:'audio',uploadedBy:host.email}});
 await app.env.RADIO_AUDIO.put(cover,Buffer.from([137,80,78,71,13,10,26,10]),{customMetadata:{kind:'image',uploadedBy:host.email}});
 const draft={channel:'jazz',number:'001',title:'<测试> 新一期',description:'Review the submitted version only.',audioKey:audio,coverKey:cover,rightsConfirmed:true,rssEnabled:false};
 state=await write('save',undefined,host.cookie,draft);const episode=state.savedId;
 state=await write('submit',episode,host.cookie);let message=state.episodes[0].submission.id;
 assert.equal((await inbox(reviewer)).messages.find(m=>m.id===message).episodeReview.status,'pending');
 assert.deepEqual((await inbox(other)).messages,initialOther);assert.equal((await inbox(host)).messages[0].title,'节目已送审');
 assert.equal((await check(call('/api/content'))).episodes.length,0);
 await check(call('/api/inbox/confirm-episode',{id:message}),401);
 await check(call('/api/inbox/confirm-episode',{id:message},other.cookie),403);
 await check(call('/api/inbox/confirm-episode',{id:message},host.cookie),403);
 await check(call('/api/inbox/confirm-episode',{id:message},reviewer.cookie,{Origin:'https://elsewhere.invalid'}),403);
 await check(call('/api/inbox/confirm-episode',{id:message},reviewer.cookie,{'Sec-Fetch-Site':'cross-site'}),403);
 await check(call('/api/admin/content',{kind:'episodes',action:'publish',id:episode,revision:state.revision},admin),409);
 await check(call('/api/admin/content',{kind:'episodes',action:'approve',id:episode,revision:state.revision,submissionId:message},admin),403);
 const reviewerSession=await check(call('/api/admin/session',undefined,reviewer.cookie));
 assert.equal(reviewerSession.role,'episode_manager');assert.deepEqual(reviewerSession.permissions,['episodes','station_broadcast']);
 // Editing invalidates the old request; its confirm button must disappear.
 await write('save',episode,host.cookie,{...draft,title:'Revised title'});
 assert(!((await inbox(reviewer)).messages.find(m=>m.id===message).episodeReview));
 await check(call('/api/inbox/confirm-episode',{id:message},reviewer.cookie),409);
 state=await write('submit',episode,host.cookie);message=state.episodes[0].submission.id;
 // A receipt failure must roll back publication and leave the request actionable.
 const originalPrepare=app.db.prepare;let inject=true;
 app.db.prepare=sql=>{if(inject&&sql==='INSERT INTO message_receipts VALUES (?,?,?)'){inject=false;throw new Error('Injected receipt failure');}return originalPrepare(sql);};
 await check(call('/api/inbox/confirm-episode',{id:message},reviewer.cookie),503);app.db.prepare=originalPrepare;
 assert.equal((await check(call('/api/content'))).episodes.length,0);
 assert.equal((await inbox(reviewer)).messages.find(m=>m.id===message).episodeReview.status,'pending');
 const attempts=await Promise.all([call('/api/inbox/confirm-episode',{id:message},reviewer.cookie),call('/api/inbox/confirm-episode',{id:message},reviewer.cookie)]);
 assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
 assert.equal((await check(call('/api/content'))).episodes[0].title,'Revised title');
 assert.equal((await inbox(reviewer)).messages.find(m=>m.id===message).episodeReview.status,'confirmed');
 assert.equal((await inbox(host)).messages.filter(m=>m.title==='节目审核通过，已发布').length,1);
 assert.deepEqual((await inbox(other)).messages,initialOther);
 console.log('PASS: named reviewer ID, episode-only management, private delivery, one confirmation publishes, impersonation/CSRF/stale/replay denial, concurrent approval and atomic notification rollback');
 // An old v1.26 submission is routed exactly once, without publishing it.
 state=await write('save',undefined,host.cookie,{...draft,number:'002',title:'Legacy pending'});const legacy=state.savedId;
 const object=await app.env.RADIO_AUDIO.get('cms/state.json'),manifest=await object.json();manifest.episodes.find(r=>r.id===legacy).submission={at:new Date().toISOString(),by:host.email};
 await app.env.RADIO_AUDIO.put('cms/state.json',JSON.stringify(manifest),{onlyIf:{etagMatches:object.etag}});
 assert.equal((await routePendingEpisodeReviews(app)).routed,1);assert.equal((await routePendingEpisodeReviews(app)).routed,0);
 assert.equal((await check(call('/api/content'))).episodes.length,1);
 state=await cms();message=state.episodes.find(r=>r.id===legacy).submission.id;
 assert.equal((await inbox(reviewer)).messages.find(m=>m.id===message).episodeReview.status,'pending');
 console.log('PASS: idempotent routing of the existing first pending episode, without publication');
 if(process.env.BLACKSTONE_REVIEW_UI==='1'){
  const {chromium}=createRequire(import.meta.url)(process.env.BLACKSTONE_PLAYWRIGHT_MODULE||'playwright');
  browser=await chromium.launch({headless:true,timeout:30000,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  for(const width of [320,390,1440]){
   const next=await write('save',undefined,host.cookie,{...draft,number:String(width).padStart(3,'0'),title:'确认按钮 '+width});
   state=await write('submit',next.savedId,host.cookie);const id=state.episodes.find(r=>r.id===next.savedId).submission.id;
   const context=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'}),errors=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    const headers=await req.allHeaders(),payload=req.postDataBuffer();if(payload)headers['content-length']=String(payload.length);
    const response=await app.handle(new Request(req.url(),{method:req.method(),headers,...(['GET','HEAD'].includes(req.method())?{}:{body:payload||'{}'})}),'review-ui-'+(++ip));
    let body=Buffer.from(await response.arrayBuffer());if(url.pathname==='/')body=Buffer.from(body.toString().replace('<head>','<head><meta name="blackstone-playback" content="protected">'));
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body});
   });
   await context.addCookies([{name:reviewer.cookie.split('=')[0],value:reviewer.cookie.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
   await context.addInitScript(user=>localStorage.setItem('blackstone-v2-user',JSON.stringify(user)),reviewer);
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   let confirms=0;page.on('dialog',async dialog=>{confirms++;await dialog.dismiss();});
   await page.goto(origin+'/#messages',{waitUntil:'domcontentloaded'});
   await page.locator('[data-action="message-open"][data-id="'+id+'"]').click();
   const button=page.getByRole('button',{name:'确认发布',exact:true});await button.waitFor();
   assert.equal(await page.locator('.message-detail [data-action="episode-confirm"]').count(),1);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   const directory=process.env.BLACKSTONE_REVIEW_UI_OUTPUT;if(directory){fs.mkdirSync(directory,{recursive:true});await page.screenshot({path:path.join(directory,'inbox-confirm-'+width+'.png'),fullPage:true});}
   await button.click();await page.getByText('已确认，节目已发布。',{exact:true}).first().waitFor();
   assert.equal(confirms,0);assert.equal(await page.locator('[data-action="episode-confirm"]').count(),0);
   assert((await check(call('/api/content'))).episodes.some(r=>r.id===next.savedId));
   assert.deepEqual(errors,[]);await page.reload();await page.locator('[data-action="message-open"][data-id="'+id+'"]').click();
   assert.equal(await page.locator('[data-action="episode-confirm"]').count(),0);
   await context.close();console.log('PASS browser '+width+'px: reviewer inbox → one confirm button → public episode, no second confirmation, refresh preserves result');
  }
 }
}finally{await browser?.close();await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}
