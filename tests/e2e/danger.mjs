import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-danger-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(60);
  }
  return null;
}

const hits = [];
const server = http.createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  if (req.url.startsWith('/liste.txt')) {
    return res.writeHead(200, { 'content-type': 'text/plain' }).end('# Testliste\n! Kommentar\nBOESE.test\nschlimm.test\nkaputt/pfad\nhttp://auch.kaputt\n\nohnepunkt\n');
  }
  hits.push(`${host}${req.url}`);
  if (req.url.startsWith('/rahmen')) {
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Rahmen</title><h1>Rahmen</h1><iframe src="http://schlimm.test:${server.address().port}/innen"></iframe>`);
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Seite ${host}</title><h1>${host}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const site = (host, path = '/') => `http://${host}:${port}${path}`;
const seen = (host) => hits.some((entry) => entry.startsWith(`${host}/`));

const seedFile = join(root, 'dist', 'shield', 'danger.txt');
check('Mitgelieferte Liste ist vorhanden und gross genug', existsSync(seedFile) && readFileSync(seedFile, 'utf8').split('\n').length > 5000);

const launch = (name, extra) => electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, name)}`, '--aurum-test-offscreen', '--aurum-no-extensions', ...extra], cwd: root, colorScheme: null });
const shot = async (app, name) => {
  await sleep(450);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

let app = await launch('p', ['--host-resolver-rules=MAP * 127.0.0.1', `--aurum-danger-feed=${site('127.0.0.1', '/liste.txt')}`]);
const go = (url) => app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].currentTab().navigate(target), url);
const current = () => app.evaluate(() => {
  const tab = globalThis.aurumDebug.hub.windows[0].currentTab();
  return { raw: tab.view.webContents.getURL(), shown: tab.summary().url, title: tab.summary().title };
});
const dangerPage = () => app.windows().find((p) => p.url().includes('AURUM_DANGER'));
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  const state = await waitFor(() => app.evaluate(() => (globalThis.aurumDebug.danger.loadedFrom === 'profile' ? { size: globalThis.aurumDebug.danger.size } : null)), 10000);
  check('Liste wird aktualisiert, ungueltige Zeilen fallen weg', state?.size === 2, JSON.stringify(state));
  check('Aktualisierte Liste liegt im Profil', await waitFor(() => existsSync(join(work, 'p', 'shield', 'danger.txt')) && readFileSync(join(work, 'p', 'shield', 'danger.txt'), 'utf8') === 'boese.test\nschlimm.test'));

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site('gut.test'));
  check('Normale Seite laedt', await waitFor(async () => (await current()).title === 'Seite gut.test'), JSON.stringify(await current()));

  await go(site('boese.test', '/anmelden'));
  const blocked = await waitFor(async () => {
    const now = await current();
    return now.raw.includes('AURUM_DANGER') ? now : null;
  });
  check('Gelistete Seite zeigt die Warnseite', !!blocked, JSON.stringify(await current()));
  check('Adresse bleibt die der gefaehrlichen Seite', blocked?.shown === site('boese.test', '/anmelden'), blocked?.shown);
  check('Server der gefaehrlichen Seite wurde nie kontaktiert', !seen('boese.test'), hits.join(' | '));
  const page = await waitFor(() => dangerPage());
  check('Warnseite nennt die Gefahr', page && /Gefährliche Seite|Dangerous page/.test(await page.textContent('#error-title')) && (await page.textContent('#error-reason')).length > 40);
  check('Zurueck ist der Hauptknopf, Trotzdem oeffnen ein Link', /Zurück|Go back/.test(await page.textContent('#error-retry')) && (await page.isVisible('#error-proceed')));
  await shot(app, 'gefahr-seite.png');
  await page.click('#error-retry');
  check('Zurueck fuehrt zur vorigen Seite', await waitFor(async () => (await current()).raw === site('gut.test')), JSON.stringify(await current()));

  await go(site('login.boese.test'));
  check('Unterdomain einer gelisteten Seite wird auch blockiert', await waitFor(async () => (await current()).raw.includes('AURUM_DANGER')) && !seen('login.boese.test'));
  await go(site('nichtboese.test'));
  check('Aehnlicher Name ohne Punkt davor bleibt erlaubt', await waitFor(async () => (await current()).title === 'Seite nichtboese.test'), JSON.stringify(await current()));

  await go(site('gut.test', '/rahmen'));
  check('Seite mit eingebettetem Rahmen laedt', await waitFor(async () => (await current()).title === 'Rahmen'));
  await sleep(700);
  check('Gelisteter Rahmen wird nicht geladen', !seen('schlimm.test'), hits.join(' | '));

  await go(site('schlimm.test'));
  const second = await waitFor(() => dangerPage());
  check('Zweite gelistete Seite zeigt die Warnseite', !!second);
  await second.click('#error-proceed');
  check('Trotzdem oeffnen laedt die Seite', await waitFor(async () => (await current()).title === 'Seite schlimm.test' && seen('schlimm.test')), JSON.stringify(await current()));
  await go(site('gut.test'));
  await waitFor(async () => (await current()).title === 'Seite gut.test');
  await go(site('schlimm.test', '/zwei'));
  check('Freigabe gilt fuer die Sitzung', await waitFor(async () => (await current()).raw === site('schlimm.test', '/zwei')));
  check('Andere gelistete Seite bleibt blockiert', await (async () => {
    await go(site('boese.test', '/nochmal'));
    return !!(await waitFor(async () => (await current()).raw.includes('AURUM_DANGER')));
  })());

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#schutz'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#danger', { state: 'attached' });
  check('Schalter steht auf an', (await settings.getAttribute('#danger', 'aria-checked')) === 'true');
  await reveal(settings, 'danger');
  await settings.click('#danger');
  check('Ausschalten wird gespeichert', await waitFor(() => JSON.parse(readFileSync(join(work, 'p', 'settings.json'), 'utf8')).danger === false, 4000));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site('boese.test', '/aus'));
  check('Ausgeschaltet laedt die gelistete Seite', await waitFor(async () => (await current()).title === 'Seite boese.test'), JSON.stringify(await current()));
  await settings.evaluate(() => window.aurumSettings.set('danger', true));
  await sleep(300);
  await go(site('boese.test', '/wieder-an'));
  check('Wieder eingeschaltet wird blockiert', await waitFor(async () => (await current()).raw.includes('AURUM_DANGER')));

  await go(site('gut.test', '/verbindung'));
  await waitFor(async () => (await current()).raw === site('gut.test', '/verbindung'));
  await ui.click('#shields');
  check('Schutzfenster nennt die unverschluesselte Verbindung', await waitFor(async () => /nicht verschlüsselt|not encrypted/.test(await ui.textContent('#shields-link'))), await ui.textContent('#shields-link'));
  await ui.keyboard.press('Escape');
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
}

app = await launch('q', []);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  check('Ohne Testliste gilt die mitgelieferte', await waitFor(() => app.evaluate(() => globalThis.aurumDebug.danger.size > 5000 && globalThis.aurumDebug.danger.loadedFrom === 'seed'), 8000));
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('https://example.com/'));
  const loaded = await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Example Domain'), 20000);
  check('Echte https-Seite laedt (Netz noetig)', loaded);
  await ui.click('#shields');
  const detail = await waitFor(async () => {
    const text = await ui.textContent('#shields-link-detail');
    return /Zertifikat|Certificate/.test(text) ? text : null;
  }, 10000);
  check('Schutzfenster zeigt verschluesselte Verbindung', /ist verschlüsselt|is encrypted/.test(await ui.textContent('#shields-link-title')), await ui.textContent('#shields-link-title'));
  check('Zertifikat mit Inhaber, Aussteller und Ablaufdatum (Netz noetig)', detail && /example/i.test(detail) && /ausgestellt von|issued by/.test(detail) && /gültig bis|valid until/.test(detail), detail);
  await shot(app, 'verbindung-zertifikat.png');
} catch (err) {
  check('Zweiter Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
