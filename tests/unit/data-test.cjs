const { app } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
let failed = 0;

function check(name, cond, detail) {
  if (cond) console.log('ok   ' + name);
  else {
    failed++;
    console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function main() {
  execFileSync('node', [path.join(root, 'tests', 'unit', 'build-data.mjs')], { stdio: 'inherit', cwd: root });
  await app.whenReady();
  const { DataStore } = require(path.join(root, '.cache', 'unit', 'main', 'data.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-data-'));
  const file = path.join(dir, 'data.sqlite');
  let store = new DataStore(file);
  const info = await store.ready;
  check('open reports version', typeof info.version === 'number' && info.version >= 1, info);
  console.log('info fts=' + info.fts + ' version=' + info.version);

  const now = Date.now();
  store.visit('https://github.com/', 'GitHub', true, now - 2000);
  store.visit('https://github.com/', 'GitHub', true, now - 1000);
  for (let i = 0; i < 5; i++) store.visit('https://example.org/post', 'Why git is great', false, now - 5000 + i);
  store.visit('https://www.rust-lang.org/learn/book', 'The Rust Programming Language Book', false, now - 3000);
  store.visit('ftp://example.com/x', 'ftp', false, now);
  store.visit('about:blank', 'blank', false, now);
  store.visit('javascript:alert(1)', 'js', false, now);
  store.visit('file:///C:/docs/readme.txt', 'Readme local', false, now - 4000);
  store.setTitle('https://github.com/', 'GitHub: Let us build from here');

  let list = await store.historyList({ limit: 50 });
  check('visits recorded and non-http ignored', list.length === 4 && !list.some((e) => /^(ftp|about|javascript):/.test(e.url)), list.map((e) => e.url));
  const gh = list.find((e) => e.url === 'https://github.com/');
  check('visit count and title update', gh && gh.visitCount === 2 && gh.title === 'GitHub: Let us build from here', gh);
  const ex = list.find((e) => e.url === 'https://example.org/post');
  check('repeat visits counted', ex && ex.visitCount === 5, ex);

  let s = await store.suggest('git', 8);
  check('host prefix boost puts github.com first', s[0] && s[0].url === 'https://github.com/' && s.some((x) => x.url === 'https://example.org/post'), s);
  s = await store.suggest('rust book', 8);
  check('multi-token match', s.length === 1 && s[0].url.includes('rust-lang.org'), s);
  s = await store.suggest('rust zzzz', 8);
  check('every token must match', s.length === 0, s);
  s = await store.suggest('RUST', 8);
  check('case-insensitive match', s.length === 1, s);
  s = await store.suggest('ru bo', 8);
  check('short tokens match', s.length === 1 && s[0].url.includes('rust-lang.org'), s);
  s = await store.suggest('100%_', 8);
  check('special characters are safe', Array.isArray(s) && s.length === 0, s);
  s = await store.suggest('"git', 8);
  check('quote characters are safe', Array.isArray(s), s);

  check('bookmarkHas false initially', (await store.bookmarkHas('https://github.com/')) === false);
  await store.bookmarkAdd('https://github.com/', 'GitHub');
  await store.bookmarkAdd('https://git-scm.com/', 'Git SCM');
  check('bookmarkHas true after add', (await store.bookmarkHas('https://github.com/')) === true);
  s = await store.suggest('git', 8);
  const ghs = s.filter((x) => x.url === 'https://github.com/');
  check('bookmark deduplicated against history and marked bookmark', ghs.length === 1 && ghs[0].kind === 'bookmark', s);
  check('bookmark-only url suggested', s.some((x) => x.url === 'https://git-scm.com/' && x.kind === 'bookmark'), s);
  check('history kind kept for plain history', s.some((x) => x.url === 'https://example.org/post' && x.kind === 'history'), s);
  let bl = await store.bookmarkList();
  check('bookmarkList ordered by insertion', bl.length === 2 && bl[0].url === 'https://github.com/' && bl[1].url === 'https://git-scm.com/' && bl[0].addedAt > 0, bl);
  await store.bookmarkAdd('https://github.com/', 'GitHub');
  bl = await store.bookmarkList();
  check('bookmarkAdd is idempotent', bl.length === 2, bl);
  await store.bookmarkRemove('https://git-scm.com/');
  check('bookmarkRemove', (await store.bookmarkHas('https://git-scm.com/')) === false && (await store.bookmarkList()).length === 1);

  list = await store.historyList({ limit: 50 });
  const sorted = list.every((e, i) => i === 0 || list[i - 1].lastVisit >= e.lastVisit);
  check('historyList newest first', sorted && list[0].url === 'https://github.com/', list.map((e) => e.url));
  list = await store.historyList({ query: 'rust', limit: 50 });
  check('historyList filter', list.length === 1 && list[0].url.includes('rust-lang.org'), list);
  list = await store.historyList({ limit: 50, before: now - 3500 });
  check('historyList before', list.length === 2 && list.every((e) => e.lastVisit < now - 3500), list);
  list = await store.historyList({ limit: 1 });
  check('historyList limit', list.length === 1);

  const tp = await store.top(3);
  check('top returns most frecent first', tp.length === 3 && (tp[0].url === 'https://github.com/' || tp[0].url === 'https://example.org/post'), tp);

  await store.historyRemove('https://example.org/post');
  list = await store.historyList({ limit: 50 });
  check('historyRemove', !list.some((e) => e.url === 'https://example.org/post') && list.length === 3, list);
  s = await store.suggest('great', 8);
  check('removed url gone from suggestions', s.length === 0, s);

  const t0 = now + 50000;
  store.visit('https://clear.test/a', 'A', true, t0 - 10);
  store.visit('https://clear.test/a', 'A', true, t0 + 10);
  store.visit('https://clear.test/b', 'B', false, t0 + 20);
  await store.historyClear(t0);
  list = await store.historyList({ query: 'clear.test', limit: 50 });
  const a = list.find((e) => e.url === 'https://clear.test/a');
  check('historyClear since fixes counters', list.length === 1 && a && a.visitCount === 1 && a.lastVisit === t0 - 10, list);
  check('historyClear since removes orphaned urls', !list.some((e) => e.url.endsWith('/b')));
  s = await store.suggest('clear.test/b', 8);
  check('orphaned url removed from suggestions', s.length === 0, s);

  await store.close();
  store = new DataStore(file);
  await store.ready;
  list = await store.historyList({ limit: 50 });
  bl = await store.bookmarkList();
  check('data survives close and reopen', list.length === 4 && bl.length === 1 && bl[0].url === 'https://github.com/', { list: list.length, bl: bl.length });
  s = await store.suggest('rust', 8);
  check('search index survives reopen', s.length === 1, s);

  const pid1 = store.pid;
  store.crashForTest();
  await sleep(300);
  let restarted = false;
  for (let i = 0; i < 20 && !restarted; i++) {
    try {
      list = await store.historyList({ limit: 50 });
      restarted = list.length === 4;
    } catch {
      await sleep(200);
    }
  }
  check('killed data worker restarted and serves requests', restarted && store.pid && store.pid !== pid1, { pid1, pid2: store.pid });

  const pid2 = store.pid;
  store.crashForTest();
  const queued = store.historyList({ limit: 50 });
  let queuedOk = false;
  try {
    await queued;
    queuedOk = true;
  } catch {
    queuedOk = false;
  }
  await sleep(500);
  list = await store.historyList({ limit: 50 }).catch(() => []);
  check('second kill also recovers', list.length === 4, { queuedOk, n: list.length });

  await store.historyClear();
  list = await store.historyList({ limit: 50 });
  s = await store.suggest('git', 8);
  check('historyClear without since empties history', list.length === 0 && s.every((x) => x.kind === 'bookmark'), { list: list.length, s });
  check('bookmarks survive historyClear', (await store.bookmarkList()).length === 1);

  const hosts = [];
  const words = ['news', 'shop', 'docs', 'blog', 'mail', 'maps', 'video', 'forum', 'wiki', 'cloud', 'dev', 'learn', 'game', 'music', 'travel', 'bank', 'photo', 'code', 'data', 'api'];
  const tlds = ['com', 'org', 'net', 'io', 'de', 'dev'];
  const r = rng(12345);
  const pick = (a) => a[Math.floor(r() * a.length)];
  for (let i = 0; i < 800; i++) hosts.push((r() < 0.3 ? 'www.' : '') + pick(words) + pick(words) + i + '.' + pick(tlds));
  hosts.push('github.com', 'gitlab.com', 'stackoverflow.com', 'youtube.com');
  const titleWords = ['Guide', 'React', 'Hooks', 'Review', 'Release', 'Notes', 'Tutorial', 'Pricing', 'Login', 'Dashboard', 'Settings', 'Profile', 'Article', 'Weekly', 'Digest', 'Open', 'Source', 'Git', 'Rust', 'Python', 'Database'];
  const items = [];
  const total = 20000;
  for (let i = 0; i < total; i++) {
    const h = pick(hosts);
    const t = pick(titleWords) + ' ' + pick(titleWords) + ' ' + pick(titleWords);
    items.push({
      url: 'https://' + h + '/' + pick(words) + '/' + i + '?ref=' + Math.floor(r() * 1000),
      title: t + ' - ' + h,
      typed: r() < 0.05,
      at: now - Math.floor(r() * 60 * 86400000),
    });
  }
  const tb = performance.now();
  let inserted = 0;
  for (let i = 0; i < items.length; i += 5000) inserted += await store.bulkVisit(items.slice(i, i + 5000));
  console.log('bulk insert ' + inserted + ' urls in ' + Math.round(performance.now() - tb) + ' ms');
  check('bulk insert of 20000 distinct urls', inserted === total, inserted);

  const inputs = ['git', 'gith', 'rea', 'react hooks', 'news', 'docs guide', 'py', 'rust data', 'login', 'sh', 'dev', 'mail', 'wiki', 'ar', 'hub', 'stack', 'you', 'open source', 'dashboard set', 'cloud'];
  for (const w of inputs) await store.suggest(w, 8);
  const times = [];
  for (let i = 0; i < 200; i++) {
    const text = inputs[i % inputs.length] + (i >= 20 && i % 3 === 0 ? ' ' + words[i % words.length].slice(0, 3) : '');
    const t1 = performance.now();
    const res = await store.suggest(text, 8);
    times.push(performance.now() - t1);
    if (!Array.isArray(res)) throw new Error('bad result');
  }
  times.sort((x, y) => x - y);
  const p50 = times[Math.floor(times.length * 0.5)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const max = times[times.length - 1];
  console.log('suggest over ' + total + ' urls, 200 calls: p50=' + p50.toFixed(2) + ' ms p95=' + p95.toFixed(2) + ' ms max=' + max.toFixed(2) + ' ms');
  check('suggest p95 under 8 ms', p95 < 8, { p50, p95 });

  await store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

main()
  .catch((e) => {
    failed++;
    console.log('FAIL exception :: ' + (e && e.stack ? e.stack : e));
  })
  .finally(() => {
    console.log(failed ? 'RESULT FAIL (' + failed + ')' : 'RESULT ok');
    app.exit(failed ? 1 : 0);
  });
