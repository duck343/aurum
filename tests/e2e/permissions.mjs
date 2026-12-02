import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-perm-'));
const profile = join(work, 'p');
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
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(100);
  }
  return null;
}
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><title>Rechte</title><p id="out">-</p>
<button id="notify" onclick="Notification.requestPermission().then(r => document.getElementById('out').textContent = 'notify:' + r)">Mitteilungen</button>
<button id="where" onclick="navigator.geolocation.getCurrentPosition(() => document.getElementById('out').textContent = 'geo:ok', (e) => document.getElementById('out').textContent = 'geo:' + e.code)">Standort</button>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;
const stored = () => (existsSync(join(profile, 'site-permissions.json')) ? JSON.parse(readFileSync(join(profile, 'site-permissions.json'), 'utf8')) : {});
const origin = site.slice(0, -1);

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#address');
  await ui.fill('#address', site);
  await ui.press('#address', 'Enter');
  let page = await waitFor(() => app.windows().find((p) => p.url() === site));
  await page.waitForLoadState('load');
  check('Ohne Entscheidung steht Mitteilungen auf "default"', (await page.evaluate(() => Notification.permission)) === 'default');
  await page.click('#notify');
  check('Aurum fragt nach (statt still abzulehnen)', await waitFor(async () => (await ui.isVisible('#perm-pop')) && (await ui.textContent('#perm-title')).includes('Mitteilungen senden')), await ui.textContent('#perm-title').catch(() => ''));
  await ui.screenshot({ path: join(outDir, 'berechtigung-frage.png') }).catch(() => {});
  await ui.click('#perm-allow');
  check('Erlauben gibt die Berechtigung', await waitFor(async () => (await page.textContent('#out')) === 'notify:granted'), await page.textContent('#out'));
  check('Entscheidung gespeichert', stored()[origin]?.notifications === 'allow', JSON.stringify(stored()));
  await page.reload();
  await page.waitForLoadState('load');
  check('Nach Neuladen bleibt sie erlaubt', (await page.evaluate(() => Notification.permission)) === 'granted');
  await page.click('#where');
  check('Standort fragt ebenfalls', await waitFor(async () => (await ui.isVisible('#perm-pop')) && (await ui.textContent('#perm-title')).includes('Standort')));
  await ui.click('#perm-block');
  check('Blockieren lehnt ab', await waitFor(async () => (await page.textContent('#out')) === 'geo:1'), await page.textContent('#out'));
  check('Blockierung gespeichert', stored()[origin]?.location === 'block');
  await page.click('#where');
  await sleep(700);
  check('Blockierte Seite fragt nicht erneut', !(await ui.isVisible('#perm-pop')) && (await page.textContent('#out')) === 'geo:1');
  await ui.click('#shields');
  const list = await waitFor(async () => { const t = await ui.textContent('#shields-perm-list'); return t.includes('Mitteilungen') ? t : null; });
  check('Schild-Menue listet die Berechtigungen der Seite', list?.includes('Mitteilungen: erlaubt') && list.includes('Standort: blockiert'), list);
  await ui.click('#shields-perm-reset');
  check('Zuruecksetzen loescht die Entscheidungen', await waitFor(() => !stored()[origin]));
  await ui.keyboard.press('Escape');
  await page.reload();
  await page.waitForLoadState('load');
  check('Nach dem Zuruecksetzen wieder "default"', (await page.evaluate(() => Notification.permission)) === 'default');
  await page.click('#notify');
  await waitFor(() => ui.isVisible('#perm-pop'));
  await ui.focus('#perm-allow');
  await ui.keyboard.press('Escape');
  check('Esc lehnt einmalig ab, ohne zu speichern', await waitFor(async () => (await page.textContent('#out')) === 'notify:default' || (await page.textContent('#out')) === 'notify:denied') && !stored()[origin], await page.textContent('#out'));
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
