import { copyFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'native', 'shield', 'target', 'release', 'shield.dll');
const to = join(root, 'native', 'shield', 'shield.node');
copyFileSync(from, to);
console.log(`shield.node ${(statSync(to).size / 1024).toFixed(0)} KiB`);
