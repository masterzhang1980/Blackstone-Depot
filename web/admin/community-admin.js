(() => {
  "use strict";
  const boards = { blackstone: "黑石精选", jazz: "爵士", hiphop: "电子嘻哈", retro: "复古流行", instrumental: "纯音乐", collection: "唱片收藏分享", news: "黑石新闻", originals: "原创发布", events: "演出信息", listening: "听歌交流" };
  const channels = Object.fromEntries(Object.entries(boards).slice(0,5));
  const labels = { listeners: "会员管理", community: "文章与回复", reports: "举报处理", words: "敏感词限制", messages: "站内信", moderation: "社区操作记录" };
  const entities = { listeners: "listeners", community: "content", reports: "reports", words: "words", messages: "messages", moderation: "audit" };
  const states = { published: "已发布", pending: "待审核", hidden: "已下架", deleted: "已删除" };
  window.BlackstoneAdminCommunity = { create({ api, session, workspace, notice, esc, date, onAccessSaved, onInvite }) {
    let accessRevision = null;
    let current = "", page = 0, q = "", board = "", status = "all", items = [], hasMore = false, sequence = 0, busy = false, formContext = null;
    const broadcastOnly = session.permissions?.includes('station_broadcast') && !session.permissions.includes('messages');
    const allowed = session.role === "administrator" ? Object.keys(boards) : session.boards || [];
    const field = (label, name, value = "", extra = "") => `<label class="field">${label}<input class="form-control" name="${name}" value="${esc(value)}" ${extra}></label>`;
    const area = (label, name, value = "", max = 3e3) => `<label class="field">${label}<textarea class="form-control" name="${name}" maxlength="${max}" required>${esc(value)}</textarea></label>`;
    const select = (label, name, values, value) => `<label class="field">${label}<select class="form-select" name="${name}">${Object.entries(values).map(([key, text]) => `<option value="${key}" ${key === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
    const action = (name, text, id = "", extra = "") => `<button type="button" class="btn" data-community-action="${name}" data-id="${esc(id)}" ${extra}>${text}</button>`;
    const active = (until) => Number(until) === -1 || Number(until) > Date.now();
    function row(item) {
      if (current === "listeners") return `<article class="content-row"><div><h3>${esc(item.display_name)}</h3><small>${esc(item.email)} · ${item.verified_at ? "邮箱已验证" : "邮箱未验证"} · ${esc(date(item.created_at))}</small><p>${active(item.banned_until) ? '<span class="status-pill draft">已封禁</span>' : ""}${active(item.muted_until) ? '<span class="status-pill draft">已禁言</span>' : ""}${!active(item.banned_until) && !active(item.muted_until) ? '<span class="status-pill">正常</span>' : ""}</p><p class="muted">${esc(item.reason || "")}</p><p class="muted">${esc(item.accessOwner?"站点所有者":item.access?.status==="active"?[...(item.access.channels||[]).map(id=>"频道主持："+channels[id]),...(item.access.boards||[]).map(id=>"版块管理："+boards[id])].join("；")||"后台角色："+item.access.role:"普通会员")}</p></div><div class="row-actions">${item.accessOwner || item.email===session.email ? '<span class="muted">站点所有者 / 当前管理员</span>' : `${action("access", "频道 / 版块授权", item.id)}${action("restrict", "封禁 / 禁言", item.id)}${!["administrator","editor","store_manager"].includes(item.access?.role)?action("delete-account", "删除账号", item.id):""}`}${action("personal", "个人站内信", item.id)}${session.authMode==="password"&&item.access?.status==="active"?action("invite", "密码设置链接", item.id):""}</div></article>`;
      if (current === "community") return `<article class="content-row"><div><span class="status-pill ${item.status === "published" ? "" : "draft"}">${states[item.status]}</span><small>${esc(boards[item.channel])} · ${item.kind === "reply" ? "回复" : "主帖"} · ${esc(item.authorName)} · ${esc(date(item.createdAt))}</small><h3>${esc(item.title || "回复内容")}</h3><p class="moderation-body">${esc(item.text)}</p>${item.images?.length ? `<div class="moderation-images">${item.images.map((src) => `<img src="${esc(src)}" alt="文章配图" loading="lazy">`).join("")}</div>` : ""}${item.event ? `<p class="muted">${esc(item.event.when)} · ${esc(item.event.venue)} · ${esc(item.event.lineup)}</p>` : ""}${item.reason ? `<p class="warning">处理原因：${esc(item.reason)}</p>` : ""}</div><div class="row-actions">${item.canManage === false ? '<span class="muted">仅查看 · 未获此板块管理权限</span>' : `${action("edit", "编辑", item.id)}${item.canManage!==false&&item.status === "published" ? action("hide", "下架", item.id) : action("approve", "审核通过 / 恢复", item.id)}${item.canManage!==false&&item.kind === "post" ? action("move", "移动板块", item.id) + action("pin", item.pinnedAt ? "取消置顶" : "置顶", item.id) : ""}${item.status !== "deleted" ? action("delete", "删除", item.id) : ""}`}</div></article>`;
      if (current === "reports") return `<article class="content-row"><div><span class="status-pill">${item.status === "open" ? "待处理" : "已处理"}</span><h3>${esc(item.title || "回复举报")}</h3><small>${esc(boards[item.board])} · ${esc(date(item.created_at))}</small><p class="moderation-body">${esc(item.body)}</p><p class="warning">举报原因：${esc(item.reason)}</p></div><div class="row-actions">${action("find-content", "管理被举报内容", item.content_id)}${item.status === "open" ? action("resolve", "标记已处理", item.id) : ""}</div></article>`;
      if (current === "words") return `<article class="content-row"><div><h3>${esc(item.term)}</h3><small>${item.action === "reject" ? "阻止发布" : "转入待审核"} · ${item.enabled ? "启用" : "停用"}</small></div><div class="row-actions">${action("word", "编辑规则", item.id)}</div></article>`;
      if (current === "messages") return `<article class="content-row"><div><h3>${esc(item.title)}</h3><small>${item.senderProfile ? esc(item.senderProfile.name) + " · " : ""}${item.recipient === "all" ? "群发" : "个人消息"} · ${Number(item.recipient_count)} 位收件人 · ${esc(date(item.created_at))}</small><p class="moderation-body">${esc(item.body)}</p></div></article>`;
      return `<article class="content-row"><div><small>${esc(date(item.at))} · ${esc(item.actor)} · ${esc(boards[item.board] || "全站管理")}</small><h3>${esc({ hide: "下架", approve: "审核通过 / 恢复", delete: "删除", edit: "编辑", pin: "置顶调整", move: "移出板块", "move-in": "移入板块", "create-column": "发布专栏", "create-event": "发布演出", "resolve-report": "处理举报", "restrict-user": "封禁 / 禁言调整", "word-rule": "限制词调整", "send-message": "发送站内信" }[item.action] || item.action)}</h3><p class="muted">${esc(item.target)} ${esc(item.detail)}</p></div></article>`;
    }
    async function render(view, reset = true) {
      if (reset) {
        current = view;
        page = 0;
        q = "";
        board = "";
        status = "all";
      } else current = view;
      const mine = ++sequence;
      workspace.innerHTML = `<div class="page-heading"><div><p class="side-label">COMMUNITY / 管理</p><h1>${labels[view]}</h1></div>${view === "words" ? action("word", "＋ 添加限制词") : view === "messages" ? action("compose", "＋ 发送站内信") : view === "community" && allowed.includes("events") ? action("event", "＋ 发布演出") : ""}</div>${view === "community" ? '<p class="muted">处理主帖和回复；下架、审核、移动和编辑均留有记录。版主可查看全部公开内容，仅能管理获分配的板块。</p>' : view === "messages" ? '<p class="muted">群发站内信统一署名「黑石电台」，发送时已注册的听众都能收到。不会发送手机系统推送。</p>' : view === "words" ? '<p class="muted">按字面匹配，忽略大小写、全半角、空白和零宽字符；可阻止发布或转入待审核。规则用于新发帖和回复。</p>' : ""}<form id="community-filter" class="community-filters">${["listeners", "community"].includes(view) ? field("搜索", "q", q, 'maxlength="100"') : ""}${["community", "reports", "moderation"].includes(view) ? select("板块", "board", { "": view === "community" ? "全部板块" : "已授权的全部板块", ...Object.fromEntries((view==="community"?Object.keys(boards):allowed).map((id) => [id, boards[id]])) }, board) : ""}${view === "community" ? select("状态", "status", { all: "全部状态", ...states }, status) : ""}<button class="btn" type="submit">查询 / 刷新</button></form><div id="community-result" aria-live="polite"><p class="empty">正在读取…</p></div>`;
      try {
        const result = await api("community?" + new URLSearchParams({ entity: entities[view], page, q, board, status }));
        if (mine !== sequence) return;
        items = result.items;
        if (view==="listeners") accessRevision=result.accessRevision;
        hasMore = result.hasMore;
        document.querySelector("#community-result").innerHTML = (result.total !== void 0 ? `<p class="muted">共 ${result.total} 位注册听众</p>` : "") + `<div class="content-list">${items.length ? items.map(row).join("") : '<p class="empty">暂无匹配记录。</p>'}</div><div class="community-pagination">${action("prev", "上一页", "", page === 0 ? "disabled" : "")}<span>第 ${page + 1} 页</span>${action("next", "下一页", "", hasMore ? "" : "disabled")}</div>`;
      } catch (error) {
        if (mine === sequence) document.querySelector("#community-result").textContent = error.message;
      }
    }
    function eventFields(value = {}) {
      return field("演出时间（北京时间）", "when", value.when, 'type="datetime-local" required') + field("城市与场地", "venue", value.venue, 'maxlength="120" required') + field("演出阵容", "lineup", value.lineup, 'maxlength="200" required') + field("购票链接（选填）", "ticket", value.ticket, 'type="url" maxlength="1000"');
    }
    function open(type, item = {}) {
      if (busy) return;
      let dialog = document.querySelector("#community-editor");
      if (dialog) dialog.remove();
      dialog = document.createElement("dialog");
      dialog.id = "community-editor";
      document.body.append(dialog);
      formContext = { type, item, id: crypto.randomUUID() };
      let fields = "", title = "";
      if (type === "access") {
        if (item.accessOwner || item.email===session.email || ["administrator","editor","store_manager"].includes(item.access?.role)) { notice("此账号请在“后台人员”中管理，避免覆盖现有权限。"); dialog.remove(); return; }
        title="频道 / 版块授权："+item.display_name;
        const checked=(group,id)=>item.access?.status==="active"&&(item.access[group]||[]).includes(id)?"checked":"";
        fields=field("会员邮箱","email",item.email,'readonly')+
          '<fieldset><legend>频道主持（可多选）</legend><div class="board-choices">'+Object.entries(channels).map(([id,name])=>`<label><input type="checkbox" name="channels" value="${id}" ${checked("channels",id)}> ${esc(name)}</label>`).join("")+'</div><p class="muted">可上传、编辑并提交所选频道节目，由管理员审核发布。用户名显示在频道主持人位置。</p></fieldset>'+
          '<fieldset><legend>论坛版块管理（可多选）</legend><div class="board-choices">'+Object.entries(boards).map(([id,name])=>`<label><input type="checkbox" name="boards" value="${id}" ${checked("boards",id)}> ${esc(name)}</label>`).join("")+'</div><p class="muted">可管理所选版块的文章、回复和举报。用户名显示在对应版块管理员位置。</p></fieldset>'+
          '<p class="warning">全部取消后保存，即撤销此会员的频道和版块管理权限。首次开通后，可使用“密码设置链接”让本人设置独立后台密码。</p>';
        formContext.accessRevision=accessRevision;
      } else if (type === "delete-account") {
        title="删除账号："+item.display_name;
        fields=`<p class="warning">将删除此会员账号、自己的留言和帖子、私人站内信及频道／版块授权。其他用户的回复保留，随已删除原帖停止展示。此操作不能直接撤销。</p><p>确认邮箱：${esc(item.email)}</p>`+field("输入完整邮箱确认","confirmEmail","",'type="email" required autocomplete="off"')+area("删除原因","reason","",500);
        formContext.accessRevision=accessRevision;
      } else if (type === "restrict") {
        title = "管理听众：" + item.display_name;
        const choices = { keep: "保持当前状态", 0: "解除限制", day: "限制 1 天", week: "限制 7 天", month: "限制 30 天", "-1": "永久限制" };
        fields = select("封禁登录", "banned", choices, "keep") + select("社区禁言", "muted", choices, "keep") + area("处理原因（解除全部限制时可留空）", "reason", item.reason || "", 500);
      } else if (type === "word") {
        title = item.id ? "编辑限制词" : "添加限制词";
        fields = field("限制词", "term", item.term, 'maxlength="100" required') + select("处理方式", "mode", { reject: "阻止发布", review: "进入待审核" }, item.action || "reject") + select("状态", "enabled", { "true": "启用", "false": "停用" }, item.enabled === 0 ? "false" : "true");
      } else if (type === "compose" || type === "personal") {
        title = type === "personal" ? "发送个人站内信" : "发送站内信";
        fields = broadcastOnly ? `<p>发信人：黑石电台</p><p>收件人：全部已注册听众</p>` : select("收件范围", "audience", { personal: "指定听众", all: "全部已注册听众" }, type === "personal" ? "personal" : "all") + field("收件人账号 ID（个人消息必填）", "recipient", item.id || "", 'maxlength="36"') + (item.email ? `<p class="muted">${esc(item.display_name)} · ${esc(item.email)}</p>` : '<p class="muted">可从“注册听众”列表直接选择个人站内信。</p>');
        fields += field("标题", "title", "", 'maxlength="120" required') + area("正文", "text", "", 5e3);
      } else if (type === "hide" || type === "delete") {
        title = type === "hide" ? "下架内容" : "删除内容";
        fields = `<p>${esc(item.title || "回复内容")}</p>` + area("处理原因", "reason", "", 500);
      } else if (type === "move") {
        title = "移动板块";
        fields = select("目标板块", "board", Object.fromEntries(allowed.filter((id) => id !== item.channel).map((id) => [id, boards[id]])), "") + `<details><summary>移入演出信息时填写</summary>${eventFields(item.event || {})}</details>`;
      } else {
        title = type === "event" ? "发布演出" : "编辑内容";
        fields = (item.kind !== "reply" ? field("标题", "title", item.title || "", 'maxlength="60" required') : "") + area("正文", "text", item.text || "", item.kind === "reply" ? 300 : 3e3) + (type === "event" || item.channel === "events" ? eventFields(item.event || {}) : "");
      }
      dialog.innerHTML = `<form id="community-edit-form"><header class="editor-heading"><h2>${esc(title)}</h2><button class="btn" type="button" data-community-action="close">关闭 ×</button></header>${fields}<p id="community-form-error" class="text-danger" role="alert"></p><button class="btn btn-primary" type="submit">${["compose", "personal"].includes(type) ? "预览并确认发送" : "保存"}</button></form>`;
      if (type === "restrict") dialog.querySelector('[name="reason"]').required = false;
      if (type === "move") dialog.querySelectorAll("details [required]").forEach((e) => e.required = false);
      dialog.addEventListener("cancel", (event) => {
        if (busy) event.preventDefault();
      });
      dialog.showModal();
    }
    async function mutate(input) {
      if (busy) return;
      busy = true;
      try {
        await api("community", { method: "POST", body: JSON.stringify(input) });
        notice("操作已保存。");
        await render(current, false);
      } catch (error) {
        notice(error.message);
      } finally {
        busy = false;
      }
    }
    document.addEventListener("submit", async (event) => {
      if (event.target.id === "community-filter") {
        event.preventDefault();
        const data = new FormData(event.target);
        q = data.get("q") || "";
        board = data.get("board") || "";
        status = data.get("status") || "all";
        page = 0;
        await render(current, false);
        return;
      }
      if (event.target.id !== "community-edit-form") return;
      event.preventDefault();
      if (busy) return;
      const { type, item, id } = formContext, formData = new FormData(event.target), values = Object.fromEntries(formData);
      let endpoint="community", input = { entity: "content", action: type, id: item.id, revision: Number(item.revision) };
      if(type==="access") {
        const channels=formData.getAll("channels"),boards=formData.getAll("boards");
        endpoint="content";input={kind:"users",action:"save",id:item.access?.id,revision:formContext.accessRevision,data:{email:item.email,listenerId:item.id,displayName:item.display_name,notes:item.access?.notes||"",role:channels.length?"channel_host":boards.length?"moderator":"listener",status:channels.length||boards.length?"active":"suspended",channels,boards}};
      }
      const eventData = { when: values.when || "", venue: values.venue || "", lineup: values.lineup || "", ticket: values.ticket || "" };
      if (type === "delete-account") input={entity:"listeners",action:type,id:item.id,confirmEmail:values.confirmEmail,reason:values.reason,accessRevision:formContext.accessRevision};
      else if (type === "restrict") {
        const until = (value, previous) => value === "keep" ? Number(previous || 0) : { day: 1, week: 7, month: 30 }[value] ? Date.now() + { day: 1, week: 7, month: 30 }[value] * 864e5 : Number(value);
        input = { ...input, entity: "listeners", bannedUntil: until(values.banned, item.banned_until), mutedUntil: until(values.muted, item.muted_until), reason: values.reason };
        for (const key of ["bannedUntil", "mutedUntil"]) if (input[key] > 0 && input[key] <= Date.now()) input[key] = 0;
      } else if (type === "word") input = { ...input, entity: "words", action: "save", term: values.term, mode: values.mode, enabled: values.enabled === "true" };
      else if (["compose", "personal"].includes(type)) {
        const recipient = broadcastOnly || values.audience === "all" ? "all" : values.recipient.trim();
        if (!broadcastOnly && values.audience !== "all" && (!recipient || recipient === "all")) {
          document.querySelector("#community-form-error").textContent = "请指定听众账号 ID。"; return;
        }
        if (!window.confirm(`确认发送站内信？
发信人：${recipient === "all" ? "黑石电台" : "管理员"}
收件人：${recipient === "all" ? "全部已注册听众" : recipient}
标题：${values.title}

${values.text}

发送后用户可以立即查看。`)) return;
        input = { entity: "messages", id, recipient, title: values.title, text: values.text };
      } else if (type === "event") input = { entity: "content", action: "create-event", title: values.title, text: values.text, event: eventData };
      else if (type === "move") input = { ...input, board: values.board, event: eventData };
      else if (type === "edit") input = { ...input, title: values.title || "", text: values.text, event: eventData };
      else input.reason = values.reason;
      busy = true;
      const button = event.target.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        const result = await api(endpoint, { method: "POST", body: JSON.stringify(input) });
        if(type==="access") onAccessSaved?.(result);
        if(type==="delete-account") onAccessSaved?.(await api("content"));
        document.querySelector("#community-editor").close();
        notice(result.recipientCount !== void 0 ? `站内信已发送，${result.recipientCount} 位收件人。` : "已保存。");
        await render(current, false);
      } catch (error) {
        document.querySelector("#community-form-error").textContent = error.message;
      } finally {
        busy = false;
        button.disabled = false;
      }
    });
    document.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-community-action]");
      if (!button || busy) return;
      const type = button.dataset.communityAction, item = items.find((row2) => row2.id === button.dataset.id) || {};
      if (type === "invite") { await onInvite?.(item.access?.id); return; }
      if (type === "close") {
        document.querySelector("#community-editor")?.close();
        return;
      }
      if (type === "prev" || type === "next") {
        page = Math.max(0, page + (type === "next" ? 1 : -1));
        await render(current, false);
        return;
      }
      if (type === "find-content") {
        current = "community";
        q = button.dataset.id;
        page = 0;
        await render(current, false);
        notice("已定位被举报内容，可编辑或下架处理。");
        return;
      }
      if (type === "approve") {
        if (window.confirm("确认审核通过并公开此内容？")) await mutate({ entity: "content", action: "approve", id: item.id, revision: item.revision });
        return;
      }
      if (type === "pin") {
        await mutate({ entity: "content", action: "pin", id: item.id, revision: item.revision, pinned: !item.pinnedAt });
        return;
      }
      if (type === "resolve") {
        await mutate({ entity: "reports", action: "resolve", id: item.id });
        return;
      }
      open(type, item);
    });
    return { render, owns: (view) => Object.hasOwn(entities, view) };
  } };
})();
