import type { Session } from 'electron';
import { readJson, writeJson } from './store';

const FILE = 'favicons.json';
const MAX_BYTES = 64 * 1024;
const MAX_HOSTS = 400;
const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 4000;
const WAIT_MS = 700;

interface Entry {
  src: string;
  data: string;
  at: number;
}

interface Data {
  version: 1;
  hosts: Record<string, Entry>;
}

export function hostKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function sniff(bytes: Buffer, declared: string): string | null {
  if (bytes.length >= 8 && bytes.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x00000100) return 'image/x-icon';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6 && bytes.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (declared.startsWith('image/svg+xml') && /<svg[\s>]/i.test(bytes.subarray(0, 2048).toString('utf8'))) return 'image/svg+xml';
  return null;
}

export class FaviconCache {
  private readonly data: Data;
  private readonly running = new Map<string, Promise<void>>();
  private readonly tried = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly session: Session) {
    const raw = readJson<Partial<Data>>(FILE, {});
    const hosts: Record<string, Entry> = {};
    if (raw.hosts && typeof raw.hosts === 'object') {
      for (const [host, entry] of Object.entries(raw.hosts)) {
        if (entry && typeof entry.src === 'string' && typeof entry.data === 'string' && entry.data.startsWith('data:image/') && typeof entry.at === 'number') hosts[host] = entry;
      }
    }
    this.data = { version: 1, hosts };
  }

  icon(url: string): string | null {
    const host = hostKey(url);
    return host ? this.data.hosts[host]?.data ?? null : null;
  }

  remember(pageUrl: string, iconUrl: string): void {
    const host = hostKey(pageUrl);
    if (!host || !iconUrl.startsWith('https://')) return;
    const known = this.data.hosts[host];
    if (known && known.src === iconUrl && Date.now() - known.at < FRESH_MS) return;
    void this.load(host, iconUrl);
  }

  async ensure(urls: string[]): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const url of urls) {
      const host = hostKey(url);
      if (!host || this.data.hosts[host] || this.tried.has(host)) continue;
      let origin: string;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:') continue;
        origin = parsed.origin;
      } catch {
        continue;
      }
      this.tried.add(host);
      jobs.push(this.load(host, `${origin}/favicon.ico`));
    }
    if (jobs.length === 0) return;
    await Promise.race([Promise.allSettled(jobs), new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);
  }

  private load(host: string, src: string): Promise<void> {
    const key = `${host}\u0000${src}`;
    const running = this.running.get(key);
    if (running) return running;
    const job = this.fetchIcon(src)
      .then((data) => {
        if (!data) return;
        this.data.hosts[host] = { src, data, at: Date.now() };
        this.prune();
        this.scheduleSave();
      })
      .catch(() => {})
      .finally(() => this.running.delete(key));
    this.running.set(key, job);
    return job;
  }

  private async fetchIcon(src: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.session.fetch(src, { signal: controller.signal, credentials: 'omit', redirect: 'follow' });
      if (!response.ok) return null;
      const length = Number(response.headers.get('content-length') ?? '0');
      if (length > MAX_BYTES) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
      const type = sniff(bytes, (response.headers.get('content-type') ?? '').toLowerCase());
      return type ? `data:${type};base64,${bytes.toString('base64')}` : null;
    } finally {
      clearTimeout(timer);
    }
  }

  private prune(): void {
    const hosts = Object.entries(this.data.hosts);
    if (hosts.length <= MAX_HOSTS) return;
    hosts.sort((a, b) => a[1].at - b[1].at);
    for (const [host] of hosts.slice(0, hosts.length - MAX_HOSTS)) delete this.data.hosts[host];
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      writeJson(FILE, this.data);
    }, 1500);
    this.saveTimer.unref?.();
  }
}
