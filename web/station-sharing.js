/* Station links and locally generated posters. No audio or account data is shared. */
(function(scope,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else scope.BlackstoneSharing=api;
})(typeof window==='object'?window:this,function(){
  'use strict';
  const origin='https://blkstone.net/';
  function stationURL(channel,episode){
    const params=new URLSearchParams({channel});
    if(episode)params.set('episode',episode);
    return origin+'#radio?'+params;
  }
  function makeShareText(data,ui=s=>s){
    const episode=[data.period,data.title].filter(Boolean).map(ui).join(' · ').replace(/[\r\n]+/g,' ');
    return [data.url,ui('黑石电台')+' · '+ui(data.name),episode,ui('幸好还有音乐，一起听十分钟，晚点再睡吧')].filter(Boolean).join('\n');
  }
  function makePoster(data,{document,qrcode}){
    const canvas=document.createElement('canvas');canvas.width=720;canvas.height=960;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('CANVAS_UNAVAILABLE');
    ctx.fillStyle='#191b1b';ctx.fillRect(0,0,720,960);
    ctx.fillStyle='#ecab79';ctx.font='18px sans-serif';ctx.fillText('BLACKSTONE RADIO / '+data.period,48,65,624);
    ctx.fillStyle='#eee9df';ctx.font='bold 68px sans-serif';ctx.fillText('黑石电台',48,182);
    ctx.font='32px sans-serif';ctx.fillText(data.name,48,255,624);
    ctx.fillStyle='#ecab79';ctx.fillRect(48,300,624,2);
    ctx.fillStyle='#d4d0c7';ctx.font='25px sans-serif';
    // Bound every line, including user-published episode titles.
    const chars=Array.from(data.title||'');let line='',row=0;
    for(const char of chars){
      if(ctx.measureText(line+char).width>610){ctx.fillText(line,48,365+row*39);line=char;if(++row===2)break;}else line+=char;
    }
    if(row<2)ctx.fillText(line,48,365+row*39);
    ctx.font='25px sans-serif';ctx.fillText('幸好还有音乐，一起听十分钟。',48,485);
    ctx.fillStyle='#a5aaa0';ctx.font='22px sans-serif';ctx.fillText('晚点再睡吧。',48,530);
    const qr=qrcode(0,'M');qr.addData(data.url);qr.make();
    const count=qr.getModuleCount(),cell=Math.floor(258/(count+8)),size=(count+8)*cell,x=48,y=615;
    ctx.fillStyle='#fff';ctx.fillRect(x,y,size,size);ctx.fillStyle='#111';
    for(let r=0;r<count;r++)for(let c=0;c<count;c++)if(qr.isDark(r,c))ctx.fillRect(x+(c+4)*cell,y+(r+4)*cell,cell,cell);
    ctx.fillStyle='#eee9df';ctx.font='24px sans-serif';ctx.fillText('扫码，听这一期',345,696);
    ctx.fillStyle='#a5aaa0';ctx.font='20px sans-serif';ctx.fillText('也可以长按识别二维码',345,737);
    ctx.fillText('blkstone.net',345,788);
    ctx.fillStyle='#ecab79';ctx.font='18px sans-serif';ctx.fillText('就知道你睡不着。',48,914);
    return canvas.toDataURL('image/png');
  }
  function create({root,native,ui=s=>s,document=window.document,navigator=window.navigator,qrcode=window.qrcode,File=window.File,atob=window.atob}){
    const $=selector=>root.querySelector(selector),feedback=text=>{$('#share-feedback').textContent=ui(text);};
    const wechat=/MicroMessenger/i.test(navigator.userAgent||'');
    let data,shareText='',poster='',file=null,busy=false;
    function showPoster(){
      $('#share-card').hidden=true;$('#share-poster-panel').hidden=false;
      $('#share-poster-image').hidden=!poster;$('#share-poster-actions').hidden=!poster;
      feedback(poster?'将海报分享或保存到手机，再在微信朋友圈选图发布；朋友可识别二维码进入这一期。':'海报生成失败，请复制收听链接发给微信好友。');
    }
    return {
      open(channel){
        data={...channel,url:stationURL(channel.id,channel.episode)};poster='';file=null;
        shareText=makeShareText(data,ui);$('#share-text').value=shareText;
        $('#share-link').value=data.url;$('#share-card').hidden=false;$('#share-poster-panel').hidden=true;
        try{
          poster=makePoster(data,{document,qrcode});
          $('#share-poster-image').src=poster;
          $('#share-poster-download').href=poster;
          $('#share-poster-download').download='blackstone-'+data.id+'-'+(data.episode||'radio')+'.png';
        }catch{poster='';}
        if(poster&&File)try{const bytes=Uint8Array.from(atob(poster.split(',')[1]),c=>c.charCodeAt(0));file=new File([bytes],'blackstone-radio.png',{type:'image/png'});}catch{file=null;}
        feedback('文案和链接已生成，复制后打开微信粘贴给好友。');
      },
      async share(kind){
        if(!data||busy)return;
        if(kind==='timeline'){showPoster();return;}
        if(kind==='copy'||kind==='copy-text'){
          const fullText=kind==='copy-text',text=fullText?shareText:data.url;
          try{
            if(native?.copyText)await native.copyText(text);
            else if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);
            else throw new Error('NO_CLIPBOARD');
            feedback(fullText?'已复制文案和链接，打开微信粘贴给好友。':'已复制收听链接，打开微信粘贴给好友。');
          }catch{
            const field=$(fullText?'#share-text':'#share-link');field.focus();field.select();
            feedback(fullText?'请长按上方文案全选复制，再到微信粘贴给好友。':'请长按上方链接复制，再到微信粘贴给好友。');
          }
          return;
        }
        if(kind==='wechat'&&wechat){feedback('请点微信右上角“…”→“发送给朋友”。分享到朋友圈请使用二维码海报。');return;}
        if(!['wechat','system','poster','save'].includes(kind))return;
        busy=true;
        try{
          if(kind==='save'){
            if(!poster)throw new Error('NO_POSTER');
            if(native?.savePoster){const saved=await native.savePoster(poster.split(',')[1]);feedback(saved?.gallery?'海报已保存到相册，可打开微信朋友圈选图发布。':'海报已保存到所选位置，可到微信朋友圈选图发布。');}
            else if(wechat)feedback('请长按海报，选择“保存图片”，再到微信朋友圈选图发布。');
            else{$('#share-poster-download').click();feedback('已请求下载海报；手机也可以长按海报保存图片。');}
          }else if(native?.sharePoster&&(kind==='wechat'||kind==='poster')&&poster){
            await native.sharePoster({png:poster.split(',')[1],title:data.name,wechat:kind==='wechat'});
            feedback('已打开分享界面，请在微信中选择好友或朋友圈入口；如无朋友圈入口，可保存海报后选图发布。');
          }else if(kind==='poster'){
            if(file&&navigator.canShare?.({files:[file]})&&navigator.share){
              await navigator.share({files:[file],title:data.name});feedback('分享面板已关闭；是否发送请以微信内结果为准。');
            }else feedback('请点“保存海报”，或长按海报保存图片，再到微信朋友圈选图发布。');
          }else if(native?.share||navigator.share){
            await (native?.share||(payload=>navigator.share(payload)))({title:'黑石电台 · '+data.name,text:'幸好还有音乐，一起听十分钟，晚点再睡吧',url:data.url});
            feedback('分享面板已关闭；是否发送请以微信内结果为准。');
          }else feedback('当前浏览器没有系统分享，请复制链接发给微信好友；朋友圈请使用二维码海报。');
        }catch(error){
          if(error?.name==='AbortError'||/cancel/i.test(error?.message||''))feedback('已取消分享，可以重新选择。');
          else if(kind==='wechat'){showPoster();feedback('暂时无法打开微信分享，请复制链接，或保存海报后到微信分享。');}
          else feedback('暂时无法打开分享，请复制链接或保存海报后到微信分享。');
        }finally{busy=false;}
      }
    };
  }
  return {stationURL,makeShareText,makePoster,create};
});
