import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-spell-'));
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
    await sleep(80);
  }
  return null;
}

const TEXT = 'Das ist ein Tesst mit Fehlern. ';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="de"><title>Schreiben</title><body style="margin:0"><textarea id="t" lang="de" spellcheck="true" style="display:block;width:600px;height:200px;font:20px/28px monospace;padding:10px;border:0;margin:0"></textarea><input id="pw" type="password">');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });

const prepare = () => app.evaluate((_e, target) => {
  const tab = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target);
  const wc = tab.view.webContents;
  wc.removeAllListeners('context-menu');
  globalThis.__spell = [];
  wc.on('context-menu', (_event, params) => globalThis.__spell.push({ word: params.misspelledWord, suggestions: params.dictionarySuggestions, editable: params.isEditable }));
  return true;
}, site);
const type = (text) => app.evaluate(async (_e, [target, value]) => {
  const wc = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target).view.webContents;
  wc.focus();
  await wc.executeJavaScript("(() => { const t = document.getElementById('t'); t.value = ''; t.focus(); })()", true);
  for (const char of value) {
    wc.sendInputEvent({ type: 'char', keyCode: char });
    await new Promise((r) => setTimeout(r, 25));
  }
}, [site, text]);
const rightClick = async (column) => {
  await app.evaluate((_e, [target, x]) => {
    const wc = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target).view.webContents;
    globalThis.__spell.length = 0;
    wc.sendInputEvent({ type: 'mouseDown', button: 'right', x, y: 24, clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', button: 'right', x, y: 24, clickCount: 1 });
  }, [site, 10 + column * 12 + 6]);
  return waitFor(() => app.evaluate(() => globalThis.__spell[0] ?? null), 4000);
};
const value = () => app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target).view.webContents.executeJavaScript("document.getElementById('t').value", true), site);
const spell = () => app.evaluate(({ session }) => ({ on: session.defaultSession.isSpellCheckerEnabled(), languages: session.defaultSession.getSpellCheckerLanguages(), privateOn: session.fromPartition('aurum-private-tabs').isSpellCheckerEnabled() }));

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const first = await spell();
  console.log(`     Sprachen: ${first.languages.join(', ')}`);
  check('Rechtschreibpruefung ist an', first.on && first.privateOn, JSON.stringify(first));
  check('Deutsch und Englisch gewaehlt, je Sprache nur einmal', first.languages.some((code) => code.startsWith('de')) && first.languages.some((code) => code.startsWith('en')) && new Set(first.languages.map((code) => code.split('-')[0])).size === first.languages.length, JSON.stringify(first.languages));

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  check('Seite geladen', await waitFor(() => app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].tabList().some((t) => t.view && t.view.webContents.getURL() === target && !t.loading), site)));
  await sleep(500);
  await prepare();
  await type(TEXT);
  check('Text getippt', (await value()) === TEXT, await value());
  const ready = await waitFor(async () => {
    const probe = await rightClick(5);
    if (probe && probe.word === '') return probe;
    await type(TEXT);
    await sleep(700);
    return null;
  }, 40000);
  check('Richtiges Wort bleibt unmarkiert', !!ready);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1100, 520));
  await sleep(700);
  const image = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2200, height: 1040 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (image) writeFileSync(join(root, 'tests', 'e2e', 'out', 'rechtschreibung.png'), Buffer.from(image, 'base64'));
  const hit = await waitFor(async () => {
    const found = await rightClick(14);
    return found && found.word ? found : null;
  }, 12000);
  check('Falsch geschriebenes Wort wird erkannt', hit?.word === 'Tesst' && hit.editable, JSON.stringify(hit));
  check('Vorschlaege enthalten das richtige Wort', hit?.suggestions?.includes('Test'), JSON.stringify(hit?.suggestions));
  await app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target).view.webContents.replaceMisspelling('Test'), site);
  check('Vorschlag ersetzt das Wort', await waitFor(async () => (await value()).startsWith('Das ist ein Test mit')), await value());

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#spelling', { state: 'attached' });
  check('Schalter steht auf an', (await settings.getAttribute('#spelling', 'aria-checked')) === 'true');
  await reveal(settings, 'spelling');
  await settings.click('#spelling');
  check('Ausschalten wird gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).spelling === false, 4000));
  check('Ausschalten wirkt sofort, auch fuer private Tabs', await waitFor(async () => {
    const now = await spell();
    return !now.on && !now.privateOn;
  }));
  await reveal(settings, 'spelling');
  await settings.click('#spelling');
  const bdic = existsSync(join(profile, 'Dictionaries')) ? readdirSync(join(profile, 'Dictionaries')) : [];
  console.log(`     Geladene Woerterbuch-Dateien im Profil: ${bdic.length ? bdic.join(', ') : 'keine'}`);
  check('Wieder einschalten wirkt sofort', await waitFor(async () => (await spell()).on && JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).spelling === true));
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
