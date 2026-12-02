import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-narrow-'));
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
    await sleep(60);
  }
  return null;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Wetter</title><body><h1>Wetter</h1>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/weatherforecast`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const shot = async (name) => {
  await sleep(300);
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
const measure = (ui, everything) => ui.evaluate((all) => {
  if (all) for (const id of ['zoom', 'translate', 'reader', 'bookmark', 'key', 'media-button', 'downloads-button', 'private-badge', 'shields', 'ext-button', 'remote']) document.getElementById(id).hidden = false;
  if (all) document.getElementById('zoom').textContent = '125 %';
  const bar = document.getElementById('bar');
  const edge = bar.getBoundingClientRect();
  const limit = edge.right - 150;
  const box = (node) => {
    const rect = node.getBoundingClientRect();
    return { id: node.id || node.className, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) };
  };
  const shown = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  const items = Array.from(bar.children).filter((node) => node.id !== 'progress' && shown(node)).map(box);
  const address = document.getElementById('address-form');
  const outer = address.getBoundingClientRect();
  const inner = Array.from(address.children).filter(shown).map(box);
  const problems = [];
  for (let index = 1; index < items.length; index += 1) {
    if (items[index].left < items[index - 1].right - 1) problems.push(`${items[index - 1].id} ueberlappt ${items[index].id}`);
  }
  for (let index = 1; index < inner.length; index += 1) {
    if (inner[index].left < inner[index - 1].right - 1) problems.push(`in der Adresse: ${inner[index - 1].id} ueberlappt ${inner[index].id}`);
  }
  for (const item of inner) if (item.left < Math.round(outer.left) - 1 || item.right > Math.round(outer.right) + 1) problems.push(`${item.id} ragt aus der Adresse`);
  const last = items[items.length - 1];
  if (last && last.right > Math.round(limit) + 1) problems.push(`${last.id} ragt unter die Fensterknoepfe`);
  const field = document.querySelector('.address-field').getBoundingClientRect();
  const warn = document.querySelector('.security-warn');
  const label = document.getElementById('security-label');
  return { warned: warn.getClientRects().length > 0 || label.getClientRects().length > 0, problems, field: Math.round(field.width), bar: Math.round(edge.width), ids: items.map((item) => item.id), inner: inner.map((item) => item.id), menu: items.some((item) => item.id === 'menu-toggle'), back: items.some((item) => item.id === 'back'), reload: items.some((item) => item.id === 'reload'), remote: items.find((item) => item.id === 'remote')?.width ?? 0 };
}, everything);

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Wetter'));
  await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    hub.mcpStatus = 'connected';
    hub.pushAll();
  });
  await waitFor(() => ui.isVisible('#remote'));
  check('Anzeige liest sich weiter als "MCP verbunden"', (await ui.textContent('#remote')) === 'MCP verbunden', await ui.textContent('#remote'));

  for (const width of [1400, 1100, 900, 800, 720, 640, 560]) {
    await app.evaluate(({ BaseWindow }, w) => BaseWindow.getAllWindows()[0].setContentSize(w, 700), width);
    await sleep(500);
    const real = await measure(ui, false);
    check(`Breite ${width}: nichts ueberlappt (wie im Alltag)`, real.problems.length === 0, JSON.stringify(real));
    check(`Breite ${width}: Adresse bleibt lesbar`, real.field >= 90, JSON.stringify(real));
    check(`Breite ${width}: Hinweis auf die unsichere Verbindung bleibt sichtbar`, real.warned, JSON.stringify(real));
    if (width === 560) await shot('leiste-schmal-560.png');
    if (width === 720) await shot('leiste-schmal-720.png');
    await measure(ui, true);
    await sleep(150);
    const full = await measure(ui, true);
    check(`Breite ${width}: nichts ueberlappt mit allen Symbolen`, full.problems.length === 0, JSON.stringify(full));
    check(`Breite ${width}: Zurueck, Neu laden und Menue bleiben erreichbar`, full.menu && full.back && full.reload && full.field >= 60 && full.warned, JSON.stringify(full));
    if (width === 560) await shot('leiste-schmal-560-alles.png');
    await app.evaluate(() => globalThis.aurumDebug.hub.pushAll());
    await sleep(150);
  }
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1400, 700));
  await sleep(500);
  const wide = await measure(ui, false);
  check('Breites Fenster zeigt die Anzeige ausgeschrieben', wide.remote > 80 && wide.inner.includes('security') && wide.inner.includes('bookmark'), JSON.stringify(wide));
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
