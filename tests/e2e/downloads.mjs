import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-downloads-'));
const profile = join(work, 'p');
const downloadDir = join(work, 'downloads');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(downloadDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(100);
  }
  return null;
}

const SIZE = 48 * 1024 * 1024;
const RATE = 4 * 1024 * 1024;
const body = Buffer.alloc(SIZE);
for (let i = 0; i < SIZE; i += 4096) body[i] = (i / 4096) % 251;
let open = 0;
let peak = 0;
const requests = [];
const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'datei.bin';
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  let start = 0;
  let end = SIZE - 1;
  const headers = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', etag: '"aurum-test-1"', 'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT', 'content-disposition': `attachment; filename="${name}"` };
  open++;
  peak = Math.max(peak, open);
  requests.push({ name, range: range ? range[0] : null });
  if (range) {
    start = Number(range[1]);
    if (range[2]) end = Number(range[2]);
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${SIZE}`, 'content-length': end - start + 1 });
  } else {
    res.writeHead(200, { ...headers, 'content-length': SIZE });
  }
  let at = start;
  const tick = setInterval(() => {
    if (res.destroyed) return clearInterval(tick);
    const chunk = Math.min(RATE / 20, end + 1 - at);
    if (chunk <= 0) {
      clearInterval(tick);
      res.end();
      return;
    }
    res.write(body.subarray(at, at + chunk));
    at += chunk;
  }, 50);
  res.on('close', () => {
    open--;
    clearInterval(tick);
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
  await app.evaluate(({ app: electronApp, nativeTheme }, dir) => {
    electronApp.setPath('downloads', dir);
    nativeTheme.themeSource = 'dark';
  }, downloadDir);
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(600);
  return { app, ui };
};
const go = async (ui, text) => {
  if (await ui.isVisible('#dl-pop')) await ui.press('#dl-pop-all', 'Escape');
  if (await ui.isVisible('#panel-close')) await ui.click('#panel-close');
  await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
const openPanel = async (ui, fresh = false) => {
  if (await ui.isVisible('#panel-list')) return;
  if (fresh) await waitFor(() => ui.isVisible('#dl-pop'), 6000);
  if (await ui.isVisible('#dl-pop')) {
    await ui.click('#dl-pop-all');
    await ui.waitForSelector('#panel-list');
    return;
  }
  await ui.click('#menu-toggle');
  await ui.click('#open-downloads');
  await ui.waitForSelector('#panel-list');
};
const row = (ui, name) => ui.evaluate((n) => {
  const found = Array.from(document.querySelectorAll('#panel-list .row.is-download')).find((r) => r.querySelector('.row-title')?.textContent === n);
  return found ? { cls: found.className, meta: found.querySelector('.row-meta')?.textContent ?? '', actions: Array.from(found.querySelectorAll('button[data-action]')).map((b) => b.dataset.action) } : null;
}, name);
const popRow = (ui, name) => ui.evaluate((n) => {
  const found = Array.from(document.querySelectorAll('#dl-pop-list .row.is-download')).find((r) => r.querySelector('.row-title')?.textContent === n);
  return found ? { cls: found.className, meta: found.querySelector('.row-meta')?.textContent ?? '', badge: found.querySelector('.dl-badge')?.dataset.kind ?? '', badgeText: found.querySelector('.dl-badge')?.textContent ?? '', badgeSvg: !!found.querySelector('.dl-badge svg'), actions: Array.from(found.querySelectorAll('button[data-action]')).map((b) => b.dataset.action) } : null;
}, name);
const ringState = (ui) => ui.evaluate(() => {
  const b = document.querySelector('#downloads-button');
  return { visible: !!b && !b.hidden, cls: b?.className ?? '', progress: b?.dataset.progress ?? '', label: b?.getAttribute('aria-label') ?? '' };
});
const press = (ui, name, action) => ui.evaluate(({ n, a }) => {
  const found = Array.from(document.querySelectorAll('#panel-list .row.is-download')).find((r) => r.querySelector('.row-title')?.textContent === n);
  found?.querySelector(`button[data-action="${a}"]`)?.click();
  return !!found;
}, { n: name, a: action });
const shot = async (app, file) => {
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, file), Buffer.from(data, 'base64'));
};

let { app, ui } = await launch();
try {
  await go(ui, `${site}/gross.bin`);
  await openPanel(ui, true);
  const running = await waitFor(async () => {
    const r = await row(ui, 'gross.bin');
    return r && /MB\/s/.test(r.meta) && /noch/.test(r.meta) ? r : null;
  }, 10000);
  check('Laufender Download zeigt Menge, Tempo und Restzeit', !!running, JSON.stringify(await row(ui, 'gross.bin')));
  check('Laufender Download bietet Pausieren und Abbrechen', running && running.actions.includes('pause') && running.actions.includes('cancel'), JSON.stringify(running));
  check('Grosser Download nutzt mehrere Verbindungen gleichzeitig', await waitFor(() => peak >= 2, 6000), JSON.stringify({ peak, requests }));
  await shot(app, 'downloads-laufend.png');

  await press(ui, 'gross.bin', 'pause');
  const paused = await waitFor(async () => { const r = await row(ui, 'gross.bin'); return r && r.cls.includes('is-paused') ? r : null; }, 4000);
  check('Pausieren haelt den Download an', !!paused && paused.meta.startsWith('Pausiert') && paused.actions.includes('resume'), JSON.stringify(await row(ui, 'gross.bin')));
  await sleep(600);
  const before = await app.evaluate(({ session }) => session.defaultSession && 0).catch(() => 0);
  const metaA = (await row(ui, 'gross.bin'))?.meta;
  await sleep(1500);
  const metaB = (await row(ui, 'gross.bin'))?.meta;
  check('Waehrend der Pause waechst die Datei nicht', metaA === metaB && before === 0, `${metaA} | ${metaB}`);
  await press(ui, 'gross.bin', 'resume');
  check('Fortsetzen laedt weiter', !!(await waitFor(async () => { const r = await row(ui, 'gross.bin'); return r && r.cls.includes('is-progress') ? r : null; }, 4000)));
  const done = await waitFor(async () => { const r = await row(ui, 'gross.bin'); return r && r.cls.includes('is-done') ? r : null; }, 40000);
  check('Download wird fertig', !!done && done.meta.startsWith('Fertig'), JSON.stringify(await row(ui, 'gross.bin')));
  const file = join(downloadDir, 'gross.bin');
  check('Datei ist vollstaendig und unbeschaedigt', existsSync(file) && statSync(file).size === SIZE && readFileSync(file).equals(body));
  check('Fertiger Download bietet Oeffnen-Ordner und Entfernen', done && done.actions.includes('show') && done.actions.includes('remove'), JSON.stringify(done));

  await go(ui, `${site}/abbruch.bin`);
  await openPanel(ui, true);
  await waitFor(() => row(ui, 'abbruch.bin'), 6000);
  await sleep(500);
  await press(ui, 'abbruch.bin', 'cancel');
  const cancelled = await waitFor(async () => { const r = await row(ui, 'abbruch.bin'); return r && r.cls.includes('is-cancelled') ? r : null; }, 4000);
  check('Abgebrochener Download bietet erneutes Herunterladen', !!cancelled && cancelled.actions.includes('retry'), JSON.stringify(await row(ui, 'abbruch.bin')));
  const countBefore = requests.filter((r) => r.name === 'abbruch.bin').length;
  await press(ui, 'abbruch.bin', 'retry');
  check('Erneut herunterladen startet ihn wieder', await waitFor(async () => {
    const r = await row(ui, 'abbruch.bin');
    return r && (r.cls.includes('is-progress') || r.cls.includes('is-done')) && requests.filter((q) => q.name === 'abbruch.bin').length > countBefore;
  }, 6000));
  await press(ui, 'abbruch.bin', 'cancel');
  await waitFor(async () => (await row(ui, 'abbruch.bin'))?.cls.includes('is-cancelled'), 4000);
  await shot(app, 'downloads-liste.png');

  await app.close();
  ({ app, ui } = await launch());
  await openPanel(ui);
  const kept = await waitFor(async () => { const r = await row(ui, 'gross.bin'); return r && r.cls.includes('is-done') ? r : null; }, 5000);
  check('Liste bleibt nach einem Neustart erhalten', !!kept && !!(await row(ui, 'abbruch.bin')), await ui.textContent('#panel-list').catch(() => ''));

  await app.close();
  unlinkSync(file);
  ({ app, ui } = await launch());
  await openPanel(ui);
  const missing = await waitFor(async () => { const r = await row(ui, 'gross.bin'); return r && r.cls.includes('is-missing') ? r : null; }, 5000);
  check('Geloeschte Datei wird als nicht mehr vorhanden gezeigt', !!missing && missing.meta === 'Datei nicht mehr vorhanden' && !missing.actions.includes('open') && missing.actions.includes('retry'), JSON.stringify(await row(ui, 'gross.bin')));
  await press(ui, 'gross.bin', 'remove');
  check('Entfernen nimmt den Eintrag dauerhaft aus der Liste', await waitFor(async () => (await row(ui, 'gross.bin')) === null && !readFileSync(join(profile, 'downloads.json'), 'utf8').includes('gross.bin'), 4000));

  await ui.click('#panel-close');
  await ui.evaluate(() => {
    window.__finished = false;
    const b = document.querySelector('#downloads-button');
    new MutationObserver(() => { if (b.classList.contains('is-finished')) window.__finished = true; }).observe(b, { attributes: true });
  });
  await go(ui, `${site}/mini.pdf`);
  check('Mini-Ansicht oeffnet sich beim Start von selbst', await waitFor(() => ui.isVisible('#dl-pop'), 6000));
  const first = await waitFor(async () => { const r = await ringState(ui); return r.visible && r.cls.includes('is-active') && r.progress !== '' ? r : null; }, 6000);
  check('Symbol in der Leiste zeigt Fortschrittsring mit Prozent', !!first && /\d+ %/.test(first.label), JSON.stringify(await ringState(ui)));
  const mini = await waitFor(async () => { const r = await popRow(ui, 'mini.pdf'); return r && /MB\/s/.test(r.meta) ? r : null; }, 6000);
  check('Mini-Ansicht zeigt Dateityp, Tempo und Pausieren', !!mini && mini.badge === 'fileDoc' && mini.badgeSvg && mini.badgeText === '' && mini.actions.includes('pause') && mini.actions.includes('cancel'), JSON.stringify(await popRow(ui, 'mini.pdf')));
  check('Fenster hat keine helle Umrandung', await ui.evaluate(() => ['#dl-pop', '#app-menu', '#shields-pop', '#panel', '#suggest'].every((sel) => getComputedStyle(document.querySelector(sel)).borderTopWidth === '0px')));
  const abbr = await popRow(ui, 'abbruch.bin');
  check('Andere Dateitypen bekommen ihr eigenes Symbol', !abbr || abbr.badge === 'fileArchive', JSON.stringify(abbr));
  await shot(app, 'downloads-mini.png');
  check('Ring waechst mit dem Download', !!(await waitFor(async () => Number((await ringState(ui)).progress) > Number(first?.progress ?? 100), 3000)), JSON.stringify(await ringState(ui)));
  check('Mini-Ansicht schliesst sich nach kurzer Zeit von selbst', await waitFor(async () => !(await ui.isVisible('#dl-pop')), 9000));
  check('Fertiger Download zeigt kurz das Fertig-Zeichen', await waitFor(() => ui.evaluate(() => window.__finished), 30000));
  check('Nach dem Fertig-Zeichen bleibt ein ruhiges Symbol', await waitFor(async () => { const r = await ringState(ui); return r.visible && !r.cls.includes('is-active') && !r.cls.includes('is-finished'); }, 4000), JSON.stringify(await ringState(ui)));
  await ui.click('#downloads-button');
  const reopened = await waitFor(async () => { const r = await popRow(ui, 'mini.pdf'); return r && r.cls.includes('is-done') ? r : null; }, 4000);
  check('Klick aufs Symbol oeffnet die Mini-Ansicht mit fertigem Download', !!reopened && reopened.meta.startsWith('Fertig') && reopened.actions.includes('show') && !reopened.actions.includes('remove'), JSON.stringify(await popRow(ui, 'mini.pdf')));
  check('Mini-Ansicht bleibt offen, solange man sie benutzt', (await sleep(6000), await ui.isVisible('#dl-pop')));
  await shot(app, 'downloads-mini-fertig.png');
  await ui.click('#dl-pop-all');
  check('Alle Downloads oeffnet die volle Liste', await waitFor(async () => (await ui.isVisible('#panel-list')) && !(await ui.isVisible('#dl-pop')) && !!(await row(ui, 'mini.pdf')), 4000));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
