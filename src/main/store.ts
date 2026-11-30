import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path.join(app.getPath('userData'), name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonNow(name: string, value: unknown): void {
  try {
    writeFileSync(path.join(app.getPath('userData'), name), JSON.stringify(value));
  } catch {}
}

export function writeJson(name: string, value: unknown): void {
  writeFile(path.join(app.getPath('userData'), name), JSON.stringify(value)).catch(() => {});
}
