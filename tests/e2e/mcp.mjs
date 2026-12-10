import { _electron as electron } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-mcp-'));
const profile = join(work, 'p');
mkdirSync(outDir, { recursive: true });

const checks = [];
const timings = {};
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 260) : ''}`);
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
  const url = new URL(req.url, 'http://x');
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/neu') return html('<!doctype html><title>Neues Fenster</title><p>Neu</p>');
  if (url.pathname === '/zwei') return html('<!doctype html><title>Zweite Seite</title><p>Zwei</p><div style="height:4000px"></div><input id="feld">');
  html(`<!doctype html><title>Formular</title>
<h1>Kontakt</h1>
<label for="name">Name</label> <input id="name" value="alt">
<label for="farbe">Farbe</label> <select id="farbe"><option value="r">Rot</option><option value="g">Gruen</option></select>
<button id="save" onclick="document.getElementById('out').textContent = 'Gespeichert: ' + document.getElementById('name').value + ' ' + document.getElementById('farbe').value">Speichern</button>
<button onclick="window.open('/neu')">Fenster</button>
<p id="out"></p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const page = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-mcp-test'], cwd: root, colorScheme: null });
const mcpFile = join(profile, 'mcp.json');
let client;
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  check('Aurum legt Verbindungsdatei an', await waitFor(() => existsSync(mcpFile), 6000));

  const bad = await new Promise((resolve) => {
    const info = JSON.parse(readFileSync(mcpFile, 'utf8'));
    const socket = net.connect(info.pipe, () => socket.write(`${JSON.stringify({ token: 'falsch' })}\n${JSON.stringify({ id: 1, method: 'tabs' })}\n`));
    let got = '';
    socket.on('data', (d) => { got += d; });
    socket.on('close', () => resolve(got));
    socket.on('error', () => resolve(got));
  });
  check('Falsches Passwort wird abgewiesen', bad === '', bad);

  client = new Client({ name: 'aurum-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'dist', 'mcp', 'aurum-mcp.mjs')], env: { ...process.env, AURUM_MCP_FILE: mcpFile }, cwd: root }));
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  check('Zehn Werkzeuge angeboten', tools.join(',') === 'aurum_act,aurum_eval,aurum_fetch,aurum_open,aurum_read,aurum_screenshot,aurum_tab,aurum_tabs,aurum_window,aurum_windows', tools.join(','));

  const timed = async (name, args) => {
    const t0 = performance.now();
    const result = await client.callTool({ name, arguments: args });
    (timings[name] ??= []).push(Math.round(performance.now() - t0));
    return result;
  };
  const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');

  const wrong = await client.callTool({ name: 'aurum_open', arguments: { url: page, newTab: true } }).catch((error) => ({ isError: true, content: [{ type: 'text', text: String(error.message ?? error) }] }));
  check('Unbekannter Parameter wird klar abgelehnt', wrong.isError && textOf(wrong).includes('newTab'), textOf(wrong));
  const local = await client.callTool({ name: 'aurum_open', arguments: { url: 'file:///C:/Windows/win.ini' } }).catch((error) => ({ isError: true, content: [{ type: 'text', text: String(error.message ?? error) }] }));
  check('Lokale Dateien sind per MCP gesperrt', local.isError && textOf(local).includes('gesperrt'), textOf(local));
  const dead = textOf(await timed('aurum_open', { url: 'http://127.0.0.1:1/' }));
  check('Nicht erreichbare Seite wird als Fehler gemeldet', dead.includes('Page failed to load'), dead);
  const opened = await timed('aurum_open', { url: page, in_place: true });
  check('aurum_open laedt die Seite', textOf(opened).includes('Formular'), textOf(opened));
  check('Anzeige "MCP verbunden" sichtbar', await waitFor(async () => (await ui.isVisible('#remote')) && (await ui.textContent('#remote')) === 'MCP verbunden', 3000));

  const read = textOf(await timed('aurum_read', { mode: 'both' }));
  check('aurum_read liefert Text und Elemente', read.includes('Kontakt') && /\[\d+\] button "Speichern"/.test(read) && /\[\d+\] textfeld "Name" wert="alt"/.test(read), read);
  const ref = Number(/\[(\d+)\] button "Speichern"/.exec(read)?.[1]);

  const act = await timed('aurum_act', {
    steps: [
      { action: 'type', match: 'Name', text: 'Ada Lovelace' },
      { action: 'select', selector: '#farbe', value: 'Gruen' },
      { action: 'click', ref },
      { action: 'wait', wait_text: 'Gespeichert' },
    ],
  });
  const actText = textOf(act);
  check('aurum_act tippt, waehlt und klickt in einem Aufruf', !act.isError && actText.includes('4 ok'), actText);
  const result = textOf(await timed('aurum_read', { mode: 'text' }));
  check('Ergebnis auf der Seite angekommen', result.includes('Gespeichert: Ada Lovelace g'), result);

  const popup = await timed('aurum_act', { steps: [{ action: 'click', match: 'Fenster' }, { action: 'wait', ms: 800 }] });
  const tabs = textOf(await timed('aurum_tabs', {}));
  check('Klick des Werkzeugs zaehlt als echte Eingabe (Popup erlaubt)', !popup.isError && tabs.includes('Neues Fenster'), tabs);

  const bad2 = await timed('aurum_act', { steps: [{ action: 'click', match: 'Gibt es nicht' }] });
  check('Fehlender Knopf liefert klare Fehlermeldung', bad2.isError && textOf(bad2).includes('Element nicht gefunden'), textOf(bad2));

  const shot = await timed('aurum_screenshot', { max_width: 960 });
  const image = shot.content.find((c) => c.type === 'image');
  check('aurum_screenshot liefert ein Bild', image && image.data.length > 2000, JSON.stringify(shot.content.map((c) => c.type)));
  const tabIds = (await app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((w) => w.tabList().map((t) => t.id))));
  const started = Date.now();
  const many = await Promise.all([...tabIds, ...tabIds, ...tabIds].slice(0, 6).map((tab) => client.callTool({ name: 'aurum_screenshot', arguments: { tab, max_width: 480 } }).catch((error) => ({ isError: true, content: [{ type: 'text', text: String(error) }] }))));
  check('Parallele Bildschirmfotos kommen alle an', many.every((r) => !r.isError && r.content.some((c) => c.type === 'image')) && Date.now() - started < 20000, JSON.stringify(many.map((r) => r.isError)) + ' ' + (Date.now() - started));
  if (image) writeFileSync(join(outDir, 'mcp-screenshot.jpg'), Buffer.from(image.data, 'base64'));

  const nav = textOf(await timed('aurum_act', { steps: [{ action: 'navigate', url: `${page}zwei` }, { action: 'scroll', dy: 900 }, { action: 'back' }, { action: 'forward' }, { action: 'reload' }, { action: 'type', selector: '#feld', text: 'abc' }, { action: 'key', keys: 'Backspace ctrl+a' }] }));
  check('aurum_act navigate, scroll, back, forward, reload, key', nav.includes('7 ok') && nav.includes('Zweite Seite'), nav);
  const scrolled = textOf(await timed('aurum_read', { mode: 'text' }));
  check('aurum_read nach den Schritten auf der zweiten Seite', scrolled.includes('Zwei'), scrolled);

  const tabsList = textOf(await timed('aurum_tabs', {}));
  const firstTab = Number(/\[(\d+)\] window \d+ \| Formular|\[(\d+)\] window/.exec(tabsList)?.[1] ?? /\[(\d+)\]/.exec(tabsList)?.[1]);
  check('aurum_tabs nennt das Fenster je Tab', /\[\d+\] window \d+ \|/.test(tabsList), tabsList);
  const newTab = textOf(await timed('aurum_open', { url: `${page}neu`, new_tab: true }));
  const newId = Number(/\[(\d+)\]/.exec(newTab)?.[1]);
  check('aurum_open new_tab oeffnet einen weiteren Tab', newTab.includes('Neues Fenster') && newId > 0, newTab);
  const activeOf = (list) => Number(/^\* \[(\d+)\]/m.exec(list)?.[1]);
  const before = activeOf(tabsList);
  const afterOpen = textOf(await timed('aurum_tabs', {}));
  check('aurum_open laesst den Tab des Nutzers vorne', activeOf(afterOpen) === before && before !== newId, afterOpen);
  const background = await timed('aurum_screenshot', { tab: newId, max_width: 640 });
  const bgImage = background.content.find((c) => c.type === 'image');
  const afterShot = textOf(await timed('aurum_tabs', {}));
  check('aurum_screenshot eines Hintergrund-Tabs liefert ein Bild', bgImage && bgImage.data.length > 2000, textOf(background));
  check('aurum_screenshot wechselt nicht den Tab', activeOf(afterShot) === before, afterShot);
  if (bgImage) writeFileSync(join(outDir, 'mcp-screenshot-hintergrund.jpg'), Buffer.from(bgImage.data, 'base64'));
  const shown = textOf(await timed('aurum_open', { url: `${page}zwei`, show: true }));
  const shownId = Number(/\[(\d+)\]/.exec(shown)?.[1]);
  check('aurum_open show holt den Tab nach vorn', activeOf(textOf(await timed('aurum_tabs', {}))) === shownId, shown);
  await timed('aurum_tab', { tab: shownId, action: 'close' });
  await timed('aurum_tab', { tab: before, action: 'activate' });
  for (const action of ['reload', 'back', 'forward', 'activate']) {
    const r = await timed('aurum_tab', { tab: newId, action });
    check(`aurum_tab ${action}`, !r.isError, textOf(r));
  }
  const closedTab = textOf(await timed('aurum_tab', { tab: newId, action: 'close' }));
  check('aurum_tab close schliesst den Tab', closedTab.includes(`closed [${newId}]`) && !textOf(await timed('aurum_tabs', {})).includes(`[${newId}]`), closedTab);

  const opened2 = textOf(await timed('aurum_open', { url: `${page}zwei`, new_window: true }));
  check('aurum_open new_window oeffnet ein neues Fenster', opened2.includes('Zweite Seite') && await waitFor(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length === 2)), opened2);
  const winText = textOf(await timed('aurum_windows', {}));
  const winIds = [...winText.matchAll(/window (\d+)/g)].map((m) => Number(m[1]));
  check('aurum_windows listet beide Fenster mit Tabs', winIds.length === 2 && winText.includes('Zweite Seite') && winText.includes('Formular'), winText);
  const w3 = textOf(await timed('aurum_window', { action: 'open', url: `${page}neu` }));
  const w3id = Number(/opened window (\d+)/.exec(w3)?.[1]);
  check('aurum_window open oeffnet ein Fenster mit Adresse', w3id > 0 && w3.includes('Neues Fenster') && await waitFor(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length === 3)), w3);
  const focus = textOf(await timed('aurum_window', { action: 'focus', window: winIds[0] }));
  check('aurum_window focus', focus.includes(`focused window ${winIds[0]}`), focus);
  const focusedNow = textOf(await timed('aurum_windows', {}));
  check('Fokus wechselt auf das gewaehlte Fenster', focusedNow.includes(`* window ${winIds[0]}`), focusedNow);
  const closeW = textOf(await timed('aurum_window', { action: 'close', window: w3id }));
  check('aurum_window close schliesst das Fenster', closeW.includes(`closed window ${w3id}`) && await waitFor(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length === 2)), closeW);
  const missing = await timed('aurum_window', { action: 'close', window: 999999 });
  check('Unbekanntes Fenster liefert klare Fehlermeldung', missing.isError && textOf(missing).includes('Fenster nicht gefunden'), textOf(missing));
  const priv = textOf(await timed('aurum_window', { action: 'private', url: `${page}neu` }));
  const pid = Number(/process (\d+)/.exec(priv)?.[1]);
  check('aurum_window private startet ein privates Fenster', priv.includes('private window') && pid > 0, priv);
  if (pid > 0) {
    await sleep(2500);
    let alive = false;
    try { process.kill(pid, 0); alive = true; } catch {}
    check('Privates Fenster laeuft als eigener Prozess', alive);
    try { process.kill(pid); } catch {}
  }
  void firstTab;

  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 8000);
  await reveal(settings, 'mcp');
  await settings.click('#mcp');
  check('Ausschalten trennt und loescht die Verbindungsdatei', await waitFor(async () => !existsSync(mcpFile) && !(await ui.isVisible('#remote')), 4000));
  const after = await client.callTool({ name: 'aurum_tabs', arguments: {} });
  check('Nach dem Ausschalten verweigert der Server', after.isError && textOf(after).includes('switched off'), textOf(after));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await client?.close().catch(() => {});
  await app.close().catch(() => {});
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
console.log('Antwortzeiten ms', JSON.stringify(timings));
process.exit(failed ? 1 : 0);
