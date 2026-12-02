import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-youtube-'));
const seconds = Number(process.argv.find((a) => a.startsWith('--seconds='))?.slice(10) ?? 14);
const IDS = ['dQw4w9WgXcQ', 'kJQP7kiw5Fk', '9bZkp7q19f0', 'JGwWNGJdvx8', 'RgKAFK5djSk', 'OPf0YbXqDm0', 'fRh_vgS2dFE', 'CevxZvSJLk8', 'hT_nvWreIhg', 'YQHsXMglC9A'];
mkdirSync(outDir, { recursive: true });

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail ?? '').slice(0, 300) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 260) : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      last = undefined;
    }
    await sleep(100);
  }
  return last;
}

const PROBE = () => {
  const player = document.querySelector('#movie_player');
  const video = document.querySelector('video');
  const size = (value) => (Array.isArray(value) ? value.length : value === undefined ? null : typeof value);
  const pick = (r) => (r ? { adPlacements: size(r.adPlacements), playerAds: size(r.playerAds), adSlots: size(r.adSlots), status: r.playabilityStatus ? r.playabilityStatus.status : null } : null);
  let live = null;
  try {
    live = player && player.getPlayerResponse ? pick(player.getPlayerResponse()) : null;
  } catch {}
  if (video && video.paused && !video.dataset.aurumKick) {
    video.dataset.aurumKick = '1';
    video.muted = true;
    video.play().catch(() => {});
  }
  return {
    adShowing: !!(player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))),
    time: video ? +video.currentTime.toFixed(1) : null,
    enforcement: !!document.querySelector('ytd-enforcement-message-view-model'),
    sponsoredCards: document.querySelectorAll('ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, #player-ads > *').length,
    visibleSponsored: Array.from(document.querySelectorAll('ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer')).filter((e) => e.getClientRects().length > 0).length,
    initial: pick(window.ytInitialPlayerResponse),
    live,
    visibility: document.visibilityState,
    title: document.title.slice(0, 50),
  };
};

async function watch(app, ui, id) {
  await ui.click('#address');
  await ui.fill('#address', `https://www.youtube.com/watch?v=${id}`);
  await ui.press('#address', 'Enter');
  const page = await waitFor(() => app.windows().find((p) => p.url().includes(`watch?v=${id}`)), 15000);
  const samples = [];
  const end = Date.now() + seconds * 1000;
  while (page && Date.now() < end) {
    await sleep(1000);
    const sample = await page.evaluate(PROBE).catch(() => null);
    if (sample) samples.push(sample);
  }
  const last = samples.at(-1) ?? {};
  const firstInitial = samples.find((s) => s.initial)?.initial ?? null;
  return {
    id,
    samples: samples.length,
    adSeconds: samples.filter((s) => s.adShowing).length,
    maxTime: Math.max(0, ...samples.map((s) => s.time ?? 0)),
    enforcement: samples.some((s) => s.enforcement),
    visibleSponsored: Math.max(0, ...samples.map((s) => s.visibleSponsored)),
    initial: firstInitial,
    live: last.live ?? null,
    visibility: last.visibility,
    title: last.title,
  };
}

const hasAds = (r) => !!r && (r.adPlacements !== null || r.playerAds !== null || r.adSlots !== null);

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--autoplay-policy=no-user-gesture-required'], cwd: root, colorScheme: null });
const facts = {};
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.shield.active), 8000);
  await app.evaluate(async ({ session }) => {
    await session.defaultSession.cookies.set({ url: 'https://www.youtube.com', name: 'SOCS', value: 'CAI', domain: '.youtube.com', path: '/', secure: true, expirationDate: Math.floor(Date.now() / 1000) + 86400 });
    globalThis.aurumDebug.shieldRules.setOn('youtube.com', false);
  });

  const control = [];
  for (const id of IDS.slice(0, 2)) control.push(await watch(app, ui, id));
  facts.control = control;
  check('Gegenprobe ohne Schutz: YouTube liefert Werbedaten aus', control.some((v) => hasAds(v.initial) || hasAds(v.live) || v.adSeconds > 0), JSON.stringify(control));

  await app.evaluate(() => globalThis.aurumDebug.shieldRules.setOn('youtube.com', true));
  const videos = [];
  for (const id of IDS) videos.push(await watch(app, ui, id));
  facts.videos = videos;
  const loaded = videos.filter((v) => v.samples > 3 && (v.initial || v.live));
  check('Alle zehn Videoseiten geladen', loaded.length === IDS.length, `${loaded.length} von ${IDS.length}`);
  check('Keine Werbesekunde in zehn Videos', videos.every((v) => v.adSeconds === 0), videos.map((v) => v.adSeconds).join(','));
  check('Werbedaten aus dem Player entfernt', loaded.every((v) => !hasAds(v.initial) && !hasAds(v.live)), JSON.stringify(loaded.filter((v) => hasAds(v.initial) || hasAds(v.live)).slice(0, 2)));
  check('Kein Adblock-Hinweis von YouTube', videos.every((v) => !v.enforcement));
  check('Keine sichtbaren gesponserten Karten', videos.every((v) => v.visibleSponsored === 0), videos.map((v) => v.visibleSponsored).join(','));
  check('Videos laufen an', videos.filter((v) => v.maxTime > 2).length >= 8, videos.map((v) => v.maxTime).join(','));
  facts.startDelay = videos.map((v) => +(seconds - v.maxTime).toFixed(1));
  facts.dispatcher = await app.evaluate(() => ({ stats: globalThis.aurumDebug.dispatcher.stats, timing: globalThis.aurumDebug.dispatcher.timing(), cosmetics: globalThis.aurumDebug.cosmetics.stats }));
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((source) => source.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, 'youtube.png'), Buffer.from(data, 'base64'));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
const bad = checks.filter((c) => !c.ok);
writeFileSync(join(outDir, 'youtube.json'), JSON.stringify({ passed: checks.length - bad.length, failed: bad.length, facts, checks }, null, 2));
console.log(`\n${checks.length - bad.length}/${checks.length} bestanden`);
for (const v of facts.control ?? []) console.log('ohne Schutz', JSON.stringify(v));
for (const v of facts.videos ?? []) console.log('mit Schutz ', JSON.stringify(v));
console.log(JSON.stringify(facts.dispatcher ?? null));
process.exit(bad.length ? 1 : 0);
