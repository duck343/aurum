import { app, net, session } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, readdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { UpdateState } from '../shared/types';

const FEED = 'https://duck343.github.io/aurum/latest.json';
const RELEASES = 'https://github.com/duck343/aurum/releases/latest';
const DOWNLOAD_PREFIX = 'https://github.com/duck343/aurum/releases/download/';
const PAGE = 'https://duck343.github.io/aurum/';
const FILE_PREFIX = 'Aurum-Update-';
const CHECK_EVERY_MS = 6 * 3600 * 1000;
const FIRST_CHECK_MS = 20000;
const TIMEOUT_MS = 15000;
const MAX_BYTES = 500 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,5}$/;
const RELEASE_TAG = /^https:\/\/github\.com\/duck343\/aurum\/releases\/tag\/v(\d+\.\d+\.\d+)$/;

interface Asset {
  url: string;
  sha256: string;
  size: number;
}

export interface UpdaterOptions {
  supported: boolean;
  store: boolean;
  auto: boolean;
  feed?: string;
  run?: (file: string, args: string[]) => void;
  open: (url: string) => void;
  onChange: () => void;
}

export function newerVersion(candidate: string, current: string): boolean {
  if (!VERSION.test(candidate) || !VERSION.test(current)) return false;
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export class Updater {
  readonly state: UpdateState;
  private asset: Asset | null = null;
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private pushedAt = 0;

  constructor(private readonly options: UpdaterOptions) {
    this.state = { phase: options.supported ? 'idle' : 'off', version: null, installable: false, progress: 0, auto: options.auto, store: options.store };
  }

  start(): void {
    if (!this.options.supported) return;
    this.sweep();
    this.schedule(this.options.feed ? 400 : FIRST_CHECK_MS);
  }

  setAuto(on: boolean): void {
    this.state.auto = on;
    if (on) this.schedule(FIRST_CHECK_MS);
    else if (this.timer) clearTimeout(this.timer);
    this.options.onChange();
  }

  async check(manual: boolean): Promise<void> {
    if (!this.options.supported || this.busy || this.state.phase === 'downloading' || this.state.phase === 'installing') return;
    this.busy = true;
    const before = this.state.phase;
    if (manual) this.set('checking');
    try {
      const found = (await this.fromFeed()) ?? (await this.fromReleases());
      if (!found) {
        this.set(manual ? 'failed' : before);
      } else if (newerVersion(found.version, app.getVersion())) {
        this.asset = found.asset;
        this.state.version = found.version;
        this.state.installable = !!found.asset;
        this.set('available');
      } else {
        this.asset = null;
        this.state.version = null;
        this.set('current');
      }
    } finally {
      this.busy = false;
      if (this.state.auto) this.schedule(CHECK_EVERY_MS);
    }
  }

  async install(): Promise<boolean> {
    if (this.state.phase !== 'available' || !this.state.version) return false;
    const asset = this.asset;
    if (!asset) {
      this.options.open(PAGE);
      return true;
    }
    const file = path.join(app.getPath('temp'), `${FILE_PREFIX}${this.state.version}.exe`);
    this.state.progress = 0;
    this.set('downloading');
    try {
      await rm(file, { force: true });
      await this.download(asset, file);
    } catch {
      await rm(file, { force: true }).catch(() => {});
      this.set('failed');
      return false;
    }
    this.set('installing');
    const args = ['/S', '--launch'];
    if (this.options.run) {
      this.options.run(file, args);
      return true;
    }
    try {
      spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } catch {
      this.set('failed');
      return false;
    }
    setTimeout(() => app.quit(), 400);
    return true;
  }

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    if (!this.state.auto) return;
    this.timer = setTimeout(() => void this.check(false), delay);
    this.timer.unref();
  }

  private set(phase: UpdateState['phase']): void {
    this.state.phase = phase;
    this.options.onChange();
  }

  private sweep(): void {
    try {
      const dir = app.getPath('temp');
      for (const name of readdirSync(dir)) {
        if (name.startsWith(FILE_PREFIX) && name.endsWith('.exe')) rmSync(path.join(dir, name), { force: true });
      }
    } catch {}
  }

  private fetch(url: string): Promise<Response> {
    const ses = session.fromPartition('aurum-update');
    return ses.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store', credentials: 'omit' });
  }

  private allowed(url: string): boolean {
    if (this.options.feed) return url.startsWith(new URL(this.options.feed).origin + '/');
    return url.startsWith(DOWNLOAD_PREFIX);
  }

  private async fromFeed(): Promise<{ version: string; asset: Asset | null } | null> {
    try {
      const response = await this.fetch(this.options.feed ?? FEED);
      if (!response.ok) return null;
      const data = (await response.json()) as { version?: unknown; files?: Record<string, { url?: unknown; sha256?: unknown; size?: unknown }> };
      if (typeof data.version !== 'string' || !VERSION.test(data.version)) return null;
      const entry = data.files?.[process.arch];
      const valid = !!entry && typeof entry.url === 'string' && this.allowed(entry.url) && typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(entry.sha256) && typeof entry.size === 'number' && Number.isInteger(entry.size) && entry.size > 0 && entry.size <= MAX_BYTES;
      return { version: data.version, asset: valid ? { url: entry.url as string, sha256: (entry.sha256 as string).toLowerCase(), size: entry.size as number } : null };
    } catch {
      return null;
    }
  }

  private fromReleases(): Promise<{ version: string; asset: null } | null> {
    if (this.options.feed) return Promise.resolve(null);
    return new Promise((resolve) => {
      let settled = false;
      const request = net.request({ url: RELEASES, method: 'HEAD', session: session.fromPartition('aurum-update'), redirect: 'manual', credentials: 'omit', cache: 'no-store' });
      const finish = (value: { version: string; asset: null } | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          request.abort();
        } catch {}
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), TIMEOUT_MS);
      request.on('redirect', (_status, _method, redirectUrl) => {
        const match = RELEASE_TAG.exec(redirectUrl);
        finish(match && VERSION.test(match[1]) ? { version: match[1], asset: null } : null);
      });
      request.on('response', () => finish(null));
      request.on('error', () => finish(null));
      request.end();
    });
  }

  private async download(asset: Asset, file: string): Promise<void> {
    const ses = session.fromPartition('aurum-update');
    const response = await ses.fetch(asset.url, { cache: 'no-store', credentials: 'omit' });
    if (!response.ok || !response.body) throw new Error('download');
    const hash = createHash('sha256');
    const out = createWriteStream(file);
    const reader = response.body.getReader();
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > asset.size) throw new Error('size');
        hash.update(value);
        if (!out.write(value)) await new Promise<void>((resolve) => out.once('drain', resolve));
        this.state.progress = received / asset.size;
        if (Date.now() - this.pushedAt > 250) {
          this.pushedAt = Date.now();
          this.options.onChange();
        }
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw new Error('integrity');
    this.state.progress = 1;
  }
}
