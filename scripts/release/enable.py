# First use only. Run via an interactive password-authenticated SSH session.
import os,base64,json,sys,re,stat
from pathlib import Path as P
req=json.load(sys.stdin)
public=req['public']
if not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]{60,120} blackstone-publish',public):raise ValueError('Unexpected public key')
base=P('/opt/blackstone/current').resolve(strict=True)
if base.parent!=P('/opt/blackstone/releases') or json.loads((base/'community-deployment.json').read_bytes())['commit']!=req['prior']:raise ValueError('Server changed')
script=base64.b64decode(req['receiver'],validate=True);compile(script,'receiver','exec')
config=P('/root/.ssh');config.mkdir(mode=0o700,exist_ok=True)
keys=config/'authorized_keys';helper=config/'blackstone-publish.py'
for p in (config,keys,helper):
 if p.is_symlink() or (p.exists() and (p.stat().st_uid!=0 or p.stat().st_mode & 0o022)):raise ValueError('Check SSH permissions')
if helper.exists() and helper.read_bytes()!=script:raise ValueError('Existing receiver differs; manual review required')
line='restrict,command="/usr/bin/python3 -I /root/.ssh/blackstone-publish.py" '+public
existing=keys.read_text().splitlines() if keys.exists() else []
if any(public.split()[1] in entry and line!=entry for entry in existing):raise ValueError('Conflicting key')
os.umask(0o077)
if not helper.exists():
 with helper.open('xb') as f:f.write(script)
if line not in existing:
 with keys.open('a') as f:f.write('\n'+line+'\n')
print('受限发布公钥已配置。')
