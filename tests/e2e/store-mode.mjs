import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-store-'));
const shared = join(homedir(), '.aurum');
const existed = existsSync(shared);
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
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

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-store-test'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const server = await waitFor(() => existsSync(join(shared, 'aurum-mcp.mjs')) && readFileSync(join(shared, 'aurum-mcp.mjs')).length > 100000, 10000);
  check('MCP-Server nach ~/.aurum kopiert', !!server);
  const shown = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].settingsState().mcpServer);
  check('Prompt zeigt den kopierten Server', shown === join(shared, 'aurum-mcp.mjs'), shown);
  const pid = await app.evaluate(async () => {
    globalThis.aurumDebug.hub.control.start();
    await new Promise((r) => setTimeout(r, 500));
    return process.pid;
  });
  const info = await waitFor(() => JSON.parse(readFileSync(join(shared, 'mcp.json'), 'utf8')));
  check('Verbindungsdatei in ~/.aurum mit eigener Prozess-ID', info && info.pid === pid && info.pipe && info.token, JSON.stringify(info));
  const state = await app.evaluate(async () => {
    await globalThis.aurumDebug.hub.checkDefault();
    return globalThis.aurumDebug.hub.defaultBrowser;
  });
  check('Standardbrowser-Status ohne Registry-Registrierung bestimmbar', state === 'yes' || state === 'no', state);
  await app.evaluate(() => globalThis.aurumDebug.hub.control.stop());
  check('Ausschalten entfernt die Verbindungsdatei', await waitFor(() => !existsSync(join(shared, 'mcp.json')), 5000));
} catch (error) {
  check('Ablauf ohne Ausnahme', false, error.stack ?? error.message);
} finally {
  await app.close().catch(() => {});
  try {
    rmSync(work, { recursive: true, force: true });
    if (!existed) rmSync(shared, { recursive: true, force: true });
  } catch {}
}
const passed = checks.filter(Boolean).length;
console.log(`${passed}/${checks.length} bestanden`);
process.exit(passed === checks.length ? 0 : 1);
