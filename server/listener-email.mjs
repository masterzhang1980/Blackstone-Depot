const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function createListenerEmail({ apiKey = process.env.RESEND_API_KEY, from = process.env.EMAIL_FROM, fetcher = fetch } = {}) {
  const enabled = typeof apiKey === 'string' && apiKey.length > 0 && typeof from === 'string' && from.length > 0 && !/[\r\n]/.test(from);
  async function send({ to, subject, text, html }) {
    if (!enabled) throw new Error('EMAIL_NOT_CONFIGURED');
    const response = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('EMAIL_DELIVERY_FAILED');
  }
  return {
    enabled,
    verification(email, displayName, link) {
      const name = escapeHtml(displayName), safeLink = escapeHtml(link);
      return send({ to: email, subject: '验证你的黑石电台邮箱',
        text: `你好，${displayName}。请在 24 小时内打开此链接验证邮箱：${link}\n如果不是你申请的，请忽略此邮件。`,
        html: `<p>你好，${name}。</p><p>请在 24 小时内验证邮箱：</p><p><a href="${safeLink}">验证邮箱</a></p><p>如果不是你申请的，请忽略此邮件。</p>` });
    },
    passwordReset(email, displayName, link) {
      const name = escapeHtml(displayName), safeLink = escapeHtml(link);
      return send({ to: email, subject: '重设你的黑石电台密码',
        text: `你好，${displayName}。请在 1 小时内打开此链接重设密码：${link}\n如果不是你提出的请求，请忽略此邮件；你的密码不会改变。`,
        html: `<p>你好，${name}。</p><p>请在 1 小时内重设密码：</p><p><a href="${safeLink}">重设密码</a></p><p>如果不是你提出的请求，请忽略此邮件；你的密码不会改变。</p>` });
    },
  };
}
