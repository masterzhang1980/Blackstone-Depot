"""Local operator entrypoint. Build, verify, then deploy only on explicit request."""
from pathlib import Path as P
import argparse,base64,hashlib,json,os,re,shlex,subprocess as sp,sys,time,urllib.request,shutil
import receiver
src=P(__file__).resolve().parent
os.chdir(src.parents[1]); root=P.cwd(); app=root/'native-app'; dist=app/'output/distribution'
version=P('VERSION').read_text().strip()
if not re.fullmatch(r'v[0-9]+\.[0-9]{2,6}',version):sys.exit('Bad version')
out=root/'output'/('release-'+version+'-all');out.mkdir(parents=True,exist_ok=True)
key=P.home()/'.config/blackstone/publish/radio_ed25519'
host='root@38.76.170.137'
ssh=['/usr/bin/ssh','-T','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=20']
auto=ssh+['-o','BatchMode=yes','-o','IdentitiesOnly=yes','-i',str(key),host]
sha=lambda b:hashlib.sha256(b).hexdigest()
encode=lambda b:base64.b64encode(b).decode()
def git(*args):return sp.check_output(['git',*args],text=True).strip()
def require(ok,msg):
 if not ok:raise SystemExit(msg)
def log(stage):
 (out/'install-status.json').write_text(json.dumps({'stage':stage,'time':time.time()},ensure_ascii=False));print(stage,flush=True)
def get(route):
 req=urllib.request.Request('https://blkstone.net/'+route,headers={'Cache-Control':'no-cache','X-Blackstone-Client':'android'})
 with urllib.request.urlopen(req,timeout=50) as r:return r.read()
def write(name,obj): (out/name).write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n')
def baseline():
 online=json.loads(get('app-release.json'));v=online['version'];require(re.fullmatch(r'v\d+\.\d+',v),'Invalid live version')
 path=root/'output'/('release-'+v+'-all')/'production-manifest.json'
 require(path.is_file(),'Unknown live baseline; need verified receipt')
 old=json.loads(path.read_bytes());require(old['version']==v and old['httpsHealth'] and old['files']['.pages-dist/app-release.json']==sha(get('app-release.json')),'Baseline mismatch')
 return old
def clean():
 files=['web','native-app/android','native-app/android-support','native-app/src','native-app/scripts','native-app/package.json','server','scripts/release','VERSION','release.json','release-notes.json']
 require(not git('status','--porcelain','--',*files),'Commit reviewed release inputs before packaging')
 require(git('branch','--show-current')==version,'Use the version branch')
def prepare():
 clean();old=baseline();commit=git('rev-parse','HEAD');prior=old['commit'];sp.run(['git','merge-base','--is-ancestor',prior,commit],check=True)
 require(old['version']!=version,'Already deployed; use --verify')
 changes=set(git('diff','--name-only',prior,commit,'--','web','server','functions').splitlines());allowed={'web/'+f.split('/',1)[1] for f in receiver.STATIC}|{'server/community.mjs'}
 require(not changes-allowed,'Separate review required for '+str(changes-allowed))
 release=json.loads(P('release.json').read_bytes());info=json.loads((app/'package.json').read_bytes());require(info['version']==release['androidVersionName'] and release['version']==version,'Version mismatch')
 native=git('diff','--name-only',prior,commit,'--','native-app/android-support','native-app/android','native-app/capacitor.config.json','native-app/pnpm-lock.yaml','native-app/plugins','native-app/src/native-runtime.js','native-app/scripts/install-native.mjs',':(exclude)native-app/android/app/build.gradle')
 gradle=git('diff','-U0',prior,commit,'--','native-app/android/app/build.gradle');binary=any(re.match(r'^[+-](?![+-])',line) and not re.match(r'^[+-]\s*version(Name|Code) ',line) for line in gradle.splitlines())
 if native or binary:require(release['androidUiMinBuild']==release['androidVersionCode'],'Native changes require full installation')
 log('构建并检查安卓与网页')
 for args in [['pnpm','sync'],['pnpm','check:bundle'],['pnpm','check'],['pnpm','check:ui'],['pnpm','android:release'],['pnpm','downloads:package']]:sp.run(args,cwd=app,check=True,env={**os.environ,'CI':'true'})
 clean();require(commit==git('rev-parse','HEAD'),'Commit changed')
 pages=P('.pages-dist')
 if pages.exists():pages.rename(out/('pages-before-'+str(time.time_ns())))
 sp.run([sys.executable,'scripts/build-overseas-web.py'],check=True,env={**os.environ,'BLACKSTONE_MOBILE_RELEASE_DIR':str(dist)})
 for filename in ['check-app-updates.cjs','check-community.cjs','check-community-server.mjs','check-protected-radio.mjs','check-app-downloads.mjs']:sp.run(['node','scripts/'+filename],check=True)
 sp.run([sys.executable,src/'check_ticket.py'],check=True)
 manifest=json.loads((dist/'app-release.json').read_bytes());apk=P(manifest['android']['url']).name
 for name in [apk,'app-release.json','build-evidence.json','android-verification.txt']:shutil.copyfile(dist/name,out/name)
 data=dict(version=version,commit=commit,prior=prior,files={k:encode(P(k).read_bytes()) for k in receiver.FIXED+['.pages-dist/downloads/'+apk]})
 receiver.unpack(data);require(json.loads((out/'build-evidence.json').read_bytes())['commit']==commit,'Build identity mismatch')
 write('package.json',data);write('package-check.json',dict(sha256=sha((out/'package.json').read_bytes()),commit=commit,rollback=old['release'],tests=True));log('发布包校验通过，尚未上线')
def enable(prior):
 key.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
 if not key.exists():sp.run(['/usr/bin/ssh-keygen','-q','-t','ed25519','-C','blackstone-publish','-N','','-f',key],check=True)
 require(key.stat().st_mode&0o077==0,'Private key permissions too broad')
 body=json.dumps({'prior':prior,'public':P(str(key)+'.pub').read_text().strip(),'receiver':encode((src/'receiver.py').read_bytes())}).encode()
 log('首次配置：请在此终端输入电台服务器密码，输入时不显示字符')
 sp.run(ssh+[host,'/usr/bin/python3 -I -c '+shlex.quote((src/'enable.py').read_text())],input=body,check=True)
def verify():
 receipt=json.loads((out/'production-manifest.json').read_bytes());checks={}
 require(receipt['commit']==git('rev-parse','HEAD') and receipt['version']==version and receipt['httpsHealth'],'Receipt mismatch')
 for k in receiver.STATIC+[receiver.apk]:
  b=get('' if k.endswith('/index.html') else k.split('/',1)[1]);checks[k]=sha(b);require(checks[k]==receipt['files'][k]==receiver.new[k],'Public mismatch: '+k)
 require(json.loads(get('healthz'))['ok'] and isinstance(json.loads(get('api/community?board=all'))['posts'],list),'Service error')
 write('public-verification.json',dict(ok=True,verifiedAt=time.time(),checks=checks,commit=receipt['commit']));log(version+' 已上线，官网、社区与 APK 公网校验通过')
def publish(enable_key=False,only_verify=False):
 clean();raw=(out/'package.json').read_bytes();data=json.loads(raw);receiver.unpack(data)
 require(sha(raw)==json.loads((out/'package-check.json').read_bytes())['sha256'] and data['commit']==git('rev-parse','HEAD') and data['version']==version,'Stale package')
 if only_verify:return verify()
 if enable_key:enable(data['prior'])
 log('检查受限发布通道')
 status=json.loads(sp.check_output(auto+['status']));require(status['httpsHealth'] and status['commit'] in (data['prior'],data['commit']),'Server baseline changed')
 log('正在上传并执行服务器预检、切换与回退保护')
 result=sp.run(auto+['publish'],input=raw,stdout=sp.PIPE,timeout=720)
 lines=result.stdout.decode().splitlines();receipts=[json.loads(s[9:]) for s in lines if s.startswith('DEPLOYED ')]
 for line in lines:
  if not line.startswith('DEPLOYED '):print(line,flush=True)
 require(result.returncode==0 and len(receipts)==1 and receipts[0]['commit']==data['commit'] and receipts[0]['baseCommit']==data['prior'] and all(receipts[0]['files'][k]==v for k,v in receiver.new.items()),'Server did not confirm deployment')
 write('production-manifest.json',receipts[0]);verify()
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('action',choices=['prepare','enable-and-publish','publish','retry','verify']);action=parser.parse_args().action
 try:
  if action in ('prepare','publish'):prepare()
  if action!='prepare':publish(action=='enable-and-publish',action=='verify')
 except (Exception,SystemExit) as error:
  log('未完成：'+(str(error)[:200] if isinstance(error,SystemExit) else type(error).__name__));raise
