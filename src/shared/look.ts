export interface LookAsset {
  kind: 'image' | 'video';
  type: string;
  name: string;
  file: string;
  rev: number;
  still: boolean;
}

export type LookSlot = 'background' | 'logo';

export interface Look {
  theme: string;
  tint: string;
  accent: string;
  background: { kind: 'waves' | 'theme' | 'color' | 'file'; color: string; color2: string; file: LookAsset | null; dim: number; blur: number; fit: 'cover' | 'contain' | 'tile' };
  logo: { kind: 'aurum' | 'file' | 'text' | 'clock' | 'none'; text: string; size: number; file: LookAsset | null; x: number; y: number };
  search: { shape: 'square' | 'round' | 'pill'; width: number; height: number; glass: number; text: string; hidden: boolean; x: number; y: number };
  tiles: { source: 'top' | 'bookmarks' | 'none'; columns: number; count: number; names: boolean; x: number; y: number };
}

export type LookPatch = { [K in keyof Look]?: Look[K] extends string ? string : Partial<Look[K]> };

export interface LookState {
  look: Look;
  error?: 'missing' | 'big' | 'unsupported';
}

export interface Theme {
  id: string;
  tint: string;
  accent: string;
}

export const THEMES: Theme[] = [
  { id: 'aurum', tint: '#1a2233', accent: '#f2b545' },
  { id: 'midnight', tint: '#1d3fae', accent: '#6f9bff' },
  { id: 'ocean', tint: '#0f6f78', accent: '#3cc8cf' },
  { id: 'forest', tint: '#1f6b43', accent: '#62c48d' },
  { id: 'ember', tint: '#9a3412', accent: '#ff8552' },
  { id: 'rose', tint: '#9d2255', accent: '#ff7fab' },
  { id: 'violet', tint: '#5b36b8', accent: '#ab92ff' },
  { id: 'graphite', tint: '#6b7280', accent: '#c3c9d4' },
];

export const LOOK_DEFAULT: Look = {
  theme: 'aurum',
  tint: '#1d3fae',
  accent: '#6f9bff',
  background: { kind: 'waves', color: '#1d2a44', color2: '#0b0f18', file: null, dim: 0, blur: 0, fit: 'cover' },
  logo: { kind: 'aurum', text: '', size: 56, file: null, x: 0, y: 0 },
  search: { shape: 'square', width: 620, height: 52, glass: 64, text: '', hidden: false, x: 0, y: 0 },
  tiles: { source: 'top', columns: 4, count: 8, names: true, x: 0, y: 0 },
};

const HEX = /^#[0-9a-f]{6}$/i;

function part(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : fallback;
}

function number(value: unknown, low: number, high: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value * 10) / 10)) : fallback;
}

function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

export function cleanLook(value: unknown, asset: (entry: unknown) => LookAsset | null): Look {
  const raw = part(value);
  const bg = part(raw.background);
  const logo = part(raw.logo);
  const search = part(raw.search);
  const tiles = part(raw.tiles);
  const d = LOOK_DEFAULT;
  const look: Look = {
    theme: choice(raw.theme, [...THEMES.map((theme) => theme.id), 'own'], d.theme),
    tint: color(raw.tint, d.tint),
    accent: color(raw.accent, d.accent),
    background: {
      kind: choice(bg.kind, ['waves', 'theme', 'color', 'file'] as const, d.background.kind),
      color: color(bg.color, d.background.color),
      color2: color(bg.color2, d.background.color2),
      file: asset(bg.file),
      dim: number(bg.dim, 0, 90, d.background.dim),
      blur: number(bg.blur, 0, 40, d.background.blur),
      fit: choice(bg.fit, ['cover', 'contain', 'tile'] as const, d.background.fit),
    },
    logo: {
      kind: choice(logo.kind, ['aurum', 'file', 'text', 'clock', 'none'] as const, d.logo.kind),
      text: text(logo.text, 60),
      size: number(logo.size, 24, 240, d.logo.size),
      file: asset(logo.file),
      x: number(logo.x, -100, 100, 0),
      y: number(logo.y, -100, 100, 0),
    },
    search: {
      shape: choice(search.shape, ['square', 'round', 'pill'] as const, d.search.shape),
      width: number(search.width, 280, 1000, d.search.width),
      height: number(search.height, 40, 80, d.search.height),
      glass: number(search.glass, 0, 100, d.search.glass),
      text: text(search.text, 60),
      hidden: search.hidden === true,
      x: number(search.x, -100, 100, 0),
      y: number(search.y, -100, 100, 0),
    },
    tiles: {
      source: choice(tiles.source, ['top', 'bookmarks', 'none'] as const, d.tiles.source),
      columns: Math.round(number(tiles.columns, 2, 8, d.tiles.columns)),
      count: Math.round(number(tiles.count, 1, 24, d.tiles.count)),
      names: tiles.names !== false,
      x: number(tiles.x, -100, 100, 0),
      y: number(tiles.y, -100, 100, 0),
    },
  };
  if (look.background.kind === 'file' && !look.background.file) look.background.kind = 'waves';
  if (look.logo.kind === 'file' && !look.logo.file) look.logo.kind = 'aurum';
  return look;
}

export function mergeLook(look: Look, patch: unknown): Record<string, unknown> {
  const raw = part(patch);
  const out: Record<string, unknown> = { ...look };
  for (const key of ['theme', 'tint', 'accent'] as const) if (typeof raw[key] === 'string') out[key] = raw[key];
  for (const key of ['background', 'logo', 'search', 'tiles'] as const) {
    const { file: _file, ...rest } = part(raw[key]);
    out[key] = { ...look[key], ...rest };
  }
  return out;
}

export function themeOf(look: Pick<Look, 'theme' | 'tint' | 'accent'>): Theme {
  return THEMES.find((theme) => theme.id === look.theme) ?? { id: 'own', tint: look.tint, accent: look.accent };
}

export function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

function hex(values: number[]): string {
  return `#${values.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`;
}

export function hsl(value: string): [number, number, number] {
  const [r, g, b] = rgb(value).map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

export function fromHsl(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  return hex([0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  }));
}

export function luminance(value: string): number {
  const [r, g, b] = rgb(value).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function readable(accent: string, ground: string, dark: boolean): string {
  const [h, s] = hsl(accent);
  let l = hsl(accent)[2];
  let out = accent;
  for (let step = 0; step < 40 && contrast(out, ground) < 4.5; step++) {
    l = dark ? Math.min(0.96, l + 0.02) : Math.max(0.08, l - 0.02);
    out = fromHsl(h, s, l);
  }
  return out;
}

export interface Colors {
  chrome: string;
  page: string;
  raised: string;
  field: string;
  fieldRest: string;
  fieldFocus: string;
  fieldEdge: string;
  popup: string;
  popupEdge: string;
  accent: string;
  focus: string;
  ink: string;
}

export function themeColors(look: Pick<Look, 'theme' | 'tint' | 'accent'>, dark: boolean): Colors | null {
  if (look.theme === 'aurum') return null;
  const theme = themeOf(look);
  const [h, rawS] = hsl(theme.tint);
  const s = Math.min(rawS, 0.62);
  const tone = (l: number, strength = 1) => fromHsl(h, s * strength, l);
  const accent = rgb(theme.accent);
  const popup = (base: string) => hex(rgb(base).map((value, i) => value * 0.95 + accent[i]! * 0.05));
  const ink = luminance(theme.accent) > 0.22 ? '#0b0d11' : '#ffffff';
  if (theme.id !== 'own') {
    const ground = dark
      ? { chrome: '#0b0d11', page: '#0c0f14', raised: '#1f242e', field: '#15181e', fieldRest: '#13161b', fieldFocus: '#232833', fieldEdge: '#2f3542', popup: '#14171d', popupEdge: '#2f3542' }
      : { chrome: '#dde1e8', page: '#f1f3f7', raised: '#ffffff', field: '#ffffff', fieldRest: '#eef0f4', fieldFocus: '#ffffff', fieldEdge: '#b4bcc9', popup: '#ffffff', popupEdge: '#d3d8e1' };
    return { ...ground, popup: popup(ground.popup), accent: theme.accent, focus: readable(theme.accent, ground.chrome, dark), ink };
  }
  if (dark) {
    const chrome = tone(0.085, 0.8);
    return { chrome, page: tone(0.075, 0.7), raised: tone(0.2, 0.62), field: tone(0.125, 0.7), fieldRest: tone(0.115, 0.7), fieldFocus: tone(0.2, 0.55), fieldEdge: tone(0.28, 0.5), popup: popup(tone(0.115, 0.66)), popupEdge: tone(0.26, 0.5), accent: theme.accent, focus: readable(theme.accent, chrome, true), ink };
  }
  const chrome = tone(0.87, 0.75);
  return { chrome, page: tone(0.94, 0.8), raised: '#ffffff', field: '#ffffff', fieldRest: tone(0.95, 0.8), fieldFocus: '#ffffff', fieldEdge: tone(0.72, 0.5), popup: popup('#ffffff'), popupEdge: tone(0.84, 0.5), accent: theme.accent, focus: readable(theme.accent, chrome, false), ink };
}

export function applyVars(style: CSSStyleDeclaration, names: Record<string, (colors: Colors) => string>, colors: Colors | null): void {
  for (const [name, read] of Object.entries(names)) {
    if (colors) style.setProperty(name, read(colors));
    else style.removeProperty(name);
  }
}
