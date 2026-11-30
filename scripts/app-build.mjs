import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const ARCHES = {
  arm64: {
    appDir: join(root, 'release', 'win-arm64-unpacked'),
    electronDist: join(root, 'node_modules', 'electron', 'dist'),
    shield: join(root, 'native', 'shield', 'shield.node'),
    rustTarget: null,
    builderFlag: '--arm64',
  },
  x64: {
    appDir: join(root, 'release', 'win-unpacked'),
    electronDist: join(root, '.cache', 'x64', 'electron'),
    shield: join(root, 'native', 'shield', 'target', 'x86_64-pc-windows-msvc', 'release', 'shield.dll'),
    rustTarget: 'x86_64-pc-windows-msvc',
    builderFlag: '--x64',
  },
};

export function archFromArgs(argv = process.argv) {
  const index = argv.indexOf('--arch');
  const arch = index >= 0 ? argv[index + 1] : 'arm64';
  if (!ARCHES[arch]) throw new Error(`unknown arch ${arch}`);
  return arch;
}

export function run(command, args, cwd = root, env = process.env) {
  execFileSync(command, args, { cwd, stdio: 'inherit', env });
}

function copyWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      copyFileSync(from, to);
      return;
    } catch (error) {
      if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error;
      if (attempt >= 20) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

export function buildApp(arch) {
  const target = ARCHES[arch];
  if (!existsSync(join(target.electronDist, 'electron.exe'))) throw new Error(`missing Electron for ${arch}: ${target.electronDist}`);
  if (!existsSync(target.shield)) throw new Error(`missing shield module for ${arch}: ${target.shield}`);
  run(process.execPath, ['scripts/build.mjs', '--prod']);
  const bundled = join(root, 'dist', 'native', 'shield.node');
  copyWithRetry(target.shield, bundled);
  try {
    run(process.execPath, [join(root, 'node_modules', 'electron-builder', 'cli.js'), '--win', target.builderFlag, '--dir', `-c.electronDist=${target.electronDist}`]);
  } finally {
    copyWithRetry(ARCHES.arm64.shield, bundled);
  }
  if (!existsSync(join(target.appDir, 'Aurum.exe'))) throw new Error(`missing ${target.appDir}`);
}
