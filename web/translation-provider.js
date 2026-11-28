// Optional: set this to your OWN same-origin LibreTranslate proxy path before deployment.
const blackstoneTranslationPath = '';
window.translateEpisodeText = async function (texts) {
  const options = {sourceLanguage:'zh', targetLanguage:'en'};
  if (window.Translator) {
    let translator;
    try {
      if (await window.Translator.availability(options) !== 'unavailable') {
        translator = await window.Translator.create(options);
        const result = [];
        for (const text of texts) result.push(await translator.translate(text));
        return result;
      }
    } catch (_) { /* Fall back only to the explicitly configured first-party service. */ }
    finally { if (translator) translator.destroy(); }
  }
  if (!blackstoneTranslationPath) throw Error('Translator unavailable');
  const url = new URL(blackstoneTranslationPath, location.origin);
  if (url.origin !== location.origin) throw Error('Translation service must be same origin');
  const response = await fetch(url, {method:'POST', redirect:'error', headers:{'Content-Type':'application/json'}, body:JSON.stringify(window.BlackstoneTranslation.requestBody(texts)), signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('Translation unavailable');
  return (await response.json()).translatedText;
};
