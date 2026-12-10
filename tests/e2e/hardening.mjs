import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-hard-'));
const profile = join(work, 'p');
const downloads = join(work, 'laden');
mkdirSync(downloads, { recursive: true });
mkdirSync(profile, { recursive: true });
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ downloadDir: downloads }));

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
    await sleep(100);
  }
  return null;
}
const findPage = (app, test, timeout = 10000) => waitFor(() => app.windows().find((p) => { try { return test(p.url()); } catch { return false; } }), timeout);

let base = '';
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (url.pathname.startsWith('/laden/')) {
    const name = decodeURIComponent(url.pathname.slice(7));
    return res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"` }).end('inhalt');
  }
  if (url.pathname === '/ziel') return html('<!doctype html><title>Ziel</title><p>Ziel erreicht</p>');
  if (url.pathname === '/geo') return html(`<!doctype html><title>Ort</title><button id="where" onclick="navigator.geolocation.getCurrentPosition(() => document.getElementById('out').textContent = 'geo:ok', (e) => document.getElementById('out').textContent = 'geo:' + e.code)">Standort</button><p id="out"></p>`);
  if (url.pathname === '/funk') return html(`<!doctype html><title>Funk</title><button id="bt" onclick="(navigator.bluetooth ? navigator.bluetooth.requestDevice({ acceptAllDevices: true }) : Promise.reject(new Error('fehlt'))).then((d) => document.getElementById('out').textContent = 'geraet:' + d.name, (e) => document.getElementById('out').textContent = 'nein:' + e.name)">Funk</button><p id="out"></p>`);
  html(`<!doctype html><title>Fremd</title>
<button id="pop" onclick="window.w = window.open('http://127.0.0.1:1/')">Auf</button>
<button id="leer" onclick="window.b = window.open('about:blank'); window.b.document.write('<title>Bank</title><h1>Bitte anmelden</h1>')">Leer</button>
<script>
window.push = (target) => { window.w.location = target; };
</script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
base = `http://127.0.0.1:${server.address().port}`;

const baseArgs = [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'];
const app = await electron.launch({ executablePath: require('electron'), args: baseArgs, cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  const urls = () => app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((window) => window.tabList().map((tab) => tab.currentUrl)));

  await go(`${base}/`);
  const evil = await findPage(app, (u) => u === `${base}/`);
  await evil.click('#pop');
  check('Fenster der fremden Seite zeigt die Fehlerseite', await waitFor(async () => (await urls()).some((u) => u.startsWith('app://aurum/pages/error.html')), 8000), JSON.stringify(await urls()));
  await evil.evaluate((target) => window.push(target), `app://aurum/pages/go?q=${encodeURIComponent(`${base}/ziel`)}`);
  await sleep(1500);
  check('Fremde Seite kann den internen Weiter-Link nicht ausloesen', !(await urls()).some((u) => u.endsWith('/ziel')), JSON.stringify(await urls()));
  await evil.evaluate((target) => window.push(target), `app://aurum/pages/allow?k=danger&u=${encodeURIComponent(`${base}/ziel`)}`);
  await sleep(1500);
  check('Fremde Seite kann keine Warnung fuer den Nutzer bestaetigen', !(await urls()).some((u) => u.endsWith('/ziel')), JSON.stringify(await urls()));
  const errorPage = await findPage(app, (u) => u.startsWith('app://aurum/pages/error.html'));
  if (errorPage) {
    await errorPage.evaluate((target) => { location.href = target; }, `app://aurum/pages/go?q=${encodeURIComponent(`${base}/ziel`)}`);
  }
  check('Die Fehlerseite selbst darf weiterleiten', await waitFor(async () => (await urls()).some((u) => u.endsWith('/ziel')), 6000), JSON.stringify(await urls()));

  await ui.click('.tab >> nth=0');
  await sleep(300);
  await evil.click('#leer');
  const blank = await waitFor(async () => {
    const value = await ui.inputValue('#address');
    const title = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().pageTitle);
    return title === 'Bank' ? { value } : null;
  }, 6000);
  check('Leeres Fenster einer Seite zeigt about:blank statt einer leeren Adresse', blank && blank.value === 'about:blank', JSON.stringify(blank));

  await go(`${base}/funk`);
  const radio = await findPage(app, (u) => u === `${base}/funk`);
  await radio.click('#bt');
  const answer = await waitFor(async () => (await radio.textContent('#out')) || null, 8000);
  check('Bluetooth verbindet kein Geraet ohne Auswahl', typeof answer === 'string' && answer.startsWith('nein:'), String(answer));

  await ui.click('#new-private');
  await waitFor(async () => (await ui.locator('.tab.is-private').count()) === 1, 5000);
  await go(`${base}/geo`);
  const secret = await findPage(app, (u) => u === `${base}/geo`);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().zoomBy(1));
  await secret.click('#where');
  check('Privater Tab fragt nach dem Standort', await waitFor(() => ui.isVisible('#perm-pop'), 5000));
  await ui.click('#perm-allow');
  await sleep(900);
  const read = (name) => (existsSync(join(profile, name)) ? readFileSync(join(profile, name), 'utf8') : '');
  check('Zoom im privaten Tab hinterlaesst keine Spur', !read('zoom.json').includes('127.0.0.1'), read('zoom.json'));
  check('Erlaubnis im privaten Tab wird nicht gespeichert', !read('site-permissions.json').includes('127.0.0.1'), read('site-permissions.json'));
  await app.evaluate(() => {
    const shell = globalThis.aurumDebug.hub.windows[0];
    shell.closeTabFromHost(shell.currentTab());
  });
  await sleep(300);
  await go(`${base}/geo`);
  await findPage(app, (u) => u === `${base}/geo`);
  await sleep(400);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().zoomBy(1));
  check('Im normalen Tab wird der Zoom weiter gemerkt', await waitFor(() => read('zoom.json').includes('127.0.0.1'), 4000), read('zoom.json'));

  for (const name of ['paket.appinstaller', 'skript.py', 'notiz.txt']) {
    await go(`${base}/laden/${name}`);
    await waitFor(() => existsSync(join(downloads, name)), 8000);
  }
  const list = await waitFor(async () => {
    const items = await app.evaluate(() => globalThis.aurumDebug.hub.downloads.list().map((item) => ({ name: item.name, openable: item.openable, phase: item.phase })));
    return items.length >= 3 && items.every((item) => item.phase === 'done') ? items : null;
  }, 8000);
  const flag = (name) => list?.find((item) => item.name === name)?.openable;
  check('Riskante Dateitypen lassen sich nicht direkt aus der Liste starten', flag('paket.appinstaller') === false && flag('skript.py') === false && flag('notiz.txt') === true, JSON.stringify(list));
  let zone = '';
  try {
    zone = readFileSync(`${join(downloads, 'notiz.txt')}:Zone.Identifier`, 'utf8');
  } catch {}
  check('Download traegt die Herkunftsmarke von Windows', zone.includes('ZoneId'), zone || 'keine Marke');

  const hostile = join(work, 'boese.html');
  writeFileSync(hostile, `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
<DT><A HREF="file://boese.example/freigabe/x.html">Netzpfad</A>
<DT><A HREF="https://gut.example/">Gut &#99999999999999999999; &#1114112; &#65;</A>
${'<a href="https://offen.example/">'.repeat(150000)}
${'<h3>'.repeat(150000)}
</DL><p>`);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, hostile);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('daten'));
  const settings = await findPage(app, (u) => u.startsWith('app://aurum/pages/settings.html'));
  await settings.waitForSelector('#bookmarks-import-html', { state: 'attached' });
  const before = Date.now();
  await settings.evaluate(() => document.getElementById('bookmarks-import-html').click());
  const note = await waitFor(async () => { const t = await settings.textContent('#io-note-bookmarks'); return t && t.includes('von') ? t : null; }, 20000);
  const took = Date.now() - before;
  check('Praeparierte Lesezeichen-Datei haengt den Browser nicht auf', !!note && took < 6000, `${took} ms ${note}`);
  check('Nur das echte Lesezeichen wird uebernommen, der Netzpfad nicht', !!note && note.startsWith('1 von'), String(note));

  const second = await new Promise((resolve) => {
    const child = spawn(require('electron'), [...baseArgs, '--', `${base}/ziel?von=aussen`], { cwd: root, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('exit', (code) => { clearTimeout(timer); resolve(code); });
  });
  check('Link von Windows kommt auch hinter dem Trenner an', await waitFor(async () => (await urls()).some((u) => u.endsWith('/ziel?von=aussen')), 6000), `exit ${second} ${JSON.stringify(await urls())}`);

  await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    for (let i = 0; i < 60; i += 1) hub.setZoom(`https://seite${i}.example/`, 1.1 + (i % 5) / 10);
  });
  await sleep(1200);
  let parsed = null;
  try {
    parsed = JSON.parse(read('zoom.json'));
  } catch {}
  check('Viele schnelle Schreibvorgaenge ergeben eine gueltige Datei mit dem letzten Stand', !!parsed && parsed['seite59.example'] > 1, read('zoom.json').slice(0, 200));
  check('Keine halbe Schreibdatei bleibt liegen', !readdirSync(profile).some((name) => name.endsWith('.neu')), readdirSync(profile).filter((name) => name.endsWith('.neu')).join());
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
