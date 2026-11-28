"""Build the public Cloudflare Pages folder without any local audio files."""
from hashlib import sha256
from pathlib import Path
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
image_formats = {'.png', '.svg', '.jpg', '.jpeg', '.webp', '.avif', '.ico'}
files.update(str(path.relative_to(web)) for path in (web / 'assets').rglob('*')
             if path.is_file() and path.suffix.lower() in image_formats and 'continuous-test' not in path.parts)
files.update(str(path.relative_to(web)) for path in (web / 'assets').rglob('LICENSE.txt'))
files.update(str(p.relative_to(web)) for p in (web / 'admin').rglob('*') if p.is_file() and p.suffix in {'.html', '.css', '.js', '.txt'})
expected = files | {'index.html', '404.html', '_routes.json'}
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
html = html.replace('<head>', '<head>\n  <meta name="blackstone-playback" content="protected">', 1)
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
    'version': 1, 'include': ['/', '/index.html', '/admin', '/admin/*', '/api/*'], 'exclude': [],
}, indent=2) + '\n')
print(f'Built {out} ({len(expected)} public files, zero programme audio files)')
