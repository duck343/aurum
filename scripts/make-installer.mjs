import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHES, archFromArgs, buildApp, root, run } from './app-build.mjs';

const arch = archFromArgs();
const target = ARCHES[arch];
const crate = join(root, 'installer');
const out = join(root, 'release', `Aurum-Setup-${arch}.exe`);
const level = process.env.AURUM_PACK_LEVEL ?? '19';

if (!process.argv.includes('--skip-app')) buildApp(arch);
if (!existsSync(join(target.appDir, 'Aurum.exe'))) throw new Error(`missing ${target.appDir}`);
run('cargo', ['build', '--release', '--bin', 'aurum-pack'], crate);
run('cargo', ['build', '--release', '--bin', 'aurum-setup', ...(target.rustTarget ? ['--target', target.rustTarget] : [])], crate);
const host = join(crate, 'target', 'release');
const stub = target.rustTarget ? join(crate, 'target', target.rustTarget, 'release', 'aurum-setup.exe') : join(host, 'aurum-setup.exe');
run(join(host, 'aurum-pack.exe'), [target.appDir, stub, out, level]);
if (arch === 'arm64') copyFileSync(out, join(root, 'release', 'Aurum-Setup.exe'));
const hash = createHash('sha256');
await new Promise((resolve, reject) => createReadStream(out).on('data', (chunk) => hash.update(chunk)).on('end', resolve).on('error', reject));
console.log(`${out}\n${statSync(out).size} bytes\nSHA-256 ${hash.digest('hex')}`);
