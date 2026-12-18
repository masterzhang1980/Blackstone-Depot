import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createApplication} from '../server/vps-server.mjs';

const root=path.resolve(import.meta.dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-publish-check-'));
const origin='https://radio.example',app=createApplication({publicRoot:path.join(root,'.pages-dist'),storageRoot:temp,origin,ownerEmails:'owner@example.invalid',sessionSecret:'isolated-publish-check-'.repeat(4),listenerMailer:{enabled:false}});
const {chromium}=createRequire(import.meta.url)(process.env.BLACKSTONE_PLAYWRIGHT_MODULE || 'playwright');
const output=process.env.BLACKSTONE_PUBLISH_UI_OUTPUT;
let browser,requestId=0;
try{
 const registration=await app.handle(new Request(origin+'/api/listener/register',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Blackstone-Listener':'1'},body:JSON.stringify({email:'publish-check@example.invalid',password:'isolated-publish-password',consent:true})}),'register');
 assert.equal(registration.status,201);
 const user=(await registration.json()).user;
 console.log('Launching isolated publishing browser');
 browser=await chromium.launch({headless:true,timeout:60000,executablePath:process.env.BLACKSTONE_CHROME_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 for(const width of [320,390,1440])for(const language of ['zh','en']){
  console.log('Checking '+width+'px '+language);
  const login=await app.handle(new Request(origin+'/api/listener/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Blackstone-Listener':'1'},body:JSON.stringify({email:user.email,password:'isolated-publish-password'})}),'login-'+(++requestId));
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const context=await browser.newContext({viewport:{width,height:1100},serviceWorkers:'block'});
  context.setDefaultTimeout(15000);context.setDefaultNavigationTimeout(20000);
  const errors=[],writes=[];
  await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(req.method()==='POST')writes.push(url.pathname);
   const response=await app.handle(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),...(['GET','HEAD'].includes(req.method())?{}:{body:req.postData()||'{}'})}),'publish-ui-'+(++requestId));
   await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  await context.addCookies([{name:cookie.split('=')[0],value:cookie.split('=')[1],url:origin,secure:true,httpOnly:true,sameSite:'Strict'}]);
  await context.addInitScript(({user,language})=>{
   localStorage.setItem('blackstone-v2-radio-language',JSON.stringify(language));
   if(!localStorage.getItem('publish-check-seeded')){
    localStorage.setItem('blackstone-v2-user',JSON.stringify(user));
    localStorage.setItem('blackstone-v2-drafts',JSON.stringify([{id:'existing-draft',title:'existing-own-draft',description:'Original draft',creator:user.id,channel:'jazz',fileName:'existing.mp3'},{id:'foreign-draft',title:'foreign-private-draft',description:'Other account',creator:'another-user',channel:'jazz'}]));
    localStorage.setItem('blackstone-v2-creator-applications',JSON.stringify([{creator:user.id,concept:'Saved legacy application',channel:'jazz'}]));
    localStorage.setItem('publish-check-seeded','1');
   }
  },{user,language});
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const base=origin+'/'+(width<600?'?preview=mini':'');
  const noGate=async()=>{
   assert.equal(await page.locator('#invite-form, #creator-application-form, [name=invite], [data-panel=programs]').count(),0);
   assert(!/创作者中心|Creator Center|NIGHT-DEMO/.test(await page.locator('#main').innerText()));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow at '+width+' '+language);
  };
  await page.goto(base+'#account',{waitUntil:'domcontentloaded'});
  await page.locator('[data-action=account-menu]').click();await noGate();
  await page.locator('[data-action=account-menu-close]').first().click();
  await page.locator('[data-panel=publications]').click();await page.locator('[data-action=publication-kind][data-kind=radio]').click();
  await page.getByText('existing-own-draft',{exact:true}).waitFor();assert.equal(await page.getByText('foreign-private-draft',{exact:true}).count(),0);
  await page.locator('#main [data-action=publish-entry]').click();
  await page.locator('#upload-form').waitFor();await noGate();
  await page.locator('#upload-form [name=title]').fill('Publish check '+width+' '+language);
  await page.locator('#upload-form [name=description]').fill('Draft saved without invitation code');
  await page.locator('#upload-form [name=autoEnglish]').uncheck();
  await page.locator('#upload-form [name=rights]').check();
  await page.locator('#upload-form [type=submit]').click();
  assert(await page.locator('#upload-error').innerText(),'An audio file is still required');
  await page.locator('#publish-file').setInputFiles({name:'test.mp3',mimeType:'audio/mpeg',buffer:Buffer.from('ID3-test-only')});
  await page.locator('#upload-form [name=rights]').uncheck();
  await page.locator('#upload-form [type=submit]').click();assert.equal(await page.locator('.result-panel').count(),0,'Rights confirmation remains required');
  await page.locator('#upload-form [name=rights]').check();
  await page.locator('#upload-form [type=submit]').click();await page.locator('.result-panel').waitFor();await noGate();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-drafts')));
  assert(saved.some(d=>d.title==='Publish check '+width+' '+language&&d.creator===user.id));
  assert(saved.some(d=>d.id==='existing-draft'));assert(saved.some(d=>d.id==='foreign-draft'));
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-creator-applications')).length),1,'Legacy application storage preserved');
  assert.equal(writes.length,0,'Saving a local draft does not submit or publish');
  if(output){fs.mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,'draft-'+width+'-'+language+'.png'),fullPage:true});}
  await page.locator('[data-action=edit-draft]').click();await page.locator('[data-action=reset-publish]').click();
  assert.equal(await page.locator('#upload-form [name=title]').inputValue(),'');await noGate();
  await page.reload({waitUntil:'domcontentloaded'});await page.locator('#upload-form').waitFor();await noGate();
  await page.goto(base+'#account',{waitUntil:'domcontentloaded'});await page.locator('[data-action=logout]').click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('blackstone-v2-user'))===null);
  await page.goto(base+'#publish',{waitUntil:'domcontentloaded'});await page.locator('[data-action=creator-account]').waitFor();
  assert.equal(await page.locator('#upload-form, #invite-form').count(),0,'Guest cannot save drafts');
  await noGate();assert.deepEqual(errors,[]);
  await context.close();
  console.log('PASS publishing: '+width+'px '+language+', direct form / validation / existing drafts / guest protection');
 }
}finally{await browser?.close();await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}

