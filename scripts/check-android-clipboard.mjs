// Exercise the real Java bridge validator with messages produced by the web share module.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const context={URLSearchParams};context.window=context;
for(const file of ['ui-en.js','catalog.js','station-sharing.js']){
  vm.runInNewContext(fs.readFileSync(path.join(root,'web',file),'utf8'),context);
}
const {stationURL,makeShareText}=context.BlackstoneSharing;
const messages=context.BlackstoneCatalog.channels.flatMap(channel=>[x=>x,x=>context.BlackstoneWords[x]||x].map(ui=>
  makeShareText({name:channel.name,title:channel.title,period:'第001期',url:stationURL(channel.id,'001')},ui)));
const jdk=process.env.JAVA_HOME||path.join(root,'native-app/.toolchain/java/jdk-21.0.13.1+2/Contents/Home');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'station-clipboard-'));
try{
  const options={stdio:'inherit',cwd:path.join(root,'native-app/android-support')};
  execFileSync(path.join(jdk,'bin/javac'),['-encoding','UTF-8','-d',out,'src/main/java/net/blkstone/radio/StationClipboard.java','tests/StationClipboardTest.java'],options);
  execFileSync(path.join(jdk,'bin/java'),['-cp',out,'net.blkstone.radio.StationClipboardTest',...messages],options);
}finally{fs.rmSync(out,{force:true,recursive:true});}
