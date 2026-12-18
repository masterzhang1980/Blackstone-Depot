// Real browser + actual application handlers and isolated SQLite; no live mail.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'https://radio.example', password = 'simple-ui-test-password', replacement = 'replacement-test-password';
const output = path.resolve('output/simple-registration-v1.23');
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.BLACKSTONE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
  for (const [mini, language, width] of [[false, 'zh', 1440], [false, 'en', 1280], [true, 'zh', 390], [true, 'en', 320]]) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-simple-ui-'));
    const mail = [], calls = [], errors = [];
    const mailer = { enabled: true,
      verification: async (...args) => { throw new Error('registration must not send verification mail'); },
      passwordReset: async (email, name, code) => mail.push({ email, code }) };
    const app = createApplication({ publicRoot: path.resolve('web'), storageRoot: temp, origin,
      ownerEmails: 'owner@example.com', sessionSecret: 'simple-ui-isolated-secret-'.repeat(4), listenerMailer: mailer });
    const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: 'block' });
    try {
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith('/api/listener/')) calls.push({ path: url.pathname, data: req.postDataJSON() });
        const response = await app.handle(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(),
          ...(['GET', 'HEAD'].includes(req.method()) ? {} : { body: req.postData() || '{}' }) }));
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
      });
      await context.addInitScript(lang => localStorage.setItem('blackstone-v2-radio-language', JSON.stringify(lang)), language);
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      const base = origin + '/' + (mini ? '?preview=mini' : '') + '#account';
      await page.goto(base);
      if (!await page.locator('#listener-auth-form').count()) await page.locator('[data-panel=profile]').first().click();
      const form = page.locator('#listener-auth-form');
      await form.waitFor();
      assert.equal(await form.locator('input:not([type=checkbox])').count(), 2);
      assert.equal(await form.locator('[name=displayName], [name=code]').count(), 0);
      const capture = async stage => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits viewport');
        if (language === 'en') assert.doesNotMatch(await page.locator('main').innerText(), /[\u3400-\u9fff]/, stage + ' translated');
        await page.screenshot({ path: path.join(output, `${width}-${language}-${stage}.png`), fullPage: true });
      };
      await capture('register');
      const email = `simple-${width}-${language}@example.com`;
      const submit = async secret => {
        await form.locator('[name=email]').fill(email);
        await form.locator('[name=password]').fill(secret);
        await form.locator('[type=submit]').click();
      };
      await form.locator('[name=consent]').check();
      await submit(password);
      await page.locator('[data-action=logout]').waitFor();
      assert.equal(mail.length, 0);
      assert.equal(calls.filter(c => /verification|verify-email/.test(c.path)).length, 0);
      const registration = calls.find(c => c.path.endsWith('/register'));
      assert.equal(registration.data.displayName, undefined);
      const user = await page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')));
      assert.equal(user.email, email); assert.equal(user.emailVerified, false);
      assert.match(user.displayName, /^听众[0-9a-f]{6}$/);
      assert.ok((await context.cookies()).some(c => c.name === '__Host-blackstone-account'));
      assert.equal(await page.locator('#profile-form, #listener-code-form').count(), 0, 'no extra step after registration');
      await page.locator('[data-action=logout]').click();
      await form.waitFor();
      if (await form.locator('[name=consent]').count()) await page.locator('[data-mode=login]').click();
      await submit(password);
      await page.locator('[data-action=logout]').waitFor();
      await page.locator('[data-action=logout]').click();
      await form.waitFor();
      if (await form.locator('[name=consent]').count()) await page.locator('[data-mode=login]').click();
      await page.locator('[data-mode=forgot]').click();
      await capture('forgot');
      await page.locator('#listener-email-form [name=email]').fill(email);
      await page.locator('#listener-email-form [type=submit]').click();
      const reset = page.locator('#listener-code-form');
      await reset.waitFor();
      assert.equal(mail.length, 1); assert.equal(mail[0].email, email);
      await reset.locator('[name=code]').fill(mail[0].code);
      await reset.locator('[name=password]').fill(replacement);
      await reset.locator('[name=confirmPassword]').fill(replacement);
      await capture('reset');
      await reset.locator('[type=submit]').click();
      await form.waitFor();
      assert.equal((await context.cookies()).some(c => c.name === '__Host-blackstone-account'), false);
      await submit(password);
      await page.waitForFunction(() => /邮箱或密码不正确|email or password/i.test(document.querySelector('.auth-feedback')?.textContent || ''));
      await submit(replacement);
      await page.locator('[data-action=logout]').waitFor();
      assert.deepEqual(errors, []);
      console.log(`PASS: ${width}px ${language}: two-field registration, no mail/verification, immediate session, login, recovery, old password rejected, new password accepted.`);
    } finally { await context.close(); await app.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
  }
} finally { await browser.close(); }
