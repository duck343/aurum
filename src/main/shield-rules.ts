import { SHIELD_DEFAULTS, SHIELD_KEYS, type ShieldKey, type ShieldPrefs } from '../shared/types';
import { readJson, writeJson } from './store';

const FILE = 'shields.json';
const MAX_SITES = 4000;

interface Saved {
  off?: unknown;
  sites?: unknown;
  defaults?: unknown;
}

export function siteKey(url: string): string {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

function clean(value: unknown): Partial<ShieldPrefs> {
  const out: Partial<ShieldPrefs> = {};
  if (!value || typeof value !== 'object') return out;
  for (const key of SHIELD_KEYS) {
    const item = (value as Record<string, unknown>)[key];
    if (typeof item === 'boolean') out[key] = item;
  }
  return out;
}

export interface SiteShield extends ShieldPrefs {
  on: boolean;
}

export class ShieldRules {
  readonly off: Set<string>;
  readonly sites = new Map<string, Partial<ShieldPrefs>>();
  defaults: ShieldPrefs;
  version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly persist = true) {
    const saved = persist ? readJson<Saved>(FILE, {}) : {};
    this.off = new Set(Array.isArray(saved.off) ? saved.off.filter((item): item is string => typeof item === 'string') : []);
    this.defaults = { ...SHIELD_DEFAULTS, ...clean(saved.defaults) };
    if (saved.sites && typeof saved.sites === 'object') {
      for (const [host, value] of Object.entries(saved.sites as Record<string, unknown>)) {
        const prefs = clean(value);
        if (host && Object.keys(prefs).length) this.sites.set(host, prefs);
      }
    }
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  forHost(host: string): SiteShield {
    const own = host ? this.sites.get(host) : undefined;
    return { ...this.defaults, ...own, on: !host || !this.off.has(host) };
  }

  forUrl(url: string): SiteShield {
    return this.forHost(siteKey(url));
  }

  custom(host: string): ShieldKey[] {
    return Object.keys(this.sites.get(host) ?? {}) as ShieldKey[];
  }

  setOn(host: string, on: boolean): void {
    if (!host) return;
    if (on) this.off.delete(host);
    else this.off.add(host);
    this.changed();
  }

  set(host: string, key: ShieldKey, value: boolean): void {
    if (!host || !SHIELD_KEYS.includes(key)) return;
    const own = { ...this.sites.get(host) };
    if (value === this.defaults[key]) delete own[key];
    else own[key] = value;
    this.sites.delete(host);
    if (Object.keys(own).length) this.sites.set(host, own);
    while (this.sites.size > MAX_SITES) this.sites.delete(this.sites.keys().next().value!);
    this.changed();
  }

  setDefault(key: ShieldKey, value: boolean): void {
    if (!SHIELD_KEYS.includes(key)) return;
    this.defaults = { ...this.defaults, [key]: value };
    for (const [host, own] of this.sites) {
      if (own[key] === value) {
        delete own[key];
        if (!Object.keys(own).length) this.sites.delete(host);
      }
    }
    this.changed();
  }

  reset(host: string): void {
    const had = this.sites.delete(host);
    const wasOff = this.off.delete(host);
    if (had || wasOff) this.changed();
  }

  resetAll(): void {
    this.sites.clear();
    this.off.clear();
    this.defaults = { ...SHIELD_DEFAULTS };
    this.changed();
  }

  resetDefaults(): void {
    this.defaults = { ...SHIELD_DEFAULTS };
    this.changed();
  }

  private changed(): void {
    this.version++;
    if (this.persist) writeJson(FILE, { off: [...this.off], sites: Object.fromEntries(this.sites), defaults: this.defaults });
    for (const listener of this.listeners) listener();
  }
}
