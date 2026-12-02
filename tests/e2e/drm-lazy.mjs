import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-drm-'));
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
    await sleep(50);
  }
  return null;
}

let loads = 0;
const EME = `<!doctype html><title>warte</title><p id="r">...</p><script>
navigator.requestMediaKeySystemAccess('com.widevine.alpha',[{initDataTypes:['cenc'],videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"',robustness:''}]}])
  .then(a=>{document.title='ok '+a.keySystem},e=>{document.title='fehler '+e.name});
</script>`;
const server = createServer((req, res) => {
  if (req.url.startsWith('/eme')) loads++;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(req.url.startsWith('/eme') ? EME : '<!doctype html><title>Schnell</title><p>x</p>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;

const started = Date.now();
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', `${site}/schnell`], cwd: root, colorScheme: null });
try {
  const fast = await waitFor(() => app.windows().find((p) => p.url() === `${site}/schnell`), 15000);
  await fast.waitForLoadState('load');
  const firstLoad = Date.now() - started;
  const drmState = await app.evaluate(({ components }) => components ? Object.values(components.status()).map((c) => c.status).join(',') : 'none');
  check('Erste Seite wartet nicht auf DRM', firstLoad < 3500, `${firstLoad} ms, DRM ${drmState}`);
  console.log(`erste Seite nach ${firstLoad} ms, DRM-Status da: ${drmState}`);
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'));
  await ui.click('#address');
  await ui.fill('#address', `${site}/eme`);
  await ui.press('#address', 'Enter');
  const page = await waitFor(() => app.windows().find((p) => p.url() === `${site}/eme`));
  const title = await waitFor(async () => { const t = await page.title(); return t.startsWith('ok') ? t : null; }, 20000);
  check('Geschuetzte Seite bekommt Widevine (bei Bedarf nach automatischem Neuladen)', !!title, `${await page.title()} nach ${loads} Ladevorgaengen`);
  console.log(`EME-Seite: ${title}, Ladevorgaenge ${loads}`);
  check('Hoechstens ein zusaetzliches Neuladen', loads <= 2, String(loads));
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
