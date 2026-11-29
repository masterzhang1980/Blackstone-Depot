// Real application routes with isolated SQLite and an isolated browser profile.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import http from 'node:http';
import {Readable} from 'node:stream';
import {createApplication} from '../server/vps-server.mjs';
const {chromium} = createRequire(import.meta.url)('playwright');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-download-ui-'));
let origin = 'http://127.0.0.1';
const app = createApplication({publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin: 'https://radio.example',
  ownerEmails: 'owner@example.com', sessionSecret: 'download-ui-test-secret-'.repeat(3)});
const server = http.createServer(async (req, res) => {
  try {
    const response = await app.handle(new Request('https://radio.example' + req.url, {method: req.method, headers: req.headers}));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
  } catch {res.writeHead(500); res.end();}
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
origin += ':' + server.address().port;
const manifest = JSON.parse(fs.readFileSync('.pages-dist/app-release.json', 'utf8'));
assert.equal(manifest.android.available, true, 'Package the actual verified Android APK before running this integration');
const output = process.env.BLACKSTONE_DOWNLOAD_UI_OUTPUT;
if (output) fs.mkdirSync(output, {recursive: true});
const browser = await chromium.launch({headless: true, executablePath: process.env.BLACKSTONE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  for (const width of [1440, 390, 320]) for (const language of ['zh', 'en']) {
    const context = await browser.newContext({viewport: {width, height: 960}, acceptDownloads: true, serviceWorkers: 'block'});
    let fault = '';
    const errors = [];
    await context.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/app-release.json' && fault) {
        if (fault === 'missing') return route.fulfill({status: 503, body: '{}'});
        return route.fulfill({json: {...manifest, android: {...manifest.android, url: 'https://evil.example/app.apk'}}});
      }
      return route.continue();
    });
    try {
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/app?lang=' + language);
      await page.locator('#android-download').waitFor({state: 'visible'});
      assert.equal(await page.locator('html').getAttribute('lang'), language === 'en' ? 'en' : 'zh-CN');
      assert.equal(await page.locator('#android-download').getAttribute('href'), manifest.android.url);
      assert.ok(await page.locator('#ios-card button').isDisabled());
      assert.equal(await page.locator('#ios-card a[download]').count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow');
      if (language === 'en') assert.doesNotMatch(await page.locator('main').innerText(), /把这一夜|睡不着|准备中|安卓手机/);
      const downloadEvent = page.waitForEvent('download');
      await page.locator('#android-download').click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), path.basename(manifest.android.url));
      const artifact = await download.path();
      assert.equal(createHash('sha256').update(fs.readFileSync(artifact)).digest('hex'), manifest.android.sha256);
      if (output) await page.screenshot({path: path.join(output, `app-${width}-${language}.png`), fullPage: true});
      await page.locator('#language').click();
      assert.equal(await page.locator('html').getAttribute('lang'), language === 'en' ? 'zh-CN' : 'en');
      assert.ok(await page.locator('#android-download').isVisible());
      fault = 'missing'; await page.reload();
      await page.waitForFunction(() => document.getElementById('download-feedback').textContent.length > 0);
      assert.ok(await page.locator('#android-download').isHidden());
      assert.equal(await page.locator('#android-download').getAttribute('href'), null);
      fault = 'invalid';
      const invalidResponse = page.waitForResponse('**/app-release.json');
      await page.reload(); await invalidResponse;
      assert.ok(await page.locator('#android-download').isHidden());
      assert.equal(await page.locator('a[href*="evil.example"]').count(), 0);
      assert.deepEqual(errors, []);
      console.log(`PASS: ${width}px ${language}: real APK hash/download, language switching, no overflow, absent iOS signing and unavailable/invalid release handling.`);
    } finally {await context.close();}
  }
} finally {await browser.close(); await new Promise(resolve => server.close(resolve)); await app.db.close(); fs.rmSync(temp, {recursive: true, force: true});}
