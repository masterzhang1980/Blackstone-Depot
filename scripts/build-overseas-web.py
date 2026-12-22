"""Build the public Cloudflare Pages folder without any local audio files."""
from hashlib import sha256
from pathlib import Path
import os
import json
import re
import shutil

root = Path(__file__).resolve().parents[1]
web = root / 'web'
out = root / '.pages-dist'
out.mkdir(exist_ok=True)

html = (web / 'index.html').read_text()
static = re.findall(r'(?:src|href)="([^"#?]+)(?:\?[^"#]*)?"', html)
files = {name for name in static if '/' not in name and Path(name).suffix in {'.css', '.js'}}
files.update({'robots.txt', 'sitemap.xml', 'app.html', 'app-download.css', 'app-download.js', 'app-release.json'})
files.add('assets/qrcode-LICENSE.txt')
image_formats = {'.png', '.svg', '.jpg', '.jpeg', '.webp', '.avif', '.ico'}
files.update(str(path.relative_to(web)) for path in (web / 'assets').rglob('*')
             if path.is_file() and path.suffix.lower() in image_formats and 'continuous-test' not in path.parts)
files.update(str(path.relative_to(web)) for path in (web / 'assets').rglob('LICENSE.txt'))
files.update(str(p.relative_to(web)) for p in (web / 'admin').rglob('*') if p.is_file() and p.suffix in {'.html', '.css', '.js', '.txt'})
expected = files | {'index.html', '404.html', '_routes.json'}
mobile_dir = os.environ.get('BLACKSTONE_MOBILE_RELEASE_DIR')
mobile_files = {}
if mobile_dir:
    mobile_dir = Path(mobile_dir).resolve()
    manifest = json.loads((mobile_dir / 'app-release.json').read_text())
    if manifest.get('schemaVersion') != 1 or not re.fullmatch(r'v\d+\.\d+', manifest.get('version', '')):
        raise SystemExit('Invalid mobile release manifest')
    if manifest.get('ios', {}).get('available'):
        raise SystemExit('iOS installation must be configured and independently verified before publication')
    android = manifest.get('android', {})
    if android.get('available'):
        name = f"downloads/blackstone-{manifest['version']}-android.apk"
        if android.get('url') != '/' + name:
            raise SystemExit('Invalid Android download URL')
        source = mobile_dir / Path(name).name
        if source.is_symlink() or not source.is_file():
            raise SystemExit('Missing Android installation package')
        data = source.read_bytes()
        if len(data) != android.get('bytes') or sha256(data).hexdigest() != android.get('sha256') or not data.startswith(b'PK'):
            raise SystemExit('Android installation package hash/size mismatch')
        mobile_files[name] = source
    expected.update(mobile_files)
for path in out.rglob('*'):
    if path.is_symlink() or (path.is_file() and str(path.relative_to(out)) not in expected):
        raise SystemExit(f'Unexpected existing release file: {path}. Use a clean build directory.')
for name in sorted(files):
    source = web / name
    if source.is_symlink() or not source.resolve().is_relative_to(web):
        raise SystemExit(f'Invalid source file: {source}')
    target = out / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    if name in static and Path(name).suffix in {'.css', '.js'}:
        version = sha256(target.read_bytes()).hexdigest()[:12]
        html = re.sub(r'(?<=["])' + re.escape(name) + r'(?:\?[^"#]*)?(?=")', f'{name}?v={version}', html)
for name, source in mobile_files.items():
    target = out / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
if mobile_dir:
    shutil.copyfile(mobile_dir / 'app-release.json', out / 'app-release.json')
html = html.replace('<head>', '<head>\n  <meta name="blackstone-playback" content="protected">', 1)
# A copied icon alone does not set the browser tab logo.
icon = 'assets/blackstone-tab-v1.png'
if not (out / icon).is_file() or not any(f'href="{icon}"' in tag for tag in re.findall(r'<link rel="icon"[^>]*>', html)):
    raise SystemExit('Missing Blackstone tab icon or homepage icon link')
(out / 'index.html').write_text(html)
# An explicit 404 prevents Pages from falling back to the homepage for old audio URLs.
(out / '404.html').write_text('''<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>404 · Blackstone Radio</title>
<h1>404</h1>
<p><a href="/">返回黑石电台 / Back to Blackstone Radio</a></p>
</html>
''')
(out / '_routes.json').write_text(json.dumps({
    'version': 1, 'include': ['/', '/index.html', '/app', '/app/', '/admin', '/admin/*', '/api/*', '/rss.xml', '/podcast/*'], 'exclude': [],
}, indent=2) + '\n')
print(f'Built {out} ({len(expected)} public files, zero programme audio files)')
