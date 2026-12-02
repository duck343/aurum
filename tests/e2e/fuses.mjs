import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const exe = process.argv[2] ?? join(root, 'release', 'win-arm64-unpacked', 'Aurum.exe');
const EXPECTED = {
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  LoadBrowserProcessSpecificV8Snapshot: false,
  GrantFileProtocolExtraPrivileges: false,
};
const ENABLED = 49;
const wire = await getCurrentFuseWire(exe);
let bad = 0;
for (const [name, want] of Object.entries(EXPECTED)) {
  const got = wire[FuseV1Options[name]] === ENABLED;
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} = ${got}`);
}

const dir = mkdtempSync(join(tmpdir(), 'aurum-fuse-'));
const perf = join(dir, 'perf.json');
const run = spawnSync(exe, ['-e', 'process.stdout.write("RAN_AS_NODE")', `--user-data-dir=${join(dir, 'profile')}`, `--aurum-perf=${perf}`, '--aurum-exit-after-paint'], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require=./does-not-exist.js' },
  encoding: 'utf8',
  timeout: 30000,
});
const ranAsNode = (run.stdout ?? '').includes('RAN_AS_NODE');
const startedAsBrowser = existsSync(perf);
console.log(`${!ranAsNode ? 'ok  ' : 'FAIL'} ELECTRON_RUN_AS_NODE wird ignoriert`);
console.log(`${startedAsBrowser ? 'ok  ' : 'FAIL'} startet trotz NODE_OPTIONS als Browser${startedAsBrowser ? '  ' + readFileSync(perf, 'utf8') : '  exit ' + run.status}`);
if (ranAsNode || !startedAsBrowser) bad++;
try {
  rmSync(dir, { recursive: true, force: true });
} catch {}
process.exit(bad ? 1 : 0);
