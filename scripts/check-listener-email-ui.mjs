import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';

// NODE_PATH may point at an existing Playwright installation. No server listens
// on a port, no live mail is sent, and no production endpoint is contacted.
const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'https://radio.example';
const screenshots = process.env.BLACKSTONE_EMAIL_UI_OUTPUT;
if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.BLACKSTONE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const password = 'listener-ui-test-password', replacement = 'listener-ui-new-password';
try {
 for (const [mini, language, width] of [[false, 'zh', 1440], [false, 'en', 1280], [true, 'zh', 390], [true, 'en', 320]]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-email-ui-'));
  const mail = [], calls = [], errors = [], consoleMessages = [];
  const mailer = { enabled: false,
   verification: async (email, name, url) => mail.push({ email, kind: 'verify', url }),
   passwordReset: async (email, name, url) => mail.push({ email, kind: 'reset', url }) };
  const app = createApplication({ publicRoot: path.resolve('web'), storageRoot: temp, origin, ownerEmails: 'owner@example.com', sessionSecret: 'email-ui-test-secret-'.repeat(4), listenerMailer: mailer });
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: language === 'zh' ? 'zh-CN' : 'en-US', serviceWorkers: 'block' });
  let injected = null, hold = null, heldPath = '', failConfig = false;
  try {
   await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/listener/')) calls.push({ path: url.pathname, method: req.method() });
    if (url.pathname === heldPath && hold) await hold;
    // Explicit transport fault injection; all other responses use real handlers.
    if (failConfig && url.pathname === '/api/listener/config') return route.fulfill({ status: 503, json: { error: 'SERVICE_UNAVAILABLE' } });
    if (injected?.path === url.pathname) return route.fulfill({ status: injected.status, json: { error: injected.error } });
    const response = await app.handle(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), ...(['GET', 'HEAD'].includes(req.method()) ? {} : { body: req.postData() || '{}' }) }));
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
   });
   await context.addInitScript(lang => localStorage.setItem('blackstone-v2-radio-language', JSON.stringify(lang)), language);
   const page = await context.newPage(); await page.clock.install();
   page.on('pageerror', error => errors.push(error.message));
   page.on('console', message => consoleMessages.push(message.text()));
   const base = origin + '/' + (mini ? '?preview=mini' : '');
   const capture = async stage => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), stage + ' fits viewport');
    if (screenshots) await page.screenshot({ path: path.join(screenshots, `${mini ? 'mini' : 'desktop'}-${language}-${stage}.png`), fullPage: true });
   };
   const count = action => calls.filter(c => c.path === '/api/listener/' + action && c.method === 'POST').length;
   const feedback = pattern => page.waitForFunction(source => new RegExp(source).test(document.querySelector('.auth-feedback')?.textContent || ''), pattern.source);
   const user = () => page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')));
   const openAccount = async () => { await page.goto(base + '#account'); if (mini && !await page.locator('#listener-auth-form').count()) await page.locator('[data-panel=profile]').first().click(); await page.locator('#listener-auth-form').waitFor(); };
   const submitAuth = async (email, registering = false, secret = password) => {
    const form = page.locator('#listener-auth-form');
    await form.locator('[name=email]').fill(email); await form.locator('[name=password]').fill(secret);
    if (registering) { await form.locator('[name=displayName]').fill('听众甲'); await form.locator('[name=consent]').check(); }
    await form.locator('[type=submit]').click();
   };
   const signOut = async () => {
    await page.evaluate(async () => { await fetch('/api/listener/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Blackstone-Listener': '1' }, body: '{}' }); });
    await page.reload(); if (mini) await page.locator('[data-panel=profile]').first().click();
    await page.locator('#listener-auth-form').waitFor();
   };
   const verifyPrivacy = async token => {
    assert.equal(page.url(), base + '#account', 'fragment secret is removed immediately');
    assert.equal(await page.evaluate(secret => document.documentElement.outerHTML.includes(secret) || JSON.stringify(localStorage).includes(secret) || JSON.stringify(sessionStorage).includes(secret) || JSON.stringify(history.state).includes(secret), token), false, 'no token in DOM, storage or history state');
    assert.ok(!consoleMessages.some(message => message.includes(token)), 'no token in browser console');
   };
   const visitMail = async message => {
    const token = new URLSearchParams(message.url.split('?')[1]).get(message.kind);
    // A separate full document load must scrub the URL before config/session resolve.
    const landing = await context.newPage(); landing.on('pageerror', error => errors.push(error.message));
    landing.on('console', message => consoleMessages.push(message.text()));
    let unblock; heldPath = '/api/listener/config'; hold = new Promise(resolve => { unblock = resolve; });
    await landing.goto(base + '#account?' + message.kind + '=' + token, { waitUntil: 'domcontentloaded' });
    await landing.waitForFunction(() => location.hash === '#account');
    assert.equal(await landing.evaluate(secret => document.documentElement.outerHTML.includes(secret) || JSON.stringify(localStorage).includes(secret) || JSON.stringify(sessionStorage).includes(secret), token), false);
    const before = count(message.kind === 'verify' ? 'verify-email' : 'reset-password');
    unblock(); hold = null; heldPath = '';
    await landing.locator(message.kind === 'verify' ? '[data-action=listener-verify]' : '#listener-reset-form').waitFor();
    assert.equal(count(message.kind === 'verify' ? 'verify-email' : 'reset-password'), before, 'initial link load is passive');
    await landing.close();
    await page.goto(base + '#account?' + message.kind + '=' + token);
    await page.locator(message.kind === 'verify' ? '[data-action=listener-verify]' : '#listener-reset-form').waitFor();
    await verifyPrivacy(token); await capture(message.kind); return token;
   };
   const verify = async message => {
    const before = count('verify-email'), token = await visitMail(message);
    assert.equal(count('verify-email'), before, 'opening a mail link never consumes it');
    let release; heldPath = '/api/listener/verify-email'; hold = new Promise(resolve => { release = resolve; });
    await page.locator('[data-action=listener-verify]').click();
    assert.equal(await page.locator('[data-action=listener-verify]').isDisabled(), true);
    await page.locator('[data-action=listener-verify]').evaluate(button => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    release(); hold = null; heldPath = '';
    await feedback(/邮箱验证成功|Email verified/);
    assert.equal(count('verify-email'), before + 1, 'busy verification is single flight');
    await verifyPrivacy(token);
   };

   // Real disabled config retains v1.03 registration, profile and immutable ID behavior.
   await openAccount();
   assert.match(await page.locator('.notice').first().textContent(), /邮箱验证暂未开通|Email verification is not enabled/);
   const legacyEmail = 'legacy-' + language + '-' + mini + '@example.com';
   await submitAuth(legacyEmail, true); await page.locator('#profile-form').waitFor();
   const legacy = await user(); assert.equal(legacy.id, legacy.name);
   await page.locator('#profile-form [name=displayName]').fill('保留昵称');
   await page.locator('#profile-form [name=bio]').fill('保留简介');
   await page.locator('[data-avatar=night]').click();
   await page.locator('#profile-form [type=submit]').click();
   await page.waitForFunction(() => /资料已保存|Profile saved/.test(document.querySelector('#profile-feedback')?.textContent || ''));
   assert.equal((await user()).id, legacy.id);
   mailer.enabled = true;
   await page.reload(); await page.locator('[data-panel=profile]').first().click();
   await page.locator('.listener-email-status').waitFor();
   assert.match(await page.locator('.listener-email-status').textContent(), /邮箱尚未验证|Email not verified/);
   await page.locator('[data-action=listener-email-send]').click();
   await feedback(/如果此邮箱需要验证|If this email needs verification/);
   assert.equal(await page.locator('[data-action=listener-email-send]').isDisabled(), true);
   await verify(mail.find(m => m.email === legacyEmail));
   assert.equal((await user()).id, legacy.id, 'verification does not replace a signed-in identity');
   await submitAuth(legacyEmail); await page.locator('[data-panel=profile]').first().click();
   await page.locator('#profile-form').waitFor();
   assert.match(await page.locator('.listener-email-status').textContent(), /邮箱已验证|Email verified/);
   assert.equal(await page.locator('[name=displayName]').inputValue(), '保留昵称');
   assert.equal(await page.locator('[name=bio]').inputValue(), '保留简介');
   assert.equal(await page.locator('[data-avatar=night]').getAttribute('aria-pressed'), 'true');

   await signOut();
   const email = 'new-' + language + '-' + mini + '@example.com';
   await submitAuth(email, true); await page.locator('#listener-email-form').waitFor();
   assert.equal(await user(), null, '202 registration creates no local identity');
   assert.equal((await context.cookies()).some(c => c.name === '__Host-blackstone-account'), false, '202 creates no session');
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   assert.equal(await page.locator('#listener-email-form [type=submit]').isDisabled(), true, 'initial delivery starts resend cooldown');
   await capture('awaiting');
   await page.clock.fastForward(61000);
   injected = { path: '/api/listener/resend-verification', status: 503, error: 'EMAIL_SERVICE_UNAVAILABLE' };
   await page.locator('#listener-email-form [type=submit]').click(); await feedback(/邮件服务暂不可用|Email services are unavailable/);
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   injected = null;
   await page.locator('#listener-email-form [type=submit]').click(); await feedback(/如果此邮箱需要验证|If this email needs verification/);
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   await page.locator('[data-mode=login]').click(); await submitAuth(email);
   await feedback(/请先验证邮箱|Verify your email first/);
   await page.locator('#listener-email-form').waitFor();
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   await verify(mail.find(m => m.email === email && m.kind === 'verify'));
   assert.equal(await user(), null, 'successful verification does not log in');
   await submitAuth(email); await page.locator('#profile-form').waitFor();
   assert.match(await page.locator('.profile-editor .notice').textContent(), /注册成功|Account created/);
   const registered = await user(); assert.equal(registered.name, registered.id);
   await page.locator('#profile-form [name=displayName]').fill('验证后昵称');
   await page.locator('#profile-form [name=bio]').fill('仍是同一账号');
   await page.locator('[data-avatar=echo]').click();
   await page.locator('#profile-form [type=submit]').click();
   await page.waitForFunction(() => /资料已保存|Profile saved/.test(document.querySelector('#profile-feedback')?.textContent || ''));

   // Unknown and known recovery addresses have the same successful UI response.
   await signOut(); await page.locator('[data-mode=login]').click(); await page.locator('[data-mode=forgot]').click();
   await page.locator('[name=email]').fill('unknown@example.com');
   await page.locator('#listener-email-form [type=submit]').click();
   await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   const uniform = await page.locator('.auth-feedback').textContent();
   assert.equal(mail.some(m => m.email === 'unknown@example.com'), false);
   // Advance only browser timers; server/database time is untouched.
   await page.clock.fastForward(61000);
   await page.locator('[name=email]').fill(email);
   injected = { path: '/api/listener/forgot-password', status: 503, error: 'EMAIL_SERVICE_UNAVAILABLE' };
   await page.locator('#listener-email-form [type=submit]').click(); await feedback(/邮件服务暂不可用|Email services are unavailable/);
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   injected = { path: '/api/listener/forgot-password', status: 429, error: 'RATE_LIMITED' };
   await page.locator('#listener-email-form [type=submit]').click(); await feedback(/15 分钟|15 minutes/);
   assert.equal(await page.locator('#listener-email-form [type=submit]').isDisabled(), true);
   assert.equal(await page.locator('[name=email]').inputValue(), email);
   await page.clock.fastForward(15 * 60000 + 100); injected = null;
   await page.locator('#listener-email-form [type=submit]').click(); await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   assert.equal(await page.locator('.auth-feedback').textContent(), uniform);
   const resetMail = mail.find(m => m.email === email && m.kind === 'reset'); assert.ok(resetMail);
   await page.locator('[data-mode=login]').click(); await submitAuth(email);
   await page.locator(mini ? '.account-member-card' : '.desktop-account-card').waitFor();
   const resetToken = await visitMail(resetMail), resets = count('reset-password');
   assert.equal(count('reset-password'), resets);
   const reset = page.locator('#listener-reset-form');
   assert.equal(await reset.locator('[name=password]').getAttribute('minlength'), '12');
   assert.equal(await reset.locator('[name=password]').getAttribute('maxlength'), '128');
   await reset.locator('[name=password]').fill('short'); await reset.locator('[name=confirmPassword]').fill('short');
   await reset.locator('[type=submit]').click(); assert.equal(count('reset-password'), resets);
   await reset.locator('[name=password]').fill(replacement); await reset.locator('[name=confirmPassword]').fill('mismatching-password');
   await reset.locator('[type=submit]').click(); await feedback(/两次输入|do not match/); assert.equal(count('reset-password'), resets);
   await reset.locator('[name=confirmPassword]').fill(replacement);
   injected = { path: '/api/listener/reset-password', status: 503, error: 'SERVICE_UNAVAILABLE' };
   await reset.locator('[type=submit]').click(); await feedback(/账号服务暂不可用|Account services are unavailable/);
   await verifyPrivacy(resetToken); injected = null;
   await reset.locator('[name=password]').fill(replacement); await reset.locator('[name=confirmPassword]').fill(replacement);
   let release; heldPath = '/api/listener/reset-password'; hold = new Promise(resolve => { release = resolve; });
   await reset.locator('[type=submit]').click(); assert.equal(await reset.locator('[type=submit]').isDisabled(), true);
   release(); hold = null; heldPath = '';
   await feedback(/密码已重设|Password reset/); assert.equal(await user(), null);
   await verifyPrivacy(resetToken);
   await submitAuth(email, false, replacement); await page.locator('[data-panel=profile]').first().click(); await page.locator('#profile-form').waitFor();
   const recovered = await user();
   assert.equal(recovered.id, registered.id); assert.equal(recovered.name, registered.id);
   assert.equal(recovered.displayName, '验证后昵称'); assert.equal(recovered.bio, '仍是同一账号'); assert.equal(recovered.avatar, 'echo');
   await capture('profile');
   await visitMail(resetMail); await page.locator('[name=password]').fill(replacement); await page.locator('[name=confirmPassword]').fill(replacement);
   await page.locator('#listener-reset-form [type=submit]').click(); await feedback(/链接无效或已过期|link is invalid or has expired/);
   await page.locator('[data-mode=forgot]').waitFor();
   await page.goto(base + '#account?verify=malformed'); await page.locator('[data-mode=awaiting]').waitFor(); assert.equal(page.url(), base + '#account');
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'email flow fits viewport');
   // Reload after URL cleanup cannot restore the secret or issue a verification POST.
   const beforeReload = count('verify-email'); await page.reload(); await page.locator('[data-panel=profile]').first().waitFor();
   assert.equal(await page.locator('[data-action=listener-verify], #listener-reset-form').count(), 0); assert.equal(count('verify-email'), beforeReload);

   // Config failure must not advertise a working mail service; legacy registration still works.
   await signOut(); failConfig = true; await page.reload();
   if (mini) await page.locator('[data-panel=profile]').first().click();
   await page.locator('#listener-auth-form').waitFor();
   assert.match(await page.locator('main').textContent(), /暂时无法确认邮件服务状态|cannot confirm email service availability/);
   assert.match(await page.locator('.notice').first().textContent(), /邮箱验证暂未开通|Email verification is not enabled/);
   assert.deepEqual(errors, []);
   console.log(`PASS email UI: ${mini ? 'mini' : 'desktop'} ${language} ${width}px — real handlers/SQLite + fake mail; disabled/enabled registration, legacy profiles/IDs, verify, recovery, replay, privacy, fault/cooldown`);
  } finally { await context.close(); await app.db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
 }
} finally { await browser.close(); }
