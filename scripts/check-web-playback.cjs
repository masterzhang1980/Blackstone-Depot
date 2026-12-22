// Audio/DOM simulation only. This does not verify browser autoplay policy or visual rendering.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').resolve(__dirname,'../web/app.js'),'utf8');
function session(saved={},initialHash='#radio',mini=true,feed=require('../web/messages'),options={}){
 const elements=new Map(),listeners=new Map(),values={...saved},revoked=[],effects=[];
 const timeouts=new Map();let timeoutID=0;
 let blob=0,delayed=false,completePlay,rejectNext=!!options.blockAutoplay,metadata=true,now=Date.parse('2026-11-15T23:00:00+08:00'),interval;const shared=[];
 const on=(key,fn)=>listeners.set(key,[...(listeners.get(key)||[]),fn]);
 const emit=(key,event={})=>{for(const fn of listeners.get(key)||[])fn(event);};
 const element=name=>{
  if(!elements.has(name))elements.set(name,{dataset:{},innerHTML:'',textContent:'',value:'',hidden:false,style:{},showModal(){this.open=true;},close(){this.open=false;},
   classList:{values:new Set(),add(value){this.values.add(value);},remove(value){this.values.delete(value);},toggle(value,force){if(force===undefined)force=!this.values.has(value);if(force)this.values.add(value);else this.values.delete(value);},contains(value){return this.values.has(value);}},closest:()=>null,attributes:{},setAttribute(key,value){this.attributes[key]=value;},removeAttribute(){},
   addEventListener:(event,fn)=>on(name+':'+event,fn),querySelector:element,querySelectorAll:()=>[]});
  return elements.get(name);
 };
 const audio=element('audio');Object.assign(audio,{paused:true,ended:false,currentTime:0,duration:NaN,src:'',
  removeAttribute(name){if(name==='src')this.src='';},
  load(){this.currentTime=0;this.paused=true;this.ended=false;this.duration=this.src&&metadata?120:NaN;if(Number.isFinite(this.duration))emit('audio:loadedmetadata');},
  pause(){if(!this.paused){this.paused=true;emit('audio:pause');}},
  play(){if(rejectNext){rejectNext=false;return Promise.reject({name:'NotAllowedError'});}const begin=()=>{this.paused=false;this.ended=false;emit('audio:play');};if(delayed){delayed=false;return new Promise(resolve=>{completePlay=()=>{begin();resolve();};});}begin();return Promise.resolve();}
 });
 const main=element('main'),root=element('blackstone-app');
 root.querySelectorAll=selector=>selector==='[data-action="play"]'?[element('play-button')]:[];
 class FakeAudio{constructor(src){this.src=src;this.volume=1;this.currentTime=0;this.paused=true;this.plays=0;effects.push(this);}pause(){this.paused=true;}play(){this.plays++;this.paused=false;return this.fail?Promise.reject(new Error('blocked')):Promise.resolve();}}
 root.querySelector=selector=>['#upload-form','#review-form'].includes(selector)?null:element(selector);
 const location={search:mini?'?preview=mini':'',hash:initialHash,href:'https://radio.example.test/?preview=mini#account',hostname:'radio.example.test',replace(hash){this.hash=hash;}};
 const document={documentElement:{},createTreeWalker:()=>({nextNode:()=>null}),hidden:false,getElementById:element,querySelector:s=>s==='meta[name=blackstone-playback]'?{content:options.protectedPlayback?'protected':''}:element(s),addEventListener:(event,fn)=>on('document:'+event,fn)};
 const window={BlackstoneMessages:feed,BlackstoneCommunity:require('../web/community'),BlackstoneCatalog:require('../web/catalog'),BlackstoneEpisodeNotes:require('../web/episode-notes'),scrollTo(){},addEventListener:(event,fn)=>on('window:'+event,fn)};
 class TestDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 class FakeURL extends URL{};FakeURL.createObjectURL=()=> 'blob:test-'+(++blob);FakeURL.revokeObjectURL=url=>revoked.push(url);
 const lctx={window,document,NodeFilter:{SHOW_TEXT:4}};
 for(const script of ['ui-en','radio-locale','episode-translation','translation-provider'])vm.runInNewContext(fs.readFileSync(require('node:path').resolve(__dirname,'../web/'+script+'.js'),'utf8'),lctx);
 vm.runInNewContext(source,{Audio:FakeAudio,fetch:async()=>({ok:true}),document,window,location,URLSearchParams,URL:FakeURL,Date:TestDate,Intl,navigator:{share:async payload=>{shared.push(payload);}},
  localStorage:{getItem:key=>values[key]??null,setItem:(key,value)=>{if(options.storageFail&&key==='blackstone-v2-posts')throw new Error('quota');values[key]=value;}},setTimeout:(callback,delay)=>{const id=++timeoutID;timeouts.set(id,{callback,at:now+delay});return id;},clearTimeout:id=>timeouts.delete(id),setInterval:callback=>{interval=callback;return 1;}});
 return {audio,effects,isSimple:()=>root.classList.contains("is-simple"),button:()=>element('play-button'),values,revoked,shared,advance(ms){now+=ms;interval();for(const [id,timer] of [...timeouts])if(timer.at<=now&&timeouts.delete(id))timer.callback();},card:()=>element('#share-card').innerHTML,hash:()=>location.hash,html:()=>main.innerHTML,text:selector=>element(selector).textContent,
  route(hash){location.hash=hash;emit('window:hashchange');},
  click(action,data={}){const button={dataset:{action,...data},closest:selector=>selector==='button,a'?button:null};emit('blackstone-app:click',{target:button});},
  submit(id,fields,meta={}){const form={id,dataset:meta,classList:{contains:c=>meta.classes?.includes(c)||false},elements:Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,{value}])),reportValidity:()=>true};emit('blackstone-app:submit',{target:form,preventDefault(){}});},
  images(files){emit('blackstone-app:change',{target:{id:'topic-images',files,value:''}});},
  topicInput(name,value){emit('blackstone-app:input',{target:{name,value,closest:s=>s==='#topic-form'?{}:null}});},
  file(name='episode.wav',size=100,lastModified=1){emit('blackstone-app:change',{target:{id:'listen-file',files:[{name,size,lastModified,type:'audio/wav'}]}});},
  progress(seconds){audio.currentTime=seconds;emit('audio:timeupdate');},
  hidden:selector=>element(selector).hidden,
  seek(value){const target=element('#progress');target.id='progress';target.value=value;emit('blackstone-app:input',{target});},
  pointer(type){emit((type==='pointerdown'?'blackstone-app:':'window:')+type,{target:{id:'progress'}});},
  visibility(hidden){document.hidden=hidden;emit('document:visibilitychange');},
  ended(){audio.currentTime=audio.duration;audio.ended=true;audio.paused=true;emit('audio:ended');},
  reject(){rejectNext=true;},delay(){delayed=true;},complete(){completePlay();},
  deferMetadata(){metadata=false;},metadata(){metadata=true;audio.duration=120;emit('audio:loadedmetadata');},
  pagehide(){emit('window:pagehide');}
 };
}
const settle=async()=>{await Promise.resolve();await Promise.resolve();};
const positions=app=>JSON.parse(app.values['blackstone-v2-playback-positions']||'{}');
(async()=>{
 // Neither desktop nor phone preview creates a separate channel sound track.
 for(const mini of [false,true]){
  const quiet=session({'blackstone-v2-user':JSON.stringify({name:'静音切台测试'})},'#radio',mini);
  for(const channel of ['1','2','3','4','5','0'])quiet.click('',{channel});
  await settle();assert.equal(quiet.effects.length,0,'channel switching has no tuning sound');
  assert.equal(quiet.audio.src,'assets/continuous-test/first-song.mp3');
  assert.equal(quiet.audio.paused,false,'returning to Picks starts its audio');
 }
 const entry=session({},'#home',false);await settle();
 assert.match(entry.html(),/<h1>黑石精选<\/h1>/);assert.equal(entry.audio.src,'assets/continuous-test/first-song.mp3');assert.equal(entry.audio.paused,false,'web entry starts Picks');
 entry.visibility(true);await settle();assert.equal(entry.audio.paused,false,'desktop radio can keep playing in the background');entry.visibility(false);
 entry.progress(24);entry.click('play');assert.equal(entry.audio.paused,true);
 entry.visibility(true);entry.visibility(false);await settle();assert.equal(entry.audio.paused,true,'manual pause survives foreground changes');
 entry.click('play');await settle();assert.equal(entry.audio.currentTime,24);assert.equal(entry.audio.paused,false);
 entry.route('#account');assert.equal(entry.audio.paused,true);entry.route('#radio');await settle();assert.equal(entry.audio.currentTime,24);assert.equal(entry.audio.paused,false);
 const entryRestored=session(entry.values,'#radio',false);await settle();assert.equal(entryRestored.audio.currentTime,24,'desktop restores Picks bookmark');
 const blockedEntry=session({},'#home',false,undefined,{blockAutoplay:true});await settle();
 assert.equal(blockedEntry.audio.paused,true);assert.match(blockedEntry.text('#channel-playback-feedback'),/点击播放/);
 blockedEntry.click('play');await settle();assert.equal(blockedEntry.audio.paused,false);assert.equal(blockedEntry.hidden('#channel-playback-feedback'),true);
 blockedEntry.advance(24*60*60000);assert.equal(blockedEntry.audio.paused,false,'playback continues through the former closed hours');
 blockedEntry.route('#account');blockedEntry.route('#radio');await settle();assert.equal(blockedEntry.audio.paused,false);
 const published=session({},'#radio',false,undefined,{protectedPlayback:true});await settle();
 assert.equal(published.audio.src,'/api/radio/blackstone-001');
 assert.equal(published.audio.paused,false);
 published.click('share');assert.match(published.card(),/全天开放，随时点播/);assert.doesNotMatch(published.card(),/api\/radio/);
 assert.equal(blockedEntry.effects.length,0);
 const app=session({'blackstone-v2-user':JSON.stringify({name:'续播听众'})});assert.equal(app.text('#channel-playback-feedback'),'');
 app.file('blackstone.wav');await settle();assert.equal(app.audio.currentTime,0);assert.equal(app.audio.paused,false);
 app.progress(37);app.route('#radio?channel=jazz');await settle();assert.equal(app.audio.paused,true);assert.equal(positions(app)['续播听众:blackstone:第001期'].position,37);
 app.file('jazz.wav',120);await settle();assert.equal(app.audio.currentTime,0);app.progress(12);
 app.route('#radio?channel=blackstone');await settle();assert.equal(app.audio.currentTime,37);assert.equal(app.audio.paused,false);
 app.route('#account');assert.equal(app.audio.paused,true);app.route('#radio');await settle();assert.equal(app.audio.currentTime,37);assert.equal(app.audio.paused,false);
 app.progress(54);app.visibility(true);assert.equal(app.audio.paused,true);app.visibility(false);await settle();assert.equal(app.audio.currentTime,54);assert.equal(app.audio.paused,false);
 app.click('play');assert.equal(app.audio.paused,true);app.visibility(true);app.visibility(false);await settle();assert.equal(app.audio.paused,true,'manual pause survives visibility changes');
 app.click('play');await settle();app.route('#radio?channel=jazz');await settle();assert.equal(app.audio.currentTime,12);
 app.ended();assert.equal(positions(app)['续播听众:jazz:第001期'].position,0);app.click('play');await settle();assert.equal(app.audio.currentTime,0);
 app.progress(19);app.advance(24*60*60000);assert.equal(app.audio.paused,false);
 app.route('#radio?channel=blackstone');await settle();assert.equal(app.audio.currentTime,54);app.pagehide();assert.equal(app.audio.paused,true);
 // Checkpoints survive page recreation; local file access must be reselected by the user.
 const restored=session(app.values);assert.equal(restored.audio.src,'assets/continuous-test/first-song.mp3');restored.file('blackstone.wav');await settle();assert.equal(restored.audio.currentTime,54);
 restored.file('different.wav');await settle();assert.equal(restored.audio.currentTime,0,'replacement recording starts at zero');
 // Metadata can arrive after selection; an interrupted pending restore must not overwrite the saved position.
 const delayed=session(app.values);delayed.deferMetadata();delayed.file('blackstone.wav');await settle();delayed.route('#radio?channel=jazz');assert.equal(positions(delayed)['续播听众:blackstone:第001期:blackstone.wav:100:1'].position,54);
 delayed.route('#radio?channel=blackstone');delayed.metadata();await settle();assert.equal(delayed.audio.currentTime,54);
 // Autoplay rejection retains the checkpoint and exposes a manual play fallback.
 const blocked=session(app.values);blocked.reject();blocked.file('blackstone.wav');await settle();assert.equal(blocked.audio.paused,true);assert.match(blocked.text('#channel-playback-feedback'),/点击播放/);blocked.click('play');await settle();assert.equal(blocked.audio.currentTime,54);assert.equal(blocked.audio.paused,false);
 // A late play event after navigation cannot restart audio on the account page.
 blocked.route('#account');blocked.delay();blocked.route('#radio');blocked.route('#account');blocked.complete();await settle();assert.equal(blocked.audio.paused,true);
 // Logging out saves the old owner's checkpoint and detaches audio before the guest returns.
 const owner=session({'blackstone-v2-user':JSON.stringify({name:'夜行者'})});owner.file();await settle();owner.progress(29);owner.click('logout');assert.equal(owner.audio.paused,true);assert.equal(positions(owner)['夜行者:blackstone:第001期'].position,29);owner.route('#radio');await settle();assert.equal(owner.audio.currentTime,0);
 owner.click('clear-local');assert.deepEqual(positions(owner),{});assert.equal(owner.audio.paused,true);assert.ok(owner.revoked.length>0);
 // A shared deep link cannot load audio until a local demo identity is created; blackstone stays open.
 const guest=session({},'#radio?channel=instrumental');assert.match(guest.html(),/channel-login-gate/);guest.file();await settle();assert.equal(guest.audio.src,'');guest.click('play');assert.equal(guest.hash(),'account');guest.route('#account');guest.submit('account-form',{nickname:'受邀朋友',consent:'yes'});assert.equal(guest.hash(),'radio?channel=instrumental');guest.route('#'+guest.hash());assert.doesNotMatch(guest.html(),/channel-login-gate/);assert.match(guest.html(),/INSTRUMENTAL \/ AMBIENT/);
 const anonymous=session();anonymous.file('free.wav');await settle();assert.equal(anonymous.audio.paused,false);anonymous.route('#radio?channel=jazz');assert.equal(anonymous.audio.paused,true);assert.match(anonymous.html(),/channel-login-gate/);anonymous.click('share');assert.match(anonymous.card(),/幸好还有音乐，一起听十分钟，晚点再睡吧/);anonymous.click('',{share:'system'});await settle();assert.equal(anonymous.shared[0].url,'https://radio.example.test/?preview=mini#radio?channel=jazz');assert.equal(anonymous.shared[0].text,'幸好还有音乐，一起听十分钟，晚点再睡吧');
 const timer=session();timer.file();await settle();timer.progress(31);timer.click('sleep-set',{minutes:'15'});timer.advance(16*60000);assert.equal(timer.audio.paused,true);assert.equal(positions(timer)['guest:blackstone:第001期'].position,31);timer.route('#account');timer.route('#radio');assert.equal(timer.audio.paused,true);timer.click('play');await settle();assert.equal(timer.audio.paused,false);assert.equal(timer.audio.currentTime,31);timer.click('sleep-set',{minutes:'30'});timer.click('sleep-cancel');timer.advance(31*60000);assert.equal(timer.audio.paused,false);timer.click('clear-audio-cache');assert.equal(timer.audio.paused,true);assert.ok(timer.revoked.length>0);assert.equal(positions(timer)['guest:blackstone:第001期'].position,31);
 const expired=session({'blackstone-v2-sleep-deadline':'1'});expired.file();await settle();assert.equal(expired.audio.paused,true);expired.click('play');await settle();assert.equal(expired.audio.paused,false);
 const cleanup=session({'blackstone-v2-user':JSON.stringify({name:'我'}),'blackstone-v2-favorites':JSON.stringify([{owner:'我',channel:'jazz'},{owner:'其他',channel:'jazz'}]),'blackstone-v2-posts':JSON.stringify([{id:'other-note',author:'其他',text:'保留',replies:[{author:'我',text:'删除'},{author:'其他',text:'保留'}]}]),'blackstone-v2-review-draft':JSON.stringify({creator:'其他',title:'保留'})});cleanup.route('#account');cleanup.click('delete-account-confirm');assert.ok(JSON.parse(cleanup.values['blackstone-v2-user']));cleanup.click('delete-account-request');cleanup.click('delete-account-cancel');cleanup.click('delete-account-confirm');assert.ok(JSON.parse(cleanup.values['blackstone-v2-user']));cleanup.click('delete-account-request');cleanup.click('delete-account-confirm');assert.equal(JSON.parse(cleanup.values['blackstone-v2-user']),null);assert.deepEqual(JSON.parse(cleanup.values['blackstone-v2-favorites']),[{owner:'其他',channel:'jazz'}]);assert.equal(JSON.parse(cleanup.values['blackstone-v2-posts'])[0].replies.length,1);assert.equal(JSON.parse(cleanup.values['blackstone-v2-review-draft']).creator,'其他');
 // The tuning scale remains visible; elapsed time opens a temporary seek control.
 const compact=session({'blackstone-v2-user':JSON.stringify({name:'进度听众'})});
 assert.match(compact.html(),/id="seek-controls" hidden/);assert.doesNotMatch(compact.html(),/id="episode-needle"/);assert.match(compact.html(),/class="frequency-track"/);
 compact.click('seek-toggle');assert.equal(compact.hidden('#seek-controls'),false);compact.advance(6000);assert.equal(compact.hidden('#seek-controls'),true,'idle controls collapse');
 compact.file('seek.wav');await settle();compact.progress(12);compact.click('seek-toggle');compact.pointer('pointerdown');compact.seek(75);compact.advance(7000);assert.equal(compact.hidden('#seek-controls'),false,'dragging keeps controls open');assert.equal(compact.audio.currentTime,90);assert.equal(positions(compact)['进度听众:blackstone:第001期'].position,90);compact.pointer('pointerup');compact.advance(2499);assert.equal(compact.hidden('#seek-controls'),false);compact.advance(1);assert.equal(compact.hidden('#seek-controls'),true);assert.equal(compact.audio.paused,false,'collapsing does not pause playback');
 compact.click('seek-toggle');compact.seek(200);assert.equal(compact.audio.currentTime,120);compact.seek(50);assert.equal(compact.audio.currentTime,60);compact.click('seek-close');assert.equal(compact.hidden('#seek-controls'),true);
 compact.click('seek-toggle');compact.route('#radio?channel=jazz');assert.equal(compact.hidden('#seek-controls'),true);compact.route('#radio?channel=blackstone');await settle();assert.equal(compact.audio.currentTime,60,'seeking retains per-channel resume');compact.click('seek-toggle');compact.visibility(true);assert.equal(compact.hidden('#seek-controls'),true);compact.visibility(false);await settle();compact.advance(24*60*60000);compact.seek(10);assert.equal(compact.audio.currentTime,12,'seeking works through the former closed hours');
 // Focus changes presentation without restarting or seeking the existing source.
 const focus=session({'blackstone-v2-user':JSON.stringify({name:'简洁测试'})});focus.file('focus.wav');await settle();focus.progress(34);
 const focusSrc=focus.audio.src;focus.click('simple-mode');assert.equal(focus.isSimple(),true);assert.equal(focus.audio.currentTime,34);assert.equal(focus.audio.src,focusSrc);assert.equal(focus.audio.paused,false);assert.equal(focus.effects.length,0);
 focus.click('seek-toggle');focus.seek(50);assert.equal(focus.audio.currentTime,60);focus.click('play');assert.equal(focus.audio.paused,true);
 focus.click('simple-mode');assert.equal(focus.isSimple(),false);focus.click('simple-mode');assert.equal(focus.audio.paused,true);assert.equal(focus.audio.currentTime,60);
 focus.route('#messages');assert.equal(focus.isSimple(),false);assert.match(focus.html(),/暂时没有新消息/);assert.match(focus.html(),/站内消息后台待接入/);
 focus.click('simple-mode');focus.route('#'+focus.hash());await settle();assert.equal(focus.isSimple(),true);assert.equal(focus.audio.currentTime,60);focus.route('#account');assert.equal(focus.isSimple(),false);
 const lockedFocus=session({},'#radio?channel=instrumental');lockedFocus.click('simple-mode');assert.equal(lockedFocus.isSimple(),false);assert.equal(lockedFocus.hash(),'account');assert.equal(lockedFocus.audio.src,'');
 const feed={connected:true,items:[{id:'notice-1',title:'<夜里的来信>',body:'<script>alert(1)</script>',date:'2026-11-15'},{id:'notice-2',title:'第二封',body:'节目更新'},{id:3,title:'invalid',body:'invalid'}]};
 const inbox=session({'blackstone-v2-user':JSON.stringify({name:'消息甲'})},'#messages',true,feed);assert.match(inbox.html(),/&lt;夜里的来信&gt;/);assert.doesNotMatch(inbox.html(),/invalid/);assert.equal(inbox.hidden('.mini-bottom-nav .message-dot'),false);
 inbox.click('message-open',{id:'missing'});assert.equal(inbox.values['blackstone-v2-message-reads'],undefined);inbox.click('message-open',{id:'notice-1'});assert.match(inbox.html(),/&lt;script&gt;alert/);assert.doesNotMatch(inbox.html(),/<script>/);assert.deepEqual(JSON.parse(inbox.values['blackstone-v2-message-reads'])['消息甲'],['notice-1']);
 inbox.click('message-back');inbox.click('message-open',{id:'notice-2'});assert.equal(inbox.hidden('.mini-bottom-nav .message-dot'),true);
 const otherInbox=session({...inbox.values,'blackstone-v2-user':JSON.stringify({name:'消息乙'})},'#messages',true,feed);assert.equal(otherInbox.hidden('.mini-bottom-nav .message-dot'),false);
 const restoredInbox=session(inbox.values,'#messages',true,feed);assert.equal(restoredInbox.hidden('.mini-bottom-nav .message-dot'),true);restoredInbox.click('clear-local');assert.deepEqual(JSON.parse(restoredInbox.values['blackstone-v2-message-reads']),{});
 inbox.route('#account');inbox.click('delete-account-request');inbox.click('delete-account-confirm');assert.equal(JSON.parse(inbox.values['blackstone-v2-message-reads'])['消息甲'],undefined);
 // Forum boards are independent from the listening channel and preserve playback.
 const notebookPosts=['news','originals'].flatMap(channel=>Array.from({length:5},(_,i)=>({id:channel+'-'+i,channel,author:'留言测试',text:channel+' 留言 '+i,date:'11/24',likes:5-i,liked:false,replies:[]})));
 const notebookStore={'blackstone-v2-user':JSON.stringify({name:'留言测试'}),'blackstone-v2-posts':JSON.stringify(notebookPosts)};
 const board=session(notebookStore,'#radio',false);await settle();board.progress(25);const playingSource=board.audio.src;
 assert.doesNotMatch(board.html(),/events-teaser|LIVE \/ 演出信息/,'homepage has no event promotion');
 for(const old of ['blackstone','jazz','hiphop','retro','instrumental']){
  board.route('#community?channel='+old);assert.match(board.html(),/<h1>黑石音乐社区<\/h1>/);const boardNav=board.html().match(/<nav class="board-nav"[\s\S]*?<\/nav>/)?.[0]||'';assert.equal((boardNav.match(/<a /g)||[]).length,5);assert.match(board.html(),/aria-label="站内搜索"/);
 }
 for(const channel of ['news','originals']){
  board.route('#community?channel='+channel);const ids=Array.from(board.html().matchAll(/data-post-id="([^"]+)"/g),m=>m[1]);assert.equal(ids.length,5);assert.ok(ids.every(id=>id.startsWith(channel+'-')));assert.equal(board.audio.src,playingSource);assert.equal(board.audio.currentTime,25);assert.equal(board.audio.paused,false);
 }
 board.route('#community?channel=news');board.click('',{like:'originals-0'});assert.equal(board.values['blackstone-v2-posts'],notebookStore['blackstone-v2-posts']);
 board.click('',{like:'news-0'});let savedNotes=JSON.parse(board.values['blackstone-v2-posts']);assert.equal(savedNotes.find(p=>p.id==='news-0').likes,6);
 board.click('',{pin:'news-4'});assert.equal(JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.id==='news-4').pinnedAt,0,'public cannot pin');
 board.route('#community?channel=news&post=news-0');board.submit('',{text:'错版回复'},{classes:['reply-form'],post:'originals-0'});assert.equal(JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.id==='originals-0').replies.length,0);
 board.submit('',{text:'一起听'},{classes:['reply-form'],post:'news-0'});assert.equal(JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.id==='news-0').replies[0].text,'一起听');assert.equal(board.audio.paused,false);
 board.click('play');assert.equal(board.audio.paused,true);board.route('#community?channel=collection');board.route('#radio');await settle();assert.equal(board.audio.paused,true,'forum return preserves manual pause');
 board.route('#community-admin?channel=news');board.click('',{pin:'originals-4'});for(const id of ['news-4','news-3','news-2','news-1'])board.click('',{pin:id});savedNotes=JSON.parse(board.values['blackstone-v2-posts']);assert.equal(savedNotes.filter(p=>p.channel==='news'&&p.pinnedAt).length,3);
 board.click('',{communityChannel:'originals'});board.click('',{pin:'originals-4'});assert.equal(JSON.parse(board.values['blackstone-v2-posts']).filter(p=>p.channel==='originals'&&p.pinnedAt).length,1);
 board.route('#community?channel=collection');board.click('forum-compose');board.topicInput('title','唱片架的一角');board.topicInput('text','认真听完一面。');board.click('',{forumSort:'latest'});assert.match(board.html(),/唱片架的一角/,'draft survives rerenders');
 board.submit('topic-form',{title:'唱片架的一角',text:'认真听完一面。'},{board:'collection'});let created=JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.channel==='collection');assert.ok(created);assert.equal(created.replies.length,0);
 board.route('#community?channel=collection');
 assert.match(board.html(),/唱片架的一角/);
 assert.match(board.html(),/data-forum-sort="latest"/);
 assert.doesNotMatch(board.html(),/\d+\s*篇帖子/,'community filters omit post totals');
 board.route('#community-admin?channel=collection');board.submit('',{destination:'news'},{classes:['move-post-form'],post:created.id});savedNotes=JSON.parse(board.values['blackstone-v2-posts']);assert.equal(savedNotes.find(p=>p.id===created.id).channel,'news');assert.equal(savedNotes.filter(p=>p.id===created.id).length,1);
 board.route('#community?channel=collection&post='+created.id);assert.match(board.html(),/这篇帖子已移除/);board.route('#community?channel=news&post='+created.id);assert.match(board.html(),/认真听完一面/);
 board.route('#community?channel=events');assert.doesNotMatch(board.html(),/data-action="forum-compose"|id="topic-form"/);board.submit('topic-form',{title:'普通用户发演出',text:'不应该保存'},{board:'events'});assert.ok(!JSON.parse(board.values['blackstone-v2-posts']).some(p=>p.title==='普通用户发演出'));
 board.route('#community-admin?channel=events');board.click('forum-compose');board.submit('topic-form',{title:'测试演出',text:'演出介绍',when:'2026-12-01T20:00',venue:'测试城市 / 测试场地',lineup:'测试乐队',ticket:'https://example.com/tickets'},{board:'events'});const concert=JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.channel==='events');assert.ok(concert);
 board.route('#community?channel=events&post='+concert.id);assert.match(board.html(),/测试城市/);assert.doesNotMatch(board.html(),/reply-form/,'events remain announcements');board.submit('',{text:'不在公告里回复'},{classes:['reply-form'],post:concert.id});assert.equal(JSON.parse(board.values['blackstone-v2-posts']).find(p=>p.id===concert.id).replies.length,0);
 const blockedForum=session(notebookStore,'#community?channel=collection',false,undefined,{storageFail:true});blockedForum.click('forum-compose');blockedForum.topicInput('title','保留草稿');blockedForum.topicInput('text','空间不足也保留');blockedForum.submit('topic-form',{title:'保留草稿',text:'空间不足也保留'},{board:'collection'});assert.match(blockedForum.text('#toast'),/未保存/);blockedForum.click('',{forumSort:'latest'});assert.match(blockedForum.html(),/保留草稿/);assert.equal(blockedForum.values['blackstone-v2-posts'],notebookStore['blackstone-v2-posts']);blockedForum.images([{type:'image/svg+xml',size:100}]);assert.match(blockedForum.text('#toast'),/JPG/);
 const reopened=session(board.values,'#radio?channel=jazz',false);assert.doesNotMatch(reopened.html(),/data-post-id=/);assert.match(reopened.html(),/想说几句/);
 const guestManager=session({...board.values,'blackstone-v2-user':'null'},'#community-admin',false);const before=guestManager.values['blackstone-v2-posts'];guestManager.click('',{pin:'jazz-4'});guestManager.submit('',{destination:'blackstone'},{classes:['move-post-form'],post:created.id});assert.equal(guestManager.values['blackstone-v2-posts'],before);
 const desktop=session({'blackstone-v2-user':JSON.stringify({name:'网页听众'})},'#radio?channel=jazz',false);desktop.file();desktop.click('play');await settle();assert.equal(desktop.audio.paused,false);desktop.click('logout');assert.equal(desktop.audio.paused,true);assert.match(desktop.html(),/channel-login-gate/);
 console.log('PASS: focus playback/seek/pause/exit and access gate, inbox escaping/read persistence/owner isolation/cleanup, silent channel switches, desktop Picks entry autoplay and blocked autoplay fallback, play/pause resume, collapsed seek, auto-hide, uninterrupted dragging, seek/resume and mobile web first-play zero, forum board isolation, legacy migration, local editor gating, moves preserving replies, editor-only events, quota/draft preservation, independent radio playback, per-episode resume, page return, visibility, manual pause, end/restart, all-day access, persisted bookmarks, metadata delay, autoplay fallback, late play cancellation, owner isolation, invited-listener gates, login return, share targets/copy, timer expiry/cancel, scoped identity deletion and desktop logout. Browser rendering not tested.');
})().catch(error=>{console.error(error);process.exitCode=1;});
