import { _electron as electron } from 'playwright-core';
import { createHash, randomBytes } from 'node:crypto';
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
const work = mkdtempSync(join(tmpdir(), 'aurum-update-'));
const profile = join(work, 'p');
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

const current = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const payload = randomBytes(300 * 1024);
const digest = createHash('sha256').update(payload).digest('hex');
let feed = null;
let hits = { feed: 0, file: 0 };
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/latest.json')) {
    hits.feed++;
    if (feed === null) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': 'application/json' }).end(typeof feed === 'string' ? feed : JSON.stringify(feed));
  }
  if (req.url.startsWith('/Aurum-Setup.exe')) {
    hits.file++;
    return res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': payload.length }).end(payload);
  }
  res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const files = (sha256 = digest, url = `${base}/Aurum-Setup.exe`, size = payload.length) => ({ arm64: { url, sha256, size }, x64: { url, sha256, size } });
const target = join(tmpdir(), 'Aurum-Update-99.0.0.exe');
const marker = join(profile, 'update-run.json');

feed = { version: '0.0.1', files: files() };
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions', `--aurum-update-feed=${base}/latest.json`], cwd: root, colorScheme: null });
const state = () => app.evaluate(() => ({ ...globalThis.aurumDebug.hub.updater.state }));
const recheck = () => app.evaluate(() => globalThis.aurumDebug.hub.updater.check(true));
const shot = async (name) => {
  await sleep(500);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  check('Pruefung laeuft nach dem Start von selbst', await waitFor(async () => (await state()).phase === 'current' && hits.feed >= 1), JSON.stringify(await state()));
  check('Aeltere Version im Feed gilt als aktuell', (await state()).version === null);
  check('Kein Punkt am Menueknopf ohne Update', !(await ui.evaluate(() => document.getElementById('menu-toggle').classList.contains('has-update'))));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#ueber'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#update-button', { state: 'attached' });
  check('Einstellungen zeigen den aktuellen Stand', await waitFor(async () => /neuesten Stand|up to date/.test(await settings.textContent('#update-status'))), await settings.textContent('#update-status'));

  feed = { version: current, files: files() };
  await recheck();
  check('Gleiche Version ist kein Update', (await state()).phase === 'current');

  feed = { version: '99.0.0; calc', files: files() };
  await recheck();
  check('Ungueltige Versionsangabe wird abgelehnt', (await state()).phase === 'failed', JSON.stringify(await state()));
  feed = '<html>kaputt';
  await recheck();
  check('Kaputter Feed wird abgelehnt', (await state()).phase === 'failed');

  feed = { version: '99.0.0', files: files(digest, 'http://fremd.test/Aurum-Setup.exe') };
  await recheck();
  let s = await state();
  check('Fremde Download-Adresse wird nicht installiert', s.phase === 'available' && s.installable === false, JSON.stringify(s));
  check('Knopf bietet dann nur die Download-Seite an', await waitFor(async () => /Download-Seite|download page/.test(await settings.textContent('#update-button'))), await settings.textContent('#update-button'));

  feed = { version: '99.0.0', files: files('0'.repeat(64)) };
  await recheck();
  s = await state();
  check('Neue Version wird erkannt', s.phase === 'available' && s.version === '99.0.0' && s.installable === true, JSON.stringify(s));
  check('Einstellungen nennen die neue Version', await waitFor(async () => (await settings.textContent('#update-status')).includes('99.0.0')), await settings.textContent('#update-status'));
  check('Knopf heisst Jetzt aktualisieren', await waitFor(async () => /Jetzt aktualisieren|Update now/.test(await settings.textContent('#update-button'))));
  check('Punkt am Menueknopf', await waitFor(() => ui.evaluate(() => document.getElementById('menu-toggle').classList.contains('has-update'))));
  await shot('update-einstellungen.png');
  await reveal(settings, 'update-button');
  await settings.click('#update-button');
  check('Falsche Pruefsumme bricht ab', await waitFor(async () => (await state()).phase === 'failed'), JSON.stringify(await state()));
  check('Bei falscher Pruefsumme wird nichts gestartet und nichts behalten', !existsSync(marker) && !existsSync(target));

  feed = { version: '99.0.0', files: files(digest, `${base}/Aurum-Setup.exe`, payload.length - 1) };
  await recheck();
  await app.evaluate(() => globalThis.aurumDebug.hub.updater.install());
  check('Falsche Groesse bricht ab', (await state()).phase === 'failed' && !existsSync(marker) && !existsSync(target), JSON.stringify(await state()));

  feed = { version: '99.0.0', files: files() };
  await recheck();
  check('Wieder verfuegbar nach korrigiertem Feed', (await state()).phase === 'available');
  await ui.click('#menu-toggle');
  check('Menue zeigt den Update-Eintrag ganz oben', await waitFor(async () => (await ui.evaluate(() => document.querySelector('#app-menu [role="menuitem"]')?.id)) === 'menu-update' && (await ui.isVisible('#menu-update'))));
  check('Eintrag nennt die Version', (await ui.textContent('#menu-update')).includes('99.0.0'), await ui.textContent('#menu-update'));
  await shot('update-menue.png');
  const before = hits.file;
  await ui.click('#menu-update');
  check('Klick laedt und uebergibt an den Installer', await waitFor(async () => (await state()).phase === 'installing' && existsSync(marker), 15000), JSON.stringify(await state()));
  const run = JSON.parse(readFileSync(marker, 'utf8'));
  check('Installer bekommt still und Neustart', run.file === target && JSON.stringify(run.args) === JSON.stringify(['/S', '--launch']), JSON.stringify(run));
  check('Geladene Datei ist bytegenau', existsSync(target) && readFileSync(target).equals(payload) && hits.file === before + 1);
  check('Waehrend der Installation keine neue Pruefung', await (async () => {
    const feedHits = hits.feed;
    await recheck();
    return hits.feed === feedHits && (await state()).phase === 'installing';
  })());

  await reveal(settings, 'updates');
  await settings.click('#updates');
  check('Schalter aus wird gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).updates === false, 4000));
  check('Zustand kennt den Schalter', (await state()).auto === false);
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(target, { force: true }); } catch {}
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
