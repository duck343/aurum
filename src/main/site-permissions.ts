import type { WebContents } from 'electron';
import type { PermissionAsk, PermissionKind, SitePermission } from '../shared/types';
import { readJson, writeJson } from './store';

const FILE = 'site-permissions.json';
const KINDS: PermissionKind[] = ['camera', 'microphone', 'location', 'notifications'];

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
  private readonly decisions: Record<string, Partial<Record<PermissionKind, Decision>>>;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(private readonly onChange: (webContentsId: number) => void) {
    const raw = readJson<Record<string, Record<string, string>>>(FILE, {});
    this.decisions = {};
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
    const origin = originOf(requestingOrigin);
    if (!origin || !contents) return false;
    const top = originOf(contents.getURL());
    if (top !== origin) return false;
    return kinds.every((kind) => this.decisions[origin]?.[kind] === 'allow');
  }

  request(contents: WebContents, permission: string, details: { mediaTypes?: string[]; requestingUrl?: string; isMainFrame?: boolean }, callback: (granted: boolean) => void): boolean {
    const kinds = kindsFor(permission, details);
    if (!kinds) return false;
    const origin = originOf(details.requestingUrl);
    const top = originOf(contents.getURL());
    if (!origin || origin !== top) {
      callback(false);
      return true;
    }
    const stored = this.decisions[origin] ?? {};
    if (kinds.some((kind) => stored[kind] === 'block')) {
      callback(false);
      return true;
    }
    const open = kinds.filter((kind) => stored[kind] !== 'allow');
    if (!open.length) {
      callback(true);
      return true;
    }
    const current = this.pending.get(contents.id);
    if (current && current.ask.origin === origin) {
      for (const kind of open) if (!current.ask.kinds.includes(kind)) current.ask.kinds.push(kind);
      current.callbacks.push(callback);
      this.onChange(contents.id);
      return true;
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
    return true;
  }

  askFor(webContentsId: number | undefined): PermissionAsk | null {
    if (webContentsId === undefined) return null;
    const entry = this.pending.get(webContentsId);
    return entry ? { ...entry.ask, kinds: [...entry.ask.kinds] } : null;
  }

  answer(webContentsId: number, id: number, choice: 'allow' | 'block' | 'dismiss'): void {
    const entry = this.pending.get(webContentsId);
    if (!entry || entry.ask.id !== id) return;
    if (choice !== 'dismiss') {
      const site = (this.decisions[entry.ask.origin] ??= {});
      for (const kind of entry.ask.kinds) site[kind] = choice;
      writeJson(FILE, this.decisions);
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
    return KINDS.filter((kind) => !site[kind]);
  }

  reset(url: string): void {
    const origin = originOf(url);
    if (!origin || !this.decisions[origin]) return;
    delete this.decisions[origin];
    writeJson(FILE, this.decisions);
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
