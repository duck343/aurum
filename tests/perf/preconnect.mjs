import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'perf', 'out');
mkdirSync(outDir, { recursive: true });
const rounds = Number(process.argv[2] ?? 8);
const sites = (process.argv[3] ?? 'https://de.wikipedia.org/wiki/Ente,https://github.com/,https://www.heise.de/').split(',');
const work = mkdtempSync(join(tmpdir(), 'aurum-pre-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const results = [];
try {
  let ui;
  for (let i = 0; i < 150 && !ui; i++) { ui = app.windows().find((p) => p.url() === 'app://aurum/index.html'); await sleep(100); }
  await ui.waitForSelector('#address');
  await sleep(3000);
  for (let round = 0; round < rounds; round++) {
    for (const site of sites) {
      for (const pre of round % 2 ? [true, false] : [false, true]) {
        const r = await app.evaluate(async ({ session }, [site, pre]) => {
          const wc = globalThis.aurumDebug.hub.windows[0].currentTab().contents;
          const ses = wc.session;
          await wc.loadURL('about:blank').catch(() => {});
          await ses.closeAllConnections();
          await ses.clearHostResolverCache();
          await ses.clearCache();
          if (pre) ses.preconnect({ url: new URL(site).origin, numSockets: 1 });
          await new Promise((res) => setTimeout(res, 500));
          const start = performance.now();
          let committed = 0;
          const onNav = () => { committed = performance.now() - start; };
          wc.once('did-navigate', onNav);
          await wc.loadURL(site).catch(() => {});
          const loaded = performance.now() - start;
          return { committed: Math.round(committed), loaded: Math.round(loaded) };
        }, [site, pre]);
        results.push({ site, pre, ...r });
      }
    }
  }
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const summary = sites.map((site) => {
  const on = results.filter((r) => r.site === site && r.pre);
  const off = results.filter((r) => r.site === site && !r.pre);
  return { site, commitOff: median(off.map((r) => r.committed)), commitOn: median(on.map((r) => r.committed)), loadOff: median(off.map((r) => r.loaded)), loadOn: median(on.map((r) => r.loaded)) };
});
writeFileSync(join(outDir, 'preconnect.json'), JSON.stringify({ date: new Date().toISOString(), rounds, summary, results }, null, 1));
console.log(JSON.stringify(summary, null, 1));
