import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=fileURLToPath(new URL('../',import.meta.url));
const sharp=require(process.env.BLACKSTONE_SHARP_MODULE||'sharp');
const source=await fs.readFile(path.resolve(root,'../web/assets/brand-tile-v4.svg'));
const icon=path.join(root,'ios/App/App/Assets.xcassets/AppIcon.appiconset');await fs.mkdir(icon,{recursive:true});
await sharp(source).resize(1024,1024).flatten({background:'#ff6b1a'}).png().toFile(path.join(icon,'AppIcon-1024.png'));
await fs.writeFile(path.join(icon,'Contents.json'),JSON.stringify({images:[{filename:'AppIcon-1024.png',idiom:'universal',platform:'ios',size:'1024x1024'}],info:{author:'xcode',version:1}},null,2)+'\n');
const res=path.join(root,'android/app/src/main/res');
for(const [density,size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})){
 const dest=path.join(res,'mipmap-'+density);await fs.mkdir(dest,{recursive:true});
 for(const name of ['ic_launcher','ic_launcher_round'])await sharp(source).resize(size,size).png().toFile(path.join(dest,name+'.png'));
}
// Keep the entire brand mark within Android adaptive-icon safe bounds.
await fs.mkdir(path.join(res,'drawable-nodpi'),{recursive:true});
const inset=await sharp(source).resize(360,360).png().toBuffer();
await sharp({create:{width:648,height:648,channels:4,background:'#ff6b1a'}}).composite([{input:inset,gravity:'centre'}]).png().toFile(path.join(res,'drawable-nodpi/blackstone_launcher_foreground.png'));
const adaptive='<?xml version="1.0" encoding="utf-8"?><adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/blackstone_icon_background"/><foreground android:drawable="@drawable/blackstone_launcher_foreground"/></adaptive-icon>\n';
await fs.mkdir(path.join(res,'mipmap-anydpi-v26'),{recursive:true});
for(const name of ['ic_launcher','ic_launcher_round'])await fs.writeFile(path.join(res,'mipmap-anydpi-v26',name+'.xml'),adaptive);
await fs.writeFile(path.join(res,'values/blackstone_icon_colors.xml'),'<?xml version="1.0" encoding="utf-8"?><resources><color name="blackstone_icon_background">#ff6b1a</color></resources>\n');
console.log('Generated native icons from the existing official Blackstone SVG logo.');
