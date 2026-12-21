import { calculate } from '../../shared/calc';
import { LANG, LOCALE, S } from '../strings';
import { fitIcon } from '../icon-tone';
import type { Look, LookSlot, LookState } from '../../shared/look';
import * as page from './look';

const { applyLook, placeBlocks, setToken } = page;

interface LookApi {
  lookSet(patch: unknown): Promise<LookState | null>;
  lookReset(): Promise<LookState | null>;
  lookPick(slot: LookSlot): Promise<LookState | null>;
  lookDrop(slot: LookSlot, file: File): Promise<LookState | null>;
  onLook(listener: (look: Look) => void): void;
}

interface Editor {
  start(api: LookApi, tiles: () => void): void;
  open(): void;
  busy(): boolean;
  drop(file: File): Promise<void>;
}

interface StartApi extends LookApi {
  suggest(text: string): Promise<Array<{ url: string; title: string; kind: string }>>;
  hide(url: string): Promise<boolean>;
}
const startApi = (window as unknown as { aurumStart?: StartApi }).aurumStart;

document.documentElement.lang = LANG;

const form = document.getElementById('start-form') as HTMLFormElement;
const input = document.getElementById('start-input') as HTMLInputElement;

function focusStart(): void {
  if (document.activeElement === document.body && !isEditing()) input.focus({ preventScroll: true });
}

document.title = S.startTitle;
input.setAttribute('aria-label', S.addressLabel);

const tiles = document.getElementById('tiles') as HTMLElement;
tiles.setAttribute('aria-label', S.tilesLabel);
let tilesRequest = 0;
async function loadTiles(): Promise<void> {
  const request = ++tilesRequest;
  try {
    const response = await fetch('top.json');
    const items = await response.json() as Array<{ url: string; title: string; name?: string; icon?: string | null }> | null;
    if (request !== tilesRequest) return;
    const links = [];
    for (const item of items ?? []) {
      let host: string;
      try {
        host = new URL(item.url).hostname.replace(/^www\./, '');
      } catch {
        continue;
      }
      const link = document.createElement('a');
      link.className = 'tile';
      link.href = item.url;
      const badge = document.createElement('span');
      badge.className = 'tile-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c2 2.1 2 10.4 0 12.5M8 1.75c-2 2.1-2 10.4 0 12.5"/></svg>';
      if (item.icon && item.icon.startsWith('data:image/')) {
        const image = document.createElement('img');
        image.alt = '';
        image.width = 16;
        image.height = 16;
        image.decoding = 'async';
        image.addEventListener('load', () => {
          fitIcon(image);
          badge.textContent = '';
          badge.classList.add('has-icon');
          badge.append(image);
        }, { once: true });
        image.src = item.icon;
      }
      const name = document.createElement('span');
      name.className = 'tile-name';
      name.textContent = item.name || host;
      link.title = item.title || host;
      link.append(badge, name);
      const cell = document.createElement('div');
      cell.className = 'tile-cell';
      cell.append(link);
      if (startApi) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'tile-remove';
        remove.title = S.tileRemove(host);
        remove.setAttribute('aria-label', S.tileRemove(host));
        remove.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';
        remove.addEventListener('click', async () => {
          await startApi.hide(item.url).catch(() => false);
          const next = cell.nextElementSibling?.querySelector('a') ?? cell.previousElementSibling?.querySelector('a');
          cell.remove();
          tiles.hidden = tiles.children.length === 0;
          (next as HTMLElement | null ?? input).focus();
        });
        cell.append(remove);
      }
      links.push(cell);
    }
    if (!tiles.contains(document.activeElement)) {
      tiles.replaceChildren(...links);
      tiles.hidden = links.length === 0 && !isEditing();
      placeBlocks();
    }
  } catch {}
}

window.addEventListener('focus', () => {
  focusStart();
  void loadTiles();
});
const { look: savedLook = '{}', token: lookToken } = document.documentElement.dataset;
setToken(lookToken);
try {
  applyLook(JSON.parse(savedLook));
} catch {
  applyLook({});
}

const opener = document.getElementById('customize') as HTMLButtonElement;
let editor: Promise<Editor> | null = null;
let loaded: Editor | null = null;

function isEditing(): boolean {
  return document.documentElement.classList.contains('is-editing');
}

function loadEditor(api: LookApi): Promise<Editor> {
  editor ??= (async () => {
    const shared = window as unknown as { aurumPage: typeof page; aurumEditor: Editor };
    shared.aurumPage = page;
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = 'edit.css';
    const script = document.createElement('script');
    script.src = 'edit.js';
    const ready = Promise.all([style, script].map((element) => new Promise((resolve, reject) => {
      element.addEventListener('load', resolve, { once: true });
      element.addEventListener('error', reject, { once: true });
    })));
    document.head.append(style, script);
    await ready;
    loaded = shared.aurumEditor;
    loaded.start(api, () => void loadTiles());
    return loaded;
  })();
  editor.catch(() => { editor = null; });
  return editor;
}

opener.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.6 2.9 13.1 5.4 5.6 12.9 2.75 13.25 3.1 10.4z"/><path d="m9.2 4.3 2.5 2.5"/></svg>';
opener.append(S.edit.open);
opener.hidden = !startApi;
if (startApi) {
  const api = startApi;
  const openEditor = () => void loadEditor(api).then((found) => found.open(), () => {});
  opener.addEventListener('click', openEditor, { once: true });
  api.onLook((next) => {
    if (loaded?.busy()) return;
    const before = JSON.stringify(page.currentLook().tiles);
    applyLook(next);
    if (JSON.stringify(page.currentLook().tiles) !== before) void loadTiles();
  });
  document.addEventListener('dragover', (event) => {
    if (loaded || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('drop', (event) => {
    const file = event.dataTransfer?.files[0];
    if (loaded || !file) return;
    event.preventDefault();
    void loadEditor(api).then((found) => {
      found.open();
      return found.drop(file);
    }, () => {});
  });
  if (location.hash === '#edit') {
    history.replaceState(null, '', location.pathname);
    openEditor();
  }
}
if (document.hasFocus()) focusStart();
void loadTiles();

const suggestBox = document.getElementById('start-suggest') as HTMLDivElement;
interface StartOption {
  main: string;
  meta: string;
  kind: 'calc' | 'search' | 'url';
  value: string;
}
let options: StartOption[] = [];
let chosen = -1;
let suggestRun = 0;

function go(value: string): void {
  if (value) location.href = `app://aurum/pages/go?q=${encodeURIComponent(value)}`;
}

function closeOptions(): void {
  suggestRun++;
  options = [];
  chosen = -1;
  suggestBox.hidden = true;
  suggestBox.replaceChildren();
  form.classList.remove('is-open');
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function paintOptions(): void {
  Array.from(suggestBox.children).forEach((row, index) => row.setAttribute('aria-selected', String(index === chosen)));
  if (chosen >= 0) input.setAttribute('aria-activedescendant', `start-option-${chosen}`);
  else input.removeAttribute('aria-activedescendant');
}

function pick(index: number): void {
  const option = options[index];
  if (!option) return;
  if (option.kind === 'calc') {
    input.value = option.value;
    input.select();
    closeOptions();
  } else if (option.kind === 'url') {
    location.href = option.value;
  } else {
    go(option.value);
  }
}

function showOptions(next: StartOption[]): void {
  options = next;
  chosen = -1;
  suggestBox.replaceChildren(...next.map((option, index) => {
    const row = document.createElement('div');
    row.className = `start-option${option.kind === 'calc' ? ' is-calc' : ''}`;
    row.id = `start-option-${index}`;
    row.setAttribute('role', 'option');
    const main = document.createElement('span');
    main.className = 'start-option-main';
    main.textContent = option.main;
    const meta = document.createElement('span');
    meta.className = 'start-option-meta';
    meta.textContent = option.meta;
    row.append(main, meta);
    row.addEventListener('mousedown', (event) => {
      event.preventDefault();
      pick(index);
    });
    return row;
  }));
  const open = next.length > 0;
  suggestBox.hidden = !open;
  form.classList.toggle('is-open', open);
  input.setAttribute('aria-expanded', String(open));
  paintOptions();
}

async function refreshOptions(): Promise<void> {
  const text = input.value.trim();
  const run = ++suggestRun;
  if (!text) {
    closeOptions();
    return;
  }
  const next: StartOption[] = [];
  const result = calculate(text, LOCALE);
  if (result) next.push({ main: `= ${result.text}`, meta: S.calcTake, kind: 'calc', value: result.unit ? result.text : String(Math.round(result.value * 1e10) / 1e10) });
  next.push({ main: text, meta: S.suggestSearch, kind: 'search', value: text });
  const found = startApi ? await startApi.suggest(text).catch(() => []) : [];
  if (run !== suggestRun) return;
  for (const item of found) {
    if (!/^https?:/i.test(item.url)) continue;
    next.push({ main: item.title || item.url, meta: item.url.replace(/^https?:\/\/(www\.)?/, ''), kind: 'url', value: item.url });
  }
  showOptions(next);
}

input.addEventListener('input', () => void refreshOptions());
input.addEventListener('blur', () => setTimeout(closeOptions, 0));
input.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing) {
    const item = options[chosen]?.kind === 'url' ? options[chosen] : options.find(row => row.kind === 'url');
    if (item) {
      event.preventDefault();
      input.value = item.value;
      input.setSelectionRange(item.value.length, item.value.length);
      closeOptions();
      return;
    }
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!options.length) return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    chosen = chosen < 0 ? (step > 0 ? 0 : options.length - 1) : (chosen + step + options.length) % options.length;
    paintOptions();
  } else if (event.key === 'Escape' && options.length) {
    event.preventDefault();
    closeOptions();
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (chosen >= 0) {
    pick(chosen);
    return;
  }
  go(input.value.trim());
});
