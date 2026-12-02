import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const waiting = new Map<string, string | null>();
const active = new Map<string, string>();
let closing = false;
let hooked = false;

export function readJson<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path.join(app.getPath('userData'), name), 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeNow(file: string, text: string): void {
  try {
    writeFileSync(file, text);
  } catch {}
}

async function drain(file: string): Promise<void> {
  for (;;) {
    const text = waiting.get(file);
    if (text === null || text === undefined) {
      waiting.delete(file);
      return;
    }
    waiting.set(file, null);
    active.set(file, text);
    const draft = `${file}.neu`;
    try {
      await writeFile(draft, text);
      if (closing) return;
      await rename(draft, file);
    } catch {
      if (closing) return;
      await writeFile(file, text).catch(() => {});
    }
    active.delete(file);
  }
}

export function flushJson(): void {
  closing = true;
  for (const [file, text] of waiting) {
    const latest = text ?? active.get(file);
    if (latest !== undefined) writeNow(file, latest);
  }
  waiting.clear();
  active.clear();
}

export function writeJsonNow(name: string, value: unknown): void {
  const file = path.join(app.getPath('userData'), name);
  const text = JSON.stringify(value);
  if (waiting.has(file)) {
    waiting.set(file, text);
    active.delete(file);
  }
  writeNow(file, text);
}

export function writeJson(name: string, value: unknown): void {
  const file = path.join(app.getPath('userData'), name);
  const text = JSON.stringify(value);
  if (closing) {
    writeNow(file, text);
    return;
  }
  if (!hooked) {
    hooked = true;
    app.on('will-quit', flushJson);
  }
  const idle = !waiting.has(file);
  waiting.set(file, text);
  if (idle) void drain(file);
}
