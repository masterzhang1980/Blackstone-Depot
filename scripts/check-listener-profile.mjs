import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'https://radio.example';
const output = path.resolve('output/profile-v1.03');
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.BLACKSTONE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
 for (const [mini, language, width] of [[false, 'zh', 1440], [false, 'en', 1280], [true, 'zh', 390], [true, 'en', 320]]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-profile-'));
  const options = { publicRoot: path.resolve('.pages-dist'), storageRoot: temp, origin, ownerEmails: 'owner@example.com', sessionSecret: 'profile-test-secret-'.repeat(4) };
  let app = createApplication(options);
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: language === 'zh' ? 'zh-CN' : 'en-US' });
  let failSave = false, holdSave = null, saves = 0;
  const errors = [];
  const direct = (route, body, cookie = '') => app.handle(new Request(origin + route, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'X-Blackstone-Listener': '1', 'Content-Type': 'application/json', Cookie: cookie }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  try {
   // Real application handlers and SQLite; route transport is isolated from production.
   const transport = async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname === '/api/listener/profile') {
     saves++;
     if (holdSave) await holdSave;
     if (failSave) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'SERVICE_UNAVAILABLE' }) });
    }
    const headers = await req.allHeaders();
    const res = await app.handle(new Request(req.url(), { method: req.method(), headers, ...(['GET', 'HEAD'].includes(req.method()) ? {} : { body: req.postData() || '{}' }) }));
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
   };
   await context.route(origin + '/**', transport);
   await context.addInitScript(lang => localStorage.setItem('blackstone-v2-radio-language', JSON.stringify(lang)), language);
   const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
   const base = origin + '/' + (mini ? '?preview=mini' : '');
   await page.goto(base + '#account');
   if (mini) await page.locator('[data-panel=profile]').first().click();
   const email = 'profile-' + (mini ? 'mini' : 'web') + '-' + language + '@example.com', password = 'profile-test-only-password';
   const auth = page.locator('#listener-auth-form');
   await auth.locator('[name=email]').fill(email);
   await auth.locator('[name=displayName]').fill('初始昵称');
   await auth.locator('[name=password]').fill(password);
   await auth.locator('[name=consent]').check();
   await auth.locator('[type=submit]').click();
   await page.locator('#profile-form').waitFor();
   assert.match(await page.locator('.profile-editor .notice').textContent(), language === 'zh' ? /注册成功/ : /Account created/);
   const user = await page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')));
   assert.equal(user.name, user.id);
   const cookies = await context.cookies();
   const cookie = cookies.find(c => c.name === '__Host-blackstone-account');
   assert.ok(cookie, 'registration establishes a secure session');
   const cookiePair = cookie.name + '=' + cookie.value;
   assert.equal((await direct('/api/listener/profile', { displayName: '禁止匿名' })).status, 401);
   for (const patch of [{ displayName: '' }, { displayName: 'x'.repeat(17) }, { bio: 'x'.repeat(61) }, { avatar: 'external' }, { bio: 'bad\nbio' }]) {
    assert.equal((await direct('/api/listener/profile', patch, cookiePair)).status, 400);
   }
   // Legacy records from v1.02 must keep their ownership after adopting account IDs.
   await page.evaluate(u => {
    localStorage.setItem('blackstone-v2-user', JSON.stringify({ ...u, name: u.displayName }));
    localStorage.setItem('blackstone-v2-favorites', JSON.stringify([{ owner: u.displayName, channel: 'blackstone' }]));
    localStorage.setItem('blackstone-v2-posts', JSON.stringify([{ id: 'profile-note', channel: 'blackstone', author: u.displayName, text: '一段测试留言', replies: [{ author: u.displayName, text: '回应' }] }]));
   }, user);
   await page.reload();
   await page.locator('[data-panel=profile]').first().click();
   assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-favorites'))[0].owner), user.id);
   const name = page.locator('#profile-form [name=displayName]'), bio = page.locator('#profile-form [name=bio]');
   await name.fill('认真听歌的人'); await bio.fill('今晚，听一点不一样的。');
   await page.locator('[data-avatar=night]').click();
   assert.equal(await name.inputValue(), '认真听歌的人');
   assert.equal(await bio.inputValue(), '今晚，听一点不一样的。');
   assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')).avatar), 'stone', 'unsaved avatar does not change account');
   failSave = true;
   await page.locator('#profile-form [type=submit]').click();
   await page.waitForFunction(() => document.querySelector('#profile-feedback')?.classList.contains('error'));
   assert.equal(await name.inputValue(), '认真听歌的人');
   assert.equal(await page.locator('[data-avatar=night]').getAttribute('aria-pressed'), 'true');
   failSave = false;
   let release;
   holdSave = new Promise(resolve => { release = resolve; });
   await page.locator('#profile-form [type=submit]').click();
   await page.waitForFunction(() => document.querySelector('#profile-form')?.getAttribute('aria-busy') === 'true');
   assert.equal(await name.isDisabled(), true);
   await page.locator('#profile-form').evaluate(f => f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
   release(); holdSave = null;
   await page.waitForFunction(() => /资料已保存|Profile saved/.test(document.querySelector('#profile-feedback')?.textContent || ''));
   assert.equal(saves, 2, 'double submit sends only one saving request');
   const stored = (await (await direct('/api/listener/session', undefined, cookiePair)).json()).user;
   assert.equal(stored.displayName, '认真听歌的人'); assert.equal(stored.avatar, 'night'); assert.equal(stored.bio, '今晚，听一点不一样的。');
   assert.equal(await page.locator('#account-label').textContent(), '@认真听歌的人');
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'profile fits viewport');
   await page.screenshot({ path: path.join(output, (mini ? 'mobile' : 'desktop') + '-' + language + '.png'), fullPage: true });
   await page.locator('#profile-form [data-action=account-overview]').click();
   assert.match(await page.locator('main').textContent(), /认真听歌的人/);
   assert.match(await page.locator('main').textContent(), /今晚，听一点不一样的。/);
   await app.db.close(); app = createApplication(options);
   await page.reload();
   await page.locator('[data-panel=profile]').first().click();
   assert.equal(await name.inputValue(), '认真听歌的人');
   assert.equal(await bio.inputValue(), '今晚，听一点不一样的。');
   assert.equal(await page.locator('[data-avatar=night]').getAttribute('aria-pressed'), 'true');
   await page.goto(base + '#community?channel=blackstone&post=profile-note');
   assert.match(await page.locator('.forum-thread .post-meta').textContent(), /认真听歌的人/);
   assert.equal(await page.locator('[data-delete=profile-note]').count(), 1);
   // A separate browser has no local profile cache and must read the saved server profile.
   const fresh = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-US' });
   await fresh.route(origin + '/**', transport);
   const loginPage = await fresh.newPage();
   await loginPage.goto(base + '#account');
   if (mini) await loginPage.locator('[data-panel=profile]').first().click();
   await loginPage.locator('[data-action=listener-auth-mode]').click();
   await loginPage.locator('[name=email]').fill(email);
   await loginPage.locator('[name=password]').fill(password);
   await loginPage.locator('#listener-auth-form [type=submit]').click();
   await loginPage.locator(mini ? '.account-member-card' : '.desktop-account-card').waitFor();
   assert.match(await loginPage.locator('main').textContent(), /认真听歌的人/);
   await loginPage.locator('[data-panel=profile]').first().click();
   assert.equal(await loginPage.locator('[name=bio]').inputValue(), stored.bio);
   assert.equal(await loginPage.locator('[data-avatar=night]').getAttribute('aria-pressed'), 'true');
   const signedIn = await loginPage.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')));
   assert.equal(signedIn.id, user.id); assert.equal(signedIn.name, user.id);
   await fresh.close();
   assert.deepEqual(errors, []);
   console.log('PASS profile:', mini ? 'mobile' : 'desktop', language, width, 'registration, draft, failure/retry, persistence, identity, validation');
  } finally { await context.close(); await app.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
 }
} finally { await browser.close(); }
