import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {createApplication} from '../server/vps-server.mjs';
import {readState, CHANNELS} from '../server/content.js';
import {cleanupEpisodes} from '../server/episode-cleanup.mjs';

const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-episode-management-'));
const origin='https://radio.example',password='isolated-management-password',owner='owner@example.invalid';
const app=createApplication({publicRoot:path.join(root,'web'),storageRoot:temp,origin,ownerEmails:owner,sessionSecret:'isolated-management-secret-'.repeat(4),listenerMailer:{enabled:false}});
let sequence=0,admin,browser;
const call=(route,body,cookie='',extra={})=>app.handle(new Request(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Blackstone-Admin':'1','X-Blackstone-Listener':'1',Cookie:cookie,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})}),'management-'+(++sequence));
const check=async(p,status=200)=>{const r=await p,v=await r.json();assert.equal(r.status,status,JSON.stringify(v));return v;};
const cookieOf=r=>r.headers.get('set-cookie').split(';')[0];
const register=async email=>{const r=await call('/api/listener/register',{email,password,consent:true});assert.equal(r.status,201);return {...(await r.json()).user,cookie:cookieOf(r)};};
const cms=()=>check(call('/api/admin/content',undefined,admin));
const write=async(action,id,cookie=admin,data,extra={})=>{const current=await cms();return check(call('/api/admin/content',{kind:'episodes',action,id,revision:current.revision,...(data?{data}:{}),...extra},cookie));};
try{
 const invitation=new URL(await app.auth.issueInvite(owner)).hash.slice(7);await check(call('/api/auth/activate',{token:invitation,password}));
 const login=await call('/api/auth/login',{email:owner,password});assert.equal(login.status,200);admin=cookieOf(login);
 const reviewer=await register('reviewer@example.invalid'),host=await register('host@example.invalid'),other=await register(owner);
 for(const user of [reviewer,other])await app.db.prepare('UPDATE listener_accounts SET display_name=? WHERE id=?').run('暗地',user.id);
 app.env.EPISODE_REVIEWER_LISTENER_ID=reviewer.id;
 let state=await cms();
 await check(call('/api/admin/content',{kind:'users',action:'save',revision:state.revision,data:{email:host.email,listenerId:host.id,role:'channel_host',status:'active',channels:['jazz'],boards:[]}},admin));
 const session=await check(call('/api/admin/session',undefined,reviewer.cookie));assert.equal(session.role,'episode_manager');assert.deepEqual(session.permissions,['episodes']);assert.equal(session.canDeleteEpisodes,true);assert.equal(session.owner,false);
 assert.equal((await check(call('/api/listener/publishing',undefined,reviewer.cookie))).canManageEpisodes,true);
 await check(call('/api/admin/session',undefined,other.cookie),403);
 await check(call('/api/admin/community?entity=listeners',undefined,reviewer.cookie),403);
 state=await cms();await check(call('/api/admin/content',{kind:'users',action:'save',revision:state.revision,data:{email:'intruder@example.invalid',role:'episode_manager',status:'active'}},admin),403);
 const audio='uploads/'+randomUUID()+'.mp3',cover='uploads/'+randomUUID()+'.png';
 await app.env.RADIO_AUDIO.put(audio,Buffer.from('ID3-real-isolated-audio'),{customMetadata:{kind:'audio',uploadedBy:host.email}});
 await app.env.RADIO_AUDIO.put(cover,Buffer.from([137,80,78,71,13,10,26,10]),{customMetadata:{kind:'image',uploadedBy:host.email}});
 const draft={channel:'blackstone',number:'001',title:'保留的精选',description:'Published programme',audioKey:audio,coverKey:cover,rightsConfirmed:true,rssEnabled:false};
 state=await write('save',undefined,admin,draft);const selectId=state.savedId;await write('publish',selectId);
 await write('save',selectId,admin,{...draft,title:'丢弃的未发布修改'});
 state=await write('save',undefined,admin,{...draft,number:'002',title:'精选纯草稿'});
 state=await write('save',undefined,host.cookie,{...draft,channel:'jazz',title:'删除的待审稿'});const pendingId=state.savedId;
 state=await write('submit',pendingId,host.cookie);const message=state.episodes.find(row=>row.id===pendingId).submission.id;
 state=await write('save',undefined,admin,{...draft,channel:'retro',title:'删除的其他频道节目'});const retroId=state.savedId;await write('publish',retroId);
 const before=await readState(app.env),untouched=JSON.stringify({users:before.data.users,products:before.data.products}),published=JSON.stringify(before.data.episodes.find(row=>row.id===selectId).published);
 await assert.rejects(()=>cleanupEpisodes(app,'stale'),/changed after preflight/);
 const receiptKey='cms/history/v1.28-test-receipt.json',originalPut=app.env.RADIO_AUDIO.put;
 app.env.RADIO_AUDIO.put=async(key,...args)=>{if(key===receiptKey)throw Error('Receipt storage failed');return originalPut(key,...args);};
 await assert.rejects(()=>cleanupEpisodes(app,before.etag,{receiptKey}),/Receipt storage failed/);
 app.env.RADIO_AUDIO.put=originalPut;assert.equal((await readState(app.env)).etag,before.etag);assert.equal(await app.env.RADIO_AUDIO.get(receiptKey),null);
 const result=await cleanupEpisodes(app,before.etag,{receiptKey});assert.equal(result.removed.length,3);assert.deepEqual(result.kept,[selectId]);
 assert.deepEqual(await(await app.env.RADIO_AUDIO.get(receiptKey)).json(),result);
 const backup=await(await app.env.RADIO_AUDIO.get(result.backupKey)).json();assert.deepEqual(backup,before.data);
 state=await cms();assert.equal(state.episodes.length,1);assert.equal(state.episodes[0].draft.title,draft.title);assert.equal(JSON.stringify(state.episodes[0].published),published);assert.equal(JSON.stringify({users:state.users,products:state.products}),untouched);
 assert.deepEqual((await check(call('/api/content'))).managedChannels,CHANNELS);
 await check(call('/api/inbox/confirm-episode',{id:message},reviewer.cookie),409);
 assert.equal((await check(call('/api/inbox',undefined,reviewer.cookie))).messages.find(row=>row.id===message).episodeReview,undefined);
 await assert.rejects(()=>cleanupEpisodes(app,before.etag),/changed after preflight/);
 state=await write('save',undefined,host.cookie,{...draft,channel:'jazz',title:'主持重新上传 001'});const replacement=state.savedId;
 await check(call('/api/admin/content',{kind:'episodes',action:'delete',id:replacement,revision:state.revision,confirmTitle:'主持重新上传 001'},host.cookie),403);
 await check(call('/api/admin/content',{kind:'episodes',action:'delete',id:replacement,revision:state.revision,confirmTitle:'wrong'},reviewer.cookie),400);
 await check(call('/api/admin/content',{kind:'episodes',action:'delete',id:replacement,revision:state.revision,confirmTitle:'主持重新上传 001'},reviewer.cookie,{Origin:'https://elsewhere.invalid'}),403);
 await write('save',replacement,reviewer.cookie,{...draft,channel:'jazz',title:'暗地编辑现有节目'});
 state=await write('publish',replacement,reviewer.cookie);assert.equal((await check(call('/api/content'))).episodes.find(row=>row.id===replacement).title,'暗地编辑现有节目');
 const deletes=await Promise.all([call('/api/admin/content',{kind:'episodes',action:'delete',id:replacement,revision:state.revision,confirmTitle:'暗地编辑现有节目'},reviewer.cookie),call('/api/admin/content',{kind:'episodes',action:'delete',id:replacement,revision:state.revision,confirmTitle:'暗地编辑现有节目'},reviewer.cookie)]);assert.deepEqual(deletes.map(r=>r.status).sort(),[200,409]);
 assert(!(await check(call('/api/content'))).episodes.some(row=>row.id===replacement));assert(await app.env.RADIO_AUDIO.head(audio));
 console.log('PASS cleanup: preserve published Select exactly, clear all drafts and non-Select, private pre-delete backup, release 001, stale review invalidation, preserve users/products/media; manager ID-only, title/CSRF/scope/conflict guards');

 if(process.env.BLACKSTONE_MANAGEMENT_UI==='1'){
  const {chromium}=createRequire(import.meta.url)(process.env.BLACKSTONE_PLAYWRIGHT_MODULE||'playwright');
  browser=await chromium.launch({headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  for(const width of [320,390,1440]){
   console.log('CHECK browser '+width+'px');
   const context=await browser.newContext({viewport:{width,height:1100},serviceWorkers:'block'}),errors=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    const headers=await req.allHeaders(),payload=req.postDataBuffer();if(payload)headers['content-length']=String(payload.length);
    const response=await app.handle(new Request(req.url(),{method:req.method(),headers,...(['GET','HEAD'].includes(req.method())?{}:{body:payload||'{}'})}),'management-ui-'+(++sequence));
    let body=Buffer.from(await response.arrayBuffer());if(url.pathname==='/')body=Buffer.from(body.toString().replace('<head>','<head><meta name="blackstone-playback" content="protected">'));
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body});
   });
   await context.addCookies([{name:reviewer.cookie.split('=')[0],value:reviewer.cookie.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
   await context.addInitScript(user=>{localStorage.setItem('blackstone-v2-user',JSON.stringify(user));if(!localStorage.getItem('blackstone-v2-draft-cleanup-v1.28'))localStorage.setItem('blackstone-v2-drafts',JSON.stringify([{id:'old',creator:user.id,title:'旧本机草稿',description:'legacy',channel:'jazz'}]));localStorage.setItem('blackstone-v2-radio-language','"zh"');},reviewer);
   const page=await context.newPage();page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/#radio?channel=jazz',{waitUntil:'domcontentloaded'});
   try{await page.locator('.station-period:visible').filter({hasText:'暂无节目'}).first().waitFor();}catch(error){console.error({width,errors,body:await page.locator('body').innerText()});throw error;}
   assert.equal(await page.locator('.episode-popover a[href*="channel=jazz"]').count(),0);
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-drafts'))),[]);
   assert.equal((await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-drafts-before-v1.28'))))[0].title,'旧本机草稿');
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Radio layout overflow');
   if(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT){fs.mkdirSync(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT,{recursive:true});await page.screenshot({path:path.join(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT,'empty-channel-'+width+'.png'),fullPage:true});}
   await page.goto(origin+'/#account',{waitUntil:'domcontentloaded'});await page.getByRole('link',{name:'管理电台节目 ↗'}).click();await page.locator('[data-delete-episode="'+selectId+'"]').waitFor();
   await page.locator('[data-edit="'+selectId+'"]').click();await page.locator('#editor[open]').waitFor();assert.equal(await page.locator('[name=title]').inputValue(),draft.title);await page.locator('#close-editor').click();
   await page.locator('[data-delete-episode="'+selectId+'"]').click();assert.equal(await page.locator('#confirm-go').isDisabled(),true);await page.locator('#delete-title').fill('wrong');assert.equal(await page.locator('#confirm-go').isDisabled(),true);await page.locator('#delete-title').fill(draft.title);assert.equal(await page.locator('#confirm-go').isEnabled(),true);await page.locator('#confirm-cancel').click();
   // Delete only a fresh synthetic programme, never the preserved Select fixture.
   const created=await write('save',undefined,admin,{...draft,channel:'jazz',title:'浏览器可删除 '+width});
   await page.reload();await page.locator('[data-delete-episode="'+created.savedId+'"]').click();await page.locator('#delete-title').fill('浏览器可删除 '+width);await page.locator('#confirm-go').click();await page.getByText('节目已删除，期号已释放。',{exact:true}).waitFor();assert.equal(await page.locator('[data-edit="'+created.savedId+'"]').count(),0);
   await page.goto(origin+'/admin/?new=episode&channel=jazz',{waitUntil:'domcontentloaded'});assert.equal(await page.locator('[name=number]').inputValue(),'001');assert.deepEqual(errors,[]);
   if(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT){fs.mkdirSync(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT,{recursive:true});await page.screenshot({path:path.join(process.env.BLACKSTONE_MANAGEMENT_UI_OUTPUT,'management-'+width+'.png'),fullPage:true});}
   await context.close();console.log('PASS browser '+width+'px: no sample/local draft, account management link, edit existing, title-confirm delete/cancel, 001 reused');
  }
 }
 state=await cms();await write('delete',selectId,reviewer.cookie,undefined,{confirmTitle:draft.title});
 const homepage=await call('/'),playCookie=cookieOf(homepage);
 const revoked=await app.handle(new Request(origin+'/api/radio/blackstone-001',{headers:{Cookie:playCookie,'Sec-Fetch-Site':'same-origin','Sec-Fetch-Dest':'audio'}}));assert.equal(revoked.status,404);
 await app.db.prepare('INSERT INTO listener_restrictions(account_id,banned_until,muted_until,reason,updated_at,revision) VALUES (?,?,?,?,?,?)').run(reviewer.id,Date.now()+60000,0,'isolated test',Date.now(),1);
 await check(call('/api/admin/session',undefined,reviewer.cookie),403);console.log('PASS removal of last Select cannot revive legacy audio; reviewer ban immediately revokes management');
}finally{await browser?.close();await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}
