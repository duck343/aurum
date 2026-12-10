import type { WebContents } from 'electron';
import type { PermissionAsk, PermissionKind, SitePermission } from '../shared/types';
import { readJson, writeJson } from './store';
import { siteOf } from '../shared/site';

const FILE = 'site-permissions.json';
export const PERMISSION_KINDS: PermissionKind[] = ['camera', 'microphone', 'location', 'notifications'];
const KINDS = PERMISSION_KINDS;

type Decision = 'allow' | 'block';

interface Pending {
  ask: PermissionAsk;
  callbacks: Array<(granted: boolean) => void>;
  cleanup: () => void;
}

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return parsed.origin;
    if (parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) return parsed.origin;
  } catch {}
  return null;
}

const DELEGABLE: PermissionKind[] = ['camera', 'microphone', 'location'];

function siteOrigin(kinds: PermissionKind[], requesting: string | undefined, topUrl: string): string | null {
  const origin = originOf(requesting);
  const top = originOf(topUrl);
  if (!origin || !top) return null;
  if (origin === top) return top;
  return kinds.every((kind) => DELEGABLE.includes(kind)) ? top : null;
}

export function kindsFor(permission: string, details: { mediaTypes?: string[]; mediaType?: string }): PermissionKind[] | null {
  if (permission === 'geolocation') return ['location'];
  if (permission === 'notifications') return ['notifications'];
  if (permission !== 'media') return null;
  const types = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : []);
  const kinds: PermissionKind[] = [];
  if (types.includes('video')) kinds.push('camera');
  if (types.includes('audio')) kinds.push('microphone');
  return kinds.length ? kinds : null;
}

export class SitePermissions {
  defaults: Record<PermissionKind, 'ask' | 'block'> = { camera: 'ask', microphone: 'ask', location: 'ask', notifications: 'ask' };
  private readonly decisions: Record<string, Partial<Record<PermissionKind, Decision>>>;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(private readonly onChange: (webContentsId: number) => void) {
    const raw = readJson<Record<string, Record<string, string>>>(FILE, {});
    this.decisions = {};
    for (const kind of KINDS) if (raw.defaults?.[kind] === 'block') this.defaults[kind] = 'block';
    for (const [origin, entry] of Object.entries(raw)) {
      if (!originOf(origin) || !entry || typeof entry !== 'object') continue;
      const clean: Partial<Record<PermissionKind, Decision>> = {};
      for (const kind of KINDS) if (entry[kind] === 'allow' || entry[kind] === 'block') clean[kind] = entry[kind] as Decision;
      if (Object.keys(clean).length) this.decisions[origin] = clean;
    }
  }

  check(contents: WebContents | null, permission: string, requestingOrigin: string, details: { mediaType?: string; isMainFrame?: boolean; embeddingOrigin?: string }): boolean | null {
    const kinds = kindsFor(permission, details);
    if (!kinds) return null;
    if (!contents) return false;
    const origin = siteOrigin(kinds, requestingOrigin, contents.getURL());
    if (!origin) return false;
    return kinds.every((kind) => this.decisions[origin]?.[kind] === 'allow');
  }

  request(contents: WebContents, permission: string, details: { mediaTypes?: string[]; requestingUrl?: string; isMainFrame?: boolean }, callback: (granted: boolean) => void): boolean {
    const kinds = kindsFor(permission, details);
    if (!kinds) return false;
    const origin = siteOrigin(kinds, details.requestingUrl, contents.getURL());
    if (!origin) {
      callback(false);
      return true;
    }
    if (originOf(details.requestingUrl) !== origin) {
      void this.delegated(contents, details.requestingUrl ?? '', kinds).then((allowed) => {
        if (!allowed || contents.isDestroyed()) callback(false);
        else this.proceed(contents, origin, kinds, callback);
      });
      return true;
    }
    this.proceed(contents, origin, kinds, callback);
    return true;
  }

  private async delegated(contents: WebContents, requestingUrl: string, kinds: PermissionKind[]): Promise<boolean> {
    const origin = originOf(requestingUrl);
    const top = contents.mainFrame;
    const frame = top.framesInSubtree.find((item) => item !== top && originOf(item.url) === origin);
    if (!origin || !frame || frame.parent !== top) return false;
    const wanted = kinds.map((kind) => (kind === 'location' ? 'geolocation' : kind));
    const code = `(() => { const o = ${JSON.stringify(origin)}; const want = ${JSON.stringify(wanted)}; return Array.from(document.querySelectorAll('iframe')).some((f) => { try { if (new URL(f.src, location.href).origin !== o) return false; const a = (f.getAttribute('allow') || '').toLowerCase(); return want.every((w) => a.split(';').some((part) => part.trim().split(/\s+/)[0] === w)); } catch (e) { return false; } }); })()`;
    try {
      return (await top.executeJavaScript(code)) === true;
    } catch {
      return false;
    }
  }

  private proceed(contents: WebContents, origin: string, kinds: PermissionKind[], callback: (granted: boolean) => void): void {
    const stored = this.decisions[origin] ?? {};
    if (kinds.some((kind) => stored[kind] === 'block' || (!stored[kind] && this.defaults[kind] === 'block'))) {
      callback(false);
      return;
    }
    const open = kinds.filter((kind) => stored[kind] !== 'allow');
    if (!open.length) {
      callback(true);
      return;
    }
    const current = this.pending.get(contents.id);
    if (current && current.ask.origin === origin) {
      for (const kind of open) if (!current.ask.kinds.includes(kind)) current.ask.kinds.push(kind);
      current.callbacks.push(callback);
      this.onChange(contents.id);
      return;
    }
    if (current) this.settle(contents.id, false);
    const id = contents.id;
    const drop = () => this.settle(id, false);
    const onNavigate = (event: { isMainFrame?: boolean; isSameDocument?: boolean }) => {
      if (event.isMainFrame && !event.isSameDocument) drop();
    };
    contents.once('destroyed', drop);
    contents.on('did-start-navigation', onNavigate);
    const cleanup = () => {
      if (contents.isDestroyed()) return;
      contents.off('destroyed', drop);
      contents.off('did-start-navigation', onNavigate);
    };
    this.pending.set(id, { ask: { id: this.nextId++, origin, kinds: open }, callbacks: [callback], cleanup });
    this.onChange(contents.id);
  }

  askFor(webContentsId: number | undefined): PermissionAsk | null {
    if (webContentsId === undefined) return null;
    const entry = this.pending.get(webContentsId);
    return entry ? { ...entry.ask, kinds: [...entry.ask.kinds] } : null;
  }

  answer(webContentsId: number, id: number, choice: 'allow' | 'block' | 'dismiss', keep = true): void {
    const entry = this.pending.get(webContentsId);
    if (!entry || entry.ask.id !== id) return;
    if (choice !== 'dismiss' && keep) {
      const site = (this.decisions[entry.ask.origin] ??= {});
      for (const kind of entry.ask.kinds) site[kind] = choice;
      this.save();
    }
    this.settle(webContentsId, choice === 'allow');
  }

  forget(webContentsId: number): void {
    this.settle(webContentsId, false);
  }

  forSite(url: string): SitePermission[] {
    const origin = originOf(url);
    const site = origin ? this.decisions[origin] : undefined;
    return site ? KINDS.filter((kind) => site[kind]).map((kind) => ({ kind, decision: site[kind]! })) : [];
  }

  undecided(url: string): PermissionKind[] {
    const origin = originOf(url);
    if (!origin) return [];
    const site = this.decisions[origin] ?? {};
    return KINDS.filter((kind) => !site[kind] && this.defaults[kind] === 'ask');
  }

  reset(url: string): void {
    const origin = originOf(url);
    if (!origin || !this.decisions[origin]) return;
    delete this.decisions[origin];
    this.save();
  }

  entries(): Array<[string, Partial<Record<PermissionKind, Decision>>]> {
    return Object.entries(this.decisions).map(([origin, choices]) => [origin, { ...choices }]);
  }

  setDefault(kind: unknown, choice: unknown): boolean {
    if (!KINDS.includes(kind as PermissionKind) || (choice !== 'ask' && choice !== 'block')) return false;
    this.defaults[kind as PermissionKind] = choice;
    this.save();
    return true;
  }

  clear(site?: string): void {
    for (const origin of Object.keys(this.decisions)) if (!site || siteOf(origin) === site) delete this.decisions[origin];
    for (const [id, entry] of this.pending) if (!site || siteOf(entry.ask.origin) === site) this.settle(id, false);
    this.save();
  }

  setSite(site: string, kind: PermissionKind, choice: 'ask' | Decision): void {
    const origins = new Set([`https://${site}`, `https://www.${site}`, ...Object.keys(this.decisions).filter((origin) => siteOf(origin) === site)]);
    for (const origin of origins) {
      if (!originOf(origin)) continue;
      if (choice === 'ask') {
        delete this.decisions[origin]?.[kind];
        if (!Object.keys(this.decisions[origin] ?? {}).length) delete this.decisions[origin];
      } else {
        (this.decisions[origin] ??= {})[kind] = choice;
      }
    }
    this.save();
  }

  private save(): void {
    writeJson(FILE, { ...this.decisions, defaults: this.defaults });
  }

  private settle(webContentsId: number, granted: boolean): void {
    const entry = this.pending.get(webContentsId);
    if (!entry) return;
    this.pending.delete(webContentsId);
    entry.cleanup();
    for (const callback of entry.callbacks) callback(granted);
    this.onChange(webContentsId);
  }
}
