import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-split-'));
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
    await sleep(60);
  }
  return null;
}

const server = http.createServer((req, res) => {
  const name = req.url.startsWith('/rechts') ? 'Rechts' : 'Links';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><body style="font:18px system-ui;padding:32px"><h1>${name}</h1>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const left = `http://127.0.0.1:${port}/links`;
const right = `http://localhost:${port}/rechts`;
const session = () => JSON.parse(readFileSync(join(profile, 'session.json'), 'utf8'));

const launch = async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));
  await sleep(500);
  return { app, ui };
};
const panes = (app) => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  return w.tabList().filter((t) => t.view && w.win.contentView.children.includes(t.view)).map((t) => ({ title: t.summary().title, ...t.view.getBounds() })).sort((a, b) => a.x - b.x);
});
const grip = (ui) => ui.evaluate(() => {
  const node = document.getElementById('split-grip');
  const rect = node.getBoundingClientRect();
  return { hidden: node.hidden, x: rect.left, width: rect.width, top: rect.top, height: rect.height, dragging: node.classList.contains('is-dragging') };
});
const drag = async (ui, toX) => {
  const at = await grip(ui);
  await ui.mouse.move(at.x + 3, at.top + 200);
  await ui.mouse.down();
  await ui.mouse.move(toX, at.top + 220, { steps: 6 });
  await ui.mouse.up();
  await sleep(300);
};
const shot = async (app, name) => {
  await sleep(400);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};

let { app, ui } = await launch();
try {
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), left);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Links'));
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), right);
  await waitFor(() => app.evaluate(() => globalThis.aurumDebug.hub.windows[0].currentTab().summary().title === 'Rechts'));
  check('Ohne geteilte Ansicht ist der Griff verborgen', (await grip(ui)).hidden);
  await ui.evaluate(() => window.aurum.command('split'));
  const start = await waitFor(async () => {
    const list = await panes(app);
    return list.length === 2 ? list : null;
  });
  check('Geteilte Ansicht startet halb und halb', start && Math.abs(start[0].width - start[1].width) <= 1, JSON.stringify(start));
  const first = await waitFor(async () => {
    const at = await grip(ui);
    return !at.hidden ? at : null;
  });
  check('Griff sitzt genau in der Luecke zwischen den Seiten', first && Math.abs(first.x - (start[0].x + start[0].width)) <= 1 && first.width === 6 && first.height > 600, JSON.stringify({ first, start }));

  await drag(ui, first.x + 3 + 200);
  const wider = await panes(app);
  check('Ziehen nach rechts verbreitert die linke Seite', Math.abs(wider[0].width - (start[0].width + 200)) <= 2 && Math.abs(wider[1].width - (start[1].width - 200)) <= 2, JSON.stringify(wider));
  check('Seiten bleiben luecken- und ueberlappungsfrei', wider[0].x + wider[0].width + 6 === wider[1].x && wider[0].x === start[0].x && wider[1].x + wider[1].width === start[1].x + start[1].width, JSON.stringify(wider));
  const moved = await grip(ui);
  check('Griff wandert mit und ist nach dem Loslassen wieder ruhig', Math.abs(moved.x - (wider[0].x + wider[0].width)) <= 1 && !moved.dragging && (await ui.evaluate(() => document.getElementById('scrim').hidden)), JSON.stringify(moved));
  await shot(app, 'geteilt-verschoben.png');

  await drag(ui, wider[0].x + 20);
  const narrow = await panes(app);
  check('Linke Seite wird nie schmaler als 240', narrow[0].width === 240, JSON.stringify(narrow));
  await drag(ui, 1270);
  const wide = await panes(app);
  check('Rechte Seite wird nie schmaler als 240', wide[1].width === 240, JSON.stringify(wide));

  await ui.dblclick('#split-grip');
  check('Doppelklick stellt halb und halb wieder her', await waitFor(async () => {
    const list = await panes(app);
    return Math.abs(list[0].width - list[1].width) <= 1;
  }), JSON.stringify(await panes(app)));
  await ui.focus('#split-grip');
  await ui.keyboard.press('ArrowRight');
  await ui.keyboard.press('ArrowRight');
  const keyed = await waitFor(async () => {
    const list = await panes(app);
    return list[0].width > start[0].width + 40 ? list : null;
  });
  check('Pfeiltasten verschieben in Schritten', keyed && Math.abs(keyed[0].width - (start[0].width + 48)) <= 2, JSON.stringify(keyed));

  await drag(ui, (await grip(ui)).x + 3 - 180);
  const final = await panes(app);
  await sleep(1900);
  const saved = session().windows[0];
  check('Sitzung merkt sich Paar und Aufteilung', saved.split && saved.split.tabs.length === 2 && saved.split.ratio > 0.3 && saved.split.ratio < 0.5, JSON.stringify(saved.split));
  await app.close();
  await sleep(600);

  ({ app, ui } = await launch());
  const restored = await waitFor(async () => {
    const list = await panes(app);
    return list.length === 2 && list[0].title && list[1].title ? list : null;
  }, 15000);
  check('Nach dem Neustart sind beide Seiten wieder nebeneinander', restored && restored.map((p) => p.title).sort().join() === 'Links,Rechts', JSON.stringify(restored));
  check('Aufteilung ist dieselbe wie vorher', restored && Math.abs(restored[0].width - final[0].width) <= 2 && Math.abs(restored[1].width - final[1].width) <= 2, JSON.stringify({ restored, final }));
  check('Griff ist nach dem Neustart da', !(await grip(ui)).hidden);

  await ui.evaluate(() => window.aurum.command('unsplit'));
  check('Aufheben zeigt wieder eine Seite, Griff verschwindet', await waitFor(async () => (await panes(app)).length === 1 && (await grip(ui)).hidden));
  await ui.evaluate(() => window.aurum.command('split'));
  check('Neu geteilt beginnt wieder halb und halb', await waitFor(async () => {
    const list = await panes(app);
    return list.length === 2 && Math.abs(list[0].width - list[1].width) <= 1;
  }), JSON.stringify(await panes(app)));
  await ui.evaluate(() => window.aurum.command('unsplit'));
  await sleep(1900);
  check('Ohne geteilte Ansicht steht nichts in der Sitzung', !session().windows[0].split, JSON.stringify(session().windows[0].split));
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
