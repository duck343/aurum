import { app } from 'electron';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { GROUP_COLORS, type GroupColor, type ProfileInfo } from '../shared/types';

const FOLDER = 'Profiles';
const FILE = 'profiles.json';
const SWITCH = '--aurum-profile=';
const ID = /^[a-z0-9]{10}$/;
const NAME_LIMIT = 32;
const LIMIT = 12;

export const MAIN_PROFILE = 'main';

interface Stored {
  id: string;
  name: string;
  color: GroupColor;
}

function cleanName(input: unknown): string {
  return typeof input === 'string' ? input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT) : '';
}

function cleanColor(input: unknown, fallback: GroupColor): GroupColor {
  return GROUP_COLORS.includes(input as GroupColor) ? (input as GroupColor) : fallback;
}

export class Profiles {
  readonly root: string;
  readonly currentId: string;
  private main: { name: string; color: GroupColor } = { name: '', color: 'yellow' };
  private items: Stored[] = [];

  constructor() {
    const dir = app.getPath('userData');
    const asked = process.argv.find((arg) => arg.startsWith(SWITCH))?.slice(SWITCH.length) ?? '';
    const inside = ID.test(asked) && path.basename(dir) === asked && path.basename(path.dirname(dir)) === FOLDER;
    this.currentId = inside ? asked : MAIN_PROFILE;
    this.root = inside ? path.dirname(path.dirname(dir)) : dir;
    this.refresh();
  }

  get isMain(): boolean {
    return this.currentId === MAIN_PROFILE;
  }

  refresh(): void {
    let saved: { main?: { name?: unknown; color?: unknown }; profiles?: unknown } = {};
    try {
      saved = JSON.parse(readFileSync(path.join(this.root, FILE), 'utf8'));
    } catch {}
    this.main = { name: cleanName(saved?.main?.name), color: cleanColor(saved?.main?.color, 'yellow') };
    const seen = new Set<string>();
    this.items = [];
    for (const entry of Array.isArray(saved?.profiles) ? saved.profiles : []) {
      const id = (entry as Stored | null)?.id;
      const name = cleanName((entry as Stored | null)?.name);
      if (typeof id !== 'string' || !ID.test(id) || seen.has(id) || !name || this.items.length >= LIMIT) continue;
      seen.add(id);
      this.items.push({ id, name, color: cleanColor((entry as Stored).color, 'blue') });
    }
  }

  list(): ProfileInfo[] {
    return [
      { id: MAIN_PROFILE, name: this.main.name, color: this.main.color, main: true, current: this.isMain },
      ...this.items.map((item) => ({ ...item, main: false, current: item.id === this.currentId })),
    ];
  }

  current(): ProfileInfo {
    return this.list().find((item) => item.current) ?? { id: this.currentId, name: '', color: 'grey', main: false, current: true };
  }

  add(input: unknown, seed: Record<string, unknown>): string | null {
    this.refresh();
    const name = cleanName(input);
    if (!name || this.items.length >= LIMIT || this.taken(name)) return null;
    const id = randomBytes(8).toString('hex').slice(0, 10);
    const used = new Set([this.main.color, ...this.items.map((item) => item.color)]);
    const color = GROUP_COLORS.find((candidate) => !used.has(candidate)) ?? GROUP_COLORS[this.items.length % GROUP_COLORS.length]!;
    try {
      mkdirSync(this.dirOf(id), { recursive: true });
      writeFileSync(path.join(this.dirOf(id), 'settings.json'), JSON.stringify({ ...seed, mcp: false }));
    } catch {
      return null;
    }
    this.items.push({ id, name, color });
    return this.write() ? id : null;
  }

  rename(id: string, input: unknown): boolean {
    this.refresh();
    const name = cleanName(input);
    if (id === MAIN_PROFILE) {
      if (name && this.taken(name, id)) return false;
      this.main.name = name;
      return this.write();
    }
    const item = this.items.find((entry) => entry.id === id);
    if (!item || !name || this.taken(name, id)) return false;
    item.name = name;
    return this.write();
  }

  recolor(id: string, input: unknown): boolean {
    this.refresh();
    const target = id === MAIN_PROFILE ? this.main : this.items.find((entry) => entry.id === id);
    if (!target || !GROUP_COLORS.includes(input as GroupColor)) return false;
    target.color = input as GroupColor;
    return this.write();
  }

  remove(id: string): 'ok' | 'running' | 'no' {
    this.refresh();
    if (id === MAIN_PROFILE || id === this.currentId || !this.items.some((entry) => entry.id === id)) return 'no';
    const dir = this.dirOf(id);
    const doomed = `${dir}-weg`;
    if (existsSync(dir)) {
      try {
        rmSync(doomed, { recursive: true, force: true });
        renameSync(dir, doomed);
      } catch {
        return 'running';
      }
      try {
        rmSync(doomed, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {}
    }
    this.items = this.items.filter((entry) => entry.id !== id);
    return this.write() ? 'ok' : 'no';
  }

  launch(id: string): number | null {
    this.refresh();
    if (id === this.currentId) return null;
    if (id !== MAIN_PROFILE && !this.items.some((entry) => entry.id === id)) return null;
    const passOn = !app.isPackaged ? process.argv.filter((arg) => arg === '--aurum-test-offscreen' || arg === '--aurum-no-extensions') : [];
    const where = id === MAIN_PROFILE ? (app.isPackaged ? [] : [`--user-data-dir=${this.root}`]) : [`--user-data-dir=${this.dirOf(id)}`, `${SWITCH}${id}`];
    try {
      if (id !== MAIN_PROFILE) mkdirSync(this.dirOf(id), { recursive: true });
      const child = spawn(process.execPath, [...(app.isPackaged ? [] : [app.getAppPath()]), ...where, ...passOn], { detached: true, stdio: 'ignore' });
      child.unref();
      return child.pid ?? null;
    } catch {
      return null;
    }
  }

  private dirOf(id: string): string {
    return path.join(this.root, FOLDER, id);
  }

  private taken(name: string, except?: string): boolean {
    const wanted = name.toLowerCase();
    return this.list().some((item) => item.id !== except && item.name.toLowerCase() === wanted);
  }

  private write(): boolean {
    const file = path.join(this.root, FILE);
    try {
      writeFileSync(`${file}.neu`, JSON.stringify({ version: 1, main: this.main, profiles: this.items }));
      renameSync(`${file}.neu`, file);
      return true;
    } catch {
      return false;
    }
  }
}
