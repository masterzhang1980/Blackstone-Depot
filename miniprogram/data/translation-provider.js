const translation = require('./episode-translation');
// Configure a station-owned HTTPS LibreTranslate proxy and allowlist its request domain in WeChat.
const endpoint = '';
module.exports = texts => new Promise((resolve,reject) => {
  if (!/^https:\/\//.test(endpoint)) return reject(Error('Translation service not configured'));
  wx.request({url:endpoint,method:'POST',timeout:20000,data:translation.requestBody(texts),
    success:r => r.statusCode === 200 ? resolve(r.data.translatedText) : reject(Error('Translation unavailable')),
    fail:reject});
});
