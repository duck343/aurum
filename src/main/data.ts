import { Worker } from 'node:worker_threads';
import path from 'node:path';
import type { BookmarkEntry, BookmarkImport, BulkVisitItem, HistoryImport, DataArgs, DataOp, DataReply, DataResults, HistoryEntry, OpenResult, Suggestion, TopEntry } from '../shared/data';

interface Pending {
  op: DataOp;
  args: unknown;
  resolve: (value: never) => void;
  reject: (reason: Error) => void;
  sent: boolean;
}

const MAX_CONSECUTIVE_FAILURES = 5;

export class DataStore {
  readonly ready: Promise<OpenResult>;
  private child: Worker | null = null;
  private opened = false;
  private closed = false;
  private dead = false;
  private nextId = 1;
  private failures = 0;
  private timer: NodeJS.Timeout | null = null;
  private pending = new Map<number, Pending>();
  private queue: number[] = [];
  private resolveReady!: (v: OpenResult) => void;
  private rejectReady!: (e: Error) => void;
  private readyDone = false;

  constructor(
    private readonly file: string,
    private readonly script: string = path.join(__dirname, '..', 'utility', 'db.js'),
  ) {
    this.ready = new Promise<OpenResult>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.ready.catch(() => {});
    this.spawn();
  }

  get pid(): number | undefined {
    return this.child?.threadId;
  }

  private spawn(): void {
    if (this.closed || this.dead) return;
    const child = new Worker(this.script, { name: 'Aurum Daten' });
    this.child = child;
    this.opened = false;
    child.on('message', (data: DataReply) => this.onReply(child, data));
    child.on('exit', () => this.onExit(child));
    child.on('error', () => {});
    const openId = this.nextId++;
    this.pending.set(openId, {
      op: 'open',
      args: { file: this.file },
      resolve: ((r: OpenResult) => {
        if (this.child !== child) return;
        this.opened = true;
        this.failures = 0;
        if (!this.readyDone) {
          this.readyDone = true;
          this.resolveReady(r);
        }
        this.flush();
      }) as (v: never) => void,
      reject: (e) => this.openFailed(child, e),
      sent: true,
    });
    child.postMessage({ id: openId, op: 'open', args: { file: this.file } });
  }

  private openFailed(child: Worker, e: Error): void {
    if (this.child !== child) return;
    this.child = null;
    try {
      void child.terminate();
    } catch {}
    this.scheduleRestart(e);
  }

  private onReply(child: Worker, data: DataReply): void {
    if (this.child !== child) return;
    const p = this.pending.get(data.id);
    if (!p) return;
    this.pending.delete(data.id);
    if (data.ok) p.resolve(data.result as never);
    else p.reject(new Error(data.error));
  }

  private onExit(child: Worker): void {
    if (this.child !== child) return;
    this.child = null;
    this.opened = false;
    const err = new Error('data process exited');
    for (const [id, p] of [...this.pending]) {
      if (p.sent) {
        this.pending.delete(id);
        p.reject(err);
      }
    }
    if (this.closed) return;
    this.scheduleRestart(err);
  }

  private scheduleRestart(err: Error): void {
    if (this.closed || this.timer) return;
    this.failures++;
    if (this.failures > MAX_CONSECUTIVE_FAILURES) {
      this.dead = true;
      if (!this.readyDone) {
        this.readyDone = true;
        this.rejectReady(err);
      }
      this.failAll(new Error('data process unavailable'));
      return;
    }
    const delay = Math.min(5000, 100 * 2 ** (this.failures - 1));
    this.timer = setTimeout(() => {
      this.timer = null;
      this.spawn();
    }, delay);
  }

  private failAll(err: Error): void {
    for (const [id, p] of [...this.pending]) {
      this.pending.delete(id);
      p.reject(err);
    }
    this.queue = [];
  }

  private flush(): void {
    const child = this.child;
    if (!child || !this.opened) return;
    const ids = this.queue;
    this.queue = [];
    for (const id of ids) {
      const p = this.pending.get(id);
      if (!p) continue;
      p.sent = true;
      child.postMessage({ id, op: p.op, args: p.args });
    }
  }

  private request<K extends DataOp>(op: K, args: DataArgs[K]): Promise<DataResults[K]> {
    if (this.dead) return Promise.reject(new Error('data process unavailable'));
    if (this.closed) return Promise.reject(new Error('data store closed'));
    return new Promise<DataResults[K]>((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { op, args, resolve: resolve as (v: never) => void, reject, sent: false });
      this.queue.push(id);
      this.flush();
    });
  }

  visit(url: string, title: string, typed: boolean, at: number = Date.now()): void {
    this.request('visit', { url, title, typed, at }).catch(() => {});
  }

  setTitle(url: string, title: string): void {
    this.request('title', { url, title }).catch(() => {});
  }

  bulkVisit(items: BulkVisitItem[]): Promise<number> {
    return this.request('bulkVisit', { items });
  }

  historyImport(items: HistoryImport[]): Promise<number> {
    return this.request('historyImport', { items });
  }

  suggest(text: string, limit = 8): Promise<Suggestion[]> {
    return this.request('suggest', { text, limit });
  }

  bookmarkAdd(url: string, title: string): Promise<void> {
    return this.request('bookmarkAdd', { url, title }).then(() => undefined);
  }

  bookmarkImport(items: BookmarkImport[]): Promise<number> {
    return this.request('bookmarkImport', { items });
  }

  bookmarkMove(url: string, folder: string): Promise<void> {
    return this.request('bookmarkMove', { url, folder }).then(() => undefined);
  }

  bookmarkEdit(url: string, title: string, folder: string): Promise<void> {
    return this.request('bookmarkEdit', { url, title, folder }).then(() => undefined);
  }

  bookmarkRemove(url: string): Promise<void> {
    return this.request('bookmarkRemove', { url }).then(() => undefined);
  }

  bookmarkHas(url: string): Promise<boolean> {
    return this.request('bookmarkHas', { url });
  }

  bookmarkList(): Promise<BookmarkEntry[]> {
    return this.request('bookmarkList', {});
  }

  historyList(opts: { query?: string; limit: number; before?: number }): Promise<HistoryEntry[]> {
    return this.request('historyList', opts);
  }

  historyRemove(url: string): Promise<void> {
    return this.request('historyRemove', { url }).then(() => undefined);
  }

  historyClear(since?: number): Promise<void> {
    return this.request('historyClear', since === undefined ? {} : { since }).then(() => undefined);
  }

  historySites(): Promise<DataResults['historySites']> {
    return this.request('historySites', {});
  }

  historySiteClear(site: string): Promise<number> {
    return this.request('historySiteClear', { site });
  }

  top(limit = 10): Promise<TopEntry[]> {
    return this.request('top', { limit });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.child && !this.dead) {
      try {
        await this.ready;
        await this.request('close', {});
      } catch {}
    }
    this.closed = true;
    const child = this.child;
    this.child = null;
    this.failAll(new Error('data store closed'));
    if (child) {
      try {
        void child.terminate();
      } catch {}
    }
  }

  crashForTest(): void {
    void this.child?.terminate();
  }
}
