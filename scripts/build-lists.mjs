import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ? process.argv[2] : join(root, '.cache');
const listDir = join(outDir, 'lists');
const maxAgeMs = Number(process.env.AURUM_LIST_MAX_AGE_MS ?? 6 * 3600 * 1000);

const CATALOG_URL = 'https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json';
const RESOURCES_URL = 'https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json';
const SKIP_SOURCES = [/brave-android-specific\.txt$/, /brave-ios-specific\.txt$/, /fanboy-mobile-notifications\.txt$/];

const UBLOCK_DIR = join(outDir, 'uBlock');
const IF_CONDITIONS = new Map([
  ['ext_ublock', true],
  ['ext_devbuild', false],
  ['env_devbuild', false],
  ['env_chromium', true],
  ['env_edge', false],
  ['env_firefox', false],
  ['env_legacy', false],
  ['env_safari', false],
  ['cap_html_filtering', false],
  ['cap_user_stylesheet', true],
  ['false', false],
  ['ext_abp', false],
  ['adguard', false],
  ['adguard_app_android', false],
  ['adguard_app_ios', false],
  ['adguard_app_mac', false],
  ['adguard_app_windows', false],
  ['adguard_ext_android_cb', false],
  ['adguard_ext_chromium', true],
  ['adguard_ext_edge', false],
  ['adguard_ext_firefox', false],
  ['adguard_ext_opera', true],
  ['adguard_ext_safari', false],
]);

function preprocess(title, text) {
  const NORMAL = 0;
  const TAKE = 1;
  const SKIP = 2;
  const UNKNOWN = 3;
  const stack = [];
  const pop = () => {
    if (stack.length === 0) throw new Error(`${title}: preprocessor underflow`);
    return stack.pop();
  };
  const kept = text.split('\n').filter((raw) => {
    const line = raw.trim();
    const state = stack.length === 0 ? NORMAL : stack[stack.length - 1];
    const match = line.match(/^!#if (!?)(.*)$/);
    if (match) {
      if (state === SKIP) {
        stack.push(SKIP);
        return false;
      }
      const value = IF_CONDITIONS.get(match[2]);
      if (value === undefined) {
        stack.push(UNKNOWN);
        return false;
      }
      stack.push((match[1] === '!' ? !value : value) ? TAKE : SKIP);
      return false;
    }
    if (line === '!#else') {
      const current = pop();
      stack.push(current === UNKNOWN ? UNKNOWN : current === TAKE ? SKIP : TAKE);
      return false;
    }
    if (line === '!#endif') {
      pop();
      return false;
    }
    return state !== SKIP;
  });
  if (stack.length !== 0) throw new Error(`${title}: preprocessor stack not empty`);
  return kept.join('\n');
}

async function assembleResources(native, braveResourcesJson) {
  const { builtinScriptlets } = await import(pathToFileURL(join(UBLOCK_DIR, 'src', 'js', 'resources', 'scriptlets.js')).href);
  const names = new Set(builtinScriptlets.map((s) => s.name));
  const missing = [];
  for (const s of builtinScriptlets) for (const dep of s.dependencies ?? []) if (!names.has(dep)) missing.push(`${s.name} -> ${dep}`);
  const ubo = builtinScriptlets.map((s) => ({
    name: s.name,
    aliases: s.aliases ?? [],
    kind: { mime: 'application/javascript' },
    content: Buffer.from(s.fn.toString()).toString('base64'),
    dependencies: s.dependencies ?? [],
    ...(s.requiresTrust ? { permission: 1 } : {}),
  }));
  const redirects = JSON.parse(native.assembleRedirectResources(join(UBLOCK_DIR, 'src', 'web_accessible_resources'), join(UBLOCK_DIR, 'src', 'js', 'redirect-resources.js'))).filter((r) => r.name !== 'google-ima-dai.js');
  const brave = JSON.parse(braveResourcesJson);
  return { json: JSON.stringify([...redirects, ...brave, ...ubo]), counts: { redirects: redirects.length, brave: brave.length, uboScriptlets: ubo.length, trusted: ubo.filter((r) => r.permission).length, missingDeps: missing } };
}

mkdirSync(listDir, { recursive: true });

async function cached(url, file) {
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < maxAgeMs) {
    return readFileSync(file, 'utf8');
  }
  try {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    writeFileSync(file, text);
    return text;
  } catch (err) {
    if (existsSync(file)) {
      console.warn(`stale ${url}: ${err.message}`);
      return readFileSync(file, 'utf8');
    }
    throw new Error(`${url}: ${err.message}`);
  }
}

function fileFor(url) {
  return join(listDir, createHash('sha1').update(url).digest('hex').slice(0, 16) + '.txt');
}

const catalog = JSON.parse(await cached(CATALOG_URL, join(outDir, 'list_catalog.json')));
const MOBILE = new Set(['IOS', 'ANDROID']);
const entries = catalog.filter((e) => e.default_enabled && !(e.platforms?.length && e.platforms.every((p) => MOBILE.has(p))));
const seen = new Set();
const jobs = [];
for (const entry of entries) {
  for (const source of entry.sources) {
    if (seen.has(source.url) || SKIP_SOURCES.some((re) => re.test(source.url))) continue;
    seen.add(source.url);
    jobs.push({ layer: /^AC023D22/i.test(entry.uuid ?? '') || entry.title === 'Cookie notice blocker' ? 'cookies' : 'main', url: source.url, hosts: source.format === 'Hosts', permissions: entry.permission_mask ?? 0, title: source.title ?? entry.title });
  }
}

const t0 = performance.now();
const results = await Promise.allSettled(jobs.map((job) => cached(job.url, fileFor(job.url))));
const lists = [];
const report = [];
results.forEach((result, i) => {
  const job = jobs[i];
  if (result.status === 'fulfilled') {
    const text = job.hosts ? result.value : preprocess(job.title, result.value);
    lists.push({ text, permissions: job.permissions, hosts: job.hosts, layer: job.layer });
    report.push({ layer: job.layer, title: job.title, url: job.url, lines: text.split('\n').length });
  } else {
    report.push({ layer: job.layer, title: job.title, url: job.url, error: String(result.reason.message) });
  }
});
const braveResourcesJson = await cached(RESOURCES_URL, join(outDir, 'brave-resources.json'));
JSON.parse(await cached('https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/debounce.json', join(outDir, 'debounce.json')));
const DANGER_SOURCES = ['https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt', 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt'];
const dangerHosts = new Set();
for (const url of DANGER_SOURCES) {
  for (const raw of (await cached(url, fileFor(url))).split('\n')) {
    const line = raw.trim().toLowerCase();
    if (line && !line.startsWith('#') && !line.startsWith('!') && /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(line) && line.includes('.')) dangerHosts.add(line);
  }
}
if (dangerHosts.size < 500) throw new Error('danger list too small');
writeFileSync(join(outDir, 'danger.txt'), [...dangerHosts].join('\n'));
const t1 = performance.now();

const native = require(join(root, 'native', 'shield', 'shield.node'));
const { Shield } = native;
const assembled = await assembleResources(native, braveResourcesJson);
const resourcesJson = assembled.json;
writeFileSync(join(outDir, 'resources.json'), resourcesJson);
const mainLists = lists.filter((l) => l.layer === 'main').map(({ layer, ...l }) => l);
const cookieLists = lists.filter((l) => l.layer === 'cookies').map(({ layer, ...l }) => l);
if (cookieLists.length === 0) throw new Error('cookie layer has no lists');
const shield = Shield.fromLists(mainLists, resourcesJson);
const cookieShield = Shield.fromLists(cookieLists, resourcesJson);
const t2 = performance.now();
const data = shield.serialize();
const cookieData = cookieShield.serialize();
const t3 = performance.now();
writeFileSync(join(outDir, 'engine.dat'), data);
writeFileSync(join(outDir, 'cookies.dat'), cookieData);

const summary = {
  builtAt: new Date().toISOString(),
  lists: report,
  failed: report.filter((r) => r.error).length,
  totalLines: report.reduce((n, r) => n + (r.lines ?? 0), 0),
  fetchMs: Math.round(t1 - t0),
  buildMs: Math.round(t2 - t1),
  serializeMs: Math.round(t3 - t2),
  layout: 2,
  dangerHosts: dangerHosts.size,
  mainLists: mainLists.length,
  cookieLists: cookieLists.length,
  engineBytes: data.length,
  cookieBytes: cookieData.length,
  resources: assembled.counts,
  resourcesBytes: resourcesJson.length,
};
writeFileSync(join(outDir, 'engine.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, lists: `${report.length} (${summary.failed} failed)` }, null, 2));
for (const r of report.filter((r) => r.error)) console.log('FAILED', r.url, r.error);
