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
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-einzel-'));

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

const PAGES = {
  '/mail': '<title>Newsletter</title><h1>Newsletter</h1><p>Bleib auf dem Laufenden.</p><input type="email" id="mail" placeholder="E-Mail-Adresse"> <button>Anmelden</button>',
  '/konto': '<title>Konto anlegen</title><form><input type="email" id="mail" name="email"><input type="password" id="pw" name="pw"><button>Los</button></form>',
  '/telefon': '<title>Rueckruf</title><label for="phone">Telefon</label> <input type="tel" id="phone" name="phone">',
  '/code': '<title>Code</title><label for="code">Code aus der SMS</label> <input type="tel" id="code" name="code" autocomplete="one-time-code"><input type="tel" id="pin" name="pin" placeholder="PIN">',
  '/projekt': '<title>Projekt</title><input type="text" id="pname" name="projectname" placeholder="Name des Projekts"> <input type="text" id="ort" name="ort" placeholder="Ort">',
  '/strasse': '<title>Lieferung</title><input type="text" id="st" autocomplete="street-address">',
};
const server = createServer((req, res) => {
  const body = PAGES[new URL(req.url, 'http://x').pathname] ?? '<title>Leer</title>';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(`<!doctype html><body style="font:16px system-ui;padding:40px">${body}</body>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const shot = async (name) => {
  await sleep(450);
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
let opened = 0;
const open = async (path) => {
  const url = `${base}${path}?n=${++opened}`;
  await app.evaluate((_e, target) => globalThis.aurumDebug.hub.windows[0].open(target), url);
  const page = await waitFor(() => app.windows().find((p) => p.url() === url), 10000);
  await page.waitForLoadState('domcontentloaded');
  await sleep(250);
  return page;
};
const menus = (page) => page.evaluate(() => document.querySelectorAll('html > div[popover]').length);
const offered = async (page, selector, wait = 2500) => {
  await page.click(selector);
  return !!(await waitFor(async () => (await menus(page)) >= 1, wait));
};
const value = (page, id) => page.evaluate((key) => document.getElementById(key).value, id);

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 800));

  let page = await open('/mail');
  check('Ohne gespeicherte Adresse erscheint nichts', !(await offered(page, '#mail', 1200)));
  const saved = await app.evaluate(() => {
    const hub = globalThis.aurumDebug.hub;
    const a = hub.autofill.saveAddress({ name: 'Erika Mustermann', street: 'Musterstraße 12', postal: '1010', city: 'Wien', country: 'Österreich', email: 'erika@example.com', phone: '+43 1 2345678' });
    const b = hub.autofill.saveAddress({ name: 'Erika Mustermann', street: 'Nebenweg 5', postal: '8010', city: 'Graz', email: 'ERIKA@example.com' });
    const c = hub.autofill.saveAddress({ name: 'Buero', street: 'Ring 1', postal: '1010', city: 'Wien' });
    return a && b && c;
  });
  check('Drei Adressen gespeichert (zwei mit derselben E-Mail, eine ohne)', saved === true);

  page = await open('/mail');
  check('Einzelnes E-Mail-Feld bekommt einen Vorschlag', await offered(page, '#mail'));
  await shot('autofill-email-einzeln.png');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('Auswahl traegt die E-Mail ein', await waitFor(async () => (await value(page, 'mail')).toLowerCase() === 'erika@example.com', 3000), await value(page, 'mail'));
  check('Menue ist danach zu', (await menus(page)) === 0);

  page = await open('/mail');
  await offered(page, '#mail');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 5000);
  check('Dieselbe E-Mail steht nur einmal im Menue; der zweite Eintrag ist "Adressen verwalten"', !!settings && settings.url().endsWith('#autofill') && (await value(page, 'mail')) === '', settings?.url());
  await app.evaluate(() => {
    const shell = globalThis.aurumDebug.hub.windows[0];
    const tab = shell.tabList().find((entry) => entry.isSettings);
    if (tab) shell.closeTabFromHost(tab);
  });

  page = await open('/konto');
  check('Feld E-Mail in einem Anmeldeformular bekommt einen Vorschlag, solange kein Zugang gespeichert ist', await offered(page, '#mail'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('Nur die E-Mail wird eingetragen, das Passwortfeld bleibt leer', (await waitFor(async () => (await value(page, 'mail')).toLowerCase() === 'erika@example.com', 3000)) && (await value(page, 'pw')) === '');

  page = await open('/telefon');
  check('Einzelnes Telefonfeld bekommt einen Vorschlag', await offered(page, '#phone'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('Auswahl traegt die Telefonnummer ein', await waitFor(async () => (await value(page, 'phone')) === '+43 1 2345678', 3000), await value(page, 'phone'));

  page = await open('/strasse');
  check('Einzelnes Feld mit eindeutiger Kennzeichnung bekommt Adressen', await offered(page, '#st'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('Auswahl traegt die Strasse ein', await waitFor(async () => /Musterstraße 12|Nebenweg 5|Ring 1/.test(await value(page, 'st')), 3000), await value(page, 'st'));

  page = await open('/code');
  check('Code-Felder bekommen keinen Vorschlag', !(await offered(page, '#code', 1200)) && !(await offered(page, '#pin', 1200)));
  page = await open('/projekt');
  check('Felder, die nur aehnlich heissen, bekommen keinen Vorschlag', !(await offered(page, '#pname', 1200)) && !(await offered(page, '#ort', 1200)));

  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.vault.importLogins([{ url, username: 'ada@example.com', password: 'Test-Pass-1!' }]), `${base}/konto`);
  page = await open('/konto');
  await sleep(1200);
  await page.evaluate(() => { document.getElementById('mail').value = ''; document.getElementById('pw').value = ''; document.activeElement?.blur(); });
  await page.click('#mail');
  await sleep(1500);
  check('Mit gespeichertem Zugang erscheint nur die Zugangsauswahl, kein zweites Menue', (await menus(page)) === 1, String(await menus(page)));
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
