import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const prod = process.argv.includes('--prod');
const out = join(root, 'dist');
const t0 = performance.now();

for (const entry of existsSync(out) ? readdirSync(out) : []) {
  if (entry !== 'native') rmSync(join(out, entry), { recursive: true, force: true });
}
for (const entry of existsSync(join(out, 'native')) ? readdirSync(join(out, 'native')) : []) {
  if (entry.includes('.old-')) {
    try {
      rmSync(join(out, 'native', entry), { force: true });
    } catch {}
  }
}
mkdirSync(join(out, 'ui', 'pages'), { recursive: true });

const common = { bundle: true, minify: prod, sourcemap: !prod, logLevel: 'warning', legalComments: 'none' };

await Promise.all([
  build({ ...common, entryPoints: [join(root, 'src/main/index.ts')], outfile: join(out, 'main/index.js'), platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], define: { 'import.meta.dirname': '__dirname', 'import.meta.filename': '__filename' } }),
  build({ ...common, entryPoints: [join(root, 'src/main/extensions.ts')], outfile: join(out, 'main/extensions.js'), platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], define: { 'import.meta.dirname': '__dirname', 'import.meta.filename': '__filename' } }),
  build({ ...common, entryPoints: [join(root, 'mcp/server.mjs')], outfile: join(out, 'mcp/aurum-mcp.mjs'), platform: 'node', format: 'esm', target: 'node20', sourcemap: false, minify: true, banner: { js: "import { createRequire as aurumRequire } from 'node:module'; const require = aurumRequire(import.meta.url);" } }),
  build({ ...common, entryPoints: [join(root, 'src/utility/lists.ts')], outfile: join(out, 'utility/lists.js'), platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] }),
  build({ ...common, entryPoints: [join(root, 'src/utility/db.ts')], outfile: join(out, 'utility/db.js'), platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] }),
  build({ ...common, entryPoints: [join(root, 'src/preload/page.ts')], outfile: join(out, 'preload/page.js'), platform: 'browser', format: 'cjs', target: 'chrome156', external: ['electron'], minify: true, sourcemap: false }),
  build({ ...common, entryPoints: [join(root, 'src/preload/ui.ts')], outfile: join(out, 'preload/ui.js'), platform: 'browser', format: 'cjs', target: 'chrome156', external: ['electron'] }),
  build({ ...common, entryPoints: [join(root, 'src/preload/extension-worker.ts')], outfile: join(out, 'preload/extension-worker.js'), platform: 'browser', format: 'cjs', target: 'chrome156', external: ['electron'], minify: true, sourcemap: false }),
  build({
    ...common,
    entryPoints: { ui: join(root, 'src/ui/ui.ts'), welcome: join(root, 'src/ui/welcome.ts'), 'pages/start': join(root, 'src/ui/pages/start.ts'), 'pages/edit': join(root, 'src/ui/pages/edit.ts'), 'pages/error': join(root, 'src/ui/pages/error.ts'), 'pages/settings': join(root, 'src/ui/pages/settings.ts'), 'pages/reader': join(root, 'src/ui/pages/reader.ts') },
    outdir: join(out, 'ui'),
    platform: 'browser',
    format: 'iife',
    target: 'chrome156',
  }),
]);

for (const file of ['index.html', 'ui.css', 'welcome.css', 'pages/start.html', 'pages/error.html', 'pages/settings.html', 'pages/reader.html', 'pages/pages.css', 'pages/start.css', 'pages/edit.css', 'pages/settings.css', 'pages/reader.css']) {
  cpSync(join(root, 'src/ui', file), join(out, 'ui', file));
}

for (const file of ['electron-chrome-extensions/dist/chrome-extension-api.preload.js', 'electron-chrome-web-store/dist/chrome-web-store.preload.js']) {
  cpSync(join(root, 'node_modules', file), join(out, 'main', file.split('/').pop()));
}

mkdirSync(join(out, 'reader'), { recursive: true });
for (const file of ['Readability.js', 'Readability-readerable.js']) cpSync(join(root, 'node_modules/@mozilla/readability', file), join(out, 'reader', file));

const shieldFiles = [
  [join(root, 'native/shield/shield.node'), join(out, 'native/shield.node')],
  [join(root, '.cache/engine.dat'), join(out, 'shield/engine.dat')],
  [join(root, '.cache/cookies.dat'), join(out, 'shield/cookies.dat')],
  [join(root, '.cache/resources.json'), join(out, 'shield/resources.json')],
  [join(root, '.cache/debounce.json'), join(out, 'shield/debounce.json')],
  [join(root, '.cache/danger.txt'), join(out, 'shield/danger.txt')],
];
mkdirSync(join(out, 'native'), { recursive: true });
mkdirSync(join(out, 'shield'), { recursive: true });
for (const [from, to] of shieldFiles) {
  if (!existsSync(from)) {
    console.warn(`missing ${from} (run npm run build:native and npm run build:lists)`);
    continue;
  }
  if (existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
  try {
    cpSync(from, to);
  } catch (error) {
    if (!existsSync(to)) throw error;
    renameSync(to, `${to}.old-${Date.now()}`);
    cpSync(from, to);
    console.warn(`${to} was in use, previous copy moved aside`);
  }
}

const assets = join(root, 'src/ui/pages/assets');
if (existsSync(assets)) {
  mkdirSync(join(out, 'ui/pages/assets'), { recursive: true });
  for (const file of readdirSync(assets)) {
    if (/\.(webp|svg|png)$/.test(file)) cpSync(join(assets, file), join(out, 'ui/pages/assets', file));
  }
  if (existsSync(join(assets, 'duck.png'))) cpSync(join(assets, 'duck.png'), join(out, 'ui', 'duck.png'));
}

console.log(`build ${prod ? 'prod' : 'dev'} ${Math.round(performance.now() - t0)} ms`);
