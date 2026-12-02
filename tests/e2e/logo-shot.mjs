import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-logo-'));
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + detail : ''}`);
};

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const shot = async (name) => {
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
try {
  {
    const theme = 'dark';
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
    let ui;
    for (let i = 0; i < 100 && !ui; i++) { ui = app.windows().find((p) => p.url() === 'app://aurum/index.html'); if (!ui) await sleep(100); }
    await ui.waitForSelector('#address');
    let start;
    for (let i = 0; i < 100 && !start; i++) { start = app.windows().find((p) => p.url().startsWith('app://aurum/pages/start.html')); if (!start) await sleep(100); }
    await start.waitForSelector('.start-logo');
    check(`Startseite zeigt Logo (${theme})`, await start.evaluate(() => { const img = document.querySelector('.start-logo'); return img.complete && img.naturalWidth > 0; }));
    check(`Start-Tab zeigt Logo (${theme})`, await ui.evaluate(() => [...document.querySelectorAll('img.tab-logo')].some((img) => img.complete && img.naturalWidth > 0)));
    await sleep(500);
    await shot(`logo-start-${theme}.png`);
    await ui.click('#menu-toggle');
    await ui.click('#open-settings');
    let settings;
    for (let i = 0; i < 100 && !settings; i++) { settings = app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')); if (!settings) await sleep(100); }
    await settings.evaluate(() => document.getElementById('ueber')?.scrollIntoView());
    await sleep(500);
    check(`Info-Seite zeigt Logo (${theme})`, await settings.evaluate(() => { const img = document.querySelector('.about-logo'); return !!img && img.complete && img.naturalWidth > 0; }));
    await shot(`logo-info-${theme}.png`);
  }
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
