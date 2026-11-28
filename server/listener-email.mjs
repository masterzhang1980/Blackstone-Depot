import { createHash, createHmac } from 'node:crypto';

// Tencent SES SendEmail v2020-10-02, TC3 signing. Endpoint and action are fixed:
// credentials may authorize only ses:SendEmail, never console administration.
const endpoint = 'https://ses.tencentcloudapi.com/';
const host = 'ses.tencentcloudapi.com';
const contentType = 'application/json; charset=utf-8';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
const emailPattern = /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const unavailable = () => Object.assign(new Error('EMAIL_SERVICE_UNAVAILABLE'), { code: 'EMAIL_SERVICE_UNAVAILABLE' });

export function createListenerEmail({ env = process.env, origin, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const enabled = env.LISTENER_EMAIL_ENABLED;
  if (enabled === undefined || enabled === 'false') return Object.freeze({ enabled: false });
  // Environment flags are exact strings; malformed values must never disable verification.
  if (enabled !== 'true') throw new Error('Invalid LISTENER_EMAIL_ENABLED configuration');
  const secretId = env.TENCENT_SES_SECRET_ID, secretKey = env.TENCENT_SES_SECRET_KEY;
  const region = env.TENCENT_SES_REGION || 'ap-hongkong';
  const from = env.EMAIL_FROM;
  const templates = { verify: Number(env.TENCENT_SES_VERIFY_TEMPLATE_ID), reset: Number(env.TENCENT_SES_RESET_TEMPLATE_ID) };
  // An explicitly enabled but incomplete setup must not silently disable the
  // verification gate and create accounts without proof of mailbox ownership.
  if (env.EMAIL_PROVIDER !== 'tencent' || !secretId || !secretKey || !emailPattern.test(from || '') || from.length > 254 ||
      !/^[a-z]+-[a-z]+(?:-\d+)?$/.test(region) || !origin || !origin.startsWith('https://') || new URL(origin).origin !== origin ||
      !Object.values(templates).every(value => Number.isSafeInteger(value) && value > 0)) {
    throw new Error('Incomplete listener email configuration');
  }
  async function send(purpose, email, link) {
    if (typeof email !== 'string' || email.length > 254 || !emailPattern.test(email)) throw unavailable();
    // Never allow an external redirect or an arbitrary string in template HTML.
    const expectedPrefix = `${origin}/#account?${purpose}=`;
    if (typeof link !== 'string' || !link.startsWith(expectedPrefix) || !/^[0-9a-f]{64}$/.test(link.slice(expectedPrefix.length))) throw unavailable();
    const token = link.slice(expectedPrefix.length);
    // SES templates contain the fixed origin/path and only substitute {{token}}.
    const body = JSON.stringify({
      FromEmailAddress: `Blackstone Radio <${from}>`, Destination: [email],
      Subject: purpose === 'verify' ? '验证黑石电台邮箱 / Verify your Blackstone Radio email' : '重置黑石电台密码 / Reset your Blackstone Radio password',
      Template: { TemplateID: templates[purpose], TemplateData: JSON.stringify({ token }) },
      TriggerType: 1, Unsubscribe: '0',
    });
    const timestamp = Math.floor(now() / 1000), date = new Date(timestamp * 1000).toISOString().slice(0, 10);
    const signedHeaders = 'content-type;host';
    const canonical = `POST\n/\n\ncontent-type:${contentType}\nhost:${host}\n\n${signedHeaders}\n${sha256(body)}`;
    const scope = `${date}/ses/tc3_request`;
    const toSign = `TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${sha256(canonical)}`;
    const signingKey = hmac(hmac(hmac('TC3' + secretKey, date), 'ses'), 'tc3_request');
    const signature = hmac(signingKey, toSign).toString('hex');
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': contentType, Host: host,
          'X-TC-Action': 'SendEmail', 'X-TC-Version': '2020-10-02', 'X-TC-Region': region, 'X-TC-Timestamp': String(timestamp),
          Authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        }, body,
      });
      if (!response.ok) throw unavailable();
      const result = (await response.json())?.Response;
      if (!result || result.Error || typeof result.MessageId !== 'string' || !result.MessageId) throw unavailable();
      // Provider acceptance is not delivery; don't retain recipient or link.
      return { accepted: true };
    } catch { throw unavailable(); }
  }
  return Object.freeze({ enabled: true,
    verification: (email, _name, link) => send('verify', email, link),
    passwordReset: (email, _name, link) => send('reset', email, link),
  });
}
