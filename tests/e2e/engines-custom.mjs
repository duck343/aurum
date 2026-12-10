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
const work = mkdtempSync(join(tmpdir(), 'aurum-engines-'));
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

const queries = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/suche') queries.push(url.searchParams.get('q'));
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Treffer ${url.searchParams.get('q') ?? ''}</title><h1>Treffer</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(400);
  return { app, ui };
};
const type = async (ui, text) => {
  await ui.click('#address');
  await ui.fill('#address', text);
  await ui.press('#address', 'Enter');
};
const openSettings = async (app) => {
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#suche'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#engine-add', { state: 'attached' });
  return settings;
};
const submit = async (settings, fields) => {
  for (const [name, value] of Object.entries(fields)) await settings.fill(`#engine-form input[name="${name}"]`, value);
  await reveal(settings, 'engine-form');
  await settings.click('#engine-form button[type="submit"]');
};

let { app, ui } = await launch();
try {
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 900));
  let settings = await openSettings(app);
  const builtIn = await settings.locator('#suche .engine').count();
  check('Eingebaute Suchmaschinen sind gelistet', builtIn >= 8);
  await reveal(settings, 'engine-add');
  await settings.click('#engine-add');
  check('Formular oeffnet sich', await settings.isVisible('#engine-form'));
  await submit(settings, { name: 'Ohne Platzhalter', url: `${base}/suche?q=`, keyword: 'ohne' });
  check('Adresse ohne %s wird abgelehnt', await waitFor(async () => (await settings.textContent('#engine-form .form-error')).length > 10));
  await submit(settings, { name: 'Skript', url: 'javascript:alert(%s)', keyword: 'js' });
  await sleep(250);
  check('Andere Schemas als http und https werden abgelehnt', (await settings.locator('#suche .engine').count()) === builtIn);
  await submit(settings, { name: 'Doppelt', url: `${base}/suche?q=%s`, keyword: 'g' });
  await sleep(250);
  check('Vergebenes Kuerzel wird abgelehnt', (await settings.locator('#suche .engine').count()) === builtIn);
  await submit(settings, { name: 'Lokale Suche', url: `${base}/suche?q=%s`, keyword: '@Lok' });
  check('Eigene Suchmaschine erscheint in der Liste', await waitFor(async () => (await settings.locator('#suche .engine').count()) === builtIn + 1 && (await settings.textContent('#suche [data-id="custom-lok"]')).includes('@lok')));
  check('Formular schliesst und ist geleert', !(await settings.isVisible('#engine-form')));
  check('Eintrag steht in den Einstellungen', await waitFor(() => saved().engines?.[0]?.keyword === 'lok' && saved().engines[0].name === 'Lokale Suche', 4000), JSON.stringify(saved().engines));
  await reveal(settings, 'engine-add');
  await sleep(450);
  const image = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1800 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (image) writeFileSync(join(outDir, 'suchmaschine-eigene.png'), Buffer.from(image, 'base64'));

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/start`);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title.startsWith('Treffer')));
  await type(ui, '@lok enten im winter');
  check('Kuerzel in der Adressleiste nutzt die eigene Suchmaschine', await waitFor(() => queries.includes('enten im winter')), JSON.stringify(queries));

  await settings.evaluate(() => document.querySelector('#suche [data-id="custom-lok"]').click());
  check('Eigene Suchmaschine laesst sich als Standard waehlen', await waitFor(() => saved().engine === 'custom-lok', 4000), saved().engine);
  await type(ui, 'blaue ente');
  check('Normale Eingabe sucht mit dem eigenen Standard', await waitFor(() => queries.includes('blaue ente')), JSON.stringify(queries));

  await app.close();
  await sleep(600);
  ({ app, ui } = await launch());
  await type(ui, 'nach neustart');
  check('Nach dem Neustart bleibt sie Standard', await waitFor(() => queries.includes('nach neustart')), JSON.stringify(queries));

  settings = await openSettings(app);
  check('Nach dem Neustart weiter in der Liste und gewaehlt', await waitFor(async () => (await settings.getAttribute('#suche [data-id="custom-lok"]', 'aria-checked')) === 'true'));
  await settings.evaluate(() => document.querySelector('#suche .engine-own [data-action="remove"]').click());
  check('Entfernen nimmt sie aus der Liste', await waitFor(async () => (await settings.locator('#suche [data-id="custom-lok"]').count()) === 0));
  check('Standard faellt auf Brave Search zurueck', await waitFor(() => saved().engine === 'brave' && saved().engines.length === 0, 4000), JSON.stringify(saved()));
  check('Brave Search ist wieder markiert', (await settings.getAttribute('#suche [data-id="brave"]', 'aria-checked')) === 'true');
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
