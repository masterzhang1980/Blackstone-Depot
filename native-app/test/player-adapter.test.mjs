import {test as nodeTest} from 'node:test';
import assert from 'node:assert/strict';
import {NativeAudio} from '../src/player-adapter.js';

const id='40a7c731-e9d8-441c-b68a-391709264140',other='d612d46b-fb6c-434a-8f6d-6a93722f5f00';
const source=id=>'/api/radio/episode/'+id;
const test=(name,run)=>nodeTest(name,{timeout:2000},run);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function setup({session,clock,nativeState={},bookmarks={},registration}={}){
  const calls=[];let listener;
  let state={episodeId:'',paused:true,position:0,duration:120,ended:false,...nativeState};
  const plugin={
    async addListener(_,callback){listener=callback;if(registration)await registration;return {remove(){}};},
    async load(options){calls.push(['load',options]);state={...state,episodeId:options.episodeId,paused:true,loaded:true,position:options.position??bookmarks[options.episodeId]??0};bookmarks[options.episodeId]=state.position;return state;},
    async play(){calls.push(['play']);state={...state,paused:false};return state;},
    async pause(){calls.push(['pause']);state={...state,paused:true};return state;},
    async stop(){calls.push(['stop']);state={...state,episodeId:'',paused:true,loaded:false,sleepDeadline:0};return state;},
    async seek({position}){calls.push(['seek',position]);state={...state,position};return state;},
    async setVolume({volume}){calls.push(['volume',volume]);},
    async getState(){return state;},async setSleepTimer(options){calls.push(['sleep',options]);state={...state,sleepDeadline:options.deadline};return state;},
  };
  const now=clock||(()=>1000);
  const audio=new NativeAudio({plugin,metadata:()=>({title:'First episode',channel:'Select'}),now,
    session:session||(async(episodeId)=>({url:'https://blkstone.net/api/native/radio/episode/'+episodeId,authorization:'test-token',expiresAt:now()+3600000}))});
  return {audio,plugin,calls,bookmarks,state:()=>state,setState:s=>{state={...state,...s};return state;},emit:s=>listener(s),settle:async()=>{await audio._loading.catch(()=>{});await audio._serial;await audio._pausing;}};
}
test('native play/pause/seek and state events drive one player',async()=>{
  const {audio,calls,emit,settle}=setup();let played=0,metadata=0;
  audio.addEventListener('play',()=>played++);audio.addEventListener('loadedmetadata',()=>metadata++);
  audio.src=source(id);audio.load();await audio.play();
  assert.equal(audio.paused,false);assert.equal(played,1);assert.equal(metadata,1);
  audio.currentTime=37;await settle();assert.deepEqual(calls.find(c=>c[0]==='seek'),['seek',37]);
  audio.pause();await settle();assert.equal(audio.paused,true);
  emit({episodeId:id,position:52,duration:120,paused:false});assert.equal(audio.currentTime,52);assert.equal(audio.paused,false);
  emit({episodeId:other,position:3,duration:1,paused:true});assert.equal(audio.currentTime,52);
  await audio.setSleepTimer(123456);assert.deepEqual(calls.at(-1),['sleep',{deadline:123456}]);
});
test('slow stale load cannot replace a newer programme',async()=>{
  let resolveFirst;const pending=new Promise(r=>resolveFirst=r);
  const {audio,calls}=setup({session:async episodeId=>{if(episodeId===id)await pending;return {url:'https://blkstone.net/api/native/radio/episode/'+episodeId,authorization:'t',expiresAt:3600000};}});
  audio.src=source(id);audio.load();const first=audio._loading;
  audio.src=source(other);audio.load();await audio.play();resolveFirst();await first;
  assert.equal(calls.filter(c=>c[0]==='load').length,1);assert.equal(calls.find(c=>c[0]==='load')[1].episodeId,other);
});
test('pause during a pending load cancels autoplay',async()=>{
  let resolve;const pending=new Promise(r=>resolve=r);
  const {audio,calls}=setup({session:async()=>{await pending;return {url:'https://blkstone.net/api/native/radio/episode/'+id,authorization:'t',expiresAt:3600000};}});
  audio.src=source(id);audio.load();const play=audio.play();audio.pause();resolve();await play;
  assert.equal(calls.some(c=>c[0]==='play'),false);
});
test('URL boundary rejects external, local and obsolete default audio',async()=>{
  for(const url of ['https://other.example/api/radio/episode/'+id,'file:///private/song.mp3','/api/radio/blackstone-001',source(id)+'?token=x']){
    const {audio,calls}=setup();audio.src=url;audio.load();await assert.rejects(audio.play());assert.equal(calls.some(c=>c[0]==='load'),false);
  }
});
test('expired session is renewed at current position',async()=>{
  let now=0;const {audio,calls}=setup({clock:()=>now});audio.src=source(id);audio.load();await audio.play();
  audio.apply({episodeId:id,position:46,duration:120,paused:true});now=3600001;await audio.play();
  assert.equal(calls.filter(c=>c[0]==='load').length,2);assert.equal(calls.filter(c=>c[0]==='load').at(-1)[1].position,46);assert.equal(audio.paused,false);
});
test('pause is sent immediately while a native seek is unresolved',async()=>{
  const {audio,calls}=setup();audio.src=source(id);audio.load();await audio.play();
  const started=deferred(),seek=deferred();
  audio.plugin.seek=()=>{started.resolve();return seek.promise;};
  audio.currentTime=50;await started.promise;
  await audio.pause();assert.equal(calls.at(-1)[0],'pause');assert.equal(audio.paused,true);
  seek.resolve();await audio._serial;
});

test('stop cancels a load waiting for listener registration',async()=>{
  const registration=deferred();const {audio,calls}=setup({registration:registration.promise});
  audio.src=source(id);const loading=audio.load();await turn();
  audio.removeAttribute('src');await audio.load();
  registration.resolve();await loading;
  assert.deepEqual(calls.map(c=>c[0]),['stop']);assert.equal(audio.episodeId,'');
});

test('pause cancels expired-token renewal before native load, retaining its checkpoint',async()=>{
  const renewal=deferred(),started=deferred();let now=0,requests=0;
  const {audio,calls,setState}=setup({clock:()=>now,session:async()=>{
    if(++requests===2){started.resolve();await renewal.promise;}
    return {url:'https://blkstone.net/api/native/radio/episode/'+id,authorization:'t'+requests,expiresAt:now+3600000};
  }});
  audio.src=source(id);audio.load();await audio.play();
  audio.apply(setState({episodeId:id,position:46,duration:120,paused:true}));now=3600001;
  const playing=audio.play();await started.promise;await audio.pause();renewal.resolve();await playing;
  assert.equal(audio.currentTime,46);assert.equal(audio.paused,true);
  assert.equal(calls.filter(c=>c[0]==='load').length,1);assert.equal(calls.filter(c=>c[0]==='play').length,1);
  await audio.play();assert.equal(requests,3);assert.equal(audio.currentTime,46);assert.equal(audio.paused,false);
});

test('pause during native renewal load cannot restart playback',async()=>{
  let now=0;const f=setup({clock:()=>now});const {audio,plugin,calls}=f;
  audio.src=source(id);audio.load();await audio.play();
  audio.apply({episodeId:id,position:46,duration:120,paused:true});now=3600001;
  const started=deferred(),release=deferred(),load=plugin.load;
  plugin.load=async options=>{started.resolve();await release.promise;return load(options);};
  const playing=audio.play();await started.promise;await audio.pause();release.resolve();await playing;
  assert.equal(audio.paused,true);assert.equal(f.state().paused,true);
  assert.equal(calls.filter(c=>c[0]==='play').length,1);
  assert.equal(calls.filter(c=>c[0]==='load').at(-1)[1].position,46);
});

test('failed renewal and subsequent reload preserve the known position',async()=>{
  let now=0,requests=0;const {audio,calls}=setup({clock:()=>now,session:async()=>{
    if(++requests===2)throw new Error('offline');
    return {url:'u',authorization:'t',expiresAt:now+3600000};
  }});
  audio.src=source(id);audio.load();await audio.play();
  audio.apply({episodeId:id,position:46,duration:120,paused:true});now=3600001;
  await assert.rejects(audio.play(),/offline/);assert.equal(audio.currentTime,46);
  await audio.load();await audio.play();
  assert.equal(calls.filter(c=>c[0]==='load').at(-1)[1].position,46);assert.equal(audio.currentTime,46);
});

test('a late play response and event cannot undo pause',async()=>{
  const f=setup(),{audio,plugin,calls,emit}=f;audio.src=source(id);await audio.load();
  const started=deferred(),release=deferred();let played=0;audio.addEventListener('play',()=>played++);
  plugin.play=async()=>{calls.push(['play']);started.resolve();return release.promise;};
  const playing=audio.play();await started.promise;await audio.pause();
  const late=f.setState({paused:false});emit(late);assert.equal(audio.paused,true);
  release.resolve(late);await playing;
  assert.equal(audio.paused,true);assert.equal(f.state().paused,true);assert.equal(played,0);
  assert.equal(calls.filter(c=>c[0]==='pause').length,2);
});

test('resume waits for every outstanding pause even if they finish out of order',async()=>{
  const f=setup(),{audio,plugin,calls}=f;audio.src=source(id);audio.load();await audio.play();
  const first=deferred(),second=deferred();let pauses=0;
  plugin.pause=async()=>{await (++pauses===1?first.promise:second.promise);return f.setState({paused:true});};
  const pause1=audio.pause(),pause2=audio.pause(),playing=audio.play();
  second.resolve();await turn();assert.equal(calls.filter(c=>c[0]==='play').length,1);
  first.resolve();await Promise.all([pause1,pause2,playing]);
  assert.equal(calls.filter(c=>c[0]==='play').length,2);assert.equal(audio.paused,false);assert.equal(f.state().paused,false);
});

test('restore adopts a running service without writes or token renewal',async()=>{
  const live={episodeId:other,paused:false,loaded:true,position:86,duration:240,volume:.27,sleepDeadline:123456};
  const {audio,calls}=setup({nativeState:live,session:async()=>{throw Error('must not renew');}});
  const restored=await audio.restore();assert.equal(restored.episodeId,other);
  assert.equal(audio.src,source(other));assert.equal(audio.currentTime,86);assert.equal(audio.paused,false);
  assert.equal(audio.volume,.27);assert.equal(audio.sleepDeadline,123456);
  audio.removeAttribute('src');await audio.load();await audio.play();
  assert.deepEqual(calls,[]);assert.equal(audio.currentTime,86);assert.equal(audio.src,source(other));
});

test('initial detach before restore does not pause or stop the native service',async()=>{
  const {audio,calls}=setup({nativeState:{episodeId:id,paused:false,position:86,loaded:true}});
  await audio.pause();audio.removeAttribute('src');await audio.load();
  await audio.restore();assert.deepEqual(calls,[]);assert.equal(audio.paused,false);assert.equal(audio.currentTime,86);
});

test('first load defers to native saved position instead of overwriting it with zero',async()=>{
  const {audio,calls,bookmarks}=setup({bookmarks:{[id]:86}});
  audio.src=source(id);await audio.load();
  assert.equal(Object.hasOwn(calls.find(c=>c[0]==='load')[1],'position'),false);
  assert.equal(audio.currentTime,86);assert.equal(bookmarks[id],86);
});

test('failed first session does not turn an unknown native bookmark into zero on retry',async()=>{
  let requests=0;const {audio,calls}=setup({bookmarks:{[id]:86},session:async()=>{
    if(++requests===1)throw Error('offline');return {url:'u',authorization:'t',expiresAt:3600000};
  }});
  audio.src=source(id);await assert.rejects(audio.load(),/offline/);await audio.load();
  assert.equal(Object.hasOwn(calls.find(c=>c[0]==='load')[1],'position'),false);assert.equal(audio.currentTime,86);
});

test('resume of unloaded native restoration obtains a fresh token at the restored position',async()=>{
  let sessions=0;const {audio,calls}=setup({nativeState:{episodeId:id,loaded:false,paused:true,position:86},session:async()=>{
    sessions++;return {url:'u',authorization:'fresh-token',expiresAt:3600000};
  }});
  await audio.restore();await audio.play();
  assert.equal(sessions,1);const options=calls.find(c=>c[0]==='load')[1];
  assert.equal(options.position,86);assert.equal(options.authorization,'fresh-token');assert.equal(audio.paused,false);
});

test('restore cannot overwrite a user selection made during its pending snapshot',async()=>{
  const f=setup(),{audio,plugin}=f,snapshot=deferred(),started=deferred();
  plugin.getState=()=>{started.resolve();return snapshot.promise;};
  const restoring=audio.restore();await started.promise;
  audio.src=source(other);await audio.load();snapshot.resolve({episodeId:id,position:86,paused:false});
  assert.equal(await restoring,null);assert.equal(audio.episodeId,other);assert.equal(audio.src,source(other));
});

test('restore prefers a newer native event over an older snapshot',async()=>{
  const {audio,plugin,emit}=setup(),snapshot=deferred(),started=deferred();
  plugin.getState=()=>{started.resolve();return snapshot.promise;};
  const restoring=audio.restore();await started.promise;
  emit({episodeId:other,position:90,paused:false,loaded:true});
  snapshot.resolve({episodeId:id,position:86,paused:true});await restoring;
  assert.equal(audio.episodeId,other);assert.equal(audio.currentTime,90);assert.equal(audio.paused,false);
});

test('stale foreground refresh cannot undo a newer pause',async()=>{
  const {audio,plugin}=setup();audio.src=source(id);audio.load();await audio.play();
  const snapshot=deferred(),started=deferred();plugin.getState=()=>{started.resolve();return snapshot.promise;};
  const refreshing=audio.refresh();await started.promise;await audio.pause();
  snapshot.resolve({episodeId:id,position:20,paused:false});await refreshing;assert.equal(audio.paused,true);
});

test('source removal after explicit restored-player resume still stops the service',async()=>{
  const {audio,calls}=setup({nativeState:{episodeId:id,paused:true,position:86,loaded:false}});
  await audio.restore();await audio.play();audio.removeAttribute('src');await audio.load();
  assert.equal(calls.at(-1)[0],'stop');assert.equal(audio.episodeId,'');assert.equal(audio.paused,true);
});

test('stop cancels an in-flight native load without reviving its state or sleep timer',async()=>{
  const {audio,plugin,calls}=setup(),started=deferred(),pending=deferred();
  await audio.setSleepTimer(123456);
  plugin.load=()=>{started.resolve();return pending.promise;};
  const stop=plugin.stop;plugin.stop=async()=>{pending.reject(Error('cancelled'));return stop();};
  audio.src=source(id);const loading=audio.load();await started.promise;
  audio.removeAttribute('src');await audio.load();await assert.rejects(loading,/cancelled/);
  assert.equal(audio.error,null);assert.equal(audio.episodeId,'');assert.equal(audio.paused,true);
  assert.equal(calls.filter(c=>c[0]==='sleep').length,1);
});

test('a later explicit play survives compensation for a cancelled native play',async()=>{
  const {audio,plugin,calls}=setup();audio.src=source(id);await audio.load();
  const started=deferred(),pending=deferred(),play=plugin.play;let first=true;
  plugin.play=()=>{if(first){first=false;started.resolve();return pending.promise;}return play();};
  const old=audio.play();await started.promise;await audio.pause();const latest=audio.play();
  pending.resolve({episodeId:id,paused:false,position:20,duration:120});
  await Promise.all([old,latest]);assert.equal(audio.paused,false);assert.equal(calls.at(-1)[0],'play');
});

test('explicit resume retries a failed renewal without a UI reload',async()=>{
  let now=0,requests=0;const {audio,calls,setState}=setup({clock:()=>now,session:async()=>{
    if(++requests===2)throw Error('offline');return {url:'u',authorization:'t'+requests,expiresAt:now+3600000};
  }});
  audio.src=source(id);audio.load();await audio.play();
  audio.apply(setState({position:46,paused:true}));now=3600001;
  await assert.rejects(audio.play(),/offline/);await audio.play();
  assert.equal(requests,3);assert.equal(audio.paused,false);
  assert.equal(calls.filter(c=>c[0]==='load').at(-1)[1].position,46);
});

test('stop immediately hides adopted playback and clears JS/native sleep deadlines',async()=>{
  const {audio,plugin,calls,state}=setup({nativeState:{episodeId:id,position:86,paused:false,loaded:true,sleepDeadline:123456}});
  await audio.restore();
  const stopped=deferred(),nativeStop=plugin.stop,events=[];
  plugin.stop=async()=>{await stopped.promise;return nativeStop();};
  for(const name of ['pause','timeupdate'])audio.addEventListener(name,()=>events.push([name,audio.src,audio.episodeId,audio.sleepDeadline]));
  const stopping=audio.stop();
  assert.equal(audio.paused,true);assert.equal(audio.currentTime,0);assert.equal(audio.sleepDeadline,0);
  assert.deepEqual(events,[['pause','','',0],['timeupdate','','',0]]);
  stopped.resolve();await stopping;assert.equal(state().sleepDeadline,0);
  audio.src=source(other);await audio.load();
  assert.equal(calls.filter(c=>c[0]==='sleep').at(-1)[1].deadline,0);
  assert.equal(state().sleepDeadline,0);assert.equal(audio.sleepDeadline,0);
});

test('stop emits timeupdate when already paused so an existing dock can hide',async()=>{
  const {audio}=setup({nativeState:{episodeId:id,position:86,paused:true,loaded:true}});
  await audio.restore();const events=[];
  for(const name of ['pause','timeupdate'])audio.addEventListener(name,()=>events.push(name));
  await audio.stop();assert.deepEqual(events,['timeupdate']);assert.equal(audio.src,'');
});
