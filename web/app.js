(()=>{
 'use strict';
 // Email-link secrets live only in this closure, never in markup or persisted state.
 let emailLink=null;
 // OTPs and reset passwords survive transient renders only in this closure.
 let emailDraft={purpose:null,code:'',password:'',confirmPassword:''};
 function clearEmailDraft(){emailDraft={purpose:null,code:'',password:'',confirmPassword:''};}
 function captureEmailLink(){
  const [page,query='']=location.hash.slice(1).split('?'),params=new URLSearchParams(query);
  if(page!=='account'||(!params.has('verify')&&!params.has('reset')))return false;
  const kind=params.has('reset')?'reset':'verify',values=params.getAll(kind);
  const valid=values.length===1&&!(params.has('verify')&&params.has('reset'))&&/^[0-9a-f]{64}$/.test(values[0]);
  clearEmailDraft();
  emailLink={kind,token:valid?values[0]:'',invalid:!valid};
  history.replaceState(history.state,'',location.pathname+location.search+'#account');
  return true;
 }
 captureEmailLink();
 const catalog=window.BlackstoneCatalog;
 const episodeNotes=window.BlackstoneEpisodeNotes||{},appPreview=new URLSearchParams(location.search).get('preview')==='mini',miniPreview=appPreview||!!window.BlackstoneNative||!!window.matchMedia?.('(max-width:700px), (max-width:1200px) and (pointer:coarse)').matches;
 const availableChannels=catalog.channels;
 const stationShortName=c=>c.name.replace(/频道$/,'');
 const root=document.getElementById('blackstone-app'),main=document.getElementById('main');
 const native=window.BlackstoneNative;
 const listenerApi=async(path,method='GET',data)=>{
  const options={method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Blackstone-Listener':'1'}};
  if(data instanceof FormData)options.body=data;
  else if(data!==undefined){options.headers['Content-Type']='application/json';options.body=JSON.stringify(data);}
  const response=native?await native.listenerRequest(path,method,data):await fetch(path,options);
  const result=response?.data??await response.json().catch(()=>({}));
  if((response?.status||200)<200||(response?.status||200)>=300)throw new Error(result.error||'SERVICE_UNAVAILABLE');
  return result;
 };
 const audio=native?.audio||document.getElementById('audio');
 const protectedPlayback=document.querySelector('meta[name=blackstone-playback]')?.content==='protected';
 function clearChannelSamples(channel){Object.assign(channel,{managedContent:true,episodes:[],currentEpisodeId:null,episode:'暂无节目',title:'等待主持人上传节目',description:'',status:'暂无节目',tracks:[],picks:[],reserveIds:[]});}
 // Published server records are authoritative; samples must not flash or return on failure.
 if(protectedPlayback||native)for(const channel of catalog.channels)clearChannelSamples(channel);
 const $=selector=>root.querySelector(selector);
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const storage={get(key,fallback){try{return JSON.parse(localStorage.getItem('blackstone-v2-'+key))??fallback;}catch{return fallback;}},set(key,value){try{localStorage.setItem('blackstone-v2-'+key,JSON.stringify(value));return true;}catch{return false;}}};
 const locale=window.BlackstoneRadioLocale,communityModel=window.BlackstoneCommunity;

 let language=storage.get('radio-language',/^zh\b/i.test(navigator.language||'zh')?'zh':'en');
 const english=()=>language==='en';
 const translation=window.BlackstoneTranslation;
 const verbatim=s=>`<span translate="no">${escape(s)}</span>`;
 const draftField=(draft,key)=>`<span translate="no" data-draft-id="${escape(draft.id)}" data-field="${key}" data-en="${escape(draft[key+'En']||draft[key])}" data-original="${escape(draft[key])}">${escape(translation.label(draft,key,english()))}</span>`;
 const translationJobs=new Set();
 function syncLanguage(){
  document.documentElement.lang=english()?'en':'zh-CN';
  document.title=english()?'Blackstone Radio · Knew you’d be awake':'黑石电台 — 就知道你睡不着';
  const languageLabel=english()?'Switch to Chinese':'切换到英文 / Switch to English';
  const headerLanguage=$('#radio-language');
  headerLanguage.hidden=miniPreview;
  headerLanguage.setAttribute('aria-label',languageLabel);
  $('#mobile-radio-language')?.setAttribute('aria-label',languageLabel);
  if(state.page==='store' && window.BlackstoneContent)main.innerHTML=store();
  locale.apply(root,english());appUpdates?.render();
  if(state.page==='radio')native?.mountReceiver?.($('.receiver'),audio,storage,english());
  for(const el of root.querySelectorAll('[data-original][data-en]'))el.textContent=english()?el.dataset.en:el.dataset.original;
 }
 function englishEditor(d){if(!translation.needs(d))return '';const busy=translationJobs.has(d.id);return `<section id="english-editor" aria-live="polite"><h3>英文版</h3><p class="hint">${busy?'正在生成英文版…':d.titleEn?'英文版已保存':d.translationFailed?'自动翻译不可用，可重试或手动填写。':'原文已保存'}</p>${busy?'':`<form id="english-form" class="form-stack"><label class="field">英文标题<input required maxlength="8000" name="titleEn" lang="en" value="${escape(d.titleEn||'')}"></label><label class="field">英文简介<textarea required maxlength="8000" name="descriptionEn" lang="en">${escape(d.descriptionEn||'')}</textarea></label><div class="button-row"><button class="line-button" type="submit">保存英文版</button><button class="quiet-button" type="button" data-action="translate-draft">重新翻译</button></div></form>`}</section>`;}
 async function generateEnglish(d){if(!d||!drafts.includes(d)||translationJobs.has(d.id))return;translationJobs.add(d.id);render();
  try{const patch=await translation.generate(d,window.translateEpisodeText);Object.assign(d,patch,{translationFailed:false});}catch{d.translationFailed=true;}finally{translationJobs.delete(d.id);}
  if(!drafts.includes(d))return;storage.set('drafts',drafts);if(state.result===d&&state.page==='publish')render();else if(state.page==='radio'||state.accountPanel==='publications') {for(const el of root.querySelectorAll('[data-draft-id]'))if(el.dataset.draftId===d.id){el.dataset.en=d[el.dataset.field+'En']||el.dataset.original;el.textContent=english()?el.dataset.en:el.dataset.original;}}
 }
 const ui=text=>english()?locale.translate(text):text;
 const profileAvatars=[{"id": "stone", "label": "黑石", "file": "brand-tile-v4.png"}, {"id": "night", "label": "夜色", "file": "blackstone-covers/library-favorites.png"}, {"id": "echo", "label": "回声", "file": "blackstone-covers/library-history.png"}, {"id": "dusk", "label": "微光", "file": "blackstone-covers/library-notes.png"}];
 const savedUser=storage.get('user',null);
 const state={simpleMode:false,selectedMessage:null,communityChannel:'all',topicId:null,forumComposer:false,forumSort:'latest',communitySearchOpen:false,communityQuery:'',communitySearchTerm:'',communitySearchResults:[],communitySearchLoading:false,communitySearchError:'',communitySearchMore:false,communitySearchPage:0,topicDrafts:{},imageBusy:false,seekOpen:false,accountMenu:false,authMode:'register',authFeedback:'',authBusy:false,authEmail:'',authDisplayName:'',authConsent:false,emailConfig:null,emailConfigFailed:false,emailCooldowns:{},pendingWelcomeEmail:'',authOverride:false,profileDraft:null,profileFeedback:'',profileError:false,profileBusy:false,logoutBusy:false,profileWelcome:false,deletionError:'',sleepDeadline:0,sleepExpired:false,appearance:'graphite',accountPanel:'overview',editingProgram:null,publicationKind:'text',mobileArchive:null,episodeId:null,page:'home',channel:0,collection:'current',expanded:false,entered:false,user:savedUser&&savedUser.accountType==='listener'&&typeof savedUser.id==='string'?{...savedUser,name:savedUser.id,displayName:savedUser.displayName||'',bio:savedUser.bio||'',avatar:profileAvatars.some(a=>a.id===savedUser.avatar)||/^[A-Za-z0-9_-]{16}$/.test(savedUser.avatar)?savedUser.avatar:'stone'}:null,returnTo:'account',localURL:'',localName:'',sourceChannel:null,publishFile:null,publishValues:{title:'',description:'',channel:'jazz'},result:null,reply:null,notesExpanded:false,composer:false,replyDrafts:{}};
 state.sleepDeadline=Math.max(0,Number(storage.get('sleep-deadline',0))||0);state.appearance=['graphite','sky','amber'].includes(storage.get('appearance','graphite'))?storage.get('appearance','graphite'):'graphite';
 const savedPosts=storage.get('posts',[]),savedDrafts=storage.get('drafts',[]);
 let posts=(protectedPlayback||native)?[]:communityModel.normalize(savedPosts);
 let drafts=Array.isArray(savedDrafts)?savedDrafts.filter(p=>p&&typeof p.title==='string'&&typeof p.creator==='string').slice(0,50):[];
 if((protectedPlayback||native)&&!storage.get('draft-cleanup-v1.28',false)){
  if(!savedDrafts.length||storage.set('drafts-before-v1.28',savedDrafts)){
   if(storage.set('drafts',[])){drafts=[];storage.set('draft-cleanup-v1.28',true);}
  }
 }
 const savedApplications=storage.get('creator-applications',[]);
 let applications=Array.isArray(savedApplications)?savedApplications.filter(a=>a&&typeof a.creator==='string'&&typeof a.concept==='string').slice(0,50):[];
 let favorites=storage.get('favorites',[]),listenHistory=storage.get('listen-history',[]);
 favorites=Array.isArray(favorites)?favorites.filter(f=>f&&catalog.channels.some(c=>c.id===f.channel)).slice(0,200):[];
 listenHistory=Array.isArray(listenHistory)?listenHistory.filter(f=>f&&catalog.channels.some(c=>c.id===f.channel)).slice(0,200):[];
 const messageFeed=window.BlackstoneMessages||{connected:false,items:[]};
 let notices=(Array.isArray(messageFeed.items)?messageFeed.items:[]).filter(item=>item&&typeof item.id==='string'&&typeof item.title==='string'&&typeof item.body==='string').slice(0,100);
 let messageReads=storage.get('message-reads',{});if(!messageReads||Array.isArray(messageReads)||typeof messageReads!=='object')messageReads={};
 const readMessages=()=>serverCommunity?notices.filter(item=>item.read).map(item=>item.id):(Array.isArray(messageReads[state.user?.name||'guest'])?messageReads[state.user?.name||'guest']:[]);
 const unreadMessages=()=>serverCommunity?inboxUnread:notices.filter(item=>!readMessages().includes(item.id)).length;
 const serverCommunity=protectedPlayback||!!native;
 let publisherAccount='',publisherAccess=null,publisherError='',publisherLoading=false,publisherRefreshRequested=false,hostApplicationBusy=false,hostApplicationError='';
 async function loadPublisher(force=false){
  const id=state.user?.id;if(!id)return;
  if(publisherLoading){if(force)publisherRefreshRequested=true;return;}
  if(!force&&publisherAccount===id&&publisherAccess)return;
  const changedAccount=publisherAccount!==id;
  publisherAccount=id;publisherLoading=true;publisherError='';if(changedAccount)publisherAccess=null;
  if(state.page==='publish')render();
  try{const result=await listenerApi('/api/listener/publishing');if(state.user?.id===id)publisherAccess=result;}
  catch(error){if(state.user?.id===id){publisherAccess=null;publisherError=socialError(error);}}
  finally{publisherLoading=false;if(['publish','account'].includes(state.page))render();const refresh=publisherRefreshRequested&&!!state.user?.id;publisherRefreshRequested=false;if(refresh)loadPublisher(true);}
 }
 document.addEventListener('click',e=>{if(e.target.closest('[data-action=publisher-retry]'))loadPublisher(true);});
 function hostApplicationConcept(form){
  const value=name=>form.elements[name].value.trim();
  return [`昵称:${listenerName()}`,`主持:${value('hostName')}`,`节目:${value('programName')}`,`简介:${value('programDescription')}`,`风格:${value('musicStyle')}`,`每期:${value('episodeDuration')}`,`更新:${value('updateFrequency')}`,`自我介绍:${value('selfIntroduction')}`].join('；');
 }
 function updateHostApplicationCount(form){
  const count=$('#host-application-count');if(!count)return;
  const length=hostApplicationConcept(form).length;count.textContent=english()?`Application details ${length}/200 characters`:`申请信息 ${length}/200 字`;
  count.classList.toggle('error',length>200);
 }
 async function submitHostApplication(form){
  if(hostApplicationBusy||!state.user||!form.reportValidity())return;
  const file=form.elements.audio.files?.[0],errorNode=$('#host-application-error'),button=form.querySelector('[type=submit]');
  const concept=hostApplicationConcept(form);
  if(concept.length>200){hostApplicationError='申请文字合计不超过200字，请精简后再提交。';if(errorNode)errorNode.textContent=hostApplicationError;return;}
  if(!file||file.size<1||!(/\.mp3$/i.test(file.name)||file.type==='audio/mpeg')){hostApplicationError='请上传有效的 MP3 试播音频。';if(errorNode)errorNode.textContent=hostApplicationError;return;}
  if(file.size>100*1024*1024){hostApplicationError='试播音频不能超过 100 MB。';if(errorNode)errorNode.textContent=hostApplicationError;return;}
  const owner=state.user.id;hostApplicationBusy=true;hostApplicationError='';if(button){button.disabled=true;button.textContent='正在发送申请…';}if(errorNode)errorNode.textContent='';
  try{
   const data=new FormData();data.set('channel',form.elements.channel.value);data.set('concept',concept);data.set('audio',file,file.name);
   await listenerApi('/api/inbox','POST',data);
   if(state.user?.id!==owner)return;
   publisherAccess={...(publisherAccess||{}),canUpload:false,channels:[],applicationPending:true};
   hostApplicationError='';announce('申请已通过站内信送达暗地。确认并开通频道后，入口会变为发布电台。');render();
  }catch(error){
   if(state.user?.id!==owner)return;
   hostApplicationError=socialError(error);if(errorNode)errorNode.textContent=hostApplicationError;
   if(button){button.disabled=false;button.textContent='提交申请给暗地';}
  }finally{hostApplicationBusy=false;}
 }
 let communityLoading=false,communityError='',communityPage=0,communityMore=false,communitySequence=0,communitySearchSequence=0,communityWriting=false;
 let boardModerators={},minePosts=[],mineLoading=false,mineError='',minePage=0,mineMore=false;
 let inboxQuery=null; // null closes search; an empty string shows every loaded message.
 let inboxLoading=false,inboxError='',inboxPage=0,inboxMore=false,inboxUnread=0,inboxSequence=0,lastInboxCheck=0;
 let episodeConfirmationBusy=false;
 const socialError=error=>({LOGIN_REQUIRED:'请先登录。',ACCOUNT_BANNED:'账号已被封禁，请联系管理员。',ACCOUNT_MUTED:'账号目前被禁言，暂时不能发布或互动。'})[error.message]||error.message;
 // Keep just one short-lived first page, never persistent or shared across accounts.
 let frontPage=null,frontRequest=null,frontEpoch=0,frontIdle=false;
 const frontFresh=()=>frontPage&&Date.now()-frontPage.at<30000&&frontPage.owner===state.user?.id;
 const boardRequest=(board,sort,page)=>listenerApi('/api/community?'+new URLSearchParams({board,sort,page}));
 function invalidateForum(){frontEpoch++;frontPage=null;frontRequest=null;}
 function fetchFront(){
  if(frontRequest)return frontRequest;
  const epoch=frontEpoch,owner=state.user?.id;
  frontRequest=boardRequest('all','latest',0).then(data=>{
   if(!Array.isArray(data.posts))throw Error('未能读取帖子。');
   if(epoch===frontEpoch&&owner===state.user?.id)frontPage={at:Date.now(),data,owner};
   return data;
  }).finally(()=>{if(epoch===frontEpoch)frontRequest=null;});
  return frontRequest;
 }
 function warmForum(){
  if(!serverCommunity||frontIdle||frontFresh()||frontRequest||window.navigator?.connection?.saveData)return;
  frontIdle=true;
  const run=()=>{
   frontIdle=false;
   if(document.hidden||!['home','radio'].includes(state.page)||frontFresh()||frontRequest||communityWriting)return;
   fetchFront().catch(()=>{});
  };
  if(window.requestIdleCallback)window.requestIdleCallback(run,{timeout:1600});else setTimeout(run,350);
 }
 function applyBoard(data,board,page){
  if(!Array.isArray(data.posts))throw Error('未能读取帖子。');
  const incoming=communityModel.normalize(data.posts);
  posts=[...posts.filter(p=>page?!incoming.some(n=>n.id===p.id):!inBoard(p,board)),...incoming];
  communityPage=page;communityMore=!!data.hasMore;boardModerators=data.moderators||boardModerators;
 }
 async function loadCommunity(more=false,pulled=false){
  if(!serverCommunity)return;
  const key=++communitySequence,board=state.communityChannel,id=state.topicId,page=more?communityPage+1:0;
  const sort=state.forumSort,front=!id&&!page&&board==='all'&&sort==='latest';
  if(!id&&!page&&(pulled||!front))invalidateForum();
  communityLoading=true;communityError='';
  if(!pulled&&['community','book'].includes(state.page))render();
  try{
   const result=await (id?listenerApi('/api/community/post?'+new URLSearchParams({id})):front?fetchFront():boardRequest(board,sort,page));
   if(key!==communitySequence)return;
   if(id)posts=[...posts.filter(p=>p.id!==id),...communityModel.normalize([result.post])];
   else applyBoard(result,board,page);
   if(pulled)announce('帖子已更新');
  }catch(error){
   if(key!==communitySequence)return;
   if(id){posts=posts.filter(p=>p.id!==id);invalidateForum();}
   if(pulled||(more&&posts.some(p=>inBoard(p,board))))announce('更新失败，已保留原有帖子。');
   else communityError=socialError(error);
  }finally{
   if(key===communitySequence){communityLoading=false;if(['community','book'].includes(state.page))render();}
  }
 }
 function canPullForum(){
  return serverCommunity&&!postSheet?.open&&['community','book'].includes(state.page)&&!state.topicId&&!state.forumComposer&&!state.communitySearchTerm&&!state.communitySearchOpen&&!communityWriting&&!contentEdit;
 }
 let forumDrag=null,refreshBadge=null;
 // The dock is outside the feed. Keep it still when the feed follows the finger.
 let forumOffset=0,forumReturn=null;
 function moveForum(distance,holding=false){
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const feed=main.querySelector('.community-page');if(!feed)return;
  forumReturn?.cancel();forumReturn=null;
  forumOffset=holding?46:Math.min(distance,72)*.64+44*(1-Math.exp(-Math.max(0,distance-72)/110));
  feed.style.transition=holding?'transform 160ms ease-out':'none';
  feed.style.transform='translate3d(0,'+forumOffset+'px,0)';
  refreshBadge.style.setProperty('--pull-offset',Math.round(forumOffset/2)+'px');
  refreshBadge.classList.toggle('is-refreshing',holding);
 }
 function endForumPull(animate=true){
  forumDrag=null;refreshBadge?.remove();refreshBadge=null;
  if(!forumOffset)return;
  // A completed request renders a fresh feed. Animate that element, not the detached one.
  const feed=main.querySelector('.community-page'),from=forumOffset;
  forumOffset=0;
  if(!feed)return;
  feed.style.removeProperty('transition');feed.style.removeProperty('transform');
  if(animate&&feed.animate){
   forumReturn=feed.animate([{transform:'translate3d(0,'+from+'px,0)'},{transform:'translate3d(0,0,0)'}],
    {duration:280,easing:'cubic-bezier(.2,.85,.32,1)'});
   forumReturn.onfinish=()=>{forumReturn=null;};
  }
 }
 function showForumPull(label){
  if(!refreshBadge){refreshBadge=document.createElement('div');refreshBadge.className='forum-refresh-status';refreshBadge.setAttribute('role','status');document.body.append(refreshBadge);}
  if(refreshBadge.textContent!==label)refreshBadge.textContent=label;
 }
 function atForumTop(){return window.scrollY<=0&&main.scrollTop<=0&&root.scrollTop<=0;}
 main.addEventListener('touchstart',event=>{
  if(forumDrag)endForumPull();
  if(communityLoading||!canPullForum()||!atForumTop()||event.touches.length!==1||!event.target.closest('.community-page')||event.target.closest('input,textarea,select,dialog,iframe,[contenteditable]'))return;
  const t=event.touches[0];forumDrag={x:t.clientX,y:t.clientY,ready:false,active:false};
 },{passive:true});
 main.addEventListener('touchmove',event=>{
  if(!forumDrag)return;
  if(event.touches.length!==1||!atForumTop()||!canPullForum()||communityLoading){endForumPull();return;}
  const t=event.touches[0],dy=t.clientY-forumDrag.y,dx=Math.abs(t.clientX-forumDrag.x);
  if(!forumDrag.active&&Math.max(dx,Math.abs(dy))<6)return;
  if(dy<=0||dx>dy){endForumPull();return;}
  if(event.cancelable)event.preventDefault();
  forumDrag.active=true;forumDrag.ready=dy>=72;
  showForumPull(forumDrag.ready?'松开更新':'下拉更新');
  moveForum(dy);
 },{passive:false});
 main.addEventListener('touchend',async event=>{
  if(!forumDrag)return;
  const ready=forumDrag.ready&&!event.touches.length&&atForumTop()&&canPullForum()&&!communityLoading;
  if(!ready){endForumPull();return;}
  forumDrag=null;showForumPull('正在更新…');moveForum(0,true);const badge=refreshBadge;
  try{await loadCommunity(false,true);}finally{if(badge===refreshBadge)endForumPull();}
 },{passive:true});
 main.addEventListener('touchcancel',()=>{if(forumDrag)endForumPull();},{passive:true});
 function resetCommunitySearch(){
  communitySearchSequence++;state.communityQuery='';state.communitySearchTerm='';state.communitySearchResults=[];state.communitySearchLoading=false;state.communitySearchError='';state.communitySearchMore=false;state.communitySearchPage=0;
 }
 async function searchCommunity(query,more=false){
  const term=String(query??state.communityQuery).trim();if(!term){announce(ui('请输入搜索内容。'));return;}
  if(more&&state.communitySearchLoading)return;
  state.communityQuery=term;state.communitySearchTerm=term;state.communitySearchLoading=true;state.communitySearchError='';state.topicId=null;state.forumComposer=false;
  const key=++communitySearchSequence,page=more?state.communitySearchPage+1:0;render();
  try{
   let incoming,hasMore=false;
   if(serverCommunity){const result=await listenerApi('/api/community/search?'+new URLSearchParams({q:term,page}));if(key!==communitySearchSequence)return;incoming=communityModel.normalize(result.posts).filter(visualCommunityPost);hasMore=!!result.hasMore;}
   else{const needle=term.toLocaleLowerCase();incoming=communityModel.normalize(posts.filter(p=>!p.episode&&visualCommunityPost(p)&&feedBoards.includes(p.channel)&&[p.title,p.text,p.event?.venue,p.event?.lineup].some(value=>String(value||'').toLocaleLowerCase().includes(needle))).sort((a,b)=>b.createdAt-a.createdAt));}
   if(key!==communitySearchSequence)return;
   state.communitySearchResults=more?[...state.communitySearchResults,...incoming]:incoming;state.communitySearchPage=page;state.communitySearchMore=hasMore;
  }catch(error){if(key===communitySearchSequence)state.communitySearchError=socialError(error);}
  finally{if(key===communitySearchSequence){state.communitySearchLoading=false;if(state.page==='community')render();}}
 }
 async function loadMine(more=false){
  if(!serverCommunity||!state.user||mineLoading)return;const owner=state.user.id,page=more?minePage+1:0;mineLoading=true;mineError='';render();
  try{const result=await listenerApi('/api/community?'+new URLSearchParams({mine:'1',page,sort:'latest'}));if(state.user?.id!==owner)return;minePosts=more?[...minePosts,...communityModel.normalize(result.posts)]:communityModel.normalize(result.posts);minePage=page;mineMore=!!result.hasMore;}
  catch(error){mineError=socialError(error);}finally{mineLoading=false;if(state.page==='account')render();}
 }
 async function loadInbox(more=false){
  if(!serverCommunity||!state.user||inboxLoading)return;
  const owner=state.user.id,key=++inboxSequence,page=more?inboxPage+1:0;inboxLoading=true;inboxError='';lastInboxCheck=Date.now();if(state.page==='messages')render();
  try{const result=await listenerApi('/api/inbox?'+new URLSearchParams({page}));if(key!==inboxSequence||state.user?.id!==owner)return;
   const incoming=result.messages.map(item=>({...item,date:new Date(item.createdAt).toLocaleString(english()?'en-US':'zh-CN')}));
   notices=more?[...notices,...incoming]:incoming;inboxUnread=result.unreadCount;inboxPage=page;inboxMore=!!result.hasMore;
  }catch(error){if(key===inboxSequence)inboxError=socialError(error);}
  finally{inboxLoading=false;if(key===inboxSequence){if(state.page==='messages')render();else header();}}
 }
 function clearSocialAccount(){inboxQuery=null;state.topicDrafts={};invalidateForum();if(serverCommunity){posts=[];communityMore=false;resetCommunitySearch();}contentEdit=null;noteDrafts.clear();inboxSequence++;notices=[];inboxUnread=0;inboxError='';minePosts=[];mineError='';minePage=0;mineMore=false;}
 async function writeCommunity(input,onSuccess){
  if(communityWriting)return;if(!state.user){authRequired(location.hash.slice(1));return;}
  communityWriting=true;render();
  try{const result=await listenerApi('/api/community','POST',input);invalidateForum();await onSuccess?.(result);if(!['post','reply'].includes(input.action)&&['community','book'].includes(state.page))await loadCommunity();}
  catch(error){announce(socialError(error));}
  finally{communityWriting=false;render();}
 }
 async function openMessage(id){
  const item=notices.find(row=>row.id===id);if(!item)return;
  state.selectedMessage=id;render();if(miniPreview)window.scrollTo({top:0,behavior:'instant'});if(item.read)return;
  try{await listenerApi('/api/inbox','POST',{id});if(!item.read){item.read=true;inboxUnread=Math.max(0,inboxUnread-1);}if(state.page==='messages')render();}
  catch(error){announce('未能保存已读状态：'+socialError(error));}
 }

 const programSources=new Map();
 let playbackPositions=storage.get('playback-positions',{});if(!playbackPositions||Array.isArray(playbackPositions)||typeof playbackPositions!=='object')playbackPositions={};
 // Only remember channel choices for this listening session. Positions remain
 // in the existing listener + episode + recording-specific checkpoints.
 const sessionEpisodes=new Map();
 let resumeAfterNavigation=false;
 let loadedProgramKey=null,pendingSeek=null,playRequest=0,resumeOnVisible=false,playbackFeedback='',nativeRestoredPlaying=false;
 let nativeContentReady=!native,nativeListenerReady=!native,nativeStartupTarget=null,nativeStartupPlaybackPending=false,nativeStartupPlaybackStarted=false;
 const programKey=(index=state.channel)=>{const c=catalog.channels[index];return c.id+':'+(c.managedContent?(state.episodeId||preferredEpisodeId(c)||'unpublished'):c.episode);};
 const defaultProgram=protectedPlayback
  ?{url:'/api/radio/blackstone-001',name:'黑石精选 · 第001期',fingerprint:'blackstone-001',protected:true}
  :{url:'assets/continuous-test/first-song.mp3',name:'第001期首曲试听',fingerprint:'satie-gymnopedie-no-1-kevin-macleod'};
 const defaultProgramKey=programKey(0);
 let removedPreview=false,listeningSessionIssuedAt=Date.now(),sessionRefresh=null,nextSessionAttempt=0;
 const getProgram=key=>programSources.get(key)||(!catalog.channels[0].managedContent&&key===defaultProgramKey&&(protectedPlayback||!removedPreview)?defaultProgram:null);
 const sessionRefreshInterval=20*60*1000;
 function renewListeningSession(){
  if(native)return; // The native player obtains its own episode-scoped session.
  if(!protectedPlayback||Date.now()-listeningSessionIssuedAt<sessionRefreshInterval)return;
  if(!sessionRefresh){
   sessionRefresh=fetch('/api/radio/session',{method:'POST',credentials:'same-origin',cache:'no-store'})
    .then(response=>{if(response.ok)listeningSessionIssuedAt=Date.now();})
    .catch(()=>{}).finally(()=>{sessionRefresh=null;});
  }
  return sessionRefresh;
 }
 const progressKey=key=>(state.user?.name||'guest')+':'+key;
 const metrics={views:catalog.channels.map(()=>0),seconds:catalog.channels.map(()=>0),switches:0};
 let seekTimer,seekDragging=false,splashTimer,toastTimer,lastTick=Date.now(),lastTunedChannel=0;
 function episodeEntries(channel){
  if(Array.isArray(channel.episodes)&&(channel.episodes.length||channel.managedContent))return channel.episodes;
  return [{id:channel.currentEpisodeId||'001',label:channel.episode||'第001期',title:channel.title||'筹备中',description:channel.description||'',status:channel.status||'筹备中'}];
 }
 function orderedEpisodes(channel){return [...episodeEntries(channel)].sort((a,b)=>String(a.number||a.id).localeCompare(String(b.number||b.id),'en',{numeric:true}));}
 function preferredEpisodeId(channel){return orderedEpisodes(channel)[0]?.id||null;}
 function selectedEpisode(channel){const entries=orderedEpisodes(channel),requested=state.episodeId;return entries.find(ep=>ep.id===requested)||entries[0];}
 function episodeChannel(channel){const episode=selectedEpisode(channel)||{},trackIds=Array.isArray(episode.trackIds)?episode.trackIds:[],tracks=trackIds.map(id=>channel.tracks.find(track=>track.id===id)).filter(Boolean);return {...channel,episode:episode.label||channel.episode,currentEpisodeId:episode.id,title:channel.managedContent?(english()?(episode.titleEn||episode.title):episode.title)||'节目准备中':episode.title||channel.title,description:channel.managedContent?(english()?(episode.descriptionEn||episode.description):episode.description)||'':episode.description||channel.description,hostName:channel.managedContent?episode.host:channel.hostName,hostNameEn:channel.managedContent?episode.hostEn:channel.hostNameEn,tracks:tracks.length?tracks:channel.tracks,picks:tracks.length?trackIds:channel.picks};}
 const current=()=>episodeChannel(catalog.channels[state.channel]);
 const avatarSource=(id=state.user?.avatar)=> /^[A-Za-z0-9_-]{16}$/.test(id)?(native?'https://blkstone.net':'')+'/api/listener/avatar/'+id:'assets/'+(profileAvatars.find(a=>a.id===id)||profileAvatars[0]).file;
 const listenerName=()=>state.user?.displayName||'听众';
 const authorName=entry=>entry.author===state.user?.id?listenerName():(entry.authorName||entry.author);
 function acceptListener(user){
  // Migrate only the legacy nickname stored alongside this same account ID.
  const previous=storage.get('user',null),old=previous?.name;
  if(previous?.id===user.id&&old&&old!==user.id){
   favorites=favorites.map(item=>({...item,owner:item.owner===old?user.id:item.owner}));
   listenHistory=listenHistory.map(item=>({...item,owner:item.owner===old?user.id:item.owner}));
   posts=posts.map(p=>({...p,...(p.author===old?{author:user.id,authorName:user.displayName}:{}),replies:p.replies.map(r=>({...r,...(r.author===old?{author:user.id,authorName:user.displayName}:{})}))}));
   drafts=drafts.map(d=>({...d,creator:d.creator===old?user.id:d.creator}));
   applications=applications.map(a=>({...a,creator:a.creator===old?user.id:a.creator}));
   if(messageReads[old]){messageReads[user.id]=messageReads[old];delete messageReads[old];}
   for(const key of Object.keys(playbackPositions))if(key.startsWith(old+':')){const next=user.id+key.slice(old.length);if(!playbackPositions[next])playbackPositions[next]=playbackPositions[key];delete playbackPositions[key];}
   const review=storage.get('review-draft',null);if(review?.creator===old)storage.set('review-draft',{...review,creator:user.id});
   for(const [key,value] of Object.entries({favorites,'listen-history':listenHistory,posts,drafts,'creator-applications':applications,'message-reads':messageReads,'playback-positions':playbackPositions}))storage.set(key,value);
  }
  const changedUser=state.user?.id!==user.id;if(changedUser)clearSocialAccount();
  state.user={...user,name:user.id};storage.set('user',state.user);if(serverCommunity)loadInbox();
 }
 function profileDraft(){
  if(!state.profileDraft||state.profileDraft.id!==state.user.id)state.profileDraft={id:state.user.id,displayName:state.user.displayName||'',bio:state.user.bio||'',avatar:state.user.avatar||'stone'};
  return state.profileDraft;
 }
 function logoutButton(){
  return state.user?`<button class="account-logout line-button" type="button" data-action="logout" ${state.logoutBusy||state.profileBusy?'disabled':''}>${state.logoutBusy?'正在退出…':'退出登录'}</button>`:'';
 }
 function deletionView(){
  const en=english(), busy=state.logoutBusy||state.profileBusy?'disabled':'';
  const help='<a href="mailto:'+window.BlackstonePrivacy.contact+'">'+window.BlackstonePrivacy.contact+'</a>';
  const intro=en?'This permanently deletes your Blackstone Radio account, profile, posts, images, comments, replies, likes, reports and personal messages. All devices will be signed out.':'注销后，黑石电台将永久删除你的账号、个人资料、帖子、配图、留言、回复、点赞、举报记录和个人站内信，所有设备将退出登录。';
  const local=en?'Favorites, history, progress and drafts for this account will be cleared on this device. Clear local data on other devices separately.':'本设备上与该账号关联的收藏、收听记录、播放进度和草稿会一并清除。其他设备上的本地记录需分别清理。';
  return `<section class="deletion-view" translate="no">
   <p class="account-panel-intro">${intro}</p><p>${local}</p>
   ${state.user?`<form id="delete-listener" class="form-stack" aria-busy="${state.logoutBusy}">
    <strong>${escape(state.user.email)}</strong>
    <label class="field">${en?'Current password':'当前密码'}<input name="currentPassword" type="password" autocomplete="current-password" maxlength="128" required ${busy}></label>
    <label class="check-field"><input type="checkbox" name="confirmDeletion" required ${busy}><span>${en?'I understand this cannot be undone.':'我已了解，注销后账号和内容无法恢复。'}</span></label>
    <p role="alert" class="delete-error">${escape(state.deletionError?ui(state.deletionError):'')}</p>
    <button type="submit" class="primary-button" ${busy}>${state.logoutBusy?(en?'Processing…':'处理中…'):(en?'Permanently delete my account':'确认永久注销账号')}</button>
    <button class="quiet-button" type="button" data-action="account-overview" ${busy}>${en?'Cancel':'取消'}</button>
   </form>`:`<p>${en?'Sign in, verify your password and confirm deletion here. No app installation is required.':'请先登录要注销的账号，再输入当前密码并确认注销。网页端无需安装 App。'}</p>
   <button type="button" class="primary-button" data-action="delete-login">${en?'Sign in to delete account':'登录后注销账号'}</button>`}
   <p>${en?'Need help accessing your account? Contact Noir (暗地):':'无法登录或需要协助？请联系暗地：'} ${help}</p>
   <a href="#legal">${en?'Privacy policy':'隐私政策'} ↗</a></section>`;
 }
 function clearOwnedData(id){
  favorites=favorites.filter(item=>item.owner!==id);
  listenHistory=listenHistory.filter(item=>item.owner!==id);
  drafts=drafts.filter(item=>item.creator!==id);
  applications=applications.filter(item=>item.creator!==id);
  if(storage.get('review-draft',null)?.creator===id)storage.set('review-draft',null);
  delete messageReads[id];
  for(const key of Object.keys(playbackPositions))if(key.startsWith(id+':'))delete playbackPositions[key];
  const strip=list=>list.filter(item=>item?.author!==id).map(item=>Array.isArray(item?.replies)?{...item,replies:item.replies.filter(reply=>reply?.author!==id)}:item);
  posts=strip(posts);
  const localPosts=storage.get('posts',[]);
  for(const [key,value] of Object.entries({favorites,'listen-history':listenHistory,posts:Array.isArray(localPosts)?strip(localPosts):[],drafts,'creator-applications':applications,'message-reads':messageReads,'playback-positions':playbackPositions}))storage.set(key,value);
  state.topicDrafts={};state.replyDrafts={};state.authEmail='';state.authDisplayName='';state.authConsent=false;
  state.pendingWelcomeEmail='';state.returnTo='account';state.selectedMessage=null;clearEmailDraft();
 }
 async function deleteListener(form){
  if(!state.user||state.logoutBusy||state.profileBusy||!form.reportValidity()||!form.elements.confirmDeletion.checked)return;
  const accountId=state.user.id,currentPassword=form.elements.currentPassword.value;
  state.logoutBusy=true;state.deletionError='';render();
  try{
   const result=await listenerApi('/api/listener/delete','POST',{accountId,currentPassword});
   if(result?.ok!==true)throw new Error('SERVICE_UNAVAILABLE');
  }catch(error){
   state.logoutBusy=false;
   state.deletionError=error.message==='INVALID_CREDENTIALS'?'当前密码不正确，请重新输入。':error.message==='RATE_LIMITED'?authErrors.RATE_LIMITED:'未能确认注销结果，请重新登录后查看或联系暗地。';
   if(error.message==='LOGIN_REQUIRED'){state.user=null;storage.set('user',null);clearSocialAccount();state.returnTo='delete-account';state.authMode='login';state.authOverride=true;state.authFeedback='请重新登录后继续。';if(location.hash!=='#account')location.hash='account';}
   render();return;
  }
  finishLogout(accountId);
 }
 async function logoutListener(){
  if(!state.user||state.logoutBusy||state.profileBusy)return;
  state.logoutBusy=true;render();
  try{await listenerApi('/api/listener/logout','POST',{});}
  catch{state.logoutBusy=false;render();announce('退出失败，请检查网络后重试。');return;}
  finishLogout();
 }
 function finishLogout(deletedId){
  publisherAccount='';publisherAccess=null;publisherError='';
  state.logoutBusy=false;state.profileDraft=null;state.profileFeedback='';state.profileWelcome=false;
  if(miniPreview){savePlayback();detachAudio();}else stopLocal();
  resetChannelMemory();
  if(deletedId)clearOwnedData(deletedId);
  state.accountPanel='overview';state.accountMenu=false;state.reviewResult=null;
  clearSocialAccount();state.user=null;state.result=null;state.publishFile=null;
  state.publishValues={title:'',description:'',channel:'jazz'};state.reply=null;
  state.authMode='login';state.authOverride=true;state.authFeedback='';emailLink=null;
  storage.set('user',null);
  if(deletedId){
   state.authOverride=false;
   history.replaceState(history.state,'',location.pathname+location.search+'#account');
   route();announce('账号已注销，所有设备已退出登录。');
  }else{render();announce('已退出登录。');}
 }
 function profileEditor(){
  const draft=profileDraft();
  return `<section class="profile-editor" aria-label="资料与头像">${state.profileWelcome?'<p class="notice">注册成功，先完善个人资料吧。你也可以稍后在个人中心修改。</p>':''}<div class="account-profile-info"><img class="account-avatar" src="${draft.avatarImage||avatarSource(draft.avatar)}" alt="当前头像"><h2>${verbatim(listenerName())}</h2><p translate="no">${escape(state.user.email||'')}</p></div>${emailStatus()}<form id="profile-form" class="form-stack" aria-busy="${state.profileBusy}"><fieldset class="profile-avatar-options" ${state.profileBusy?'disabled':''}><legend>选择头像</legend>${profileAvatars.map(a=>`<button type="button" class="profile-avatar-choice" data-action="avatar-set" data-avatar="${a.id}" aria-label="${a.label}头像" aria-pressed="${draft.avatar===a.id}"><img src="assets/${a.file}" alt=""></button>`).join('')}</fieldset><label class="field">上传自定义头像<input id="profile-avatar-file" type="file" accept="image/jpeg,image/png,image/webp" ${state.profileBusy?'disabled':''}><small class="hint">支持 JPG、PNG、WebP，最大 6MB。居中裁成正方形，统一保存为 512×512；预览满意后点击保存资料。</small></label><label class="field">显示昵称<input name="displayName" maxlength="16" autocomplete="nickname" required value="${escape(draft.displayName)}" ${state.profileBusy?'disabled':''}></label><label class="field">个人简介<input name="bio" maxlength="60" placeholder="留一句关于你的话" value="${escape(draft.bio)}" ${state.profileBusy?'disabled':''}><small class="hint">昵称最多16字，简介最多60字。</small></label><p id="profile-feedback" class="profile-feedback ${state.profileError?'error':''}" role="status" aria-live="polite">${escape(ui(state.profileFeedback))}</p><div class="button-row"><button class="primary-button" type="submit" ${state.profileBusy?'disabled':''}>${state.profileBusy?'保存中…':'保存资料'}</button><button class="quiet-button" type="button" data-action="account-overview" ${state.profileBusy?'disabled':''}>返回个人中心</button></div></form><p class="hint">资料保存到账号，登录后可在不同设备查看。</p>${logoutButton()}</section>`;
 }
 async function prepareAvatar(file){
  if(!file||!state.user||state.profileBusy)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>6*1024*1024){announce('请选择不超过 6MB 的 JPG、PNG 或 WebP 图片。');return;}
  const id=state.user.id,url=URL.createObjectURL(file);state.profileBusy=true;state.profileFeedback='正在处理头像…';state.profileError=false;render();
  try{
   const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src=url;});
   if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>80000000)throw new Error('dimensions');
   const canvas=document.createElement('canvas');canvas.width=512;canvas.height=512;
   const edge=Math.min(img.naturalWidth,img.naturalHeight),ctx=canvas.getContext('2d');
   ctx.drawImage(img,(img.naturalWidth-edge)/2,(img.naturalHeight-edge)/2,edge,edge,0,0,512,512);
   const result=canvas.toDataURL('image/png');if(result.length>1600000)throw new Error('size');
   if(state.user?.id===id){profileDraft().avatarImage=result;state.profileFeedback='头像已预览，点击保存资料后生效。';}
  }catch{if(state.user?.id===id){state.profileError=true;state.profileFeedback='头像处理失败，请选择其他图片。';}}
  finally{URL.revokeObjectURL(url);state.profileBusy=false;if(state.page==='account')render();}
 }
 async function saveProfile(form){
  if(!state.user||state.profileBusy||!form.reportValidity())return;
  const draft=profileDraft(),id=state.user.id;
  draft.displayName=form.elements.displayName.value;draft.bio=form.elements.bio.value;
  const data={displayName:draft.displayName.trim(),bio:draft.bio.trim(),avatar:draft.avatar,...(draft.avatarImage?{avatarImage:draft.avatarImage}:{})};
  if(!data.displayName||data.displayName.length>16||data.bio.length>60||/[\u0000-\u001f\u007f]/.test(data.displayName+data.bio)){state.profileFeedback='请检查资料：昵称1–16字，简介最多60字，不能包含换行或控制字符。';state.profileError=true;render();return;}
  state.profileBusy=true;state.profileFeedback='';state.profileError=false;render();
  try{
   const {user}=await listenerApi('/api/listener/profile','POST',data);
   if(state.user?.id!==id)return;
   acceptListener(user);state.profileDraft=null;state.profileWelcome=false;state.profileFeedback='资料已保存。';
   // Local forum entries keep the immutable account ID and a public name snapshot.
   posts=posts.map(p=>({...p,...(p.author===id?{authorName:user.displayName}:{}),replies:p.replies.map(r=>({...r,...(r.author===id?{authorName:user.displayName}:{})}))}));storage.set('posts',posts);
  }catch(error){if(state.user?.id===id){state.profileError=true;state.profileFeedback=error.message==='LOGIN_REQUIRED'?'登录已过期，请重新登录后保存资料。':authMessage(error.message);}}
  finally{state.profileBusy=false;if(state.user?.id===id&&state.page==='account')render();}
 }
 const channelLocked=()=>state.channel!==0&&!state.user;
 const periodLabel=c=>c.currentEpisodeId?'第'+String(Number(c.currentEpisodeId)).padStart(3,'0')+'期':(c.episode==='筹备中'?'第001期 · 筹备中':c.episode);
 const accountPanels=['overview','publications','profile','favorites','history','notes','settings','sleep','storage','appearance','boost','security','deactivate'];
 const accountMenuItems=[['定时关闭','sleep','clock-counter-clockwise'],['清理占用空间','storage','arrow-counter-clockwise'],['电台加热','boost','broadcast']];
 const formatTime=seconds=>Number.isFinite(seconds)&&seconds>=0?Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0'):'--:--';
 function announce(message){$('#toast').textContent=ui(message);$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('#toast').hidden=true;},5000);}
 function authRequired(target){if(state.user)return false;state.returnTo=target;state.accountPanel='profile';location.hash='account';announce('黑石电台免登录，其他频道请先登录。本机体验可使用昵称身份。');return true;}
 function tracksForCollection(){const c=current();return state.collection==='pool'?c.tracks:state.collection==='next'?[]:c.picks.map(id=>c.tracks.find(t=>t.id===id)).filter(Boolean);}
 function episodeLabel(c){return c.managedContent?(c.currentEpisodeId?c.episode:'暂无节目'):(c.tracks.length?c.episode:'筹备中');}
 function episodeHref(channel,episode){return '#radio?channel='+encodeURIComponent(channel.id)+'&episode='+encodeURIComponent(episode.id);}
 function episodeMenuContent(channel,menuId){
  const episodes=orderedEpisodes(channel),active=state.page==='radio'&&channel.id===current().id,compact=menuId.startsWith('nav-');
  return `<div class="episode-list">${episodes.length?episodes.map(ep=>{const selected=active&&ep.id===state.episodeId;return `<a class="episode-list-item ${selected?'is-current':''}" href="${episodeHref(channel,ep)}" ${selected?'aria-current="true"':''}><span>${escape(ep.label||'第'+ep.id+'期')}</span>${compact?'':`<small>${escape(english()?(ep.titleEn||ep.title):ep.title)}</small>${selected?'<em>当前节目</em>':''}`}</a>`;}).join(''):'<p class="episode-empty">暂无已发布节目，发布后会出现在这里。</p>'}</div>`;
 }
 function channelEpisodePicker(){const c=current();return `<details class="episode-menu channel-episodes" id="channel-episodes"><summary><span><strong>节目列表</strong><small>${escape(periodLabel(c))}</small></span><span class="episode-chevron" aria-hidden="true">⌄</span></summary><div class="channel-episode-content">${episodeMenuContent(c,'channel')}</div></details>`;}
 function header(){
  $('.personal-center').hidden=!miniPreview;$('#channel-menu').hidden=miniPreview;$('.account-home-link').hidden=miniPreview;
  if(!miniPreview)$('#channel-menu').innerHTML=availableChannels.map(c=>{const shortName=stationShortName(c),isCurrent=state.page==='radio'&&current().id===c.id;return `<div class="station-nav-item ${isCurrent?'is-current':''}"><a href="#radio?channel=${c.id}" aria-label="${escape(c.name)}" ${isCurrent?'aria-current="page"':''}>${escape(shortName)}</a><details class="episode-menu" id="nav-episodes-${c.id}"><summary aria-label="${escape(c.name)}各期节目"><span aria-hidden="true">⌄</span></summary><div class="episode-popover"><p>${escape(shortName)} · 各期节目</p>${episodeMenuContent(c,'nav-'+c.id)}</div></details></div>`}).join('')+`<a class="station-nav-community" href="#community">社区</a>
   <a class="station-nav-store" href="#store" translate="no" data-original="黑石商店" data-en="Store">黑石商店</a>`;
  $('#account-label').setAttribute('translate',state.user?'no':'yes');$('#account-label').textContent=state.user?'@'+listenerName():'登录 / 注册';
  root.querySelectorAll('[data-bottom-page]').forEach(link=>{const active=link.dataset.bottomPage===state.page;link.setAttribute('aria-current',active?'page':'false');});
  root.querySelectorAll('[data-community-nav]').forEach(link=>{const page=link.dataset.communityNav,active=page==='home'?state.page==='radio':page==='store'?state.page==='store':page==='community'?state.page==='community':page==='messages'?state.page==='messages':page==='account'?state.page==='account':false;link.setAttribute('aria-current',active?'page':'false');});
  root.querySelectorAll('.mini-bottom-nav .message-dot,.community-bottom-nav .message-dot').forEach(dot=>dot.hidden=unreadMessages()===0);const messageLink=$('[data-bottom-page="account"]');messageLink?.setAttribute('aria-label',unreadMessages()?'个人中心，'+unreadMessages()+'条未读消息':'个人中心');const modeButton=$('[data-action="simple-mode"]');modeButton?.setAttribute('aria-pressed',String(state.simpleMode));
  root.querySelectorAll('.personal-center,.account-home-link,.account-link').forEach(link=>{if(state.page==='account')link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');});
 }
 function channelKeys(){const labels=['黑石精选','爵士','电子嘻哈','复古流行','纯音乐'];if(english())labels[0]='Select';return `<section class="channel-selection" aria-label="切换频道"><div class="station-keys" id="mobile-channel-scroll">${catalog.channels.map((ch,index)=>`<div class="channel-key-group"><button type="button" class="station-key" data-channel="${index}" aria-label="${escape(ch.name)}" aria-pressed="${index===state.channel}">${labels[index]}</button></div>`).join('')}</div></section>`;}
 function mobileEpisodePicker(){return `<span class="episode-picker station-period">${escape(periodLabel(current()))}</span>`;}


 function lightMeter(){const channels=availableChannels,index=channels.findIndex(c=>c.id===current().id),last=Math.min(lastTunedChannel,channels.length-1),position=i=>8+i*84/(channels.length-1);lastTunedChannel=index;return '<div class="frequency-dial" aria-label="频道调频刻度"><div class="frequency-track" style="--needle-from:'+position(last)+'%;--needle-to:'+position(index)+'%"><span class="frequency-needle" aria-hidden="true"></span>'+channels.map((c,i)=>'<button type="button" class="frequency-point '+(i===index?'selected':'')+'" style="left:'+position(i)+'%" data-channel="'+catalog.channels.indexOf(c)+'" aria-label="切换到'+escape(c.name)+'" aria-pressed="'+(i===index)+'"><i></i><span>'+['黑石','爵士','电子','复古','纯音'][i]+'</span></button>').join('')+'</div></div>';}

 function messageMeta(item){
  const official=item.senderProfile?.id==='station:blackstone';
  return escape([official?(english()?'Blackstone Radio · Official':'黑石电台 · 官方'):'',item.date].filter(Boolean).join(' · '));
 }
 function inboxActions(){
  return `<div class="inbox-actions">
   <button type="button" data-action="inbox-search" aria-label="搜索消息" aria-expanded="${inboxQuery!==null}" aria-controls="inbox-search-panel">${accountIcon('magnifying-glass')}</button>
   <details class="inbox-add"><summary aria-label="添加消息"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 12h16M12 4v16"/></svg></summary><span>暂未开放</span></details>
  </div>`;
 }
 function inboxSearch(){
  return `<div id="inbox-search-panel" ${inboxQuery===null?'hidden':''}>
   <div class="inbox-search-field"><input id="inbox-query" type="search" aria-label="搜索消息" placeholder="搜索标题或正文" value="${escape(inboxQuery??'')}" maxlength="100" autocomplete="off"><button type="button" class="quiet-button" data-action="inbox-search">取消</button></div>
   ${inboxMore?'<p class="hint">仅搜索已加载的消息，可在下方加载更多。</p>':''}
   <p class="hint" id="inbox-no-match" role="status" hidden>没有匹配的消息</p>
  </div>`;
 }
 function filterInbox(){
  const empty=$('#inbox-no-match');if(!empty)return;
  const query=(inboxQuery||'').trim().toLowerCase();let matched=false;
  main.querySelectorAll('.message-row').forEach((row,index)=>{
   const item=notices[index];
   row.hidden=!!query&&![item.title,item.body].some(text=>String(text??'').toLowerCase().includes(query));
   if(!row.hidden)matched=true;
  });
  empty.hidden=!query||matched||inboxLoading||!!inboxError;
  const placeholder=$('.messages-empty');if(placeholder)placeholder.hidden=!!query;
 }
 function toggleInboxSearch(){
  const opening=inboxQuery===null;
  inboxQuery=opening?'':null;
  const toggle=$('.inbox-actions button');toggle.setAttribute('aria-expanded',String(opening));
  $('#inbox-search-panel').hidden=!opening;
  const field=$('#inbox-query');field.value='';filterInbox();
  (opening?field:toggle).focus();
 }
 function messages(){
  if(serverCommunity&&!state.user)return pageShell('BLACKSTONE / 消息',miniPreview?'消息':'站内信','', '<p class="hint">登录后查看管理员来信。</p><a class="line-button" href="#account">登录 / 注册</a>');
  const selected=notices.find(item=>item.id===state.selectedMessage);let content;
  if(selected)content=(miniPreview?'':'<button type="button" class="quiet-button" data-action="message-back">← 全部消息</button>')+'<article class="message-detail"><h2>'+escape(selected.title)+'</h2><small>'+messageMeta(selected)+'</small><p>'+escape(selected.body)+'</p>'+(selected.hostApplicationAudio?'<audio class="host-application-audio" controls preload="none" src="'+escape(selected.hostApplicationAudio)+'">此浏览器无法播放 MP3 音频。</audio>':'')+(selected.episodeReview?.status==='pending'?'<button type="button" class="primary-button" data-action="episode-confirm" data-id="'+escape(selected.id)+'" '+(episodeConfirmationBusy?'disabled':'')+'>'+(episodeConfirmationBusy?'正在确认…':'确认发布')+'</button>':selected.episodeReview?.status==='confirmed'?'<p class="notice">已确认，节目已发布。</p>':'')+'</article>';
  else if(notices.length)content='<div class="message-list">'+notices.map(item=>'<button type="button" class="message-row" data-action="message-open" data-id="'+escape(item.id)+'"><span><strong>'+escape(item.title)+'</strong><small>'+messageMeta(item)+'</small></span>'+(readMessages().includes(item.id)?'':'<i aria-label="未读"></i>')+'</button>').join('')+'</div>';
  else content='<div class="messages-empty">'+accountIcon('chat-circle-dots')+'<h2>暂时没有新消息</h2><p>节目更新、黑石的来信，会出现在这里。</p></div>';
  if(miniPreview&&!selected)content=inboxSearch()+content;
  return pageShell('BLACKSTONE / 消息','消息','',content+(serverCommunity?`${inboxLoading?'<p class="hint">正在读取消息…</p>':''}${inboxError?`<p class="notice">${escape(inboxError)}</p>`:''}<button type="button" class="quiet-button" data-action="inbox-refresh">刷新消息</button>${inboxMore?'<button type="button" class="line-button" data-action="inbox-more">更多消息</button>':''}`:(!messageFeed.connected?'<p class="hint message-service-note">站内消息后台待接入。</p>':'')),selected?{action:'message-back',label:'全部消息'}:miniPreview?{right:inboxActions()}:undefined);
 }
 async function confirmEpisode(id){
  if(episodeConfirmationBusy||!state.user)return;
  const owner=state.user.id;episodeConfirmationBusy=true;render();
  try{await listenerApi('/api/inbox/confirm-episode','POST',{id});if(state.user?.id!==owner)return;await loadInbox();announce('已确认，节目已发布。');}
  catch(error){if(state.user?.id===owner)announce(socialError(error));}
  finally{episodeConfirmationBusy=false;if(state.user?.id===owner&&state.page==='messages')render();}
 }
 function leaveFocusFullscreen(){
  if((document.fullscreenElement||document.webkitFullscreenElement)!==root)return;
  const exit=document.exitFullscreen||document.webkitExitFullscreen;
  try{Promise.resolve(exit?.call(document)).catch(()=>{});}catch{}
 }
 function toggleSimpleMode(){
  if(!miniPreview)return;
  if(state.simpleMode){state.simpleMode=false;leaveFocusFullscreen();render();$('.mini-bottom-nav [data-action="simple-mode"]')?.focus?.();return;}
  if(channelLocked()){authRequired('radio?channel='+current().id);return;}
  state.simpleMode=true;state.mobileArchive=null;
  // Keep this call inside the user's click; unsupported browsers retain the focus layout.
  if(!native){const enter=root.requestFullscreen||root.webkitRequestFullscreen;try{Promise.resolve(enter?.call(root,{navigationUI:'hide'})).catch(()=>{});}catch{}}
  if(state.page==='radio'){render();window.scrollTo({top:0,behavior:'instant'});}else location.hash='radio?channel='+current().id;
  $('.simple-exit')?.focus?.({preventScroll:true});
 }
 function focusFullscreenChanged(){
  const active=(document.fullscreenElement||document.webkitFullscreenElement)===root;
  if(active&&!state.simpleMode){leaveFocusFullscreen();return;}
  // Rotation and browser controls can leave fullscreen; retain the listening layout.
 }
 document.addEventListener('fullscreenchange',focusFullscreenChanged);
 document.addEventListener('webkitfullscreenchange',focusFullscreenChanged);
 function home(){return document.getElementById('brand-splash-template').innerHTML;}
 function creatorModule(){const list=drafts.filter(d=>d.channel===current().id&&d.creator===state.user?.name);if(!list.length)return '';return `<section class="creator-module" aria-label="创作者节目">${list.map(d=>`<article class="creator-draft"><span class="creator-account">@${escape(d.creator===state.user?.id?listenerName():d.creator)}</span><h3>${draftField(d,'title')}</h3><p class="hint">${draftField(d,'description')}</p><small>本机草稿 · 音频未上传 · 尚未公开</small></article>`).join('')}</section>`;}
 function mobileRadio(){const c=current(),stationName=c.id==='blackstone'?(english()?'Select':'黑石精选频道'):c.name;return `
  <section class="radio-page"><button type="button" class="simple-exit" data-action="simple-mode" aria-label="退出简洁">退出简洁 ↗</button>${channelKeys()}
  <section class="receiver" aria-label="收音机播放面板"><div class="dial"><div class="player-heading"><div class="dial-station"><div class="station-identity"><h1 class="station-name">${escape(stationName)}</h1><p class="station-en">${escape(c.en)}</p></div></div><div class="episode-meta"><div class="station-reading-line">${mobileEpisodePicker()}<span class="station-theme" title="${escape(c.title)}">${escape(c.title)}</span></div><button type="button" class="episode-time-toggle" data-action="seek-toggle" aria-expanded="${state.seekOpen}" aria-controls="seek-controls" title="点击调整播放进度"><span id="player-time">0:00</span><span aria-hidden="true"> / </span><span class="sr-only">整期总时长</span><span id="player-duration">待上传</span><span class="seek-toggle-icon" aria-hidden="true">⌄</span></button></div></div><div class="episode-timeline"><div class="timeline-actions"><button type="button" class="play-circle" data-action="play" aria-label="播放节目" aria-pressed="false">▶</button></div><div class="seek-controls" id="seek-controls" ${state.seekOpen?'':'hidden'}><input id="progress" type="range" min="0" max="100" step="0.1" value="0" aria-label="整期节目播放进度" disabled><div class="seek-caption"><span>拖动调整播放位置</span><button type="button" data-action="seek-close">收起</button></div></div></div>${lightMeter()}</div>
  <span class="sr-only" id="player-status" role="status">线上音源待接入</span><p class="channel-playback-feedback" id="channel-playback-feedback" role="status"></p></section>${channelEpisodePicker()}
  <section class="episode-copy"><p>${escape(c.managedContent?c.description:episodeNotes[c.id]||c.description)}</p><div class="receiver-share"><button type="button" class="line-button" data-action="share">分享电台 ↗</button></div></section>
  ${creatorModule()}${hostSignature(c)}
  <section class="radio-notebook" aria-label="想说几句">${notebook()}</section></section>`;}
 function hostSignature(c){
  const assigned=(window.BlackstoneContent?.data.channelHosts?.[c.id]||[]).join('、');
  const host=assigned||(c.hostName&&c.hostName!=='—'?c.hostName:(c.id==='blackstone'?'暗地':'—'));
  const hostEn=assigned||c.hostNameEn||(c.id==='blackstone'&&host==='暗地'?'Noir':host);
  return `<p class="host-signature"><span translate="no" data-original="主持人" data-en="Host">主持人</span><span translate="no" data-original="${escape(host)}" data-en="${escape(hostEn)}">${escape(english()?hostEn:host)}</span></p>`;
 }
 function desktopCreatorModule(){return creatorModule();}
 function desktopRadio(){const c=current();return `
  <section class="radio-page"><div class="radio-topline"><span class="hint">为夜里还醒着的人。</span></div>
  <div class="radio-grid"><div class="radio-left"><section class="receiver" aria-label="收音机播放面板"><div class="dial"><div class="dial-top"><span>CHANNEL SELECTOR</span><span>${escape(episodeLabel(c))}${protectedPlayback?'':' · 上传时间：待上传'}</span></div><div class="dial-station"><div class="station-identity"><div class="station-reading-line"><h1>${escape(c.id==='blackstone'?'黑石精选频道':c.name)}</h1><span class="station-period">${escape(periodLabel(c))}</span><span class="station-theme">${escape(c.title)}</span></div><p>${escape(c.en)}</p></div></div><div class="dial-mood"><button type="button" class="play-circle" data-action="play" aria-label="播放节目">▶</button></div>${lightMeter()}<p class="hint" id="channel-playback-feedback" role="status" hidden></p><span class="sr-only" id="player-status" role="status">节目准备中</span></div>

</section>${channelEpisodePicker()}</div>
  <div class="program-panel"><section class="episode-story"><p class="eyebrow">${state.collection==='next'?'第002期 / 筹备中':escape(c.episode)}</p><h2>${escape(state.collection==='next'?'下一段声音，正在准备':c.title)}</h2>${hostSignature(c)}<div class="episode-paragraphs"><p>${escape(state.collection==='next'?'新的音乐，会在这里出现。':c.description)}</p><p>${escape(c.managedContent?'':(window.BlackstoneDesktopEpisodeNotes||{})[c.id]||c.description)}</p></div></section>
  ${desktopCreatorModule()}<div class="receiver-share"><button type="button" class="line-button" data-action="share">分享电台 ↗</button></div></div></div>
  <section class="radio-notebook" aria-label="想说几句">${notebook()}</section></section>`;}
 function lockedRadio(){return `<section class="radio-page">${miniPreview?channelKeys():''}<section class="channel-login-gate"><p class="eyebrow">${escape(current().name)}</p><h1>登录后，一起听这一夜。</h1><p>黑石电台可以直接收听。其他频道请先登录，登录后回到你选择的频道。</p><button class="primary-button" type="button" data-action="channel-login">登录 / 注册</button><a class="account-text-link" href="#radio?channel=blackstone">先听黑石电台</a><p class="hint">当前为本机体验；正式账号登录服务尚未接入。</p></section></section>`;}
 function radio(){if(channelLocked())return lockedRadio();return miniPreview?mobileRadio():desktopRadio();}
 // Keep a full-width title slot between equally sized controls, even with no right action.
 function mobileBar(title,{href='#radio',action='',label='返回电台',right='',section=false}={}){
  const icon=accountIcon('arrow-left');
  const back=action
   ?`<button type="button" class="mobile-back" data-action="${action}" aria-label="${escape(label)}">${icon}</button>`
   :`<a href="${escape(href)}" class="mobile-back" ${href==='#account'?'data-action="account-overview" ':''}aria-label="${escape(label)}">${icon}</a>`;
  const heading=section?`<h2>${escape(title)}</h2>`:`<h1>${escape(title)}</h1>`;
  return `<header class="mobile-bar">${back}${heading}${right}</header>`;
 }
 function pageShell(eyebrow,title,intro,body,back){
  if(miniPreview){
   const sectionTitle={legal:'法律与隐私',about:'关于黑石',stats:'运营体验',publish:'发布电台'}[state.page];
   const heading=sectionTitle?`<h1>${title}</h1>`:'';
   return `${mobileBar(sectionTitle||title,{...back,section:!!sectionTitle})}<section class="inner-page">${heading}${intro?`<p class="intro">${intro}</p>`:''}${body}</section>`;
  }
  return `<section class="inner-page"><a href="#radio" class="return-link">← 返回电台</a><p class="eyebrow">${eyebrow}</p><h1>${title}</h1>${intro?`<p class="intro">${intro}</p>`:''}${body}</section>`;}
 function accountPublishEntry(){return state.user&&publisherAccount===state.user.id&&publisherAccess?.canManageEpisodes?'<a class="line-button" href="'+(native?'https://blkstone.net/#publish':'/admin/?view=episodes')+'">管理电台节目 ↗</a>':'';}
 function accountRadioActionLabel(){return state.user&&publisherAccount===state.user.id&&publisherAccess?.canUpload?'发布电台':'申请主持人';}

 function accountIcon(name){return `<img class="account-icon" src="assets/icons/${name}.svg" alt="" aria-hidden="true">`;}
 function accountOwner(){return state.user?.name||null;}
 function ownFavorites(){return favorites.filter(item=>item.owner===accountOwner());}
 function ownHistory(){return listenHistory.filter(item=>item.owner===accountOwner());}
 let contentEdit=null;
 function findOwnContent(id){for(const p of [...minePosts,...posts]){if(p.id===id)return p;const r=p.replies?.find(r=>r.id===id);if(r)return {...r,kind:'reply',channel:p.channel,parentId:p.id};}return null;}
 function canDeleteOwn(p){return !!p?.id&&!!state.user&&p.author===state.user.name&&p.channel!=='events'&&p.status!=='deleted';}
 function canEditOwn(p){return canDeleteOwn(p)&&p.kind!=='reply';}
 function ownContentActions(p){
  if(!canDeleteOwn(p))return '';const id=escape(p.id);
  if(canEditOwn(p)&&contentEdit?.id===p.id){const max=p.episode?500:3000;
   return `<form class="content-edit-form form-stack" data-id="${id}">${!p.episode?`<label class="field">标题<input name="title" maxlength="60" required value="${escape(contentEdit.title)}"></label>`:''}<label class="field">编辑内容<textarea name="text" maxlength="${max}" rows="4" required>${escape(contentEdit.text)}</textarea></label><div class="button-row"><button type="submit" class="line-button" ${communityWriting?'disabled':''}>保存修改</button><button type="button" class="quiet-button" data-content-cancel="${id}" ${communityWriting?'disabled':''}>取消</button></div></form>`;
  }
  return `<div class="own-content-actions">${canEditOwn(p)?`<button class="quiet-button" type="button" data-content-edit="${id}" ${communityWriting?'disabled':''}>编辑</button>`:''}<button class="quiet-button" type="button" data-delete="${id}" ${communityWriting?'disabled':''}>删除</button></div>`;
 }
 function updateOwnContent(id,patch){
  const update=p=>p.id===id?patch?{...p,...patch}:null:{...p,replies:(p.replies||[]).map(r=>r.id===id?patch?{...r,...patch}:null:r).filter(Boolean),...(p.replies?.some(r=>r.id===id)&&!patch?{replyCount:Math.max(0,(p.replyCount??p.replies.length)-1)}:{})};
  const next=posts.map(update).filter(Boolean).filter(p=>!patch||p.id!==id||!serverCommunity||patch.status==='published');
  if(!serverCommunity&&!storage.set('posts',next))return false;
  posts=next;minePosts=minePosts.map(update).filter(Boolean);return true;
 }
 async function submitContentEdit(form){
  if(communityWriting||!form.reportValidity()||contentEdit?.id!==form.dataset.id)return;
  const p=findOwnContent(form.dataset.id);if(!canEditOwn(p))return;
  const patch={title:p.episode?p.title:form.elements.title.value.trim(),text:form.elements.text.value.trim()};
  if(serverCommunity)await writeCommunity({action:'edit',id:p.id,revision:contentEdit.revision,...patch},async result=>{
   updateOwnContent(p.id,{...patch,status:result.status,revision:result.revision});contentEdit=null;
   if(state.topicId===p.id&&result.status!=='published'){state.topicId=null;location.hash=boardHref(p.channel);}
   if(state.page==='radio')await loadEpisodeNotes();if(state.page==='account')await loadMine();
   announce(result.status==='published'?'修改已保存。':'修改已保存，内容需经管理员审核后展示。');
  });
  else if(updateOwnContent(p.id,patch)){contentEdit=null;render();announce('修改已保存在本机。');}else announce('存储空间不足，修改未保存。');
 }
 function ownNotes(){return state.user?(serverCommunity?minePosts:posts.filter(p=>p.author===state.user.name)):[];}
 function ownPrograms(){return state.user?drafts.filter(d=>d.creator===state.user.name):[];}
 function accountRow(icon,title,href,note=''){return `<a class="account-function-row" href="${href}">${accountIcon(icon)}<span>${title}</span>${note?`<small>${note}</small>`:''}${accountIcon('caret-right')}</a>`;}
 function accountPanelButton(icon,title,panel,note=''){return `<button class="account-function-row" type="button" data-action="account-panel" data-panel="${panel}">${accountIcon(icon)}<span>${title}</span>${note?`<small>${note}</small>`:''}${accountIcon('caret-right')}</button>`;}
 function accountHistoryCard(item){const ch=catalog.channels.find(c=>c.id===item.channel);if(!ch)return '';return `<a class="account-history-item" href="#radio?channel=${ch.id}"><img class="history-art" src="assets/${escape(ch.cover)}" alt=""><div><h3>${escape(ch.name)}</h3><p>${escape(item.episode||ch.episode)} · 本机试听</p></div><span>${accountIcon('caret-right')}</span></a>`;}
 function mobileAccount(){
  const panel=state.accountPanel,favs=ownFavorites(),history=ownHistory(),notes=ownNotes(),programs=ownPrograms();
  const heading={overview:'个人中心',publications:'我的发布',profile:state.user?'资料与头像':'登录 / 注册',favorites:'个人收藏',history:'收听记录',notes:'我的留言',settings:'个人设置',sleep:'定时关闭',storage:'清理占用空间',appearance:'自定义模式',boost:'电台加热',security:'安全中心',deactivate:'注销账号'}[panel]||'个人中心';
  const menuButton=`<button type="button" class="account-icon-button" data-action="account-menu" aria-label="个人中心菜单" aria-expanded="${state.accountMenu}" aria-controls="account-dropdown"><span class="hamburger" aria-hidden="true"><i></i><i></i><i></i></span></button>`;
  const panelButton=`<button type="button" class="account-icon-button" data-action="${panel==='overview'?'account-panel':'account-overview'}" ${panel==='overview'?'data-panel="settings"':''} aria-label="${panel==='overview'?'个人设置':'返回个人中心'}">${accountIcon(panel==='overview'?'gear-six':'arrow-left')}</button>`;
  const backFirst=miniPreview&&panel!=='overview';
  const top=`<div class="account-topbar">${backFirst?panelButton:menuButton}<h1>${heading}</h1>${backFirst?menuButton:panelButton}</div>${state.accountMenu?`<button class="account-menu-backdrop" type="button" data-action="account-menu-close" aria-label="关闭个人中心菜单"></button><nav class="account-dropdown" id="account-dropdown" aria-label="个人中心功能">${accountMenuItems.map(([title,key,icon])=>['publish','legal'].includes(key)?`<a class="account-dropdown-row" href="#${key}" data-action="${key==='publish'?'publish-entry':'account-menu-close'}">${accountIcon(icon)}<span>${title}</span>${accountIcon('caret-right')}</a>`:`<button class="account-dropdown-row" type="button" data-action="account-panel" data-panel="${key}">${accountIcon(icon)}<span>${title}</span>${accountIcon('caret-right')}</button>`).join('')}</nav>`:''}`;
  const empty=(icon,title,body)=>`<div class="account-empty">${accountIcon(icon)}<h2>${title}</h2><p>${body}</p><a href="#radio" class="account-text-link">去听电台 ${accountIcon('arrow-up-right')}</a></div>`;
  let body='';
  if(panel==='overview'){
   const shortcuts=[['heart','个人收藏','favorites',favs.length+' 张精选集'],['clock-counter-clockwise','收听记录','history',history.length+' 期'],['chat-circle-dots','我的留言','notes',notes.length+' 条'],['broadcast','我的发布','publications',(programs.length+notes.length)+' 项内容']];
   body=`<section class="account-member-card"><button class="account-profile" type="button" data-action="account-panel" data-panel="profile"><img class="account-avatar" src="${avatarSource()}" alt="头像"><span class="account-person"><strong>${state.user?verbatim(state.user.displayName||state.user.name):'夜里的朋友'}</strong><span>${state.user?verbatim(state.user.bio||'至少还有音乐。'):'收藏喜欢的声音，留下夜里的话。'}</span><small>${state.user?'已注册听众':'访客 · 黑石电台免登录'}</small></span>${accountIcon('caret-right')}</button>${state.user?'':'<button class="account-auth-button" type="button" data-action="account-panel" data-panel="profile">登录 / 注册</button>'}</section><div class="account-shortcuts">${shortcuts.map(([icon,title,key,count])=>`<button type="button" data-action="account-panel" data-panel="${key}"><img class="account-cover" src="assets/blackstone-covers/library-${key==='publications'?'programs':key}.png" alt=""><strong>${title}</strong><small>${count}</small></button>`).join('')}</div><section class="account-recent"><div class="account-section-heading"><h2>最近收听</h2><button type="button" data-action="account-panel" data-panel="history">全部 ${accountIcon('caret-right')}</button></div>${history.length?history.slice(0,2).map(accountHistoryCard).join(''):`<a class="account-recent-empty" href="#radio">${accountIcon('headphones')}<span><strong>下一段夜色，从这里开始。</strong><small>听过的节目，会留在这里</small></span>${accountIcon('caret-right')}</a>`}</section><div class="account-function-group">${accountPanelButton('gear-six','设置','settings',native?.platform==='android'?'<span class="account-update-badge" data-account-update translate="no" hidden></span>':'')}${accountRow('chat-circle-dots','我的社区','#community')}<a class="account-function-row" href="#publish" data-action="publish-entry"><img class="account-icon" src="assets/icons/note-pencil.svg" alt=""><span>${accountRadioActionLabel()}</span><img class="account-icon" src="assets/icons/caret-right.svg" alt=""></a><a class="account-function-row" href="#cart"><img class="account-icon" src="assets/icons/shopping-cart.svg" alt=""><span>购物车</span><img class="account-icon" src="assets/icons/caret-right.svg" alt=""></a></div><details class="account-more"><summary>更多功能</summary><div class="account-function-group">${accountMenuItems.map(([title,key,icon])=>accountPanelButton(icon,title,key)).join('')}${accountRow('shield-check','法律与隐私','#legal')}</div></details><p class="account-local-note">${serverCommunity?'账号、社区帖子和站内信跨设备同步；收藏与收听记录保存在本机':'账号信息跨设备同步；收藏、留言及收听记录仍保存在本机'}</p>${logoutButton()}`;
  }else if(panel==='profile'){
   body=state.user?profileEditor():authView();
  }else if(panel==='favorites'){
   const savedRow=(item,index)=>{const ch=catalog.channels.find(c=>c.id===item.channel);return `<div class="account-favorite-row"><a href="#radio?channel=${ch.id}"><strong>${escape(ch.name)}</strong><small>${escape(item.episode||ch.episode)}</small></a><button class="account-icon-button is-saved" type="button" data-action="favorite-remove" data-index="${index}" aria-label="取消收藏${escape(ch.name)}">${accountIcon('heart')}</button></div>`;};
   body=`<p class="account-panel-intro">收藏每期精选集，把喜欢的声音留在身边。</p>${favs.length?`<div class="account-function-group">${favs.map(savedRow).join('')}</div>`:empty('heart','还没有收藏','可以在下方选择喜欢的频道精选集。')}<details class="account-more"><summary>添加收藏</summary><div class="account-function-group">${catalog.channels.map(ch=>{const saved=favs.some(f=>f.channel===ch.id&&(!f.episode||f.episode===ch.episode));return `<div class="account-favorite-row"><a href="#radio?channel=${ch.id}"><strong>${escape(ch.name)}</strong><small>${escape(ch.episode)}</small></a><button class="account-icon-button ${saved?'is-saved':''}" type="button" data-action="account-favorite" data-id="${ch.id}" aria-pressed="${saved}" aria-label="${saved?'取消收藏':'收藏'}${escape(ch.name)}">${accountIcon('heart')}</button></div>`;}).join('')}</div></details><p class="hint">收藏保存在此设备。</p>`;
  }else if(panel==='history'){
   body=history.length?`<p class="account-panel-intro">这些声音，陪你经过夜里。</p>${history.map(accountHistoryCard).join('')}<p class="hint">仅记录实际播放过的本机试听，不将选台计为收听。</p>`:empty('clock-counter-clockwise','还没有收听记录','开始一次音频试听后，记录会出现在这里。');
  }else if(panel==='notes'){
   body=notes.length?notes.map(note=>`<article class="account-note"><small>${escape(note.date)} · ${escape(catalog.channels.find(c=>c.id===note.channel)?.name||'黑石电台')}</small><p>${verbatim(note.text)}</p><a class="account-text-link" href="${noteHref(note)}">回到频道 ${accountIcon('arrow-up-right')}</a>${ownContentActions(note)}</article>`).join(''):empty('chat-circle-dots','夜里的话，还没写下','在频道留言本里，留下你的第一句话。');
  }else if(panel==='publications'){
   const edit=programs.find(d=>d.id===state.editingProgram),isText=state.publicationKind==='text';
   body=`<p class="account-panel-intro">文字帖和电台帖，在这里分开管理。</p><p class="hint">${serverCommunity?'文字帖保存到账号；节目草稿仍保存在本机，尚未正式发布。':'当前内容保存在本机；节目草稿尚未上传或正式发布。'}</p><div class="button-row"><a href="#publish" data-action="publish-entry" class="line-button">发布电台</a></div><div class="publication-tabs" role="tablist" aria-label="发布内容类型"><button role="tab" id="publication-text" aria-controls="publication-panel" aria-selected="${isText}" tabindex="${isText?0:-1}" data-action="publication-kind" data-kind="text">文字帖 <span>${notes.length}</span></button><button role="tab" id="publication-radio" aria-controls="publication-panel" aria-selected="${!isText}" tabindex="${isText?-1:0}" data-action="publication-kind" data-kind="radio">电台帖 <span>${programs.length}</span></button></div><section id="publication-panel" role="tabpanel" aria-labelledby="publication-${isText?'text':'radio'}">${isText?`${notes.length?notes.map(note=>`<article class="account-note"><small>${escape(boardName(note.channel||'blackstone'))} · ${serverCommunity?({published:'已发布',pending:'待审核',hidden:'已下架'})[note.status]||'已保存':'本机帖子'}</small><h3 translate="no">${escape(note.title||note.text.slice(0,40))}</h3><p translate="no">${escape(note.text.slice(0,160))}</p><a class="account-text-link" href="${noteHref(note)}">查看与管理帖子 ${accountIcon('arrow-up-right')}</a>${ownContentActions(note)}</article>`).join(''):'<p class="hint">还没有自己的文字帖。</p>'}`:`${programs.length?programs.map(d=>`<article class="account-note"><small>本机草稿 · 尚未发布</small><h3>${draftField(d,'title')}</h3><p>${draftField(d,'description')}</p><button class="account-text-link" type="button" data-action="program-edit" data-id="${escape(d.id)}">编辑草稿</button></article>`).join(''):'<p class="hint">还没有节目草稿。</p>'}${edit?`<form id="program-edit-form" class="form-stack" data-id="${escape(edit.id)}"><h2>编辑节目草稿</h2><label class="field">节目名称<input name="title" maxlength="80" required value="${escape(edit.title)}"></label><label class="field">节目简介<textarea name="description" maxlength="2000" required>${escape(edit.description)}</textarea></label><div class="button-row"><button type="submit" class="primary-button">保存草稿</button><button type="button" class="quiet-button" data-action="program-edit-cancel">取消</button></div></form>`:''}`}</section>`;
   if(serverCommunity)body+=`${mineLoading?'<p class="hint">正在读取我的帖子…</p>':''}${mineError?`<p class="notice">${escape(mineError)}</p>`:''}<button class="quiet-button" data-action="mine-refresh">刷新我的帖子</button>${mineMore?'<button class="line-button" data-action="mine-more">更多帖子</button>':''}`;
  }else if(panel==='sleep'){
   body=`<p class="account-panel-intro">音乐停下时，保留这一期的收听位置。</p><p class="settings-status">${state.sleepDeadline?'将在 '+new Intl.DateTimeFormat('zh-CN',{timeZone:catalog.timezone,hour:'2-digit',minute:'2-digit'}).format(new Date(state.sleepDeadline))+' 暂停播放':state.sleepExpired?'定时已结束':'尚未设置'}</p><div class="settings-options">${[15,30,60,90].map(n=>`<button type="button" class="line-button" data-action="sleep-set" data-minutes="${n}">${n}分钟</button>`).join('')}</div><button class="quiet-button" type="button" data-action="sleep-cancel">取消定时</button>`;
  }else if(panel==='storage'){
   body=`<p class="account-panel-intro">释放本次导入的音频引用。</p><p class="settings-status">本次会话已载入 ${programSources.size} 份音频</p><button class="line-button" type="button" data-action="clear-audio-cache">清理音频占用</button><p class="hint">将暂停并释放音频；收藏、留言、草稿和收听进度保留。不会删除设备上的原文件，浏览器缓存由系统管理。</p>`;
  }else if(panel==='appearance'){
   body=`<p class="account-panel-intro">给个人中心选一片夜色。</p><div class="appearance-options">${[['graphite','深石黑'],['sky','星空'],['amber','暖橙夜色']].map(([key,label])=>`<button type="button" class="appearance-choice appearance-${key}" data-action="appearance-set" data-theme="${key}" aria-pressed="${state.appearance===key}">${label}</button>`).join('')}</div><p class="hint">只调整个人中心背景，保存在当前设备。</p>`;
  }else if(panel==='boost'){
   body=`<p class="account-panel-intro">让值得被听见的电台，遇见更多听众。</p><p class="notice">电台加热尚未开放。推荐规则、申请条件和费用方案待确定；当前不扣积分或收取费用。</p><a class="line-button" href="#publish" data-action="publish-entry">发布电台</a>`;
  }else if(panel==='security'){
   body=`<p class="account-panel-intro">当前身份：${state.user?verbatim(listenerName()):'未登录'}</p><p class="notice">邮箱用于登录和找回密码。修改密码后，其他登录会话将失效。</p>${accountPanelButton('user-circle','登录与账户信息','profile')}<button class="account-function-row" type="button" data-action="listener-auth-mode" data-mode="forgot">通过邮箱重设密码</button>${accountPanelButton('sign-out','注销账号','deactivate')}<a class="account-text-link" href="#legal">法律与隐私</a>`;
  }else if(panel==='deactivate'){
   body=deletionView();
  }else{
   body=`${native?'<section class="app-update-settings" data-app-update-settings aria-live="polite"></section>':''}<div class="account-function-group">${accountPanelButton('user-circle','资料与头像','profile')}${accountPanelButton('gear-six','个人背景','appearance')}${accountPanelButton('shield-check','安全中心','security')}${accountRow('shield-check','法律与隐私','#legal')}${accountPanelButton('sign-out','注销账号','deactivate')}</div>${prototypeControls(false)}${logoutButton()}`;
  }
  return `<section class="account-hub appearance-${state.appearance}" aria-label="黑石个人中心">${top}${panel==='overview'?accountRow('chat-circle-dots','消息通知','#messages',unreadMessages()?unreadMessages()+' 条未读':''):''}${body}</section>`;
 }

 function account(){
  if(emailLink||state.authOverride)return pageShell('ACCOUNT',emailLink?.kind==='reset'||state.authMode==='reset-code'||state.authMode==='forgot'?'重设密码':emailLink||state.authMode==='awaiting'?'验证邮箱':'登录 / 注册','',authView());
  const content=mobileAccount()+accountPublishEntry();return miniPreview?content:`<div class="desktop-account">${content}</div>`;
 }

 const authErrors={INVALID_AVATAR:'头像格式无效，请重新选择图片。',REQUEST_TOO_LARGE:'图片过大，请重新选择图片。',INVALID_EMAIL:'请输入有效邮箱地址。',INVALID_PASSWORD:'密码需要 12–128 个字符。',CONSENT_REQUIRED:'请先确认已阅读隐私说明。',ACCOUNT_EXISTS:'此邮箱已注册，请切换到登录。',INVALID_CREDENTIALS:'邮箱或密码不正确。',RATE_LIMITED:'尝试次数过多，请 15 分钟后再试。',SERVICE_UNAVAILABLE:'账号服务暂不可用，请稍后重试。',INVALID_PROFILE:'请检查资料：昵称1–16字，简介最多60字，不能包含换行或控制字符。',EMAIL_NOT_VERIFIED:'请先验证邮箱，再使用邮箱和密码登录。',EMAIL_SERVICE_UNAVAILABLE:'邮件服务暂不可用，请稍后重试。',TOKEN_INVALID_OR_EXPIRED:'链接无效或已过期，请申请一封新邮件。',PASSWORD_MISMATCH:'两次输入的密码不一致。',INVALID_CODE:'请输入 6 位数字验证码。',CODE_INVALID_OR_EXPIRED:'验证码不正确或已过期，请重试或重新获取。',CODE_ATTEMPTS_EXCEEDED:'验证码错误次数已达 5 次，请重新获取验证码。'};
 function authMessage(code){return ui(authErrors[code]||code||'');}
 const authFeedback=()=>`<p class="auth-feedback" role="status" aria-live="polite">${escape(authMessage(state.authFeedback))}</p>`;
 const emailField=(account=false)=>`<label class="field">${account?'账号（邮箱）':'邮箱'}<input name="email" type="email" autocomplete="${account?'username':'email'}" maxlength="254" required value="${escape(state.authEmail)}" ${state.authBusy?'disabled':''}></label>`;
 const emailCooling=kind=>(state.emailCooldowns[kind]||0)>Date.now();
 function emailAction(kind,label){return `<button type="button" class="line-button" data-action="listener-email-send" data-kind="${kind}" data-email-cooldown="${kind}" data-email-label="${label}" ${state.authBusy||emailCooling(kind)?'disabled':''}>${label}</button>`;}
 function emailStatus(){
  if(!state.user)return '';
  return '<p class="hint">邮箱用于登录和找回密码，无需注册验证。</p>';
 }
 function authView(){
  const busy=state.authBusy?'disabled':'',back=`<button type="button" class="quiet-button" data-action="listener-auth-mode" data-mode="login" ${busy}>返回登录</button>`;
  if(emailLink){
   if(emailLink.invalid)return `<section class="listener-email-flow"><p class="notice">链接无效或已过期，请申请一封新邮件。</p>${authFeedback()}<button type="button" class="primary-button" data-action="listener-auth-mode" data-mode="${emailLink.kind==='reset'?'forgot':'awaiting'}" ${busy}>申请新邮件</button>${back}</section>`;
   if(emailLink.kind==='verify')return `<section class="listener-email-flow" aria-busy="${state.authBusy}"><p class="notice">确认验证此邮件地址。验证后，请使用邮箱和密码登录。</p>${authFeedback()}<button type="button" class="primary-button" data-action="listener-verify" ${busy}>${state.authBusy?'处理中…':'确认验证邮箱'}</button>${back}</section>`;
   return `<form id="listener-reset-form" class="form-stack listener-email-flow" aria-busy="${state.authBusy}" novalidate><p class="notice">设置新密码后，请重新登录。</p><label class="field">新密码<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required ${busy}></label><label class="field">再次输入新密码<input name="confirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required ${busy}></label><p class="hint">密码需要 12–128 个字符。</p>${authFeedback()}<button type="submit" class="primary-button" ${busy}>${state.authBusy?'处理中…':'保存新密码'}</button>${back}</form>`;
  }
  const mode=state.authMode;
  if(mode==='forgot')return `<form id="listener-email-form" class="form-stack listener-email-flow" data-kind="forgot-password" aria-busy="${state.authBusy}" novalidate><p class="notice">输入注册邮箱，获取 6 位数字验证码以重设密码。</p>${emailField()}${authFeedback()}<button type="submit" class="primary-button" data-email-cooldown="forgot-password" data-email-label="获取验证码" ${state.authBusy||emailCooling('forgot-password')?'disabled':''}>获取验证码</button>${back}</form>`;
  if(mode==='awaiting'||mode==='reset-code'){
   const reset=mode==='reset-code',kind=reset?'forgot-password':'resend-verification';
   return `<form id="listener-code-form" class="form-stack listener-email-flow" data-purpose="${reset?'reset':'verify'}" aria-busy="${state.authBusy}" novalidate><p class="notice">${reset?'输入邮箱中的 6 位验证码并设置新密码。':'输入邮箱中的 6 位验证码，验证后使用邮箱和密码登录。'}</p>${emailField()}<p class="hint">邮箱填错了？可修改邮箱后重新获取验证码；注册邮箱有误时也可返回注册。</p><label class="field">6 位验证码<input class="listener-code-input" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required aria-describedby="listener-code-help" ${busy}></label><p id="listener-code-help" class="hint">验证码 10 分钟内有效，输错 5 次后需重新获取。</p>${reset?`<label class="field">新密码<input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required ${busy}></label><label class="field">再次输入新密码<input name="confirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required ${busy}></label><p class="hint">密码需要 12–128 个字符。</p>`:''}${authFeedback()}<div class="listener-code-actions"><button type="submit" class="primary-button" ${busy}>${state.authBusy?'处理中…':reset?'保存新密码':'确认验证邮箱'}</button>${emailAction(kind,'重新获取验证码')}</div><p class="hint">未收到验证码？请检查垃圾邮件，60 秒后可重新获取。</p>${back}${reset?'':`<button type="button" class="quiet-button" data-action="listener-auth-mode" data-mode="register" ${busy}>返回注册</button>`}</form>`;
  }
  const registering=mode!=='login';
  return `<p class="notice">${registering?'填写邮箱和密码即可注册，无需邮箱验证。':'使用账号和密码登录。'}</p><form id="listener-auth-form" class="form-stack" aria-busy="${state.authBusy}" novalidate>${emailField(true)}<label class="field">密码<input name="password" type="password" autocomplete="${registering?'new-password':'current-password'}" minlength="${registering?12:1}" maxlength="128" required ${busy}></label>${registering?`<p class="hint">邮箱用于登录和找回密码，请填写常用邮箱。昵称可在个人中心修改。</p><p class="hint">密码需要 12–128 个字符。</p><label class="check-field"><input name="consent" type="checkbox" required ${state.authConsent?'checked':''} ${busy}><span>我已阅读<a href="#legal">隐私说明</a>，同意创建听众账号</span></label>`:''}${authFeedback()}<button class="primary-button" type="submit" ${busy}>${state.authBusy?'处理中…':registering?'注册':'登录'}</button><button class="quiet-button" type="button" data-action="listener-auth-mode" data-mode="${registering?'login':'register'}" ${busy}>${registering?'已有账号？登录':'还没有账号？注册'}</button>${registering?'':`<button type="button" class="quiet-button" data-action="listener-auth-mode" data-mode="forgot" ${busy}>忘记密码？</button>`}</form>`;
 }
 function refreshEmailCooldowns(){
  root.querySelectorAll('[data-email-cooldown]').forEach(button=>{
   const seconds=Math.max(0,Math.ceil(((state.emailCooldowns[button.dataset.emailCooldown]||0)-Date.now())/1000));
   button.disabled=state.authBusy||seconds>0;
   button.textContent=ui(state.authBusy?'处理中…':button.dataset.emailLabel)+(seconds>0?` (${seconds}s)`:'');
  });
 }
 function emailCooldown(kind,milliseconds){state.emailCooldowns[kind]=Date.now()+milliseconds;refreshEmailCooldowns();}
 function restoreEmailDraft(){
  if(!['awaiting','reset-code'].includes(state.authMode))clearEmailDraft();
  const form=$('#listener-code-form');
  if(form)for(const field of ['code','password','confirmPassword'])if(form.elements[field])form.elements[field].value=emailDraft[field];
  refreshEmailCooldowns();
 }
 function changeAuthEmail(value){
  if(value!==state.authEmail){
   clearEmailDraft();state.authFeedback='';
   const form=$('#listener-code-form');
   if(form)for(const field of ['code','password','confirmPassword'])if(form.elements[field])form.elements[field].value='';
   const feedback=$('.auth-feedback');if(feedback)feedback.textContent='';
  }
  state.authEmail=value;
 }
 async function sendListenerEmail(kind,email){
  if(state.authBusy||emailCooling(kind))return;
  state.authEmail=email;state.authBusy=true;state.authFeedback='';render();
  try{
   await listenerApi('/api/listener/'+kind,'POST',{email});
   state.authMode=kind==='forgot-password'?'reset-code':'awaiting';
   emailDraft.purpose=kind==='forgot-password'?'reset':'verify';
   state.authOverride=true;state.accountPanel='profile';
   state.authFeedback=kind==='forgot-password'?'如果此邮箱可用于找回密码，你会收到 6 位数字验证码。':'如果此邮箱需要验证，你会收到 6 位数字验证码。';
   emailCooldown(kind,60000);
  }catch(error){state.authFeedback=authErrors[error.message]?error.message:'SERVICE_UNAVAILABLE';if(error.message==='RATE_LIMITED')emailCooldown(kind,15*60000);}
  finally{state.authBusy=false;render();}
 }
 async function completeEmailCode(form){
  if(state.authBusy)return;
  const purpose=form.dataset.purpose,email=form.elements.email.value.trim(),code=form.elements.code.value,password=form.elements.password?.value;
  const showError=message=>{state.authFeedback=message;form.querySelector('.auth-feedback').textContent=authMessage(message);};
  if(!/^[0-9]{6}$/.test(code)){showError('INVALID_CODE');return;}
  if(!form.reportValidity())return;
  if(purpose==='reset'){
   if(password.length<12||password.length>128){showError('INVALID_PASSWORD');return;}
   if(password!==form.elements.confirmPassword.value){showError('PASSWORD_MISMATCH');return;}
  }
  emailDraft={purpose,code,password:password||'',confirmPassword:form.elements.confirmPassword?.value||''};
  state.authEmail=email;state.authBusy=true;state.authFeedback='';render();
  try{
   await listenerApi('/api/listener/'+(purpose==='verify'?'verify-email':'reset-password'),'POST',{email,code,...(purpose==='reset'?{password}:{})});
   clearEmailDraft();state.authMode='login';state.accountPanel='profile';state.authOverride=true;
   state.authFeedback=purpose==='verify'?'邮箱验证成功，请使用邮箱和密码登录。':'密码已重设，请使用新密码登录。';
   if(purpose==='reset'){state.user=null;storage.set('user',null);}
   else if(state.user?.email.toLowerCase()===email.toLowerCase()){
    acceptListener({...state.user,emailVerified:true});state.authOverride=false;state.authFeedback='邮箱已验证';
   }
  }catch(error){state.authFeedback=authErrors[error.message]?error.message:'SERVICE_UNAVAILABLE';}
  finally{state.authBusy=false;render();}
 }
 async function completeEmailLink(password){
  if(state.authBusy||!emailLink?.token)return;
  const link=emailLink;
  state.authBusy=true;state.authFeedback='';render();
  try{
   await listenerApi('/api/listener/'+(link.kind==='verify'?'verify-email':'reset-password'),'POST',link.kind==='verify'?{token:link.token}:{token:link.token,password});
   if(emailLink!==link)return;
   clearEmailDraft();emailLink=null;state.authOverride=true;state.authMode='login';state.accountPanel='profile';
   state.authFeedback=link.kind==='verify'?'邮箱验证成功，请使用邮箱和密码登录。':'密码已重设，请使用新密码登录。';
   // Verification never creates a session. A reset invalidates the cached session too.
   if(link.kind==='reset'){state.user=null;storage.set('user',null);}
  }catch(error){if(emailLink===link){state.authFeedback=authErrors[error.message]?error.message:'SERVICE_UNAVAILABLE';if(error.message==='TOKEN_INVALID_OR_EXPIRED'){link.token='';link.invalid=true;}}}
  finally{if(emailLink!==link)link.token='';state.authBusy=false;render();}
 }
 async function submitListenerAuth(form){
  if(state.authBusy||!form.reportValidity())return;
  const registering=state.authMode==='register',data={email:form.elements.email.value.trim(),password:form.elements.password.value};
  state.authEmail=data.email;
  if(registering){data.consent=form.elements.consent.checked;data.consentVersion=window.BlackstonePrivacy?.version;state.authConsent=data.consent;}
  state.authBusy=true;state.authFeedback='';render();
  try{
   const result=await listenerApi('/api/listener/'+(registering?'register':'login'),'POST',data);
   if(result.emailVerificationRequired){clearEmailDraft();emailDraft.purpose='verify';state.authEmail=result.email||data.email;state.emailConfig=true;state.authMode='awaiting';state.authOverride=true;state.accountPanel='profile';state.pendingWelcomeEmail=data.email.toLowerCase();emailCooldown('resend-verification',60000);return;}
   if(!result.user)throw new Error('SERVICE_UNAVAILABLE');
   clearEmailDraft();acceptListener(result.user);state.profileDraft=null;state.profileFeedback='';state.profileError=false;
   state.profileWelcome=false;
   state.pendingWelcomeEmail='';state.authOverride=false;state.accountPanel=state.profileWelcome?'profile':'overview';
   const next=state.profileWelcome?'account':state.returnTo;state.returnTo='account';if(next!=='account')location.hash=next;
  }catch(error){state.authFeedback=authErrors[error.message]?error.message:'SERVICE_UNAVAILABLE';if(error.message==='EMAIL_NOT_VERIFIED'){clearEmailDraft();emailDraft.purpose='verify';state.authMode='awaiting';state.authOverride=true;state.accountPanel='profile';state.emailConfig=true;}}
  finally{state.authBusy=false;render();}
 }

 function prototypeControls(includeAudio=true){return `<details class="prototype-controls"><summary>原型体验设置</summary><a class="quiet-button" href="#stats">查看本次体验数据 ↗</a><a class="quiet-button" href="#community-admin">社区编辑预览 ↗</a>${includeAudio?`<section class="audio-settings"><h3>本机音频试听</h3><p>选择有权使用的本机音频测试播放；不上传，不代表同步广播。</p><button class="line-button" type="button" data-action="local-audio">选择音频文件</button>${state.localName?`<p>${verbatim(state.localName)}</p><button class="quiet-button" type="button" data-action="clear-audio">结束本机试听</button>`:''}</section>`:''}</details>`;}
 function publish(){if(!state.user)return pageShell('PUBLISH / 主持人申请','登录后申请成为主持人。','登录后可以提交频道申请与试播资料。','<button type="button" class="primary-button" data-action="creator-account">进入登录 / 注册 ↗</button>');
 if(serverCommunity){
  if(publisherAccount!==state.user.id||publisherLoading)return pageShell('PUBLISH / 主持人申请','正在核对申请状态。','正在确认账号的频道权限和申请状态…','<p role="status">请稍候。</p>');
  if(publisherError)return pageShell('PUBLISH / 主持人申请','暂时无法核对状态。',publisherError,'<button class="quiet-button" type="button" data-action="publisher-retry">重新核对</button>');
  if(!publisherAccess?.canUpload&&native)return pageShell('PUBLISH / 主持人申请','请在网页提交申请。',publisherAccess?.applicationPending?'申请已通过站内信送达暗地，确认并开通频道后即可发布电台。':'主持人申请和试播资料上传请在网页完成。App 暂不支持提交附件。','<a class="primary-button" href="https://blkstone.net/#publish" target="_blank" rel="noopener noreferrer">前往网页申请 ↗</a><button class="quiet-button" type="button" data-action="publisher-retry">刷新申请状态</button>');
  if(!publisherAccess?.canUpload&&publisherAccess?.applicationPending)return pageShell('PUBLISH / 主持人申请','申请已送达，等待暗地确认。','确认并开通频道权限后，个人中心入口会变为“发布电台”。','<button class="quiet-button" type="button" data-action="publisher-retry">刷新申请状态</button><a class="line-button" href="#account">返回个人中心</a>');
  if(!publisherAccess?.canUpload)return pageShell('PUBLISH / 主持人申请','申请成为频道主持人。','本站注册会员可申请。请介绍节目策划、选曲与更新计划；审核通过后进入三期试播。节目音乐及资料需具备播出授权，不得植入未授权广告或付费推广。','<form id="host-application-form" class="form-stack"><label class="field">申请频道<select name="channel" required><option value="" selected disabled>请选择频道</option>'+availableChannels.slice(1).map(c=>'<option value="'+escape(c.id)+'">'+escape(c.name)+'</option>').join('')+'</select></label><p class="hint">会员昵称：'+escape(listenerName())+'</p><label class="field">主持人名称<input name="hostName" maxlength="16" required></label><label class="field">拟定节目名称<input name="programName" maxlength="20" required></label><label class="field">节目简介<textarea name="programDescription" maxlength="40" rows="2" required></textarea></label><label class="field">主要音乐风格<input name="musicStyle" maxlength="20" required placeholder="例如：爵士、独立摇滚"></label><label class="field">预计每期时长<select name="episodeDuration" required><option value="" selected disabled>请选择</option><option value="15分钟">15 分钟</option><option value="20分钟">20 分钟</option><option value="30分钟">30 分钟</option></select></label><label class="field">预计更新频率<input name="updateFrequency" maxlength="12" required placeholder="例如：每两周一期"></label><label class="field">简单的自我介绍<textarea name="selfIntroduction" maxlength="25" rows="2" required></textarea></label><p class="hint" id="host-application-count" aria-live="polite">申请文字合计不超过 200 字</p><label class="file-zone"><strong>10–30 分钟 MP3 试播音频</strong><input type="file" id="host-application-audio" name="audio" accept="audio/mpeg,.mp3" required><span class="hint" id="host-application-file-info">音频需包含选曲、个人主持及基本编排；最大 100 MB。将通过站内信私密送达暗地。</span></label><p class="error" id="host-application-error" role="alert">'+escape(hostApplicationError)+'</p><button class="primary-button" type="submit" '+(hostApplicationBusy?'disabled':'')+'>'+(hostApplicationBusy?'正在发送申请…':'提交申请给暗地')+'</button></form>');
  const links=publisherAccess.channels.map(id=>{const c=catalog.channels.find(c=>c.id===id);return c?'<a class="primary-button" href="'+(native?'https://blkstone.net/#publish':'/admin/?new=episode&channel='+encodeURIComponent(id))+'">上传到'+escape(c.name)+' ↗</a>':'';}).join('');
  return pageShell('PUBLISH / 发布电台','把这一期，上传好。',native?'请在网页打开上传入口，登录同一个已授权账号。':'频道授权已核对，使用当前账号即可上传，无需另外设置后台密码。',accountPublishEntry()+'<div class="button-row">'+links+'</div><p class="hint">整期音频支持 MP3，最大 90MB。上传并保存后，通过站内信送审；管理员确认通过后公开，结果会发到你的站内信。</p>');
 }
 if(state.result)return pageShell('DRAFT / 资料预览','这一期，已整理好。',miniPreview?'节目审核资料已保存为本机草稿，尚未送审或发布。':'音频未上传，节目尚未发布。',`<div class="result-panel"><span class="creator-account">@${escape(state.result.creator===state.user?.id?listenerName():state.result.creator)}</span><h2>${verbatim(state.result.title)}</h2><p>${verbatim(state.result.description)}</p><p class="hint">${escape(catalog.channels.find(c=>c.id===state.result.channel)?.name)} / ${verbatim(state.result.fileName)}</p>${englishEditor(state.result)}<span class="tag">本机草稿</span><p class="hint">本机只保存节目文字资料；音频不会存入草稿。正式上传与送审请使用管理员已授权的频道管理入口。</p><div class="button-row"><button type="button" class="primary-button" data-action="edit-draft">继续编辑</button><a href="#radio?channel=${state.result.channel}" class="line-button">查看频道 ↗</a></div></div>`);

 const v=state.publishValues;return pageShell('PUBLISH / 节目资料','给这一期一个名字。','填写节目资料并保存本机草稿，无需邀请码。音频不会上传，节目尚未送审或发布。',`<form id="upload-form" class="form-stack"><label class="field">创作者账户<input readonly value="@${escape(listenerName())}"></label><label class="field">节目名称<input name="title" required maxlength="60" placeholder="这一期的标题" value="${escape(v.title)}"></label><label class="field">发布频道<select name="channel">${availableChannels.slice(1).map(c=>`<option value="${c.id}" ${v.channel===c.id?'selected':''}>${escape(c.name)}</option>`).join('')}</select></label><label class="field">整期情绪<textarea name="description" required maxlength="${miniPreview?100:500}" placeholder="不用逐首介绍，描述这段音乐带来的感受">${escape(v.description)}</textarea></label><label class="file-zone"><strong>选择节目音频</strong><input type="file" id="publish-file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg"><span class="hint" id="publish-file-info">${state.publishFile?verbatim(state.publishFile.name):'仅在本机选择，不会上传'}</span></label><label class="check-field"><input type="checkbox" name="rights" required><span>我确认有权上传节目及其中使用的内容。</span></label><label class="check-field"><input type="checkbox" name="autoEnglish" checked><span>生成英文版</span></label><p class="hint">保存时翻译中文标题和简介；仅处理这两项文字，不发送音频。</p><p class="error" id="upload-error" role="alert"></p><button class="primary-button" type="submit">${miniPreview?'保存节目审核资料草稿':'预览节目资料 ↗'}</button>${miniPreview?'<p class="hint">本机保存，不上传或送审；接入正式服务后由审核人员审核发布。</p>':''}<button class="quiet-button" type="button" data-action="reset-publish">清空当前表单</button></form>`);}

 const feedBoards=['collection','listening','originals','events'];
 const publicBoards=['all',...feedBoards];
 const shortBoardNames={collection:'Records',originals:'Originals',events:'Shows'};
 function boardTabLabel(id){
  const short=shortBoardNames[id],name=escape(boardName(id));
  return short?`<span class="board-full">${name}</span><span class="board-short" translate="no" lang="en">${short}</span>`:`<span>${name}</span>`;
 }
 const postBoards=feedBoards.filter(b=>b!=='events');
 function inBoard(post,board){return board==='all'?feedBoards.includes(post.channel):post.channel===board;}
 let postSheet=null;
 function openPostSheet(){
  if(state.imageBusy||communityWriting||postSheet?.open)return;
  if(!state.user){state.returnTo=location.hash.slice(1);state.accountPanel='profile';location.hash='account';announce(english()?'Sign in to post.':'登录后就可以发帖。');return;}
  const board=postBoards.includes(state.communityChannel)?state.communityChannel:'listening';
  const owner=state.user.id,sheet=document.createElement('dialog');
  if(state.topicDrafts[board]?.images.length){location.hash=boardHref(board)+'&compose=1';return;}
  postSheet=sheet;sheet.id='post-sheet';sheet.setAttribute('aria-label',english()?'New post':'发帖');
  sheet.innerHTML=`<button type="button" data-pick="album">${english()?'Choose from album':'从相册选择'}</button>
   <input type="file" hidden multiple accept="image/*" id="post-album">
   <button type="button" data-pick="camera">${english()?'Camera':'相机'}</button>
   <input type="file" hidden accept="image/*" capture="environment" id="post-camera">
   <p role="status" hidden></p><button type="button" data-cancel>${english()?'Cancel':'取消'}</button>`;
  const status=sheet.querySelector('[role=status]');
  const active=()=>sheet.open&&state.user?.id===owner;
  function edit(){
   if(!active())return;
   sheet.close();location.hash=boardHref(board)+'&compose=1';
  }
  sheet.addEventListener('click',e=>{
   const el=e.target;
   if(el===sheet||el.hasAttribute('data-cancel')){sheet.close();return;}
   if(!active()||state.imageBusy)return;
   if(el.dataset.pick)sheet.querySelector('#post-'+el.dataset.pick).click();
  });
  sheet.addEventListener('change',async e=>{
   if(!active()||!e.target.files?.length||state.imageBusy)return;
   const files=Array.from(e.target.files);e.target.value='';
   status.hidden=false;status.textContent=ui('图片处理中…');
   const draft=forumDraft(board);
   const images=await prepareTopicImages(files,draft,message=>{status.textContent=ui(message);});
   if(!images||!active()||state.topicDrafts[board]!==draft)return;
   draft.images.push(...images);edit();
  });
  sheet.addEventListener('close',()=>{sheet.remove();if(postSheet===sheet)postSheet=null;},{once:true});
  root.appendChild(sheet);sheet.showModal();
 }
 function choosePostBoard(){
  return `<div class="post-destination"><strong>选择发帖版块</strong><div class="button-row">${postBoards.map(b=>`<a class="line-button" href="${boardHref(b)}&compose=1">${escape(boardName(b))}</a>`).join('')}</div></div>`;
 }
 function noteHref(note){
  return note.episode ? '#radio?channel='+encodeURIComponent(note.channel)+'&episode='+encodeURIComponent(note.episode) : boardHref(note.channel||'blackstone',note.kind==='reply'?note.parentId:note.id);
 }
 function boardName(id){return id==='all'?'全部':id==='news'?'黑石新闻':id==='originals'?'原创发布':id==='events'?'演出信息':id==='collection'?'唱片收藏分享':id==='listening'?'听歌交流':stationShortName(catalog.channels.find(c=>c.id===id)||current())+'频道';}
 function boardModerator(id){if(serverCommunity)return (boardModerators[id]||[]).join('、')||'—';return catalog.channels.find(c=>c.id===id)?.moderatorName || (id==='blackstone'?'暗地':'—');}
 function boardHref(id,post){return '#community?channel='+encodeURIComponent(id)+(post?'&post='+encodeURIComponent(post):'');}
 function viewedBoard(){return ['community','community-admin','book'].includes(state.page)?state.communityChannel:current().id;}
 function visualCommunityPost(post){return post.channel==='events'||!!post.images?.length||!!forumFilm(post);}
 function channelPosts(channel=current().id,sort='latest'){
  if(channel!=='all')return communityModel.list(posts,channel,sort).filter(p=>!p.episode&&visualCommunityPost(p));
  const feed=posts.filter(p=>inBoard(p,'all')&&!p.episode&&visualCommunityPost(p));
  if(serverCommunity)return feed;
  return feed.sort((a,b)=>(sort==='featured'?(b.pinnedAt||0)-(a.pinnedAt||0):0)||b.createdAt-a.createdAt||b.id.localeCompare(a.id));
 }
 function currentPost(id){return posts.find(p=>p.id===id&&p.channel===viewedBoard());}
 function retainChannelPosts(){posts=communityModel.retain(posts);}
 function forumDraft(board=state.communityChannel){return state.topicDrafts[board]||(state.topicDrafts[board]={title:'',text:'',images:[],when:'',venue:'',lineup:'',ticket:''});}
 function eventDetails(post){if(post.channel!=='events')return '';const e=post.event||{};return `<dl class="event-details"><div><dt>时间</dt><dd translate="no">${escape(e.when?.replace('T',' ')||'待公布')} <small>北京时间</small></dd></div><div><dt>场地</dt><dd translate="no">${escape(e.venue)}</dd></div><div><dt>阵容</dt><dd translate="no">${escape(e.lineup)}</dd></div></dl>${communityModel.ticketURL(e.ticket)?`<a class="line-button ticket-link" href="${escape(communityModel.ticketURL(e.ticket))}" target="_blank" rel="noopener noreferrer">查看购票信息 ↗</a>`:''}`;}
 function imageGrid(images,editing=false){return images.length?`<div class="topic-images ${editing?'draft-images':''}">${images.map((src,i)=>`<div><button type="button" class="topic-image" data-image="${escape(src)}" aria-label="查看图片 ${i+1}"><img src="${escape(src)}" alt="帖子配图 ${i+1}" loading="lazy"></button>${editing?`<button type="button" class="image-remove" data-remove-image="${i}" aria-label="移除图片 ${i+1}">×</button>`:''}</div>`).join('')}</div>`:'';}
 function topicRow(post){
  const film=forumFilm(post),media=post.images[0];
  const fromAll=state.communityChannel==='all'&&!state.communitySearchTerm;
  const href=boardHref(post.channel,post.id)+(fromAll?'&from=all':'');
  const source=feedBoards.includes(post.channel)?boardName(post.channel):'';
  return `<article class="topic-row ${film?'has-media has-film':media?'has-media':'text-only'}" data-post-id="${escape(post.id)}">${film?filmCard(film):media?`<a class="topic-thumb" href="${href}" aria-label="${escape(post.title)}"><img src="${escape(media)}" alt="帖子封面" loading="lazy"></a>`:''}<a class="topic-main" href="${href}"><h3 translate="no">${escape(post.title)}</h3><div class="topic-byline"><small><span translate="no">@${escape(authorName(post))}</span>${post.channel==='events'?'<span>编辑发布</span>':''}</small><div class="topic-labels">${source?`<span class="topic-source">${escape(source)}</span>`:''}${post.tags?.includes('original')?'<span class="original-label">原创</span>':''}${post.pinnedAt?'<span class="pinned-label">置顶</span>':''}${post.channel==='events'?`<span class="event-date" translate="no">${escape(post.event?.when?.slice(5,10).replace('-',' / '))}</span>`:''}</div></div></a></article>`;}
 const noteDrafts=new Map();
 let episodeNotesPage=0,episodeNotesMore=false,episodeNotesLoading=false,episodeNotesError=false,notesRequest=0;
 function noteKey(c){return JSON.stringify([state.user?.id||state.user?.name,c.id,c.currentEpisodeId]);}
 function canComment(c){
  return !!c.currentEpisodeId&&(!serverCommunity||c.managedContent||(!native&&c.id==='blackstone'&&c.currentEpisodeId==='001'));
 }
 function renderNotebook(){
  const panel=$('.radio-notebook');
  if(state.page!=='radio'||!panel)return;
  panel.innerHTML=notebook();locale.apply(panel,english());
 }
 async function loadEpisodeNotes(more=false){
  const c=current(),episode=c.currentEpisodeId;
  if(!serverCommunity||state.page!=='radio'||!canComment(c))return;
  const request=++notesRequest,page=more?episodeNotesPage+1:0;
  episodeNotesLoading=true;episodeNotesError=false;
  if(!more){episodeNotesPage=0;episodeNotesMore=false;posts=posts.filter(p=>!p.episode);}
  renderNotebook();
  try{
   const result=await listenerApi('/api/community?'+new URLSearchParams({board:c.id,episode,sort:'latest',page}));
   if(request!==notesRequest)return;
   const rows=communityModel.normalize(result.posts).filter(p=>p.channel===c.id&&p.episode===episode);
   posts=[...posts.filter(p=>more?!rows.some(r=>p.id===r.id):p.channel!==c.id||p.episode!==episode),...rows];
   episodeNotesPage=page;episodeNotesMore=!!result.hasMore;
  }catch{if(request===notesRequest)episodeNotesError=true;}
  finally{if(request===notesRequest){episodeNotesLoading=false;renderNotebook();}}
 }
 function notebook(){
  const c=current(),key=noteKey(c);
  const open=canComment(c);
  const submit=open&&state.user?.id?`<button type="submit" form="episode-note-form" class="line-button" ${communityWriting?'disabled':''}>发布留言</button>`:'';
  const heading=`<div class="forum-preview-heading"><h2 class="forum-signature">想说几句</h2>${submit}</div>`;
  if(!open)return heading+'<p class="hint">节目发布后开放留言。</p>';
  const list=posts.filter(p=>p.channel===c.id&&p.episode===c.currentEpisodeId).sort((a,b)=>b.createdAt-a.createdAt);
  const visible=state.notesExpanded?list:list.slice(0,3);
  const editor=state.user?.id?`<form id="episode-note-form" data-episode="${escape(c.currentEpisodeId)}" data-board="${escape(c.id)}">
    <textarea name="text" aria-label="写留言" maxlength="500" required rows="2" placeholder="写下你的留言…">${escape(noteDrafts.get(key)||'')}</textarea></form>`:
    `<a class="note-login" href="#account" data-return="radio?channel=${c.id}&episode=${c.currentEpisodeId}">注册 / 登录后留言</a>`;
  return `<div class="episode-comments" id="episode-comments">${visible.map(p=>`<article data-post-id="${escape(p.id)}"><div><strong translate="no">${escape(authorName(p))}</strong><small translate="no">${escape(p.date)}</small></div><p translate="no">${escape(p.text)}</p>${ownContentActions(p)}</article>`).join('')}</div>
   ${episodeNotesError?'<button class="quiet-button" data-action="retry-notes">留言加载失败，点击重试</button>':episodeNotesLoading?'<p class="hint" role="status">正在加载留言…</p>':!list.length?'<p class="hint">还没有留言，来写第一条吧。</p>':''}
   ${list.length>3?`<button class="quiet-button" data-action="toggle-notes" aria-controls="episode-comments" aria-expanded="${state.notesExpanded}">${state.notesExpanded?'收起留言 ↑':'展开其他留言 ↓'}</button>`:''}
   ${state.notesExpanded&&episodeNotesMore&&!episodeNotesLoading&&!episodeNotesError?'<button class="quiet-button" data-action="more-notes">加载更多留言</button>':''}
   ${heading}${editor}`;
 }
 function submitEpisodeNote(form){
  const c=current(),key=noteKey(c),board=c.id,episode=c.currentEpisodeId,text=form.elements.text.value.trim();
  if(!state.user?.id||!canComment(c)||communityWriting||!text||text.length>500||form.dataset.board!==board||form.dataset.episode!==episode)return;
  if(serverCommunity){
   writeCommunity({action:'post',board,episode,text},async result=>{
    noteDrafts.delete(key);
    if(state.page!=='radio'||noteKey(current())!==key)return;
    announce(result.status==='pending'?'已提交，等待管理员审核。':'留言已发布。');
    await loadEpisodeNotes();
   });
   return;
  }
  const note={id:'note-'+Date.now(),channel:board,episode,text,author:state.user.name,authorName:listenerName(),date:dateLabel(),createdAt:Date.now(),pinnedAt:0,likes:0,replies:[]};
  const updated=[note,...posts];
  if(!storage.set('posts',updated)){announce('存储空间不足，修改未保存。');return;}
  posts=updated;noteDrafts.delete(key);renderNotebook();announce('已保存在本机。');
 }
 function topicComposer(admin=false){
  const d=forumDraft(),mobile=miniPreview&&!admin,board=d.destination||state.communityChannel;
  const isEvent=board==='events',isOriginal=board==='originals',imageRequired=!isEvent;
  if(isEvent&&!admin)return '';if(!state.user)return `<p class="hint"><a href="#account" data-return="${escape(location.hash.slice(1))}">登录 / 注册</a>后，可以发帖和回复。</p>`;
  const tools=`${imageGrid(d.images,true)}<div class="composer-tools"><label class="image-picker line-button">＋ 添加图片 <small>${d.images.length}/6</small><input id="topic-images" type="file" multiple accept="image/jpeg,image/png,image/webp" ${state.imageBusy||d.images.length>=6?'disabled':''}></label><span class="hint">${imageRequired?'<span>至少添加 1 张图片</span> · ':''}JPG / PNG / WebP · <span>每张不超过 2MB</span></span></div>`;
  const destination=mobile?`<label class="field post-board">${english()?'Board':'发帖版块'}<select name="destination" ${communityWriting?'disabled':''}>${postBoards.map(b=>`<option value="${b}" ${b===board?'selected':''}>${escape(boardName(b))}</option>`).join('')}</select></label>`:'';
  return `<form id="topic-form" class="form-stack" data-board="${board}">${mobile?'':`<h2>${isEvent?'发布演出信息':'发布图片帖子'}</h2>`}
   ${imageRequired?tools:''}<label class="field">${isEvent?'演出名称':'标题'}<input name="title" maxlength="60" required value="${escape(d.title)}" placeholder="${isEvent?'哪一场，值得出门？':'给这段话起个名字'}"></label>${isEvent?`<div class="event-fields"><label class="field">演出时间（北京时间）<input type="datetime-local" name="when" required value="${escape(d.when)}"></label><label class="field">城市与场地<input name="venue" maxlength="120" required value="${escape(d.venue)}"></label><label class="field">演出阵容<input name="lineup" maxlength="200" required value="${escape(d.lineup)}"></label><label class="field">购票链接（选填）<input name="ticket" type="url" value="${escape(d.ticket)}" maxlength="1000" placeholder="https://"></label></div>`:''}<label class="field">${isEvent?'演出介绍':'正文'}<textarea name="text" maxlength="3000" rows="6" required placeholder="${isEvent?'写下演出介绍、入场须知或推荐理由。':'可以是听歌感受、唱片发现，或者一段现场记忆。'}">${escape(d.text)}</textarea></label>
   ${destination}${isOriginal?`<label class="check-field"><input type="checkbox" name="original" ${d.original?'checked':''}>添加“原创”标签：我确认本文为本人原创，所用素材有权发布。</label>`:''}${isEvent?tools:''}<div class="button-row"><button class="primary-button" type="submit" ${state.imageBusy||communityWriting||imageRequired&&!d.images.length?'disabled':''}>${communityWriting?'提交中…':state.imageBusy?'图片处理中…':isEvent?'保存演出信息':'发布图片帖子'} ↗</button><button class="quiet-button" type="button" data-action="forum-compose">收起</button></div></form>`;
 }
 function postGallery(images){
  if(!images.length)return '';
  const many=images.length>1;
  const slides=images.map((src,i)=>`<button type="button" class="topic-image" data-image="${escape(src)}" aria-label="查看图片 ${i+1}"><img src="${escape(src)}" alt="帖子配图 ${i+1}" draggable="false" loading="${i?'lazy':'eager'}"></button>`).join('');
  const controls=many?`<button type="button" class="gallery-prev" data-slide="-1" aria-label="上一张" disabled>‹</button><button type="button" class="gallery-next" data-slide="1" aria-label="下一张">›</button><span class="gallery-count" aria-live="polite" translate="no">1 / ${images.length}</span>`:'';
  return `<div class="post-gallery${many?'':' single'}"><div class="gallery-track">${slides}</div>${controls}</div>`;
 }
 function galleryIndex(track){return Math.max(0,Math.min(track.children.length-1,Math.round(track.scrollLeft/(track.clientWidth||1))))}
 function stepGallery(track,step){
  const idx=Math.max(0,Math.min(track.children.length-1,galleryIndex(track)+step));
  track.scrollTo({left:idx*track.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  return idx;
 }
 root.addEventListener('scroll',event=>{
  const track=event.target;
  if(!track.classList?.contains('gallery-track')||track.children.length<2)return;
  const box=track.parentElement,i=galleryIndex(track),total=track.children.length,label=box.querySelector('.gallery-count'),text=(i+1)+' / '+total;
  if(label.textContent===text)return;
  label.textContent=text;box.querySelector('.gallery-prev').disabled=i===0;box.querySelector('.gallery-next').disabled=i===total-1;
 },true);
 root.addEventListener('keydown',event=>{
  if(!['ArrowLeft','ArrowRight'].includes(event.key))return;
  const box=event.target.closest?.('.post-gallery');if(!box)return;
  event.preventDefault();const track=box.querySelector('.gallery-track'),i=stepGallery(track,event.key==='ArrowLeft'?-1:1);
  track.children[i].focus({preventScroll:true});
 });
 function showReplyEmojis(form,open){
  form.querySelector('.reply-emojis').hidden=!open;
  form.querySelector('.reply-emoji-toggle').setAttribute('aria-expanded',String(open));
 }
 root.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const form=event.target.closest?.('.reply-form[data-post]');
  if(form&&form.querySelector('.reply-emojis:not([hidden])')){
   showReplyEmojis(form,false);form.querySelector('.reply-emoji-toggle').focus();
  }
 });
 function publicThread(post){
  return serverCommunity&&post?.id&&post.channel&&!post.episode&&post.kind!=='reply'&&post.status==='published';
 }
 function postShareTools(post){
  if(!publicThread(post))return '';
  return `<div class="post-share-tools"><button type="button" class="quiet-button" data-post-share="system">分享帖子</button><button type="button" class="quiet-button" data-post-share="copy">复制链接</button></div>`;
 }
 async function shareForumPost(post,mode){
  if(!publicThread(post))return;
  const url='https://blkstone.net/'+boardHref(post.channel,post.id);
  const payload={title:post.title,text:post.title,url};
  if(mode==='system'){
   try{
    if(native?.share){await native.share(payload);return;}
    if(navigator.share){await navigator.share(payload);return;}
   }catch(error){
    if(error?.name==='AbortError'||/cancel|取消/i.test(error?.message||''))return;
   }
  }
  try{
   if(native?.copyText)await native.copyText(url);
   else await navigator.clipboard.writeText(url);
   announce('帖子链接已复制。');return;
  }catch(_){
   const tools=root.querySelector('.post-share-tools');
   if(!tools||tools.closest('[data-post-id]')?.dataset.postId!==post.id)return;
   let field=tools.querySelector('input');
   if(!field){field=document.createElement('input');field.readOnly=true;field.type='text';field.setAttribute('aria-label','帖子链接');tools.append(field);}
   field.value=url;field.focus();field.select();announce('请手动复制帖子链接。');
  }
 }
 // Only editorially verified sources can supply a frame. Post text is never used as HTML or a frame URL.
 function forumFilm(post){
  const official='https://www.raiplay.it/video/2025/02/The-Last-Ride---Original-language---Il-Fattore-Umano---Puntata-del-24022025-38b51381-1883-4f67-8904-e637de519f40.html';
  const lines=String(post.text??'').split(/\r?\n/);
  if(!lines.some(line=>line.trim()===official))return null;
  return {official,player:official.replace('/video/','/iframe/video/'),poster:'assets/last-ride-1740409524779.jpg',
   title:'《最后一站》',duration:'48:51',body:lines.filter(line=>line.trim()!==official).join('\n').trim()};
 }
 function filmCard(film){
  // Use a real external link in the App: the protected WebView disallows third-party frames.
  const screen=native?'a':'button';
  const action=native?'href="'+escape(film.official)+'" target="_blank" rel="noopener noreferrer"':'type="button" data-play-film';
  return `<figure class="forum-film">
   <${screen} ${action} class="film-screen" aria-label="${native?'在 RaiPlay 打开':'播放'}${escape(film.title)}，RaiPlay 原声版">
    <img src="${escape(film.poster)}" width="700" height="394" alt="${escape(film.title)}剧照">
    <svg aria-hidden="true" viewBox="0 0 56 56" width="56" height="56"><circle cx="28" cy="28" r="27" fill="#101311bb" stroke="#ffffffbd"/><path d="M23 17L40 28L23 39Z" fill="white"/></svg>
    <span>${escape(film.duration)}</span>
   </${screen}>
   <figcaption><a href="${escape(film.official)}" target="_blank" rel="noopener noreferrer">在 RaiPlay 观看完整版 ↗</a></figcaption>
  </figure>`;
 }
 function playForumFilm(button){
  const post=posts.concat(state.communitySearchResults||[]).find(p=>p.id===button.closest('[data-post-id]')?.dataset.postId);
  const film=post&&forumFilm(post);if(!film)return;
  const frame=document.createElement('iframe');
  frame.className='film-screen';frame.title=film.title+' · RaiPlay';frame.src=film.player;
  frame.allow='autoplay; fullscreen; picture-in-picture; encrypted-media';frame.allowFullscreen=true;
  frame.referrerPolicy='strict-origin-when-cross-origin';button.replaceWith(frame);frame.focus({preventScroll:true});
 }
 function threadBody(post){
  const film=forumFilm(post);
  return (film?filmCard(film):'')+`<p class="thread-body" translate="no">${escape(film?film.body:post.text)}</p>`;
 }
 function threadBack(board){return boardHref(new URLSearchParams(location.hash.split('?')[1]).get('from')==='all'?'all':board);}
 function thread(post){return `${miniPreview?'':`<a class="quiet-button" href="${threadBack(post.channel)}">← 返回版块</a>`}<article class="forum-thread" data-post-id="${escape(post.id)}"><div class="post-meta">${post.tags?.includes('original')?'<span class="original-label">原创</span>':''}${post.pinnedAt?'<span class="pinned-label">热帖置顶</span>':''}<span translate="no">@${escape(authorName(post))} · ${escape(post.date)}</span></div><h2 translate="no">${escape(post.title)}</h2>${eventDetails(post)}${postGallery(post.images)}${threadBody(post)}<div class="post-actions">${postShareTools(post)}${ownContentActions(post)}<button class="quiet-button" type="button" data-report="${escape(post.id)}">举报</button></div></article>${post.channel==='events'?'':`<section class="thread-replies">${post.replies.length?'<h2>回复</h2>':''}${post.replies.map(r=>`<article class="reply"><strong translate="no">@${escape(authorName(r))}</strong><p translate="no">${escape(r.text)}</p>${ownContentActions({...r,kind:"reply",channel:post.channel,parentId:post.id})}</article>`).join('')}${state.user?`<form class="reply-form" data-post="${escape(post.id)}"><label class="field">回复<textarea name="text" maxlength="300" required rows="3" placeholder="认真回应，也认真听。">${escape(state.replyDrafts[post.id]||'')}</textarea></label><div class="reply-tools"><button type="button" class="reply-emoji-toggle" aria-controls="reply-emojis" aria-expanded="false"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9.25"/><path d="M9 9h.1M15 9h.1M8.5 14a4 4 0 0 0 7 0"/></svg>表情</button><button class="line-button" type="submit" ${communityWriting?'disabled':''}>发送回复 ↗</button></div><div class="reply-emojis" id="reply-emojis" role="group" aria-label="常用表情" translate="no" hidden>${communityModel.replyEmojis.map(emoji=>`<button type="button" data-reply-emoji="${emoji}">${emoji}</button>`).join('')}</div></form>`:`<a class="line-button" href="#account" data-return="community?channel=${post.channel}&post=${encodeURIComponent(post.id)}">登录后回复 ↗</a>`}</section>`}`;}

 function community(){
  if(miniPreview&&state.forumComposer)return `<section class="community-page post-editor">${mobileBar('发布图片帖子',{action:'forum-compose',label:'收起'})}${topicComposer()}</section>`;
  const id=state.communityChannel,isEvent=id==='events',searching=!!state.communitySearchTerm&&!state.topicId;
  const list=searching?state.communitySearchResults:channelPosts(id,state.forumSort),post=posts.find(p=>p.id===state.topicId&&p.channel===id);
  const searchForm=`<form class="community-search-form" data-community-search-form ${state.communitySearchOpen?'':'hidden'}><label class="sr-only" for="community-search-input">站内搜索</label><input id="community-search-input" name="q" type="search" maxlength="100" autocomplete="off" placeholder="搜索帖子、演出或音乐人" value="${escape(state.communityQuery)}" required><button class="quiet-button" type="submit">搜索</button>${state.communitySearchTerm?'<button class="community-search-clear" type="button" data-action="community-search-clear" aria-label="清除搜索">×</button>':''}</form>`;
  const searchBody=searching?`${state.communitySearchError?`<p class="notice" role="alert">${escape(state.communitySearchError)}</p>`:''}${state.communitySearchLoading&&!list.length?'<p class="hint" role="status">正在搜索社区内容…</p>':list.length?`<div class="topic-feed">${list.map(topicRow).join('')}</div>`:state.communitySearchError?'':'<div class="forum-empty"><span>SEARCH</span><h3>没有找到相关帖子。</h3><p>试试唱片、歌曲、音乐人或演出场地名称。</p></div>'}${state.communitySearchMore?'<button class="line-button" type="button" data-action="community-search-more" '+(state.communitySearchLoading?'disabled':'')+'>加载更多结果</button>':''}`:'';
  const compactFeed=miniPreview&&!state.topicId;
  const searchToggle=`<button class="community-search-toggle" type="button" data-action="community-search-toggle" aria-label="站内搜索" aria-expanded="${state.communitySearchOpen}"><img src="assets/icons/magnifying-glass.svg" alt=""></button>`;
  const forumHeader=compactFeed?'':miniPreview
   ?mobileBar('社区',{href:threadBack(id),label:'← 返回版块',right:searchToggle})+searchForm
   :`<header class="community-heading"><div><h1>黑石音乐社区</h1></div>${searchToggle}</header>${searchForm}`;
  const mobileSearch=compactFeed?searchToggle:'';
  const mobileForm=compactFeed?searchForm:'';
  const boardBody=searching?`<div class="board-heading"><h2>搜索结果</h2>${mobileSearch}</div>${mobileForm}${searchBody}`:`${state.forumComposer?(id==='all'?choosePostBoard():topicComposer()):''}<div class="forum-filters" aria-label="帖子排序">${(isEvent?[['upcoming','即将演出'],['past','往期演出']]:[['featured','编辑推荐'],['latest','最新']]).map(([key,label])=>`<button class="quiet-button" data-forum-sort="${key}" aria-pressed="${state.forumSort===key}" type="button">${label}</button>`).join('')}${isEvent&&list.length?`<span>${list.length} 场演出</span>`:''}${mobileSearch}</div>${mobileForm}${communityLoading&&!list.length||communityError?'':list.length?`<div class="topic-feed">${list.map(topicRow).join('')}</div>`:`<div class="forum-empty"><span>${isEvent?'LIVE':'01 / HELLO'}</span><h3>${isEvent?'下一场相遇，正在路上。':'先听一会儿，再说点什么。'}</h3><p>${isEvent?'演出信息整理好后，会出现在这里。':'分享唱片、现场和听歌的心情。'}</p></div>`}`;
  return `<section class="community-page${compactFeed?' compact-feed':''}${state.localName?' has-listening':''}">${forumHeader}<div class="community-layout"><nav class="board-nav" aria-label="社区版块">${publicBoards.map(b=>`<a class="${id===b?'selected':''} ${b==='events'?'events-board':''}" href="${boardHref(b)}" ${id===b?'aria-current="page"':''}>${boardTabLabel(b)}</a>`).join('')}</nav><div class="board-content" aria-busy="${communityLoading&&!searching}">${serverCommunity&&!searching?`${communityError?`<p class="notice" role="alert">${escape(communityError)}</p><button class="quiet-button" data-action="community-refresh">重试</button>`:''}`:''}${state.topicId?communityLoading?'':communityError?'':post?thread(post):`<p class="empty-state">这篇帖子已移除或不属于当前版块。</p><a href="${boardHref(id)}">返回版块 ↗</a>`:boardBody}${!searching&&serverCommunity&&!state.topicId&&communityMore?'<button class="line-button" type="button" data-action="community-more">加载更多帖子</button>':''}</div></div>${state.localName?`<div class="community-listening"><span><i aria-hidden="true">●</i> ${escape(stationShortName(current()))} · ${escape(current().episode)}</span><a href="#radio?channel=${current().id}">回到播放界面 ↗</a><button type="button" class="quiet-button" data-action="play" aria-label="播放或暂停电台">${audio.paused?'▶':'Ⅱ'}</button></div>`:''}</section>`;
 }
 function moveForm(p){return `<form class="move-post-form" data-post="${escape(p.id)}"><label class="field">移动到版块<select name="destination" required>${communityModel.boards.filter(b=>b!==p.channel).map(b=>`<option value="${b}">${escape(boardName(b))}</option>`).join('')}</select></label><details><summary>移入演出信息时，补充演出资料</summary><div class="event-fields"><label class="field">演出时间（北京时间）<input name="when" type="datetime-local" value="${escape(p.event?.when||'')}"></label><label class="field">城市与场地<input name="venue" maxlength="120" value="${escape(p.event?.venue||'')}"></label><label class="field">演出阵容<input name="lineup" maxlength="200" value="${escape(p.event?.lineup||'')}"></label><label class="field">购票链接（选填）<input name="ticket" type="url" value="${escape(p.event?.ticket||'')}"></label></div></details><button type="submit" class="line-button">移动帖子 ↗</button></form>`;}
 function communityAdmin(){if(serverCommunity)return pageShell('COMMUNITY / 管理','社区管理','使用独立的后台账号登录，权限由服务器核验。','<a class="primary-button" href="https://blkstone.net/admin/" target="_blank" rel="noopener">进入管理后台 ↗</a>');if(!state.user)return pageShell('LOCAL / EDITOR','社区编辑预览','本机预览','<p class="hint">登录本机体验身份后可预览编辑功能。</p><a href="#account">登录 / 注册</a>');const id=state.communityChannel,list=posts.filter(p=>p.channel===id).sort((a,b)=>b.pinnedAt-a.pinnedAt||b.createdAt-a.createdAt);return pageShell('LOCAL / EDITOR','社区编辑预览','仅保存在本机，正式发布需接入编辑权限和社区服务。',`<nav class="community-tabs">${communityModel.boards.map(b=>`<button class="line-button" type="button" data-community-channel="${b}" aria-pressed="${id===b}">${escape(boardName(b))}</button>`).join('')}</nav><h2>${escape(boardName(id))}</h2>${id==='events'?`<button class="primary-button" type="button" data-action="forum-compose">＋ 发布演出信息</button>${state.forumComposer?topicComposer(true):''}`:''}<p class="hint">每个版块最多置顶三条。演出可通过下架后重新发布来更新。</p>${list.map(p=>`<article class="post"><h3 translate="no">${escape(p.title)}</h3>${p.pinnedAt?'<span class="pinned-label">热帖置顶</span>':''}<div class="button-row"><button class="quiet-button" type="button" data-pin="${escape(p.id)}">${p.pinnedAt?'取消置顶':'置顶热帖'}</button>${id==='events'?`<button class="quiet-button" type="button" data-action="event-remove" data-id="${escape(p.id)}">下架演出</button>`:''}<a href="${boardHref(id,p.id)}">查看帖子 ↗</a></div>${moveForm(p)}</article>`).join('')||'<p class="empty-state">这个版块还没有帖子。</p>'}`);}
 function book(){return community();}
 async function prepareTopicImages(picked,d,report){
  if(picked.length+d.images.length>6){report('每篇帖子最多六张图片。');return;}if(picked.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size<=0||f.size>communityModel.maxImageBytes)){report('请选择不超过 2MB 的 JPG、PNG 或 WebP 图片。');return;}
  state.imageBusy=true;try{const images=[];for(const file of picked){const src=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('read'));reader.readAsDataURL(file);});const img=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('image'));image.src=src;});if(!img.naturalWidth||img.naturalWidth*img.naturalHeight>80000000)throw new Error('dimensions');let result;for(const edge of [1280,960,720]){const scale=Math.min(1,edge/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);result=canvas.toDataURL('image/jpeg',.76);if(result.length<=320000&&communityModel.imageOK(result))break;}if(!communityModel.imageOK(result))throw new Error('size');images.push(result);}return images;}catch(_){report('图片处理失败，请试试其他图片。原草稿已保留。');}finally{state.imageBusy=false;}
 }
 function cart(){return pageShell('BLACKSTONE / CART','购物车','', (miniPreview?'':'<a href="#account" data-action="account-overview" class="return-link">← 返回个人中心</a>')+'<div class="cart-coming-soon"><img src="assets/icons/shopping-cart.svg" alt=""><h2>购物车正在准备中</h2><p>你可以先逛逛黑石商店，查看商品与购买方式。</p><a class="primary-button" href="#store">逛逛黑石商店 ↗</a></div>',{href:'#account',label:'返回个人中心'});}
 function store(){
  const content=window.BlackstoneContent?window.BlackstoneContent.store(english()):`<section class="inner-page store-preview"><a href="#radio" class="return-link">← 返回电台</a><div class="shop-sign">黑石商店<span>COMING SOON / 敬请期待</span></div></section>`;
  return miniPreview?mobileBar('黑石商店',{section:true})+content:content;
 }
 function legal(){
  const policy=window.BlackstonePrivacy,en=english(),sections=en?policy.en:policy.zh;
  const title=en?'Blackstone Radio Privacy Policy':'黑石电台隐私政策';
  const info=en?'Operator: Noir (暗地) · Updated '+policy.version:'运营者：暗地 · 更新日期：'+policy.version;
  return pageShell('BLACKSTONE / PRIVACY',title,info,`<div class="privacy-copy" translate="no">
    <div class="privacy-links"><a href="#delete-account">${en?'Delete account':'注销账号'} ↗</a><a href="mailto:${policy.contact}">${policy.contact}</a></div>
    <ul class="policy-list">${sections.map(([heading,body])=>`<li><h2>${escape(heading)}</h2><p>${escape(body)}</p></li>`).join('')}</ul>
    <p>${en?'Privacy and copyright inquiries':'隐私及版权问题请联系'}：<a href="mailto:${policy.contact}">${policy.contact}</a></p>
    <a class="line-button" href="#delete-account">${en?'Delete account':'注销账号'} ↗</a>
    <a class="quiet-button" href="#account">${en?'Back to account':'返回个人中心'}</a></div>`);
 }
 function stats(){return pageShell('LOCAL SESSION / 运营体验','听见大家的选择。','以下只记录此页面本次体验的数据，不是线上用户统计，也不推算真实人数。',`<table class="stats-table"><caption>主动切换${metrics.switches}次；播放时长仅统计本机音频实际播放的时间。</caption><thead><tr><th>频道</th><th>进入次数</th><th>实际试听</th></tr></thead><tbody>${catalog.channels.map((c,i)=>`<tr><td>${escape(c.name)}</td><td>${metrics.views[i]}</td><td>${formatTime(metrics.seconds[i])}</td></tr>`).join('')}</tbody></table><p class="hint" style="margin-top:22px">正式后台待接入：默认进入与主动选台、独立听众、实际播放时长及统计周期；届时按真实事件与隐私规则统计。</p>`);}
 function about(){return pageShell('BLACKSTONE / 一个开始','至少还有音乐。','黑石不只是电台。这里，是黑石的第一间音乐空间。',`<p class="intro">全天开放，随时点播。<br>为夜里还醒着的人，精选音乐。</p><div class="legal-links"><a href="#store">黑石商店 ↗</a><a href="#legal">法律与隐私</a></div><p class="hint" style="margin-top:35px">V2.0 · 2026.11.10</p>`);}
 function render(){
  const restoreInboxFocus=state.page==='messages'&&document.activeElement?.id==='inbox-query';
  const navOffset=$('#mobile-channel-scroll')?.scrollLeft||0;
  document.documentElement.classList.toggle('forum-pull-enabled',canPullForum());
  root.dataset.page=state.page;root.dataset.channel=state.page==='home'?'blackstone':current().id;
  root.classList.remove('has-player');root.classList.toggle('is-simple',miniPreview&&state.page==='radio'&&state.simpleMode&&!channelLocked());
  if(!root.classList.contains('is-simple'))leaveFocusFullscreen();
  main.innerHTML=({home,radio,book,account,publish,store,cart,legal,stats,about,messages,community,'community-admin':communityAdmin}[state.page]||home)();
  if(state.user&&publisherAccount===state.user.id&&publisherAccess?.canUpload)main.querySelectorAll('.account-hub a[data-action="publish-entry"]').forEach(link=>{const label=link.querySelector('span');if(label)label.textContent='发布电台';else link.textContent='发布电台';});
  header();updateDock();
  syncLanguage();restoreEmailDraft();appUpdates?.render();
  if(state.page==='messages'&&inboxQuery!==null){filterInbox();if(restoreInboxFocus)$('#inbox-query')?.focus({preventScroll:true});}
  if(native?.interfaceReady&&!interfaceConfirmed&&state.page!=='home'&&main.firstElementChild){
   interfaceConfirmed=true;
   setTimeout(()=>native.interfaceReady().catch(()=>{}),2000);
  }
  if(['publish','account'].includes(state.page)&&serverCommunity&&state.user&&publisherAccount!==state.user.id&&!publisherLoading)loadPublisher();
  const nav=$('#mobile-channel-scroll');if(nav)nav.scrollLeft=navOffset;
 }
 function rememberForm(){const form=$('#upload-form')||$('#review-form');if(form)state.publishValues={title:form.elements.title.value,description:form.elements.description.value,channel:form.elements.channel.value};}
 function savePlayback(){if(!loadedProgramKey||pendingSeek)return;const source=getProgram(loadedProgramKey);if(!source||!Number.isFinite(audio.currentTime))return;const position=audio.ended?0:Math.max(0,audio.currentTime);const checkpoint={position,fingerprint:source.fingerprint},key=progressKey(loadedProgramKey);playbackPositions[key]=checkpoint;playbackPositions[key+':'+source.fingerprint]=checkpoint;const entries=Object.entries(playbackPositions).slice(-200);playbackPositions=Object.fromEntries(entries);storage.set('playback-positions',playbackPositions);}
 function detachAudio(){resumeAfterNavigation=false;const ownedNativeSource=native&&loadedProgramKey;playRequest++;loadedProgramKey=null;pendingSeek=null;state.localURL='';state.localName='';state.sourceChannel=null;playbackFeedback='';if(ownedNativeSource){audio.stop().then(()=>native.sleep(state.sleepDeadline)).catch(()=>{});return;}audio.pause();audio.removeAttribute('src');audio.load();}
 function stopLocal(){savePlayback();const key=loadedProgramKey,url=state.localURL;detachAudio();if(key&&(!protectedPlayback||url.startsWith('blob:'))){if(key===defaultProgramKey&&!protectedPlayback)removedPreview=true;programSources.delete(key);delete playbackPositions[progressKey(key)];storage.set('playback-positions',playbackPositions);}if(url.startsWith('blob:'))URL.revokeObjectURL(url);$('#listen-file').value='';}
 function playbackMessage(message){playbackFeedback=message;updateDock();}
 function applyPendingSeek(){if(!pendingSeek||pendingSeek.key!==loadedProgramKey)return;const duration=audio.duration;if(!Number.isFinite(duration)||duration<=0)return;const position=pendingSeek.position>=duration?0:Math.max(0,pendingSeek.position);try{audio.currentTime=position;pendingSeek=null;}catch{}}
 async function startCurrentProgram(){
  if(!native&&!['radio','community','book'].includes(state.page))return false;
  if(channelLocked()){savePlayback();audio.pause();return false;}
  if(checkSleep()||state.sleepExpired){playbackMessage('定时已结束，点击播放可继续。');return false;}
  if(!state.localURL){playbackMessage('');return false;}
  const source=getProgram(loadedProgramKey);
  const request=++playRequest;
  if(source?.protected){
   const renewal=renewListeningSession();
   if(renewal)await renewal;
   if(request!==playRequest)return false;
   if(audio.error)audio.load();
  }
  if(audio.ended){audio.currentTime=0;pendingSeek=null;}
  try{
   await audio.play();
   if(request!==playRequest)return false;
   playbackMessage('');
  }catch(error){
   if(request!==playRequest)return false;
   if(error?.name==='NotAllowedError')playbackMessage('点击播放，继续收听本期节目。');
   else playbackMessage(source?.protected?'本期节目暂时无法播放，请稍后重试。':'暂时无法播放，请重新选择可用的音频文件。');
   return false;
  }
  updateDock();
  return true;
 }
 function activateProgram(autoPlay=true){if(channelLocked()){savePlayback();detachAudio();return;}const key=programKey(),source=getProgram(key);if(loadedProgramKey!==key){savePlayback();detachAudio();if(source){const checkpointKey=progressKey(key),saved=playbackPositions[checkpointKey+':'+source.fingerprint]||playbackPositions[checkpointKey],hasCheckpoint=saved?.fingerprint===source.fingerprint&&Number.isFinite(Number(saved.position)),position=hasCheckpoint?Number(saved.position):0;loadedProgramKey=key;state.localURL=source.url;state.localName=source.name;state.sourceChannel=state.channel;pendingSeek=native&&!hasCheckpoint?null:{key,position:Math.max(0,position)};audio.src=source.url;audio.load();applyPendingSeek();}}if(autoPlay)return startCurrentProgram();}
 function resetChannelMemory(){
  sessionEpisodes.clear();state.episodeId=null;state.entered=false;
 }
 function setChannel(n,active){
  closeSeekControls();
  const channel=catalog.channels[n];if(!channel)return;
  state.mobileArchive=null;
  const changed=state.channel!==n;
  if(changed){
   if(loadedProgramKey===programKey()&&state.episodeId)sessionEpisodes.set(catalog.channels[state.channel].id,state.episodeId);
   savePlayback();detachAudio();
  }
  state.channel=n;
  if(changed||!state.episodeId){
   const remembered=sessionEpisodes.get(channel.id);
   state.episodeId=episodeEntries(channel).some(ep=>ep.id===remembered)?remembered:preferredEpisodeId(channel);
  }
  state.reply=null;state.notesExpanded=false;state.composer=false;state.collection='current';state.expanded=false;metrics.views[n]++;if(active&&changed)metrics.switches++;
 }

 function advanceEpisode(){
  if(!nativeContentReady||!audio.ended||channelLocked()||state.sleepExpired||checkSleep()||loadedProgramKey!==programKey())return;
  if(!native&&!['radio','community','book'].includes(state.page))return;
  const channel=catalog.channels[state.channel];if(!channel.managedContent)return;
  const entries=orderedEpisodes(channel),index=entries.findIndex(ep=>ep.id===state.episodeId),next=entries[index+1];
  if(index<0||!next)return;
  savePlayback();state.episodeId=next.id;state.reply=null;state.notesExpanded=false;
  if(state.page==='radio'){history.replaceState(history.state,'',episodeHref(channel,next));render();loadEpisodeNotes();}
  activateProgram();
 }

 function route(){
  if(postSheet?.open)postSheet.close();
  notesRequest++;state.notesExpanded=false;episodeNotesLoading=false;episodeNotesMore=false;episodeNotesError=false;
  if(nativeStartupTarget!==location.hash)nativeStartupTarget=null;
  if(captureEmailLink()){state.authFeedback='';state.accountPanel='profile';}
  const previousPage=state.page;rememberForm();const raw=location.hash.slice(1)||'home',[page,query='']=raw.split('?');const params=new URLSearchParams(query);
  let next=['home','radio','book','account','publish','store','cart','legal','stats','about','messages','community','community-admin'].includes(page)?page:'home';
  if(page==='delete-account'){
   next='account';emailLink=null;state.authOverride=false;state.accountPanel='deactivate';state.deletionError='';
  }
  let warmEntry=false;endForumPull(false);if(serverCommunity){communitySequence++;communityLoading=false;communityError='';}
  if(!native&&next==='home')next='radio';
  if(next==='radio'){
   const requestedChannel=params.get('channel');
   const channelId=requestedChannel==='white-noise'?'instrumental':requestedChannel==='reading'?'blackstone':requestedChannel;
   const n=catalog.channels.findIndex(c=>c.id===channelId);
   if(!native||nativeContentReady){
    if(!state.entered){setChannel(n>=0?n:0,false);state.entered=true;}
    else if(n>=0&&n!==state.channel)setChannel(n,true);
    if(['current','next'].includes(params.get('collection')))state.collection=params.get('collection');
    const requestedEpisode=params.get('episode'),channel=catalog.channels[state.channel],entries=episodeEntries(channel);
    // A plain home/radio link returns to the player, not to episode 001.
    const targetEpisode=requestedEpisode||state.episodeId;
    state.episodeId=entries.some(ep=>ep.id===targetEpisode)?targetEpisode:preferredEpisodeId(channel);
   }
  }
   if(['community','community-admin','book'].includes(next)){const requested=params.get('channel');const oldBoard=state.communityChannel;const post=params.get('post');
   const allowed=next==='community-admin'||post?communityModel.boards:publicBoards;
   state.communityChannel=allowed.includes(requested)?requested:next==='community-admin'?'collection':'all';
   if(oldBoard!==state.communityChannel)resetCommunitySearch();
   state.topicId=allowed.includes(requested)?post:null;
   if(serverCommunity){posts=posts.filter(p=>!inBoard(p,state.communityChannel));communityMore=false;communityPage=0;}
   state.forumComposer=next==='community'&&!post&&params.get('compose')==='1'&&postBoards.includes(state.communityChannel);if(state.forumComposer)resetCommunitySearch();if(!['community','book'].includes(previousPage)||oldBoard!==state.communityChannel){state.forumSort='latest';}}
  if(serverCommunity&&['community','book'].includes(next)&&!(miniPreview&&state.forumComposer)){
   warmEntry=!state.topicId&&state.communityChannel==='all'&&state.forumSort==='latest'&&frontFresh();
   if(warmEntry)applyBoard(frontPage.data,'all',0);else communityLoading=true;
  }
  if(serverCommunity&&['account','publish'].includes(next)&&state.user){publisherAccount='';publisherAccess=null;publisherError='';if(publisherLoading)publisherRefreshRequested=true;}
  if(['radio','community','book'].includes(previousPage)&&!['radio','community','book'].includes(next)&&!native){
   // Only undo pauses caused by navigation, never a listener pause or an end.
   if(loadedProgramKey&&!audio.paused&&!audio.ended)resumeAfterNavigation=true;
   savePlayback();playRequest++;audio.pause();
  }
  closeSeekControls();clearTimeout(splashTimer);state.mobileArchive=null;state.accountMenu=false;if(next!=='radio'||channelLocked())state.simpleMode=false;if(next==='messages')state.selectedMessage=null;else inboxQuery=null;state.page=next;render();if(serverCommunity){if(next==='radio')loadEpisodeNotes();if(['community','book'].includes(next)&&!warmEntry&&!(miniPreview&&state.forumComposer))loadCommunity();if(['home','radio'].includes(next)&&nativeListenerReady&&nativeContentReady)warmForum();if(next==='messages')loadInbox();if(next==='account'&&['notes','publications'].includes(state.accountPanel))loadMine();}
  if(next==='radio'&&nativeContentReady){
   // A restored paid channel must not be detached while its saved listener
   // session is still being read from secure storage.
   if(!native||nativeListenerReady||!channelLocked()){
    const sameProgram=loadedProgramKey===programKey();
    const startup=(previousPage==='home'||nativeStartupTarget!==null)&&!nativeRestoredPlaying&&!nativeStartupPlaybackPending&&!nativeStartupPlaybackStarted;
    const shouldPlay=!sameProgram||startup||resumeAfterNavigation;
    resumeAfterNavigation=false;
    activateProgram(shouldPlay);
    nativeRestoredPlaying=false;
    if(previousPage==='home'){nativeStartupPlaybackPending=false;nativeStartupPlaybackStarted=false;}
    nativeStartupTarget=null;
   }
  }
  if(native&&next==='home')splashTimer=setTimeout(()=>{
   if(state.page!=='home')return;
   nativeStartupTarget=native.startupRadioRoute||'#radio?channel=blackstone';
   location.replace(nativeStartupTarget);
  },2000);
  window.scrollTo({top:0,behavior:'instant'});
 }
 function closeSeekControls(){clearTimeout(seekTimer);state.seekOpen=false;seekDragging=false;const panel=$('#seek-controls'),toggle=$('[data-action="seek-toggle"]');if(panel){if(panel.contains?.(document.activeElement))toggle?.focus();panel.hidden=true;}toggle?.setAttribute('aria-expanded','false');}
 function scheduleSeekClose(delay=6000){clearTimeout(seekTimer);if(state.seekOpen&&!seekDragging)seekTimer=setTimeout(()=>closeSeekControls(),delay);}
 function toggleSeekControls(){if(state.seekOpen){closeSeekControls();return;}state.seekOpen=true;const panel=$('#seek-controls'),toggle=$('[data-action="seek-toggle"]');if(panel)panel.hidden=false;toggle?.setAttribute('aria-expanded','true');scheduleSeekClose();}
 function updateDock(){
  const feedback=$('#channel-playback-feedback');if(feedback){feedback.textContent=ui(playbackFeedback);feedback.hidden=!playbackFeedback;}
  const strip=$('.community-listening [data-action="play"]');if(strip){strip.textContent=audio.paused?'▶':'Ⅱ';strip.setAttribute('aria-label',audio.paused?'开始播放':'暂停播放');}
  const loaded=!!state.localName,playing=!audio.paused&&!audio.ended;
  root.classList.toggle('is-playing',playing);
  root.querySelectorAll('[data-action="play"]').forEach(b=>{b.textContent=playing?'Ⅱ':'▶';b.setAttribute('aria-label',ui(playing?'暂停节目':'播放节目'));b.setAttribute('aria-pressed',String(playing));b.disabled=false;});
  if($('#player-status'))$('#player-status').textContent=ui(loaded?(playing?'正在播放':'已暂停'):'线上音源待接入');
  if(!$('#progress'))return;
  if(!seekDragging)$('#player-time').textContent=formatTime(audio.currentTime||0);$('#player-duration').textContent=loaded&&Number.isFinite(audio.duration)?formatTime(audio.duration):(miniPreview?ui('待上传'):'--:--');
  $('#progress').disabled=!loaded||!Number.isFinite(audio.duration);if(!seekDragging)$('#progress').value=Number.isFinite(audio.duration)&&audio.duration>0?String(audio.currentTime/audio.duration*100):'0';
 }
 async function play(){
  resumeAfterNavigation=false;
  if(channelLocked()){authRequired('radio?channel='+current().id);return;}
  if(state.sleepExpired)state.sleepExpired=false;
  if(!audio.paused){savePlayback();playRequest++;audio.pause();updateDock();return;}
  activateProgram(false);await startCurrentProgram();
 }
 if(native)window.addEventListener('blackstone-toggle-playback',()=>play());
 let stationSharing,appUpdates,interfaceConfirmed=false;
 function initAppUpdates(){
  if(!native||native.platform!=='android'||!window.BlackstoneUpdates)return;
  appUpdates ||= window.BlackstoneUpdates.create({root,native,english});
  window.addEventListener('blackstone-app-active',()=>appUpdates.check());
  appUpdates.check();
 }
 function openShare(){
  const c=current(),period=c.managedContent?episodeLabel(c):periodLabel(c);
  $('#share-card').innerHTML=`<small>BLACKSTONE / ${escape(period)}</small><h3>${escape(c.name)}</h3>`;
  stationSharing ||= window.BlackstoneSharing.create({root,native,ui});
  stationSharing.open({id:c.id,name:c.name,title:c.title,period,episode:c.currentEpisodeId});
  locale.apply($('#share-dialog'),english());$('#share-dialog').showModal();
 }
 function openSupport(){
  const dialog=$('#support-dialog');
  dialog.showModal();
  dialog.scrollTop=0;
 }
 function share(kind){return stationSharing?.share(kind);}
 function checkSleep(){if(!state.sleepDeadline||Date.now()<state.sleepDeadline)return false;state.sleepDeadline=0;state.sleepExpired=true;resumeAfterNavigation=false;storage.set('sleep-deadline',0);resumeOnVisible=false;savePlayback();playRequest++;audio.pause();announce('定时已结束，已暂停并保存收听进度。');if(state.page==='account'&&state.accountPanel==='sleep')render();return true;}
 function clearAudioCache(){savePlayback();detachAudio();for(const source of programSources.values())URL.revokeObjectURL(source.url);programSources.clear();removedPreview=true;announce('已释放本次音频，收藏、草稿和进度保留。');render();}
 function commitPosts(updated){if(!storage.set('posts',updated)){announce('存储空间不足，修改未保存。');return false;}posts=updated;render();return true;}
 function dateLabel(){return new Intl.DateTimeFormat('zh-CN',{timeZone:catalog.timezone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());}
 root.addEventListener('click',event=>{
  const episodeSummary=event.target.closest('.episode-menu summary');if(episodeSummary)root.querySelectorAll('.episode-menu').forEach(d=>{if(d!==episodeSummary.parentElement)d.open=false;});
  const target=event.target.closest('button,a');if(!target||target.disabled)return;
  if(target.hasAttribute('data-play-film')){playForumFilm(target);return;}
  if(target.dataset.return){state.returnTo=target.dataset.return;state.accountPanel='profile';}
  if(miniPreview&&target.classList?.contains('account-link'))state.accountPanel='profile';
  if(target.matches?.('.personal-center,.account-home-link')){state.authOverride=false;emailLink=null;state.accountPanel='overview';if(state.page==='account')render();}
  if(target.dataset.channel!==undefined){setChannel(Number(target.dataset.channel),true);history.replaceState(history.state,'',state.episodeId?episodeHref(catalog.channels[state.channel],{id:state.episodeId}):'#radio?channel='+current().id);render();activateProgram();loadEpisodeNotes();return;}
  if(target.matches?.('.episode-list-item')&&target.hash===location.hash){event.preventDefault();root.querySelectorAll('.episode-menu').forEach(d=>d.open=false);return;}
  if(target.dataset.share){share(target.dataset.share);return;}
  if(target.dataset.communityChannel){if(state.page==='community-admin'&&communityModel.boards.includes(target.dataset.communityChannel)){state.communityChannel=target.dataset.communityChannel;state.forumComposer=false;render();}return;}
  if(serverCommunity&&state.page==='community-admin'&&(target.dataset.pin||target.dataset.communityChannel))return;
  if(target.dataset.pin){
   if(state.page!=='community-admin'||!state.user)return;
   const post=posts.find(p=>p.id===target.dataset.pin&&p.channel===state.communityChannel);if(!post)return;
   if(!post.pinnedAt&&posts.filter(p=>p.channel===state.communityChannel&&p.pinnedAt).length>=3){announce('每个频道最多置顶三条，请先取消一条置顶。');return;}
   commitPosts(posts.map(p=>p===post?{...p,pinnedAt:p.pinnedAt?0:Date.now()}:p));return;
  }
  if(target.matches?.('.reply-emoji-toggle')){
   const form=target.closest('form');showReplyEmojis(form,form.querySelector('.reply-emojis').hidden);return;
  }
  if(target.dataset.replyEmoji){
   const form=target.closest('form'),input=form.elements.text;
   const inserted=communityModel.insertReplyEmoji(input.value,target.dataset.replyEmoji,input.selectionStart,input.selectionEnd);
   if(!inserted){announce('回复最多 300 字，放不下这个表情了。');return;}
   input.value=inserted.value;input.setSelectionRange(inserted.cursor,inserted.cursor);
   state.replyDrafts[form.dataset.post]=input.value;
   input.dispatchEvent(new Event('input',{bubbles:true}));return;
  }
  if(target.dataset.postShare){
   const id=target.closest('.forum-thread')?.dataset.postId;
   if(id&&id===state.topicId)shareForumPost(currentPost(id),target.dataset.postShare);
   return;
  }
  if(target.dataset.slide){stepGallery(target.closest('.post-gallery').querySelector('.gallery-track'),Number(target.dataset.slide));return;}
  if(target.dataset.image&&communityModel.imageOK(target.dataset.image)){$('#expanded-image').src=target.dataset.image;$('#image-dialog').showModal();return;}
  if(target.dataset.removeImage!==undefined){if(state.imageBusy)return;forumDraft().images.splice(Number(target.dataset.removeImage),1);render();return;}
  if(target.dataset.forumSort&&['community','book'].includes(state.page)){state.forumSort=target.dataset.forumSort;if(serverCommunity)loadCommunity();else render();return;}
  if(target.dataset.action==='community-search-toggle'){state.communitySearchOpen=!state.communitySearchOpen;render();if(state.communitySearchOpen)$('#community-search-input')?.focus();return;}
  if(target.dataset.action==='community-search-clear'){resetCommunitySearch();render();$('#community-search-input')?.focus();return;}
  if(serverCommunity&&target.dataset.like){const post=currentPost(target.dataset.like);if(post)writeCommunity({action:'like',id:post.id,liked:!post.liked});return;}
  if(target.dataset.contentEdit){const p=findOwnContent(target.dataset.contentEdit);if(canEditOwn(p)&&!communityWriting){contentEdit={id:p.id,title:p.title||'',text:p.text,revision:p.revision};render();root.querySelector('.content-edit-form textarea')?.focus();}return;}
  if(target.dataset.contentCancel){if(!communityWriting){contentEdit=null;render();}return;}
  if(target.dataset.delete){
   const p=findOwnContent(target.dataset.delete);if(!canDeleteOwn(p)||communityWriting)return;
   if(!window.confirm(p.kind==='reply'?'删除这条回复？':p.episode?'删除这条留言？':'删除这篇帖子及其公开回复？'))return;
   const done=async()=>{if(!updateOwnContent(p.id,null)){announce('存储空间不足，修改未保存。');return;}if(contentEdit?.id===p.id)contentEdit=null;if(state.topicId===p.id){state.topicId=null;location.hash=boardHref(p.channel);}if(state.page==='radio'&&serverCommunity)await loadEpisodeNotes();announce('内容已删除。');};
   if(serverCommunity)writeCommunity({action:'delete',id:p.id,revision:p.revision},done);else done().then(()=>render());return;
  }
  if(serverCommunity&&target.dataset.report){const reason=window.prompt('请说明举报原因（最多500字）：');if(reason?.trim())writeCommunity({action:'report',id:target.dataset.report,reason:reason.trim()},()=>announce('举报已提交，等待管理员处理。'));return;}
  if(target.dataset.like){const post=currentPost(target.dataset.like);if(post)commitPosts(posts.map(p=>p===post?{...p,likes:Math.max(0,p.likes+(p.liked?-1:1)),liked:!p.liked}:p));return;}
  if(target.dataset.reply){if(!currentPost(target.dataset.reply))return;if(authRequired('radio?channel='+current().id))return;state.reply=state.reply===target.dataset.reply?null:target.dataset.reply;render();main.querySelector('.reply-form input')?.focus();return;}

  if(target.dataset.report){announce('举报流程尚未连接真实社区服务。此处为本机内容，没有提交举报。');return;}
  if(serverCommunity&&target.dataset.action==='message-open'){openMessage(target.dataset.id);return;}
  switch(target.dataset.action){
   case 'community-refresh':loadCommunity();break;
   case 'community-more':if(!communityLoading)loadCommunity(true);break;
   case 'community-search-more':searchCommunity(state.communitySearchTerm,true);break;
   case 'episode-confirm':confirmEpisode(target.dataset.id);break;
   case 'inbox-search':toggleInboxSearch();break;
   case 'inbox-refresh':loadInbox();break;
   case 'inbox-more':loadInbox(true);break;
   case 'mine-more':loadMine(true);break;
   case 'mine-refresh':loadMine();break;
   case 'close-image':$('#image-dialog').close();break;
   case 'forum-compose':
    if(miniPreview&&state.page==='community'){if(state.forumComposer)location.replace(boardHref(state.communityChannel));else openPostSheet();break;}
    if(state.communitySearchTerm)resetCommunitySearch();if(state.communityChannel==='events'){announce(ui('演出信息由编辑发布。'));break;}state.forumComposer=!state.forumComposer;state.topicId=null;render();if(state.forumComposer)$(state.communityChannel==='all'?'.post-destination a':'#topic-form input')?.focus();break;
   case 'event-remove':if(state.page==='community-admin'&&state.user&&state.communityChannel==='events'){const updated=posts.filter(p=>!(p.id===target.dataset.id&&p.channel==='events'));if(storage.set('posts',updated)){posts=updated;render();}else announce('存储空间不足，未下架。');}break;
   case 'radio-language':language=language==='en'?'zh':'en';storage.set('radio-language',language);if(state.page==='legal'||state.page==='account'&&state.accountPanel==='deactivate'||current().managedContent&&state.page==='radio')render();else syncLanguage();break;
   case 'translate-draft':generateEnglish(state.result);break;
   case 'simple-mode':toggleSimpleMode();break;
   case 'message-back':state.selectedMessage=null;render();if(miniPreview)window.scrollTo({top:0,behavior:'instant'});break;
   case 'message-open':{const item=notices.find(item=>item.id===target.dataset.id);if(!item)break;state.selectedMessage=item.id;messageReads[state.user?.name||'guest']=[...new Set([...readMessages(),item.id])].slice(-200);storage.set('message-reads',messageReads);render();break;}
   case 'seek-toggle':toggleSeekControls();break;
   case 'seek-close':closeSeekControls();break;
   case 'account-menu':state.accountMenu=!state.accountMenu;render();break;
   case 'account-menu-close':state.accountMenu=false;render();break;
   case 'channel-login':state.accountPanel='profile';state.returnTo='radio?channel='+current().id;location.hash='account';break;
   case 'listener-auth-mode':if(state.authBusy)break;clearEmailDraft();emailLink=null;state.authMode=['login','register','forgot','awaiting'].includes(target.dataset.mode)?target.dataset.mode:'login';state.authOverride=true;state.accountPanel='profile';state.authFeedback='';render();break;
   case 'listener-verify':completeEmailLink();break;
   case 'listener-open-verification':if(state.authBusy||!state.user)break;clearEmailDraft();state.authEmail=state.user.email;state.authMode='awaiting';state.authOverride=true;state.accountPanel='profile';state.authFeedback='';render();sendListenerEmail('resend-verification',state.authEmail);break;
   case 'listener-email-send':{const form=$('#listener-code-form');if(!form||state.authBusy||!form.elements.email.reportValidity())break;sendListenerEmail(form.dataset.purpose==='reset'?'forgot-password':'resend-verification',form.elements.email.value.trim());break;}
   case 'sleep-set':{const minutes=Number(target.dataset.minutes);if(![15,30,60,90].includes(minutes))break;state.sleepDeadline=Date.now()+minutes*60000;state.sleepExpired=false;storage.set('sleep-deadline',state.sleepDeadline);native?.sleep(state.sleepDeadline).catch(()=>announce('定时暂时无法设置，请重试。'));render();break;}
   case 'sleep-cancel':state.sleepDeadline=0;state.sleepExpired=false;storage.set('sleep-deadline',0);native?.sleep(0).catch(()=>{});render();break;
   case 'avatar-set':if(!state.user||state.profileBusy||!profileAvatars.some(a=>a.id===target.dataset.avatar))break;profileDraft().avatar=target.dataset.avatar;delete profileDraft().avatarImage;state.profileFeedback='';render();root.querySelector('[data-avatar="'+target.dataset.avatar+'"]')?.focus();break;
   case 'appearance-set':if(!['graphite','sky','amber'].includes(target.dataset.theme))break;state.appearance=target.dataset.theme;storage.set('appearance',state.appearance);render();break;
   case 'clear-audio-cache':clearAudioCache();break;
   case 'mobile-archive':if(!catalog.channels.some(ch=>ch.id===target.dataset.id))break;state.mobileArchive=state.mobileArchive===target.dataset.id?null:target.dataset.id;render();break;
   case 'publication-kind':if(['text','radio'].includes(target.dataset.kind)){state.publicationKind=target.dataset.kind;state.editingProgram=null;render();$('#publication-'+target.dataset.kind)?.focus();}break;
   case 'program-edit':if(ownPrograms().some(d=>d.id===target.dataset.id)){state.editingProgram=target.dataset.id;render();$('#program-edit-form')?.scrollIntoView({block:'center'});$('#program-edit-form input')?.focus();}break;
   case 'program-edit-cancel':state.editingProgram=null;render();break;
   case 'delete-login':state.authMode='login';state.authOverride=true;state.authFeedback='';state.accountPanel='profile';state.returnTo='delete-account';if(location.hash==='#account')render();else location.hash='account';break;
   case 'account-panel':state.deletionError='';state.accountMenu=false;state.accountPanel=accountPanels.includes(target.dataset.panel)?target.dataset.panel:'overview';render();if(serverCommunity&&['notes','publications'].includes(state.accountPanel))loadMine();window.scrollTo({top:0,behavior:'instant'});break;
   case 'account-overview':state.accountMenu=false;state.accountPanel='overview';if(state.page==='account'){render();if(miniPreview)window.scrollTo({top:0,behavior:'instant'});}break;
   case 'favorite-remove':{const item=ownFavorites()[Number(target.dataset.index)];if(item){favorites=favorites.filter(f=>f!==item);storage.set('favorites',favorites);render();}break;}
   case 'account-favorite':{const channel=target.dataset.id;if(!catalog.channels.some(c=>c.id===channel))break;const owner=accountOwner(),episode=catalog.channels.find(c=>c.id===channel).episode,saved=favorites.some(f=>f.owner===owner&&f.channel===channel&&(!f.episode||f.episode===episode));favorites=favorites.filter(f=>!(f.owner===owner&&f.channel===channel&&(!f.episode||f.episode===episode)));if(!saved)favorites.push({owner,channel,episode});storage.set('favorites',favorites);render();break;}

   case 'publish-entry':state.accountMenu=false;if(state.channel!==0&&!state.result)state.publishValues.channel=current().id;break;
   case 'review-edit':state.reviewResult=null;render();break;
   case 'compose':state.composer=!state.composer;render();break;
   case 'toggle-notes':state.notesExpanded=!state.notesExpanded;renderNotebook();break;
   case 'more-notes':if(!episodeNotesLoading)loadEpisodeNotes(true);break;
   case 'retry-notes':loadEpisodeNotes(episodeNotesMore);break;
   case 'archive':$('#archive-title').textContent=current().name+' · 往期节目';$('#archive-content').innerHTML='<p class="archive-state">暂无已发布的往期节目。<br>新的节目发布后，会按期数出现在这里。</p>';$('#archive-dialog').showModal();break;
   case 'close-archive':$('#archive-dialog').close();break;
   case 'play':play();break;
   case 'share':openShare();break;
   case 'support':openSupport();break;
   case 'close-support':$('#support-dialog').close();break;

   case 'close-share':$('#share-dialog').close();break;
   case 'expand':state.expanded=!state.expanded;render();break;
   case 'local-audio':if(native){announce('App 内测仅播放后台发布的节目。');break;}if(channelLocked()){authRequired('radio?channel='+current().id);break;}$('#listen-file').click();break;
   case 'clear-audio':stopLocal();render();break;
   case 'creator-account':state.accountPanel='profile';state.returnTo='publish';location.hash='account';break;
   case 'logout':logoutListener();break;
   case 'reset-publish':state.publishFile=null;state.result=null;state.publishValues={title:'',description:'',channel:'jazz'};render();break;
   case 'edit-draft':state.result=null;render();break;
   case 'clear-local':resetChannelMemory();messageReads={};storage.set('message-reads',{});state.selectedMessage=null;savePlayback();if(miniPreview){detachAudio();for(const source of programSources.values())URL.revokeObjectURL(source.url);programSources.clear();removedPreview=true;playbackPositions={};storage.set('playback-positions',{});}else stopLocal();favorites=[];listenHistory=[];storage.set('favorites',[]);storage.set('listen-history',[]);applications=[];storage.set('creator-applications',[]);storage.set('review-draft',null);state.reviewResult=null;storage.set('user',null);storage.set('posts',[]);storage.set('drafts',[]);posts=[];drafts=[];state.user=null;state.publishFile=null;state.result=null;state.publishValues={title:'',description:'',channel:'jazz'};state.reply=null;announce('本机体验身份、留言与草稿已清除。');render();break;
  }
 });
 root.addEventListener('submit',event=>{
  const form=event.target;event.preventDefault();
  if(form.matches?.('[data-community-search-form]')){searchCommunity(form.elements.q.value);return;}
  if(form.classList.contains('content-edit-form')){submitContentEdit(form);return;}
  if(form.id==='delete-listener'){deleteListener(form);return;}
  if(form.id==='episode-note-form'){submitEpisodeNote(form);return;}
  if(form.id==='program-edit-form'){
   const d=ownPrograms().find(d=>d.id===form.dataset.id);if(!d||!form.reportValidity())return;
   const title=form.elements.title.value.trim(),description=form.elements.description.value.trim();if(!title||title.length>80||!description||description.length>2000)return;
   const next=drafts.map(item=>item===d?{...item,title,description,titleEn:'',descriptionEn:''}:item);
   if(!storage.set('drafts',next)){announce('存储空间不足，草稿未保存。');return;}
   drafts=next;state.editingProgram=null;render();announce('草稿已保存，尚未发布。');return;
  }
  if(form.id==='profile-form'){saveProfile(form);return;}
  if(form.id==='host-application-form'){submitHostApplication(form);return;}
  if(form.id==='listener-auth-form'){submitListenerAuth(form);return;}
  if(form.id==='listener-email-form'){
   if(state.authBusy||!form.reportValidity())return;
   state.authEmail=form.elements.email.value.trim();sendListenerEmail(form.dataset.kind,state.authEmail);return;
  }
  if(form.id==='listener-code-form'){completeEmailCode(form);return;}
  if(form.id==='listener-reset-form'){
   if(state.authBusy||!form.reportValidity())return;
   const password=form.elements.password.value;
   if(password.length<12||password.length>128){state.authFeedback='INVALID_PASSWORD';form.querySelector('.auth-feedback').textContent=authMessage(state.authFeedback);return;}
   if(password!==form.elements.confirmPassword.value){state.authFeedback='PASSWORD_MISMATCH';form.querySelector('.auth-feedback').textContent=authMessage(state.authFeedback);return;}
   completeEmailLink(password);return;
  }
  if(form.id==='account-form'){
   const name=form.elements.nickname.value.trim();if(!form.reportValidity())return;if(!name){$('#account-error').textContent=ui('请填写账户名称。');return;}
   if(miniPreview){savePlayback();detachAudio();}state.user={name};state.accountPanel='overview';storage.set('user',state.user);const next=state.returnTo;state.returnTo='account';if(next==='account')render();else location.hash=next;return;
  }
  if(form.id==='english-form'){
   const d=state.result;if(!d||!drafts.includes(d)||d.creator!==state.user?.name||!form.reportValidity())return;
   const titleEn=form.elements.titleEn.value.trim(),descriptionEn=form.elements.descriptionEn.value.trim();if(!titleEn||!descriptionEn)return;
   Object.assign(d,{titleEn,descriptionEn,translationFailed:false});storage.set('drafts',drafts);render();announce('英文版已保存');return;
  }
  if(form.id==='upload-form'){
   if(!state.user){announce('请先登录。');render();return;}
   if(!form.reportValidity())return;rememberForm();const v=state.publishValues,validChannel=catalog.channels.slice(1).some(c=>c.id===v.channel);
   if(!v.title.trim()||!v.description.trim()||!validChannel){$('#upload-error').textContent=ui('请填写节目名称、整期情绪和可发布频道。');return;}
   if(!state.publishFile||state.publishFile.size===0){$('#upload-error').textContent=ui('请先选择非空的音频文件。');return;}
   state.result={id:'draft-'+Date.now(),title:v.title.trim(),description:v.description.trim(),creator:state.user.name,channel:v.channel,fileName:state.publishFile.name};
   drafts=drafts.filter(d=>!(d.creator===state.result.creator&&d.title===state.result.title&&d.channel===state.result.channel));drafts.unshift(state.result);storage.set('drafts',drafts);if(form.elements.autoEnglish.checked&&translation.needs(state.result))generateEnglish(state.result);else render();return;
  }
  if(serverCommunity&&form.classList.contains('move-post-form'))return;
  if(serverCommunity&&form.id==='topic-form'){
   if(!state.user||state.imageBusy||communityWriting||!form.reportValidity())return;
   const key=state.communityChannel,draft=forumDraft(),board=draft.destination||key,title=form.elements.title.value.trim(),text=form.elements.text.value.trim();
   if(!postBoards.includes(board)||board!==form.dataset.board||!title||!text)return;
   if(board!=='events'&&!draft.images.length){announce(ui('请至少添加一张图片后再发布。'));return;}
   writeCommunity({action:'post',board,title,text,images:[...draft.images],original:board==='originals'&&form.elements.original.checked},async result=>{
    delete state.topicDrafts[key];state.forumComposer=false;
    if(result.status==='pending'){announce('已提交，等待管理员审核。');if(miniPreview)location.replace(boardHref(board));else await loadCommunity();}
    else{location.replace(boardHref(board,result.id));announce('帖子已发布。');}
   });return;
  }
  if(serverCommunity&&form.classList.contains('reply-form')){
   if(!state.user||communityWriting||!form.reportValidity())return;const id=form.dataset.post,text=form.elements.text.value.trim();writeCommunity({action:'reply',parentId:id,text},async result=>{state.replyDrafts[id]='';await loadCommunity();announce(result.status==='pending'?'回复已提交，等待审核。':'回复已发布。');});return;
  }
  if(form.classList.contains('move-post-form')){
   if(state.page!=='community-admin'||!state.user||!form.reportValidity())return;const dest=form.elements.destination.value,event=dest==='events'?Object.fromEntries(['when','venue','lineup','ticket'].map(k=>[k,form.elements[k].value.trim()])):undefined;
   const result=communityModel.move(posts,form.dataset.post,state.communityChannel,dest,event);if(result.error){announce(result.error);return;}if(!storage.set('posts',result.posts)){announce('存储空间不足，帖子未移动。');return;}posts=result.posts;render();announce('帖子及图片、回复已移动到'+boardName(dest)+'。');return;
  }
  if(form.id==='topic-form'){
   const board=forumDraft().destination||state.communityChannel,isEvent=board==='events';if(!state.user||state.imageBusy||!['community','community-admin','book'].includes(state.page)||isEvent&&state.page!=='community-admin'||form.dataset.board!==board)return;
   const title=form.elements.title.value.trim(),text=form.elements.text.value.trim();if(!form.reportValidity()||!title||!text)return;const d=forumDraft();
   if(!isEvent&&!d.images.length){announce(ui('请至少添加一张图片后再发布。'));return;}
   const event=isEvent?Object.fromEntries(['when','venue','lineup','ticket'].map(k=>[k,form.elements[k].value.trim()])):null;
   if(isEvent&&communityModel.validateEvent(event)){announce(communityModel.validateEvent(event));return;}
   const post={id:'topic-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),channel:board,author:state.user.name,authorName:listenerName(),title:title.slice(0,60),text:text.slice(0,3000),images:[...d.images],event,tags:board==='originals'&&form.elements.original?.checked?['original']:[],date:dateLabel(),createdAt:Date.now(),likes:0,liked:false,pinnedAt:0,replies:[]};
   const updated=[...posts.filter(p=>p.episode),...communityModel.retain([post,...posts.filter(p=>!p.episode)])];if(!storage.set('posts',updated)){announce('存储空间不足，帖子未保存。请减少图片后重试，草稿已保留。');return;}
   posts=updated;delete state.topicDrafts[state.communityChannel];state.forumComposer=false;if(state.page==='community-admin')render();else location.hash=boardHref(board,post.id);announce('已保存在本机。');return;
  }
  if(form.classList.contains('reply-form')){
   if(!state.user)return;const text=form.elements.text.value.trim(),post=currentPost(form.dataset.post);if(!text||!post||post.channel==='events'||!form.reportValidity())return;
   const updated=posts.map(p=>p===post?{...p,replies:[...p.replies,{id:p.id+'-reply-'+crypto.randomUUID(),kind:'reply',author:state.user.name,authorName:listenerName(),text:text.slice(0,300)}].slice(-200)}:p);if(!storage.set('posts',updated)){announce('存储空间不足，回复未保存。');return;}posts=updated;state.replyDrafts[post.id]='';state.reply=null;render();
  }
 });
 root.addEventListener('input',event=>{
  if(event.target.id==='inbox-query'){inboxQuery=event.target.value;filterInbox();return;}
  if(event.target.form?.id==='episode-note-form')noteDrafts.set(noteKey(current()),event.target.value);
 });
 root.addEventListener('input',event=>{if(['listener-auth-form','listener-email-form','listener-code-form'].includes(event.target.form?.id)&&!state.authBusy){const field=event.target.name;if(field==='email')changeAuthEmail(event.target.value);if(event.target.form.id==='listener-code-form'&&['code','password','confirmPassword'].includes(field))emailDraft[field]=event.target.value;if(field==='displayName')state.authDisplayName=event.target.value;if(field==='consent')state.authConsent=event.target.checked;}const t=event.target;if(t.matches?.('#community-search-input'))state.communityQuery=t.value;if(t.form?.classList.contains('content-edit-form')&&contentEdit&&['title','text'].includes(t.name))contentEdit[t.name]=t.value;if(t.name==='original'&&t.closest('#topic-form'))forumDraft().original=t.checked;if(t.closest('#topic-form')&&['title','text','when','venue','lineup','ticket'].includes(t.name))forumDraft()[t.name]=t.value;const reply=t.closest('.reply-form');if(reply)state.replyDrafts[reply.dataset.post]=t.value;});
 document.addEventListener('click',event=>{
  const add=$('.inbox-add[open]');if(add&&!add.contains(event.target))add.open=false;
 });
 root.addEventListener('keydown',event=>{
  if(state.page!=='messages'||event.key!=='Escape')return;
  const add=$('.inbox-add[open]');
  if(add){add.open=false;add.querySelector('summary').focus();}
  else if(inboxQuery!==null&&$('#inbox-query')){event.preventDefault();toggleInboxSearch();}
 });
 document.addEventListener('click',event=>{if(!event.target.closest('.episode-menu'))root.querySelectorAll('.episode-menu').forEach(d=>d.open=false);});
 root.addEventListener('keydown',event=>{if(event.target.matches?.('[data-action=publication-kind]')&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();state.publicationKind=event.key==='Home'?'text':event.key==='End'?'radio':state.publicationKind==='text'?'radio':'text';state.editingProgram=null;render();$('#publication-'+state.publicationKind)?.focus();}});
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&state.simpleMode){toggleSimpleMode();return;}if(event.key==='Escape'&&state.accountMenu){state.accountMenu=false;render();return;}if(event.key==='Escape')root.querySelectorAll('.episode-menu').forEach(d=>{if(d.open){d.open=false;d.querySelector('summary').focus();}});});
 root.addEventListener('change',event=>{
  const target=event.target;
  if(target.id==='profile-avatar-file'){prepareAvatar(target.files[0]);target.value='';return;}
  if(target.name==='destination'&&target.form?.id==='topic-form'&&miniPreview&&postBoards.includes(target.value)){
   const draft=forumDraft();draft.destination=target.value;draft.original=false;render();return;
  }
  if(target.id==='topic-images'){
   const files=Array.from(target.files);target.value='';
   if(!files.length||state.imageBusy||communityWriting)return;
   const draft=forumDraft(),pending=prepareTopicImages(files,draft,announce);render();
   pending.then(images=>{if(images)draft.images.push(...images);if(['community','community-admin','book'].includes(state.page))render();});return;
  }
  if(target.id==='collection-select'){state.collection=target.value;state.expanded=false;render();return;}
  if(target.id==='listen-file'){if(channelLocked()){announce('请先登录，再收听其他频道。');return;}
   const file=target.files[0];if(!file)return;
   if(!validAudio(file)){target.value='';announce('请选择非空的音频文件。');return;}
   savePlayback();const key=programKey(),old=programSources.get(key);detachAudio();if(old?.url.startsWith('blob:'))URL.revokeObjectURL(old.url);
   programSources.set(key,{url:URL.createObjectURL(file),name:file.name,fingerprint:file.name+':'+file.size+':'+(file.lastModified||0)});
   activateProgram(false);render();if(miniPreview&&state.page==='radio')startCurrentProgram();
   announce('本机试听已准备好，回到频道后自动开始或继续；不会上传。');
  }
  if(target.id==='host-application-audio'){
   const file=target.files[0],info=$('#host-application-file-info'),error=$('#host-application-error');hostApplicationError='';if(error)error.textContent='';if(!file)return;
   if(!(/\.mp3$/i.test(file.name)||file.type==='audio/mpeg')){target.value='';hostApplicationError='请上传 MP3 格式音频。';if(error)error.textContent=hostApplicationError;if(info)info.textContent='MP3 格式，最大 100 MB；时长需为 10–30 分钟';return;}
   if(file.size>100*1024*1024){target.value='';hostApplicationError='试播音频不能超过 100 MB。';if(error)error.textContent=hostApplicationError;if(info)info.textContent='MP3 格式，最大 100 MB；时长需为 10–30 分钟';return;}
   if(info)info.textContent=file.name+' · '+(file.size/1024/1024).toFixed(1)+' MB · 时长将在提交时校验';
  }
  if(target.id==='publish-file'){
   const file=target.files[0];if(!file)return;if(!validAudio(file)){state.publishFile=null;target.value='';$('#publish-file-info').textContent=ui('请选择非空的音频文件。');return;}
   $('#publish-file-info').setAttribute('translate','no');state.publishFile=file;$('#publish-file-info').textContent=file.name+' · '+(file.size/1024/1024).toFixed(2)+' MB · 未上传';
  }
 });
 function validAudio(file){return !!file&&file.size>0&&(file.type.startsWith('audio/')||/\.(mp3|m4a|wav|aac|flac|ogg|opus|aif|aiff)$/i.test(file.name));}
 root.addEventListener('input',event=>{if(event.target.form?.id==='profile-form'&&state.user&&!state.profileBusy){const field=event.target.name;if(['displayName','bio'].includes(field)){profileDraft()[field]=event.target.value;state.profileFeedback='';const feedback=$('#profile-feedback');if(feedback)feedback.textContent='';}return;}if(event.target.id==='progress'){const value=Number(event.target.value);if(state.localURL&&Number.isFinite(audio.duration)&&audio.duration>0&&Number.isFinite(value)){audio.currentTime=audio.duration*Math.max(0,Math.min(100,value))/100;$('#player-time').textContent=formatTime(audio.currentTime);savePlayback();}updateDock();scheduleSeekClose(2500);}});
 root.addEventListener('input',event=>{if(event.target.form?.id==='host-application-form')updateHostApplicationCount(event.target.form);});
 root.addEventListener('pointerdown',event=>{if(event.target.id==='progress'){seekDragging=true;clearTimeout(seekTimer);}});
 window.addEventListener('pointerup',()=>{if(seekDragging){seekDragging=false;updateDock();scheduleSeekClose(2500);}});
 window.addEventListener('pointercancel',()=>{if(seekDragging){seekDragging=false;updateDock();scheduleSeekClose(2500);}});
 root.addEventListener('keydown',event=>{if(event.key==='Escape'&&state.seekOpen){closeSeekControls();return;}if(event.target.id==='progress')clearTimeout(seekTimer);});
 root.addEventListener('keyup',event=>{if(event.target.id==='progress')scheduleSeekClose(2500);});
 audio.addEventListener('play',()=>{if(channelLocked()||(!native&&!['radio','community','book'].includes(state.page))||(miniPreview&&!native&&document.hidden)||state.sleepExpired){audio.pause();return;}if(!state.localName)return;const owner=accountOwner(),channel=current().id;listenHistory=listenHistory.filter(h=>!(h.owner===owner&&h.channel===channel&&h.episode===current().episode));listenHistory.unshift({owner,channel,episode:current().episode,at:Date.now()});listenHistory=listenHistory.slice(0,200);storage.set('listen-history',listenHistory);});
 root.addEventListener('contextmenu',event=>{
  if(protectedPlayback&&getProgram(loadedProgramKey)?.protected&&
     (event.target===audio||event.target.closest('.receiver, .community-listening')))event.preventDefault();
 });
 audio.addEventListener('loadedmetadata',()=>{applyPendingSeek();updateDock();});
 ['timeupdate','pause','ended'].forEach(name=>audio.addEventListener(name,savePlayback));
 ['timeupdate','loadedmetadata','play','pause','ended','error'].forEach(name=>audio.addEventListener(name,updateDock));
 audio.addEventListener('ended',advanceEpisode);
 document.addEventListener('visibilitychange',()=>{if(miniPreview&&!native){if(document.hidden){closeSeekControls();resumeOnVisible=!audio.paused;savePlayback();playRequest++;audio.pause();}else if(resumeOnVisible&&['radio','community','book'].includes(state.page)){resumeOnVisible=false;activateProgram();}}tickPlayback();});
 function tickPlayback(){
  if(native&&!nativeContentReady)return;
  checkSleep();
  const now=Date.now();
  if(!audio.paused&&!audio.ended&&state.sourceChannel!==null)metrics.seconds[state.sourceChannel]+=Math.min((now-lastTick)/1000,2);
  lastTick=now;
  if(!document.hidden&&now>=nextSessionAttempt&&getProgram(loadedProgramKey)?.protected){
   nextSessionAttempt=now+60000;
   renewListeningSession();
  }
  if(serverCommunity&&state.user&&!document.hidden&&now-lastInboxCheck>=60000)loadInbox();
  updateDock();
 }
 window.addEventListener('hashchange',route);
 window.addEventListener('pagehide',()=>{closeSeekControls();savePlayback();if(!native){playRequest++;audio.pause();}});
 if(!native&&!appPreview)root.classList.add('web-site');
 if(miniPreview)root.classList.add('phone-preview');
 if(native)window.addEventListener('blackstone-art-ready',({detail})=>{
  const content=window.BlackstoneContent?.data;
  if(!content||!detail)return;
  for(const key of ['episodes','products']){
   const art=new Map(detail[key].map(row=>[row.id,row.cover]));
   for(const row of content[key]||[])if(art.get(row.id))row.cover=art.get(row.id);
  }
  for(const channel of catalog.channels){
   for(const ep of channel.episodes||[]){
    const src=detail.episodes.find(row=>row.channel===channel.id&&row.number===ep.number);
    if(src?.cover)ep.cover=src.cover;
   }
  }
  if(state.page==='store')render();
 });
 async function loadManagedContent(){
  if(!window.BlackstoneContent)return;
  const content=await window.BlackstoneContent.load();
  if(!content){if(state.page==='store')render();return;}
  const managed=content.managedChannels||[];
  for(const channel of catalog.channels){
   if(!managed.includes(channel.id))continue;
   clearChannelSamples(channel);
   channel.managedContent=true;
   channel.episodes=content.episodes.filter(ep=>ep.channel===channel.id).sort((a,b)=>Number(b.number)-Number(a.number)).map(ep=>({...ep,id:ep.number,label:'第'+ep.number+'期',status:'已发布'}));
   channel.currentEpisodeId=channel.episodes[0]?.id||null;
   channel.episode=channel.currentEpisodeId?'第'+channel.currentEpisodeId+'期':'暂无节目';
   for(const ep of channel.episodes)programSources.set(channel.id+':'+ep.id,{url:ep.audio,name:ep.title,fingerprint:ep.fingerprint,protected:true});
  }
  if(native){
   const restored=await native.restorePlayback().catch(()=>null);
   if(restored){
    const {episode}=restored,index=catalog.channels.findIndex(channel=>channel.id===episode.channel);
    if(index>=0){state.channel=index;state.episodeId=episode.number;state.entered=true;loadedProgramKey=programKey();state.localURL=episode.audio;state.localName=episode.title;state.sourceChannel=index;pendingSeek=null;nativeRestoredPlaying=restored.playing;}
    state.sleepDeadline=Math.max(0,Number(audio.sleepDeadline)||0);state.sleepExpired=false;storage.set('sleep-deadline',state.sleepDeadline);
   }else await native.sleep(state.sleepDeadline).catch(()=>{});
  }
  const selected=catalog.channels[state.channel];
  if(selected.managedContent){
   if(!selected.episodes.some(ep=>ep.id===state.episodeId))state.episodeId=preferredEpisodeId(selected);
   if(!native&&state.page==='radio')activateProgram(false);
  }
  if(native&&state.page==='home'){
   const startup=native.startupRadioRoute||'#radio?channel=blackstone',[target,query='']=startup.slice(1).split('?');
   if(target==='radio'){
    const params=new URLSearchParams(query),index=catalog.channels.findIndex(channel=>channel.id===(params.get('channel')||'blackstone'));
    if(index>=0){
     state.channel=index;state.entered=true;
     const channel=catalog.channels[index],requested=params.get('episode');
     state.episodeId=episodeEntries(channel).some(ep=>ep.id===requested)?requested:preferredEpisodeId(channel);
     if(state.episodeId&&!nativeRestoredPlaying&&!channelLocked()){
      nativeStartupPlaybackPending=true;
      void activateProgram().then(started=>{
       nativeStartupPlaybackPending=false;nativeStartupPlaybackStarted=!!started&&state.page==='home';
       if(!started&&state.page==='radio'&&nativeContentReady&&loadedProgramKey===programKey())activateProgram();
      });
     }
    }
   }
  }
  // Initial content loading must not briefly render the brand page before routing.
  if(!native&&state.page!=='home')render();
 }
 if(!native)audio.volume=.6;
 if(native)window.addEventListener('blackstone-storage-warning',()=>announce(english()?'Unable to save sign-in on this device.':'手机未能保存登录状态，下次打开可能需要重新登录。'));
 const startApp=async()=>{
  // Native UI and its two-second timer must not wait for remote content or login.
  if(native)route();
  await Promise.all([
   (async()=>{try{const config=await listenerApi('/api/listener/config');if(typeof config.emailVerificationEnabled!=='boolean')throw new Error();state.emailConfig=config.emailVerificationEnabled;}catch{state.emailConfigFailed=true;}})(),
   (async()=>{try{const {user}=await listenerApi('/api/listener/session');if(user)acceptListener(user);}catch(error){if(['LOGIN_REQUIRED','ACCOUNT_BANNED'].includes(error.message)){state.user=null;clearSocialAccount();storage.set('user',null);}}finally{nativeListenerReady=true;if(nativeContentReady&&state.page==='radio')route();}})()
  ]);
  if(!native)route();else if(state.page!=='home')render();
  if(native&&nativeContentReady&&['home','radio'].includes(state.page))warmForum();
  if(!native&&new URLSearchParams(location.search).get('support')==='1')openSupport();
  tickPlayback();initAppUpdates();setInterval(tickPlayback,1000);setInterval(refreshEmailCooldowns,1000);
 };
 if(native){
  // Only published content and playback restoration gate the first play request.
  void startApp();
  loadManagedContent().catch(()=>{}).finally(()=>{
   nativeContentReady=true;
   if(state.page==='radio'){
    // A slow response may restore an older episode after the splash has ended.
    if(nativeStartupTarget===location.hash&&native.startupRadioRoute){nativeStartupTarget=native.startupRadioRoute;history.replaceState(null,'',nativeStartupTarget);}
    route();
   }else if(state.page!=='home')render();
  });
 }
 else if(protectedPlayback&&window.BlackstoneContent)loadManagedContent().finally(startApp);
 else{startApp();loadManagedContent();}
})();
