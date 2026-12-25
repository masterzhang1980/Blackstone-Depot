import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=fileURLToPath(new URL('../',import.meta.url)),web=path.resolve(root,'../web'),out=path.join(root,'www');
// This directory is generated. Never carry stale test media or admin assets into an App.
await fs.rm(out,{recursive:true,force:true});
await fs.mkdir(out,{recursive:true});
const html=await fs.readFile(path.join(web,'index.html'),'utf8');
const splash=html.match(/<template id="brand-splash-template">([\s\S]*?)<\/template>/)?.[1];
if(!splash?.includes('brand-splash'))throw new Error('Missing initial App splash');
const refs=[...html.matchAll(/(?:src|href)="([^"#?]+)(?:\?[^"#]*)?"/g)].map(m=>m[1]);
const allowed=new Set(refs.filter(name=>!name.includes('/')&&/\.(js|css)$/.test(name)));
for(const name of allowed)await fs.copyFile(path.join(web,name),path.join(out,name));
async function images(relative='assets'){
  for(const entry of await fs.readdir(path.join(web,relative),{withFileTypes:true})){
    if(entry.name==='continuous-test')continue;
    const child=path.join(relative,entry.name);
    if(entry.isDirectory())await images(child);
    else if(entry.isFile()&&/\.(svg|png|jpe?g|webp|avif|ico|txt)$/i.test(entry.name)){
      await fs.mkdir(path.dirname(path.join(out,child)),{recursive:true});await fs.copyFile(path.join(web,child),path.join(out,child));
    }
  }
}
await images();
await build({entryPoints:[path.join(root,'src/native-runtime.js')],bundle:true,format:'iife',target:['safari16','chrome120'],outfile:path.join(out,'native-runtime.js'),minify:false});
await fs.copyFile(path.join(root,'src/receiver.css'),path.join(out,'receiver.css'));
await fs.writeFile(path.join(out,'index.html'),html
  // First paint must already be the brand screen, before any bridge or network request.
  .replace('<html lang="zh-CN">','<html lang="zh-CN" class="native-app">')
  .replace('<div id="blackstone-app" data-channel="blackstone">','<div id="blackstone-app" data-channel="blackstone" data-page="home" class="phone-preview">')
  .replace('<button type="button" data-action="simple-mode"', '<a class="account-home-entry" href="#radio"><img src="assets/icons/house.svg" alt=""><span data-original="主页" data-en="Home">主页</span></a>\n      $&')
  .replace('<main id="main"></main>',`<main id="main">${splash}</main>`)
  .replace('<head>','<head>\n<meta name="blackstone-playback" content="protected">\n<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: https://blkstone.net; connect-src \'self\' https://blkstone.net; frame-src https://www.raiplay.it/iframe/video/2025/02/The-Last-Ride---Original-language---Il-Fattore-Umano---Puntata-del-24022025-38b51381-1883-4f67-8904-e637de519f40.html; media-src \'none\'; object-src \'none\'; base-uri \'self\'; form-action \'none\'">')
  .replace(/(<script defer src="app\.js[^>]+>)/,'<script defer src="native-runtime.js"></script>\n$1')
  .replace('</head>','<link rel="stylesheet" href="native.css">\n<link rel="stylesheet" href="receiver.css">\n</head>'));
await fs.writeFile(path.join(out,'native.css'),`.native-app .site-header{padding-top:env(safe-area-inset-top,0px)}
.native-app #blackstone-app.phone-preview{padding-top:var(--safe-area-inset-top,env(safe-area-inset-top,0px));padding-left:var(--safe-area-inset-left,env(safe-area-inset-left,0px));padding-right:var(--safe-area-inset-right,env(safe-area-inset-right,0px))}
.native-app #blackstone-app.phone-preview.is-simple{padding:0}
.native-app .mini-bottom-nav{padding-bottom:calc(9px + var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)));padding-left:max(10px,var(--safe-area-inset-left,env(safe-area-inset-left,0px)));padding-right:max(10px,var(--safe-area-inset-right,env(safe-area-inset-right,0px)))}
.native-app #main{overscroll-behavior-y:contain}
.native-app .site-footer{padding-bottom:calc(90px + env(safe-area-inset-bottom,0px))}
.native-app .prototype-controls,.native-app .auth-methods{display:none}
.native-app .community-listening{display:none!important}
.native-listening-dock[hidden]{display:none}
.native-listening-dock{position:fixed;z-index:54;bottom:calc(72px + env(safe-area-inset-bottom,0px));left:12px;right:12px;display:flex;align-items:center;gap:12px;background:#292b28;border:1px solid #55564e;border-radius:7px;box-shadow:0 6px 25px #0005;padding:8px 12px;color:#e3e3d9}
.native-dock-expand{display:flex;align-items:center;gap:18px;flex:1;min-width:0;text-align:left;border:0;background:none;color:inherit;min-height:36px;font-size:11px}
.native-dock-title{white-space:nowrap}.native-dock-track{flex:1;height:2px;background:#53554c}.native-dock-track i{display:block;height:2px;background:#eaaa76}
.native-dock-play{width:40px;height:38px;color:#f3b27f;background:none;border:0;font-size:18px}
.native-has-dock #main{padding-bottom:80px!important}
.native-player-sheet{position:fixed;inset:auto 0 0;margin:0;width:100%;max-width:none;max-height:85dvh;box-sizing:border-box;background:#242723;color:#e3e3d9;border:1px solid #57564c;border-radius:20px 20px 0 0;padding:38px 24px calc(28px + env(safe-area-inset-bottom,0px));font-family:-apple-system,'PingFang SC',sans-serif}
.native-player-sheet::backdrop{background:#0008}.native-player-sheet small{color:#bd9a79;font-size:10px;letter-spacing:2px}.native-player-sheet h2{font-size:21px;font-weight:400;margin:24px 0 35px}.native-sheet-close{position:absolute;right:16px;top:8px;width:44px;height:44px;background:none;color:inherit;border:0;font-size:25px}.native-player-sheet input{width:100%;accent-color:#e9a775;min-height:44px}.native-sheet-times{display:flex;justify-content:space-between;color:#b7b9ac;font-size:12px}.native-sheet-play{display:block;margin:20px auto;width:64px;height:64px;background:#36372e;color:#f3b27f;border:1px solid #81745e;border-radius:50%;font-size:22px}.native-player-sheet p{font-size:12px;color:#bdad99}
`);
console.log('Built local App UI; no audio, admin pages, passwords or production configuration bundled.');
