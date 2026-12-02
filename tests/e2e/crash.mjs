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
const work = mkdtempSync(join(tmpdir(), 'aurum-crash-'));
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
    await sleep(60);
  }
  return null;
}

const server = http.createServer((req, res) => {
  const name = req.url.startsWith('/zwei') ? 'Zweite Seite' : 'Erste Seite';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><body style="font:16px system-ui;padding:40px"><h1>${name}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const first = `http://127.0.0.1:${port}/eins`;
const second = `http://localhost:${port}/zwei`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const mainErrors = [];
app.process().stderr?.on('data', (chunk) => {
  const text = String(chunk);
  if (/TypeError|ReferenceError|Unhandled|Uncaught/.test(text)) mainErrors.push(text.slice(0, 300));
});
const tabs = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().map((t) => {
  const wc = t.view?.webContents;
  const s = t.summary();
  return { id: t.id, raw: wc && !wc.isDestroyed() ? wc.getURL() : '', crashed: wc && !wc.isDestroyed() ? wc.isCrashed() : null, shown: s.url, title: s.title, loading: s.loading, saved: t.snapshot().url };
}));
const tabOf = async (url) => (await tabs()).find((t) => t.shown === url || t.raw === url);
const crash = (url) => app.evaluate((_e, target) => {
  const tab = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.getURL() === target);
  if (!tab) return false;
  tab.view.webContents.forcefullyCrashRenderer();
  return true;
}, url);
const inPage = (code) => app.evaluate((_e, script) => {
  const tab = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && !t.view.webContents.isDestroyed() && t.view.webContents.getURL().includes('AURUM_CRASH'));
  return tab ? tab.view.webContents.executeJavaScript(script, true) : null;
}, code);
const shot = async (name) => {
  await sleep(400);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), first);
  check('Erste Seite geladen', await waitFor(async () => (await tabOf(first))?.title === 'Erste Seite'));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), second);
  check('Zweite Seite geladen', await waitFor(async () => (await tabOf(second))?.title === 'Zweite Seite'));

  check('Absturz ausgeloest', await crash(second));
  const crashedTab = await waitFor(async () => {
    const tab = await tabOf(second);
    return tab && tab.raw.includes('AURUM_CRASH') ? tab : null;
  });
  check('Abgestuerzter Tab zeigt die Hinweisseite', !!crashedTab, JSON.stringify(await tabs()));
  check('Adresse bleibt die der abgestuerzten Seite', crashedTab?.shown === second, JSON.stringify(crashedTab));
  check('Tab-Titel nennt den Absturz', await waitFor(async () => /abgestürzt|crashed/i.test((await tabOf(second))?.title ?? '')), JSON.stringify(await tabOf(second)));
  check('Adressleiste zeigt die alte Adresse', await waitFor(async () => (await ui.inputValue('#address')).includes(`localhost:${port}/zwei`)), await ui.inputValue('#address'));
  check('Sitzung merkt sich die echte Adresse', (await tabOf(second))?.saved === second);
  check('Anderer Tab laeuft weiter', (await tabOf(first))?.crashed === false && (await tabOf(first))?.title === 'Erste Seite');
  const seen = await waitFor(async () => {
    const state = await inPage("({ title: document.getElementById('error-title')?.textContent ?? '', text: document.getElementById('error-reason')?.textContent ?? '', button: !document.getElementById('error-retry')?.hidden })");
    return state && state.title ? state : null;
  });
  check('Hinweisseite mit Titel, Text und Knopf', seen && /abgestürzt|crashed/i.test(seen.title) && seen.text.length > 20 && seen.button, JSON.stringify(seen));
  await shot('absturz-seite.png');
  await inPage("document.getElementById('error-retry').click()");
  check('Neu laden bringt die Seite zurueck', await waitFor(async () => {
    const tab = await tabOf(second);
    return tab && tab.raw === second && tab.title === 'Zweite Seite' && tab.crashed === false;
  }), JSON.stringify(await tabs()));
  const history = await app.evaluate((_e, target) => {
    const tab = globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.view && t.view.webContents.getURL() === target);
    return tab.view.webContents.navigationHistory.getAllEntries().map((entry) => entry.url);
  }, second);
  check('Hinweisseite bleibt nicht im Verlauf des Tabs', history.every((url) => !url.includes('AURUM_CRASH')), JSON.stringify(history));

  await crash(second);
  check('Zweiter Absturz zeigt wieder die Hinweisseite', await waitFor(async () => {
    const tab = await tabOf(second);
    return tab && tab.raw.includes('AURUM_CRASH') && !tab.loading;
  }));
  await sleep(300);
  await ui.click('#reload');
  check('Knopf Neu laden in der Leiste laedt die Seite', await waitFor(async () => {
    const tab = await tabOf(second);
    return tab && tab.raw === second && tab.title === 'Zweite Seite';
  }), JSON.stringify(await tabs()));

  await crash(first);
  check('Absturz im Hintergrund-Tab wird erkannt', await waitFor(async () => (await tabOf(first))?.raw.includes('AURUM_CRASH')), JSON.stringify(await tabs()));
  check('Aktiver Tab bleibt dabei unberuehrt', (await tabOf(second))?.raw === second && (await tabOf(second))?.crashed === false);
  const firstId = (await tabOf(first)).id;
  await ui.evaluate((id) => window.aurum.activateTab(id), firstId);
  check('Wechsel zum abgestuerzten Tab zeigt dessen Adresse', await waitFor(async () => (await ui.inputValue('#address')).includes(`127.0.0.1:${port}/eins`)), await ui.inputValue('#address'));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  check('Einstellungen offen', await waitFor(async () => (await tabs()).some((t) => t.raw.startsWith('app://aurum/pages/settings.html'))));
  await sleep(600);
  const settingsUrl = (await tabs()).find((t) => t.raw.startsWith('app://aurum/pages/settings.html')).raw;
  await crash(settingsUrl);
  check('Abgestuerzte interne Seite laedt von selbst neu', await waitFor(async () => {
    const tab = (await tabs()).find((t) => t.raw.startsWith('app://aurum/pages/settings.html'));
    return tab && tab.crashed === false;
  }), JSON.stringify(await tabs()));
  await sleep(400);
  check('Keine Fehler im Hauptprozess', mainErrors.length === 0, mainErrors.join(' | '));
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
