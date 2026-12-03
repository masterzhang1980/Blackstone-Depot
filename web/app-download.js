(() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  let lang = params.get('lang') === 'en' ? 'en' : 'zh';
  let release = null;
  let failed = false;
  const text = (zh, en) => lang === 'en' ? en : zh;
  const link = document.getElementById('android-download');
  const unavailable = document.getElementById('android-unavailable');
  function render() {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.title = text('黑石电台 App — 把这一夜，带在身边。', 'Blackstone Radio — Take the night with you.');
    for (const el of document.querySelectorAll('[data-zh]')) el.innerHTML = el.dataset[lang];
    const language = document.getElementById('language');
    language.setAttribute('aria-label', text('Switch to English', '切换到中文'));
    language.textContent = lang === 'en' ? '中文 / EN' : '中 / EN';
    document.querySelector('.radio-art').setAttribute('aria-label', text('黑石电台复古收音机插画，非 App 截图', 'Blackstone Radio illustration, not an app screenshot'));
    for (const el of document.querySelectorAll('a[href^="/#"]')) {
      const address = new URL(el.href);
      address.search = lang === 'en' ? '?lang=en' : '';
      el.href = address.pathname + address.search + address.hash;
    }
    const row = release?.android;
    const ready = row?.available === true && /^\/downloads\/blackstone-v\d+\.\d+-android\.apk$/.test(row.url)
      && /^[a-f0-9]{64}$/.test(row.sha256) && Number.isSafeInteger(row.bytes) && row.bytes > 0;
    link.hidden = !ready;
    unavailable.hidden = ready;
    document.getElementById('android-checksum').hidden = !ready;
    if (ready) {
      link.href = row.url;
      document.getElementById('android-meta').textContent = `${row.versionName || release.version} · ${(row.bytes / 1048576).toFixed(1)} MB · Android ${row.minimumOS}+ · ${text('内测版', 'Beta')}`;
      document.querySelector('#android-checksum code').textContent = 'SHA-256\n' + row.sha256;
    } else link.removeAttribute('href');
    document.getElementById('download-feedback').textContent = failed
      ? text('暂时无法获取下载信息，请稍后刷新。你也可以先使用网页版。', 'Downloads are temporarily unavailable. Please refresh later or use the web player.') : '';
    const notes = release?.notes?.[lang] || [];
    const update = document.getElementById('release-notes');
    if (update) update.innerHTML = ready && notes.length ? `<strong>${text('本次更新','What’s new')}</strong><ul>${notes.map(line => `<li>${line.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</li>`).join('')}</ul>` : '';
  }
  document.getElementById('language').addEventListener('click', () => {
    lang = lang === 'en' ? 'zh' : 'en';
    const url = new URL(location.href);
    url.searchParams.set('lang', lang);
    history.replaceState(null, '', url);
    render();
  });
  render();
  fetch('/app-release.json', {cache: 'no-store'}).then(async response => {
    if (!response.ok) throw new Error('Unavailable');
    const data = await response.json();
    if (data.schemaVersion !== 1 || !/^v\d+\.\d+$/.test(data.version)) throw new Error('Invalid release');
    release = data;
  }).catch(() => {failed = true;}).finally(render);
})();
