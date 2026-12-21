import { _electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const profile = mkdtempSync(join(tmpdir(), 'aurum-links-'));
const link = 'aurum-test://callback?code=private&state=abc';
const server = createServer((req, res) => {
  if (req.url === '/redirect') res.writeHead(302, { Location: link });
  res.end('<title>Local test</title>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port + '/';
const browser = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: ['.', '--user-data-dir=' + profile, '--aurum-test-offscreen'] });
try {
  const wait = async fn => {
    for (let i = 0; i < 100; i++) {
      const result = await fn();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Timeout ' + fn);
  };
  const page = part => wait(() => browser.windows().find(p => p.url().includes(part)));
  const ui = await page('/index.html');
  const start = await page('/pages/start');
  await browser.evaluate(({ app, shell }) => {
    globalThis.calls = { opened: [] };
    app.getApplicationNameForProtocol = () => 'Test App';
    globalThis.aurumDebug.hub.setLook({ theme: 'ocean' });
    shell.openExternal = async target => { calls.opened.push(target); };
  });
  const calls = () => browser.evaluate(() => globalThis.calls);
  await start.evaluate(target => location.href = target, url).catch(() => {});
  const site = await page('127.0.0.1');
  for (const action of ['location', 'popup', 'redirect']) {
    await site.evaluate(({ action, link }) => {
      if (action === 'popup') window.open(link);
      else location.href = action === 'redirect' ? '/redirect' : link;
    }, { action, link });
    const count = ['location', 'popup', 'redirect'].indexOf(action);
    const modal = ui.locator('dialog.aurum-prompt[open]');
    await modal.waitFor({ timeout: 4000 });
    assert.match(await modal.innerText(), /Test App/);
    assert(!(await modal.innerText()).includes('private'));
    assert(await modal.locator('.prompt-cancel').evaluate(el => el === document.activeElement));
    const accent = count === 0 ? 'rgb(60, 200, 207)' : 'rgb(171, 146, 255)';
    const bg = el => getComputedStyle(el).backgroundColor;
    assert.equal(await modal.locator('.pw-primary').evaluate(bg), accent);
    assert.equal(await ui.locator('#pw-pop .pw-primary').first().evaluate(bg), accent);
    if (!count) {
      await browser.evaluate(() => globalThis.aurumDebug.hub.setLook({ theme: 'violet' }));
      await wait(async () => await modal.locator('.pw-primary').evaluate(bg) === 'rgb(171, 146, 255)');
      if (process.env.AURUM_PROMPT_SHOT) await modal.screenshot({ path: process.env.AURUM_PROMPT_SHOT });
      await ui.keyboard.press('Escape');
    } else await modal.locator('.pw-primary').click();
    await modal.waitFor({ state: 'hidden', timeout: 4000 });
    await wait(async () => (await calls()).opened.length === count);
    assert.deepEqual((await calls()).opened, Array(count).fill(link));
    console.log(action, 'OK');
  }
  const input = ui.locator('#address');
  await input.fill('127');
  await wait(async () => (await input.inputValue()) === new URL(url).host);
  await input.press('Tab');
  assert(await input.evaluate((el, host) => document.activeElement === el && el.selectionStart === el.value.length && el.value === host, new URL(url).host));
  await input.fill('Local test');
  await ui.waitForSelector('#suggest .suggest-row:nth-child(2)', { timeout: 3000 });
  await input.press('ArrowDown');
  await input.press('Tab');
  assert.equal(await input.inputValue(), url);
  await ui.locator('#new-tab').click();
  const fresh = await page('/pages/start');
  const search = fresh.locator('#start-input');
  await search.fill('127');
  await fresh.waitForSelector('#start-suggest > :nth-child(2)', { timeout: 3000 });
  await search.press('Tab');
  assert.equal(await search.inputValue(), url);
  console.log('Tab OK');
} finally {
  await browser.close();
  server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}

