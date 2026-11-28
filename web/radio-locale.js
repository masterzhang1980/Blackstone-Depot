/* Only station UI goes through this dictionary. Never translate editable fields or listener content. */
window.BlackstoneRadioLocale=(()=>{
 const words=window.BlackstoneWords;
 const tokens=Object.keys(words).sort((a,b)=>b.length-a.length).map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 const pattern=new RegExp(tokens.join('|'),'g');
 function translate(s){return words[s]||s.replace(/^查看(\d+)条回复$/,'View replies ($1)').replace(/^展开其他(\d+)条留言 ↓$/,'Show $1 more ↓').replace(/第(\d+)期/g,'Ep. $1').replace(pattern,key=>words[key]);}
 const cache=new WeakMap();
 function update(node,key,read,write,en){let record=cache.get(node);if(!record){record={};cache.set(node,record);}const value=read(),prev=record[key];const original=prev&&value===prev.shown?prev.original:value;const shown=en?translate(original):original;if(shown!==value)write(shown);record[key]={original,shown};}
 function apply(root,en){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let node;
  while((node=walker.nextNode())){const el=node.parentElement;if(!el||el.closest('script,style,textarea,[translate="no"],.post-meta,.post p,.reply,.creator-account,#radio-language'))continue;
    update(node,'text',()=>node.nodeValue,v=>node.nodeValue=v,en);}
  for(const el of root.querySelectorAll('[title],[aria-label],[placeholder],[alt]')){if(el.closest('#radio-language,[translate="no"]'))continue;for(const a of ['title','aria-label','placeholder','alt'])if(el.hasAttribute(a))update(el,a,()=>el.getAttribute(a),v=>el.setAttribute(a,v),en);}
 }
 return {translate,apply};
})();
