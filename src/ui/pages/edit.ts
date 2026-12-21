import { LOOK_DEFAULT, THEMES, cleanLook, mergeLook, type Look, type LookSlot, type LookState } from '../../shared/look';
import { S } from '../strings';
import { applyLook, blocks, currentLook, keepAsset, onMediaFailed, placeBlocks } from './look-shared';

interface LookApi {
  lookSet(patch: unknown): Promise<LookState | null>;
  lookReset(): Promise<LookState | null>;
  lookPick(slot: LookSlot): Promise<LookState | null>;
  lookDrop(slot: LookSlot, file: File): Promise<LookState | null>;
  onLook(listener: (look: Look) => void): void;
}

type Section = 'background' | 'logo' | 'search' | 'tiles' | 'theme';
type BlockName = keyof typeof blocks;
type Patch = Record<string, unknown>;

const T = S.edit;
const SECTIONS: Section[] = ['background', 'logo', 'search', 'tiles', 'theme'];
const SEND_MS = 140;
const SNAP = 9;

const page = document.documentElement;
const panel = document.getElementById('editor') as HTMLElement;
const opener = document.getElementById('customize') as HTMLButtonElement;
const guide = document.getElementById('guide') as HTMLElement;

let api: LookApi | null = null;
let reloadTiles: () => void = () => {};
let section: Section = 'background';
let editing = false;
let pending: Patch | null = null;
let timer = 0;
let refreshers: Array<() => void> = [];
let body: HTMLElement | null = null;
let note: HTMLElement | null = null;
let resetOne: HTMLButtonElement | null = null;
let busy = false;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(className: string, text: string, run: () => void): HTMLButtonElement {
  const element = make('button', className, text);
  element.type = 'button';
  element.addEventListener('click', run);
  return element;
}

async function flush(): Promise<void> {
  window.clearTimeout(timer);
  if (!pending || !api) return;
  const patch = pending;
  pending = null;
  await api.lookSet(patch).catch(() => null);
  if (patch.tiles) reloadTiles();
}

function refresh(): void {
  for (const run of refreshers) run();
  if (resetOne) {
    resetOne.textContent = T.resetOne(T.sections[section]);
    resetOne.disabled = untouched();
  }
}

function defaults(): Patch {
  if (section === 'theme') return { theme: LOOK_DEFAULT.theme, tint: LOOK_DEFAULT.tint, accent: LOOK_DEFAULT.accent };
  const { file: _file, ...rest } = LOOK_DEFAULT[section] as Look[typeof section] & { file?: unknown };
  return { [section]: rest };
}

function untouched(): boolean {
  if (section === 'theme') return currentLook().theme === LOOK_DEFAULT.theme;
  const now = currentLook()[section] as Record<string, unknown>;
  return Object.entries(defaults()[section] as Record<string, unknown>).every(([key, value]) => now[key] === value);
}

function save(patch: Patch): void {
  applyLook(cleanLook(mergeLook(currentLook(), patch), keepAsset));
  const base = pending ?? {};
  for (const [key, value] of Object.entries(patch)) {
    base[key] = value && typeof value === 'object' ? { ...(base[key] as object | undefined), ...value } : value;
  }
  pending = base;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void flush(), SEND_MS);
  refresh();
}

function say(text: string, bad = false): void {
  if (!note) return;
  note.textContent = text || (section === 'theme' ? T.themeHint : section === 'background' ? T.dropHint : T.dragHint);
  note.classList.toggle('is-bad', bad);
}

async function take(slot: LookSlot, file?: File): Promise<void> {
  if (!api || busy) return;
  await flush();
  busy = true;
  say(T.loading);
  const result = await (file ? api.lookDrop(slot, file) : api.lookPick(slot)).catch(() => null);
  busy = false;
  if (!result) {
    say(T.errors.unsupported, true);
    return;
  }
  applyLook(result.look);
  render();
  if (result.error) say(T.errors[result.error], true);
  else if (result.look[slot].file?.still && result.look[slot].kind === 'file') say(T.still);
  else say('');
}

function live(run: () => void): void {
  refreshers.push(run);
  run();
}

function field(label: string, ...controls: HTMLElement[]): HTMLElement {
  const row = make('div', 'ed-field');
  row.append(make('span', 'ed-label', label), ...controls);
  return row;
}

function range(id: string, label: string, low: number, high: number, unit: string, read: () => number, write: (value: number) => Patch): HTMLElement {
  const row = make('label', 'ed-field is-range');
  const value = make('output', 'ed-value');
  const slider = make('input', 'ed-range');
  slider.type = 'range';
  slider.id = id;
  slider.min = String(low);
  slider.max = String(high);
  slider.addEventListener('input', () => save(write(Number(slider.value))));
  live(() => {
    slider.value = String(read());
    slider.style.setProperty('--at', String((read() - low) / (high - low)));
    value.textContent = `${Math.round(read())}${unit}`;
  });
  row.append(make('span', 'ed-label', label), value, slider);
  return row;
}

function segments<V extends string>(id: string, label: string, choices: Array<[V, string]>, read: () => V, write: (value: V) => void): HTMLElement {
  const group = make('div', 'ed-segments');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  for (const [value, text] of choices) {
    const item = button('ed-segment', text, () => write(value));
    item.id = `${id}-${value}`;
    item.setAttribute('role', 'radio');
    live(() => item.setAttribute('aria-checked', String(read() === value)));
    group.append(item);
  }
  return field(label, group);
}

function color(id: string, label: string, read: () => string, write: (value: string) => Patch): HTMLElement {
  const row = make('label', 'ed-field is-color');
  const picker = make('input', 'ed-color');
  picker.type = 'color';
  picker.id = id;
  picker.value = read();
  picker.addEventListener('input', () => save(write(picker.value)));
  row.append(make('span', 'ed-label', label), picker);
  return row;
}

function words(id: string, label: string, placeholder: string, read: () => string, write: (value: string) => Patch): HTMLElement {
  const row = make('label', 'ed-field');
  const box = make('input', 'ed-text');
  box.type = 'text';
  box.id = id;
  box.maxLength = 60;
  box.spellcheck = false;
  box.placeholder = placeholder;
  box.value = read();
  box.addEventListener('input', () => save(write(box.value)));
  row.append(make('span', 'ed-label', label), box);
  return row;
}

function toggle(id: string, label: string, read: () => boolean, write: (value: boolean) => Patch): HTMLElement {
  const row = make('div', 'ed-field is-toggle');
  const control = button('ed-switch', '', () => save(write(!read())));
  control.id = id;
  control.setAttribute('role', 'switch');
  control.setAttribute('aria-label', label);
  live(() => control.setAttribute('aria-checked', String(read())));
  row.append(make('span', 'ed-label', label), control);
  return row;
}

function drop(slot: LookSlot): HTMLElement {
  const pick = button('ed-link ed-pick', currentLook()[slot].file?.name ?? T.pick, () => void take(slot));
  pick.id = `ed-drop-${slot}`;
  pick.title = T.pick;
  return field(T.file, pick);
}

function place(name: BlockName): HTMLElement {
  const reset = button('ed-link', T.center, () => save({ [name]: { x: 0, y: 0 } }));
  live(() => {
    reset.disabled = currentLook()[name].x === 0 && currentLook()[name].y === 0;
  });
  const box = field(T.position, reset);
  box.classList.add('ed-place');
  return box;
}

const parts: Record<Section, () => HTMLElement[]> = {
  background: () => {
    const bg = () => currentLook().background;
    const rows = [segments('ed-bg', T.kind, [['waves', T.waves], ['theme', T.themeBg], ['color', T.color], ['file', T.file]], () => bg().kind, (kind) => {
      if (kind === 'file' && !bg().file) {
        void take('background');
        return;
      }
      save({ background: { kind } });
      render();
    })];
    if (bg().kind === 'color') rows.push(color('ed-color', T.color1, () => bg().color, (value) => ({ background: { color: value } })), color('ed-color2', T.color2, () => bg().color2, (value) => ({ background: { color2: value } })));
    rows.push(drop('background'));
    const fits: Array<['cover' | 'contain' | 'tile', string]> = [['cover', T.cover], ['contain', T.contain]];
    if (bg().file?.kind === 'image') fits.push(['tile', T.tile]);
    if (bg().kind === 'file') rows.push(segments('ed-fit', T.fit, fits, () => bg().fit, (fit) => save({ background: { fit } })));
    rows.push(range('ed-dim', T.dim, 0, 90, ' %', () => bg().dim, (dim) => ({ background: { dim } })), range('ed-blur', T.blur, 0, 40, ' px', () => bg().blur, (blur) => ({ background: { blur } })));
    return rows;
  },
  logo: () => {
    const logo = () => currentLook().logo;
    const rows = [segments('ed-logo', T.kind, [['aurum', 'Aurum'], ['file', T.file], ['text', T.text], ['clock', T.clock], ['none', T.none]], () => logo().kind, (kind) => {
      if (kind === 'file' && !logo().file) {
        void take('logo');
        return;
      }
      save({ logo: { kind } });
      render();
    })];
    if (logo().kind === 'text') rows.push(words('ed-logo-text', T.text, 'Aurum', () => logo().text, (value) => ({ logo: { text: value } })));
    rows.push(drop('logo'));
    if (logo().kind !== 'none') rows.push(range('ed-logo-size', T.size, 24, 240, ' px', () => logo().size, (size) => ({ logo: { size } })), place('logo'));
    return rows;
  },
  search: () => {
    const search = () => currentLook().search;
    return [
      toggle('ed-search-show', T.show, () => !search().hidden, (on) => ({ search: { hidden: !on } })),
      segments('ed-shape', T.shape, [['square', T.square], ['round', T.round], ['pill', T.pill]], () => search().shape, (shape) => save({ search: { shape } })),
      range('ed-width', T.width, 280, 1000, ' px', () => search().width, (width) => ({ search: { width } })),
      range('ed-height', T.height, 40, 80, ' px', () => search().height, (height) => ({ search: { height } })),
      range('ed-glass', T.glass, 0, 100, ' %', () => search().glass, (glass) => ({ search: { glass } })),
      words('ed-search-text', T.placeholder, S.startPlaceholder, () => search().text, (value) => ({ search: { text: value } })),
      place('search'),
    ];
  },
  tiles: () => {
    const tiles = () => currentLook().tiles;
    return [
      segments('ed-tiles', T.source, [['top', T.top], ['bookmarks', S.bookmarks], ['none', T.none]], () => tiles().source, (source) => save({ tiles: { source } })),
      range('ed-columns', T.columns, 2, 8, '', () => tiles().columns, (columns) => ({ tiles: { columns } })),
      range('ed-count', T.count, 1, 24, '', () => tiles().count, (count) => ({ tiles: { count } })),
      toggle('ed-names', T.names, () => tiles().names, (names) => ({ tiles: { names } })),
      place('tiles'),
    ];
  },
  theme: () => {
    const list = make('div', 'ed-themes');
    list.setAttribute('role', 'radiogroup');
    list.setAttribute('aria-label', T.sections.theme);
    for (const theme of [...THEMES, { id: 'own', tint: currentLook().tint, accent: currentLook().accent }]) {
      const item = button('ed-theme', '', () => {
        save({ theme: theme.id });
        render();
      });
      item.id = `ed-theme-${theme.id}`;
      item.setAttribute('role', 'radio');
      item.setAttribute('aria-checked', String(currentLook().theme === theme.id));
      const swatch = make('span', 'ed-swatch');
      swatch.style.backgroundImage = `linear-gradient(135deg, ${theme.tint} 50%, ${theme.accent} 50%)`;
      item.append(swatch, make('span', '', S.themeNames[theme.id as keyof typeof S.themeNames]));
      list.append(item);
    }
    const rows: HTMLElement[] = [list];
    if (currentLook().theme === 'own') rows.push(color('ed-tint', T.tint, () => currentLook().tint, (tint) => ({ tint })), color('ed-accent', T.accent, () => currentLook().accent, (accent) => ({ accent })));
    return rows;
  },
};

function choose(next: Section, focus = false): void {
  section = next;
  render();
  say('');
  if (focus) document.getElementById(`ed-tab-${next}`)?.focus();
}

function render(): void {
  if (!editing || !body) return;
  refreshers = [];
  const focused = document.activeElement?.id;
  for (const name of SECTIONS) {
    const tab = document.getElementById(`ed-tab-${name}`);
    tab?.setAttribute('aria-selected', String(name === section));
    tab?.setAttribute('tabindex', name === section ? '0' : '-1');
  }
  for (const [name, element] of Object.entries(blocks)) element.classList.toggle('is-picked', name === section);
  body.setAttribute('aria-labelledby', `ed-tab-${section}`);
  body.replaceChildren(...parts[section]());
  refresh();
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

function build(): void {
  const done = button('ed-done', T.done, () => void close());
  done.id = 'ed-done';
  const tabs = make('div', 'ed-tabs');
  tabs.setAttribute('role', 'tablist');
  for (const name of SECTIONS) {
    const tab = button('ed-tab', T.sections[name], () => choose(name));
    tab.id = `ed-tab-${name}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'ed-body');
    tabs.append(tab);
  }
  tabs.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step || event.altKey) return;
    event.preventDefault();
    choose(SECTIONS[(SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length]!, true);
  });
  body = make('div', 'ed-body');
  body.id = 'ed-body';
  body.setAttribute('role', 'tabpanel');
  note = make('p', 'ed-note');
  note.setAttribute('role', 'status');
  const resets = make('div', 'ed-resets');
  resetOne = button('ed-link', '', () => {
    const tiles = section === 'tiles';
    save(defaults());
    render();
    if (tiles) void flush();
  });
  resetOne.id = 'ed-reset-one';
  let armed = 0;
  const reset = button('ed-link', T.reset, () => {
    if (!armed) {
      reset.textContent = T.resetSure;
      armed = window.setTimeout(() => {
        armed = 0;
        reset.textContent = T.reset;
      }, 3500);
      return;
    }
    window.clearTimeout(armed);
    armed = 0;
    reset.textContent = T.reset;
    window.clearTimeout(timer);
    pending = null;
    applyLook(LOOK_DEFAULT);
    render();
    say('');
    void api?.lookReset().then(reloadTiles, () => {});
  });
  reset.id = 'ed-reset';
  resets.append(reset, resetOne);
  const bar = make('div', 'ed-bar');
  bar.append(resets, tabs, done);
  panel.replaceChildren(note, body, bar);
}

function open(): void {
  if (editing || !api) return;
  editing = true;
  page.classList.add('is-editing');
  panel.hidden = false;
  opener.hidden = true;
  blocks.tiles.hidden = false;
  build();
  render();
  say('');
  placeBlocks();
  panel.tabIndex = -1;
  panel.focus({ preventScroll: true });
}

async function close(): Promise<void> {
  editing = false;
  page.classList.remove('is-editing');
  for (const element of Object.values(blocks)) element.classList.remove('is-picked');
  panel.hidden = true;
  opener.hidden = false;
  blocks.tiles.hidden = blocks.tiles.children.length === 0;
  placeBlocks();
  opener.focus();
  await flush();
}

function makeDraggable(key: BlockName, element: HTMLElement): void {
  element.addEventListener('pointerdown', (event) => {
    if (!editing || event.button !== 0) return;
    event.preventDefault();
    if (section !== key) choose(key);
    const start = currentLook()[key];
    const sx = (start.x * window.innerWidth) / 100;
    const sy = (start.y * window.innerHeight) / 100;
    let moved = false;
    element.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      const dx = next.clientX - event.clientX;
      const dy = next.clientY - event.clientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      element.classList.add('is-dragged');
      const px = Math.abs(sx + dx) < SNAP ? 0 : sx + dx;
      const py = Math.abs(sy + dy) < SNAP ? 0 : sy + dy;
      guide.hidden = px !== 0;
      save({ [key]: { x: (px / window.innerWidth) * 100, y: (py / window.innerHeight) * 100 } });
    };
    const end = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('pointercancel', end);
      element.classList.remove('is-dragged');
      guide.hidden = true;
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
  });
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function startEditor(bridge: LookApi | null, tiles: () => void): void {
  api = bridge;
  reloadTiles = tiles;
  panel.setAttribute('aria-label', T.title);
  if (!api) return;
  opener.addEventListener('click', open);
  api.onLook(refresh);
  onMediaFailed(() => say(T.badVideo, true));
  for (const [key, element] of Object.entries(blocks) as Array<[BlockName, HTMLElement]>) makeDraggable(key, element);
  document.addEventListener('click', (event) => {
    if (!editing || !(event.target as Element).closest('.start')) return;
    event.preventDefault();
    if (section in blocks && !(event.target as Element).closest('.block')) choose('background');
  }, true);
  document.addEventListener('keydown', (event) => {
    if (!editing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      void close();
      return;
    }
    const move = STEPS[event.key];
    if (!move || !event.altKey || !(section in blocks)) return;
    event.preventDefault();
    const spot = currentLook()[section as BlockName];
    save({ [section]: { x: spot.x + move[0], y: spot.y + move[1] } });
  });
  document.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    page.classList.add('is-dropping');
  });
  document.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) page.classList.remove('is-dropping');
  });
  document.addEventListener('drop', (event) => {
    page.classList.remove('is-dropping');
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    if (!editing) open();
    void take(section === 'logo' ? 'logo' : 'background', file);
  });
  window.addEventListener('pagehide', () => void flush());
}

(window as unknown as { aurumEditor: unknown }).aurumEditor = { start: startEditor, open, busy: () => pending !== null, drop: (file: File) => take(section === 'logo' ? 'logo' : 'background', file) };
