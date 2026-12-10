const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const temp = mkdtempSync(path.join(tmpdir(), 'aurum-site-'));
try {
  const bundle = path.join(temp, 'site.cjs');
  buildSync({ entryPoints: [path.join(__dirname, '../../src/shared/site.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { siteOf, hostOfSite, validSite, hostMatches } = require(bundle);
  for (const [input, expected] of [
    ['https://www.Example.COM:8443/path?q=1', 'example.com'], ['.cdn.example.com', 'example.com'],
    ['a.b.example.co.uk', 'example.co.uk'], ['www.example.or.at', 'example.or.at'], ['a.example.com.au', 'example.com.au'],
    ['a.example.co.jp', 'example.co.jp'], ['a.example.co.nz', 'example.co.nz'], ['a.example.com.br', 'example.com.br'],
    ['a.user.github.io', 'user.github.io'], ['a.user.gitlab.io', 'user.gitlab.io'], ['a.user.pages.dev', 'user.pages.dev'],
    ['a.user.netlify.app', 'user.netlify.app'], ['a.user.vercel.app', 'user.vercel.app'], ['a.user.workers.dev', 'user.workers.dev'],
    ['a.user.firebaseapp.com', 'user.firebaseapp.com'], ['a.user.cloudfront.net', 'user.cloudfront.net'],
    ['127.0.0.1', '127.0.0.1'], ['http://127.0.0.1:8080/a', '127.0.0.1'], ['localhost', 'localhost'], ['http://[::1]:8080/a', '[::1]'], ['::1', '[::1]'],
    ['EXAMPLE.com.', 'example.com'], ['https://bücher.at/', 'xn--bcher-kva.at'],
  ]) assert.equal(siteOf(input), expected, input);
  for (const input of [null, undefined, {}, [], 4, '', 'not a host', 'file:///secret', 'javascript:alert(1)', 'ftp://example.com', 'https://', 'https://u:p@example.com', 'a..com', '-a.com']) assert.equal(siteOf(input), '', String(input));
  assert.equal(hostOfSite('https://WWW.Example.com/path'), 'www.example.com');
  for (const input of ['example.com', 'localhost', '127.0.0.1', '[::1]', 'user.github.io']) assert.equal(validSite(input), true);
  for (const input of ['www.example.com', 'https://example.com', '.example.com', 'example.com/path', '', 'EXAMPLE.COM']) assert.equal(validSite(input), false);
  assert.equal(hostMatches('a.example.com', 'example.com'), true);
  assert.equal(hostMatches('example.com', 'example.com'), true);
  assert.equal(hostMatches('notexample.com', 'example.com'), false);
  assert.equal(hostMatches('example.com.evil.test', 'example.com'), false);
  console.log('ok   registrable sites, public suffixes, IPs, malformed input and domain boundaries');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
