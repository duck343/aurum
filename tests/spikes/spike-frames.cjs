const { session, ipcMain } = require('electron');
const path = require('node:path');
const { spikes, serve, makeWindow, poll, arg } = require('./run.cjs');
const { attach } = require('./engine.cjs');

const MARK = 'window.__aurumMark=(window.__aurumMark||0)+1;window.__aurumScriptsAtInject=document.scripts.length;';

spikes.frames = async () => {
  const variant = arg('variant', 'webprefs');
  const preload = path.join(__dirname, 'preload.cjs');
  const ok = (req, res) => res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('ok');
  const routes = {};
  for (const who of ['page', 'sw']) for (const kind of ['allowed', 'blocked']) routes[`/probe-${who}-${kind}.txt`] = ok;
  const a = await serve(routes);
  const b = await serve({});
  const ses = session.defaultSession;
  await ses.clearStorageData();

  const hellos = [];
  const injectErrors = [];
  ipcMain.on('aurum:cosmetic', (event) => {
    event.returnValue = { script: MARK, css: '' };
  });
  ipcMain.on('aurum:frame-hello', (event, info) => {
    hellos.push({ ...info, syncMs: +info.syncMs.toFixed(3), senderUrl: event.senderFrame ? event.senderFrame.url : null });
  });
  ipcMain.on('aurum:inject-error', (event, message) => injectErrors.push(message));

  const hook = attach(ses, null, {
    record: true,
    override: (details) => (details.url.includes('probe-') && details.url.includes('blocked') ? { cancel: true } : null),
  });

  let registerError = null;
  const webPreferences = { nodeIntegrationInSubFrames: true };
  if (variant === 'registered') {
    try {
      ses.registerPreloadScript({ type: 'frame', id: 'aurum-page', filePath: preload, matchOriginAsFallback: true });
    } catch (err) {
      registerError = String(err);
    }
  } else {
    webPreferences.preload = preload;
  }
  const win = makeWindow(webPreferences);
  await win.loadURL(`${a.origin}/frames.html?other=${encodeURIComponent(b.origin)}`);
  const state = await poll(win, 'window.__frames', 15000);
  hook.detach();
  a.server.close();
  b.server.close();

  const probes = hook.stats.seen.filter((s) => s.url.includes('probe-') || s.url.endsWith('/sw.js')).map((s) => ({ url: s.url.replace(/^\w+:\/\/[^/]+/, ''), type: s.type, wc: s.wc }));
  const frames = state.frames ?? {};
  return {
    variant,
    registerError,
    mainFrameMarkBeforeFirstScript: state.first,
    frames,
    page: state.page,
    serviceWorker: state.sw,
    webSocket: state.ws,
    probesSeenByWebRequest: probes,
    hellos,
    injectErrors,
    pass: !!(state.first && state.first.mark === 1 && frames.sameOrigin && frames.sameOrigin.markAtFirstScript === 1 && frames.crossOrigin && frames.crossOrigin.markAtFirstScript === 1),
  };
};
