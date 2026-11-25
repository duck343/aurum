const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..', '..');
const { Shield } = require(join(root, 'native', 'shield', 'shield.node'));
const data = readFileSync(join(root, '.cache', 'engine.dat'));
const resources = readFileSync(join(root, '.cache', 'resources.json'), 'utf8');

const SAMPLES = [
  ['https://www.googletagmanager.com/gtm.js?id=GTM-XXXX', 'https://www.spiegel.de/', 'script'],
  ['https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://www.spiegel.de/', 'script'],
  ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'https://example.org/', 'script'],
  ['https://www.google-analytics.com/analytics.js', 'https://example.org/', 'script'],
  ['https://connect.facebook.net/en_US/fbevents.js', 'https://example.org/', 'script'],
  ['https://static.xx.fbcdn.net/rsrc.php/v3/y4/r/abc.js', 'https://www.facebook.com/', 'script'],
  ['https://cdn.jsdelivr.net/npm/react@18/umd/react.production.min.js', 'https://example.org/', 'script'],
  ['https://www.spiegel.de/public/spon/generated/web/js/main.js', 'https://www.spiegel.de/', 'script'],
  ['https://fonts.gstatic.com/s/inter/v13/abc.woff2', 'https://example.org/', 'font'],
  ['https://upload.wikimedia.org/wikipedia/commons/thumb/a/a9/Example.jpg/640px-Example.jpg', 'https://de.wikipedia.org/wiki/Beispiel', 'image'],
  ['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', 'https://www.youtube.com/', 'image'],
  ['https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'xhr'],
  ['https://www.youtube.com/api/stats/ads?ver=2', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'xhr'],
  ['https://rr3---sn-4g5e6nsz.googlevideo.com/videoplayback?expire=1&ei=2&itag=248', 'https://www.youtube.com/', 'media'],
  ['https://api.github.com/repos/brave/adblock-rust', 'https://github.com/brave/adblock-rust', 'xhr'],
  ['https://example.org/article?id=12&utm_source=newsletter&fbclid=abc123', 'https://example.org/', 'document'],
  ['https://sb.scorecardresearch.com/beacon.js', 'https://www.zeit.de/', 'script'],
  ['https://c.amazon-adsystem.com/aax2/apstag.js', 'https://www.heise.de/', 'script'],
  ['https://www.heise.de/assets/akwa/v24/js/akwa.js', 'https://www.heise.de/', 'script'],
  ['wss://stream.example.org/socket', 'https://example.org/', 'websocket'],
];

function quantile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

function measure(label, fn, rounds) {
  const times = new Float64Array(rounds * SAMPLES.length);
  let n = 0;
  for (let r = 0; r < rounds; r++) {
    for (const sample of SAMPLES) {
      const t = process.hrtime.bigint();
      fn(sample);
      times[n++] = Number(process.hrtime.bigint() - t) / 1000;
    }
  }
  const sorted = Array.from(times).sort((a, b) => a - b);
  return {
    label,
    calls: n,
    p50_us: +quantile(sorted, 0.5).toFixed(2),
    p95_us: +quantile(sorted, 0.95).toFixed(2),
    p99_us: +quantile(sorted, 0.99).toFixed(2),
    max_us: +sorted[sorted.length - 1].toFixed(1),
  };
}

const tLoad0 = performance.now();
const shield = Shield.fromSerialized(data, resources);
const loadMs = performance.now() - tLoad0;

const tNoRes0 = performance.now();
Shield.fromSerialized(data, null);
const loadNoResMs = performance.now() - tNoRes0;

const verdicts = SAMPLES.map(([url, src, type]) => {
  const r = shield.check(url, src, type, 'get');
  const code = typeof r === 'number' ? r : r.code;
  const names = ['allow', 'block', 'redirect', 'rewrite'];
  return `${names[code].padEnd(8)} ${type.padEnd(9)} ${url.slice(0, 90)}${typeof r === 'object' ? '  ->  ' + r.target.slice(0, 60) : ''}`;
});

for (let i = 0; i < 20000; i++) shield.check(SAMPLES[i % SAMPLES.length][0], SAMPLES[i % SAMPLES.length][1], SAMPLES[i % SAMPLES.length][2], 'get');

const check = measure('check', ([url, src, type]) => shield.check(url, src, type, 'get'), 5000);
const cosmeticHosts = ['https://www.youtube.com/watch?v=x', 'https://www.spiegel.de/', 'https://www.heise.de/', 'https://example.org/'];
const cosmetic = cosmeticHosts.map((url) => {
  const t = performance.now();
  let payload;
  for (let i = 0; i < 200; i++) payload = shield.cosmetic(url);
  return {
    url,
    avg_us: +(((performance.now() - t) / 200) * 1000).toFixed(1),
    hideSelectors: payload.hideSelectors.length,
    procedural: payload.proceduralActions.length,
    scriptBytes: payload.injectedScript.length,
    generichide: payload.generichide,
  };
});

console.log(JSON.stringify({
  node: process.version,
  arch: process.arch,
  engineBytes: data.length,
  loadWithResourcesMs: +loadMs.toFixed(1),
  loadEngineOnlyMs: +loadNoResMs.toFixed(1),
  check,
  cosmetic,
  rssMb: +(process.memoryUsage().rss / 1048576).toFixed(0),
}, null, 2));
console.log(verdicts.join('\n'));
