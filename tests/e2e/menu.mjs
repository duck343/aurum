import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-menu-'));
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
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Menue</title><p>Ein Wort und noch ein Wort.</p>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const shot = async (name) => {
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(500);
  check('Start-Tab heisst Startseite und traegt das Logo', await waitFor(async () => (await ui.textContent('#tabs .tab'))?.includes('Startseite') && (await ui.$('#tabs .tab img.tab-logo'))));
  await ui.click('#address');
  await ui.fill('#address', site);
  await ui.press('#address', 'Enter');
  await waitFor(() => app.windows().find((p) => p.url() === site));
  for (const theme of ['dark', 'light']) {
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
    await sleep(300);
    await ui.click('#menu-toggle');
    await sleep(250);
    await shot(`menu-${theme}.png`);
    await ui.keyboard.press('Escape');
  }
  await ui.click('#menu-toggle');
  check('Menue zeigt Zoom 100 %', (await ui.textContent('#menu-zoom-value')) === '100 %', await ui.textContent('#menu-zoom-value'));
  check('Fokus startet bei Neuer Tab', await ui.evaluate(() => document.activeElement?.id === 'menu-tab'));
  const groups = await ui.evaluate(() => Array.from(document.querySelectorAll('#app-menu > *')).map((n) => (n.classList.contains('menu-rule') ? '|' : n.id)).join(' '));
  check('Menue in Gruppen wie bei Brave', groups === 'menu-tab menu-window menu-private-tab menu-private menu-profiles | open-bookmarks open-history open-downloads open-passwords open-extensions | menu-zoom | menu-find menu-print menu-save menu-screenshot menu-reader menu-split | menu-devtools open-settings', groups);
  await ui.click('#menu-zoom-in');
  check('Plus vergroessert die Seite', await waitFor(async () => (await ui.textContent('#menu-zoom-value')) === '110 %'), await ui.textContent('#menu-zoom-value'));
  check('Menue bleibt beim Zoomen offen', await ui.isVisible('#app-menu'));
  await ui.click('#menu-zoom-value');
  check('Klick auf den Wert setzt zurueck', await waitFor(async () => (await ui.textContent('#menu-zoom-value')) === '100 %'));
  const items = await ui.$$eval('#app-menu [role="menuitem"]', (nodes) => nodes.map((n) => n.textContent.trim()));
  check('Menue hat Suchen, Drucken, Speichern, Entwicklerwerkzeuge mit Kuerzeln', ['Auf Seite suchenStrg+F', 'Drucken oder als PDFStrg+P', 'Seite speichernStrg+S', 'EntwicklerwerkzeugeF12'].every((t) => items.includes(t)), JSON.stringify(items));
  await ui.click('#menu-find');
  check('Suchen oeffnet die Seitensuche', await waitFor(() => ui.isVisible('#find-form')));
  await ui.keyboard.press('Escape');
  await ui.click('#menu-toggle');
  await ui.keyboard.press('ArrowUp');
  check('Pfeil hoch springt zum letzten Eintrag', await ui.evaluate(() => document.activeElement?.id === 'open-settings'));
  await ui.keyboard.press('Escape');

  const anchored = () =>
    ui.evaluate(() => {
      const button = document.getElementById('menu-toggle').getBoundingClientRect();
      const menu = document.getElementById('app-menu').getBoundingClientRect();
      const edge = Math.abs(menu.right - button.right) <= 1 || Math.abs(menu.left - button.left) <= 1;
      return { button: [button.left, button.right, button.bottom], menu: [menu.left, menu.right, menu.top], width: innerWidth, ok: edge && menu.top >= button.bottom && menu.top - button.bottom <= 10 && menu.left >= 0 && menu.right <= innerWidth };
    });
  const rested = async () => {
    await sleep(200);
    return (await waitFor(async () => { const now = await anchored(); return now.ok ? now : null; }, 3000)) ?? (await anchored());
  };
  for (const width of [1280, 900, 640]) {
    await app.evaluate(({ BaseWindow }, w) => BaseWindow.getAllWindows()[0].setContentSize(w, 800), width);
    await sleep(300);
    await ui.click('#menu-toggle');
    const placed = await rested();
    check(`Menue sitzt bei ${width} px unter dem Knopf`, placed.ok, JSON.stringify(placed));
    await ui.keyboard.press('Escape');
  }
  await ui.evaluate(() => { document.getElementById('bar').style.paddingRight = '520px'; });
  await ui.click('#menu-toggle');
  let placed = await rested();
  check('Menue folgt dem Knopf, wenn er weit links steht und kein Platz links ist', placed.ok && placed.button[1] < placed.width - 400 && Math.abs(placed.menu[0] - placed.button[0]) <= 1, JSON.stringify(placed));
  await ui.keyboard.press('Escape');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await ui.evaluate(() => { document.getElementById('bar').style.paddingRight = '560px'; });
  await sleep(300);
  await ui.click('#menu-toggle');
  placed = await rested();
  check('Menue folgt dem Knopf, wenn er weit links steht', placed.ok && placed.button[1] < placed.width - 500 && Math.abs(placed.menu[1] - placed.button[1]) <= 1, JSON.stringify(placed));
  await ui.evaluate(() => { document.getElementById('bar').style.paddingRight = ''; });
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1100, 800));
  await sleep(400);
  placed = await anchored();
  check('Offenes Menue rueckt bei Fenstergroesse nach', placed.ok, JSON.stringify(placed));
  await ui.keyboard.press('Escape');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await sleep(300);

  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  const page = app.windows().find((p) => p.url() === site);
  await page.click('p');
  await app.evaluate(({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === url);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Delete', modifiers: ['control', 'shift'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Delete', modifiers: ['control', 'shift'] });
  }, site);
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  check('Strg+Umschalt+Entf oeffnet Einstellungen bei Daten', settings && settings.url().endsWith('#daten'), settings?.url());
  await waitFor(() => settings.evaluate(() => !!document.getElementById('ueber')));
  await settings.evaluate(() => document.getElementById('ueber').scrollIntoView());
  const about = await waitFor(async () => {
    const text = await settings.textContent('#ueber');
    return /Arbeitsspeicher jetzt: [\d.]+ MB in \d+ Prozessen/.test(text) && text.includes('Profilordner') && text.includes('Electron') ? text : null;
  });
  check('Info zeigt Speicher, Prozesse, Tabs und Ordner', !!about, await settings.textContent('#ueber'));
  await settings.evaluate(() => document.getElementById('ueber').scrollIntoView({ block: 'end', behavior: 'instant' }));
  await sleep(900);
  await shot('about-dark.png');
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
