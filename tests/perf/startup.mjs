import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.argv[2] ?? join(root, 'release', 'win-arm64-unpacked', 'Aurum.exe');
const runs = Number(process.argv[3] ?? 6);
const dir = mkdtempSync(join(tmpdir(), 'aurum-perf-'));
const profile = join(dir, 'profile');
const results = [];
for (let i = 0; i < runs; i++) {
  const perf = join(dir, `perf-${i}.json`);
  const t0 = performance.now();
  const run = spawnSync(exe, [`--user-data-dir=${profile}`, `--aurum-perf=${perf}`, '--aurum-exit-after-paint'], { timeout: 40000 });
  try {
    results.push({ run: i, ...JSON.parse(readFileSync(perf, 'utf8')), processMs: Math.round(performance.now() - t0) });
  } catch {
    results.push({ run: i, failed: true, status: run.status });
  }
}
const median = (key) => {
  const values = results.slice(1).filter((r) => !r.failed).map((r) => r[key]).sort((a, b) => a - b);
  return values.length ? values[Math.floor(values.length / 2)] : null;
};
const summary = { exe, runs, firstRun: results[0], warmMedian: { readyMs: median('readyMs'), windowMs: median('windowMs'), firstPaintMs: median('firstPaintMs') }, results };
mkdirSync(join(root, 'tests', 'perf', 'out'), { recursive: true });
writeFileSync(join(root, 'tests', 'perf', 'out', 'startup.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ firstRun: summary.firstRun, warmMedian: summary.warmMedian, all: results.map((r) => r.firstPaintMs ?? 'failed') }, null, 2));
try {
  rmSync(dir, { recursive: true, force: true });
} catch {}
