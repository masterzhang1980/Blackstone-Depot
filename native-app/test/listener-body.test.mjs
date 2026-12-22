import test from 'node:test';
import assert from 'node:assert/strict';
import {listenerBody} from '../src/listener-body.js';
test('native inbox keeps JSON receipts and transmits host demo as multipart', async t => {
  const body={id:'message'};
  assert.deepEqual(await listenerBody(body),{data:body,contentType:'application/json'});
  const previous=globalThis.FileReader;
  t.after(()=>{if(previous)globalThis.FileReader=previous;else delete globalThis.FileReader;});
  globalThis.FileReader=class {async readAsDataURL(blob){this.result='data:audio/mpeg;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');this.onload();}};
  const form=new FormData();form.set('concept','爵士夜');form.set('audio',new Blob(['ID3']),'private.mp3');
  assert.deepEqual(await listenerBody(form),{contentType:'multipart/form-data',dataType:'formData',data:[
    {key:'concept',type:'string',value:'爵士夜'}, {key:'audio',type:'base64File',value:'SUQz',fileName:'sample.mp3',contentType:'audio/mpeg'}]});
});
