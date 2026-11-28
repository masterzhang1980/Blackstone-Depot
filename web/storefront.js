(() => {
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let snapshot={episodes:[],products:[],managedChannels:[]},ready=false,error=false;
  const localeText=(row,field,en)=>en?(row[field+'En']||row[field]):row[field];
  window.BlackstoneContent={
    get data(){return snapshot;},
    ready:()=>ready,
    async load(){
      try{let d;if(window.BlackstoneNative)d=await window.BlackstoneNative.fetchContent();else{const r=await fetch('/api/content',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw new Error('unavailable');d=await r.json();}if(!Array.isArray(d.episodes)||!Array.isArray(d.products))throw new Error('format');snapshot=d;ready=true;error=false;return snapshot;}
      catch{error=true;return null;}
    },
    store(en){
      const t=(zh,english)=>en?english:zh;
      return `<section class="inner-page blackstone-store" translate="no"><a href="#radio" class="return-link">← ${t('返回电台','Back to radio')}</a><p class="eyebrow">BLACKSTONE / STORE</p><h1>${t('好东西，慢慢来。','Good things, in good time.')}</h1><p class="intro">${t('唱片、书籍、日常物件，也有可以带走的数字内容。','Records, books, everyday objects, and digital editions.')}</p>${!ready?`<p class="store-empty">${error?t('商店暂时未连接，请稍后刷新。','The store is currently unavailable. Please refresh later.'):t('正在加载商店…','Loading the store…')}</p>`:!snapshot.products.length?`<div class="store-empty"><span>COMING SOON</span><p>${t('第一批好东西，正在准备。','Our first collection is on its way.')}</p></div>`:`<div class="store-grid">${snapshot.products.map((p,i)=>{
        const title=localeText(p,'title',en),description=localeText(p,'description',en),fulfillment=localeText(p,'fulfillment',en),price=new Intl.NumberFormat(en?'en-US':'zh-CN',{style:'currency',currency:p.currency}).format(p.price/100);
        return `<article class="store-item">${p.cover?`<img class="store-art" src="${esc(p.cover)}" alt="${esc(title)}" loading="lazy">`:`<div class="store-art store-number"><small>BLACKSTONE / OBJECT</small><strong>${String(i+1).padStart(3,'0')}</strong></div>`}<div class="store-item-copy"><small>${p.type==='physical'?t('实体商品','PHYSICAL'):t('数字内容','DIGITAL')}</small><h2>${esc(title)}</h2><p>${esc(description)}</p><strong class="store-price">${esc(price)}</strong><details><summary>${t('配送与交付说明','Shipping & delivery')}</summary><p>${esc(fulfillment)}</p></details>${p.availability==='soldout'?`<span class="store-unavailable">${t('暂时售罄','Sold out')}</span>`:p.checkoutUrl?`<a class="line-button store-checkout" href="${esc(p.checkoutUrl)}" target="_blank" rel="noopener noreferrer">${t('前往安全结账 ↗','Secure checkout ↗')}</a>`:`<span class="store-unavailable">${t('购买即将开放','Purchasing opens soon')}</span>`}</div></article>`;
      }).join('')}</div>`}</section>`;
    }
  };
})();
