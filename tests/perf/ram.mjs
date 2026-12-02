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
const label = process.argv[2] ?? 'lauf';
const runs = Number(process.argv[3] ?? 2);
mkdirSync(outDir, { recursive: true });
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

const SITE = (host) => `<!doctype html><meta charset="utf-8"><title>${host}</title><h1>${host}</h1>${'<p>Inhalt mit etwas Text und einem Bild.</p><canvas width="300" height="150"></canvas>'.repeat(30)}<script>for(const c of document.querySelectorAll('canvas')){const x=c.getContext('2d');x.fillStyle='#fc0';x.fillRect(0,0,300,150)}</script>`;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(SITE((req.headers.host ?? '').split(':')[0]));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

async function measure(app) {
  return app.evaluate(({ app: a, webContents }) => {
    const owners = new Map();
    for (const wc of webContents.getAllWebContents()) {
      try {
        const url = wc.getURL();
        owners.set(wc.getOSProcessId(), url.startsWith('app://aurum/index') ? 'Oberflaeche' : url.startsWith('app://') ? 'Interne Seite' : 'Webseite');
      } catch {}
    }
    const kb = (x) => x.memory.privateBytes ?? 0;
    const rows = a.getAppMetrics().map((m) => ({ type: m.type === 'Tab' ? owners.get(m.pid) ?? 'Tab' : m.type === 'Utility' ? `Utility ${m.serviceName ?? m.name ?? ''}`.trim() : m.type, privateMB: Math.round(kb(m) / 1024), workingSetMB: Math.round(m.memory.workingSetSize / 1024) }));
    return { processes: rows.length, privateMB: rows.reduce((s, r) => s + r.privateMB, 0), workingSetMB: rows.reduce((s, r) => s + r.workingSetMB, 0), rows: rows.sort((x, y) => y.privateMB - x.privateMB) };
  });
}

const results = [];
for (let run = 0; run < runs; run++) {
  const work = mkdtempSync(join(tmpdir(), 'aurum-ram-'));
  const app = await electron.launch({ executablePath: require('electron'), args: [process.env.APP_ROOT ?? root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP *.test 127.0.0.1', ...(process.env.RAM_FLAGS ? process.env.RAM_FLAGS.split(' ') : [])], cwd: root, colorScheme: null });
  const result = {};
  try {
    const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'));
    await ui.waitForSelector('#address');
    await sleep(8000);
    result.idle = await measure(app);
    const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
    for (let i = 0; i < 5; i++) {
      if (i > 0) {
        await ui.click('#new-tab');
        await sleep(150);
      }
      const url = `http://seite${i + 1}.test:${port}/`;
      await go(url);
      await waitFor(() => app.windows().find((p) => p.url() === url));
    }
    await sleep(8000);
    result.five = await measure(app);
    for (let i = 0; i < 5; i++) {
      const url = `http://andere${i + 1}.test:${port}/`;
      await go(url);
      await waitFor(() => app.windows().find((p) => p.url() === url));
      await sleep(400);
    }
    await sleep(6000);
    result.navigated = await measure(app);
  } catch (err) {
    result.error = err.stack ?? String(err);
  } finally {
    await app.close().catch(() => {});
    try { rmSync(work, { recursive: true, force: true }); } catch {}
  }
  results.push(result);
}
server.close();
const pick = (key) => results.map((r) => r[key]).filter(Boolean).sort((a, b) => a.privateMB - b.privateMB)[0];
const summary = { label, date: new Date().toISOString(), idle: pick('idle'), five: pick('five'), navigated: pick('navigated'), errors: results.map((r) => r.error).filter(Boolean) };
writeFileSync(join(outDir, `ram-${label}.json`), JSON.stringify(summary, null, 1));
const line = (name, m) => `${name}: ${m.processes} Prozesse, privat ${m.privateMB} MB, Arbeitssatz ${m.workingSetMB} MB\n${m.rows.map((r) => `   ${r.type.padEnd(28)} ${String(r.privateMB).padStart(4)} MB privat  ${String(r.workingSetMB).padStart(4)} MB Arbeitssatz`).join('\n')}`;
console.log(`${label}\n${line('Start, 1 Tab', summary.idle)}\n${line('5 Tabs', summary.five)}
${line('5 Tabs + 5 Seitenwechsel', summary.navigated)}${summary.errors.length ? `\nFehler: ${summary.errors.join('\n')}` : ''}`);
