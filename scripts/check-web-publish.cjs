// Application/permission behavior with DOM and storage mocked; not a browser rendering test.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const base=path.resolve(__dirname,'..');
function session(mini=true,saved={}){
 const elements=new Map(),handlers={},values={...saved};
 function element(name){
  if(!elements.has(name))elements.set(name,{dataset:{},innerHTML:'',hidden:false,value:'',paused:true,ended:false,
   classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){},load(){},pause(){},
   addEventListener(event,fn){handlers[name+':'+event]=fn;},querySelector:element,querySelectorAll(){return [];}});
  return elements.get(name);
 }
 const root=element('blackstone-app'),main=element('main');
 root.querySelector=selector=>['#upload-form','#review-form','#progress'].includes(selector)?null:element(selector);
 const location={search:mini?'?preview=mini':'',hash:'#account',replace(hash){this.hash=hash;}};
 const localStorage={getItem:key=>values[key]??null,setItem:(key,value)=>{values[key]=value;}};
 const document={documentElement:{},createTreeWalker:()=>({nextNode:()=>null}),getElementById:element,addEventListener(){},querySelector:element};
 const window={BlackstoneCommunity:require('../web/community'),BlackstoneCatalog:require('../web/catalog'),BlackstoneEpisodeNotes:require('../web/episode-notes'),
  addEventListener:(event,fn)=>{handlers['window:'+event]=fn;},scrollTo(){}};
 const lctx={window,document,NodeFilter:{SHOW_TEXT:4}};
 for(const script of ['ui-en','radio-locale','episode-translation','translation-provider'])vm.runInNewContext(fs.readFileSync(require('node:path').resolve(__dirname,'../web/'+script+'.js'),'utf8'),lctx);
 vm.runInNewContext(fs.readFileSync(path.join(base,'web/app.js'),'utf8'),{navigator:{language:'zh-CN'},window,document,localStorage,location,URLSearchParams,URL,Intl,Date,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1});
 return {html:()=>main.innerHTML,values,
  route(hash){location.hash=hash;handlers['window:hashchange']();},
  click(action,data={}){const button={dataset:{action,...data},closest:selector=>selector==='button,a'?button:null};handlers['blackstone-app:click']({target:button});},
  submit(id,fields,meta={}){const form={id,dataset:meta,classList:{contains:c=>meta.classes?.includes(c)||false},elements:Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,{value}])),reportValidity:()=>true};handlers['blackstone-app:submit']({target:form,preventDefault(){}});}
 };
}
const user=JSON.stringify({name:'夜行者'}),store={'blackstone-v2-user':user};
const app=session(true,store);
assert.doesNotMatch(app.html(),/class="account-menu">\s*<a href="#publish"/);
assert.doesNotMatch(app.html(),/account-publish-entry/);assert.doesNotMatch(app.html(),/prototype-controls/);
assert.match(app.html(),/account-member-card/);assert.doesNotMatch(app.html(),/class="account-auth-button"/);assert.doesNotMatch(app.html(),/会员|等级|积分|LV\.0/);assert.match(app.html(),/购物车/);
assert.deepEqual(
 Array.from(app.html().matchAll(/class="account-cover"\s+src="([^"]+)"/g),match=>match[1]),
 ['library-favorites','library-history','library-notes','library-programs']
  .map(name=>`assets/blackstone-covers/${name}.png`)
);
assert.doesNotMatch(app.html(),/class="account-function-group"/);app.click('account-menu');assert.doesNotMatch(app.html().match(/<nav class="account-dropdown"[\s\S]*?<\/nav>/)[0],/法律与隐私|关于黑石|个人背景|安全中心|注销账号/);app.click('account-panel',{panel:'settings'});assert.match(app.html(),/资料与头像/);assert.match(app.html(),/个人背景/);assert.match(app.html(),/法律与隐私/);assert.doesNotMatch(app.html(),/关于黑石/);
app.click('account-panel',{panel:'profile'});app.click('avatar-set',{avatar:'night'});app.submit('profile-form',{displayName:'夜里的回声',bio:'幸好还有音乐。'});let edited=JSON.parse(app.values['blackstone-v2-user']);assert.equal(edited.name,'夜行者');assert.equal(edited.displayName,'夜里的回声');assert.equal(edited.avatar,'night');app.click('account-overview');assert.match(app.html(),/夜里的回声/);const reloadProfile=session(true,app.values);assert.match(reloadProfile.html(),/夜里的回声/);assert.match(reloadProfile.html(),/class="account-avatar" src="assets\/blackstone-covers\/library-favorites\.png"/);
app.click('account-panel',{panel:'membership'});assert.doesNotMatch(app.html(),/会员|积分|等级/);
app.click('account-panel',{panel:'settings'});assert.match(app.html(),/prototype-controls/);
app.click('account-overview');assert.match(app.html(),/account-member-card/);
app.route('#publish');assert.match(app.html(),/申请创作者资格/);assert.doesNotMatch(app.html(),/id="upload-form"/);
app.click('publish-apply');assert.match(app.html(),/id="creator-application-form"/);assert.doesNotMatch(app.html(),/id="publish-file"/);
app.submit('creator-application-form',{concept:'夜晚的爵士现场与音乐故事。',channel:'jazz'});
assert.match(app.html(),/申请资料已保存/);assert.match(app.html(),/尚未送审/);assert.doesNotMatch(app.html(),/id="upload-form"/);
const applications=JSON.parse(app.values['blackstone-v2-creator-applications']);assert.equal(applications[0].status,'local-draft');
app.click('application-edit');assert.match(app.html(),/夜晚的爵士现场与音乐故事。/);
app.submit('creator-application-form',{concept:'每周一期爵士节目。',channel:'jazz'});
assert.equal(JSON.parse(app.values['blackstone-v2-creator-applications']).length,1);
app.route('#publish');app.click('publish-invite');assert.match(app.html(),/id="invite-form"/);
app.submit('invite-form',{invite:'WRONG'});assert.doesNotMatch(app.html(),/id="upload-form"/);
app.submit('invite-form',{invite:'NIGHT-DEMO'});assert.match(app.html(),/id="upload-form"/);assert.match(app.html(),/每期内容仍需审核/);assert.match(app.html(),/保存节目审核资料草稿/);
app.click('logout');app.route('#publish');app.click('publish-invite');assert.doesNotMatch(app.html(),/id="upload-form"/);
const guest=session(true);assert.match(guest.html(),/class="account-auth-button"[^>]*data-panel="profile"[^>]*>登录 \/ 注册/);guest.click('account-panel',{panel:'profile'});assert.match(guest.html(),/id="account-form"/);assert.match(guest.html(),/登录 \/ 注册/);
const restored=session(true,app.values);restored.route('#publish');restored.click('publish-apply');assert.match(restored.html(),/先为自己取个名字/);
const existing=session(true,{...app.values,'blackstone-v2-user':user});existing.route('#publish');existing.click('publish-apply');assert.match(existing.html(),/每周一期爵士节目/);existing.click('clear-local');assert.deepEqual(JSON.parse(existing.values['blackstone-v2-creator-applications']),[]);
// Favorites are stored by listener and episode, and panel navigation must remain usable.
const profile=session(true,store);profile.click('account-panel',{panel:'favorites'});assert.match(profile.html(),/收藏专辑/);
profile.click('account-favorite',{id:'jazz'});let favorite=JSON.parse(profile.values['blackstone-v2-favorites']);assert.equal(favorite[0].owner,'夜行者');assert.equal(favorite[0].episode,'第001期');
profile.click('account-overview');assert.match(profile.html(),/1 张精选集/);
profile.click('account-panel',{panel:'favorites'});profile.click('account-favorite',{id:'jazz'});assert.deepEqual(JSON.parse(profile.values['blackstone-v2-favorites']),[]);
profile.click('logout');profile.click('account-panel',{panel:'profile'});assert.match(profile.html(),/id="account-form"/);
profile.click('account-overview');assert.match(profile.html(),/夜里的朋友/);
const isolated=session(true,{...store,'blackstone-v2-favorites':JSON.stringify([{owner:'另一位听众',channel:'jazz',episode:'第001期'}])});assert.match(isolated.html(),/0 张精选集/);
const markup=fs.readFileSync(path.join(base,'web/index.html'),'utf8');const nav=markup.match(/<nav class="mini-bottom-nav"[\s\S]*?<\/nav>/)[0];assert.match(nav,/shopping-cart.svg/);assert.match(nav,/user.svg/);assert.doesNotMatch(nav,/@|account-label|<strong/);assert.ok(nav.indexOf('#store')<nav.indexOf('#radio')&&nav.indexOf('#radio')<nav.indexOf('#account'));
assert.equal((nav.match(/<img /g)||[]).length,5);assert.doesNotMatch(nav,/<span>简洁<\/span>/);assert.match(nav,/aria-label="简洁"/);assert.match(nav,/chat-square-dots.svg/);assert.ok(nav.indexOf("#community")<nav.indexOf("#radio")&&nav.indexOf("simple-mode")<nav.indexOf("#account"));
const mobileChannels=session(true,store);mobileChannels.route('#radio');assert.match(mobileChannels.html(),/纯音乐/);assert.doesNotMatch(mobileChannels.html(),/读书|READING/);assert.doesNotMatch(mobileChannels.html(),/阅读频道/);assert.equal((mobileChannels.html().match(/class="channel-key-group"/g)||[]).length,5);assert.doesNotMatch(mobileChannels.html(),/channel-archive-arrow/);assert.doesNotMatch(mobileChannels.html(),/channel-episode-cover/);assert.doesNotMatch(mobileChannels.html(),/channel-episode-toolbar|CHANNEL SELECTOR|上传时间：待上传/);assert.match(mobileChannels.html(),/episode-picker/);assert.match(mobileChannels.html(),/选择期数/);
assert.doesNotMatch(mobileChannels.html(),/main-station-button|radio-hours-status/);assert.doesNotMatch(mobileChannels.html(),/class="business-status"/);
const topbar=mobileChannels.html().match(/id="mobile-channel-scroll">([\s\S]*?)<\/section>/)[1];assert.doesNotMatch(topbar,/第001期|episode-label/);
mobileChannels.route('#radio?channel=instrumental');mobileChannels.click('mobile-archive',{id:'instrumental'});assert.match(mobileChannels.html(),/id="mobile-episode-menu"/);assert.match(mobileChannels.html(),/第001期 · 筹备中/);mobileChannels.click('mobile-archive',{id:'instrumental'});assert.doesNotMatch(mobileChannels.html(),/id="mobile-episode-menu"/);
mobileChannels.route('#radio?channel=white-noise');assert.match(mobileChannels.html(),/INSTRUMENTAL \/ AMBIENT/);
app.route('#account');app.click('account-menu');assert.equal((app.html().match(/class="account-dropdown-row"/g)||[]).length,5);app.click('account-panel',{panel:'sleep'});assert.doesNotMatch(app.html(),/id="account-dropdown"/);assert.match(app.html(),/取消定时/);
for(const panel of ['import','storage','appearance','boost','security','deactivate']){app.click('account-panel',{panel});assert.doesNotMatch(app.html(),/account-member-card/);}
guest.click('account-panel',{panel:'profile'});guest.click('auth-mode',{mode:'email'});guest.submit('auth-provider-form',{email:'private@example.test',password:'do-not-store',consent:'yes'});assert.equal(guest.values['blackstone-v2-user'],undefined);assert.ok(!JSON.stringify(guest.values).includes('do-not-store'));assert.match(guest.html(),/未保存或发送/);
assert.match(markup,/幸好还有音乐，一起听十分钟，晚点再睡吧/);assert.doesNotMatch(markup,/copy-link|复制链接|share-url/);assert.match(mobileChannels.html(),/frequency-dial/);assert.equal((mobileChannels.html().match(/class="frequency-point/g)||[]).length,5);
const desktop=session(false,store);assert.doesNotMatch(desktop.html(),/account-publish-entry/);desktop.route('#publish');assert.match(desktop.html(),/id="invite-form"/);assert.doesNotMatch(desktop.html(),/申请创作者资格/);
console.log('PASS: mobile profile panels, support without membership, cover cards, per-user album favorites, icon navigation, application draft/edit/restore, invitation gate, logout isolation, local cleanup, split personal menus and persisted profile/avatar, auth provider placeholders, five music channels, tuning marks and desktop entry. DOM rendering not tested.');
