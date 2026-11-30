import { app, utilityProcess } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ENGINE_CRATE, ENGINE_LAYOUT } from '../../shared/lists-core';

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

export const LAYER_MAIN = 1;
export const LAYER_COOKIES = 2;

const STALE_MS = 6 * 3600 * 1000;
const FIRST_CHECK_MS = 25000;
const UPDATE_TIMEOUT_MS = 120000;
const READY_LIMIT_MS = 600;

export class ShieldService {
  readonly ready: Promise<void>;
  loadedFrom: 'profile' | 'seed' | 'none' = 'none';
  loadMs = 0;
  generation = 0;
  private main: NativeShield | null = null;
  private cookies: NativeShield | null = null;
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
    return this.main !== null;
  }

  private enabled(layers: number): NativeShield[] {
    const list: NativeShield[] = [];
    if (layers & LAYER_MAIN && this.main) list.push(this.main);
    if (layers & LAYER_COOKIES && this.cookies) list.push(this.cookies);
    return list;
  }

  check(url: string, source: string, type: string, method: string, layers: number): number | Verdict {
    for (const shield of this.enabled(layers)) {
      const verdict = shield.check(url, source, type, method);
      if (verdict) return verdict;
    }
    return 0;
  }

  csp(url: string, source: string, type: string, layers: number): string | null {
    const policies: string[] = [];
    for (const shield of this.enabled(layers)) {
      const policy = shield.csp(url, source, type);
      if (policy) policies.push(policy);
    }
    return policies.length > 0 ? policies.join(', ') : null;
  }

  site(url: string): string {
    try {
      return this.native?.site?.(url) ?? '';
    } catch {
      return '';
    }
  }

  cosmetic(url: string, layers: number): CosmeticResources | null {
    const shields = this.enabled(layers);
    if (shields.length === 0) return null;
    const parts = shields.map((shield) => shield.cosmetic(url));
    if (parts.length === 1) return parts[0]!;
    return {
      hideSelectors: [...new Set(parts.flatMap((part) => part.hideSelectors))],
      proceduralActions: parts.flatMap((part) => part.proceduralActions),
      exceptions: parts.flatMap((part) => part.exceptions),
      injectedScript: parts.map((part) => part.injectedScript).filter(Boolean).join('\n'),
      generichide: parts.some((part) => part.generichide),
    };
  }

  hiddenClassId(classes: string[], ids: string[], exceptions: string[], layers: number): string[] {
    const shields = this.enabled(layers);
    if (shields.length === 1) return shields[0]!.hiddenClassId(classes, ids, exceptions);
    return [...new Set(shields.flatMap((shield) => shield.hiddenClassId(classes, ids, exceptions)))];
  }

  private async load(): Promise<void> {
    const started = performance.now();
    try {
      this.native = require(this.nativePath) as NativeModule;
      this.resources = await readFile(this.resourcesPath, 'utf8').catch(() => null);
    } catch {
      return;
    }
    if (await this.adoptAll(this.directory, true)) this.loadedFrom = 'profile';
    else if (await this.adoptAll(path.join(this.base, 'shield'), false)) this.loadedFrom = 'seed';
    this.loadMs = Math.round(performance.now() - started);
  }

  private async adoptAll(directory: string, checkMeta: boolean): Promise<boolean> {
    if (!this.native) return false;
    try {
      if (checkMeta) {
        const meta = JSON.parse(await readFile(path.join(directory, 'engine.json'), 'utf8')) as { crate?: string; layout?: number };
        if (meta.crate !== ENGINE_CRATE || meta.layout !== ENGINE_LAYOUT) return false;
      }
      const [mainData, cookieData] = await Promise.all([readFile(path.join(directory, 'engine.dat')), readFile(path.join(directory, 'cookies.dat'))]);
      const main = await this.native.Shield.loadAsync(mainData, this.resources);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const cookies = await this.native.Shield.loadAsync(cookieData, this.resources);
      this.main = main;
      this.cookies = cookies;
      this.generation++;
      return true;
    } catch {
      return false;
    }
  }

  private async updateIfStale(): Promise<void> {
    let builtAt = 0;
    let layout = 0;
    try {
      const meta = JSON.parse(await readFile(path.join(this.directory, 'engine.json'), 'utf8')) as { builtAt?: number; layout?: number };
      builtAt = meta.builtAt ?? 0;
      layout = meta.layout ?? 0;
    } catch {}
    if (layout !== ENGINE_LAYOUT || Date.now() - builtAt >= STALE_MS) await this.update(layout !== ENGINE_LAYOUT);
  }

  update(force: boolean): Promise<UpdateResult> {
    if (this.updating) return this.updating;
    this.updating = this.runUpdate(force).finally(() => {
      this.updating = null;
    });
    return this.updating;
  }

  async reload(): Promise<boolean> {
    return (await this.adoptAll(this.directory, true)) || this.adoptAll(path.join(this.base, 'shield'), false);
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
        void this.adoptAll(this.directory, true).then((swapped) => {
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
