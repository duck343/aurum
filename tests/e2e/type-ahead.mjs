import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-typeahead-'));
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
    await sleep(50);
  }
  return null;
}

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const field = (ui) => ui.evaluate(() => {
  const input = document.getElementById('address');
  return { value: input.value, focused: document.activeElement === input, selected: input.selectionEnd - input.selectionStart };
});
const blur = (ui) => ui.evaluate(() => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  return document.activeElement === document.body;
});
const focusCommand = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].focusAddress());
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().internal === 'start'));
  await sleep(500);

  check('Ausgangslage: Startseite aktiv, nichts fokussiert', await blur(ui));
  await ui.keyboard.press('a');
  let now = await field(ui);
  check('Erster Buchstabe landet im Adressfeld, obwohl es noch nicht fokussiert war', now.value === 'a' && now.focused, JSON.stringify(now));
  await focusCommand();
  await sleep(150);
  now = await field(ui);
  check('Der verspaetete Fokus-Befehl loescht den Buchstaben nicht', now.value === 'a' && now.focused, JSON.stringify(now));
  await ui.keyboard.type('bc');
  now = await field(ui);
  check('Weiteres Tippen ergibt abc', now.value === 'abc', JSON.stringify(now));

  await sleep(650);
  await focusCommand();
  await sleep(150);
  now = await field(ui);
  check('Spaeter markiert der Fokus-Befehl wieder wie gewohnt den Inhalt', now.focused && now.selected === now.value.length, JSON.stringify(now));

  await ui.keyboard.press('Escape');
  await blur(ui);
  await ui.evaluate(() => { document.getElementById('address').value = ''; });
  await ui.keyboard.press('Control+b');
  await ui.keyboard.press('Control+b');
  now = await field(ui);
  check('Tasten mit Strg landen nicht im Adressfeld', now.value === '' && !now.focused, JSON.stringify(now));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html'));
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().internal === 'settings'));
  await sleep(400);
  await blur(ui);
  const before = (await field(ui)).value;
  await ui.keyboard.press('x');
  now = await field(ui);
  check('Auf anderen Seiten wird nichts ins Adressfeld umgeleitet', now.value === before && !now.focused, JSON.stringify(now));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
