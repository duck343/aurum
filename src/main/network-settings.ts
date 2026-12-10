import { app, type Session, type WebContents } from 'electron';
import type { MoreSettings } from '../shared/types';

const DNS = {
  cloudflare: 'https://cloudflare-dns.com/dns-query',
  quad9: 'https://dns.quad9.net/dns-query',
  google: 'https://dns.google/dns-query',
  adguard: 'https://dns.adguard-dns.com/dns-query',
};

export function applyDns(more: MoreSettings, startup = false): void {
  if (more.dnsMode === 'auto' && startup) return;
  let template = more.dnsServer === 'custom' ? more.dnsCustom : DNS[more.dnsServer];
  try {
    const url = new URL(template);
    if (url.protocol !== 'https:' || url.username || url.password) template = '';
  } catch {
    template = '';
  }
  const secureDnsMode = more.dnsMode === 'off' ? 'off' : more.dnsMode === 'secure' && template ? 'secure' : 'automatic';
  try {
    app.configureHostResolver({ secureDnsMode, secureDnsServers: secureDnsMode === 'secure' ? [template] : [] });
  } catch {
    app.configureHostResolver({ secureDnsMode: 'automatic' });
  }
}

export function proxyConfig(more: MoreSettings): Electron.ProxyConfig {
  if (more.proxyMode === 'direct') return { mode: 'direct' };
  if (more.proxyMode === 'custom' && more.proxyRules && more.proxyRules.split(';').every((part) => {
    const rule = part.trim();
    if (!/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[a-z0-9.-]+|\[[a-f0-9:]+\]):\d{1,5}$/i.test(rule)) return false;
    const port = Number(rule.slice(rule.lastIndexOf(':') + 1));
    return port > 0 && port <= 65535;
  })) return { mode: 'fixed_servers', proxyRules: more.proxyRules };
  return { mode: 'system' };
}

export async function applyProxy(sessions: Session[], more: MoreSettings, startup = false): Promise<void> {
  if (startup && more.proxyMode === 'system') return;
  await Promise.all([...new Set(sessions)].map(async (ses) => {
    try {
      await ses.setProxy(proxyConfig(more));
      if (!startup) await ses.closeAllConnections();
    } catch {
      await ses.setProxy({ mode: 'system' }).catch(() => {});
      if (!startup) await ses.closeAllConnections().catch(() => {});
    }
  }));
}

export function applyWebRtc(contents: WebContents, more: MoreSettings): void {
  if (!contents.isDestroyed()) contents.setWebRTCIPHandlingPolicy(more.webRtc === 'proxy' ? 'disable_non_proxied_udp' : 'default_public_interface_only');
}
