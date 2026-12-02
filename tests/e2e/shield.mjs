import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-shield-'));
const online = !process.argv.includes('--offline');
mkdirSync(outDir, { recursive: true });

const checks = [];
const facts = {};
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 240) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 200) : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 12000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      last = undefined;
    }
    await sleep(100);
  }
  return last;
}
const findPage = (app, test, timeout = 15000) => waitFor(() => app.windows().find((page) => {
  try {
    return test(page.url());
  } catch {
    return false;
  }
}), timeout);

const hits = [];
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const url = new URL(req.url, 'http://x');
  hits.push(`${host}${url.pathname}`);
  const js = (body) => res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }).end(body);
  if (url.pathname === '/pagead/js/adsbygoogle.js') return js('window.__ads = true;');
  if (url.pathname === '/tag/js/gpt.js') return js('window.__gptReal = true;');
  if (url.pathname === '/eigen.js') return js('window.__own = true;');
  if (url.pathname === '/collect') return js('ok');
  if (url.pathname === '/pixel.gif') return res.writeHead(200, { 'content-type': 'image/gif' }).end(Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64'));
  if (url.pathname === '/ersatz') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Ersatz</title><script src="https://www.googletagservices.com/tag/js/gpt.js"></script><script>window.__gpt = { type: typeof window.googletag, version: window.googletag && window.googletag.getVersion ? String(window.googletag.getVersion()) : null };</script>');
  if (url.pathname === '/frame') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Frame</title><script src="http://pagead2.googlesyndication.com:${port}/pagead/js/adsbygoogle.js"></script><script>parent.postMessage({ frameAds: !!window.__ads }, '*')</script>`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><title>Schutztest</title>
<h1>Schutztest</h1>
<script>window.__result = { img: 'pending', fetch: 'pending', frame: 'pending' }; addEventListener('message', (e) => { if (e.data && 'frameAds' in e.data) window.__result.frame = e.data.frameAds ? 'loaded' : 'blocked'; });</script>
<script src="http://pagead2.googlesyndication.com:${port}/pagead/js/adsbygoogle.js"></script>
<script src="http://www.googletagservices.com:${port}/tag/js/gpt.js"></script>
<script src="/eigen.js"></script>
<img src="http://ad.doubleclick.net:${port}/pixel.gif" onload="window.__result.img='loaded'" onerror="window.__result.img='blocked'">
<iframe src="/frame" width="10" height="10"></iframe>
<script>fetch('http://ad.doubleclick.net:${port}/collect').then(() => { window.__result.fetch = 'loaded'; }, () => { window.__result.fetch = 'blocked'; });</script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const site = `http://seite.test:${port}`;

function launch(profile, extra = []) {
  return electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', ...extra], cwd: root, colorScheme: null });
}
async function uiOf(app) {
  const ui = await findPage(app, (url) => url === 'app://aurum/index.html');
  await ui.waitForSelector('#address');
  return ui;
}
async function go(ui, text) {
  await ui.click('#address');
  await ui.fill('#address', text);
  await ui.press('#address', 'Enter');
}
const debug = (app, fn, arg) => app.evaluate(fn, arg);
const pageState = (page) => page.evaluate(() => ({ ads: !!window.__ads, own: !!window.__own, gptReal: !!window.__gptReal, googletag: typeof window.googletag, ...window.__result }));
async function capture(app, name) {
  await sleep(400);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, 'base64'));
}

let app = await launch(join(work, 'fixture'), ['--host-resolver-rules=MAP * 127.0.0.1']);
try {
  const ui = await uiOf(app);
  const engine = await waitFor(() => debug(app, () => {
    const d = globalThis.aurumDebug;
    return d.shield.active ? { from: d.shield.loadedFrom, ms: d.shield.loadMs } : null;
  }), 8000);
  facts.engine = engine;
  check('Engine im Browser geladen', !!engine, JSON.stringify(engine));

  await go(ui, `${site}/`);
  const page = await findPage(app, (url) => url === `${site}/`);
  const state = await waitFor(async () => {
    const s = await pageState(page);
    return s.img !== 'pending' && s.fetch !== 'pending' && s.frame !== 'pending' ? s : null;
  }, 10000);
  facts.fixture = state;
  check('Werbeskript wird nicht ausgefuehrt', state && !state.ads, JSON.stringify(state));
  check('Eigenes Skript der Seite laeuft', state && state.own);
  check('Tracker-Bild blockiert', state && state.img === 'blocked');
  check('Tracker-Abruf erreicht den Server nicht', state && !hits.some((hit) => hit.includes('doubleclick.net/collect')), `${state?.fetch} ${hits.join(' ')}`);
  check('Werbeskript im Frame blockiert', state && state.frame === 'blocked');
  check('Geblockte Server wurden nie kontaktiert', !hits.some((hit) => /googlesyndication|doubleclick|google-analytics|googletagservices/.test(hit)), hits.join(' '));
  const count = await waitFor(async () => Number(await ui.textContent('#shields-count')) >= 5 ? Number(await ui.textContent('#shields-count')) : 0, 4000);
  facts.count = count;
  check('Zaehler zeigt blockierte Anfragen', count >= 5, await ui.textContent('#shields-count'));
  await ui.click('#shields');
  check('Schutz-Fenster nennt die Seite', await waitFor(async () => (await ui.isVisible('#shields-pop')) && ((await ui.textContent('#shields-host')) ?? '').startsWith('seite.test'), 3000), await ui.textContent('#shields-host'));
  check('Schutz-Fenster nennt die Anzahl gross', Number((await ui.textContent('#shields-total')).replace(/\D/g, '')) >= 5 && (await ui.textContent('#shields-note')) === 'Anfragen auf dieser Seite blockiert', `${await ui.textContent('#shields-total')} ${await ui.textContent('#shields-note')}`);
  check('Schutz-Fenster listet die Schutzarten', (await ui.locator('#shields-rows .pref').count()) === 8 && (await ui.textContent('#shields-state')) === 'Schutz ist aktiv');
  check('Schutz-Fenster hat Weg zu den Einstellungen', await ui.isVisible('#shields-settings'));
  await capture(app, 'schutz-fenster');

  hits.length = 0;
  await ui.click('#shields-switch');
  const off = await waitFor(async () => {
    const s = await pageState(page).catch(() => null);
    return s && s.ads && s.img === 'loaded' && s.fetch === 'loaded' ? s : null;
  }, 10000);
  check('Schutz aus: Seite laedt Werbung wieder', !!off, JSON.stringify(off ?? (await pageState(page).catch(() => null))));
  check('Schutz aus: Zaehler leer', (await ui.textContent('#shields-count')) === '');
  check('Ausnahme wird gespeichert', await waitFor(() => existsSync(join(work, 'fixture', 'shields.json')) && readFileSync(join(work, 'fixture', 'shields.json'), 'utf8').includes('seite.test'), 3000));
  await ui.press('#shields-switch', 'Escape').catch(() => {});
  await ui.click('#shields').catch(() => {});
  await ui.click('#shields-switch');
  const on = await waitFor(async () => {
    const s = await pageState(page).catch(() => null);
    return s && !s.ads && s.img === 'blocked' ? s : null;
  }, 10000);
  check('Schutz wieder an: Werbung blockiert', !!on);
  await ui.press('#shields-switch', 'Escape').catch(() => {});

  await go(ui, `${site}/?fbclid=abc123&seite=1`);
  const cleaned = await waitFor(() => /[?&]seite=1/.test(page.url()) && !page.url().includes('fbclid') ? page.url() : null, 8000);
  check('Tracking-Parameter aus der Adresse entfernt', !!cleaned, page.url());

  const timing = await debug(app, () => ({ timing: globalThis.aurumDebug.dispatcher.timing(), stats: globalThis.aurumDebug.dispatcher.stats }));
  facts.fixtureTiming = timing;
  check('Messwerte der Netzwerkstelle vorhanden', !!timing.timing && timing.stats.blocked > 0, JSON.stringify(timing));
} catch (err) {
  check('Fixture-Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
}

if (online) {
  app = await launch(join(work, 'online'));
  try {
    const ui = await uiOf(app);
    await waitFor(() => debug(app, () => globalThis.aurumDebug.shield.active), 8000);

    const before = await debug(app, () => globalThis.aurumDebug.dispatcher.stats.redirected);
    await go(ui, `http://127.0.0.1:${port}/ersatz`);
    const ersatz = await findPage(app, (url) => url.endsWith('/ersatz'), 10000);
    const gpt = ersatz ? await waitFor(() => ersatz.evaluate(() => window.__gpt), 8000) : null;
    const redirected = (await debug(app, () => globalThis.aurumDebug.dispatcher.stats.redirected)) - before;
    facts.surrogate = { gpt, redirected };
    check('Ersatzskript statt echtem Werbeskript', !!gpt && gpt.type === 'object' && redirected >= 1, JSON.stringify(facts.surrogate));
    const guess = ersatz ? await ersatz.evaluate(() => fetch('aurum-res://r/1').then((r) => r.status, () => 'failed')) : null;
    check('Ersatzskripte sind von Seiten nicht erratbar', guess === 404 || guess === 'failed', guess);

    await go(ui, 'https://adblock-tester.com/');
    const test = await findPage(app, (url) => url.startsWith('https://adblock-tester.com'), 40000);
    await sleep(25000);
    const score = test ? await test.evaluate(() => {
      const text = document.body.innerText.replace(/\s+/g, ' ');
      const points = text.match(/(\d{1,3})\s*(?:points|Punkte)[^0-9]{0,20}100/i) ?? text.match(/(\d{1,3})\s*\/\s*100/);
      return { points: points ? Number(points[1]) : null, snippet: text.slice(0, 300) };
    }).catch((e) => ({ error: String(e) })) : null;
    facts.adblockTester = score;
    check('Werbetestseite geladen und ausgewertet', !!score && score.points !== null, JSON.stringify(score));
    await capture(app, 'werbetest');

    await debug(app, () => globalThis.aurumDebug.dispatcher.resetTiming());
    for (const url of ['https://www.heise.de/', 'https://www.chip.de/', 'https://www.fandom.com/']) {
      await go(ui, url);
      await sleep(9000);
    }
    const real = await debug(app, () => ({ timing: globalThis.aurumDebug.dispatcher.timing(), stats: globalThis.aurumDebug.dispatcher.stats }));
    facts.realTiming = real;
    check('Auf echten Seiten wird blockiert', real.stats.blocked + real.stats.redirected > 10, JSON.stringify(real));

    const stall = (kind) => debug(app, async (_electron, what) => {
      const { monitorEventLoopDelay } = process.mainModule.require('node:perf_hooks');
      const histogram = monitorEventLoopDelay({ resolution: 1 });
      histogram.enable();
      const started = Date.now();
      let result = null;
      if (what === 'idle') await new Promise((resolve) => setTimeout(resolve, 1200));
      else if (what === 'reload') result = await globalThis.aurumDebug.shield.reload();
      else result = await globalThis.aurumDebug.shield.update(true);
      histogram.disable();
      return { result, totalMs: Date.now() - started, maxStallMs: +(histogram.max / 1e6).toFixed(1), from: globalThis.aurumDebug.shield.loadedFrom };
    }, kind);
    const idle = await stall('idle');
    const update = await stall('update');
    const swaps = [await stall('reload'), await stall('reload'), await stall('reload')];
    facts.stall = { idleFloorMs: idle.maxStallMs, updateMs: update.totalMs, updateStallMs: update.maxStallMs, swapMs: swaps.map((x) => x.totalMs), swapStallMs: swaps.map((x) => x.maxStallMs), update: update.result };
    check('Listen-Update baut neue Engine und tauscht sie', update.result.ok && update.result.changed && update.from === 'profile', JSON.stringify(update));
    check('Engine-Tausch haelt den Hauptprozess unter 22 ms an', swaps.every((x) => x.result === true && x.maxStallMs < 22), JSON.stringify(facts.stall));
    await go(ui, 'https://www.heise.de/');
    await sleep(7000);
    const after = await debug(app, () => globalThis.aurumDebug.dispatcher.stats);
    check('Nach dem Tausch wird weiter blockiert', after.blocked + after.redirected > real.stats.blocked + real.stats.redirected, JSON.stringify(after));
  } catch (err) {
    check('Online-Lauf ohne Abbruch', false, err.stack ?? err.message);
  } finally {
    await app.close().catch(() => {});
  }
}

server.close();
try {
  rmSync(work, { recursive: true, force: true });
} catch {}
const bad = checks.filter((c) => !c.ok);
writeFileSync(join(outDir, 'shield.json'), JSON.stringify({ passed: checks.length - bad.length, failed: bad.length, facts, checks }, null, 2));
console.log(`\n${checks.length - bad.length}/${checks.length} bestanden`);
console.log(JSON.stringify(facts, null, 1));
process.exit(bad.length ? 1 : 0);
