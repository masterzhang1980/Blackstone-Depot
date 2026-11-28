// Domain invariants shared by the website and native mini program.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
// The application is ESM, while this shared browser file exposes a CommonJS factory.
const sharedModule={exports:{}};
new Function('module','exports',fs.readFileSync(path.join(__dirname,'../shared/community.js'),'utf8'))(sharedModule,sharedModule.exports);
const model=sharedModule.exports;
for(const target of ['web','miniprogram/data'])assert.equal(fs.readFileSync(path.join(__dirname,'../',target,'community.js'),'utf8'),fs.readFileSync(path.join(__dirname,'../shared/community.js'),'utf8'));
const image='data:image/jpeg;base64,/9j/AA==',now=Date.parse('2026-11-24T20:00:00+08:00');
let posts=model.normalize([{id:'legacy',text:'旧留言\n正文',author:'旧朋友',likes:3,replies:[{author:'另一位',text:'回复还在'}],images:[image,'javascript:alert(1)','data:image/svg+xml;base64,AA==']},{id:'other',channel:'jazz',text:'另一版块',likes:2}]);
assert.equal(posts[0].title,'旧留言');assert.equal(posts[0].channel,'blackstone');assert.deepEqual(posts[0].images,[image]);
const moved=model.move(posts,'legacy','blackstone','collection');assert.ok(!moved.error);assert.equal(moved.posts.filter(p=>p.id==='legacy').length,1);assert.equal(moved.posts[0].channel,'collection');assert.deepEqual(moved.posts[0].images,[image]);assert.equal(moved.posts[0].replies[0].text,'回复还在');assert.equal(moved.posts[1],posts[1]);assert.equal(posts[0].channel,'blackstone','move is transactional');
assert.ok(model.move(posts,'legacy','jazz','collection').error);assert.ok(model.move(posts,'legacy','blackstone','events').error);assert.ok(model.move(posts,'legacy','blackstone','missing').error);
for(const when of ['2026-02-30T20:00','2026-13-01T20:00','2026-11-24T25:00','yesterday'])assert.equal(model.eventTime(when),0);
for(const url of ['javascript:alert(1)','https://user:pass@example.com','data:text/html,Hi','https://example.com/\nmalformed'])assert.equal(model.ticketURL(url),'');
assert.equal(model.ticketURL('https://example.com/tickets?show=1'),'https://example.com/tickets?show=1');
const event={when:'2026-12-01T20:00',venue:'测试场地',lineup:'测试乐队',ticket:'https://example.com/tickets'};
assert.equal(model.validateEvent(event),'');assert.ok(model.validateEvent({...event,ticket:'javascript:alert(1)'}));
const concert=model.move(posts,'legacy','blackstone','events',event);assert.equal(concert.posts[0].event.when,event.when);assert.equal(concert.posts[0].replies[0].text,'回复还在');
const future={...concert.posts[0],id:'future',pinnedAt:0},past={...future,id:'past',event:{...event,when:'2026-11-01T20:00'}},nearer={...future,id:'nearer',event:{...event,when:'2026-11-26T20:00'}};
assert.deepEqual(model.list([future,past,nearer],'events','hot',now).map(p=>p.id),['nearer','future']);assert.deepEqual(model.list([future,past,nearer],'events','past',now).map(p=>p.id),['past']);
const pinned=[1,2,3].map(i=>({...posts[1],id:'pin-'+i,pinnedAt:i}));const overflow=model.move([{...posts[0],pinnedAt:20},...pinned],'legacy','blackstone','jazz');assert.equal(overflow.posts[0].pinnedAt,0,'moving cannot exceed destination pin limit');assert.equal(overflow.posts[0].likes,3);
const crowded=Array.from({length:100},(_,i)=>({...posts[0],id:'crowded-'+i,pinnedAt:i===99?1:0}));assert.ok(model.move([...crowded,posts[1]],'other','jazz','blackstone').error,'moving never silently evicts an existing topic');
const retained=model.retain([{...posts[0],id:'new'},...crowded,posts[1]]);assert.equal(retained.filter(p=>p.channel==='blackstone').length,100);assert.ok(retained.some(p=>p.id==='crowded-99'));assert.ok(retained.some(p=>p.id==='other'));
console.log('PASS: shared model sync, legacy migration, safe images/URLs, transactional moves preserving replies/images, board isolation, event metadata validation, show chronology, pin limits and per-board retention.');
