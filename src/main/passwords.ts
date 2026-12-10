import { clipboard, ipcMain, safeStorage, type Session, type WebContents, type WebFrameMain } from 'electron';
import { randomInt, randomUUID } from 'node:crypto';
import { PAGE_CHANNEL } from '../shared/page';
import type { PasswordEntry, PasswordOffer } from '../shared/types';
import { readJson, writeJson } from './store';

const FILE = 'passwords.json';
const CLEAR_AFTER_MS = 30000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#$%&*+-=?@_';

interface Item {
  id: string;
  origin: string;
  username: string;
  secret: string;
  created: number;
  used: number;
}

interface Data {
  version: 1;
  never: string[];
  items: Item[];
  offer: boolean;
  fill: boolean;
}

interface Pending extends PasswordOffer {
  password: string;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

export function loginOrigin(frame: WebFrameMain | null | undefined): string | null {
  if (!frame || frame !== frame.top) return null;
  let url: URL;
  try {
    url = new URL(frame.url);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.origin;
  return null;
}

export class PasswordVault {
  private readonly data: Data;
  private readonly offers = new Map<number, Pending>();
  private nextOffer = 1;
  private readonly filled = new Set<number>();

  constructor(
    private readonly session: Session,
    private readonly onChange: (webContentsId: number) => void,
    private readonly withheld: (webContentsId: number) => boolean = () => false,
    private readonly mayPick: (webContentsId: number) => boolean = () => true,
  ) {
    const raw = readJson<Partial<Data>>(FILE, {});
    this.data = {
      version: 1,
      never: Array.isArray(raw.never) ? raw.never.filter((item): item is string => typeof item === 'string') : [],
      items: Array.isArray(raw.items) ? raw.items.filter((item) => item && typeof item.secret === 'string' && typeof item.origin === 'string') : [],
      offer: raw.offer !== false,
      fill: raw.fill !== false,
    };

    ipcMain.on(PAGE_CHANNEL.credentials, (event, username: unknown, password: unknown) => {
      if (event.sender.session !== this.session || typeof username !== 'string' || typeof password !== 'string') return;
      if (!password || password.length > 500 || username.length > 200 || !this.available || !this.data.offer) return;
      const origin = loginOrigin(event.senderFrame);
      if (!origin || this.data.never.includes(origin)) return;
      const same = this.data.items.find((item) => item.origin === origin && item.username === username);
      if (same && this.reveal(same) === password) {
        same.used = Date.now();
        this.save();
        return;
      }
      const current = this.offers.get(event.sender.id);
      if (current && current.origin === origin && current.username === username && current.password === password) return;
      this.offers.set(event.sender.id, { id: this.nextOffer++, origin, username, password, update: !!same });
      this.onChange(event.sender.id);
    });

    ipcMain.handle(PAGE_CHANNEL.fill, (event) => {
      if (event.sender.session !== this.session || !this.available || !this.data.fill || this.withheld(event.sender.id)) return null;
      const origin = loginOrigin(event.senderFrame);
      if (!origin) return null;
      const best = this.data.items.filter((item) => item.origin === origin).sort((a, b) => b.used - a.used)[0];
      if (!best) return null;
      const password = this.reveal(best);
      if (password === null) return null;
      this.noteFilled(event.sender);
      return { username: best.username, password };
    });

    ipcMain.handle(PAGE_CHANNEL.logins, (event) => {
      const none = { logins: [], emptyOnly: true };
      if (event.sender.session !== this.session || !this.available || !this.mayPick(event.sender.id)) return none;
      const origin = loginOrigin(event.senderFrame);
      if (!origin) return none;
      const logins = this.data.items
        .filter((item) => item.origin === origin)
        .sort((a, b) => b.used - a.used)
        .map((item) => ({ id: item.id, username: item.username }));
      return { logins, emptyOnly: this.withheld(event.sender.id) };
    });

    ipcMain.handle(PAGE_CHANNEL.login, (event, id: unknown) => {
      if (event.sender.session !== this.session || !this.available || typeof id !== 'string' || !this.mayPick(event.sender.id)) return null;
      const origin = loginOrigin(event.senderFrame);
      const item = origin ? this.data.items.find((entry) => entry.id === id && entry.origin === origin) : undefined;
      if (!item) return null;
      const password = this.reveal(item);
      if (password === null) return null;
      item.used = Date.now();
      this.save();
      this.noteFilled(event.sender);
      return { username: item.username, password };
    });
  }

  hasLogin(origin: string): boolean {
    return this.data.items.some((item) => item.origin === origin);
  }

  filledIn(webContentsId: number): boolean {
    return this.filled.has(webContentsId);
  }

  private noteFilled(contents: WebContents): void {
    const id = contents.id;
    if (this.filled.has(id)) return;
    this.filled.add(id);
    const forget = () => {
      this.filled.delete(id);
      if (!contents.isDestroyed()) contents.off('did-navigate', forget);
    };
    contents.once('did-navigate', forget);
    contents.once('destroyed', forget);
  }

  get available(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  offerFor(webContentsId: number | undefined): PasswordOffer | null {
    const offer = webContentsId === undefined ? undefined : this.offers.get(webContentsId);
    return offer ? { id: offer.id, origin: offer.origin, username: offer.username, update: offer.update } : null;
  }

  answer(webContentsId: number, id: number, choice: 'save' | 'never' | 'dismiss'): void {
    const offer = this.offers.get(webContentsId);
    if (!offer || offer.id !== id) return;
    this.offers.delete(webContentsId);
    if (choice === 'save') {
      const secret = safeStorage.encryptString(offer.password).toString('base64');
      const now = Date.now();
      const existing = this.data.items.find((item) => item.origin === offer.origin && item.username === offer.username);
      if (existing) {
        existing.secret = secret;
        existing.used = now;
      } else {
        this.data.items.push({ id: randomUUID(), origin: offer.origin, username: offer.username, secret, created: now, used: now });
      }
      this.save();
    } else if (choice === 'never') {
      if (!this.data.never.includes(offer.origin)) this.data.never.push(offer.origin);
      this.save();
    }
    this.onChange(webContentsId);
  }

  get offerEnabled(): boolean {
    return this.data.offer;
  }

  get fillEnabled(): boolean {
    return this.data.fill;
  }

  setOption(name: 'offer' | 'fill', on: boolean): void {
    this.data[name] = on;
    if (name === 'offer' && !on) this.offers.clear();
    this.save();
  }

  neverList(): string[] {
    return [...this.data.never].sort();
  }

  neverRemove(origin: string): void {
    const index = this.data.never.indexOf(origin);
    if (index < 0) return;
    this.data.never.splice(index, 1);
    this.save();
  }

  forget(webContentsId: number): void {
    this.offers.delete(webContentsId);
  }

  list(): PasswordEntry[] {
    return this.data.items
      .map((item) => ({ id: item.id, origin: item.origin, username: item.username, used: item.used }))
      .sort((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));
  }

  copy(id: string): boolean {
    const item = this.data.items.find((entry) => entry.id === id);
    const password = item ? this.reveal(item) : null;
    if (password === null) return false;
    this.toClipboard(password);
    return true;
  }

  remove(id: string): void {
    const index = this.data.items.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.data.items.splice(index, 1);
    this.save();
  }

  importCsv(text: string): { added: number; updated: number; skipped: number } {
    const rows = parseCsv(text);
    const result = { added: 0, updated: 0, skipped: 0 };
    if (!this.available || rows.length < 2) return result;
    const header = rows[0]!.map((cell) => cell.trim().toLowerCase());
    const col = (names: string[]) => header.findIndex((cell) => names.includes(cell));
    const urlAt = col(['url', 'origin', 'website', 'login_uri']);
    const userAt = col(['username', 'user', 'login', 'login_username', 'email']);
    const passAt = col(['password', 'login_password']);
    if (urlAt < 0 || passAt < 0) return result;
    return this.importLogins(rows.slice(1, 20001).map((row) => ({ url: row[urlAt] ?? '', username: userAt >= 0 ? row[userAt] ?? '' : '', password: row[passAt] ?? '' })));
  }

  importLogins(entries: Array<{ url: string; username: string; password: string }>): { added: number; updated: number; skipped: number } {
    const result = { added: 0, updated: 0, skipped: 0 };
    if (!this.available) return result;
    const now = Date.now();
    for (const entry of entries.slice(0, 20000)) {
      const password = entry.password;
      let origin: string | null = null;
      try {
        const url = new URL(entry.url.trim());
        if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) origin = url.origin;
      } catch {}
      const username = entry.username.slice(0, 200);
      if (!origin || !password || password.length > 500) {
        result.skipped++;
        continue;
      }
      const secret = safeStorage.encryptString(password).toString('base64');
      const existing = this.data.items.find((item) => item.origin === origin && item.username === username);
      if (existing) {
        if (this.reveal(existing) === password) continue;
        existing.secret = secret;
        result.updated++;
      } else {
        this.data.items.push({ id: randomUUID(), origin, username, secret, created: now, used: 0 });
        result.added++;
      }
    }
    if (result.added || result.updated) this.save();
    return result;
  }

  exportCsv(): string {
    const quote = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const lines = ['name,url,username,password,note'];
    for (const item of this.data.items) {
      const password = this.reveal(item);
      if (password === null) continue;
      lines.push([new URL(item.origin).hostname, item.origin, item.username, password, ''].map(quote).join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  generate(): boolean {
    const classes = [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/];
    let password = '';
    do {
      password = Array.from({ length: 20 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    } while (!classes.every((pattern) => pattern.test(password)));
    this.toClipboard(password);
    return true;
  }

  private toClipboard(secret: string): void {
    clipboard.writeText(secret);
    setTimeout(() => {
      void Promise.resolve(clipboard.readText()).then((text) => {
        if (text === secret) clipboard.clear();
      });
    }, CLEAR_AFTER_MS).unref();
  }

  private reveal(item: Item): string | null {
    try {
      return safeStorage.decryptString(Buffer.from(item.secret, 'base64'));
    } catch {
      return null;
    }
  }

  private save(): void {
    writeJson(FILE, this.data);
  }
}
