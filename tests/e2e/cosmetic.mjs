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
const work = mkdtempSync(join(tmpdir(), 'aurum-cosmetic-'));
mkdirSync(outDir, { recursive: true });

const checks = [];
const facts = {};
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 240) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 220) : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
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

const BLOCKS = '<div class="banner-ad" id="c1">Werbung 1</div><div id="ad_banner">Werbung 2</div><div data-ad-targeting="x" id="c3">Werbung 3</div><ins class="adsbygoogle" data-ad-slot="1" id="c4" style="display:block">Werbung 4</ins><div class="inhalt" id="ok">Inhalt</div>';
const REPORT = `(() => { const shown = (id) => { const e = document.getElementById(id); return e ? getComputedStyle(e).display !== 'none' : null; }; return { c1: shown('c1'), c2: shown('ad_banner'), c3: shown('c3'), c4: shown('c4'), c5: shown('c5'), ok: shown('ok') }; })()`;

const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const url = new URL(req.url, 'http://x');
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (host === 'swame.com') {
    return html('<!doctype html><title>Skript</title><script>window.__first = window.is_adblocked; window.is_adblocked = true; window.__after = window.is_adblocked;</script><p>Skripttest</p>');
  }
  if (url.pathname === '/kind') {
    return html(`<!doctype html><title>Kind</title>${BLOCKS}<script>setTimeout(() => parent.postMessage({ from: 'kind', state: ${REPORT} }, '*'), 700)</script>`);
  }
  const srcdoc = `${BLOCKS}<script>setTimeout(() => parent.postMessage({ from: 'srcdoc', state: ${REPORT} }, '*'), 700)<\/script>`.replace(/"/g, '&quot;');
  html(`<!doctype html><title>Kosmetik</title>
<script>window.__frames = {}; addEventListener('message', (e) => { if (e.data && e.data.from) window.__frames[e.data.from] = e.data.state; });</script>
${BLOCKS}
<iframe src="/kind" width="200" height="60"></iframe>
<iframe srcdoc="${srcdoc}" width="200" height="60"></iframe>
<script>setTimeout(() => { const late = document.createElement('div'); late.className = 'ad-slot'; late.id = 'c5'; late.textContent = 'Werbung 5'; document.body.appendChild(late); }, 900);</script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP * 127.0.0.1'], cwd: root, colorScheme: null });
try {
  const ui = await findPage(app, (url) => url === 'app://aurum/index.html');
  await ui.waitForSelector('#address');
  const go = async (text) => {
    await ui.click('#address');
    await ui.fill('#address', text);
    await ui.press('#address', 'Enter');
  };
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.shield.active), 8000);

  await go(`http://seite.test:${port}/`);
  const page = await findPage(app, (url) => url === `http://seite.test:${port}/`);
  const state = await waitFor(async () => {
    const s = await page.evaluate(REPORT);
    return s.c5 === false ? s : null;
  }, 8000) ?? (await page.evaluate(REPORT));
  facts.main = state;
  check('Werbeflaechen im Hauptframe ausgeblendet', state.c1 === false && state.c2 === false && state.c3 === false && state.c4 === false, JSON.stringify(state));
  check('Nachtraeglich eingefuegte Werbeflaeche ausgeblendet', state.c5 === false, JSON.stringify(state));
  check('Normaler Inhalt bleibt sichtbar', state.ok === true);
  const frames = await waitFor(() => page.evaluate(() => (window.__frames.kind && window.__frames.srcdoc ? window.__frames : null)), 6000);
  facts.frames = frames;
  check('Ausblenden im eingebetteten Frame', !!frames && frames.kind.c1 === false && frames.kind.c3 === false && frames.kind.ok === true, JSON.stringify(frames?.kind));
  check('Ausblenden im srcdoc-Frame', !!frames && frames.srcdoc.c1 === false && frames.srcdoc.c3 === false && frames.srcdoc.ok === true, JSON.stringify(frames?.srcdoc));
  check('Seite hat weiterhin keine Browser-API', await page.evaluate(() => typeof window.aurum === 'undefined' && typeof window.require === 'undefined' && typeof window.ipcRenderer === 'undefined'));

  await ui.click('#shields');
  await ui.click('#shields-switch');
  const off = await waitFor(async () => {
    const s = await page.evaluate(REPORT).catch(() => null);
    return s && s.c1 === true && s.c3 === true ? s : null;
  }, 8000);
  check('Schutz aus: Werbeflaechen wieder sichtbar', !!off, JSON.stringify(off ?? (await page.evaluate(REPORT).catch(() => null))));
  await ui.click('#shields-switch');
  await waitFor(async () => (await page.evaluate(REPORT).catch(() => ({}))).c1 === false, 8000);
  await ui.press('#shields-switch', 'Escape').catch(() => {});

  await go(`http://swame.com:${port}/`);
  const scriptPage = await findPage(app, (url) => url === `http://swame.com:${port}/`);
  const script = scriptPage ? await waitFor(() => scriptPage.evaluate(() => ({ first: window.__first, after: window.__after, now: window.is_adblocked })), 5000) : null;
  facts.scriptlet = script;
  check('Scriptlet laeuft vor dem ersten Seitenskript', !!script && script.first === false, JSON.stringify(script));
  check('Scriptlet haelt den Wert gegen die Seite fest', !!script && script.after === false && script.now === false, JSON.stringify(script));
  check('Scriptlet-Funktionen sind fuer die Seite unsichtbar', scriptPage && (await scriptPage.evaluate(() => typeof window.setConstantFn === 'undefined' && typeof window.safeSelf === 'undefined' && typeof window.scriptletGlobals === 'undefined')));

  facts.stats = await app.evaluate(() => globalThis.aurumDebug.cosmetics.stats);
  facts.avgAnswerUs = facts.stats.answered ? +(facts.stats.answerUsTotal / Math.max(1, facts.stats.answered)).toFixed(1) : null;
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const bad = checks.filter((c) => !c.ok);
writeFileSync(join(outDir, 'cosmetic.json'), JSON.stringify({ passed: checks.length - bad.length, failed: bad.length, facts, checks }, null, 2));
console.log(`\n${checks.length - bad.length}/${checks.length} bestanden`);
console.log(JSON.stringify(facts));
process.exit(bad.length ? 1 : 0);
