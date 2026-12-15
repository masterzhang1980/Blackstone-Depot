// The native player owns audio. This panel only moves its existing transport controls.
const symbols = {
  sound: '<path d="M3 9h4l5-4v14l-5-4H3z M16 9a5 5 0 010 6 M19 6a9 9 0 010 12"/>',
  silent: '<path d="M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20 15A9 9 0 019 3a9 9 0 1011 12z"/>'
};
const clamp = n => Math.min(100, Math.max(0, Math.round(n)));
const panels = new WeakMap();
function rotary(kind, initial, change) {
  const box=document.createElement('div');
  box.className='rotary rotary-'+kind;
  box.setAttribute('translate','no');
  const volume=kind==='volume';
  const ticks=Array.from({length:41},(_,i)=>'<i style="transform:rotate('+(-135+i*6.75)+'deg)"></i>').join('');
  box.innerHTML='<div class="rotary-ring" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-orientation="vertical">'+
    '<div class="rotary-marks" aria-hidden="true">'+ticks+'</div>'+
    '<div class="rotary-grip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg><b></b></div></div>'+
    '<button type="button" class="rotary-read"><span></span><output></output></button>';
  const [ring,button]=box.children, marks=ring.firstElementChild.children;
  const icon=ring.querySelector('svg'),readout=button.querySelector('output');
  let value=initial,last=initial||60,drag,en=false;
  function paint(){
    const label=volume?(en?'Volume':'音量'):(en?'Light':'灯光');
    const toggle=volume?(en?['Unmute','Mute']:['恢复音量','静音']):(en?['Light on','Light off']:['开灯','关灯']);
    ring.setAttribute('aria-label',label);
    ring.setAttribute('aria-valuenow',value);
    ring.setAttribute('aria-valuetext',value+'%');
    button.setAttribute('aria-label',toggle[Number(value>0)]);
    button.firstElementChild.textContent=label;
    readout.textContent=value+'%';
    const name=volume?(value?'sound':'silent'):(value?'light':'moon');
    if(icon.dataset.name!==name){icon.innerHTML=symbols[name];icon.dataset.name=name;}
    ring.style.setProperty('--angle',(-135+2.7*value)+'deg');
    for(let i=0;i<marks.length;i++)marks[i].classList.toggle('lit',value>0&&i*2.5<=value);
  }
  function update(n){
    n=clamp(n);
    if(value===n)return;
    value=n;if(n)last=n;
    paint();change(value);
  }
  button.onclick=()=>update(value?0:last);
  ring.onpointerdown=e=>{
    if(drag||e.button!==0)return;
    ring.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:value};
  };
  ring.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    const dx=e.clientX-drag.x,dy=drag.y-e.clientY;
    if(!drag.axis&&Math.max(Math.abs(dx),Math.abs(dy))>3)drag.axis=Math.abs(dx)>Math.abs(dy)?'x':'y';
    if(drag.axis)update(drag.start+(drag.axis==='x'?dx:dy)*.7);
  };
  ring.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.axis){
      const rect=ring.getBoundingClientRect(),x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2;
      if(Math.hypot(x,y)<rect.width*.35)button.click();
      else update(50+Math.atan2(x,-y)*180/Math.PI/2.7);
    }
    drag=null;
  };
  ring.onlostpointercapture=ring.onpointercancel=e=>{if(e.pointerId===drag?.id)drag=null;};
  ring.onkeydown=e=>{
    const values={ArrowUp:value+2,ArrowRight:value+2,ArrowLeft:value-2,ArrowDown:value-2,Home:0,End:100,PageUp:value+10,PageDown:value-10};
    if(Object.hasOwn(values,e.key)){e.preventDefault();update(values[e.key]);}
    if(e.key===' '||e.key==='Enter'){e.preventDefault();button.click();}
  };
  return {box,language(english){en=english;paint();}};
}

export function mountReceiver(panel,audio,storage,english) {
  if(!panel)return;
  if(!panels.has(panel)){
    const find=s=>panel.querySelector(s);
    const screen=find('.dial'),picker=find('.episode-picker'),time=find('.episode-time-toggle');
    const station=find('.station-name'),title=find('.station-theme'),play=find('.play-circle');
    const timeline=find('.episode-timeline'),scale=find('.frequency-dial');
    panel.classList.add('app-receiver');
    const head=document.createElement('div');
    head.className='receiver-mast';
    head.innerHTML='<img width="28" height="28" src="assets/brand-tile-v4.svg" alt=""><span translate="no">BLACKSTONE RADIO</span><i aria-hidden="true"></i>';
    head.append(find('#player-status'));
    panel.prepend(head);
    const top=document.createElement('div'),story=document.createElement('div');
    top.className='receiver-station';top.append(station,picker);
    story.className='receiver-show';
    story.append(title,time);
    find('.timeline-actions').remove();
    screen.replaceChildren(top,story,timeline,scale);
    play.classList.add('receiver-transport');
    const volume=rotary('volume',clamp(audio.volume*100),v=>{audio.volume=v/100;});
    const saved=storage.get('receiver-light',75);
    const initial=Number.isFinite(saved)?clamp(saved):75;
    function light(v){panel.style.setProperty('--beam',String(v/75));}
    const lamp=rotary('lamp',initial,v=>{light(v);storage.set('receiver-light',v);});
    light(initial);
    screen.after(volume.box,play,lamp.box);
    panels.set(panel,[volume,lamp]);
  }
  for(const knob of panels.get(panel))knob.language(english);
}
