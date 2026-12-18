"""Explicitly confirmed v1.28 deployment. Never run as a startup migration."""
import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument('commit')
parser.add_argument('revision', help='The exact content revision inspected and confirmed for deletion')
parser.add_argument('--apply-confirmed-cleanup', action='store_true', required=True)
args = parser.parse_args()
assert re.fullmatch('[a-f0-9]{40}', args.commit)
assert re.fullmatch('[a-f0-9]{64}', args.revision)
base_commit = '7c574482fd36afd03715ef7cd17b941616c61118'
base = pathlib.Path('/opt/blackstone/releases/v1.27-inbox-review-20261218')
target = pathlib.Path('/opt/blackstone/releases/v1.28-episode-management-20261219')
current = pathlib.Path('/opt/blackstone/current')
link = pathlib.Path('/opt/blackstone/current-v128')
node = '/opt/blackstone-runtime/node-v24.22.3-linux-x64/bin/node'
kept_id = '1d8702b1-0d13-41a2-a99a-8ed53b6230e8'
removed_id = 'af9b189a-e9c6-4243-8908-7468b9eb3ee4'
files = ['server/content.js', 'server/vps-auth.mjs', 'server/vps-server.mjs',
         'server/episode-cleanup.mjs', 'functions/_middleware.js', 'web/app.js',
         'web/admin/admin.js', 'web/admin/index.html', 'web/ui-en.js']
metadata = ['VERSION', 'release.json', 'release-notes.json']
digest = lambda data: hashlib.sha256(data).hexdigest()
dest = lambda name: name.replace('web/', '.pages-dist/', 1) if name.startswith('web/') else name

def download(ref, name):
    url = 'https://raw.githubusercontent.com/masterzhang1980/Blackstone-Depot/' + ref + '/' + name
    return urllib.request.urlopen(url, timeout=30).read()

assert current.resolve() == base, 'Unexpected production baseline'
assert not target.exists() and not link.exists() and not link.is_symlink()
old_files = [name for name in files if name != 'server/episode-cleanup.mjs']
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    new = dict(zip(files + metadata, pool.map(lambda name: download(args.commit, name), files + metadata)))
    old = dict(zip(old_files, pool.map(lambda name: download(base_commit, name), old_files)))
for name in old_files:
    assert digest((base / dest(name)).read_bytes()) == digest(old[name]), 'Baseline mismatch: ' + name

setup = 'process.loadEnvFile("/etc/blackstone/service.env");process.setgroups([]);process.setgid("blackstone");process.setuid("blackstone");'
setup += 'const {createApplication}=await import(' + json.dumps(str(target / 'server/vps-server.mjs')) + ');'
setup += 'const {readState}=await import(' + json.dumps(str(target / 'server/content.js')) + ');'
setup += 'const app=createApplication({publicRoot:' + json.dumps(str(target / '.pages-dist')) + ',storageRoot:process.env.STORAGE_ROOT,origin:process.env.PUBLIC_ORIGIN,ownerEmails:process.env.ADMIN_EMAILS,sessionSecret:process.env.RADIO_SESSION_SECRET,listenerMailer:{enabled:false},mysql:{host:process.env.MYSQL_HOST,port:process.env.MYSQL_PORT,user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE}});'

def run_node(body):
    return subprocess.check_output([node, '--input-type=module', '-e', setup + 'try{' + body + '}finally{await app.db.close();}'], text=True)

shutil.copytree(base, target, symlinks=True)
for name, content in new.items():
    file = target / dest(name)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(content)
    file.chmod(0o644)
    if file.suffix in ('.js', '.mjs'):
        subprocess.run([node, '--check', str(file)], check=True)
html = target / '.pages-dist/index.html'
text = html.read_text()
for name in ('app.js', 'ui-en.js'):
    previous = name + '?v=' + digest(old['web/' + name])[:12]
    assert previous in text, 'Unexpected cache key: ' + name
    text = text.replace(previous, name + '?v=' + digest(new['web/' + name])[:12])
html.write_text(text)
html.chmod(0o644)
expected = json.dumps(args.revision)
receipt_key = 'cms/history/v1.28-cleanup-' + args.commit + '.json'
preflight = 'const {data,etag}=await readState(app.env);if(etag!==' + expected + ')throw Error("Content changed; inspect and confirm again");'
preflight += 'if(await app.env.RADIO_AUDIO.head(' + json.dumps(receipt_key) + '))throw Error("Cleanup receipt already exists; inspect earlier attempt");'
preflight += 'const reviewer=await app.env.listenerForAdministration(app.env.EPISODE_REVIEWER_LISTENER_ID);if(reviewer?.display_name!=="暗地")throw Error("Private reviewer identity mismatch");'
preflight += 'if(data.episodes.length!==2||!data.episodes.some(r=>r.id===' + json.dumps(kept_id) + '&&r.published?.channel==="blackstone")||!data.episodes.some(r=>r.id===' + json.dumps(removed_id) + '&&!r.published&&r.draft.channel==="jazz"&&r.draft.number==="001"))throw Error("Deletion targets differ from confirmed preflight");'
preflight += 'console.log(JSON.stringify({revision:etag,published:1,removeDrafts:1,reviewerVerified:true}));'
print('PREFLIGHT ' + run_node(preflight), flush=True)
migration = None
activated = False
stopped = False
try:
    subprocess.run(['systemctl', 'stop', 'blackstone-radio'], check=True)
    stopped = True
    body = preflight.replace('console.log(JSON.stringify({revision:etag,published:1,removeDrafts:1,reviewerVerified:true}));', '')
    body += 'const published=JSON.stringify(data.episodes.find(r=>r.id===' + json.dumps(kept_id) + ').published),users=JSON.stringify(data.users),products=JSON.stringify(data.products);'
    body += 'const {cleanupEpisodes}=await import(' + json.dumps(str(target / 'server/episode-cleanup.mjs')) + ');const result=await cleanupEpisodes(app,' + expected + ',{receiptKey:' + json.dumps(receipt_key) + '});'
    body += 'const after=await readState(app.env);if(after.data.episodes.length!==1||JSON.stringify(after.data.episodes[0].published)!==published||JSON.stringify(after.data.users)!==users||JSON.stringify(after.data.products)!==products)throw Error("Preservation check failed");console.log(JSON.stringify(result));'
    migration = json.loads(run_node(body))
    os.symlink(target, link)
    os.replace(link, current)
    activated = True
    subprocess.run(['systemctl', 'start', 'blackstone-radio'], check=True)
    stopped = False
    for attempt in range(20):
        try:
            assert json.load(urllib.request.urlopen('https://blkstone.net/healthz', timeout=8)).get('ok')
            break
        except Exception:
            if attempt == 19:
                raise
            time.sleep(1)
    content = json.load(urllib.request.urlopen('https://blkstone.net/api/content', timeout=15))
    assert [row['id'] for row in content['episodes']] == [kept_id]
    assert set(content['managedChannels']) == {'blackstone', 'jazz', 'hiphop', 'retro', 'instrumental'}
    for name in ('app.js', 'ui-en.js'):
        assert digest(urllib.request.urlopen('https://blkstone.net/' + name, timeout=15).read()) == digest(new['web/' + name])
    for name in files:
        assert digest((target / dest(name)).read_bytes()) == digest(new[name])
except Exception:
    if not stopped:
        subprocess.run(['systemctl', 'stop', 'blackstone-radio'], check=True)
    # Recover the transaction receipt even if validation or stdout/JSON decoding failed.
    migration = json.loads(run_node('const receipt=await app.env.RADIO_AUDIO.get(' + json.dumps(receipt_key) + ');console.log(JSON.stringify(receipt?await receipt.json():null));'))
    if migration:
        restore = 'await app.db.transaction(async()=>{const {etag}=await readState(app.env);if(etag!==' + json.dumps(migration['revision']) + ')throw Error("Concurrent content change; refusing automatic restore");const backup=await app.env.RADIO_AUDIO.get(' + json.dumps(migration['backupKey']) + ');if(!backup)throw Error("Private backup missing");const restored=await app.env.RADIO_AUDIO.put("cms/state.json",JSON.stringify(await backup.json()),{onlyIf:{etagMatches:etag},httpMetadata:{contentType:"application/json"}});if(!restored)throw Error("Restore conflict");});console.log("Content restored");'
        print(run_node(restore), flush=True)
    else:
        run_node('if((await readState(app.env)).etag!==' + expected + ')throw Error("Content changed without cleanup receipt; manual recovery required");')
    if activated:
        os.symlink(base, link)
        os.replace(link, current)
    subprocess.run(['systemctl', 'start', 'blackstone-radio'], check=True)
    raise
record = {'version':'v1.28','commit':args.commit,'release':str(target),'rollback':str(base),'health':True,
          'publishedSelectPreserved':True,'allChannelsManaged':True,'migration':migration,
          'mediaDeleted':False,'membersChanged':False,'androidPackageChanged':False,
          'runtimeHashes':{dest(name):digest(new[name]) for name in files}}
receipt = target / 'episode-management-deployment.json'
receipt.write_text(json.dumps(record, indent=2, ensure_ascii=False) + '\n')
receipt.chmod(0o600)
print('DEPLOYED ' + json.dumps(record, ensure_ascii=False), flush=True)
