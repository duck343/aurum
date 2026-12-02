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
const work = mkdtempSync(join(tmpdir(), 'aurum-reader-'));
mkdirSync(outDir, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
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

const para = (n) => `<p>Absatz ${n}: Die Stadtwerke haben im Herbst neue Leitungen verlegt, damit die Versorgung im Winter stabil bleibt. Anwohner berichten, dass die Arbeiten schneller als geplant abgeschlossen wurden und der Verkehr kaum gestört war.</p>`;
const article = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Neue Leitungen fuer die Altstadt - Testzeitung</title>
<meta property="og:site_name" content="Testzeitung"><meta name="author" content="Mara Beispiel">
<script>window.__evil = 1</script></head><body>
<nav><a href="/">Start</a> <a href="/politik">Politik</a> <a href="/sport">Sport</a></nav>
<aside class="ad">Werbung: Kaufen Sie jetzt</aside>
<article><h1>Neue Leitungen fuer die Altstadt</h1>
<p class="byline">Von Mara Beispiel</p>
${Array.from({ length: 6 }, (_, i) => para(i + 1)).join('')}
<p>Ein <a href="javascript:alert(1)">gefaehrlicher Link</a>, ein <a href="/weiter">relativer Link</a> und <img src="x" onerror="window.__evil=2">.</p>
<iframe src="https://example.com/"></iframe>
<p onclick="window.__evil=3">${'Noch mehr Text fuer die Erkennung. '.repeat(12)}</p>
<pre><code>const leitung = 1;</code></pre>
${Array.from({ length: 4 }, (_, i) => para(i + 7)).join('')}
</article><footer>Impressum</footer></body></html>`;
const short = '<!doctype html><title>Kurz</title><p>Nur ein Satz.</p>';
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(req.url.startsWith('/kurz') ? short : article);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const pageContents = (url) => app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(u))?.id ?? null, url);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#address');
  await ui.fill('#address', `${base}/kurz`);
  await ui.press('#address', 'Enter');
  const shortId = await waitFor(() => pageContents(`${base}/kurz`));
  await sleep(400);
  const shortProbe = await app.evaluate(({ webContents }, id) => globalThis.aurumDebug.reader.probe(webContents.fromId(id)), shortId);
  check('Kurze Seite gilt nicht als lesbar', shortProbe === false, String(shortProbe));
  await ui.click('#address');
  await ui.fill('#address', `${base}/artikel`);
  await ui.press('#address', 'Enter');
  const id = await waitFor(() => pageContents(`${base}/artikel`));
  await sleep(400);
  const probe = await app.evaluate(({ webContents }, wid) => globalThis.aurumDebug.reader.probe(webContents.fromId(wid)), id);
  check('Artikel gilt als lesbar', probe === true, String(probe));
  const target = await app.evaluate(({ webContents }, wid) => globalThis.aurumDebug.reader.extract(webContents.fromId(wid)), id);
  check('Extraktion liefert eine Leseadresse', typeof target === 'string' && target.startsWith('app://aurum/pages/reader.html#'), String(target));
  await app.evaluate(({ webContents }, [wid, url]) => webContents.fromId(wid).loadURL(url), [id, target]);
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/reader.html')));
  await page.waitForSelector('#reader-text p');
  check('Titel steht oben', (await page.textContent('#reader-title')) === 'Neue Leitungen fuer die Altstadt', await page.textContent('#reader-title'));
  check('Seitenname aus og:site_name', (await page.textContent('#reader-site')) === 'Testzeitung', await page.textContent('#reader-site'));
  check('Autor und Lesezeit in der Zeile darunter', /Mara Beispiel/.test(await page.textContent('#reader-meta')) && /Minute/.test(await page.textContent('#reader-meta')), await page.textContent('#reader-meta'));
  check('Fenstertitel ist der Artikeltitel', (await page.title()) === 'Neue Leitungen fuer die Altstadt', await page.title());
  const body = await page.textContent('#reader-text');
  check('Navigation, Werbung und Fusszeile sind weg', !/Politik|Werbung|Impressum/.test(body), body.slice(0, 200));
  check('Alle Absaetze sind da', [1, 5, 10].every((n) => body.includes(`Absatz ${n}:`)));
  const unsafe = await page.evaluate(() => ({
    scripts: document.querySelectorAll('#reader-text script, #reader-text iframe').length,
    handlers: [...document.querySelectorAll('#reader-text *')].filter((el) => [...el.attributes].some((a) => a.name.startsWith('on') || a.name === 'style')).length,
    js: [...document.querySelectorAll('#reader-text a')].filter((a) => a.getAttribute('href')?.startsWith('javascript')).length,
    relative: [...document.querySelectorAll('#reader-text a')].map((a) => a.href).find((h) => h.endsWith('/weiter')) ?? '',
    evil: window.__evil ?? null,
    code: document.querySelector('#reader-text pre code')?.textContent ?? '',
  }));
  check('Keine Skripte, Frames, Ereignis-Attribute oder Stile', unsafe.scripts === 0 && unsafe.handlers === 0, JSON.stringify(unsafe));
  check('javascript:-Link ist entschaerft', unsafe.js === 0);
  check('Relativer Link zeigt auf die Originalseite', unsafe.relative === `${base}/weiter`, unsafe.relative);
  check('Kein Seitenskript lief in der Leseansicht', unsafe.evil === null, String(unsafe.evil));
  check('Codeblock bleibt erhalten', unsafe.code === 'const leitung = 1;', unsafe.code);
  const before = await page.evaluate(() => getComputedStyle(document.querySelector('.reader')).fontSize);
  await page.click('#reader-larger');
  const after = await page.evaluate(() => getComputedStyle(document.querySelector('.reader')).fontSize);
  check('Schrift groesser wirkt', parseFloat(after) > parseFloat(before), `${before} ${after}`);
  await page.click('#reader-face');
  check('Schriftart wechselt auf serifenlos', await page.evaluate(() => document.documentElement.classList.contains('reader-sans')));
  for (const theme of ['light', 'dark']) {
    await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, theme);
    await sleep(300);
    const shot = await app.evaluate(async ({ webContents }, wid) => (await webContents.fromId(wid).capturePage()).toPNG().toString('base64'), id);
    writeFileSync(join(outDir, `reader-${theme}.png`), Buffer.from(shot, 'base64'));
  }
  await page.click('#reader-face');
  const stale = target.replace(/id=[^&]+/, 'id=weg');
  await app.evaluate(({ webContents }, wid) => webContents.fromId(wid).loadURL('app://aurum/pages/start.html'), id);
  await app.evaluate(({ webContents }, [wid, url]) => webContents.fromId(wid).loadURL(url), [id, stale]);
  check('Veraltete Leseadresse fuehrt zur Originalseite', await waitFor(async () => (await app.evaluate(({ webContents }, wid) => webContents.fromId(wid).getURL(), id)) === `${base}/artikel`, 6000));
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
