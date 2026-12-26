import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-vollbild-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + JSON.stringify(detail) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(50);
  }
  return null;
}

const server = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Video</title><div id="v">Video</div>'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const state = () => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  return { window: w.win.isFullScreen(), bars: w.ui.getVisible(), tabs: w.tabList().length };
});
const video = () => app.windows().find((p) => p.url() === `${base}/video`);
const inFullscreen = () => video().evaluate(() => !!document.fullscreenElement);
const watch = async () => {
  await app.evaluate(async ({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((x) => x.getURL() === url);
    await wc.executeJavaScript("document.getElementById('v').requestFullscreen()", true);
  }, `${base}/video`);
  return waitFor(async () => { const s = await state(); return s.window && !s.bars && (await inFullscreen()); });
};
const open = (url) => app.evaluate(async (_e, u) => { await globalThis.aurumDebug.hub.windows[0].openFromHost(u, true); }, url);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(() => {
    const { win } = globalThis.aurumDebug.hub.windows[0];
    win.setOpacity(0);
    win.setIgnoreMouseEvents(true);
  });
  await ui.evaluate((u) => window.aurum.navigate(u), `${base}/video`);
  await waitFor(() => video());
  check('Video geht ins Vollbild', await watch(), await state());

  await open(`${base}/neu`);
  check('Neuer Tab beendet das Vollbild des Fensters', await waitFor(async () => { const s = await state(); return !s.window && s.bars && s.tabs === 2; }, 3000), await state());
  check('Video selbst ist nicht mehr im Vollbild', await waitFor(async () => !(await inFullscreen()), 3000));

  await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; w.activate(w.tabList()[0]); });
  await sleep(300);
  check('Zurueck beim Video bleibt das Fenster normal', await state().then((s) => !s.window && s.bars), await state());
  check('Video kann danach wieder ins Vollbild', await watch(), await state());
  await video().evaluate(() => document.exitFullscreen());
  check('Vollbild normal beenden geht weiter', await waitFor(async () => { const s = await state(); return !s.window && s.bars; }, 3000), await state());

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].setChromeHidden(true, true));
  await waitFor(async () => (await state()).window);
  await app.evaluate(() => { const w = globalThis.aurumDebug.hub.windows[0]; w.activate(w.tabList()[1]); });
  await sleep(400);
  check('Selbst gewaehltes Vollbild (F11) bleibt beim Tabwechsel', await state().then((s) => s.window && !s.bars), await state());
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
