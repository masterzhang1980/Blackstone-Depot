// A route-independent control bar: opening/closing the panel never navigates.
export function installListeningDock({audio,episode,english,togglePlayback}) {
  const bar=document.createElement('section');bar.className='native-listening-dock';bar.hidden=true;
  bar.innerHTML='<button class="native-dock-expand" type="button"><span class="native-dock-title"></span><span class="native-dock-track"><i></i></span></button><button class="native-dock-play" type="button">▶</button>';
  const sheet=document.createElement('dialog');sheet.className='native-player-sheet';
  sheet.innerHTML='<button class="native-sheet-close" type="button">×</button><small>BLACKSTONE RADIO</small><h2></h2><div class="native-sheet-times"><span></span><span></span></div><input type="range" min="0" max="100" step="0.01"><button class="native-sheet-play" type="button">▶</button><p role="status"></p>';
  document.body.append(bar,sheet);
  const title=bar.querySelector('.native-dock-title'),needle=bar.querySelector('i'),toggle=bar.querySelector('.native-dock-play');
  const expand=bar.querySelector('.native-dock-expand'),close=sheet.querySelector('.native-sheet-close'),range=sheet.querySelector('input');
  let started=false,dragging=false,lastEpisode='';
  const time=value=>Number.isFinite(value)?Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0'):'--:--';
  function render(){
    const en=english(),row=episode(audio._episodeId),valid=!!row&&Number.isFinite(audio.duration)&&audio.duration>0;
    if(lastEpisode!==audio._episodeId){started=false;lastEpisode=audio._episodeId;}
    if(!audio.paused)started=true;
    if(audio.ended||!audio.src)started=false;
    bar.hidden=!started||!row||location.hash.startsWith('#radio')||location.hash.split('?')[0]==='#home';
    document.documentElement.classList.toggle('native-has-dock',!bar.hidden);
    const names={blackstone:['黑石精选','Select'],jazz:['爵士','Jazz'],hiphop:['电子嘻哈','Electronic / Hip-hop'],retro:['复古流行','Retro'],instrumental:['纯音乐','Instrumental']};
    const station=names[row?.channel]?.[en?1:0]||(en?'Blackstone':'黑石电台');
    const label=row?(en?station+' · Episode '+row.number:station+' · 第'+row.number+'期'):(en?'Now playing':'正在播放');
    title.textContent=label;sheet.querySelector('h2').textContent=label;
    const action=audio.paused?(en?'Play':'播放'):(en?'Pause':'暂停');
    for(const button of [toggle,sheet.querySelector('.native-sheet-play')]){button.textContent=audio.paused?'▶':'Ⅱ';button.setAttribute('aria-label',action);}
    expand.setAttribute('aria-label',en?'Expand player':'展开播放器');close.setAttribute('aria-label',en?'Collapse player':'收起播放器');
    const progress=valid?Math.max(0,Math.min(100,audio.currentTime/audio.duration*100)):0;
    needle.style.width=progress+'%';range.disabled=!valid;
    if(!dragging)range.value=String(progress);
    range.setAttribute('aria-label',en?'Episode progress':'整期节目进度');
    const times=sheet.querySelectorAll('.native-sheet-times span');times[0].textContent=time(audio.currentTime);times[1].textContent=time(audio.duration);
    sheet.querySelector('[role="status"]').textContent=audio.error?(en?'Playback interrupted. Try again.':'播放中断，请重试。'):audio.buffering?(en?'Buffering…':'正在缓冲…'):'';
  }
  async function play(){try{await togglePlayback();}catch{}render();}
  toggle.addEventListener('click',play);sheet.querySelector('.native-sheet-play').addEventListener('click',play);
  expand.addEventListener('click',()=>{render();if(!sheet.open)sheet.showModal();});close.addEventListener('click',()=>sheet.close());
  range.addEventListener('pointerdown',()=>{dragging=true;});
  range.addEventListener('input',()=>{if(Number.isFinite(audio.duration))audio.currentTime=audio.duration*Number(range.value)/100;});
  range.addEventListener('change',()=>{dragging=false;render();});range.addEventListener('pointercancel',()=>{dragging=false;});
  for(const event of ['timeupdate','play','pause','ended','error','loadedmetadata'])audio.addEventListener(event,render);
  window.addEventListener('hashchange',()=>{if(sheet.open)sheet.close();render();});
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  render();
}
