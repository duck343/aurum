import { app } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OLD_PRIVATE_PREFIX } from './legacy';

const PREFIX = 'aurum-private-';
const PREFIXES = [PREFIX, OLD_PRIVATE_PREFIX];

export const isPrivate = process.argv.includes('--aurum-private');

function remove(dir: string): void {
  const doomed = `${dir}-weg`;
  try {
    renameSync(dir, doomed);
  } catch {
    return;
  }
  try {
    rmSync(doomed, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
}

export function openPrivateWindow(settings: Record<string, unknown>, url?: string): number | null {
  const dir = path.join(os.tmpdir(), `${PREFIX}${randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ...settings, restore: false, mcp: false }));
  writeFileSync(path.join(dir, 'passwords.json'), JSON.stringify({ version: 1, never: [], items: [], offer: false, fill: false }));
  const passOn = !app.isPackaged ? process.argv.filter((arg) => arg === '--aurum-test-offscreen') : [];
  const start = url && /^https?:\/\//i.test(url) ? [url] : [];
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), `--user-data-dir=${dir}`, '--aurum-private', ...passOn, ...start];
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore' });
  child.on('exit', () => setTimeout(() => remove(dir), 1500));
  child.unref();
  return child.pid ?? null;
}

export function sweepPrivate(): void {
  let names: string[] = [];
  try {
    names = readdirSync(os.tmpdir());
  } catch {
    return;
  }
  for (const name of names) {
    const ours = PREFIXES.some((prefix) => name.startsWith(prefix));
    if (ours) remove(path.join(os.tmpdir(), name.replace(/-weg$/, '')));
    if (ours && name.endsWith('-weg')) {
      try {
        rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true });
      } catch {}
    }
  }
}

export function removeOwnProfileOnQuit(): void {
  const dir = app.getPath('userData');
  if (!isPrivate || path.dirname(dir) !== os.tmpdir() || !path.basename(dir).startsWith(PREFIX)) return;
  app.on('quit', () => {
    spawn('cmd.exe', ['/d', '/c', `ping -n 4 127.0.0.1 >nul & rmdir /s /q "${dir}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
  });
}
