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
const profile = mkdtempSync(join(tmpdir(), 'aurum-settings-'));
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
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'keks=1; max-age=9999' }).end('<!doctype html><title>Testseite</title><h1>x</h1>'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions', '--aurum-lang=de'], cwd: root, colorScheme: null });
const errors = [];
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].openFromHost(url, true), base);
  await waitFor(() => app.windows().find((p) => p.url() === base));
  await sleep(600);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('#default-status', { state: 'attached' });
  const shot = async (name) => {
    const data = await app.evaluate(async () => (await globalThis.aurumDebug.hub.windows[0].captureTab(globalThis.aurumDebug.hub.windows[0].currentTab())).toPNG().toString('base64'));
    writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
  };
  const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).more;

  const links = await page.$$eval('.nav-link:not([hidden])', (all) => all.map((link) => link.dataset.target));
  check('Siebzehn Bereiche in der Leiste', links.length >= 16, links.join());
  const wrong = [];
  for (const id of links) {
    await page.click(`.nav-link[data-target="${id}"]`);
    const state = await waitFor(() => page.evaluate((want) => {
      const open = [...document.querySelectorAll('.section')].filter((box) => !box.hidden).map((box) => box.id);
      return open.length === 1 && open[0] === want ? { height: document.documentElement.scrollHeight, wide: document.documentElement.scrollWidth > window.innerWidth } : null;
    }, id), 2000);
    if (!state || state.wide) wrong.push(id);
  }
  check('Jeder Bereich ist eine eigene Seite ohne Querlauf', wrong.length === 0, wrong.join());

  await page.click('.nav-link[data-target="schutz"]');
  const head = page.locator('#schutz .group-head').first();
  await head.click();
  check('Gruppe klappt zu', !(await page.isVisible('#shield-default-ads')));
  await reveal(page, 'shield-default-ads');
  check('Direkter Sprung klappt die Gruppe wieder auf', await page.isVisible('#shield-default-ads'));
  const hint = page.locator('.row:has(#shield-default-ads) .row-hint');
  check('Erklaerung ist erst eingeklappt', !(await hint.isVisible()));
  await page.click('.row:has(#shield-default-ads) .row-more');
  check('Klick auf den Namen zeigt die Erklaerung', await hint.isVisible());

  await page.fill('#settings-find', 'zoom');
  check('Suche findet Einstellungen aus anderen Bereichen', await waitFor(() => page.evaluate(() => document.querySelectorAll('#treffer .found-row').length >= 1)));
  await page.click('#treffer .found-row:has-text("Zoom für alle Seiten")');
  check('Treffer springt zur Einstellung', await waitFor(() => page.isVisible('#default-zoom')) && (await page.inputValue('#settings-find')) === '');
  await page.fill('#settings-find', 'gibtesnicht');
  check('Suche ohne Treffer sagt das', await waitFor(async () => (await page.textContent('#treffer')).includes('Keine passende')));
  await page.fill('#settings-find', '');

  await page.selectOption('#default-zoom', { label: '125 %' });
  check('Zoom fuer alle Seiten wird gespeichert', await waitFor(() => saved().defaultZoom === 1.25));
  await page.selectOption('#default-zoom', { label: '100 %' });
  await reveal(page, 'start-own');
  await page.click('#start-own');
  check('Eigene Startseiten erscheinen', await waitFor(() => page.isVisible('#start-pages-new')));
  await page.fill('#start-pages-new', 'orf.at');
  await page.press('#start-pages-new', 'Enter');
  check('Startseite wird gespeichert', await waitFor(() => saved().startPages[0] === 'https://orf.at/'), JSON.stringify(saved()));
  await page.click('#start-pages .icon-button');
  check('Startseite laesst sich entfernen', await waitFor(() => saved().startPages.length === 0));
  await page.click('#start-continue');

  await reveal(page, 'sleep-never-new');
  await page.fill('#sleep-never-new', 'https://www.spotify.com/x');
  await page.press('#sleep-never-new', 'Enter');
  check('Website schlaeft nie', await waitFor(() => saved().sleepNever[0] === 'spotify.com'));
  await reveal(page, 'dns-secure');
  check('DNS-Anbieter ist erst verborgen', !(await page.isVisible('#dns-server')));
  await page.click('#dns-secure');
  check('DNS-Anbieter erscheint', await waitFor(() => page.isVisible('#dns-server')));
  await page.click('#dns-auto');
  await reveal(page, 'hardware');
  await page.click('#hardware');
  check('Grafikkarte aus meldet Neustart', await waitFor(() => page.isVisible('#hardware-restart')));
  await page.click('#hardware');
  check('Grafikkarte an nimmt den Hinweis weg', await waitFor(async () => !(await page.isVisible('#hardware-restart'))));

  await page.click('.nav-link[data-target="websites"]');
  check('Websites listen die Testseite', await waitFor(() => page.isVisible('.site-row[data-site="127.0.0.1"]')), await page.textContent('#websites'));
  await shot('einstellungen-websites.png');
  await page.click('.site-row[data-site="127.0.0.1"] .site-open');
  check('Website oeffnet ein eigenes Fenster', await waitFor(() => page.isVisible('#site-sheet')));
  const before = await page.evaluate(() => { const r = document.getElementById('site-sheet').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; });
  await page.mouse.move(before.x + 120, before.y + 18);
  await page.mouse.down();
  await page.mouse.move(before.x + 180, before.y + 48, { steps: 4 });
  await page.mouse.up();
  const after = await page.evaluate(() => { const r = document.getElementById('site-sheet').getBoundingClientRect(); return { x: r.x, y: r.y }; });
  check('Fenster laesst sich verschieben', Math.abs(after.x - before.x - 60) < 4, JSON.stringify({ before, after }));
  await page.click('#sheet-cookies .group-head');
  check('Cookies der Website sind gelistet', (await page.textContent('#sheet-cookies')).includes('keks'));
  await shot('einstellungen-website-fenster.png');
  await page.click('#sheet-permissions .group-head');
  await page.click('[data-permission="location"] .segment:has-text("Blockieren")');
  check('Berechtigung je Website', await waitFor(async () => (await page.getAttribute('[data-permission="location"] .segment:has-text("Blockieren")', 'aria-checked')) === 'true'));
  check('Aufgeklappte Teile bleiben offen', await page.isVisible('#sheet-cookies .group-body'));
  await page.click('#sheet-clear [data-clear="cookies"]');
  check('Cookies der Website geloescht', await waitFor(async () => (await page.textContent('#sheet-cookies')).includes('Keine Cookies')));
  await page.keyboard.press('Escape');
  check('Escape schliesst das Fenster', await waitFor(async () => (await page.$('#site-sheet')) === null));

  await page.click('.nav-link[data-target="daten"]');
  await page.click('#clear-open');
  check('Browserdaten oeffnen ein Fenster', await waitFor(() => page.isVisible('#clear-sheet')));
  check('Vorgewaehlt ist nur der Cache', await page.evaluate(() => [...document.querySelectorAll('#clear-sheet .switch')].filter((s) => s.getAttribute('aria-checked') === 'true').map((s) => s.id).join()) === 'clear-kind-cache');
  await shot('einstellungen-loeschen-fenster.png');
  await page.click('#clear-kind-history');
  await page.click('#clear-run');
  check('Loeschen fragt nach', (await page.textContent('#clear-run')) === 'Wirklich löschen?');
  await page.click('#clear-run');
  check('Loeschen schliesst das Fenster', await waitFor(async () => (await page.$('#clear-sheet')) === null));
  const usage = await page.evaluate(() => window.aurumSettings.query('usage'));
  check('Verlauf ist leer', usage.historyEntries === 0, JSON.stringify(usage));

  await app.evaluate((_e, url) => { const w = globalThis.aurumDebug.hub.windows[0]; w.showTab(w.tabList().find((t) => t.pageUrl === url)); }, base);
  await sleep(400);
  await ui.click('#shields');
  await ui.click('#shields-settings');
  check('Schild-Menue fuehrt zur Website', await waitFor(async () => (await page.getAttribute('#site-sheet', 'data-site')) === '127.0.0.1'), page.url());
  check('Keine Fehler auf der Seite', errors.length === 0, errors.join(' | '));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
