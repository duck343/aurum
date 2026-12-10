import type { SettingsAction, SettingsApi, SettingsKey, SettingsQueries, SettingsState } from '../../../shared/types';
import { fitIcon } from '../../icon-tone';
import { S } from '../../strings';
import { W } from './words';

declare global {
  interface Window {
    aurumSettings?: SettingsApi;
  }
}

const ICONS = {
  user: '<circle cx="8" cy="5.4" r="2.65"/><path d="M2.9 13.5c.55-2.55 2.5-3.9 5.1-3.9s4.55 1.35 5.1 3.9"/>',
  gear: '<path d="M6.6 2h2.8l.4 1.5 1 .6 1.5-.4 1.4 2.4-1.1 1.1v1.6l1.1 1.1-1.4 2.4-1.5-.4-1 .6-.4 1.5H6.6l-.4-1.5-1-.6-1.5.4-1.4-2.4 1.1-1.1V7.2L2.3 6.1l1.4-2.4 1.5.4 1-.6z"/><circle cx="8" cy="8" r="2"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3 3"/>',
  shield: '<path d="M8 1.9 13 3.75v4.1c0 3-2.1 5.2-5 6.25-2.9-1.05-5-3.25-5-6.25v-4.1z"/>',
  key: '<circle cx="5.25" cy="10.75" r="3"/><path d="m7.4 8.6 6.1-6.1M11.25 4.75l1.75 1.75M9.5 6.5l1.25 1.25"/>',
  data: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.24 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.24 2 5 2s5-.9 5-2"/>',
  plug: '<path d="M5.5 2v3M10.5 2v3M4 5h8v2.5a4 4 0 0 1-8 0zM8 11.5V14"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.25v3.5M8 5.1v.1"/>',
  copy: '<rect x="5.25" y="5.25" width="8.25" height="8.25" rx="1.5"/><path d="M3 10.5v-7a1 1 0 0 1 1-1h7"/>',
  check: '<path d="m3.5 8.25 3 3 6-6.5"/>',
  trash: '<path d="M2.75 4.5h10.5M6.25 4.5V2.75h3.5V4.5M4.25 4.5l.65 8.75h6.2l.65-8.75"/>',
  bolt: '<path d="M9.2 1 3 9h4l-1 6 6.4-8.2H8.3z"/>',
  card: '<rect x="1.75" y="3.5" width="12.5" height="9" rx="1.25"/><path d="M1.75 6.5h12.5M4.25 10h2.5"/>',
  keyboard: '<rect x="1.5" y="4" width="13" height="8" rx="1.5"/><path d="M4 6.6h.01M6.6 6.6h.01M9.3 6.6h.01M12 6.6h.01M4 9.4h.01M12 9.4h.01M6.5 9.4h3"/>',
  undo: '<path d="M3 8a5 5 0 1 0 1.6-3.67"/><path d="M3 2.75v2.6h2.6"/>',
  edit: '<path d="M10.6 2.9 13.1 5.4 5.6 12.9 2.75 13.25 3.1 10.4z"/><path d="m9.2 4.3 2.5 2.5"/>',
  bookmark: '<path d="M4.25 2.5h7.5v11L8 10.75 4.25 13.5z"/>',
  inbox: '<path d="M8 2v7.25M5.25 6.5 8 9.25l2.75-2.75M2.75 10.25v3h10.5v-3"/>',
  puzzle: '<path d="M2.75 5.75h2.6a1.6 1.6 0 1 1 3.15 0h2.75v2.6a1.6 1.6 0 1 1 0 3.15v2H2.75z"/>',
  globe: '<circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c2 2.1 2 10.4 0 12.5M8 1.75c-2 2.1-2 10.4 0 12.5"/>',
  download: '<path d="M8 2.25v8M4.75 7.25 8 10.5l3.25-3.25M2.75 13.5h10.5"/>',
  wire: '<path d="M2.5 6.2a8 8 0 0 1 11 0M4.6 8.6a5 5 0 0 1 6.8 0M6.6 11a2 2 0 0 1 2.8 0"/><path d="M8 13.2v.01"/>',
  chevron: '<path d="m6 4 4 4-4 4"/>',
  close: '<path d="m4 4 8 8M12 4l-8 8"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function site(origin: string): string {
  return origin.replace(/^https?:\/\/(www\.)?/, '');
}

export const api = window.aurumSettings;
export const nav = document.getElementById('nav') as HTMLElement;
export const content = document.getElementById('content') as HTMLElement;

let state: SettingsState | null = null;
const updaters: Array<(next: SettingsState) => void> = [];

export function current(): SettingsState | null {
  return state;
}

export function onState(update: (next: SettingsState) => void): void {
  updaters.push(update);
  if (state) update(state);
}

export function render(next: SettingsState): void {
  state = next;
  for (const update of updaters) update(next);
}

export function set(key: SettingsKey, value: string | boolean | number | string[]): void {
  void api?.set(key, value);
}

export function act(name: SettingsAction, arg?: string): Promise<boolean> {
  if (!api) return Promise.resolve(false);
  const active = document.activeElement;
  const pressed = active instanceof HTMLButtonElement && active.classList.contains('button') ? active : null;
  const timer = pressed ? window.setTimeout(() => {
    pressed.classList.add('is-busy');
    pressed.setAttribute('aria-busy', 'true');
  }, 150) : 0;
  return api.act(name, arg).catch(() => false).finally(() => {
    window.clearTimeout(timer);
    pressed?.classList.remove('is-busy');
    pressed?.removeAttribute('aria-busy');
  });
}

export function ask<K extends keyof SettingsQueries>(name: K, arg?: string): Promise<SettingsQueries[K] | null> {
  return api ? api.query(name, arg).catch(() => null) : Promise.resolve(null);
}

export function flash(target: HTMLButtonElement, text: string): void {
  const original = target.dataset.label ?? target.textContent ?? '';
  target.dataset.label = original;
  target.textContent = text;
  target.classList.add('is-done');
  window.setTimeout(() => {
    target.textContent = original;
    target.classList.remove('is-done');
  }, 2200);
}

export function button(text: string, run?: () => void, className = ''): HTMLButtonElement {
  const made = make('button', className ? `button ${className}` : 'button', text);
  made.type = 'button';
  if (run) made.addEventListener('click', run);
  return made;
}

export function iconButton(name: IconName, text: string, run: () => void): HTMLButtonElement {
  const made = make('button', 'icon-button');
  made.type = 'button';
  made.title = text;
  made.setAttribute('aria-label', text);
  made.append(icon(name));
  made.addEventListener('click', run);
  return made;
}

export function armed(target: HTMLButtonElement, idle: string, confirm: string, run: () => void): void {
  let timer = 0;
  target.addEventListener('click', () => {
    if (!timer) {
      target.textContent = confirm;
      target.classList.add('is-armed');
      timer = window.setTimeout(() => {
        timer = 0;
        target.textContent = idle;
        target.classList.remove('is-armed');
      }, 4000);
      return;
    }
    window.clearTimeout(timer);
    timer = 0;
    target.textContent = idle;
    target.classList.remove('is-armed');
    run();
  });
}

export function textBox(title: string, hint?: string, shown = false): HTMLDivElement {
  const box = make('div', 'row-text');
  if (!hint || shown || !hint.trim()) {
    box.append(make('div', 'row-title', title));
    if (hint) box.append(make('div', 'row-hint', hint));
    return box;
  }
  const more = make('button', 'row-title row-more');
  more.type = 'button';
  more.setAttribute('aria-expanded', 'false');
  more.append(make('span', '', title), icon('chevron'));
  const note = make('div', 'row-hint', hint);
  note.hidden = true;
  more.addEventListener('click', () => {
    note.hidden = !note.hidden;
    more.setAttribute('aria-expanded', String(!note.hidden));
  });
  box.append(more, note);
  return box;
}

export function row(title: string, hint: string, ...controls: HTMLElement[]): HTMLDivElement {
  const box = make('div', 'row');
  box.append(textBox(title, hint), ...controls);
  return box;
}

export function card(...children: HTMLElement[]): HTMLDivElement {
  const box = make('div', 'card');
  box.append(...children);
  return box;
}

export interface GroupOptions {
  id?: string;
  folded?: boolean;
  summary?: (next: SettingsState) => string;
}

export function group(title: string, options: GroupOptions, ...children: HTMLElement[]): HTMLDivElement {
  const box = make('div', 'card group');
  if (options.id) box.id = options.id;
  const head = make('button', 'group-head');
  head.type = 'button';
  const sum = make('span', 'group-sum');
  head.append(icon('chevron'), make('span', 'group-title', title), sum);
  const body = make('div', 'group-body');
  body.append(...children);
  const show = (open: boolean) => {
    body.hidden = !open;
    box.classList.toggle('is-open', open);
    head.setAttribute('aria-expanded', String(open));
  };
  head.addEventListener('click', () => show(body.hidden !== false));
  box.addEventListener('unfold', () => show(true));
  show(options.folded !== true);
  if (options.summary) {
    const read = options.summary;
    onState((next) => {
      sum.textContent = read(next);
    });
  }
  box.append(head, body);
  return box;
}

export function setSummary(box: HTMLElement, text: string): void {
  const sum = box.querySelector('.group-sum');
  if (sum) sum.textContent = text;
}

export function toggle(label: string, run: (on: boolean) => void): HTMLButtonElement {
  const made = make('button', 'switch');
  made.type = 'button';
  made.setAttribute('role', 'switch');
  made.setAttribute('aria-label', label);
  made.setAttribute('aria-checked', 'false');
  made.addEventListener('click', () => run(made.getAttribute('aria-checked') !== 'true'));
  return made;
}

export function switchRow(id: string, title: string, hint: string, key: SettingsKey, read: (next: SettingsState) => boolean): HTMLDivElement {
  const control = toggle(title, (on) => set(key, on));
  control.id = id;
  onState((next) => control.setAttribute('aria-checked', String(read(next))));
  return row(title, hint, control);
}

export interface Segments<T> {
  box: HTMLDivElement;
  show(value: T, off?: boolean): void;
}

export function segments<T extends string | number>(label: string, choices: Array<[T, string, string?]>, run: (value: T) => void): Segments<T> {
  const box = make('div', 'segments');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', label);
  const made = choices.map(([value, text, id]) => {
    const item = make('button', 'segment', text);
    item.type = 'button';
    if (id) item.id = id;
    item.setAttribute('role', 'radio');
    item.addEventListener('click', () => run(value));
    box.append(item);
    return { item, value };
  });
  return {
    box,
    show: (value, off = false) => {
      for (const entry of made) {
        entry.item.setAttribute('aria-checked', String(entry.value === value));
        entry.item.disabled = off;
      }
    },
  };
}

export function segmentRow<T extends string | number>(title: string, hint: string, key: SettingsKey, choices: Array<[T, string, string?]>, read: (next: SettingsState) => T, off?: (next: SettingsState) => boolean): HTMLDivElement {
  const control = segments(title, choices, (value) => set(key, value));
  onState((next) => control.show(read(next), off ? off(next) : false));
  return row(title, hint, control.box);
}

export function picker<T extends string | number>(label: string, choices: Array<[T, string]>, run: (value: T) => void): { box: HTMLSelectElement; show(value: T): void } {
  const box = make('select', 'select');
  box.setAttribute('aria-label', label);
  for (const [, text] of choices) box.append(make('option', '', text));
  box.addEventListener('change', () => {
    const choice = choices[box.selectedIndex];
    if (choice) run(choice[0]);
  });
  return {
    box,
    show: (value) => {
      box.selectedIndex = choices.findIndex(([item]) => item === value);
    },
  };
}

export function pickRow<T extends string | number>(id: string, title: string, hint: string, key: SettingsKey, choices: Array<[T, string]>, read: (next: SettingsState) => T): HTMLDivElement {
  const control = picker(title, choices, (value) => set(key, value));
  control.box.id = id;
  onState((next) => control.show(read(next)));
  return row(title, hint, control.box);
}

export function field(id: string, label: string, placeholder: string): HTMLInputElement {
  const input = make('input', 'text-input');
  input.type = 'text';
  input.id = id;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

export function fieldRow(id: string, title: string, hint: string, placeholder: string, key: SettingsKey, read: (next: SettingsState) => string): HTMLDivElement {
  const input = field(id, title, placeholder);
  input.addEventListener('change', () => set(key, input.value.trim()));
  onState((next) => {
    if (document.activeElement !== input) input.value = read(next);
  });
  const box = row(title, hint, input);
  box.classList.add('is-field');
  return box;
}

export function listEditor(id: string, placeholder: string, key: SettingsKey, read: (next: SettingsState) => string[], clean: (text: string) => string): HTMLElement[] {
  const list = make('div', 'list');
  list.id = id;
  const form = make('form', 'row add-row');
  form.noValidate = true;
  const input = field(`${id}-new`, placeholder, placeholder);
  const add = make('button', 'button', W.add);
  add.type = 'submit';
  form.append(input, add);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = clean(input.value);
    const now = state ? read(state) : [];
    if (!value) return;
    if (!now.includes(value)) set(key, [...now, value]);
    input.value = '';
  });
  let known = '';
  onState((next) => {
    const items = read(next);
    const now = JSON.stringify(items);
    if (now === known) return;
    known = now;
    list.replaceChildren(...items.map((item) => {
      const line = make('div', 'row is-tight');
      line.append(siteIcon(item), entryBox(item.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')), iconButton('close', W.remove, () => set(key, (state ? read(state) : []).filter((other) => other !== item))));
      return line;
    }));
  });
  return [list, form];
}

export function cleanHost(text: string): string {
  const value = text.trim().toLowerCase();
  if (!value) return '';
  try {
    const url = new URL(/^https?:\/\//.test(value) ? value : `https://${value}`);
    return url.hostname.includes('.') || url.hostname === 'localhost' ? url.hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

export function entryBox(title: string, detail = ''): HTMLDivElement {
  const box = make('div', 'row-text is-entry');
  box.append(make('div', 'row-title', title));
  if (detail) box.append(make('div', 'row-hint', detail));
  return box;
}

const pageToken: Promise<string> = fetch('look.json').then((response) => response.json()).then((found: { token?: string }) => found.token ?? '', () => '');

export function siteIcon(target: string): HTMLElement {
  const box = make('span', 'site-icon');
  box.setAttribute('aria-hidden', 'true');
  box.append(icon('globe'));
  const url = /^https?:/i.test(target) ? target : `https://${target}`;
  void pageToken.then((token) => {
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('load', () => {
      fitIcon(image);
      box.replaceChildren(image);
    }, { once: true });
    image.src = `icon?t=${token}&u=${encodeURIComponent(url)}`;
  });
  return box;
}

const FOLD_LIMIT = 6;

export function fold(list: HTMLElement, searchLabel?: string): HTMLElement[] {
  const search = searchLabel ? make('input', 'text-input fold-search') : null;
  if (search) {
    search.type = 'search';
    search.placeholder = searchLabel!;
    search.setAttribute('aria-label', searchLabel!);
    search.spellcheck = false;
    search.id = `${list.id}-search`;
  }
  const none = make('div', 'empty fold-none', S.foldNone);
  const more = make('button', 'fold-more');
  more.type = 'button';
  more.id = `${list.id}-more`;
  let open = false;
  const apply = () => {
    const rows = Array.from(list.children).filter((item): item is HTMLElement => item instanceof HTMLElement && item.classList.contains('row') && !item.classList.contains('is-fixed'));
    const long = rows.length > FOLD_LIMIT;
    const needle = long ? search?.value.trim().toLowerCase() ?? '' : '';
    let shown = 0;
    for (const item of rows) {
      const hit = !needle || (item.textContent ?? '').toLowerCase().includes(needle);
      const visible = hit && (open || needle !== '' || shown < FOLD_LIMIT);
      item.hidden = !visible;
      if (visible) shown++;
    }
    if (search) search.hidden = !long;
    none.hidden = needle === '' || shown > 0;
    more.hidden = !long || needle !== '';
    more.textContent = open ? S.foldLess : S.foldMore(rows.length);
    more.setAttribute('aria-expanded', String(open));
  };
  more.addEventListener('click', () => {
    open = !open;
    apply();
  });
  search?.addEventListener('input', apply);
  new MutationObserver(apply).observe(list, { childList: true });
  apply();
  return [...(search ? [search] : []), list, none, more];
}

export function page(id: string, name: string, symbol: IconName, note: string | null, ...children: HTMLElement[]): { link: HTMLAnchorElement; box: HTMLElement } {
  const link = make('a', 'nav-link');
  link.href = `#${id}`;
  link.dataset.target = id;
  link.append(icon(symbol), make('span', '', name));
  nav.append(link);
  const box = make('section', 'section');
  box.id = id;
  box.hidden = true;
  box.append(make('h2', 'section-title', name));
  if (note) box.append(make('p', 'section-note', note));
  box.append(...children);
  content.append(box);
  return { link, box };
}

export function navGap(): void {
  nav.append(make('div', 'nav-gap'));
}

export interface Sheet {
  box: HTMLDialogElement;
  body: HTMLDivElement;
  close(): void;
}

export function openSheet(title: string, lead: HTMLElement | null = null, onClose?: () => void): Sheet {
  const box = make('dialog', 'sheet');
  box.setAttribute('aria-label', title);
  const head = make('header', 'sheet-head');
  const close = () => box.close();
  head.append(...(lead ? [lead] : []), make('h3', 'sheet-title', title), iconButton('close', W.close, close));
  const body = make('div', 'sheet-body');
  body.tabIndex = -1;
  body.autofocus = true;
  box.append(head, body);
  box.addEventListener('close', () => {
    box.remove();
    onClose?.();
  });
  box.addEventListener('mousedown', (event) => {
    if (event.target === box) close();
  });
  head.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const [x = 0, y = 0] = (box.style.translate || '0px 0px').split(' ').map(parseFloat);
    const from = { x: event.clientX - x, y: event.clientY - y };
    const area = box.getBoundingClientRect();
    const min = { x: x - area.left + 8, y: y - area.top + 8 };
    const max = { x: x + window.innerWidth - area.right - 8, y: y + window.innerHeight - area.bottom - 8 };
    head.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      box.style.translate = `${Math.max(min.x, Math.min(max.x, next.clientX - from.x))}px ${Math.max(min.y, Math.min(max.y, next.clientY - from.y))}px`;
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', () => head.removeEventListener('pointermove', move), { once: true });
  });
  document.body.append(box);
  box.showModal();
  return { box, body, close };
}

export function bytes(value: number): string {
  if (value < 1024) return value === 0 ? '0 KB' : '1 KB';
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let at = 0;
  while (size >= 1000 && at < units.length - 1) {
    size /= 1024;
    at++;
  }
  return `${size.toLocaleString(W.locale, { maximumFractionDigits: size < 10 && at > 0 ? 1 : 0 })} ${units[at]}`;
}

export function day(time: number): string {
  return new Date(time).toLocaleDateString(W.locale, { day: 'numeric', month: 'short', year: 'numeric' });
}
