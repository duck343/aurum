import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-google-'));
const online = !process.argv.includes('--offline');

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(100);
  }
  return null;
}
const findPage = (app, test, timeout = 15000) => waitFor(() => app.windows().find((p) => { try { return test(p.url()); } catch { return false; } }), timeout);

const seen = [];
const server = createServer((req, res) => {
  seen.push({ path: req.url, headers: req.headers });
  if (req.url.startsWith('/ch')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'accept-ch': 'Sec-CH-UA-Arch, Sec-CH-UA-Full-Version-List, Sec-CH-UA-Platform-Version' });
    return res.end('<!doctype html><title>CH</title><p>ch</p>');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end('<!doctype html><title>Kopf</title><p>x</p>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(800);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };

  await go(`${site}/kopf`);
  const page = await findPage(app, (u) => u.startsWith(`${site}/kopf`));
  await page.waitForLoadState('load');
  const first = seen.find((s) => s.path === '/kopf')?.headers ?? {};
  const info = await page.evaluate(() => ({ ua: navigator.userAgent, brands: navigator.userAgentData?.brands, platform: navigator.userAgentData?.platform, languages: navigator.languages, webdriver: navigator.webdriver }));
  const brandHeader = info.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', ');
  check('Sec-CH-UA wird gesendet und passt zu navigator.userAgentData', first['sec-ch-ua'] === brandHeader, `${first['sec-ch-ua']} | ${brandHeader}`);
  check('Sec-CH-UA-Mobile und -Platform gesendet', first['sec-ch-ua-mobile'] === '?0' && first['sec-ch-ua-platform'] === `"${info.platform}"`, JSON.stringify(first));
  check('User-Agent ohne Electron und gleich navigator.userAgent', first['user-agent'] === info.ua && !/Electron|aurum/i.test(info.ua), first['user-agent']);
  const langs = (first['accept-language'] ?? '').split(',').map((part) => part.split(';')[0]);
  check('Accept-Language passt zu navigator.languages', info.languages.every((lang, i) => langs[i] === lang) && !/;q=[^,]*;q=/.test(first['accept-language']), `${first['accept-language']} | ${info.languages}`);
  check('Ohne Accept-CH keine Detail-Hinweise', !first['sec-ch-ua-arch'] && !first['sec-ch-ua-full-version-list']);

  await go(`${site}/ch1`);
  await findPage(app, (u) => u.includes('/ch1'));
  await go(`${site}/ch2`);
  const ch = await findPage(app, (u) => u.includes('/ch2'));
  await ch.waitForLoadState('load');
  const second = seen.find((s) => s.path === '/ch2')?.headers ?? {};
  const high = await ch.evaluate(() => navigator.userAgentData.getHighEntropyValues(['architecture', 'fullVersionList', 'platformVersion']));
  check('Nach Accept-CH: Architektur und Versionsliste wie im Renderer', second['sec-ch-ua-arch'] === `"${high.architecture}"` && second['sec-ch-ua-full-version-list'] === high.fullVersionList.map((b) => `"${b.brand}";v="${b.version}"`).join(', ') && second['sec-ch-ua-platform-version'] === `"${high.platformVersion}"`, JSON.stringify(second));
  check('Nicht angeforderte Detail-Hinweise bleiben weg', !second['sec-ch-ua-bitness'] && !second['sec-ch-ua-model']);

  const chrome = await ch.evaluate(() => ({
    keys: Object.keys(window.chrome ?? {}).sort().join(','),
    loadTimes: typeof window.chrome?.loadTimes === 'function' && typeof window.chrome.loadTimes().requestTime === 'number',
    csi: typeof window.chrome?.csi()?.startE === 'number',
    native: Function.prototype.toString.call(window.chrome.loadTimes).includes('[native code]') && Function.prototype.toString.call(Function.prototype.toString).includes('[native code]'),
    own: String(function probe() { return 1; }).includes('return 1'),
    frame: (() => {
      const f = document.createElement('iframe');
      document.body.append(f);
      const keys = Object.keys(f.contentWindow.chrome ?? {}).sort().join(',');
      const getter = Function.prototype.toString.call(Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow').get);
      f.remove();
      return keys === 'app,csi,loadTimes' && getter === 'function get contentWindow() { [native code] }';
    })(),
  }));
  check('Leerer Rahmen (about:blank) hat dieselben Ergaenzungen', chrome.frame, JSON.stringify(chrome));
  const box = await ch.evaluate(() => ({ ow: outerWidth, oh: outerHeight, iw: innerWidth, ih: innerHeight, sx: screenX, sy: screenY, sl: screenLeft, getter: Function.prototype.toString.call(Object.getOwnPropertyDescriptor(window, 'outerWidth')?.get ?? (() => 0)) }));
  const win = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getBounds());
  const near = (a, b) => Math.abs(a - b) <= 16;
  check('Fenster-Aussenmasse wie in Chrome (nicht 0, Fenstergroesse)', near(box.ow, win.width) && near(box.oh, win.height) && box.ow > box.iw && box.oh > box.ih, `${JSON.stringify(box)} | ${JSON.stringify(win)}`);
  check('Fensterposition gemeldet', near(box.sx, win.x) && near(box.sy, win.y) && box.sl === box.sx, `${JSON.stringify(box)} | ${JSON.stringify(win)}`);
  const fallback = await ch.evaluate(() => {
    const f = document.createElement('iframe');
    document.body.append(f);
    const w = f.contentWindow;
    const r = { ow: w.outerWidth };
    f.remove();
    return r;
  });
  check('Rahmen meldet ebenfalls Aussenmasse', fallback.ow > 0, JSON.stringify(fallback));
  check('Aussenmass-Getter wirkt nativ', box.getter === 'function get outerWidth() { [native code] }', box.getter);
  check('window.chrome hat app, csi, loadTimes wie Chrome', chrome.keys === 'app,csi,loadTimes' && chrome.loadTimes && chrome.csi, JSON.stringify(chrome));
  check('Ergaenzungen wirken nativ, Seitenfunktionen unveraendert', chrome.native && chrome.own, JSON.stringify(chrome));

  const popup = await app.evaluate(async (_e, url) => {
    const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const win = globalThis.aurumDebug.hub.windows[0];
    const opener = win.currentTab();
    globalThis.aurumDebug.dispatcher.noteGesture(opener.contents.id);
    void opener.contents.executeJavaScript(`window.open(${JSON.stringify(url)}, 'p', 'width=500,height=600'), 1`, true).catch(() => {});
    for (let i = 0; i < 60; i++) {
      await nap(100);
      const tab = win.tabList().find((item) => item !== opener && item.pageUrl === url && item.contents && !item.loading);
      if (tab) return tab.contents.executeJavaScript("({ keys: Object.keys(window.chrome ?? {}).sort().join(','), opener: !!window.opener, quiet: !/Promise.resolve/.test(Function.prototype.toString.call(CredentialsContainer.prototype.get)), node: typeof process + typeof require })");
    }
    return null;
  }, new URL('/popup', ch.url()).href);
  check('Popup-Fenster bekommt dieselben Ergaenzungen wie ein Tab', popup?.keys === 'app,csi,loadTimes' && popup.opener && popup.quiet && popup.node === 'undefinedundefined', JSON.stringify(popup));

  if (online) {
    const gate = await app.evaluate(() => {
      const d = globalThis.aurumDebug.dispatcher;
      const before = d.stats.blocked;
      return before;
    });
    await go('https://accounts.google.com/');
    const google = await findPage(app, (u) => u.startsWith('https://accounts.google.com/'), 20000);
    const email = await waitFor(() => google.evaluate(() => !!document.querySelector('input[type=email], #identifierId')), 15000);
    const g = await google.evaluate(() => ({ title: document.title, text: document.body.innerText.slice(0, 600), keys: Object.keys(window.chrome ?? {}).join(',') }));
    check('Google-Anmeldeseite laedt mit E-Mail-Feld', email && !/nicht sicher|not be secure|rejected/i.test(g.text + google.url()), `${google.url()} | ${g.title} | ${g.text}`);
    const plain = await google.evaluate(() => ['getImageData'].every((k) => Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, k).value.toString.call(CanvasRenderingContext2D.prototype[k]) && CanvasRenderingContext2D.prototype[k].prototype === undefined) && MediaDevices.prototype.enumerateDevices.prototype === undefined);
    check('Anmeldeseite sieht unveraenderte Browserfunktionen (kein Fingerabdruck-Rauschen)', plain);
    check('window.chrome auch auf accounts.google.com ergaenzt', g.keys.includes('loadTimes'), g.keys);
    const now = await app.evaluate(() => globalThis.aurumDebug.dispatcher.stats.blocked);
    check('Auf der Anmeldeseite wird nichts blockiert', now === gate, `${gate} -> ${now}`);
    check('Anmeldeseite sieht Mitteilungen als noch nicht gefragt', (await google.evaluate(() => Notification.permission)) === 'default');
  }
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
