// VM/DOM and native bridge mocks only: no device, WebView, or audio-engine coverage.
// Run with: node scripts/check-native-ui.cjs (requires native-app dependencies).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const {build} = require('../native-app/node_modules/esbuild');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const id = '40a7c731-e9d8-441c-b68a-391709264140';
const second = 'd612d46b-fb6c-434a-8f6d-6a93722f5f00';
const now = Date.parse('2026-11-28T12:00:00+08:00');
const episode = (uuid = id, number = '001', channel = 'blackstone') => ({
  id: uuid, number, channel, title: 'Published episode '+number, description: 'Published description',
  host: 'Published host', cover: '', audio: '/api/radio/episode/'+uuid, fingerprint: uuid+':published',
});
const live = (extra = {}) => ({episodeId: id, position: 73, duration: 300, paused: false,
  loaded: true, ended: false, buffering: false, volume: .42, sleepDeadline: 0, ...extra});
const turn = () => new Promise(resolve => setImmediate(resolve));
const clone = value => JSON.parse(JSON.stringify(value));

async function bundleRuntime() {
  // Bundle the real adapter, dock and runtime. Substitute only Capacitor's device APIs.
  const result = await build({entryPoints: [path.join(root, 'native-app/src/native-runtime.js')],
    bundle: true, write: false, format: 'iife', platform: 'browser', logLevel: 'silent',
    plugins: [{name: 'mock-native-bridge', setup(builder) {
      builder.onResolve({filter: /^@capacitor\/(core|app|share)$/}, args => ({path: args.path, namespace: 'bridge'}));
      builder.onLoad({filter: /.*/, namespace: 'bridge'}, args => ({contents:
        args.path === '@capacitor/core'
          ? 'export const {Capacitor,CapacitorHttp,registerPlugin,SystemBars}=globalThis.__nativeTestBridge;'
          : args.path === '@capacitor/app'
            ? 'export const {App}=globalThis.__nativeTestBridge;'
            : 'export const {Share}=globalThis.__nativeTestBridge;'}));
    }}]});
  return result.outputFiles[0].text;
}

async function session(runtime, options = {}) {
  // Minimal session harness copied from check-web-playback.cjs; each VM owns its catalog/DOM.
  const elements = new Map(), listeners = new Map(), calls = [], requests = [], children = [], systemBars = [];
  const values = {...options.saved}, timers = new Map();
  let nextID = 0, interval, clock = now, nativeListener;
  let state = options.state ? clone(options.state) : {episodeId: '', position: 0, duration: 0, paused: true, loaded: false, sleepDeadline: 0};
  const bookmarks = {...options.bookmarks};
  const on = (name, callback) => listeners.set(name, [...listeners.get(name) || [], callback]);
  const emit = (name, event = {}) => {for (const callback of listeners.get(name) || []) callback(event);};
  const element = name => {
    if (!elements.has(name)) elements.set(name, {
      dataset: {}, innerHTML: '', textContent: '', value: '', hidden: false, style: {setProperty(key, value) {this[key]=value;}}, attributes: {},
      append() {}, prepend() {}, after() {}, remove() {}, replaceChildren() {},
      get children() {return [element(name+':ring'),element(name+':caption')];},
      get firstElementChild() {return element(name+':first');},
      classList: {values: new Set(), add(value) {this.values.add(value);}, remove(value) {this.values.delete(value);},
        contains(value) {return this.values.has(value);}, toggle(value, force) {
          if (force === undefined) force = !this.values.has(value);
          if (force) this.values.add(value); else this.values.delete(value);
        }},
      showModal() {this.open = true;}, close() {this.open = false;}, closest: () => null,
      setAttribute(key, value) {this.attributes[key] = value;}, removeAttribute(key) {delete this.attributes[key];},
      addEventListener: (event, callback) => on(name+':'+event, callback),
      querySelector: selector => element(name+':'+selector),
      querySelectorAll: selector => selector === '.native-sheet-times span' ? [element(name+':time0'), element(name+':time1')] : [],
    });
    return elements.get(name);
  };
  const main = element('main'), app = element('blackstone-app');
  element('brand-splash-template').innerHTML = read('web/index.html').match(/<template id="brand-splash-template">([\s\S]*?)<\/template>/)[1];
  Object.assign(element('audio'), {paused: true, currentTime: 0, duration: NaN, src: '',
    pause() {this.paused = true;}, load() {}, play() {this.paused = false; return Promise.resolve();}});
  app.querySelector = selector => ['#upload-form', '#review-form', '#listener-code-form'].includes(selector) ? null : element(selector);
  app.querySelectorAll = selector => selector === '[data-action="play"]' ? [element('play-button')] : [];
  let address = new URL((options.web ? 'https://blkstone.net/' : 'capacitor://localhost/index.html')+(options.search || '')+(options.hash || ''));
  const location = {
    get hash() {return address.hash;}, set hash(value) {address.hash = value;},
    get search() {return address.search;}, get href() {return address.href;}, get hostname() {return address.hostname;},
    replace(value) {address = new URL(value, address); emit('window:hashchange');},
  };
  const history = {replaceState(_state, _title, url) {address = new URL(url, address);}};
  const document = {documentElement: element('html'), body: {append(...nodes) {children.push(...nodes);}}, hidden: false,
    createElement: tag => element(tag+':'+(++nextID)), getElementById: element,
    createTreeWalker: () => ({nextNode: () => null}),
    querySelector: selector => selector === 'meta[name=blackstone-playback]' ? {content: 'protected'} : null,
    addEventListener: (event, callback) => on('document:'+event, callback)};
  const update = patch => {state = {...state, ...patch}; nativeListener?.({...state}); return {...state};};
  const plugin = {
    async addListener(name, callback) {assert.equal(name, 'playbackState'); nativeListener = callback; return {remove() {}};},
    async getState() {calls.push(['getState']); return {...state};},
    async load(payload) {calls.push(['load', clone(payload)]); return update({episodeId: payload.episodeId,
      position: payload.position ?? bookmarks[payload.episodeId] ?? 0, duration: 300, paused: true, loaded: true, ended: false, volume: payload.volume});},
    async play() {calls.push(['play']); return update({paused: false});},
    async pause() {calls.push(['pause']); return update({paused: true});},
    async stop() {calls.push(['stop']); return update({episodeId: '', position: 0, duration: 0, paused: true, loaded: false, sleepDeadline: 0});},
    async seek(payload) {calls.push(['seek', clone(payload)]); return update(payload);},
    async setVolume(payload) {calls.push(['volume', clone(payload)]); return update(payload);},
    async setSleepTimer(payload) {calls.push(['sleep', clone(payload)]); return update({sleepDeadline: payload.deadline});},
  };
  const content = {episodes: [episode(), episode(second, '002')], products: [], managedChannels: ['blackstone'], ...options.content};
  class TestDate extends Date {constructor(...args) {super(...(args.length ? args : [clock]));} static now() {return clock;}}
  class TestURL extends URL {}
  TestURL.createObjectURL = () => {throw new Error('Native UI must not create browser audio sources');};
  TestURL.revokeObjectURL = () => {};
  const context = vm.createContext({document, location, history, EventTarget, Event, FormData, URL: TestURL, URLSearchParams,
    Date: TestDate, Intl, NodeFilter: {SHOW_TEXT: 4}, navigator: {language: 'zh-CN'},
    MutationObserver: class {observe() {}},
    Audio: class {constructor() {throw new Error('Native UI must not construct HTML audio');}},
    fetch: async url => {
      if (!options.web) throw new Error('Unexpected WebView HTTP request: '+url);
      if (url === '/api/listener/config' && options.authGate) await options.authGate;
      const data = url === '/api/listener/config' ? {emailVerificationEnabled: true}
        : url === '/api/listener/session' ? {user: null}
        : url === '/api/content' ? {episodes: [], products: [], managedChannels: ['blackstone']}
        : url.startsWith('/api/community') ? {posts: [], moderators: {}, hasMore: false} : {};
      return {ok: true, status: 200, json: async () => clone(data)};
    },
    localStorage: {getItem: key => values[key] ?? null, setItem: (key, value) => {values[key] = value;}},
    setTimeout(callback, delay) {const key = ++nextID; timers.set(key, {callback, at: clock+delay}); return key;},
    clearTimeout: key => timers.delete(key), setInterval(callback) {
      // Playback and email cooldown now have separate interval callbacks.
      // A later cooldown interval must not replace the playback tick in this harness.
      const previous = interval;
      interval = previous ? () => {previous(); callback();} : callback;
      return ++nextID;
    },
    scrollTo() {}, addEventListener: (name, callback) => on('window:'+name, callback),
    dispatchEvent(event) {emit('window:'+event.type, event); return true;},
    __nativeTestBridge: {Capacitor: {isNativePlatform: () => true, getPlatform: () => 'android'},
      registerPlugin: name => {if(name==='BlackstoneSession')return {async read(){return {};},async save(){},async clear(){}};if(name==='BlackstoneUpdate')return {async ready(){},async stage(){return {status:'current'};},async openDownload(payload){calls.push(['download',payload]);}};if(name==='BlackstoneShare')return {async sharePoster(){},async savePoster(){},async copyText(){}};assert.equal(name, 'BlackstonePlayer'); return plugin;},
      CapacitorHttp: {
        async request(request) {
          requests.push(clone(request));
          const url = new URL(request.url);
          if (url.pathname === '/api/content') {
            if (options.contentGate) await options.contentGate;
            return options.contentFails ? {status: 503} : {status: 200, data: clone(content)};
          }
          if (url.pathname === '/api/listener/config' && options.authGate) await options.authGate;
          if (url.pathname === '/api/listener/config') return {status: 200, data: {
            emailVerificationEnabled: true, emailVerificationMethod: 'code', emailCodeLength: 6, emailCodeExpiresIn: 600,
          }};
          if (url.pathname === '/api/community')return {status:200,data:{posts:[],moderators:{},hasMore:false}};
          if(url.pathname==='/app-release.json')return {status:200,data:{schemaVersion:1,version:'v1.17',android:{available:true,versionName:'0.1.3',versionCode:4,url:'/downloads/blackstone-v1.17-android.apk',bytes:1024,sha256:'a'.repeat(64),minimumOS:'7.0',buildType:'release'}}};
          if (url.pathname === '/api/listener/session') return {status: 200, data: {user: options.listener || null}};
          if (url.pathname === '/api/inbox') return {status:200,data:{messages:[], unreadCount:0, hasMore:false}};
          assert.equal(url.pathname, '/api/native/radio/session'); assert.equal(request.method, 'POST');
          return {status: 200, data: {url: 'https://blkstone.net/api/native/radio/episode/'+request.data.episodeId,
            authorization: 'mock-native-session', expiresAt: clock+3600000}};
        }, async get() {throw new Error('Fixtures have no remote cover art');},
      }, SystemBars: {async hide() {systemBars.push('hidden');}}, App: {async getInfo(){return {id:'net.blkstone.radio',version:'0.1.3',build:'4'};},addListener(name, callback) {on('native:'+name, callback);}, minimizeApp() {}}, Share: {async share() {}},
    },
  });
  context.window = context;
  context.matchMedia = () => ({matches: !!options.mobile});
  // Preserve the actual web entry order. The native build inserts its bundle immediately before app.js.
  for (const [, filename] of read('web/index.html').matchAll(/<script defer src="([^"?]+)(?:\?[^"]*)?"/g)) {
    if (filename === 'app.js' && !options.web) vm.runInContext(runtime, context, {filename: 'native-runtime.bundle.js'});
    vm.runInContext(read('web/'+filename), context, {filename: 'web/'+filename});
  }
  const settle = async () => {
    for (let i = 0; i < 4; i++) {await turn(); await context.BlackstoneNative?.audio._serial;}
  };
  const ready = async () => {
    for (let i = 0; i < 20 && !interval; i++) await turn();
    assert.ok(interval, 'app startup must reach routing and playback tick'); await settle();
    if (!options.web && !options.inspectSplash && app.dataset.page === 'home') {result.tick(2000); await settle();}
  };
  const result = {calls, requests, values, systemBars, audio: context.BlackstoneNative?.audio || element('audio'), catalog: context.BlackstoneCatalog,
    nativeState: () => state, html: () => main.innerHTML, hash: () => location.hash,
    finish() {update({position: 300, ended: true, paused: true});},
    page: () => app.dataset.page, channel: () => app.dataset.channel, ready, settle,
    mutations: () => calls.filter(([name]) => name !== 'getState'),
    route(hash) {location.hash = hash; emit('window:hashchange');},
    toggle() {context.dispatchEvent(new Event('blackstone-toggle-playback'));},
    visibility(hidden) {document.hidden = hidden; emit('document:visibilitychange');},
    back() {emit('native:backButton');emit('window:hashchange');},
    foreground() {emit('native:appStateChange', {isActive: true});},
    dock: () => children.find(child => child.className === 'native-listening-dock'),
    tick(ms = 1000) {clock += ms; interval?.();
      for (const [id, timer] of [...timers]) if (timer.at <= clock && timers.delete(id)) timer.callback();
    },
  };
  if (!options.deferReady) await ready();
  return result;
}

(async () => {
  const runtime = await bundleRuntime();
  const check = (name, run) => test(name, {timeout: 3000}, run);
  await check('desktop, phone and preview web entries immediately open radio without a brand screen', async () => {
    for (const mobile of [false, true]) for (const hash of ['', '#home', '#unknown']) {
      const app = await session(runtime, {web: true, mobile, hash});
      assert.equal(app.page(), 'radio'); assert.equal(app.channel(), 'blackstone');
      assert.doesNotMatch(app.html(), /brand-splash/);
      app.tick(2000); await app.settle(); assert.equal(app.page(), 'radio');
    }
    const preview = await session(runtime, {web: true, search: '?preview=mini', hash: '#home'});
    assert.equal(preview.page(), 'radio'); assert.doesNotMatch(preview.html(), /brand-splash/);
    for (const hash of ['#account', '#community?channel=originals', '#radio?channel=jazz']) {
      const app = await session(runtime, {web: true, mobile: true, hash});
      assert.equal(app.page(), hash.slice(1).split('?')[0]); assert.doesNotMatch(app.html(), /brand-splash/);
    }
  });
  await check('phone pages share one heading with contextual back links; desktop keeps its own header', async () => {
    for (const options of [{}, {web: true, mobile: true}, {web: true}]) {
      const app = await session(runtime, {...options, hash: '#store'});
      for (const page of ['store', 'messages', 'cart', 'about', 'legal', 'publish']) {
        app.route('#'+page); await app.settle();
        const bars = app.html().match(/<header class="mobile-bar">.*?<\/header>/g) || [];
        if (options.web && !options.mobile) {assert.equal(bars.length, 0, page); continue;}
        assert.equal(bars.length, 1, page);
        const target = page==='cart' ? '#account' : '#radio';
        assert.ok(bars[0].includes(`href="${target}"`), page);
        assert.match(bars[0], /aria-label="[^"]+"/);
      }
    }
  });
  await check('phone articles start with the feed tabs and keep back and search together below', async () => {
    for (const options of [{}, {web: true, mobile: true}, {web: true}]) {
      const app = await session(runtime, {...options, hash: '#community?channel=listening'});
      const tabs = app.html().match(/<nav class="board-nav".*?<\/nav>/)?.[0];
      assert.ok(tabs);
      for (const fromAll of [true, false]) {
        app.route('#community?channel=listening&post=one'+(fromAll?'&from=all':'')); await app.settle();
        const html = app.html();
        assert.ok(html.includes(tabs));
        assert.equal((html.match(/data-action="community-search-toggle"/g)||[]).length,1);
        if (options.web && !options.mobile) {
          assert.match(html, /class="community-heading"/);
          assert.doesNotMatch(html, /thread-toolbar/);
          continue;
        }
        assert.doesNotMatch(html, /class="mobile-bar"|class="community-heading"/);
        assert.match(html, /class="board-nav".*class="thread-toolbar".*class="mobile-back".*class="community-search-toggle"/);
        assert.ok(html.includes(`class="mobile-back" href="#community?channel=${fromAll?'all':'listening'}"`));
      }
    }
  });
  await check('mobile composer keeps the board in the form and never posts just by opening it', async () => {
    const hash='#community?channel=originals&compose=1';
    const guest=await session(runtime,{hash});
    assert.doesNotMatch(guest.html(),/id="topic-form"/);
    const app=await session(runtime,{hash,listener:{id:'fixture',displayName:'Listener',accountType:'listener'}});
    assert.match(app.html(),/class="community-page post-editor"/);
    assert.match(app.html(), /<header class="mobile-bar">.*data-action="forum-compose".*<h1>发布图片帖子<\/h1>/);
    assert.match(app.html(),/name="title"[\s\S]*name="text"[\s\S]*name="destination"[\s\S]*value="originals" selected[\s\S]*name="original"/);
    assert.doesNotMatch(app.html(),/value="events"|class="board-nav"|class="topic-feed"/);
    assert.ok(!app.requests.some(r=>new URL(r.url).pathname==='/api/community'));
    app.route('#community?channel=events&compose=1');await app.settle();
    assert.doesNotMatch(app.html(),/id="topic-form"/);
  });
  await check('fresh App startup retains the brand screen for 2000ms then opens radio', async () => {
    const app = await session(runtime, {hash: '', inspectSplash: true});
    assert.equal(app.page(), 'home'); assert.match(app.html(), /brand-splash/);
    app.tick(1999); await app.settle(); assert.equal(app.page(), 'home');
    app.tick(1); await app.settle(); assert.equal(app.page(), 'radio');
    assert.equal(app.channel(), 'blackstone'); assert.doesNotMatch(app.html(), /brand-splash/);
    const link = await session(runtime, {hash: '#radio?channel=jazz'});
    assert.equal(link.page(), 'radio'); assert.equal(link.channel(), 'jazz');
    const away = await session(runtime, {hash: '', inspectSplash: true});
    away.route('#account'); away.tick(2000); await away.settle(); assert.equal(away.page(), 'account');
  });
  await check('web content loading cannot flash the brand screen while login configuration is pending', async () => {
    let release;
    const app = await session(runtime, {web: true, mobile: true, hash: '', deferReady: true,
      authGate: new Promise(resolve => {release = resolve;})});
    await app.settle(); assert.doesNotMatch(app.html(), /brand-splash/);
    release(); await app.ready(); assert.equal(app.page(), 'radio');
  });
  await check('native splash starts before content and login, and exits at 2000ms while both are pending', async () => {
    let releaseContent, releaseAuth;
    const app = await session(runtime, {inspectSplash: true, deferReady: true,
      contentGate: new Promise(resolve => {releaseContent = resolve;}),
      authGate: new Promise(resolve => {releaseAuth = resolve;})});
    assert.equal(app.page(), 'home'); assert.match(app.html(), /brand-splash/);
    assert.doesNotMatch(app.html(), /radio-language|site-footer/);
    app.tick(1999); await app.settle(); assert.equal(app.page(), 'home');
    app.tick(1); await app.settle(); assert.equal(app.page(), 'radio');
    assert.deepEqual(app.mutations(), [], 'network wait cannot change native playback');
    releaseContent(); releaseAuth(); await app.ready();
    assert.equal(app.page(), 'radio'); assert.doesNotMatch(app.html(), /brand-splash/);
  });
  await check('featured episode starts while listener session is pending', async () => {
    let releaseAuth;
    const app=await session(runtime,{inspectSplash:true,deferReady:true,
      authGate:new Promise(resolve=>{releaseAuth=resolve;})});
    await app.settle();assert.equal(app.page(),'home');
    assert.equal(app.calls.filter(([name])=>name==='play').length,1);
    app.tick(2000);await app.settle();
    assert.equal(app.page(),'radio');
    assert.equal(app.calls.filter(([name])=>name==='play').length,1);
    releaseAuth();await app.ready();
    assert.equal(app.calls.filter(([name])=>name==='play').length,1);
  });
  await check('featured audio starts when content arrives instead of waiting for the splash', async () => {
    let releaseContent;
    const app=await session(runtime,{inspectSplash:true,deferReady:true,
      contentGate:new Promise(resolve=>{releaseContent=resolve;})});
    await app.ready();assert.equal(app.page(),'home');
    assert.equal(app.calls.filter(([name])=>name==='play').length,0);
    releaseContent();await app.settle();
    assert.equal(app.page(),'home');assert.equal(app.calls.filter(([name])=>name==='play').length,1);
    app.tick(2000);await app.settle();
    assert.equal(app.page(),'radio');assert.equal(app.calls.filter(([name])=>name==='play').length,1);
  });
  await check('late content starts the featured bookmark exactly once after the splash', async () => {
    let release;
    const app = await session(runtime, {inspectSplash: true, deferReady: true,
      state: live({paused: true, loaded: false}), contentGate: new Promise(resolve => {release = resolve;}),
      saved: {'blackstone-v2-sleep-deadline': JSON.stringify(now-10000)}});
    await app.settle(); app.tick(2000); await app.settle();
    assert.equal(app.page(), 'radio'); assert.deepEqual(app.mutations(), []);
    release(); await app.ready();
    assert.match(app.hash(), /#radio\?channel=blackstone&episode=001$/);
    assert.equal(app.audio.currentTime, 73); assert.equal(app.audio.paused, false);
    assert.equal(app.calls.filter(([name])=>name==='play').length,1); assert.doesNotMatch(app.html(), /brand-splash/);
  });
  await check('a restored featured bookmark starts during the splash and is not restarted at routing', async () => {
    for (const loaded of [false,true]) {
      const app = await session(runtime, {inspectSplash: true, state: live({episodeId: second, paused: true, loaded})});
      assert.equal(app.page(), 'home'); assert.equal(app.audio.currentTime,73); assert.equal(app.audio.paused,false);
      assert.equal(app.calls.filter(([name])=>name==='play').length,1);
      app.tick(2000); await app.settle();
      assert.equal(app.page(), 'radio'); assert.equal(app.audio.currentTime, 73);
      assert.equal(app.audio.episodeId, second); assert.equal(app.audio.paused, false);
      assert.equal(app.calls.filter(([name])=>name==='play').length,1);
      assert.equal(app.calls.find(([name])=>name==='load')[1].position,73);
    }
  });
  await check('a jazz bookmark does not hijack featured playback or overwrite either position', async () => {
    for(const late of [false,true]){
      let release;
      const app = await session(runtime, {state: live({episodeId:second, paused:true, loaded:false}),
        bookmarks:{[id]:91}, content:{episodes:[episode(),episode(second,'001','jazz')]},
        inspectSplash:true,deferReady:late,contentGate:late?new Promise(resolve=>{release=resolve;}):null});
      await app.settle(); app.tick(2000); await app.settle();
      if(late){assert.deepEqual(app.mutations(),[]);release();await app.ready();}
      assert.equal(app.channel(),'blackstone'); assert.equal(app.audio.episodeId,id);
      assert.equal(app.audio.paused,false); assert.equal(app.audio.currentTime,91);
      assert.equal(app.calls.filter(([name])=>name==='play').length,1);
      assert.equal(JSON.parse(app.values['blackstone-v2-playback-positions'])['guest:jazz:001'].position,73);
    }
  });
  await check('an explicit episode wins over a different restored episode',async()=>{
    const app=await session(runtime,{hash:'#radio?channel=blackstone&episode=002',state:live()});
    assert.equal(app.audio.episodeId,second); assert.equal(app.audio.paused,false);
  });
  await check('a playing jazz service survives WebView recreation and foregrounding', async()=>{
    const app=await session(runtime,{state:live({episodeId:second}),content:{episodes:[episode(),episode(second,'001','jazz')]},
      listener:{id:'fixture',displayName:'Native listener',accountType:'listener'}});
    app.foreground(); await app.settle();
    assert.equal(app.channel(),'jazz');assert.equal(app.audio.episodeId,second);
    assert.equal(app.audio.currentTime,73);assert.deepEqual(app.mutations(),[]);
  });
  await check('Android back returns to the live or paused Jazz episode without reloading the player', async()=>{
    const app=await session(runtime,{state:live({episodeId:second}),
      content:{episodes:[episode(),episode(id.replace(/^4/,'5'),'001','jazz'),episode(second,'002','jazz')],managedChannels:['blackstone','jazz']},
      listener:{id:'fixture',displayName:'Native listener',accountType:'listener'}});
    for(const paused of [false,true]){
      app.route('#store');await app.settle();
      if(paused){app.toggle();await app.settle();}
      const before=clone(app.mutations());app.back();await app.settle();
      assert.equal(app.page(),'radio');assert.equal(app.channel(),'jazz');assert.equal(app.audio.episodeId,second);
      assert.equal(app.audio.currentTime,73);assert.equal(app.audio.paused,paused);assert.deepEqual(app.mutations(),before);
    }
  });
  await check('fullscreen is applied before routing and restored on foreground on every app page', async () => {
    const app = await session(runtime, {state: live()});
    assert.deepEqual(app.systemBars, ['hidden']);
    for (const page of ['home', 'radio', 'community', 'store', 'account', 'messages', 'publish', 'cart', 'legal', 'about']) {
      app.route('#'+page); await app.settle();
      assert.equal(app.page(), page);
      const beforeForeground = clone(app.mutations());
      app.foreground(); await app.settle();
      assert.equal(app.systemBars.at(-1), 'hidden');
      assert.deepEqual(app.mutations(), beforeForeground, 'restoring fullscreen must preserve playback');
    }
    assert.equal(app.systemBars.length, 11);
  });
  await check('retired reading links fall back to Select and never expose a reading board', async () => {
    const app = await session(runtime, {hash: '#radio?channel=reading', content: {episodes: [], managedChannels: []}});
    assert.equal(app.channel(), 'blackstone');
    assert.equal(app.catalog.channels.length, 5);
    assert.doesNotMatch(app.html(), /读书|READING AFTER DARK|data-id="reading"/);
    app.route('#radio?channel=jazz'); await app.settle();
    app.route('#radio?channel=reading'); await app.settle();
    assert.equal(app.channel(), 'blackstone');
    app.route('#community?channel=jazz'); await app.settle();
    app.route('#community?channel=reading'); await app.settle();
    assert.doesNotMatch(app.html(), /黑石音乐社区|正在读取社区内容|class="community-heading"/);
    assert.match(app.html(), /class="board-nav"[\s\S]*?class="forum-filters"[^>]*>[^]*?data-forum-sort="featured"[^]*?data-action="community-search-toggle"[\s\S]*?<\/div><form class="community-search-form"/);
    assert.equal((app.html().match(/data-action="community-search-toggle"/g)||[]).length,1);
    assert.doesNotMatch(app.html(),/BLACKSTONE MUSIC COMMUNITY/,'community no longer repeats the English subtitle below its translated heading');
    assert.doesNotMatch(app.html(), /channel=reading|读书/);
    assert.doesNotMatch(app.html(), /class="board-heading"|＋ 发帖/);
    const boardNav=app.html().match(/<nav class="board-nav"[\s\S]*?<\/nav>/)?.[0]||'';
    assert.equal((boardNav.match(/<a /g)||[]).length,5);
    assert.match(boardNav,/channel=all" aria-current="page"><span>全部/);
    assert.doesNotMatch(boardNav,/channel=news|黑石新闻/);
    assert.match(app.html(),/aria-label="站内搜索"/);
  });
  await check('cold startup adopts a playing older episode without native writes or browser checkpoints', async () => {
    const oldCheckpoint = JSON.stringify({'guest:blackstone:001': {position: 9, fingerprint: id+':published'}});
    const app = await session(runtime, {hash: '', inspectSplash: true, state: live(), saved: {'blackstone-v2-playback-positions': oldCheckpoint,
      'blackstone-v2-sleep-deadline': JSON.stringify(now-10000)}});
    assert.equal(app.page(), 'home'); assert.equal(app.dock().hidden, true, 'restored playback controls must not overlay the splash');
    app.tick(2000); await app.settle();
    assert.match(app.hash(), /#radio\?channel=blackstone&episode=001$/);
    assert.equal(app.audio.currentTime, 73); assert.equal(app.audio.paused, false); assert.equal(app.audio.volume, .42);
    assert.equal(app.page(), 'radio'); assert.deepEqual(app.mutations(), []);
    assert.equal(app.calls.filter(([name]) => name === 'getState').length, 1);
  });
  await check('a user pause stays paused on foreground without restarting featured', async () => {
    const app = await session(runtime, {state: live()});
    app.toggle(); await app.settle(); const before=clone(app.mutations());
    app.tick(); app.visibility(true); app.visibility(false); app.foreground(); await app.settle();
    assert.equal(app.audio.paused, true); assert.equal(app.audio.currentTime, 73); assert.deepEqual(app.mutations(), before);
  });
  await check('restore on the shop route adopts the actual channel without interrupting its service', async () => {
    const app = await session(runtime, {hash: '#store', state: live({episodeId: second}),
      content: {episodes: [episode(), episode(second, '002', 'jazz')]},
      saved: {'blackstone-v2-user': JSON.stringify({name: 'Native listener'})}});
    assert.equal(app.page(), 'store'); assert.equal(app.channel(), 'jazz');
    assert.equal(app.audio.episodeId, second); assert.equal(app.audio.currentTime, 73);
    assert.equal(app.audio.paused, false); assert.equal(app.dock().hidden, false);
    assert.deepEqual(app.mutations(), []);
  });
  await check('native restore with an unknown sleep deadline ignores an expired browser timer', async () => {
    // Compatibility with snapshots omitting these optional fields: do not replay browser storage.
    const state = live(); delete state.sleepDeadline; delete state.loaded; delete state.volume;
    const app = await session(runtime, {state,
      saved: {'blackstone-v2-sleep-deadline': JSON.stringify(now-10000)}});
    assert.deepEqual(app.mutations(), [], 'stale WebView timer must not pause a restored native player');
    assert.equal(app.audio.paused, false); assert.equal(app.audio.currentTime, 73);
    assert.equal(JSON.parse(app.values['blackstone-v2-sleep-deadline']), 0);
  });
  await check('known native sleep deadline replaces stale browser storage without a startup timer write', async () => {
    const deadline = now+120000;
    const app = await session(runtime, {state: live({sleepDeadline: deadline}),
      saved: {'blackstone-v2-sleep-deadline': JSON.stringify(now-10000)}});
    assert.equal(app.audio.sleepDeadline, deadline);
    assert.equal(JSON.parse(app.values['blackstone-v2-sleep-deadline']), deadline);
    app.route('#store'); app.visibility(true); app.tick(30000); await app.settle();
    assert.equal(app.audio.paused, false); assert.deepEqual(app.mutations(), []);
  });
  await check('startup waits for content before issuing native playback mutations', async () => {
    let release; const contentGate = new Promise(resolve => {release = resolve;});
    const app = await session(runtime, {state: live(), contentGate, deferReady: true});
    await turn(); assert.deepEqual(app.mutations(), []);
    assert.ok(app.catalog.channels.every(channel => channel.managedContent && channel.episodes.length === 0));
    release(); await app.ready(); assert.deepEqual(app.mutations(), []); assert.equal(app.audio.currentTime, 73);
  });
  await check('forum and shop navigation preserve playback; shared dock control resumes the loaded episode from shop', async () => {
    const app = await session(runtime, {state: live()});
    for (const hash of ['#community?channel=jazz', '#store', '#book', '#store']) {
      app.route(hash); await app.settle(); assert.equal(app.audio.paused, false); assert.equal(app.audio.currentTime, 73);
    }
    assert.deepEqual(app.mutations(), []); assert.equal(app.dock().hidden, false);
    app.toggle(); await app.settle(); assert.equal(app.audio.paused, true);
    app.toggle(); await app.settle(); assert.equal(app.audio.paused, false); assert.equal(app.page(), 'store');
    assert.equal(app.audio.episodeId, id); assert.equal(app.audio.currentTime, 73);
    assert.equal(app.calls.find(([name]) => name === 'load')[1].position, 73);
    assert.ok(!app.calls.some(([name]) => name === 'seek' || name === 'stop'));
    const ticket = app.requests.find(request => request.url.endsWith('/api/native/radio/session'));
    assert.equal(ticket.headers['X-Blackstone-Client'], 'android');
    assert.deepEqual(ticket.data, {episodeId: id});
    assert.equal(app.calls.find(([name]) => name === 'load')[1].authorization, 'mock-native-session');
  });
  await check('fresh WebView with no web checkpoint lets native load its bookmark without seek zero', async () => {
    const app = await session(runtime, {bookmarks: {[id]: 91}});
    assert.equal(app.audio.episodeId, id); assert.equal(app.audio.currentTime, 91); assert.equal(app.audio.paused, false);
    const load = app.calls.find(([name]) => name === 'load')[1];
    assert.equal(Object.hasOwn(load, 'position'), false); assert.ok(!app.calls.some(([name]) => name === 'seek'));
  });
  await check('channels start at the first episode, ignore old order preferences, and honour explicit selections', async () => {
    const oldest = await session(runtime);
    assert.equal(oldest.audio.episodeId, id);
    const newest = await session(runtime, {saved: {'blackstone-v2-episode-orders': JSON.stringify({guest: 'newest'})}});
    assert.equal(newest.audio.episodeId, id);
    const direct = await session(runtime, {hash: '#radio?channel=blackstone&episode=002', saved: {'blackstone-v2-episode-orders': JSON.stringify({guest: 'newest'})}});
    assert.equal(direct.audio.episodeId, second);
  });
  await check('native ended events advance by episode number and stop at the end regardless of old preferences', async () => {
    for (const newest of [false, true]) {
      const app = await session(runtime, {saved: {'blackstone-v2-episode-orders': JSON.stringify({guest: newest ? 'newest' : 'oldest'})}});
      assert.equal(app.audio.episodeId, id);
      app.finish(); await app.settle();
      assert.equal(app.audio.episodeId, second);
      assert.equal(app.audio.paused, false);
      const count = app.calls.filter(([name]) => name === 'load').length;
      app.finish(); await app.settle();
      assert.equal(app.audio.paused, true);
      assert.equal(app.calls.filter(([name]) => name === 'load').length, count);
    }
  });
  await check('sleep expiry prevents native episode advance', async () => {
    const app = await session(runtime, {saved: {'blackstone-v2-sleep-deadline': JSON.stringify(now + 1500)}});
    app.tick(2000); await app.settle();
    app.finish(); await app.settle();
    assert.equal(app.audio.episodeId, id); assert.equal(app.audio.paused, true);
    assert.equal(app.calls.filter(([name]) => name === 'load').length, 1);
  });
  await check('content failure keeps every channel managed and excludes browser/demo audio on navigation and play', async () => {
    const app = await session(runtime, {contentFails: true});
    for (const channel of app.catalog.channels) {
      assert.equal(channel.managedContent, true); assert.equal(channel.episodes.length, 0);
      app.route('#radio?channel='+channel.id); app.toggle(); await app.settle();
    }
    assert.ok(!app.calls.some(([name]) => ['load', 'play', 'seek'].includes(name)));
    assert.ok(!app.requests.some(request => request.url.includes('/radio/session')));
    assert.equal(app.audio.src, ''); assert.doesNotMatch(app.html(), /continuous-test|blackstone-001/);
  });
  await check('empty published catalog never loads bundled preview audio', async () => {
    const app = await session(runtime, {content: {episodes: []}});
    app.toggle(); await app.settle();
    assert.ok(!app.calls.some(([name]) => ['load', 'play', 'seek'].includes(name)));
    assert.equal(app.audio.src, ''); assert.ok(app.catalog.channels.every(channel => channel.managedContent));
  });
})().catch(error => {console.error(error); process.exitCode = 1;});
