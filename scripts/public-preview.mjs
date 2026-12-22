// Loopback-only preview: current UI with public, published production content.
// No administrator identities, demo episodes or production content writes.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../web');
const receiverPreview=process.env.BLACKSTONE_RECEIVER_PREVIEW;
const receiverSource=path.resolve(root,'../native-app/src');
const port=Number(process.env.BLACKSTONE_PREVIEW_PORT||8816);
const local=`http://127.0.0.1:${port}`,production='https://blkstone.net';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp','.json':'application/json'};
let playbackCookie='',sessionAt=0,sessionRequest;
async function playbackSession(){
  if(playbackCookie&&Date.now()-sessionAt<15*60*1000)return playbackCookie;
  if(!sessionRequest)sessionRequest=(async()=>{
    const response=await fetch(production+'/',{redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('Cannot obtain anonymous playback session');
    const cookies=response.headers.getSetCookie();
    playbackCookie=cookies.map(value=>value.split(';')[0]).filter(value=>value.startsWith('__Host-blackstone-listen=')).join('; ');
    await response.body?.cancel();
    if(!playbackCookie)throw Error('Anonymous playback cookie missing');
    sessionAt=Date.now();return playbackCookie;
  })().finally(()=>{sessionRequest=null;});
  return sessionRequest;
}
const appPreview=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>黑石电台 · App 界面预览</title><style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:#111313;color:#e3e3d9;font-family:-apple-system,'PingFang SC',sans-serif;display:flex;align-items:center;justify-content:center;gap:38px;padding:20px}aside{max-width:270px;font-size:13px;line-height:2}h1{font-size:24px;font-weight:400}p{color:#a7aaa3}a{color:#d7a563}iframe{width:390px;height:844px;max-height:calc(100dvh - 40px);border:1px solid #454840;border-radius:24px;background:#191b1b}@media(max-width:750px){body{padding:0}aside{display:none}iframe{width:100%;height:100dvh;max-height:none;border:0;border-radius:0}}</style><aside><h1>App 界面预览</h1><p>浏览器呈现手机端共用界面，读取官网已发布节目。此页面不代表原生 App 真机验收。</p><p>精选：第001期<br>爵士：第001期、第002期</p><a href="/#radio?channel=blackstone" target="_blank" rel="noopener">单独打开网页版 ↗</a></aside><iframe title="黑石电台 App 手机界面预览" src="/?preview=mini#radio?channel=blackstone"></iframe></html>`;

const server=http.createServer(async(req,res)=>{
  try{
    if(req.headers.host!==new URL(local).host||!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(403);res.end();return;}
    if(req.headers.origin&&req.headers.origin!==local){res.writeHead(403);res.end();return;}
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});res.end('Read-only preview');return;}
    const url=new URL(req.url,local);
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    if(receiverPreview){
      const send=(file,transform=text=>text)=>{
        const text=transform(fs.readFileSync(file,'utf8'));
        res.writeHead(200,{'Content-Type':types[path.extname(file)]});
        res.end(req.method==='HEAD'?'':text);
      };
      if(url.pathname==='/')return send(path.join(receiverPreview,'预览.html'));
      if(url.pathname==='/app-preview')return send(path.join(root,'index.html'),html=>html.replace('<head>',`<head><meta name="blackstone-playback" content="protected"><script>
        if(!localStorage.getItem('blackstone-v2-radio-language'))localStorage.setItem('blackstone-v2-radio-language','"zh"');
      </script>`).replace('</head>','<link rel="stylesheet" href="/receiver.css"></head>'));
      if(url.pathname==='/receiver.css')return send(path.join(receiverSource,'receiver.css'));
      if(url.pathname==='/app.js')return send(path.join(root,'app.js'),app=>{
        const receiver=fs.readFileSync(path.join(receiverSource,'receiver.js'),'utf8').replace('export function mountReceiver','function mountReceiver');
        return receiver+'\n;'+app.replace('native?.mountReceiver?.(', 'mountReceiver(').replace('activateProgram(!nativeRestored&&','activateProgram(false&&!nativeRestored&&');
      });
    }
    if(url.pathname==='/app-preview'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(req.method==='HEAD'?'':appPreview);return;
    }
    if(url.pathname.startsWith('/api/')){
      const allowed=/^\/api\/(?:content(?:\/image\/[0-9a-f-]{36}\.(?:jpg|png|webp))?|community(?:\/post)?|listener\/(?:config|session)|radio\/(?:blackstone-001|episode\/[0-9a-f-]{36}))$/.test(url.pathname);
      if(!allowed){res.writeHead(404);res.end('Not available in public preview');return;}
      const headers={Accept:req.headers.accept||'*/*','Accept-Encoding':'identity',Referer:production+'/',Origin:production,'X-Blackstone-Listener':'1'};
      if(url.pathname.startsWith('/api/radio/')){headers.Cookie=await playbackSession();if(req.headers.range)headers.Range=req.headers.range;}
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
      let upstream;
      try{upstream=await fetch(production+url.pathname+url.search,{method:req.method,headers,redirect:'error',signal:controller.signal});}finally{clearTimeout(timer);}
      const responseHeaders={};for(const name of ['content-type','content-length','content-range','accept-ranges'])if(upstream.headers.has(name))responseHeaders[name]=upstream.headers.get(name);
      res.writeHead(upstream.status,responseHeaders);
      if(!upstream.body){res.end();return;}
      const stream=Readable.fromWeb(upstream.body);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);return;
    }
    let relative=decodeURIComponent(url.pathname);if(relative==='/')relative='/index.html';
    const filename=path.resolve(root,'.'+relative),base=root+path.sep;
    if(relative.startsWith('/admin')||relative.startsWith('/assets/continuous-test')||!filename.startsWith(base)||!fs.existsSync(filename)||!fs.statSync(filename).isFile()||!fs.realpathSync(filename).startsWith(base)){
      res.writeHead(404);res.end();return;
    }
    res.setHeader('Content-Type',types[path.extname(filename)]||'application/octet-stream');
    if(filename===path.join(root,'index.html')){
      const html=fs.readFileSync(filename,'utf8').replace('<head>','<head><meta name="blackstone-playback" content="protected">');
      res.end(req.method==='HEAD'?'':html);return;
    }
    if(req.method==='HEAD'){res.end();return;}
    const stream=fs.createReadStream(filename);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }catch{if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'正式节目暂时无法加载，请刷新。'}));}
});
server.listen(port,'127.0.0.1',()=>console.log(`Website: ${local}/#radio?channel=blackstone\nApp UI preview (browser, not a native device): ${local}/app-preview`));
