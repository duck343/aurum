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
const work = mkdtempSync(join(tmpdir(), 'aurum-dense-'));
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

const names = ['Wetter', 'Rezepte', 'Nachrichten', 'Fahrplan'];
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1)) || 'Seite';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><body><h1>${name}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark';
    BaseWindow.getAllWindows()[0].setContentSize(1280, 800);
  });
  await sleep(500);
  return { app, ui };
};
const sizes = (ui) => ui.evaluate(() => {
  const height = (selector) => {
    const node = document.querySelector(selector);
    return node ? Math.round(node.getBoundingClientRect().height) : null;
  };
  const rows = Array.from(document.querySelectorAll('.tabs .tab')).map((node) => node.getBoundingClientRect());
  return {
    dense: document.body.classList.contains('is-dense'),
    tab: height('.tabs .tab'),
    newTab: height('.new-tab'),
    newPrivate: height('.new-private'),
    pin: height('.pin'),
    head: height('.side-head'),
    step: rows.length > 1 ? Math.round(rows[1].top - rows[0].top) : null,
    icon: height('.tabs .tab .icon'),
    overflow: Array.from(document.querySelectorAll('.tabs .tab .tab-title')).some((node) => node.scrollHeight > node.clientHeight + 1),
  };
});
const shot = async (app, name) => {
  await sleep(400);
  let data = null;
  for (let attempt = 0; attempt < 5 && !data; attempt += 1) {
    data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
      const win = BaseWindow.getAllWindows()[0];
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
      const own = sources.find((s) => s.id === win.getMediaSourceId());
      return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
    }).catch(() => null);
    if (!data) await sleep(600);
  }
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const openSettings = async (app) => {
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await page.waitForSelector('#dense', { state: 'attached' });
  return page;
};

let { app, ui } = await launch();
try {
  for (const name of names) {
    await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `http://127.0.0.1:${port}/${encodeURIComponent(name)}`);
    await waitFor(() => app.evaluate((_e, title) => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === title, name));
  }
  await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    w.togglePin(w.tabList()[1]);
  });
  await waitFor(async () => (await sizes(ui)).pin !== null);
  const normal = await sizes(ui);
  check('Standard ist die normale Tableiste', !normal.dense && normal.tab === 36 && normal.newTab === 36 && normal.pin === 38 && normal.step === 38, JSON.stringify(normal));

  const settings = await openSettings(app);
  check('Schalter steht auf aus', (await settings.getAttribute('#dense', 'aria-checked')) === 'false');
  await reveal(settings, 'dense');
  await settings.click('#dense');
  const dense = await waitFor(async () => {
    const now = await sizes(ui);
    return now.dense ? now : null;
  });
  check('Einschalten wirkt sofort ohne Neustart', !!dense, JSON.stringify(await sizes(ui)));
  check('Tabs sind 30 hoch und ruecken auf 31 zusammen', dense && dense.tab === 30 && dense.step === 31, JSON.stringify(dense));
  check('Neuer Tab, privater Tab und angeheftete Tabs schrumpfen mit', dense && dense.newTab === 30 && dense.newPrivate === 30 && dense.pin === 32, JSON.stringify(dense));
  check('Kopfzeile bleibt auf Hoehe der Adressleiste', dense && dense.head === normal.head, JSON.stringify(dense));
  check('Symbole bleiben gleich gross, Titel werden nicht abgeschnitten', dense && dense.icon === normal.icon && !dense.overflow, JSON.stringify(dense));
  check('Schalter zeigt an', (await settings.getAttribute('#dense', 'aria-checked')) === 'true');
  check('Einstellung wird gespeichert', await waitFor(() => saved().dense === true, 4000));
  await shot(app, 'tableiste-kompakt.png');

  await ui.evaluate(() => window.aurum.setCollapsed(true));
  await waitFor(() => ui.evaluate(() => document.body.classList.contains('is-collapsed')));
  await sleep(400);
  const narrow = await sizes(ui);
  check('Eingeklappte Seitenleiste bleibt kompakt', narrow.dense && narrow.tab === 30, JSON.stringify(narrow));
  await ui.evaluate(() => window.aurum.setCollapsed(false));
  await sleep(400);
  await app.close();
  await sleep(600);

  ({ app, ui } = await launch());
  const again = await waitFor(async () => {
    const now = await sizes(ui);
    return now.dense && now.tab ? now : null;
  }, 10000);
  check('Nach dem Neustart weiter kompakt', again && again.tab === 30, JSON.stringify(await sizes(ui)));
  const settingsAgain = await openSettings(app);
  await settingsAgain.evaluate(() => document.getElementById('dense').click());
  const back = await waitFor(async () => {
    const now = await sizes(ui);
    return !now.dense ? now : null;
  });
  check('Ausschalten stellt die normale Hoehe wieder her', back && back.tab === 36 && back.newTab === 36, JSON.stringify(back));
  check('Ausschalten wird gespeichert', await waitFor(() => saved().dense === false, 4000));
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
