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
const work = mkdtempSync(join(tmpdir(), 'aurum-leiste-'));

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
    await sleep(100);
  }
  return null;
}

const server = createServer((req, res) => {
  const lines = Array.from({ length: 120 }, (_x, i) => `<p>Zeile ${i + 1} mit etwas Text, damit die Seite lang genug zum Scrollen ist.</p>`).join('');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Lang</title><body style="font:16px system-ui;margin:0;padding:24px 40px;background:#f5f5f7"><h1>Lange Seite</h1>${lines}<div id="kasten" style="height:160px;overflow:auto;border:1px solid #ccc"><div style="height:900px">Innen</div></div></body>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const shot = async (name) => {
  let data = null;
  for (let attempt = 0; attempt < 5 && !data; attempt += 1) {
    data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
      const win = BaseWindow.getAllWindows()[0];
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
      const own = sources.find((s) => s.id === win.getMediaSourceId());
      return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
    }).catch(() => null);
    if (!data) await sleep(500);
  }
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1100, 700));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  const page = await waitFor(() => app.windows().find((p) => p.url() === site), 10000);
  await page.waitForLoadState('domcontentloaded');
  await sleep(400);
  const widths = await page.evaluate(() => {
    const box = document.getElementById('kasten');
    return { page: window.innerWidth - document.documentElement.clientWidth, box: box.offsetWidth - box.clientWidth - 2, tall: document.documentElement.scrollHeight > window.innerHeight * 3 };
  });
  check('Seite ist lang genug zum Scrollen', widths.tall);
  check('Bildlaufleiste der Seite ist schmal (hoechstens 10 statt 15 Pixel)', widths.page > 0 && widths.page <= 10, JSON.stringify(widths));
  check('Auch scrollende Kaesten in der Seite haben die schmale Leiste', widths.box > 0 && widths.box <= 10, JSON.stringify(widths));
  const look = await page.evaluate(() => ({ track: getComputedStyle(document.documentElement, '::-webkit-scrollbar-track').backgroundColor, button: getComputedStyle(document.documentElement, '::-webkit-scrollbar-button').display, radius: getComputedStyle(document.documentElement, '::-webkit-scrollbar-thumb').borderTopLeftRadius }));
  check('Leiste ohne Hintergrundspur, ohne Pfeile, mit rundem Schieber', look.track === 'rgba(0, 0, 0, 0)' && look.button === 'none' && look.radius === '5px', JSON.stringify(look));
  await page.mouse.move(500, 350);
  await page.mouse.wheel(0, 900);
  await sleep(350);
  await shot('leiste-schmal.png');
  const moved = await waitFor(() => page.evaluate(() => window.scrollY > 500), 3000);
  check('Scrollen mit dem Mausrad geht weiter', moved === true);
  await page.keyboard.press('End');
  check('Scrollen mit der Tastatur geht weiter', await waitFor(() => page.evaluate(() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2), 3000));
  const size = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.move(size.w - 4, size.h - 24);
  await sleep(500);
  await page.mouse.down();
  await page.mouse.move(size.w - 4, 40, { steps: 8 });
  await page.mouse.up();
  check('Die Leiste laesst sich am rechten Rand weiter mit der Maus ziehen', await waitFor(() => page.evaluate(() => window.scrollY < 400), 3000), String(await page.evaluate(() => window.scrollY)));
  await page.mouse.move(size.w - 4, size.h / 2);
  await sleep(700);
  await shot('leiste-schmal-maus.png');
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
