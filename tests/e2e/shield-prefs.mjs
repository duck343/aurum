import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-prefs-'));
mkdirSync(outDir, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      last = undefined;
    }
    await sleep(100);
  }
  return last;
}

const hits = [];
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const url = new URL(req.url, 'http://x');
  hits.push(`${host}${url.pathname}`);
  const js = (body) => res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/pagead/js/adsbygoogle.js') return js('window.__ads = true;');
  if (url.pathname === '/own.js') return js('window.__own = true;');
  if (url.pathname === '/cookieframe') {
    return res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'header=1; SameSite=None; Secure' }).end("<!doctype html><script>const d = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie'); parent.postMessage({ cookie: /native code/.test(Function.prototype.toString.call(d.get)) ? 'open' : 'locked' }, '*')</script>");
  }
  if (url.pathname === '/popup') {
    return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Popup</title><script>window.__opened = !!window.open("/ziel", "_blank");</script>');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><title>Schalter</title>
<h1>Schalter</h1>
<script>window.__inline = true; window.__frameCookie = 'pending'; addEventListener('message', (e) => { if (e.data && 'cookie' in e.data) window.__frameCookie = e.data.cookie; });</script>
<script src="http://pagead2.googlesyndication.com:${port}/pagead/js/adsbygoogle.js"></script>
<script src="/own.js"></script>
<canvas id="c" width="220" height="40"></canvas>
<script>const x = document.getElementById('c').getContext('2d'); x.fillStyle = '#d33'; x.font = '18px Arial'; x.fillText('Aurum Fingerprint', 4, 26); window.__fp = document.getElementById('c').toDataURL(); window.__native = HTMLCanvasElement.prototype.toDataURL.toString(); window.__cores = navigator.hardwareConcurrency;</script>
<iframe src="http://fremd.test:${port}/cookieframe" width="10" height="10"></iframe>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const site = `http://seite.test:${port}/`;

const profile = join(work, 'p');
mkdirSync(profile, { recursive: true });
writeFileSync(join(profile, 'settings.json'), '{}');
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP * 127.0.0.1'], cwd: root, colorScheme: null });
const capture = async (name) => {
  await sleep(350);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
};
const pageOf = () => waitFor(() => app.windows().find((page) => page.url() === site));
const read = (page) => page.evaluate(() => ({ ads: !!window.__ads, own: !!window.__own, inline: !!window.__inline, frameCookie: window.__frameCookie, fp: window.__fp, native: window.__native, cores: window.__cores }));
const settled = async () => {
  const page = await pageOf();
  return waitFor(async () => {
    const state = await read(page);
    return state.frameCookie !== 'pending' && state.frameCookie !== undefined ? state : null;
  }, 8000).then((state) => state ?? read(page));
};
const row = (key) => `#shields-rows .pref[data-key="${key}"]`;
const flip = async (ui, key) => {
  const before = await ui.getAttribute(row(key), 'aria-checked');
  await ui.click(row(key));
  await waitFor(async () => (await ui.getAttribute(row(key), 'aria-checked')) !== before, 4000);
  await sleep(300);
  return settled();
};

try {
  await app.evaluate(() => {
    globalThis.__mainErrors = [];
    process.on('uncaughtException', (error) => globalThis.__mainErrors.push(String(error?.stack ?? error).slice(0, 400)));
  });
  const ui = await waitFor(() => app.windows().find((page) => page.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.shield.active), 8000);
  await ui.click('#address');
  await ui.fill('#address', site);
  await ui.press('#address', 'Enter');
  const base = await settled();
  check('Standard: Werbung blockiert, eigene Skripte laufen', base && !base.ads && base.own && base.inline, JSON.stringify(base));
  check('Standard: fremder Frame bekommt keine Cookies', base && base.frameCookie === 'locked', JSON.stringify(base?.frameCookie));
  check('Fingerprint-Schutz: toDataURL wirkt nativ', base && /\[native code\]/.test(base.native), base?.native);
  check('Fingerprint-Schutz: CPU-Kerne gedeckelt', base && base.cores >= 2 && base.cores <= 8, base?.cores);

  await ui.click('#shields');
  await waitFor(() => ui.isVisible('#shields-pop'), 3000);
  const states = Object.fromEntries(await ui.$$eval('#shields-rows .pref', (rows) => rows.map((r) => [r.dataset.key, r.getAttribute('aria-checked')])));
  check('Panel zeigt 8 Schalter mit Standardwerten', Object.keys(states).length === 8 && states.ads === 'true' && states.banners === 'true' && states.scripts === 'false', JSON.stringify(states));
  check('Zuruecksetzen ist bei Standardwerten versteckt', await ui.isHidden('#shields-reset'));
  await ui.click('#shields-peek');
  const listed = await waitFor(async () => (await ui.textContent('#shields-blocked')) ?? '', 3000);
  check('Liste nennt blockierte Hosts', /googlesyndication/.test(listed), listed);
  await capture('schutz-panel-standard');

  const noAds = await flip(ui, 'ads');
  check('Werbung aus: Werbeskript laeuft', noAds && noAds.ads, JSON.stringify(noAds));
  check('Werbung aus: Zuruecksetzen sichtbar', await ui.isVisible('#shields-reset'));
  const saved = existsSync(join(profile, 'shields.json')) ? readFileSync(join(profile, 'shields.json'), 'utf8') : '';
  check('Eigener Wert wird gespeichert', /"seite\.test":\{"ads":false\}/.test(saved), saved);
  await ui.click('#shields-reset');
  const back = await waitFor(async () => {
    const state = await settled();
    return state && !state.ads ? state : null;
  }, 8000);
  check('Zuruecksetzen blockiert Werbung wieder', !!back, JSON.stringify(back));

  const cookies = await flip(ui, 'cookies');
  check('Fremde Cookies erlaubt: Frame hat normalen Cookie-Zugriff', cookies && cookies.frameCookie === 'open', JSON.stringify(cookies?.frameCookie));
  await flip(ui, 'cookies');

  const scripts = await flip(ui, 'scripts');
  check('JavaScript blockiert: Seitenskripte laufen nicht', scripts && !scripts.inline && !scripts.own, JSON.stringify(scripts));
  await capture('schutz-panel-js-aus');
  await flip(ui, 'scripts');

  const withFp = await settled();
  const noFp = await flip(ui, 'fingerprint');
  check('Fingerprint aus: Canvas liefert andere Pixel als mit Schutz', withFp && noFp && withFp.fp !== noFp.fp, `${withFp?.fp?.length} ${noFp?.fp?.length}`);
  const noFpAgain = await (async () => {
    await (await pageOf()).reload();
    await sleep(300);
    return settled();
  })();
  check('Fingerprint aus: Canvas bleibt stabil', noFpAgain && noFp && noFpAgain.fp === noFp.fp);
  await flip(ui, 'fingerprint');

  await ui.click(`#shields-switch`);
  const off = await waitFor(async () => {
    const state = await settled();
    return state && state.ads ? state : null;
  }, 8000);
  check('Hauptschalter aus: alles erlaubt', !!off && (await ui.isHidden('#shields-prefs')));
  await ui.click(`#shields-switch`);
  await waitFor(async () => {
    const state = await settled();
    return state && !state.ads ? state : null;
  }, 8000);

  await app.evaluate(() => globalThis.aurumDebug.shieldRules.setDefault('banners', false));
  const defaults = await ui.$eval(row('banners'), (r) => r.getAttribute('aria-checked'));
  check('Standardwert wirkt auf die Seite', defaults === 'false', defaults);
  await app.evaluate(() => globalThis.aurumDebug.shieldRules.setDefault('banners', true));
  await sleep(1500);
  const mainErrors = await app.evaluate(() => globalThis.__mainErrors);
  check('Keine Fehler im Hauptprozess', mainErrors.length === 0, mainErrors.join(' | '));
} catch (error) {
  check('Ablauf ohne Ausnahme', false, error.stack ?? error.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const passed = checks.filter(Boolean).length;
console.log(`${passed}/${checks.length} bestanden`);
process.exit(passed === checks.length ? 0 : 1);
