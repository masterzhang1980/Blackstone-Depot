import { randomUUID } from 'node:crypto';
import { CHANNELS, readState } from './content.js';

// Explicit one-time maintenance, never called by startup or a public request.
// The revision is captured by a read-only preflight and must be confirmed by the operator.
export async function cleanupEpisodes({ db, env }, expectedRevision, { receiptKey } = {}) {
  if (!expectedRevision) throw new Error('An explicit preflight revision is required');
  if (receiptKey && !/^cms\/history\/[a-z0-9.-]+\.json$/.test(receiptKey)) throw new Error('Invalid private receipt key');
  return db.transaction(async () => {
    if (receiptKey && await env.RADIO_AUDIO.head(receiptKey)) throw new Error('Cleanup receipt already exists');
    const { data, etag } = await readState(env);
    if (etag !== expectedRevision) throw new Error('Programmes changed after preflight; inspect again before cleanup');
    const kept = data.episodes.filter(row => row.published?.channel === 'blackstone');
    if (!kept.length) throw new Error('No published Select programme; refusing cleanup');
    const backupKey = `cms/history/${Date.now()}-${randomUUID()}.json`;
    await env.RADIO_AUDIO.put(backupKey, JSON.stringify(data), { httpMetadata: { contentType: 'application/json' } });
    const removed = data.episodes.filter(row => !kept.includes(row)).map(row => ({id:row.id,channel:row.draft.channel,number:row.draft.number,title:row.draft.title}));
    let resetDrafts = 0;
    for (const row of kept) {
      const { publishedAt, audioBytes, rssPublishedAt, ...draft } = row.published;
      if (JSON.stringify(row.draft) !== JSON.stringify(draft) || row.submission) resetDrafts++;
      row.draft = draft;
      delete row.submission;
    }
    data.episodes = kept;
    data.managedChannels = [...CHANNELS];
    data.audit = [...(data.audit || []), {at:new Date().toISOString(),actor:'confirmed-maintenance',action:'cleanup-non-select-and-drafts',kind:'episodes',title:`保留 ${kept.length} 期精选，删除 ${removed.length} 条节目 / 草稿`,backupKey}].slice(-200);
    const stored = await env.RADIO_AUDIO.put('cms/state.json', JSON.stringify(data), {onlyIf:{etagMatches:etag},httpMetadata:{contentType:'application/json'}});
    if (!stored) throw new Error('Cleanup conflict; no changes committed');
    // Media bytes and private messages remain recoverable; stale review actions resolve to 409.
    const result = {removed, kept:kept.map(row=>row.id),resetDrafts,backupKey,revision:stored.etag};
    // The durable receipt commits with the content pointer, even if stdout is lost.
    if (receiptKey) await env.RADIO_AUDIO.put(receiptKey, JSON.stringify(result), { httpMetadata: { contentType: 'application/json' } });
    return result;
  });
}
