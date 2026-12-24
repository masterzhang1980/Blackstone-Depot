const communityModel=require('../../data/community');
const words=require('../../data/ui-en');
const translation=require('../../data/episode-translation');
const translateText=require('../../data/translation-provider');
const catalog = require('../../data/catalog');
const episodeNotes = require('../../data/episode-notes');
const messageFeed = require('../../data/messages');
const profileAvatars=[{"id": "stone", "label": "黑石", "file": "brand-tile-v4.png"}, {"id": "night", "label": "夜色", "file": "blackstone-covers/library-favorites.png"}, {"id": "echo", "label": "回声", "file": "blackstone-covers/library-history.png"}, {"id": "dusk", "label": "微光", "file": "blackstone-covers/library-notes.png"}];
const KEY = 'blackstone-v2-';
const read = (key, fallback) => { try { const value=wx.getStorageSync(KEY+key); return value || fallback; } catch (_) { return fallback; } };
const write = (key, value) => { try { wx.setStorageSync(KEY+key,value);return true; } catch (_) { wx.showToast({title:'本机存储不足，内容未保存，草稿已保留',icon:'none'});return false; } };
const time = value => Math.floor((value||0)/60)+':'+('0'+Math.floor((value||0)%60)).slice(-2);
Page({
 data: {
  movePostId:'',moveBoards:[],moveBoardIndex:0,moveToEvents:false,moveWhen:'',moveVenue:'',moveLineup:'',moveTicket:'',forumChannel:'blackstone',forumName:'黑石精选',forumBoards:[],forumPosts:[],forumAdminPosts:[],forumThread:null,forumSort:'hot',forumComposer:false,topicId:'',topicTitle:'',topicText:'',topicImages:[],eventWhen:'',eventVenue:'',eventLineup:'',eventTicket:'',imageBusy:false,
  simpleMode:false,isLandscape:false,miniPlayerExpanded:false,inbox:[],unreadMessages:0,selectedMessage:null,
  seekOpen:false,seekDragging:false,profileDisplayName:'',profileBio:'',profileAvatars,avatarSrc:'/assets/brand-tile-v4.png',sleepPresets:[15,30,60,90],accountMenu:false,authMode:'wechat',authFeedback:'',deleteConfirm:false,sleepDeadline:0,sleepExpired:false,sleepLabel:'尚未设置',appearance:'graphite',accountPanel:'overview',accountHeading:'个人中心',accountShortcuts:[],accountAlbums:[],accountHistory:[],accountNotes:[],accountPrograms:[],
  publishStep:'entry',publishMode:'invite',reviewResult:null,creatorApplication:null,applicationConcept:'',applicationTargetIndex:0,applicationEditing:false,navTop:64, needleFrom:8,needleTo:8,tuningNames:['黑石','爵士','电子','复古','纯音'],channelTabs:catalog.channels.map((c,index)=>({...c,channelIndex:index,navLabel:['黑石精选','爵士','电子嘻哈','复古流行','纯音乐'][index]})), page:'home', channelIndex:0, channel:catalog.channels[0], channels:catalog.channels,
  collection:0, collectionOptions:[], tracks:[], total:0, expanded:false, entered:false,
  user:null, nickname:'', consent:false, unlocked:false, invite:'',
  title:'', description:'', targetIndex:0, targets:catalog.channels.slice(1), rights:false,
  archiveIndex:-1,archiveChannel:null, notesExpanded:false, composer:false, openReplies:'', fullNote:'', postCount:0, fileName:'', result:null, creatorDrafts:[], postText:'', replyId:'', replyText:'', replyCursor:-1, replyEmojisOpen:false, replyEmojis:communityModel.replyEmojis, posts:[],
  clock:0, clockOptions:['北京时间 · 实际时段','23:00 营业中（预览）','13:50 收场提醒（预览）','14:00 休息中（预览）'],
  playbackFeedback:'',open:false, warning:false, status:'', playing:false, localName:'', progress:0, timeLabel:'0:00', durationLabel:'待上传', metrics:[], switches:0
 },
 setLanguage(en){this.setData({en,words:en?words:{},channelTabs:this.data.channelTabs.map(tab=>({...tab,displayLabel:en&&tab.id==='blackstone'?'Select':en?words[tab.navLabel]||tab.navLabel:tab.navLabel})),targetNames:catalog.channels.slice(1).map(c=>en?words[c.name]||c.name:c.name),clockLabels:this.data.clockOptions.map(v=>en?v.replace(/[^0-9: ].*$/,s=>words[s]||s):v)});if(wx.setNavigationBarTitle)wx.setNavigationBarTitle({title:en?'Blackstone Radio':'黑石 · 至少还有音乐'});},
 toggleLanguage(){const en=!this.data.en;write('radio-language',en?'en':'zh');this.setLanguage(en);this.refresh();},
 onLoad(query) {
  let lang='zh';try{lang=(wx.getAppBaseInfo?wx.getAppBaseInfo():wx.getSystemInfoSync()).language||'zh';}catch(_){}
  this._translationJobs=new Set();this.setLanguage(read('radio-language',/^zh/i.test(lang)?'zh':'en')==='en');this.setData({autoEnglish:true});
  try {
   const info=wx.getWindowInfo?wx.getWindowInfo():wx.getSystemInfoSync?wx.getSystemInfoSync():{};
   const capsule=wx.getMenuButtonBoundingClientRect?wx.getMenuButtonBoundingClientRect():null;
   this.setData({navTop:capsule&&capsule.bottom?capsule.bottom+8:(info.statusBarHeight||20)+44,isLandscape:(info.windowWidth||0)>(info.windowHeight||0)});
  } catch (_) {}
  const appearance=read('appearance','graphite');this.setData({sleepDeadline:Math.max(0,Number(read('sleep-deadline',0))||0),appearance:['graphite','sky','amber'].includes(appearance)?appearance:'graphite'});const saved=read('user',null); this._drafts=read('drafts',[]); if(!Array.isArray(this._drafts))this._drafts=[];
  this._posts=communityModel.normalize(read('posts',[]));this._topicDrafts={};this._replyDrafts={};
  const savedApplications=read('creator-applications',[]);this._applications=Array.isArray(savedApplications)?savedApplications.filter(a=>a&&typeof a.creator==='string'&&typeof a.concept==='string').slice(0,50):[];
  this._favorites=read('favorites',[]);this._favorites=Array.isArray(this._favorites)?this._favorites.filter(f=>f&&catalog.channels.some(ch=>ch.id===f.channel)).slice(-200):[];
  this._listenHistory=read('listen-history',[]);this._listenHistory=Array.isArray(this._listenHistory)?this._listenHistory.filter(h=>h&&catalog.channels.some(ch=>ch.id===h.channel)).slice(0,200):[];
  this._programSources=new Map();this._loadedProgramKey=null;this._pendingPosition=null;this._positions=read('playback-positions',{});if(!this._positions||Array.isArray(this._positions)||typeof this._positions!=='object')this._positions={};
  this._metrics=catalog.channels.map(c=>({name:c.name,views:0,seconds:0,label:'0:00'}));
  this._returnTo='account'; this._file=null; this._localPath=''; this._lastTick=Date.now();
  this.setData({user:saved&&typeof saved.name==='string'?{name:saved.name.slice(0,16),displayName:typeof saved.displayName==='string'?saved.displayName.slice(0,16):'',bio:typeof saved.bio==='string'?saved.bio.slice(0,60):'',avatar:profileAvatars.some(a=>a.id===saved.avatar)?saved.avatar:'stone'}:null,posts:this._posts});
  this._notices=(Array.isArray(messageFeed.items)?messageFeed.items:[]).filter(item=>item&&typeof item.id==='string'&&typeof item.title==='string'&&typeof item.body==='string').slice(0,100);this._messageReads=read('message-reads',{});if(!this._messageReads||Array.isArray(this._messageReads)||typeof this._messageReads!=='object')this._messageReads={};
  this._audio=wx.createInnerAudioContext();
  this._audio.onPlay(()=>{ if(this.channelLocked()||this.data.sleepExpired||!['radio','community','book'].includes(this.data.page)||this._suspended||!this._localPath||!this.availability().open){this._audio.pause();return;} this.setData({playing:true,playbackFeedback:''});this._ended=false;if(this._localPath)this.recordListening(); });
  this._audio.onPause(()=>{this.savePlayback();this.setData({playing:false});});
  this._audio.onEnded(()=>{this._ended=true;this.savePlayback();this.setData({playing:false});});
  this._audio.onError(()=>{this._pendingPosition=null;this.setData({playing:false,playbackFeedback:'音频暂时无法播放，请重新选择可用的音频文件。'});});
  this._audio.onCanplay(()=>this.applyPendingPosition());
  this._audio.onTimeUpdate(()=>{this.applyPendingPosition();this.savePlayback();const a=this._audio;if(!this.data.seekDragging)this.setData({progress:a.duration?a.currentTime/a.duration*100:0,timeLabel:time(a.currentTime),durationLabel:a.duration?time(a.duration):'待上传'});});
  const index=catalog.channels.findIndex(c=>c.id===(query.channel==='white-noise'?'instrumental':query.channel));
  if(index>=0){this.setData({channelIndex:index,page:'radio',entered:true});this._metrics[index].views++;}
  this.refresh(); this.tick(); this.scheduleEntrance();if(this.data.page==='radio')this.activateProgram();
  this._timer=setInterval(()=>this.tick(),1000);
  if(wx.showShareMenu)wx.showShareMenu({menus:['shareAppMessage','shareTimeline'],fail:()=>{}});
 },
 onShow(){this._suspended=false;if(this._audio){this.tick();if(this._resumeOnShow&&['radio','community','book'].includes(this.data.page)){this._resumeOnShow=false;this.activateProgram();}}this.scheduleEntrance();},
 onResize(e){const size=e&&e.size||{};const info=wx.getWindowInfo?wx.getWindowInfo():{};const width=size.windowWidth||info.windowWidth||0;const height=size.windowHeight||info.windowHeight||0;const isLandscape=width>height;if(isLandscape!==this.data.isLandscape)this.setData({isLandscape});},
 scheduleEntrance(){clearTimeout(this._splashTimer);if(this.data.page==='home')this._splashTimer=setTimeout(()=>{if(this.data.page==='home')this.route('radio');},2000);},
 onHide(){this.stopTuningSound();this.closeSeekControls();this._suspended=true;clearTimeout(this._splashTimer);this._resumeOnShow=this.data.playing;this.savePlayback();if(this._audio)this._audio.pause();},
 onUnload(){this._unloaded=true;this.stopTuningSound();if(this._tuningAudio)this._tuningAudio.destroy();clearTimeout(this._seekTimer);this.savePlayback();clearTimeout(this._splashTimer);clearInterval(this._timer);if(this._audio)this._audio.destroy();},
 availability(){
  if(this.data.clock===1)return {open:true,warning:false,status:'23:00 营业中（预览）'};
  if(this.data.clock===2)return {open:true,warning:true,status:'13:50 即将休息（预览）'};
  if(this.data.clock===3)return {open:false,warning:false,status:'14:00 休息中（预览）'};
  const now=new Date(Date.now()+8*3600000),hour=now.getUTCHours(),minute=now.getUTCMinutes();
  const open=hour>=22||hour<14;
  return {open,warning:hour===13&&minute>=50,status:open?'夜间营业中':'今晚22:00再见'};
 },
 tick(){
  this.checkSleep();const now=Date.now(),a=this.availability();
  if(this.data.playing&&a.open)this._metrics[this.data.channelIndex].seconds+=Math.min((now-this._lastTick)/1000,2);
  this._lastTick=now;
  if(!a.open&&this.data.playing){this._audio.pause();this.toast('黑石开始休息，今晚22:00再见');}
  if(a.warning&&!this.data.warning)this.toast('即将14:00，音乐将在收场时暂停');
  if(a.status!==this.data.status)this.setData(a);
  if(this.data.page==='stats')this.setData({metrics:this._metrics.map(m=>({...m,label:time(m.seconds)}))});
 },
 refresh(){
  this.refreshMessages();this.refreshForum();
  const c=catalog.channels[this.data.channelIndex];
  this.refreshAccount();
  let tracks=this.data.collection===1?c.tracks:this.data.collection===2?[]:c.picks.map(id=>c.tracks.find(t=>t.id===id)).filter(Boolean);
  const total=tracks.length; tracks=tracks.map((t,i)=>({...t,order:('0'+(i+1)).slice(-2),time:t.duration?time(t.duration):'版本待定'}));
  const first=tracks[0]||null;
  const notes=communityModel.list(this._posts,c.id);
  this.setData({creatorApplication:this._applications.find(a=>a.creator===this.data.user?.name)||null,postCount:notes.length,episodeNote:episodeNotes[c.id]||c.description,needleFrom:this.data.needleTo,needleTo:8+this.data.channelIndex*84/(catalog.channels.length-1),channel:c,periodLabel:c.currentEpisodeId?'第'+String(Number(c.currentEpisodeId)).padStart(3,'0')+'期':(c.episode==='筹备中'?'第001期 · 筹备中':c.episode),total,tracks:this.data.expanded?tracks:tracks.slice(0,8),first,
   collectionOptions:[(c.tracks.length?c.episode:'第001期')+' · '+(c.tracks.length?c.title:'筹备中'),'往期节目 · 暂无已发布内容','第002期 · 筹备中'],
   posts:notes.slice(0,3).map(p=>({...p,preview:p.text.length>140?p.text.slice(0,140)+'…':p.text})),
   creatorDrafts:this._drafts.filter(d=>d.channel===c.id&&d.creator===this.data.user?.name),
   metrics:this._metrics.map(m=>({...m,label:time(m.seconds)}))});
 },
 refreshAccount(){
  const owner=this.data.user?.name||null,valid=c=>catalog.channels.find(ch=>ch.id===c);
  const favs=this._favorites.filter(f=>f&&f.owner===owner&&valid(f.channel));
  const history=this._listenHistory.filter(h=>h&&h.owner===owner&&valid(h.channel)).map(h=>({...h,name:valid(h.channel).name,key:h.channel+':'+h.episode}));
  const notes=owner?this._posts.filter(p=>p.author===owner).map(p=>({...p,channelName:valid(p.channel)?.name||'黑石电台'})):[];
  const programs=owner?this._drafts.filter(d=>d.creator===owner):[];
  const headings={overview:'个人中心',profile:owner?'资料与头像':'登录 / 注册',favorites:'收藏专辑',history:'收听记录',notes:'我的留言',programs:'我的节目',settings:'个人设置',about:'关于黑石',membership:'会员积分管理',sleep:'定时关闭',import:'导入外部歌曲',storage:'清理占用空间',appearance:'自定义模式',boost:'电台加热',security:'安全中心',deactivate:'注销账号'};
  this.setData({avatarSrc:'/assets/'+(profileAvatars.find(a=>a.id===this.data.user?.avatar)||profileAvatars[0]).file,accountHeading:headings[this.data.accountPanel]||'个人中心',audioCount:this._programSources.size,sleepLabel:this.data.sleepDeadline?'将在 '+new Date(this.data.sleepDeadline+8*3600000).toISOString().slice(11,16)+' 暂停播放':this.data.sleepExpired?'定时已结束':'尚未设置',accountHistory:history,accountNotes:notes,accountPrograms:programs,
   accountAlbums:catalog.channels.map(ch=>({...ch,saved:favs.some(f=>f.channel===ch.id&&(!f.episode||f.episode===ch.episode))})),
   accountShortcuts:[{panel:'favorites',title:'收藏专辑',count:favs.length+' 张精选集'},{panel:'history',title:'收听记录',count:history.length+' 期'},{panel:'notes',title:'我的留言',count:notes.length+' 条'},{panel:'programs',title:'我的节目',count:programs.length+' 份草稿'}]});
 },
 openAccountPanel(e){const panel=e.currentTarget.dataset.panel;if(!['overview','profile','favorites','history','notes','programs','settings','about','membership','sleep','import','storage','appearance','boost','security','deactivate'].includes(panel))return;this.setData({accountPanel:panel,accountMenu:false,deleteConfirm:false,...(panel==='profile'?{profileDisplayName:this.data.user?.displayName||this.data.user?.name||'',profileBio:this.data.user?.bio||''}:{})});this.refresh();wx.pageScrollTo({scrollTop:0,duration:0});},
 openAccountChannel(e){const index=catalog.channels.findIndex(ch=>ch.id===e.currentTarget.dataset.id);if(index>=0)this.chooseChannel({currentTarget:{dataset:{index}}});},
 toggleFavorite(e){const channel=e.currentTarget.dataset.id,ch=catalog.channels.find(c=>c.id===channel);if(!ch)return;const owner=this.data.user?.name||null,episode=ch.episode,saved=this._favorites.some(f=>f.owner===owner&&f.channel===channel&&(!f.episode||f.episode===episode));this._favorites=this._favorites.filter(f=>!(f.owner===owner&&f.channel===channel&&(!f.episode||f.episode===episode)));if(!saved)this._favorites.push({owner,channel,episode});this._favorites=this._favorites.slice(-200);write('favorites',this._favorites);this.refresh();},
 recordListening(){const owner=this.data.user?.name||null,channel=this.data.channel.id,episode=this.data.channel.episode;this._listenHistory=this._listenHistory.filter(h=>!(h.owner===owner&&h.channel===channel&&h.episode===episode));this._listenHistory.unshift({owner,channel,episode,at:Date.now()});this._listenHistory=this._listenHistory.slice(0,200);write('listen-history',this._listenHistory);this.refreshAccount();},
 toast(title){wx.showToast({title:this.data.en?(words[title]||title):title,icon:'none',duration:2600});},
 boardName(id){if(id==='news')return '黑石新闻';if(id==='originals')return '原创发布';return id==='events'?'演出信息':id==='collection'?'唱片收藏与交流':(catalog.channels.find(c=>c.id===id)?.name||'黑石精选').replace(/频道$/,'')+'频道';},
 forumBoard(){return ['community','community-admin','book'].includes(this.data.page)?this.data.forumChannel:this.data.channel.id;},
 scopedPost(id){return this._posts.find(p=>p.id===id&&p.channel===this.forumBoard());},
 topicDraft(){this._topicDrafts=this._topicDrafts||{};return this._topicDrafts[this.data.forumChannel]||(this._topicDrafts[this.data.forumChannel]={topicTitle:'',topicText:'',topicImages:[],eventWhen:'',eventVenue:'',eventLineup:'',eventTicket:''});},
 refreshForum(){const id=this.data.forumChannel,notes=communityModel.list(this._posts,id,this.data.forumSort).filter(p=>p.channel==='events'||p.images?.length),draft=this.topicDraft(),post=this._posts.find(p=>p.id===this.data.topicId&&p.channel===id);this.setData({forumBoards:communityModel.boards.map((b,index)=>({id:b,label:this.boardName(b),order:b==='events'?'LIVE':('0'+(index+1)).slice(-2)})),forumName:this.boardName(id),forumPosts:notes.map(p=>({...p,preview:p.text.slice(0,95)})),forumThread:post||null,forumAdminPosts:this._posts.filter(p=>p.channel===id),...draft});},
 openCommunity(e){const requested=e?.currentTarget?.dataset?.board;this.setData({forumChannel:communityModel.boards.includes(requested)?requested:this.data.channel.id,topicId:'',forumComposer:false,forumSort:'hot'});this.route('community');},
 expandForumPlayer(){if(this.data.page==='community'&&this.data.playing)this.setData({miniPlayerExpanded:true});},
 collapseForumPlayer(){this.setData({miniPlayerExpanded:false});},
 stopPropagation(){},
 chooseBoard(e){const id=e.currentTarget.dataset.board;if(!communityModel.boards.includes(id))return;this.setData({forumChannel:id,topicId:'',forumComposer:false,forumSort:'hot',movePostId:'',replyId:'',replyText:''});this.refreshForum();},
 openTopic(e){const id=e.currentTarget.dataset.id;if(!this.scopedPost(id))return;this._replyCursor=-1;this.setData({topicId:id,forumComposer:false,replyId:id,replyCursor:-1,replyEmojisOpen:false,replyText:this._replyDrafts?.[id]||''});this.refreshForum();wx.pageScrollTo({scrollTop:0,duration:0});},
 closeTopic(){this.setData({topicId:'',replyId:'',replyText:''});this.refreshForum();},
 forumSortChange(e){const sort=e.currentTarget.dataset.sort;if(!['hot','latest','past'].includes(sort))return;this.setData({forumSort:sort});this.refreshForum();},
 toggleForumComposer(){if(this.data.forumChannel==='events'&&this.data.page!=='community-admin')return;this.setData({forumComposer:!this.data.forumComposer,topicId:''});this.refreshForum();},
 forumInput(e){const key=e.currentTarget.dataset.key;if(!['topicTitle','topicText','eventWhen','eventVenue','eventLineup','eventTicket'].includes(key))return;this.topicDraft()[key]=e.detail.value;this.setData({[key]:e.detail.value});},
 async chooseTopicImages(){if(this._imageBusy||this.topicDraft().topicImages.length>=6)return;const board=this.data.forumChannel,draft=this.topicDraft();this._imageBusy=true;this.setData({imageBusy:true});try{const files=await new Promise((resolve,reject)=>{if(wx.chooseMedia)wx.chooseMedia({count:6-draft.topicImages.length,mediaType:['image'],sizeType:['original'],sourceType:['album','camera'],success:r=>resolve(r.tempFiles.map(f=>({path:f.tempFilePath,size:f.size}))),fail:reject});else wx.chooseImage({count:6-draft.topicImages.length,sizeType:['original'],success:r=>resolve(r.tempFiles),fail:reject});});if(files.length+draft.topicImages.length>6)throw new Error('每篇帖子最多六张图片。');const images=[];for(const f of files){if(!f.size||f.size>communityModel.maxImageBytes)throw new Error('每张不超过 2MB');const path=await new Promise((resolve,reject)=>wx.compressImage({src:f.path,quality:60,success:r=>resolve(r.tempFilePath),fail:reject}));const base64=wx.getFileSystemManager().readFileSync(path,'base64'),mime=base64.startsWith('/9j/')?'jpeg':base64.startsWith('iVBORw0KGgo')?'png':base64.startsWith('UklGR')?'webp':'',src='data:image/'+mime+';base64,'+base64;if(!communityModel.imageOK(src))throw new Error('图片过大，请缩小后重试');images.push(src);}draft.topicImages.push(...images);if(board===this.data.forumChannel)this.refreshForum();}catch(e){if(!/cancel/.test(e.errMsg||''))this.toast(e.message||'图片处理失败，草稿已保留');}finally{this._imageBusy=false;this.setData({imageBusy:false});}},
 removeTopicImage(e){if(this._imageBusy)return;this.topicDraft().topicImages.splice(Number(e.currentTarget.dataset.index),1);this.refreshForum();},
 previewTopicImage(e){const src=e.currentTarget.dataset.src;if(!communityModel.imageOK(src))return;try{const path=wx.env.USER_DATA_PATH+'/blackstone-forum-preview.jpg';wx.getFileSystemManager().writeFileSync(path,src.split(',')[1],'base64');wx.previewImage({current:path,urls:[path]});}catch(_){this.toast('图片暂时无法预览');}},
 saveTopic(){const board=this.data.forumChannel;if(!this.data.user){this._returnTo=this.data.page;this.setData({accountPanel:'profile'});this.route('account');return;}if(this._imageBusy||!['community','community-admin','book'].includes(this.data.page)||board==='events'&&this.data.page!=='community-admin')return;const d=this.topicDraft(),title=d.topicTitle.trim(),text=d.topicText.trim();if(!title||!text)return this.toast('请填写标题和正文');if(board!=='events'&&!d.topicImages.length)return this.toast('请至少添加一张图片后再发布');const event=board==='events'?{when:d.eventWhen.trim(),venue:d.eventVenue.trim(),lineup:d.eventLineup.trim(),ticket:d.eventTicket.trim()}:null;if(event&&communityModel.validateEvent(event))return this.toast(communityModel.validateEvent(event));const post={id:'topic-'+Date.now()+'-'+Math.random().toString(36).slice(2,8),channel:board,title:title.slice(0,60),text:text.slice(0,3000),images:[...d.topicImages],event,author:this.data.user.name,date:new Date(Date.now()+8*3600000).toISOString().slice(0,10),createdAt:Date.now(),pinnedAt:0,likes:0,liked:false,replies:[]};const updated=communityModel.retain([post,...this._posts]);if(!write('posts',updated))return;this._posts=updated;delete this._topicDrafts[board];this.setData({forumComposer:false,topicId:this.data.page==='community-admin'?'':post.id,replyId:post.id});this.refresh();this.toast('已保存在本机');},
 openCommunityAdmin(){this.setData({forumChannel:this.data.channel.id,topicId:'',forumComposer:false});this.route('community-admin');},
 pinTopic(e){if(this.data.page!=='community-admin'||!this.data.user)return;const p=this.scopedPost(e.currentTarget.dataset.id);if(!p)return;if(!p.pinnedAt&&this._posts.filter(x=>x.channel===p.channel&&x.pinnedAt).length>=3)return this.toast('每个版块最多置顶三条');const updated=this._posts.map(x=>x===p?{...x,pinnedAt:x.pinnedAt?0:Date.now()}:x);if(write('posts',updated)){this._posts=updated;this.refresh();}},
 openPreviewTopic(e){this.openCommunity(e);this.openTopic(e);},
 moveTopic(e){if(this.data.page!=='community-admin'||!this.data.user)return;const p=this.scopedPost(e.currentTarget.dataset.id);if(!p)return;const boards=communityModel.boards.filter(b=>b!==p.channel).map(id=>({id,label:this.boardName(id)}));this.setData({movePostId:p.id,moveBoards:boards,moveBoardIndex:0,moveToEvents:boards[0].id==='events',moveWhen:p.event?.when||'',moveVenue:p.event?.venue||'',moveLineup:p.event?.lineup||'',moveTicket:p.event?.ticket||''});},
 chooseMoveBoard(e){const index=Number(e.detail.value),board=this.data.moveBoards[index];if(!board)return;this.setData({moveBoardIndex:index,moveToEvents:board.id==='events'});},
 moveInput(e){const key=e.currentTarget.dataset.key;if(['moveWhen','moveVenue','moveLineup','moveTicket'].includes(key))this.setData({[key]:e.detail.value});},
 confirmMoveTopic(){if(this.data.page!=='community-admin'||!this.data.user)return;const dest=this.data.moveBoards?.[this.data.moveBoardIndex]?.id,event=dest==='events'?{when:this.data.moveWhen,venue:this.data.moveVenue,lineup:this.data.moveLineup,ticket:this.data.moveTicket}:undefined;const result=communityModel.move(this._posts,this.data.movePostId,this.data.forumChannel,dest,event);if(result.error)return this.toast(result.error);if(write('posts',result.posts)){this._posts=result.posts;this.setData({movePostId:''});this.refresh();this.toast('帖子、图片和回复已移动');}},
 removeEvent(e){if(this.data.page!=='community-admin'||!this.data.user||this.data.forumChannel!=='events')return;const updated=this._posts.filter(p=>!(p.channel==='events'&&p.id===e.currentTarget.dataset.id));if(write('posts',updated)){this._posts=updated;this.refresh();}},
 copyTicket(){const url=communityModel.ticketURL(this.data.forumThread?.event?.ticket);if(url)wx.setClipboardData({data:url});},
 refreshMessages(){const owner=this.data.user?.name||'guest',ids=Array.isArray(this._messageReads?.[owner])?this._messageReads[owner]:[],inbox=(this._notices||[]).map(item=>({...item,read:ids.includes(item.id)}));this.setData({inbox,unreadMessages:inbox.filter(item=>!item.read).length});},
 openMessage(e){const item=(this._notices||[]).find(item=>item.id===e.currentTarget.dataset.id);if(!item)return;const owner=this.data.user?.name||'guest',ids=Array.isArray(this._messageReads[owner])?this._messageReads[owner]:[];this._messageReads[owner]=[...new Set([...ids,item.id])].slice(-200);write('message-reads',this._messageReads);this.setData({selectedMessage:item});this.refreshMessages();},
 closeMessage(){this.setData({selectedMessage:null});},
 toggleSimpleMode(){if(this.data.simpleMode){this.setData({simpleMode:false});return;}if(this.channelLocked()){this.loginForChannel();return;}this.setData({simpleMode:true,archiveIndex:-1});if(this.data.page!=='radio')this.route('radio');else wx.pageScrollTo({scrollTop:0,duration:0});},
 go(event){const page=event.currentTarget.dataset.page;if(page==='community'){this.openCommunity();return;}if(page==='account')this.setData({accountPanel:'overview'});if(page==='publish')this.setData({publishStep:'entry'});this.route(page);},
 route(page){
  if(page==='book'){page='community';this.setData({forumChannel:this.data.channel.id,topicId:''});}
  const previous=this.data.page;
  if(page!=='radio')this.setData({simpleMode:false});if(page==='messages')this.setData({selectedMessage:null});
  this.closeSeekControls();
  if(['radio','community','book'].includes(this.data.page)&&!['radio','community','book'].includes(page)){this.stopTuningSound();this.savePlayback();this._audio.pause();}
  if(page==='radio'&&!this.data.entered){this.setData({entered:true,channelIndex:0,collection:0});this._metrics[0].views++;}
  clearTimeout(this._splashTimer);this.setData({page,accountMenu:false,miniPlayerExpanded:false});this.refresh();this.scheduleEntrance();if(page==='radio')this.activateProgram(!(['community','book'].includes(previous)&&this._loadedProgramKey===this.programKey()));wx.pageScrollTo({scrollTop:0,duration:0});
 },
 chooseChannel(event){
  this.closeSeekControls();
  const index=Number(event.currentTarget.dataset.index);if(index<0||index>=catalog.channels.length)return;
  const tuning=this.data.page==='radio';const changed=index!==this.data.channelIndex;if(changed){this.savePlayback();this.detachAudio();this.setData({switches:this.data.switches+1});}
  this._metrics[index].views++;this.setData({channelIndex:index,simpleMode:this.data.simpleMode&&(index===0||!!this.data.user),collection:0,expanded:false,entered:true,page:'radio',archiveIndex:-1,notesExpanded:false,composer:false,openReplies:'',fullNote:'',postText:'',replyId:'',replyText:''});this.refresh();if(changed&&tuning)this.playTuningSound();this.activateProgram();
 },
 stopTuningSound(){if(this._tuningAudio)try{this._tuningAudio.stop();}catch(_){}},
 playTuningSound(){
  this.stopTuningSound();if(this._suspended||this.data.sleepExpired||this.channelLocked()||!this.availability().open)return;
  try{if(!this._tuningAudio){this._tuningAudio=wx.createInnerAudioContext();this._tuningAudio.src="/assets/tuning.wav";this._tuningAudio.volume=.15;this._tuningAudio.loop=false;this._tuningAudio.obeyMuteSwitch=true;this._tuningAudio.onError(()=>{});}this._tuningAudio.play();}catch(_){}
 },
 openArchive(){wx.showModal({title:this.data.channel.name+' · 往期节目',content:'暂无已发布的往期节目。新的节目发布后，会按期数出现在这里。',showCancel:false});},
 toggleArchive(e){const index=Number(e.currentTarget.dataset.index);if(!catalog.channels[index])return;this.setData({archiveIndex:this.data.archiveIndex===index?-1:index,archiveChannel:catalog.channels[index]});},
 selectEpisode(e){this.chooseChannel(e);},
 toggleNotes(){this.setData({notesExpanded:!this.data.notesExpanded});this.refresh();},
 toggleComposer(){this.setData({composer:!this.data.composer});},
 toggleReplies(e){const id=e.currentTarget.dataset.id;this.setData({openReplies:this.data.openReplies===id?'':id});},
 toggleFullNote(e){const id=e.currentTarget.dataset.id;this.setData({fullNote:this.data.fullNote===id?'':id});},
 likePost(e){const p=this.scopedPost(e.currentTarget.dataset.id);if(!p)return;const updated=this._posts.map(x=>x===p?{...x,likes:Math.max(0,x.likes+(x.liked?-1:1)),liked:!x.liked}:x);if(write('posts',updated)){this._posts=updated;this.refresh();}},
 headerChannelChange(e){this.chooseChannel({currentTarget:{dataset:{index:Number(e.detail.value)}}});},
 collectionChange(e){if(Number(e.detail.value)===1){this.toast('往期节目尚未发布');return;}this.setData({collection:Number(e.detail.value),expanded:false});this.refresh();},
 toggleTracks(){this.setData({expanded:!this.data.expanded});this.refresh();},
 clockChange(e){this.setData({clock:Number(e.detail.value)});this.tick();},
 input(e){const key=e.currentTarget.dataset.key;if(key==='replyText'&&this.data.replyId)this._replyDrafts[this.data.replyId]=e.detail.value;if(['titleEn','descriptionEn','profileDisplayName','profileBio','nickname','invite','title','description','postText','replyText','applicationConcept'].includes(key))this.setData({[key]:e.detail.value});},
 consentChange(e){this.setData({consent:e.detail.value.includes('yes')});},
 rightsChange(e){this.setData({rights:e.detail.value.includes('yes')});},
 targetChange(e){this.setData({targetIndex:Number(e.detail.value)});},
 register(){
  const name=this.data.nickname.trim();if(!name){this.toast('请填写账户名称');return;}if(!this.data.consent){this.toast('请阅读并同意体验说明');return;}
  this.savePlayback();this.detachAudio();const user={name:name.slice(0,16)};write('user',user);this.setData({user,nickname:'',accountPanel:'overview'});const next=this._returnTo;this._returnTo='account';this.route(next);
 },
 loginForPublish(){this._returnTo='publish';this.setData({accountPanel:'profile'});this.route('account');},
 logout(){this.savePlayback();this.detachAudio();write('user',null);this._file=null;this.setData({accountPanel:'overview',user:null,unlocked:false,result:null,reviewResult:null,publishStep:'entry',applicationConcept:'',applicationTargetIndex:0,applicationEditing:false,fileName:'',title:'',description:'',rights:false});this.refresh();},
 unlock(){if(!this.data.user){this.loginForPublish();return;}if(this.data.invite.trim().toUpperCase()!=='NIGHT-DEMO'){this.toast('邀请码未通过验证');return;}
  this.setData({unlocked:true,invite:'',targetIndex:Math.max(0,this.data.channelIndex-1)});
 },
 choosePublish(e){const mode=e.currentTarget.dataset.mode==='application'?'application':'invite';this.setData({publishStep:'form',publishMode:mode,applicationEditing:false});},
 applicationChannelChange(e){this.setData({applicationTargetIndex:Number(e.detail.value)});},
 editApplication(){const a=this.data.creatorApplication;if(!a)return;this.setData({applicationEditing:true,applicationConcept:a.concept,applicationTargetIndex:Math.max(0,this.data.targets.findIndex(c=>c.id===a.channel))});},
 saveApplication(){
  if(!this.data.user){this.loginForPublish();return;}
  const concept=this.data.applicationConcept.trim(),channel=this.data.targets[this.data.applicationTargetIndex];
  if(!concept||concept.length>200||!channel){this.toast('请填写节目方向并选择申请频道');return;}
  const application={creator:this.data.user.name,concept,channel:channel.id,status:'local-draft'};
  this._applications=this._applications.filter(a=>a.creator!==application.creator);this._applications.unshift(application);this._applications=this._applications.slice(0,50);write('creator-applications',this._applications);
  this.setData({applicationEditing:false});this.refresh();
 },
 editReview(){this.setData({reviewResult:null});},
 chooseFile(){
  if(!this.data.user||!this.data.unlocked){this.toast('请先创建身份并验证邀请码');return;}
  wx.chooseMessageFile({count:1,type:'file',extension:['mp3','m4a','wav','aac','flac','ogg'],success:res=>{const f=res.tempFiles[0];if(!f||!f.size||!this.isAudio(f.name)){this.toast('请选择非空音频文件');return;}this._file=f;this.setData({fileName:f.name});},fail:()=>this.toast('未选择文件')});
 },
 isAudio(name){return /\.(mp3|m4a|wav|aac|flac|ogg|opus|aiff?)$/i.test(name);},
 saveDraft(){
  if(!this.data.user||!this.data.unlocked){this.toast('请先创建身份并验证邀请码');return;}
  if(!this.data.title.trim()||!this.data.description.trim()||!this._file){this.toast('请填写节目资料并选择音频');return;}
  if(!this.data.rights){this.toast('请确认节目内容使用权利');return;}
  const c=catalog.channels[this.data.targetIndex+1];if(!c)return;

  const result={id:'draft-'+Date.now(),creator:this.data.user.name,title:this.data.title.trim(),description:this.data.description.trim(),channel:c.id,channelName:c.name,fileName:this._file.name};
  this._drafts=this._drafts.filter(d=>!(d.creator===result.creator&&d.channel===result.channel&&d.title===result.title));
  this._drafts.unshift(result);this._drafts=this._drafts.slice(0,50);write('drafts',this._drafts);this.setData({result,needsEnglish:translation.needs(result),titleEn:'',descriptionEn:'',translating:false});this.refresh();
  if(this.data.autoEnglish && translation.needs(result))this.generateEnglish();
 },
 autoEnglishChange(e){this.setData({autoEnglish:e.detail.value.includes('yes')});},
 async generateEnglish(){const id=this.data.result?.id,d=this._drafts.find(x=>x.id===id&&x.creator===this.data.user?.name);if(!d||this._translationJobs.has(id))return;
  this._translationJobs.add(id);this.setData({translating:true});
  try{Object.assign(d,await translation.generate(d,translateText),{translationFailed:false});}catch(_){d.translationFailed=true;}finally{this._translationJobs.delete(id);}
  if(this._unloaded||!this._drafts.includes(d))return;write('drafts',this._drafts);
  if(this.data.result?.id===id)this.setData({result:d,translating:false,titleEn:d.titleEn||'',descriptionEn:d.descriptionEn||''});this.refresh();
 },
 saveEnglish(){const d=this._drafts.find(x=>x.id===this.data.result?.id&&x.creator===this.data.user?.name);const titleEn=this.data.titleEn.trim(),descriptionEn=this.data.descriptionEn.trim();if(!d||!titleEn||!descriptionEn)return this.toast('请填写英文标题和简介');Object.assign(d,{titleEn,descriptionEn,translationFailed:false});write('drafts',this._drafts);this.setData({result:d});this.refresh();this.toast('英文版已保存');},
 editDraft(){this.setData({result:null});},
 viewDraft(){const index=catalog.channels.findIndex(c=>c.id===this.data.result.channel);this.chooseChannel({currentTarget:{dataset:{index}}});},
 addPost(){this.openCommunity();this.toggleForumComposer();},
 rememberReplyCursor(e){this._replyCursor=e.detail.cursor;},
 toggleReplyEmojis(){this.setData({replyEmojisOpen:!this.data.replyEmojisOpen});},
 addReplyEmoji(e){
  const text=this.data.replyText,at=this._replyCursor>=0?this._replyCursor:text.length;
  const inserted=communityModel.insertReplyEmoji(text,e.currentTarget.dataset.emoji,at);
  if(!inserted)return this.toast('回复最多 300 字，放不下这个表情了。');
  this._replyCursor=inserted.cursor;this._replyDrafts[this.data.replyId]=inserted.value;
  this.setData({replyText:inserted.value,replyCursor:inserted.cursor});
 },
 startReply(e){if(!this.scopedPost(e.currentTarget.dataset.id))return;if(!this.data.user){this._returnTo='community';this.setData({accountPanel:'profile'});this.route('account');return;}this.setData({replyId:e.currentTarget.dataset.id,replyText:this._replyDrafts[e.currentTarget.dataset.id]||''});},
 reply(){if(!this.data.user)return;const p=this.scopedPost(this.data.replyId),text=this.data.replyText.trim();if(!p||p.channel==='events'||!text)return;const updated=this._posts.map(x=>x===p?{...x,replies:[...x.replies,{author:this.data.user.name,text:text.slice(0,300)}].slice(-200)}:x);if(!write('posts',updated))return;this._posts=updated;this._replyDrafts[p.id]='';this._replyCursor=-1;this.setData({replyText:'',replyEmojisOpen:false,replyCursor:-1});this.refresh();},
 deleteReply(e){
  const post=this.scopedPost(this.data.topicId),reply=post?.replies[Number(e.currentTarget.dataset.index)];
  if(!reply||!this.data.user||reply.author!==this.data.user.name)return;
  wx.showModal({title:this.data.words?.['删除这条回复？']||'删除这条回复？',success:result=>{
   if(!result.confirm||!this.data.user||reply.author!==this.data.user.name)return;
   const current=this.scopedPost(this.data.topicId);
   if(!current||current.id!==post.id||!current.replies.includes(reply))return;
   const next=this._posts.map(p=>p===current?{...p,replies:p.replies.filter(r=>r!==reply)}:p);
   if(write('posts',next)){this._posts=next;this.refreshForum();}
  }});
 },
 deletePost(e){if(!this.data.user)return;const p=this.scopedPost(e.currentTarget.dataset.id);if(!p||p.channel==='events'||p.author!==this.data.user.name)return;const updated=this._posts.filter(x=>x!==p);if(write('posts',updated)){this._posts=updated;this.setData({topicId:''});this.refresh();}},
 report(){this.toast('举报尚未接入真实社区服务');},
 clearLocal(){this._messageReads={};write('message-reads',{});this.setData({selectedMessage:null});this.detachAudio();this._programSources.clear();this._positions={};write('playback-positions',{});this._favorites=[];this._listenHistory=[];write('favorites',[]);write('listen-history',[]);this._applications=[];write('creator-applications',[]);write('review-draft',null);this.setData({reviewResult:null});['user','posts','drafts'].forEach(k=>write(k,k==='user'?null:[]));this._posts=[];this._drafts=[];this.logout();this.setData({posts:[],replyId:'',replyText:'',postText:''});this.toast('本机身份、留言与草稿已清除');},
 chooseAudio(){
  if(this.channelLocked()){this.loginForChannel();return;}if(!this.availability().open){this.toast('休息时段暂停试听');return;}
  wx.chooseMessageFile({count:1,type:'file',extension:['mp3','wav','m4a','aac'],success:res=>{
   const f=res.tempFiles[0];if(!f||!f.size||!this.isAudio(f.name)){this.toast('请选择非空音频文件');return;}if(this.channelLocked()){this.loginForChannel();return;}if(!this.availability().open){this.toast('休息时段暂停试听');return;}
   this.savePlayback();const key=this.programKey();this.detachAudio();this._programSources.set(key,{path:f.path,name:f.name,fingerprint:f.name+':'+f.size});this.activateProgram(false);if(this.data.page==='radio')this.startCurrentProgram();this.toast('本机试听已准备好，回到频道自动开始或继续');
  },fail:()=>this.toast('未选择文件')});
 },
 channelLocked(){return this.data.channelIndex!==0&&!this.data.user;},
 loginForChannel(){this._returnTo='radio';this.setData({accountPanel:'profile'});this.route('account');},
 setAvatar(e){if(!this.data.user||!profileAvatars.some(a=>a.id===e.currentTarget.dataset.avatar))return;const user={...this.data.user,avatar:e.currentTarget.dataset.avatar};write('user',user);this.setData({user});this.refresh();},
 saveProfile(){if(!this.data.user)return;const displayName=this.data.profileDisplayName.trim().slice(0,16);if(!displayName){this.toast('请填写显示昵称');return;}const user={...this.data.user,displayName,bio:this.data.profileBio.trim().slice(0,60)};write('user',user);this.setData({user});this.refresh();this.toast('资料已保存在本机');},
 openAbout(){this.setData({accountPanel:'about'});this.route('account');},
 toggleAccountMenu(){this.setData({accountMenu:!this.data.accountMenu});},
 closeAccountMenu(){this.setData({accountMenu:false});},
 authModeChange(e){const mode=e.currentTarget.dataset.mode;if(['wechat','phone','email'].includes(mode))this.setData({authMode:mode,authFeedback:''});},
 authUnavailable(){this.setData({authFeedback:'正式账号服务尚未接入，未发送验证码、验证账号或发起微信授权。'});},
 setSleep(e){const minutes=Number(e.currentTarget.dataset.minutes);if(![15,30,60,90].includes(minutes))return;const deadline=Date.now()+minutes*60000;write('sleep-deadline',deadline);this.setData({sleepDeadline:deadline,sleepExpired:false});this.refresh();},
 cancelSleep(){write('sleep-deadline',0);this.setData({sleepDeadline:0,sleepExpired:false});this.refresh();},
 checkSleep(){if(!this.data.sleepDeadline||Date.now()<this.data.sleepDeadline)return false;write('sleep-deadline',0);this.setData({sleepDeadline:0,sleepExpired:true,sleepLabel:'定时已结束'});this._resumeOnShow=false;this.savePlayback();if(this._audio)this._audio.pause();this.toast('定时已结束，已保存收听进度');return true;},
 setAppearance(e){const theme=e.currentTarget.dataset.theme;if(!['graphite','sky','amber'].includes(theme))return;write('appearance',theme);this.setData({appearance:theme});},
 clearAudioCache(){this.savePlayback();this.detachAudio();this._programSources.clear();this.refresh();this.toast('已释放音频，收藏、草稿和进度保留');},
 requestDeleteAccount(){if(this.data.user)this.setData({deleteConfirm:true});},
 cancelDeleteAccount(){this.setData({deleteConfirm:false});},
 confirmDeleteAccount(){if(!this.data.user||!this.data.deleteConfirm)return;const name=this.data.user.name;delete this._messageReads[name];write('message-reads',this._messageReads);this.setData({selectedMessage:null});this.savePlayback();this.detachAudio();this._favorites=this._favorites.filter(f=>f.owner!==name);this._listenHistory=this._listenHistory.filter(h=>h.owner!==name);this._posts=this._posts.filter(p=>p.author!==name).map(p=>({...p,replies:p.replies.filter(r=>r.author!==name)}));this._drafts=this._drafts.filter(d=>d.creator!==name);this._applications=this._applications.filter(a=>a.creator!==name);for(const key of Object.keys(this._positions))if(key.startsWith(name+':'))delete this._positions[key];for(const [key,value] of Object.entries({favorites:this._favorites,'listen-history':this._listenHistory,posts:this._posts,drafts:this._drafts,'creator-applications':this._applications,'playback-positions':this._positions,'review-draft':read('review-draft',null)?.creator===name?null:read('review-draft',null)}))write(key,value);this.logout();this.setData({deleteConfirm:false});this.toast('当前本机身份及关联内容已删除');},
 programKey(){const ch=catalog.channels[this.data.channelIndex];return ch.id+':'+ch.episode;},
 progressKey(key){return (this.data.user?.name||'guest')+':'+key;},
 savePlayback(){if(!this._loadedProgramKey||this._pendingPosition!==null||!this._audio)return;const source=this._programSources.get(this._loadedProgramKey);if(!source)return;const current=Number(this._audio.currentTime);if(!Number.isFinite(current))return;this._positions[this.progressKey(this._loadedProgramKey)]={position:this._ended?0:Math.max(0,current),fingerprint:source.fingerprint};this._positions=Object.fromEntries(Object.entries(this._positions).slice(-200));write('playback-positions',this._positions);},
 detachAudio(){this._loadedProgramKey=null;this._pendingPosition=null;this._ended=false;this._localPath='';if(this._audio)this._audio.stop();this.setData({playing:false,localName:'',progress:0,timeLabel:'0:00',durationLabel:'待上传',playbackFeedback:''});},
 applyPendingPosition(){if(this._pendingPosition===null||!this._audio.duration)return;const duration=Number(this._audio.duration),position=this._pendingPosition>=duration?0:Math.max(0,this._pendingPosition);this._pendingPosition=null;this._audio.seek(position);this.setData({progress:position/duration*100,timeLabel:time(position),durationLabel:time(duration)});},
 startCurrentProgram(){if(!['radio','community','book'].includes(this.data.page))return;if(this.channelLocked()){this._audio.pause();return;}if(this.checkSleep()||this.data.sleepExpired){this.setData({playbackFeedback:'定时已结束，点击播放可继续。'});return;}if(!this.availability().open){this.setData({playbackFeedback:'休息中，22:00后可继续收听。'});return;}if(!this._localPath){this.setData({playbackFeedback:''});return;}if(this._ended){this._audio.seek(0);this._ended=false;}this._audio.play();},
 activateProgram(autoPlay=true){if(this.channelLocked()){this.savePlayback();this.detachAudio();return;}const key=this.programKey(),source=this._programSources.get(key);if(this._loadedProgramKey!==key){this.savePlayback();this.detachAudio();if(source){const saved=this._positions[this.progressKey(key)],position=saved?.fingerprint===source.fingerprint&&Number.isFinite(Number(saved.position))?Math.max(0,Number(saved.position)):0;this._loadedProgramKey=key;this._localPath=source.path;this._pendingPosition=position;this._audio.startTime=position;this._audio.src=source.path;this.setData({localName:source.name,timeLabel:time(position)});}}if(autoPlay)this.startCurrentProgram();},
 stopAudio(){this.savePlayback();const key=this._loadedProgramKey;this.detachAudio();if(key){this._programSources.delete(key);delete this._positions[this.progressKey(key)];write('playback-positions',this._positions);}},
 play(){if(this.channelLocked()){this.loginForChannel();return;}if(this.data.sleepExpired)this.setData({sleepExpired:false});if(!this.availability().open){this.toast('黑石休息中，今晚22:00再见');return;}if(this.data.playing){this.savePlayback();this._audio.pause();}else{this.activateProgram(false);this.startCurrentProgram();}},

 closeSeekControls(){clearTimeout(this._seekTimer);this.setData({seekOpen:false,seekDragging:false});},
 scheduleSeekClose(delay=6000){clearTimeout(this._seekTimer);if(this.data.seekOpen&&!this.data.seekDragging)this._seekTimer=setTimeout(()=>this.closeSeekControls(),delay);},
 toggleSeekControls(){if(this.data.seekOpen){this.closeSeekControls();return;}this.setData({seekOpen:true});this.scheduleSeekClose();},
 seekStart(){clearTimeout(this._seekTimer);this.setData({seekDragging:true});},
 seekEnd(){this.setData({seekDragging:false});this.scheduleSeekClose(2500);},
 seekChanging(e){const value=Number(e.detail.value),duration=Number(this._audio.duration);if(!this._localPath||!this.availability().open||!Number.isFinite(duration)||duration<=0||!Number.isFinite(value))return;clearTimeout(this._seekTimer);this.setData({seekDragging:true,progress:Math.max(0,Math.min(100,value)),timeLabel:time(duration*Math.max(0,Math.min(100,value))/100)});},
 seek(e){this.setData({seekDragging:false});const value=Number(e.detail.value),duration=Number(this._audio.duration);if(this._localPath&&this.availability().open&&Number.isFinite(duration)&&duration>0&&Number.isFinite(value)){const progress=Math.max(0,Math.min(100,value)),position=duration*progress/100;this._audio.seek(position);this.setData({progress,timeLabel:time(position)});this.savePlayback();}this.scheduleSeekClose(2500);},
 seekCancel(){this.setData({seekDragging:false,progress:this._audio.duration?this._audio.currentTime/this._audio.duration*100:0,timeLabel:time(this._audio.currentTime)});this.scheduleSeekClose(2500);},
 shareTimelineHelp(){wx.showModal({title:'分享到朋友圈',content:'请从右上角菜单选择“分享到朋友圈”。可用性以微信环境与正式发布配置为准。此处未代你发布任何内容。',showCancel:false});},
 onShareAppMessage(){const c=catalog.channels[this.data.channelIndex];return {title:"幸好还有音乐，一起听十分钟，晚点再睡吧",path:'/pages/index/index?channel='+c.id};},
 onShareTimeline(){const c=catalog.channels[this.data.channelIndex];return {title:"幸好还有音乐，一起听十分钟，晚点再睡吧",query:'channel='+c.id};}
});
