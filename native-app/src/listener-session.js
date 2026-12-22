// Only the signed-in listener's opaque credential belongs in the OS vault.
export function createListenerSession(vault, send, warn) {
  let token = '', loaded = false, reading, writes = Promise.resolve(), generation = 0;
  const valid = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  async function restore() {
    if (loaded) return;
    if (!reading) reading = vault.read().then(result => {
      token = valid(result?.token) ? result.token : '';
      loaded = true;
    }).finally(() => { reading = null; });
    await reading;
  }
  async function replace(value) {
    generation++;
    loaded = true;
    token = value;
    writes = writes.then(() => value ? vault.save({token:value}) : vault.clear()).catch(() => warn());
    await writes;
  }
  return async function listenerRequest(path, method='GET', data) {
    try { await restore(); } catch {
      // Locked storage must not turn a temporary failure into a sign-out.
      if (path === '/api/listener/session') throw new Error('SESSION_STORAGE_UNAVAILABLE');
    }
    const version = generation;
    const response = await send(path, method, data, token);
    const result = response.data;
    if (version !== generation) {
      if (path === '/api/listener/session') throw new Error('SESSION_CHANGED');
      return response;
    }
    if (response.status >= 200 && response.status < 300) {
      if (['/api/listener/logout','/api/listener/password','/api/listener/delete'].includes(path)) await replace('');
      else if (valid(result?.token)) await replace(result.token);
    } else if (token && ['LOGIN_REQUIRED','ACCOUNT_BANNED'].includes(result?.error)) await replace('');
    return response;
  };
}
