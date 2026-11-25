const { session } = require('electron');
const { spikes, makeWindow, sleep, arg } = require('./run.cjs');
const { loadShield, attach } = require('./engine.cjs');

function loadOnce(win, url, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let dom = null;
    const finish = (how) => {
      clearTimeout(timer);
      win.webContents.removeListener('dom-ready', onDom);
      win.webContents.removeListener('did-finish-load', onLoad);
      resolve({ how, domReadyMs: dom, loadMs: Math.round(performance.now() - t0) });
    };
    const onDom = () => {
      if (dom == null) dom = Math.round(performance.now() - t0);
    };
    const onLoad = () => finish('load');
    const timer = setTimeout(() => finish('timeout'), timeoutMs);
    win.webContents.on('dom-ready', onDom);
    win.webContents.once('did-finish-load', onLoad);
    win.webContents.loadURL(url).catch(() => {});
  });
}

spikes.shield = async () => {
  const sites = arg('sites', 'https://www.spiegel.de/,https://www.heise.de/,https://www.zeit.de/index').split(',');
  const rounds = Number(arg('rounds', '2'));
  const ses = session.defaultSession;
  const { shield, loadMs } = await loadShield();
  const win = makeWindow();
  const runs = [];
  for (let round = 0; round < rounds; round++) {
    for (const site of sites) {
      for (const mode of round % 2 === 0 ? ['on', 'off'] : ['off', 'on']) {
        await ses.clearCache();
        await ses.clearStorageData();
        await ses.clearHostResolverCache();
        await ses.closeAllConnections();
        const hook = mode === 'on' ? attach(ses, shield) : attach(ses, shield, { override: () => null });
        const timing = await loadOnce(win, site, 30000);
        await sleep(1500);
        const summary = hook.summary();
        hook.detach();
        runs.push({ site, mode, round, ...timing, requests: summary.requests, blocked: summary.blocked, redirected: summary.redirected, rewritten: summary.rewritten, handler: summary.handler, blockedSample: round === 0 && mode === 'on' ? summary.blockedSample.slice(0, 6) : undefined });
        await win.webContents.loadURL('about:blank').catch(() => {});
      }
    }
  }
  const on = runs.filter((r) => r.mode === 'on');
  const off = runs.filter((r) => r.mode === 'off');
  const avg = (list, key) => Math.round(list.reduce((n, r) => n + (r[key] ?? 0), 0) / Math.max(1, list.length));
  return {
    engineLoadAsyncMs: loadMs,
    runs,
    averages: {
      on: { loadMs: avg(on, 'loadMs'), domReadyMs: avg(on, 'domReadyMs'), requests: avg(on, 'requests'), blocked: avg(on, 'blocked') },
      off: { loadMs: avg(off, 'loadMs'), domReadyMs: avg(off, 'domReadyMs'), requests: avg(off, 'requests') },
    },
    pass: on.every((r) => r.blocked > 0),
  };
};
