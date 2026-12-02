import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-open-link-'));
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
    await sleep(80);
  }
  return null;
}

const server = createServer((req, res) => {
  const name = req.url.slice(1) || 'start';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Seite ${name}</title><body style="background:#fff"><p>Seite ${name}</p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const baseArgs = [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'];
const launch = (url) => electron.launch({ executablePath: require('electron'), args: url ? [...baseArgs, url] : baseArgs, cwd: root, colorScheme: null });
const openFromOutside = (url) =>
  new Promise((resolve) => {
    const child = spawn(require('electron'), [...baseArgs, url], { cwd: root, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

const view = (app) =>
  app.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows().sort((a, b) => a.id - b.id)[0];
    const shell = globalThis.aurumDebug.hub.windows.find((item) => item.win === win);
    const [width, height] = win.getContentSize();
    const tab = shell.currentTab();
    return {
      minimized: win.isMinimized(),
      width,
      height,
      ui: shell.ui.getBounds(),
      page: tab.view ? tab.view.getBounds() : null,
      url: tab.currentUrl,
      tabs: shell.tabList().length,
      compact: shell.state().compact,
    };
  });
const painted = (s) =>
  !s.minimized &&
  s.width > 0 &&
  s.ui.width === s.width &&
  s.ui.height === s.height &&
  !!s.page &&
  s.page.width > 200 &&
  s.page.height > 200 &&
  !s.compact;

let app = null;
let cold = null;
try {
  app = await launch(`${base}/kalt`);
  await waitFor(async () => (await view(app)).url.startsWith(`${base}/kalt`), 15000);
  let state = await view(app);
  check('Kaltstart mit Link oeffnet die Seite', state.url.startsWith(`${base}/kalt`), state.url);
  check('Kaltstart mit Link: Oberflaeche und Seite haben volle Groesse', painted(state), JSON.stringify(state));

  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 10000);
  check('Oberflaeche geladen', !!ui);

  await openFromOutside(`${base}/laufend`);
  state = await waitFor(async () => {
    const s = await view(app);
    return s.url.startsWith(`${base}/laufend`) ? s : null;
  });
  check('Link bei laufendem Aurum oeffnet neuen Tab', !!state, JSON.stringify(await view(app)));
  check('Link bei laufendem Aurum: volle Groesse', state && painted(state), JSON.stringify(state));

  for (let round = 1; round <= 3; round++) {
    await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].minimize());
    await waitFor(async () => (await view(app)).minimized, 4000);
    const before = await view(app);
    await openFromOutside(`${base}/minimiert-${round}`);
    state = await waitFor(async () => {
      const s = await view(app);
      return s.url.startsWith(`${base}/minimiert-${round}`) && !s.minimized ? s : null;
    });
    check(`Runde ${round}: Link bei minimiertem Fenster holt es zurueck`, !!state, JSON.stringify(await view(app)));
    await sleep(300);
    state = await view(app);
    check(`Runde ${round}: Oberflaeche nicht auf 0 geschrumpft (kein Schwarzbild)`, painted(state), JSON.stringify(state));
    check(`Runde ${round}: genau ein neuer Tab`, state.tabs === before.tabs + 1, `${before.tabs} -> ${state.tabs}`);
  }

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].minimize());
  await waitFor(async () => (await view(app)).minimized, 4000);
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].restore());
  state = await waitFor(async () => {
    const s = await view(app);
    return !s.minimized ? s : null;
  });
  check('Minimieren und Wiederherstellen ohne Link: volle Groesse', state && painted(state), JSON.stringify(state));

  const shot = await Promise.race([ui.screenshot(), sleep(8000).then(() => Buffer.alloc(0))]);
  check('Oberflaeche zeichnet nach dem Wiederherstellen', shot.length > 2000, shot.length);

  await app.close();
  app = null;

  for (let round = 1; round <= 3; round++) {
    cold = await launch(`${base}/neustart-${round}`);
    state = await waitFor(async () => {
      const s = await view(cold);
      return s.url.startsWith(`${base}/neustart-${round}`) ? s : null;
    }, 15000);
    check(`Neustart ${round} mit Link und Sitzung: Seite aktiv, volle Groesse`, state && painted(state), JSON.stringify(state ?? (await view(cold))));
    await cold.close();
    cold = null;
  }
} catch (error) {
  check('Ablauf ohne Ausnahme', false, error?.stack ?? error);
} finally {
  await app?.close().catch(() => {});
  await cold?.close().catch(() => {});
  server.close();
  await sleep(500);
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}

const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} ok`);
process.exit(failed ? 1 : 0);
