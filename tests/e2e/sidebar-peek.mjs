import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-peek-'));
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

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const pageLeft = () => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().view?.getBounds().x ?? -1);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(500);
  await ui.click('#collapse');
  check('Seitenleiste eingeklappt', await waitFor(() => ui.evaluate(() => document.body.classList.contains('is-collapsed'))));
  check('Seite beginnt bei 56', await waitFor(async () => (await pageLeft()) === 56));
  await sleep(300);
  await ui.mouse.move(400, 400);
  await ui.mouse.move(28, 300, { steps: 4 });
  check('Ueberfahren oeffnet die Vorschau', await waitFor(() => ui.evaluate(() => document.body.classList.contains('is-peek'))));
  await sleep(350);
  const peek = await ui.evaluate(() => ({ side: document.getElementById('side').getBoundingClientRect().width, bar: document.querySelector('.bar').getBoundingClientRect().left }));
  check('Vorschau ist breit', peek.side > 240, JSON.stringify(peek));
  check('Symbolleiste bleibt waehrend der Vorschau stehen', Math.abs(peek.bar - 56) < 1, JSON.stringify(peek));
  await ui.evaluate(() => {
    window.__peekLog = [];
    const side = document.getElementById('side');
    const tick = () => {
      window.__peekLog.push(Math.round(side.getBoundingClientRect().width));
      if (window.__peekLog.length < 60) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await ui.click('#collapse');
  await sleep(1200);
  const log = await ui.evaluate(() => window.__peekLog);
  check('Anheften ohne Zurueckspringen (Breite bleibt >= 240)', log.length > 10 && log.every((w) => w >= 240), JSON.stringify(log));
  const after = await ui.evaluate(() => ({ peek: document.body.classList.contains('is-peek'), collapsed: document.body.classList.contains('is-collapsed'), bar: document.querySelector('.bar').getBoundingClientRect().left }));
  check('Danach normal ausgeklappt', !after.peek && !after.collapsed && Math.abs(after.bar - 248) < 1, JSON.stringify(after));
  check('Seite beginnt danach bei 248', await waitFor(async () => (await pageLeft()) === 248));
  await ui.mouse.move(900, 400, { steps: 4 });
  await sleep(500);
  check('Verlassen klappt die angeheftete Leiste nicht ein', await ui.evaluate(() => !document.body.classList.contains('is-collapsed') && document.getElementById('side').getBoundingClientRect().width > 240));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
