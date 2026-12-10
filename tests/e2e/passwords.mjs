import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reveal } from './reveal.mjs';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'e2e', 'out');
const work = mkdtempSync(join(tmpdir(), 'aurum-pw-'));
const profile = join(work, 'p');
const SECRET = 'Geheim-Pass-7731!';
mkdirSync(outDir, { recursive: true });

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 240) : ''}`);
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

const LOGIN = (title) => `<!doctype html><title>${title}</title><form action="/willkommen" method="get"><label for="u">E-Mail</label><input id="u" name="u" type="email" autocomplete="username"><label for="p">Passwort</label><input id="p" name="p" type="password"><button id="go" type="submit">Anmelden</button></form>`;
const SPA = `<!doctype html><title>App</title><div id="box"><input id="u" type="text" name="login"><input id="p" type="password"><div id="go" tabindex="0">Weiter</div></div><p id="done" hidden>Drin</p><script>document.getElementById('go').addEventListener('click', () => setTimeout(() => { document.getElementById('box').remove(); document.getElementById('done').hidden = false; }, 150));</script>`;
const server = createServer((req, res) => {
  const host = (req.headers.host ?? '').split(':')[0];
  const url = new URL(req.url, 'http://x');
  const html = (body) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/app') return html(SPA);
  if (url.pathname === '/ersetzt') return html(LOGIN('Ersetzt') + `<script>setTimeout(() => { const old = document.getElementById('p'); const fresh = document.createElement('input'); fresh.type = 'password'; fresh.id = 'p'; fresh.name = 'p'; fresh.autocomplete = 'current-password'; old.replaceWith(fresh); window.replaced = true; }, 900);</script>`);
  if (url.pathname === '/willkommen') return html('<!doctype html><title>Willkommen</title><p>Angemeldet</p>');
  if (url.pathname === '/rahmen') return html(`<!doctype html><title>Rahmen</title><iframe src="http://fremd.test:${port}/login" width="400" height="200"></iframe>`);
  html(LOGIN(host === 'fremd.test' ? 'Fremd' : 'Anmelden'));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const site = `http://127.0.0.1:${port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${profile}`, '--aurum-test-offscreen', '--host-resolver-rules=MAP * 127.0.0.1'], cwd: root, colorScheme: null });
try {
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };

  await go(`${site}/login`);
  let page = await findPage(app, (u) => u === `${site}/login`);
  await page.fill('#u', 'ada@example.com');
  await page.fill('#p', SECRET);
  await page.click('#go');
  await findPage(app, (u) => u.includes('/willkommen'));
  check('Nach dem Anmelden fragt Aurum', await waitFor(async () => (await ui.isVisible('#pw-pop')) && (await ui.textContent('#pw-title')) === 'Passwort speichern?', 5000));
  check('Frage nennt Seite und Benutzer', (await ui.textContent('#pw-user')) === 'ada@example.com' && (await ui.textContent('#pw-site')).startsWith('127.0.0.1'), `${await ui.textContent('#pw-site')} | ${await ui.textContent('#pw-user')}`);
  const data = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data) writeFileSync(join(outDir, 'passwort-frage.png'), Buffer.from(data, 'base64'));
  await ui.click('#pw-save');
  const file = join(profile, 'passwords.json');
  check('Passwort gespeichert', await waitFor(() => existsSync(file) && readFileSync(file, 'utf8').includes('ada@example.com'), 4000));
  check('Passwort liegt nur verschluesselt auf der Platte', existsSync(file) && !readFileSync(file, 'utf8').includes(SECRET) && !readFileSync(file, 'utf8').includes(Buffer.from(SECRET).toString('base64')));
  check('Frage verschwindet nach dem Speichern', await waitFor(async () => !(await ui.isVisible('#pw-pop')) && !(await ui.isVisible('#key')), 3000));
  check('Hinweis bestaetigt das Speichern', await waitFor(async () => (await ui.isVisible('#notice')) && (await ui.textContent('#notice')) === 'Passwort gespeichert', 2000), await ui.textContent('#notice'));

  await go(`${site}/login`);
  page = await findPage(app, (u) => u === `${site}/login`);
  const filled = await waitFor(async () => {
    const v = await page.evaluate(() => [document.getElementById('u').value, document.getElementById('p').value]);
    return v[1] ? v : null;
  }, 5000);
  check('Beim naechsten Besuch automatisch ausgefuellt', filled && filled[0] === 'ada@example.com' && filled[1] === SECRET, JSON.stringify(filled));
  await page.click('#go');
  await findPage(app, (u) => u.includes('/willkommen'));
  await sleep(800);
  check('Gleiches Passwort fragt nicht erneut', !(await ui.isVisible('#key')));

  await go(`${site}/ersetzt`);
  page = await findPage(app, (u) => u === `${site}/ersetzt`);
  await waitFor(() => page.evaluate(() => window.replaced === true), 5000);
  check('Von der Seite ersetztes Passwortfeld wird erneut ausgefuellt', await waitFor(async () => (await page.evaluate(() => document.getElementById('p').value)) === SECRET, 4000));

  const menuHost = () => page.evaluate(() => {
    const host = Array.from(document.documentElement.children).find((el) => el.tagName === 'DIV' && el.hasAttribute('popover'));
    if (!host) return null;
    const r = host.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, open: host.matches(':popover-open'), shadowHidden: host.shadowRoot === null };
  });
  await go(`${site}/login`);
  page = await findPage(app, (u) => u === `${site}/login`);
  await waitFor(() => page.evaluate(() => !!document.getElementById('p').value), 5000);
  await page.evaluate(() => { document.getElementById('u').value = ''; document.getElementById('p').value = ''; document.activeElement?.blur(); });
  await page.click('#p');
  const box = await waitFor(async () => { const h = await menuHost(); return h && h.height > 40 ? h : null; }, 4000);
  const field = await page.evaluate(() => { const r = document.getElementById('p').getBoundingClientRect(); return { left: r.left, bottom: r.bottom }; });
  check('Klick ins leere Passwortfeld zeigt gespeicherte Anmeldung', !!box && box.open, JSON.stringify(box));
  check('Vorschlag liegt direkt unter dem Feld und ist fuer die Seite verschlossen', !!box && Math.abs(box.top - field.bottom - 6) < 2 && Math.abs(box.left - Math.max(8, field.left)) < 2 && box.shadowHidden, JSON.stringify({ box, field }));
  check('Vorschlag fuellt noch nichts aus', (await page.evaluate(() => document.getElementById('p').value)) === '');
  const shot = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (shot) writeFileSync(join(outDir, 'passwort-vorschlag.png'), Buffer.from(shot, 'base64'));
  if (box) await page.mouse.click(box.left + 60, box.top + box.height - 26);
  const picked = await waitFor(async () => {
    const v = await page.evaluate(() => [document.getElementById('u').value, document.getElementById('p').value]);
    return v[1] ? v : null;
  }, 4000);
  check('Klick auf den Vorschlag setzt Benutzer und Passwort ein', picked && picked[0] === 'ada@example.com' && picked[1] === SECRET, JSON.stringify(picked && [picked[0], picked[1] ? '(gesetzt)' : '']));
  check('Vorschlag schliesst nach der Auswahl', await waitFor(async () => (await menuHost()) === null, 2000));

  await page.evaluate(() => { document.getElementById('p').value = ''; document.activeElement?.blur(); });
  await page.focus('#u');
  check('Auch das Benutzerfeld bietet die Anmeldung an', !!(await waitFor(menuHost, 3000)));
  await page.keyboard.type('zz');
  check('Nicht passender Name blendet den Vorschlag aus', await waitFor(async () => (await menuHost()) === null, 2000));
  await page.fill('#u', '');
  await page.focus('#p');
  await waitFor(menuHost, 3000);
  await page.keyboard.press('Escape');
  check('Escape schliesst den Vorschlag', await waitFor(async () => (await menuHost()) === null, 2000));
  await page.evaluate(() => document.activeElement?.blur());
  await page.focus('#p');
  await waitFor(menuHost, 3000);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  check('Pfeiltaste und Enter setzen das Passwort ein', await waitFor(async () => (await page.evaluate(() => document.getElementById('p').value)) === SECRET, 3000));
  check('Enter im Vorschlag schickt das Formular nicht ab', page.url() === `${site}/login`, page.url());

  await go(`http://fremd.test:${port}/login`);
  const other = await findPage(app, (u) => u.startsWith(`http://fremd.test:${port}/login`));
  await other.waitForSelector('#p');
  await other.click('#p');
  await sleep(800);
  check('Fremde Seite bekommt keinen Vorschlag', !(await other.evaluate(() => Array.from(document.documentElement.children).some((el) => el.hasAttribute('popover')))));

  await go(`${site}/app`);
  page = await findPage(app, (u) => u === `${site}/app`);
  await page.waitForSelector('#p');
  await sleep(700);
  await page.fill('#u', 'carol');
  await page.type('#p', 'Ohne-Formular-55');
  await page.click('#go');
  check('Anmeldung ohne Formular und ohne Knopf wird erkannt', await waitFor(async () => (await ui.isVisible('#pw-pop')) && (await ui.textContent('#pw-user')) === 'carol', 5000), await ui.textContent('#pw-user').catch(() => ''));
  await ui.click('#pw-never');
  check('Nie fuer diese Seite merkt sich die Seite', await waitFor(() => existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).never.includes(site), 4000));
  const settings = await (async () => {
    await ui.click('#menu-toggle');
    await ui.click('#open-settings');
    return findPage(app, (u) => u.startsWith('app://aurum/pages/settings.html'));
  })();
  check('Einstellungen listen Passwort und Ausnahme', await waitFor(async () => (await settings.textContent('#password-list')).includes('ada@example.com') && (await settings.textContent('#never-list')).includes('127.0.0.1'), 4000), await settings.textContent('#passwoerter').catch(() => ''));
  await reveal(settings, 'never-list');
  await settings.click('#never-list .button');
  check('Ausnahme laesst sich entfernen', await waitFor(() => JSON.parse(readFileSync(file, 'utf8')).never.length === 0, 4000));
  await reveal(settings, 'password-offer');
  await settings.click('#password-offer');
  await waitFor(() => JSON.parse(readFileSync(file, 'utf8')).offer === false, 4000);
  await go(`${site}/app?zwei`);
  page = await findPage(app, (u) => u === `${site}/app?zwei`);
  await page.waitForSelector('#p');
  await page.fill('#u', 'dave');
  await page.type('#p', 'Nicht-Fragen-66');
  await page.click('#go');
  await sleep(1500);
  check('Abgeschaltetes Angebot fragt nicht', !(await ui.isVisible('#key')));
  await ui.click('#menu-toggle');
  await ui.click('#open-settings');
  const again = await findPage(app, (u) => u.startsWith('app://aurum/pages/settings.html'));
  await reveal(again, 'password-offer');
  await again.click('#password-offer');
  await waitFor(() => JSON.parse(readFileSync(file, 'utf8')).offer === true, 4000);

  await go(`http://fremd.test:${port}/rahmen`);
  const frame = await waitFor(async () => {
    const p = await findPage(app, (u) => u.includes('/rahmen'));
    const f = p?.frames().find((x) => x.url().includes('fremd.test') && x.url().endsWith('/login'));
    return f ?? null;
  }, 6000);
  await sleep(800);
  check('Fremder Rahmen wird nie ausgefuellt', frame && (await frame.evaluate(() => document.getElementById('p').value)) === '');
  if (frame) {
    await frame.fill('#u', 'mallory');
    await frame.fill('#p', 'abgefangen');
    await frame.click('#go');
    await sleep(1000);
  }
  check('Anmeldung im fremden Rahmen loest keine Speichern-Frage aus', !(await ui.isVisible('#key')));

  await go(`http://login.example:${port}/login`);
  page = await findPage(app, (u) => u.startsWith('http://login.example'));
  await page.fill('#u', 'bob');
  await page.fill('#p', 'unverschluesselt');
  await page.click('#go');
  await sleep(1200);
  check('Unverschluesselte Seite wird nicht angeboten', !(await ui.isVisible('#key')));

  await ui.click('#menu-toggle');
  await ui.click('#open-passwords');
  check('Passwort-Liste zeigt den Eintrag', await waitFor(async () => (await ui.textContent('#panel-list')).includes('ada@example.com'), 3000), await ui.textContent('#panel-list'));
  const data2 = await app.evaluate(async ({ desktopCapturer, BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0];
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 } });
    const own = sources.find((s) => s.id === win.getMediaSourceId());
    return own && !own.thumbnail.isEmpty() ? own.thumbnail.toPNG().toString('base64') : null;
  }).catch(() => null);
  if (data2) writeFileSync(join(outDir, 'passwort-liste.png'), Buffer.from(data2, 'base64'));
  await ui.click('#panel-list .row button[aria-label="Passwort kopieren"]');
  check('Kopieren legt das Passwort in die Zwischenablage', await waitFor(() => app.evaluate(async ({ clipboard }, s) => (await clipboard.readText()) === s, SECRET), 3000));
  await ui.click('.pw-generate');
  const generated = await waitFor(() => app.evaluate(async ({ clipboard }) => { const t = await clipboard.readText(); return t.length === 20 ? t : null; }), 3000);
  check('Generator erzeugt starkes Passwort', generated && /[A-Z]/.test(generated) && /[a-z]/.test(generated) && /\d/.test(generated) && /[^A-Za-z0-9]/.test(generated), generated);
  await ui.click('#panel-list .row button[aria-label="Löschen"]');
  check('Loeschen entfernt den Eintrag', await waitFor(async () => (await ui.textContent('#panel-empty')).includes('Noch keine Passw'), 3000));
  await app.evaluate(({ clipboard }) => clipboard.clear());
} catch (err) {
  check('Lauf ohne Abbruch', false, err.stack ?? err.message);
} finally {
  await app.close().catch(() => {});
  server.close();
  try { rmSync(work, { recursive: true, force: true }); } catch {}
}
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} bestanden`);
process.exit(failed ? 1 : 0);
