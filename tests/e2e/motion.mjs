import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-motion-'));
mkdirSync(outDir, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    await sleep(80);
  }
  return null;
}

const server = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Seite ${req.url}</title><p>Inhalt ${req.url}</p>`));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const profile = join(work, 'p');
mkdirSync(profile, { recursive: true });
writeFileSync(join(profile, 'settings.json'), '{}');
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const tabCount = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().length);
const capture = async (name) => {
  await sleep(250);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
};

try {
  await app.evaluate(() => {
    globalThis.__mainErrors = [];
    process.on('uncaughtException', (error) => globalThis.__mainErrors.push(String(error?.stack ?? error).slice(0, 300)));
  });
  const ui = await waitFor(() => app.windows().find((page) => page.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.evaluate((url) => window.aurum.openUrl(url, true), `${base}/a`);
  check('Neuer Tab gleitet ein', await waitFor(() => ui.evaluate(() => !!document.querySelector('.tab.is-entering')), 1500));
  for (const path of ['/a', '/a', '/b']) await ui.evaluate((url) => window.aurum.openUrl(url, true), `${base}${path}`);
  await waitFor(async () => (await tabCount()) >= 5);
  const before = await tabCount();
  await ui.evaluate(() => {
    window.__leaving = false;
    new MutationObserver(() => {
      if (document.querySelector('.tab.is-leaving')) window.__leaving = true;
    }).observe(document.getElementById('tabs'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await ui.evaluate(() => window.aurum.command('dedupe'));
  const toast = await waitFor(() => ui.evaluate(() => {
    const action = document.querySelector('#notice .toast-action');
    return action ? document.querySelector('#notice').textContent : null;
  }));
  check('Duplikate schliessen zeigt Meldung mit Rueckgaengig', !!toast && /doppelte Tabs geschlossen/.test(toast) && toast.includes('Rückgängig'), toast);
  check('Geschlossener Tab faltet sich weg statt zu springen', await waitFor(() => ui.evaluate(() => window.__leaving), 1500));
  const afterClose = await tabCount();
  check('Duplikate wurden geschlossen', afterClose === before - 2, `${before} -> ${afterClose}`);
  await capture('motion-rueckgaengig');
  await ui.click('#notice .toast-action');
  check('Rueckgaengig holt die Tabs zurueck', await waitFor(async () => (await tabCount()) === before), String(await tabCount()));
  check('Meldung verschwindet nach Rueckgaengig', await waitFor(() => ui.evaluate(() => !document.querySelector('#notice .toast:not(.is-leaving)'))));

  const xs = () => ui.evaluate(() => ['shields', 'menu-toggle'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().left)).join(','));
  await ui.evaluate(() => { document.getElementById('shields').hidden = false; });
  const steady = await xs();
  await ui.evaluate(() => { document.getElementById('downloads-button').hidden = false; document.getElementById('media-button').hidden = false; });
  const moved = await xs();
  check('Leiste bleibt ruhig, wenn Download- und Musikknopf auftauchen', steady === moved, `${steady} -> ${moved}`);
  await ui.evaluate(() => { document.getElementById('downloads-button').hidden = true; document.getElementById('media-button').hidden = true; });

  await ui.evaluate(() => window.aurum.command('find'));
  await ui.waitForSelector('#find', { state: 'visible' });
  await ui.fill('#find', 'zzzkeintrefferzzz');
  check('Suche ohne Treffer wackelt und faerbt sich', await waitFor(() => ui.evaluate(() => document.getElementById('find-form').classList.contains('is-miss'))));
  await ui.press('#find', 'Escape');

  await ui.evaluate(() => window.aurum.toggleBookmark());
  check('Lesezeichen-Stern ploppt beim Setzen', await waitFor(() => ui.evaluate(() => document.getElementById('bookmark').classList.contains('is-pop'))));

  await ui.evaluate(() => { document.getElementById('shields').hidden = false; });
  await ui.click('#shields');
  const origin = await waitFor(() => ui.evaluate(() => {
    const pop = document.getElementById('shields-pop');
    const button = document.getElementById('shields').getBoundingClientRect();
    if (pop.hidden || !pop.style.transformOrigin) return null;
    const x = parseFloat(pop.style.transformOrigin);
    return Math.abs(pop.getBoundingClientRect().left + x - (button.left + button.width / 2)) < 14 ? pop.style.transformOrigin : null;
  }));
  check('Schutz-Panel waechst aus dem Schild-Knopf', !!origin, origin);
  await ui.keyboard.press('Escape');
  await ui.evaluate(() => window.aurum.command('palette'));
  check('Zeilen in Strg+K blenden versetzt ein', await waitFor(() => ui.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#palette-list .is-staggered'));
    return rows.length >= 3 && rows[2].style.animationDelay === '32ms';
  }), 1500));
  check('Strg+K dunkelt den Hintergrund ab', await waitFor(() => ui.evaluate(() => document.getElementById('scrim').classList.contains('is-dim') && !document.getElementById('scrim').hidden)));
  await capture('motion-befehlsleiste');
  await ui.press('#palette-input', 'Escape');
  check('Abdunkeln endet mit der Befehlsleiste', await waitFor(() => ui.evaluate(() => !document.getElementById('scrim').classList.contains('is-dim'))));

  const errors = await app.evaluate(() => globalThis.__mainErrors);
  check('Keine Fehler im Hauptprozess', errors.length === 0, errors.join(' | '));
} catch (error) {
  check('Ablauf ohne Ausnahme', false, error.stack ?? error.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const passed = checks.filter(Boolean).length;
console.log(`${passed}/${checks.length} bestanden`);
process.exit(passed === checks.length ? 0 : 1);
