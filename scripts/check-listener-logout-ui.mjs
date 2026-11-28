import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const origin='https://radio.example';
const browser=await chromium.launch({headless:true,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
 for(const [mini,language,width] of [[false,'zh',1440],[false,'en',1280],[true,'zh',390],[true,'en',320]]){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-logout-'));
  const app=createApplication({publicRoot:path.resolve('web'),storageRoot:temp,origin,ownerEmails:'owner@example.com',sessionSecret:'logout-test-secret-'.repeat(4),listenerMailer:{enabled:false}});
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  let fail=false,hold=null,releaseHold=null,requests=0;const errors=[];
  try{
   await context.route('**/*',async route=>{
    const req=route.request();if(new URL(req.url()).origin!==origin)return route.abort();
    if(new URL(req.url()).pathname==='/api/listener/logout'){
     requests++;if(hold)await hold;
     if(fail)return route.fulfill({status:503,json:{error:'SERVICE_UNAVAILABLE'}});
    }
    const response=await app.handle(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),...(['GET','HEAD'].includes(req.method())?{}:{body:req.postData()||'{}'})}));
    await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
   });
   await context.addInitScript(lang=>localStorage.setItem('blackstone-v2-radio-language',JSON.stringify(lang)),language);
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   const base=origin+'/'+(mini?'?preview=mini':'');await page.goto(base+'#account');
   if(mini)await page.locator('[data-panel=profile]').first().click();
   const form=page.locator('#listener-auth-form');
   await form.locator('[name=email]').fill('logout-test@example.com');
   await form.locator('[name=displayName]').fill('退出测试');
   await form.locator('[name=password]').fill('isolated-test-password');
   await form.locator('[name=consent]').check();await form.locator('[type=submit]').click();
   await page.locator('#profile-form').waitFor();
   const button=page.locator('[data-action=logout]');assert.equal(await button.count(),1);
   assert.equal(await button.textContent(),language==='zh'?'退出登录':'Log out');
   await page.locator('#profile-form [data-action=account-overview]').click();
   assert.equal(await button.count(),1,'overview exposes logout');
   if(mini){await page.locator('[data-panel=settings]').click();assert.equal(await button.textContent(),language==='zh'?'退出登录':'Log out');await page.locator('.account-topbar [data-action=account-overview]').click();}
   const cookie=(await context.cookies()).find(c=>c.name==='__Host-blackstone-account');assert.ok(cookie);
   const oldSession=()=>app.handle(new Request(origin+'/api/listener/session',{headers:{'X-Blackstone-Listener':'1',Cookie:cookie.name+'='+cookie.value}}));
   fail=true;await button.click();await page.waitForFunction(()=>/退出失败|Could not log out/.test(document.querySelector('#toast').textContent));
   assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-user'))));assert.equal((await oldSession()).status,200);
   fail=false;let release;hold=new Promise(r=>{release=r;releaseHold=r;});await button.click();assert.equal(await button.isDisabled(),true);
   await button.evaluate(b=>b.dispatchEvent(new MouseEvent('click',{bubbles:true})));
   release();hold=null;await page.locator('#listener-auth-form').waitFor();assert.equal(requests,2);
   assert.equal((await oldSession()).status,401,'old server session revoked');
   assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-user'))),null);
   assert.equal((await context.cookies()).some(c=>c.name==='__Host-blackstone-account'),false);
   await page.reload();assert.equal(await page.locator('[data-action=logout]').count(),0,'reload stays logged out');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
   console.log('PASS',mini?'mobile':'desktop',language,'entry points, failure retry, single request, server revocation and reload');
  } catch(error){console.error(error);throw error;} finally {releaseHold?.();await context.close();await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}
 }
} finally {await browser.close();}
