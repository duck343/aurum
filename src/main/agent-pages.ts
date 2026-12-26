import { WebContentsView, type Session, type WebContents } from 'electron';
import path from 'node:path';
import { AGENT_PAGE_ARG, type PageCalm } from '../shared/page';
import { realInputWithin } from './real-input';

const WORLD = 1002;
const MAX_URLS = 50;
const MAX_PARALLEL = 8;
const MAX_VALUE = 200000;

export const agentContents = new Set<number>();

const DRIVEN_HOLD_MS = 5 * 60 * 1000;
const driven = new Map<number, number>();
const CLEAR_PASSWORDS = `(() => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  for (const field of document.querySelectorAll('input[type=password]')) {
    if (!field.value) continue;
    if (setter) setter.call(field, '');
    else field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
})()`;

const AGENT_QUIET_MS = 2500;
const CLICK_WINDOW_MS = 1500;
const PASSIVE = new Set(['tabs', 'windows', 'fetch']);
const scripted = new Set<number>();
let working = 0;
let workedAt = 0;

export function agentDrives(id: number): boolean {
  return agentContents.has(id) || driven.has(id) || scripted.has(id);
}

export function userMayPick(id: number): boolean {
  if (!agentDrives(id)) return true;
  if (agentContents.has(id) || scripted.has(id)) return false;
  if (working > 0 || Date.now() - workedAt < AGENT_QUIET_MS) return false;
  return realInputWithin(id, CLICK_WINDOW_MS);
}

export function releaseAgent(wc: WebContents): void {
  if (working === 0 && !agentContents.has(wc.id)) driven.delete(wc.id);
}

export function noteScript(wc: WebContents): void {
  const id = wc.id;
  if (scripted.has(id)) return;
  scripted.add(id);
  const clean = () => {
    scripted.delete(id);
    if (!wc.isDestroyed()) wc.off('did-navigate', clean);
  };
  wc.on('did-navigate', clean);
  wc.once('destroyed', clean);
}

export function watchAgent<T extends Record<string, (params: Record<string, unknown>) => Promise<unknown>>>(handlers: T): T {
  const out: Record<string, (params: Record<string, unknown>) => Promise<unknown>> = {};
  for (const [name, run] of Object.entries(handlers)) {
    out[name] = PASSIVE.has(name) ? run : async (params) => {
      working++;
      try {
        return await run(params);
      } finally {
        working--;
        workedAt = Date.now();
      }
    };
  }
  return out as T;
}

export function noteAgent(wc: WebContents): boolean {
  const id = wc.id;
  const fresh = !driven.has(id);
  driven.set(id, Date.now());
  if (fresh) {
    const release = () => {
      if (Date.now() - (driven.get(id) ?? 0) <= DRIVEN_HOLD_MS) return;
      driven.delete(id);
      wc.off('did-navigate', release);
    };
    wc.on('did-navigate', release);
    wc.once('destroyed', () => driven.delete(id));
  }
  return fresh;
}

export async function clearPasswordFields(wc: WebContents): Promise<void> {
  if (wc.isDestroyed()) return;
  await Promise.all(wc.mainFrame.framesInSubtree.map((frame) => frame.executeJavaScript(CLEAR_PASSWORDS).catch(() => {})));
}

export interface AgentDispatcher {
  lighten(webContentsId: number, on: boolean): void;
  watchTraffic(webContentsId: number): void;
  trafficQuiet(webContentsId: number, ms: number): boolean;
  forget(webContentsId: number): void;
}

export interface FetchOptions {
  extract: 'text' | 'links' | 'html' | 'none';
  evaluate: string | null;
  waitText: string | null;
  light: boolean;
  timeoutMs: number;
  maxChars: number;
  parallel: number;
}

export interface FetchResult {
  url: string;
  final?: string;
  title?: string;
  status?: number;
  ms: number;
  text?: string;
  length?: number;
  links?: Array<{ text: string; href: string }>;
  html?: string;
  value?: unknown;
  error?: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const STEADY_MS = 400;
const CALM_MS = 300;
const POLL_MS = 50;
const TRAFFIC_GAP_MS = 100;
const PRELOAD_WORLD = 999;
const PROBE = 'globalThis.aurumCalm()';

function extractScript(extract: FetchOptions['extract'], maxChars: number): string {
  return `(() => {
    const out = { title: document.title, url: location.href };
    if (${JSON.stringify(extract)} === 'text') {
      const raw = (document.body ? document.body.innerText : '') || '';
      const text = raw.replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim();
      out.text = text.slice(0, ${maxChars});
      out.length = text.length;
    } else if (${JSON.stringify(extract)} === 'links') {
      const seen = new Set();
      out.links = [];
      for (const a of document.querySelectorAll('a[href]')) {
        const href = a.href;
        if (!/^https?:/i.test(href) || seen.has(href)) continue;
        seen.add(href);
        out.links.push({ text: String(a.innerText || a.getAttribute('aria-label') || a.title || '').replace(/\\s+/g, ' ').trim().slice(0, 120), href });
        if (out.links.length >= 500) break;
      }
    } else if (${JSON.stringify(extract)} === 'html') {
      const html = document.documentElement.outerHTML;
      out.html = html.slice(0, ${maxChars});
      out.length = html.length;
    }
    return out;
  })()`;
}

function evaluateScript(expression: string): string {
  return `(async () => {
    const value = await (async () => (${expression}))();
    const seen = new WeakSet();
    const json = JSON.stringify(value === undefined ? null : value, (key, item) => {
      if (item instanceof Element) return item.outerHTML.slice(0, 2000);
      if (item instanceof NodeList || item instanceof HTMLCollection) return Array.from(item);
      if (typeof item === 'object' && item !== null) {
        if (seen.has(item)) return '[circular]';
        seen.add(item);
      }
      return item;
    });
    return json === undefined ? 'null' : json;
  })()`;
}

function allowedUrl(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
  } catch {
    throw new Error(`Keine gueltige Adresse: ${input}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error(`Nur http- und https-Adressen: ${input}`);
  return parsed.href;
}

export class AgentPages {
  private running = 0;

  constructor(
    private readonly session: Session,
    private readonly dispatcher: AgentDispatcher,
  ) {}

  get active(): number {
    return this.running;
  }

  async fetch(urls: string[], options: FetchOptions): Promise<FetchResult[]> {
    if (urls.length === 0) throw new Error('urls fehlt');
    if (urls.length > MAX_URLS) throw new Error(`Hoechstens ${MAX_URLS} Adressen pro Aufruf`);
    const results: FetchResult[] = new Array(urls.length);
    let next = 0;
    const worker = async () => {
      while (next < urls.length) {
        const index = next++;
        results[index] = await this.one(urls[index], options);
      }
    };
    const parallel = Math.max(1, Math.min(options.parallel, MAX_PARALLEL, urls.length));
    await Promise.all(Array.from({ length: parallel }, worker));
    return results;
  }

  private async one(input: string, options: FetchOptions): Promise<FetchResult> {
    const started = Date.now();
    let url: string;
    try {
      url = allowedUrl(input.trim());
    } catch (error) {
      return { url: input, ms: 0, error: (error as Error).message };
    }
    const view = new WebContentsView({
      webPreferences: {
        session: this.session,
        preload: path.join(__dirname, '..', 'preload', 'page.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: true,
        webviewTag: false,
        safeDialogs: true,
        spellcheck: false,
        backgroundThrottling: false,
        additionalArguments: [AGENT_PAGE_ARG],
        autoplayPolicy: 'document-user-activation-required',
      },
    });
    const wc = view.webContents;
    const id = wc.id;
    agentContents.add(id);
    this.running++;
    let status: number | undefined;
    let failure: string | undefined;
    try {
      wc.setAudioMuted(true);
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-prevent-unload', (event) => event.preventDefault());
      wc.on('did-navigate', (_event, _url, code) => {
        status = code;
      });
      wc.on('did-fail-load', (_event, code, description, _url, main) => {
        if (main && code !== -3) failure = `${description} (${code})`;
      });
      this.dispatcher.lighten(id, options.light);
      this.dispatcher.watchTraffic(id);
      view.setBounds({ x: 0, y: 0, width: 1280, height: 900 });
      const deadline = started + options.timeoutMs;
      const loaded = wc.loadURL(url).then(
        () => true,
        () => true,
      );
      await Promise.race([loaded, sleep(options.timeoutMs)]);
      if (failure) return { url, final: wc.getURL() || url, status, ms: Date.now() - started, error: failure };
      const found = await this.settle(wc, options.waitText, deadline);
      const out: FetchResult = { url, ms: 0, status };
      if (!found) out.error = `Text "${options.waitText}" nicht erschienen`;
      const page = (await Promise.race([
        wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: extractScript(options.extract, options.maxChars) }], true),
        sleep(Math.max(2000, deadline - Date.now())).then(() => null),
      ])) as Record<string, unknown> | null;
      if (!page) return { url, final: wc.getURL(), status, ms: Date.now() - started, error: 'Zeitlimit beim Auslesen' };
      out.final = String(page.url ?? wc.getURL());
      out.title = String(page.title ?? '');
      if (typeof page.text === 'string') out.text = page.text;
      if (typeof page.html === 'string') out.html = page.html;
      if (typeof page.length === 'number') out.length = page.length;
      if (Array.isArray(page.links)) out.links = page.links as FetchResult['links'];
      if (options.evaluate) {
        try {
          const json = (await Promise.race([
            wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: evaluateScript(options.evaluate) }], true),
            sleep(Math.max(3000, deadline - Date.now())).then(() => {
              throw new Error('Zeitlimit beim Ausfuehren');
            }),
          ])) as string;
          out.value = json.length > MAX_VALUE ? `${json.slice(0, MAX_VALUE)} [gekuerzt]` : JSON.parse(json);
        } catch (error) {
          out.error = `eval: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      if (wc.getURL().startsWith('app://aurum/pages/')) out.error = out.error ?? 'Seite wurde von Aurum blockiert oder ist nicht erreichbar';
      out.ms = Date.now() - started;
      return out;
    } catch (error) {
      return { url, ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.running--;
      agentContents.delete(id);
      this.dispatcher.lighten(id, false);
      this.dispatcher.forget(id);
      if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
    }
  }

  private async settle(wc: WebContents, waitText: string | null, deadline: number): Promise<boolean> {
    const remaining = () => deadline - Date.now();
    if (!wc.isDestroyed() && wc.isLoading() && remaining() > 0) {
      await Promise.race([new Promise<void>((resolve) => wc.once('did-stop-loading', () => resolve())), sleep(remaining())]);
    }
    const probe = waitText
      ? `(document.body ? document.body.innerText : '').toLowerCase().includes(${JSON.stringify(waitText.toLowerCase())})`
      : PROBE;
    const loadedAt = Date.now();
    const calm = loadedAt + 3000;
    let last = -1;
    let steadySince = loadedAt;
    while (!wc.isDestroyed() && remaining() > 0 && (waitText || Date.now() < calm)) {
      let value: unknown;
      try {
        value = await wc.executeJavaScriptInIsolatedWorld(waitText ? WORLD : PRELOAD_WORLD, [{ code: probe }], false);
      } catch {
        value = null;
      }
      if (waitText) {
        if (value === true) return true;
      } else {
        const page = value as PageCalm | null;
        const size = page?.size ?? -1;
        const now = Date.now();
        if (size !== last) steadySince = now;
        last = size;
        if (page && size > 0) {
          if (now - steadySince >= STEADY_MS) return true;
          const settled = page.inert || (page.quietMs >= CALM_MS && now - loadedAt >= TRAFFIC_GAP_MS);
          if (settled && this.dispatcher.trafficQuiet(wc.id, TRAFFIC_GAP_MS)) return true;
        }
      }
      await sleep(waitText ? 250 : POLL_MS);
    }
    return !waitText;
  }
}
