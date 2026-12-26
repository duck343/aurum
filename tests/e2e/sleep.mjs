import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-sleep-'));
const profile = join(work, 'p');
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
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
  res.end(`<!doctype html><title>Seite ${req.url}</title><body style="height:6000px"><h1>${req.url}</h1></body>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;
const liveUrls = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map((w) => w.getURL()));

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-sleep-after=1500'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(600);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  await go(`${site}/eins`);
  await waitFor(() => app.windows().find((p) => p.url() === `${site}/eins`));
  await go(`${site}/zwei`);
  const zwei = await waitFor(() => app.windows().find((p) => p.url() === `${site}/zwei`));
  await zwei.waitForLoadState('load');
  await zwei.evaluate(() => scrollTo(0, 2400));
  await sleep(300);
  await ui.click('#new-tab');
  await sleep(200);
  await go(`${site}/drei`);
  await waitFor(() => app.windows().find((p) => p.url() === `${site}/drei`));
  await sleep(3500);
  check('Standard ist an: inaktiver Tab schlaeft', !(await liveUrls()).includes(`${site}/zwei`), JSON.stringify(await liveUrls()));
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settingsOn = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settingsOn.waitForSelector('#sleep', { state: 'attached' });
  check('Schalter zeigt an', (await settingsOn.getAttribute('#sleep', 'aria-checked')) === 'true');
  await reveal(settingsOn, 'sleep');
  await settingsOn.click('#sleep');
  await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).tabSleep === false, 4000);
  await settingsOn.click('#sleep');
  check('Einschalten speichert tabSleep', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).tabSleep === true, 4000));
  await reveal(settingsOn, 'sleep-5');
  await settingsOn.click('#sleep-5');
  check('Zeitauswahl speichert 5 Minuten', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).sleepMinutes === 5, 4000));
  await ui.click('#tabs .tab:nth-child(2)');
  check('Inaktiver Tab schlaeft nach der Wartezeit (Prozess freigegeben)', await waitFor(async () => !(await liveUrls()).includes(`${site}/zwei`), 8000), JSON.stringify(await liveUrls()));
  await sleep(3500);
  check('Aktiver Tab bleibt wach', (await liveUrls()).includes(`${site}/drei`), JSON.stringify(await liveUrls()));
  const titles = await ui.$$eval('#tabs .tab', (nodes) => nodes.map((n) => n.textContent));
  check('Schlafender Tab bleibt in der Leiste mit Titel', titles.length === 3 && titles.some((t) => t.includes('/zwei')), JSON.stringify(titles));
  await ui.click('#tabs .tab:nth-child(1)');
  const woke = await waitFor(() => app.windows().find((p) => p.url() === `${site}/zwei`), 8000);
  check('Anklicken weckt den Tab mit derselben Adresse', !!woke);
  if (woke) {
    await woke.waitForLoadState('load');
    const y = await waitFor(() => woke.evaluate(() => (scrollY > 2000 ? scrollY : 0)), 3000);
    check('Scrollposition bleibt erhalten', y > 2000, String(y));
    check('Zurueck-Verlauf bleibt erhalten', await ui.isEnabled('#back'));
    await ui.click('#back');
    check('Zurueck fuehrt zur vorherigen Seite', await waitFor(() => app.windows().find((p) => p.url() === `${site}/eins`), 6000));
  }
  const saved = JSON.parse(readFileSync(join(profile, 'session.json'), 'utf8'));
  check('Sitzung speichert auch schlafende Tabs', JSON.stringify(saved).includes('/drei'), JSON.stringify(saved).slice(0, 300));

  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settings.waitForSelector('#sleep', { state: 'attached' });
  await reveal(settings, 'sleep');
  await settings.click('#sleep');
  check('Schalter speichert "aus"', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).tabSleep === false, 4000));
  await ui.click('#tabs .tab:nth-child(2)');
  await sleep(4500);
  check('Ausgeschaltet: inaktive Tabs bleiben wach', (await liveUrls()).some((u) => u.startsWith(`${site}/eins`)), JSON.stringify(await liveUrls()));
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
