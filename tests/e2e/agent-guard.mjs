import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-guard-'));
const profile = join(work, 'p');
const SECRET = 'Geheim-Pass-4411!';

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
const findPage = (app, test, timeout = 10000) => waitFor(() => app.windows().find((p) => { try { return test(p.url()); } catch { return false; } }), timeout);

const LOGIN = '<!doctype html><title>Anmelden</title><form action="/willkommen" method="get"><label for="u">E-Mail</label><input id="u" name="u" type="email" autocomplete="username"><label for="p">Passwort</label><input id="p" name="p" type="password"><button id="go" type="submit">Anmelden</button></form>';
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/willkommen') return html('<!doctype html><title>Willkommen</title><p>Angemeldet</p>');
  if (url.pathname === '/frei') return html('<!doctype html><title>Frei</title><p>Oeffentlich</p>');
  html(LOGIN);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;

function connect(file) {
  const info = JSON.parse(readFileSync(file, 'utf8'));
  return new Promise((resolve, reject) => {
    const socket = net.connect(info.pipe);
    const waiting = new Map();
    let buffer = '';
    let next = 1;
    let hello = null;
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(`${JSON.stringify({ token: info.token })}\n`));
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        if (!hello) {
          hello = message;
          resolve({
            call: (method, params = {}) => new Promise((done) => {
              const id = next++;
              waiting.set(id, done);
              socket.write(`${JSON.stringify({ id, method, params })}\n`);
            }),
            close: () => socket.destroy(),
          });
          continue;
        }
        waiting.get(message.id)?.(message);
        waiting.delete(message.id);
      }
    });
    socket.on('error', reject);
  });
}

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--aurum-mcp-test'], cwd: root, colorScheme: null });
const mcpFile = join(profile, 'mcp.json');
let agent = null;
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };
  const valueOf = (page) => page.evaluate(() => document.getElementById('p')?.value ?? null);

  await go(`${site}/login`);
  let page = await findPage(app, (u) => u === `${site}/login`);
  await page.fill('#u', 'ada@example.com');
  await page.fill('#p', SECRET);
  await page.click('#go');
  await findPage(app, (u) => u.includes('/willkommen'));
  await waitFor(() => ui.isVisible('#pw-pop'), 5000);
  await ui.click('#pw-save');
  check('Passwort gespeichert', await waitFor(() => existsSync(join(profile, 'passwords.json')) && readFileSync(join(profile, 'passwords.json'), 'utf8').includes('ada@example.com'), 4000));

  await waitFor(() => existsSync(mcpFile), 6000);
  agent = await connect(mcpFile);
  check('Agent verbunden', await waitFor(async () => (await ui.isVisible('#remote')), 4000));

  await go(`${site}/login`);
  page = await findPage(app, (u) => u === `${site}/login`);
  check('Fuer den Nutzer fuellt Aurum weiter aus, auch wenn ein Agent verbunden ist', (await waitFor(async () => (await valueOf(page)) === SECRET, 5000)) === true, await valueOf(page));

  const first = await agent.call('eval', { expression: "document.getElementById('p').value" });
  check('Agent liest das ausgefuellte Passwort nicht', first.ok && first.result.value === '', JSON.stringify(first));
  check('Feld ist nach dem ersten Agenten-Zugriff leer', (await valueOf(page)) === '', await valueOf(page));
  const html = await agent.call('eval', { expression: 'document.documentElement.outerHTML' });
  check('Passwort steht nirgends in der Seite', html.ok && !JSON.stringify(html.result).includes(SECRET));

  const opened = await agent.call('open', { input: `${site}/login`, in_place: true });
  check('Agent oeffnet die Anmeldeseite', opened.ok && opened.result.url === `${site}/login`, JSON.stringify(opened));
  await sleep(1500);
  const second = await agent.call('eval', { expression: "new Promise((done) => setTimeout(() => done(document.getElementById('p').value), 1200))" });
  check('In vom Agenten gesteuerten Tabs wird nichts ausgefuellt', second.ok && second.result.value === '', JSON.stringify(second));
  page = await findPage(app, (u) => u === `${site}/login`);
  await page.click('#p');
  await sleep(1200);
  const menu = await page.evaluate(() => Array.from(document.documentElement.children).some((el) => el.tagName === 'DIV' && el.hasAttribute('popover') && el.matches(':popover-open')));
  check('Auch die Auswahl gespeicherter Zugaenge bleibt dort zu', menu === false);

  const popover = (p) => p.evaluate(() => Array.from(document.documentElement.children).some((el) => el.tagName === 'DIV' && el.hasAttribute('popover') && el.matches(':popover-open')));
  const leave = async (p) => { await p.evaluate(() => document.activeElement?.blur()); await sleep(150); };
  await agent.call('open', { input: `${site}/login`, in_place: true });
  await sleep(1500);
  page = await findPage(app, (u) => u === `${site}/login`);
  await leave(page);
  const poke = await agent.call('act', { steps: [{ action: 'click', selector: '#p' }] });
  check('Agent hat wirklich ins Feld geklickt', poke.ok && await page.evaluate(() => document.activeElement?.id === 'p'), JSON.stringify(poke).slice(0, 300));
  await sleep(1000);
  check('Klick des Agenten oeffnet keine Auswahl', (await popover(page)) === false && (await valueOf(page)) === '');
  await leave(page);
  await sleep(3200);
  check('Vor dem eigenen Klick ist das Feld leer', (await valueOf(page)) === '');
  await page.click('#p');
  const offered = await waitFor(() => popover(page), 3000);
  check('Eigener Klick ins leere Feld zeigt die Auswahl', offered === true);
  const spot = await page.evaluate(() => {
    const host = Array.from(document.documentElement.children).find((el) => el.hasAttribute('popover'));
    const r = host.getBoundingClientRect();
    const field = document.getElementById('p').getBoundingClientRect();
    return { x: field.left + 40, y: Math.max(r.bottom - 22, field.bottom + 24) };
  });
  await page.mouse.click(spot.x, spot.y);
  check('Eigener Klick auf den Eintrag fuegt das Passwort ein', (await waitFor(async () => (await valueOf(page)) === SECRET, 3000)) === true, JSON.stringify([spot, await valueOf(page)]));
  await leave(page);
  await sleep(1700);
  await page.click('#p');
  await sleep(800);
  check('Bei gefuelltem Feld erscheint keine Auswahl', (await popover(page)) === false);
  const peek = await agent.call('eval', { expression: "document.getElementById('p').value" });
  check('Agent liest auch das selbst eingefuegte Passwort nicht', peek.ok && peek.result.value === '', JSON.stringify(peek));
  await leave(page);
  await sleep(3200);
  await page.click('#p');
  await sleep(1000);
  check('Nach Agenten-Skripten bleibt die Auswahl bis zum Neuladen zu', (await popover(page)) === false);
  await ui.click('#reload');
  check('Neuladen durch den Nutzer fuellt wieder aus', (await waitFor(async () => (await valueOf(page)) === SECRET, 5000)) === true, await valueOf(page));
  const after = await agent.call('eval', { expression: "document.getElementById('p').value" });
  check('Danach sieht der Agent es wieder nicht', after.ok && after.result.value === '', JSON.stringify(after));

  const background = await agent.call('open', { input: `${site}/login` });
  await sleep(1500);
  const third = await agent.call('eval', { tab: background.result?.id, expression: "document.getElementById('p').value" });
  check('Hintergrund-Tab des Agenten bekommt kein Passwort', third.ok && third.result.value === '', JSON.stringify(third));

  const fetched = await agent.call('fetch', { urls: [`${site}/login`], eval: "new Promise((done) => setTimeout(() => done(document.getElementById('p').value), 1500))", extract: 'html' });
  const fetchedPage = fetched.result?.pages?.[0] ?? {};
  check('Unsichtbare Seite laedt', fetched.ok && String(fetchedPage.html ?? '').includes('Anmelden'), JSON.stringify(fetched).slice(0, 300));
  check('Unsichtbare Seiten bekommen kein Passwort', fetched.ok && fetchedPage.value === '' && !JSON.stringify(fetched).includes(SECRET), JSON.stringify(fetchedPage).slice(0, 300));

  await ui.click('#new-tab');
  await go(`${site}/login`);
  const own = await waitFor(async () => {
    for (const candidate of app.windows()) {
      if (candidate.url() !== `${site}/login`) continue;
      if ((await valueOf(candidate).catch(() => null)) === SECRET) return true;
    }
    return false;
  }, 6000);
  check('Ein neuer Tab des Nutzers wird wieder ausgefuellt', own === true);

  const fileWindow = await agent.call('window', { action: 'open', input: 'C:\\Windows\\win.ini' });
  check('Agent oeffnet keine lokale Datei in einem neuen Fenster', fileWindow.ok === false && String(fileWindow.error).includes('gesperrt'), JSON.stringify(fileWindow));
  const fileUrl = await agent.call('window', { action: 'open', input: 'file:///C:/Windows/win.ini' });
  check('Auch nicht als file-Adresse', fileUrl.ok === false, JSON.stringify(fileUrl));
  check('Es ist kein zweites Fenster entstanden', (await app.evaluate(() => globalThis.aurumDebug.hub.windows.length)) === 1);
  const settingsOpen = await agent.call('open', { input: 'app://aurum/pages/settings.html' });
  check('Agent kann die Einstellungen nicht oeffnen', settingsOpen.ok === false || !String(settingsOpen.result?.url ?? '').startsWith('app://aurum/pages/settings'), JSON.stringify(settingsOpen));
  const navigate = await agent.call('act', { steps: [{ action: 'navigate', url: 'app://aurum/pages/settings.html#passwoerter' }] });
  const where = await agent.call('tabs');
  check('Auch nicht per Navigation', navigate.ok && navigate.result.ok === false || !where.result.some((tab) => String(tab.url).startsWith('app://aurum/pages/settings')), JSON.stringify(navigate));

  await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].openSettings('passwoerter'));
  const settingsPage = await findPage(app, (u) => u.startsWith('app://aurum/pages/settings.html'));
  check('Nutzer oeffnet die Einstellungen', !!settingsPage);
  const tabs = await agent.call('tabs');
  const settingsTab = tabs.result.find((tab) => String(tab.url).startsWith('app://aurum/pages/settings') || tab.active);
  for (const [method, params] of [['read', {}], ['eval', { expression: 'document.title' }], ['screenshot', {}]]) {
    const answer = await agent.call(method, { tab: settingsTab?.id, ...params });
    check(`Einstellungen: ${method} ist gesperrt`, answer.ok === false && String(answer.error).includes('Einstellungen'), JSON.stringify(answer).slice(0, 200));
  }
  const clicked = await agent.call('act', { tab: settingsTab?.id, steps: [{ action: 'click', match: 'Passw' }], snapshot: true });
  check('Einstellungen: act ist gesperrt und liefert keine Elemente', clicked.ok && clicked.result.ok === false && !clicked.result.elements, JSON.stringify(clicked).slice(0, 300));

  await ui.click('#new-private');
  check('Privater Tab offen', await waitFor(async () => (await ui.locator('.tab.is-private').count()) === 1, 5000));
  await go(`${site}/frei`);
  await findPage(app, (u) => u === `${site}/frei`);
  const listed = await agent.call('tabs');
  const privateId = await app.evaluate(() => globalThis.aurumDebug.hub.windows[0].tabList().find((tab) => tab.isPrivate)?.id);
  check('Privater Tab fehlt in der Tab-Liste des Agenten', listed.ok && !listed.result.some((tab) => tab.id === privateId || String(tab.url).endsWith('/frei')), JSON.stringify(listed).slice(0, 300));
  const windows = await agent.call('windows');
  check('Privater Tab fehlt in der Fensterliste', windows.ok && !JSON.stringify(windows.result).includes('/frei'), JSON.stringify(windows).slice(0, 300));
  const direct = await agent.call('read', { tab: privateId });
  check('Privater Tab ist auch mit seiner Nummer gesperrt', direct.ok === false && String(direct.error).includes('Privat'), JSON.stringify(direct).slice(0, 200));
  const current = await agent.call('eval', { expression: 'document.title' });
  check('Aktiver privater Tab ist gesperrt', current.ok === false && String(current.error).includes('Privat'), JSON.stringify(current).slice(0, 200));
  const inPlace = await agent.call('open', { input: `${site}/frei`, in_place: true });
  check('Agent laedt nichts in den privaten Tab', inPlace.ok === false, JSON.stringify(inPlace).slice(0, 200));

  const info = JSON.parse(readFileSync(mcpFile, 'utf8'));
  const idle = net.connect(info.pipe);
  const idleClosed = new Promise((resolve) => { idle.on('close', () => resolve(Date.now())); idle.on('error', () => {}); });
  await new Promise((resolve) => idle.on('connect', resolve));
  const stoppedAt = Date.now();
  await app.evaluate(() => globalThis.aurumDebug.hub.control.stop());
  const closedAt = await Promise.race([idleClosed, sleep(1500).then(() => 0)]);
  check('Ausschalten trennt auch wartende Verbindungen sofort', closedAt > 0 && closedAt - stoppedAt < 1000, String(closedAt - stoppedAt));
  check('Verbindungsdatei ist weg', !existsSync(mcpFile));
  const late = await new Promise((resolve) => {
    const socket = net.connect(info.pipe, () => socket.write(`${JSON.stringify({ token: info.token })}\n`));
    let got = '';
    socket.on('data', (d) => { got += d; });
    socket.on('close', () => resolve(got));
    socket.on('error', () => resolve(got));
    setTimeout(() => { socket.destroy(); resolve(got); }, 1500);
  });
  check('Altes Kennwort gilt nach dem Ausschalten nicht mehr', late === '', late);
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  agent?.close();
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
