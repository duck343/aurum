import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-dlfolder-'));
const profile = join(work, 'p');
const standard = join(work, 'Standard');
const custom = join(work, 'Eigener Ordner');
mkdirSync(standard);
mkdirSync(custom);
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(60);
  }
  return null;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="datei.txt"' }).end('Aurum Testdatei');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/datei.txt`;
const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  await app.evaluate(({ app: electronApp }, dir) => electronApp.setPath('downloads', dir), standard);
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#download-dir', { state: 'attached' });
  await reveal(settings, 'downloads');
  return { app, ui, settings };
};
const download = (app) => app.evaluate(({ session }, url) => session.defaultSession.downloadURL(url), site);
const setDir = (settings, dir) => settings.evaluate((value) => window.aurumSettings.set('downloadDir', value), dir);

let { app, settings } = await launch();
try {
  check('Einstellungen zeigen den Standardordner', await waitFor(async () => (await settings.textContent('#download-dir-path')) === standard), await settings.textContent('#download-dir-path'));
  check('Zuruecksetzen ist ohne eigenen Ordner verborgen', !(await settings.isVisible('#download-dir-reset')));
  await download(app);
  check('Download landet im Standardordner', await waitFor(() => existsSync(join(standard, 'datei.txt'))));

  await setDir(settings, custom);
  check('Eigener Ordner wird gespeichert', await waitFor(() => saved().downloadDir === custom, 4000));
  check('Einstellungen zeigen den eigenen Ordner', await waitFor(async () => (await settings.textContent('#download-dir-path')) === custom && (await settings.isVisible('#download-dir-reset'))));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 900));
  await reveal(settings, 'download-dir');
  await sleep(500);
  const image = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1800 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (image) writeFileSync(join(outDir, 'download-ordner.png'), Buffer.from(image, 'base64'));
  await download(app);
  check('Download landet im eigenen Ordner', await waitFor(() => existsSync(join(custom, 'datei.txt'))));
  await download(app);
  check('Gleicher Name wird hochgezaehlt', await waitFor(() => existsSync(join(custom, 'datei (1).txt'))));
  check('Im Standardordner kam nichts dazu', !existsSync(join(standard, 'datei (1).txt')));

  await setDir(settings, 'relativ\\pfad');
  await setDir(settings, join(work, 'gibt es nicht'));
  await sleep(400);
  check('Ungueltige Ordner werden abgelehnt', saved().downloadDir === custom, saved().downloadDir);

  await reveal(settings, 'download-ask');
  await settings.click('#download-ask');
  check('Nachfragen wird gespeichert', await waitFor(() => saved().downloadAsk === true, 4000));
  check('Schalter zeigt an', (await settings.getAttribute('#download-ask', 'aria-checked')) === 'true');
  await reveal(settings, 'download-ask');
  await settings.click('#download-ask');
  check('Nachfragen wieder aus', await waitFor(() => saved().downloadAsk === false, 4000));

  await app.close();
  await sleep(600);
  ({ app, settings } = await launch());
  check('Eigener Ordner bleibt nach Neustart', await waitFor(async () => (await settings.textContent('#download-dir-path')) === custom), await settings.textContent('#download-dir-path'));

  rmSync(custom, { recursive: true, force: true });
  await download(app);
  check('Fehlt der eigene Ordner, geht es in den Standardordner', await waitFor(() => existsSync(join(standard, 'datei (1).txt'))));
  check('Anzeige faellt auf den Standardordner zurueck, Zuruecksetzen bleibt moeglich', await waitFor(async () => (await settings.textContent('#download-dir-path')) === standard && (await settings.isVisible('#download-dir-reset'))));
  await settings.evaluate(() => document.getElementById('download-dir-reset').click());
  check('Zuruecksetzen leert die Einstellung', await waitFor(() => saved().downloadDir === '', 4000));
  check('Danach wieder Standardordner in der Anzeige', await waitFor(async () => (await settings.textContent('#download-dir-path')) === standard && !(await settings.isVisible('#download-dir-reset'))));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
