import { randomUUID } from 'node:crypto';
import { json, readState, mutate } from './content.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

export async function inboxReviewActions(env, accountId) {
  if (!env.EPISODE_REVIEWER_LISTENER_ID || accountId !== env.EPISODE_REVIEWER_LISTENER_ID) return new Map();
  const { data } = await readState(env), actions = new Map();
  for (const row of data.episodes) {
    if (row.submission?.reviewerId === accountId) actions.set(row.submission.id, { status: 'pending' });
    if (row.review?.reviewerId === accountId) actions.set(row.review.submissionId, { status: 'confirmed' });
  }
  return actions;
}

export function createEpisodeReviews({ db, env, listeners, origin }) {
  async function handle(request) {
    if (new URL(request.url).pathname !== '/api/inbox/confirm-episode') return null;
    try {
      if (request.method !== 'POST') fail('仅支持 POST 请求。', 405);
      if (request.headers.get('Origin') !== origin || request.headers.get('X-Blackstone-Listener') !== '1' || ![null, 'same-origin'].includes(request.headers.get('Sec-Fetch-Site'))) fail('请求来源验证失败。', 403);
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) fail('请使用 JSON 请求。', 415);
      let size = 0; const chunks = [];
      for await (const part of request.body || []) { size += part.length; if (size > 2048) fail('请求内容过大。', 413); chunks.push(part); }
      let input; try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('消息无效。'); }
      if (!input || typeof input.id !== 'string' || !/^[0-9a-f-]{36}$/.test(input.id)) fail('消息无效。');
      return await db.transaction(async () => {
        const user = await listeners.authenticate(request);
        if (!env.EPISODE_REVIEWER_LISTENER_ID || user.id !== env.EPISODE_REVIEWER_LISTENER_ID) fail('只有暗地可以确认这封审核信。', 403);
        const receipt = await db.prepare('SELECT message_id FROM message_receipts WHERE message_id=? AND account_id=?').get(input.id, user.id);
        if (!receipt) fail('消息不存在。', 404);
        const { data, etag } = await readState(env);
        const row = data.episodes.find(row => row.submission?.id === input.id && row.submission.reviewerId === user.id);
        if (!row) fail('这封审核信已确认或已失效，请刷新站内信。', 409);
        const result = await mutate(new Request(origin + '/api/admin/content', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'episodes', action: 'approve', id: row.id, revision: etag, submissionId: input.id }),
        }), env, { email: user.email, role: 'administrator', reviewListenerId: user.id });
        if (!result.ok) throw result;
        await db.prepare('UPDATE message_receipts SET read_at=? WHERE message_id=? AND account_id=? AND read_at=0').run(Date.now(), input.id, user.id);
        return json({ ok: true, confirmed: true });
      });
    } catch (error) { return json({ error: error.status ? error.message : '确认暂时失败，请稍后重试。' }, error.status || 503); }
  }
  return { handle };
}

// Route existing pending drafts once. No programme is published by this migration.
export async function routePendingEpisodeReviews({ db, env }) {
  return db.transaction(async () => {
    const reviewerId = env.EPISODE_REVIEWER_LISTENER_ID;
    if (!reviewerId || !await env.listenerForAdministration?.(reviewerId)) fail('审核接收账号不可用。', 503);
    const { data, etag } = await readState(env);
    let revision = etag, count = 0;
    for (const row of data.episodes.filter(row => row.submission && !row.submission.reviewerId)) {
      const member = (data.users || []).find(user => user.email === row.submission.by);
      row.submission = { ...row.submission, id: randomUUID(), reviewerId, listenerId: member?.listenerId || '' };
      data.audit = [...(data.audit || []), { at: new Date().toISOString(), actor: 'episode-review-routing', action: 'route-review', kind: 'episodes', id: row.id, title: row.draft.title }].slice(-200);
      const serialized = JSON.stringify(data);
      await env.RADIO_AUDIO.put('cms/history/' + Date.now() + '-' + randomUUID() + '.json', serialized, { httpMetadata: { contentType: 'application/json' } });
      const stored = await env.RADIO_AUDIO.put('cms/state.json', serialized, {
        onlyIf: revision ? { etagMatches: revision } : { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/json' },
        episodeReview: { submission: row.submission, action: 'submit', episode: row.draft, sender: row.submission.by },
      });
      if (!stored) fail('待审核内容已变更，请重试。', 409);
      revision = stored.etag; count++;
    }
    return { routed: count };
  });
}
