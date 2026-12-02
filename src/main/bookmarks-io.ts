import { app } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { BookmarkEntry, BookmarkImport } from '../shared/data';

const WINDOWS_EPOCH_OFFSET_MS = 11644473600000;
const MAX_IMPORT_CHARS = 48 * 1024 * 1024;

export interface ImportSource {
  id: string;
  name: string;
  file: string;
}

const BROWSERS: Array<{ id: string; name: string; dir: string[] }> = [
  { id: 'chrome', name: 'Chrome', dir: ['Google', 'Chrome', 'User Data', 'Default'] },
  { id: 'edge', name: 'Edge', dir: ['Microsoft', 'Edge', 'User Data', 'Default'] },
  { id: 'brave', name: 'Brave', dir: ['BraveSoftware', 'Brave-Browser', 'User Data', 'Default'] },
];

function localAppData(): string {
  const override = !app.isPackaged ? process.argv.find((arg) => arg.startsWith('--aurum-import-root='))?.slice(20) : undefined;
  return override || process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
}

export function importSources(): ImportSource[] {
  const base = localAppData();
  return BROWSERS.map((browser) => ({ id: browser.id, name: browser.name, file: path.join(base, ...browser.dir, 'Bookmarks') })).filter((source) => existsSync(source.file));
}

interface ChromiumNode {
  type?: string;
  name?: string;
  url?: string;
  date_added?: string;
  children?: ChromiumNode[];
}

function chromiumTime(value: string | undefined): number | undefined {
  const micros = Number(value);
  if (!Number.isFinite(micros) || micros <= 0) return undefined;
  const ms = Math.round(micros / 1000 - WINDOWS_EPOCH_OFFSET_MS);
  return ms > 0 ? ms : undefined;
}

export function readChromium(file: string, label: string): BookmarkImport[] {
  const data = JSON.parse(readFileSync(file, 'utf8')) as { roots?: Record<string, ChromiumNode> };
  const out: BookmarkImport[] = [];
  const walk = (node: ChromiumNode, folder: string, depth: number) => {
    if (depth > 30 || out.length > 20000) return;
    if (node.type === 'url' && node.url) {
      out.push({ url: node.url, title: node.name ?? '', folder, addedAt: chromiumTime(node.date_added) });
      return;
    }
    for (const child of node.children ?? []) {
      const next = child.type === 'folder' ? (folder ? `${folder}/${child.name ?? ''}` : child.name ?? '') : folder;
      walk(child, next, depth + 1);
    }
  };
  const roots = data.roots ?? {};
  const names: Record<string, string> = { bookmark_bar: 'Lesezeichenleiste', other: 'Weitere Lesezeichen', synced: 'Mobile Lesezeichen' };
  for (const [key, node] of Object.entries(roots)) {
    if (!node || typeof node !== 'object' || !Array.isArray(node.children)) continue;
    walk(node, `${label}/${names[key] ?? node.name ?? key}`, 0);
  }
  return out;
}

function decode(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d{1,7});/g, (_m, code: string) => (Number(code) > 0 && Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : ''))
    .replace(/&amp;/g, '&')
    .trim();
}

function encode(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function parseNetscape(html: string, label: string): BookmarkImport[] {
  const out: BookmarkImport[] = [];
  const stack: string[] = [label];
  let pending: string | null = null;
  const token = /<h3[^>]*>([^<]*)<\/h3>|<a\s([^>]*)>([^<]*)<\/a>|<dl[^>]*>|<\/dl>/gi;
  if (html.length > MAX_IMPORT_CHARS) html = html.slice(0, MAX_IMPORT_CHARS);
  let match: RegExpExecArray | null;
  let depth = 0;
  while ((match = token.exec(html)) && out.length < 20000) {
    const tag = match[0].slice(0, 3).toLowerCase();
    if (match[1] !== undefined) {
      pending = decode(match[1].replace(/<[^>]+>/g, ''));
    } else if (match[2] !== undefined) {
      const href = /href\s*=\s*"([^"]*)"/i.exec(match[2])?.[1] ?? /href\s*=\s*'([^']*)'/i.exec(match[2])?.[1];
      const added = Number(/add_date\s*=\s*"(\d+)"/i.exec(match[2])?.[1]);
      if (href) out.push({ url: decode(href), title: decode(match[3].replace(/<[^>]+>/g, '')), folder: stack.filter(Boolean).join('/'), addedAt: added > 0 ? added * 1000 : undefined });
    } else if (tag === '<dl') {
      depth++;
      if (depth > 1) stack.push(pending ?? '');
      pending = null;
    } else if (tag === '</d') {
      if (depth > 1) stack.pop();
      depth = Math.max(0, depth - 1);
    }
  }
  return out;
}

export function toNetscape(entries: BookmarkEntry[]): string {
  const lines = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>', '<DL><p>'];
  const byFolder = new Map<string, BookmarkEntry[]>();
  for (const entry of entries) {
    const list = byFolder.get(entry.folder) ?? [];
    list.push(entry);
    byFolder.set(entry.folder, list);
  }
  const folders = [...byFolder.keys()].sort((a, b) => a.localeCompare(b));
  const open: string[] = [];
  const indent = () => '    '.repeat(open.length + 1);
  for (const folder of folders) {
    const parts = folder ? folder.split('/') : [];
    let common = 0;
    while (common < open.length && common < parts.length && open[common] === parts[common]) common++;
    while (open.length > common) {
      open.pop();
      lines.push(`${indent()}</DL><p>`);
    }
    for (const part of parts.slice(common)) {
      lines.push(`${indent()}<DT><H3>${encode(part)}</H3>`);
      lines.push(`${indent()}<DL><p>`);
      open.push(part);
    }
    for (const entry of byFolder.get(folder) ?? []) {
      lines.push(`${indent()}<DT><A HREF="${encode(entry.url)}" ADD_DATE="${Math.round(entry.addedAt / 1000)}">${encode(entry.title || entry.url)}</A>`);
    }
  }
  while (open.length) {
    open.pop();
    lines.push(`${indent()}</DL><p>`);
  }
  lines.push('</DL><p>');
  return `${lines.join('\n')}\n`;
}
