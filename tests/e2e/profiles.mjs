import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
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
const work = mkdtempSync(join(tmpdir(), 'aurum-profiles-'));
const profile = join(work, 'p');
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
    await sleep(80);
  }
  return null;
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Nur im Profil</title><body><h1>Nur im Profil</h1>');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/nur-im-profil`;
const feed = `--aurum-update-feed=http://127.0.0.1:${server.address().port}/latest.json`;

const saved = () => JSON.parse(readFileSync(join(profile, 'profiles.json'), 'utf8'));
const processes = (id) => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -match '--aurum-profile=${id}' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((line) => Number(line.trim())).filter(Boolean);
};
const mainProcesses = () => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*--user-data-dir=${profile}*' -and $_.CommandLine -notmatch '--aurum-profile=' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' });
  return out.split(/\r?\n/).map((line) => Number(line.trim())).filter(Boolean);
};
const kill = (pid) => {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } catch {}
};
const launch = async (extra) => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, ...extra, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow, nativeTheme }) => {
    nativeTheme.themeSource = 'dark';
    BaseWindow.getAllWindows()[0].setContentSize(1280, 800);
  });
  await sleep(500);
  return { app, ui };
};
const openSettings = async (app) => {
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].command('profiles'));
  const page = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await page.waitForSelector('#profile-new', { state: 'attached' });
  return page;
};
const rows = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#profile .profile')).map((row) => ({
  id: row.dataset.id,
  name: row.querySelector('.profile-name').value,
  placeholder: row.querySelector('.profile-name').placeholder,
  color: row.querySelector('.profile-color').dataset.color,
  current: !!row.querySelector('.profile-here'),
  open: !!row.querySelector('[data-action="open"]'),
  remove: !!row.querySelector('[data-action="remove"]'),
})));
const badge = (ui) => ui.evaluate(() => {
  const node = document.getElementById('profile-badge');
  return { hidden: node.hidden, text: node.textContent, color: node.dataset.color ?? null };
});
const shell = (app) => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  const hub = globalThis.aurumDebug.hub;
  return { current: hub.profiles.currentId, root: hub.profiles.root, list: hub.profiles.list(), title: w.win.getTitle(), update: w.state().update.phase };
});
const history = (app) => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].options.data.list('history', '').then((items) => items.map((item) => item.url)));
const shot = async (app, name) => {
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

let main = null;
let second = null;
let id = '';
try {
  main = await launch([`--user-data-dir=${profile}`, feed]);
  await main.app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    w.setSetting('theme', 'dark');
    w.setSetting('dense', true);
  });
  const start = await shell(main.app);
  check('Ohne weitere Profile laeuft das Standardprofil', start.current === 'main' && start.list.length === 1 && start.list[0].main && start.list[0].current, JSON.stringify(start));
  check('Ohne weitere Profile gibt es keine Kennzeichnung', (await badge(main.ui)).hidden && (start.title === 'Aurum' || /- Aurum$/.test(start.title)), JSON.stringify(start.title));
  check('Menue hat den Eintrag Profile', (await main.ui.textContent('#menu-profiles'))?.trim() === 'Profile');

  let settings = await openSettings(main.app);
  check('Menuebefehl oeffnet den Abschnitt Profile', await waitFor(() => settings.evaluate(() => location.hash === '#profile')));
  const first = await rows(settings);
  check('Liste zeigt nur das Standardprofil als dieses Fenster', first.length === 1 && first[0].id === 'main' && first[0].current && !first[0].open && !first[0].remove && first[0].placeholder === 'Standard', JSON.stringify(first));

  await reveal(settings, 'profile-new');
  await settings.fill('#profile-new', '  Arbeit  ');
  await reveal(settings, 'profile-add');
  await settings.click('#profile-add');
  const made = await waitFor(async () => {
    const list = await rows(settings);
    return list.length === 2 ? list : null;
  });
  id = made?.[1]?.id ?? '';
  check('Anlegen fuegt das Profil hinzu', made && made[1].name === 'Arbeit' && /^[a-z0-9]{10}$/.test(id) && made[1].open && made[1].remove && !made[1].current, JSON.stringify(made));
  check('Profil steht in der Profildatei', saved().profiles.length === 1 && saved().profiles[0].id === id && saved().profiles[0].name === 'Arbeit', JSON.stringify(saved()));
  const seed = JSON.parse(readFileSync(join(profile, 'Profiles', id, 'settings.json'), 'utf8'));
  check('Neues Profil uebernimmt Aussehen und bekommt kein MCP', seed.theme === 'dark' && seed.dense === true && seed.mcp === false, JSON.stringify(seed));
  check('Farbe unterscheidet sich vom Standardprofil', made && made[0].color !== made[1].color, JSON.stringify(made));
  const marked = await waitFor(async () => {
    const now = await badge(main.ui);
    return !now.hidden ? now : null;
  });
  check('Mit zwei Profilen zeigt das Fenster sein Profil an', marked && marked.text === 'Standard' && marked.color === made[0].color, JSON.stringify(marked));

  await reveal(settings, 'profile-new');
  await settings.fill('#profile-new', 'arbeit');
  await reveal(settings, 'profile-add');
  await settings.click('#profile-add');
  check('Gleicher Name wird abgelehnt', await waitFor(async () => (await settings.textContent('#profile .form-error')) === 'Der Name fehlt oder ist schon vergeben.') && (await rows(settings)).length === 2);
  await reveal(settings, 'profile-new');
  await settings.fill('#profile-new', '');

  await settings.click(`.profile[data-id="${id}"] .profile-name`);
  await settings.keyboard.press('Control+a');
  await settings.keyboard.type('Büro');
  await settings.keyboard.press('Enter');
  check('Umbenennen wird gespeichert', await waitFor(() => saved().profiles[0].name === 'Büro'), JSON.stringify(saved()));
  await settings.click(`.profile[data-id="${id}"] .profile-color`);
  check('Klick auf den Punkt wechselt die Farbe', await waitFor(() => saved().profiles[0].color !== made[1].color), JSON.stringify(saved()));
  const palette = await main.app.evaluate(() => globalThis.aurumDebug.hub.windows[0].state().profiles.map((item) => item.name));
  check('Fensterzustand kennt beide Profile fuer die Befehlsleiste', palette.length === 2 && palette[1] === 'Büro', JSON.stringify(palette));
  await reveal(settings, 'profile');
  await shot(main.app, 'profile.png');

  await settings.click(`.profile[data-id="${id}"] [data-action="open"]`);
  const spawned = await waitFor(() => {
    const list = processes(id);
    return list.length ? list : null;
  }, 15000);
  check('Oeffnen startet einen eigenen Prozess fuer das Profil', !!spawned, JSON.stringify(spawned));
  check('Der Prozess legt seine Daten im Profilordner an', await waitFor(() => existsSync(join(profile, 'Profiles', id, 'aurum.db')), 15000));
  await sleep(1500);
  for (const pid of spawned ?? []) kill(pid);
  await waitFor(() => processes(id).length === 0, 10000);
  await sleep(800);

  second = await launch([`--user-data-dir=${join(profile, 'Profiles', id)}`, `--aurum-profile=${id}`, feed]);
  const inside = await shell(second.app);
  check('Profilfenster kennt sein Profil und den gemeinsamen Ordner', inside.current === id && inside.root.toLowerCase() === profile.toLowerCase() && inside.list.length === 2, JSON.stringify(inside));
  const own = await badge(second.ui);
  check('Profilfenster zeigt seinen Namen und seine Farbe', !own.hidden && own.text === 'Büro' && own.color === saved().profiles[0].color, JSON.stringify(own));
  check('Fenstertitel nennt das Profil', /Aurum \(Büro\)$/.test(inside.title), inside.title);
  check('Profil startet ohne Begruessung und mit uebernommenem Aussehen', await second.app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    return !hub.showWelcome && hub.theme === 'dark' && hub.dense === true && hub.mcpStatus === 'off';
  }));
  check('Update-Pruefung laeuft nur im Standardprofil', inside.update === 'off' && start.update !== 'off', JSON.stringify({ profil: inside.update, standard: start.update }));

  await second.app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), site);
  await waitFor(() => second.app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Nur im Profil'));
  check('Verlauf landet im Profil', await waitFor(async () => (await history(second.app)).includes(site)), JSON.stringify(await history(second.app)));
  check('Verlauf des Standardprofils bleibt davon unberuehrt', !(await history(main.app)).includes(site), JSON.stringify(await history(main.app)));

  const theirs = await openSettings(second.app);
  const seen = await rows(theirs);
  check('Im Profil ist die eigene Zeile markiert, das Standardprofil laesst sich oeffnen', seen.length === 2 && seen[1].current && !seen[1].remove && seen[0].open && !seen[0].remove, JSON.stringify(seen));

  await settings.click(`.profile[data-id="${id}"] [data-action="remove"]`);
  check('Loeschen fragt erst nach', (await settings.textContent(`.profile[data-id="${id}"] [data-action="remove"]`)) === 'Wirklich löschen?' && saved().profiles.length === 1);
  await settings.click(`.profile[data-id="${id}"] [data-action="remove"]`);
  check('Geoeffnetes Profil wird nicht geloescht', await waitFor(async () => (await settings.textContent('#profile .form-error')) === 'Das Profil ist noch geöffnet. Schließe zuerst seine Fenster.') && saved().profiles.length === 1 && existsSync(join(profile, 'Profiles', id, 'aurum.db')));
  check('Das Profilfenster laeuft danach weiter', await second.app.evaluate(() => globalThis.aurumDebug.hub.windows.length === 1));

  await settings.click(`.profile[data-id="${id}"] [data-action="open"]`);
  await sleep(4000);
  const running = processes(id);
  check('Nochmal oeffnen startet kein zweites Mal dasselbe Profil', running.length === 1, JSON.stringify(running));

  await main.app.evaluate(({ app }) => {
    globalThis.calledBack = 0;
    app.on('second-instance', () => { globalThis.calledBack += 1; });
  });
  await theirs.click('.profile[data-id="main"] [data-action="open"]');
  check('Aus dem Profil heraus meldet sich das laufende Standardprofil', await waitFor(() => main.app.evaluate(() => globalThis.calledBack === 1), 15000));
  await sleep(2500);
  await waitFor(() => mainProcesses().length === 1, 10000);
  const mains = mainProcesses();
  check('Dabei entsteht kein zweites Standardprofil', mains.length === 1, JSON.stringify(mains));

  await main.app.close();
  main = null;
  await waitFor(() => mainProcesses().length === 0, 10000);
  await sleep(800);
  await theirs.click('.profile[data-id="main"] [data-action="open"]');
  const started = await waitFor(() => {
    const list = mainProcesses();
    return list.length ? list : null;
  }, 15000);
  check('Ist das Standardprofil zu, startet das Profil es neu', !!started, JSON.stringify(started));
  await sleep(2500);
  for (const pid of started ?? []) kill(pid);
  await waitFor(() => mainProcesses().length === 0, 10000);
  await sleep(800);
  main = await launch([`--user-data-dir=${profile}`, feed]);
  settings = await openSettings(main.app);
  check('Standardprofil hat danach weiter beide Profile', (await rows(settings)).length === 2, JSON.stringify(await rows(settings)));

  await second.app.close();
  second = null;
  await sleep(1500);
  await settings.click(`.profile[data-id="${id}"] [data-action="remove"]`);
  await settings.click(`.profile[data-id="${id}"] [data-action="remove"]`);
  check('Geschlossenes Profil wird samt Ordner geloescht', await waitFor(() => saved().profiles.length === 0 && !existsSync(join(profile, 'Profiles', id)), 10000), JSON.stringify(saved()));
  check('Liste und Kennzeichnung sind wieder wie am Anfang', await waitFor(async () => (await rows(settings)).length === 1 && (await badge(main.ui)).hidden));

  await main.app.close();
  main = await launch([`--user-data-dir=${profile}`, '--aurum-profile=abcdefghij']);
  const odd = await shell(main.app);
  check('Unbekannte Profilangabe ohne passenden Ordner bleibt im Standardprofil', odd.current === 'main' && odd.root.toLowerCase() === profile.toLowerCase(), JSON.stringify(odd));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  if (second) await second.app.close().catch(() => {});
  if (main) await main.app.close().catch(() => {});
  if (id) for (const pid of processes(id)) kill(pid);
  server.close();
  await sleep(500);
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
