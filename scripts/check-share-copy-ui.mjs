// Real browser UI; content, media and clipboard are isolated fixtures, not a WeChat device test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=path.resolve(import.meta.dirname,'..'),origin='https://radio.example';
const output=path.join(root,'output/share-copy-v1.30');
fs.mkdirSync(output,{recursive:true});
const user={id:'share-fixture',accountType:'listener',displayName:'分享测试'};
const episodes=['001','002'].map(number=>({id:'10000000-0000-4000-8000-00000000000'+Number(number),number,channel:'blackstone',
  title:number==='001'?'从秋天开始回忆':'第二期 <img src=x onerror=alert(1)> & 音乐',titleEn:number==='001'?'Memories Begin in Autumn':'Night music '+number,
  description:'分享测试',audio:'/api/radio/episode/fixture-'+number,fingerprint:'fixture-'+number,host:'主持人'}));
console.log('Starting isolated share-copy browser checks');
const browser=await chromium.launch({headless:true,args:['--disable-gpu'],timeout:180000,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
console.log('Browser ready');
try{
  for(const [width,language] of [[1440,'zh'],[390,'zh'],[320,'zh'],[320,'en']]){
    const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
    try{
      await context.route('**/*',async route=>{
        const url=new URL(route.request().url());
        if(url.origin!==origin)return route.abort();
        if(url.pathname.startsWith('/api/')){
          const json=url.pathname==='/api/content'?{episodes,managedChannels:['blackstone'],products:[]}:
            url.pathname==='/api/listener/session'?{user}:url.pathname==='/api/community'?{posts:[],moderators:{},hasMore:false}:
            url.pathname==='/api/inbox'?{messages:[],unreadCount:0,hasMore:false}:{};
          return route.fulfill({json});
        }
        const relative=decodeURIComponent(url.pathname.slice(1))||'index.html',file=path.resolve(root,'web',relative);
        if(!file.startsWith(path.join(root,'web')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
        if(relative==='index.html')return route.fulfill({contentType:'text/html',body:fs.readFileSync(file,'utf8').replace('<head>','<head><meta name="blackstone-playback" content="protected">')});
        return route.fulfill({path:file});
      });
      await context.addInitScript(({user,language})=>{
        localStorage.setItem('blackstone-v2-user',JSON.stringify(user));
        localStorage.setItem('blackstone-v2-radio-language',JSON.stringify(language));
        window.__copied=[];window.__shareCalls=0;
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied.push(text);}}});
        Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{window.__shareCalls++;}});
        HTMLMediaElement.prototype.play=()=>Promise.resolve();HTMLMediaElement.prototype.pause=()=>{};HTMLMediaElement.prototype.load=()=>{};
      },{user,language});
      const page=await context.newPage(),errors=[];page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(60000);
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/#radio?channel=blackstone&episode=002',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.querySelector('.station-theme')?.textContent.includes('002')||document.querySelector('.station-theme')?.textContent.includes('第二期'));
      await page.locator('.receiver-share [data-action=share]').click();
      const dialog=page.locator('#share-dialog'),text=page.locator('#share-text'),copy=page.locator('[data-share=copy-text]');
      assert.equal(await dialog.isVisible(),true);assert.equal(await text.getAttribute('readonly'),'');
      const generated=await text.inputValue();
      assert.equal(generated.split('\n')[0],'https://blkstone.net/#radio?channel=blackstone&episode=002');
      assert.match(generated,language==='zh'?/第002期 · 第二期 <img src=x onerror=alert\(1\)> & 音乐/:/Ep\. 002 · Night music 002/);
      assert.equal(await dialog.locator('img[src=x]').count(),0,'title remains plain text');
      const bounds=await copy.boundingBox();assert.ok(bounds.y>=0&&bounds.y+bounds.height<=844,'primary copy button visible without scrolling');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await copy.click();assert.deepEqual(await page.evaluate(()=>window.__copied),[generated]);
      assert.equal(await page.evaluate(()=>window.__shareCalls),0,'opening and copying never invokes system share');
      assert.match(await page.locator('#share-feedback').innerText(),language==='zh'?/已复制文案和链接/:/Message and link copied/);
      await page.screenshot({path:path.join(output,width+'-'+language+'-copied.png'),fullPage:true});
      await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
      await copy.click();
      assert.deepEqual(await text.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,0,generated.length]);
      assert.match(await page.locator('#share-feedback').innerText(),language==='zh'?/文案全选复制/:/select all and copy/);
      assert.equal(await dialog.locator('[data-share=wechat], [data-share=timeline], [data-share=system]').count(),0,'three secondary share buttons removed');
      await page.locator('[data-action=close-share]').click();
      await page.evaluate(()=>{location.hash='#radio?channel=blackstone&episode=001';});
      await page.waitForFunction(()=>document.querySelector('.station-theme')?.textContent.includes('Memories Begin in Autumn')||document.querySelector('.station-theme')?.textContent.includes('从秋天开始回忆'));
      await page.locator('.receiver-share [data-action=share]').click();
      const reopened=await text.inputValue();assert.equal(reopened.split('\n')[0],'https://blkstone.net/#radio?channel=blackstone&episode=001');assert.doesNotMatch(reopened,/第二期|Night music 002/);
      assert.match(reopened,language==='zh'?/第001期 · 从秋天开始回忆/:/Ep\. 001 · Memories Begin in Autumn/);
      assert.equal(await page.locator('#share-poster-panel').isVisible(),false);assert.deepEqual(errors,[]);
      console.log('PASS:',width,language,'generated current episode, copy, denied fallback, three buttons removed, corrected first title, no overflow or page errors');
    }finally{await context.close();}
  }
}finally{await browser.close();}
