import { WebContentsView, type Session } from 'electron';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SiteOrigin } from '../shared/types';

export function storageOrigin(key: string): string {
  try {
    const top = key.includes('^0') ? key.slice(key.lastIndexOf('^0') + 2) : key;
    const url = new URL(top);
    return /^https?:$/.test(url.protocol) ? url.origin : '';
  } catch {
    return '';
  }
}

export async function storageOrigins(ses: Session): Promise<string[]> {
  const root = ses.storagePath;
  if (!root) return [];
  let temp = '';
  let db: DatabaseSync | null = null;
  try {
    temp = await mkdtemp(path.join(os.tmpdir(), 'aurum-quota-'));
    const source = path.join(root, 'WebStorage', 'QuotaManager');
    const target = path.join(temp, 'QuotaManager');
    await copyFile(source, target);
    await Promise.all(['-journal', '-wal', '-shm'].map((suffix) => copyFile(source + suffix, target + suffix).catch(() => {})));
    db = new DatabaseSync(target, { readOnly: true });
    const rows = db.prepare('SELECT storage_key, host, last_accessed FROM buckets').all();
    return [...new Set(rows.map((row) => storageOrigin(String(row.storage_key ?? ''))).filter(Boolean))];
  } catch {
    try {
      const names = await readdir(path.join(root, 'IndexedDB'));
      return [...new Set(names.map((name) => {
        const match = /^(https?)_(.+)_(\d+)\.indexeddb\.leveldb$/.exec(name);
        return match ? storageOrigin(`${match[1]}://${match[2]}${match[3] === '0' ? '' : `:${match[3]}`}`) : '';
      }).filter(Boolean))];
    } catch {
      return [];
    }
  } finally {
    db?.close();
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

export function emptyOrigin(origin: string): SiteOrigin {
  return { origin, bytes: 0, parts: { files: 0, database: 0, cache: 0, worker: 0 } };
}

export class StorageProbe {
  private view: WebContentsView | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly waiting: Array<() => void> = [];
  private active = 0;

  constructor(private readonly session: Session) {}

  private async measure(origin: string, deadline: number): Promise<SiteOrigin> {
    const result = emptyOrigin(origin);
    if (this.active >= 8) await new Promise<void>((resolve) => this.waiting.push(resolve));
    if (Date.now() >= deadline) {
      this.waiting.shift()?.();
      return result;
    }
    this.active++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      if (!this.view || this.view.webContents.isDestroyed()) {
        this.view = new WebContentsView({ webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false } });
        this.view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        this.view.webContents.on('will-navigate', (event) => event.preventDefault());
        this.view.webContents.debugger.attach('1.3');
        void this.view.webContents.loadURL('about:blank').catch(() => {});
      }
      const reply = await this.view.webContents.debugger.sendCommand('Storage.getUsageAndQuota', { origin });
      if (Date.now() >= deadline) return result;
      const names: Record<string, keyof SiteOrigin['parts']> = { file_systems: 'files', indexeddb: 'database', cache_storage: 'cache', service_workers: 'worker' };
      for (const part of reply.usageBreakdown ?? []) {
        const key = names[part.storageType];
        if (key && Number.isFinite(part.usage)) result.parts[key] += Math.max(0, part.usage);
      }
      result.bytes = Math.max(0, Number(reply.usage) || 0);
    } catch {} finally {
      this.active--;
      this.waiting.shift()?.();
      if (!this.active && !this.waiting.length) {
        this.timer = setTimeout(() => this.destroy(), 20000);
        this.timer.unref();
      }
    }
    return result;
  }

  async usage(origins: string[]): Promise<Map<string, SiteOrigin>> {
    const deadline = Date.now() + 4000;
    const results = new Map<string, SiteOrigin>();
    let index = 0;
    const worker = async () => {
      while (index < origins.length && Date.now() < deadline) {
        const origin = origins[index++]!;
        const result = await this.measure(origin, deadline);
        if (Date.now() < deadline) results.set(origin, result);
      }
    };
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(Array.from({ length: Math.min(8, origins.length) }, worker)),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, 4000); }),
    ]);
    if (timer) clearTimeout(timer);
    return results;
  }

  destroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.close();
    this.view = null;
  }
}
