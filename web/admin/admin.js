(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const names = {blackstone:'黑石精选',jazz:'爵士',hiphop:'电子嘻哈',retro:'复古流行',instrumental:'纯音乐'};
  const roles = {administrator:'管理员',editor:'节目编辑',store_manager:'商店管理',moderator:'版块管理员',channel_host:'频道主持',creator:'创作者',listener:'听众'};
  roles.episode_manager='电台节目管理员';
  let session, data = {episodes:[],products:[],users:[],audit:[],revision:null}, view = 'overview', editing = null, busy = false;
  let uploads = {}, uploading = 0, search = '', communityAdmin;
  const boards = {...names,collection:'唱片收藏分享',news:'黑石新闻',originals:'原创发布',events:'演出信息',listening:'听歌交流'};
  const viewPermission = value => ({moderators:'users',reports:'community',moderation:'community'})[value] || value;
  const money = p => new Intl.NumberFormat('zh-CN',{style:'currency',currency:p.currency}).format(p.price/100);
  const date = v => new Date(v).toLocaleString('zh-CN',{hour12:false});
  const can = kind => session?.permissions.includes(kind);
  const canOpen = view => can(viewPermission(view)) || (view === 'messages' && can('station_broadcast'));
  const notice = message => { $('#notice').textContent = message; };
  async function api(path, options={}) {
    const response = await fetch('/api/admin/'+path,{credentials:'same-origin',cache:'no-store',...options,headers:{'X-Blackstone-Admin':'1',...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
    const value = await response.json().catch(()=>({error:'管理服务尚未启动。请使用后台测试服务或正式后台地址。'}));
    if (!response.ok) throw new Error(value.error || '请求失败，请重试。');
    return value;
  }
  const heading = (label,title,button='') => `<div class="page-heading"><div><p class="side-label">${label}</p><h1>${title}</h1></div>${button}</div>`;
  const stat = (title,value,note) => `<article class="stat-card"><small>${title}</small><strong>${value}</strong><small>${note}</small></article>`;
  function render() {
    document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);b.hidden=!['overview','security'].includes(b.dataset.view)&&!canOpen(b.dataset.view);});
    if (communityAdmin?.owns(view)) { communityAdmin.render(view); return; }
    const published = data.episodes.filter(r=>r.published).length, products = data.products.filter(r=>r.published).length;
    if (view==='overview') {
      $('#workspace').innerHTML = heading('YOUR WORKSPACE / 欢迎回来','把这一期，准备好。')+`<p class="muted">管理声音、文字和黑石商店。每次发布，都留有记录。</p><div class="stat-grid">${stat('已发布节目',published,`草稿 ${data.episodes.filter(r=>!r.published).length} 期`)}${stat('上架商品',products,'实体商品 · 数字内容')}${stat('后台人员',can('users')?data.users.length:'—','注册听众在独立列表集中管理')}</div><div class="overview-grid"><article class="studio-card"><p class="side-label">ON AIR / 下一期</p><div class="number-stamp">${String(data.episodes.length+1).padStart(3,'0')}</div><h2>从一段声音开始。</h2><p>上传整期 MP3，写好中英文介绍，选择你们自己的封面。节目封面为发布必填项。</p>${can('episodes')?'<button class="btn btn-primary" data-new="episodes">＋ 新建电台节目</button>':''}</article><article class="studio-card"><p class="side-label">STORE / 黑石商店</p><h2>好东西，慢慢来。</h2><p>唱片、书籍与周边，也可以是数字内容。发布商品前，确认价格、交付说明和结账入口。</p>${can('products')?'<button class="btn" data-new="products">＋ 添加商品</button>':''}<p class="warning">收款及订单由配置的支付服务处理。此处不会生成模拟订单。</p></article></div>`;
    } else if (['episodes','products','users','moderators'].includes(view)) {
      const kind=view==='moderators'?'users':view, title=view==='moderators'?'频道与版块授权':{episodes:'电台节目',products:'黑石商店',users:'后台人员'}[kind];
      const rows = data[kind].filter(r=>(view!=='moderators'||['moderator','channel_host'].includes(r.role))&&(r.draft?.title||r.email||'').toLowerCase().includes(search.toLowerCase()));
      const userNote=kind==='users'?`<div class="studio-card"><h2>权限在服务端验证</h2><p>站点所有者：${esc((session.owners||[]).join('、')||'由部署设置指定')}。管理员、节目编辑、商店管理员和获分配板块的版主可按权限进入后台；停用后下一次请求立即被拒绝。</p><p class="warning">此处管理后台工作人员；注册听众请到“会员管理”列表。版主必须选择一个或多个板块，仅能管理获授权板块的文章、回复及举报。</p></div><br>`:'';
      const rssCount=data.episodes.filter(r=>r.published?.rssEnabled).length;
      const rssNote=kind==='episodes'?`<p class="muted">播客 RSS · ${rssCount} 期 · <a href="/rss.xml" target="_blank" rel="noopener">${esc(location.origin)}/rss.xml</a>${rssCount?'':' · 暂无可认领的单集'}</p>`:'';
      $('#workspace').innerHTML=heading('CONTENT / '+kind.toUpperCase(),title,`<button class="btn btn-primary" data-new="${kind}">＋ ${kind==='users'?'添加用户资料':'新建'}</button>`)+userNote+rssNote+`<input class="form-control admin-search" id="search" placeholder="搜索${kind==='users'?'邮箱':'标题'}" value="${esc(search)}" aria-label="搜索内容"><div class="content-list">${rows.length?rows.map(r=>{
        if(kind==='users')return `<article class="content-row"><div><span class="status-pill ${r.status==='suspended'?'draft':''}">${r.status==='active'?'启用':'已停用'}</span><h3>${esc(r.displayName||r.email)}</h3><small>${esc(r.email)} · ${esc(roles[r.role])}${['moderator','channel_host'].includes(r.role)?' · '+esc([...(r.channels||[]).map(id=>names[id]+'主持'),...(r.boards||[]).map(id=>boards[id]+'管理')].join('、')||'未分配范围'):''}</small><p class="muted">${esc(r.notes||'')}</p></div><div class="row-actions"><button class="btn" data-edit="${r.id}">编辑权限</button>${session.authMode==='password'&&r.status==='active'&&['administrator','editor','store_manager','moderator','channel_host'].includes(r.role)?`<button class="btn" data-invite="${r.id}">密码设置链接</button>`:''}</div></article>`;
        const d=r.draft, changed=r.published&&Object.keys(d).some(k=>d[k]!==r.published[k]);
        const sent=!!r.submission?.reviewerId;
        return `<article class="content-row"><div><span class="status-pill ${r.published?'':'draft'}">${sent?'等待暗地确认':r.submission?'待发站内信':r.published?(changed?'已发布 · 有未发布修改':'已发布'):'草稿 / 未上架'}</span><h3>${esc(d.title)}</h3><small>${kind==='episodes'?esc(names[d.channel])+' · 第'+esc(d.number)+'期'+(r.published?.rssEnabled?' · RSS 分发中':' · 未分发到 RSS'):(d.type==='physical'?'实体商品':'数字内容')+' · '+esc(money(d))+(d.availability==='soldout'?' · 售罄':'')} · ${esc(date(r.updatedAt))}</small></div><div class="row-actions"><button class="btn" data-edit="${r.id}">编辑</button>${session.role==='channel_host'?`<button class="btn btn-primary" data-submit="${r.id}" ${sent?'disabled':''}>${sent?'已发给暗地':'站内信送审'}</button><a class="btn" href="/#messages">查看站内信</a>`:r.submission?'<span class="muted">由暗地在站内信确认</span>':`<button class="btn btn-primary" data-publish="${r.id}">${changed?'发布修改':'发布'}</button>`}${r.published&&session.role!=='channel_host'?`<button class="btn" data-unpublish="${r.id}">下架</button>`:''}</div></article>`;
      }).join(''):`<div class="empty">${search?'没有匹配的结果。':'这里还没有内容。添加第一条，开始整理。'}</div>`}</div>`;
      if(kind==='episodes'&&session.canDeleteEpisodes)for(const row of $('#workspace').querySelectorAll('.content-row')){
        const id=row.querySelector('[data-edit]')?.dataset.edit;
        if(id)row.querySelector('.row-actions').insertAdjacentHTML('beforeend',`<button class="btn btn-outline-danger" data-delete-episode="${esc(id)}">删除节目</button>`);
      }
    } else if(view==='audit') {
      $('#workspace').innerHTML=heading('AUDIT / 可追溯','操作记录')+`<p class="muted">最近 200 次修改。完整内容快照保存在私有存储，便于核查和恢复。</p><div class="studio-card">${data.audit.length?[...data.audit].reverse().map(r=>`<div class="audit-row"><time>${esc(date(r.at))}</time><div>${esc(r.actor)} · ${esc({save:'保存',publish:'发布',unpublish:'下架'}[r.action]||r.action)}<br>${esc(r.title)}</div></div>`).join(''):'<p class="empty">尚无操作记录。</p>'}</div>`;
    } else {
      $('#workspace').innerHTML=heading('SECURITY / 状态','安全与上线')+`<div class="studio-card"><h2>${session.local?'当前为本机测试':'管理员身份已验证'}</h2><ul class="security-list"><li>当前角色：${esc(roles[session.role])} · ${esc(session.email)}</li><li>管理路径：/admin/；${session.memberSession?'沿用已授权会员登录。':'独立管理登录。'}</li><li>${session.memberSession?'沿用会员账号；每次操作核对有效会话和管理授权。':session.authMode==='password'?'邮箱与独立密码登录；HTTPS、安全会话、失败限流。当前未启用双重验证。':'线上必须配置 Cloudflare Access，建议使用带双重验证的身份提供商。'}</li><li>API 验证身份、角色及请求来源，未配置时拒绝访问。</li><li>音频存放在私有存储；MP3 ≤ 90MB，封面 ≤ 6MB。</li><li>草稿与已发布内容分离，禁止多人静默覆盖。</li><li>允许的结账域名：${esc((session.checkoutHosts||[]).join('、'))}。</li><li>数字商品的文件交付和退款需要由商户服务配置；这里不公开上传数字商品原件。</li><li>正式听众注册已接入；社区内容、封禁与站内信保存在服务器。订单同步尚未接入。</li></ul>${session.authMode==='password'&&!session.memberSession?'<p><a class="btn" href="/admin/login#password">修改我的密码</a></p>':''}<a class="btn" href="/admin/vendor/TABLER-LICENSE.txt" target="_blank" rel="noopener">开源组件许可 ↗</a></div>`;
    }
  }
  function field(label,name,value='',type='text',extra='') {return `<label class="field">${label}<input class="form-control" name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;}
  function area(label,name,value='',max=3000){return `<label class="field">${label}<textarea class="form-control" name="${name}" maxlength="${max}">${esc(value)}</textarea></label>`;}
  function select(label,name,values,current){return `<label class="field">${label}<select class="form-select" name="${name}">${Object.entries(values).filter(([v])=>name!=='role'||v!=='episode_manager').map(([v,t])=>`<option value="${v}" ${v===current?'selected':''}>${esc(t)}</option>`).join('')}</select></label>`;}
  function suggestEpisodeNumber(){
    if(editing?.kind!=='episodes'||editing.id)return;
    const form=$('#content-form'),used=new Set(data.episodes.filter(row=>row.draft.channel===form.elements.channel.value).map(row=>Number(row.draft.number)));
    let number=1;while(used.has(number))number++;
    form.elements.number.value=String(number).padStart(3,'0');
  }
  function zone(kind,label,key){return `<div class="upload-zone"><label>${label}<input class="form-control" type="file" data-upload="${kind}" accept="${kind==='audio'?'.mp3,audio/mpeg':'.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'}"></label>${kind==='image'?`<p class="cover-guide">${editing?.kind==='episodes'?'节目封面：1:1 正方形，建议 1400 × 1400 像素（至少 800 × 800）。':'商品图片建议使用正方形。'}支持 JPG / PNG / WebP，单张不超过 6MB。非方形图片在方形预览中会居中裁切；标题与人物请留在中央。</p>`:''}<progress class="upload-progress" data-progress="${kind}" value="0" max="100" hidden></progress><div class="asset-status" data-status="${kind}">${key?'已有文件，可重新上传替换。':kind==='image'?editing?.kind==='episodes'?'节目封面为发布必填项，请上传图片。':'商品图片可留空，使用商品编号。':'请上传整期 MP3（不超过 90MB）。'}</div>${key&&kind==='image'?`<img class="preview-cover" src="/api/admin/asset/${esc(key.split('/')[1])}" alt="现有封面"><button class="btn" type="button" id="remove-cover">移除封面</button>`:''}</div>`;}
  function edit(kind,id) {
    editing={kind,id};const record=id?data[kind].find(r=>r.id===id):null,d=(kind==='users'?record:record?.draft)||{};
    uploads={audio:d.audioKey||'',image:d.coverKey||''};
    $('#editor-title').textContent=(id?'编辑':'新建')+({episodes:'电台节目',products:'商品',users:'用户资料'}[kind]);
    if(kind==='users'){
      if(!id&&view==='moderators')d.role='moderator';
      $('#fields').innerHTML=`<p class="muted">${session.authMode==='password'?'保存后点击该用户的“密码设置链接”，由本人设置独立密码。链接仅有效 24 小时且只能使用一次，不会自动发送邮件。':'邮箱需同时通过 Cloudflare Access 访问策略。保存名册不会发送邀请，也不会创建密码。'}</p><div class="field-grid">${field('邮箱','email',d.email,'email',`required maxlength="254" ${id?'readonly':''}`)}${field('显示名称','displayName',d.displayName,'text','maxlength="80"')}${select('角色','role',roles,d.role||'listener')}${select('状态','status',{active:'启用',suspended:'停用'},d.status||'active')}</div><fieldset id="moderator-boards" ${['moderator','channel_host'].includes(d.role)?'':'hidden'}><legend>论坛管理板块（版块管理员至少选择一个，频道主持可选）</legend><div class="board-choices">${Object.entries(boards).map(([id,name])=>`<label><input type="checkbox" name="boards" value="${id}" ${(d.boards||[]).includes(id)?'checked':''}> ${esc(name)}</label>`).join('')}</div></fieldset><fieldset id="host-channels" ${d.role==='channel_host'?'':'hidden' }><legend>主持频道（至少选择一个）</legend><div class="board-choices">${Object.entries(names).map(([id,name])=>`<label><input type="checkbox" name="channels" value="${id}" ${(d.channels||[]).includes(id)?'checked':''}> ${esc(name)}</label>`).join('')}</div></fieldset>${area('备注（仅后台可见）','notes',d.notes,500)}<p class="muted">管理员：全部管理权限；节目编辑：只管理节目；商店管理：只管理商品；版主：只管理所选板块的文章、回复和举报；听众、创作者：没有本后台访问权限。</p>`;
    } else {
      $('#fields').innerHTML=`<div class="field-grid">${field('中文标题','title',d.title,'text','required maxlength="120"')}${field('英文标题','titleEn',d.titleEn,'text','maxlength="160"')}${kind==='episodes'?select('频道','channel',session.role==='channel_host'?Object.fromEntries((session.channels||[]).map(id=>[id,names[id]])):names,d.channel||(session.channels||[])[0]||'blackstone')+field('期号','number',d.number||'001','text',`required pattern="[0-9]{3,6}" ${id?'readonly':''}`)+field('主持人（中文）','host',d.host,'text','maxlength="100"')+field('主持人（英文）','hostEn',d.hostEn,'text','maxlength="100"'):select('商品类型','type',{physical:'实体商品',digital:'数字内容'},d.type||'physical')+select('在售状态','availability',{available:'可售',soldout:'售罄'},d.availability||'available')+field('价格','price',((d.price||0)/100).toFixed(2),'number','required min="0" max="1000000" step="0.01"')+select('币种','currency',{USD:'USD · 美元',EUR:'EUR · 欧元',GBP:'GBP · 英镑',CNY:'CNY · 人民币',HKD:'HKD · 港币'},d.currency||'USD')}</div>${area('中文介绍','description',d.description)}${area('英文介绍','descriptionEn',d.descriptionEn,4000)}${kind==='products'?field('结账链接（选填，未填写时不开通购买）','checkoutUrl',d.checkoutUrl,'url','maxlength="1500" placeholder="https://buy.stripe.com/…"')+area('配送 / 数字内容交付说明','fulfillment',d.fulfillment,1000)+area('英文交付说明','fulfillmentEn',d.fulfillmentEn,1500):zone('audio','节目音频',d.audioKey)}${zone('image',kind==='episodes'?'自有节目封面（发布必填）':'商品图片',d.coverKey)}<label class="rights-check"><input type="checkbox" name="rightsConfirmed" ${d.rightsConfirmed?'checked':''}>我确认有权发布以上文字、图片、音频或商品内容。</label>`;
      if(id&&kind==='episodes')$('#content-form [name=channel]').disabled=true;
    }
    if(kind==='episodes') $('#fields').insertAdjacentHTML('beforeend',`<label class="rights-check"><input type="checkbox" name="rssEnabled" ${d.rssEnabled?'checked':''}>同步到公开 RSS，允许站外收听和下载。我确认有权对外分发本期内容。</label>`);
    suggestEpisodeNumber();$('#form-error').textContent='';$('#save-button').textContent=kind==='users'?'保存权限':'保存草稿';$('#editor').showModal();
  }
  function setBusy(value){busy=value;$('#save-button').disabled=value||uploading>0;$('#close-editor').disabled=value||uploading>0;}
  async function confirmAction(id,action){
    const record=data[view].find(r=>r.id===id);if(!record)return;
    const deleting=action==='delete';
    $('#confirm-title').textContent=action==='publish'?'发布到前台？':'从前台下架？';$('#confirm-text').textContent=`${record.draft.title}。${action==='publish'?'听众将看到当前保存的版本。':'听众将无法访问该内容，后台草稿保留。'}`;
    $('#delete-confirmation').hidden=!deleting;$('#delete-title').value='';$('#confirm-go').disabled=deleting;
    $('#delete-title').oninput=()=>{$('#confirm-go').disabled=$('#delete-title').value!==record.draft.title;};
    if(deleting){$('#confirm-title').textContent='删除这期节目？';$('#confirm-text').textContent=`请输入完整标题「${record.draft.title}」。删除后前台、后台列表及 RSS 均移除，旧送审链接失效，期号释放。音频与私有历史备份保留，需维护人员恢复。`;}
    if(view==='episodes') {
      if(action==='publish' && record.draft.rssEnabled) $('#confirm-text').textContent+=' 本期将同步到公开 RSS，任何人都能下载整期音频。';
      else if(record.published?.rssEnabled) $('#confirm-text').textContent+=' 本期将从 RSS 移除，已下载的副本无法收回。';
    }
    const canNotify=view==='episodes' && action==='publish' && !record.wasPublished && !record.published && can('messages') && !session.local;
    $('#episode-notice').hidden=!canNotify;
    $('#notify-listeners').checked=false;
    $('#confirm-dialog').showModal();
    const accepted=await new Promise(resolve=>{ $('#confirm-go').onclick=()=>{ $('#confirm-dialog').close();resolve(true);};$('#confirm-cancel').onclick=()=>{$('#confirm-dialog').close();resolve(false);};$('#confirm-dialog').oncancel=()=>resolve(false); });
    if(!accepted)return;setBusy(true);
    const notifyListeners=canNotify && $('#notify-listeners').checked;
    try {data=await api('content',{method:'POST',body:JSON.stringify({kind:view,id,action,revision:data.revision,notifyListeners,...(deleting?{confirmTitle:$('#delete-title').value}:{})})});render();notice(deleting?'节目已删除，期号已释放。':notifyListeners?'节目已发布，站内信已发送。':action==='publish'?'已发布。前台刷新后可见。':'已下架。');}catch(e){notice(e.message);}finally{setBusy(false);}
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('button');if(!button||busy)return;
    if(button.dataset.view){view=button.dataset.view;search='';render();}
    if(button.dataset.new)edit(button.dataset.new,null);
    if(button.dataset.edit)edit(view==='moderators'?'users':view,button.dataset.edit);
    if(button.dataset.invite)inviteUser(button.dataset.invite);
    if(button.dataset.submit)submitEpisode(button.dataset.submit);
    if(button.dataset.publish)confirmAction(button.dataset.publish,'publish');
    if(button.dataset.unpublish)confirmAction(button.dataset.unpublish,'unpublish');
    if(button.dataset.deleteEpisode)confirmAction(button.dataset.deleteEpisode,'delete');
    if(button.id==='close-editor'&&!uploading)$('#editor').close();
    if(button.id==='remove-cover'){uploads.image='';button.previousElementSibling?.remove();button.remove();}
  });
  $('#editor').addEventListener('cancel',e=>{if(busy||uploading)e.preventDefault();});
  document.addEventListener('input',e=>{if(e.target.id==='search'){const start=e.target.selectionStart;search=e.target.value;render();$('#search').focus();$('#search').setSelectionRange(start,start);}});
  document.addEventListener('change',e=>{
    if(e.target.name==='channel')suggestEpisodeNumber();
    if(e.target.name==='role'){ $('#moderator-boards').hidden=!['moderator','channel_host'].includes(e.target.value);$('#host-channels').hidden=e.target.value!=='channel_host'; }
    const kind=e.target.dataset.upload;if(!kind)return;const file=e.target.files[0];if(!file)return;
    const max=kind==='audio'?90:6, status=$(`[data-status="${kind}"]`), progress=$(`[data-progress="${kind}"]`);
    if(!file.size||file.size>max*1024*1024){status.textContent=`请选择不超过 ${max}MB 的非空文件。`;return;}
    uploading++;setBusy(false);e.target.disabled=true;progress.hidden=false;progress.value=0;status.textContent='正在上传…';
    const xhr=new XMLHttpRequest();xhr.open('POST','/api/admin/upload?kind='+kind);xhr.setRequestHeader('X-Blackstone-Admin','1');xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.timeout=15*60*1000;
    xhr.upload.onprogress=event=>{if(event.lengthComputable){progress.value=event.loaded/event.total*100;status.textContent=`正在上传 ${Math.round(progress.value)}%`;}};
    xhr.onload=()=>{let result;try{result=JSON.parse(xhr.responseText);}catch{result={error:'上传服务未连接。'};}if(xhr.status===201&&result.key){uploads[kind]=result.key;status.textContent=`已上传：${file.name}（${(file.size/1024/1024).toFixed(1)}MB）`;}else status.textContent=result.error||'上传失败，请重试。';};
    xhr.onerror=()=>status.textContent='网络中断，未保存新文件。请重试。';xhr.ontimeout=()=>status.textContent='上传超时，请重试。';xhr.onloadend=()=>{uploading--;e.target.disabled=false;setBusy(false);};xhr.send(file);
  });
  $('#content-form').addEventListener('submit',async e=>{
    e.preventDefault();if(busy||uploading)return;setBusy(true);$('#form-error').textContent='';
    const form=e.currentTarget,values=Object.fromEntries(new FormData(form));
    if(editing.kind==='users'){values.boards=['moderator','channel_host'].includes(values.role)?new FormData(form).getAll('boards'):[];values.channels=values.role==='channel_host'?new FormData(form).getAll('channels'):[];}
    if(editing.kind!=='users'){values.coverKey=uploads.image;values.rightsConfirmed=!!form.elements.rightsConfirmed.checked;if(editing.kind==='episodes'){values.channel=form.elements.channel.value;values.audioKey=uploads.audio;values.rssEnabled=form.elements.rssEnabled.checked;}else values.price=Math.round(Number(values.price)*100);}
    try {data=await api('content',{method:'POST',body:JSON.stringify({kind:editing.kind,id:editing.id,action:'save',revision:data.revision,data:values})});view=editing.kind;search='';$('#editor').close();render();notice(view==='users'?'权限资料已保存。':session.role==='channel_host'?'草稿已保存。点击“站内信送审”，通过后会收到站内信通知。':'草稿已保存。点击“发布”才会更新前台。');}
    catch(error){$('#form-error').textContent=error.message;}finally{setBusy(false);}
  });
  async function submitEpisode(id){
    if(busy)return;setBusy(true);
    try{data=await api('content',{method:'POST',body:JSON.stringify({kind:'episodes',id,action:'submit',revision:data.revision})});render();notice('节目已送审，审核结果将通过站内信通知。');}catch(error){notice(error.message);}finally{setBusy(false);}
  }
  async function inviteUser(id){
    const user=data.users.find(row=>row.id===id);if(!user)return;
    if(!window.confirm(`为 ${user.email} 创建一次性密码设置链接？原密码在新密码设置完成后失效。请仅把链接交给本人。`))return;
    try{
      const response=await fetch('/api/auth/invite',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Blackstone-Admin':'1'},body:JSON.stringify({email:user.email})});
      const value=await response.json();if(!response.ok)throw new Error(value.error);
      let dialog=document.querySelector('#invite-dialog');
      if(!dialog){dialog=document.createElement('dialog');dialog.id='invite-dialog';document.body.append(dialog);}
      dialog.innerHTML=`<h2>密码设置链接</h2><p>${esc(user.email)} · 24 小时内有效，仅可使用一次。请私下发给本人。</p><textarea class="invite-result" readonly aria-label="一次性密码设置链接">${esc(value.url)}</textarea><p class="muted">链接持有人可以设置此账号的密码，请勿公开分享。</p><button class="btn" id="close-invite">关闭</button>`;
      dialog.querySelector('#close-invite').onclick=()=>{dialog.close();dialog.remove();};dialog.oncancel=()=>dialog.remove();dialog.showModal();
    }catch(e){notice(e.message);}
  }
  async function start(){
    try{
      session=await api('session');$('#identity').textContent=roles[session.role]+' · '+session.email;$('#local-banner').hidden=!session.local;
      const logout=document.querySelector('[data-admin-logout],a[href="/cdn-cgi/access/logout"]');
      if(logout){logout.dataset.adminLogout='1';logout.hidden=!!session.local;if(session.authMode==='password'){
        logout.href=session.memberSession?'/#account':'/admin/login';
        logout.onclick=async e=>{e.preventDefault();const response=await fetch(session.memberSession?'/api/listener/logout':'/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json',[session.memberSession?'X-Blackstone-Listener':'X-Blackstone-Admin']:'1'},body:'{}'});if(response.ok)location.replace(logout.href);else notice('退出失败，请重试。');};
      }}
      data=await api('content');communityAdmin=window.BlackstoneAdminCommunity.create({api,session,workspace:$('#workspace'),notice,esc,date,onAccessSaved:result=>{data=result;},onInvite:inviteUser});
      const params=new URLSearchParams(location.search),channel=params.get('channel');
      if(params.get('new')==='episode'&&can('episodes')){
        view='episodes';render();edit('episodes',null);
        const select=$('#content-form [name=channel]');
        if([...select.options].some(option=>option.value===channel))select.value=channel;
        suggestEpisodeNumber();
      }else {if(['episodes','messages'].includes(params.get('view'))&&canOpen(params.get('view')))view=params.get('view');render();}
    }
    catch(e){$('#identity').textContent='尚未登录';$('#workspace').innerHTML=heading('ACCESS / 管理入口','先验证管理员身份。')+`<div class="studio-card"><h2>后台未开放</h2><p>${esc(e.message)}</p><p>正式入口需要配置管理员邮箱和安全登录。请使用已启动的本机后台服务进行预览。</p><button class="btn" id="retry">重新连接</button></div>`;$('#retry').onclick=start;}
  }
  start();
})();
