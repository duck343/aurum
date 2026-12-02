import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-bookmarks-'));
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

const server = http.createServer((req, res) => {
  const name = req.url.startsWith('/b') ? 'Beta' : 'Alpha';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><h1>${name}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(500);
  return { app, ui };
};
const list = (ui) => ui.evaluate(() => window.aurum.list('bookmarks', ''));
const openPanel = async (ui) => {
  if (await ui.isVisible('#panel-list')) return;
  await ui.click('#menu-toggle');
  await ui.click('#open-bookmarks');
  await ui.waitForSelector('#panel-list .row');
};
const rowOf = (ui, title) => ui.locator('#panel-list .row', { has: ui.locator('.row-title', { hasText: title }) });
const star = async (app, ui, url, title) => {
  await app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].open(target), url);
  await waitFor(async () => (await ui.inputValue('#address')).includes(new URL(url).pathname) || (await ui.evaluate(() => document.title)) !== null);
  await waitFor(() => app.evaluate((_e, t) => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === t, title));
  await ui.click('#bookmark');
  await waitFor(() => ui.evaluate(() => document.getElementById('bookmark').classList.contains('is-on')), 3000);
};
const shot = async (app, name) => {
  await sleep(400);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

let { app, ui } = await launch();
try {
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await star(app, ui, `${base}/a`, 'Alpha');
  await star(app, ui, `${base}/b`, 'Beta');
  check('Zwei Lesezeichen angelegt', (await list(ui)).length === 2, JSON.stringify(await list(ui)));

  await openPanel(ui);
  check('Stift-Knopf an jedem Lesezeichen', (await ui.locator('#panel-list .row-edit-button').count()) === 2);
  await rowOf(ui, 'Alpha').hover();
  await rowOf(ui, 'Alpha').locator('.row-edit-button').click();
  check('Bearbeiten zeigt Name und Ordner', await waitFor(async () => (await ui.locator('#panel-list .row.is-editing input').count()) === 2));
  check('Name ist vorbelegt und markiert', (await ui.inputValue('#panel-list .row.is-editing input[name="title"]')) === 'Alpha' && (await ui.evaluate(() => document.activeElement?.getAttribute('name'))) === 'title');
  check('Klick ins Formular oeffnet die Seite nicht', await (async () => {
    await ui.click('#panel-list .row.is-editing input[name="folder"]');
    return ui.isVisible('#panel-list .row.is-editing');
  })());
  await ui.fill('#panel-list .row.is-editing input[name="title"]', '  Mathe Aufgaben ');
  await ui.fill('#panel-list .row.is-editing input[name="folder"]', ' Schule / Mathe /');
  await shot(app, 'lesezeichen-bearbeiten.png');
  await ui.press('#panel-list .row.is-editing input[name="folder"]', 'Enter');
  const edited = await waitFor(async () => {
    const found = (await list(ui)).find((entry) => entry.url === `${base}/a`);
    return found && found.title === 'Mathe Aufgaben' ? found : null;
  });
  check('Name gespeichert, Leerzeichen entfernt', !!edited, JSON.stringify(await list(ui)));
  check('Ordner gespeichert und bereinigt', edited?.folder === 'Schule/Mathe', edited?.folder);
  check('Liste zeigt die Ordner-Ueberschrift', await waitFor(async () => (await ui.textContent('#panel-list')).includes('Schule / Mathe') && (await ui.textContent('#panel-list')).includes('Mathe Aufgaben')), await ui.textContent('#panel-list'));
  await shot(app, 'lesezeichen-ordner.png');

  await rowOf(ui, 'Beta').hover();
  await rowOf(ui, 'Beta').locator('.row-edit-button').click();
  check('Vorhandene Ordner werden vorgeschlagen', await waitFor(() => ui.evaluate(() => [...document.querySelectorAll('#bookmark-folders option')].some((o) => o.value === 'Schule/Mathe'))));
  await ui.fill('#panel-list .row.is-editing input[name="title"]', 'Wird verworfen');
  await ui.press('#panel-list .row.is-editing input[name="title"]', 'Escape');
  check('Esc bricht ab, Liste bleibt offen', (await ui.isVisible('#panel-list')) && (await ui.locator('#panel-list .row.is-editing').count()) === 0);
  check('Abbrechen aendert nichts', (await list(ui)).some((entry) => entry.url === `${base}/b` && entry.title === 'Beta' && !entry.folder));

  await rowOf(ui, 'Mathe Aufgaben').hover();
  await rowOf(ui, 'Mathe Aufgaben').locator('.row-edit-button').click();
  await ui.fill('#panel-list .row.is-editing input[name="folder"]', '');
  await ui.click('#panel-list .row.is-editing button[type="submit"]');
  check('Leerer Ordner holt das Lesezeichen heraus', await waitFor(async () => (await list(ui)).every((entry) => !entry.folder)));
  check('Ohne Ordner keine Ueberschrift mehr', await waitFor(async () => !(await ui.textContent('#panel-list')).includes('Schule / Mathe')));

  await rowOf(ui, 'Beta').hover();
  await rowOf(ui, 'Beta').locator('.row-edit-button').click();
  await ui.fill('#panel-list .row.is-editing input[name="folder"]', 'Lesen');
  await ui.press('#panel-list .row.is-editing input[name="folder"]', 'Enter');
  await waitFor(async () => (await list(ui)).some((entry) => entry.folder === 'Lesen'));
  await ui.keyboard.press('Escape');
  await app.close();
  await sleep(600);
  ({ app, ui } = await launch());
  const after = await list(ui);
  check('Aenderungen ueberleben den Neustart', after.some((entry) => entry.title === 'Mathe Aufgaben' && !entry.folder) && after.some((entry) => entry.title === 'Beta' && entry.folder === 'Lesen'), JSON.stringify(after));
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
