import { CHANNELS } from './content.js';

const entities = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' };
function xml(value) {
  return String(value).toWellFormed()
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"']/g, c => entities[c]);
}

export function isDistributed(row) {
  const p = row?.published;
  return p?.rssEnabled === true && p.rightsConfirmed === true && CHANNELS.includes(p.channel)
    && Number.isSafeInteger(p.audioBytes) && p.audioBytes > 0 && !!p.audioKey && !!p.coverKey;
}

function item({ id, published: p }, base) {
  const image = /\.(jpg|png)$/.test(p.coverKey)
    ? '<itunes:image href="' + base + '/api/content/image/' + xml(p.coverKey.split('/')[1]) + '"/>' : '';
  return `<item>
    <title>${xml(p.title)}</title>
    <link>${base}/#radio?channel=${p.channel}&amp;episode=${p.number}</link>
    <guid isPermaLink="false">urn:uuid:${id}</guid>
    <pubDate>${new Date(p.rssPublishedAt).toUTCString().replace('GMT', '+0000')}</pubDate>
    <description>${xml(p.description)}</description>
    <itunes:author>${xml(p.host || '黑石电台')}</itunes:author>
    ${image}
    <enclosure url="${base}/podcast/${id}.mp3" length="${p.audioBytes}" type="audio/mpeg"/>
  </item>`;
}

export function podcastFeed(request, episodes, email) {
  const base = xml(new URL(request.url).origin);
  const cover = base + '/assets/podcast-cover.jpg';
  const rows = episodes.filter(isDistributed).sort((a,b) =>
    b.published.rssPublishedAt.localeCompare(a.published.rssPublishedAt));
  const owner = rows.length && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || '')
    ? `<itunes:owner><itunes:name>黑石电台</itunes:name><itunes:email>${xml(email)}</itunes:email></itunes:owner>` : '';
  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>黑石电台</title>
  <link>${base}/</link>
  <atom:link href="${base}/rss.xml" rel="self" type="application/rss+xml"/>
  <description>就知道你睡不着。全天开放，为夜里还醒着的人精选音乐。</description>
  <language>zh-CN</language>
  <itunes:author>黑石电台</itunes:author>
  <itunes:category text="Music"/>
  <itunes:type>episodic</itunes:type>
  <itunes:explicit>false</itunes:explicit>
  <itunes:image href="${cover}"/>
  <image><url>${cover}</url><title>黑石电台</title><link>${base}/</link></image>
  ${owner}
  ${rows.map(row => item(row, base)).join('\n  ')}
</channel>
</rss>`;
  return new Response(request.method === 'HEAD' ? null : feed, { headers: {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Content-Length': String(new TextEncoder().encode(feed).length),
    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
  } });
}
