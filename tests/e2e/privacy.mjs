import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-privacy-'));
mkdirSync(outDir, { recursive: true });

const checks = [];
const facts = {};
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 260) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 240) : ''}`);
}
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
const findPage = (app, test, timeout = 15000) => waitFor(() => app.windows().find((page) => {
  try {
    return test(page.url());
  } catch {
    return false;
  }
}), timeout);

const seen = [];
function handler(req, res) {
  const host = (req.headers.host ?? '').split(':')[0];
  const url = new URL(req.url, 'http://x');
  seen.push({ host, path: url.pathname, gpc: req.headers['sec-gpc'] ?? null, referer: req.headers.referer ?? null, cookie: req.headers.cookie ?? null });
  const html = (body, extra = {}) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...extra }).end(body);
  if (host === 'fremd.test' && url.pathname === '/frame') {
    return html(`<!doctype html><script>document.cookie = 'drittjs=1; path=/'; parent.postMessage({ from: 'fremd', cookie: document.cookie, gpc: navigator.globalPrivacyControl === true }, '*');</script>`, { 'set-cookie': 'dritt=1; Path=/; SameSite=None' });
  }
  if (host === 'fremd.test') return res.writeHead(200, { 'content-type': 'image/gif', 'set-cookie': 'pixel=1; Path=/' }).end(Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64'));
  if (url.pathname === '/kekse') {
    return html(`<!doctype html><meta name="referrer" content="unsafe-url"><title>Kekse</title>
<script>window.__r = { gpc: navigator.globalPrivacyControl === true }; addEventListener('message', (e) => { if (e.data && e.data.from === 'fremd') window.__r.frame = e.data; });</script>
<img src="http://fremd.test:${port}/bild.gif?seite=1">
<iframe src="http://fremd.test:${port}/frame"></iframe>
<script>setTimeout(() => { window.__r.cookie = document.cookie; }, 300);</script>`, { 'set-cookie': 'erst=1; Path=/' });
  }
  if (url.pathname === '/popups') {
    return html(`<!doctype html><title>Popups</title><button id="auf" onclick="window.open('http://seite.test:${port}/neu-klick')">Oeffnen</button><script>setTimeout(() => window.open('http://seite.test:${port}/neu-auto'), 400);</script>`);
  }
  html(`<!doctype html><title>${host}${url.pathname}</title><p>${host}${url.pathname}</p>`);
}
const server = createServer(handler);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const plain = createServer(handler);
const port80 = await new Promise((resolve) => {
  plain.once('error', () => resolve(false));
  plain.listen(80, '127.0.0.1', () => resolve(true));
});

const app = await electron.launch({
  executablePath: require('electron'),
  args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE example.com'],
  cwd: root,
  colorScheme: null,
});
try {
  const ui = await findPage(app, (url) => url === 'app://aurum/index.html');
  await ui.waitForSelector('#address');
  const go = async (text) => {
    await ui.click('#address');
    await ui.fill('#address', text);
    await ui.press('#address', 'Enter');
  };
  const tabTitles = () => ui.$$eval('#tabs .tab .tab-title', (nodes) => nodes.map((node) => node.textContent));
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.shield.active), 8000);

  await go(`http://seite.test:${port}/kekse`);
  const page = await findPage(app, (url) => url === `http://seite.test:${port}/kekse`);
  const result = await waitFor(() => page.evaluate(() => (window.__r && window.__r.frame && window.__r.cookie !== undefined ? window.__r : null)), 8000);
  await sleep(500);
  const jar = await app.evaluate(({ session }) => session.defaultSession.cookies.get({}).then((list) => list.map((c) => `${c.domain}:${c.name}`)));
  facts.cookies = { result, jar };
  const docRequest = seen.find((s) => s.host === 'seite.test' && s.path === '/kekse');
  const pixel = seen.find((s) => s.host === 'fremd.test' && s.path === "/bild.gif");
  check('Sec-GPC wird gesendet', docRequest?.gpc === '1', JSON.stringify(docRequest));
  check('navigator.globalPrivacyControl in Seite und Frame', result?.gpc === true && result?.frame?.gpc === true, JSON.stringify(result));
  check('Erstanbieter-Cookie funktioniert', jar.some((c) => c.includes('seite.test') && c.endsWith(':erst')) && (result?.cookie ?? '').includes('erst=1'), JSON.stringify(facts.cookies));
  check('Drittanbieter-Cookies werden nicht gespeichert', !jar.some((c) => c.includes('fremd.test')), JSON.stringify(jar));
  check('Fremder Frame liest keine Cookies per Skript', result?.frame?.cookie === '', JSON.stringify(result?.frame));
  check('Referer an Drittanbieter auf Herkunft gekuerzt', pixel?.referer === `http://seite.test:${port}/`, pixel?.referer);

  seen.length = 0;
  const target = `http://ziel.test:${port}/angekommen`;
  await go(`http://go.redirectingat.com:${port}/?id=1&url=${encodeURIComponent(target)}`);
  const landed = await findPage(app, (url) => url === target, 8000);
  check('Tracking-Umweg wird uebersprungen', !!landed, app.windows().map((p) => p.url()).join(' | '));
  check('Umweg-Server wird nie kontaktiert', !seen.some((s) => s.host === 'go.redirectingat.com'), JSON.stringify(seen.map((s) => s.host)));

  seen.length = 0;
  await go(`http://popads.net:${port}/`);
  const blocked = await findPage(app, (url) => url.startsWith('app://aurum/pages/error.html') && url.includes('ERR_BLOCKED_BY_CLIENT'), 8000);
  check('Werbe-Seite zeigt Warnseite', !!blocked && (await blocked.textContent('#error-title')) === 'Seite blockiert');
  check('Werbe-Server wird nicht kontaktiert', !seen.some((s) => s.host === 'popads.net'));
  if (blocked) {
    await blocked.click('#error-retry');
    check('"Trotzdem oeffnen" laedt die Seite', !!(await findPage(app, (url) => url === `http://popads.net:${port}/`, 8000)) && seen.some((s) => s.host === 'popads.net'));
  }

  await go('http://example.com/');
  check('HTTPS-Upgrade fuer example.com', !!(await findPage(app, (url) => url === 'https://example.com/', 15000)), app.windows().map((p) => p.url()).join(' | '));

  seen.length = 0;
  await go('http://ohne-https.example/');
  const fallback = await findPage(app, (url) => url.startsWith('app://aurum/pages/error.html') && url.includes('AURUM_HTTPS'), 15000);
  check('Ohne HTTPS: Warnseite statt stillem Fehler', !!fallback && (await fallback.textContent('#error-title')) === 'Keine sichere Verbindung', app.windows().map((p) => p.url()).join(' | '));
  check('Adresse zeigt die http-Adresse', await waitFor(async () => (await ui.inputValue('#address')) === 'http://ohne-https.example/', 4000), await ui.inputValue('#address'));
  if (fallback && port80) {
    await fallback.click('#error-retry');
    check('"Unverschluesselt oeffnen" laedt per http', !!(await findPage(app, (url) => url === 'http://ohne-https.example/', 8000)));
  }
  facts.port80 = port80;

  const before = (await tabTitles()).length;
  await go(`http://seite.test:${port}/popups`);
  const popupPage = await findPage(app, (url) => url.endsWith('/popups'));
  await sleep(1500);
  check('Popup ohne Klick wird blockiert', (await tabTitles()).length === before, JSON.stringify(await tabTitles()));
  check('Zaehler zeigt das Popup', await waitFor(async () => Number(await ui.textContent('#shields-count')) >= 1, 3000), await ui.textContent('#shields-count'));
  await popupPage.click('#auf');
  check('Popup nach Klick wird geoeffnet', await waitFor(async () => (await tabTitles()).some((t) => t?.includes('neu-klick')), 6000), JSON.stringify(await tabTitles()));
  await ui.click('#tabs .tab:has-text("popups")').catch(() => {});
  await waitFor(async () => (await ui.inputValue('#address')).endsWith('/popups'), 4000);
  await ui.click('#shields');
  check('Schutz-Fenster nennt das blockierte Popup', await waitFor(async () => (await ui.isVisible('#shields-popups')) && (await ui.textContent('#shields-popups-text')) === '1 Popup blockiert', 3000), await ui.textContent('#shields-popups-text').catch(() => ''));
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, 'popup-fenster.png'), Buffer.from(data, 'base64'));
  await ui.click('#shields-popup-open');
  check('"Trotzdem oeffnen" holt das Popup nach', await waitFor(async () => (await tabTitles()).some((t) => t?.includes('neu-auto')), 6000), JSON.stringify(await tabTitles()));

  facts.stats = await app.evaluate(() => globalThis.aurumDebug.dispatcher.stats);
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  plain.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const bad = checks.filter((c) => !c.ok);
writeFileSync(join(outDir, 'privacy.json'), JSON.stringify({ passed: checks.length - bad.length, failed: bad.length, facts, checks }, null, 2));
console.log(`\n${checks.length - bad.length}/${checks.length} bestanden`);
console.log(JSON.stringify(facts));
process.exit(bad.length ? 1 : 0);
