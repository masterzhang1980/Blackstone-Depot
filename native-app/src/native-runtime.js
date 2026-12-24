import {listenerBody} from './listener-body.js';
import {createListenerSession} from './listener-session.js';
import {Capacitor, CapacitorHttp, registerPlugin, SystemBars} from '@capacitor/core';
import {App} from '@capacitor/app';
import {Share} from '@capacitor/share';
import {NativeAudio} from './player-adapter.js';
import {installListeningDock} from './listening-dock.js';
import {mountReceiver} from './receiver.js';

const origin='https://blkstone.net';
if(!Capacitor.isNativePlatform())throw new Error('This build requires the native Blackstone App.');
const platform=Capacitor.getPlatform(),plugin=registerPlugin('BlackstonePlayer');
const sharing=platform==='android'?registerPlugin('BlackstoneShare'):null;
const updates=platform==='android'?registerPlugin('BlackstoneUpdate'):null;
const fullscreen=()=>SystemBars.hide().catch(()=>{});
fullscreen();
const listenerRequest=createListenerSession(registerPlugin('BlackstoneSession'),async(path,method,data,listenerToken)=>{
    const body=await listenerBody(data);
    const response=await CapacitorHttp.request({url:origin+path,method,data:body.data,dataType:body.dataType,
      headers:{Accept:'application/json','Content-Type':body.contentType,'X-Blackstone-Client':platform,...(listenerToken?{Authorization:'Bearer '+listenerToken}:{})},
      connectTimeout:15000,readTimeout:body.dataType==='formData'?180000:25000,responseType:'json'});
    const result=typeof response.data==='string'?JSON.parse(response.data):response.data;
    return {status:response.status,data:result};
  },()=>window.dispatchEvent(new Event('blackstone-storage-warning')));
let episodes=[];
// A failed content request must never reveal the browser's bundled demo episode.
for(const channel of window.BlackstoneCatalog.channels){channel.managedContent=true;channel.episodes=[];channel.currentEpisodeId=null;}
const imageCache=new Map();
async function nativeImage(relative) {
  if(typeof relative!=='string'||!/^\/api\/content\/image\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(relative))return '';
  if(imageCache.has(relative))return imageCache.get(relative);
  try {
    const result=await CapacitorHttp.get({url:origin+relative,responseType:'arraybuffer',connectTimeout:10000,readTimeout:20000});
    const type=Object.entries(result.headers||{}).find(([name])=>name.toLowerCase()==='content-type')?.[1]?.split(';')[0];
    const data=typeof result.data==='string'?result.data.replace(/\s/g,''):'';
    if(result.status!==200||!['image/jpeg','image/png','image/webp'].includes(type)||data.length>8*1024*1024||!data||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return '';
    const url=`data:${type};base64,${data}`;
    if(imageCache.size>=30)imageCache.delete(imageCache.keys().next().value);
    imageCache.set(relative,url);return url;
  } catch {return '';}
}
async function request(path,method='GET',data) {
  const response=await CapacitorHttp.request({url:origin+path,method,data,
    headers:{Accept:'application/json','Content-Type':'application/json','X-Blackstone-Client':platform},
    connectTimeout:15000,readTimeout:25000,responseType:'json'});
  if(response.status<200||response.status>=300)throw new Error('The radio service is currently unavailable.');
  return typeof response.data==='string'?JSON.parse(response.data):response.data;
}
const audio=new NativeAudio({plugin,metadata:id=>{
  const row=episodes.find(ep=>ep.id===id);if(!row)return null;
  return {title:row.title,channel:'Blackstone Radio · '+row.number};
},session:async episodeId=>{
  const ticket=await request('/api/native/radio/session','POST',{episodeId});
  if(ticket?.url!==`${origin}/api/native/radio/episode/${episodeId}`||typeof ticket.authorization!=='string'||!Number.isFinite(ticket.expiresAt)||ticket.expiresAt<=Date.now())throw new Error('Invalid playback session.');
  return ticket;
}});
window.BlackstoneNative={audio,platform,mountReceiver,
  ...(updates?{
    interfaceReady:()=>updates.ready(),
    stageUpdate:(release,install=false)=>updates.stage({version:release.version,versionCode:release.versionCode,uiMinBuild:release.uiMinBuild,bytes:release.bytes,sha256:release.sha256,updateSignature:release.updateSignature,install}),
  }:{}),
  getAppInfo:()=>App.getInfo(),
  fetchAppRelease:()=>request('/app-release.json'),
  openUpdateDownload:url=>updates?updates.openDownload({url}):Promise.reject(new Error('Android only')),
  listenerRequest,
  async listenerSession(){const result=await this.listenerRequest('/api/listener/session').catch(()=>null);return result?.status===200?result.data?.user:null;},
  async restorePlayback(){
    const state=await audio.restore();
    if(!state)return null;
    const episode=episodes.find(row=>row.id===state.episodeId);
    if(!episode){await audio.stop();return null;}
    // A cold bookmark in another channel must not redirect a normal launch.
    // A playing service, however, owns the audio even if Android recreated the WebView.
    const playing=state.loaded!==false && state.paused===false && !state.ended;
    if(defaultRadioRoute && (playing || episode.channel==='blackstone'))this.startupRadioRoute='#radio?channel='+encodeURIComponent(episode.channel)+'&episode='+encodeURIComponent(episode.number);
    return {state,episode,playing};
  },
  async fetchContent(){
    const data=await request('/api/content');
    if(!Array.isArray(data?.episodes)||!Array.isArray(data?.products)||!Array.isArray(data?.managedChannels))throw new Error('Invalid content response.');
    episodes=data.episodes;
    const rows=[...data.episodes,...data.products];
    const covers=[...new Set(rows.map(row=>row.cover).filter(Boolean))].slice(0,30);
    const asset=value=>imageCache.get(value)||'';
    const snapshot=()=>({...data,managedChannels:window.BlackstoneCatalog.channels.map(c=>c.id),
      episodes:data.episodes.map(ep=>({...ep,cover:asset(ep.cover)})),products:data.products.map(p=>({...p,cover:asset(p.cover)}))});
    // Hand the catalog to the player before doing any artwork I/O.
    if(covers.length) setTimeout(async()=>{
      let cursor=0;
      await Promise.all(Array.from({length:3},async()=>{while(cursor<covers.length)await nativeImage(covers[cursor++]);}));
      if(episodes===data.episodes)window.dispatchEvent(new CustomEvent('blackstone-art-ready',{detail:snapshot()}));
    },0);
    return snapshot();
  },
  share:async payload=>Share.share({title:payload.title,text:payload.text,url:payload.url,dialogTitle:'Blackstone Radio'}),
  ...(sharing?{sharePoster:payload=>sharing.sharePoster(payload),savePoster:png=>sharing.savePoster({png}),copyText:text=>sharing.copyText({text})}:{}),
  sleep:deadline=>audio.setSleepTimer(deadline),
};
const defaultRadioRoute=!location.hash;
const address=new URL(location.href);address.searchParams.set('preview','mini');
if(!address.hash)address.hash='home';
history.replaceState(null,'',address);
document.documentElement.classList.add('native-app');
installListeningDock({audio,episode:id=>episodes.find(ep=>ep.id===id),english:()=>document.documentElement.lang==='en',togglePlayback:()=>window.dispatchEvent(new Event('blackstone-toggle-playback'))});
App.addListener('appStateChange',async({isActive})=>{if(isActive){fullscreen();window.dispatchEvent(new Event('blackstone-app-active'));await audio.refresh().catch(()=>{});}});
App.addListener('backButton',()=>{
  const open=document.querySelector('dialog[open]');
  if(open){open.close();return;}
  const closeEditor=document.querySelector('.post-editor [data-action="forum-compose"]');
  if(closeEditor){closeEditor.click();return;}
  if(location.hash.startsWith('#radio'))App.minimizeApp();
  else location.hash='radio';
});
App.addListener('appUrlOpen',({url})=>{
  try {const target=new URL(url);if(target.origin===origin&&/^#radio(?:\?|$)/.test(target.hash))location.hash=target.hash;}catch{}
});
