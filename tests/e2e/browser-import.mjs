import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-umzug-'));
const fake = join(work, 'fremd');
const SECRET = 'Umzug-Pass-9917!';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 500) : ''}`);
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

const chromeMicros = (ms) => (ms + 11644473600000) * 1000;
const now = Date.now();

const key = randomBytes(32);
const protectedKey = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Security; [Console]::Out.Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String('${key.toString('base64')}'), $null, 'CurrentUser')))`], { encoding: 'utf8', windowsHide: true }).stdout.trim();
const seal = (text, prefix = 'v10') => {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from(prefix), nonce, body, cipher.getAuthTag()]);
};

const brave = join(fake, 'BraveSoftware', 'Brave-Browser', 'User Data');
mkdirSync(join(brave, 'Default'), { recursive: true });
mkdirSync(join(brave, 'Profile 1'), { recursive: true });
writeFileSync(join(brave, 'Local State'), JSON.stringify({
  profile: { info_cache: { 'Profile 1': { name: 'Arbeit' }, Default: { name: 'Privat' }, '..\\..\\boese': { name: 'Falle' } } },
  os_crypt: { encrypted_key: Buffer.concat([Buffer.from('DPAPI'), Buffer.from(protectedKey, 'base64')]).toString('base64') },
}));
const bookmarkFile = (items) => JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Leiste', children: items } } });
writeFileSync(join(brave, 'Default', 'Bookmarks'), bookmarkFile([
  { type: 'url', name: 'Wetterdienst', url: 'https://wetter.example/', date_added: String(chromeMicros(now - 86400000)) },
  { type: 'folder', name: 'Lesen', children: [{ type: 'url', name: 'Zeitung', url: 'https://zeitung.example/heute' }] },
]));
writeFileSync(join(brave, 'Profile 1', 'Bookmarks'), bookmarkFile([{ type: 'url', name: 'Firmenwiki', url: 'https://wiki.firma.example/' }]));

const history = new DatabaseSync(join(brave, 'Default', 'History'));
history.exec('CREATE TABLE urls(id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER DEFAULT 0)');
const addUrl = history.prepare('INSERT INTO urls(url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, ?, ?, ?)');
addUrl.run('https://rezepte.example/kuchen', 'Apfelkuchen backen', 7, 2, chromeMicros(now - 3600000), 0);
addUrl.run('https://fahrrad.example/tour', 'Radtour Elbe', 3, 0, chromeMicros(now - 7200000), 0);
addUrl.run('http://alt.example/seite', 'Alte Seite', 1, 0, chromeMicros(now - 9000000), 0);
addUrl.run('https://versteckt.example/', 'Versteckt', 1, 0, chromeMicros(now - 1000), 1);
addUrl.run('chrome://settings/', 'Einstellungen', 4, 0, chromeMicros(now - 500), 0);
history.exec('BEGIN EXCLUSIVE');

const logins = new DatabaseSync(join(brave, 'Default', 'Login Data'));
logins.exec('CREATE TABLE logins(origin_url TEXT, username_value TEXT, password_value BLOB, blacklisted_by_user INTEGER DEFAULT 0, date_last_used INTEGER DEFAULT 0)');
const addLogin = logins.prepare('INSERT INTO logins(origin_url, username_value, password_value, blacklisted_by_user, date_last_used) VALUES (?, ?, ?, ?, ?)');
addLogin.run('https://konto.example/login', 'ada@example.com', seal(SECRET), 0, 5);
addLogin.run('http://unsicher.example/login', 'bob', seal('egal-123'), 0, 4);
addLogin.run('https://neu.example/login', 'carl', seal('nicht-lesbar', 'v20'), 0, 3);
addLogin.run('https://nie.example/', '', Buffer.alloc(0), 1, 2);
addLogin.run('https://kaputt.example/', 'dora', Buffer.concat([Buffer.from('v10'), randomBytes(40)]), 0, 1);
logins.close();
const webData = new DatabaseSync(join(brave, 'Default', 'Web Data'));
webData.exec('CREATE TABLE addresses(guid TEXT PRIMARY KEY, use_count INTEGER DEFAULT 0, use_date INTEGER DEFAULT 0)');
webData.exec('CREATE TABLE address_type_tokens(guid TEXT, type INTEGER, value TEXT, verification_status INTEGER DEFAULT 0, observations BLOB)');
const addToken = webData.prepare('INSERT INTO address_type_tokens(guid, type, value) VALUES (?, ?, ?)');
for (const guid of ['a-1', 'a-doppelt']) {
  webData.prepare('INSERT INTO addresses(guid) VALUES (?)').run(guid);
  for (const [type, value] of [[3, 'Erika'], [4, ''], [5, 'Mustermann'], [7, ''], [9, 'erika@example.com'], [14, '+43 1 2345678'], [33, 'Wien'], [34, ''], [35, '1010'], [36, 'AT'], [60, 'Beispiel GmbH'], [77, 'Musterstraße 12\nTop 4'], [103, 'Musterstraße']]) addToken.run(guid, type, value);
}
webData.prepare('INSERT INTO addresses(guid) VALUES (?)').run('a-2');
addToken.run('a-2', 9, 'nur-mail@example.com');
webData.prepare('INSERT INTO addresses(guid) VALUES (?)').run('a-leer');
addToken.run('a-leer', 33, 'Graz');
webData.close();
const loginHash = createHash('sha256').update(readFileSync(join(brave, 'Default', 'Login Data'))).digest('hex');

const opera = join(fake, 'Roaming', 'Opera Software', 'Opera Stable', 'Default');
mkdirSync(opera, { recursive: true });
writeFileSync(join(opera, 'Bookmarks'), bookmarkFile([{ type: 'url', name: 'Oper', url: 'https://oper.example/' }]));

const fox = join(fake, 'Roaming', 'Mozilla', 'Firefox', 'Profiles', 'ab12cd34.default-release');
mkdirSync(fox, { recursive: true });
const places = new DatabaseSync(join(fox, 'places.sqlite'));
places.exec('CREATE TABLE moz_places(id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER DEFAULT 0, typed INTEGER DEFAULT 0, last_visit_date INTEGER, hidden INTEGER DEFAULT 0)');
places.exec('CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, parent INTEGER, position INTEGER, title TEXT, dateAdded INTEGER, guid TEXT)');
const addPlace = places.prepare('INSERT INTO moz_places(id, url, title, visit_count, typed, last_visit_date) VALUES (?, ?, ?, ?, ?, ?)');
addPlace.run(1, 'https://fuchs.example/bau', 'Fuchsbau', 5, 1, (now - 1800000) * 1000);
addPlace.run(2, 'https://garten.example/', 'Gartenplan', 0, 0, null);
addPlace.run(3, 'place:sort=8', '', 0, 0, null);
const addMark = places.prepare('INSERT INTO moz_bookmarks(id, type, fk, parent, position, title, dateAdded, guid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
addMark.run(1, 2, null, 0, 0, '', 0, 'root________');
addMark.run(2, 2, null, 1, 0, 'toolbar', 0, 'toolbar_____');
addMark.run(3, 2, null, 2, 0, 'Hobby', 0, 'abcdefghijkl');
addMark.run(4, 1, 2, 3, 0, 'Gartenplan', (now - 5000) * 1000, 'mnopqrstuvwx');
addMark.run(5, 1, 3, 2, 1, 'Intern', 0, 'yzabcdefghij');
addMark.run(6, 1, 1, 2, 2, 'Fuchsbau', 0, 'klmnopqrstuv');
places.close();
writeFileSync(join(fox, 'autofill-profiles.json'), JSON.stringify({ addresses: [{ 'given-name': 'Max', 'family-name': 'Fuchs', 'street-address': 'Waldweg 3', 'postal-code': '8010', 'address-level2': 'Graz', country: 'AT', email: 'max@example.com', tel: '0316 123' }, { 'given-name': 'Alt', deleted: true }] }));

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions', `--aurum-import-root=${fake}`], cwd: root, colorScheme: null });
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
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('import'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  await settings.waitForSelector('#import-sources .row', { state: 'attached' });
  const rows = await settings.$$eval('#import-sources .row', (nodes) => nodes.map((node) => `${node.querySelector('.row-title')?.textContent} | ${node.querySelector('.row-hint')?.textContent} | ${node.querySelector('button')?.id}`));
  check('Brave mit beiden Profilen, Opera und Firefox werden gefunden', rows.length === 4 && rows[0] === 'Brave (Privat) | Lesezeichen, Verlauf, Passwörter, Adressen | import-brave' && rows[1] === 'Brave (Arbeit) | Lesezeichen | import-brave-profile-1' && rows[2] === 'Opera | Lesezeichen | import-opera' && rows[3] === 'Firefox | Lesezeichen, Verlauf, Adressen | import-firefox', JSON.stringify(rows));
  check('Ein Profilname mit Pfadtrick wird nicht angeboten', !rows.some((row) => row.includes('Falle')));
  check('Lesezeichen-Bereich bietet nur noch die Datei an', (await settings.$$eval('#lesezeichen [id^="bookmarks-import"]', (nodes) => nodes.map((node) => node.id).join())) === 'bookmarks-import-html');
  await reveal(settings, 'import');
  await shot('import-bereich.png');

  const noteAfter = async (button, needle) => {
    await settings.evaluate(() => { const note = document.getElementById('io-note-import'); if (note) note.dataset.seen = note.textContent ?? ''; });
    await settings.click(button);
    return waitFor(async () => {
      const text = await settings.textContent('#io-note-import');
      return text && text.includes(needle) ? text : null;
    }, 20000);
  };
  const first = await noteAfter('#import-brave', 'Brave (Privat)');
  check('Brave: Lesezeichen uebernommen', first?.includes('2 von 2 Lesezeichen'), first);
  check('Brave: Verlauf uebernommen, auch bei gesperrter Datei, ohne versteckte und interne Seiten', first?.includes('3 von 3 Seiten aus dem Verlauf'), first);
  check('Brave: lesbares Passwort uebernommen, unsichere Seite nicht', first?.includes('1 von 2 Passwörtern'), first);
  check('Brave: zusaetzlich geschuetzte Passwoerter werden genannt und zum CSV-Weg verwiesen', first?.includes('2 Passwörter sind in Brave (Privat) zusätzlich geschützt') && first.includes('CSV'), first);
  check('Brave: Adressen uebernommen, doppelte und leere nicht', first?.includes('2 von 3 Adressen'), first);
  const addresses = await app.evaluate(() => globalThis.aurumDebug.hub.autofill.addresses().map(({ id, ...rest }) => rest));
  const erika = addresses.find((entry) => entry.email === 'erika@example.com');
  check('Adresse kommt vollstaendig an (Name aus Teilen, Land ausgeschrieben, Strasse einzeilig)', erika && erika.name === 'Erika Mustermann' && erika.street === 'Musterstraße 12, Top 4' && erika.postal === '1010' && erika.city === 'Wien' && erika.country === 'Österreich' && erika.company === 'Beispiel GmbH' && erika.phone === '+43 1 2345678', JSON.stringify(addresses));
  check('Adresse nur mit E-Mail wird auch uebernommen', addresses.some((entry) => entry.email === 'nur-mail@example.com' && !entry.name));
  check('Adressen liegen nur verschluesselt im Profil', !readFileSync(join(work, 'p', 'autofill.json'), 'utf8').includes('Musterstra'));
  await shot('import-ergebnis.png');

  const csv = await app.evaluate(() => globalThis.aurumDebug.hub.vault.exportCsv());
  check('Passwort ist im Tresor richtig entschluesselt angekommen', csv.includes(`https://konto.example,ada@example.com,${SECRET}`), csv.replace(SECRET, '[geheim]'));
  check('Kein nicht lesbarer Eintrag ist im Tresor gelandet', !csv.includes('neu.example') && !csv.includes('kaputt.example') && !csv.includes('unsicher.example') && !csv.includes('nie.example'), csv.replace(SECRET, '[geheim]'));
  const stored = readFileSync(join(work, 'p', 'passwords.json'), 'utf8');
  check('Im Profil liegt das Passwort nur verschluesselt', !stored.includes(SECRET) && stored.includes('ada@example.com'));
  const listed = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.list('history', ''));
  const cake = listed.find((entry) => entry.url === 'https://rezepte.example/kuchen');
  check('Verlauf enthaelt die Seiten mit Titel und Zeit', listed.length === 3 && cake?.title === 'Apfelkuchen backen' && Math.abs(cake.time - (now - 3600000)) < 2000 && !listed.some((entry) => entry.url.includes('versteckt') || entry.url.startsWith('chrome:')), JSON.stringify(listed).slice(0, 400));
  const suggestions = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.suggest('apfelkuch'));
  check('Uebernommene Seiten erscheinen als Vorschlag in der Adresszeile', suggestions.some((entry) => entry.url === 'https://rezepte.example/kuchen'), JSON.stringify(suggestions));
  const marks = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.list('bookmarks', ''));
  check('Lesezeichen behalten ihre Ordner', marks.some((entry) => entry.url === 'https://zeitung.example/heute' && entry.folder === 'Aus Brave (Privat)/Lesezeichenleiste/Lesen'), JSON.stringify(marks).slice(0, 400));

  const second = await noteAfter('#import-brave', '0 von 2 Lesezeichen');
  check('Zweiter Import legt nichts doppelt an', !!second && second.includes('0 von 3 Seiten') && second.includes('0 von 2 Passwörtern') && second.includes('0 von 3 Adressen'), second ?? await settings.textContent('#io-note-import'));
  const again = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.list('history', ''));
  check('Verlauf ist nach dem zweiten Import unveraendert', again.length === 3);

  await reveal(settings, 'import-kind-history');
  await settings.click('#import-kind-history');
  await reveal(settings, 'import-kind-passwords');
  await settings.click('#import-kind-passwords');
  await reveal(settings, 'import-kind-addresses');
  await settings.click('#import-kind-addresses');
  const fox1 = await noteAfter('#import-firefox', 'Firefox');
  check('Firefox nur mit Lesezeichen, wenn der Rest abgewaehlt ist', fox1?.includes('2 von 2 Lesezeichen') && !fox1.includes('Verlauf') && !fox1.includes('Adressen'), fox1);
  await reveal(settings, 'import-kind-history');
  await settings.click('#import-kind-history');
  await reveal(settings, 'import-kind-addresses');
  await settings.click('#import-kind-addresses');
  const fox2 = await noteAfter('#import-firefox', 'Verlauf');
  check('Firefox: Verlauf uebernommen', fox2?.includes('1 von 1 Seiten aus dem Verlauf'), fox2);
  check('Firefox: Adresse uebernommen, geloeschte nicht', fox2?.includes('1 von 1 Adressen'), fox2);
  const marks2 = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.list('bookmarks', ''));
  check('Firefox-Lesezeichen mit Ordnerpfad, ohne interne Eintraege', marks2.some((entry) => entry.url === 'https://garten.example/' && entry.folder === 'Aus Firefox/Lesezeichenleiste/Hobby') && !marks2.some((entry) => entry.url.startsWith('place:')), JSON.stringify(marks2).slice(0, 500));

  const work1 = await noteAfter('#import-brave-profile-1', 'Brave (Arbeit)');
  check('Zweites Profil getrennt importierbar', work1?.includes('1 von 1 Lesezeichen'), work1);
  const operaNote = await noteAfter('#import-opera', 'Opera');
  check('Opera aus dem Roaming-Ordner', operaNote?.includes('1 von 1 Lesezeichen'), operaNote);

  await reveal(settings, 'import-kind-bookmarks');
  await settings.click('#import-kind-bookmarks');
  await reveal(settings, 'import-kind-history');
  await settings.click('#import-kind-history');
  await reveal(settings, 'import-kind-addresses');
  await settings.click('#import-kind-addresses');
  const none = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].settingsAction('browser-import', JSON.stringify({ source: 'brave', kinds: [] })));
  check('Ohne Auswahl passiert nichts', none === false);
  const unknown = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].settingsAction('browser-import', JSON.stringify({ source: '..\\\\..\\\\fremd', kinds: ['passwords'] })));
  check('Unbekannte Quelle wird abgelehnt', unknown === false);

  check('Die Datei des anderen Browsers ist unveraendert', createHash('sha256').update(readFileSync(join(brave, 'Default', 'Login Data'))).digest('hex') === loginHash);
  await sleep(500);
  check('Keine Arbeitskopie bleibt im Temp-Ordner liegen', !readdirSync(tmpdir()).some((name) => name.startsWith('aurum-import-')), readdirSync(tmpdir()).filter((name) => name.startsWith('aurum-import-')).join());

  await ui.click('#menu-toggle');
  await ui.click('#open-bookmarks');
  const heads = await waitFor(async () => { const list = await ui.$$eval('#panel-list .panel-folder', (nodes) => nodes.map((n) => n.textContent)); return list.length ? list : null; });
  check('Lesezeichen-Panel zeigt die Ordner aller Quellen', !!heads && heads.includes('Aus Brave (Privat) / Lesezeichenleiste / Lesen') && heads.includes('Aus Firefox / Lesezeichenleiste / Hobby') && heads.some((head) => head.startsWith('Aus Opera')), JSON.stringify(heads));
  await ui.keyboard.press('Escape');
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { history.exec('ROLLBACK'); history.close(); } catch {}
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
