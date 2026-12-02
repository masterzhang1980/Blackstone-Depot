const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function load(name){const context={module:{exports:{}},exports:{},URLSearchParams,Uint8Array};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web',name),'utf8'),context);return context.module.exports;}
const {stationURL,makePoster,create}=load('station-sharing.js');
const qrcode=load('qrcode.js');

const station={id:'hiphop',name:'嘻哈频道',title:'Tonight',period:'第002期',episode:'002'};
function fixture(options={}){
  const elements=new Map(),events=[];
  const root={querySelector(selector){
    if(!elements.has(selector))elements.set(selector,{hidden:false,textContent:'',value:'',focus(){events.push('focus');},select(){events.push('select');},click(){events.push('download');}});
    return elements.get(selector);
  }};
  const ctx={fillRect(){},fillText(){},measureText(text){return {width:text.length*25};}};
  const document={createElement(){return {getContext(){if(options.noCanvas)throw Error('no canvas');return ctx;},toDataURL(){return 'data:image/png;base64,iVBORw0KGgo=';}};}};
  const navigator={userAgent:options.wechat?'MicroMessenger':'Chrome',...options.navigator};
  const controller=create({root,document,navigator,native:options.native,qrcode,File:options.File||null,atob:base64=>Buffer.from(base64,'base64').toString('binary')});
  controller.open(station);
  return {controller,events,element:selector=>root.querySelector(selector),feedback:()=>root.querySelector('#share-feedback').textContent};
}
test('only the public station and episode enter the shared URL',()=>{
  assert.equal(stationURL('hiphop','002'),'https://blkstone.net/#radio?channel=hiphop&episode=002');
  assert.equal(stationURL('jazz',null),'https://blkstone.net/#radio?channel=jazz');
  assert.equal(new URLSearchParams(stationURL('jazz&token=private','001').split('?')[1]).get('channel'),'jazz&token=private');
});
test('poster QR encodes the same URL with a four-module quiet zone',()=>{
  const paints=[],texts=[];let encoded;
  const ctx={fillStyle:'',fillRect(...rect){paints.push({color:this.fillStyle,rect});},fillText(...text){texts.push(text);},measureText(text){return {width:text.length*25};}};
  let size;
  const png=makePoster({...station,url:stationURL(station.id,station.episode)},{qrcode:(...args)=>{
    const qr=qrcode(...args),add=qr.addData;qr.addData=text=>{encoded=text;add(text);};return qr;
  },document:{createElement(){return {getContext:()=>ctx,toDataURL(){size=[this.width,this.height];return 'data:image/png;base64,PNG';}};}}});
  assert.equal(encoded,stationURL('hiphop','002'));assert.deepEqual(size,[720,960]);assert.match(png,/^data:image\/png/);
  const white=paints.find(p=>p.color==='#fff').rect;
  const black=paints.filter(p=>p.color==='#111');assert.ok(black.length>100);
  const cell=black[0].rect[2];assert.equal(black[0].rect[0]-white[0],4*cell);assert.equal(black[0].rect[1]-white[1],4*cell);
  assert.ok(texts.some(t=>t[0]==='扫码，听这一期'));
});
test('Android WeChat button invokes package-scoped poster bridge and never claims delivery',async()=>{
  const sent=[];const f=fixture({native:{sharePoster:async payload=>sent.push(payload)}});
  await f.controller.share('wechat');assert.equal(sent.length,1);assert.equal(sent[0].wechat,true);assert.equal(sent[0].png,'iVBORw0KGgo=');
  assert.match(f.feedback(),/已打开分享界面/);assert.doesNotMatch(f.feedback(),/已发送|发送成功/);
});
test('web uses system share; WeChat browser shows its real menu path',async()=>{
  const sent=[];const f=fixture({navigator:{share:async payload=>sent.push(payload)}});
  await f.controller.share('wechat');assert.equal(sent[0].url,stationURL('hiphop','002'));
  const wx=fixture({wechat:true,navigator:{share:async()=>assert.fail('WeChat must use its menu')}});
  await wx.controller.share('wechat');assert.match(wx.feedback(),/右上角/);
});
test('Moments shows a scannable poster, with save and file share fallbacks',async()=>{
  const f=fixture();await f.controller.share('timeline');assert.equal(f.element('#share-poster-panel').hidden,false);
  assert.equal(f.element('#share-card').hidden,true);await f.controller.share('poster');assert.match(f.feedback(),/长按海报/);
  await f.controller.share('save');assert.deepEqual(f.events,['download']);
  const wx=fixture({wechat:true});await wx.controller.share('save');assert.deepEqual(wx.events,[]);assert.match(wx.feedback(),/长按/);
});
test('image file sharing does not lose user activation to asynchronous poster creation',async()=>{
  const sent=[];class File{constructor(bytes,name,options){this.name=name;this.type=options.type;}}
  const f=fixture({File,navigator:{canShare:payload=>payload.files?.[0].type==='image/png',share:payload=>{sent.push(payload);return Promise.resolve();}}});
  const result=f.controller.share('poster');assert.equal(sent.length,1);assert.equal(sent[0].files[0].name,'blackstone-radio.png');await result;
});
test('a browser without File construction still retains the poster and native sharing',async()=>{
  class File{constructor(){throw Error('unsupported');}}
  const sent=[];const f=fixture({File,native:{sharePoster:async payload=>sent.push(payload)}});
  await f.controller.share('wechat');assert.equal(sent.length,1);
  await f.controller.share('timeline');assert.equal(f.element('#share-poster-image').hidden,false);
});
test('gallery completion and cancellation stay distinct',async()=>{
  const f=fixture({native:{savePoster:async()=>({gallery:true})}});
  await f.controller.share('save');assert.match(f.feedback(),/已保存到相册/);
  const cancelled=fixture({native:{savePoster:async()=>{throw Error('Save cancelled');}}});
  await cancelled.controller.share('save');assert.match(cancelled.feedback(),/已取消/);assert.doesNotMatch(cancelled.feedback(),/已保存/);
});
test('clipboard refusal selects a visible link; native saves report only actual completion',async()=>{
  const f=fixture({navigator:{clipboard:{writeText:async()=>{throw Error('denied');}}}});
  await f.controller.share('copy');assert.deepEqual(f.events,['focus','select']);assert.match(f.feedback(),/长按/);
  const calls=[];const n=fixture({native:{copyText:async text=>calls.push(text),savePoster:async png=>calls.push(png)}});
  await n.controller.share('copy');await n.controller.share('save');assert.deepEqual(calls,[stationURL('hiphop','002'),'iVBORw0KGgo=']);assert.match(n.feedback(),/已保存到所选位置/);
});
test('cancel, missing WeChat and failed canvas remain actionable',async()=>{
  const cancelled=fixture({navigator:{share:async()=>{throw Object.assign(Error('user'),{name:'AbortError'});}}});
  await cancelled.controller.share('wechat');assert.match(cancelled.feedback(),/已取消/);
  const missing=fixture({native:{sharePoster:async()=>{throw Error('not installed');}}});
  await missing.controller.share('wechat');assert.match(missing.feedback(),/复制链接/);assert.equal(missing.element('#share-poster-panel').hidden,false);
  const failed=fixture({noCanvas:true});await failed.controller.share('timeline');assert.match(failed.feedback(),/海报生成失败/);assert.equal(failed.element('#share-poster-actions').hidden,true);
});
