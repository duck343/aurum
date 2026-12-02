export interface KeyAction {
  id: string;
  combo: string;
}

export interface KeyParts {
  control: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export const KEY_ACTIONS: KeyAction[] = [
  { id: 'new-tab', combo: 'Ctrl+T' },
  { id: 'close-tab', combo: 'Ctrl+W' },
  { id: 'reopen-tab', combo: 'Ctrl+Shift+T' },
  { id: 'new-window', combo: 'Ctrl+N' },
  { id: 'private-tab', combo: 'Ctrl+Shift+N' },
  { id: 'address', combo: 'Ctrl+L' },
  { id: 'find', combo: 'Ctrl+F' },
  { id: 'reload', combo: 'Ctrl+R' },
  { id: 'hard-reload', combo: 'Ctrl+Shift+R' },
  { id: 'back', combo: 'Alt+ArrowLeft' },
  { id: 'forward', combo: 'Alt+ArrowRight' },
  { id: 'next-tab', combo: 'Ctrl+PageDown' },
  { id: 'previous-tab', combo: 'Ctrl+PageUp' },
  { id: 'bookmark', combo: 'Ctrl+D' },
  { id: 'bookmarks', combo: 'Ctrl+Shift+B' },
  { id: 'history', combo: 'Ctrl+H' },
  { id: 'downloads', combo: 'Ctrl+J' },
  { id: 'sidebar', combo: 'Ctrl+B' },
  { id: 'palette', combo: 'Ctrl+K' },
  { id: 'tab-search', combo: 'Ctrl+Shift+A' },
  { id: 'settings', combo: 'Ctrl+Comma' },
  { id: 'clear-data', combo: 'Ctrl+Shift+Delete' },
  { id: 'print', combo: 'Ctrl+P' },
  { id: 'save', combo: 'Ctrl+S' },
  { id: 'screenshot', combo: 'Ctrl+Shift+S' },
  { id: 'reader', combo: 'F9' },
  { id: 'fullscreen', combo: 'F11' },
  { id: 'devtools', combo: 'F12' },
  { id: 'zoom-in', combo: 'Ctrl+Plus' },
  { id: 'zoom-out', combo: 'Ctrl+Minus' },
  { id: 'zoom-reset', combo: 'Ctrl+0' },
];

const RESERVED = new Set(['Ctrl+Tab', 'Ctrl+Shift+Tab', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Shift+V', 'Alt+F4', 'Alt+Tab', 'Ctrl+Shift+I', 'Alt+D', 'F3', 'F5', 'F6', 'Ctrl+F5', 'Ctrl+Shift+F5', 'Shift+F5', ...'123456789'.split('').map((digit) => `Ctrl+${digit}`)]);
const NAMED: Record<string, string> = { ',': 'Comma', '+': 'Plus', '=': 'Plus', '-': 'Minus', '.': 'Period', ' ': 'Space' };
const UNNAMED: Record<string, string> = { Comma: ',', Plus: '+', Minus: '-', Period: '.', Space: ' ' };
const KEYS = /^([A-Z0-9]|F([1-9]|1[0-2])|Comma|Plus|Minus|Period|Space|Tab|Delete|Insert|Home|End|PageUp|PageDown|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Backspace|Enter)$/;
const GERMAN: Record<string, string> = { Ctrl: 'Strg', Shift: 'Umschalt', Comma: 'Komma', Delete: 'Entf', Insert: 'Einfg', Home: 'Pos1', End: 'Ende', PageUp: 'Bild auf', PageDown: 'Bild ab', ArrowLeft: 'Pfeil links', ArrowRight: 'Pfeil rechts', ArrowUp: 'Pfeil oben', ArrowDown: 'Pfeil unten', Space: 'Leertaste', Period: 'Punkt', Backspace: 'Rück' };
const FROM_GERMAN: Record<string, string> = Object.fromEntries(Object.entries(GERMAN).map(([key, value]) => [value, key]));

export function comboOf(parts: KeyParts): string | null {
  const raw = parts.key;
  if (!raw || raw === 'Control' || raw === 'Shift' || raw === 'Alt' || raw === 'Meta' || raw === 'AltGraph' || raw === 'Dead' || raw === 'Unidentified') return null;
  const key = NAMED[raw] ?? (raw.length === 1 ? raw.toUpperCase() : raw);
  if (!KEYS.test(key)) return null;
  return [parts.control ? 'Ctrl' : '', parts.alt ? 'Alt' : '', parts.shift ? 'Shift' : '', key].filter(Boolean).join('+');
}

export function partsOf(combo: string): KeyParts {
  const tokens = combo.split('+');
  const key = tokens[tokens.length - 1] ?? '';
  const plain = UNNAMED[key] ?? (key.length === 1 ? key.toLowerCase() : key);
  return { control: tokens.includes('Ctrl'), alt: tokens.includes('Alt'), shift: tokens.includes('Shift'), key: plain };
}

export function validCombo(combo: string): boolean {
  const tokens = combo.split('+');
  const key = tokens.pop() ?? '';
  if (!KEYS.test(key) || tokens.some((token) => token !== 'Ctrl' && token !== 'Alt' && token !== 'Shift') || new Set(tokens).size !== tokens.length) return false;
  if (RESERVED.has(combo) || (tokens.includes('Ctrl') && tokens.includes('Alt'))) return false;
  if (/^F([1-9]|1[0-2])$/.test(key)) return true;
  if (key === 'Enter' || key === 'Backspace' || key === 'Tab' || key === 'Space') return false;
  return tokens.includes('Ctrl') || tokens.includes('Alt');
}

export function comboLabel(combo: string): string {
  return combo.split('+').map((token) => GERMAN[token] ?? token).join('+');
}

export function labelCombo(label: string): string {
  return label.split('+').map((token) => FROM_GERMAN[token.trim()] ?? token.trim()).join('+');
}

export function cleanKeys(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') return out;
  const used = new Set<string>();
  for (const action of KEY_ACTIONS) {
    const combo = (input as Record<string, unknown>)[action.id];
    if (typeof combo !== 'string' || combo === action.combo || !validCombo(combo) || used.has(combo)) continue;
    used.add(combo);
    out[action.id] = combo;
  }
  for (const [id, combo] of Object.entries(out)) {
    const clash = KEY_ACTIONS.find((action) => action.id !== id && (out[action.id] ?? action.combo) === combo);
    if (clash) delete out[id];
  }
  return out;
}

export class Keymap {
  private byPressed = new Map<string, string>();
  private moved = new Set<string>();

  constructor(private overrides: Record<string, string> = {}) {
    this.rebuild();
  }

  get custom(): Record<string, string> {
    return { ...this.overrides };
  }

  get active(): boolean {
    return this.byPressed.size > 0;
  }

  comboFor(id: string): string {
    return this.overrides[id] ?? KEY_ACTIONS.find((action) => action.id === id)?.combo ?? '';
  }

  changed(): Record<string, string> {
    return Object.fromEntries(KEY_ACTIONS.filter((action) => this.overrides[action.id]).map((action) => [action.combo, this.overrides[action.id]!]));
  }

  resolve(combo: string): string | null {
    const target = this.byPressed.get(combo);
    if (target) return target;
    return this.moved.has(combo) ? null : combo;
  }

  owner(combo: string): string | null {
    return KEY_ACTIONS.find((action) => this.comboFor(action.id) === combo)?.id ?? null;
  }

  set(id: string, combo: string): 'ok' | 'invalid' | { taken: string } {
    const action = KEY_ACTIONS.find((item) => item.id === id);
    if (!action || !validCombo(combo)) return 'invalid';
    const owner = this.owner(combo);
    if (owner && owner !== id) return { taken: owner };
    if (combo === action.combo) delete this.overrides[id];
    else this.overrides[id] = combo;
    this.rebuild();
    return 'ok';
  }

  reset(id?: string): void {
    if (id) delete this.overrides[id];
    else this.overrides = {};
    this.overrides = cleanKeys(this.overrides);
    this.rebuild();
  }

  private rebuild(): void {
    this.byPressed = new Map();
    this.moved = new Set();
    for (const action of KEY_ACTIONS) {
      const combo = this.overrides[action.id];
      if (!combo) continue;
      this.byPressed.set(combo, action.combo);
      this.moved.add(action.combo);
    }
    for (const combo of this.byPressed.keys()) this.moved.delete(combo);
  }
}
