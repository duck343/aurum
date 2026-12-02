import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'store', 'screenshots');
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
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
const lang = process.argv[2] === 'en' ? 'en' : 'de';
const work = mkdtempSync(join(tmpdir(), 'aurum-shots-'));
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', `--aurum-lang=${lang}`], cwd: root, colorScheme: null });
const shot = async (name) => {
  await sleep(500);
  const data = await app.evaluate(async ({ desktopCapturer, screen }) => {
    const win = globalThis.aurumDebug.hub.windows[0].win;
    const bounds = win.getBounds();
    const factor = screen.getDisplayMatching(bounds).scaleFactor;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(bounds.width * factor), height: Math.round(bounds.height * factor) } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, `${lang}-${name}.png`), Buffer.from(data, 'base64'));
  console.log(data ? `Bild ${lang}-${name}` : `kein Bild ${name}`);
};
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ nativeTheme, BaseWindow }) => {
    nativeTheme.themeSource = 'dark';
    BaseWindow.getAllWindows()[0].setContentSize(1440, 900);
  });
  await sleep(1500);
  await shot('1-start');
  await ui.evaluate(() => window.aurum.command('palette'));
  await sleep(300);
  await ui.keyboard.type('120 km/h in mph');
  await shot('2-befehlsleiste');
  await ui.keyboard.press('Escape');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('schutz'));
  await sleep(1200);
  await shot('3-schutz');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('erweiterungen'));
  await sleep(900);
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settings.evaluate((name) => {
    const box = document.getElementById('mcp-prompt');
    if (box) box.textContent = box.textContent.replace(/[A-Z]:\\[^"]*aurum-mcp\.mjs/g, name);
  }, lang === 'de' ? 'C:\\Users\\Du\\.aurum\\aurum-mcp.mjs' : 'C:\\Users\\You\\.aurum\\aurum-mcp.mjs');
  await sleep(200);
  await shot('4-erweiterungen');
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'light';
  });
  await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    w.open('app://aurum/pages/start.html');
  });
  await sleep(1500);
  await shot('5-hell');
} catch (error) {
  console.log('Abbruch', error.stack ?? error.message);
} finally {
  await app.close().catch(() => {});
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
