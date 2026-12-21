import { app, shell, type DownloadItem, type Session } from 'electron';
import { existsSync, linkSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DownloadAction, DownloadKeep, DownloadPhase, DownloadState } from '../shared/types';
import { fileIcon } from './file-icons';
import { adoptPart } from './legacy';
import { readJson, writeJson, writeJsonNow } from './store';

const NEVER_OPEN = new Set(['.exe', '.msi', '.msix', '.appx', '.bat', '.cmd', '.com', '.scr', '.pif', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.cpl', '.lnk', '.reg', '.jar', '.dll', '.iso', '.img', '.url', '.appinstaller', '.appref-ms', '.application', '.msixbundle', '.appxbundle', '.msp', '.mst', '.chm', '.scf', '.search-ms', '.searchconnector-ms', '.library-ms', '.settingcontent-ms', '.vhd', '.vhdx', '.xll', '.msc', '.psm1', '.psd1', '.ps1xml', '.wsc', '.sct', '.inf', '.diagcab', '.jnlp', '.py', '.pyw', '.gadget', '.msh', '.vb', '.ws', '.website', '.theme', '.themepack']);
const MAX_LISTED = 40;
const FILE = 'downloads.json';
const PUSH_MS = 250;
const PART = '.aurum-teil';
const RESUME_DELAY_MS = 2500;

export const DOWNLOAD_ACTIONS: ReadonlySet<string> = new Set<DownloadAction>(['open', 'show', 'cancel', 'remove', 'pause', 'resume', 'retry']);

interface ResumeInfo {
  urlChain: string[];
  mimeType: string;
  length: number;
  lastModified: string;
  eTag: string;
  startTime: number;
}

interface Entry {
  state: Omit<DownloadState, 'time'>;
  file: string;
  url: string;
  time: number;
  item: DownloadItem | null;
  resume?: ResumeInfo;
  sliced?: boolean;
  resuming?: boolean;
  private?: boolean;
}

interface Stored {
  name: string;
  file: string;
  url: string;
  phase: DownloadPhase;
  received: number;
  total: number;
  time: number;
  resume?: ResumeInfo;
}

function uniquePath(directory: string, name: string): string {
  const parsed = path.parse(path.basename(name) || 'download');
  let candidate = path.join(directory, parsed.base);
  for (let counter = 1; existsSync(candidate) && counter < 1000; counter++) {
    candidate = path.join(directory, `${parsed.name} (${counter})${parsed.ext}`);
  }
  return candidate;
}

const openable = (file: string) => !NEVER_OPEN.has(path.extname(file.replace(/[. ]+$/, '')).toLowerCase());
const retryable = (url: string) => /^https?:/i.test(url);

export interface DownloadTarget {
  dir: string;
  ask: boolean;
}

export class Downloads {
  unseen = false;
  private readonly entries: Entry[] = [];
  private nextId = 1;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private quitting = false;

  constructor(
    private readonly session: Session,
    private readonly onChange: () => void,
    private readonly target: () => DownloadTarget = () => ({ dir: app.getPath('downloads'), ask: false }),
    private readonly keep: () => DownloadKeep = () => 'always',
  ) {
    const raw = readJson<{ items?: unknown }>(FILE, {});
    for (const stored of Array.isArray(raw.items) ? (raw.items as Stored[]) : []) {
      if (!stored || typeof stored.file !== 'string' || typeof stored.name !== 'string') continue;
      adoptPart(stored.file, PART);
      const resume = stored.resume && Array.isArray(stored.resume.urlChain) && existsSync(stored.file + PART) ? stored.resume : undefined;
      const phase: DownloadPhase = stored.phase === 'done' || stored.phase === 'cancelled' ? stored.phase : resume ? 'interrupted' : 'failed';
      const url = typeof stored.url === 'string' ? stored.url : '';
      this.entries.push({
        file: stored.file,
        url,
        time: typeof stored.time === 'number' ? stored.time : 0,
        item: null,
        resume,
        state: {
          id: this.nextId++,
          name: stored.name,
          phase,
          received: Number(stored.received) || 0,
          total: Number(stored.total) || 0,
          openable: openable(stored.file),
          speed: 0,
          missing: phase === 'done' && !existsSync(stored.file),
          retryable: phase !== 'done' && retryable(url),
        },
      });
      if (this.entries.length >= MAX_LISTED) break;
    }

    this.prune();
    app.on('before-quit', () => {
      this.quitting = true;
      if (this.keep() === 'exit') this.clearFinished();
      for (const entry of this.entries) {
        if (!entry.item) continue;
        this.keepPart(entry, entry.item);
        entry.state.phase = entry.resume ? 'interrupted' : 'failed';
        entry.state.retryable = retryable(entry.url);
      }
      this.save(true);
    });
    const waiting = this.entries.filter((entry) => entry.resume);
    if (waiting.length) setTimeout(() => {
      for (const entry of waiting) if (entry.resume && !entry.item) this.resumeFromDisk(entry);
    }, RESUME_DELAY_MS).unref();

    this.watch(session);
  }

  watch(session: Session, privateSession = false): void {
    session.on('will-download', (_event, item) => {
      const resumed = this.entries.find((entry) => entry.resume && !entry.item && entry.file === item.getSavePath());
      if (resumed) {
        resumed.resuming = true;
        this.track(resumed, item);
        item.resume();
        return;
      }
      const target = this.target();
      const file = uniquePath(target.dir, item.getFilename());
      if (!target.ask) {
        item.setSavePath(file);
        this.begin(item, file, privateSession);
        return;
      }
      item.setSaveDialogOptions({ defaultPath: file });
      let begun = false;
      item.on('updated', () => {
        const chosen = item.getSavePath();
        if (begun || !chosen) return;
        begun = true;
        this.begin(item, chosen, privateSession);
      });
      item.once('done', (_done, result) => {
        const chosen = item.getSavePath();
        if (begun || result !== 'completed' || !chosen) return;
        begun = true;
        const entry = this.begin(item, chosen, privateSession);
        entry.item = null;
        entry.state.phase = 'done';
        entry.state.received = item.getReceivedBytes();
        entry.state.total = item.getTotalBytes();
        this.save();
        this.changeNow();
      });
    });
  }

  private begin(item: DownloadItem, file: string, privateSession: boolean): Entry {
    const url = item.getURLChain()[0] ?? item.getURL();
    const entry: Entry = {
      file,
      url,
      time: Date.now(),
      item,
      private: privateSession || undefined,
      state: {
        id: this.nextId++,
        name: path.basename(file),
        phase: 'progress',
        received: 0,
        total: item.getTotalBytes(),
        openable: openable(file),
        speed: 0,
        missing: false,
        retryable: false,
      },
    };
    this.entries.unshift(entry);
    if (this.entries.length > MAX_LISTED) this.entries.length = MAX_LISTED;
    this.unseen = true;
    this.track(entry, item);
    this.changeNow();
    return entry;
  }

  noteRange(url: string): void {
    for (const entry of this.entries) {
      if (!entry.item || entry.resuming) continue;
      if (entry.item.getURLChain().includes(url) || entry.item.getURL() === url) entry.sliced = true;
    }
  }

  private track(entry: Entry, item: DownloadItem): void {
    const url = entry.url;
    entry.item = item;
    entry.state.phase = 'progress';
    entry.state.retryable = false;
    item.on('updated', (_updated, state) => {
      entry.state.received = item.getReceivedBytes();
      entry.state.total = item.getTotalBytes();
      entry.state.phase = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progress';
      entry.state.speed = entry.state.phase === 'progress' ? item.getCurrentBytesPerSecond() : 0;
      this.changeSoon();
    });
    item.once('done', (_done, result) => {
      if (this.quitting) return;
      entry.item = null;
      entry.state.received = item.getReceivedBytes();
      entry.state.speed = 0;
      entry.state.phase = result === 'completed' ? 'done' : result === 'cancelled' ? 'cancelled' : 'failed';
      entry.state.retryable = entry.state.phase !== 'done' && retryable(url);
      this.unseen = true;
      if (result === 'completed') this.dropPart(entry);
      this.save();
      this.changeNow();
    });
  }

  private keepPart(entry: Entry, item: DownloadItem): void {
    if (!item.canResume() && item.getState() !== 'progressing') return;
    if (!item.getETag() && !item.getLastModifiedTime()) return;
    if (entry.sliced) return;
    const part = entry.file + PART;
    try {
      item.pause();
      rmSync(part, { force: true });
      linkSync(entry.file, part);
      entry.resume = { urlChain: item.getURLChain(), mimeType: item.getMimeType(), length: item.getTotalBytes(), lastModified: item.getLastModifiedTime(), eTag: item.getETag(), startTime: item.getStartTime() };
    } catch {
      entry.resume = undefined;
    }
  }

  private dropPart(entry: Entry): void {
    entry.resume = undefined;
    try {
      rmSync(entry.file + PART, { force: true });
    } catch {}
  }

  private resumeFromDisk(entry: Entry): boolean {
    const info = entry.resume;
    const part = entry.file + PART;
    if (!info || !existsSync(part)) return false;
    try {
      if (!existsSync(entry.file)) renameSync(part, entry.file);
      else rmSync(part, { force: true });
      const offset = statSync(entry.file).size;
      this.session.createInterruptedDownload({ path: entry.file, urlChain: info.urlChain, mimeType: info.mimeType, offset, length: info.length, lastModified: info.lastModified, eTag: info.eTag, startTime: info.startTime });
      return true;
    } catch {
      entry.resume = undefined;
      entry.state.phase = 'failed';
      entry.state.retryable = retryable(entry.url);
      this.changeNow();
      return false;
    }
  }

  list(): DownloadState[] {
    this.prune();
    return this.entries.map((entry) => ({ ...entry.state, time: entry.time }));
  }

  async icon(id: number): Promise<string> {
    const entry = this.entries.find((item) => item.state.id === id);
    return entry ? fileIcon(entry.file, entry.state.phase === 'done') : '';
  }

  clearFinished(since = 0, before = Infinity): number {
    let removed = 0;
    for (let index = this.entries.length - 1; index >= 0; index--) {
      const entry = this.entries[index]!;
      if (entry.item || !['done', 'cancelled', 'failed'].includes(entry.state.phase) || entry.time < since || entry.time >= before) continue;
      this.entries.splice(index, 1);
      removed++;
    }
    if (removed) this.save(this.quitting);
    return removed;
  }

  private prune(): void {
    if (this.keep() === 'day') this.clearFinished(0, Date.now() - 86400000);
  }

  act(id: number, action: DownloadAction): void {
    const index = this.entries.findIndex((entry) => entry.state.id === id);
    const entry = this.entries[index];
    if (!entry) return;
    const item = entry.item;
    if (action === 'cancel') {
      item?.cancel();
    } else if (action === 'pause') {
      if (item && !item.isPaused()) {
        item.pause();
        entry.state.phase = 'paused';
        entry.state.speed = 0;
      }
    } else if (action === 'resume') {
      if (!item && entry.resume) {
        this.resumeFromDisk(entry);
      } else if (item && item.canResume()) {
        item.resume();
        entry.state.phase = 'progress';
      }
    } else if (action === 'retry') {
      if (!item && entry.state.retryable) {
        this.entries.splice(index, 1);
        this.save();
        this.session.downloadURL(entry.url);
      }
    } else if (action === 'remove') {
      if (!item) {
        if (entry.state.phase !== 'done') this.dropPart(entry);
        this.entries.splice(index, 1);
        this.save();
      }
    } else if (entry.state.phase === 'done') {
      if (!existsSync(entry.file)) {
        entry.state.missing = true;
        entry.state.retryable = retryable(entry.url);
      } else if (action === 'open' && entry.state.openable) {
        void shell.openPath(entry.file);
      } else {
        shell.showItemInFolder(entry.file);
      }
    }
    this.changeNow();
  }

  save(): void;
  save(now: boolean): void;
  save(now = false): void {
    const items: Stored[] = this.entries
      .filter((entry) => !entry.private && (!entry.item || now))
      .map((entry) => ({ name: entry.state.name, file: entry.file, url: entry.url, phase: entry.state.phase, received: entry.state.received, total: entry.state.total, time: entry.time, resume: entry.resume }));
    if (now) writeJsonNow(FILE, { version: 1, items });
    else writeJson(FILE, { version: 1, items });
  }

  saveUrl(url: string): void {
    this.session.downloadURL(url);
  }

  private changeSoon(): void {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.onChange();
    }, PUSH_MS);
  }

  private changeNow(): void {
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    this.onChange();
  }
}
