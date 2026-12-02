import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-features-'));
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
    await sleep(60);
  }
  return null;
}

const LONG = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Lange Seite</title><body style="margin:0"><div style="height:4000px;background:linear-gradient(#fc0,#036)"></div></body></html>`;
const MEDIA = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Medienseite</title><body>
<canvas id="c" width="320" height="180"></canvas><video id="v" width="320" height="180" muted playsinline></video>
<script>
const c = document.getElementById('c'); const x = c.getContext('2d'); let n = 0;
setInterval(() => { x.fillStyle = 'hsl(' + (n++ % 360) + ' 80% 50%)'; x.fillRect(0, 0, 320, 180); }, 40);
const v = document.getElementById('v'); v.srcObject = c.captureStream(25); v.play();
const rate = 8000, len = rate * 20, buf = new ArrayBuffer(44 + len * 2), d = new DataView(buf);
const w = (o, s) => [...s].forEach((ch, i) => d.setUint8(o + i, ch.charCodeAt(0)));
w(0, 'RIFF'); d.setUint32(4, 36 + len * 2, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, len * 2, true);
for (let i = 0; i < len; i++) d.setInt16(44 + i * 2, Math.sin(i / 8) * 8000, true);
const a = new Audio(URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))); a.loop = true; window.aud = a; document.body.append(a); a.play();
</script></body></html>`;
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/lang') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(LONG);
  if (path === '/medien') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(MEDIA);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="de"><meta charset="utf-8"><title>${path === '/gleich' ? 'Gleicher Titel' : 'Seite ' + path}</title><body><p>Inhalt ${path}</p></body></html>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const other = `http://localhost:${port}`;

const launch = () => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
let app = await launch();
const uiOf = async () => {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  return ui;
};
const shell = () => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  return { active: w.currentTab().id, tabs: w.tabList().map((t) => ({ id: t.id, url: t.pageUrl, title: t.pageTitle, view: !!t.view })) };
});
const keys = (target, list) => app.evaluate(({ webContents }, [target, list]) => {
  const hub = globalThis.aurumDebug.hub.windows[0];
  const wc = target === 'ui' ? hub.ui.webContents : hub.currentTab().contents;
  for (const [type, keyCode, modifiers] of list) wc.sendInputEvent({ type, keyCode, modifiers: modifiers ?? [] });
}, [target, list]);
const command = (name) => app.evaluate((_e, name) => globalThis.aurumDebug.hub.windows[0].command(name), name);
const clipText = () => app.evaluate(({ clipboard }) => clipboard.readText());
const clipImage = () => app.evaluate(async ({ clipboard, nativeImage }) => {
  const items = await clipboard.read();
  const item = items.find((entry) => entry.types.includes('image/png'));
  if (!item) return null;
  const blob = await item.getType('image/png');
  try {
    return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize();
  } catch (err) {
    return { error: String(err), size: blob.size };
  }
});

try {
  let ui = await uiOf();
  const go = async (url) => {
    await ui.click('#address');
    await ui.fill('#address', url);
    await ui.press('#address', 'Enter');
    await waitFor(async () => { const x = await shell(); return x.tabs.find((t) => t.id === x.active)?.url === url; });
  };
  await go(`${base}/a`);
  for (const name of ['b', 'c']) {
    await ui.evaluate(() => window.aurum.newTab());
    await sleep(200);
    await go(`${base}/${name}`);
  }
  let s = await shell();
  const [ta, tb, tc] = s.tabs;
  await app.evaluate((_e, ids) => { const w = globalThis.aurumDebug.hub.windows[0]; for (const id of ids) w.activate(w.tabList().find((t) => t.id === id)); }, [tb.id, ta.id, tc.id]);
  await keys('page', [['keyDown', 'Control', ['control']], ['keyDown', 'Tab', ['control']], ['keyUp', 'Tab', ['control']], ['keyUp', 'Control']]);
  s = await waitFor(async () => { const x = await shell(); return x.active !== tc.id ? x : null; }, 3000);
  check('Strg+Tab springt zum zuletzt benutzten Tab statt zum naechsten', s?.active === ta.id, JSON.stringify(s?.active));
  await keys('page', [['keyDown', 'Control', ['control']], ['keyDown', 'Tab', ['control']], ['keyUp', 'Tab', ['control']], ['keyDown', 'Tab', ['control']], ['keyUp', 'Tab', ['control']]]);
  check('Gehaltenes Strg zeigt die Uebersicht', await waitFor(() => ui.isVisible('#switcher'), 2000));
  const rows = await ui.$$eval('#switcher-list .switcher-row', (nodes) => nodes.map((n) => [n.querySelector('.switcher-name').textContent, n.getAttribute('aria-selected')]));
  check('Uebersicht listet Tabs in Nutzungsreihenfolge', rows.length === 3 && rows[0][0] === 'Seite /a' && rows[1][0] === 'Seite /c' && rows[2][0] === 'Seite /b' && rows[2][1] === 'true', JSON.stringify(rows));
  await keys('page', [['keyUp', 'Control']]);
  s = await waitFor(async () => { const x = await shell(); return x.active === tb.id ? x : null; }, 3000);
  check('Loslassen von Strg wechselt zum gewaehlten Tab', !!s);
  check('Uebersicht verschwindet danach', await waitFor(() => ui.isHidden('#switcher'), 2000));
  await keys('page', [['keyDown', 'Control', ['control']], ['keyDown', 'Tab', ['control']], ['keyDown', 'Escape', ['control']], ['keyUp', 'Control']]);
  await sleep(300);
  check('Esc bricht den Umschalter ab', (await shell()).active === tb.id);

  await ui.click('#address');
  await ui.fill('#address', '12*7+3');
  check('Adressleiste rechnet', await waitFor(async () => (await ui.textContent('#suggest .suggest-row.is-calc'))?.includes('87')));
  await ui.keyboard.press('ArrowDown');
  await ui.keyboard.press('Enter');
  check('Rechenzeile kopiert das Ergebnis', await waitFor(async () => (await clipText()) === '87'));
  await ui.click('#address');
  await ui.fill('#address', '10 km in mi');
  check('Adressleiste rechnet Einheiten um', await waitFor(async () => (await ui.textContent('#suggest .suggest-row.is-calc'))?.includes('6,2137 mi')));
  await ui.keyboard.press('Escape');
  await ui.keyboard.press('Escape');

  await command('palette');
  await ui.waitForSelector('#palette-input');
  await ui.fill('#palette-input', '2^10');
  check('Befehlsleiste rechnet, Ergebnis oben', await waitFor(async () => (await ui.textContent('#palette-list .palette-row:first-child .palette-text')) === '= 1024'));
  await ui.fill('#palette-input', 'tab');
  const firstTab = await ui.textContent('#palette-list .palette-row:first-child .palette-meta');
  const tabRows = await ui.$$eval('#palette-list .palette-row', (nodes) => nodes.map((n) => n.querySelector('.palette-meta')?.textContent));
  check('Befehle mit Namenstreffer stehen vor Tabs', firstTab === 'Befehl' && tabRows.indexOf('Befehl') < tabRows.findIndex((m) => m !== 'Befehl'), JSON.stringify(tabRows));
  await ui.fill('#palette-input', 'dunkel');
  check('Design ist ueber die Befehlsleiste erreichbar', (await ui.textContent('#palette-list')).includes('Design: Dunkel'));
  for (const name of ['Geteilte Ansicht', 'Bildschirmfoto kopieren', 'Doppelte Tabs schließen', 'Bild-in-Bild', 'Adresse als Markdown-Link kopieren']) {
    await ui.fill('#palette-input', name.slice(0, 10));
    check(`Befehl vorhanden: ${name}`, (await ui.textContent('#palette-list')).includes(name));
  }
  await ui.keyboard.press('Escape');

  await ui.evaluate(() => window.aurum.newTab());
  await sleep(200);
  await go(`${base}/gleich?x=1`);
  await ui.evaluate(() => window.aurum.newTab());
  await sleep(200);
  await go(`${base}/gleich?x=2`);
  await ui.evaluate(() => window.aurum.newTab());
  await sleep(200);
  await go(`${base}/a`);
  const hints = await ui.$$eval('#tabs .tab', (nodes) => nodes.map((n) => [n.querySelector('.tab-title')?.textContent, n.querySelector('.tab-hint')?.hidden ? '' : n.querySelector('.tab-hint')?.textContent]));
  check('Tabs mit gleichem Titel zeigen einen Unterschied', hints.filter(([t, h]) => t === 'Gleicher Titel' && h).length === 2, JSON.stringify(hints));
  const before = (await shell()).tabs.length;
  await command('dedupe');
  s = await waitFor(async () => { const x = await shell(); return x.tabs.length < before ? x : null; });
  check('Doppelte Tabs schliessen entfernt genau den doppelten', s && s.tabs.length === before - 1 && s.tabs.filter((t) => t.url === `${base}/a`).length === 1 && s.tabs.find((t) => t.id === s.active)?.url === `${base}/a`, JSON.stringify(s?.tabs.map((t) => t.url)));
  check('Hinweis "geschlossen" erscheint', await waitFor(async () => (await ui.textContent('#notice'))?.includes('doppelter Tab')));

  const info = await ui.evaluate(async (id) => window.aurum.tabInfo(id), (await shell()).active);
  check('Tab-Info liefert Arbeitsspeicher in MB', info && typeof info.memoryMB === 'number' && info.memoryMB > 5, JSON.stringify(info));
  const sleeper = (await shell()).tabs.find((t) => t.url === `${base}/b`);
  await app.evaluate((_e, id) => { const w = globalThis.aurumDebug.hub.windows[0]; w.tabList().find((t) => t.id === id).discard(); w.push(); }, sleeper.id);
  check('Schlafender Tab ist abgedunkelt', await waitFor(() => ui.evaluate((id) => document.querySelector(`#tabs .tab[data-tab="${id}"]`)?.classList.contains('is-sleeping'), sleeper.id)));
  check('Tab-Info meldet Schlaf', (await ui.evaluate(async (id) => window.aurum.tabInfo(id), sleeper.id))?.sleeping === true);

  await go(`${base}/lang`);
  await command('screenshot');
  const size1 = await waitFor(() => clipImage());
  check('Bildschirmfoto landet als Bild in der Zwischenablage', size1 && size1.width > 300, JSON.stringify(size1));
  await app.evaluate(({ clipboard }) => clipboard.writeText('leer'));
  await command('screenshot-full');
  const size2 = await waitFor(() => clipImage(), 10000);
  check('Ganze Seite ist hoeher als der sichtbare Bereich', size2 && size2.height >= 3900, JSON.stringify(size2));
  check('Hinweis zum Bildschirmfoto', await waitFor(async () => (await ui.textContent('#notice'))?.includes('kopiert')));
  await command('copy-markdown');
  check('Adresse als Markdown-Link kopiert', await waitFor(async () => (await clipText()) === `[Lange Seite](${base}/lang)`));

  const activeBefore = (await shell()).active;
  await command('split');
  const bounds = await waitFor(() => app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const visible = w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view));
    return visible.length === 2 ? visible.map((t) => ({ id: t.id, ...t.view.getBounds() })).sort((a, b) => a.x - b.x) : null;
  }));
  if (!bounds || bounds[0].width < 100) console.log('debug split', JSON.stringify(await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; return { size: w.win.getContentSize(), cur: w.currentTab().id, split: w.split?.map((t) => t.id), collapsed: w.collapsed, narrow: w.narrow, dock: w.dock }; })));
  check('Geteilte Ansicht zeigt zwei Seiten nebeneinander', bounds && bounds[0].y === bounds[1].y && Math.abs(bounds[0].width - bounds[1].width) <= 1 && bounds[0].x + bounds[0].width < bounds[1].x, JSON.stringify(bounds));
  check('Beide Tabs sind als geteilt markiert', await waitFor(async () => (await ui.$$('#tabs .tab.in-split')).length === 2));
  const splitIds = bounds ? bounds.map((b) => b.id) : [];
  const activeNow = (await shell()).active;
  const otherPane = splitIds.find((id) => id !== activeNow);
  await app.evaluate((_e, id) => { const wc = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.id === id).contents; wc.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 }); wc.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 }); }, otherPane);
  check('Klick in die andere Seite macht sie aktiv', await waitFor(async () => (await shell()).active === otherPane));
  const paneBounds = await app.evaluate((_e, id) => globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.id === id).view.getBounds(), otherPane);
  check('Goldene Leiste markiert die aktive Seite', await waitFor(() => ui.evaluate((b) => { const bar = document.getElementById('split-bar'); const r = bar.getBoundingClientRect(); return !bar.hidden && Math.abs(r.left - b.x) < 2 && Math.abs(r.width - b.width) < 2 && r.bottom <= b.y; }, paneBounds)), JSON.stringify(paneBounds));
  check('Adressleiste folgt der aktiven Seite', await waitFor(async () => (await ui.inputValue('#address')) !== ''));
  const outsider = (await shell()).tabs.find((t) => !splitIds.includes(t.id));
  await ui.evaluate((id) => window.aurum.activateTab(id), outsider.id);
  const single = await waitFor(() => app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const n = w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).length;
    return n === 1 ? n : null;
  }));
  check('Wechsel zu anderem Tab zeigt nur diesen', single === 1);
  await ui.evaluate((id) => window.aurum.activateTab(id), splitIds[0]);
  check('Zurueck zeigt die geteilte Ansicht wieder', await waitFor(() => app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; return w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).length === 2; })));
  await command('unsplit');
  check('Markierung verschwindet nach dem Beenden', await waitFor(() => ui.isHidden('#split-bar')));
  check('Geteilte Ansicht beenden', await waitFor(() => app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; return w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).length === 1; })));
  void activeBefore;

  await go(`${base}/medien`);
  check('Medienknopf erscheint bei Ton', await waitFor(() => ui.isVisible('#media-button'), 8000));
  await ui.click('#media-button');
  check('Medienzentrale listet den Tab', await waitFor(async () => (await ui.textContent('#media-list'))?.includes('Medienseite')));
  const page = await waitFor(() => app.windows().find((p) => p.url() === `${base}/medien`));
  await ui.click('#media-list .media-row .tool >> nth=0');
  check('Pausieren haelt die Wiedergabe an', await waitFor(() => page.evaluate(() => window.aud.paused)));
  await ui.click('#media-list .media-row .tool >> nth=0');
  check('Abspielen setzt sie fort', await waitFor(() => page.evaluate(() => !window.aud.paused)));
  await ui.click('#media-list .media-row .tool >> nth=2');
  check('Bild-in-Bild startet fuer das Video', await waitFor(() => page.evaluate(() => document.pictureInPictureElement?.id === 'v'), 5000));
  await page.evaluate(() => document.exitPictureInPicture().catch(() => {}));
  await ui.keyboard.press('Escape');
  check('Esc schliesst die Medienzentrale', await waitFor(() => ui.isHidden('#media-pop')));
  await page.evaluate(() => window.aud.pause());

  await go(`${base}/zoom`);
  await command('zoom-in');
  await command('zoom-in');
  check('Zoom wird pro Seite gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'zoom.json'), 'utf8'))['127.0.0.1'] === 1.25, 4000));

  await go('http://127.0.0.1:1/');
  check('Fehlerseite hat einen Tab-Titel', await waitFor(async () => { const x = await shell(); return x.tabs.find((t) => t.id === x.active)?.title; }));

  await keys('ui', [['keyDown', 'H', ['control']], ['keyUp', 'H', ['control']]]);
  check('Strg+H oeffnet Verlauf rechts angedockt', await waitFor(() => ui.evaluate(() => { const p = document.getElementById('panel'); return !p.hidden && p.classList.contains('is-docked') && p.getBoundingClientRect().right >= window.innerWidth - 1; })));
  const docked = await waitFor(() => app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; const b = w.currentTab().view.getBounds(); const [cw] = w.win.getContentSize(); return cw - (b.x + b.width) >= 280 ? b : null; }));
  check('Seite macht Platz fuer das Panel', !!docked);
  await ui.screenshot({ path: join(outDir, 'verlauf-rechts.png') }).catch(() => {});
  await ui.keyboard.press('Escape');
  check('Esc schliesst das Panel und gibt Platz frei', await waitFor(() => app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; const b = w.currentTab().view.getBounds(); const [cw] = w.win.getContentSize(); return cw - (b.x + b.width) < 4; })));

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(760, 700));
  check('Schmales Fenster klappt die Seitenleiste automatisch ein', await waitFor(() => ui.evaluate(() => document.body.classList.contains('is-collapsed') && document.body.classList.contains('is-compact'))));
  await ui.hover('#side', { position: { x: 20, y: 300 } });
  check('Ueberfahren blendet die Seitenleiste ueber der Seite ein', await waitFor(() => ui.evaluate(() => document.body.classList.contains('is-peek') && document.getElementById('side').getBoundingClientRect().width > 200)));
  await ui.mouse.move(600, 400);
  check('Verlassen blendet sie wieder aus', await waitFor(() => ui.evaluate(() => !document.body.classList.contains('is-peek'))));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  check('Breites Fenster zeigt die Seitenleiste wieder', await waitFor(() => ui.evaluate(() => !document.body.classList.contains('is-collapsed'))));

  await ui.evaluate(() => window.aurum.newTab());
  const start = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/start.html') && p.url() !== ''), 8000);
  await start.waitForSelector('#start-input');
  await start.fill('#start-input', 'seite');
  check('Startseite zeigt Vorschlaege aus dem Verlauf', await waitFor(async () => (await start.textContent('#start-suggest'))?.includes('127.0.0.1')));
  await start.fill('#start-input', '3*3');
  check('Startseite rechnet', await waitFor(async () => (await start.textContent('#start-suggest .start-option.is-calc'))?.includes('= 9')));
  await start.fill('#start-input', '');
  await start.reload();
  await start.waitForSelector('#start-input');
  const tile = await waitFor(() => start.$('.tile-cell .tile-remove'), 5000);
  check('Kachel hat einen Entfernen-Knopf', !!tile);
  if (tile) {
    await tile.evaluate((node) => node.click());
    check('Entfernen merkt sich die Seite', await waitFor(() => (JSON.parse(readFileSync(join(profile, 'tiles.json'), 'utf8')).hidden ?? []).length === 1, 4000));
  }
  await app.close();

  app = await launch();
  ui = await uiOf();
  await ui.click('#address');
  await ui.fill('#address', `${base}/zoom`);
  await ui.press('#address', 'Enter');
  check('Gespeicherter Zoom gilt nach Neustart', await waitFor(() => app.evaluate(() => Math.round(globalThis.aurumDebug.hub.windows[0].currentTab().contents.getZoomFactor() * 100) === 125), 8000));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
void other;
void writeFileSync;
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
