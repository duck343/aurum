import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ARCHES, archFromArgs, buildApp, root, run } from './app-build.mjs';

const arch = archFromArgs();
const target = ARCHES[arch];
const store = JSON.parse(readFileSync(join(root, 'build', 'store.json'), 'utf8'));

if (!process.argv.includes('--skip-app')) buildApp(arch);
if (!existsSync(join(target.appDir, 'Aurum.exe'))) throw new Error(`missing ${target.appDir}`);
run(process.execPath, [
  join(root, 'node_modules', 'electron-builder', 'cli.js'),
  '--win', 'appx', target.builderFlag,
  '--prepackaged', target.appDir,
  `-c.appx.identityName=${store.identityName}`,
  `-c.appx.publisher=${store.publisher}`,
  `-c.appx.publisherDisplayName=${store.publisherDisplayName}`,
  `-c.appx.displayName=${store.displayName ?? 'Aurum'}`,
  `-c.appx.artifactName=Aurum-Store-\${version}-${arch}.\${ext}`,
]);
console.log(readdirSync(join(root, 'release')).filter((name) => name.endsWith('.appx')).join('\n'));
