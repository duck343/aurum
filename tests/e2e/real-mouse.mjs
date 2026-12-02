import { _electron as electron } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-real-'));
const profile = join(work, 'p');
const folder = join(work, 'laden');
const chosen = join(work, 'gewaehlt');
mkdirSync(profile, { recursive: true });
mkdirSync(folder, { recursive: true });
mkdirSync(chosen, { recursive: true });
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ downloadDir: folder, downloadAsk: true }));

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

const NATIVE = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Native {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  public delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each each, IntPtr data);
  public static string Dialogs() {
    var found = new StringBuilder();
    EnumWindows((window, data) => {
      if (!IsWindowVisible(window)) return true;
      var kind = new StringBuilder(80);
      GetClassName(window, kind, 80);
      if (kind.ToString() != "#32770") return true;
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      var title = new StringBuilder(300);
      GetWindowText(window, title, 300);
      found.Append(window.ToInt64()).Append('|').Append(pid).Append('|').Append(title).Append((char)10);
      return true;
    }, IntPtr.Zero);
    return found.ToString();
  }
}
"@
[Native]::SetProcessDPIAware() | Out-Null
`;
function powershell(script) {
  const encoded = Buffer.from(NATIVE + script, 'utf16le').toString('base64');
  const done = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', windowsHide: true });
  return (done.stdout ?? '').trim();
}
function dragMouse(from, to) {
  const steps = [];
  for (let i = 1; i <= 12; i += 1) steps.push(`[Native]::SetCursorPos(${Math.round(from.x + ((to.x - from.x) * i) / 12)}, ${Math.round(from.y + ((to.y - from.y) * i) / 12)}) | Out-Null; Start-Sleep -Milliseconds 30`);
  powershell(`[Native]::SetCursorPos(${from.x}, ${from.y}) | Out-Null; Start-Sleep -Milliseconds 250
[Native]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 120
${steps.join('\n')}
Start-Sleep -Milliseconds 150; [Native]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)`);
}
function foreground() {
  const out = powershell(`$pid2 = 0; $w = [Native]::GetForegroundWindow(); [Native]::GetWindowThreadProcessId($w, [ref]$pid2) | Out-Null
$text = New-Object System.Text.StringBuilder 300; [Native]::GetWindowText($w, $text, 300) | Out-Null
$name = (Get-Process -Id $pid2 -ErrorAction SilentlyContinue).ProcessName
Write-Output ($name + '|' + $text.ToString())`);
  const [name, ...title] = out.split('|');
  return { name: (name ?? '').toLowerCase(), title: title.join('|') };
}
function saveDialog() {
  const lines = powershell('Write-Output ([Native]::Dialogs())').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const [handle, pid, ...title] = line.split('|');
    const name = powershell(`(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).ProcessName`).toLowerCase();
    if (name === 'electron') return { handle, title: title.join('|') };
  }
  return null;
}
function typeInto(dialog, keys) {
  const quoted = keys.replace(/'/g, "''");
  return powershell(`[Native]::SetForegroundWindow([IntPtr]${dialog.handle}) | Out-Null; Start-Sleep -Milliseconds 400
if ([Native]::GetForegroundWindow().ToInt64() -eq ${dialog.handle}) { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${quoted}'); Write-Output 'getippt' } else { Write-Output 'nicht vorn' }`);
}
const escapeKeys = (text) => text.replace(/[+^%~(){}[\]]/g, (c) => `{${c}}`);

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/laden/')) {
    return res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${decodeURIComponent(url.pathname.slice(7))}"` }).end('echter-inhalt');
  }
  const name = url.pathname === '/rechts' ? 'Rechts' : 'Links';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><body><h1>${name}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-no-extensions'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    win.setBounds({ x: 80, y: 60, width: 1280, height: 800 });
    win.show();
    win.setAlwaysOnTop(true);
    win.focus();
  });
  const panes = () => app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    return w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).map((t) => ({ title: t.summary().title, ...t.view.getBounds() })).sort((a, b) => a.x - b.x);
  });
  const toScreen = (x, y) => app.evaluate(({ BaseWindow, screen }, point) => {
    const bounds = BaseWindow.getAllWindows()[0].getContentBounds();
    const spot = screen.dipToScreenPoint({ x: Math.round(bounds.x + point.x), y: Math.round(bounds.y + point.y) });
    return { x: Math.round(spot.x), y: Math.round(spot.y) };
  }, { x, y });

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/links`);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Links'));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/rechts`);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Rechts'));
  await ui.evaluate(() => window.aurum.command('split'));
  const start = await waitFor(async () => { const list = await panes(); return list.length === 2 ? list : null; });
  check('Geteilte Ansicht steht', !!start, JSON.stringify(start));
  const grip = await waitFor(async () => {
    const rect = await ui.evaluate(() => { const node = document.getElementById('split-grip'); const r = node.getBoundingClientRect(); return node.hidden ? null : { x: r.left, top: r.top, width: r.width }; });
    return rect;
  });
  const front = foreground();
  check('Testfenster liegt vorn', front.name === 'electron', JSON.stringify(front));
  if (front.name === 'electron' && grip && start) {
    const from = await toScreen(grip.x + grip.width / 2, grip.top + 240);
    const to = await toScreen(grip.x + grip.width / 2 + 160, grip.top + 260);
    dragMouse(from, to);
    await sleep(500);
    const moved = await panes();
    check('Echte Maus zieht die Mitte nach rechts', Math.abs(moved[0].width - (start[0].width + 160)) <= 4 && Math.abs(moved[1].width - (start[1].width - 160)) <= 4, JSON.stringify({ start, moved }));
    check('Seiten bleiben lueckenlos', moved[0].x + moved[0].width + 6 === moved[1].x, JSON.stringify(moved));
    const rest = await ui.evaluate(() => ({ dragging: document.getElementById('split-grip').classList.contains('is-dragging'), scrim: document.getElementById('scrim').hidden }));
    check('Nach dem Loslassen ist der Griff wieder ruhig', rest.dragging === false && rest.scrim === true, JSON.stringify(rest));
    const back = await toScreen(grip.x + grip.width / 2 + 160, grip.top + 240);
    const far = await toScreen(40, grip.top + 240);
    dragMouse(back, far);
    await sleep(500);
    const narrow = await panes();
    check('Ganz nach links gezogen bleibt die linke Seite 240 breit', narrow[0].width === 240, JSON.stringify(narrow));
  }
  await ui.evaluate(() => window.aurum.command('unsplit'));
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setAlwaysOnTop(false));
  await sleep(300);

  const target = join(chosen, 'eigener-name.txt');
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/laden/vorschlag.txt`);
  const dialog = await waitFor(() => saveDialog(), 12000);
  check('Windows zeigt den echten Speichern-Dialog', !!dialog, JSON.stringify(foreground()));
  if (dialog) {
    await sleep(600);
    typeInto(dialog, `${escapeKeys(target)}{ENTER}`);
    check('Datei liegt am gewaehlten Ort mit eigenem Namen', await waitFor(() => existsSync(target) && readFileSync(target, 'utf8') === 'echter-inhalt', 8000), existsSync(target) ? readFileSync(target, 'utf8') : 'fehlt');
    check('Im Standardordner liegt nichts', !existsSync(join(folder, 'vorschlag.txt')));
    const listed = await waitFor(async () => {
      const items = await app.evaluate(() => globalThis.aurumDebug.hub.downloads.list().map((item) => ({ name: item.name, phase: item.phase })));
      return items.some((item) => item.phase === 'done') ? items : null;
    }, 6000);
    check('Download-Liste zeigt die Datei unter dem gewaehlten Namen', !!listed && listed.some((item) => item.name === 'eigener-name.txt'), JSON.stringify(listed));
  }

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}/laden/abbruch.txt`);
  const again = await waitFor(() => saveDialog(), 12000);
  check('Dialog erscheint auch beim zweiten Download', !!again, JSON.stringify(foreground()));
  if (again) {
    await sleep(600);
    typeInto(again, '{ESC}');
    await sleep(1500);
    check('Abbrechen speichert nichts', !existsSync(join(folder, 'abbruch.txt')) && !existsSync(join(chosen, 'abbruch.txt')));
    const after = await app.evaluate(() => globalThis.aurumDebug.hub.downloads.list().map((item) => ({ name: item.name, phase: item.phase })));
    check('Abgebrochener Download steht nicht als fertig in der Liste', !after.some((item) => item.name === 'abbruch.txt' && item.phase === 'done'), JSON.stringify(after));
  }
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
