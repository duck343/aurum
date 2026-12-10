import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'aurum-autofill-'));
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

const TEST_CARD = '4242424242424242';
const style = '<style>body{font:16px system-ui;padding:32px;max-width:520px}label{display:block;margin:10px 0}input,select{display:block;width:100%;height:34px;font:inherit}</style>';
const pages = {
  '/adresse': `<title>Adresse</title>${style}<form><label>First <input id="first" autocomplete="given-name"></label><label>Last <input id="last" autocomplete="family-name"></label><label>Street <input id="street" autocomplete="shipping street-address"></label><label>Zip <input id="zip" autocomplete="postal-code"></label><label>City <input id="city" autocomplete="address-level2"></label><label>Country <select id="country" autocomplete="country"><option value="">Bitte waehlen</option><option value="DE">Germany</option><option value="AT">Austria</option><option value="CH">Switzerland</option></select></label><label>Mail <input id="mail" type="email" autocomplete="email"></label><label>Phone <input id="phone" type="tel" autocomplete="tel"></label><label>Note <input id="note" value="bleibt"></label></form>`,
  '/heuristik': `<title>Heuristik</title>${style}<form><label>Vollständiger Name <input id="n" name="kunde_name"></label><label>Straße und Hausnummer <input id="s" name="strasse"></label><label>PLZ <input id="p" name="plz"></label><label>Ort <input id="o" name="ort"></label><label>Firma <input id="f" name="firma"></label><label>Gutscheincode <input id="g" name="gutschein"></label></form>`,
  '/karte': `<title>Karte</title>${style}<form><label>Karteninhaber <input id="holder" autocomplete="cc-name"></label><label>Kartennummer <input id="number" type="tel" autocomplete="cc-number"></label><label>Monat <select id="month" autocomplete="cc-exp-month"><option value="">MM</option>${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${String(i + 1).padStart(2, '0')}</option>`).join('')}</select></label><label>Jahr <select id="year" autocomplete="cc-exp-year"><option value="">JJJJ</option>${Array.from({ length: 12 }, (_, i) => `<option>${2026 + i}</option>`).join('')}</select></label><label>Prüfziffer <input id="csc" autocomplete="cc-csc"></label></form>`,
  '/karte2': `<title>Karte 2</title>${style}<form><label>Card number <input id="number" name="cardnumber" inputmode="numeric"></label><label>Expiry date <input id="exp" name="exp-date" placeholder="MM / YY" maxlength="5"></label><label>CVC <input id="csc" name="cvc"></label></form>`,
  '/login': `<title>Login</title>${style}<form><label>E-Mail <input id="mail" type="email" autocomplete="email"></label><label>Passwort <input id="pw" type="password"></label></form>`,
  '/newsletter': `<title>Newsletter</title>${style}<form><label>E-Mail <input id="mail" type="email" name="email"></label></form>`,
};
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/rahmen') {
    return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Rahmen</title><iframe id="f" src="http://localhost:${server.address().port}/karte" style="width:560px;height:520px;border:0"></iframe>`);
  }
  const body = pages[path];
  if (!body) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="de"><meta charset="utf-8">${body}`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-no-extensions'], cwd: root, colorScheme: null });
const mainErrors = [];
app.process().stderr?.on('data', (chunk) => {
  const text = String(chunk);
  if (/TypeError|ReferenceError|Unhandled|Uncaught/.test(text)) mainErrors.push(text.slice(0, 300));
});
const open = async (path) => {
  await app.evaluate((_e, url) => globalThis.aurumDebug.hub.windows[0].open(url), `${base}${path}`);
  const page = await waitFor(() => app.windows().find((p) => p.url() === `${base}${path}`), 10000);
  await page.waitForLoadState('domcontentloaded');
  await sleep(250);
  return page;
};
const menus = (target) => target.evaluate(() => document.querySelectorAll('html > div[popover]').length);
const offered = async (page, selector, wait = 3000) => {
  await page.click(selector);
  return !!(await waitFor(async () => (await menus(page)) === 1, wait));
};
const pick = async (page, selector) => {
  if (!(await offered(page, selector))) return false;
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  return true;
};
const values = (page, ids) => page.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id).value])), ids);
const shot = async (name) => {
  await sleep(450);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1800 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, name), Buffer.from(data, 'base64'));
};
const fillForm = async (settings, form, fields) => {
  for (const [name, value] of Object.entries(fields)) await settings.fill(`#${form} input[name="${name}"]`, value);
};
const stored = () => readFileSync(join(profile, 'autofill.json'), 'utf8');

try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setContentSize(1280, 900));
  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].open('app://aurum/pages/settings.html#autofill'));
  const settings = await waitFor(() => app.windows().find((p) => p.url().startsWith('app://aurum/pages/settings.html')), 10000);
  await settings.waitForSelector('#address-add', { state: 'attached' });
  check('Anfangs keine Adresse und keine Karte', (await settings.textContent('#address-list')).includes('Noch keine') && (await settings.textContent('#card-list')).includes('Noch keine'));

  await reveal(settings, 'address-add');
  await settings.click('#address-add');
  check('Formular fuer Adresse oeffnet sich', await settings.isVisible('#address-form'));
  await reveal(settings, 'address-form');
  await settings.click('#address-form button[type="submit"]');
  check('Leere Adresse wird abgelehnt', await waitFor(async () => (await settings.textContent('#address-form .form-error')).length > 5));
  await fillForm(settings, 'address-form', { name: 'Erika Maria Mustermann', company: 'Beispiel GmbH', street: 'Musterstraße 12', postal: '1010', city: 'Wien', country: 'Österreich', phone: '+43 1 2345678', email: 'erika@example.com' });
  await reveal(settings, 'address-form');
  await settings.click('#address-form button[type="submit"]');
  check('Adresse erscheint in der Liste', await waitFor(async () => (await settings.textContent('#address-list')).includes('Erika Maria Mustermann') && (await settings.textContent('#address-list')).includes('Musterstraße 12')));
  check('Formular schliesst nach dem Speichern', !(await settings.isVisible('#address-form')));

  await reveal(settings, 'card-add');
  await settings.click('#card-add');
  await fillForm(settings, 'card-form', { holder: 'Erika Mustermann', number: '4242 4242 4242 4241', month: '12', year: '2030' });
  await reveal(settings, 'card-form');
  await settings.click('#card-form button[type="submit"]');
  check('Karte mit falscher Pruefsumme wird abgelehnt', await waitFor(async () => (await settings.textContent('#card-form .form-error')).length > 5) && (await settings.textContent('#card-list')).includes('Noch keine'));
  await fillForm(settings, 'card-form', { number: '4242 4242 4242 4242', month: '13' });
  await reveal(settings, 'card-form');
  await settings.click('#card-form button[type="submit"]');
  await sleep(300);
  check('Ungueltiger Monat wird abgelehnt', (await settings.textContent('#card-list')).includes('Noch keine'));
  await fillForm(settings, 'card-form', { month: '12' });
  await reveal(settings, 'card-form');
  await settings.click('#card-form button[type="submit"]');
  check('Karte erscheint nur mit den letzten vier Ziffern', await waitFor(async () => (await settings.textContent('#card-list')).includes('4242') && !(await settings.textContent('#card-list')).includes(TEST_CARD)), await settings.textContent('#card-list'));
  await reveal(settings, 'autofill');
  await shot('autofill-einstellungen.png');
  await sleep(400);
  const file = stored();
  check('Datei enthaelt weder Kartennummer noch Namen im Klartext', !file.includes(TEST_CARD) && !file.includes('Mustermann') && !file.includes('Musterstra') && file.includes('"secret"'), file.slice(0, 200));

  const address = await open('/adresse');
  check('Vorschlag erscheint am Adressfeld', await offered(address, '#street'));
  await shot('autofill-vorschlag.png');
  check('Vor der Auswahl ist nichts eingetragen', Object.entries(await values(address, ['first', 'last', 'street', 'zip', 'city', 'mail', 'phone'])).every(([, v]) => v === ''));
  await address.keyboard.press('ArrowDown');
  await address.keyboard.press('Enter');
  const filled = await waitFor(async () => {
    const v = await values(address, ['first', 'last', 'street', 'zip', 'city', 'country', 'mail', 'phone', 'note']);
    return v.street ? v : null;
  });
  check('Adresse wird nach der Auswahl eingetragen', filled && filled.street === 'Musterstraße 12' && filled.zip === '1010' && filled.city === 'Wien' && filled.mail === 'erika@example.com' && filled.phone === '+43 1 2345678', JSON.stringify(filled));
  check('Vor- und Nachname werden getrennt', filled?.first === 'Erika Maria' && filled?.last === 'Mustermann', JSON.stringify(filled));
  check('Land wird in der Auswahlliste gefunden', filled?.country === 'AT', filled?.country);
  check('Fremdes, schon befuelltes Feld bleibt unberuehrt', filled?.note === 'bleibt');
  check('Menue ist nach der Auswahl zu', (await menus(address)) === 0);
  check('Befuelltes Feld loest keinen Vorschlag mehr aus', !(await offered(address, '#zip', 700)));

  const guess = await open('/heuristik');
  check('Vorschlag auch bei deutschen Feldnamen ohne Kennzeichnung', await pick(guess, '#p'));
  const guessed = await waitFor(async () => {
    const v = await values(guess, ['n', 's', 'p', 'o', 'f', 'g']);
    return v.p ? v : null;
  });
  check('Deutsche Felder richtig befuellt, Gutscheinfeld nicht', guessed && guessed.n === 'Erika Maria Mustermann' && guessed.s === 'Musterstraße 12' && guessed.p === '1010' && guessed.o === 'Wien' && guessed.f === 'Beispiel GmbH' && guessed.g === '', JSON.stringify(guessed));

  const login = await open('/login');
  check('Anmeldeformular ohne gespeicherten Zugang bekommt die gespeicherte E-Mail angeboten', await offered(login, '#mail', 2500));
  await login.keyboard.press('Escape');
  const news = await open('/newsletter');
  check('Einzelnes E-Mail-Feld bekommt die gespeicherte E-Mail angeboten', await offered(news, '#mail', 2500));
  await news.keyboard.press('Escape');

  const cardPage = await open('/karte');
  check('Vorschlag am Kartenfeld', await pick(cardPage, '#number'));
  const paid = await waitFor(async () => {
    const v = await values(cardPage, ['holder', 'number', 'month', 'year', 'csc']);
    return v.number ? v : null;
  });
  check('Karte wird eingetragen', paid && paid.number === TEST_CARD && paid.holder === 'Erika Mustermann' && paid.month === '12' && paid.year === '2030', JSON.stringify(paid));
  check('Pruefziffer bleibt leer', paid?.csc === '');
  check('Pruefziffer-Feld loest keinen Vorschlag aus', !(await offered(cardPage, '#csc', 700)));

  const second = await open('/karte2');
  check('Kartenfelder ohne Kennzeichnung werden erkannt', await pick(second, '#number'));
  const short = await waitFor(async () => {
    const v = await values(second, ['number', 'exp', 'csc']);
    return v.number ? v : null;
  });
  check('Ablaufdatum im Format MM/JJ', short && short.number === TEST_CARD && short.exp === '12/30' && short.csc === '', JSON.stringify(short));

  const framed = await open('/rahmen');
  const inner = await waitFor(() => framed.frames().find((frame) => frame.url().includes('localhost')), 8000);
  await inner.click('#number');
  await sleep(900);
  check('Im eingebetteten Rahmen gibt es keinen Vorschlag', (await menus(inner)) === 0 && (await menus(framed)) === 0);

  await app.evaluate(() => { globalThis.aurumDebug.hub.mcpStatus = 'connected'; });
  const agentCard = await open('/karte?agent');
  check('Bei verbundenem Agenten keine Kartenvorschlaege', !(await offered(agentCard, '#number', 800)));
  const agentAddress = await open('/adresse?agent');
  check('Adressen bleiben dabei verfuegbar', await offered(agentAddress, '#street'));
  await agentAddress.keyboard.press('Escape');
  check('Esc schliesst das Menue', await waitFor(async () => (await menus(agentAddress)) === 0));
  await app.evaluate(() => { globalThis.aurumDebug.hub.mcpStatus = 'off'; });

  await settings.evaluate(() => document.querySelector('#card-list [data-action="edit"]').click());
  await settings.evaluate(() => {
    const form = document.getElementById('card-form');
    form.querySelector('input[name="holder"]').value = 'E. Mustermann';
    form.querySelector('button[type="submit"]').click();
  });
  check('Karte bearbeiten ohne neue Nummer behaelt die alte', await waitFor(async () => (await settings.textContent('#card-list')).includes('E. Mustermann') && (await settings.textContent('#card-list')).includes('4242')), await settings.textContent('#card-list'));
  const again = await open('/karte?zwei');
  await pick(again, '#number');
  check('Nach dem Bearbeiten wird weiter die volle Nummer eingetragen', await waitFor(async () => (await values(again, ['number', 'holder'])).number === TEST_CARD && (await values(again, ['holder'])).holder === 'E. Mustermann'));

  await settings.evaluate(() => window.aurumSettings.set('autofill', false));
  await sleep(300);
  const off = await open('/adresse?aus');
  check('Ausgeschaltet gibt es keinen Vorschlag', !(await offered(off, '#street', 800)));
  await settings.evaluate(() => window.aurumSettings.set('autofill', true));

  await settings.evaluate(() => document.querySelector('#address-list [data-action="remove"]').click());
  check('Adresse loeschen leert die Liste', await waitFor(async () => (await settings.textContent('#address-list')).includes('Noch keine')));
  const gone = await open('/adresse?weg');
  check('Ohne gespeicherte Adresse kein Vorschlag', !(await offered(gone, '#street', 800)));
  check('Keine Fehler im Hauptprozess', mainErrors.length === 0, mainErrors.join(' | '));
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
