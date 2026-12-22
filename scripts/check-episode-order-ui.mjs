// Real browser UI and shared native adapter; fixture content and media transport only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const {build}=require('../native-app/node_modules/esbuild');
const root=path.resolve('.'),origin='https://radio.example',output=path.join(root,'output/episode-order-v1.40');
fs.mkdirSync(output,{recursive:true});
const sandbox={};sandbox.window=sandbox;vm.runInNewContext(fs.readFileSync('web/catalog.js','utf8'),sandbox);
const channels=sandbox.window.BlackstoneCatalog.channels.map(c=>c.id);
const user={id:'listener-a',accountType:'listener',displayName:'测试听众',email:'fixture@example.com',avatar:'stone'};
const episodes=channels.flatMap((channel,i)=>['010','001','002'].map(number=>({
 id:'10000000-0000-4000-8000-'+String(i*100+Number(number)).padStart(12,'0'),number,channel,
 title:number==='010'?'一段很长的节目标题，用来检查窄屏换行和选择范围。'.repeat(5):'节目 '+number+' <img src=x onerror=alert(1)>',
 titleEn:'Programme '+number,description:'节目简介',descriptionEn:'Programme description',host:'主持人',
 audio:'/api/radio/episode/10000000-0000-4000-8000-'+String(i*100+Number(number)).padStart(12,'0'),fingerprint:channel+number,cover:''
})));
const content={episodes,managedChannels:channels,products:[]};
const emptyLast={...content,episodes:episodes.filter(ep=>ep.channel!==channels.at(-1))};
const runtime=(await build({entryPoints:['native-app/src/native-runtime.js'],bundle:true,write:false,format:'iife',platform:'browser',
 plugins:[{name:'fixture-bridge',setup(b){b.onResolve({filter:/^@capacitor\/(core|app|share)$/},a=>({path:a.path,namespace:'bridge'}));b.onLoad({filter:/.*/,namespace:'bridge'},a=>({contents:a.path==='@capacitor/core'?'export const {Capacitor,CapacitorHttp,registerPlugin,SystemBars}=globalThis.__bridge;':a.path==='@capacitor/app'?'export const {App}=globalThis.__bridge;':'export const {Share}=globalThis.__bridge;'}));}}]})).outputFiles[0].text;
const browser=await chromium.launch({headless:true,args:['--disable-gpu'],timeout:180000,executablePath:process.env.BLACKSTONE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 for(const [native,width,language] of [[false,1440,'zh'],[false,390,'zh'],[false,320,'en'],[true,390,'zh'],[true,740,'en']]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
  const errors=[];let currentUser=user,fixture=emptyLast;
  const api=pathname=>pathname==='/api/content'?fixture:pathname==='/api/listener/session'?{user:currentUser}:pathname==='/api/listener/config'?{emailVerificationEnabled:false}:pathname==='/api/community'?{posts:[],moderators:{},hasMore:false}:pathname==='/api/inbox'?{messages:[],unreadCount:0,hasMore:false}:{};
  await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(![origin,'https://blkstone.net'].includes(url.origin))return route.abort();
   if(url.pathname.startsWith('/api/'))return route.fulfill({json:api(url.pathname)});
   let relative=decodeURIComponent(url.pathname.slice(1))||'index.html';
   if(relative==='native-runtime.js'&&native)return route.fulfill({contentType:'text/javascript',body:runtime});
   const file=path.resolve(root,native?'native-app/www':'web',relative);
   if(!file.startsWith(path.join(root,native?'native-app/www':'web')+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
   if(relative==='index.html'){
    let html=fs.readFileSync(file,'utf8');
    if(!native)html=html.replace('<head>','<head><meta name="blackstone-playback" content="protected">');
    return route.fulfill({contentType:'text/html',body:html});
   }
   return route.fulfill({path:file});
  });
  await context.addInitScript(({native,content,emptyLast,user,language})=>{
   const fixture=location.search.includes('allChannels=1')?content:emptyLast;
   localStorage.setItem('blackstone-v2-user',JSON.stringify(user));
   localStorage.setItem('blackstone-v2-radio-language',JSON.stringify(language));
   // A previously saved reverse order must no longer affect any channel.
   localStorage.setItem('blackstone-v2-episode-orders',JSON.stringify({guest:'newest',[user.id]:'newest'}));
   window.__mediaCalls=[];let state={episodeId:'',position:0,duration:300,paused:true,ended:false,loaded:false,volume:.6,sleepDeadline:0},listener;
   const update=patch=>{state={...state,...patch};listener?.({...state});return {...state};};
   const plugin={async addListener(_,cb){listener=cb;return {remove(){}};},async getState(){return {...state};},
    async load(p){window.__mediaCalls.push(['load',p.episodeId]);return update({episodeId:p.episodeId,position:p.position||0,paused:true,ended:false,loaded:true});},
    async play(){window.__mediaCalls.push(['play']);return update({paused:false});},
    async pause(){window.__mediaCalls.push(['pause']);return update({paused:true});},
    async stop(){window.__mediaCalls.push(['stop']);return update({episodeId:'',position:0,loaded:false,paused:true,ended:false});},
    async seek(p){return update(p);},async setVolume(p){return update(p);},async setSleepTimer(p){return update({sleepDeadline:p.deadline});}};
   window.__bridge={Capacitor:{isNativePlatform:()=>true,getPlatform:()=>'ios'},SystemBars:{async hide(){}},
    registerPlugin:name=>name==='BlackstoneSession'?{async read(){return {};},async save(){},async clear(){}}:plugin,App:{addListener(){},async getInfo(){return {version:'0.1.12',build:'13'};}},
    Share:{async share(){}},CapacitorHttp:{async request(request){
     const url=new URL(request.url);let data={};
     if(url.pathname==='/api/content')data=fixture;
     else if(url.pathname==='/api/listener/session')data={user};
     else if(url.pathname==='/api/listener/config')data={emailVerificationEnabled:false};
     else if(url.pathname==='/api/community')data={posts:[],moderators:{},hasMore:false};
     else if(url.pathname==='/api/native/radio/session')data={url:'https://blkstone.net/api/native/radio/episode/'+request.data.episodeId,authorization:'fixture-token',expiresAt:Date.now()+3600000};
     return {status:200,data};
    }}};
   // Avoid decoding real music: only the transport is substituted in web cases.
   if(!native){
    const media=new WeakMap(),data=el=>{if(!media.has(el))media.set(el,{paused:true,ended:false,currentTime:0});return media.get(el);};
    for(const name of ['paused','ended','currentTime'])Object.defineProperty(HTMLMediaElement.prototype,name,{get(){return data(this)[name];},set(value){data(this)[name]=value;},configurable:true});
    Object.defineProperty(HTMLMediaElement.prototype,'duration',{get(){return 300;},configurable:true});
    HTMLMediaElement.prototype.play=function(){this.paused=false;this.ended=false;window.__mediaCalls.push(['play',this.getAttribute('src')]);this.dispatchEvent(new Event('play'));return Promise.resolve();};
    HTMLMediaElement.prototype.pause=function(){this.paused=true;window.__mediaCalls.push(['pause']);this.dispatchEvent(new Event('pause'));};
    HTMLMediaElement.prototype.load=function(){this.currentTime=0;this.ended=false;window.__mediaCalls.push(['load',this.getAttribute('src')]);this.dispatchEvent(new Event('loadedmetadata'));};
   }
   window.__position=position=>{if(native)update({position});else document.querySelector('#audio').currentTime=position;};
   window.__playback=()=>{const a=native?window.BlackstoneNative.audio:document.querySelector('#audio');return [a.src,a.currentTime,a.paused,window.__mediaCalls.filter(([name])=>name==='load').length];};
   window.__finish=()=>native?update({ended:true,paused:true,position:300}):(()=>{const a=document.querySelector('#audio');a.ended=true;a.paused=true;a.currentTime=300;a.dispatchEvent(new Event('ended'));})();
  },{native,content,emptyLast,user,language});
  console.log('CHECK:',native?'App adapter':'Web',width,language);
  const page=await context.newPage();page.setDefaultTimeout(15000);page.setDefaultNavigationTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
  const base=origin+'/#radio?channel=blackstone';
  const picker=()=>page.locator('#channel-episodes'),links=()=>picker().locator('.episode-list-item');
  const ready=()=>picker().locator('summary').waitFor();
  const playerBounds=()=>page.locator('.receiver').evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y+scrollY,width:r.width,height:r.height};});
  const period=()=>page.locator('.receiver .station-period').innerText();
  const open=async()=>{if(!await picker().evaluate(el=>el.open))await picker().locator('summary').click();};
  const snapshot=async name=>{
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'fits viewport');
   await page.screenshot({path:path.join(output,(native?'app':'web')+'-'+width+'-'+language+'-'+name+'.png'),fullPage:true});
  };
  try{
   await page.goto(base,{waitUntil:'domcontentloaded'});await ready();
   const originalBounds=await playerBounds();
   await picker().evaluate(el=>el.style.display='none');
   assert.deepEqual(await playerBounds(),originalBounds,'bar does not move the existing player');
   await picker().evaluate(el=>el.style.display='');
   assert.match(await period(),/001/,'default oldest');
   await snapshot('collapsed');
   await open();assert.deepEqual(await links().evaluateAll(items=>items.map(a=>new URL(a.href).searchParams.get('episode')||a.hash.split('episode=')[1])),['001','002','010']);
   assert.equal(await links().locator('img').count(),0,'title is escaped');
   assert.equal(await links().locator('[aria-current]').count(),0);
   assert.equal(await picker().locator('[data-episode-order], .episode-order').count(),0,'no listening order controls');
   assert.doesNotMatch(await picker().innerText(),/收听顺序|从旧到新|从新到旧|Listening order|Oldest first|Newest first/,'no listening order labels');
   assert.equal(await links().filter({has:page.locator('em')}).count(),1);
   assert.deepEqual(await playerBounds(),originalBounds,'expanded list never pushes player');
   await snapshot('first-episode');
   await page.keyboard.press('Escape');assert.equal(await picker().evaluate(el=>el.open),false);
   await open();await links().filter({hasText:'010'}).click();
   await page.waitForFunction(()=>location.hash.endsWith('episode=010')&&window.__playback()[0].endsWith('010')&&!window.__playback()[2]);
   assert.match(await period(),/010/);
   if(!native)assert.match(await page.locator('#audio').getAttribute('src'),/010$/,'web loads selected episode');
   const endHash=page.url();await page.evaluate(()=>window.__finish());assert.equal(page.url(),endHash,'last episode stops');
   await page.evaluate(()=>location.hash='#radio?channel=blackstone&episode=001');
   await page.reload({waitUntil:'domcontentloaded'});await ready();
   await page.evaluate(()=>window.__finish());
   await page.waitForFunction(()=>location.hash.endsWith('episode=002'));
   assert.match(await period(),/002/,'advance from first to second episode');
   await page.evaluate(()=>window.__finish());
   await page.waitForFunction(()=>location.hash.endsWith('episode=010'));
   const lastHash=page.url(),loadCount=await page.evaluate(()=>window.__mediaCalls.filter(([name])=>name==='load').length);
   await page.evaluate(()=>window.__finish());assert.equal(page.url(),lastHash,'ascending terminal episode stops');
   assert.equal(await page.evaluate(()=>window.__mediaCalls.filter(([name])=>name==='load').length),loadCount,'terminal stop never loads another episode');
   // A new visit defaults to the oldest episode; a same-document return is not a new visit.
   await page.evaluate(()=>location.hash='#radio?channel=blackstone');await ready();
   assert.match(await period(),/010/,'same-channel return does not restart a finished list');
   await page.reload({waitUntil:'domcontentloaded'});await ready();assert.match(await period(),/001/,'channel entry ignores previous reverse preference');
   for(const id of channels.slice(1,-1)){
    await page.evaluate(id=>location.hash='#radio?channel='+id,id);await ready();
    assert.match(await period(),/001/,'every channel starts at first episode');
   }
   await page.evaluate(id=>location.hash='#radio?channel='+id,channels.at(-1));await ready();await open();
   assert.equal(await links().count(),0);assert.equal(await picker().locator('.episode-empty').count(),1);
   await snapshot('empty');
   await page.goto(base,{waitUntil:'domcontentloaded'});await ready();
   await page.reload({waitUntil:'domcontentloaded'});await ready();assert.match(await period(),/001/,'reload starts at first episode');
   assert.equal(await picker().evaluate(el=>!!(document.querySelector('.receiver').compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)),true,'episode list follows the player');
   assert.equal(await page.locator('.channel-selection .episode-menu').count(),0,'mobile channel navigation has no dropdown');
   if(!native&&width===1440){
    const nav=page.locator('#nav-episodes-'+channels[1]);await nav.locator('summary').click();
    assert.equal(await nav.locator('.episode-list-item small, .episode-order').count(),0,'navigation lists episode numbers only');
    const selectedBounds=await playerBounds();
    await nav.locator('summary').click();assert.deepEqual(await playerBounds(),selectedBounds,'nav collapse keeps player position');
    await nav.locator('summary').click();
    await nav.locator('.episode-list-item').filter({hasText:'010'}).click();
    await page.waitForFunction(()=>location.hash.endsWith('episode=010'));
    const selectedAudio=episodes.find(ep=>ep.channel===channels[1]&&ep.number==='010').audio;
    // The URL changes before the hashchange handler swaps the audio source.
    await page.waitForFunction(src=>document.querySelector('#audio').getAttribute('src')===src,selectedAudio,{timeout:5000});
    assert.equal(await page.locator('#audio').getAttribute('src'),selectedAudio,'nav selection loads chosen programme');
   }
   if(!native&&width===1440){
    currentUser={...user,id:'listener-b'};
    await page.evaluate(()=>history.replaceState(null,'','#radio?channel=blackstone'));
    await page.reload({waitUntil:'domcontentloaded'});await ready();assert.match(await period(),/001/,'another account starts at first episode');
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('blackstone-v2-episode-orders')));
    assert.equal(saved['listener-a'],'newest');assert.equal(saved['listener-b'],undefined,'order preferences no longer written');
    currentUser=user;await page.reload({waitUntil:'domcontentloaded'});await ready();assert.match(await period(),/001/,'returning account ignores its old reverse preference');
   }
   // Repeat with all five channels populated, including the previously empty one.
   fixture=content;
   await page.goto(origin+'/?allChannels=1#radio?channel=blackstone',{waitUntil:'domcontentloaded'});await ready();
   const navigate=async hash=>{
    await page.evaluate(hash=>{location.hash=hash;},hash);
    const target=hash.split('?')[0].slice(1);
    await page.locator('#blackstone-app[data-page="'+(target==='home'?'radio':target)+'"]').waitFor();
   };
   const playback=()=>page.evaluate(()=>window.__playback());
   const playing=async(channel,number)=>{
    const source=episodes.find(e=>e.channel===channel&&e.number===number).audio;
    await page.waitForFunction(src=>{const [url,,paused]=window.__playback();return url.endsWith(src)&&!paused;},source);
   };
   let firstPosition;
   for(const [i,channel] of channels.entries()){
    await navigate('#radio?channel='+channel+'&episode=002');await playing(channel,'002');
    await page.evaluate(t=>window.__position(t),73.5+i);
    for(const away of ['account','messages','store','community']){
     const before=await playback();await navigate('#'+away);
     if(native||away==='community')await page.evaluate(t=>window.__position(t),before[1]+2);
     const position=(await playback())[1];
     await navigate(!native&&away==='store'?'#home':'#radio');
     assert.match(await period(),/002/,channel+' return from '+away);
     assert.deepEqual(await playback(),[before[0],position,false,before[3]],'same source and position, no reload: '+channel+' via '+away);
    }
    if(i===0){
     firstPosition=(await playback())[1];
     await navigate('#account');await navigate('#community');await navigate('#store');await navigate('#radio');
     assert.deepEqual((await playback()).slice(1,3),[firstPosition,false],'navigation pause survives intermediate pages');
     await page.evaluate(()=>window.BlackstoneNative?window.BlackstoneNative.audio.pause():document.querySelector('#audio').pause());
     const paused=await playback();assert.equal(paused[2],true);
     await navigate('#account');await navigate('#store');await navigate('#radio?channel='+channel);
     assert.deepEqual(await playback(),paused,'manual pause survives a multi-page return');
    }
   }
   await navigate('#radio?channel=blackstone');await playing('blackstone','002');
   await page.waitForFunction(t=>window.__playback()[1]===t,firstPosition);
   await navigate('#radio?channel=blackstone&episode=001');await playing('blackstone','001');
   console.log('PASS: episode, exact position, live progress, manual pause, channel memory, explicit override');
   if(language==='en')assert.doesNotMatch(await picker().innerText(),/节目列表|收听顺序|从旧到新|从新到旧/,'new UI translated');
   assert.deepEqual(errors,[]);console.log('PASS:',native?'App adapter':'Web',width,language,'picker, no order controls, first episode despite old preferences, selected source, ascending auto advance, terminal stop, all channels, empty state, layout.');
  }finally{await context.close();}
 }
}finally{await browser.close();}
