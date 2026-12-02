import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-dlresume-'));
const profile = join(work, 'p');
const downloads = join(work, 'downloads');
mkdirSync(downloads, { recursive: true });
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
    await sleep(100);
  }
  return null;
}

let TOTAL = 2 * 1024 * 1024;
const pattern = (offset, length) => {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (offset + i) % 251;
  return out;
};
const ranges = [];
const server = createServer((req, res) => {
  const match = /bytes=(\d+)-/.exec(req.headers.range ?? '');
  const start = match ? Number(match[1]) : 0;
  ranges.push(start);
  res.writeHead(match ? 206 : 200, {
    'content-type': 'application/octet-stream',
    'content-length': TOTAL - start,
    'accept-ranges': 'bytes',
    etag: '"resume-1"',
    'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
    'content-disposition': 'attachment; filename="gross.bin"',
    ...(match ? { 'content-range': `bytes ${start}-${TOTAL - 1}/${TOTAL}` } : {}),
  });
  let sent = start;
  const timer = setInterval(() => {
    if (sent >= TOTAL) {
      clearInterval(timer);
      res.end();
      return;
    }
    const n = Math.min(12 * 1024, TOTAL - sent);
    res.write(pattern(sent, n));
    sent += n;
  }, 20);
  req.on('close', () => clearInterval(timer));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/gross.bin`;
const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
  await app.evaluate(({ app: a }, d) => a.setPath('downloads', d), downloads);
  return app;
};
const file = join(downloads, 'gross.bin');
let app = await launch();
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#address');
  await ui.fill('#address', url);
  await ui.press('#address', 'Enter');
  const partial = await waitFor(() => existsSync(file) && statSync(file).size > 400 * 1024 && statSync(file).size, 15000);
  check('Download laeuft vor dem Beenden', partial > 0, String(partial));
  await app.close();
  app = null;
  const kept = existsSync(`${file}.aurum-teil`) ? statSync(`${file}.aurum-teil`).size : 0;
  check('Teil-Datei ueberlebt das Beenden', kept > 400 * 1024 && kept < TOTAL, String(kept));
  const stored = JSON.parse(readFileSync(join(profile, 'downloads.json'), 'utf8'));
  check('Downloadliste merkt sich die Fortsetzung', stored.items?.[0]?.phase === 'interrupted' && stored.items[0].resume?.eTag === '"resume-1"', JSON.stringify(stored).slice(0, 300));
  console.log('erste Sitzung Range-Starts', JSON.stringify(ranges));
  ranges.length = 0;
  app = await launch();
  const done = await waitFor(() => existsSync(file) && statSync(file).size === TOTAL && !existsSync(`${file}.aurum-teil`), 30000);
  check('Nach dem Neustart wird automatisch fortgesetzt und fertig', !!done, existsSync(file) ? String(statSync(file).size) : 'fehlt');
  check('Fortsetzung laedt nur den Rest (Range-Anfrage)', ranges.length >= 1 && ranges[0] > 400 * 1024, JSON.stringify(ranges));
  const got = readFileSync(file);
  const want = pattern(0, TOTAL);
  let first = -1;
  for (let i = 0; i < TOTAL; i++) if (got[i] !== want[i]) { first = i; break; }
  check('Inhalt ist bytegenau', first < 0, `erste Abweichung bei ${first}, Teil war ${kept}, Range ${ranges[0]}, Laenge ${got.length}`);
  const ui2 = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui2.click('#menu-toggle');
  await ui2.click('#open-downloads');
  check('Panel zeigt den Download als fertig', await waitFor(async () => (await ui2.textContent('#panel-list')).includes('gross.bin') && !(await ui2.$('#panel-list [aria-label="Fortsetzen"]'))), await ui2.textContent('#panel-list'));
  await app.close();
  app = null;
  TOTAL = 8 * 1024 * 1024;
  rmSync(file, { force: true });
  rmSync(join(profile, 'downloads.json'), { force: true });
  ranges.length = 0;
  app = await launch();
  const ui3 = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui3.waitForSelector('#address');
  await ui3.click('#address');
  await ui3.fill('#address', url);
  await ui3.press('#address', 'Enter');
  await waitFor(() => ranges.length >= 2 && existsSync(file) && statSync(file).size > 1024 * 1024, 15000);
  await app.close();
  app = null;
  const sliced = JSON.parse(readFileSync(join(profile, 'downloads.json'), 'utf8')).items?.[0];
  check('Paralleler Download in Teilstuecken wird nicht lueckenhaft fortgesetzt', ranges.length >= 2 && !existsSync(`${file}.aurum-teil`) && sliced?.phase === 'failed' && !sliced.resume, `${JSON.stringify(ranges)} ${JSON.stringify(sliced)}`);
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app?.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
