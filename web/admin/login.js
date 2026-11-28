(() => {
  const form = document.querySelector('#login-form'), button = document.querySelector('#login-submit'), message = document.querySelector('#login-error');
  const fragment = new URLSearchParams(location.hash.slice(1)), token = fragment.get('setup');
  const mode = token ? 'activate' : fragment.has('password') ? 'password' : 'login';
  history.replaceState(null, '', location.pathname);
  if (mode !== 'login') {
    document.querySelector('#login-title').textContent = mode === 'activate' ? '设置你的登录密码' : '修改登录密码';
    document.querySelector('#login-note').textContent = '使用至少 12 个字符的独立密码。设置完成后，重新登录。';
    document.querySelector('#email-field').hidden = true; form.elements.email.required = false;
    document.querySelector('#confirm-field').hidden = false; form.elements.confirmPassword.required = true;
    document.querySelector('#current-field').hidden = mode !== 'password'; form.elements.currentPassword.required = mode === 'password';
    form.elements.password.minLength = 12; form.elements.password.autocomplete = 'new-password';
    button.textContent = '保存密码';
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); message.textContent = '';
    if (mode !== 'login' && form.elements.password.value !== form.elements.confirmPassword.value) { message.textContent = '两次密码不一致。'; return; }
    button.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(form)); delete values.confirmPassword;
      if (token) values.token = token;
      const result = await fetch('/api/auth/' + mode, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Blackstone-Admin': '1' }, body: JSON.stringify(values) });
      const data = await result.json(); if (!result.ok) throw new Error(data.error || '请稍后重试。');
      form.reset(); location.replace(mode === 'login' ? '/admin/' : '/admin/login');
    } catch (error) { message.textContent = error.message; button.disabled = false; }
  });
})();
