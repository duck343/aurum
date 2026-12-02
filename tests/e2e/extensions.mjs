import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-ext-'));
const profile = join(work, 'p');
const extDir = join(work, 'ext');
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

mkdirSync(extDir, { recursive: true });
copyFileSync(join(root, 'src/ui/pages/assets/icon.png'), join(extDir, 'icon.png'));
const files = {
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name: 'Aurum Testerweiterung',
    version: '1.2.0',
    description: 'Prueft Popup, Hintergrund, Inhaltsskript und Tabs.',
    icons: { 16: 'icon.png', 48: 'icon.png', 128: 'icon.png' },
    action: { default_popup: 'popup.html', default_title: 'Test-Aktion', default_icon: { 16: 'icon.png', 32: 'icon.png' } },
    options_page: 'options.html',
    background: { service_worker: 'background.js' },
    permissions: ['storage', 'tabs', 'contextMenus'],
    host_permissions: ['<all_urls>'],
    content_scripts: [{ matches: ['http://*/*', 'https://*/*'], js: ['content.js'], run_at: 'document_start' }],
  }),
  'background.js': `
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ greeting: 'hallo-aus-storage' });
  chrome.contextMenus.create({ id: 'aurum-test', title: 'Aurum Testmenue', contexts: ['page'] });
});
chrome.action.setBadgeText({ text: '7' });
chrome.action.setBadgeBackgroundColor({ color: '#2266ee' });
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.ping) {
    chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => reply({ url: tabs[0]?.url ?? 'none', sender: sender.tab?.url ?? 'none' }));
    return true;
  }
  if (message.open) {
    chrome.tabs.create({ url: message.open }).then((tab) => reply({ id: tab.id }));
    return true;
  }
  if (message.close) {
    chrome.tabs.remove(sender.tab.id).then(() => reply({ ok: true }));
    return true;
  }
});
`,
  'content.js': `
document.documentElement.dataset.aurumExt = 'ok';
chrome.runtime.sendMessage({ ping: 1 }, (answer) => { document.documentElement.dataset.aurumExtSender = answer ? answer.sender : 'none'; });
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data) return;
  if (event.data.aurumOpen) chrome.runtime.sendMessage({ open: event.data.aurumOpen });
  if (event.data.aurumClose) chrome.runtime.sendMessage({ close: true });
});
`,
  'popup.html': '<!doctype html><meta charset="utf-8"><body style="width:240px;padding:12px;font:14px system-ui"><p id="tab">...</p><p id="store">...</p><script src="popup.js"></script></body>',
  'popup.js': `
chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => { document.getElementById('tab').textContent = tabs[0]?.url ?? 'none'; });
chrome.storage.local.get('greeting').then((data) => { document.getElementById('store').textContent = data.greeting ?? 'leer'; });
`,
  'options.html': '<!doctype html><meta charset="utf-8"><title>Test-Optionen</title><body><h1 id="o">Optionen</h1></body>',
};
for (const [name, text] of Object.entries(files)) writeFileSync(join(extDir, name), text);

const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="de"><meta charset="utf-8"><title>Seite ${req.url}</title><body><p>Inhalt ${req.url}</p></body></html>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = (extra = []) => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', ...extra], cwd: root, colorScheme: null });
let app = await launch();
const uiOf = async () => {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  return ui;
};
const go = async (ui, url) => {
  await ui.click('#address');
  await ui.fill('#address', url);
  await ui.press('#address', 'Enter');
  return waitFor(() => app.windows().find((p) => p.url() === url));
};
const shot = async (ui, name) => {
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows().find((w) => w.contentView?.children?.length);
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

let id = '';
try {
  let ui = await uiOf();
  await waitFor(() => app.evaluate(() => !!globalThis.aurumDebug.hub.extensions));
  const initial = await app.evaluate(() => {
    const ext = globalThis.aurumDebug.hub.extensions;
    return { present: !!ext, list: ext ? ext.list() : null };
  });
  check('Erweiterungsdienst laeuft, Liste leer', initial.present && Array.isArray(initial.list) && initial.list.length === 0, JSON.stringify(initial));
  check('Puzzle-Knopf versteckt ohne Erweiterung', await ui.isHidden('#ext-button'));

  id = await app.evaluate(async (_e, dir) => globalThis.aurumDebug.hub.extensions.loadUnpacked(dir), extDir);
  check('entpackte Erweiterung geladen', typeof id === 'string' && id.length === 32, id);
  const listed = await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.extensions.list()[0]));
  check('Liste nennt Name, Version, Optionen, Aktion, angeheftet', listed && listed.name === 'Aurum Testerweiterung' && listed.version === '1.2.0' && listed.options && listed.action && listed.pinned && listed.unpacked && listed.icon.startsWith('data:image/png'), JSON.stringify(listed).slice(0, 200));
  check('Puzzle-Knopf sichtbar', await waitFor(() => ui.isVisible('#ext-button')));
  check('keine einzelnen Erweiterungsknoepfe in der Leiste', (await ui.locator('#bar .ext-action, #ext-bar').count()) === 0);
  const pageUrl = `${base}/eins`;
  const page = await go(ui, pageUrl);
  check('Seite geladen', !!page);
  const marked = await waitFor(() => page.evaluate(() => document.documentElement.dataset.aurumExt === 'ok' && document.documentElement.dataset.aurumExtSender));
  check('Inhaltsskript laeuft und Hintergrund antwortet mit Absender-Tab', marked === pageUrl, marked);
  await ui.click('#ext-button');
  check('Puzzle oeffnet die Liste', await waitFor(() => ui.isVisible('#ext-pop')));
  const badge = await waitFor(async () => (await ui.locator('#ext-list .ext-badge').textContent().catch(() => '')) === '7');
  check('Abzeichen 7 in der Liste', !!badge);
  const iconOk = await waitFor(() => ui.evaluate(() => {
    const image = document.querySelector('#ext-list .ext-icon');
    return image && image.complete && image.naturalWidth > 0;
  }));
  check('Symbol ueber crx:// geladen', !!iconOk);
  check('kein Anheften-Knopf in der Liste', (await ui.locator('#ext-list .ext-pin').count()) === 0);
  await shot(ui, 'ext-leiste.png');

  await ui.click('#ext-list .ext-main');
  check('Klick in der Liste schliesst sie', await waitFor(() => ui.isHidden('#ext-pop')));
  const popup = await waitFor(() => app.windows().find((p) => p.url().startsWith(`chrome-extension://${id}/popup.html`)), 10000);
  check('Popup oeffnet sich', !!popup);
  if (popup) {
    const text = await waitFor(async () => {
      const tab = await popup.textContent('#tab');
      const store = await popup.textContent('#store');
      return tab === pageUrl && store === 'hallo-aus-storage' ? `${tab} ${store}` : null;
    });
    check('Popup sieht aktiven Tab und Speicher', !!text, await popup.textContent('body').catch(() => ''));
    await waitFor(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().startsWith('chrome-extension://') && w.isVisible())));
    const placed = await app.evaluate(({ BrowserWindow }) => {
      const pop = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('chrome-extension://'));
      const parent = pop?.getParentWindow?.();
      return pop ? { visible: pop.isVisible(), bounds: pop.getBounds(), hasParent: !!parent } : null;
    });
    check('Popup sichtbar als Kindfenster', placed && placed.visible && placed.hasParent && placed.bounds.width >= 200, JSON.stringify(placed));
    await shot(ui, 'ext-popup.png');
    if (await ui.isHidden('#ext-pop')) await ui.click('#ext-button');
    await ui.click('#ext-list .ext-main');
    check('zweiter Klick in der Liste schliesst Popup', await waitFor(() => !app.windows().some((p) => !p.isClosed() && p.url().startsWith(`chrome-extension://${id}/popup.html`))));
  }

  const menuLabels = await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    const wc = hub.windows[0].currentTab().contents;
    return hub.extensions.menuItems(wc, { mediaType: 'none', linkURL: '', srcURL: '', selectionText: '', isEditable: false, pageURL: wc.getURL(), frameURL: '', editFlags: {} }).map((item) => item.label);
  });
  check('Kontextmenue enthaelt Eintrag der Erweiterung', menuLabels.includes('Aurum Testmenue'), JSON.stringify(menuLabels));

  const before = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().length);
  const target = `${base}/von-erweiterung`;
  await page.evaluate((url) => window.postMessage({ aurumOpen: url }, '*'), target);
  const opened = await waitFor(() => app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].tabList().find((t) => t.pageUrl === url)?.id ?? null, target));
  check('chrome.tabs.create oeffnet Aurum-Tab', !!opened && (await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().length)) === before + 1);
  const openedPage = await waitFor(() => app.windows().find((p) => p.url() === target));
  if (openedPage) {
    await waitFor(() => openedPage.evaluate(() => document.documentElement.dataset.aurumExt === 'ok'));
    await openedPage.evaluate(() => window.postMessage({ aurumClose: true }, '*'));
    const gone = await waitFor(() => app.evaluate((_e, url) => !globalThis.aurumDebug.hub.windows[0].tabList().some((t) => t.pageUrl === url), target));
    check('chrome.tabs.remove schliesst Aurum-Tab', !!gone);
  } else {
    check('chrome.tabs.remove schliesst Aurum-Tab', false, 'Seite nicht gefunden');
  }

  const sleepTarget = `${base}/schlaf`;
  const second = await app.evaluate(async (_e, url) => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tab = await w.openFromHost(url, true);
    return tab.id;
  }, sleepTarget);
  await waitFor(() => app.windows().find((p) => p.url() === sleepTarget));
  await waitFor(() => app.evaluate((_e, tabId) => { const t = globalThis.aurumDebug.hub.windows[0].tabList().find((x) => x.id === tabId); return t && !t.isLoading; }, second));
  const slept = await app.evaluate((_e, [tabId, url]) => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const first = w.tabList().find((t) => t.pageUrl === url && t.id !== tabId);
    const tab = w.tabList().find((t) => t.id === tabId);
    w.showTab(first ?? w.tabList()[0]);
    return tab.discard();
  }, [second, pageUrl]);
  await sleep(600);
  const alive = await app.evaluate((_e, tabId) => globalThis.aurumDebug.hub.windows[0].tabList().some((t) => t.id === tabId), second);
  check('schlafender Tab bleibt erhalten', slept && alive, JSON.stringify({ slept, alive }));
  await app.evaluate((_e, tabId) => {
    const w = globalThis.aurumDebug.hub.windows[0];
    w.showTab(w.tabList().find((t) => t.id === tabId));
  }, second);
  const woke = await waitFor(() => app.windows().find((p) => p.url() === sleepTarget));
  const wokeMarked = woke ? await waitFor(() => woke.evaluate(() => document.documentElement.dataset.aurumExtSender)) : null;
  check('geweckter Tab bekommt Inhaltsskript und Tab-Daten', wokeMarked === sleepTarget, wokeMarked);

  const moved = await app.evaluate(async (_e, tabId) => {
    const hub = globalThis.aurumDebug.hub;
    const w = hub.windows[0];
    const tab = w.tabList().find((t) => t.id === tabId);
    w.moveToNewWindow(tab);
    await new Promise((r) => setTimeout(r, 800));
    const owner = hub.windows.find((win) => win.tabList().includes(tab));
    return { windows: hub.windows.length, inNew: !!owner && owner !== w, live: !!tab.contents };
  }, second);
  check('Tab in neues Fenster verschoben bleibt offen', moved.windows === 2 && moved.inNew && moved.live, JSON.stringify(moved));
  await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    hub.windows[1]?.win.close();
  });
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows.length === 1));

  await app.evaluate((_e, extId) => {
    const w = globalThis.aurumDebug.hub.windows[0];
    return w.settingsAction('extension-options', extId);
  }, id);
  const options = await waitFor(() => app.windows().find((p) => p.url() === `chrome-extension://${id}/options.html`));
  check('Optionen oeffnen als Tab', !!options);
  const optionState = await waitFor(() => ui.evaluate(() => {
    const host = document.getElementById('address-host')?.textContent;
    const labelText = document.getElementById('security-label')?.textContent;
    return host === 'Aurum Testerweiterung' && labelText ? `${host}|${labelText}` : null;
  }));
  check('Adressleiste zeigt Erweiterungsname und Hinweis', !!optionState, optionState);

  if (await ui.isHidden('#ext-pop')) await ui.click('#ext-button');
  check('Erweiterungsfenster oeffnet', await waitFor(() => ui.isVisible('#ext-pop')));
  check('Liste zeigt die Erweiterung', (await ui.locator('#ext-list .ext-row').count()) === 1);
  await shot(ui, 'ext-liste.png');
  await ui.keyboard.press('Escape');
  check('Esc schliesst Erweiterungsfenster', await waitFor(() => ui.isHidden('#ext-pop')));

  const ask = { id: 'abcdefghijklmnopabcdefghijklmnop', name: 'Probe', icon: listed.icon, allSites: true, sites: [], moreSites: 0, apis: ['tabs', 'storage', 'clipboardRead'], limited: true };
  const answerAdd = app.evaluate((_e, value) => globalThis.aurumDebug.hub.windows[0].askExtension(value), ask);
  check('Abfrage vor dem Hinzufuegen erscheint', await waitFor(() => ui.isVisible('#ext-ask')));
  const askText = await ui.textContent('#ext-ask');
  check('Abfrage nennt Name, alle Seiten, Tabs, Zwischenablage, Einschraenkung', askText.includes('Probe') && askText.includes('allen Websites') && askText.includes('Tabs') && askText.includes('Zwischenablage') && askText.includes('eingeschränkt'), askText);
  await shot(ui, 'ext-abfrage.png');
  await ui.click('#ext-ask-add');
  check('Hinzufuegen bestaetigt', (await answerAdd) === true);
  const answerEsc = app.evaluate((_e, value) => globalThis.aurumDebug.hub.windows[0].askExtension(value), { ...ask, id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
  await waitFor(() => ui.isVisible('#ext-ask'));
  await ui.keyboard.press('Escape');
  check('Esc lehnt ab', (await answerEsc) === false);

  const settings = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].settingsState().extensions?.length);
  check('Einstellungen kennen die Erweiterung', settings === 1);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('erweiterungen'));
  const settingsPage = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  const settingsRow = settingsPage ? await waitFor(() => settingsPage.evaluate(() => document.querySelector('#extension-list .ext-row .row-title')?.textContent)) : null;
  check('Einstellungsseite listet die Erweiterung', settingsRow === 'Aurum Testerweiterung', settingsRow);
  await shot(ui, 'ext-einstellungen.png');

  await app.close();
  app = await launch();
  ui = await uiOf();
  const reloaded = await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.extensions.list().map((item) => `${item.name}:${item.pinned}`).join()), 10000);
  check('nach Neustart wieder geladen und angeheftet', reloaded === 'Aurum Testerweiterung:true', reloaded);
  const again = await go(ui, `${base}/zwei`);
  check('Inhaltsskript nach Neustart', !!(again && (await waitFor(() => again.evaluate(() => document.documentElement.dataset.aurumExt === 'ok')))));

  const removed = await app.evaluate(async (_e, extId) => {
    const ext = globalThis.aurumDebug.hub.extensions;
    await ext.remove(extId);
    return ext.list().length;
  }, id);
  check('Entfernen leert die Liste', removed === 0);
  check('Puzzle-Knopf wieder versteckt', await waitFor(() => ui.isHidden('#ext-button')));
  await app.close();
  app = await launch();
  ui = await uiOf();
  await sleep(1200);
  await waitFor(() => app.evaluate(() => !!globalThis.aurumDebug.hub.extensions));
  const after = await app.evaluate(() => globalThis.aurumDebug.hub.extensions.list().length);
  check('entfernt bleibt entfernt nach Neustart', after === 0);
  await app.close();

  app = await launch(['--aurum-no-extensions']);
  ui = await uiOf();
  check('Schalter ohne Erweiterungen: kein Dienst, Menue versteckt', (await app.evaluate(() => globalThis.aurumDebug.hub.extensions === null)) && (await ui.isHidden('#open-extensions')));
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
