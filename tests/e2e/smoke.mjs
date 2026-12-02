import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-smoke-'));
const profile = join(work, 'profile');
const downloadDir = join(work, 'downloads');
const theme = process.argv.find((a) => a.startsWith('--theme='))?.slice(8) ?? 'system';
mkdirSync(outDir, { recursive: true });
mkdirSync(downloadDir, { recursive: true });

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 200) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 160) : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeout = 12000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      last = undefined;
    }
    await sleep(100);
  }
  return last;
}

async function findPage(app, test, timeout = 15000) {
  return waitFor(() => app.windows().find((page) => {
    try {
      return test(page.url());
    } catch {
      return false;
    }
  }), timeout);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/datei.txt') {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="aurum-test.txt"' }).end('Aurum Testdatei');
    return;
  }
  const title = url.pathname.startsWith('/seite/') ? `Seite ${url.pathname.slice(7)}` : 'Lokale Testseite';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${title}</title><h1>${title}</h1><p>Blitz Blitz Blitz</p><a id="dl" href="/datei.txt">Datei</a> <a id="neu" href="/seite/popup" target="_blank">Neu</a>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const local = `http://127.0.0.1:${server.address().port}`;

function launch() {
  return electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
}

async function prepare(app) {
  if (theme !== 'system') await app.evaluate(({ nativeTheme }, source) => { nativeTheme.themeSource = source; }, theme);
  await app.evaluate(({ app: electronApp }, dir) => electronApp.setPath('downloads', dir), downloadDir);
  const ui = await findPage(app, (url) => url === 'app://aurum/index.html');
  await ui.waitForSelector('#address');
  return ui;
}

async function capture(app, ui, name) {
  await sleep(350);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const id = win.getMediaSourceId();
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === id);
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  const file = join(outDir, `${name}.png`);
  if (data) writeFileSync(file, Buffer.from(data, 'base64'));
  else await ui.screenshot({ path: file, timeout: 4000 }).catch(() => console.log(`     keine Aufnahme fuer ${name}`));
  return !!data;
}

const layers = (app) => app.evaluate(({ BaseWindow }) => {
  const win = BaseWindow.getAllWindows()[0];
  return win.contentView.children.map((view) => ({ url: view.webContents ? view.webContents.getURL() : '', bounds: view.getBounds() }));
});
const tabTitles = (ui) => ui.$$eval('#tabs .tab .tab-title', (nodes) => nodes.map((node) => node.textContent));
const tabCount = (ui) => ui.$$eval('#tabs .tab, #pins .pin', (nodes) => nodes.length);
const activeTitle = (ui) => ui.$eval('#tabs .tab.is-active .tab-title', (node) => node.textContent).catch(() => null);

function key(app, keyCode, modifiers = []) {
  return app.evaluate(({ BaseWindow }, input) => {
    const views = BaseWindow.getAllWindows()[0].contentView.children;
    const target = views[views.length - 1].webContents;
    target.sendInputEvent({ type: 'keyDown', keyCode: input.keyCode, modifiers: input.modifiers });
    target.sendInputEvent({ type: 'keyUp', keyCode: input.keyCode, modifiers: input.modifiers });
  }, { keyCode, modifiers });
}

async function go(ui, text) {
  await ui.click('#address');
  await ui.fill('#address', text);
  await ui.press('#address', 'Enter');
}

let app = await launch();
let failed = false;
try {
  let ui = await prepare(app);
  const start = await findPage(app, (url) => url.startsWith('app://aurum/pages/start.html'));

  check('Startseite geladen', start && (await start.title()) === 'Startseite');
  check('Startsuche beim Start fokussiert', await waitFor(() => start.evaluate(() => document.activeElement?.id === 'start-input'), 3000));
  check('Ein Tab in der Seitenleiste', (await tabCount(ui)) === 1 && (await activeTitle(ui)) === 'Startseite', await tabTitles(ui));
  check('Zurueck anfangs deaktiviert', await ui.isDisabled('#back'));
  const composite = await capture(app, ui, `start-${theme}`);
  check('Fensteraufnahme mit Seite moeglich', composite);

  await go(ui, 'example.com');
  const example = await findPage(app, (url) => url === 'https://example.com/');
  check('example.com wird zu https', !!example);
  check('Seitentitel im Tab', await waitFor(async () => (await activeTitle(ui)) === 'Example Domain'), await activeTitle(ui));
  check('Seitenname hervorgehoben', (await ui.textContent('#address-host')) === 'example.com', await ui.textContent('#address-host'));
  check('Schloss sichtbar', await ui.isVisible('#security-icon'));
  check('Zurueck aktiv', await waitFor(async () => !(await ui.isDisabled('#back')), 4000));
  await capture(app, ui, `example-${theme}`);

  check('Seite hat keine Browser-API', await example.evaluate(() => typeof window.aurum === 'undefined' && typeof window.require === 'undefined'));
  check('Seite kann app:// nicht lesen', await example.evaluate(() => fetch('app://aurum/index.html').then(() => false, () => true)));
  await example.evaluate(() => { location.href = 'app://aurum/pages/start.html'; }).catch(() => {});
  await sleep(500);
  check('Seite kann nicht auf interne Seiten springen', example.url() === 'https://example.com/', example.url());
  const csp = await ui.evaluate(async () => {
    const violations = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
    const inline = document.createElement('script');
    inline.textContent = 'window.__inlineRan = true';
    document.head.appendChild(inline);
    inline.remove();
    new Image().src = 'http://example.com/x.png';
    await new Promise((r) => setTimeout(r, 300));
    return { inlineRan: !!window.__inlineRan, violations };
  });
  check('Oberflaeche blockt Inline-Skripte per CSP', !csp.inlineRan && csp.violations.includes('script-src-elem'), csp.violations.join(','));
  check('Oberflaeche ohne Node', await ui.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined'));

  await ui.click('#new-tab');
  check('Neuer Tab ueber Schaltflaeche', await waitFor(async () => (await tabCount(ui)) === 2 && (await activeTitle(ui)) === 'Startseite'), await tabTitles(ui));
  await go(ui, `${local}/`);
  const localPage = await findPage(app, (url) => url === `${local}/`);
  check('Zweiter Tab laedt lokale Seite', !!localPage && (await waitFor(async () => (await activeTitle(ui)) === 'Lokale Testseite')));
  check('"Nicht sicher" bei http', await waitFor(async () => (await ui.textContent('#security-label')) === 'Nicht sicher', 5000));

  await ui.click('#tabs .tab:first-child');
  check('Tabwechsel per Klick', await waitFor(async () => (await ui.inputValue('#address')) === 'https://example.com/'), await ui.inputValue('#address'));
  const stack = await layers(app);
  check('Aktive Seite liegt ueber der Oberflaeche', stack.at(-1)?.url === 'https://example.com/', stack.map((layer) => layer.url).join(' | '));
  const pageBounds = stack.at(-1)?.bounds;
  check('Seite sitzt neben der Seitenleiste', pageBounds?.x === 248 && pageBounds.y === 45, JSON.stringify(pageBounds));
  check('Seite schliesst am rechten Fensterrand ab', pageBounds?.x + pageBounds?.width === stack[0]?.bounds.width);

  await key(app, 'T', ['control']);
  const viaKey = await waitFor(async () => (await tabCount(ui)) === 3, 4000);
  check('Strg+T oeffnet Tab', viaKey, await tabCount(ui));
  if (viaKey) {
    await key(app, 'W', ['control']);
    check('Strg+W schliesst Tab', await waitFor(async () => (await tabCount(ui)) === 2, 4000), await tabCount(ui));
  }

  await ui.click('#tabs .tab:nth-child(2)');
  await waitFor(async () => (await activeTitle(ui)) === 'Lokale Testseite');
  await localPage.click('#neu');
  check('Link mit neuem Fenster oeffnet neuen Tab', await waitFor(async () => (await tabTitles(ui)).includes('Seite popup'), 6000), await tabTitles(ui));
  await ui.hover('#tabs .tab.is-active');
  await ui.click('#tabs .tab.is-active .tab-close');
  check('Schliessen-Knopf entfernt Tab', await waitFor(async () => !(await tabTitles(ui)).includes('Seite popup'), 4000), await tabTitles(ui));
  await key(app, 'T', ['control', 'shift']);
  check('Strg+Umschalt+T holt Tab zurueck', await waitFor(async () => (await tabTitles(ui)).includes('Seite popup'), 6000), await tabTitles(ui));
  await key(app, 'W', ['control']);
  check('Strg+W schliesst den zurueckgeholten Tab', await waitFor(async () => !(await tabTitles(ui)).includes('Seite popup'), 4000), await tabTitles(ui));

  await ui.click('#tabs .tab:first-child');
  await waitFor(async () => (await activeTitle(ui)) === 'Example Domain');
  await ui.click('#address');
  await sleep(200);
  await ui.fill('#address', 'exam');
  const suggested = await waitFor(async () => (await ui.isVisible('#suggest')) && (await ui.textContent('#suggest')).includes('example.com'), 5000);
  check('Vorschlag aus dem Verlauf', suggested, await ui.textContent('#suggest').catch(() => ''));
  check('Adresse wird automatisch vervollstaendigt', await waitFor(() => ui.evaluate(() => { const i = document.getElementById('address'); return i.value === 'example.com' && i.selectionStart === 4 && i.selectionEnd === 11; }), 3000), await ui.inputValue('#address'));
  const overlay = await layers(app);
  check('Vorschlaege liegen ueber der Seite', overlay.at(-1)?.url === 'app://aurum/index.html', overlay.map((layer) => layer.url).join(' | '));
  await capture(app, ui, `vorschlaege-${theme}`);
  await ui.press('#address', 'Escape');
  await ui.press('#address', 'Escape');
  await ui.press('#address', 'Escape');
  const restored = await waitFor(async () => (await layers(app)).at(-1)?.url === 'https://example.com/', 3000);
  check('Nach Schliessen liegt die Seite wieder oben', restored);

  await ui.click('#bookmark');
  check('Lesezeichen-Stern gesetzt', await waitFor(() => ui.evaluate(() => document.getElementById('bookmark').classList.contains('is-on')), 3000));
  check('Menueeintraege sind anfangs verborgen', !(await ui.isVisible('#open-bookmarks')));
  await ui.press('#menu-toggle', 'ArrowDown');
  const menuItems = await ui.locator('#app-menu [role="menuitem"]').allTextContents();
  check('Hauptmenue enthaelt die Browseraktionen', menuItems.length === 21 && menuItems[0].startsWith('Neuer Tab') && menuItems.some((t) => t === 'Profile') && menuItems.some((t) => t.startsWith('Erweiterungen')) && menuItems.some((t) => t.startsWith('Geteilte Ansicht')) && menuItems.some((t) => t.startsWith('Bildschirmfoto')) && !await ui.locator('#side #open-settings').count(), JSON.stringify(menuItems));
  check('Trennlinie liegt farblich nahe am Browserrahmen', await ui.evaluate(() => {
    const bar = document.getElementById('bar');
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
    };
    const chrome = rgb(getComputedStyle(bar).backgroundColor);
    const line = rgb(getComputedStyle(bar, '::after').backgroundColor);
    const delta = Math.max(...chrome.map((channel, i) => Math.abs(channel - line[i])));
    return delta > 0 && delta <= 12;
  }));
  await ui.keyboard.press('ArrowDown');
  check('Pfeiltasten bewegen den Fokus im Menue', await ui.evaluate(() => document.activeElement?.id === 'menu-window'));
  check('Menue zeigt Tastaturfokus als Flaeche ohne Kontur', await ui.evaluate(() => {
    const menu = document.getElementById('app-menu');
    const focused = getComputedStyle(document.activeElement);
    return getComputedStyle(menu).borderTopWidth === '0px'
      && focused.outlineStyle === 'none'
      && focused.backgroundColor !== 'rgba(0, 0, 0, 0)';
  }));
  await capture(app, ui, `hauptmenue-${theme}`);
  await ui.keyboard.press('Escape');
  check('Esc schliesst das Menue und setzt den Fokus zurueck', !(await ui.isVisible('#app-menu')) &&
    await ui.evaluate(() => document.activeElement?.id === 'menu-toggle'));
  await ui.click('#menu-toggle');
  await ui.click('#open-bookmarks');
  check('Lesezeichen-Leiste zeigt Eintrag', await waitFor(async () => (await ui.textContent('#panel-list')).includes('Example Domain'), 4000), await ui.textContent('#panel-list'));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(790, 700));
  const compact = () => ui.evaluate(() => {
    const panel = document.querySelector('#panel').getBoundingClientRect();
    const pageWidth = innerWidth - document.querySelector('#side').getBoundingClientRect().width;
    return { ok: panel.width <= pageWidth / 2 && panel.height < 180, panel: Math.round(panel.width), height: Math.round(panel.height), pageWidth: Math.round(pageWidth) };
  });
  check('Ein Lesezeichen ergibt ein kompaktes Panel', await waitFor(async () => (await compact()).ok, 3000), JSON.stringify(await compact()));
  await capture(app, ui, `lesezeichen-${theme}`);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(1280, 800));
  await ui.click('#panel-close');
  await ui.click('#menu-toggle');
  await ui.click('#open-history');
  check('Verlauf zeigt besuchte Seiten', await waitFor(async () => {
    const text = await ui.textContent('#panel-list');
    return text.includes('Example Domain') && text.includes('Lokale Testseite');
  }, 4000), await ui.textContent('#panel-list'));
  await ui.click('#panel-close');

  await key(app, 'F', ['control']);
  check('Strg+F oeffnet die Suche', await waitFor(() => ui.isVisible('#find'), 3000));
  if (await ui.isVisible('#find')) {
    check('Seitensuche laesst die Domain sichtbar', await ui.isVisible('#address-host') &&
      (await ui.textContent('#address-host')) === 'example.com');
    await capture(app, ui, `seitensuche-${theme}`);
    await ui.fill('#find', 'Example');
    check('Suche zaehlt Treffer', await waitFor(async () => /^\d+ von \d+$/.test((await ui.textContent('#find-count')) ?? ''), 4000), await ui.textContent('#find-count'));
    await ui.press('#find', 'Escape');
    check('Esc schliesst die Suche', await waitFor(async () => !(await ui.isVisible('#find')), 3000));
  }

  await key(app, '=', ['control']);
  check('Zoom-Anzeige erscheint', await waitFor(async () => (await ui.isVisible('#zoom')) && (await ui.textContent('#zoom')) === '110 %', 3000), await ui.textContent('#zoom'));
  if (await ui.isVisible('#zoom')) {
    await ui.click('#zoom');
    check('Klick setzt Zoom zurueck', await waitFor(async () => !(await ui.isVisible('#zoom')), 3000));
  }

  await ui.click('#collapse');
  const narrow = await waitFor(async () => {
    const [chrome, page] = await layers(app);
    return page?.bounds.x === 56 && page.bounds.x + page.bounds.width === chrome?.bounds.width;
  }, 3000);
  check('Seitenleiste klappt ein', narrow && (await ui.evaluate(() => document.body.classList.contains('is-collapsed'))));
  await capture(app, ui, `eingeklappt-${theme}`);
  await ui.click('#collapse');
  await waitFor(async () => (await layers(app)).at(-1)?.bounds.x === 248, 3000);

  await ui.click('#new-tab');
  const fresh = await findPage(app, (url) => url.startsWith('app://aurum/pages/start.html'), 5000);
  check('Startseite zeigt haeufig besuchte Seiten', !!fresh && (await waitFor(async () => (await fresh.textContent('#tiles')).includes('example.com'), 4000)), fresh ? await fresh.textContent('#tiles').catch(() => '') : 'keine Startseite');
  await ui.click('#new-tab');
  check('Mehrfaches Oeffnen laesst nur eine leere Startseite stehen',
    await waitFor(async () => (await tabTitles(ui)).filter(title => title === 'Startseite').length === 1));
  await ui.click('#tabs .tab:nth-child(2)');
  check('Leere Startseite verschwindet beim Tabwechsel',
    await waitFor(async () => (await tabCount(ui)) === 2 && (await activeTitle(ui)) === 'Lokale Testseite'));
  await localPage.click('#dl');
  check('Download landet im Zielordner', await waitFor(() => existsSync(join(downloadDir, 'aurum-test.txt')), 8000), readdirSync(downloadDir).join(','));
  check('Download-Symbol erscheint in der Leiste', await waitFor(() => ui.isVisible('#downloads-button'), 4000));
  if (!(await ui.isVisible('#dl-pop'))) await ui.click('#downloads-button');
  check('Mini-Ansicht meldet Fertig', await waitFor(async () => (await ui.textContent('#dl-pop-list')).includes('Fertig'), 4000), await ui.textContent('#dl-pop-list'));
  await ui.click('#dl-pop-all');
  check('Download-Leiste meldet Fertig', await waitFor(async () => (await ui.textContent('#panel-list')).includes('Fertig'), 4000), await ui.textContent('#panel-list'));
  await ui.click('#panel-close');

  await go(ui, 'http://localhost:9/');
  check('Fehlerseite bei nicht erreichbarer Adresse', !!(await findPage(app, (url) => url.startsWith('app://aurum/pages/error.html'), 15000)));
  check('Adresse zeigt die fehlgeschlagene Seite', await waitFor(async () => (await ui.inputValue('#address')) === 'http://localhost:9/', 4000), await ui.inputValue('#address'));
  await ui.click('#back');
  check('Zurueck von der Fehlerseite fuehrt zur vorigen Seite', await waitFor(async () => (await activeTitle(ui)) === 'Lokale Testseite', 6000), await activeTitle(ui));

  for (let n = 1; n <= 18; n++) {
    await ui.click('#new-tab');
    await go(ui, `${local}/seite/${n}`);
    await waitFor(async () => (await activeTitle(ui)) === `Seite ${n}`, 6000);
  }
  const before = await tabTitles(ui);
  check('20 Tabs offen', before.length === 20, before.length);
  await ui.click('#tabs .tab:nth-child(5)');
  const chosen = await waitFor(async () => (await activeTitle(ui)) === before[4], 4000);
  await capture(app, ui, `viele-tabs-${theme}`);
  // Leave a blank tab active at shutdown. The other tabs retain their saved state.
  await ui.click('#new-tab');
  await waitFor(async () => (await activeTitle(ui)) === 'Startseite');
  await sleep(1800);
  await app.close();

  const t0 = Date.now();
  app = await launch();
  ui = await prepare(app);
  const after = await waitFor(async () => {
    const titles = await tabTitles(ui);
    return titles.length === 20 ? titles : null;
  }, 15000);
  check('Nach Neustart sind 20 Tabs wieder da', !!after && after.every((title, index) => title === before[index]), JSON.stringify(after ?? (await tabTitles(ui))).slice(0, 160));
  check('Leere Startseite wird nicht wiederhergestellt', chosen && !!after && !after.includes('Startseite'));
  check('Zuletzt verwendeter Tab mit Inhalt wird wieder aktiv', (await activeTitle(ui)) === before[4], await activeTitle(ui));
  const loaded = app.windows().filter((page) => page.url().startsWith('http')).length;
  check('Nur der aktive Tab wird geladen', loaded === 1, `${loaded} geladen, Start ${Date.now() - t0} ms`);
  await ui.click('#menu-toggle');
  await ui.click('#open-bookmarks');
  check('Lesezeichen ueberlebt Neustart', await waitFor(async () => (await ui.textContent('#panel-list')).includes('Example Domain'), 4000));
  await ui.click('#panel-close');
  await ui.click('#tabs .tab:first-child');
  check('Stillgelegter Tab laedt beim Anklicken', await waitFor(async () => (await ui.inputValue('#address')) === 'https://example.com/' && !!(await findPage(app, (url) => url === 'https://example.com/', 8000)), 10000), await ui.inputValue('#address'));
} catch (err) {
  failed = true;
  check('Testlauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}

const bad = checks.filter((c) => !c.ok);
writeFileSync(join(outDir, `smoke-${theme}.json`), JSON.stringify({ theme, passed: checks.length - bad.length, failed: bad.length, checks }, null, 2));
console.log(`\n${checks.length - bad.length}/${checks.length} bestanden`);
process.exit(bad.length || failed ? 1 : 0);
