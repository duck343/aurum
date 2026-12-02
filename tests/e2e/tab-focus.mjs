import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright-core';

const profile = mkdtempSync(join(tmpdir(), 'aurum-focus-'));
writeFileSync(join(profile, 'settings.json'), '{}');
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: ['.', `--user-data-dir=${profile}`],
});

async function send(keyCode, modifiers = []) {
  await app.evaluate(({ webContents }, { keyCode, modifiers }) => {
    const target = webContents.getFocusedWebContents();
    if (!target) throw new Error('Kein fokussiertes WebContents');
    target.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if (!modifiers.length) target.sendInputEvent({ type: 'char', keyCode });
    target.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  }, { keyCode, modifiers });
}

try {
  let ui;
  const deadline = Date.now() + 15000;
  while (!ui && Date.now() < deadline) {
    ui = app.windows().find(page => page.url() === 'app://aurum/index.html');
    if (!ui) await delay(20);
  }
  assert.ok(ui, 'Aurum-Werkzeugleiste wurde nicht geladen');
  await ui.waitForSelector('#new-tab');
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].focus());
  await app.evaluate(async ({ webContents }) => {
    const deadline = Date.now() + 8000;
    while (!webContents.getAllWebContents().some(wc => wc.getURL().endsWith('/start.html') && !wc.isLoading())) {
      if (Date.now() > deadline) throw new Error('Startseite wurde nicht geladen');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  });
  await delay(300);
  for (const pause of [0, 500]) {
    await send('t', ['control']);
    if (pause) await delay(pause);
    for (const char of 'abc') {
      await send(char);
      if (!pause) await delay(80);
    }
    await delay(500);
    const focused = await app.evaluate(({ webContents }) =>
      webContents.getFocusedWebContents()?.executeJavaScript('({ id: document.activeElement.id, value: document.activeElement.value })'));
    assert.equal(focused.value, 'abc', `Strg+T mit ${pause} ms Wartezeit`);
    if (pause) assert.equal(focused.id, 'start-input');
    console.log(`OK Strg+T, ${pause} ms, abc`);
    await send('l', ['control']);
    for (const char of 'xyz') await send(char);
    assert.equal(await ui.inputValue('#address'), 'xyz');
  }
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
