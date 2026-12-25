import { randomUUID, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CHANNELS, BOARDS, moderatorBoards, owners, publicAssignments, json, readState, permissionsFor } from './content.js';
import { eraseCommunityData } from './listener-auth.mjs';
import { assertAccountAllowed } from './community-schema.mjs';
import { welcomeSender } from './welcome-letters.mjs';
import { inboxReviewActions } from './episode-reviews.mjs';
import { mp3DurationSeconds } from './mp3-duration.mjs';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const clean = (value, max, required = false) => {
  if (typeof value !== 'string' || value.trim().length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) fail('内容格式或长度不符合要求。');
  value = value.trim(); if (required && !value) fail('请填写完整内容。'); return value;
};
export const normalizeTerm = value => value.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '');
const eventAt = value => value ? Date.parse(value.when + ':00+08:00') : 0;
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const pageOf = url => { const value = Number(url.searchParams.get('page') || 0); if (!Number.isInteger(value) || value < 0 || value > 10000) fail('页码无效。'); return value; };
const nativeClient = request => ['android', 'ios'].includes(request.headers.get('X-Blackstone-Client'));
const channelNames = { blackstone:'黑石精选', jazz:'爵士', hiphop:'电子嘻哈', retro:'复古流行', instrumental:'纯音乐' };
const columnAuthors = {"collection":"黑胶管理员","news":"黑石快讯","originals":"原创放映室","events":"现场手记","listening":"夜班听众"};
const namedColumn = key => typeof key==='string' && key.length<=20 && /^pen:[\p{L}\p{N}·]{1,16}$/u.test(key);
const columnByline = id => typeof id==='string' && id.startsWith('column:') && namedColumn(id.slice(7)) ? id.slice(11) : legacyColumnByline(id);
const legacyColumnByline = id => typeof id === 'string' && id.startsWith('column:') && Object.hasOwn(columnAuthors,id.slice(7)) ? columnAuthors[id.slice(7)] : '';
// Published before the editor could attach an episode. Keep the original author ID and URL.
const firstPlaylist = '84b9b315-d4c2-40ba-a46e-0c65bd2f0bbe';
const firstEpisode = '1d8702b1-0d13-41a2-a99a-8ed53b6230e8';
// A namespaced episode UUID fits the existing VARCHAR(36), separate from member accounts.
const playlistKey = id => 'column:pl:' + Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url');
function playlistOf(row) {
  if (row.kind !== 'post') return '';
  if (row.id === firstPlaylist && row.author_id === 'column:listening') return playlistKey(firstEpisode);
  return /^column:pl:[A-Za-z0-9_-]{22}$/.test(row.author_id) ? row.author_id : '';
}
const maxApplicationAudio = 100 * 1024 * 1024;
const maxApplicationBody = maxApplicationAudio + 1024 * 1024;
const feedBoards = ['collection','listening','originals','events'];
const maxImageBytes = 2 * 1024 * 1024;
const maxEncodedImage = Math.ceil(maxImageBytes / 3) * 4 + 24;
async function readBody(request) {
  const route = new URL(request.url).pathname;
  const maxBody = ['/api/community','/api/admin/community'].includes(route) ? 6 * maxEncodedImage + 65536 : 1100000;
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '') || request.headers.has('Content-Encoding')) fail('请使用 JSON 请求。', 415);
  const reader = request.body?.getReader(); if (!reader) fail('请求内容为空。');
  const chunks = []; let size = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > maxBody) { await reader.cancel(); fail('内容过大。', 413); } chunks.push(value); } }
  finally { reader.releaseLock(); }
  let value; try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('请求格式错误。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('请求格式错误。'); return value;
}
async function readBytes(request, max) {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > max) fail('申请音频超过 100MB 限制。',413);
  const reader=request.body?.getReader();if(!reader)fail('请上传 MP3 试播音频。');
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();fail('申请音频超过 100MB 限制。',413);}chunks.push(value);}}
  finally{reader.releaseLock();}
  return Buffer.concat(chunks);
}
function imagesOf(value = []) {
  if (!Array.isArray(value) || value.length > 6) fail('每篇最多六张图片。');
  return value.map(src => {
    if (typeof src !== 'string' || src.length > maxEncodedImage) fail('每张图片不能超过 2MB。');
    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src); if (!match) fail('图片格式无效。');
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > maxImageBytes) fail('每张图片不能超过 2MB。');
    const valid = match[1] === 'jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : match[1] === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid || bytes.toString('base64') !== match[2]) fail('图片内容无效。'); return src;
  });
}
function eventOf(value, board) {
  if (board !== 'events') return null;
  const when = clean(value?.when, 16, true), venue = clean(value?.venue, 120, true), lineup = clean(value?.lineup, 200, true), ticket = clean(value?.ticket || '', 1000);
  const time = Date.parse(when + ':00+08:00');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when) || !Number.isFinite(time) || new Date(time + 8*3600000).toISOString().slice(0,16) !== when) fail('演出时间无效。');
  if (ticket) { let url; try { url = new URL(ticket); } catch { fail('购票链接无效。'); } if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('购票链接无效。'); }
  return { when, venue, lineup, ticket };
}

const stationSender = 'station:blackstone';
const stationProfile = Object.freeze({id: stationSender, name: '黑石电台'});
function stationIdentity(row) {
  const official = (row.sender === stationSender && row.recipient === 'all') || row.sender === welcomeSender;
  return official ? {senderProfile: stationProfile} : {};
}

export function createCommunity({db, env, origin, auth, listeners}) {
  const limits = new Map();
  function rate(key) {
    const now = Date.now(); for (const [id, item] of limits) if (item.until < now) limits.delete(id);
    let item = limits.get(key); if (!item) { if (limits.size >= 10000) fail('请求过多，请稍后再试。',429); item = {n:0,until:now+60000}; limits.set(key,item); }
    if (++item.n > 120) fail('请求过多，请稍后再试。',429);
  }
  function source(request, admin = false) {
    const from = request.headers.get('Origin'), native = !admin && nativeClient(request);
    if (native) { if (from && ![origin,'capacitor://localhost','https://localhost'].includes(from)) fail('请求来源验证失败。',403); }
    else if (![null,'same-origin'].includes(request.headers.get('Sec-Fetch-Site')) || request.headers.get(admin?'X-Blackstone-Admin':'X-Blackstone-Listener') !== '1' || from && from !== origin || request.method !== 'GET' && from !== origin) fail('请求来源验证失败。',403);
  }
  const adminOnly = actor => { if (actor.role !== 'administrator') fail('此项操作仅限管理员。',403); };
  function scopes(actor) { if (actor.role === 'administrator') return BOARDS; if (moderatorBoards(actor).length) return moderatorBoards(actor); fail('没有社区管理权限。',403); }
  function inScope(actor, board) { if (!scopes(actor).includes(board)) fail('不能管理未分配的板块。',403); }
  const content = id => db.prepare('SELECT * FROM community_content WHERE id=?').get(id);
  const revision = (row, input) => { if (!row) fail('记录不存在。',404); if (input.revision !== Number(row.revision)) fail('内容已变更，请刷新后再操作。',409); };
  async function audit(actor, action, target, board='', detail='') { await db.prepare('INSERT INTO moderation_audit VALUES (?,?,?,?,?,?,?)').run(randomUUID(),Date.now(),actor.email,action,target,board,detail); }
  async function screening(text) {
    const normalized = normalizeTerm(text), rules = await db.prepare('SELECT * FROM community_words WHERE enabled=1').all(); let pending = false;
    for (const rule of rules) if (normalized.includes(rule.normalized)) { if (rule.action === 'reject') fail('内容包含限制词，请修改后重试。'); pending = true; }
    return pending ? 'pending' : 'published';
  }
  async function moderators() {
    const {data} = await readState(env);
    return (await publicAssignments(data,env)).boardManagers;
  }
  const selection = `SELECT c.*, a.display_name, (SELECT COUNT(*) FROM community_likes l WHERE l.post_id=c.id) AS likes, (SELECT COUNT(*) FROM community_content r WHERE r.parent_id=c.id AND r.kind='reply' AND r.status='published') AS reply_count FROM community_content c LEFT JOIN listener_accounts a ON a.id=c.author_id`;
  // A top-level episode note has a namespaced parent. Replies still point to post UUIDs.
  const episodeOf = row => row.kind==='post' && row.parent_id.startsWith('episode:') ? row.parent_id.slice(8) : null;
  async function episodeParent(board, number) {
    if (!CHANNELS.includes(board) || typeof number!=='string' || !/^\d{3,6}$/.test(number)) fail('无效的节目期号。');
    const {data}=await readState(env);
    const legacy=board==='blackstone' && number==='001' && !data.episodes.some(row=>row.draft.channel===board && (row.wasPublished||row.published)) && await env.RADIO_AUDIO.head('blackstone/001.mp3');
    if (!legacy && !data.episodes.some(({published})=>published?.channel===board && published.number===number)) fail('节目尚未发布或已下架。',404);
    return 'episode:'+number;
  }
  async function withPlaylistHosts(rows) {
    if (!rows.some(playlistOf)) return rows;
    const {data} = await readState(env);
    const hosts = new Map();
    for (const {id,published} of data.episodes) {
      if (uuid(id) && CHANNELS.includes(published?.channel) && typeof published.host === 'string' && published.host.trim()) {
        hosts.set(playlistKey(id),published.host.trim());
      }
    }
    return rows.map(row => {
      const key = playlistOf(row);
      if (!key) return row;
      const fallback = row.id === firstPlaylist ? '暗地' : '节目歌单';
      return {...row,playlistHost:hosts.get(key) || fallback};
    });
  }
  function serialize(row, liked=false) {
    return {id:row.id,kind:row.kind,parentId:row.parent_id,channel:row.board,episode:episodeOf(row),title:row.title,text:row.body,author:row.author_id,authorName:row.playlistHost || columnByline(row.author_id) || row.display_name || '已注销听众',date:new Date(Number(row.created_at)).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}),images:JSON.parse(row.images),event:JSON.parse(row.event_data),createdAt:Number(row.created_at),pinnedAt:Number(row.pinned_at),likes:Number(row.likes||0),liked,replyCount:Number(row.reply_count||0),replies:[],revision:Number(row.revision),status:row.status,reason:row.reason,tags:Number(row.is_original)?['original']:[]};
  }
  async function serializePost(row, account, detail=false) {
    const liked = account && await db.prepare('SELECT post_id FROM community_likes WHERE post_id=? AND account_id=?').get(row.id,account.id);
    const value = serialize(row,!!liked);
    if (detail) { const replies = await db.prepare("SELECT c.*,a.display_name FROM community_content c LEFT JOIN listener_accounts a ON a.id=c.author_id WHERE c.parent_id=? AND c.kind='reply' AND c.status='published' ORDER BY c.created_at DESC,c.id DESC LIMIT 200").all(row.id); value.replies = replies.reverse().map(r=>serialize(r)); }
    return value;
  }
  async function publicGet(request, url) {
    // Public reading remains available without an account. Personal state is
    // derived only from a validated session, never a submitted account ID.
    let account; try { account = await listeners.authenticate(request); } catch(error) { if (![401,403].includes(error.status)) throw error; }
    if (url.pathname === '/api/community/post') {
      const row = await db.prepare(selection+" WHERE c.id=? AND c.kind='post' AND c.status='published'").get(url.searchParams.get('id') || '');
      if (!row) fail('帖子不存在或已下架。',404);
      if (episodeOf(row)) await episodeParent(row.board,episodeOf(row));
      return json({post:await serializePost((await withPlaylistHosts([row]))[0],account,true)});
    }
    if (url.pathname === '/api/community/search') {
      const query=clean(url.searchParams.get('q')||'',100,true),page=pageOf(url);
      const boards=feedBoards;
      const placeholders=boards.map(()=>'?').join(',');
      const rows=await db.prepare(selection+` WHERE c.kind='post' AND c.status='published' AND c.board IN (${placeholders}) AND (instr(lower(c.title),lower(?))>0 OR instr(lower(c.body),lower(?))>0 OR instr(lower(c.event_data),lower(?))>0) ORDER BY c.created_at DESC,c.id DESC LIMIT 21 OFFSET ${page*20}`).all(...boards,query,query,query);
      return json({posts:await Promise.all((await withPlaylistHosts(rows.slice(0,20))).map(row=>serializePost(row,account))),hasMore:rows.length>20,page});
    }
    const board = url.searchParams.get('board') || 'collection', mine = url.searchParams.get('mine') === '1', page = pageOf(url);
    const aggregate = board === 'all' && !mine && !url.searchParams.has('episode');
    if (!aggregate && !BOARDS.includes(board)) fail('板块不存在。',404);
    if (mine && !account) fail('请先登录。',401);
    const sort = url.searchParams.get('sort') || 'latest'; if (!['hot','featured','latest','past','upcoming'].includes(sort)) fail('排序无效。');
    let where = mine ? "c.author_id=? AND c.status<>'deleted'" : "c.kind='post' AND c.status='published' AND c.board=?";
    const params=aggregate ? [...feedBoards] : [mine?account.id:board];
    if (aggregate) where = "c.kind='post' AND c.status='published' AND c.board IN (" + feedBoards.map(()=>'?').join(',') + ')';
    const scoped = !mine && url.searchParams.has('episode');
    if (!mine && (scoped || CHANNELS.includes(board))) {
      where+=' AND c.parent_id=?';
      params.push(scoped ? await episodeParent(board,url.searchParams.get('episode')) : '');
    }
    if(!mine&&board==='events'){where+=' AND c.event_at'+(sort==='past'?'<':'>=')+'?';params.push(Date.now());}
    const order=!mine&&board==='events'?'c.event_at '+(sort==='past'?'DESC':'ASC')+',':!mine&&(sort==='hot'||sort==='featured')?'c.pinned_at DESC,':'';
    const rows = await db.prepare(selection+' WHERE '+where+` ORDER BY ${order}c.created_at DESC,c.id DESC LIMIT 21 OFFSET ${page*20}`).all(...params);
    return json({posts:await Promise.all((await withPlaylistHosts(rows.slice(0,20))).map(row=>serializePost(row,account))),hasMore:rows.length>20,page,moderators:await moderators()});
  }
  async function userWrite(request, input) {
    const user = await listeners.authenticate(request); await assertAccountAllowed(db,user.id,true);
    const action = input.action, now = Date.now();
    if (['post','reply'].includes(action)) {
      const recent = await db.prepare('SELECT COUNT(*) AS n FROM community_content WHERE author_id=? AND created_at>?').get(user.id,now-60000); if (recent.n >= 6) fail('发布太频繁，请稍后再试。',429);
      const parent = action === 'reply' ? await content(input.parentId) : null;
      if (action === 'reply' && (!parent || parent.kind !== 'post' || parent.status !== 'published' || parent.board === 'events')) fail('无法回复这篇帖子。',404);
      const board = parent?.board || input.board; if (!BOARDS.includes(board) || action === 'post' && board === 'events') fail('该板块由编辑发布。',403);
      const episode = action==='post' && input.episode!==undefined ? await episodeParent(board,input.episode) : '';
      const title = episode ? '第'+input.episode+'期留言' : action === 'post' ? clean(input.title,60,true) : '', body = clean(input.text,episode?500:action==='post'?3000:300,true), images = action==='post'?imagesOf(input.images):[];
      if(action==='post'&&!episode&&board!=='events'&&!images.length)fail('社区帖子至少需要一张图片。');
      if(input.original!==undefined&&typeof input.original!=='boolean')fail('原创标签格式无效。');
      if(input.original===true&&(action!=='post'||board!=='originals'))fail('请在原创发布板块确认原创标签。');
      const status = await screening(title+'\n'+body), id = randomUUID();
      await db.prepare('INSERT INTO community_content VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,action==='post'?'post':'reply',parent?.id||episode,board,user.id,title,body,JSON.stringify(images),'null',0,input.original===true?1:0,status,'',0,now,now,1);
      return json({ok:true,id,status},201);
    }
    const row = await content(input.id); if (!row || row.status !== 'published' && row.author_id !== user.id) fail('帖子不存在。',404);
    if (action === 'edit') {
      if (row.author_id !== user.id || row.status === 'deleted' || row.board === 'events') fail('只能编辑自己的内容。',403);
      if (row.kind === 'reply') fail('回复发布后只能删除，不能编辑。',403);
      revision(row,input);
      const episode = episodeOf(row);
      if (episode) await episodeParent(row.board,episode);
      const title = episode ? row.title : clean(input.title,60,true);
      const body = clean(input.text,episode?500:3000,true);
      const screened = await screening(title+'\n'+body);
      const status = row.status === 'hidden' ? 'hidden' : row.status === 'pending' ? 'pending' : screened;
      await db.prepare('UPDATE community_content SET title=?,body=?,status=?,updated_at=?,revision=revision+1 WHERE id=?').run(title,body,status,now,row.id);
      await audit({email:'listener:'+user.id},'author-edit',row.id,row.board);
      return json({ok:true,status,revision:Number(row.revision)+1});
    }
    if (action === 'delete') {
      if (row.author_id !== user.id || row.status === 'deleted') fail('只能删除自己的内容。',403); revision(row,input);
      await db.prepare("UPDATE community_content SET status='deleted',updated_at=?,revision=revision+1 WHERE id=?").run(now,row.id);
      await audit({email:'listener:'+user.id},'author-delete',row.id,row.board); return json({ok:true});
    }
    if (row.status !== 'published') fail('帖子不存在。',404);
    if (row.kind === 'reply') { const parent = await content(row.parent_id); if (!parent || parent.status !== 'published') fail('帖子不存在。',404); }
    if (action === 'like') {
      if (row.kind !== 'post' || typeof input.liked !== 'boolean') fail('操作无效。');
      if (input.liked) { if (!await db.prepare('SELECT post_id FROM community_likes WHERE post_id=? AND account_id=?').get(row.id,user.id)) await db.prepare('INSERT INTO community_likes VALUES (?,?)').run(row.id,user.id); }
      else await db.prepare('DELETE FROM community_likes WHERE post_id=? AND account_id=?').run(row.id,user.id);
      return json({ok:true,liked:input.liked});
    }
    if (action === 'report') {
      const reason = clean(input.reason,500,true);
      if (!await db.prepare('SELECT id FROM community_reports WHERE content_id=? AND account_id=?').get(row.id,user.id)) {
        const n = await db.prepare('SELECT COUNT(*) AS n FROM community_reports WHERE account_id=? AND created_at>?').get(user.id,now-300000); if (n.n >= 10) fail('举报太频繁，请稍后再试。',429);
        await db.prepare('INSERT INTO community_reports VALUES (?,?,?,?,?,?)').run(randomUUID(),row.id,user.id,reason,'open',now);
      }
      return json({ok:true});
    }
    fail('操作不存在。');
  }
  async function inbox(request, url) {
    const user = await listeners.authenticate(request);
    if (request.method === 'POST') {
      const input = await readBody(request);
      if(input.action==='host-application')return await submitHostApplication(user,input);
      if (!uuid(input.id)) fail('消息无效。');
      const row = await db.prepare('SELECT message_id FROM message_receipts WHERE message_id=? AND account_id=?').get(input.id,user.id); if (!row) fail('消息不存在。',404);
      await db.prepare('UPDATE message_receipts SET read_at=? WHERE message_id=? AND account_id=? AND read_at=0').run(Date.now(),input.id,user.id); return json({ok:true});
    }
    if (request.method !== 'GET') fail('请求方法无效。',405);
    const page = pageOf(url), id = url.searchParams.get('id');
    const unread = await db.prepare('SELECT COUNT(*) AS n FROM message_receipts WHERE account_id=? AND read_at=0').get(user.id);
    const rows = await db.prepare('SELECT m.id,m.sender,m.recipient,m.title,m.body,m.created_at,r.read_at FROM station_messages m JOIN message_receipts r ON r.message_id=m.id WHERE r.account_id=?'+(id?' AND m.id=?':'')+` ORDER BY m.created_at DESC,m.id DESC LIMIT 31 OFFSET ${id?0:page*30}`).all(user.id,...(id?[id]:[]));
    if (id && !rows.length) fail('消息不存在。',404);
    const reviews = await inboxReviewActions(env, user.id);
    return json({messages:rows.slice(0,30).map(r=>({id:r.id,...stationIdentity(r),title:r.title,body:r.body,createdAt:Number(r.created_at),read:!!r.read_at,...(reviews.has(r.id)?{episodeReview:reviews.get(r.id)}:{}),...(user.id===env.EPISODE_REVIEWER_LISTENER_ID&&r.title.startsWith('主持人申请｜')?{hostApplicationAudio:applicationAudioUrl(r.id)}:{})})),unreadCount:Number(unread.n),hasMore:rows.length>30,page});
  }
  function applicationAudioUrl(id){
    const expires=Date.now()+15*60*1000,reviewer=env.EPISODE_REVIEWER_LISTENER_ID;
    const token=createHmac('sha256',env.RADIO_SESSION_SECRET).update(`${id}\n${reviewer}\n${expires}`).digest('hex');
    return `/api/inbox/host-application-audio?id=${encodeURIComponent(id)}&expires=${expires}&token=${token}`;
  }
  async function submitHostApplication(user,input){
    const reviewer=env.EPISODE_REVIEWER_LISTENER_ID;
    if(!reviewer||!await env.listenerForAdministration?.(reviewer))fail('暗地的站内信账号暂不可用，请稍后再试。',503);
    const {data}=await readState(env),access=(data.users||[]).find(row=>row.listenerId===user.id&&row.email===user.email&&row.status==='active');
    if(access&&permissionsFor(access).includes('episodes'))fail('当前账号已获主持权限，可直接发布电台。',409);
    const previous=await db.prepare("SELECT id FROM station_messages WHERE sender=? AND recipient=? AND title LIKE '主持人申请｜%' AND created_at>? ORDER BY created_at DESC LIMIT 1").get(user.email,reviewer,Date.now()-90*86400000);
    if(previous)fail('主持人申请已送达暗地，确认后个人中心会开放发布电台。',409);
    const contentType=input.contentType||'';
    let channelValue=input.channel,conceptValue=input.concept,audio;
    if(contentType.startsWith('multipart/form-data')){
      const form=await input.formData();
      channelValue=form.get('channel');conceptValue=form.get('concept');
      const file=form.get('audio');if(!file||typeof file.arrayBuffer!=='function')fail('请上传 MP3 试播音频。');
      if(file.size>maxApplicationAudio)fail('申请音频不能超过 100MB。',413);
      audio=Buffer.from(await file.arrayBuffer());
    }else fail('音频上传格式无效。',415);
    if(!CHANNELS.includes(channelValue)||channelValue==='blackstone')fail('请选择可申请的频道。');
    const description=clean(conceptValue,200,true);
    if(audio.length>maxApplicationAudio)fail('申请音频不能超过 100MB。',413);
    const duration=mp3DurationSeconds(audio);
    if(!duration)fail('音频无法读取，请上传有效的 MP3 文件。',415);
    if(duration<600||duration>1800)fail('试播音频时长需为 10 至 30 分钟。');
    const id=randomUUID(),key=`uploads/${id}.mp3`,now=Date.now(),title=`主持人申请｜${channelNames[channelValue]}`;
    const body=`申请频道：${channelNames[channelValue]}\n节目方向：${description}\n试播音频：${Math.round(duration)} 秒，已附在本条站内信中。`;
    const object=await env.RADIO_AUDIO.put(key,audio,{httpMetadata:{contentType:'audio/mpeg'},customMetadata:{kind:'application-audio',uploadedBy:user.email,listenerId:user.id,uploadedAt:new Date(now).toISOString()}});
    try{
      await db.transaction(async()=>{
        const count=await db.prepare('SELECT COUNT(*) AS n FROM station_messages WHERE sender=? AND created_at>?').get(user.email,now-3600000);if(count.n>=30)fail('发送过于频繁，请稍后再试。',429);
        const hash=createHash('sha256').update(JSON.stringify([user.email,reviewer,title,body,id])).digest('hex');
        await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(id,user.email,reviewer,title,body,now,1,hash);
        await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run(id,reviewer,0);
        await audit({email:user.email},'host-application',id,'',JSON.stringify({recipient:reviewer,channel:channelValue,durationSeconds:Math.round(duration)}));
      });
    }catch(error){await env.RADIO_AUDIO.delete(key);throw error;}
    return json({ok:true,id,applicationPending:true},201);
  }
  async function hostApplicationAudio(request,url){
    if(request.method!=='GET'&&request.method!=='HEAD')fail('请求方法无效。',405);
    const id=url.searchParams.get('id'),expires=Number(url.searchParams.get('expires')),token=url.searchParams.get('token')||'',reviewer=env.EPISODE_REVIEWER_LISTENER_ID;
    if(!uuid(id)||!Number.isSafeInteger(expires)||expires<Date.now()||expires>Date.now()+16*60*1000||!/^[0-9a-f]{64}$/.test(token)||!reviewer)fail('音频链接已失效，请刷新站内信。',403);
    const expected=createHmac('sha256',env.RADIO_SESSION_SECRET).update(`${id}\n${reviewer}\n${expires}`).digest();
    if(!timingSafeEqual(expected,Buffer.from(token,'hex')))fail('音频链接无效。',403);
    const message=await db.prepare("SELECT id FROM station_messages WHERE id=? AND recipient=? AND title LIKE '主持人申请｜%'").get(id,reviewer);if(!message)fail('音频不存在。',404);
    const key=`uploads/${id}.mp3`,metadata=await env.RADIO_AUDIO.head(key);if(!metadata||metadata.customMetadata?.kind!=='application-audio')fail('音频不存在。',404);
    const range=request.headers.get('Range'),size=metadata.size;let options={},status=200,headers={'Content-Length':String(size)};
    if(range){const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match)fail('音频范围无效。',416);const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2])),end=match[2]&&match[1]?Number(match[2]):size-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=size)fail('音频范围无效。',416);options.range={offset:start,length:end-start+1};status=206;headers={'Content-Length':String(end-start+1),'Content-Range':`bytes ${start}-${end}/${size}`};}
    const object=request.method==='HEAD'?null:await env.RADIO_AUDIO.get(key,options);
    return new Response(request.method==='HEAD'?null:object?.body,{status,headers:{'Cache-Control':'private, no-store','Content-Type':'audio/mpeg','Content-Disposition':'inline','Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff',...headers}});
  }
  async function adminGet(actor,url) {
    const entity = url.searchParams.get('entity') || 'content', page = pageOf(url), offset = page*30, query = clean(url.searchParams.get('q')||'',100);
    if (entity === 'content' || entity === 'reports' || entity === 'audit') {
      const boards = scopes(actor), board = url.searchParams.get('board'); if(board&&!BOARDS.includes(board))fail('板块不存在。',404);if(board&&entity!=='content')inScope(actor,board);
      const allowed = board ? [board] : entity==='content'?BOARDS:boards, marks = allowed.map(()=>'?').join(','), params = [...allowed];
      let sql;
      if (entity === 'content') {
        const status = url.searchParams.get('status') || 'all'; if (!['all','published','hidden','pending','deleted'].includes(status)) fail('状态无效。');
        sql = selection+` WHERE c.board IN (${marks})`;
        if(actor.role!=='administrator'){sql+=` AND ((c.status='published' AND (c.kind='post' OR EXISTS (SELECT 1 FROM community_content parent WHERE parent.id=c.parent_id AND parent.status='published'))) OR c.board IN (${boards.map(()=>'?').join(',')}))`;params.push(...boards);}
        if (status !== 'all') { sql+=' AND c.status=?';params.push(status); }
        if (query) { sql+=' AND (c.id=? OR c.title LIKE ? OR c.body LIKE ?)';params.push(query,'%'+query+'%','%'+query+'%'); }
        sql+=` ORDER BY c.created_at DESC,c.id DESC LIMIT 31 OFFSET ${offset}`;
        const rows = await db.prepare(sql).all(...params); return json({items:(await withPlaylistHosts(rows.slice(0,30))).map(row=>({...serialize(row),kind:row.kind,parentId:row.parent_id,canManage:boards.includes(row.board)})),hasMore:rows.length>30,page});
      }
      if (entity === 'reports') sql=`SELECT r.id,r.content_id,r.reason,r.status,r.created_at,c.board,c.title,c.body FROM community_reports r JOIN community_content c ON c.id=r.content_id WHERE c.board IN (${marks}) ORDER BY r.created_at DESC,r.id DESC LIMIT 31 OFFSET ${offset}`;
      else sql=`SELECT * FROM moderation_audit WHERE board IN (${marks})${actor.role==='administrator'?" OR board=''":''} ORDER BY at DESC,id DESC LIMIT 31 OFFSET ${offset}`;
      const rows = await db.prepare(sql).all(...params);return json({items:rows.slice(0,30),hasMore:rows.length>30,page});
    }
    if (entity === 'messages') {
      const limited = actor.role !== 'administrator';
      if (limited && !permissionsFor(actor).includes('station_broadcast')) fail('没有群发权限。',403);
      // Automated private letters should not crowd the sent-message history.
      const filter = limited ? " WHERE sender=? AND recipient='all'" : ' WHERE sender<>?';
      const rows = await db.prepare('SELECT id,sender,recipient,title,body,created_at,recipient_count FROM station_messages'+filter+' ORDER BY created_at DESC,id DESC LIMIT 31 OFFSET '+offset).all(limited ? stationSender : welcomeSender);
      const items = rows.slice(0,30).map(row => {
        const {sender, ...message} = row;
        return {...message, ...stationIdentity(row)};
      });
      return json({items,hasMore:rows.length>30,page});
    }
    adminOnly(actor);
    if (entity === 'listeners') {
      const rows = await db.prepare('SELECT a.id,a.email,a.display_name,a.bio,a.created_at,e.verified_at,r.banned_until,r.muted_until,r.reason,r.revision FROM listener_accounts a LEFT JOIN listener_email_status e ON e.account_id=a.id LEFT JOIN listener_restrictions r ON r.account_id=a.id WHERE a.email LIKE ? OR a.display_name LIKE ? ORDER BY a.created_at DESC,a.id DESC LIMIT 31 OFFSET '+offset).all('%'+query+'%','%'+query+'%');
      const {data,etag} = await readState(env);
      const total = await db.prepare('SELECT COUNT(*) AS n FROM listener_accounts').get();
      return json({items:rows.slice(0,30).map(r=>{const staff=(data.users||[]).find(user=>user.email===r.email);return {...r,revision:Number(r.revision||0),accessOwner:(env.ADMIN_EMAILS||'').split(',').some(email=>email.trim().toLowerCase()===r.email),access:staff?{id:staff.id,email:staff.email,role:staff.role,status:staff.status,displayName:staff.displayName,boards:moderatorBoards(staff),channels:staff.channels||[],listenerId:staff.listenerId,notes:staff.notes}:null};}),accessRevision:etag,total:Number(total.n),hasMore:rows.length>30,page});
    }
    if (entity === 'words') return json({items:await db.prepare('SELECT * FROM community_words ORDER BY term ASC LIMIT 1000').all(),hasMore:false,page:0});

    fail('管理项目不存在。',404);
  }
  async function adminWrite(actor,input) {
    const now = Date.now(), {entity, action} = input;
    if (entity === 'content') {
      if (action === 'create-column') {
        adminOnly(actor);
        const {id,board,byline} = input;
        if (!uuid(id) || input.confirmed !== true) fail('请先预览并确认发布。');
        if (typeof board !== 'string' || !Object.hasOwn(columnAuthors,board)) fail('请选择有效的社区板块。');
        if (typeof byline !== 'string') fail('请从署名菜单选择作者。');
        let author, display;
        if (byline === 'playlist') {
          if (board !== 'listening' || !uuid(input.episodeId)) fail('请为歌单选择已发布节目。');
          const {data}=await readState(env);
          const episode=data.episodes.find(row=>row.id===input.episodeId)?.published;
          if (!episode || !CHANNELS.includes(episode.channel) || typeof episode.host !== 'string' || !episode.host.trim() || episode.host.trim() !== input.expectedHost) fail('节目已下架或主持人已变更，请重新选择节目。',409);
          display=episode.host.trim();
          author=playlistKey(input.episodeId);
        } else {
          if (!Object.hasOwn(columnAuthors,byline) && !namedColumn(byline)) fail('专栏署名无效，请从署名菜单重新选择作者。');
          if (input.episodeId != null) fail('普通专栏不能关联节目，请重新选择署名。');
          author='column:'+byline;
          display=columnByline(author);
        }
        const title = clean(input.title,60,true), body = clean(input.text,3000,true);
        if (!body.endsWith('电台老友｜黑石电台原创专栏')) fail('请保留专栏署名说明。');
        const images = imagesOf(input.images), event = eventOf(input.event,board);
        if (images.length && input.imageRights !== true) fail('请确认有权使用这些配图。');
        if(input.original && board !== 'originals') fail('仅原创发布板块可标记原创。');
        const original = input.original === true ? 1 : 0;
        const prior = await content(id);
        if (prior) {
          if (prior.author_id !== author || prior.board !== board || prior.title !== title || prior.body !== body || prior.images !== JSON.stringify(images) || prior.event_data !== JSON.stringify(event) || Number(prior.is_original) !== original || !['published','pending'].includes(prior.status)) fail('该稿件已有发布记录，请在后台核对。',409);
          return json({ok:true,id,status:prior.status});
        }
        const status = await screening([namedColumn(byline) ? display : '',title,body,event?.venue,event?.lineup,event?.ticket].join('\n'));
        await db.prepare('INSERT INTO community_content VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'post','',board,author,title,body,JSON.stringify(images),JSON.stringify(event),eventAt(event),original,status,'',0,now,now,1);
        await audit(actor,action,id,board,display+' / '+title);
        return json({ok:true,id,status},201);
      }
      if (action === 'create-event') {
        inScope(actor,'events'); const title=clean(input.title,60,true),body=clean(input.text,3000,true),event=eventOf(input.event,'events'),id=randomUUID();
        await db.prepare('INSERT INTO community_content VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,'post','','events','',title,body,JSON.stringify(imagesOf(input.images)),JSON.stringify(event),eventAt(event),0,'published','',0,now,now,1);
        await audit(actor,action,id,'events',title);return json({ok:true,id},201);
      }
      const row=await content(input.id); if (!row) fail('内容不存在。',404);inScope(actor,row.board);revision(row,input);
      if (['hide','approve','delete'].includes(action)) {
        const reason=clean(input.reason||'',500,action!=='approve');
        await db.prepare('UPDATE community_content SET status=?,reason=?,updated_at=?,revision=revision+1 WHERE id=?').run({hide:'hidden',approve:'published',delete:'deleted'}[action],reason,now,row.id);
      } else if (action === 'pin') {
        if (row.kind!=='post' || row.status!=='published' || typeof input.pinned!=='boolean') fail('仅已发布的主帖可以置顶。');
        const count=await db.prepare("SELECT COUNT(*) AS n FROM community_content WHERE board=? AND status='published' AND pinned_at>0 AND id<>?").get(row.board,row.id);if(input.pinned && count.n>=3)fail('每个板块最多置顶三篇。');
        await db.prepare('UPDATE community_content SET pinned_at=?,updated_at=?,revision=revision+1 WHERE id=?').run(input.pinned?now:0,now,row.id);
      } else if (action === 'edit') {
        const title=row.kind==='post'?clean(input.title,60,true):'', body=clean(input.text,row.kind==='post'?3000:300,true),event=eventOf(input.event,row.board);
        await db.prepare('UPDATE community_content SET title=?,body=?,event_data=?,event_at=?,updated_at=?,revision=revision+1 WHERE id=?').run(title,body,JSON.stringify(event),eventAt(event),now,row.id);
      } else if (action === 'move') {
        if (episodeOf(row)) fail('节目留言不能移动到其他板块。');
        if (row.kind!=='post' || !BOARDS.includes(input.board) || row.board===input.board)fail('请选择其他目标板块。');inScope(actor,input.board);
        const event=eventOf(input.event || JSON.parse(row.event_data),input.board);
        await db.prepare('UPDATE community_content SET board=?,event_data=?,event_at=?,pinned_at=0,updated_at=?,revision=revision+1 WHERE id=?').run(input.board,JSON.stringify(event),eventAt(event),now,row.id);
        await db.prepare('UPDATE community_content SET board=?,updated_at=?,revision=revision+1 WHERE parent_id=?').run(input.board,now,row.id);
        await audit(actor,'move-in',row.id,input.board,'来源：'+row.board);
      } else fail('操作无效。');
      await audit(actor,action,row.id,row.board,clean(input.reason||'',500));return json({ok:true});
    }
    if(entity==='reports') {
      const row=await db.prepare('SELECT r.*,c.board FROM community_reports r JOIN community_content c ON c.id=r.content_id WHERE r.id=?').get(input.id);if(!row)fail('举报不存在。',404);inScope(actor,row.board);
      if(action!=='resolve')fail('操作无效。');await db.prepare("UPDATE community_reports SET status='resolved' WHERE id=?").run(row.id);await audit(actor,'resolve-report',row.id,row.board);return json({ok:true});
    }
    if (entity === 'messages' && permissionsFor(actor).includes('station_broadcast')) {
      if (input.recipient !== 'all') fail('此账号仅可向全部已注册听众发送官方站内信。',403);
    } else adminOnly(actor);
    if (entity==='listeners') {
      const user=await db.prepare('SELECT id,email,avatar FROM listener_accounts WHERE id=?').get(input.id);if(!user)fail('用户不存在。',404);
      if (action === 'delete-account') {
        const {data,etag}=await readState(env), staff=(data.users||[]).find(row=>row.email===user.email);
        if (owners(env).includes(user.email) || user.email===actor.email || staff && ['administrator','editor','store_manager'].includes(staff.role)) fail('请先由站点所有者处理此账号的后台权限，不能直接删除。',403);
        if (input.confirmEmail!==user.email) fail('请输入完整邮箱确认删除。');
        const reason=clean(input.reason,500,true);
        if ((input.accessRevision||null)!==etag) fail('权限已变更，请刷新会员列表后重试。',409);
        if (staff) {
          data.users=data.users.filter(row=>row!==staff);
          data.audit=[...(data.audit||[]),{at:new Date(now).toISOString(),actor:actor.email,action:'delete-member-access',kind:'users',id:staff.id,title:user.email}].slice(-200);
          const stored=await env.RADIO_AUDIO.put('cms/state.json',JSON.stringify(data),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
          if (!stored) fail('权限已变更，请刷新会员列表后重试。',409);
        }
        await eraseCommunityData(db,user.id);
        for (const table of ['listener_sessions','listener_email_tokens','listener_email_codes','listener_email_status']) await db.prepare('DELETE FROM '+table+' WHERE account_id=?').run(user.id);
        for (const table of ['sessions','invitations','credentials']) await db.prepare('DELETE FROM '+table+' WHERE email=?').run(user.email);
        const purgeAvatar=/^[A-Za-z0-9_-]{16}$/.test(user.avatar) ? await env.RADIO_AUDIO.detachAvatar?.(user.avatar) : null;
        await db.prepare('DELETE FROM listener_accounts WHERE id=?').run(user.id);
        await audit(actor,'delete-account',user.id,'',reason);
        const response=json({ok:true});response.afterCommit=purgeAvatar;return response;
      }
      if (action && action!=='restrict') fail('操作无效。');
      if (owners(env).includes(user.email) || user.email===actor.email) fail('不能限制站点所有者或当前管理员账号。',403);
      const old=await db.prepare('SELECT * FROM listener_restrictions WHERE account_id=?').get(user.id);if(Number(old?.revision||0)!==input.revision)fail('用户状态已变更，请刷新。',409);
      const until=value=>{if(!Number.isSafeInteger(value)||value< -1 || value>0 && (value<=now||value>now+10*365*86400000))fail('限制期限无效。');return value;};
      const banned=until(input.bannedUntil),muted=until(input.mutedUntil),reason=clean(input.reason||'',500,banned!==0||muted!==0);
      await db.prepare('INSERT OR REPLACE INTO listener_restrictions VALUES (?,?,?,?,?,?)').run(user.id,banned,muted,reason,now,Number(old?.revision||0)+1);
      if(banned!==0) {
        await db.prepare('DELETE FROM listener_sessions WHERE account_id=?').run(user.id);
        for (const table of ['sessions','invitations']) await db.prepare('DELETE FROM '+table+' WHERE email=?').run(user.email);
      }
      await audit(actor,'restrict-user',user.id,'',JSON.stringify({bannedUntil:banned,mutedUntil:muted,reason}));return json({ok:true});
    }
    if(entity==='words') {
      if(action!=='save')fail('操作无效。');const term=clean(input.term,100,true),normalized=normalizeTerm(term);if(!normalized||!['reject','review'].includes(input.mode)||typeof input.enabled!=='boolean')fail('限制词规则无效。');
      const old=input.id?await db.prepare('SELECT * FROM community_words WHERE id=?').get(input.id):null;if(input.id)revision(old,input);
      const duplicate=await db.prepare('SELECT id FROM community_words WHERE normalized=?').get(normalized);if(duplicate&&duplicate.id!==old?.id)fail('限制词已经存在。',409);
      const count=await db.prepare('SELECT COUNT(*) AS n FROM community_words').get();if(!old&&count.n>=1000)fail('最多设置1000条规则。');
      const id=old?.id||randomUUID();await db.prepare('INSERT OR REPLACE INTO community_words VALUES (?,?,?,?,?,?)').run(id,term,normalized,input.mode,input.enabled?1:0,Number(old?.revision||0)+1);await audit(actor,'word-rule',id,'',term);return json({ok:true});
    }
    if(entity==='messages') {
      if(!uuid(input.id))fail('消息请求编号无效。');
      const title=clean(input.title,120,true),body=clean(input.text,5000,true),recipient=input.recipient==='all'?'all':clean(input.recipient,36,true);
      if (input.sender !== undefined || input.senderProfile !== undefined) fail('发信身份由系统指定。');
      const sender = recipient === 'all' ? stationSender : actor.email;
      const hash=createHash('sha256').update(JSON.stringify([actor.email,recipient,title,body])).digest('hex');
      const old=await db.prepare('SELECT * FROM station_messages WHERE id=?').get(input.id);if(old){if(old.request_hash!==hash)fail('请求编号已用于另一条消息。',409);return json({ok:true,id:old.id,recipientCount:Number(old.recipient_count),duplicate:true});}
      if(recipient!=='all'&&!await db.prepare('SELECT id FROM listener_accounts WHERE id=?').get(recipient))fail('收件人不存在。',404);
      const n=await db.prepare('SELECT COUNT(*) AS n FROM station_messages WHERE sender=? AND created_at>?').get(sender,now-3600000);if(n.n>=30)fail('发送过于频繁。',429);
      await db.prepare('INSERT INTO station_messages VALUES (?,?,?,?,?,?,?,?)').run(input.id,sender,recipient,title,body,now,0,hash);
      if(recipient==='all')await db.prepare('INSERT INTO message_receipts(message_id,account_id,read_at) SELECT ?,id,0 FROM listener_accounts').run(input.id);
      else await db.prepare('INSERT INTO message_receipts VALUES (?,?,?)').run(input.id,recipient,0);
      const count=await db.prepare('SELECT COUNT(*) AS n FROM message_receipts WHERE message_id=?').get(input.id);
      await db.prepare('UPDATE station_messages SET recipient_count=? WHERE id=?').run(count.n,input.id);await audit(actor,'send-message',input.id,'',JSON.stringify({recipient,count:Number(count.n),title,...stationIdentity({sender,recipient})}));return json({ok:true,id:input.id,recipientCount:Number(count.n)},201);
    }
    fail('操作不存在。');
  }
  async function handle(request,ip='unknown') {
    const url=new URL(request.url),path=url.pathname,admin=path==='/api/admin/community';
    if(path==='/api/inbox/host-application-audio'){
      try{rate(ip);return await hostApplicationAudio(request,url);}catch(error){return json({error:error.status?error.message:'音频暂不可用，请稍后重试。'},error.status||503);}
    }
    if (!admin && !['/api/community','/api/community/post','/api/community/search','/api/inbox'].includes(path)) return null;
    try {
      rate(ip);
      if (admin) {
        source(request,true);const actor=await auth.authenticate(request);
        if(request.method==='GET')return await adminGet(actor,url);
        if(request.method!=='POST')fail('请求方法无效。',405);
        const input=await readBody(request);
        const result=await db.transaction(async()=>adminWrite(await auth.authenticate(request),input));
        result.afterCommit?.();return result;
      }
      if(path==='/api/inbox'){
        source(request);
        if(request.method==='POST'&&request.headers.get('Content-Type')?.startsWith('multipart/form-data')){
          const user=await listeners.authenticate(request),raw=await readBytes(request,maxApplicationBody),formRequest=new Request(request.url,{method:'POST',headers:{'Content-Type':request.headers.get('Content-Type')},body:raw});
          return await submitHostApplication(user,{action:'host-application',contentType:'multipart/form-data',formData:()=>formRequest.formData()});
        }
        return await inbox(request,url);
      }
      if(request.method==='GET')return await publicGet(request,url);
      if(request.method!=='POST'||path!=='/api/community')fail('请求方法无效。',405);
      source(request);const input=await readBody(request);
      return await db.transaction(()=>userWrite(request,input));
    }catch(error){return json({error:error.status?error.message:'社区服务暂时不可用，请稍后重试。'},error.status||503);}
  }
  return {handle};
}
