const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(tmpdir(), 'aurum-more-'));
try {
  const bundle = path.join(temp, 'more.cjs');
  buildSync({ entryPoints: [path.join(__dirname, '../../src/main/more-settings.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { cleanMore } = require(bundle);
  const defaults = cleanMore(null);
  const base = cleanMore({ fontSize: 22, minFontSize: 6, defaultZoom: 1.5, startMode: 'pages', hardware: false, dnsCustom: 'https://dns.example/query' });
  assert.equal(base.fontSize, 22);
  assert.equal(base.minFontSize, 6);
  assert.equal(base.defaultZoom, 1.5);
  assert.equal(base.startMode, 'pages');
  assert.equal(base.hardware, false);
  for (const raw of [null, [], 1, 'bad', false]) assert.deepEqual(cleanMore(raw, base), base);
  for (const raw of [0, 8, 33, NaN, Infinity, 15.5, '20', null, false]) assert.equal(cleanMore({ fontSize: raw }, base).fontSize, 22);
  for (const raw of [-1, 25, NaN, '3', 2.5]) assert.equal(cleanMore({ minFontSize: raw }, base).minFontSize, 6);
  for (const raw of [0, 0.25, 1.2, 5, NaN, '1.5']) assert.equal(cleanMore({ defaultZoom: raw }, base).defaultZoom, 1.5);
  for (const raw of ['false', 0, null, [], {}]) assert.equal(cleanMore({ hardware: raw }, base).hardware, false);
  assert.equal(cleanMore({ startMode: 'bad' }, base).startMode, 'pages');
  assert.equal(cleanMore({ fontSize: 9, minFontSize: 24 }).fontSize, 9);
  assert.equal(cleanMore({ fontSize: 32, minFontSize: 0 }).fontSize, 32);
  const pages = cleanMore({ startPages: ['example.com', 'https://example.com/', 'http://localhost:9000/a', 'file:///secret', 'javascript:alert(1)', 'ftp://example.com', 'https://a:b@example.com/'] });
  assert.deepEqual(pages.startPages, ['https://example.com/', 'http://localhost:9000/a']);
  assert.equal(cleanMore({ startPages: Array.from({ length: 20 }, (_, i) => `example${i}.com`) }).startPages.length, 10);
  assert.deepEqual(cleanMore({ startPages: [null] }, pages).startPages, pages.startPages);
  assert.deepEqual(cleanMore({ sleepNever: ['www.Example.com', 'example.com', 'https://sub.example.com/a', 'file:///a', 'localhost', '127.0.0.1'] }).sleepNever, ['example.com', 'sub.example.com', 'localhost', '127.0.0.1']);
  assert.deepEqual(cleanMore({ exitKeep: ['www.example.com', 'sub.example.com', 'https://a.example.co.uk/path'] }).exitKeep, ['example.com', 'example.co.uk']);
  assert.deepEqual(cleanMore({ spellLanguages: ['de', 'en-US', 'bad code', 'de', 'fr', 'es', 'it', 'pt'] }).spellLanguages, ['de', 'en-US', 'fr', 'es', 'it']);
  for (const raw of ['http://dns.example', 'javascript:x', 'https://u:p@dns.example', 1]) assert.equal(cleanMore({ dnsCustom: raw }, base).dnsCustom, base.dnsCustom);
  assert.equal(cleanMore({ dnsCustom: '' }, base).dnsCustom, '');
  const copy = cleanMore({}, defaults);
  copy.startPages.push('https://example.com/');
  copy.exitKeep.push('example.com');
  assert.deepEqual(defaults.startPages, []);
  assert.deepEqual(defaults.exitKeep, []);
  assert.equal(Object.hasOwn(cleanMore({ extra: true }), 'extra'), false);
  console.log('ok   more settings validation, normalization, limits and immutable defaults');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
