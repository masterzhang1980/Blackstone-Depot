/* Shared local community model. Publishing permissions require a production server. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.BlackstoneCommunity=factory();})(typeof window!=='undefined'?window:this,function(){
 const channelIds=['blackstone','jazz','hiphop','retro','instrumental'];
 const boards=[...channelIds,'collection','news','originals','events','listening'];
 const maxImageBytes=2*1024*1024;
 function imageOK(src){
  if(typeof src!=='string'||src.length>Math.ceil(maxImageBytes/3)*4+24)return false;
  const match=/^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(src);
  if(!match||match[2].length%4)return false;
  return match[2].length/4*3-(src.endsWith('==')?2:src.endsWith('=')?1:0)<=maxImageBytes;
 }
 const ticketURL=value=>typeof value==='string'&&/^https?:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:[/?#][^\s<>"'\\]*)?$/.test(value)?value:'';
 const eventTime=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return 0;const ms=Date.parse(value+':00+08:00');if(!Number.isFinite(ms)||new Date(ms+8*3600000).toISOString().slice(0,16)!==value)return 0;return ms;};
 function normalize(items){return (Array.isArray(items)?items:[]).filter(p=>p&&typeof p.id==='string'&&typeof p.text==='string'&&boards.includes(p.channel||'blackstone')).map(p=>({...p,channel:p.channel||'blackstone',title:(typeof p.title==='string'&&p.title.trim()?p.title:p.text.split('\n')[0]).slice(0,60),author:typeof p.author==='string'?p.author:'听众',date:typeof p.date==='string'?p.date:'',tags:Array.isArray(p.tags)&&p.tags.includes('original')?['original']:[],images:(Array.isArray(p.images)?p.images:[]).filter(imageOK).slice(0,6),createdAt:Math.max(0,Number(p.createdAt)||0),pinnedAt:Math.max(0,Number(p.pinnedAt)||0),likes:Math.max(0,Math.floor(Number(p.likes)||0)),liked:!!p.liked,replies:(Array.isArray(p.replies)?p.replies:[]).filter(r=>r&&typeof r.text==='string'&&typeof r.author==='string').slice(-200).map((r,i)=>({...r,id:r.id||p.id+'-reply-'+i,kind:'reply',channel:p.channel||'blackstone',parentId:p.id})),event:p.event&&typeof p.event==='object'?{when:p.event?.when||'',venue:String(p.event?.venue||'').slice(0,120),lineup:String(p.event?.lineup||'').slice(0,200),ticket:ticketURL(p.event?.ticket||'')}:null}));}
 function list(posts,channel,sort='latest',now=Date.now()){return posts.filter(p=>p.channel===channel&&(channel!=='events'||(sort==='past'?eventTime(p.event?.when)<now:eventTime(p.event?.when)>=now))).sort((a,b)=>channel==='events'?(sort==='past'?eventTime(b.event?.when)-eventTime(a.event?.when):eventTime(a.event?.when)-eventTime(b.event?.when)):sort==='featured'?Number(!!b.pinnedAt)-Number(!!a.pinnedAt)||b.pinnedAt-a.pinnedAt||b.createdAt-a.createdAt:b.createdAt-a.createdAt);}
 function retain(posts){const counts={};return [...posts.filter(p=>p.pinnedAt),...posts.filter(p=>!p.pinnedAt)].filter(p=>(counts[p.channel]=(counts[p.channel]||0)+1)<=100);}
 function validateEvent(event){if(!eventTime(event?.when)||!event?.venue?.trim()||!event?.lineup?.trim())return '请填写有效的演出时间、场地和阵容。';if(event.ticket&&!ticketURL(event.ticket))return '购票链接须为完整的 http 或 https 地址。';return '';}
 function move(posts,id,from,to,event){const post=posts.find(p=>p.id===id&&p.channel===from);if(!post||!boards.includes(to)||to===from)return {error:'请选择其他目标版块。'};if(posts.filter(p=>p.channel===to).length>=100)return {error:'目标版块本机存储已满，请先整理帖子。'};const metadata=event||post.event;if(to==='events'){const error=validateEvent(metadata);if(error)return {error};}const pinnedAt=post.pinnedAt&&posts.filter(p=>p.channel===to&&p.pinnedAt).length<3?post.pinnedAt:0;return {posts:posts.map(p=>p===post?{...p,channel:to,pinnedAt,event:metadata||null}:p)};}
 const replyEmojis=['😊','😂','🥹','😍','😎','🤔','👍','👏','🙌','🤘','❤️','🔥','🎧','🎵','🎶','🎤','🎸','🎹','🎷','🥁','📻','💿','🌙','☕'];
 function insertReplyEmoji(text,emoji,start=text.length,end=start){
  if(!replyEmojis.includes(emoji))return null;
  start=Math.max(0,Math.min(start,text.length));end=Math.max(start,Math.min(end,text.length));
  const value=text.slice(0,start)+emoji+text.slice(end);
  return value.length<=300?{value,cursor:start+emoji.length}:null;
 }
 return {replyEmojis,insertReplyEmoji,move,boards,channelIds,maxImageBytes,imageOK,ticketURL,eventTime,normalize,list,retain,validateEvent};
});
