// Direct CapacitorHttp calls need serializable entries, not a browser FormData object.
export async function listenerBody(data) {
  if (!(data instanceof FormData)) return {data, contentType:'application/json'};
  const entries=[];
  for (const [key, value] of data.entries()) {
    if (typeof value === 'string') { entries.push({key,type:'string',value}); continue; }
    if (key !== 'audio' || !value.size || value.size > 100 * 1024 * 1024) throw Error('试播音频需为 100 MB 以内的 MP3。');
    const encoded=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result.slice(reader.result.indexOf(',')+1));
      reader.onerror=reader.onabort=()=>reject(Error('无法读取试播音频。'));
      reader.readAsDataURL(value);
    });
    entries.push({key,type:'base64File',value:encoded,fileName:'sample.mp3',contentType:'audio/mpeg'});
  }
  return {data:entries, dataType:'formData', contentType:'multipart/form-data'};
}
