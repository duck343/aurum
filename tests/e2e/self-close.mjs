import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-self-close-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    await sleep(100);
  }
  return null;
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/app') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>App</title><script>
    addEventListener('message', (e) => { if (e.data && e.data.token) document.title = 'Angemeldet ' + e.data.token; });
    window.loginDirect = () => { window.__handle = window.open('/login', 'auth', 'width=480,height=600'); return !!window.__handle; };
    window.loginBlank = () => { const w = window.open('', 'auth2', 'width=480,height=600'); if (!w) return false; w.location.href = '/login?blank=1'; return true; };
  </script>`);
  if (url.pathname === '/login') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Login</title><script>setTimeout(() => { if (window.opener) window.opener.postMessage({ token: location.search ? 'leer' : 'direkt' }, '*'); window.close(); }, 500)</script>`);
  if (url.pathname === '/zu') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Schliesst sich</title><script>setTimeout(() => window.close(), 400)</script>');
  res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Bleibt</title><p>bleibt</p>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const profile = join(work, 'p');
mkdirSync(profile, { recursive: true });
writeFileSync(join(profile, 'settings.json'), '{}');
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const tabCount = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().length);
try {
  await app.evaluate(() => {
    globalThis.__mainErrors = [];
    process.on('uncaughtException', (error) => globalThis.__mainErrors.push(String(error?.stack ?? error).slice(0, 400)));
  });
  const ui = await waitFor(() => app.windows().find((page) => page.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.evaluate((url) => window.aurum.openUrl(url, true), `${base}/bleibt`);
  await waitFor(async () => (await tabCount()) >= 2);
  const before = await tabCount();
  await ui.evaluate((url) => window.aurum.openUrl(url, true), `${base}/zu`);
  check('Seite, die sich selbst schliesst, wird als Tab entfernt', await waitFor(async () => (await tabCount()) === before, 6000), String(await tabCount()));
  const titles = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().map((tab) => tab.pageTitle));
  check('Uebrige Tabs bleiben', titles.includes('Bleibt'), JSON.stringify(titles));
  await app.evaluate(() => globalThis.aurumDebug.shieldRules.set('127.0.0.1', 'popups', false));
  await ui.evaluate((url) => window.aurum.openUrl(url, true), `${base}/app`);
  const appPage = await waitFor(() => app.windows().find((page) => page.url() === `${base}/app`));
  await appPage.waitForLoadState();
  const countApp = await tabCount();
  check('window.open liefert ein Fenster an die Seite', await appPage.evaluate(() => window.loginDirect()));
  check('Login-Popup meldet sich bei der Seite (window.opener)', await waitFor(async () => (await appPage.title()) === 'Angemeldet direkt', 8000), await appPage.title());
  check('Login-Popup schliesst sich danach als Tab', await waitFor(async () => (await tabCount()) === countApp, 6000), String(await tabCount()));
  const activeTitle = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().pageTitle);
  check('Nach dem Login zurueck zur Seite, die das Popup geoeffnet hat', activeTitle.startsWith('Angemeldet'), activeTitle);
  check('Popup ueber about:blank meldet sich ebenfalls', (await appPage.evaluate(() => window.loginBlank())) && await waitFor(async () => (await appPage.title()) === 'Angemeldet leer', 8000), await appPage.title());
  await app.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    win.emit('blur');
    win.emit('focus');
  });
  await ui.evaluate(() => window.aurum.openSettings());
  await sleep(400);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].emit('focus'));
  await sleep(600);
  const errors = await app.evaluate(() => globalThis.__mainErrors);
  check('Keine Fehler im Hauptprozess, auch beim Fokussieren', errors.length === 0, errors.join(' | '));
  check('Oberflaeche zeigt keinen toten Tab', !(await ui.locator('.tab').allTextContents()).some((text) => text.includes('Schliesst sich')));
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
