import { _electron as electron } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-fetch-'));
const profile = join(work, 'p');
mkdirSync(profile, { recursive: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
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

const hits = { image: 0, font: 0 };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const html = (body, status = 200) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/bild.png') {
    hits.image++;
    return res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(Buffer.from('89504e470d0a1a0a', 'hex'));
  }
  if (url.pathname === '/schrift.woff2') {
    hits.font++;
    return res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'no-store' }).end('');
  }
  if (url.pathname.startsWith('/firma/')) {
    const n = url.pathname.split('/')[2];
    return html(`<!doctype html><title>Firma ${n}</title><h1>Firma ${n}</h1><p class="mail">kontakt${n}@firma${n}.example</p><img src="/bild.png?${n}">`);
  }
  if (url.pathname === '/spaet') return html(`<!doctype html><title>Spaet</title><div id="x">Lade</div><script>setTimeout(() => { document.getElementById('x').textContent = 'Daten sind da: 42'; }, 1500)</script>`);
  if (url.pathname === '/schlicht') return html('<!doctype html><title>Schlicht</title><h1>Nur Text</h1>');
  if (url.pathname === '/skript') return html('<!doctype html><title>Skript</title><p id="x"></p><script>document.getElementById("x").textContent = "Per Skript"</script>');
  if (url.pathname === '/langsam') return setTimeout(() => html('<!doctype html><p>Rahmen</p>'), 700);
  if (url.pathname === '/daten') return setTimeout(() => res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('Nachgeladen: 42'), Number(url.searchParams.get('ms')));
  if (url.pathname === '/ruhig') return html('<!doctype html><title>Ruhig</title><p id="x">Fertig</p><script>window.bereit = true</script><iframe src="/langsam"></iframe>');
  if (url.pathname === '/nachladen') return html(`<!doctype html><title>Nachladen</title><p id="x">Lade</p><script>onload = () => fetch('/daten?ms=250').then((r) => r.text()).then((t) => { document.getElementById('x').textContent = t; })</script><iframe src="/langsam"></iframe>`);
  if (url.pathname === '/spurlos') return html(`<!doctype html><title>Spurlos</title><p id="x">Lade</p><script>setTimeout(() => { document.getElementById('x').textContent = 'Spaeter Text'; }, 250); document.currentScript.remove()</script>`);
  if (url.pathname === '/dauerleitung') return html(`<!doctype html><title>Dauerleitung</title><p>Steht schon da</p><script>onload = () => fetch('/daten?ms=5000')</script>`);
  if (url.pathname === '/hoch') return html(`<!doctype html><title>Hochladen</title><label for="f">Paket</label><input type="file" id="f" multiple style="display:none"><input type="file" id="g"><p id="out"></p><script>for (const id of ['f', 'g']) document.getElementById(id).onchange = (e) => { document.getElementById('out').textContent = id + ': ' + [...e.target.files].map((x) => x.name + '/' + x.size).join(','); };</script>`);
  if (url.pathname === '/fehlt') return html('<!doctype html><title>Nicht da</title><p>404</p>', 404);
  if (url.pathname === '/dialog') return html(`<!doctype html><title>Dialog</title><p>Mit Popup</p><script>window.open('/firma/9'); onbeforeunload = (e) => { e.preventDefault(); e.returnValue = 'x'; };</script>`);
  html(`<!doctype html><title>Verzeichnis</title>
<style>@font-face { font-family: X; src: url(/schrift.woff2); } body { font-family: X; }</style>
<h1>Verzeichnis</h1>
<ul>${[1, 2, 3, 4, 5, 6].map((n) => `<li><a href="/firma/${n}">Firma ${n}</a></li>`).join('')}</ul>
<a href="/firma/1">Firma 1 doppelt</a>
<table><tr><td>A</td><td>1</td></tr><tr><td>B</td><td>2</td></tr></table>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-mcp-test', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const mcpFile = join(profile, 'mcp.json');
const errors = [];
let client;
const textOf = (r) => (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const tool = async (name, args) => {
  try {
    return await client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: String(error.message ?? error) }] };
  }
};
try {
  await app.evaluate(({ app: electronApp }) => {
    globalThis.__errors = [];
    process.on('uncaughtException', (e) => globalThis.__errors.push(String(e && e.stack || e)));
    void electronApp;
  });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  check('Verbindungsdatei da', await waitFor(() => existsSync(mcpFile), 6000));
  client = new Client({ name: 'aurum-fetch-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'dist', 'mcp', 'aurum-mcp.mjs')], env: { ...process.env, AURUM_MCP_FILE: mcpFile }, cwd: root }));
  const listed = await client.listTools();
  const names = listed.tools.map((t) => t.name);
  check('aurum_fetch und aurum_eval angeboten', names.includes('aurum_fetch') && names.includes('aurum_eval'), names.join(','));
  check('Server erklaert Agenten den Weg', (client.getInstructions?.() ?? '').includes('aurum_fetch'));

  const tabsBefore = await app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((w) => w.tabList()).length);
  const firms = [1, 2, 3, 4, 5, 6].map((n) => `${base}/firma/${n}`);
  const t0 = Date.now();
  const many = await tool('aurum_fetch', { urls: firms, eval: 'document.querySelector(".mail").innerText', extract: 'none' });
  const manyMs = Date.now() - t0;
  const body = textOf(many);
  check('Sechs Seiten parallel gelesen', !many.isError && [1, 2, 3, 4, 5, 6].every((n) => body.includes(`"kontakt${n}@firma${n}.example"`)), body);
  check('Alle mit HTTP 200', (body.match(/HTTP 200/g) ?? []).length === 6, body);
  check('Parallel schneller als nacheinander', manyMs < 6 * 1500, `${manyMs} ms`);
  console.log(`     6 Seiten in ${manyMs} ms`);
  check('Leicht-Modus laedt keine Bilder', hits.image === 0, `${hits.image} Bilder`);
  const tabsAfter = await app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((w) => w.tabList()).length);
  check('Keine Tabs geoeffnet', tabsAfter === tabsBefore, `${tabsBefore} -> ${tabsAfter}`);
  const leftovers = await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((wc) => /\/firma\//.test(wc.getURL())).length);
  check('Unsichtbare Seiten wieder geschlossen', leftovers === 0, `${leftovers} uebrig`);
  check('Keine Agentenseite mehr aktiv', (await app.evaluate(() => globalThis.aurumDebug.hub.agent.active)) === 0);

  const links = await tool('aurum_fetch', { urls: [`${base}/`], extract: 'links' });
  const linkText = textOf(links);
  check('Links eindeutig und absolut', !links.isError && (linkText.match(/\/firma\/1\b/g) ?? []).length === 1 && linkText.includes(`${base}/firma/6`), linkText);
  check('Schriften im Leicht-Modus gesperrt', hits.font === 0, `${hits.font}`);

  const full = await tool('aurum_fetch', { urls: [`${base}/firma/7`], light: false });
  check('Ohne Leicht-Modus kommen Bilder', !full.isError && hits.image === 1, `${hits.image}`);
  check('Text-Auszug enthaelt Inhalt', textOf(full).includes('Firma 7') && textOf(full).includes('kontakt7@firma7.example'), textOf(full));

  const fastest = async (path) => {
    const result = await tool('aurum_fetch', { urls: Array(5).fill(`${base}${path}`), parallel: 1 });
    const times = [...textOf(result).matchAll(/HTTP 200\) (\d+) ms/g)].map((m) => Number(m[1]));
    return { ms: times.length === 5 ? Math.min(...times) : Infinity, text: textOf(result) };
  };
  const plain = await fastest('/schlicht');
  check('Seite ohne Skripte kommt ohne Wartezeit', plain.ms < 250 && plain.text.includes('Nur Text'), `${plain.ms} ms`);
  const script = await fastest('/skript');
  check('Fertige Seite mit Skript wartet nur kurz', script.ms < 440 && script.text.includes('Per Skript'), `${script.ms} ms`);
  const quiet = await fastest('/ruhig');
  check('Ruhe vor dem Ladeende zaehlt mit', quiet.ms < 1000 && quiet.text.includes('Fertig'), `${quiet.ms} ms`);
  const after = await fastest('/nachladen');
  check('Nach dem Laden geholte Daten sind dabei', (after.text.match(/Nachgeladen: 42/g) ?? []).length === 5, after.text);
  const gone = await fastest('/spurlos');
  check('Selbst entferntes Skript gilt nicht als skriptfrei', (gone.text.match(/Spaeter Text/g) ?? []).length === 5, gone.text);
  const open = await fastest('/dauerleitung');
  check('Offene Dauerleitung haelt nicht auf', open.ms < 900 && open.text.includes('Steht schon da'), `${open.ms} ms`);
  console.log(`     schlicht ${plain.ms} ms, skript ${script.ms} ms, ruhig ${quiet.ms} ms, nachladen ${after.ms} ms, dauerleitung ${open.ms} ms`);

  const late = await tool('aurum_fetch', { urls: [`${base}/spaet`], wait_text: 'Daten sind da' });
  check('wait_text wartet auf spaete Daten', textOf(late).includes('Daten sind da: 42'), textOf(late));
  const lateMiss = await tool('aurum_fetch', { urls: [`${base}/spaet`], wait_text: 'kommt nie', timeout_ms: 3000 });
  check('Fehlender Text wird gemeldet', textOf(lateMiss).includes('nicht erschienen'), textOf(lateMiss));

  const mixed = await tool('aurum_fetch', { urls: [`${base}/fehlt`, 'file:///C:/Windows/win.ini', 'http://127.0.0.1:1/'] });
  const mixedText = textOf(mixed);
  check('404 wird als Status gemeldet', mixedText.includes('HTTP 404'), mixedText);
  check('file:// wird abgelehnt', mixedText.includes('Nur http- und https-Adressen'), mixedText);
  check('Nicht erreichbare Seite meldet Fehler', /FAILED http:\/\/127\.0\.0\.1:1\//.test(mixedText), mixedText);

  const popup = await tool('aurum_fetch', { urls: [`${base}/dialog`] });
  check('Popups aus unsichtbaren Seiten werden blockiert', textOf(popup).includes('Mit Popup') && (await app.evaluate(() => globalThis.aurumDebug.hub.windows.flatMap((w) => w.tabList()).length)) === tabsBefore, textOf(popup));

  const broken = await tool('aurum_fetch', { urls: [`${base}/`], eval: 'nichtDa.foo', extract: 'none' });
  check('Fehler im Ausdruck wird gemeldet', textOf(broken).includes('eval:'), textOf(broken));

  await ui.evaluate((u) => window.aurum.navigate(u), `${base}/`);
  await waitFor(async () => (await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().pageTitle)) === 'Verzeichnis', 8000);
  const table = await tool('aurum_eval', { expression: '[...document.querySelectorAll("tr")].map(r => [...r.cells].map(c => c.innerText))' });
  check('aurum_eval liefert Tabelle als JSON', !table.isError && textOf(table).replace(/\s/g, '').includes('[["A","1"],["B","2"]]'), textOf(table));
  const asyncEval = await tool('aurum_eval', { expression: 'new Promise(r => setTimeout(() => r({ ok: document.title }), 50))' });
  check('aurum_eval wartet auf Promise', textOf(asyncEval).includes('"ok": "Verzeichnis"'), textOf(asyncEval));

  const fileA = join(work, 'paket-a.appx');
  const fileB = join(work, 'paket-b.appx');
  writeFileSync(fileA, 'A'.repeat(1234));
  writeFileSync(fileB, 'B'.repeat(99));
  await ui.evaluate((u) => window.aurum.navigate(u), `${base}/hoch`);
  await waitFor(async () => (await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().pageTitle)) === 'Hochladen', 8000);
  const up = await tool('aurum_act', { steps: [{ action: 'upload', selector: '#f', files: [fileA, fileB] }, { action: 'wait', wait_text: 'paket-b' }] });
  const upRead = await tool('aurum_read', { mode: 'text' });
  check('Upload setzt mehrere Dateien in verstecktes Feld', !up.isError && textOf(upRead).includes('f: paket-a.appx/1234,paket-b.appx/99'), textOf(up) + textOf(upRead));
  const upMatch = await tool('aurum_act', { steps: [{ action: 'upload', match: 'Paket', files: [fileB] }, { action: 'wait', wait_text: 'f: paket-b.appx/99' }] });
  check('Upload findet Feld ueber Beschriftung', !upMatch.isError, textOf(upMatch));
  const upOne = await tool('aurum_act', { steps: [{ action: 'upload', selector: '#g', files: [fileA, fileB] }] });
  check('Einzelfeld lehnt zwei Dateien ab', upOne.isError && textOf(upOne).includes('nur eine Datei'), textOf(upOne));
  const upMissing = await tool('aurum_act', { steps: [{ action: 'upload', selector: '#g', files: [join(work, 'fehlt.txt')] }] });
  check('Fehlende Datei wird gemeldet', upMissing.isError && textOf(upMissing).includes('nicht gefunden'), textOf(upMissing));
  const upRelative = await tool('aurum_act', { steps: [{ action: 'upload', selector: '#g', files: ['paket-a.appx'] }] });
  check('Relativer Pfad wird abgelehnt', upRelative.isError && textOf(upRelative).includes('absolut'), textOf(upRelative));
  check('Debugger danach wieder frei', !(await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().contents.debugger.isAttached())));

  const big = await tool('aurum_fetch', { urls: Array.from({ length: 51 }, (_, i) => `${base}/firma/${i}`) });
  check('Mehr als 50 Adressen abgelehnt', big.isError, textOf(big));

  const errs = await app.evaluate(() => globalThis.__errors);
  check('Keine Ausnahmen im Hauptprozess', errs.length === 0, errs.join('\n'));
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
process.exit(failed ? 1 : 0);
