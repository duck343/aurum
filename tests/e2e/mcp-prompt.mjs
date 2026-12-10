import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-mcp-prompt-'));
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
    await sleep(80);
  }
  return null;
}

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('werkzeuge'));
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  check('Einstellungen offen', !!page);
  const title = await waitFor(() => page.evaluate(() => document.querySelector('#werkzeuge .section-title')?.textContent));
  check('Abschnitt heisst Aurum MCP', title === 'Aurum MCP', title);
  const nav = await page.evaluate(() => [...document.querySelectorAll('.nav-link')].map((link) => link.textContent));
  check('Navigation nennt Aurum MCP', nav.includes('Aurum MCP'), JSON.stringify(nav));
  const prompt = await waitFor(() => page.evaluate(() => document.getElementById('mcp-prompt')?.textContent));
  const server = /node "([^"]+)"/.exec(prompt ?? '')?.[1] ?? '';
  check('Prompt ist allgemein: Befehl und mcpServers-JSON', prompt?.includes('"mcpServers"') && prompt.includes('"command": "node"') && !/claude mcp|codex mcp/i.test(prompt), prompt);
  const json = /\{\s*"mcpServers"[\s\S]*?\n\}/.exec(prompt ?? '')?.[0] ?? '';
  let parsed = null;
  try { parsed = JSON.parse(json); } catch {}
  check('JSON im Prompt ist gueltig und nennt den Serverpfad', parsed?.mcpServers?.aurum?.args?.[0] === server, json);
  check('Kopierknopf sitzt oben rechts im Textfeld', await page.evaluate(() => {
    const box = document.getElementById('mcp-prompt')?.getBoundingClientRect();
    const btn = document.getElementById('mcp-prompt-copy')?.getBoundingClientRect();
    return !!box && !!btn && btn.width <= 40 && btn.right <= box.right && box.right - btn.right < 20 && btn.top - box.top < 12;
  }));
  check('Prompt nennt alle zehn Werkzeuge', ['aurum_fetch', 'aurum_eval', 'aurum_tabs', 'aurum_open', 'aurum_read', 'aurum_act', 'aurum_screenshot', 'aurum_tab', 'aurum_windows', 'aurum_window'].every((name) => prompt?.includes(name)));
  check('Prompt nennt Regeln zu Kaeufen und Passwoertern', /Passw/.test(prompt ?? '') && /frag/i.test(prompt ?? ''));
  check('Serverpfad im Prompt existiert', server.endsWith('aurum-mcp.mjs') && existsSync(server), server);
  await reveal(page, 'werkzeuge');
  await reveal(page, 'mcp-prompt-copy');
  await page.click('#mcp-prompt-copy');
  const copied = await waitFor(() => app.evaluate(({ clipboard }) => clipboard.readText()).then((text) => (text === prompt ? text : null)));
  check('Kopieren legt den Prompt in die Zwischenablage', !!copied);
  check('Knopf bestaetigt Kopieren', (await waitFor(() => page.evaluate(() => document.getElementById('mcp-prompt-copy')?.classList.contains('is-done') && document.getElementById('mcp-prompt-copy')?.getAttribute('aria-label') === 'Kopiert'))) === true);
  await sleep(300);
  const data = await app.evaluate(async ({ desktopCapturer }) => {
    const win = globalThis.aurumDebug.hub.windows[0].win;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, 'mcp-prompt.png'), Buffer.from(data, 'base64'));
} catch (error) {
  check('Ablauf ohne Ausnahme', false, error.stack ?? error.message);
} finally {
  await app.close().catch(() => {});
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const passed = checks.filter(Boolean).length;
console.log(`${passed}/${checks.length} bestanden`);
process.exit(passed === checks.length ? 0 : 1);
