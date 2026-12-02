import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const work = mkdtempSync(join(tmpdir(), 'aurum-passkey-'));
const online = !process.argv.includes('--offline');

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail && !ok ? '  ' + String(detail).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 10000) {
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
const findPage = (app, test, timeout = 15000) => waitFor(() => app.windows().find((p) => { try { return test(p.url()); } catch { return false; } }), timeout);

const PAGE = `<!doctype html><title>Passkey</title><p>x</p><iframe src="/rahmen"></iframe><script>
window.early = { type: typeof PublicKeyCredential, conditional: null };
if (window.PublicKeyCredential) PublicKeyCredential.isConditionalMediationAvailable().then((v) => { window.early.conditional = v; });
</script>`;
const FRAME = `<!doctype html><title>Rahmen</title><script>
if (window.PublicKeyCredential) PublicKeyCredential.isConditionalMediationAvailable().then((v) => parent.postMessage({ frame: v }, '*'));
</script>`;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(req.url.startsWith('/rahmen') ? FRAME : PAGE);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const site = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${join(work, 'p')}`, '--aurum-test-offscreen'], cwd: root, colorScheme: null });
try {
  const ui = await waitFor(() => app.windows().find((p) => p.url() === 'app://aurum/index.html'), 15000);
  await ui.waitForSelector('#address');
  await sleep(800);
  const go = async (text) => { await ui.click('#address'); await ui.fill('#address', text); await ui.press('#address', 'Enter'); };

  await go(`${site}/seite`);
  const page = await findPage(app, (u) => u.startsWith(`${site}/seite`));
  await page.waitForLoadState('load');
  const early = await waitFor(() => page.evaluate(() => (window.early.conditional === null ? null : window.early)), 4000);
  check('WebAuthn bleibt vorhanden', early?.type === 'function', JSON.stringify(early));
  check('Stille Passkey-Auswahl gilt schon fuer das erste Seitenskript als nicht verfuegbar', early?.conditional === false, JSON.stringify(early));

  const frame = await waitFor(() => page.frames().find((f) => f.url().includes('/rahmen')), 4000);
  check('Auch im Rahmen nicht verfuegbar', frame && (await frame.evaluate(() => PublicKeyCredential.isConditionalMediationAvailable())) === false);

  const caps = await page.evaluate(async () => (typeof PublicKeyCredential.getClientCapabilities === 'function' ? PublicKeyCredential.getClientCapabilities() : null));
  check('Faehigkeitsliste meldet keine stille Abfrage', caps === null || (caps.conditionalGet === false && caps.conditionalCreate === false), JSON.stringify(caps));
  check('Uebrige Faehigkeiten bleiben erhalten', caps === null || Object.keys(caps).length > 2, JSON.stringify(caps));

  const pending = await page.evaluate(async () => {
    const controller = new AbortController();
    let state = 'offen';
    const request = navigator.credentials.get({ mediation: 'conditional', signal: controller.signal, publicKey: { challenge: new Uint8Array(16), rpId: location.hostname } });
    request.then(() => { state = 'erfuellt'; }, (error) => { state = 'abgelehnt:' + (error && error.name); });
    await new Promise((r) => setTimeout(r, 1500));
    const before = state;
    controller.abort();
    await new Promise((r) => setTimeout(r, 100));
    return { before, after: state };
  });
  check('Stille Abfrage bleibt offen und oeffnet nichts', pending.before === 'offen', JSON.stringify(pending));
  check('Abbruch durch die Seite beendet sie mit AbortError', pending.after === 'abgelehnt:AbortError', JSON.stringify(pending));

  const direct = await page.evaluate(() => navigator.credentials.get({ publicKey: {} }).then(() => 'erfuellt', (error) => error.name));
  check('Ausdrueckliche Passkey-Anfrage erreicht weiter den Browser', direct === 'TypeError', direct);

  const platform = await page.evaluate(() => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then((v) => typeof v));
  check('Plattform-Abfrage bleibt unveraendert', platform === 'boolean', platform);

  if (online) {
    await go('https://accounts.google.com/');
    const google = await findPage(app, (u) => u.startsWith('https://accounts.google.com/'), 20000);
    await google.waitForLoadState('load');
    await sleep(1500);
    const g = await google.evaluate(async () => ({ conditional: await PublicKeyCredential.isConditionalMediationAvailable(), email: !!document.querySelector('#identifierId, input[type=email]') }));
    check('Google-Anmeldeseite laedt und sieht keine stille Passkey-Auswahl', g.email && g.conditional === false, JSON.stringify(g));
  }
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
