import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'perf', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-perf-sleep-'));
mkdirSync(outDir, { recursive: true });
const TABS = 20;
const SLEEP_AFTER = 4000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 15000) {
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

const SITE = (host) => `<!doctype html><meta charset="utf-8"><title>${host}</title><h1>${host}</h1>${'<p>Inhalt mit etwas Text.</p><canvas width="300" height="150"></canvas>'.repeat(30)}<script>for(const c of document.querySelectorAll('canvas')){const x=c.getContext('2d');x.fillStyle='#fc0';x.fillRect(0,0,300,150)}</script>`;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(SITE((req.headers.host ?? '').split(':')[0]));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
mkdirSync(join(work, 'p'), { recursive: true });
writeFileSync(join(work, 'p', 'settings.json'), JSON.stringify({ tabSleep: true }));

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP *.test 127.0.0.1', `--aurum-sleep-after=${SLEEP_AFTER}`], cwd: root, colorScheme: null });
const result = { date: new Date().toISOString(), tabs: TABS, sleepAfterMs: SLEEP_AFTER };
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'));
  await ui.waitForSelector('#address');
  await sleep(1000);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  const memory = () => app.evaluate(({ app: a }) => {
    const m = a.getAppMetrics();
    const mb = (kb) => Math.round(kb / 1024);
    return { processes: m.length, privateMB: mb(m.reduce((s, x) => s + (x.memory.privateBytes ?? 0), 0)), workingSetMB: mb(m.reduce((s, x) => s + x.memory.workingSetSize, 0)) };
  });
  const started = Date.now();
  for (let i = 0; i < TABS; i++) {
    if (i > 0) {
      await ui.click('#new-tab');
      await sleep(120);
    }
    const url = `http://seite${i + 1}.test:${port}/`;
    await go(url);
    await waitFor(() => app.windows().find((p) => p.url() === url));
  }
  await sleep(Math.max(0, 1500 - (Date.now() - started)));
  result.awake = await memory();
  await sleep(SLEEP_AFTER + 6000);
  result.asleep = await memory();
  const first = (await ui.$$('#tabs .tab'))[0];
  const t0 = Date.now();
  await first.click();
  const woke = await waitFor(() => app.windows().find((p) => p.url() === `http://seite1.test:${port}/`));
  await woke.waitForLoadState('load');
  result.wakeMs = Date.now() - t0;
  result.savedPrivateMB = result.awake.privateMB - result.asleep.privateMB;
  result.savedShare = Math.round((result.savedPrivateMB / result.awake.privateMB) * 100);
} catch (err) {
  result.error = err.stack ?? String(err);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
writeFileSync(join(outDir, `sleep-ram-${Date.now()}.json`), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
process.exit(result.error || !(result.savedPrivateMB > 0) ? 1 : 0);
