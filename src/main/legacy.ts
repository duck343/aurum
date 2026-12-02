import { app } from 'electron';
import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs';
import path from 'node:path';

const OLD_ORIGIN = 'app://bolt/';
const NEW_ORIGIN = 'app://aurum/';
const OLD_PART = '.bolt-teil';
const OLD_DATABASE = 'bolt.db';

export const OLD_HOST = 'bolt';
export const OLD_PRIVATE_PREFIX = 'bolt-private-';
export const OLD_REGISTRY = { app: 'Bolt', url: 'BoltURL', html: 'BoltHTML' };

function empty(dir: string): boolean {
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

export function profileDir(store: boolean): string {
  const root = app.getPath('appData');
  const [name, old] = app.isPackaged ? ['Aurum', 'Bolt'] : ['Aurum-dev', 'Bolt-dev'];
  const target = path.join(root, name);
  const legacy = path.join(root, old);
  if (!existsSync(legacy)) return target;
  if (existsSync(target) && !empty(target)) return target;
  if (store) return legacy;
  try {
    if (existsSync(target)) rmdirSync(target);
    renameSync(legacy, target);
    return target;
  } catch {
    return legacy;
  }
}

export function adoptDatabase(dir: string, name: string): void {
  if (existsSync(path.join(dir, name)) || !existsSync(path.join(dir, OLD_DATABASE))) return;
  for (const suffix of ['-wal', '-shm', '']) {
    try {
      renameSync(path.join(dir, OLD_DATABASE + suffix), path.join(dir, name + suffix));
    } catch {}
  }
}

export function adoptPart(file: string, suffix: string): void {
  try {
    if (existsSync(file + OLD_PART) && !existsSync(file + suffix)) renameSync(file + OLD_PART, file + suffix);
  } catch {}
}

export function currentUrl(url: string): string {
  return url.startsWith(OLD_ORIGIN) ? NEW_ORIGIN + url.slice(OLD_ORIGIN.length) : url;
}

export function currentUrls<T>(value: T): T {
  const text = JSON.stringify(value);
  return text.includes(OLD_ORIGIN) ? (JSON.parse(text.replaceAll(OLD_ORIGIN, NEW_ORIGIN)) as T) : value;
}
