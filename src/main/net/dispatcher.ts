import type { Session } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ShieldService } from './engine';
import { ClientHints } from './hints';
import { debounce, loadDebounce, upgradable } from './policy';

const TYPES: Record<string, string> = {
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
const BLOCK = 1;
const REDIRECT = 2;
const REWRITE = 3;
const SAMPLE_SIZE = 4096;
const URLS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'];
const HTTP_URLS = ['http://*/*', 'https://*/*'];
const SURROGATE_ORIGIN = 'bolt-res://r/';
const MAX_SURROGATES = 256;
const MAX_SITES = 4000;
const GESTURE_MS = 1000;

interface Surrogate {
  type: string;
  body: Buffer;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function headerKey(headers: Record<string, unknown>, name: string): string | undefined {
  return Object.keys(headers).find((key) => key.toLowerCase() === name);
}

export interface DispatcherHooks {
  onBlocked(webContentsId: number): void;
  onDocument(url: string): void;
  onRange?(url: string): void;
}

export class Dispatcher {
  readonly stats = { requests: 0, blocked: 0, redirected: 0, rewritten: 0, skipped: 0, documents: 0, upgraded: 0, debounced: 0, cookiesStripped: 0, popups: 0 };
  private readonly samples = new Float64Array(SAMPLE_SIZE);
  private sampleCount = 0;
  private readonly tops = new Map<number, string>();
  private readonly disabled = new Set<number>();
  private off = new Set<string>();
  private readonly surrogateIds = new Map<string, string>();
  private readonly surrogates = new Map<string, Surrogate>();
  private readonly sites = new Map<string, string>();
  private readonly upgraded = new Set<string>();
  private readonly httpAllowed = new Set<string>();
  private readonly documentsAllowed = new Set<string>();
  private readonly gestures = new Map<number, number>();
  private readonly debounceRules;
  readonly hints = new ClientHints();

  constructor(
    session: Session,
    private readonly shield: ShieldService,
    private readonly hooks: DispatcherHooks,
    debounceFile: string,
  ) {
    this.debounceRules = loadDebounce(debounceFile);

    session.protocol.handle('bolt-res', (request) => {
      const found = this.surrogates.get(request.url.slice(SURROGATE_ORIGIN.length));
      if (!found || request.method !== 'GET') return new Response(null, { status: 404 });
      return new Response(new Uint8Array(found.body), {
        headers: { 'content-type': found.type, 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      });
    });

    session.webRequest.onBeforeRequest({ urls: URLS }, (details, callback) => {
      const started = process.hrtime.bigint();
      const type = details.resourceType;
      const url = details.url;
      const id = details.webContentsId;
      const main = type === 'mainFrame';
      this.stats.requests++;
      if (main) {
        if (!this.off.has(hostOf(url))) {
          const target = debounce(this.debounceRules, url);
          if (target) {
            this.stats.debounced++;
            callback({ redirectURL: target });
            return;
          }
        }
        const plain = upgradable(url);
        if (plain && !this.httpAllowed.has(plain.hostname)) {
          this.upgraded.add(plain.hostname);
          this.stats.upgraded++;
          plain.protocol = 'https:';
          callback({ redirectURL: plain.href });
          return;
        }
        if (id !== undefined) this.setTop(id, url);
      }
      const source = main ? url : (id !== undefined ? this.tops.get(id) : undefined) || details.referrer || url;
      if (source.startsWith('chrome-extension://')) {
        this.stats.skipped++;
        callback({});
        return;
      }
      if (id !== undefined ? this.disabled.has(id) : this.off.size > 0 && this.off.has(hostOf(source))) {
        this.stats.skipped++;
        callback({});
        return;
      }
      const verdict = this.shield.check(url, source, TYPES[type] ?? 'other', details.method.toLowerCase());
      let response: { cancel?: boolean; redirectURL?: string } = {};
      if (verdict !== 0) {
        const code = typeof verdict === 'number' ? verdict : verdict.code;
        if (code === REWRITE && typeof verdict !== 'number') {
          response = { redirectURL: verdict.target };
          this.stats.rewritten++;
        } else if (main) {
          if (!this.documentsAllowed.has(hostOf(url))) {
            response = { cancel: true };
            this.stats.documents++;
          }
        } else {
          const surrogate = code === REDIRECT && typeof verdict !== 'number' && type !== 'webSocket' ? this.surrogateFor(verdict.target) : null;
          if (surrogate) {
            response = { redirectURL: surrogate };
            this.stats.redirected++;
          } else if (code === BLOCK || code === REDIRECT) {
            response = { cancel: true };
            this.stats.blocked++;
          }
          if (id !== undefined && (response.cancel || response.redirectURL)) this.hooks.onBlocked(id);
        }
      }
      this.samples[this.sampleCount++ % SAMPLE_SIZE] = Number(process.hrtime.bigint() - started) / 1000;
      callback(response);
      if ((main || type === 'subFrame') && !response.cancel) this.hooks.onDocument(response.redirectURL ?? url);
    });

    session.webRequest.onBeforeSendHeaders({ urls: URLS }, (details, callback) => {
      const headers = details.requestHeaders;
      headers['Sec-GPC'] = '1';
      const id = details.webContentsId;
      if (this.hooks.onRange) {
        const range = headerKey(headers, 'range');
        if (range && !/^bytes=0-/i.test(headers[range] ?? '')) this.hooks.onRange(details.url);
      }
      const main = details.resourceType === 'mainFrame';
      this.hints.apply(details.url, main || id === undefined ? undefined : this.tops.get(id), headers);
      const top = !main && id !== undefined && !this.disabled.has(id) ? this.tops.get(id) : undefined;
      if (top && this.thirdParty(details.url, top)) {
        const cookie = headerKey(headers, 'cookie');
        if (cookie) {
          delete headers[cookie];
          this.stats.cookiesStripped++;
        }
        const referer = headerKey(headers, 'referer');
        if (referer) {
          try {
            const origin = `${new URL(headers[referer]!).origin}/`;
            if (headers[referer] !== origin) headers[referer] = origin;
          } catch {
            delete headers[referer];
          }
        }
      }
      callback({ requestHeaders: headers });
    });

    session.webRequest.onHeadersReceived({ urls: HTTP_URLS }, (details, callback) => {
      const id = details.webContentsId;
      const type = details.resourceType;
      const main = type === 'mainFrame';
      if (main) this.hints.learn(details.url, details.responseHeaders);
      if (id !== undefined && this.disabled.has(id)) {
        callback({});
        return;
      }
      const top = main ? details.url : id !== undefined ? this.tops.get(id) : undefined;
      let headers: Record<string, string[]> | null = null;
      if (!main && top && details.responseHeaders && this.thirdParty(details.url, top)) {
        const keys = Object.keys(details.responseHeaders).filter((key) => key.toLowerCase() === 'set-cookie');
        if (keys.length) {
          headers = { ...details.responseHeaders };
          for (const key of keys) delete headers[key];
          this.stats.cookiesStripped++;
        }
      }
      if (main || type === 'subFrame') {
        const source = top || details.referrer || details.url;
        const policy = this.shield.csp(details.url, source, main ? 'document' : 'subdocument');
        if (policy) {
          headers ??= { ...(details.responseHeaders ?? {}) };
          const key = headerKey(headers, 'content-security-policy') ?? 'Content-Security-Policy';
          headers[key] = [...(headers[key] ?? []), policy];
        }
      }
      callback(headers ? { responseHeaders: headers } : {});
    });
  }

  private surrogateFor(dataUrl: string): string | null {
    const known = this.surrogateIds.get(dataUrl);
    if (known) return SURROGATE_ORIGIN + known;
    const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
    if (!match || this.surrogates.size >= MAX_SURROGATES) return null;
    const id = randomUUID();
    this.surrogateIds.set(dataUrl, id);
    this.surrogates.set(id, { type: match[1]!, body: match[2] ? Buffer.from(match[3]!, 'base64') : Buffer.from(decodeURIComponent(match[3]!)) });
    return SURROGATE_ORIGIN + id;
  }

  siteOf(url: string): string {
    let host: string;
    try {
      host = new URL(url).hostname;
    } catch {
      return '';
    }
    let site = this.sites.get(host);
    if (site === undefined) {
      site = this.shield.site(`http://${host}/`) || host;
      if (this.sites.size >= MAX_SITES) this.sites.clear();
      this.sites.set(host, site);
    }
    return site;
  }

  thirdParty(url: string, top: string): boolean {
    const a = this.siteOf(url);
    return a !== '' && a !== this.siteOf(top);
  }

  setTop(webContentsId: number, url: string): void {
    this.tops.set(webContentsId, url);
    this.gestures.delete(webContentsId);
    if (this.off.has(hostOf(url))) this.disabled.add(webContentsId);
    else this.disabled.delete(webContentsId);
  }

  forget(webContentsId: number): void {
    this.tops.delete(webContentsId);
    this.disabled.delete(webContentsId);
    this.gestures.delete(webContentsId);
  }

  setOff(hosts: Iterable<string>): void {
    this.off = new Set(hosts);
    this.disabled.clear();
    for (const [id, url] of this.tops) if (this.off.has(hostOf(url))) this.disabled.add(id);
  }

  isOff(url: string): boolean {
    return this.off.has(hostOf(url));
  }

  noteGesture(webContentsId: number): void {
    this.gestures.set(webContentsId, Date.now());
  }

  popupAllowed(webContentsId: number, url: string, opener: string): boolean {
    if (this.disabled.has(webContentsId)) return true;
    const recent = Date.now() - (this.gestures.get(webContentsId) ?? 0) <= GESTURE_MS;
    const verdict = this.shield.check(url, opener, 'document', 'get');
    const listed = verdict === BLOCK || (typeof verdict === 'object' && verdict.code !== REWRITE);
    if (recent && !listed) return true;
    this.stats.popups++;
    return false;
  }

  allow(kind: 'http' | 'block', url: string): void {
    try {
      const host = new URL(url).hostname;
      if (kind === 'http') this.httpAllowed.add(host);
      else this.documentsAllowed.add(host.replace(/^www\./, ''));
    } catch {}
  }

  httpsFallback(url: string): string | null {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !this.upgraded.has(parsed.hostname)) return null;
      parsed.protocol = 'http:';
      return parsed.href;
    } catch {
      return null;
    }
  }

  timing(): { n: number; p50: number; p95: number; p99: number; max: number } | null {
    const n = Math.min(this.sampleCount, SAMPLE_SIZE);
    if (n === 0) return null;
    const sorted = Array.from(this.samples.subarray(0, n)).sort((a, b) => a - b);
    const at = (q: number) => +sorted[Math.min(n - 1, Math.floor(n * q))]!.toFixed(1);
    return { n, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) };
  }

  resetTiming(): void {
    this.sampleCount = 0;
  }
}
