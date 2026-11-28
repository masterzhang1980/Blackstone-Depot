import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from '../server/vendor/jose/dist/webapi/index.js';
import { authenticate, handleContent, mutate, upload, readState, publicData, ROLE_PERMISSIONS } from '../server/content.js';
import { onRequest } from '../functions/_middleware.js';
const origin='https://blackstone.example';
const objects=new Map();
const bucket={
 async head(key){const o=objects.get(key);return o?{...o,httpEtag:'"'+o.etag+'"',size:o.bytes.length}:null;},
 async get(key,options={}){const o=await this.head(key);if(!o)return null;if(options.onlyIf?.etagMatches&&o.etag!==options.onlyIf.etagMatches)return {...o,body:null};const bytes=options.range?o.bytes.subarray(options.range.offset,options.range.offset+options.range.length):o.bytes;return {...o,json:async()=>JSON.parse(o.bytes),body:bytes};},
 async put(key,body,options={}){const bytes=Buffer.from(typeof body==='string'?body:await new Response(body).arrayBuffer());const old=objects.get(key);if(options.onlyIf&&(options.onlyIf.etagMatches&&old?.etag!==options.onlyIf.etagMatches||options.onlyIf.etagDoesNotMatch==='*'&&old))return null;const o={bytes,etag:createHash('sha256').update(bytes).digest('hex'),httpMetadata:options.httpMetadata||{},customMetadata:options.customMetadata||{},size:bytes.length};objects.set(key,o);return o;},
 async delete(key){objects.delete(key);}
};
const env={RADIO_AUDIO:bucket,ADMIN_EMAILS:'owner@example.com',CF_ACCESS_TEAM_DOMAIN:'blackstone-test.cloudflareaccess.com',CF_ACCESS_AUD:'admin-audience',RADIO_SESSION_SECRET:'a-random-enough-test-secret-never-use-in-production'};
const actor={email:'owner@example.com',role:'administrator',owner:true};
const request=(path,options={})=>new Request(origin+path,options);
const send=(path,options={},bindings=env)=>onRequest({request:request(path,options),env:bindings,next:async()=>new Response('page',{headers:{'Content-Type':'text/html'}})});
const makeBody=body=>request('/api/admin/content',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const mutateAs=(body,who=actor)=>mutate(makeBody(body),env,who);
const failure=async(fn,status)=>assert.rejects(fn,e=>e.status===status);
assert.equal((await send('/admin/')).status,401);
assert.equal((await send('/admin/',{},{})).status,503);
assert.equal((await send('/api/admin/content',{headers:{'Cf-Access-Jwt-Assertion':'made-up'}})).status,401);
const {privateKey,publicKey}=await generateKeyPair('RS256');const jwk=await exportJWK(publicKey);jwk.kid='test-key';
const originalFetch=globalThis.fetch;globalThis.fetch=async url=>{assert.equal(String(url),'https://blackstone-test.cloudflareaccess.com/cdn-cgi/access/certs');return Response.json({keys:[jwk]});};
async function token(email,override={}){return new SignJWT({email,...override}).setProtectedHeader({alg:'RS256',kid:'test-key'}).setIssuer('https://blackstone-test.cloudflareaccess.com').setAudience('admin-audience').setSubject(email).setIssuedAt().setExpirationTime('1h').sign(privateKey);}
const ownerToken=await token(actor.email);const header={'Cf-Access-Jwt-Assertion':ownerToken};
assert.deepEqual(await authenticate(request('/admin/',{headers:header}),env),actor);
const badAud=await new SignJWT({email:actor.email}).setProtectedHeader({alg:'RS256',kid:'test-key'}).setIssuer('https://blackstone-test.cloudflareaccess.com').setAudience('another-app').setSubject('a').setIssuedAt().setExpirationTime('1h').sign(privateKey);
assert.equal((await send('/api/admin/session',{headers:{'Cf-Access-Jwt-Assertion':badAud}})).status,401);
const expired=await new SignJWT({email:actor.email}).setProtectedHeader({alg:'RS256',kid:'test-key'}).setIssuer('https://blackstone-test.cloudflareaccess.com').setAudience('admin-audience').setSubject('a').setIssuedAt(Math.floor(Date.now()/1000)-7200).setExpirationTime(Math.floor(Date.now()/1000)-3600).sign(privateKey);
assert.equal((await send('/api/admin/session',{headers:{'Cf-Access-Jwt-Assertion':expired}})).status,401);
assert.equal((await send('/api/admin/content',{method:'POST',headers:{...header,Origin:'https://evil.example','X-Blackstone-Admin':'1','Content-Type':'application/json'},body:'{}'})).status,403);
assert.equal((await send('/api/admin/content',{method:'POST',headers:{...header,Origin:origin,'Content-Type':'application/json'},body:'{}'})).status,403);
assert.equal((await send('/api/admin/session',{headers:header})).status,200);
const adminPage=await send('/admin/',{headers:header});assert.match(adminPage.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
const episode={title:'夜里的声音',titleEn:'Night sounds',description:'中文介绍',descriptionEn:'English description',channel:'blackstone',number:'002',host:'暗地',hostEn:'Noir',audioKey:'',coverKey:'',rightsConfirmed:true};
let saved=await(await mutateAs({kind:'episodes',action:'save',revision:null,data:episode})).json();const id=saved.savedId;let revision=saved.revision;
assert.equal(publicData(saved,env).episodes.length,0);assert.equal(publicData(saved,env).managedChannels.length,0,'draft does not take down legacy audio');
await failure(()=>mutateAs({kind:'episodes',action:'publish',id,revision}),400);
await failure(()=>mutateAs({kind:'episodes',action:'save',id,revision:null,data:episode}),409);
await failure(()=>mutateAs({kind:'episodes',action:'save',revision,data:episode}),400);
const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(64)]);
const audioResult=await(await upload(request('/api/admin/upload?kind=audio',{method:'POST',headers:{'Content-Length':String(mp3.length)},body:mp3}),env,actor)).json();
await failure(()=>upload(request('/api/admin/upload?kind=image',{method:'POST',headers:{'Content-Length':'20'},body:'<svg>bad file</svg>  '}),env,actor),415);
await failure(()=>upload(request('/api/admin/upload?kind=audio',{method:'POST',headers:{'Content-Length':String(91*1024*1024)},body:'bad'}),env,actor),413);
await failure(()=>mutateAs({kind:'products',action:'save',revision,data:{title:'unsafe',type:'physical',price:100,currency:'USD',availability:'available',checkoutUrl:'javascript:alert(1)'}}),400);
episode.audioKey=audioResult.key;
saved=await(await mutateAs({kind:'episodes',action:'save',id,revision,data:episode})).json();revision=saved.revision;
saved=await(await mutateAs({kind:'episodes',action:'publish',id,revision})).json();revision=saved.revision;
const publicEpisode=publicData(saved,env).episodes[0];assert.equal(publicEpisode.hostEn,'Noir');assert(!JSON.stringify(publicData(saved,env)).includes('uploads/'),'no private object keys');
episode.title='未发布修改';saved=await(await mutateAs({kind:'episodes',action:'save',id,revision,data:episode})).json();revision=saved.revision;assert.equal(publicData(saved,env).episodes[0].title,'夜里的声音');
const cookie=(await send('/')).headers.get('Set-Cookie').split(';')[0];
const playHeaders={Cookie:cookie,'Sec-Fetch-Site':'same-origin','Sec-Fetch-Dest':'audio',Range:'bytes=0-2'};
const played=await send(publicEpisode.audio,{headers:playHeaders});assert.equal(played.status,206);assert.equal(await played.text(),'ID3');assert.equal((await send(publicEpisode.audio)).status,403);
saved=await(await mutateAs({kind:'episodes',action:'unpublish',id,revision})).json();revision=saved.revision;
assert.equal((await send(publicEpisode.audio,{headers:playHeaders})).status,404);assert.equal((await send('/api/radio/blackstone-001',{headers:playHeaders})).status,404,'unpublished managed episode must not expose old sample');
const product={title:'数字画册',titleEn:'Digital book',type:'digital',availability:'available',price:1200,currency:'USD',description:'介绍',fulfillment:'付款后由商户发送下载邮件',rightsConfirmed:true,checkoutUrl:'https://buy.stripe.com/test_example'};
saved=await(await mutateAs({kind:'products',action:'save',revision,data:product})).json();revision=saved.revision;const productId=saved.savedId;
saved=await(await mutateAs({kind:'products',action:'publish',id:productId,revision})).json();revision=saved.revision;assert.equal(publicData(saved,env).products[0].checkoutUrl,product.checkoutUrl);assert.equal(publicData(saved,{STORE_CHECKOUT_HOSTS:'checkout.example.com'}).products[0].checkoutUrl,'');
const staff={email:'editor@example.com',role:'editor',status:'active',displayName:'编辑'};
saved=await(await mutateAs({kind:'users',action:'save',revision,data:staff})).json();revision=saved.revision;const staffId=saved.savedId;const staffToken=await token(staff.email),staffHeaders={'Cf-Access-Jwt-Assertion':staffToken};
const editor=await authenticate(request('/admin/',{headers:staffHeaders}),env);assert.equal(editor.role,'editor');
await failure(()=>mutateAs({kind:'products',action:'save',revision,data:product},editor),403);
await failure(()=>mutateAs({kind:'users',action:'save',revision,data:staff},editor),403);
const scoped=await(await send('/api/admin/content',{headers:staffHeaders})).json();assert.equal(scoped.products.length,0);assert.equal(scoped.users.length,0);assert.equal(scoped.audit.length,0);
saved=await(await mutateAs({kind:'users',action:'save',id:staffId,revision,data:{...staff,status:'suspended'}})).json();revision=saved.revision;
assert.equal((await send('/api/admin/content',{headers:staffHeaders})).status,403);
await failure(()=>mutateAs({kind:'users',action:'save',revision,data:{...staff,email:actor.email}}),403);
assert.equal((await send('/api/content')).status,200);assert.equal((await send('/api/admin/content',{headers:header})).status,200);
assert(saved.audit.length>=9);assert([...objects.keys()].some(k=>k.startsWith('cms/history/')));
// A losing concurrent write returns a conflict instead of silently replacing content.
const r=await readState(env);const attempts=await Promise.allSettled([mutateAs({kind:'products',action:'save',revision:r.etag,data:{...product,title:'A'}}),mutateAs({kind:'products',action:'save',revision:r.etag,data:{...product,title:'B'}})]);assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(attempts.find(x=>x.status==='rejected').reason.status,409);
globalThis.fetch=originalFetch;
console.log('PASS: signed Access identities, wrong audience/expiry/unsigned denial, CSRF, roles and suspended accounts, private drafts, missing assets, MIME/size checks, checkout allowlist, separate publish/unpublish, no legacy fallback after unpublish, audio ranges and session protection, conflict-safe writes and audit snapshots.');
