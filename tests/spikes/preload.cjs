const { ipcRenderer, webFrame } = require('electron');

const t0 = performance.now();
const payload = ipcRenderer.sendSync('aurum:cosmetic');
const syncMs = performance.now() - t0;
let scriptError = null;
if (payload) {
  if (payload.script) {
    try {
      webFrame.executeJavaScript(payload.script).catch((err) => {
        ipcRenderer.send('aurum:inject-error', String(err && err.message ? err.message : err));
      });
    } catch (err) {
      scriptError = String(err && err.message ? err.message : err);
    }
  }
  if (payload.css) webFrame.insertCSS(payload.css, { cssOrigin: 'user' });
}
ipcRenderer.send('aurum:frame-hello', {
  url: location.href,
  main: process.isMainFrame,
  syncMs,
  readyState: document.readyState,
  hasPayload: !!payload,
  scriptError,
});
