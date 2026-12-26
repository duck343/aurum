import type { Session } from 'electron';
import type { DangerList } from './danger';
import { randomUUID } from 'node:crypto';
import type { BlockedHost } from '../../shared/types';
import type { ShieldRules, SiteShield } from '../shield-rules';
import { LAYER_COOKIES, LAYER_MAIN, type ShieldService } from './engine';
import { ClientHints } from './hints';
import { debounce, isIdentityProvider, isSignInPage, loadDebounce, upgradable } from './policy';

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
const SURROGATE_ORIGIN = 'aurum-res://r/';
const MAX_SURROGATES = 256;
const MAX_SITES = 4000;
const GESTURE_MS = 1000;
const MAX_BLOCKED_HOSTS = 200;
const NO_SCRIPT = "script-src 'none'";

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

export function layersOf(prefs: SiteShield): number {
  if (!prefs.on) return 0;
  return (prefs.ads ? LAYER_MAIN : 0) | (prefs.banners ? LAYER_COOKIES : 0);
}

export interface DispatcherHooks {
  onBlocked(webContentsId: number): void;
  onDocument(url: string, layers: number): void;
  onRange?(url: string): void;
}

export class Dispatcher {
  readonly stats = { requests: 0, blocked: 0, redirected: 0, rewritten: 0, skipped: 0, documents: 0, upgraded: 0, debounced: 0, cookiesStripped: 0, popups: 0, danger: 0 };
  private readonly samples = new Float64Array(SAMPLE_SIZE);
  private sampleCount = 0;
  private readonly tops = new Map<number, string>();
  private readonly prefs = new Map<number, SiteShield>();
  private readonly blockedHosts = new Map<number, Map<string, number>>();
  private readonly surrogateIds = new Map<string, string>();
  private readonly surrogates = new Map<string, Surrogate>();
  private readonly sites = new Map<string, string>();
  private readonly upgraded = new Set<string>();
  private readonly httpAllowed = new Set<string>();
  private readonly documentsAllowed = new Set<string>();
  private readonly gestures = new Map<number, number>();
  private readonly light = new Set<number>();
  private readonly traffic = new Map<number, { open: Set<number>; endedAt: number }>();
  private readonly debounceRules;
  readonly hints = new ClientHints();
  danger: DangerList | null = null;

  constructor(
    session: Session,
    private readonly shield: ShieldService,
    private readonly rules: ShieldRules,
    private readonly hooks: DispatcherHooks,
    debounceFile: string,
  ) {
    this.debounceRules = loadDebounce(debounceFile);
    rules.onChange(() => {
      for (const [id, url] of this.tops) this.prefs.set(id, rules.forUrl(url));
    });

    session.protocol.handle('aurum-res', (request) => {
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
      if (id !== undefined && (type === 'xhr' || type === 'script')) this.traffic.get(id)?.open.add(details.id);
      if (id !== undefined && this.light.has(id) && (type === 'image' || type === 'media' || type === 'font')) {
        callback({ cancel: true });
        return;
      }
      if ((main || type === 'subFrame') && this.danger?.check(url)) {
        this.stats.danger++;
        callback({ cancel: true });
        return;
      }
      const own = main ? this.rules.forUrl(url) : null;
      if (own) {
        if (own.on && own.params) {
          const target = debounce(this.debounceRules, url);
          if (target) {
            this.stats.debounced++;
            callback({ redirectURL: target });
            return;
          }
        }
        const plain = own.on && own.https ? upgradable(url) : null;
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
      if (isSignInPage(source)) {
        this.stats.skipped++;
        callback({});
        if (main || type === 'subFrame') this.hooks.onDocument(url, 0);
        return;
      }
      const prefs = own ?? this.prefsFor(id, source);
      if (prefs.on && prefs.scripts && type === 'script') {
        this.stats.blocked++;
        if (id !== undefined) {
          this.record(id, url);
          this.hooks.onBlocked(id);
        }
        callback({ cancel: true });
        return;
      }
      const layers = layersOf(prefs);
      if (layers === 0) {
        this.stats.skipped++;
        callback({});
        if (main || type === 'subFrame') this.hooks.onDocument(url, 0);
        return;
      }
      const verdict = this.shield.check(url, source, TYPES[type] ?? 'other', details.method.toLowerCase(), layers);
      let response: { cancel?: boolean; redirectURL?: string } = {};
      if (verdict !== 0) {
        const code = typeof verdict === 'number' ? verdict : verdict.code;
        if (code === REWRITE && typeof verdict !== 'number') {
          if (prefs.params) {
            response = { redirectURL: verdict.target };
            this.stats.rewritten++;
          }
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
          if (id !== undefined && (response.cancel || response.redirectURL)) {
            this.record(id, url);
            this.hooks.onBlocked(id);
          }
        }
      }
      this.samples[this.sampleCount++ % SAMPLE_SIZE] = Number(process.hrtime.bigint() - started) / 1000;
      callback(response);
      if ((main || type === 'subFrame') && !response.cancel) this.hooks.onDocument(response.redirectURL ?? url, layers);
    });

    const ended = (details: { id: number; webContentsId?: number }) => {
      const traffic = details.webContentsId !== undefined ? this.traffic.get(details.webContentsId) : undefined;
      if (traffic?.open.delete(details.id)) traffic.endedAt = Date.now();
    };
    session.webRequest.onCompleted({ urls: URLS }, ended);
    session.webRequest.onErrorOccurred({ urls: URLS }, ended);

    session.webRequest.onBeforeSendHeaders({ urls: URLS }, (details, callback) => {
      const headers = details.requestHeaders;
      const id = details.webContentsId;
      if (this.hooks.onRange) {
        const range = headerKey(headers, 'range');
        if (range && !/^bytes=0-/i.test(headers[range] ?? '')) this.hooks.onRange(details.url);
      }
      const main = details.resourceType === 'mainFrame';
      this.hints.apply(details.url, main || id === undefined ? undefined : this.tops.get(id), headers);
      const top = !main && id !== undefined ? this.tops.get(id) : undefined;
      if (isSignInPage(main ? details.url : top ?? '')) {
        callback({ requestHeaders: headers });
        return;
      }
      headers['Sec-GPC'] = '1';
      const prefs = top ? this.prefsFor(id, top) : null;
      if (top && prefs?.on && prefs.cookies && this.thirdParty(details.url, top) && !isIdentityProvider(details.url)) {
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
      const top = main ? details.url : id !== undefined ? this.tops.get(id) : undefined;
      const prefs = main ? this.rules.forUrl(details.url) : this.prefsFor(id, top || details.referrer || details.url);
      if (!prefs.on || isSignInPage(top ?? '')) {
        callback({});
        return;
      }
      let headers: Record<string, string[]> | null = null;
      if (!main && top && prefs.cookies && details.responseHeaders && this.thirdParty(details.url, top) && !isIdentityProvider(details.url)) {
        const keys = Object.keys(details.responseHeaders).filter((key) => key.toLowerCase() === 'set-cookie');
        if (keys.length) {
          headers = { ...details.responseHeaders };
          for (const key of keys) delete headers[key];
          this.stats.cookiesStripped++;
        }
      }
      if (main || type === 'subFrame') {
        const source = top || details.referrer || details.url;
        const layers = layersOf(prefs);
        const found = layers ? this.shield.csp(details.url, source, main ? 'document' : 'subdocument', layers) : null;
        const policy = prefs.scripts ? (found ? `${found}, ${NO_SCRIPT}` : NO_SCRIPT) : found;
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
    this.prefs.set(webContentsId, this.rules.forUrl(url));
    this.blockedHosts.delete(webContentsId);
    this.gestures.delete(webContentsId);
  }

  lighten(webContentsId: number, on: boolean): void {
    if (on) this.light.add(webContentsId);
    else this.light.delete(webContentsId);
  }

  watchTraffic(webContentsId: number): void {
    this.traffic.set(webContentsId, { open: new Set(), endedAt: 0 });
  }

  trafficQuiet(webContentsId: number, ms: number): boolean {
    const traffic = this.traffic.get(webContentsId);
    return traffic !== undefined && traffic.open.size === 0 && Date.now() - traffic.endedAt >= ms;
  }

  forget(webContentsId: number): void {
    this.traffic.delete(webContentsId);
    this.tops.delete(webContentsId);
    this.prefs.delete(webContentsId);
    this.blockedHosts.delete(webContentsId);
    this.gestures.delete(webContentsId);
  }

  private prefsFor(id: number | undefined, fallback: string): SiteShield {
    return (id !== undefined ? this.prefs.get(id) : undefined) ?? this.rules.forUrl(fallback);
  }

  private record(id: number, url: string): void {
    const host = hostOf(url);
    if (!host) return;
    let hosts = this.blockedHosts.get(id);
    if (!hosts) {
      hosts = new Map();
      this.blockedHosts.set(id, hosts);
    }
    if (!hosts.has(host) && hosts.size >= MAX_BLOCKED_HOSTS) return;
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
  }

  blocked(webContentsId: number): BlockedHost[] {
    return [...(this.blockedHosts.get(webContentsId) ?? [])].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
  }

  prefsForUrl(url: string): SiteShield {
    return this.rules.forUrl(url);
  }

  isOff(url: string): boolean {
    return !this.rules.forUrl(url).on;
  }

  noteGesture(webContentsId: number): void {
    this.gestures.set(webContentsId, Date.now());
  }

  popupAllowed(webContentsId: number, url: string, opener: string): boolean {
    const prefs = this.prefsFor(webContentsId, opener);
    if (!prefs.on || !prefs.popups) return true;
    const recent = Date.now() - (this.gestures.get(webContentsId) ?? 0) <= GESTURE_MS;
    const verdict = this.shield.check(url, opener, 'document', 'get', LAYER_MAIN);
    const listed = verdict === BLOCK || (typeof verdict === 'object' && verdict.code !== REWRITE);
    if (recent && !listed) return true;
    this.stats.popups++;
    return false;
  }

  dangerous(url: string): boolean {
    return this.danger?.wasBlocked(url) ?? false;
  }

  allow(kind: 'http' | 'block' | 'danger', url: string): void {
    if (kind === 'danger') {
      this.danger?.allow(url);
      return;
    }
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
