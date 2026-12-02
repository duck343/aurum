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
const work = mkdtempSync(join(tmpdir(), 'aurum-perf-browse-'));
mkdirSync(outDir, { recursive: true });
const TAB_COUNTS = [1, 5, 20];
const SWITCHES = 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] * 10) / 10 : null;
};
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

const paragraphs = Array.from({ length: 1500 }, (_, i) => `<article><h3>Abschnitt ${i + 1}</h3><p>${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(6)}</p><div class="box" style="background:hsl(${(i * 37) % 360} 60% 60%)"></div></article>`).join('');
const LONG = `<!doctype html><meta charset="utf-8"><title>Lang</title><style>body{font:16px/1.5 system-ui;margin:0 auto;max-width:860px}article{padding:8px 0;border-bottom:1px solid #ddd}.box{height:40px;border-radius:8px;box-shadow:0 2px 8px #0003}</style>${paragraphs}`;
const SITE = (host) => `<!doctype html><meta charset="utf-8"><title>${host}</title><style>body{font:16px system-ui;margin:24px}</style><h1>${host}</h1>${'<p>Inhalt mit etwas Text und einem Bild.</p><canvas width="300" height="150"></canvas>'.repeat(30)}<script>for(const c of document.querySelectorAll('canvas')){const x=c.getContext('2d');x.fillStyle='#fc0';x.fillRect(0,0,300,150)}</script>`;
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(req.url.startsWith('/lang') ? LONG : SITE(host));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const app = await electron.launch({ executablePath: require('electron'), args: [process.env.APP_ROOT ?? root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP *.test 127.0.0.1', ...(process.env.RAM_FLAGS ? process.env.RAM_FLAGS.split(' ') : [])], cwd: root, colorScheme: null });
const result = { date: new Date().toISOString(), tabs: {}, switch: null, scroll: null };
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'));
  await ui.waitForSelector('#address');
  await sleep(1500);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  const memory = () => app.evaluate(({ app: a }) => {
    const metrics = a.getAppMetrics();
    const byType = {};
    for (const m of metrics) {
      const key = m.type === 'Utility' ? `Utility:${m.serviceName ?? m.name ?? '?'}` : m.type;
      byType[key] = (byType[key] ?? 0) + (m.memory.privateBytes ?? m.memory.workingSetSize);
    }
    const mb = (kb) => Math.round(kb / 1024);
    return {
      processes: metrics.length,
      privateMB: mb(metrics.reduce((s, m) => s + (m.memory.privateBytes ?? 0), 0)),
      workingSetMB: mb(metrics.reduce((s, m) => s + m.memory.workingSetSize, 0)),
      byTypePrivateMB: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, mb(v)])),
    };
  });

  let opened = 0;
  for (const count of TAB_COUNTS) {
    while (opened < count) {
      if (opened > 0) {
        await ui.click('#new-tab');
        await sleep(150);
      }
      const url = `http://seite${opened + 1}.test:${port}/`;
      await go(url);
      await waitFor(() => app.windows().find((p) => p.url() === url));
      opened++;
    }
    await sleep(3000);
    result.tabs[count] = await memory();
  }

  const tabs = await ui.$$('#tabs .tab');
  const times = [];
  for (let i = 0; i < SWITCHES; i++) {
    const index = (i * 7 + 3) % tabs.length;
    const url = `http://seite${index + 1}.test:${port}/`;
    const page = app.windows().find((p) => p.url() === url);
    if (!page) continue;
    if (await page.evaluate(() => new Promise((resolve) => { let n = 0; const t = () => { n++; requestAnimationFrame(t); }; requestAnimationFrame(t); setTimeout(() => resolve(n > 0), 150); }))) continue;
    await page.evaluate(() => {
      window.__shown = new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.timeOrigin + performance.now()))));
    });
    const t0 = Date.now();
    await tabs[index].click();
    const shown = await page.evaluate(() => window.__shown);
    times.push(shown - t0);
    await sleep(120);
  }
  result.switch = { samples: times.length, p50: pct(times, 50), p95: pct(times, 95), max: Math.round(Math.max(...times)) };

  await ui.click('#new-tab');
  await sleep(150);
  const longUrl = `http://lang.test:${port}/lang`;
  await go(longUrl);
  const long = await waitFor(() => app.windows().find((p) => p.url() === longUrl));
  await long.waitForLoadState('load');
  await sleep(800);
  await long.evaluate(() => {
    window.__frames = [];
    window.__long = [];
    new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__long.push(e.duration); }).observe({ type: 'longtask' });
    let last = performance.now();
    const tick = (t) => { window.__frames.push(t - last); last = t; if (window.__frames.length < 100000) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const box = await app.evaluate(({ webContents }, u) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === u);
    return wc ? wc.id : null;
  }, longUrl);
  const end = Date.now() + 4000;
  while (Date.now() < end) {
    await app.evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id);
      wc.sendInputEvent({ type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: -120, canScroll: true });
    }, box);
    await sleep(16);
  }
  await sleep(300);
  const scroll = await long.evaluate(() => ({ frames: window.__frames.slice(5), long: window.__long, y: scrollY, hz: 1000 / [...window.__frames].sort((a, b) => a - b)[Math.floor(window.__frames.length / 2)] }));
  const budget = 1000 / Math.round(scroll.hz);
  result.scroll = {
    frames: scroll.frames.length,
    refreshHz: Math.round(scroll.hz),
    p50: pct(scroll.frames, 50),
    p95: pct(scroll.frames, 95),
    p99: pct(scroll.frames, 99),
    max: Math.round(Math.max(...scroll.frames)),
    dropped: scroll.frames.filter((f) => f > budget * 1.5).length,
    longTasks: scroll.long.length,
    longTaskMaxMs: scroll.long.length ? Math.round(Math.max(...scroll.long)) : 0,
    scrolledPx: Math.round(scroll.y),
  };
  result.after = await memory();
} catch (err) {
  result.error = err.stack ?? String(err);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const file = join(outDir, `browse-${Date.now()}.json`);
writeFileSync(file, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
process.exit(result.error ? 1 : 0);
