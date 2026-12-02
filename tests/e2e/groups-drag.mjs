import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-gdrag-'));
mkdirSync(outDir, { recursive: true });
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push(!!ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000) {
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
const server = createServer((req, res) => {
  const name = req.url.slice(1);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${name}</title><p>${name}</p>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
const layout = () => app.evaluate(() => {
  const w = globalThis.aurumDebug.hub.windows[0];
  return { tabs: w.tabList().map((t) => ({ id: t.id, title: t.pageTitle, group: t.group })), groups: w.groups.map((g) => ({ ...g })), active: w.currentTab().id };
});
const names = (l) => l.tabs.map((t) => `${t.title || 'start'}${t.group ? '*' : ''}`).join(' ');
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  for (const [index, name] of ['a', 'b', 'c', 'd', 'e'].entries()) {
    if (index > 0) {
      await ui.click('#new-tab');
      await sleep(250);
    }
    await ui.click('#address');
    await ui.fill('#address', `${base}/${name}`);
    await ui.press('#address', 'Enter');
    await waitFor(async () => (await layout()).tabs.some((t) => t.title === name));
  }
  const group = await app.evaluate(() => {
    const w = globalThis.aurumDebug.hub.windows[0];
    const tabs = w.tabList();
    const id = w.newGroup(tabs[1], true);
    w.joinGroup(tabs[2], id);
    return id;
  });
  await waitFor(async () => (await ui.$$('#tabs .group')).length === 1);
  check('Ausgangslage a [b c] d e', names(await layout()) === 'a b* c* d e', names(await layout()));

  const tabEl = async (title) => {
    const l = await layout();
    const id = l.tabs.find((t) => t.title === title).id;
    return ui.$(`#tabs .tab[data-tab="${id}"]`);
  };
  const center = async (handle, fy = 0.5) => {
    const box = await handle.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height * fy };
  };
  const drag = async (from, to) => {
    await ui.mouse.move(from.x, from.y);
    await ui.mouse.down();
    await ui.mouse.move(from.x + 3, from.y + 3, { steps: 2 });
    await ui.mouse.move(to.x, to.y, { steps: 12 });
    await sleep(60);
    await ui.mouse.up();
    await sleep(250);
  };

  await drag(await center(await tabEl('e')), await center(await ui.$('#tabs .group'), 0.75));
  let l = await layout();
  check('e auf den Gruppenkopf gezogen landet als erster Tab in der Gruppe', names(l) === 'a e* b* c* d', names(l));

  await drag(await center(await tabEl('a')), await center(await tabEl('b'), 0.8));
  l = await layout();
  check('a zwischen zwei Gruppen-Tabs gezogen wird aufgenommen', names(l) === 'e* b* a* c* d', names(l));

  const empty = await ui.$('#tabs');
  const listBox = await empty.boundingBox();
  await drag(await center(await tabEl('c')), { x: listBox.x + 60, y: listBox.y + listBox.height - 30 });
  l = await layout();
  check('c aus der Gruppe ins Leere gezogen wird geloest und ans Ende gesetzt', names(l) === 'e* b* a* d c', names(l));

  await drag(await center(await tabEl('b')), await center(await tabEl('d'), 0.25));
  l = await layout();
  check('b vor einen Tab ausserhalb gezogen verlaesst die Gruppe', names(l) === 'e* a* b d c', names(l));

  await drag(await center(await tabEl('c')), await center(await tabEl('b'), 0.25));
  l = await layout();
  check('Umsortieren ohne Gruppe: c vor b', names(l) === 'e* a* c b d', names(l));

  await drag(await center(await tabEl('d')), await center(await ui.$('#tabs .group'), 0.1));
  l = await layout();
  check('d an den oberen Rand des Gruppenkopfs gezogen steht vor der Gruppe, ohne Gruppe', names(l) === 'd e* a* c b', names(l));

  const before = await layout();
  const clickedTab = before.active;
  const press = await center(await tabEl('c'));
  await ui.mouse.click(press.x, press.y);
  check('Normaler Klick aktiviert weiterhin den Tab', await waitFor(async () => (await layout()).active === before.tabs.find((t) => t.title === 'c').id));
  void clickedTab;

  await ui.hover('#tabs .group');
  await ui.click('#tabs .group .group-add');
  l = await waitFor(async () => {
    const next = await layout();
    return next.tabs.length === 6 ? next : null;
  });
  const added = l?.tabs.find((t) => !['a', 'b', 'c', 'd', 'e'].includes(t.title));
  check('Plus am Gruppenkopf oeffnet einen leeren Tab in genau dieser Gruppe', added && added.group === group && l.active === added.id, l && names(l));
  check('Neuer Gruppen-Tab steht am Ende der Gruppe', l && names(l) === 'd e* a* start* c b', l && names(l));

  await app.evaluate((_e, id) => globalThis.aurumDebug.hub.windows[0].groupAction('new', id, null), group);
  l = await waitFor(async () => {
    const next = await layout();
    return next.tabs.length >= 6 ? next : null;
  });
  check('Menuepunkt "Neuer Tab in der Gruppe" nutzt denselben Weg', l && l.tabs.find((t) => t.id === l.active)?.group === group, l && names(l));

  const png = await app.evaluate(async ({ BaseWindow }) => (await BaseWindow.getAllWindows()[0].contentView.children[0].webContents.capturePage({ x: 0, y: 0, width: 260, height: 420 })).toPNG().toString('base64'));
  writeFileSync(join(outDir, 'groups-drag.png'), Buffer.from(png, 'base64'));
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
