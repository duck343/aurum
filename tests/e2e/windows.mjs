import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-windows-'));
const profile = join(work, 'p');
mkdirSync(outDir, { recursive: true });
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

const para = (n) => `<p>Absatz ${n}: Die Stadtwerke haben im Herbst neue Leitungen verlegt, damit die Versorgung im Winter stabil bleibt. Anwohner berichten, dass die Arbeiten schneller als geplant abgeschlossen wurden.</p>`;
const server = createServer((req, res) => {
  const name = req.url.slice(1) || 'start';
  const body = name === 'artikel'
    ? `<!doctype html><title>Artikel</title><article><h1>Artikel</h1>${Array.from({ length: 10 }, (_, i) => para(i + 1)).join('')}</article>`
    : `<!doctype html><title>Seite ${name}</title><p>Seite ${name}</p>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const launch = () => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const uiPages = (app) => app.windows().filter((p) => p.url() === 'app://aurum/index.html');
const windowCount = (app) => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length);
const key = (app, index, keyCode, modifiers = []) =>
  app.evaluate(({ BaseWindow }, [i, k, m]) => {
    const win = BaseWindow.getAllWindows().sort((a, b) => a.id - b.id)[i];
    const wc = win.contentView.children[0].webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: m });
    wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: m });
  }, [index, keyCode, modifiers]);
const openUrl = async (ui, url) => {
  await ui.click('#address');
  await ui.fill('#address', url);
  await ui.press('#address', 'Enter');
};
const hubWindows = (app) => app.evaluate(() => globalThis.aurumDebug.hub.windows.map((w) => ({ tabs: w.tabList().map((t) => ({ id: t.id, url: t.currentUrl, group: t.group })), groups: w.groups.map((g) => ({ ...g })) })));

let app = await launch();
try {
  const ui = await waitFor(() => uiPages(app)[0], 15000);
  await ui.waitForSelector('#address');
  await openUrl(ui, `${base}/a`);
  await waitFor(() => app.windows().find((p) => p.url() === `${base}/a`));

  await key(app, 0, 'N', ['control']);
  check('Strg+N oeffnet ein zweites Fenster', await waitFor(async () => (await windowCount(app)) === 2));
  const second = await waitFor(() => uiPages(app)[1], 8000);
  check('Neues Fenster startet mit der Startseite', await waitFor(async () => (await second.textContent('#tabs .tab'))?.includes('Startseite')));
  check('Erstes Fenster behaelt seinen Tab', (await hubWindows(app))[0].tabs.some((t) => t.url === `${base}/a`));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().sort((a, b) => a.id - b.id)[1].close());
  check('Zweites Fenster schliessen laesst das erste offen', await waitFor(async () => (await windowCount(app)) === 1));

  for (const name of ['b', 'c', 'd']) {
    await ui.evaluate(() => window.aurum.newTab());
    await sleep(300);
    await openUrl(ui, `${base}/${name}`);
    await waitFor(() => app.windows().find((p) => p.url() === `${base}/${name}`));
  }
  const grouped = await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tabs = w.tabList();
    const id = w.newGroup(tabs[1], true);
    w.joinGroup(tabs[3], id);
    return id;
  });
  await ui.evaluate((id) => window.aurum.groupAction('rename', id, 'Arbeit'), grouped);
  check('Gruppenkopf erscheint mit Namen', await waitFor(async () => (await ui.textContent('#tabs .group .group-name')) === 'Arbeit'));
  let state = await hubWindows(app);
  check('Gruppenmitglieder stehen zusammen', state[0].tabs[1].group === grouped && state[0].tabs[2].group === grouped && state[0].tabs[3].group === null, JSON.stringify(state[0].tabs));
  check('Gruppierte Tabs tragen die Farbleiste', (await ui.$$('#tabs .tab.in-group')).length === 2);
  await ui.evaluate(() => window.aurum.activateTab(-1));
  const firstId = state[0].tabs[0].id;
  await ui.evaluate((id) => window.aurum.activateTab(id), firstId);
  await ui.click('#tabs .group');
  check('Klick auf den Kopf klappt die Gruppe zu', await waitFor(async () => (await ui.$$eval('#tabs .tab.in-group', (n) => n.filter((e) => !e.hidden).length)) === 0));
  check('Zugeklappte Gruppe zeigt die Anzahl', (await ui.textContent('#tabs .group .group-count')) === '2');
  await ui.evaluate(() => {
    const shot = document.querySelector('#side');
    shot?.setAttribute('data-shot', '1');
  });
  await ui.click('#tabs .group');
  check('Zweiter Klick klappt wieder auf', await waitFor(async () => (await ui.$$eval('#tabs .tab.in-group', (n) => n.filter((e) => !e.hidden).length)) === 2));
  for (const theme of ['dark', 'light']) {
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
    await sleep(300);
    const png = await app.evaluate(async ({ BaseWindow }) => (await BaseWindow.getAllWindows()[0].contentView.children[0].webContents.capturePage({ x: 0, y: 0, width: 260, height: 330 })).toPNG().toString('base64'));
    writeFileSync(join(outDir, `groups-${theme}.png`), Buffer.from(png, 'base64'));
  }
  const groupedTab = state[0].tabs[1].id;
  await ui.evaluate(([id, tab]) => window.aurum.groupAction('add', id, String(tab)), [grouped, state[0].tabs[3].id]);
  state = await hubWindows(app);
  check('Ziehen auf den Kopf fuegt den Tab der Gruppe hinzu', state[0].tabs.filter((t) => t.group === grouped).length === 3);

  const marker = await app.evaluate(({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === url);
    return wc ? wc.executeJavaScript('window.__keep = 42; 1').then(() => wc.id) : null;
  }, `${base}/d`);
  await app.evaluate((_e, url) => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tab = w.tabList().find((t) => t.currentUrl === url);
    w.moveToNewWindow(tab);
  }, `${base}/d`);
  check('In neues Fenster verschieben oeffnet ein Fenster', await waitFor(async () => (await windowCount(app)) === 2));
  state = await hubWindows(app);
  check('Verschobener Tab ist im neuen Fenster und nicht mehr im alten', state[1]?.tabs.length === 1 && state[1].tabs[0].url === `${base}/d` && !state[0].tabs.some((t) => t.url === `${base}/d`), JSON.stringify(state));
  const kept = await app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript('window.__keep'), marker);
  check('Seite wird beim Verschieben nicht neu geladen', kept === 42, String(kept));
  check('Gruppe bleibt im alten Fenster bestehen', state[0].groups.length === 1 && state[0].tabs.filter((t) => t.group === grouped).length === 2, JSON.stringify(state[0]));
  void groupedTab;

  await app.close();
  app = null;
  const saved = JSON.parse(readFileSync(join(profile, 'session.json'), 'utf8'));
  check('Sitzung speichert beide Fenster und die Gruppe', saved.version === 2 && saved.windows.length === 2 && saved.windows[0].groups?.[0]?.name === 'Arbeit', JSON.stringify(saved).slice(0, 300));
  app = await launch();
  check('Nach Neustart sind beide Fenster wieder da', await waitFor(async () => (await windowCount(app)) === 2, 15000));
  const ui2 = await waitFor(() => uiPages(app).find(async () => true), 10000);
  state = await waitFor(async () => {
    const s = await hubWindows(app);
    return s.length === 2 && s[0].tabs.length >= 3 ? s : null;
  });
  check('Gruppe mit Name und Mitgliedern ist wiederhergestellt', state && state[0].groups[0]?.name === 'Arbeit' && state[0].tabs.filter((t) => t.group === state[0].groups[0].id).length === 2, JSON.stringify(state));

  const mainUi = uiPages(app)[0];
  await mainUi.evaluate(() => window.aurum.newTab());
  await sleep(300);
  await openUrl(mainUi, `${base}/artikel`);
  check('Lesemodus-Knopf erscheint auf einem Artikel', await waitFor(async () => !(await mainUi.$eval('#reader', (b) => b.hidden)), 8000));
  await mainUi.click('#reader');
  check('Knopf oeffnet die Leseansicht', await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/reader.html'))));
  check('Adressleiste zeigt die Originaladresse', await waitFor(async () => (await mainUi.inputValue('#address')) === `${base}/artikel`));
  check('Knopf steht auf aktiv', await waitFor(async () => (await mainUi.getAttribute('#reader', 'aria-pressed')) === 'true'));
  await app.evaluate(() => {
    const owner = globalThis.aurumDebug.hub.windows.find((w) => w.currentTab().isReader);
    const wc = owner.ui.webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'F9' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'F9' });
  });
  const back = await waitFor(async () => (await mainUi.getAttribute('#reader', 'aria-pressed')) === 'false' && app.windows().some((p) => p.url() === `${base}/artikel`));
  check('F9 kehrt zur Originalseite zurueck', back, `${await mainUi.getAttribute('#reader', 'aria-pressed')} ${app.windows().map((p) => p.url()).join(' ')}`);
  void ui2;
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app?.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
