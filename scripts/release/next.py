"""Start a new release from the verified local production commit, never deploy on edit."""
from publish import *
from datetime import date
parser=argparse.ArgumentParser();parser.add_argument('--native',action='store_true');parser.add_argument('--zh',required=True);parser.add_argument('--en',required=True);args=parser.parse_args()
old=baseline();require(old['commit']==git('rev-parse','HEAD') and old['version']==version,'Start from verified production commit')
paths=['VERSION','release.json','release-notes.json','native-app/package.json','native-app/android/app/build.gradle','CHANGELOG.md']
require(not git('status','--porcelain','--',*paths),'Version files have pending changes')
major,minor=version.split('.');v=f'{major}.{int(minor)+1:02d}'
r=json.loads(P('release.json').read_bytes());pkg=json.loads((app/'package.json').read_bytes());head,patch=pkg['version'].rsplit('.',1);name=head+'.'+str(int(patch)+1);code=r['androidVersionCode']+1
r.update(version=v,productionRelease=P(old['release']).name,productionBaseline=P(old['release']).name,status='development',targetRelease=v+'-web-android',androidVersionCode=code,androidVersionName=name)
if args.native:r['androidUiMinBuild']=code
pkg['version']=name;today=date.today().isoformat();notes=dict(version=v,announce=False,publishedAt=today,notes=dict(zh=[args.zh],en=[args.en]))
sp.run(['git','switch','-c',v],check=True)
for path,obj in zip(paths[1:4],[r,notes,pkg]):P(path).write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n')
P('VERSION').write_text(v+'\n');gradle=P(paths[4]);gradle.write_text(re.sub(r'versionName "[^"]+"',f'versionName "{name}"',re.sub(r'versionCode \d+',f'versionCode {code}',gradle.read_text())))
p=P('CHANGELOG.md');p.write_text(p.read_text().replace('# 版本记录\n',f'# 版本记录\n\n## {v} · {today}（待上线）\n\n- {args.zh} Android {name}（Build {code}）。\n',1));print(v,name,code,'Review changes and commit before publication.')
