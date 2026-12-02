import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-legacy-'));
const profile = join(work, 'p');
const OLD = 'bo' + 'lt';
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

const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Altbestand</title><h1>Altbestand</h1>'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/alt`;

const launch = () => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const findUi = (app) => waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
const tabUrls = (app) => app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((w) => w.tabList().map((t) => t.url)));

let app = await launch();
try {
  let ui = await findUi(app);
  await ui.waitForSelector('#address');
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  check('Seite geladen', await waitFor(async () => (await tabUrls(app)).includes(site)));
  await sleep(600);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  check('Einstellungen offen', await waitFor(async () => (await tabUrls(app)).some((u) => u.startsWith('app://aurum/pages/settings.html'))));
  await sleep(2200);
  await app.close();
  await sleep(700);

  for (const suffix of ['-wal', '-shm', '']) {
    if (existsSync(join(profile, `aurum.db${suffix}`))) renameSync(join(profile, `aurum.db${suffix}`), join(profile, `${OLD}.db${suffix}`));
  }
  const sessionFile = join(profile, 'session.json');
  const session = readFileSync(sessionFile, 'utf8');
  check('Sitzung enthaelt interne Adresse', session.includes('app://aurum/'));
  writeFileSync(sessionFile, session.replaceAll('app://aurum/', `app://${OLD}/`));
  writeFileSync(join(work, `datei.bin.${OLD}-teil`), 'teil');
  writeFileSync(join(profile, 'downloads.json'), JSON.stringify({ items: [{ file: join(work, 'datei.bin'), name: 'datei.bin', url: `${site}/datei.bin`, phase: 'interrupted', time: Date.now() }] }));
  check('Alte Datenbank liegt bereit', existsSync(join(profile, `${OLD}.db`)) && !existsSync(join(profile, 'aurum.db')));

  app = await launch();
  ui = await findUi(app);
  await ui.waitForSelector('#address');
  check('Datenbank uebernommen', await waitFor(() => existsSync(join(profile, 'aurum.db')) && !existsSync(join(profile, `${OLD}.db`))));
  const urls = await waitFor(async () => {
    const list = await tabUrls(app);
    return list.length >= 2 ? list : null;
  });
  check('Tabs der alten Sitzung sind wieder da', urls && urls.includes(site), JSON.stringify(urls));
  check('Keine alte interne Adresse mehr', urls && urls.every((u) => !u.startsWith(`app://${OLD}/`)) && urls.some((u) => u.startsWith('app://aurum/pages/settings.html')), JSON.stringify(urls));
  await ui.fill('#address', 'Altbestand');
  check('Verlauf aus der alten Datenbank schlaegt vor', await waitFor(() => ui.evaluate((url) => [...document.querySelectorAll('.suggest *')].some((n) => (n.textContent ?? '').includes(url.replace('http://', ''))), site), 5000));
  await ui.keyboard.press('Escape');
  check('Teil-Datei umbenannt', existsSync(join(work, 'datei.bin.aurum-teil')) || !existsSync(join(work, `datei.bin.${OLD}-teil`)));
  const landed = await app.evaluate(async (_e, old) => {
    const tab = globalThis.aurumDebug.hub.windows[0].currentTab();
    const wc = tab.view.webContents;
    await wc.loadURL(`app://${old}/pages/settings.html`).catch(() => {});
    return wc.getURL();
  }, OLD);
  check('Alte interne Adresse leitet um', landed.startsWith('app://aurum/pages/settings.html'), landed);
  const title = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().view.webContents.getTitle());
  check('Umgeleitete Seite laedt', /Einstellungen|Settings/.test(title), title);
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
