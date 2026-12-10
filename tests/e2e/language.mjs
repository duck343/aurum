import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-lang-'));
const profile = join(work, 'p');
mkdirSync(outDir, { recursive: true });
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
    await sleep(80);
  }
  return null;
}

await build({ entryPoints: [join(root, 'src/main/translate.ts')], outfile: join(work, 'translate.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'warning' });
const tr = await import(pathToFileURL(join(work, 'translate.mjs')).href);
check('Uebersetzer-Adresse fuer eine Seite', tr.translateUrl('https://www.lemonde.fr/a?b=1', 'de') === 'https://translate.google.com/translate?sl=auto&tl=de&hl=de&u=https%3A%2F%2Fwww.lemonde.fr%2Fa%3Fb%3D1');
check('Zurueck zum Original aus dem Uebersetzer-Proxy', tr.untranslate('https://www-lemonde-fr.translate.goog/a?b=1&_x_tr_sl=auto&_x_tr_tl=de&_x_tr_hl=de#x') === 'https://www.lemonde.fr/a?b=1#x');
check('Bindestriche im Hostnamen bleiben erhalten', tr.untranslate('https://my--site-example-com.translate.goog/') === 'https://my-site.example.com/');
check('Normale Seite ist kein Proxy', tr.untranslate('https://example.com/') === null && !tr.isTranslated('https://example.com/'));

const server = createServer((req, res) => {
  const lang = req.url.slice(1) || 'fr';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="${lang}"><title>Seite ${lang}</title><p>Bonjour le monde ${lang}</p></html>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const launch = (extra = []) => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', ...extra], cwd: root, colorScheme: null });
const uiOf = async (app) => {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  return ui;
};

let app = await launch(['--aurum-lang=en']);
try {
  let ui = await uiOf(app);
  check('Englisch: Adressleiste', (await ui.getAttribute('#address', 'placeholder')) === 'Search or enter address');
  check('Englisch: Neuer-Tab-Knopf mit Ctrl+T', (await ui.textContent('#new-tab')).includes('New tab') && (await ui.textContent('#new-tab')).includes('Ctrl+T'), await ui.textContent('#new-tab'));
  check('Englisch: Start-Tab heisst Start page', await waitFor(async () => (await ui.textContent('#tabs .tab'))?.includes('Start page')));
  check('Englisch: html lang', (await ui.getAttribute('html', 'lang')) === 'en');
  const menu = await ui.$$eval('#app-menu [role="menuitem"]', (nodes) => nodes.map((n) => n.textContent.trim()));
  check('Englisch: Menue', menu.includes('New windowCtrl+N') && menu.includes('Reader viewF9') && menu.includes('Settings'), JSON.stringify(menu));
  const start = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/start.html')));
  check('Englisch: Startseite', (await start.getAttribute('#start-input', 'placeholder')) === 'Search the web');
  check('Startseite ohne Hinweis zu Strg+L', !(await start.$('#start-hint')) && !(await start.textContent('body')).includes('Strg+L') && !(await start.textContent('body')).includes('Ctrl+L'));
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settings.waitForSelector('#lang-system', { state: 'attached' });
  check('Englisch: Einstellungen', (await settings.textContent('body')).includes('General') && (await settings.textContent('body')).includes('Language'));
  check('Neustart-Hinweis anfangs verborgen', await settings.isHidden('#lang-restart'));
  await reveal(settings, 'lang-de');
  await settings.click('#lang-de');
  check('Sprachwechsel zeigt Neustart-Hinweis', await waitFor(() => settings.isVisible('#lang-restart')));
  check('Sprache wird gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).language === 'de'));
  for (const theme of ['dark']) {
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
    await sleep(250);
    const png = await app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('app://aurum/pages/settings.html')).capturePage()).toPNG().toString('base64'));
    writeFileSync(join(outDir, `settings-language-${theme}.png`), Buffer.from(png, 'base64'));
  }
  await app.close();

  app = await launch();
  ui = await uiOf(app);
  check('Nach Neustart Deutsch: Adressleiste', (await ui.getAttribute('#address', 'placeholder')) === 'Suchen oder Adresse eingeben');
  check('Nach Neustart Deutsch: Neuer Tab mit Strg+T', (await ui.textContent('#new-tab')).includes('Neuer Tab') && (await ui.textContent('#new-tab')).includes('Strg+T'));

  await ui.click('#address');
  await ui.fill('#address', `${base}/de`);
  await ui.press('#address', 'Enter');
  await waitFor(() => app.windows().find((p) => p.url() === `${base}/de`));
  await sleep(600);
  check('Deutsche Seite: kein Uebersetzen-Knopf', await ui.isHidden('#translate'));
  await ui.click('#address');
  await ui.fill('#address', `${base}/fr`);
  await ui.press('#address', 'Enter');
  check('Franzoesische Seite: Uebersetzen-Knopf erscheint', await waitFor(async () => !(await ui.isHidden('#translate'))));
  const label = await ui.getAttribute('#translate', 'aria-label');
  check('Knopf nennt die Sprache', label?.includes('Französisch'), label);
  check('Tooltip nennt Google', (await ui.getAttribute('#translate', 'title'))?.includes('Google'));
  await ui.click('#translate');
  const went = await waitFor(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()).find((u) => u.startsWith('https://translate.google.com/translate') || u.includes('.translate.goog')) ?? null), 10000);
  check('Klick laedt die Seite ueber Google Uebersetzer', !!went, String(went));

  const grouped = await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tabs = w.tabList();
    const id = w.newGroup(tabs[0], true);
    w.groupAction('rename', id, 'Arbeit');
    return id;
  });
  await ui.evaluate(() => window.aurum.newTab());
  await sleep(300);
  await ui.click('#tabs .group');
  check('Zugeklappte Gruppe zeigt Namen und Anzahl', await waitFor(async () => (await ui.isVisible('#tabs .group .group-name')) && (await ui.textContent('#tabs .group .group-name')) === 'Arbeit' && (await ui.textContent('#tabs .group .group-count')) === '1'));
  void grouped;
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
void existsSync;
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
