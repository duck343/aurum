import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-wach-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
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

const PAGES = {
  '/leer': '<p>Nur lesen</p>',
  '/text': '<textarea id="t"></textarea>',
  '/editor': '<div id="t" contenteditable></div>',
  '/suche': '<input id="t" type="search">',
  '/gesendet': '<div id="t" contenteditable></div>',
  '/rahmen': '<iframe src="/text"></iframe>',
  '/anruf': '<video id="v" muted></video><canvas id="c"></canvas><script>const x = c.getContext("2d"); setInterval(() => x.fillRect(0, 0, Math.random() * 99, 9), 50); v.srcObject = c.captureStream(); v.play()</script>',
};
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><title>${req.url}</title>${PAGES[req.url] ?? ''}`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions', '--aurum-sleep-after=2500'], cwd: root, colorScheme: null });
const awake = async (path) => (await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map((w) => w.getURL()))).includes(site + path);
const page = (path) => waitFor(() => app.windows().find((p) => p.url() === site + path));
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const open = async (path) => {
    await app.evaluate((_e, u) => globalThis.aurumDebug.hub.windows[0].openFromHost(u, true).then(() => {}), site + path);
    const target = await page(path);
    await target.waitForLoadState('load');
    return target;
  };
  await open('/leer');
  for (const path of ['/text', '/editor', '/suche', '/gesendet']) {
    const target = await open(path);
    await target.focus('#t');
    await sleep(200);
    await target.keyboard.type('Entwurf');
    check(`Text steht in ${path}`, await target.evaluate(() => { const t = document.getElementById('t'); return t.value ?? t.textContent; }).then((text) => text === 'Entwurf'));
    if (path === '/gesendet') await target.evaluate(() => { document.getElementById('t').textContent = ''; });
  }
  const outer = await open('/rahmen');
  const inner = await waitFor(() => outer.frames().find((f) => f !== outer.mainFrame() && f.url().endsWith('/text')));
  await inner.click('#t');
  await outer.keyboard.type('Entwurf');
  await open('/anruf');
  await sleep(300);
  await open('/ende');
  await sleep(7000);
  check('Tab ohne Eingaben schlaeft', !(await awake('/leer')));
  check('Angefangener Text haelt den Tab wach', await awake('/text'));
  check('Angefangener Text im Editor haelt den Tab wach', await awake('/editor'));
  check('Angefangener Text in einem Rahmen haelt den Tab wach', await awake('/rahmen'));
  check('Laufender Videoanruf haelt den Tab wach', await awake('/anruf'));
  check('Suchbegriff allein haelt nicht wach', !(await awake('/suche')));
  check('Abgeschickter Text haelt nicht mehr wach', !(await awake('/gesendet')));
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
