// Local-only adapter. Production authentication is never bypassed by an environment flag.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { json, readState, mutate, upload, publicData, visibleState, ROLE_PERMISSIONS } from '../server/content.js';
import { onRequest } from '../functions/_middleware.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const storage=path.join(root,'.admin-local');fs.mkdirSync(storage,{recursive:true,mode:0o700});
const port=Number(process.env.BLACKSTONE_ADMIN_PORT||8788),origin=`http://127.0.0.1:${port}`;
const session=randomBytes(32).toString('hex'),owner={email:'local-owner@localhost',role:'administrator',owner:true};
const allowedKey=k=>/^(cms\/(state\.json|history\/[0-9a-z.-]+\.json)|uploads\/[0-9a-f-]{36}\.(mp3|jpg|png|webp))$/.test(k);
const pathname=k=>{if(!allowedKey(k))throw new Error('Invalid object key');return path.join(storage,k);};
const bucket={
 async head(key){const file=pathname(key);if(!fs.existsSync(file))return null;const m=JSON.parse(fs.readFileSync(file+'.meta','utf8'));return {...m,httpEtag:'"'+m.etag+'"'};},
 async get(key,options={}){const file=pathname(key);const info=await this.head(key);if(!info)return null;if(options.onlyIf?.etagMatches&&info.etag!==options.onlyIf.etagMatches)return {...info,body:null};const range=options.range;return {...info,json:async()=>JSON.parse(fs.readFileSync(file,'utf8')),body:Readable.toWeb(fs.createReadStream(file,range?{start:range.offset,end:range.offset+range.length-1}:{}))};},
 async put(key,input,options={}){
  const file=pathname(key);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp=file+'.'+randomBytes(8).toString('hex')+'.tmp',hash=createHash('sha256');let size=0;const fd=fs.openSync(temp,'wx',0o600);
  try{const iterable=typeof input==='string'?[Buffer.from(input)]:input?.getReader?Readable.fromWeb(input):[Buffer.from(input)];for await(const chunk of iterable){hash.update(chunk);size+=chunk.length;fs.writeSync(fd,chunk);}}catch(e){fs.closeSync(fd);fs.unlinkSync(temp);throw e;}fs.closeSync(fd);
  // No await between conditional check and commit: serialize manifest updates in this process.
  const current=fs.existsSync(file)?JSON.parse(fs.readFileSync(file+'.meta','utf8')):null;
  if(options.onlyIf&&(options.onlyIf.etagMatches&&current?.etag!==options.onlyIf.etagMatches||options.onlyIf.etagDoesNotMatch==='*'&&current)){fs.unlinkSync(temp);return null;}
  const metadata={etag:hash.digest('hex'),size,httpMetadata:options.httpMetadata||{},customMetadata:options.customMetadata||{}};
  fs.renameSync(temp,file);fs.writeFileSync(file+'.meta',JSON.stringify(metadata),{mode:0o600});return metadata;
 },
 async delete(key){const file=pathname(key);for(const f of [file,file+'.meta'])if(fs.existsSync(f))fs.unlinkSync(f);}
};
const env={RADIO_AUDIO:bucket,ADMIN_EMAILS:owner.email,STORE_CHECKOUT_HOSTS:'buy.stripe.com',RADIO_SESSION_SECRET:randomBytes(32).toString('hex')};
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.txt':'text/plain','.mp3':'audio/mpeg','.wav':'audio/wav'};
function staticResponse(url){
 let route=decodeURIComponent(url.pathname);if(route==='/')route='/index.html';if(route==='/admin'||route==='/admin/')route='/admin/index.html';
 const file=path.resolve(root,'web','.'+route),base=path.join(root,'web')+path.sep;
 if(!file.startsWith(base)||!fs.existsSync(file)||!fs.statSync(file).isFile()||!fs.realpathSync(file).startsWith(base))return new Response('Not found',{status:404});
 const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
 if(file.endsWith('index.html')&&!route.startsWith('/admin')){let html=fs.readFileSync(file,'utf8');html=html.replace('<head>','<head><meta name="blackstone-playback" content="protected">');return new Response(html,{headers});}
 return new Response(Readable.toWeb(fs.createReadStream(file)),{headers});
}
const server=http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!==`127.0.0.1:${port}`){res.writeHead(403);res.end('Loopback host required');return;}
  const url=new URL(req.url,origin),headers=new Headers();for(const [key,value]of Object.entries(req.headers))if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(','):value);
  const request=new Request(url,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});
  const localCookie=headers.get('Cookie')?.split(/;\s*/).includes('blackstone-local-admin='+session);
  let result;
  if(url.pathname.startsWith('/api/admin/')){
   if(!localCookie)result=json({error:'请先打开本机管理页面。'},401);
   else if(req.method!=='GET'&&(headers.get('Origin')!==origin||headers.get('X-Blackstone-Admin')!=='1'||![null,'same-origin'].includes(headers.get('Sec-Fetch-Site'))))result=json({error:'请求来源验证失败。'},403);
   else if(url.pathname==='/api/admin/session'&&req.method==='GET')result=json({...owner,permissions:ROLE_PERMISSIONS.administrator,owners:[owner.email],local:true,storageReady:true,listenerAuthReady:false,checkoutHosts:['buy.stripe.com']});
   else if(url.pathname==='/api/admin/content'&&req.method==='GET'){const s=await readState(env);result=json({...visibleState(s.data,owner),revision:s.etag});}
   else if(url.pathname==='/api/admin/content'&&req.method==='POST')result=await mutate(request,env,owner);
   else if(url.pathname==='/api/admin/upload'&&req.method==='POST')result=await upload(request,env,owner);
   else if(url.pathname.startsWith('/api/admin/asset/')&&req.method==='GET'){const asset=await bucket.get('uploads/'+url.pathname.slice('/api/admin/asset/'.length));result=asset?new Response(asset.body,{headers:{'Content-Type':asset.httpMetadata.contentType,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}}):json({error:'文件不存在'},404);}
   else result=json({error:'接口不存在'},404);
  }else if(url.pathname==='/admin'||url.pathname.startsWith('/admin/')){
   if(!['GET','HEAD'].includes(req.method)){result=json({error:'Method not allowed'},405);}else{result=staticResponse(url);result.headers.set('Set-Cookie',`blackstone-local-admin=${session}; Path=/; HttpOnly; SameSite=Strict`);result.headers.set('X-Frame-Options','DENY');}
  }else result=await onRequest({request,env,next:async()=>staticResponse(url)});
  res.writeHead(result.status,Object.fromEntries(result.headers));if(req.method==='HEAD'||!result.body)res.end();else Readable.fromWeb(result.body).on('error',()=>res.destroy()).pipe(res);
 }catch(error){res.writeHead(error.status||500,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:error.status?error.message:'本机服务出错，请检查控制台。'}));console.error(error.message);}
});
server.listen(port,'127.0.0.1',()=>console.log(`Blackstone local admin: ${origin}/admin/\nLocal files: ${storage}\nNo production authentication bypass is installed.`));
