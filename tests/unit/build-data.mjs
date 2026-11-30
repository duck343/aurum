import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, '.cache', 'unit');
const common = { bundle: true, sourcemap: false, logLevel: 'warning', platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] };

await Promise.all([
  build({ ...common, entryPoints: [join(root, 'src/utility/db.ts')], outfile: join(out, 'utility/db.js') }),
  build({ ...common, entryPoints: [join(root, 'src/main/data.ts')], outfile: join(out, 'main/data.js') }),
]);
