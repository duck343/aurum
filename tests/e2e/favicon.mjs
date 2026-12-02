import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-favicon-'));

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
    await sleep(150);
  }
  return null;
}

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(800);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  const icon = () => ui.evaluate(() => {
    const box = document.querySelector('.tab.is-active .icon') ?? document.querySelector('.icon');
    const image = box?.querySelector('img');
    return image ? { src: image.src, ready: image.complete && image.naturalWidth > 0 } : { src: null, ready: false };
  });

  await go('https://www.youtube.com/');
  const youtube = await waitFor(async () => { const i = await icon(); return i.ready && i.src.includes('youtube.com') ? i : null; }, 20000);
  check('YouTube zeigt sein Seitensymbol im Tab', !!youtube, JSON.stringify(await icon()));
  await sleep(4000);
  const later = await icon();
  check('Symbol bleibt nach YouTubes Folge-Navigationen stehen', later.ready && later.src.includes('youtube.com'), JSON.stringify(later));

  await go('https://de.wikipedia.org/wiki/Browser');
  const wiki = await waitFor(async () => { const i = await icon(); return i.ready && i.src.includes('wikipedia.org') ? i : null; }, 20000);
  check('Wechsel auf andere Seite zeigt deren Symbol', !!wiki, JSON.stringify(await icon()));

  await go('https://example.com/');
  const example = await waitFor(async () => {
    const state = await ui.evaluate(() => {
      const box = document.querySelector('.tab.is-active .icon') ?? document.querySelector('.icon');
      return box ? { svg: !!box.querySelector('svg'), img: box.querySelector('img')?.src ?? null } : null;
    });
    return state && state.svg && !state.img ? state : null;
  }, 20000);
  check('Seite ohne Symbol zeigt die Weltkugel, nicht das alte Symbol', !!example);

  await sleep(2000);
  await ui.click('#new-tab');
  const start = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/start.html')), 8000);
  const tiles = await waitFor(async () => {
    await start.evaluate(() => window.dispatchEvent(new Event('focus')));
    await sleep(400);
    const rows = await start.evaluate(() => Array.from(document.querySelectorAll('.tile')).map((tile) => {
      const image = tile.querySelector('.tile-badge img');
      return { name: tile.querySelector('.tile-name')?.textContent, icon: !!image && image.complete && image.naturalWidth > 0, data: !!image && image.src.startsWith('data:image/') };
    }));
    const youtube = rows.find((r) => r.name === 'youtube.com');
    const wikipedia = rows.find((r) => r.name === 'de.wikipedia.org');
    return youtube?.icon && wikipedia?.icon ? rows : null;
  }, 15000);
  check('Startseiten-Kacheln zeigen die Seitensymbole', !!tiles, JSON.stringify(await start?.evaluate(() => document.getElementById('tiles')?.innerHTML.slice(0, 400)).catch(() => '')));
  check('Symbole kommen lokal als Bilddaten, nicht aus dem Netz', !!tiles && tiles.filter((t) => t.icon).every((t) => t.data), JSON.stringify(tiles));
  const plain = tiles?.find((t) => t.name === 'example.com');
  check('Kachel ohne Symbol behaelt den Anfangsbuchstaben', !plain || !plain.icon, JSON.stringify(plain));
  const shot = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (shot) {
    mkdirSync(join(root, 'tests', 'e2e', 'out'), { recursive: true });
    writeFileSync(join(root, 'tests', 'e2e', 'out', 'startseite-symbole.png'), Buffer.from(shot, 'base64'));
  }
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
