/* Shared draft metadata. Neither provider receives a draft, audio file nor profile. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BlackstoneTranslation = factory();
})(this, function () {
  const han = /[\u3400-\u9fff\uf900-\ufaff]/;
  const needs = draft => han.test(draft.title) || han.test(draft.description);
  const label = (draft, key, en) => (en && draft[key + 'En']) || draft[key];
  async function generate(draft, provider) {
    const fields = ['title', 'description'];
    const chinese = fields.filter(key => han.test(draft[key]));
    const result = chinese.length ? await provider(chinese.map(key => draft[key])) : [];
    if (!Array.isArray(result) || result.length !== chinese.length || result.some(s => typeof s !== 'string' || !s.trim() || s.length > 8000)) throw Error('Invalid translation');
    const patch = {};
    for (const key of fields) patch[key+'En'] = chinese.includes(key) ? result[chinese.indexOf(key)].trim() : draft[key];
    return patch;
  }
  const requestBody = texts => ({q:texts, source:'zh', target:'en', format:'text'});
  return {needs, label, generate, requestBody};
});
