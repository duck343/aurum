import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const work = mkdtempSync(join(tmpdir(), 'aurum-sites-'));
const profile = join(work, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ restore: false, tabSleep: false }));
const checks = [];
const check = (name, value, detail = '') => {
  checks.push(!!value);
  console.log(`${value ? 'ok  ' : 'FAIL'} ${name}${!value && detail ? `  ${String(detail).slice(0, 500)}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(fn, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    await sleep(70);
  }
  return null;
}
const serve = (req, res) => {
  if (req.url === '/x.js') {
    res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'public, max-age=86400' }).end('window.cacheTest = true;');
  } else {
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end('<!doctype html><title>Site data</title><h1>Site data</h1>');
  }
};
const serverA = http.createServer(serve);
const serverB = http.createServer(serve);
await Promise.all([
  new Promise((resolve) => serverA.listen(0, '127.0.0.1', resolve)),
  new Promise((resolve) => serverB.listen(0, 'localhost', resolve)),
]);
const urlA = `http://127.0.0.1:${serverA.address().port}/a`;
const urlB = `http://localhost:${serverB.address().port}/b`;
const siteA = '127.0.0.1';
const siteB = 'localhost';
let app;
let settings;
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions', '--aurum-sleep-after=200'], cwd: root, colorScheme: null, timeout: 20000 });
  await waitFor(() => app.windows().find((page) => page.url() === 'app://aurum/index.html'), 15000);
  await waitFor(() => app.evaluate(() => !!globalThis.aurumDebug?.hub?.windows.length));
}
async function open(url) {
  await app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].open(target), url);
  const page = await waitFor(() => app.windows().find((entry) => entry.url() === url));
  if (!page) throw new Error(`Missing page ${url}`);
  await page.waitForLoadState('domcontentloaded');
  return page;
}
async function openSettings() {
  settings = await open('app://aurum/pages/settings.html');
  await settings.waitForFunction(() => !!window.aurumSettings);
}
const set = (key, value) => settings.evaluate(([key, value]) => window.aurumSettings.set(key, value), [key, value]);
const act = (name, arg) => settings.evaluate(([name, arg]) => window.aurumSettings.act(name, arg), [name, arg]);
const query = (name, arg) => settings.evaluate(([name, arg]) => window.aurumSettings.query(name, arg), [name, arg]);
const state = () => settings.evaluate(() => window.aurumSettings.get());
async function seed(page) {
  await page.evaluate(async () => {
    document.cookie = 'keep=one; max-age=86400; path=/';
    document.cookie = 'single=two; max-age=86400; path=/';
    localStorage.setItem('test', 'persist');
    await fetch('/x.js');
    const cache = await caches.open('test');
    await cache.put('/stored', new Response('x'.repeat(8192)));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('test', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('items');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('items', 'readwrite');
        transaction.objectStore('items').put('x'.repeat(16384), 'test');
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => reject(transaction.error);
      };
    });
  });
}
const cached = (page) => page.evaluate(() => fetch('/x.js', { cache: 'only-if-cached', mode: 'same-origin' }).then((response) => response.ok).catch(() => false));
const zoom = (url) => app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].tabList().find((tab) => tab.pageUrl === url)?.contents?.getZoomFactor(), url);
async function quit() {
  await app.close();
  app = null;
  await sleep(400);
}

try {
  await launch();
  const pageA = await open(urlA);
  await seed(pageA);
  const pageB = await open(urlB);
  await seed(pageB);
  check('Foreign pages do not expose settings', await pageA.evaluate(() => typeof window.aurumSettings === 'undefined'));
  await openSettings();
  check('Old restore false migrates to newtab', (await state()).more.startMode === 'newtab');
  await sleep(500);
  let list = await query('sites');
  for (const site of [siteA, siteB]) {
    const row = list?.find((row) => row.site === site);
    check(`Site list includes cookies and bytes for ${site}`, row?.cookies === 2 && row.bytes > 0, JSON.stringify(row));
  }
  const detail = await query('site', siteA);
  check('Cookie detail never exposes values', detail?.cookieList.length === 2 && detail.cookieList.every((cookie) => !Object.hasOwn(cookie, 'value')));
  check('Origin breakdown contains database and cache bytes', detail?.origins.some((origin) => origin.parts.database > 0 && origin.parts.cache > 0), JSON.stringify(detail?.origins));
  check('Usage contains history and storage counts', (await query('usage'))?.historyEntries >= 2);
  check('Unknown queries and non-site detail args are rejected', await query('bad') === null && await query('site', 'https://localhost') === null);
  check('Single cookie removal succeeds', await act('site-cookie-remove', JSON.stringify({ site: siteA, name: 'single', domain: siteA, path: '/' })));
  check('Only the selected cookie disappears', await pageA.evaluate(() => document.cookie.includes('keep=one') && !document.cookie.includes('single=')));
  check('Cookie removal rejects a foreign domain', await act('site-cookie-remove', JSON.stringify({ site: siteA, name: 'keep', domain: siteB, path: '/' })) === false);
  check('Both HTTP caches are primed', await cached(pageA) && await cached(pageB));
  check('Site cache clearing succeeds', await act('site-clear', JSON.stringify({ site: siteA, what: ['cache'] })));
  check('A HTTP cache is cleared and B survives', !(await cached(pageA)) && await cached(pageB));
  check('Site cookie clearing succeeds', await act('site-clear', JSON.stringify({ site: siteA, what: ['cookies'] })));
  check('A cookies are gone and B survives', await pageA.evaluate(() => document.cookie === '') && await pageB.evaluate(() => document.cookie.includes('keep=one')));
  await seed(pageA);
  check('Data clearing with an exception succeeds', await act('data-clear', JSON.stringify({ range: 'all', kinds: ['cookies', 'storage', 'cache'], except: [siteB] })));
  check('Exception preserves B cookies and storage', await pageB.evaluate(() => document.cookie.includes('keep=one') && localStorage.getItem('test') === 'persist'));
  check('Exception preserves B HTTP cache', await cached(pageB));
  check('Non-excepted A cookies, storage and cache are removed', await pageA.evaluate(() => !document.cookie && !localStorage.getItem('test')) && !(await cached(pageA)));
  await set('permission.location', 'block');
  check('Permission defaults are in settings state', (await state()).permissionDefaults.location === 'block');
  check('Default block refuses without asking', await pageA.evaluate(() => new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve(false), (error) => resolve(error.code === 1), { timeout: 3000 }))));
  await act('site-permission', JSON.stringify({ site: siteA, kind: 'notifications', choice: 'allow' }));
  check('Site permission choice is reported', (await query('site', siteA))?.choices.notifications === 'allow');
  await act('site-permission', JSON.stringify({ site: siteA, kind: 'notifications', choice: 'ask' }));
  check('Ask removes explicit site decisions', (await query('site', siteA))?.choices.notifications === 'ask');
  for (const name of ['site-clear', 'site-cookie-remove', 'site-permission', 'site-zoom', 'site-shield', 'site-shield-on', 'site-keep', 'site-sleep', 'data-clear']) {
    check(`${name} rejects garbage JSON`, await act(name, '{bad') === false && await act(name, 'null') === false && await act(name, '[]') === false);
  }
  for (const raw of [{ range: 'bad', kinds: ['cache'] }, { range: 'all', kinds: [] }, { range: 'all', kinds: ['bad'] }, { range: 'all', kinds: ['cache'], except: ['www.example.com'] }]) check('Invalid clear request has no effect', await act('data-clear', JSON.stringify(raw)) === false);
  await set('more.defaultZoom', 1.25);
  check('Default zoom applies to existing pages', await waitFor(async () => Math.abs((await zoom(urlA)) - 1.25) < 0.001 && Math.abs((await zoom(urlB)) - 1.25) < 0.001));
  check('Settings remain at zoom one', await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().contents.getZoomFactor()) === 1);
  await act('site-zoom', JSON.stringify({ site: siteA, factor: 1.5 }));
  await set('more.defaultZoom', 1.1);
  check('Own zoom wins over the new default', Math.abs((await zoom(urlA)) - 1.5) < 0.001 && Math.abs((await zoom(urlB)) - 1.1) < 0.001);
  await app.evaluate((_e, url) => {
    const owner = globalThis.aurumDebug.hub.windows[0];
    const tab = owner.tabList().find((tab) => tab.pageUrl === url);
    owner.showTab(tab);
    tab.contents.sendInputEvent({ type: 'keyDown', keyCode: '0', modifiers: ['control'] });
    tab.contents.sendInputEvent({ type: 'keyUp', keyCode: '0', modifiers: ['control'] });
  }, urlA);
  check('Ctrl zero resets to the default zoom', await waitFor(async () => Math.abs((await zoom(urlA)) - 1.1) < 0.001));
  check('Reset removes the stored site zoom', (await query('site', siteA))?.zoom === null);
  await set('more.startPages', ['example.com', urlA, urlB, urlA, 'file:///bad']);
  check('Startup URLs normalize and deduplicate', (await state()).more.startPages.length === 3 && (await state()).more.startPages[0] === 'https://example.com/');
  await set('more.startPages', [urlA, urlB]);
  await set('more.startMode', 'pages');
  await set('restore', false);
  check('Restore false preserves pages mode', (await state()).more.startMode === 'pages' && !(await state()).restore);
  await set('restore', true);
  check('Restore true selects continue mode', (await state()).more.startMode === 'continue');
  await set('more.startMode', 'pages');
  await act('site-sleep', JSON.stringify({ site: siteA, on: true }));
  await set('sleep', true);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].showSettings('privacy'));
  check('Sleep exclusions are persisted and reported', (await state()).more.sleepNever.includes(siteA) && (await query('site', siteA)).noSleep);
  check('Other inactive tabs sleep', await waitFor(() => app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].tabList().find((tab) => tab.pageUrl === url)?.sleeping, urlB), 8000));
  check('Excluded site stays awake', await app.evaluate((_e, url) => !globalThis.aurumDebug.hub.windows[0].tabList().find((tab) => tab.pageUrl === url)?.sleeping, urlA));
  await set('sleep', false);
  await seed(pageA);
  const freshB = await open(urlB);
  await seed(freshB);
  await app.evaluate(() => {
    const owner = globalThis.aurumDebug.hub.windows[0];
    owner.togglePin(owner.currentTab());
  });
  await act('site-keep', JSON.stringify({ site: siteB, on: true }));
  await set('exitSite', true);
  await set('exitCache', true);
  await set('more.hardware', false);
  check('Hardware changes require restart', (await state()).restartNeeded);
  await set('more.hardware', true);
  check('Reverting hardware clears restart flag', !(await state()).restartNeeded);
  check('Diagnostics action succeeds', await act('copy-diagnostics'));
  const diagnostics = await app.evaluate(({ clipboard }) => clipboard.readText());
  check('Diagnostics contain versions without paths or URLs', diagnostics.includes('Aurum') && diagnostics.includes('Chromium') && !diagnostics.includes(profile) && !diagnostics.includes('http://'));
  await quit();
  await launch();
  const tabs = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().map((tab) => ({ url: tab.pageUrl, pinned: tab.pinned })));
  check('Pages mode restores pinned tabs', tabs[0]?.pinned && tabs[0].url === urlB, JSON.stringify(tabs));
  check('Pages mode opens configured startup tabs after restart', tabs.length === 3 && tabs[1].url === urlA && tabs[2].url === urlB, JSON.stringify(tabs));
  check('First configured startup page is active', await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().pageUrl) === urlA);
  const restartedA = await waitFor(() => app.windows().find((page) => page.url() === urlA));
  check('Exit clears A cookies and storage', await restartedA.evaluate(() => !document.cookie && !localStorage.getItem('test')));
  const restartedB = await open(urlB);
  check('Exit exception preserves B cookies and storage', await restartedB.evaluate(() => document.cookie.includes('keep=one') && localStorage.getItem('test') === 'persist'));
  check('Exit exception preserves B HTTP cache', await cached(restartedB));
  await openSettings();
  check('Permission default survives restart', (await state()).permissionDefaults.location === 'block');
  check('Default zoom survives restart', Math.abs((await zoom(urlA)) - 1.1) < 0.001);
  await set('exitSite', false);
  await set('exitCache', false);
  await act('site-forget', siteB);
  check('Site forget removes keep entries', !(await state()).more.exitKeep.includes(siteB));
  await act('settings-reset');
  const reset = await state();
  check('Settings reset restores defaults', reset.more.defaultZoom === 1 && reset.more.startMode === 'continue' && reset.permissionDefaults.location === 'ask' && reset.sleep && !reset.clearOnExit.site);
  check('Settings are saved with a more object', !!JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')).more);
} catch (error) {
  check('Run completes without exception', false, error.stack ?? error.message);
} finally {
  await app?.close().catch(() => {});
  serverA.close();
  serverB.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((value) => !value).length;
console.log(`\n${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
