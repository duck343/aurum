const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const { Shield } = require(path.join(root, 'native', 'shield', 'shield.node'));
const shield = Shield.fromSerialized(fs.readFileSync(path.join(root, '.cache', 'engine.dat')), fs.readFileSync(path.join(root, '.cache', 'resources.json'), 'utf8'));

const urls = process.argv.slice(2).length ? process.argv.slice(2) : ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.spiegel.de/', 'https://www.twitch.tv/', 'https://www.google.com/search?q=x'];
for (const url of urls) {
  const payload = shield.cosmetic(url);
  const names = [...new Set([...payload.injectedScript.matchAll(/function (\w+)\(/g)].map((m) => m[1]))];
  console.log(JSON.stringify({ url, scriptBytes: payload.injectedScript.length, hide: payload.hideSelectors.length, procedural: payload.proceduralActions.length, generichide: payload.generichide, functions: names.slice(0, 30) }));
}
const gpt = shield.check('https://www.googletagservices.com/tag/js/gpt.js', 'https://example.org/', 'script', 'get');
console.log('gpt.js', typeof gpt === 'object' ? `${gpt.code} ${gpt.target.slice(0, 70)}` : gpt);
