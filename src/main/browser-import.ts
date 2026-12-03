import { app } from 'electron';
import { execFile } from 'node:child_process';
import { createDecipheriv } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BookmarkImport, HistoryImport } from '../shared/data';
import type { ImportKind } from '../shared/types';
import { readChromium } from './bookmarks-io';

const WINDOWS_EPOCH_OFFSET_MS = 11644473600000;
const HISTORY_LIMIT = 20000;
const LOGIN_LIMIT = 5000;
const UNPROTECT_TIMEOUT_MS = 15000;

export interface LoginImport {
  url: string;
  username: string;
  password: string;
}

export interface ImportSource {
  id: string;
  name: string;
  kind: 'chromium' | 'firefox';
  dir: string;
  stateFile: string;
  has: Record<ImportKind, boolean>;
}

export interface ImportBatch {
  bookmarks: BookmarkImport[];
  history: HistoryImport[];
  logins: LoginImport[];
  locked: number;
  failed: ImportKind[];
}

const CHROMIUM: Array<{ id: string; name: string; roaming?: boolean; dir: string[] }> = [
  { id: 'chrome', name: 'Chrome', dir: ['Google', 'Chrome', 'User Data'] },
  { id: 'edge', name: 'Edge', dir: ['Microsoft', 'Edge', 'User Data'] },
  { id: 'brave', name: 'Brave', dir: ['BraveSoftware', 'Brave-Browser', 'User Data'] },
  { id: 'vivaldi', name: 'Vivaldi', dir: ['Vivaldi', 'User Data'] },
  { id: 'chromium', name: 'Chromium', dir: ['Chromium', 'User Data'] },
  { id: 'opera', name: 'Opera', roaming: true, dir: ['Opera Software', 'Opera Stable'] },
  { id: 'operagx', name: 'Opera GX', roaming: true, dir: ['Opera Software', 'Opera GX Stable'] },
];

function roots(): { local: string; roaming: string } {
  const override = !app.isPackaged ? process.argv.find((arg) => arg.startsWith('--aurum-import-root='))?.slice(20) : undefined;
  if (override) return { local: override, roaming: path.join(override, 'Roaming') };
  const home = app.getPath('home');
  return { local: process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), roaming: process.env.APPDATA || path.join(home, 'AppData', 'Roaming') };
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function chromiumSources(base: string, browser: { id: string; name: string }): ImportSource[] {
  if (!existsSync(base)) return [];
  const stateFile = path.join(base, 'Local State');
  let names: Record<string, { name?: unknown }> = {};
  try {
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as { profile?: { info_cache?: Record<string, { name?: unknown }> } };
    names = state.profile?.info_cache ?? {};
  } catch {}
  const folders = Object.keys(names).filter((folder) => /^[\w .-]{1,60}$/.test(folder) && !folder.includes('..') && folder !== 'Default');
  folders.unshift('Default');
  folders.push('');
  const found: Array<{ folder: string; label: string; source: ImportSource }> = [];
  for (const folder of folders) {
    const dir = folder ? path.join(base, folder) : base;
    const has = { bookmarks: existsSync(path.join(dir, 'Bookmarks')), history: existsSync(path.join(dir, 'History')), passwords: existsSync(path.join(dir, 'Login Data')) };
    if (!has.bookmarks && !has.history && !has.passwords) continue;
    const given = names[folder]?.name;
    const first = found.length === 0;
    found.push({
      folder,
      label: typeof given === 'string' && given.trim() ? given.trim().slice(0, 40) : folder || browser.name,
      source: { id: first ? browser.id : `${browser.id}-${slug(folder) || 'root'}`, name: browser.name, kind: 'chromium', dir, stateFile, has },
    });
  }
  if (found.length > 1) for (const entry of found) entry.source.name = `${browser.name} (${entry.label})`;
  return found.map((entry) => entry.source);
}

function firefoxSources(base: string): ImportSource[] {
  let folders: string[] = [];
  try {
    folders = readdirSync(base).filter((folder) => existsSync(path.join(base, folder, 'places.sqlite')));
  } catch {
    return [];
  }
  folders.sort((a, b) => Number(b.includes('default-release')) - Number(a.includes('default-release')) || a.localeCompare(b));
  return folders.slice(0, 6).map((folder, index) => ({
    id: index === 0 ? 'firefox' : `firefox-${slug(folder)}`,
    name: folders.length > 1 ? `Firefox (${folder.replace(/^[^.]*\./, '').slice(0, 40)})` : 'Firefox',
    kind: 'firefox' as const,
    dir: path.join(base, folder),
    stateFile: '',
    has: { bookmarks: true, history: true, passwords: false },
  }));
}

let known: { at: number; list: ImportSource[] } | null = null;

export function importSources(): ImportSource[] {
  if (known && Date.now() - known.at < 5000) return known.list;
  known = { at: Date.now(), list: findSources() };
  return known.list;
}

function findSources(): ImportSource[] {
  const { local, roaming } = roots();
  return [...CHROMIUM.flatMap((browser) => chromiumSources(path.join(browser.roaming ? roaming : local, ...browser.dir), browser)), ...firefoxSources(path.join(roaming, 'Mozilla', 'Firefox', 'Profiles'))].slice(0, 24);
}

async function withCopy<T>(file: string, run: (db: DatabaseSync) => T): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aurum-import-'));
  const copy = path.join(dir, 'daten.sqlite');
  try {
    await copyFile(file, copy);
    for (const suffix of ['-wal', '-journal']) {
      if (existsSync(file + suffix)) await copyFile(file + suffix, copy + suffix).catch(() => {});
    }
    const db = new DatabaseSync(copy);
    try {
      return run(db);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

function web(url: unknown): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url) && url.length <= 2048;
}

function historyRows(rows: Array<Record<string, unknown>>, toMs: (value: number) => number): HistoryImport[] {
  const out: HistoryImport[] = [];
  for (const row of rows) {
    const at = Math.round(toMs(Number(row.last)));
    if (!web(row.url) || !Number.isFinite(at) || at <= 0) continue;
    out.push({ url: row.url, title: typeof row.title === 'string' ? row.title.slice(0, 300) : '', visits: Math.max(1, Math.min(100000, Number(row.visits) || 1)), typed: Math.max(0, Math.min(100000, Number(row.typed) || 0)), at: Math.min(at, Date.now()) });
  }
  return out;
}

function chromiumHistory(dir: string): Promise<HistoryImport[]> {
  return withCopy(path.join(dir, 'History'), (db) => {
    const rows = db.prepare(`SELECT url, title, visit_count AS visits, typed_count AS typed, last_visit_time / 1000 AS last FROM urls WHERE hidden = 0 AND last_visit_time > 0 ORDER BY last_visit_time DESC LIMIT ${HISTORY_LIMIT}`).all() as Array<Record<string, unknown>>;
    return historyRows(rows, (ms) => ms - WINDOWS_EPOCH_OFFSET_MS);
  });
}

function firefoxHistory(dir: string): Promise<HistoryImport[]> {
  return withCopy(path.join(dir, 'places.sqlite'), (db) => {
    const rows = db.prepare(`SELECT url, title, visit_count AS visits, typed, last_visit_date / 1000 AS last FROM moz_places WHERE hidden = 0 AND visit_count > 0 AND last_visit_date > 0 ORDER BY last_visit_date DESC LIMIT ${HISTORY_LIMIT}`).all() as Array<Record<string, unknown>>;
    return historyRows(rows, (ms) => ms);
  });
}

const FIREFOX_ROOTS: Record<string, string> = { toolbar_____: 'Lesezeichenleiste', menu________: 'Lesezeichen-Menü', unfiled_____: 'Weitere Lesezeichen', mobile______: 'Mobile Lesezeichen' };

function firefoxBookmarks(dir: string, label: string): Promise<BookmarkImport[]> {
  return withCopy(path.join(dir, 'places.sqlite'), (db) => {
    const rows = db.prepare('SELECT b.id AS id, b.parent AS parent, b.type AS type, b.title AS title, b.guid AS guid, b.dateAdded / 1000 AS added, p.url AS url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ORDER BY b.parent, b.position').all() as Array<Record<string, unknown>>;
    const folders = new Map<number, { parent: number; name: string }>();
    for (const row of rows) {
      if (Number(row.type) !== 2) continue;
      const guid = typeof row.guid === 'string' ? row.guid : '';
      folders.set(Number(row.id), { parent: Number(row.parent), name: FIREFOX_ROOTS[guid] ?? (typeof row.title === 'string' ? row.title : '') });
    }
    const pathOf = (id: number): string => {
      const parts: string[] = [];
      for (let depth = 0, at = id; depth < 30 && folders.has(at); depth += 1) {
        const folder = folders.get(at)!;
        if (folder.name) parts.unshift(folder.name);
        at = folder.parent;
      }
      return [label, ...parts].join('/');
    };
    const out: BookmarkImport[] = [];
    for (const row of rows) {
      if (Number(row.type) !== 1 || !web(row.url) || out.length >= 20000) continue;
      const added = Math.round(Number(row.added));
      out.push({ url: row.url, title: typeof row.title === 'string' ? row.title : '', folder: pathOf(Number(row.parent)), addedAt: added > 0 ? added : undefined });
    }
    return out;
  });
}

function unprotect(data: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = "Add-Type -AssemblyName System.Security; $in = [Console]::In.ReadLine(); [Console]::Out.Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($in), $null, 'CurrentUser')))";
    const child = execFile(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: UNPROTECT_TIMEOUT_MS, maxBuffer: 65536 }, (error, stdout) => {
      const text = String(stdout ?? '').trim();
      if (error || !/^[A-Za-z0-9+/=]+$/.test(text)) resolve(null);
      else resolve(Buffer.from(text, 'base64'));
    });
    child.stdin?.end(`${data.toString('base64')}\n`);
  });
}

async function chromiumKey(stateFile: string): Promise<Buffer | null> {
  try {
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as { os_crypt?: { encrypted_key?: unknown } };
    const packed = state.os_crypt?.encrypted_key;
    if (typeof packed !== 'string') return null;
    const raw = Buffer.from(packed, 'base64');
    if (raw.subarray(0, 5).toString('latin1') !== 'DPAPI') return null;
    const key = await unprotect(raw.subarray(5));
    return key && key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

function openSecret(key: Buffer, value: Buffer): string | null {
  if (value.length < 3 + 12 + 16) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(3, 15));
    decipher.setAuthTag(value.subarray(value.length - 16));
    return Buffer.concat([decipher.update(value.subarray(15, value.length - 16)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

async function chromiumLogins(source: ImportSource): Promise<{ logins: LoginImport[]; locked: number }> {
  const rows = await withCopy(path.join(source.dir, 'Login Data'), (db) =>
    (db.prepare(`SELECT origin_url AS url, username_value AS username, password_value AS secret FROM logins WHERE blacklisted_by_user = 0 ORDER BY date_last_used DESC LIMIT ${LOGIN_LIMIT}`).all() as Array<Record<string, unknown>>).map((row) => ({
      url: typeof row.url === 'string' ? row.url : '',
      username: typeof row.username === 'string' ? row.username : '',
      secret: row.secret instanceof Uint8Array ? Buffer.from(row.secret) : Buffer.alloc(0),
    })),
  );
  const open = rows.filter((row) => ['v10', 'v11'].includes(row.secret.subarray(0, 3).toString('latin1')));
  let locked = rows.filter((row) => row.secret.length > 0).length - open.length;
  const logins: LoginImport[] = [];
  const key = open.length ? await chromiumKey(source.stateFile) : null;
  for (const row of open) {
    const password = key ? openSecret(key, row.secret) : null;
    if (password === null) locked += 1;
    else if (password) logins.push({ url: row.url, username: row.username, password });
  }
  return { logins, locked };
}

export async function readBrowser(source: ImportSource, kinds: ImportKind[], label: string): Promise<ImportBatch> {
  const batch: ImportBatch = { bookmarks: [], history: [], logins: [], locked: 0, failed: [] };
  const wanted = (kind: ImportKind) => kinds.includes(kind) && source.has[kind];
  if (wanted('bookmarks')) {
    try {
      batch.bookmarks = source.kind === 'firefox' ? await firefoxBookmarks(source.dir, label) : readChromium(path.join(source.dir, 'Bookmarks'), label);
    } catch {
      batch.failed.push('bookmarks');
    }
  }
  if (wanted('history')) {
    try {
      batch.history = source.kind === 'firefox' ? await firefoxHistory(source.dir) : await chromiumHistory(source.dir);
    } catch {
      batch.failed.push('history');
    }
  }
  if (wanted('passwords') && source.kind === 'chromium') {
    try {
      const result = await chromiumLogins(source);
      batch.logins = result.logins;
      batch.locked = result.locked;
    } catch {
      batch.failed.push('passwords');
    }
  }
  return batch;
}
