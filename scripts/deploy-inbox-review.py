"""Deploy the verified inbox workflow from one immutable Git commit on the VPS."""
import concurrent.futures
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.request

commit, reviewer_id = sys.argv[1:3]
assert re.fullmatch(r'[a-f0-9]{40}', commit)
assert re.fullmatch(r'[a-f0-9-]{36}', reviewer_id)
base_commit = 'e333fa312e9361c1b1b83f101c6bf0a904ca2e7b'
base = pathlib.Path('/opt/blackstone/releases/v1.26-channel-upload-20261218')
target = pathlib.Path('/opt/blackstone/releases/v1.27-inbox-review-20261218')
current = pathlib.Path('/opt/blackstone/current')
config = pathlib.Path('/etc/blackstone/service.env')
backup = pathlib.Path('/root/blackstone-backups/service-env-before-v127')
node = '/opt/blackstone-runtime/node-v24.22.3-linux-x64/bin/node'
files = ['server/content.js', 'server/community.mjs', 'server/station-notices.mjs',
         'server/vps-storage.mjs', 'server/vps-server.mjs', 'server/episode-reviews.mjs',
         'web/app.js', 'web/admin/admin.js']
digest = lambda data: hashlib.sha256(data).hexdigest()
dest = lambda source: source.replace('web/', '.pages-dist/', 1) if source.startswith('web/') else source

def download(ref, source):
    url = 'https://raw.githubusercontent.com/masterzhang1980/Blackstone-Depot/' + ref + '/' + source
    return urllib.request.urlopen(url, timeout=30).read()

assert current.resolve() == base, 'Unexpected production baseline'
assert not target.exists() and not backup.exists(), 'Release or config backup already exists'
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    new = dict(zip(files, pool.map(lambda source: download(commit, source), files)))
    old_files = [source for source in files if source != 'server/episode-reviews.mjs']
    old = dict(zip(old_files, pool.map(lambda source: download(base_commit, source), old_files)))
for source in old_files:
    assert digest((base / dest(source)).read_bytes()) == digest(old[source]), 'Baseline mismatch: ' + source
assert not (base / 'server/episode-reviews.mjs').exists()
original_config = config.read_bytes()
shutil.copytree(base, target, symlinks=True)
for source, content in new.items():
    file = target / dest(source)
    file.write_bytes(content)
    file.chmod(0o644)
    subprocess.run([node, '--check', str(file)], check=True)
html = target / '.pages-dist/index.html'
text = html.read_text()
old_key, new_key = digest(old['web/app.js'])[:12], digest(new['web/app.js'])[:12]
assert 'app.js?v=' + old_key in text, 'Unexpected app cache key'
html.write_text(text.replace('app.js?v=' + old_key, 'app.js?v=' + new_key))
html.chmod(0o644)

def run_node(source):
    return subprocess.check_output([node, '--input-type=module', '-e', source], text=True)

# Read only the designated account. Credentials remain inside the private env file.
# Load private configuration first, then create/read blobs as the service account.
# Root-owned 0600 migration blobs cannot be read by the running application.
setup = 'process.loadEnvFile("/etc/blackstone/service.env");process.setgroups([]);process.setgid("blackstone");process.setuid("blackstone");'
setup += 'const {createApplication}=await import(' + json.dumps(str(target / 'server/vps-server.mjs')) + ');'
setup += 'const app=createApplication({publicRoot:' + json.dumps(str(target / '.pages-dist')) + ',storageRoot:process.env.STORAGE_ROOT,origin:process.env.PUBLIC_ORIGIN,ownerEmails:process.env.ADMIN_EMAILS,sessionSecret:process.env.RADIO_SESSION_SECRET,episodeReviewerId:' + json.dumps(reviewer_id) + ',listenerMailer:{enabled:false},mysql:{host:process.env.MYSQL_HOST,port:process.env.MYSQL_PORT,user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE}});'
preflight = setup + 'try{const user=await app.env.listenerForAdministration(' + json.dumps(reviewer_id) + ');if(!user||user.display_name!=="暗地")throw Error("Reviewer identity mismatch");console.log("Reviewer identity verified");}finally{await app.db.close();}'
print(run_node(preflight), flush=True)
backup.parent.mkdir(parents=True, exist_ok=True)
backup.write_bytes(original_config)
backup.chmod(0o600)
config_text = original_config.decode()
line = 'EPISODE_REVIEWER_LISTENER_ID=' + reviewer_id
if re.search(r'^EPISODE_REVIEWER_LISTENER_ID=', config_text, re.M):
    config_text = re.sub(r'^EPISODE_REVIEWER_LISTENER_ID=.*$', line, config_text, flags=re.M)
else:
    config_text = config_text.rstrip('\n') + '\n' + line + '\n'
link = pathlib.Path('/opt/blackstone/current-v127')
assert not link.exists() and not link.is_symlink()
activated = False
try:
    config.write_text(config_text)
    config.chmod(0o600)
    os.symlink(target, link)
    os.replace(link, current)
    activated = True
    subprocess.run(['systemctl', 'restart', 'blackstone-radio'], check=True)
    for attempt in range(15):
        try:
            assert json.load(urllib.request.urlopen('https://blkstone.net/healthz', timeout=8)).get('ok')
            break
        except Exception:
            if attempt == 14:
                raise
            time.sleep(1)
    live = urllib.request.urlopen('https://blkstone.net/app.js', timeout=15).read()
    assert digest(live) == digest(new['web/app.js']), 'Public app digest mismatch'
    for source in files:
        assert digest((target / dest(source)).read_bytes()) == digest(new[source])
    request = urllib.request.Request('https://blkstone.net/api/inbox/confirm-episode', data=b'{"id":"00000000-0000-0000-0000-000000000000"}', headers={'Origin':'https://blkstone.net','Content-Type':'application/json','X-Blackstone-Listener':'1'})
    try:
        urllib.request.urlopen(request, timeout=10)
        raise AssertionError('Anonymous confirmation must fail')
    except urllib.error.HTTPError as error:
        assert error.code == 401
    migrate = setup + 'const {readState}=await import(' + json.dumps(str(target / 'server/content.js')) + ');const {routePendingEpisodeReviews}=await import(' + json.dumps(str(target / 'server/episode-reviews.mjs')) + ');try{const before=await readState(app.env);const published=JSON.stringify(before.data.episodes.map(r=>[r.id,r.published]));const result=await routePendingEpisodeReviews(app);const after=await readState(app.env);if(published!==JSON.stringify(after.data.episodes.map(r=>[r.id,r.published])))throw Error("Published programmes changed");const pending=after.data.episodes.filter(r=>r.submission?.reviewerId===app.env.EPISODE_REVIEWER_LISTENER_ID);for(const row of pending){const receipt=await app.db.prepare("SELECT account_id FROM message_receipts WHERE message_id=? AND account_id=?").get(row.submission.id,app.env.EPISODE_REVIEWER_LISTENER_ID);if(!receipt)throw Error("Missing reviewer receipt");}console.log(JSON.stringify({...result,pendingReviews:pending.length,publishedUnchanged:true}));}finally{await app.db.close();}'
    migration = json.loads(run_node(migrate))
    content = json.load(urllib.request.urlopen('https://blkstone.net/api/content', timeout=10))
    assert isinstance(content.get('episodes'), list), 'Public content unavailable after migration'
except Exception:
    if activated:
        os.symlink(base, link)
        os.replace(link, current)
    config.write_bytes(original_config)
    config.chmod(0o600)
    subprocess.run(['systemctl', 'restart', 'blackstone-radio'], check=True)
    raise
record = {'version':'v1.27','commit':commit,'release':str(target),'rollback':str(base),
          'health':True,'publicContent':True,'migrationAsServiceUser':True,'runtimeHashes':{dest(source):digest(new[source]) for source in files},
          'reviewerBoundById':True,'anonymousConfirmationStatus':401,'migration':migration,
          'homepageCoverChanged':False,'androidPackageChanged':False,'realProgrammeConfirmed':False}
(target / 'inbox-review-deployment.json').write_text(json.dumps(record, indent=2) + '\n')
print('DEPLOYED ' + json.dumps(record), flush=True)
