import { app, utilityProcess } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ENGINE_CRATE } from '../../shared/lists-core';

export interface Verdict {
  code: number;
  target: string;
}

export interface CosmeticResources {
  hideSelectors: string[];
  proceduralActions: string[];
  exceptions: string[];
  injectedScript: string;
  generichide: boolean;
}

interface NativeShield {
  check(url: string, source: string, type: string, method: string): number | Verdict;
  csp(url: string, source: string, type: string): string | null;
  cosmetic(url: string): CosmeticResources;
  hiddenClassId(classes: string[], ids: string[], exceptions: string[]): string[];
}

interface NativeModule {
  Shield: { loadAsync(data: Buffer, resources: string | null): Promise<NativeShield> };
  site?(url: string): string;
}

export interface UpdateResult {
  ok: boolean;
  changed?: boolean;
  lists?: number;
  missing?: number;
  bytes?: number;
  ms?: number;
  error?: string;
}

const STALE_MS = 6 * 3600 * 1000;
const FIRST_CHECK_MS = 25000;
const UPDATE_TIMEOUT_MS = 120000;
const READY_LIMIT_MS = 600;

export class ShieldService {
  readonly ready: Promise<void>;
  loadedFrom: 'profile' | 'seed' | 'none' = 'none';
  loadMs = 0;
  generation = 0;
  private current: NativeShield | null = null;
  private native: NativeModule | null = null;
  private resources: string | null = null;
  private updating: Promise<UpdateResult> | null = null;
  private readonly base = path.join(__dirname, '..');
  private readonly directory = path.join(app.getPath('userData'), 'shield');
  private readonly nativePath = path.join(this.base, 'native', 'shield.node');
  private readonly resourcesPath = path.join(this.base, 'shield', 'resources.json');

  constructor(autoUpdate: boolean) {
    const loading = this.load();
    const limit = new Promise<void>((resolve) => setTimeout(resolve, READY_LIMIT_MS));
    this.ready = Promise.race([loading, limit]);
    if (!autoUpdate) return;
    void loading.then(() => {
      setTimeout(() => void this.updateIfStale(), FIRST_CHECK_MS).unref();
      setInterval(() => void this.updateIfStale(), STALE_MS).unref();
    });
  }

  get active(): boolean {
    return this.current !== null;
  }

  check(url: string, source: string, type: string, method: string): number | Verdict {
    return this.current ? this.current.check(url, source, type, method) : 0;
  }

  csp(url: string, source: string, type: string): string | null {
    return this.current ? this.current.csp(url, source, type) : null;
  }

  site(url: string): string {
    try {
      return this.native?.site?.(url) ?? '';
    } catch {
      return '';
    }
  }

  cosmetic(url: string): CosmeticResources | null {
    return this.current ? this.current.cosmetic(url) : null;
  }

  hiddenClassId(classes: string[], ids: string[], exceptions: string[]): string[] {
    return this.current ? this.current.hiddenClassId(classes, ids, exceptions) : [];
  }

  private async load(): Promise<void> {
    const started = performance.now();
    try {
      this.native = require(this.nativePath) as NativeModule;
      this.resources = await readFile(this.resourcesPath, 'utf8').catch(() => null);
    } catch {
      return;
    }
    if (await this.adopt(path.join(this.directory, 'engine.dat'), path.join(this.directory, 'engine.json'))) this.loadedFrom = 'profile';
    else if (await this.adopt(path.join(this.base, 'shield', 'engine.dat'), null)) this.loadedFrom = 'seed';
    this.loadMs = Math.round(performance.now() - started);
  }

  private async adopt(file: string, metaFile: string | null): Promise<boolean> {
    if (!this.native) return false;
    try {
      if (metaFile) {
        const meta = JSON.parse(await readFile(metaFile, 'utf8')) as { crate?: string };
        if (meta.crate !== ENGINE_CRATE) return false;
      }
      this.current = await this.native.Shield.loadAsync(await readFile(file), this.resources);
      this.generation++;
      return true;
    } catch {
      return false;
    }
  }

  private async updateIfStale(): Promise<void> {
    let builtAt = 0;
    try {
      builtAt = (JSON.parse(await readFile(path.join(this.directory, 'engine.json'), 'utf8')) as { builtAt?: number }).builtAt ?? 0;
    } catch {}
    if (Date.now() - builtAt >= STALE_MS) await this.update(false);
  }

  update(force: boolean): Promise<UpdateResult> {
    if (this.updating) return this.updating;
    this.updating = this.runUpdate(force).finally(() => {
      this.updating = null;
    });
    return this.updating;
  }

  async reload(): Promise<boolean> {
    return (await this.adopt(path.join(this.directory, 'engine.dat'), path.join(this.directory, 'engine.json'))) || this.adopt(path.join(this.base, 'shield', 'engine.dat'), null);
  }

  private runUpdate(force: boolean): Promise<UpdateResult> {
    return new Promise<UpdateResult>((resolve) => {
      const child = utilityProcess.fork(path.join(this.base, 'utility', 'lists.js'), [], { serviceName: 'Aurum Listen' });
      let settled = false;
      const finish = (result: UpdateResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.kill();
        resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), UPDATE_TIMEOUT_MS);
      child.once('exit', () => finish({ ok: false, error: 'exited' }));
      child.on('message', (message: UpdateResult) => {
        if (!message.ok || !message.changed) {
          finish(message);
          return;
        }
        void this.adopt(path.join(this.directory, 'engine.dat'), path.join(this.directory, 'engine.json')).then((swapped) => {
          if (swapped) this.loadedFrom = 'profile';
          finish({ ...message, ok: swapped, error: swapped ? undefined : 'swap failed' });
        });
      });
      child.once('spawn', () => {
        child.postMessage({ directory: this.directory, nativePath: this.nativePath, resourcesPath: this.resourcesPath, force });
      });
    });
  }
}
