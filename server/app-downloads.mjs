// Installation artifacts are public; programme audio and listener data use other handlers.
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';

export function createAppDownloads(publicRoot) {
  const base = fs.realpathSync(publicRoot);
  const headers = {'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin'};
  const error = status => new Response(null, {status, headers: {...headers, 'Cache-Control': 'no-store'}});
  return request => {
    const url = new URL(request.url);
    const isManifest = url.pathname === '/app-release.json';
    if (!isManifest && !url.pathname.startsWith('/downloads/')) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers: {...headers, Allow: 'GET, HEAD'}});
    if (!isManifest && !/^\/downloads\/blackstone-v\d+\.\d+-android\.apk$/.test(url.pathname)) return error(404);
    const file = path.resolve(base, '.' + url.pathname);
    let stat;
    try {
      if (!fs.realpathSync(file).startsWith(base + path.sep)) return error(404);
      stat = fs.statSync(file);
      if (!stat.isFile()) return error(404);
    } catch { return error(404); }
    const etag = `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
    const out = {...headers, ETag: etag, 'Content-Length': String(stat.size),
      'Cache-Control': isManifest ? 'no-store' : 'public, max-age=3600',
      'Content-Type': isManifest ? 'application/json; charset=utf-8' : 'application/vnd.android.package-archive'};
    if (!isManifest) {
      out['Content-Disposition'] = `attachment; filename="${path.basename(file)}"`;
      out['Accept-Ranges'] = 'bytes';
    }
    let start = 0, end = stat.size - 1, status = 200;
    const range = request.headers.get('Range'), ifRange = request.headers.get('If-Range');
    if (!isManifest && request.method === 'GET' && range && (!ifRange || ifRange === etag)) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match && (match[1] || match[2])) {
        if (match[1]) { start = Number(match[1]); end = match[2] ? Number(match[2]) : end; }
        else start = Math.max(0, stat.size - Number(match[2]));
      } else start = NaN;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= stat.size || end < start) {
        return new Response(null, {status: 416, headers: {...headers, 'Content-Range': `bytes */${stat.size}`, 'Cache-Control': 'no-store'}});
      }
      end = Math.min(end, stat.size - 1);
      out['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
      out['Content-Length'] = String(end - start + 1);
      status = 206;
    }
    return new Response(request.method === 'HEAD' || stat.size === 0 ? null : Readable.toWeb(fs.createReadStream(file, {start, end})), {status, headers: out});
  };
}
