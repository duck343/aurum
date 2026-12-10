import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-exit-'));
const profile = join(work, 'p');
mkdirSync(profile, { recursive: true });
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ restore: false }));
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
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'max-age=3600' }).end("<!doctype html><title>Laedt</title><script>const cookie = document.cookie.includes('k=1'); const local = localStorage.getItem('k') === '1'; document.cookie = 'k=1; max-age=86400'; localStorage.setItem('k', '1'); document.title = 'Daten cookie=' + cookie + ' local=' + local;</script><h1>Daten</h1>");
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/seite`;
const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(500);
  return { app, ui };
};
const visit = async (app) => {
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  const title = await waitFor(() => app.evaluate(() => {
    const title = globalThis.aurumDebug.hub.windows[0].currentTab().summary().title;
    return title.startsWith('Daten cookie=') ? title : null;
  }));
  await sleep(700);
  return title;
};
const history = (ui) => ui.evaluate(() => window.aurum.list('history', ''));
const bookmarks = (ui) => ui.evaluate(() => window.aurum.list('bookmarks', ''));
const quit = async (app) => {
  const started = Date.now();
  await app.close();
  await sleep(500);
  return Date.now() - started;
};

let { app, ui } = await launch();
try {
  check('Erster Besuch findet keine Daten vor', (await visit(app)) === 'Daten cookie=false local=false');
  await ui.click('#bookmark');
  await waitFor(() => ui.evaluate(() => document.getElementById('bookmark').classList.contains('is-on')), 3000);
  check('Verlauf enthaelt die Seite', await waitFor(async () => (await history(ui)).some((entry) => entry.url === site)));
  await quit(app);

  ({ app, ui } = await launch());
  check('Ohne die Option bleibt der Verlauf', (await history(ui)).some((entry) => entry.url === site));
  check('Ohne die Option bleiben Cookie und Websitedaten', (await visit(app)) === 'Daten cookie=true local=true');

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 900));
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#daten'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#exit-history', { state: 'attached' });
  check('Schalter stehen anfangs auf aus', (await settings.getAttribute('#exit-history', 'aria-checked')) === 'false' && (await settings.getAttribute('#exit-site', 'aria-checked')) === 'false' && (await settings.getAttribute('#exit-cache', 'aria-checked')) === 'false');
  await reveal(settings, 'exit-history');
  await settings.click('#exit-history');
  await reveal(settings, 'exit-site');
  await settings.click('#exit-site');
  check('Auswahl wird gespeichert', await waitFor(() => saved().clearOnExit?.history === true && saved().clearOnExit?.site === true && saved().clearOnExit?.cache === false, 4000), JSON.stringify(saved().clearOnExit));
  await reveal(settings, 'exit-history');
  await sleep(450);
  const image = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1800 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (image) writeFileSync(join(outDir, 'beim-schliessen-loeschen.png'), Buffer.from(image, 'base64'));
  const took = await quit(app);
  check('Beenden dauert auch mit Loeschen nur kurz', took < 9000, `${took} ms`);

  ({ app, ui } = await launch());
  check('Nach dem Schliessen ist der Verlauf leer', (await history(ui)).length === 0, JSON.stringify(await history(ui)));
  check('Lesezeichen bleiben erhalten', (await bookmarks(ui)).some((entry) => entry.url === site));
  check('Cookie und Websitedaten sind weg', (await visit(app)) === 'Daten cookie=false local=false');
  check('Die Option bleibt eingeschaltet', saved().clearOnExit?.history === true && saved().clearOnExit?.site === true);
  const exited = new Promise((resolve) => app.process().once('exit', () => resolve(true)));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].close()).catch(() => {});
  check('Fenster schliessen beendet Aurum', await Promise.race([exited, sleep(12000).then(() => false)]));
  await sleep(500);

  ({ app, ui } = await launch());
  check('Auch beim Schliessen ueber das Fenster wird geloescht', (await history(ui)).length === 0 && (await visit(app)) === 'Daten cookie=false local=false');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#daten'));
  const again = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await again.waitForSelector('#exit-history', { state: 'attached' });
  await again.evaluate(() => {
    window.aurumSettings.set('exitHistory', false);
    window.aurumSettings.set('exitSite', false);
  });
  await waitFor(() => saved().clearOnExit?.history === false && saved().clearOnExit?.site === false, 4000);
  await quit(app);

  ({ app, ui } = await launch());
  check('Wieder ausgeschaltet bleibt alles erhalten', (await history(ui)).some((entry) => entry.url === site) && (await visit(app)) === 'Daten cookie=true local=true');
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
