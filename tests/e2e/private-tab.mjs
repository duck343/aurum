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
const work = mkdtempSync(join(tmpdir(), 'aurum-private-tab-'));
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

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/set') {
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'geheim=1; Path=/' }).end('<!doctype html><title>Gesetzt</title><h1>Gesetzt</h1><a id="weiter" href="/read" target="_blank">weiter</a>');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><title>Lesen</title><p id="c">${(req.headers.cookie ?? '').replace(/[<>&]/g, '')}</p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const site = `http://privat.test:${port}`;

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
const cookies = (partition) => app.evaluate(async ({ session }, args) => {
  const target = args.partition ? session.fromPartition(args.partition) : session.defaultSession;
  return (await target.cookies.get({ url: args.url })).map((cookie) => cookie.name);
}, { partition, url: site });
const privateCount = (ui) => ui.locator('.tab.is-private').count();

try {
  await app.evaluate(() => {
    globalThis.__mainErrors = [];
    process.on('uncaughtException', (error) => globalThis.__mainErrors.push(String(error?.stack ?? error).slice(0, 400)));
  });
  const ui = await waitFor(() => app.windows().find((page) => page.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  check('Knopf fuer privaten Tab in der Seitenleiste', await ui.isVisible('#new-private'));
  await app.evaluate(({ webContents }) => {
    const target = webContents.getAllWebContents().find((wc) => wc.getURL() === 'app://aurum/index.html');
    target.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control', 'shift'] });
    target.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers: ['control', 'shift'] });
  });
  check('Strg+Umschalt+N oeffnet privaten Tab', await waitFor(async () => (await privateCount(ui)) === 1, 5000));
  check('Privat-Hinweis in der Leiste', await waitFor(() => ui.isVisible('#private-badge'), 3000));
  check('Nur ein Fenster, kein neuer Prozess', (await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)) === 1);

  await ui.click('#address');
  await ui.fill('#address', `${site}/set`);
  await ui.press('#address', 'Enter');
  const page = await waitFor(() => app.windows().find((item) => item.url() === `${site}/set`));
  await page.waitForSelector('#weiter');
  check('Cookie landet in der privaten Sitzung', (await waitFor(async () => (await cookies('aurum-private-tabs')).includes('geheim'), 4000)));
  check('Normales Profil sieht den Cookie nicht', !(await cookies(null)).includes('geheim'));
  await capture('privater-tab');

  await page.click('#weiter');
  check('Link aus privatem Tab oeffnet wieder privat', await waitFor(async () => (await privateCount(ui)) === 2, 5000));
  const read = await waitFor(() => app.windows().find((item) => item.url() === `${site}/read`));
  const sent = read ? await read.textContent('#c') : null;
  check('Privater Folge-Tab sendet den privaten Cookie', sent === 'geheim=1', sent);

  await ui.evaluate(() => window.aurum.newTab());
  await waitFor(async () => (await ui.locator('.tab').count()) >= 3, 4000);
  await ui.click('#address');
  await ui.fill('#address', `${site}/read`);
  await ui.press('#address', 'Enter');
  const normal = await waitFor(async () => {
    const pages = app.windows().filter((item) => item.url() === `${site}/read`);
    return pages.length >= 2 ? pages : null;
  }, 6000);
  const normalSent = normal ? await Promise.all(normal.map((item) => item.textContent('#c'))) : [];
  check('Normaler Tab bekommt keinen privaten Cookie', normalSent.includes(''), JSON.stringify(normalSent));

  const history = await ui.evaluate(() => window.aurum.list('history', 'privat.test'));
  const urls = history.map((entry) => entry.url);
  check('Verlauf enthaelt nur den normalen Besuch', urls.length >= 1 && !urls.some((url) => url.includes('/set')), JSON.stringify(urls));
  const saved = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].snapshot().tabs.map((tab) => tab.url));
  check('Private Tabs werden nicht in der Sitzung gespeichert', !saved.some((url) => url.includes('/set')), JSON.stringify(saved));

  const ids = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().filter((tab) => tab.isPrivate).map((tab) => tab.id));
  for (const id of ids) await ui.evaluate((tabId) => window.aurum.closeTab(tabId), id);
  check('Private Tabs geschlossen', await waitFor(async () => (await privateCount(ui)) === 0, 4000));
  check('Daten der privaten Sitzung geloescht', await waitFor(async () => !(await cookies('aurum-private-tabs')).includes('geheim'), 5000));
  check('Privat-Hinweis verschwindet im normalen Tab', await waitFor(() => ui.isHidden('#private-badge'), 3000));

  await ui.evaluate(() => document.getElementById('new-private').click());
  check('Knopf in der Seitenleiste oeffnet privaten Tab', await waitFor(async () => (await privateCount(ui)) === 1, 4000));
  await sleep(500);
  await capture('privater-tab-start');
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
