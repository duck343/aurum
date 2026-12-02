const { session, ipcMain } = require('electron');
const path = require('node:path');
const { spikes, makeWindow, sleep, shot, arg } = require('./run.cjs');
const { loadShield, attach, cosmeticFor } = require('./engine.cjs');

const PROBE = `(() => {
  const player = document.querySelector('#movie_player');
  const video = document.querySelector('video');
  const pick = (r) => r ? { adPlacements: Array.isArray(r.adPlacements) ? r.adPlacements.length : (r.adPlacements === undefined ? null : typeof r.adPlacements), playerAds: Array.isArray(r.playerAds) ? r.playerAds.length : (r.playerAds === undefined ? null : typeof r.playerAds), adSlots: Array.isArray(r.adSlots) ? r.adSlots.length : (r.adSlots === undefined ? null : typeof r.adSlots), status: r.playabilityStatus ? r.playabilityStatus.status : null } : null;
  let live = null;
  try { live = player && player.getPlayerResponse ? pick(player.getPlayerResponse()) : null; } catch (e) { live = { error: String(e) }; }
  return {
    href: location.href.slice(0, 120),
    title: document.title.slice(0, 80),
    adShowing: !!(player && player.classList.contains('ad-showing')),
    adInterrupting: !!(player && player.classList.contains('ad-interrupting')),
    currentTime: video ? +video.currentTime.toFixed(2) : null,
    duration: video && isFinite(video.duration) ? +video.duration.toFixed(1) : null,
    paused: video ? video.paused : null,
    enforcement: !!document.querySelector('ytd-enforcement-message-view-model, .yt-playability-error-supported-renderers'),
    consentDialog: !!document.querySelector('ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog #content.ytd-consent-bump-v2-lightbox, form[action*="consent"]'),
    initial: pick(window.ytInitialPlayerResponse),
    live,
    visibility: document.visibilityState,
  };
})()`;

async function watch(win, url, seconds) {
  const samples = [];
  const errors = [];
  const onConsole = (event) => {
    const message = event.message ?? '';
    if ((event.level === 'error' || event.level === 3) && /trusted|content security|csp|refused/i.test(message) && errors.length < 8) errors.push(message.slice(0, 200));
  };
  win.webContents.on('console-message', onConsole);
  win.webContents.loadURL(url).catch(() => {});
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    await sleep(1000);
    try {
      samples.push(await win.webContents.executeJavaScript(PROBE, true));
    } catch (err) {
      samples.push({ error: String(err).slice(0, 120) });
    }
  }
  win.webContents.removeListener('console-message', onConsole);
  const good = samples.filter((s) => !s.error);
  const last = good[good.length - 1] ?? {};
  return {
    url,
    samples: samples.length,
    adShowingSeconds: good.filter((s) => s.adShowing).length,
    maxCurrentTime: Math.max(0, ...good.map((s) => s.currentTime ?? 0)),
    enforcement: good.some((s) => s.enforcement),
    consentDialog: good.some((s) => s.consentDialog),
    firstInitial: (good.find((s) => s.initial) ?? {}).initial ?? null,
    lastLive: last.live ?? null,
    lastHref: last.href,
    title: last.title,
    duration: last.duration,
    paused: last.paused,
    visibility: last.visibility,
    cspErrors: errors,
  };
}

spikes.youtube = async () => {
  const mode = arg('mode', 'treated');
  const ids = arg('ids', 'dQw4w9WgXcQ,kJQP7kiw5Fk,9bZkp7q19f0').split(',');
  const seconds = Number(arg('seconds', '30'));
  const ses = session.defaultSession;
  await ses.clearStorageData();
  await ses.cookies.set({ url: 'https://www.youtube.com', name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/', secure: true, expirationDate: Math.floor(Date.now() / 1000) + 86400 });

  const { shield } = await loadShield();
  const hellos = [];
  const injectErrors = [];
  let payloadInfo = null;
  ipcMain.on('aurum:cosmetic', (event) => {
    if (mode !== 'treated') {
      event.returnValue = null;
      return;
    }
    const frame = event.senderFrame;
    let url = frame ? frame.url : '';
    if (!/^https?:/.test(url) && frame && frame.top) url = frame.top.url;
    const payload = cosmeticFor(shield, url);
    if (frame && frame === frame.top && !payloadInfo) payloadInfo = { url: url.slice(0, 80), scriptBytes: payload.script.length, selectors: payload.selectors, generichide: payload.generichide };
    event.returnValue = { script: payload.script, css: payload.css };
  });
  ipcMain.on('aurum:frame-hello', (event, info) => {
    if (hellos.length < 40) hellos.push({ main: info.main, syncMs: +info.syncMs.toFixed(3), url: info.url.slice(0, 70), scriptError: info.scriptError });
  });
  ipcMain.on('aurum:inject-error', (event, message) => {
    if (injectErrors.length < 8) injectErrors.push(String(message).slice(0, 200));
  });

  const hook = mode === 'treated' ? attach(ses, shield) : attach(ses, shield, { override: () => null });
  const win = makeWindow({ preload: path.join(__dirname, 'preload.cjs'), nodeIntegrationInSubFrames: true, offscreen: arg('offscreen', '1') === '1' });
  win.webContents.setAudioMuted(true);
  const videos = [];
  for (const id of ids) {
    videos.push(await watch(win, `https://www.youtube.com/watch?v=${id}`, seconds));
    await shot(win, `youtube-${mode}-${id}`);
  }
  const summary = hook.summary();
  hook.detach();
  const sync = hellos.map((h) => h.syncMs);
  return {
    mode,
    videos,
    payloadInfo,
    network: { requests: summary.requests, blocked: summary.blocked, redirected: summary.redirected, handler: summary.handler, blockedSample: summary.blockedSample.slice(0, 8) },
    frames: hellos.length,
    syncIpcMs: sync.length ? { max: Math.max(...sync), avg: +(sync.reduce((a, b) => a + b, 0) / sync.length).toFixed(3) } : null,
    scriptErrors: hellos.filter((h) => h.scriptError).map((h) => h.scriptError),
    injectErrors,
    pass: mode !== 'treated' || videos.every((v) => v.adShowingSeconds === 0 && !v.enforcement && v.maxCurrentTime > 5),
  };
};
