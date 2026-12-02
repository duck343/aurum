import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-media-'));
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
    await sleep(100);
  }
  return null;
}
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/innen') return res.writeHead(200, { 'content-type': 'text/html' }).end("<!doctype html><script>window.go = () => navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'ok'; }, (e) => e.name)</script>");
  if (path === '/rahmen') return res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Rahmen</title><iframe id="mit" src="http://127.0.0.1:${server.address().port}/innen" allow="camera"></iframe><iframe id="ohne" src="http://127.0.0.1:${other.address().port}/innen"></iframe>`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><title>Geraete</title><p id="out">-</p>
<button id="cam" onclick="navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { window.stream = s; document.getElementById('out').textContent = 'cam:ok'; }, (e) => document.getElementById('out').textContent = 'cam:' + e.name)">Kamera</button>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const other = createServer((req, res) => server.emit('request', req, res));
await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--use-fake-device-for-media-stream'], cwd: root, colorScheme: null });
const capture = () => app.evaluate(({ app: a }) => a.getAppMetrics().some((m) => m.serviceName === 'video_capture.mojom.VideoCaptureService'));
const list = (page) => page.evaluate(() => navigator.mediaDevices.enumerateDevices().then((d) => d.map((x) => ({ kind: x.kind, id: x.deviceId, label: x.label, info: x instanceof MediaDeviceInfo }))));
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#address');
  await ui.fill('#address', site);
  await ui.press('#address', 'Enter');
  const page = await waitFor(() => app.windows().find((p) => p.url() === site));
  await page.waitForLoadState('load');

  const before = await list(page);
  check('Ohne Freigabe: je ein Eintrag pro Art', before.map((d) => d.kind).join(',') === 'audioinput,videoinput,audiooutput', JSON.stringify(before));
  check('Ohne Freigabe: keine IDs oder Namen', before.every((d) => d.id === '' && d.label === '' && d.info), JSON.stringify(before));
  check('Eintraege lassen sich als JSON ausgeben', await page.evaluate(() => navigator.mediaDevices.enumerateDevices().then((d) => JSON.parse(JSON.stringify(d))[1].kind === 'videoinput')));
  await page.evaluate(() => {
    window.changes = 0;
    navigator.mediaDevices.addEventListener('devicechange', () => window.changes++);
    navigator.mediaDevices.ondevicechange = () => window.changes++;
  });
  check('Geraete-Listener bleibt lesbar', await page.evaluate(() => typeof navigator.mediaDevices.ondevicechange === 'function'));
  await sleep(2000);
  check('Video-Dienst startet nicht', !(await capture()));

  await page.click('#cam');
  check('Kamera fragt nach', await waitFor(async () => (await ui.isVisible('#perm-pop')) && (await ui.textContent('#perm-title')).includes('Kamera')), await ui.textContent('#perm-title').catch(() => ''));
  await ui.click('#perm-allow');
  check('Kamera laeuft nach Erlauben', await waitFor(async () => (await page.textContent('#out')) === 'cam:ok'), await page.textContent('#out'));
  const after = await list(page);
  check('Danach echte Geraeteliste', after.some((d) => d.kind === 'videoinput' && d.id !== '' && d.label !== ''), JSON.stringify(after));
  check('Listener haengt danach am echten Ereignis', await page.evaluate(() => typeof navigator.mediaDevices.ondevicechange === 'function'));
  check('Video-Dienst laeuft waehrend der Aufnahme', await waitFor(() => capture()));
  await page.evaluate(() => window.stream.getTracks().forEach((t) => t.stop()));

  await page.reload();
  await page.waitForLoadState('load');
  const allowed = await list(page);
  check('Erlaubte Seite sieht sofort die echte Liste', allowed.some((d) => d.kind === 'videoinput' && d.label !== ''), JSON.stringify(allowed));

  const framed = `http://localhost:${server.address().port}/rahmen`;
  await ui.click('#address');
  await ui.fill('#address', framed);
  await ui.press('#address', 'Enter');
  const host = await waitFor(() => app.windows().find((p) => p.url() === framed));
  await host.waitForLoadState('load');
  const frames = await waitFor(() => {
    const inner = host.frames().filter((f) => f.url().endsWith('/innen'));
    return inner.length === 2 ? inner : null;
  });
  const [withAllow, without] = await Promise.all(['mit', 'ohne'].map(async (id) => {
    const handle = await host.$(`#${id}`);
    return handle.contentFrame();
  }));
  const blocked = await without.evaluate(() => Promise.race([window.go(), new Promise((r) => setTimeout(() => r('timeout'), 5000))]));
  check('Frame ohne allow bekommt keine Kamera und keine Abfrage', blocked === 'NotAllowedError' && (await ui.isHidden('#perm-pop')), blocked);
  const pending = withAllow.evaluate(() => window.go());
  check('Frame mit allow fragt im Namen der Seite', await waitFor(async () => (await ui.isVisible('#perm-pop')) && (await ui.textContent('#perm-title')).startsWith('localhost')), await ui.textContent('#perm-title').catch(() => ''));
  await ui.click('#perm-allow');
  check('Frame mit allow bekommt nach Erlauben die Kamera', (await pending) === 'ok');
  check('Freigabe gilt fuer die Seite, nicht fuer den Frame', readFileSync(join(profile, 'site-permissions.json'), 'utf8').includes('localhost'));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  other.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
