import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const origin=process.env.BLACKSTONE_PREVIEW_ORIGIN||'http://127.0.0.1:8815';
const output=path.resolve('output/public-preview-v1.29');fs.mkdirSync(output,{recursive:true});
const data=await (await fetch(origin+'/api/content')).json();
const expected=channel=>data.episodes.filter(ep=>ep.channel===channel).sort((a,b)=>Number(a.number)-Number(b.number));
assert.equal(expected('blackstone').length,1);assert.equal(expected('blackstone')[0].title,'从秋天开始回忆');
assert.deepEqual(expected('jazz').map(ep=>ep.number),['001','002']);
const browser=await chromium.launch({headless:true,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-gpu'],timeout:180000});
const evidence={source:origin+'/api/content',episodes:data.episodes.map(({id,channel,number,title})=>({id,channel,number,title})),checks:[]};
try{
  for(const mobile of [false,true]){
    const context=await browser.newContext({viewport:{width:mobile?1200:1440,height:980},locale:'zh-CN'});
    // Authentication is substituted only inside this isolated test browser.
    // Published programme records and public audio sources remain unchanged.
    await context.route('**/api/listener/session',route=>route.fulfill({json:{user:{id:'local-ui-test',accountType:'listener',displayName:'界面测试',avatar:'stone'}}}));
    await context.route('**/api/inbox?*',route=>route.fulfill({json:{messages:[],unreadCount:0,hasMore:false}}));
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(30000);
    console.log('Checking',mobile?'App shared mobile UI (browser preview)':'desktop website','against published content');
    await page.goto(mobile?origin+'/app-preview':origin+'/#radio?channel=blackstone',{waitUntil:'domcontentloaded'});
    const ui=mobile?await (await page.locator('iframe').elementHandle()).contentFrame():page;
    await ui.waitForFunction(()=>window.BlackstoneCatalog.channels.every(c=>c.managedContent)&&window.BlackstoneCatalog.channels.find(c=>c.id==='blackstone').episodes.length===1);
    const picker=ui.locator('#channel-episodes'),receiver=ui.locator('.receiver');
    await picker.locator('summary').waitFor();
    assert.equal(await ui.locator('[data-episode-order], .episode-order').count(),0,'listening order controls removed');
    assert.doesNotMatch(await picker.innerText(),/收听顺序|从旧到新|从新到旧/);
    assert.equal(await ui.locator('.channel-selection .episode-menu').count(),0);
    assert.equal(await picker.evaluate(el=>!!(document.querySelector('.receiver').compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)),true);
    const bounds=()=>receiver.evaluate(el=>{const r=el.getBoundingClientRect();return [r.x,r.y+scrollY,r.width,r.height];});
    const initial=await bounds();await picker.evaluate(el=>el.style.display='none');assert.deepEqual(await bounds(),initial);await picker.evaluate(el=>el.style.display='');
    assert.ok((await ui.locator('#main').innerText()).includes(expected('blackstone')[0].title));
    assert.ok((await ui.locator('#main').innerText()).includes(expected('blackstone')[0].description.split('\n')[0]));
    assert.ok((await ui.locator('#audio').getAttribute('src')).endsWith(expected('blackstone')[0].audio));
    await picker.locator('summary').click();assert.deepEqual(await bounds(),initial);
    assert.deepEqual(await picker.locator('.episode-list-item small').allTextContents(),expected('blackstone').map(ep=>ep.title));
    assert.equal(await picker.locator('.episode-list-item').count(),1);
    if(!mobile){
      await ui.locator('#nav-episodes-jazz summary').click();
      assert.deepEqual(await ui.locator('#nav-episodes-jazz .episode-list-item span').allTextContents(),['第001期','第002期']);
      await ui.locator('#nav-episodes-jazz summary').click();
    }
    if(await picker.evaluate(el=>el.open))await picker.locator('summary').click();
    await page.screenshot({path:path.join(output,mobile?'app-shared-ui-blackstone.png':'website-blackstone.png'),fullPage:true});
    await ui.goto(origin+'/?'+(mobile?'preview=mini':'')+'#radio?channel=jazz',{waitUntil:'domcontentloaded'});
    await ui.waitForFunction(()=>window.BlackstoneCatalog.channels.find(c=>c.id==='jazz').episodes.length===2);
    await ui.waitForFunction(()=>document.querySelector('#blackstone-app')?.dataset.channel==='jazz'&&document.querySelector('.receiver'));
    console.log('Jazz initial state',await ui.evaluate(()=>({hash:location.hash,channel:document.querySelector('#blackstone-app').dataset.channel,source:document.querySelector('#audio')?.getAttribute('src'),text:document.querySelector('#main').innerText.slice(0,600)})));
    assert.ok((await ui.locator('#audio').getAttribute('src'))?.includes(expected('jazz')[0].id));
    assert.ok((await ui.locator('#main').innerText()).includes(expected('jazz')[0].title));
    await picker.locator('summary').click();
    assert.deepEqual(await picker.locator('.episode-list-item small').allTextContents(),expected('jazz').map(ep=>ep.title));
    await picker.locator('.episode-list-item').nth(1).click();
    await ui.waitForFunction(()=>document.querySelector('#audio')?.getAttribute('src')?.includes('26ea2dfd-1fd4-4fcb-87bb-831ba569c5cb'));
    assert.ok((await ui.locator('#main').innerText()).includes(expected('jazz')[1].title));
    assert.equal(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:path.join(output,mobile?'app-shared-ui-jazz-002.png':'website-jazz-002.png'),fullPage:true});
    assert.deepEqual(errors,[]);
    evidence.checks.push({surface:mobile?'shared mobile UI browser preview':'desktop web',authentication:'test browser only; production unchanged',officialTitleAndDescription:true,correctChannelLists:true,startsAtFirstEpisode:true,jazzSecondEpisodeAudio:true,episodeListBelowPlayer:true,noMobileNavigationDropdown:true,playerPositionUnchanged:true,errors});
    await context.close();
  }
  const context=await browser.newContext({locale:'zh-CN'});await context.route('**/api/content',route=>route.fulfill({status:503,json:{error:'offline'}}));
  const page=await context.newPage();await page.goto(origin+'/#radio?channel=blackstone');
  await page.locator('#channel-episodes summary').waitFor();
  assert.equal(await page.evaluate(()=>window.BlackstoneCatalog.channels.every(c=>c.managedContent&&c.episodes.length===0)),true);
  assert.equal(await page.locator('#audio').getAttribute('src'),null);
  evidence.checks.push({failedContentLoad:'all channels remain empty; no draft or test audio fallback'});
  await context.close();
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(evidence,null,2));
  console.log(JSON.stringify(evidence,null,2));
}finally{await browser.close();}
