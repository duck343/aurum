import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-tabstop-'));
const profile = join(work, 'p');

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 500) : ''}`);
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
  const name = decodeURIComponent(req.url.slice(1)) || 'start';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><body><h1>${name}</h1><input id="feld">`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = () => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
let app = await launch();
const uiOf = async () => {
  const page = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await page.waitForSelector('#address');
  return page;
};
const shot = async (name) => {
  await sleep(350);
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
const saved = () => { try { return JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')); } catch { return {}; } };
const pageBounds = () => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  const [width, height] = w.win.getContentSize();
  return { ...w.currentTab().view.getBounds(), winWidth: width, winHeight: height };
});
const layout = () => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  return { tabs: w.tabList().map((t) => ({ id: t.id, title: t.pageTitle, group: t.group, pinned: t.pinned })), active: w.currentTab().id };
});
const names = (l) => l.tabs.map((t) => `${t.title || 'start'}${t.group ? '*' : ''}`).join(' ');
const strip = (ui) => ui.evaluate(() => {
  const box = (node) => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) }; };
  const shown = (node) => node.getClientRects().length > 0;
  const tabs = Array.from(document.querySelectorAll('#tabs .tab')).filter(shown).map((node) => ({ ...box(node), active: node.classList.contains('is-active'), title: node.querySelector('.tab-title') && shown(node.querySelector('.tab-title')) ? node.querySelector('.tab-title').textContent : null, close: !!node.querySelector('.tab-close') && shown(node.querySelector('.tab-close')) }));
  return {
    top: document.body.classList.contains('is-top'),
    orientation: document.getElementById('tabs').getAttribute('aria-orientation'),
    side: box(document.getElementById('side')),
    bar: box(document.getElementById('bar')),
    list: box(document.getElementById('tabs')),
    scroll: document.getElementById('tabs').scrollWidth,
    tabs,
    groups: Array.from(document.querySelectorAll('#tabs .group')).filter(shown).map(box),
    pins: Array.from(document.querySelectorAll('#pins .pin')).filter(shown).map(box),
    newTab: box(document.getElementById('new-tab')),
    newPrivate: box(document.getElementById('new-private')),
    collapseShown: shown(document.getElementById('collapse')),
    menu: box(document.getElementById('menu-toggle')),
    width: window.innerWidth,
  };
});
const open = async (ui, name) => {
  await ui.click('#new-tab');
  await sleep(200);
  await ui.click('#address');
  await ui.fill('#address', `${base}/${name}`);
  await ui.press('#address', 'Enter');
  await waitFor(async () => (await layout()).tabs.some((t) => t.title === name));
};

try {
  let ui = await uiOf();
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await ui.click('#address');
  await ui.fill('#address', `${base}/Wetter`);
  await ui.press('#address', 'Enter');
  await waitFor(async () => (await layout()).tabs.some((t) => t.title === 'Wetter'));
  for (const name of ['Rezepte', 'Nachrichten', 'Karte']) await open(ui, name);

  const before = await strip(ui);
  const beforePage = await pageBounds();
  check('Standard: Tabs an der Seite', !before.top && before.orientation === 'vertical' && beforePage.x === 248 && beforePage.y === 45 && before.bar.left === 248, JSON.stringify({ beforePage, bar: before.bar }));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('allgemein'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settings.waitForSelector('#tabs-top', { state: 'attached' });
  check('Schalter steht auf aus', (await settings.getAttribute('#tabs-top', 'aria-checked')) === 'false');
  await reveal(settings, 'tabs-top');
  await settings.click('#tabs-top');
  const top = await waitFor(async () => { const now = await strip(ui); return now.top ? now : null; });
  check('Einschalten wirkt sofort ohne Neustart', !!top);
  check('Schalter zeigt an und wird gespeichert', (await waitFor(async () => (await settings.getAttribute('#tabs-top', 'aria-checked')) === 'true')) && (await waitFor(() => saved().tabsTop === true, 4000)));
  await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; w.closeTabFromHost(w.currentTab()); });
  await sleep(400);
  const now = await strip(ui);
  const page = await pageBounds();
  check('Tableiste liegt oben, 40 hoch, links buendig, laesst Platz fuer die Fensterknoepfe', now.side.top === 0 && now.side.height === 40 && now.side.left === 0 && now.side.right <= now.width - 150, JSON.stringify(now.side));
  check('Adressleiste liegt darunter ueber die ganze Breite', now.bar.top === 40 && now.bar.left === 0 && now.bar.right === now.width && now.bar.height === 44, JSON.stringify(now.bar));
  check('Menue-Knopf sitzt jetzt am rechten Rand', now.menu.right > now.width - 12, JSON.stringify(now.menu));
  check('Seite beginnt unter beiden Leisten und links am Rand', page.x === 0 && page.y === 85 && page.width === page.winWidth && page.height === page.winHeight - 85 - 8, JSON.stringify(page));
  check('Tabs stehen nebeneinander auf einer Hoehe', now.orientation === 'horizontal' && now.tabs.length === 4 && now.tabs.every((tab) => tab.top === now.tabs[0].top && tab.height === 30) && now.tabs.every((tab, index) => index === 0 || tab.left >= now.tabs[index - 1].right), JSON.stringify(now.tabs));
  check('Tabs sind gleich breit und zeigen Titel', now.tabs.every((tab) => tab.width === 200 && tab.title), JSON.stringify(now.tabs));
  check('Neuer Tab und privater Tab folgen direkt hinter dem letzten Tab', now.newTab.left >= now.tabs[3].right && now.newTab.left - now.tabs[3].right < 16 && now.newPrivate.left >= now.newTab.right && now.newTab.width === 32, JSON.stringify({ last: now.tabs[3], newTab: now.newTab, newPrivate: now.newPrivate }));
  check('Knopf zum Einklappen der Seitenleiste ist weg', !now.collapseShown);
  await shot('tabs-oben-dunkel.png');

  await ui.keyboard.press('Control+b');
  await sleep(300);
  check('Strg+B aendert in dieser Anordnung nichts', (await strip(ui)).top && (await pageBounds()).x === 0);

  const tabEl = async (title) => {
    const l = await layout();
    const id = l.tabs.find((t) => t.title === title).id;
    return ui.$(`#tabs .tab[data-tab="${id}"]`);
  };
  const center = async (handle, fx = 0.5) => {
    const box = await handle.boundingBox();
    return { x: box.x + box.width * fx, y: box.y + box.height / 2 };
  };
  const drag = async (from, to) => {
    await ui.mouse.move(from.x, from.y);
    await ui.mouse.down();
    await ui.mouse.move(from.x + 3, from.y + 3, { steps: 2 });
    await ui.mouse.move(to.x, to.y, { steps: 12 });
    await sleep(60);
    await ui.mouse.up();
    await sleep(250);
  };
  check('Ausgangslage', names(await layout()) === 'Wetter Rezepte Nachrichten Karte', names(await layout()));
  await drag(await center(await tabEl('Karte')), await center(await tabEl('Wetter'), 0.2));
  check('Ziehen nach links vor den ersten Tab', names(await layout()) === 'Karte Wetter Rezepte Nachrichten', names(await layout()));
  await drag(await center(await tabEl('Karte')), await center(await tabEl('Rezepte'), 0.8));
  check('Ziehen hinter einen Tab', names(await layout()) === 'Wetter Rezepte Karte Nachrichten', names(await layout()));
  const last = await (await tabEl('Nachrichten')).boundingBox();
  await drag(await center(await tabEl('Wetter')), { x: last.x + last.width + 60, y: last.y + 15 });
  check('Ziehen hinter den letzten Tab setzt ans Ende', names(await layout()) === 'Rezepte Karte Nachrichten Wetter', names(await layout()));

  await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tabs = w.tabList();
    const id = w.newGroup(tabs[1], true);
    w.joinGroup(tabs[2], id);
  });
  const grouped = await waitFor(async () => { const s = await strip(ui); return s.groups.length === 1 ? s : null; });
  check('Gruppe zeigt ihren Kopf in der Reihe vor ihren Tabs', !!grouped && grouped.groups[0].top >= 0 && grouped.groups[0].bottom <= 40 && grouped.groups[0].right <= grouped.tabs[1].left && grouped.groups[0].left >= grouped.tabs[0].right, JSON.stringify(grouped && { groups: grouped.groups, tabs: grouped.tabs.map((t) => [t.left, t.right]) }));
  await drag(await center(await tabEl('Wetter')), await center(await ui.$('#tabs .group'), 0.75));
  check('Tab auf den Gruppenkopf gezogen landet in der Gruppe', names(await layout()) === 'Rezepte Wetter* Karte* Nachrichten*', names(await layout()));
  await ui.click('#tabs .group .group-dot');
  const folded = await waitFor(async () => { const s = await strip(ui); return s.tabs.length < 4 ? s : null; }, 3000);
  check('Klick auf den Gruppenkopf klappt die Gruppe ein', !!folded, JSON.stringify(folded && folded.tabs.length));
  await ui.click('#tabs .group .group-dot');
  await waitFor(async () => (await strip(ui)).tabs.length === 4, 3000);

  await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; const first = w.tabList()[0]; if (typeof w.togglePin === 'function') w.togglePin(first); else w.setPinned?.(first, true); });
  const pinned = await waitFor(async () => { const s = await strip(ui); return s.pins.length === 1 ? s : null; }, 4000);
  check('Angehefteter Tab steht als Symbol ganz links in der Reihe', !!pinned && pinned.pins[0].left < pinned.tabs[0].left && pinned.pins[0].top >= 0 && pinned.pins[0].bottom <= 40 && pinned.pins[0].width === 36, JSON.stringify(pinned && { pins: pinned.pins, first: pinned.tabs[0] }));
  await shot('tabs-oben-gruppe.png');

  await ui.click('#address');
  await ui.fill('#address', 'wet');
  const suggest = await waitFor(async () => {
    const box = await ui.evaluate(() => { const node = document.getElementById('suggest'); if (node.hidden) return null; const r = node.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left) }; });
    return box;
  }, 4000);
  check('Vorschlaege klappen unter der Adresszeile auf, nicht ueber den Tabs', !!suggest && suggest.top >= 76 && suggest.top <= 90, JSON.stringify(suggest));
  await ui.keyboard.press('Escape');
  await ui.keyboard.press('Escape');
  await ui.click('#menu-toggle');
  const menu = await waitFor(async () => ui.evaluate(() => { const node = document.getElementById('app-menu'); if (node.hidden) return null; const r = node.getBoundingClientRect(); return { top: Math.round(r.top), right: Math.round(r.right), width: window.innerWidth }; }), 3000);
  check('Hauptmenue oeffnet unter der Adresszeile und bleibt im Fenster', !!menu && menu.top >= 80 && menu.right <= menu.width, JSON.stringify(menu));
  await ui.keyboard.press('Escape');
  await ui.evaluate(() => window.aurum.command('find'));
  const find = await waitFor(async () => ui.evaluate(() => { const node = document.getElementById('find-form'); if (node.hidden) return null; const r = node.getBoundingClientRect(); return { top: Math.round(r.top) }; }), 3000);
  check('Suchen auf der Seite sitzt unter den Leisten', !!find && find.top === 93, JSON.stringify(find));
  await ui.keyboard.press('Escape');
  await ui.evaluate(() => window.aurum.command('palette'));
  const palette = await waitFor(async () => ui.evaluate(() => { const node = document.getElementById('palette'); if (node.hidden) return null; return Array.from(node.querySelectorAll('[role=option]')).map((row) => row.textContent).join('|'); }), 3000);
  await ui.fill('#palette-input', 'Tabs an');
  const entry = await waitFor(async () => ui.evaluate(() => Array.from(document.querySelectorAll('#palette-list [role=option]')).map((row) => row.textContent).find((text) => text.includes('Tabs an der Seite anzeigen')) ?? null), 3000);
  check('Befehlsleiste bietet den Wechsel zurueck an und keine Seitenleiste', !!entry && !!palette && !palette.includes('Seitenleiste ein- oder ausklappen'), `${entry} ${String(palette).slice(0, 200)}`);
  await ui.keyboard.press('Escape');

  await ui.evaluate(() => window.aurum.command('split'));
  const split = await waitFor(async () => {
    const panes = await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; return w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).map((t) => t.view.getBounds()).sort((a, b) => a.x - b.x); });
    return panes.length === 2 ? panes : null;
  }, 4000);
  const grip = await ui.evaluate(() => { const r = document.getElementById('split-grip').getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left) }; });
  check('Geteilte Ansicht: beide Seiten unter den Leisten, links am Rand, Griff in der Luecke', !!split && split[0].x === 0 && split[0].y === 88 && split[1].y === 88 && grip.top === 88 && grip.left === split[0].x + split[0].width, JSON.stringify({ split, grip }));
  await ui.evaluate(() => window.aurum.command('unsplit'));
  await sleep(300);

  for (let i = 1; i <= 24; i += 1) {
    await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].openFromHost(url, true, false), `${base}/Seite ${i}`);
  }
  await waitFor(async () => (await layout()).tabs.length >= 28, 15000);
  await sleep(1200);
  const many = await strip(ui);
  check('Viele Tabs: alle bleiben in der Leiste, keiner unter den Fensterknoepfen', many.tabs.length === 27 && many.side.right <= many.width - 150 && many.newPrivate.right <= many.side.right && many.tabs.every((tab) => tab.right <= many.list.right + 1 || many.scroll > many.list.width), JSON.stringify({ count: many.tabs.length, list: many.list, scroll: many.scroll, newPrivate: many.newPrivate }));
  check('Viele Tabs: schmale Tabs zeigen nur das Symbol, der aktive bleibt lesbar', many.tabs.filter((tab) => !tab.active).every((tab) => tab.width >= 40 && (tab.width > 72 || (!tab.title && !tab.close))) && many.tabs.some((tab) => tab.active && tab.width >= 96 && tab.title && tab.close), JSON.stringify(many.tabs.slice(0, 6)));
  check('Viele Tabs: nichts ueberlappt', many.tabs.every((tab, index) => index === 0 || tab.left >= many.tabs[index - 1].right - 1), JSON.stringify(many.tabs.map((t) => [t.left, t.right]).slice(0, 10)));
  await shot('tabs-oben-viele.png');

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(640, 700));
  await sleep(600);
  const narrow = await strip(ui);
  const narrowPage = await pageBounds();
  check('Schmales Fenster: Leiste bleibt oben, Seite nutzt die ganze Breite', narrow.top && narrowPage.winWidth < 700 && narrow.side.right <= narrowPage.winWidth - 150 && narrowPage.x === 0 && narrowPage.width === narrowPage.winWidth && narrow.newPrivate.right <= narrow.side.right, JSON.stringify({ side: narrow.side, narrowPage }));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await sleep(400);

  await app.close();
  app = await launch();
  ui = await uiOf();
  const again = await waitFor(async () => { const s = await strip(ui); return s.top ? s : null; }, 6000);
  const againPage = await pageBounds();
  check('Nach dem Neustart weiter oben', !!again && againPage.x === 0 && againPage.y === 85, JSON.stringify(againPage));
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light'; });
  await shot('tabs-oben-hell.png');

  await ui.evaluate(() => window.aurum.command('tabs-place'));
  const back = await waitFor(async () => { const s = await strip(ui); return !s.top ? s : null; }, 4000);
  const backPage = await pageBounds();
  check('Zurueckschalten stellt die Seitenleiste wieder her', !!back && back.orientation === 'vertical' && backPage.x === 248 && backPage.y === 45 && back.bar.left === 248 && back.side.height > 300, JSON.stringify({ backPage, side: back && back.side }));
  check('Ausschalten wird gespeichert', await waitFor(() => saved().tabsTop === false, 4000));
  const sideTabs = back ? back.tabs : [];
  check('Tabs stehen wieder untereinander', sideTabs.length > 3 && sideTabs.every((tab, index) => index === 0 || tab.top >= sideTabs[index - 1].bottom) && sideTabs.every((tab) => tab.height === 36), JSON.stringify(sideTabs.slice(0, 4)));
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
