import assert from 'node:assert/strict';
import test from 'node:test';
import { createListenerSession } from '../src/listener-session.js';
const id='a'.repeat(64), session='/api/listener/session', login='/api/listener/login';
function fixture(){
 let saved='', failure=false;
 const vault={async read(){if(failure)throw Error('locked');return {token:saved}},async save({token}){saved=token},async clear(){saved=''}};
 const open=()=>createListenerSession(vault,async(path,m,d,token)=>{
   if(path===login) return {status:200,data:{token:id}};
   if(path==='offline')throw Error('offline');
   if(path==='banned')return {status:403,data:{error:'ACCOUNT_BANNED'}};
   return token===id?{status:200,data:{ok:true}}:{status:401,data:{error:'LOGIN_REQUIRED'}};
 },()=>assert.fail('storage error'));
 return {open,lock:v=>failure=v};
}
test('process restart, transient network loss, and explicit logout',async()=>{
 const {open}=fixture();await open()(login); const next=open();await assert.rejects(next('offline'));
 assert.equal((await open()(session)).status,200);
 await next('/api/listener/logout');assert.equal((await open()(session)).status,401);
});
test('locked vault is retried, blocked account is cleared',async()=>{
 const {open,lock}=fixture();await open()(login);lock(true);const next=open();await assert.rejects(next(session));lock(false);
 assert.equal((await next(session)).status,200);await next('banned');assert.equal((await open()(session)).status,401);
});
