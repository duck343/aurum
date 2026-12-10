import type { Session } from 'electron';
import { hostOfSite, siteOf, validSite } from '../shared/site';
import type { ClearKind, SettingsQueries, ShieldKey, SiteClearKind, SiteDetail, SiteOrigin, SiteSummary } from '../shared/types';
import type { Hub } from './hub';
import { PERMISSION_KINDS, type SitePermissions } from './site-permissions';
import { emptyOrigin, storageOrigins, StorageProbe } from './site-storage';
import type { DataPort } from './window';

const STORAGE: NonNullable<Electron.ClearDataOptions['dataTypes']> = ['localStorage', 'indexedDB', 'serviceWorkers', 'fileSystems', 'webSQL', 'backgroundFetch'];

interface SiteRecord {
  summary: SiteSummary;
  origins: Set<string>;
  stored: Set<string>;
  cookies: Electron.Cookie[];
  relevant: boolean;
}

export class SiteData {
  private readonly probe: StorageProbe;

  constructor(readonly session: Session, private readonly hub: Hub, private readonly permissions: SitePermissions, private readonly data: DataPort) {
    this.probe = new StorageProbe(session);
  }

  private async collect(): Promise<Map<string, SiteRecord>> {
    const records = new Map<string, SiteRecord>();
    const add = (input: string, relevant = true): SiteRecord | undefined => {
      const site = siteOf(input);
      if (!site) return undefined;
      let record = records.get(site);
      if (!record) {
        record = {
          summary: { site, bytes: 0, cookies: 0, visits: 0, lastVisit: 0, logins: 0, permissions: 0, zoom: null, shieldOff: false, shieldCustom: 0, keep: false, noSleep: false },
          origins: new Set(), stored: new Set(), cookies: [], relevant: false,
        };
        records.set(site, record);
      }
      record.relevant ||= relevant;
      const host = hostOfSite(input);
      for (const name of new Set([site, ...(site.startsWith('[') || /^[\d.]+$/.test(site) || site === 'localhost' ? [] : [`www.${site}`]), host])) {
        if (name) for (const scheme of ['https', 'http']) record.origins.add(`${scheme}://${name}`);
      }
      try {
        const url = new URL(input);
        if (/^https?:$/.test(url.protocol)) record.origins.add(url.origin);
      } catch {}
      return record;
    };
    const [cookies, storage, history] = await Promise.all([this.session.cookies.get({}), storageOrigins(this.session), this.data.historySites()]);
    for (const cookie of cookies) {
      const record = add((cookie.domain ?? '').replace(/^\./, ''));
      if (record) {
        record.cookies.push(cookie);
        record.summary.cookies++;
      }
    }
    for (const origin of storage) add(origin)?.stored.add(origin);
    for (const row of history) {
      const record = add(row.host, false);
      if (!record) continue;
      record.summary.visits += row.visits;
      record.summary.lastVisit = Math.max(record.summary.lastVisit, row.lastVisit);
      for (const origin of row.origins) add(origin, false);
    }
    for (const window of this.hub.windows) for (const tab of window.tabList()) {
      if (tab.isPrivate && this.session !== tab.contents?.session) continue;
      if (/^https?:/i.test(tab.pageUrl)) add(tab.pageUrl, false)?.stored.add(new URL(tab.pageUrl).origin);
    }
    for (const [host, factor] of this.hub.zoomEntries()) {
      const record = add(host);
      if (record && (record.summary.zoom === null || host === record.summary.site)) record.summary.zoom = factor;
    }
    for (const host of this.hub.shields.off) {
      const record = add(host);
      if (record) record.summary.shieldOff = true;
    }
    for (const [host, prefs] of this.hub.shields.sites) {
      const record = add(host);
      if (record) record.summary.shieldCustom += Object.keys(prefs).length;
    }
    for (const [origin, choices] of this.permissions.entries()) {
      const record = add(origin);
      if (record) record.summary.permissions += Object.keys(choices).length;
    }
    for (const login of this.hub.vault.list()) {
      const record = add(login.origin);
      if (record) record.summary.logins++;
    }
    for (const host of this.hub.vault.neverList()) add(host);
    for (const host of this.hub.more.exitKeep) {
      const record = add(host);
      if (record) record.summary.keep = true;
    }
    for (const host of this.hub.more.sleepNever) {
      const record = add(host);
      if (record) record.summary.noSleep = true;
    }
    return records;
  }

  private async measured(records: SiteRecord[]): Promise<Map<string, SiteOrigin>> {
    const origins = [...new Set(records.flatMap((record) => [...record.stored]))];
    const usage = await this.probe.usage(origins);
    for (const record of records) record.summary.bytes = [...record.stored].reduce((sum, origin) => sum + (usage.get(origin)?.bytes ?? 0), 0);
    return usage;
  }

  async query(name: unknown, arg: unknown): Promise<SettingsQueries[keyof SettingsQueries] | null> {
    if (name !== 'sites' && name !== 'site' && name !== 'usage') return null;
    if (name === 'site' ? !validSite(arg) : arg !== undefined) return null;
    const records = await this.collect();
    if (name === 'site') {
      const record = records.get(arg as string);
      if (!record) return null;
      const usage = await this.measured([record]);
      const site = record.summary.site;
      const entries = this.permissions.entries().filter(([origin]) => siteOf(origin) === site);
      entries.sort(([a], [b]) => {
        const priority = (origin: string) => origin === `https://${site}` ? 0 : origin === `https://www.${site}` ? 1 : 2;
        return priority(a) - priority(b);
      });
      const prefs = this.hub.shields.forHost(site);
      const detail: SiteDetail = {
        ...record.summary,
        origins: [...record.origins].sort().map((origin) => usage.get(origin) ?? emptyOrigin(origin)),
        cookieList: record.cookies.map((cookie) => ({ name: cookie.name, domain: cookie.domain ?? '', path: cookie.path ?? '/', secure: cookie.secure === true, httpOnly: cookie.httpOnly === true, expires: cookie.expirationDate ?? null, size: Buffer.byteLength(cookie.name) + Buffer.byteLength(cookie.value) })).sort((a, b) => a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain) || a.path.localeCompare(b.path)),
        choices: Object.fromEntries(PERMISSION_KINDS.map((kind) => [kind, entries.find(([, choices]) => choices[kind])?.[1][kind] ?? 'ask'])) as SiteDetail['choices'],
        shield: { on: prefs.on, prefs: Object.fromEntries(Object.entries(prefs).filter(([key]) => key !== 'on')) as SiteDetail['shield']['prefs'], custom: this.hub.shields.custom(site) },
      };
      return detail;
    }
    const eligible = [...records.values()].filter((record) => record.relevant || record.summary.lastVisit >= Date.now() - 90 * 86400000);
    await this.measured(eligible);
    if (name === 'sites') return eligible.map((record) => record.summary).sort((a, b) => b.bytes - a.bytes || b.lastVisit - a.lastVisit || a.site.localeCompare(b.site)).slice(0, 500);
    const history = await this.data.historySites();
    const cache = await this.session.getCacheSize().catch(() => null);
    return { cacheMB: cache === null ? null : Math.round(cache / 1048576), cookies: [...records.values()].reduce((sum, record) => sum + record.summary.cookies, 0), storageBytes: eligible.reduce((sum, record) => sum + record.summary.bytes, 0), sites: eligible.length, historyEntries: history.reduce((sum, row) => sum + row.entries, 0) };
  }

  async removeCookie(site: string, name: string, domain: string, cookiePath: string): Promise<boolean> {
    if (siteOf(domain) !== site) return false;
    const cookies = await this.session.cookies.get({});
    const cookie = cookies.find((item) => item.name === name && item.domain === domain && item.path === cookiePath && siteOf(item.domain) === site);
    if (!cookie) return false;
    await this.dropCookies([cookie]);
    return true;
  }

  private async dropCookies(cookies: Electron.Cookie[]): Promise<void> {
    await Promise.all(cookies.map((cookie) => this.session.cookies.remove(`${cookie.secure ? 'https' : 'http'}://${(cookie.domain ?? '').replace(/^\./, '')}${cookie.path?.startsWith('/') ? cookie.path : '/'}`, cookie.name)));
    await this.session.cookies.flushStore();
  }

  async setZoom(site: string, factor: number | null): Promise<void> {
    const record = (await this.collect()).get(site);
    this.hub.siteZoom(site, factor);
    if (factor !== null) for (const origin of record?.origins ?? []) this.hub.setZoom(origin, factor);
    this.hub.applyPageSettings();
  }

  async setShield(site: string, key: ShieldKey | 'on', value: boolean): Promise<void> {
    const record = (await this.collect()).get(site);
    const hosts = new Set([site, ...[...(record?.origins ?? [])].map((origin) => hostOfSite(origin).replace(/^www\./, ''))]);
    for (const host of hosts) {
      if (key === 'on') this.hub.shields.setOn(host, value);
      else this.hub.shields.set(host, key, value);
    }
  }

  async clearSite(site: string, kinds: SiteClearKind[]): Promise<void> {
    const record = (await this.collect()).get(site);
    const origins = [...(record?.origins ?? [`https://${site}`, `http://${site}`, `https://www.${site}`, `http://www.${site}`])];
    if (kinds.includes('cookies')) await this.dropCookies(record?.cookies ?? []);
    const dataTypes = [...(kinds.includes('storage') ? STORAGE : []), ...(kinds.includes('cache') ? ['cache' as const] : [])];
    if (dataTypes.length) await this.session.clearData({ origins, dataTypes });
    if (kinds.includes('history')) await this.data.historySiteClear(site);
    if (kinds.includes('permissions')) this.permissions.clear(site);
    if (kinds.includes('zoom')) this.hub.clearZoom(site);
    if (kinds.includes('shields')) {
      for (const host of new Set([...this.hub.shields.off, ...this.hub.shields.sites.keys()])) if (siteOf(host) === site) this.hub.shields.reset(host);
    }
    this.hub.pushAll();
  }

  async clearData(kinds: ClearKind[], except: string[] = [], since?: number): Promise<void> {
    const records = except.length && kinds.some((kind) => ['cookies', 'storage', 'cache'].includes(kind)) ? await this.collect() : null;
    const excludeOrigins = except.length ? [...new Set(except.flatMap((site) => [...(records?.get(site)?.origins ?? [`https://${site}`, `http://${site}`, `https://www.${site}`, `http://www.${site}`])]))] : undefined;
    const jobs: Promise<unknown>[] = [];
    if (kinds.includes('history')) jobs.push(this.data.clearHistory(since));
    if (kinds.includes('downloads')) this.hub.downloads.clearFinished(since);
    if (kinds.includes('permissions')) this.permissions.clear();
    if (kinds.includes('zoom')) this.hub.clearZoom();
    if (kinds.includes('closed')) this.hub.closed.length = 0;
    if (kinds.includes('cookies') && kinds.includes('storage') && !except.length) {
      jobs.push(this.session.clearStorageData());
    } else {
      if (kinds.includes('cookies')) jobs.push(this.session.cookies.get({}).then((cookies) => this.dropCookies(cookies.filter((cookie) => !except.some((site) => siteOf(cookie.domain) === site)))));
      if (kinds.includes('storage')) jobs.push(this.session.clearData({ dataTypes: STORAGE, ...(excludeOrigins ? { excludeOrigins } : {}) }));
    }
    if (kinds.includes('cache')) jobs.push(excludeOrigins ? this.session.clearData({ dataTypes: ['cache'], excludeOrigins }) : this.session.clearCache());
    await Promise.all(jobs);
    this.hub.pushAll();
  }
}
