import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../server/vps-server.mjs';

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'blackstone-host-application-'));
const origin='https://radio.example',owner='owner@example.invalid',password='isolated-host-application-password';
const app=createApplication({publicRoot:path.resolve('web'),storageRoot:temp,origin,ownerEmails:owner,sessionSecret:'isolated-host-application-secret-'.repeat(3),listenerMailer:{enabled:false}});
let sequence=0,admin='';
const call=(route,body,cookie='',headers={})=>{
 const init={method:body===undefined?'GET':'POST',headers:{Origin:origin,'X-Blackstone-Admin':'1','X-Blackstone-Listener':'1',...(cookie?{Cookie:cookie}:{}),...headers}};
 if(body instanceof FormData)init.body=body;
 else if(body!==undefined){init.headers['Content-Type']='application/json';init.body=JSON.stringify(body);}
 return app.handle(new Request(origin+route,init),'host-application-'+(++sequence));
};
const check=async(promise,status=200)=>{const response=await promise,value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value;};
const cookieOf=response=>response.headers.get('set-cookie').split(';')[0];
async function register(email){const response=await call('/api/listener/register',{email,password,consent:true});assert.equal(response.status,201);return {...(await response.json()).user,cookie:cookieOf(response)};}
function mp3(seconds){
 const frameLength=104,frames=Math.floor(seconds*44100/1152),audio=Buffer.alloc(frames*frameLength);
 for(let offset=0;offset<audio.length;offset+=frameLength)audio.writeUInt32BE(0xfffb1000,offset);
 return audio;
}
function applicationForm(seconds){const form=new FormData();form.set('channel','jazz');form.set('concept','在爵士与城市夜色之间寻找温柔、克制的声音。');form.set('audio',new File([mp3(seconds)],'host-sample.mp3',{type:'audio/mpeg'}));return form;}
try{
 const invitation=new URL(await app.auth.issueInvite(owner)).hash.slice(7);
 await check(call('/api/auth/activate',{token:invitation,password}));
 const login=await call('/api/auth/login',{email:owner,password});assert.equal(login.status,200);admin=cookieOf(login);
 const reviewer=await register('reviewer@example.invalid'),applicant=await register('applicant@example.invalid'),outsider=await register('outsider@example.invalid');
 app.env.EPISODE_REVIEWER_LISTENER_ID=reviewer.id;
 assert.deepEqual(await check(call('/api/listener/publishing',undefined,applicant.cookie)),{canUpload:false,channels:[],applicationPending:false});
 for(const seconds of [599,1801]){
  const form=applicationForm(seconds);const result=await call('/api/inbox',form,applicant.cookie);const data=await result.json();assert.equal(result.status,400,JSON.stringify(data));assert.match(data.error,/10 至 30 分钟/);
 }
 const tooLarge=await app.handle(new Request(origin+'/api/inbox',{method:'POST',headers:{Origin:origin,'X-Blackstone-Listener':'1',Cookie:applicant.cookie,'Content-Type':'multipart/form-data; boundary=unused','Content-Length':String(101*1024*1024+1)},body:'x'}),'host-application-'+(++sequence));
 assert.equal(tooLarge.status,413);assert.match((await tooLarge.json()).error,/100MB/);
 const submitted=await check(call('/api/inbox',applicationForm(601),applicant.cookie),201);assert.equal(submitted.applicationPending,true);
 const pending=await check(call('/api/listener/publishing',undefined,applicant.cookie));assert.deepEqual(pending,{canUpload:false,channels:[],applicationPending:true});
 const duplicate=await call('/api/inbox',applicationForm(601),applicant.cookie);assert.equal(duplicate.status,409);
 const reviewerInbox=await check(call('/api/inbox',undefined,reviewer.cookie));const message=reviewerInbox.messages.find(item=>item.id===submitted.id);assert.ok(message?.hostApplicationAudio);
 const audioResponse=await app.handle(new Request(new URL(message.hostApplicationAudio,origin)), 'host-application-audio');assert.equal(audioResponse.status,200);assert.equal(audioResponse.headers.get('content-type'),'audio/mpeg');assert.equal(Number(audioResponse.headers.get('content-length')),mp3(601).length);await audioResponse.body.cancel();
 assert.equal((await check(call('/api/inbox',undefined,outsider.cookie))).messages.some(item=>item.id===submitted.id),false);
 const cms=await check(call('/api/admin/content',undefined,admin));
 await check(call('/api/admin/content',{kind:'users',action:'save',revision:cms.revision,data:{email:applicant.email,listenerId:applicant.id,role:'channel_host',status:'active',channels:['jazz'],boards:[]}},admin));
 const authorized=await check(call('/api/listener/publishing',undefined,applicant.cookie));assert.deepEqual(authorized,{canUpload:true,channels:['jazz'],applicationPending:false});
 console.log('PASS: application duration and 100 MB request guards, private reviewer audio, pending state, and authorization transition.');
}finally{await app.db.close();fs.rmSync(temp,{recursive:true,force:true});}
