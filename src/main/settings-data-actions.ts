import { siteOf, validSite } from '../shared/site';
import { SHIELD_KEYS, type ClearKind, type PermissionKind, type ShieldKey, type SiteClearKind } from '../shared/types';
import type { Hub } from './hub';
import { PERMISSION_KINDS, type SitePermissions } from './site-permissions';
import type { SiteData } from './site-data';

const SITE_KINDS: SiteClearKind[] = ['cache', 'cookies', 'storage', 'history', 'permissions', 'zoom', 'shields'];
const CLEAR_KINDS: ClearKind[] = ['history', 'downloads', 'cookies', 'storage', 'cache', 'permissions', 'zoom', 'closed'];
const RANGES: Record<string, number> = { hour: 3600000, day: 86400000, week: 7 * 86400000, month: 30 * 86400000, all: 0 };

function parse(arg: unknown, keys: string[]): Record<string, unknown> | null {
  if (typeof arg !== 'string' || arg.length > 65536) return null;
  try {
    const raw = JSON.parse(arg);
    return raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).every((key) => keys.includes(key)) ? raw : null;
  } catch {
    return null;
  }
}

function kinds<T extends string>(raw: unknown, allowed: T[]): raw is T[] {
  return Array.isArray(raw) && raw.length > 0 && raw.every((kind) => allowed.includes(kind));
}

export async function settingsDataAction(name: unknown, arg: unknown, hub: Hub, permissions: SitePermissions, sites: SiteData): Promise<boolean | null> {
  if (name === 'downloads-clear') {
    if (arg !== undefined && arg !== '') return false;
    hub.downloads.clearFinished();
    hub.pushAll();
    return true;
  }
  if (name === 'data-clear') {
    const raw = parse(arg, ['range', 'kinds', 'except']);
    if (!raw || typeof raw.range !== 'string' || !Object.hasOwn(RANGES, raw.range) || !kinds(raw.kinds, CLEAR_KINDS)) return false;
    if (raw.except !== undefined && (!Array.isArray(raw.except) || raw.except.length > 500 || !raw.except.every(validSite))) return false;
    const duration = RANGES[raw.range]!;
    await sites.clearData(raw.kinds, raw.except as string[] | undefined, duration ? Date.now() - duration : undefined);
    return true;
  }
  if (name === 'site-forget') {
    if (!validSite(arg)) return false;
    await sites.clearSite(arg, SITE_KINDS);
    await hub.setMore({ exitKeep: hub.more.exitKeep.filter((host) => siteOf(host) !== arg), sleepNever: hub.more.sleepNever.filter((host) => siteOf(host) !== arg) });
    return true;
  }
  const fields: Record<string, string[]> = {
    'site-clear': ['site', 'what'], 'site-cookie-remove': ['site', 'name', 'domain', 'path'],
    'site-permission': ['site', 'kind', 'choice'], 'site-zoom': ['site', 'factor'],
    'site-shield': ['site', 'key', 'value'], 'site-shield-on': ['site', 'on'],
    'site-keep': ['site', 'on'], 'site-sleep': ['site', 'on'],
  };
  if (typeof name !== 'string' || !Object.hasOwn(fields, name)) return null;
  const raw = parse(arg, fields[name]!);
  if (!raw || !validSite(raw.site)) return false;
  const site = raw.site;
  if (name === 'site-clear') {
    if (!kinds(raw.what, SITE_KINDS)) return false;
    await sites.clearSite(site, raw.what);
  } else if (name === 'site-cookie-remove') {
    if (typeof raw.name !== 'string' || typeof raw.domain !== 'string' || typeof raw.path !== 'string' || !raw.path.startsWith('/') || siteOf(raw.domain) !== site) return false;
    return sites.removeCookie(site, raw.name, raw.domain, raw.path);
  } else if (name === 'site-permission') {
    if (!PERMISSION_KINDS.includes(raw.kind as PermissionKind) || !['ask', 'allow', 'block'].includes(raw.choice as string)) return false;
    permissions.setSite(site, raw.kind as PermissionKind, raw.choice as 'ask' | 'allow' | 'block');
  } else if (name === 'site-zoom') {
    if (raw.factor !== null && (typeof raw.factor !== 'number' || !Number.isFinite(raw.factor) || raw.factor < 0.25 || raw.factor > 5)) return false;
    await sites.setZoom(site, raw.factor as number | null);
  } else if (name === 'site-shield') {
    if (!SHIELD_KEYS.includes(raw.key as ShieldKey) || typeof raw.value !== 'boolean') return false;
    await sites.setShield(site, raw.key as ShieldKey, raw.value);
  } else {
    if (typeof raw.on !== 'boolean') return false;
    if (name === 'site-shield-on') await sites.setShield(site, 'on', raw.on);
    else {
      const key = name === 'site-keep' ? 'exitKeep' : 'sleepNever';
      const entries = hub.more[key].filter((host) => siteOf(host) !== site);
      if (raw.on) entries.push(site);
      await hub.setMore({ [key]: entries });
    }
  }
  hub.pushAll();
  return true;
}
