# Installed once as a root-owned forced SSH command. No supplied command or backend code is executed.
from pathlib import Path as P
import os,sys,json,time,subprocess as sp,hashlib,shutil,fcntl,urllib.request,signal
root=P('/opt/blackstone'); current=root/'current'; key='.pages-dist/app.js';receipt='community-deployment.json'
node='/opt/blackstone-runtime/node-v24.22.3-linux-x64/bin/node'
def check(ok,msg):
 if not ok:raise RuntimeError(msg)
def sha(b):return hashlib.sha256(b).hexdigest()
def read(p):
 check(p.is_file() and p.resolve()==p,'非预期文件：'+str(p));return p.read_bytes()
def get(route):
 req=urllib.request.Request('https://blkstone.net/'+route,headers={'Cache-Control':'no-cache','X-Blackstone-Client':'android'})
 with urllib.request.urlopen(req,timeout=9) as r:return json.load(r)
def healthy():
 for i in range(25):
  try:
   if get('healthz').get('ok'):return
  except OSError:pass
  time.sleep(1)
 raise RuntimeError('服务健康检查未通过')
def verify():
 healthy();check(isinstance(get('api/listener/config').get('emailVerificationEnabled'),bool),'登录配置检查失败')
 for path in ['api/community?board=listening','api/community?board=all','api/community/search?q=Blackstone']:
  check(isinstance(get(path).get('posts'),list),'社区检查失败')
def switch(dest):
 link=root/('next-radio-'+str(time.time_ns()));link.symlink_to(dest);os.replace(link,current)
 sp.run(['systemctl','restart','blackstone-radio'],check=True,timeout=210)
 sp.run(['systemctl','is-active','--quiet','blackstone-radio'],check=True,timeout=10)

import base64
import re
STATIC=['.pages-dist/'+filename for filename in ['index.html','app.js','styles.css','ui-en.js','app-updates.js','app-release.json']]
FIXED=STATIC+['VERSION','release.json','release-notes.json','server/community.mjs']
COMMUNITY='48a0cbfdc599afa1f600cb685e13039e7761ead9460e323f3827839285222352'

def unpack(data):
 global new,apk,version,build,commit,prior
 version=data['version'];commit=data['commit'];prior=data['prior']
 check(re.fullmatch(r'v[0-9]{1,6}\.[0-9]{2,6}',version) and all(re.fullmatch('[a-f0-9]{40}',s) for s in [prior,commit]),'Invalid version or commit')
 apk='.pages-dist/downloads/blackstone-'+version+'-android.apk'
 check(set(data['files'])==set(FIXED+[apk]),'Unexpected files')
 blobs={k:base64.b64decode(v,validate=True) for k,v in data['files'].items()}
 new={k:sha(v) for k,v in blobs.items()}
 check(new['server/community.mjs']==COMMUNITY,'Backend changes require separate review')
 check(blobs['VERSION'].decode().strip()==version,'Version mismatch')
 meta=json.loads(blobs['.pages-dist/app-release.json']);row=meta['android'];build=row['versionCode']
 release=json.loads(blobs['release.json']);notes=json.loads(blobs['release-notes.json'])
 check(meta['version']==notes['version']==release['version']==version and meta['announce'] is False,'Invalid release')
 check(type(build) is int and 26<=row['uiMinBuild']<=build<=999999999 and row['uiMinBuild']==release['androidUiMinBuild'] and build==release['androidVersionCode'] and row['versionName']==release['androidVersionName'],'Invalid build')
 check(row['url']=='/'+apk.split('/',1)[1] and row['buildType']=='release' and row['available'] is True and row['bytes']==len(blobs[apk]) and new[apk]==row['sha256'] and row['updateSignature'],'APK mismatch')
 html=blobs['.pages-dist/index.html'].decode()
 for k in STATIC[1:-1]:check(k.split('/',1)[1]+'?v='+new[k][:12] in html,'Stale HTML reference: '+k)
 return blobs
import tempfile,pwd

def preflight(target):
 user=sp.check_output(['systemctl','show','blackstone-radio','--property=User','--value'],text=True).strip()
 check(user and pwd.getpwnam(user).pw_uid>0,'未识别服务运行账号，未切换版本')
 js="""
 import {createApplication} from './server/vps-server.mjs';
 import {randomBytes} from 'node:crypto';
 const app=createApplication({publicRoot:process.cwd()+'/.pages-dist',storageRoot:process.argv[1],origin:'https://radio.example',ownerEmails:'local@example.invalid',sessionSecret:randomBytes(32).toString('hex'),listenerMailer:{enabled:false}});
 for(const route of ['/healthz','/app-release.json','/api/community?board=all']){
 const response=await app.handle(new Request('https://radio.example'+route,{headers:{'X-Blackstone-Client':'android'}}));
 if(response.status!==200) throw Error('preflight '+route+' '+response.status);
 const data=await response.json();if(route==='/app-release.json'&&data.android.versionCode!==Number(process.argv[2]))throw Error('APK metadata');
 }await app.db.close();
 """
 with tempfile.TemporaryDirectory(prefix='radio-check-') as storage:
  shutil.chown(storage,user=user)
  account=pwd.getpwnam(user)
  def service_identity():
   os.initgroups(account.pw_name,account.pw_gid)
   os.setgid(account.pw_gid)
   os.setuid(account.pw_uid)
   if os.geteuid()!=account.pw_uid or os.geteuid()==0:raise RuntimeError('预检身份不符')
  sp.run([node,'--input-type=module','-e',js,storage,str(build)],cwd=target,env={'PATH':'/usr/bin:/bin','HOME':storage},preexec_fn=service_identity,stdin=sp.DEVNULL,check=True,timeout=35)
 print('候选版本隔离启动检查通过。',flush=True)

def online():
 verify()
 for k in STATIC+[apk]:
  url='https://blkstone.net/'+('' if k=='.pages-dist/index.html' else k.split('/',1)[1]+'?v='+new[k][:12])
  with urllib.request.urlopen(urllib.request.Request(url,headers={'Cache-Control':'no-cache'}),timeout=45) as response:check(sha(response.read())==new[k],'公网文件不符：'+k)
 check(get('app-release.json')['android']['sha256']==new[apk],'安卓更新清单不一致')
def deploy():
 check(os.environ.get('SSH_ORIGINAL_COMMAND')=='publish','Only publish is supported')
 raw=sys.stdin.buffer.read(100*1024*1024+1);check(len(raw)<=100*1024*1024,'Too large')
 blobs=unpack(json.loads(raw))
 check(b'<meta name="blackstone-playback" content="protected">' in blobs['.pages-dist/index.html'],'正式社区配置缺失')
 lock=(root/'.deploy-v140.lock').open('a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 check(current.is_symlink(),'发布目录异常');base=current.resolve(strict=True);prev=json.loads(read(base/receipt))
 if prev.get('commit')==commit and all(sha(read(base/k))==v for k,v in new.items()):
  online();print('DEPLOYED '+json.dumps(prev),flush=True);return
 check(base.parent==root/'releases' and prev.get('httpsHealth') is True and prev.get('release')==str(base),'当前发布记录不符，未更新')
 previous=prev.get('commit')
 check(previous==prior,'线上基线变化，未更新')
 check(tuple(map(int,version[1:].split('.')))>tuple(map(int,prev['version'][1:].split('.'))),'Version must increase')
 last=json.loads(read(base/'.pages-dist/app-release.json'))['android']
 check(build>last['versionCode'] and json.loads(blobs['.pages-dist/app-release.json'])['android']['uiMinBuild']>=last.get('uiMinBuild',0),'Build must increase')
 baseline={k:prev['files'][k] for k in FIXED}
 for k,v in baseline.items():check(prev['files'].get(k,v)==v and sha(read(base/k))==v,'线上文件与发布基线不符，未更新：'+k)
 check(sha(read(base/'server/community.mjs'))==prev['files']['server/community.mjs'],'社区服务已变化');healthy()
 target=root/'releases'/(version+'-web-android-'+str(time.time_ns()));print('正在准备网页、服务端和安卓，尚未切换。',flush=True)
 sp.run(['cp','-a','--',str(base),str(target)],check=True,timeout=120)
 for k,v in blobs.items():
  dest=target/k
  if k==apk:
   check(dest.parent.resolve()==dest.parent and not os.path.lexists(dest),'下载文件已占用')
   with dest.open('xb') as handle:handle.write(v)
   dest.chmod(0o644)
  else:
   check(k in baseline and sha(read(dest))==baseline[k] and dest.stat().st_nlink==1,'副本异常：'+k);dest.write_bytes(v)
  check(sha(read(dest))==new[k],'文件校验失败')
 for k in new:
  if k.endswith(('.js','.mjs')):sp.run([node,'--check',str(target/k)],check=True,timeout=20)
 preflight(target)
 check(current.resolve()==base and all(sha(read(base/k))==v for k,v in baseline.items()),'并发更新，已停止')
 try:
  print('正在切换并验证两个版本。',flush=True);switch(target);online();check(current.resolve()==target,'发布目录变化')
  data=dict(version=version,commit=commit,baseCommit=previous,release=str(target),rollback=str(base),before=baseline,files={**prev['files'],**new},verifiedAt=time.time(),httpsHealth=True,publishedContentPreserved=True,realDeviceAccepted=False)
  check((target/receipt).stat().st_nlink==1,'Receipt must not be shared');read(target/receipt);(target/receipt).write_text(json.dumps(data,indent=2)+'\n')
 except BaseException:
  if current.resolve()==target:
   switch(base);healthy();print('验证失败，已回退至更新前版本。',flush=True)
  raise
 print('DEPLOYED '+json.dumps(data),flush=True)
if __name__=='__main__':
 try:
  os.environ['PATH']='/usr/sbin:/usr/bin:/sbin:/bin';os.umask(0o022)
  if os.environ.get('SSH_ORIGINAL_COMMAND')=='status':
   info=json.loads(read(current.resolve(strict=True)/receipt));print(json.dumps({k:info[k] for k in ['version','commit','release','httpsHealth']}))
  else:
   signal.signal(signal.SIGHUP,signal.SIG_IGN)
   deploy()
 except Exception as exc:
  import traceback
  frames=[f.lineno for f in traceback.extract_tb(exc.__traceback__) if f.filename=='<string>']
  print('FAILURE '+json.dumps(dict(kind=type(exc).__name__,lines=frames,code=getattr(exc,'code',None),check=str(exc)[:160] if type(exc)==RuntimeError else None)),flush=True)
  raise
