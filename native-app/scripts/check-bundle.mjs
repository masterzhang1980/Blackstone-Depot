import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(await fs.readFile(path.join(root,'capacitor.config.json'),'utf8'));
assert.equal(config.appId,'net.blkstone.radio');
assert.equal(config.server?.url,undefined,'App must bundle its own UI');
assert.equal(config.loggingBehavior,'none','Token-bearing bridge calls must not be logged');
const html=await fs.readFile(path.join(root,'www/index.html'),'utf8');
assert.match(html,/media-src &#39;none&#39;|media-src 'none'/);
assert.ok(html.indexOf('src="native-runtime.js"')<html.indexOf('src="app.js'),'Native bridge must load before UI');
assert.match(html,/<html[^>]*class="native-app"/,'Native layout must apply before JavaScript');
assert.match(html,/<div id="blackstone-app"[^>]*data-page="home"[^>]*class="phone-preview"/,'Initial splash must hide header, footer and navigation');
const firstPaint=html.match(/<main id="main">([\s\S]*?)<\/main>/)?.[1];
const splash=html.match(/<template id="brand-splash-template">([\s\S]*?)<\/template>/)?.[1];
assert.ok(firstPaint?.includes('brand-splash'),'Initial HTML must show the splash before bridge, login or content completes');
assert.equal(firstPaint,splash,'First paint and routed splash must be identical');
let files=0;
async function walk(dir){
 for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  const full=path.join(dir,entry.name),relative=path.relative(path.join(root,'www'),full);
  assert.ok(!entry.isSymbolicLink(),'No symlink in bundle');
  assert.ok(!/(?:^|\/)(?:admin|continuous-test|\.toolchain|node_modules|\.env|\.git)(?:\/|$)/.test(relative),relative);
  if(entry.isDirectory())await walk(full);
  else {
   assert.ok(!/\.(?:mp3|wav|m4a|aac|flac|ogg|aiff|sqlite|db|p12|jks|keystore)$/i.test(relative),relative);
   const bytes=await fs.readFile(full);
   for(const target of ['android/app/src/main/assets/public','ios/App/App/public'])
    assert.deepEqual(await fs.readFile(path.join(root,target,relative)),bytes,`Run pnpm sync: stale ${target}/${relative}`);
   files++;
  }
 }
}
await walk(path.join(root,'www'));
for(const match of html.matchAll(/(?:src|href)="([^"#?]+)(?:\?[^"#]*)?"/g)){
 const value=match[1];
 if(value.startsWith('/')||/^[a-z]+:/i.test(value))continue;
 assert.ok((await fs.stat(path.join(root,'www',value))).isFile(),value);
}
const android=await fs.readFile(path.join(root,'android/app/src/main/AndroidManifest.xml'),'utf8');
assert.match(android,/allowBackup="false"/);assert.match(android,/usesCleartextTraffic="false"/);
assert.match(android,/FOREGROUND_SERVICE_MEDIA_PLAYBACK/);assert.match(android,/BlackstonePlaybackService/);
const scene=await fs.readFile(path.join(root,'ios/App/App/SceneDelegate.swift'),'utf8');
assert.match(scene,/rootViewController = MainViewController\(\)/);
const info=await fs.readFile(path.join(root,'ios/App/App/Info.plist'),'utf8');
assert.match(info,/<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>/);
console.log(`PASS: ${files} bundled UI files match both platforms; native bridge order, private/media exclusions and platform registration. Not a platform build.`);
