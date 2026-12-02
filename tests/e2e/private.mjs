import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-privtest-'));
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 300) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(150);
  }
  return null;
}
const privateDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('aurum-private-') && !n.endsWith('-weg'));
const privatePids = () => {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Where-Object { $_.CommandLine -match '--aurum-private' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' });
  return out.split(/\r?\n/).filter(Boolean).map((line) => ({ pid: Number(line.split(' ')[0]), cmd: line }));
};
function filesContaining(dir, needle) {
  const hits = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p);
      else if (st.size < 20_000_000) {
        try { if (readFileSync(p).includes(needle)) hits.push(p); } catch {}
      }
    }
  };
  walk(dir);
  return hits;
}

const COOKIE = `geheim${randomUUID().slice(0, 8)}`;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': `spur=${COOKIE}; Max-Age=86400; Path=/` });
  res.end(`<!doctype html><title>Privat-Test</title><script>localStorage.setItem('spur','${COOKIE}')</script><p>x</p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}/`;

const before = new Set(privateDirs());
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'main')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
let direct = null;
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(500);
  await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    w.setSetting('dense', true);
    w.setSetting('theme', 'dark');
    w.setSetting('spelling', false);
  });
  await ui.click('#menu-toggle');
  check('Menue bietet privates Fenster', (await ui.textContent('#menu-private'))?.startsWith('Neues privates Fenster'));
  check('Strg+Umschalt+N steht beim privaten Tab', (await ui.textContent('#menu-private-tab'))?.includes('Strg+Umschalt+N'));
  await ui.click('#menu-private');
  const dir = await waitFor(() => privateDirs().find((n) => !before.has(n)), 8000);
  check('Menue startet privates Fenster mit Wegwerf-Profil', !!dir);
  const proc = await waitFor(() => privatePids().find((p) => dir && p.cmd.includes(dir)), 10000);
  check('Privates Fenster laeuft als eigener Prozess', !!proc);
  if (dir) {
    const settings = JSON.parse(readFileSync(join(tmpdir(), dir, 'settings.json'), 'utf8'));
    check('Privates Fenster uebernimmt Suchmaschine, ohne MCP und ohne Wiederherstellen', settings.engine && settings.mcp === false && settings.restore === false, JSON.stringify(settings));
    check('Privates Fenster uebernimmt kompakte Tableiste, Design und Rechtschreibung', settings.dense === true && settings.theme === 'dark' && settings.spelling === false, JSON.stringify(settings));
  }
  if (proc) {
    execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
    check('Nach dem Schliessen ist das Wegwerf-Profil geloescht', await waitFor(() => !existsSync(join(tmpdir(), dir)), 15000));
  }

  const privDir = join(tmpdir(), `aurum-private-${randomUUID()}`);
  mkdirSync(privDir);
  writeFileSync(join(privDir, 'settings.json'), JSON.stringify({ engine: 'duckduckgo', restore: false, mcp: false, dense: true }));
  direct = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${privDir}`, '--aurum-private', '--aurum-test-offscreen'], cwd: root, colorScheme: null });
  const pui = await waitFor(() => direct.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await pui.waitForSelector('#address');
  check('Abzeichen "Privat" sichtbar', await waitFor(async () => (await pui.isVisible('#private-badge')) && (await pui.textContent('#private-badge')) === 'Privat'));
  const privateSide = await waitFor(() => pui.evaluate(() => (document.body.classList.contains('is-dense') ? Math.round(document.querySelector('.tabs .tab').getBoundingClientRect().height) : 0)));
  check('Privates Fenster zeigt die kompakte Tableiste', privateSide === 30, String(privateSide));
  await pui.click('#address');
  await pui.fill('#address', site);
  await pui.press('#address', 'Enter');
  const page = await waitFor(() => direct.windows().find((p) => p.url() === site));
  await page.waitForLoadState('load');
  check('Fenstertitel nennt privat', await waitFor(() => direct.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getTitle().endsWith('Aurum privat'))));
  check('Seite bekommt ihr Cookie (Sitzung funktioniert)', (await page.evaluate(() => document.cookie)).includes(COOKIE));
  check('Seitensitzung liegt nur im Arbeitsspeicher', await direct.evaluate(({ webContents }, url) => !webContents.getAllWebContents().find((w) => w.getURL() === url).session.isPersistent(), site));
  await sleep(2500);
  await pui.screenshot({ path: join(outDir, 'privat.png') }).catch(() => {});
  const hits = filesContaining(privDir, COOKIE);
  check('Kein Cookie und kein localStorage auf der Platte', hits.length === 0, hits.join(', '));
  await pui.click('#address');
  await pui.fill('#address', '127.0.0.1');
  await sleep(600);
  check('Kein Verlauf in den Vorschlaegen', !((await pui.textContent('#suggest').catch(() => '')) ?? '').includes('Privat-Test'));
  const exited = new Promise((resolve) => direct.process().once('exit', resolve));
  await direct.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].close()).catch(() => {});
  await Promise.race([exited, sleep(8000)]);
  direct = null;
  check('Beendetes privates Fenster loescht sein Profil selbst', await waitFor(() => !existsSync(privDir), 15000));
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await direct?.close().catch(() => {});
  await app.close().catch(() => {});
  for (const p of privatePids()) { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F']); } catch {} }
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
