import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-look-'));
const profile = join(work, 'p');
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
const START = 'app://aurum/pages/start.html';
const requests = [];
const server = http.createServer((req, res) => {
  requests.push({ path: req.url, headers: req.headers });
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'accept-ch': 'Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch' }).end(`<!doctype html><title>${req.url.slice(1) || 'Seite'}</title><h1>x</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const ps = (script, env) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, ...env }, windowsHide: true });
const png = join(work, 'bild ä\'.png');
const tiff = join(work, 'bild.tiff');
ps("Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap 1600,1000; $g=[Drawing.Graphics]::FromImage($b); $r=New-Object Drawing.Rectangle 0,0,1600,1000; $l=New-Object Drawing.Drawing2D.LinearGradientBrush $r,([Drawing.Color]::FromArgb(20,60,110)),([Drawing.Color]::FromArgb(230,120,90)),60; $g.FillRectangle($l,$r); $b.Save($env:PNG,[Drawing.Imaging.ImageFormat]::Png); $b.Save($env:TIF,[Drawing.Imaging.ImageFormat]::Tiff)", { PNG: png, TIF: tiff });
let mp4 = null;
let avi = null;
try {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(work, 'film.mp4')], { windowsHide: true });
  mp4 = join(work, 'film.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-i', mp4, '-c:v', 'mpeg4', join(work, 'film.avi')], { windowsHide: true });
  avi = join(work, 'film.avi');
} catch {}
const junk = join(work, 'kaputt.heic');
writeFileSync(junk, Buffer.from('kein bild, nur text'.repeat(50)));

async function launch() {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions', '--aurum-lang=de'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const find = () => app.windows().find((p) => p.url().startsWith(START));
  let start = await waitFor(find, 2500);
  if (!start) {
    await ui.click('#new-tab');
    start = await waitFor(find, 15000);
  }
  await start.waitForSelector('#customize');
  return { app, ui, start };
}
const lookOf = (app) => app.evaluate(() => globalThis.aurumDebug.hub.look);
const setFile = (app, slot, file) => app.evaluate((_e, [s, f]) => globalThis.aurumDebug.hub.setLookFile(s, f), [slot, file]);
const shot = async (app, name) => {
  const data = await app.evaluate(async () => (await globalThis.aurumDebug.hub.windows[0].captureTab(globalThis.aurumDebug.hub.windows[0].currentTab())).toPNG().toString('base64'));
  writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const slide = (page, id, value) => page.evaluate(([i, v]) => {
  const el = document.getElementById(i);
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [id, value]);

let run = await launch();
try {
  let { app, ui, start } = run;
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await sleep(500);
  check('Ohne Anpassung bleibt die Seite wie bisher', await start.evaluate(() => document.getElementById('backdrop').hidden && getComputedStyle(document.querySelector('.start')).backgroundImage.includes('start-dark') && getComputedStyle(document.querySelector('.start-input')).height === '52px'));
  const before = await start.evaluate(() => document.querySelector('.start-logo').getBoundingClientRect().toJSON());
  check('Logo sitzt wie vorher mittig, 56 px', Math.abs(before.width - 56) < 1 && Math.abs(before.left + 28 - (await start.evaluate(() => innerWidth)) / 2) < 10, JSON.stringify(before));

  await start.click('#customize');
  await start.waitForSelector('#editor #ed-body');
  check('Bearbeiten-Modus oeffnet sich', await start.isVisible('#editor') && !(await start.isVisible('#customize')));
  await start.mouse.move(500, 40);
  const bare0 = () => start.evaluate(() => [...document.querySelectorAll('.block')].map((b) => getComputedStyle(b)).every((s) => s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.boxShadow === 'none'));
  check('Nicht gewaehlte Objekte haben keinen Hintergrund', await bare0());
  await start.click('#ed-tab-logo');
  await start.mouse.move(500, 40);
  check('Gewaehltes Objekt ist markiert', !(await bare0()));
  await start.mouse.click(60, 40);
  check('Klick ins Leere waehlt wieder ab', await bare0() && (await start.getAttribute('#ed-tab-background', 'aria-selected')) === 'true');
  const dock = await start.evaluate(() => ({ bar: document.querySelector('.ed-bar').getBoundingClientRect().toJSON(), bg: getComputedStyle(document.getElementById('editor')).backgroundColor, mid: document.getElementById('start-form').getBoundingClientRect().toJSON(), w: innerWidth, h: innerHeight }));
  check('Leiste liegt unten, die Seite bleibt mittig', dock.bar.bottom <= dock.h && dock.bar.top > dock.h - 80 && Math.abs(dock.mid.left + dock.mid.width / 2 - dock.w / 2) < 10 && dock.bg === 'rgba(0, 0, 0, 0)', JSON.stringify(dock));
  await start.click('#ed-bg-color');
  await waitFor(async () => (await lookOf(app)).background.kind === 'color');
  check('Hintergrund als Farbverlauf', (await start.evaluate(() => document.querySelector('.backdrop-layer').style.backgroundImage)).includes('linear-gradient'));

  for (const file of [png, tiff]) {
    const result = await setFile(app, 'background', file);
    const name = file === png ? 'PNG mit Sonderzeichen im Pfad' : 'TIFF wird umgewandelt';
    const shown = await waitFor(() => start.evaluate(async () => {
      const url = /url\("(.+)"\)/.exec(document.querySelector('.backdrop-layer')?.style.backgroundImage ?? '')?.[1];
      if (!url) return null;
      const image = new Image();
      image.src = url;
      await image.decode();
      return { w: image.naturalWidth, url };
    }));
    check(`Eigenes Bild: ${name}`, !result.error && shown?.w === 1600 && shown.url.includes(String(result.look.background.file.rev)), JSON.stringify({ result: result.error, shown }));
  }
  check('Altes Hintergrundbild wird aufgeraeumt', await waitFor(() => readdirSync(join(profile, 'look')).filter((f) => f.startsWith('background')).length === 1, 8000), readdirSync(join(profile, 'look')).join());
  const bad = await setFile(app, 'background', junk);
  check('Unlesbare Datei meldet Fehler und laesst den Hintergrund stehen', bad.error === 'unsupported' && bad.look.background.kind === 'file', JSON.stringify(bad.error));
  check('Bereichsanfragen fuer Videos', await start.evaluate(async () => {
    const src = /url\("(.+)"\)/.exec(document.querySelector('.backdrop-layer').style.backgroundImage)[1];
    const r = await fetch(src, { headers: { range: 'bytes=0-9' } });
    return r.status === 206 && (await r.arrayBuffer()).byteLength === 10;
  }));
  if (mp4) {
    await setFile(app, 'background', mp4);
    const playing = await waitFor(() => start.evaluate(() => {
      const v = document.querySelector('video.backdrop-layer');
      return v && v.videoWidth === 640 && v.readyState >= 2;
    }));
    check('MP4-Video als Hintergrund laedt', playing);
    const still = await setFile(app, 'background', avi);
    check('AVI: Standbild oder klare Meldung', still.error === 'unsupported' || still.look.background.file.still === true, JSON.stringify(still));
    console.log(`     AVI ergab: ${still.error ?? 'Standbild'}`);
    await setFile(app, 'background', tiff);
  } else console.log('     ffmpeg fehlt, Videotest uebersprungen');

  await start.click('#ed-tab-background');
  await slide(start, 'ed-dim', 35);
  await waitFor(async () => (await lookOf(app)).background.dim === 35);
  check('Abdunkeln wirkt', await start.evaluate(() => getComputedStyle(document.getElementById('backdrop'), '::after').opacity === '0.35'));

  await start.click('#ed-tab-logo');
  await start.click('#ed-logo-text');
  await start.fill('input#ed-logo-text', 'Davids Browser').catch(async () => start.fill('.ed-text', 'Davids Browser'));
  await waitFor(async () => (await lookOf(app)).logo.text === 'Davids Browser');
  check('Logo durch eigenen Text ersetzt', await start.evaluate(() => document.querySelector('.start-words')?.textContent === 'Davids Browser'));
  await setFile(app, 'logo', png);
  check('Logo durch eigenes Bild ersetzt', await waitFor(() => start.evaluate(() => document.querySelector('.start-logo.is-own')?.naturalWidth === 1600)));
  await start.click('#ed-logo-clock');
  check('Uhr statt Logo', /^\d{1,2}:\d{2}$/.test(await start.evaluate(() => document.querySelector('.start-words').textContent)));
  await slide(start, 'ed-logo-size', 120);
  await waitFor(async () => (await lookOf(app)).logo.size === 120);

  await start.click('#ed-tab-search');
  await start.click('#ed-shape-pill');
  await slide(start, 'ed-width', 520);
  await slide(start, 'ed-height', 60);
  await start.fill('#ed-search-text', 'Wohin?');
  await waitFor(async () => (await lookOf(app)).search.text === 'Wohin?');
  const search = await start.evaluate(() => {
    const el = document.getElementById('start-input');
    return { w: el.offsetWidth, h: el.offsetHeight, r: getComputedStyle(el).borderRadius, p: el.placeholder };
  });
  check('Suchleiste: Form, Breite, Hoehe, Text', search.w === 520 && search.h === 60 && search.r === '30px' && search.p === 'Wohin?', JSON.stringify(search));

  const spot = await start.evaluate(() => document.getElementById('start-form').getBoundingClientRect().toJSON());
  await start.mouse.move(spot.x + 60, spot.y + 30);
  await start.mouse.down();
  await start.mouse.move(spot.x, spot.y + 130, { steps: 6 });
  await start.mouse.up();
  const after = await start.evaluate(() => document.getElementById('start-form').getBoundingClientRect().toJSON());
  check('Suchleiste laesst sich ziehen', Math.abs(after.x - (spot.x - 60)) < 4 && Math.abs(after.y - (spot.y + 100)) < 4, JSON.stringify([spot, after]));
  const kept = await lookOf(app).then(async () => waitFor(async () => (await lookOf(app)).search.x !== 0));
  check('Verschobene Lage wird gespeichert', kept);
  await start.keyboard.press('Alt+ArrowUp');
  await waitFor(async () => Math.abs((await lookOf(app)).search.y) > 0);
  await start.evaluate(() => [...document.querySelectorAll('.ed-link')].find((b) => b.textContent.startsWith('Zurück')).click());
  await waitFor(async () => (await lookOf(app)).search.x === 0);
  check('Zurueck auf den Platz', await start.evaluate(() => document.getElementById('start-form').style.transform === ''));

  await start.click('#ed-shape-round');
  await waitFor(async () => (await lookOf(app)).search.shape === 'round');
  await start.click('#ed-reset-one');
  check('Nur die Suche zuruecksetzen, der Rest bleibt', await waitFor(async () => { const l = await lookOf(app); return l.search.shape === 'square' && l.search.width === 620 && l.search.text === '' && l.logo.kind === 'clock' && l.logo.size === 120 && l.background.dim === 35; }), JSON.stringify(await lookOf(app)));
  check('Danach gibt es dort nichts mehr zurueckzusetzen', await start.isDisabled('#ed-reset-one'));
  await start.click('#ed-tab-background');
  await start.click('#ed-reset-one');
  check('Hintergrund einzeln zuruecksetzen', await waitFor(async () => { const l = await lookOf(app); return l.background.kind === 'waves' && l.background.dim === 0 && l.background.file && l.logo.kind === 'clock'; }));
  await start.click('#ed-bg-file');
  check('Eigenes Bild ist danach noch da', await waitFor(async () => (await lookOf(app)).background.kind === 'file'));
  await start.click('#ed-tab-search');
  await start.click('#ed-shape-pill');
  await waitFor(async () => (await lookOf(app)).search.shape === 'pill');
  await start.click('#ed-tab-theme');
  await start.click('#ed-theme-ocean');
  await waitFor(async () => (await lookOf(app)).theme === 'ocean');
  const colors = await waitFor(() => ui.evaluate(() => {
    const s = document.documentElement.style;
    return s.getPropertyValue('--focus') ? { chrome: s.getPropertyValue('--chrome'), focus: s.getPropertyValue('--focus') } : null;
  }));
  check('Farbthema: Fenster bleibt schwarz, Akzent wird farbig', colors?.chrome === '#0b0d11' && colors.focus === '#3cc8cf', JSON.stringify(colors));
  await sleep(300);
  await shot(app, 'anpassen-modus.png');
  await start.click('#ed-done');
  check('Fertig schliesst den Modus', !(await start.isVisible('#editor')) && await start.isVisible('#customize'));
  await sleep(250);
  await shot(app, 'anpassen-fertig.png');

  for (const theme of ['midnight', 'ocean', 'forest', 'ember', 'rose', 'violet', 'graphite']) {
    for (const mode of ['dark', 'light']) {
      await app.evaluate(({ nativeTheme }, m) => { nativeTheme.themeSource = m; }, mode);
      await app.evaluate((_e, t) => globalThis.aurumDebug.hub.setLook({ theme: t }), theme);
      await sleep(220);
      const ratio = await ui.evaluate(() => {
        const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const probe = document.createElement('i');
        document.body.append(probe);
        const get = (name) => { probe.style.color = `var(${name})`; return lum(getComputedStyle(probe).color); };
        const on = (a, b) => { const x = get(a), y = get(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const out = { text: on('--text', '--chrome'), muted: on('--muted', '--chrome'), mutedPopup: on('--muted', '--popup'), focus: on('--focus', '--chrome') };
        probe.remove();
        return out;
      });
      if (Math.min(ratio.text, ratio.muted, ratio.mutedPopup, ratio.focus) < 4.5) check(`Kontrast ${theme} ${mode}`, false, JSON.stringify(ratio));
    }
  }
  check('Kontrast aller Farbthemen geprueft', true);
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  const size = (await lookOf(app)).logo.size;
  const ground = () => app.evaluate(async () => {
    const image = await globalThis.aurumDebug.hub.windows[0].captureTab(globalThis.aurumDebug.hub.windows[0].currentTab());
    const { width, height } = image.getSize();
    const data = image.toBitmap();
    return [0.1, 0.3, 0.45].flatMap((y) => { const at = (Math.floor(height * y) * width + Math.floor(width * 0.08)) * 4; return [...data.subarray(at, at + 3)]; });
  });
  await app.evaluate(() => globalThis.aurumDebug.hub.setLook({ theme: 'aurum', background: { kind: 'waves', dim: 0 } }));
  await sleep(600);
  const gold = await ground();
  const dark = [];
  for (const theme of ['midnight', 'ocean', 'forest', 'ember', 'rose', 'violet', 'graphite']) {
    await app.evaluate((_e, t) => globalThis.aurumDebug.hub.setLook({ theme: t, background: { kind: 'waves', dim: 0 }, logo: { kind: 'aurum', size: 72 } }), theme);
    await sleep(600);
    await shot(app, `thema-${theme}.png`);
    const now = await ground();
    if (now.some((v, i) => Math.abs(v - gold[i]) > 9)) dark.push(`${theme} ${now}`);
  }
  check('Alle Farbthemen haben denselben Grund wie Aurum', dark.length === 0, `${gold} / ${dark.join(' / ')}`);
  const painted = await start.evaluate(() => {
    const image = document.getElementById('start-logo');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const c = canvas.getContext('2d');
    c.drawImage(image, 0, 0, 32, 32);
    const d = c.getImageData(14, 16, 4, 4).data;
    return { own: image.src.startsWith('data:'), spread: Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]) };
  });
  check('Logo uebernimmt die Themenfarbe', painted.own && painted.spread < 40, JSON.stringify(painted));
  check('Logo auch im Tab gefaerbt', await ui.evaluate(() => [...document.querySelectorAll('.tab-logo')].every((i) => i.src.startsWith('data:image/png'))));
  await app.evaluate(() => globalThis.aurumDebug.hub.setLook({ theme: 'rose' }));
  await sleep(300);
  await start.evaluate(() => document.documentElement.style.setProperty('--start-image', 'url("assets/fehlt.webp")'));
  await sleep(400);
  const bare = await app.evaluate(async () => {
    const image = await globalThis.aurumDebug.hub.windows[0].captureTab(globalThis.aurumDebug.hub.windows[0].currentTab());
    const { width, height } = image.getSize();
    const at = (Math.floor(height * 0.15) * width + Math.floor(width * 0.1)) * 4;
    return [...image.toBitmap().subarray(at, at + 3)];
  });
  check('Kein buntes Aufblitzen, solange das Wellenbild fehlt', Math.max(...bare) < 30, bare.join());
  await start.evaluate(() => document.documentElement.style.removeProperty('--start-image'));
  await app.evaluate((_e, s) => globalThis.aurumDebug.hub.setLook({ theme: 'midnight', logo: { kind: 'clock', size: s } }), size);

  const marks = [['Mathe', 'Schule'], ['Deutsch', 'Schule'], ['Nachrichten', 'Lesen'], ['Rezepte', 'Lesen'], ['Werkzeug', '']];
  for (const [name, folder] of marks) {
    await ui.evaluate(([u, n, f]) => window.aurum.editBookmark(u, n, f), [`${base}/${name}`, name, folder]);
  }
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/Mathe`);
  for (const [name, folder] of marks) {
    await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/${name}`);
    await waitFor(() => app.evaluate((_e, t) => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === t, name));
    await ui.click('#bookmark');
    await waitFor(() => ui.evaluate(() => document.getElementById('bookmark').classList.contains('is-on')));
    await ui.evaluate(([u, n, f]) => window.aurum.editBookmark(u, n, f), [`${base}/${name}`, name, folder]);
  }
  await ui.click('#side-bookmarks');
  await ui.waitForSelector('#panel-list .row-mark');
  check('Lesezeichen: Symbol und eine Zeile je Eintrag', await ui.evaluate(() => [...document.querySelectorAll('.row-mark')].every((row) => row.querySelector('.row-icon') && row.offsetHeight <= 40) && document.querySelectorAll('.row-mark').length === 5));
  check('Ordner als Filter', await ui.evaluate(() => [...document.querySelectorAll('.folder-chip')].map((c) => c.textContent).sort().join() === 'Alle,Lesen,Schule'));
  await ui.locator('#panel-list .row-mark').nth(2).hover();
  await sleep(350);
  writeFileSync(join(outDir, 'lesezeichen-neu.png'), await ui.screenshot());
  await ui.evaluate(() => [...document.querySelectorAll('.folder-chip')].find((c) => c.textContent === 'Schule').click());
  check('Filter zeigt nur den Ordner', await waitFor(() => ui.evaluate(() => document.querySelectorAll('.row-mark').length === 2)));
  const row = ui.locator('#panel-list .row-mark', { hasText: 'Mathe' });
  await row.hover();
  await row.locator('.row-pin').click();
  const pinned = await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().filter((t) => t.pinned).map((t) => t.pageUrl).join()));
  check('Lesezeichen als angepinnter Tab', pinned === `${base}/Mathe`, pinned);
  await ui.evaluate((u) => window.aurum.openPinned(u), `${base}/Mathe`);
  await sleep(400);
  check('Zweites Anpinnen oeffnet keinen doppelten Tab', (await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().filter((t) => t.pinned).length)) === 1);

  await app.evaluate(() => globalThis.aurumDebug.hub.setLook({ tiles: { source: 'bookmarks' }, background: { kind: 'file', dim: 20 }, theme: 'midnight' }));
  await app.close();
  run = await launch();
  ({ app, ui, start } = run);
  const saved = await lookOf(app);
  check('Alles ist nach dem Neustart noch da', saved.theme === 'midnight' && saved.search.shape === 'pill' && saved.logo.kind === 'clock' && saved.background.kind === 'file' && existsSync(join(profile, 'look', saved.background.file.file)), JSON.stringify(saved));
  check('Kacheln aus Lesezeichen', await waitFor(() => start.evaluate(() => [...document.querySelectorAll('.tile-name')].some((n) => n.textContent === 'Rezepte'))));

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/fremd`);
  const foreign = await waitFor(() => app.windows().find((p) => p.url() === `${base}/fremd`));
  const leak = await foreign.evaluate(async () => {
    const image = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve('geladen'); i.onerror = () => resolve('gesperrt'); i.src = 'app://aurum/pages/look/background'; setTimeout(() => resolve('offen'), 3000); });
    const data = await fetch('app://aurum/pages/look.json').then((r) => r.text()).catch(() => 'gesperrt');
    return { image, data: data.slice(0, 40), api: typeof window.aurumStart };
  });
  check('Fremde Seiten sehen weder Hintergrund noch Einstellungen', leak.image === 'gesperrt' && leak.data === 'gesperrt' && leak.api === 'undefined', JSON.stringify(leak));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].showSettings('aussehen'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().includes('settings.html')));
  await settings.waitForSelector('#look-forest', { state: 'attached' });
  await reveal(settings, 'look-forest');
  await settings.click('#look-forest');
  check('Farbthema in den Einstellungen', await waitFor(async () => (await lookOf(app)).theme === 'forest'));
  await sleep(400);
  await shot(app, 'einstellungen-aussehen.png');
  await reveal(settings, 'look-edit');
  await settings.click('#look-edit');
  const again = await waitFor(() => app.windows().filter((p) => p.url().startsWith(START)).at(-1));
  check('Einstellungen oeffnen den Bearbeiten-Modus', await waitFor(() => again.isVisible('#editor')));
  await again.click('#ed-reset');
  await again.click('#ed-reset');
  check('Zuruecksetzen stellt alles wieder her', await waitFor(async () => { const l = await lookOf(app); return l.theme === 'aurum' && l.background.kind === 'waves' && l.logo.kind === 'aurum'; }));

  await app.evaluate(() => globalThis.aurumDebug.privateDispatcher.hints.constructor.name);
  const header = await app.evaluate(() => ({ a: globalThis.aurumDebug.dispatcher.hints.high, b: globalThis.aurumDebug.privateDispatcher.hints.high }));
  check('Private Tabs melden dieselben Browserdaten wie normale', header.a['sec-ch-ua-platform-version'] === header.b['sec-ch-ua-platform-version'] && header.a['sec-ch-ua-platform-version'] !== '"10.0.0"', JSON.stringify(header));
  check('Browserdaten sind beim naechsten Start sofort da', JSON.parse(readFileSync(join(profile, 'hints.json'), 'utf8')).data.brands.length > 0);
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await run.app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((ok) => !ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
