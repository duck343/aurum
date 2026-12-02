import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out', 'ux');
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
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

const ARTICLE = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Die Ente im Winter</title><body><nav>Menue Start Kontakt</nav><article><h1>Die Ente im Winter</h1>${'<p>Enten frieren im Winter kaum, weil ihr Gefieder Luft einschliesst und die Fuesse ueber ein Waermetauscher-Netz nur wenig Waerme abgeben. Das macht sie zu erstaunlich robusten Voegeln, die selbst bei Frost auf dem Eis stehen koennen.</p>'.repeat(12)}</article><footer>Impressum</footer></body></html>`;
const server = createServer((req, res) => {
  if (req.url.startsWith('/artikel')) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(ARTICLE);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="de"><meta charset="utf-8"><title>Seite ${req.url}</title><body style="font:16px system-ui;padding:40px"><h1>Seite ${req.url}</h1><p>Testinhalt</p></body></html>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const work = mkdtempSync(join(tmpdir(), 'aurum-ux-'));
const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', ...(process.env.UX_ARGS ? process.env.UX_ARGS.split(' ') : [])], cwd: root, colorScheme: null });
const shot = async (name) => {
  await sleep(350);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
  console.log(data ? `Bild ${name}` : `kein Bild ${name}`);
};
const size = (w, h) => app.evaluate(({ BaseWindow }, [w, h]) => BaseWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
const theme = (t) => app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t; }, t);
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (url) => {
    await ui.click('#address');
    await ui.fill('#address', url);
    await ui.press('#address', 'Enter');
    await waitFor(() => app.windows().find((p) => p.url() === url));
  };
  const escape = async () => { await ui.keyboard.press('Escape'); await sleep(150); };
  for (const t of ['dark', 'light']) {
    await theme(t);
    await size(1280, 800);
    await sleep(800);
    await shot(`${t}-start.png`);
  }
  await theme('dark');
  for (let i = 1; i <= 4; i++) {
    if (i > 1) await ui.evaluate(() => window.aurum.newTab());
    await sleep(200);
    await go(`${base}/seite${i}`);
  }
  await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tabs = w.tabList();
    const id = w.newGroup(tabs[1], true);
    w.groupAction('rename', id, 'Schule');
    w.joinGroup(tabs[2], id);
  });
  await sleep(300);
  for (const t of ['dark', 'light']) {
    await theme(t);
    await shot(`${t}-tabs-gruppen.png`);
  }
  await theme('dark');
  await ui.click('#address');
  await ui.fill('#address', 'seite');
  await sleep(600);
  await shot('dark-vorschlaege.png');
  await ui.fill('#address', '12*7+3');
  await sleep(500);
  await shot('dark-vorschlag-rechnen.png');
  await escape();
  await escape();
  await ui.click('#menu-toggle');
  await shot('dark-menue.png');
  await escape();
  await ui.evaluate(() => window.aurum.command('palette'));
  await sleep(300);
  await shot('dark-befehlsleiste.png');
  await ui.keyboard.type('12*7');
  await shot('dark-befehlsleiste-rechnen.png');
  await escape();
  await ui.click('#menu-toggle');
  await ui.click('#open-downloads');
  await shot('dark-downloads.png');
  await escape();
  await go(`${base}/artikel`);
  await sleep(800);
  await shot('dark-artikel-adressleiste.png');
  await ui.click('#reader').catch(() => {});
  await sleep(1200);
  await shot('dark-lesemodus.png');
  await ui.click('#reader').catch(() => {});
  await sleep(600);
  if (await ui.isVisible('#shields')) {
    await ui.click('#shields');
    await shot('dark-schild.png');
    await escape();
  }
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  await sleep(800);
  for (const t of ['dark', 'light']) {
    await theme(t);
    await shot(`${t}-einstellungen.png`);
  }
  await theme('dark');
  await go(`${base}/seite1`);
  await sleep(1200);
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].command('split'));
  await sleep(900);
  await shot('dark-geteilt.png');
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].command('unsplit'));
  await app.evaluate(() => { const wc = globalThis.aurumDebug.hub.windows[0].currentTab().contents; for (const [type, keyCode] of [['keyDown', 'Control'], ['keyDown', 'Tab'], ['keyUp', 'Tab'], ['keyDown', 'Tab']]) wc.sendInputEvent({ type, keyCode, modifiers: ['control'] }); });
  await sleep(500);
  await shot('dark-umschalter.png');
  await app.evaluate(() => { const wc = globalThis.aurumDebug.hub.windows[0].currentTab().contents; wc.sendInputEvent({ type: 'keyUp', keyCode: 'Control', modifiers: [] }); });
  await sleep(300);
  await ui.evaluate(() => window.aurum.command('palette'));
  await sleep(200);
  await ui.keyboard.type('10 km in mi');
  await shot('dark-befehlsleiste-einheiten.png');
  await escape();
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openPanel('history'));
  await sleep(700);
  await shot('dark-verlauf-rechts.png');
  await theme('light');
  await shot('light-verlauf-rechts.png');
  await theme('dark');
  await escape();
  await ui.evaluate(() => window.aurum.newTab());
  await sleep(900);
  const start = app.windows().filter((p) => p.url().startsWith('app://aurum/pages/start.html')).at(-1);
  if (start) {
    await start.fill('#start-input', 'seite');
    await sleep(500);
    await shot('dark-start-vorschlaege.png');
    await start.fill('#start-input', '');
  }
  await size(640, 720);
  await sleep(600);
  await shot('dark-schmal.png');
  await ui.evaluate(() => window.aurum.setCollapsed(true));
  await sleep(400);
  await shot('dark-schmal-eingeklappt.png');
  await ui.evaluate(() => window.aurum.setCollapsed(false));
  await size(1800, 1000);
  await sleep(600);
  await shot('dark-breit.png');
} catch (err) {
  console.log('Abbruch', err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
