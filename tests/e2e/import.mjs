import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-import-'));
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

const fakeLocal = join(work, 'local');
const chromeDir = join(fakeLocal, 'Google', 'Chrome', 'User Data', 'Default');
mkdirSync(chromeDir, { recursive: true });
const micros = (ms) => String((ms + 11644473600000) * 1000);
writeFileSync(join(chromeDir, 'Bookmarks'), JSON.stringify({
  roots: {
    bookmark_bar: { type: 'folder', name: 'Lesezeichenleiste', children: [
      { type: 'url', name: 'Wikipedia', url: 'https://de.wikipedia.org/', date_added: micros(Date.UTC(2024, 0, 2)) },
      { type: 'folder', name: 'Arbeit', children: [{ type: 'url', name: 'Moodle', url: 'https://moodle.example.org/', date_added: micros(Date.UTC(2024, 5, 1)) }] },
    ] },
    other: { type: 'folder', name: 'Weitere', children: [{ type: 'url', name: 'Kaputt', url: 'javascript:alert(1)' }] },
  },
}));
const htmlFile = join(work, 'lesezeichen.html');
writeFileSync(htmlFile, `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>Reisen &amp; Urlaub</H3>
  <DL><p>
    <DT><A HREF="https://bahn.example/" ADD_DATE="1700000000">Bahn &lt;Tickets&gt;</A>
    <DT><H3>Hotels</H3>
    <DL><p>
      <DT><A HREF="https://hotel.example/">Hotel</A>
    </DL><p>
  </DL><p>
  <DT><A HREF="https://oben.example/">Oben</A>
</DL><p>`);
const csvFile = join(work, 'passwoerter.csv');
writeFileSync(csvFile, '﻿name,url,username,password,note\r\nmoodle,https://moodle.example.org/login,ada,"Pa,ss""wort1",\r\nalt,http://unsicher.example/,bob,geheim,\r\nleer,https://leer.example/,carl,,\r\n');
const exportHtml = join(work, 'export.html');
const exportCsv = join(work, 'export.csv');

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', `--aurum-import-root=${fakeLocal}`], cwd: root, colorScheme: null });
const pickOpen = (file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
const pickSave = (file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')));
  check('Gefundene Browser werden angeboten (nur Chrome im Testordner)', await waitFor(async () => (await settings.$('#import-chrome')) && !(await settings.$('#import-edge'))));
  await reveal(settings, 'import-chrome');
  await settings.click('#import-chrome');
  const note1 = await waitFor(async () => { const t = await settings.textContent('#io-note-import'); return t.includes('übernommen') ? t : null; });
  check('Chrome-Import uebernimmt gueltige Lesezeichen', note1?.includes('2 von 3 Lesezeichen'), note1);
  await pickOpen(htmlFile);
  await reveal(settings, 'bookmarks-import-html');
  await settings.click('#bookmarks-import-html');
  const note2 = await waitFor(async () => { const t = await settings.textContent('#io-note-bookmarks'); return t.includes('aus Importiert') ? t : null; });
  check('HTML-Import liest verschachtelte Ordner', note2?.startsWith('3 von 3'), note2);
  await reveal(settings, 'import-chrome');
  await settings.click('#import-chrome');
  const note3 = await waitFor(async () => { const t = await settings.textContent('#io-note-import'); return t.includes('0 von 3 Lesezeichen') ? t : null; });
  check('Zweiter Import legt keine Doppelten an', !!note3, await settings.textContent('#io-note-import'));

  await ui.click('#menu-toggle');
  await ui.click('#open-bookmarks');
  const panel = await waitFor(async () => { const t = await ui.textContent('#panel-list'); return t.includes('Hotel') ? t : null; });
  const heads = await ui.$$eval('#panel-list .panel-folder', (nodes) => nodes.map((n) => n.textContent));
  check('Panel zeigt Ordner als Ueberschriften', heads.includes('Aus Chrome / Lesezeichenleiste / Arbeit') && heads.includes('Importiert / Reisen & Urlaub / Hotels'), JSON.stringify(heads));
  check('Titel werden entschluesselt angezeigt', panel?.includes('Bahn <Tickets>'), panel);
  await ui.fill('#panel-search', 'Arbeit').catch(() => {});
  await ui.keyboard.press('Escape');

  await pickSave(exportHtml);
  await reveal(settings, 'bookmarks-export');
  await settings.click('#bookmarks-export');
  check('Export schreibt HTML-Datei', await waitFor(() => existsSync(exportHtml)));
  const exported = readFileSync(exportHtml, 'utf8');
  check('Export enthaelt Ordner und Eintraege im Netscape-Format', exported.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>') && exported.includes('<H3>Arbeit</H3>') && exported.includes('HREF="https://hotel.example/"') && (exported.match(/<A HREF/g) ?? []).length === 5, exported.slice(0, 600));

  await pickOpen(csvFile);
  await reveal(settings, 'passwords-import');
  await settings.click('#passwords-import');
  const note4 = await waitFor(async () => { const t = await settings.textContent('#io-note-passwords'); return t.includes('neu') ? t : null; });
  check('CSV-Import: https uebernommen, http und leere uebersprungen', note4?.startsWith('1 Passwörter neu, 0 aktualisiert, 2 übersprungen'), note4);
  const stored = readFileSync(join(work, 'p', 'passwords.json'), 'utf8');
  check('Importiertes Passwort liegt verschluesselt', stored.includes('moodle.example.org') && !stored.includes('Pa,ss'));
  await pickSave(exportCsv);
  await reveal(settings, 'passwords-export');
  await settings.click('#passwords-export');
  await sleep(300);
  check('Export fragt erst nach (Datei noch nicht geschrieben)', !existsSync(exportCsv) && (await settings.textContent('#passwords-export')) === 'Unverschlüsselt speichern?');
  await reveal(settings, 'passwords-export');
  await settings.click('#passwords-export');
  check('Zweiter Klick exportiert', await waitFor(() => existsSync(exportCsv)));
  const csv = readFileSync(exportCsv, 'utf8');
  check('CSV-Export im Chrome-Format mit korrektem Quoting', csv.startsWith('name,url,username,password,note') && csv.includes('https://moodle.example.org,ada,"Pa,ss""wort1"'), csv);
  await reveal(settings, 'lesezeichen');
  await sleep(400);
  await settings.screenshot({ path: join(outDir, 'import-einstellungen.png') });
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
