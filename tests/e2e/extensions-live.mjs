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
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-ext-live-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(150);
  }
  return null;
}

const DARK_READER = 'eimadpbcbfnmbkopoojfekhnkhdbieeh';
const BITWARDEN = 'nngceckbapebfimnlniiiahkandclblb';
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="de"><meta charset="utf-8"><title>Hell</title><body style="background:#fff;color:#000"><h1>Helle Seite</h1><p>Text</p></body></html>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
let ui = null;
const shot = async (name) => {
  const data = await app.evaluate(async ({ desktopCapturer }) => {
    const win = globalThis.aurumDebug.hub.windows[0].win;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const openFromList = async (id) => {
  if (await ui.isHidden('#ext-pop')) await ui.click('#ext-button').catch(() => {});
  const row = `#ext-list .ext-row[data-ext="${id}"] .ext-main`;
  await waitFor(() => ui.locator(row).count());
  await ui.click(row).catch(() => {});
};
const popupText = async (id) => {
  const popup = await waitFor(() => app.windows().find((p) => !p.isClosed() && p.url().startsWith(`chrome-extension://${id}/`) && !p.url().includes('background')), 15000);
  if (!popup) return null;
  return waitFor(async () => {
    const text = (await popup.evaluate(() => document.body?.innerText ?? '')).trim();
    return text.length > 5 ? text : null;
  }, 20000);
};
try {
  ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'));
  await ui.waitForSelector('#address');
  await sleep(1500);
  const storeUrl = `https://chromewebstore.google.com/detail/${DARK_READER}`;
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].openFromHost(url, false), storeUrl);
  const store = await waitFor(() => app.windows().find((p) => p.url().startsWith('https://chromewebstore.google.com/detail/')), 30000);
  check('Store-Seite geladen', !!store);
  const button = store ? await waitFor(async () => {
    const found = store.locator('button').filter({ hasText: /hinzufügen|Add to Chrome/i }).first();
    return (await found.count()) && (await found.isEnabled()) ? found : null;
  }, 30000) : null;
  check('Hinzufuegen-Knopf auf der Store-Seite aktiv', !!button, store ? (await store.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '')) : '');
  await shot('ext-live-store.png');
  if (button) {
    await button.click();
    const asked = await waitFor(() => ui.isVisible('#ext-ask'), 30000);
    check('Aurum fragt vor dem Hinzufuegen', !!asked);
    const askText = asked ? await ui.textContent('#ext-ask') : '';
    check('Abfrage nennt Dark Reader und Websites', /Dark Reader/i.test(askText) && /Website/.test(askText), askText);
    await shot('ext-live-abfrage.png');
    if (asked) await ui.click('#ext-ask-add');
    const installed = await waitFor(() => app.evaluate((_e, id) => globalThis.aurumDebug.hub.extensions.list().some((item) => item.id === id), DARK_READER), 60000);
    check('Dark Reader installiert', !!installed);
  }
  const page = await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].openFromHost(url, true).then(() => true), `${base}/hell`);
  const tab = await waitFor(() => app.windows().find((p) => p.url() === `${base}/hell`));
  const dark = tab ? await waitFor(() => tab.evaluate(() => {
    const styled = document.querySelector('style.darkreader, style[class*="darkreader"]');
    const background = getComputedStyle(document.body).backgroundColor;
    return styled && background !== 'rgb(255, 255, 255)' ? background : null;
  }), 20000) : null;
  check('Dark Reader faerbt die Seite dunkel', page && !!dark, dark);
  await shot('ext-live-dunkel.png');
  await openFromList(DARK_READER);
  const darkPopup = await popupText(DARK_READER);
  check('Dark-Reader-Popup zeigt Inhalt', !!darkPopup, darkPopup);
  await shot('ext-live-darkreader-popup.png');
  await ui.click('#ext-button').catch(() => {});
  await ui.keyboard.press('Escape').catch(() => {});

  const bitwarden = await app.evaluate(async (_e, id) => {
    try {
      await globalThis.aurumDebug.hub.extensions.install(id);
      return 'ok';
    } catch (error) {
      return String(error);
    }
  }, BITWARDEN);
  check('Bitwarden installiert', bitwarden === 'ok', bitwarden);
  if (bitwarden === 'ok') {
    await openFromList(BITWARDEN);
    const text = await popupText(BITWARDEN);
    check('Bitwarden-Popup zeigt Anmeldung', !!text, text);
    await shot('ext-live-bitwarden.png');
  }
  const removed = await app.evaluate(async (_e, ids) => {
    const ext = globalThis.aurumDebug.hub.extensions;
    for (const id of ids) await ext.remove(id);
    return ext.list().length;
  }, [DARK_READER, BITWARDEN]);
  check('beide wieder entfernt', removed === 0);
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
