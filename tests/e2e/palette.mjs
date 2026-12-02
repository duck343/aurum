import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-palette-'));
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
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Seite ${name}</title><p>${name}</p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const keys = (code, modifiers) => app.evaluate(({ webContents }, [c, m]) => {
  const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('http'));
  wc.sendInputEvent({ type: 'keyDown', keyCode: c, modifiers: m });
  wc.sendInputEvent({ type: 'keyUp', keyCode: c, modifiers: m });
}, [code, modifiers]);
const activeTitle = (ui) => ui.$eval('#tabs .tab[aria-selected="true"]', (n) => n.textContent).catch(() => '');
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  for (const [i, name] of ['eins', 'zwei', 'drei'].entries()) {
    if (i) { await ui.click('#new-tab'); await sleep(150); }
    await go(`${site}${name}`);
    await waitFor(() => app.windows().find((p) => p.url() === `${site}${name}`));
  }
  await sleep(300);
  await keys('K', ['control']);
  check('Strg+K oeffnet die Befehlsleiste mit Fokus', await waitFor(async () => (await ui.isVisible('#palette')) && (await ui.evaluate(() => document.activeElement?.id === 'palette-input'))));
  await ui.keyboard.type('zwei');
  const first = await ui.textContent('#palette-item-0');
  check('Suche findet den Tab zuerst', first?.includes('Seite zwei'), first);
  await sleep(200);
  await ui.screenshot({ path: join(outDir, 'befehlsleiste.png') }).catch(() => {});
  await ui.keyboard.press('Enter');
  check('Enter wechselt zum Tab', await waitFor(async () => (await activeTitle(ui)).includes('Seite zwei')), await activeTitle(ui));
  check('Leiste schliesst danach', !(await ui.isVisible('#palette')));
  await keys('K', ['control']);
  await waitFor(() => ui.isVisible('#palette'));
  await ui.keyboard.type('verlauf');
  await ui.keyboard.press('Enter');
  check('Befehl "Verlauf" oeffnet das Verlaufspanel', await waitFor(() => ui.isVisible('#panel-list')));
  await ui.keyboard.press('Escape');
  await keys('A', ['control', 'shift']);
  await waitFor(() => ui.isVisible('#palette'));
  const tabsOnly = await ui.$$eval('#palette-list .palette-row', (rows) => rows.map((r) => r.textContent));
  check('Strg+Umschalt+A zeigt nur Tabs', tabsOnly.length === 3 && tabsOnly.every((t) => t.includes('Seite')), JSON.stringify(tabsOnly));
  await ui.keyboard.press('ArrowDown');
  await ui.keyboard.press('ArrowDown');
  await ui.keyboard.press('Enter');
  check('Pfeiltasten waehlen, Enter wechselt', await waitFor(async () => (await activeTitle(ui)).includes('Seite drei')), await activeTitle(ui));
  await keys('K', ['control']);
  await waitFor(() => ui.isVisible('#palette'));
  await ui.keyboard.type(`${site}vier`);
  const last = await ui.$$eval('#palette-list .palette-row', (rows) => rows.at(-1)?.textContent ?? '');
  check('Freier Text wird als Adresse angeboten', last.includes('öffnen oder suchen'), last);
  await ui.keyboard.press('Enter');
  check('Adresse wird geoeffnet', await waitFor(() => app.windows().find((p) => p.url() === `${site}vier`)));
  await keys('K', ['control']);
  await waitFor(() => ui.isVisible('#palette'));
  await ui.keyboard.press('Escape');
  check('Esc schliesst die Leiste', await waitFor(async () => !(await ui.isVisible('#palette'))));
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
