const assert=require('node:assert/strict'),{test}=require('node:test');
const moduleShim={exports:{}};new Function('module','exports',require('node:fs').readFileSync(require('node:path').join(__dirname,'../web/app-updates.js'),'utf8'))(moduleShim,moduleShim.exports);
const {androidRelease,currentBuild,create}=moduleShim.exports;
const release=(build=5,overrides={})=>({schemaVersion:1,version:'v1.18',publishedAt:'2026-12-04',notes:{zh:['中文说明'],en:['Release notes']},android:{available:true,versionName:'0.1.4',versionCode:build,url:'/downloads/blackstone-v1.18-android.apk',bytes:123456,minimumOS:'7.0',sha256:'a'.repeat(64),buildType:'release',...overrides}});
function fixture({build='4',latest=release(),fail=false}={}){
 const badge={},banner={},settings={},stored=new Map(),listeners={};let time=0,calls=0,opened='',broken=fail,language=false;
 const root={querySelector:selector=>selector==='[data-account-update]'?badge:banner,querySelectorAll:()=>[settings],addEventListener:(name,callback)=>listeners[name]=callback};
 const native={platform:'android',getAppInfo:async()=>({id:'net.blkstone.radio',version:'0.1.3',build}),fetchAppRelease:async()=>{calls++;if(broken)throw Error('network');return latest;},openUpdateDownload:async url=>{opened=url;}};
 const storage={getItem:key=>stored.get(key)||null,setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)};
 const updates=create({root,native,storage,english:()=>language,now:()=>time});
 return {updates,badge,banner,settings,stored,native,root,storage,calls:()=>calls,opened:()=>opened,setTime:value=>time=value,setBroken:value=>broken=value,english:()=>language=true,click:action=>listeners.click({target:{closest:()=>({dataset:{updateAction:action}})}})};
}
test('release validation pins official version-specific APK identity and installed package',()=>{
 assert.equal(androidRelease(release()).versionCode,5);
 for(const overrides of [{url:'https://evil.example/app.apk'},{url:'/downloads/blackstone-v1.17-android.apk'},{versionCode:'5'},{sha256:'bad'},{buildType:'debug'}])assert.throws(()=>androidRelease(release(5,overrides)));
 assert.equal(currentBuild({id:'net.blkstone.radio',version:'0.1.3',build:'4'}).build,4);
 assert.throws(()=>currentBuild({id:'other',version:'0.1.3',build:'4'}));
});
test('startup check, throttled resume, language rendering and verified native download',async()=>{
 const f=fixture();await f.updates.check();assert.equal(f.banner.hidden,false);assert.match(f.settings.innerHTML,/中文说明/);assert.match(f.banner.innerHTML,/0.1.4/);
 await f.updates.check();assert.equal(f.calls(),1);f.english();f.updates.render();assert.match(f.settings.innerHTML,/Release notes/);
 f.click('download');await new Promise(setImmediate);assert.equal(f.opened(),'https://blkstone.net/downloads/blackstone-v1.18-android.apk');
 f.setTime(6*3600000);await f.updates.check();assert.equal(f.calls(),2);
});
test('snooze persists per build, manual checking shows prompt again',async()=>{
 const f=fixture();await f.updates.check();f.click('later');assert.equal(f.banner.hidden,true);await f.updates.check(true);assert.equal(f.banner.hidden,false);
 f.click('later');f.setTime(24*3600000+1);f.updates.render();assert.equal(f.banner.hidden,false);
});
test('equal or older releases do not prompt, failures never report up-to-date',async()=>{
 for(const build of ['5','6']){const f=fixture({build});await f.updates.check();assert.equal(f.banner.hidden,true);assert.match(f.settings.innerHTML,/已是最新版本/);}
 const f=fixture({fail:true});await f.updates.check();assert.equal(f.banner.hidden,true);assert.match(f.settings.innerHTML,/暂时无法检查更新/);assert.doesNotMatch(f.settings.innerHTML,/已是最新版本/);f.setBroken(false);await f.updates.check(true);assert.equal(f.banner.hidden,false);
});
test('overlapping startup and manual checks share one request',async()=>{
 const f=fixture();let finish;f.native.fetchAppRelease=()=>{return new Promise(resolve=>finish=resolve);};
 const first=f.updates.check();await Promise.resolve();const second=f.updates.check(true);await Promise.resolve();finish(release());await Promise.all([first,second]);assert.equal(f.banner.hidden,false);
});

test('account reminder survives snoozing the banner, switches languages and clears after upgrading',async()=>{
 const f=fixture();await f.updates.check();assert.equal(f.badge.textContent,'有新版本');
 f.click('later');assert.equal(f.banner.hidden,true);assert.equal(f.badge.hidden,false);
 f.english();f.updates.render();assert.equal(f.badge.textContent,'Update available');
 const current=fixture({build:'5'});await current.updates.check();assert.equal(current.badge.hidden,true);
});

test('signed interface updates are staged without an install prompt or browser navigation',async()=>{
 const f=fixture(),actions=[];
 f.native.stageUpdate=async(row,install)=>{actions.push([row.versionCode,install]);return {status:'staged'};};
 await f.updates.check();assert.deepEqual(actions,[[5,false]]);assert.equal(f.banner.hidden,true);assert.match(f.settings.innerHTML,/下次启动生效/);assert.equal(f.opened(),'');
});
test('full APK waits for explicit install; metered connections retry on foreground',async()=>{
 const f=fixture(),actions=[];
 f.native.stageUpdate=async(row,install)=>{actions.push(install);return {status:install?'installer':actions.length===1?'metered':'downloaded'};};
 await f.updates.check();assert.match(f.settings.innerHTML,/非计费网络/);await f.updates.check();assert.match(f.banner.innerHTML,/确认安装/);assert.deepEqual(actions,[false,false]);f.click('download');await new Promise(setImmediate);assert.deepEqual(actions,[false,false,true]);assert.equal(f.opened(),'');
});
test('a rejected update never opens the browser or offers an unverified install',async()=>{
 const f=fixture();f.native.stageUpdate=async()=>{throw Error('invalid signature')};await f.updates.check();assert.equal(f.banner.hidden,true);assert.equal(f.opened(),'');assert.match(f.settings.innerHTML,/暂时无法检查更新/);
});
