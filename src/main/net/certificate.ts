import net from 'node:net';
import tls from 'node:tls';
import type { CertificateInfo } from '../../shared/types';

const TIMEOUT_MS = 5000;
const KEEP_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; info: CertificateInfo | null }>();

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export function certificateOf(url: string): Promise<CertificateInfo | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.resolve(null);
  }
  if (parsed.protocol !== 'https:') return Promise.resolve(null);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const port = Number(parsed.port) || 443;
  const key = `${host}:${port}`;
  const known = cache.get(key);
  if (known && Date.now() - known.at < KEEP_MS) return Promise.resolve(known.info);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (info: CertificateInfo | null): void => {
      if (settled) return;
      settled = true;
      if (cache.size > 200) cache.clear();
      cache.set(key, { at: Date.now(), info });
      socket.destroy();
      resolve(info);
    };
    const socket = tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
      const cert = socket.getPeerCertificate();
      if (!cert || !cert.subject) {
        finish(null);
        return;
      }
      const from = Date.parse(cert.valid_from);
      const to = Date.parse(cert.valid_to);
      finish({
        subject: first(cert.subject.CN) || host,
        issuer: first(cert.issuer?.O) || first(cert.issuer?.CN),
        validFrom: Number.isFinite(from) ? from : 0,
        validTo: Number.isFinite(to) ? to : 0,
      });
    });
    socket.on('error', () => finish(null));
    socket.on('timeout', () => finish(null));
  });
}
