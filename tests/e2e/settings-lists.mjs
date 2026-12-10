import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-listen-'));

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
    await sleep(100);
  }
  return null;
}

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const shot = async (name) => {
  await sleep(400);
  let data = null;
  for (let attempt = 0; attempt < 5 && !data; attempt += 1) {
    data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
      const win = BaseWindow.getAllWindows()[0];
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
      const own = sources.find((s) => s.id === win.getMediaSourceId());
      return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
    }).catch(() => null);
    if (!data) await sleep(600);
  }
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const seed = (count) => app.evaluate((_e, n) => {
  const hub = globalThis.aurumDebug.hub;
  const result = hub.vault.importLogins(Array.from({ length: n }, (_x, i) => ({ url: `https://seite${String(i + 1).padStart(2, '0')}.example/login`, username: `nutzer${i + 1}@example.com`, password: `Test-Pass-${i + 1}!` })));
  hub.pushAll();
  return result.added;
}, count);

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('passwoerter'));
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await page.waitForSelector('#password-list', { state: 'attached' });
  const view = () => page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#password-list .row'));
    const more = document.getElementById('password-list-more');
    const search = document.getElementById('password-list-search');
    const none = document.querySelector('#password-list ~ .fold-none');
    return { total: rows.length, shown: rows.filter((row) => !row.hidden).length, titles: rows.filter((row) => !row.hidden).map((row) => row.querySelector('.row-title')?.textContent), more: more.hidden ? null : more.textContent, search: !search.hidden, none: !none.hidden, height: document.documentElement.scrollHeight };
  });

  check('Drei Passwoerter angelegt', (await seed(3)) === 3);
  const few = await waitFor(async () => { const now = await view(); return now.total === 3 ? now : null; });
  check('Kurze Liste: alles sichtbar, kein Suchfeld, kein Knopf', few && few.shown === 3 && few.more === null && few.search === false, JSON.stringify(few));

  await seed(40);
  const many = await waitFor(async () => { const now = await view(); return now.total === 40 ? now : null; });
  check('Lange Liste zeigt nur sechs Eintraege', many && many.shown === 6, JSON.stringify(many));
  check('Knopf nennt die Gesamtzahl', many?.more === 'Alle 40 anzeigen', many?.more);
  check('Suchfeld erscheint', many?.search === true);
  await reveal(page, 'password-list-more');
  await sleep(600);
  await shot('einstellungen-liste-kurz.png');

  await reveal(page, 'password-list-search');
  await page.fill('#password-list-search', 'seite17');
  const found = await waitFor(async () => { const now = await view(); return now.shown === 1 ? now : null; });
  check('Suche findet den Eintrag ueber die Seite', found && found.titles[0] === 'seite17.example' && found.more === null, JSON.stringify(found));
  await reveal(page, 'password-list-search');
  await page.fill('#password-list-search', 'NUTZER3');
  const byUser = await waitFor(async () => { const now = await view(); return now.shown === 11 ? now : null; });
  check('Suche findet auch ueber den Benutzernamen, ohne Gross- und Kleinschreibung', !!byUser, JSON.stringify(await view()));
  await reveal(page, 'password-list-search');
  await page.fill('#password-list-search', 'gibtesnicht');
  const nothing = await waitFor(async () => { const now = await view(); return now.shown === 0 ? now : null; });
  check('Kein Treffer wird gesagt', nothing && nothing.none === true, JSON.stringify(nothing));
  await reveal(page, 'password-list-search');
  await page.fill('#password-list-search', '');
  const back = await waitFor(async () => { const now = await view(); return now.shown === 6 ? now : null; });
  check('Leeres Suchfeld zeigt wieder sechs', back && back.more === 'Alle 40 anzeigen' && back.none === false, JSON.stringify(back));

  await reveal(page, 'password-list-more');
  await page.click('#password-list-more');
  const open = await waitFor(async () => { const now = await view(); return now.shown === 40 ? now : null; });
  check('Aufklappen zeigt alle', open && open.more === 'Weniger anzeigen', JSON.stringify(open));
  check('Seite ist eingeklappt deutlich kuerzer', open && back && open.height - back.height > 900, `${back?.height} -> ${open?.height}`);
  await reveal(page, 'password-list');
  await page.click('#password-list .row:not([hidden]) button[aria-label="Löschen"]');
  const afterDelete = await waitFor(async () => { const now = await view(); return now.total === 39 ? now : null; });
  check('Nach dem Loeschen bleibt die Liste aufgeklappt', afterDelete && afterDelete.shown === 39, JSON.stringify(afterDelete));
  await reveal(page, 'password-list-more');
  await page.click('#password-list-more');
  const closed = await waitFor(async () => { const now = await view(); return now.shown === 6 ? now : null; });
  check('Zuklappen zeigt wieder sechs und die neue Zahl', closed && closed.more === 'Alle 39 anzeigen', JSON.stringify(closed));
  const first = await page.evaluate(() => getComputedStyle(document.querySelector('#password-list .row:not([hidden])')).borderTopWidth);
  check('Erste sichtbare Zeile hat keine Trennlinie oben', first === '0px', first);

  await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    for (let i = 0; i < 8; i += 1) hub.autofill.saveAddress({ name: `Person ${i}`, street: `Weg ${i}`, postal: '1010', city: 'Wien' });
    hub.pushAll();
  });
  await reveal(page, 'address-add');
  const addressList = await waitFor(async () => {
    const info = await page.evaluate(() => ({ total: document.querySelectorAll('#address-list .row:not(.is-fixed)').length, shown: document.querySelectorAll('#address-list .row:not(.is-fixed):not([hidden])').length, adder: !!document.getElementById('address-add')?.offsetParent, more: document.getElementById('address-list-more')?.textContent }));
    return info.total === 8 ? info : null;
  }, 5000);
  check('Adressliste klappt ein, der Knopf zum Hinzufuegen bleibt sichtbar', addressList && addressList.shown === 6 && addressList.adder === true && addressList.more === 'Alle 8 anzeigen', JSON.stringify(addressList));

  await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    for (let i = 0; i < 9; i += 1) hub.shields.setOn(`ausnahme${i}.example`, false);
    hub.pushAll();
  }).catch(() => {});
  const shield = await waitFor(async () => {
    const info = await page.evaluate(() => ({ total: document.querySelectorAll('#shield-list .row').length, shown: document.querySelectorAll('#shield-list .row:not([hidden])').length, more: document.getElementById('shield-list-more')?.textContent, hidden: document.getElementById('shield-list-more')?.hidden }));
    return info.total >= 9 ? info : null;
  }, 4000);
  check('Auch die Schutz-Ausnahmen klappen ein', shield && shield.shown === 6 && shield.hidden === false && shield.more === `Alle ${shield.total} anzeigen`, JSON.stringify(shield));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
