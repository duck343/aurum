import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-engines-'));
const theme = process.argv.find((a) => a.startsWith('--theme='))?.slice(8) ?? 'dark';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 200) : ''}`);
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
async function capture(app, name) {
  await sleep(400);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
}
const launch = () => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP * ~NOTFOUND'], cwd: root, colorScheme: null });
const tabUrl = (app) => app.evaluate(({ BaseWindow }) => {
  const views = BaseWindow.getAllWindows()[0].contentView.children;
  return views.map((v) => v.webContents.getURL()).find((u) => !u.startsWith('app://aurum/index')) ?? '';
}).then((u) => (u.startsWith('app://aurum/pages/error.html') ? new URL(u).searchParams.get('url') ?? u : u));
let app = await launch();
try {
  if (theme !== 'system') await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
  let ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  await go('aurum test');
  check('Standard ist Brave Search', await waitFor(async () => (await tabUrl(app)).startsWith('https://search.brave.com/search?q=aurum%20test')), await tabUrl(app));
  await ui.click('#address');
  await ui.fill('#address', '@ddg katzen');
  check('Kuerzelvorschlag nennt Suchbegriff und DuckDuckGo', await waitFor(async () =>
    (await ui.textContent('.suggest-row:first-child')).includes('katzen mit DuckDuckGo suchen')));
  await ui.press('#address', 'Enter');
  check('@ddg sucht einmalig mit DuckDuckGo', await waitFor(async () => (await tabUrl(app)).startsWith('https://duckduckgo.com/?q=katzen')), await tabUrl(app));
  await go('@sp datenschutz');
  check('@sp sucht einmalig mit Startpage', await waitFor(async () => (await tabUrl(app)).startsWith('https://www.startpage.com/sp/search?query=datenschutz')), await tabUrl(app));
  await go('@claude test');
  check('KI-Kuerzel gibt es nicht mehr', await waitFor(async () => (await tabUrl(app)).startsWith('https://search.brave.com/search?q=%40claude')), await tabUrl(app));
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 8000);
  check('Einstellungen oeffnen als eigener Tab', !!settings && await waitFor(async () => (await ui.textContent('.tab.is-active .tab-title')) === 'Einstellungen'));
  check('Adressleiste benennt Aurum-Einstellungen', await waitFor(async () =>
    (await ui.textContent('#address-host')) === 'Aurum-Einstellungen'));
  check('Einstellungen zeigen Suchmaschinen', await waitFor(async () => {
    const shown = await settings.textContent('#content');
    return shown.includes('DuckDuckGo') && !shown.includes('Perplexity') && shown.includes('MCP');
  }));
  await capture(app, `einstellungen-${theme}`);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(790, 700));
  await settings.locator('.nav-category').selectOption('werkzeuge');
  await waitFor(() => settings.evaluate(() => window.scrollY > 0));
  check('Kategorienmenue bleibt nach Sprung sichtbar', await settings.evaluate(() => {
    const menu = document.querySelector('.nav-category');
    const section = document.querySelector('#werkzeuge');
    return menu.getBoundingClientRect().top >= 0 && menu.value === 'werkzeuge'
      && section.getBoundingClientRect().top >= menu.getBoundingClientRect().bottom;
  }));
  await capture(app, `einstellungen-schmal-${theme}`);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(1280, 800));
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  await sleep(500);
  check('Zweiter Klick oeffnet keinen zweiten Tab', app.windows().filter((p) => p.url().startsWith('app://aurum/pages/settings.html')).length === 1);
  await reveal(settings, 'suche');
  await settings.click('.engine[data-id="duckduckgo"]');
  check('Auswahl markiert DuckDuckGo', await waitFor(() => settings.$eval('.engine[aria-checked="true"] .row-title', (n) => n.textContent === 'DuckDuckGo')));
  const other = theme === 'light' ? 'dark' : 'light';
  await reveal(settings, 'aussehen');
  await settings.click(`#theme-${other}`);
  check('Design laesst sich umschalten', await waitFor(() => app.evaluate(({ nativeTheme }, want) => nativeTheme.themeSource === want, other)));
  await reveal(settings, 'aussehen');
  await settings.click(`#theme-${theme}`);
  await waitFor(() => app.evaluate(({ nativeTheme }, want) => nativeTheme.themeSource === want, theme));
  await reveal(settings, 'passwoerter');
  await capture(app, `einstellungen-unten-${theme}`);
  await ui.click('#address');
  await ui.fill('#address', 'wetter wien');
  check('Vorschlag nennt neue Suchmaschine', await waitFor(async () => (await ui.textContent('#suggest')).includes('DuckDuckGo suchen')), await ui.textContent('#suggest').catch(() => ''));
  check('Schnellwahl zeigt andere Websuchen', await waitFor(async () => (await ui.textContent('#suggest .suggest-chips')).includes('Startpage')));
  await capture(app, `suchwahl-${theme}`);
  await ui.click('.chip-engine:has-text("Startpage")');
  check('Schnellwahl sucht mit Startpage', await waitFor(async () => (await tabUrl(app)).startsWith('https://www.startpage.com/sp/search?query=wetter%20wien')), await tabUrl(app));
  await go('neue standardsuche');
  check('Neue Standardsuche wird benutzt', await waitFor(async () => (await tabUrl(app)).startsWith('https://duckduckgo.com/?q=neue')), await tabUrl(app));
  await sleep(1800);
  await app.close();
  app = await launch();
  ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#address'); await ui.fill('#address', 'nach neustart'); await ui.press('#address', 'Enter');
  check('Auswahl ueberlebt Neustart', await waitFor(async () => (await tabUrl(app)).startsWith('https://duckduckgo.com/?q=nach')), await tabUrl(app));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const bad = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - bad}/${checks.length} bestanden`);
process.exit(bad ? 1 : 0);
