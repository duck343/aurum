const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const { Shield } = require(path.join(root, 'native', 'shield', 'shield.node'));

const TYPE = {
  mainFrame: 'document',
  subFrame: 'subdocument',
  stylesheet: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  xhr: 'xhr',
  ping: 'ping',
  cspReport: 'csp_report',
  media: 'media',
  webSocket: 'websocket',
  other: 'other',
};

async function loadShield() {
  const data = fs.readFileSync(path.join(root, '.cache', 'engine.dat'));
  const resources = fs.readFileSync(path.join(root, '.cache', 'resources.json'), 'utf8');
  const t0 = performance.now();
  const shield = await Shield.loadAsync(data, resources);
  return { shield, loadMs: +(performance.now() - t0).toFixed(1) };
}

function quantiles(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const q = (p) => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(1);
  return { n: sorted.length, p50_us: q(0.5), p95_us: q(0.95), p99_us: q(0.99), max_us: q(1) };
}

function attach(ses, shield, options = {}) {
  const tops = new Map();
  const stats = { requests: 0, blocked: 0, redirected: 0, rewritten: 0, noWebContents: 0, byType: {}, handlerUs: [], blockedSample: [], seen: [] };
  ses.webRequest.onBeforeRequest((details, callback) => {
    const t = process.hrtime.bigint();
    const url = details.url;
    if (!url.startsWith('http') && !url.startsWith('ws')) return callback({});
    stats.requests++;
    stats.byType[details.resourceType] = (stats.byType[details.resourceType] ?? 0) + 1;
    if (details.webContentsId == null) stats.noWebContents++;
    if (options.record) stats.seen.push({ url, type: details.resourceType, wc: details.webContentsId ?? null });
    let source = url;
    if (details.resourceType === 'mainFrame') {
      if (details.webContentsId != null) tops.set(details.webContentsId, url);
    } else {
      source = tops.get(details.webContentsId) ?? details.referrer ?? url;
    }
    let response = {};
    if (options.override) {
      const forced = options.override(details);
      if (forced) {
        response = forced;
        if (forced.cancel) stats.blocked++;
      }
    } else {
      const verdict = shield.check(url, source, TYPE[details.resourceType] ?? 'other', (details.method ?? 'GET').toLowerCase());
      if (verdict === 1) {
        if (details.resourceType !== 'mainFrame') {
          response = { cancel: true };
          stats.blocked++;
          if (stats.blockedSample.length < 12) stats.blockedSample.push(url.slice(0, 110));
        }
      } else if (typeof verdict === 'object') {
        if (verdict.code === 2 && details.resourceType !== 'webSocket') {
          response = { redirectURL: verdict.target };
          stats.redirected++;
        } else if (verdict.code === 2) {
          response = { cancel: true };
          stats.blocked++;
        } else if (verdict.code === 3) {
          response = { redirectURL: verdict.target };
          stats.rewritten++;
        }
      }
    }
    stats.handlerUs.push(Number(process.hrtime.bigint() - t) / 1000);
    callback(response);
  });
  return {
    stats,
    detach: () => ses.webRequest.onBeforeRequest(null),
    summary: () => ({ ...stats, handlerUs: undefined, seen: undefined, handler: quantiles(stats.handlerUs) }),
  };
}

function cosmeticFor(shield, url) {
  const payload = shield.cosmetic(url);
  const css = payload.hideSelectors.map((selector) => `${selector}{display:none!important}`).join('\n');
  return { script: payload.injectedScript, css, generichide: payload.generichide, selectors: payload.hideSelectors.length };
}

module.exports = { loadShield, attach, cosmeticFor, quantiles, TYPE };
