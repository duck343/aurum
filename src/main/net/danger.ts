import { app, session } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DANGER_SOURCES = ['https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt', 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt'];

const FILE = 'danger.txt';
const UPDATE_EVERY_MS = 12 * 3600 * 1000;
const FIRST_UPDATE_MS = 90000;
const TIMEOUT_MS = 30000;
const MAX_BYTES = 30 * 1024 * 1024;
const MIN_HOSTS = 500;
const MAX_HOSTS = 500000;
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

export function parseHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim().toLowerCase();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    if (HOST.test(line) && line.includes('.')) hosts.push(line);
    if (hosts.length >= MAX_HOSTS) break;
  }
  return hosts;
}

export interface DangerOptions {
  seed: string;
  sources?: string[];
  enabled: () => boolean;
}

export class DangerList {
  private hosts = new Set<string>();
  private readonly allowed = new Set<string>();
  private readonly blocked = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  loadedFrom: 'none' | 'seed' | 'profile' = 'none';

  constructor(private readonly options: DangerOptions) {}

  get size(): number {
    return this.hosts.size;
  }

  async start(): Promise<void> {
    const own = await readFile(this.file(), 'utf8').catch(() => null);
    const seeded = own === null ? await readFile(this.options.seed, 'utf8').catch(() => null) : null;
    const hosts = parseHosts(own ?? seeded ?? '');
    if (hosts.length > 0) {
      this.hosts = new Set(hosts);
      this.loadedFrom = own !== null ? 'profile' : 'seed';
    }
    this.timer = setTimeout(() => void this.update(), this.options.sources ? 300 : FIRST_UPDATE_MS);
    this.timer.unref();
  }

  check(url: string): boolean {
    if (this.hosts.size === 0 || !this.options.enabled()) return false;
    let host: string;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      host = parsed.hostname.toLowerCase();
    } catch {
      return false;
    }
    if (this.allowed.has(host)) return false;
    let candidate = host;
    for (;;) {
      if (this.hosts.has(candidate)) {
        if (this.blocked.size > 400) this.blocked.clear();
        this.blocked.add(url);
        return true;
      }
      const dot = candidate.indexOf('.');
      if (dot < 0 || candidate.indexOf('.', dot + 1) < 0) return false;
      candidate = candidate.slice(dot + 1);
    }
  }

  wasBlocked(url: string): boolean {
    return this.blocked.has(url);
  }

  allow(url: string): void {
    try {
      this.allowed.add(new URL(url).hostname.toLowerCase());
    } catch {}
  }

  async update(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), UPDATE_EVERY_MS);
    this.timer.unref();
    if (!this.options.enabled()) return false;
    try {
      const ses = session.fromPartition('aurum-update');
      const texts = await Promise.all(
        (this.options.sources ?? DANGER_SOURCES).map(async (url) => {
          const response = await ses.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store', credentials: 'omit' });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const text = await response.text();
          if (text.length > MAX_BYTES) throw new Error('size');
          return text;
        }),
      );
      const hosts = [...new Set(texts.flatMap(parseHosts))];
      if (hosts.length < (this.options.sources ? 1 : MIN_HOSTS)) return false;
      this.hosts = new Set(hosts);
      this.loadedFrom = 'profile';
      await mkdir(path.dirname(this.file()), { recursive: true });
      await writeFile(this.file(), hosts.join('\n'));
      return true;
    } catch {
      return false;
    }
  }

  private file(): string {
    return path.join(app.getPath('userData'), 'shield', FILE);
  }
}
