import { MORE_DEFAULTS, ZOOM_CHOICES, type MoreSettings } from '../shared/types';
import { hostOfSite, siteOf } from '../shared/site';

export function cleanMore(input: unknown, base: MoreSettings = MORE_DEFAULTS): MoreSettings {
  const out: MoreSettings = { ...base, startPages: [...base.startPages], spellLanguages: [...base.spellLanguages], sleepNever: [...base.sleepNever], exitKeep: [...base.exitKeep] };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  const raw = input as Record<string, unknown>;
  const choices = {
    startMode: ['continue', 'newtab', 'pages'], newTabPlace: ['end', 'next'], closeTo: ['recent', 'neighbor'],
    downloadKeep: ['always', 'day', 'exit'], lean: ['auto', 'on', 'off'], dnsMode: ['off', 'auto', 'secure'],
    dnsServer: ['cloudflare', 'quad9', 'google', 'adguard', 'custom'], proxyMode: ['system', 'direct', 'custom'], webRtc: ['default', 'proxy'],
  };
  for (const [key, values] of Object.entries(choices)) {
    if (typeof raw[key] === 'string' && values.includes(raw[key])) Object.assign(out, { [key]: raw[key] });
  }
  for (const key of ['focusNewTab', 'suggestHistory', 'suggestBookmarks', 'hardware', 'exitDownloads'] as const) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key];
  }
  if (typeof raw.defaultZoom === 'number' && ZOOM_CHOICES.includes(raw.defaultZoom)) out.defaultZoom = raw.defaultZoom;
  for (const [key, min, max] of [['fontSize', 9, 32], ['minFontSize', 0, 24]] as const) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) out[key] = value;
  }
  if (typeof raw.proxyRules === 'string' && raw.proxyRules.length <= 4096 && !/[\r\n\0]/.test(raw.proxyRules)) out.proxyRules = raw.proxyRules.trim();
  if (typeof raw.dnsCustom === 'string' && raw.dnsCustom.length <= 2048) {
    try {
      const url = new URL(raw.dnsCustom);
      if (url.protocol === 'https:' && !url.username && !url.password) out.dnsCustom = url.href;
    } catch {
      if (raw.dnsCustom === '') out.dnsCustom = '';
    }
  }
  for (const key of ['startPages', 'spellLanguages', 'sleepNever', 'exitKeep'] as const) {
    const value = raw[key];
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) continue;
    const items: string[] = [];
    for (const item of value) {
      let clean = '';
      if (key === 'startPages') {
        try {
          const url = new URL(item.includes('://') ? item : `https://${item}`);
          if (/^https?:$/.test(url.protocol) && hostOfSite(url.href)) clean = url.href;
        } catch {}
      } else if (key === 'spellLanguages') {
        if (/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(item)) clean = item;
      } else {
        clean = key === 'exitKeep' ? siteOf(item) : hostOfSite(item).replace(/^www\./, '');
      }
      if (clean && !items.includes(clean)) items.push(clean);
      if (items.length >= (key === 'startPages' ? 10 : key === 'spellLanguages' ? 5 : 500)) break;
    }
    out[key] = items;
  }
  return out;
}
