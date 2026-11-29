import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApplication} from '../server/vps-server.mjs';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-search-'));
const origin='https://blkstone.net';
const app=createApplication({publicRoot:path.resolve('.pages-dist'),storageRoot:temp,origin,ownerEmails:'test@example.com',sessionSecret:'search-fixture-only-'.repeat(3),listenerMailer:{enabled:false}});
const get=(route,agent='Mozilla/5.0')=>app.handle(new Request(origin+route,{headers:{'User-Agent':agent}}));
try {
 const normal=await (await get('/')).text();
 const spider=await (await get('/','Baiduspider')).text();
 assert.equal(normal,spider,'All visitors must receive the same public HTML');
 assert.match(normal,/<main id="main">\s*<section/);
 assert.match(normal,/<h1[^>]*>黑石电台<\/h1>/);
 assert.match(normal,/<link rel="canonical" href="https:\/\/blkstone.net\/">/);
 const data=JSON.parse(normal.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
 assert.equal(data.name,'黑石电台');assert.equal(data.url,origin+'/');
 const robots=await get('/robots.txt');assert.equal(robots.status,200);assert.match(robots.headers.get('content-type'),/text\/plain/);
 assert.match(await robots.text(),/Sitemap: https:\/\/blkstone.net\/sitemap.xml/);
 const map=await get('/sitemap.xml');assert.equal(map.status,200);assert.match(map.headers.get('content-type'),/application\/xml/);
 const urls=[...(await map.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
 assert.deepEqual(urls,[origin+'/',origin+'/app']);
 for(const url of urls){const r=await get(new URL(url).pathname);assert.equal(r.status,200);const html=await r.text();assert.ok(html.includes('rel="canonical" href="'+url+'"'));assert.ok(!/noindex/i.test(html));}
 assert.equal((await get('/not-a-public-page')).status,404);
 assert.equal((await get('/admin','Baiduspider')).status,303);
 assert.equal((await get('/api/radio/episode/00000000-0000-0000-0000-000000000000','Baiduspider')).status,403);
 console.log('PASS: static introduction, equal crawler HTML, canonical URLs, JSON-LD, robots, sitemap XML, public URLs, 404 and protected boundaries.');
} finally {await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}
