const { app, BrowserWindow, session, ipcMain } = require('electron');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const outDir = path.join(__dirname, 'out');
const fixtures = path.join(__dirname, 'fixtures');
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const spike = arg('spike', 'drm');
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;

fs.mkdirSync(outDir, { recursive: true });
app.setPath('userData', path.join(__dirname, `profile-${spike}`));
app.userAgentFallback = CHROME_UA;
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.enableSandbox();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function serve(routes) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      const route = routes[url.pathname];
      if (typeof route === 'function') return route(req, res, url);
      const file = route ?? path.join(fixtures, url.pathname.slice(1));
      fs.readFile(file, (err, data) => {
        if (err) {
          res.writeHead(404).end('not found');
          return;
        }
        const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream';
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'service-worker-allowed': '/' }).end(data);
      });
    });
    server.on('upgrade', (req, socket) => {
      const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.on('error', () => {});
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}`, port: server.address().port }));
  });
}

function makeWindow(extra = {}) {
  return new BrowserWindow({
    show: arg('show', '0') === '1',
    width: 1280,
    height: 800,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, ...extra },
  });
}

async function poll(win, expr, timeoutMs, everyMs = 500) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await win.webContents.executeJavaScript(expr, true);
      if (last && last.done) return last;
    } catch (err) {
      last = { error: String(err) };
    }
    await sleep(everyMs);
  }
  return { ...(last ?? {}), timedOut: true };
}

async function shot(win, name) {
  const image = await win.webContents.capturePage();
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, image.toPNG());
  return file;
}

const spikes = {};

spikes.drm = async () => {
  const { components } = require('electron');
  const result = { hasComponentsApi: !!components };
  const t0 = performance.now();
  if (components) {
    try {
      await components.whenReady();
      result.componentsReadyMs = Math.round(performance.now() - t0);
      result.status = components.status();
    } catch (err) {
      result.componentsError = String(err && err.message ? err.message : err);
      result.componentsDetail = err && err.errors ? err.errors.map(String) : undefined;
    }
  }
  const { origin, server } = await serve({});
  const win = makeWindow();
  await win.loadURL(`${origin}/drm.html`);
  result.playback = await poll(win, 'window.__drm', 60000);
  result.screenshot = await shot(win, 'drm');
  server.close();
  result.pass = !!(result.playback && result.playback.keySystem && result.playback.currentTime > 2 && !result.playback.error);
  return result;
};

module.exports = { spikes, serve, makeWindow, poll, shot, sleep, arg, root, outDir, fixtures, CHROME_UA };

for (const file of fs.readdirSync(__dirname)) {
  if (/^spike-.*\.cjs$/.test(file)) require(path.join(__dirname, file));
}

app.whenReady().then(async () => {
  const started = Date.now();
  let result;
  try {
    if (!spikes[spike]) throw new Error(`unknown spike ${spike}`);
    result = await spikes[spike]();
  } catch (err) {
    result = { pass: false, crashed: String(err && err.stack ? err.stack : err) };
  }
  const report = {
    spike,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    arch: process.arch,
    durationMs: Date.now() - started,
    ...result,
  };
  fs.writeFileSync(path.join(outDir, `${spike}.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (arg('keep', '0') !== '1') app.exit(result.pass === false ? 1 : 0);
});

app.on('window-all-closed', () => {
  if (arg('keep', '0') === '1') app.quit();
});
