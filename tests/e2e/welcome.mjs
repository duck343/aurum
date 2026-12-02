import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out', 'welcome');
const work = mkdtempSync(join(tmpdir(), 'aurum-welcome-'));
const profile = join(work, 'p');
mkdirSync(outDir, { recursive: true });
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

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-welcome'], cwd: root, colorScheme: null });
const shot = async (name) => {
  const data = await app.evaluate(async ({ desktopCapturer }) => {
    const win = globalThis.aurumDebug.hub.windows[0].win;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const overlay = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].overlay);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/index.html')), 15000);
  check('Oberflaeche startet mit #welcome', ui.url().endsWith('#welcome'), ui.url());
  check('Willkommen liegt sofort ueber der Seite', await waitFor(() => overlay()));
  await ui.waitForSelector('.w-stage');
  const title = await waitFor(() => ui.evaluate(() => {
    const t = document.querySelector('.w-hello .w-title');
    return t && getComputedStyle(t).opacity === '1' ? t.textContent : null;
  }), 6000);
  check('Begruessung erscheint', title === 'Das Web, ohne Ballast.', title);
  check('Ente ist aufgetaucht', await ui.evaluate(() => document.querySelector('.w-stage').classList.contains('is-surfaced')));
  check('Dialog hat den Fokus (Eingabe startet)', await ui.evaluate(() => document.activeElement?.classList.contains('w-stage')));
  check('Dialog ist beschriftet', await ui.evaluate(() => document.querySelector('.w-stage').getAttribute('aria-modal') === 'true'));
  await shot('1-hallo.png');

  await ui.keyboard.press('Enter');
  await waitFor(() => ui.evaluate(() => document.querySelector('.w-step.is-in .w-preview')));
  await sleep(1000);
  const duck = await ui.evaluate(() => {
    const r = document.querySelector('.w-duck').getBoundingClientRect();
    const l = document.querySelector('.w-line').getBoundingClientRect();
    return { bottom: Math.round(r.bottom), line: Math.round(l.top), width: Math.round(r.width), lineWidth: Math.round(l.width), w: innerWidth };
  });
  check('Ente schwimmt jetzt klein auf der Linie', Math.abs(duck.bottom - duck.line) <= 2 && duck.width < 50, JSON.stringify(duck));
  check('Linie ist ueber die Breite gezogen', duck.lineWidth > duck.w * 0.8, JSON.stringify(duck));
  await shot('2-aussehen-dunkel.png');
  await ui.click('.is-themes .w-radio:nth-child(3)');
  check('Hell wird sofort gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).theme === 'light'));
  check('Fenster wechselt auf hell', await waitFor(() => app.evaluate(({ nativeTheme }) => !nativeTheme.shouldUseDarkColors)));
  await sleep(700);
  await shot('3-aussehen-hell.png');
  await ui.click('.is-themes .w-radio:nth-child(2)');
  await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).theme === 'dark');
  await ui.click('.is-chips .w-radio:nth-child(2)');
  check('Suchmaschine wird gespeichert', await waitFor(() => JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).engine === 'duckduckgo'));
  await sleep(500);

  await ui.click('.w-step [data-primary]');
  await waitFor(() => ui.evaluate(() => document.querySelector('.w-step.is-in .w-rows')));
  await sleep(1000);
  check('Einrichtung zeigt Standardbrowser-Zeile', await ui.evaluate(() => [...document.querySelectorAll('.w-row-title')].some((n) => n.textContent.includes('Standardbrowser'))));
  check('Fortschritt nennt Schritt 2 von 3', (await ui.textContent('.w-progress')) === 'Schritt 2 von 3');
  await shot('4-einrichtung.png');
  await ui.click('.w-foot .w-link:first-child');
  check('Zurueck fuehrt zu Aussehen', await waitFor(() => ui.evaluate(() => document.querySelector('.w-stage').dataset.step === 'look')));
  await sleep(700);
  await ui.click('.w-step [data-primary]');
  await sleep(700);
  await ui.click('.w-step [data-primary]');
  await waitFor(() => ui.evaluate(() => document.querySelector('.w-step.is-in .w-keys')));
  await sleep(1000);
  await shot('5-taste.png');
  check('Ueberspringen ist im letzten Schritt weg', await ui.evaluate(() => document.querySelector('.w-foot .w-link:last-child').hidden));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].ui.webContents.send('shell:palette', 'all'));
  const gone = await waitFor(() => ui.evaluate(() => !document.querySelector('.w-stage')), 5000);
  check('Strg+K beendet die Begruessung', !!gone);
  check('Befehlsleiste ist danach offen', await waitFor(() => ui.evaluate(() => !document.getElementById('palette').hidden)));
  check('Begruessung als erledigt gespeichert', await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.showWelcome === false)));
  check('Einstellungsdatei existiert danach', existsSync(join(profile, 'settings.json')));
  await sleep(400);
  await shot('6-danach.png');
  await ui.keyboard.press('Escape');
  await sleep(300);
  check('Overlay wieder aus', await waitFor(async () => !(await overlay())));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].command('welcome'));
  check('Befehl zeigt die Begruessung erneut', await waitFor(() => ui.evaluate(() => !!document.querySelector('.w-stage .w-hello.is-in')), 6000));
  await ui.keyboard.press('Escape');
  check('Esc ueberspringt', await waitFor(() => ui.evaluate(() => !document.querySelector('.w-stage')), 5000));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
