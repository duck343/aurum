import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-keys-'));
const profile = join(work, 'p');
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000) {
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
const saved = () => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 900));
  await sleep(500);
  return { app, ui };
};
const key = async (app, keyCode, modifiers = []) => {
  await app.evaluate(({ BaseWindow }, input) => {
    const views = BaseWindow.getAllWindows()[0].contentView.children;
    const target = views[views.length - 1].webContents;
    target.sendInputEvent({ type: 'keyDown', keyCode: input.keyCode, modifiers: input.modifiers });
    target.sendInputEvent({ type: 'keyUp', keyCode: input.keyCode, modifiers: input.modifiers });
  }, { keyCode, modifiers });
  await sleep(350);
};
const tabCount = (app) => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().length);
const openSettings = async (app) => {
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#tasten'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#key-list .row');
  return settings;
};
const rowText = (settings, id) => settings.textContent(`#key-list [data-key="${id}"]`);
const buttonText = (settings, id) => settings.textContent(`#key-list [data-key="${id}"] [data-action="record"]`);
const record = async (settings, id) => {
  await settings.evaluate((name) => document.querySelector(`#key-list [data-key="${name}"] [data-action="record"]`).click(), id);
  await waitFor(async () => /drücken|Press/.test(await buttonText(settings, id)));
};

let { app, ui } = await launch();
try {
  let settings = await openSettings(app);
  let count = await tabCount(app);
  await key(app, 'T', ['control']);
  check('Strg+T oeffnet im Auslieferungszustand einen Tab', (await tabCount(app)) === count + 1);

  settings = await openSettings(app);
  count = await tabCount(app);
  check('Alle Befehle sind gelistet', (await settings.locator('#key-list .row').count()) >= 30);
  check('Neuer Tab zeigt Strg+T', /Strg\+T|Ctrl\+T/.test(await buttonText(settings, 'new-tab')), await buttonText(settings, 'new-tab'));

  await record(settings, 'new-tab');
  check('Aufnahme zeigt die Aufforderung', /drücken|Press/.test(await buttonText(settings, 'new-tab')));
  await key(app, 'U', ['control', 'shift']);
  check('Neue Kombination wird uebernommen', await waitFor(async () => /Umschalt\+U|Shift\+U/.test(await buttonText(settings, 'new-tab'))), await buttonText(settings, 'new-tab'));
  check('Waehrend der Aufnahme loest die Taste nichts aus', (await tabCount(app)) === count);
  check('Kuerzel steht in den Einstellungen', await waitFor(() => saved().keys?.['new-tab'] === 'Ctrl+Shift+U', 4000), JSON.stringify(saved().keys));
  check('Zuruecksetzen-Knopf erscheint nur an geaenderten Zeilen', (await settings.locator('#key-list [data-action="reset"]').count()) === 1);

  await key(app, 'T', ['control']);
  check('Das alte Kuerzel ist frei und tut nichts mehr', (await tabCount(app)) === count);
  await key(app, 'U', ['control', 'shift']);
  check('Das neue Kuerzel oeffnet einen Tab', (await tabCount(app)) === count + 1);
  check('Beschriftungen in der Oberflaeche zeigen das neue Kuerzel', await waitFor(async () => /Umschalt\+U|Shift\+U/.test(await ui.textContent('#new-tab kbd')) && /Umschalt\+U|Shift\+U/.test(await ui.textContent('#menu-tab kbd'))), await ui.textContent('#new-tab kbd'));

  settings = await openSettings(app);
  await record(settings, 'close-tab');
  await key(app, 'H', ['control']);
  check('Vergebene Kombination wird abgelehnt und benannt', await waitFor(async () => /vergeben|Already used/.test(await rowText(settings, 'close-tab'))) && /Strg\+W|Ctrl\+W/.test(await buttonText(settings, 'close-tab')), await rowText(settings, 'close-tab'));
  await record(settings, 'close-tab');
  await key(app, 'X');
  check('Taste ohne Strg oder Alt wird abgelehnt', await waitFor(async () => /geht nicht|cannot be used/.test(await rowText(settings, 'close-tab'))), await rowText(settings, 'close-tab'));
  await record(settings, 'close-tab');
  await key(app, 'C', ['control']);
  check('Festes Kuerzel Strg+C wird abgelehnt', await waitFor(async () => /geht nicht|cannot be used/.test(await rowText(settings, 'close-tab'))) && !saved().keys['close-tab']);
  await record(settings, 'close-tab');
  await key(app, 'Escape');
  check('Esc bricht die Aufnahme ab', await waitFor(async () => /Strg\+W|Ctrl\+W/.test(await buttonText(settings, 'close-tab'))) && (await app.evaluate(() => globalThis.aurumDebug.hub.keyRecording)) === null);

  await record(settings, 'history');
  await key(app, 'T', ['control']);
  check('Frei gewordenes Kuerzel laesst sich neu vergeben', await waitFor(() => saved().keys?.history === 'Ctrl+T', 4000), JSON.stringify(saved().keys));
  count = await tabCount(app);
  await key(app, 'T', ['control']);
  const panelOpen = await waitFor(() => ui.evaluate(() => { const node = document.getElementById('panel'); return !!node && !node.hidden && /Verlauf|History/.test(node.textContent ?? ''); }));
  check('Strg+T oeffnet jetzt den Verlauf statt eines Tabs', (await tabCount(app)) === count && panelOpen, JSON.stringify({ before: count, after: await tabCount(app), panelOpen, html: await ui.evaluate(() => document.getElementById('panel')?.outerHTML.slice(0, 200)) }));
  await ui.keyboard.press('Escape');
  await settings.evaluate(() => document.getElementById('key-list').scrollIntoView({ block: 'start' }));
  await sleep(450);
  const image = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1800 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (image) writeFileSync(join(outDir, 'tastenkuerzel.png'), Buffer.from(image, 'base64'));

  await app.close();
  await sleep(600);
  ({ app, ui } = await launch());
  await openSettings(app);
  count = await tabCount(app);
  await key(app, 'U', ['control', 'shift']);
  check('Nach dem Neustart gilt das eigene Kuerzel weiter', (await tabCount(app)) === count + 1);
  check('Beschriftung stimmt auch nach dem Neustart', await waitFor(async () => /Umschalt\+U|Shift\+U/.test(await ui.textContent('#new-tab kbd'))), await ui.textContent('#new-tab kbd'));

  settings = await openSettings(app);
  await settings.evaluate(() => document.getElementById('key-reset-all').click());
  check('Alle zuruecksetzen leert die eigenen Kuerzel', await waitFor(() => Object.keys(saved().keys ?? {}).length === 0, 4000), JSON.stringify(saved().keys));
  check('Liste zeigt wieder die Standardwerte', await waitFor(async () => /Strg\+T|Ctrl\+T/.test(await buttonText(settings, 'new-tab')) && (await settings.locator('#key-list [data-action="reset"]').count()) === 0));
  count = await tabCount(app);
  await key(app, 'T', ['control']);
  check('Strg+T oeffnet wieder einen Tab', (await tabCount(app)) === count + 1);
  check('Beschriftung ist wieder Strg+T', await waitFor(async () => /^(Strg|Ctrl)\+T$/.test((await ui.textContent('#new-tab kbd')).trim())), await ui.textContent('#new-tab kbd'));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
