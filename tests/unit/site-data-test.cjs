const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-site-unit-'));
const app = Object.assign(new EventEmitter(), { getPath: () => temp, configureHostResolver: (config) => { app.dns = config; } });
let active = 0;
let peak = 0;
let destroyed = 0;
const measured = new Set(['https://example.com', 'https://other.test']);
class WebContentsView {
  constructor(options) {
    assert.equal(options.webPreferences.sandbox, true);
    assert.equal(options.webPreferences.preload, undefined);
    let dead = false;
    this.webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => dead,
      close: () => { dead = true; destroyed++; },
      setWindowOpenHandler() {},
      loadURL: async (url) => { assert.equal(url, 'about:blank'); },
      debugger: {
        attach() {},
        sendCommand: async (command, { origin }) => {
          assert.equal(command, 'Storage.getUsageAndQuota');
          active++;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 2));
          active--;
          return measured.has(origin) ? { usage: 100, usageBreakdown: [{ storageType: 'indexeddb', usage: 60 }, { storageType: 'cache_storage', usage: 40 }] } : { usage: 0 };
        },
      },
    });
  }
}
const electron = { app, WebContentsView };
function load(entry) {
  const { outputFiles } = buildSync({ entryPoints: [path.join(root, entry)], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['electron'], logLevel: 'silent' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', outputFiles[0].text)((id) => id === 'electron' ? electron : require(id), module, module.exports);
  return module.exports;
}
let store;
async function main() {
  fs.mkdirSync(path.join(temp, 'main'));
  fs.mkdirSync(path.join(temp, 'utility'));
  for (const entry of ['main/data', 'utility/db']) buildSync({ entryPoints: [path.join(root, `src/${entry}.ts`)], outfile: path.join(temp, `${entry}.js`), bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
  const { DataStore } = require(path.join(temp, 'main/data.js'));
  store = new DataStore(path.join(temp, 'history.db'));
  await store.ready;
  const now = Date.now();
  store.visit('https://example.com/a', 'EraseNeedleRoot', true, now);
  store.visit('https://sub.example.com/b', 'EraseNeedleSub', false, now - 1000);
  store.visit('https://notexample.com/c', 'Keep', false, now);
  store.visit('https://old.test/a', 'Old', false, now - 100 * 86400000);
  await store.bookmarkAdd('https://example.com/a', 'Saved');
  const history = await store.historySites();
  assert.equal(history.find((row) => row.host === 'example.com').visits, 1);
  assert.deepEqual(history.find((row) => row.host === 'sub.example.com').origins, ['https://sub.example.com']);
  assert.equal((await store.suggest('EraseNeedle', 10)).filter((row) => row.kind === 'history').length, 2);

  fs.mkdirSync(path.join(temp, 'WebStorage'));
  const quota = new DatabaseSync(path.join(temp, 'WebStorage/QuotaManager'));
  quota.exec('CREATE TABLE buckets(storage_key TEXT, host TEXT, last_accessed INTEGER)');
  quota.prepare('INSERT INTO buckets VALUES (?, ?, ?)').run('https://example.com/', 'example.com', 1);
  quota.prepare('INSERT INTO buckets VALUES (?, ?, ?)').run('https://cdn.test/^0https://other.test', 'cdn.test', 2);
  quota.close();
  const { storageOrigin, storageOrigins, StorageProbe } = load('src/main/site-storage.ts');
  assert.equal(storageOrigin('https://cdn.test/^0https://other.test'), 'https://other.test');
  assert.equal(storageOrigin('file:///secret'), '');
  assert.deepEqual((await storageOrigins({ storagePath: temp })).sort(), ['https://example.com', 'https://other.test']);
  const fallback = path.join(temp, 'fallback');
  fs.mkdirSync(path.join(fallback, 'IndexedDB'), { recursive: true });
  fs.mkdirSync(path.join(fallback, 'IndexedDB/https_fallback.test_0.indexeddb.leveldb'));
  assert.deepEqual(await storageOrigins({ storagePath: fallback }), ['https://fallback.test']);
  const probe = new StorageProbe({});
  await probe.usage(Array.from({ length: 60 }, (_, index) => `https://site${index}.test`));
  assert.equal(peak, 8);
  probe.destroy();
  assert.equal(destroyed, 1);
  const { cleanMore } = load('src/main/more-settings.ts');
  const { SitePermissions } = load('src/main/site-permissions.ts');
  const permissions = new SitePermissions(() => {});
  assert.equal(permissions.setDefault('location', 'block'), true);
  assert.equal(permissions.setDefault('invalid', 'block'), false);
  let answer = null;
  const contents = { id: 1, getURL: () => 'https://example.com/a' };
  assert.equal(permissions.request(contents, 'geolocation', { requestingUrl: 'https://example.com/a' }, (value) => { answer = value; }), true);
  assert.equal(answer, false);
  assert.equal(permissions.askFor(1), null);
  permissions.setSite('example.com', 'location', 'allow');
  permissions.request(contents, 'geolocation', { requestingUrl: 'https://example.com/a' }, (value) => { answer = value; });
  assert.equal(answer, true);
  permissions.setSite('example.com', 'location', 'ask');
  assert.equal(permissions.forSite('https://example.com').length, 0);
  const cookies = [
    { name: 'one', value: 'secret', domain: '.example.com', path: '/', secure: true, httpOnly: true },
    { name: 'two', value: 'secret2', domain: 'sub.example.com', path: '/test', secure: false, httpOnly: false },
    { name: 'other', value: 'secret3', domain: 'other.test', path: '/', secure: true, httpOnly: false },
  ];
  const calls = [];
  const session = {
    storagePath: temp,
    cookies: {
      get: async () => [...cookies],
      flushStore: async () => {},
      remove: async (url, name) => {
        const parsed = new URL(url);
        const index = cookies.findIndex((cookie) => cookie.name === name && cookie.domain.replace(/^\./, '') === parsed.hostname && cookie.path === parsed.pathname);
        if (index >= 0) cookies.splice(index, 1);
      },
    },
    clearData: async (config) => { calls.push(config); },
    clearCache: async () => { calls.push('cache'); },
    clearStorageData: async () => { calls.push('storage'); },
    getCacheSize: async () => 1048576,
  };
  const hub = {
    more: cleanMore({ exitKeep: ['other.test'], sleepNever: ['sub.example.com'] }),
    windows: [], closed: [],
    shields: { off: new Set(['sub.example.com']), sites: new Map(), custom: () => [], forHost: () => ({ on: true, ads: true }), reset() {} },
    vault: { list: () => [{ origin: 'https://example.com', username: 'private' }], neverList: () => ['https://never.test'] },
    zoomEntries: () => [['example.com', 1.5]],
    pushAll() {}, clearZoom() {},
    downloads: { clearFinished: () => { calls.push('downloads'); } },
    setMore: async (raw) => { hub.more = cleanMore(raw, hub.more); },
  };
  const data = { historySites: () => store.historySites(), historySiteClear: (site) => store.historySiteClear(site), clearHistory: (since) => store.historyClear(since) };
  const { SiteData } = load('src/main/site-data.ts');
  const sites = new SiteData(session, hub, permissions, data);
  const rows = await sites.query('sites');
  const row = rows.find((row) => row.site === 'example.com');
  assert.equal(row.cookies, 2);
  assert.equal(row.bytes, 100);
  assert.equal(row.logins, 1);
  assert.equal(row.noSleep, true);
  assert.equal(row.shieldOff, true);
  assert.equal(rows.some((row) => row.site === 'old.test'), false);
  assert.equal(rows.some((row) => row.site === 'cdn.test'), false);
  assert.equal(rows.some((row) => row.site === 'never.test'), true);
  const detail = await sites.query('site', 'example.com');
  assert.equal(detail.cookieList.length, 2);
  assert.equal(Object.hasOwn(detail.cookieList[0], 'value'), false);
  assert.equal(JSON.stringify(detail).includes('secret'), false);
  assert.equal(JSON.stringify(detail).includes('private'), false);
  assert.equal(detail.origins.find((origin) => origin.origin === 'https://example.com').parts.database, 60);
  assert.equal(await sites.query('site', 'www.example.com'), null);
  assert.equal(await sites.removeCookie('example.com', 'other', 'other.test', '/'), false);
  assert.equal(await sites.removeCookie('example.com', 'two', 'sub.example.com', '/test'), true);
  assert.equal(cookies.length, 2);
  await sites.clearSite('example.com', ['cache']);
  assert.deepEqual(calls.at(-1).dataTypes, ['cache']);
  assert.equal(calls.at(-1).origins.includes('https://sub.example.com'), true);
  assert.equal(calls.at(-1).origins.includes('https://other.test'), false);
  await sites.clearData(['cookies', 'storage', 'cache'], ['other.test']);
  assert.equal(cookies.length, 1);
  assert.equal(cookies[0].domain, 'other.test');
  assert.equal(calls.filter((call) => call.excludeOrigins).every((call) => call.excludeOrigins.includes('https://other.test')), true);
  assert.equal(calls.find((call) => call.dataTypes?.includes('indexedDB')).dataTypes.includes('cache'), false);
  const { settingsDataAction } = load('src/main/settings-data-actions.ts');
  for (const name of ['site-clear', 'site-permission', 'site-cookie-remove', 'site-shield', 'site-zoom', 'site-keep', 'data-clear']) {
    for (const arg of ['null', '[]', '{}', '{bad', '4', '"example.com"']) assert.equal(await settingsDataAction(name, arg, hub, permissions, sites), false);
  }
  assert.equal(await settingsDataAction('data-clear', JSON.stringify({ range: 'all', kinds: [], except: [] }), hub, permissions, sites), false);
  assert.equal(await settingsDataAction('data-clear', JSON.stringify({ range: 'all', kinds: ['cache'], extra: true }), hub, permissions, sites), false);
  assert.equal(await settingsDataAction('site-keep', JSON.stringify({ site: 'www.example.com', on: true }), hub, permissions, sites), false);
  assert.equal(await settingsDataAction('site-keep', JSON.stringify({ site: 'example.com', on: true }), hub, permissions, sites), true);
  assert.equal(hub.more.exitKeep.includes('example.com'), true);
  assert.equal(await store.historySiteClear('www.example.com'), 0);
  assert.equal(await store.historySiteClear('example.com'), 2);
  assert.equal((await store.historySites()).some((row) => row.host === 'sub.example.com'), false);
  assert.equal((await store.historySites()).some((row) => row.host === 'notexample.com'), true);
  assert.equal((await store.suggest('EraseNeedle', 10)).length, 0);
  assert.equal(await store.bookmarkHas('https://example.com/a'), true);
  const db = new DatabaseSync(path.join(temp, 'history.db'), { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visits WHERE url_id NOT IN (SELECT id FROM urls)').get().n, 0);
  db.close();
  const { proxyConfig, applyDns, applyProxy, applyWebRtc } = load('src/main/network-settings.ts');
  assert.equal(proxyConfig(cleanMore({ proxyMode: 'custom', proxyRules: 'proxy.test:8080;socks5://127.0.0.1:1080' })).mode, 'fixed_servers');
  for (const rules of ['proxy.test', 'proxy.test:0', 'proxy.test:65536', 'http://user:pass@proxy.test:80', 'x:80;']) assert.equal(proxyConfig(cleanMore({ proxyMode: 'custom', proxyRules: rules })).mode, 'system');
  applyDns(cleanMore({ dnsMode: 'secure', dnsServer: 'quad9' }));
  assert.equal(app.dns.secureDnsServers[0], 'https://dns.quad9.net/dns-query');
  applyDns(cleanMore({ dnsMode: 'secure', dnsServer: 'custom', dnsCustom: '' }));
  assert.equal(app.dns.secureDnsMode, 'automatic');
  app.dns = null;
  applyDns(cleanMore({}), true);
  assert.equal(app.dns, null);
  let proxyCalls = 0;
  const proxySession = { setProxy: async () => { proxyCalls++; }, closeAllConnections: async () => { proxyCalls++; } };
  await applyProxy([proxySession], cleanMore({}), true);
  assert.equal(proxyCalls, 0);
  await applyProxy([proxySession, proxySession], cleanMore({ proxyMode: 'direct' }));
  assert.equal(proxyCalls, 2);
  let rtc;
  const rtcContents = { isDestroyed: () => false, setWebRTCIPHandlingPolicy: (policy) => { rtc = policy; } };
  applyWebRtc(rtcContents, cleanMore({ webRtc: 'default' }));
  assert.equal(rtc, 'default_public_interface_only');
  applyWebRtc(rtcContents, cleanMore({ webRtc: 'proxy' }));
  assert.equal(rtc, 'disable_non_proxied_udp');
  const downloadFile = path.join(temp, 'download.txt');
  fs.writeFileSync(downloadFile, 'keep this file');
  fs.writeFileSync(path.join(temp, 'downloads.json'), JSON.stringify({ items: [
    { name: 'old', file: downloadFile, url: 'https://example.com/file', phase: 'done', time: now - 2 * 86400000 },
    { name: 'recent', file: downloadFile, url: 'https://example.com/file', phase: 'done', time: now },
  ] }));
  const { Downloads } = load('src/main/downloads.ts');
  const downloads = new Downloads(new EventEmitter(), () => {}, () => ({ dir: temp, ask: false }), () => 'day');
  assert.deepEqual(downloads.list().map((entry) => entry.name), ['recent']);
  downloads.entries.push({ file: downloadFile, time: now, item: null, state: { name: 'paused', phase: 'paused' } });
  assert.equal(downloads.clearFinished(), 1);
  assert.deepEqual(downloads.list().map((entry) => entry.name), ['paused']);
  downloads.entries.length = 0;
  assert.equal(fs.readFileSync(downloadFile, 'utf8'), 'keep this file');
  console.log('ok   SQLite history, site inventory, cookie privacy, selective clearing, defaults, action validation and network settings');
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await store?.close().catch(() => {});
  app.emit('will-quit');
  await new Promise((resolve) => setTimeout(resolve, 50));
  fs.rmSync(temp, { recursive: true, force: true });
});
