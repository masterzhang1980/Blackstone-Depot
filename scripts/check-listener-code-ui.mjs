import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { createApplication } from '../server/vps-server.mjs';

// Real app.handle + isolated SQLite. Only mail delivery, entropy for the leading
// zero fixture, time, and explicitly named transport failures are controlled.
// No listening server, external requests, or live email provider is used.
const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'https://radio.example';
const publicRoot = path.resolve(import.meta.dirname, '../web');
const output = process.env.BLACKSTONE_CODE_UI_OUTPUT;
if (output) fs.mkdirSync(output, { recursive: true });
const password = 'listener-code-test-password', replacement = 'listener-code-new-password';
const realNow = Date.now, randomInt = crypto.randomInt;
let offset = 0;
Date.now = () => realNow() + offset;
const browser = await chromium.launch({ headless: true, executablePath: process.env.BLACKSTONE_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
try {
 for (const [mini, language, width] of [[false, 'zh', 1440], [false, 'en', 1280], [true, 'zh', 390], [true, 'en', 320]]) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blackstone-code-ui-'));
  const mail = [], calls = [], errors = [], logs = [];
  const mailer = { enabled: true,
   verification: async (email, name, code) => mail.push({ email, kind: 'verify', code }),
   passwordReset: async (email, name, code) => mail.push({ email, kind: 'reset', code }) };
  let app;
  try { app = createApplication({ publicRoot, storageRoot: temp, origin, ownerEmails: 'owner@example.com', sessionSecret: 'code-ui-isolated-secret-'.repeat(4), listenerMailer: mailer }); }
  catch (error) { fs.rmSync(temp, { recursive: true, force: true }); throw error; }
  const context = await browser.newContext({ viewport: { width, height: 1000 }, locale: language === 'zh' ? 'zh-CN' : 'en-US', serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  let fault = null, heldPath = '', hold = null, releaseHold = null;
  try {
   await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/listener/')) calls.push({ path: url.pathname, method: req.method(), body: req.postDataJSON() });
    if (url.pathname === heldPath && hold) await hold;
    if (fault?.path === url.pathname) return route.fulfill({ status: fault.status, json: { error: fault.error } });
    const response = await app.handle(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), ...(['GET', 'HEAD'].includes(req.method()) ? {} : { body: req.postData() || '{}' }) }));
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
   });
   await context.addInitScript(lang => localStorage.setItem('blackstone-v2-radio-language', JSON.stringify(lang)), language);
   const page = await context.newPage(); await page.clock.install({ time: Date.now() });
   page.on('pageerror', error => errors.push(error.message));
   page.on('console', message => logs.push(message.text()));
   const base = origin + '/' + (mini ? '?preview=mini' : '');
   const count = action => calls.filter(c => c.path === '/api/listener/' + action && c.method === 'POST').length;
   const feedback = pattern => page.waitForFunction(source => new RegExp(source).test(document.querySelector('.auth-feedback')?.textContent || ''), pattern.source);
   const user = () => page.evaluate(() => JSON.parse(localStorage.getItem('blackstone-v2-user')));
   const capture = async stage => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), stage + ' fits viewport');
    if (language === 'en') assert.doesNotMatch(await page.locator('main').innerText(), /[\u3400-\u9fff]/, stage + ' is fully translated');
    if (output) await page.screenshot({ path: path.join(output, `${mini ? 'mobile' : 'desktop'}-${language}-${stage}.png`), fullPage: true });
   };
   const advance = async ms => { offset += ms; await page.clock.fastForward(ms); };
   const openAccount = async () => {
    await page.goto(base + '#account');
    if (mini && !await page.locator('#listener-auth-form').count()) await page.locator('[data-panel=profile]').first().click();
    await page.locator('#listener-auth-form').waitFor();
   };
   const submitAuth = async (email, register = false, secret = password) => {
    const form = page.locator('#listener-auth-form');
    await form.locator('[name=email]').fill(email); await form.locator('[name=password]').fill(secret);
    if (register) { await form.locator('[name=displayName]').fill('Code listener'); await form.locator('[name=consent]').check(); }
    await form.locator('[type=submit]').click();
   };
   const noSession = async () => {
    assert.equal(await user(), null, 'code verification/recovery never logs in');
    assert.equal((await context.cookies()).some(c => c.name === '__Host-blackstone-account'), false);
   };
   const privacy = async secret => {
    assert.equal(page.url(), base + '#account');
    assert.equal(await page.evaluate(value => JSON.stringify(localStorage).includes(value) || JSON.stringify(sessionStorage).includes(value) || JSON.stringify(history.state).includes(value) || document.documentElement.outerHTML.includes(value), secret), false, 'secret stays out of storage, URL/history, and HTML attributes');
    assert.ok(!logs.some(message => message.includes(secret)), 'no secret in console');
   };
   const codeForm = page.locator('#listener-code-form'), codeInput = codeForm.locator('[name=code]');
   const resend = codeForm.locator('[data-action=listener-email-send]');
   const verifyButton = codeForm.locator('[type=submit]');
   const signOut = async () => {
    await page.locator('[data-action=logout]').click(); await page.locator('#listener-auth-form').waitFor();
   };
   const startRecovery = async email => {
    await page.locator('[data-mode=forgot]').click();
    await page.locator('#listener-email-form [name=email]').fill(email);
    await page.locator('#listener-email-form [type=submit]').click(); await codeForm.waitFor();
    await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   };
   const fillReset = async code => {
    await codeInput.fill(code); await codeForm.locator('[name=password]').fill(replacement);
    await codeForm.locator('[name=confirmPassword]').fill(replacement);
   };
   const email = `code-${mini}-${language}@example.com`;
   await openAccount();
   // Fix one entropy draw, then immediately restore Node crypto. All challenge
   // hashing, storage, mail delivery, and consumption remain the actual backend.
   crypto.randomInt = (min, max, ...rest) => min === 0 && max === 1000000 ? 12345 : randomInt(min, max, ...rest);
   syncBuiltinESMExports();
   await submitAuth(email, true); await codeForm.waitFor();
   crypto.randomInt = randomInt; syncBuiltinESMExports();
   assert.equal(mail.at(-1).code, '012345');
   await noSession();
   assert.equal(await codeForm.locator('[name=email]').inputValue(), email);
   for (const [attribute, value] of Object.entries({ type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]{6}' })) assert.equal(await codeInput.getAttribute(attribute), value);
   assert.equal(await resend.isDisabled(), true); assert.match(await resend.textContent(), /60s/);
   await codeInput.focus(); await page.evaluate(() => navigator.clipboard.writeText('012345'));
   await page.keyboard.press(process.platform === 'darwin' ? 'Meta+V' : 'Control+V');
   assert.equal(await codeInput.inputValue(), '012345', 'native paste keeps leading zero');
   assert.equal(count('verify-email'), 0, 'pasting all six digits never auto-submits');
   await privacy('012345'); await capture('registration-code');
   // A normal route render retains only the in-memory draft.
   await page.evaluate(() => { location.hash = 'legal'; }); await page.waitForFunction(() => document.querySelector('#blackstone-app').dataset.page === 'legal');
   await page.evaluate(() => { location.hash = 'account'; }); await codeForm.waitFor();
   assert.equal(await codeInput.inputValue(), '012345');
   await codeInput.fill('123'); await verifyButton.click(); await feedback(/请输入 6 位|Enter the 6-digit/);
   assert.equal(count('verify-email'), 0);
   await codeInput.fill('012346'); await verifyButton.click(); await feedback(/验证码不正确|code is incorrect/);
   assert.equal(await codeInput.inputValue(), '012346', 'failed verification retains code for editing');
   assert.deepEqual(calls.filter(c => c.path.endsWith('/verify-email')).at(-1).body, { email, code: '012346' });
   await codeInput.fill('012345');
   let release; heldPath = '/api/listener/verify-email'; hold = new Promise(resolve => { release = resolve; releaseHold = resolve; });
   await verifyButton.click(); assert.equal(await verifyButton.isDisabled(), true);
   await codeForm.evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
   release(); hold = null; heldPath = '';
   await feedback(/邮箱验证成功|Email verified/);
   assert.equal(count('verify-email'), 2, 'explicit submit is single flight');
   await noSession(); await privacy('012345');
   await submitAuth(email); await page.locator('#profile-form').waitFor();
   const registered = await user(); assert.equal(registered.emailVerified, true);
   await signOut();

   // Unknown-account response remains conditional and has the identical form.
   await startRecovery('unknown@example.com');
   const conditional = await page.locator('.auth-feedback').textContent();
   assert.equal(mail.some(m => m.email === 'unknown@example.com'), false);
   await fillReset('000001'); await codeForm.locator('[name=email]').fill(email);
   assert.equal(await codeInput.inputValue(), '', 'changing email clears previous code');
   assert.equal(await codeForm.locator('[name=password]').inputValue(), '');
   assert.equal(await page.locator('.auth-feedback').textContent(), '');
   await advance(61000); await resend.click(); await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   assert.equal(await page.locator('.auth-feedback').textContent(), conditional);
   const resetMail = mail.at(-1); assert.equal(resetMail.kind, 'reset'); assert.equal(resetMail.email, email);
   await fillReset(resetMail.code); await privacy(resetMail.code); await capture('password-reset');
   const resets = count('reset-password');
   await codeForm.locator('[name=confirmPassword]').fill('mismatching-password');
   await verifyButton.click(); await feedback(/两次输入|do not match/); assert.equal(count('reset-password'), resets);
   await codeForm.locator('[name=password]').fill('short'); await codeForm.locator('[name=confirmPassword]').fill('short');
   await verifyButton.click(); assert.equal(count('reset-password'), resets);
   await fillReset(resetMail.code);
   // Resend uses email validity only; the other fields remain untouched.
   await codeForm.locator('[name=confirmPassword]').fill('mismatching-password');
   await advance(59000); assert.equal(await resend.isDisabled(), true);
   await advance(2000); assert.equal(await resend.isDisabled(), false);
   fault = { path: '/api/listener/forgot-password', status: 503, error: 'EMAIL_SERVICE_UNAVAILABLE' };
   await resend.click(); await feedback(/邮件服务暂不可用|Email services are unavailable/);
   assert.equal(await codeInput.inputValue(), resetMail.code); assert.equal(await codeForm.locator('[name=password]').inputValue(), replacement);
   assert.equal(await codeForm.locator('[name=confirmPassword]').inputValue(), 'mismatching-password');
   fault = null; await resend.click(); await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   assert.equal(await codeInput.inputValue(), resetMail.code); assert.equal(await codeForm.locator('[name=confirmPassword]').inputValue(), 'mismatching-password');
   assert.equal(await resend.isDisabled(), true);
   await fillReset(resetMail.code); await verifyButton.click(); await feedback(/验证码不正确|code is incorrect/);
   const newReset = mail.at(-1); assert.notEqual(newReset.code, resetMail.code);
   await fillReset(newReset.code);
   fault = { path: '/api/listener/reset-password', status: 503, error: 'SERVICE_UNAVAILABLE' };
   await verifyButton.click(); await feedback(/账号服务暂不可用|Account services are unavailable/);
   assert.equal(await codeInput.inputValue(), newReset.code); assert.equal(await codeForm.locator('[name=password]').inputValue(), replacement);
   fault = null; await verifyButton.click(); await feedback(/密码已重设|Password reset/); await noSession(); await privacy(newReset.code);
   await submitAuth(email, false, replacement); await page.locator('[data-panel=profile]').first().click(); await page.locator('#profile-form').waitFor();
   assert.equal((await user()).id, registered.id, 'reset preserves account identity');
   await signOut();

   // Five incorrect attempts, expiry, and mode changes use real code handlers.
   await advance(16 * 60000); await startRecovery(email);
   const attemptsCode = mail.at(-1).code, wrong = attemptsCode === '000000' ? '000001' : '000000';
   for (let attempt = 1; attempt <= 5; attempt++) {
    await fillReset(wrong); await verifyButton.click();
    await feedback(attempt === 5 ? /错误次数已达 5 次|Five incorrect attempts/ : /验证码不正确|code is incorrect/);
   }
   await fillReset(attemptsCode); await verifyButton.click(); await feedback(/错误次数已达 5 次|Five incorrect attempts/);
   await advance(61000); await resend.click(); await feedback(/如果此邮箱可用于找回密码|If this email is eligible/);
   const expiresCode = mail.at(-1).code; await advance(10 * 60000 + 1000);
   await fillReset(expiresCode); await verifyButton.click(); await feedback(/验证码不正确|code is incorrect/);
   await page.locator('[data-mode=login]').click(); await startRecovery(email);
   assert.equal(await codeInput.inputValue(), '', 'mode change clears code');
   assert.equal(await codeForm.locator('[name=password]').inputValue(), '', 'mode change clears password');
   await page.reload();
   if (mini) await page.locator('[data-panel=profile]').first().click();
   assert.equal(await page.locator('#listener-code-form').count(), 0, 'reload cannot recover draft');

   // Existing signed-in, unverified profiles enter the same code form with email.
   await advance(16 * 60000); mailer.enabled = false; await openAccount();
   const legacyEmail = `profile-${mini}-${language}@example.com`;
   await submitAuth(legacyEmail, true); await page.locator('#profile-form').waitFor();
   const profile = await user(); const sessionBefore = (await context.cookies()).find(c => c.name === '__Host-blackstone-account').value;
   mailer.enabled = true; await page.reload(); await page.locator('[data-panel=profile]').first().click();
   await page.locator('[data-action=listener-open-verification]').click(); await codeForm.waitFor(); await feedback(/如果此邮箱需要验证|If this email needs verification/);
   assert.equal(await codeForm.locator('[name=email]').inputValue(), legacyEmail);
   await codeInput.fill(mail.at(-1).code); await verifyButton.click(); await page.locator('#profile-form').waitFor();
   assert.equal((await user()).id, profile.id); assert.equal((await user()).emailVerified, true);
   assert.match(await page.locator('.listener-email-status').textContent(), /邮箱已验证|Email verified/);
   assert.equal((await context.cookies()).find(c => c.name === '__Host-blackstone-account').value, sessionBefore, 'profile verification never creates/replaces session');
   await capture('verified-profile'); await signOut();

   // In-flight pre-upgrade links remain functional. Seed only legacy token rows;
   // all browser submissions still pass through app.handle and real SQLite.
   await advance(16 * 60000);
   const row = await app.db.prepare('SELECT id FROM listener_accounts WHERE email=?').get(email);
   for (const kind of ['verify', 'reset']) {
    const token = crypto.randomBytes(32).toString('hex'), now = Date.now();
    await app.db.prepare('INSERT INTO listener_email_tokens VALUES (?,?,?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'), row.id, kind, now + 600000, now);
    const action = kind === 'verify' ? 'verify-email' : 'reset-password', before = count(action);
    await page.goto(base + '#account?' + kind + '=' + token);
    const legacyForm = kind === 'verify' ? page.locator('[data-action=listener-verify]') : page.locator('#listener-reset-form');
    await legacyForm.waitFor(); await privacy(token); assert.equal(count(action), before, 'legacy landing is passive');
    if (kind === 'verify') await legacyForm.click();
    else { await legacyForm.locator('[name=password]').fill(replacement); await legacyForm.locator('[name=confirmPassword]').fill(replacement); await legacyForm.locator('[type=submit]').click(); }
    await feedback(kind === 'verify' ? /邮箱验证成功|Email verified/ : /密码已重设|Password reset/);
    await noSession(); assert.equal(count(action), before + 1); await privacy(token);
   }
   assert.deepEqual(errors, []);
   console.log(`PASS code UI: ${mini ? 'mobile' : 'desktop'} ${language} ${width}px — real handler/SQLite; leading-zero paste, explicit single-flight verify, errors/retry, 60s resend/draft retention, confirmation, 5 attempts/10min expiry, privacy, profile status, legacy links`);
  } finally {
   releaseHold?.(); crypto.randomInt = randomInt; syncBuiltinESMExports();
   await context.close(); await app.db.close(); fs.rmSync(temp, { recursive: true, force: true });
  }
 }
} finally { Date.now = realNow; crypto.randomInt = randomInt; syncBuiltinESMExports(); await browser.close(); }
