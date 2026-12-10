import { fitIcon } from '../icon-tone';
import { themedLogo } from '../logo-tone';
import { THEMES, applyVars, themeColors } from '../../shared/look';
import { ENGINES } from '../../shared/engines';
import { comboLabel } from '../../shared/keys';
import { GROUP_COLORS, SHIELD_KEYS, type ImportKind, type ProfileInfo, type SettingsAction, type SettingsApi, type SettingsKey, type SettingsState, type ThemeChoice, type LanguageChoice } from '../../shared/types';
import { LANG, S, keyName } from '../strings';

document.documentElement.lang = LANG;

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
} as const;

type IconName = keyof typeof ICONS;

function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function site(origin: string): string {
  return origin.replace(/^https?:\/\/(www\.)?/, '');
}

const api = window.aurumSettings;
const nav = document.getElementById('nav') as HTMLElement;
const content = document.getElementById('content') as HTMLElement;
let state: SettingsState | null = null;
const updaters: Array<(next: SettingsState) => void> = [];

function set(key: SettingsKey, value: string | boolean | number): void {
  void api?.set(key, value);
}

function act(name: SettingsAction, arg?: string): Promise<boolean> {
  if (!api) return Promise.resolve(false);
  const active = document.activeElement;
  const button = active instanceof HTMLButtonElement && active.classList.contains('button') ? active : null;
  const timer = button ? window.setTimeout(() => {
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
  }, 150) : 0;
  return api.act(name, arg).catch(() => false).finally(() => {
    window.clearTimeout(timer);
    button?.classList.remove('is-busy');
    button?.removeAttribute('aria-busy');
  });
}

function flash(button: HTMLButtonElement, text: string): void {
  const original = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = original;
  button.textContent = text;
  button.classList.add('is-done');
  window.setTimeout(() => {
    button.textContent = original;
    button.classList.remove('is-done');
  }, 2200);
}

function textBox(title: string, hint?: string, wrap = false): HTMLDivElement {
  const box = make('div', 'row-text');
  box.append(make('div', wrap ? 'row-title is-wrap' : 'row-title', title));
  if (hint) box.append(make('div', 'row-hint is-wrap', hint));
  return box;
}

function switchRow(id: string, title: string, hint: string, key: SettingsKey, read: (next: SettingsState) => boolean): HTMLDivElement {
  const row = make('div', 'row');
  const toggle = make('button', 'switch');
  toggle.type = 'button';
  toggle.id = id;
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-label', title);
  toggle.addEventListener('click', () => set(key, toggle.getAttribute('aria-checked') !== 'true'));
  updaters.push((next) => toggle.setAttribute('aria-checked', String(read(next))));
  row.append(textBox(title, hint), toggle);
  return row;
}

function section(id: string, name: string, symbol: IconName, note: string | null, ...children: HTMLElement[]): { link: HTMLAnchorElement; box: HTMLElement } {
  const link = make('a', 'nav-link');
  link.href = `#${id}`;
  link.dataset.target = id;
  link.append(icon(symbol), make('span', '', name));
  nav.append(link);
  const box = make('section', 'section');
  box.id = id;
  box.append(make('h2', 'section-title', name));
  if (note) box.append(make('p', 'section-note', note));
  box.append(...children);
  content.append(box);
  return { link, box };
}

function card(...children: HTMLElement[]): HTMLDivElement {
  const box = make('div', 'card');
  box.append(...children);
  return box;
}

const pageToken: Promise<string> = fetch('look.json').then((response) => response.json()).then((found: { token?: string }) => found.token ?? '', () => '');

function siteIcon(site: string): HTMLElement {
  const box = make('span', 'site-icon');
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c2 2.1 2 10.4 0 12.5M8 1.75c-2 2.1-2 10.4 0 12.5"/></svg>';
  const url = /^https?:/i.test(site) ? site : `https://${site}`;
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

const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
const FOLD_LIMIT = 6;

function fold(list: HTMLElement, searchLabel?: string): HTMLElement[] {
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
    const rows = Array.from(list.children).filter((row): row is HTMLElement => row instanceof HTMLElement && row.classList.contains('row') && !row.classList.contains('is-fixed'));
    const long = rows.length > FOLD_LIMIT;
    const needle = long ? search?.value.trim().toLowerCase() ?? '' : '';
    let shown = 0;
    for (const row of rows) {
      const hit = !needle || (row.textContent ?? '').toLowerCase().includes(needle);
      const visible = hit && (open || needle !== '' || shown < FOLD_LIMIT);
      row.hidden = !visible;
      row.classList.toggle('is-first', visible && shown === 0);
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

function general(): void {
  const themeRow = make('div', 'row');
  const segments = make('div', 'segments');
  segments.setAttribute('role', 'radiogroup');
  segments.setAttribute('aria-label', S.themeTitle);
  const choices: Array<[ThemeChoice, string]> = [['system', S.themeSystem], ['light', S.themeLight], ['dark', S.themeDark]];
  for (const [value, text] of choices) {
    const button = make('button', 'segment', text);
    button.type = 'button';
    button.id = `theme-${value}`;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => set('theme', value));
    updaters.push((next) => button.setAttribute('aria-checked', String(next.theme === value)));
    segments.append(button);
  }
  themeRow.append(textBox(S.themeTitle, S.themeHint), segments);
  const langRow = make('div', 'row');
  const langSegments = make('div', 'segments');
  langSegments.setAttribute('role', 'radiogroup');
  langSegments.setAttribute('aria-label', S.langTitle);
  const langChoices: Array<[LanguageChoice, string]> = [['system', S.langSystem], ['de', S.langDe], ['en', S.langEn]];
  for (const [value, text] of langChoices) {
    const button = make('button', 'segment', text);
    button.type = 'button';
    button.id = `lang-${value}`;
    button.setAttribute('role', 'radio');
    if (value !== 'system') button.lang = value;
    button.addEventListener('click', () => set('language', value));
    updaters.push((next) => button.setAttribute('aria-checked', String(next.language === value)));
    langSegments.append(button);
  }
  const langText = textBox(S.langTitle, S.langHint);
  const langNote = make('div', 'lang-restart');
  langNote.id = 'lang-restart';
  const langNoteText = make('span', '', S.langRestart);
  const langRestart = make('button', 'button', S.langRestartButton);
  langRestart.type = 'button';
  langRestart.id = 'lang-relaunch';
  langRestart.addEventListener('click', () => void act('relaunch'));
  langNote.append(langNoteText, langRestart);
  langText.append(langNote);
  updaters.push((next) => {
    langNote.hidden = !next.languageRestart;
  });
  langRow.append(langText, langSegments);
  const delayRow = make('div', 'row');
  const delays = make('div', 'segments');
  delays.setAttribute('role', 'radiogroup');
  delays.setAttribute('aria-label', S.sleepDelayTitle);
  for (const minutes of [2, 5, 10, 30]) {
    const button = make('button', 'segment', S.minutes(minutes));
    button.type = 'button';
    button.id = `sleep-${minutes}`;
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => set('sleepMinutes', minutes));
    updaters.push((next) => {
      button.setAttribute('aria-checked', String(next.sleepMinutes === minutes));
      button.disabled = !next.sleep;
    });
    delays.append(button);
  }
  delayRow.append(textBox(S.sleepDelayTitle, S.sleepDelayHint), delays);
  const defaultRow = make('div', 'row');
  const defaultText = textBox(S.defaultTitle, ' ', true);
  const defaultHint = defaultText.lastElementChild as HTMLElement;
  const defaultBadge = make('span', 'default-badge');
  defaultBadge.id = 'default-status';
  defaultText.firstElementChild?.append(defaultBadge);
  const defaultButton = make('button', 'button', S.defaultButton);
  defaultButton.type = 'button';
  defaultButton.id = 'make-default';
  defaultButton.addEventListener('click', () => void act('make-default'));
  updaters.push((next) => {
    const yes = next.defaultBrowser === 'yes';
    defaultHint.textContent = yes ? S.defaultYes : next.defaultWaiting ? S.defaultWaiting : next.defaultBrowser === 'unregistered' ? S.defaultUnregistered : S.defaultNo;
    defaultBadge.textContent = yes ? S.defaultIs : S.defaultIsNot;
    defaultBadge.classList.toggle('is-yes', yes);
    defaultBadge.hidden = next.defaultBrowser === 'unknown';
    defaultButton.hidden = yes;
    defaultButton.textContent = S.defaultButton;
  });
  defaultRow.append(defaultText, defaultButton);
  const dirRow = make('div', 'row');
  const dirText = textBox(S.downloadDirTitle, ' ');
  const dirHint = dirText.lastElementChild as HTMLElement;
  dirHint.id = 'download-dir-path';
  const dirReset = make('button', 'button', S.downloadDirReset);
  dirReset.type = 'button';
  dirReset.id = 'download-dir-reset';
  dirReset.addEventListener('click', () => set('downloadDir', ''));
  const dirChange = make('button', 'button', S.downloadDirChange);
  dirChange.type = 'button';
  dirChange.id = 'download-dir';
  dirChange.addEventListener('click', () => void act('download-dir', ''));
  dirRow.append(dirText, dirReset, dirChange);
  updaters.push((next) => {
    dirHint.textContent = next.downloadsDir;
    dirReset.hidden = !next.downloadCustom;
  });
  const downloadCard = card(dirRow, switchRow('download-ask', S.downloadAskTitle, S.downloadAskHint, 'downloadAsk', (next) => next.downloadAsk));
  section('allgemein', S.setGeneral, 'gear', null, card(defaultRow, langRow, themeRow, switchRow('tabs-top', S.tabsTopTitle, S.tabsTopHint, 'tabsTop', (next) => next.tabsTop), switchRow('dense', S.denseTitle, S.denseHint, 'dense', (next) => next.dense), switchRow('restore', S.restoreTitle, S.restoreHint, 'restore', (next) => next.restore), switchRow('spelling', S.spellingTitle, S.spellingHint, 'spelling', (next) => next.spelling), switchRow('sleep', S.sleepTitle, S.sleepHint, 'sleep', (next) => next.sleep), delayRow), downloadCard);
}

function appearance(): void {
  const row = make('div', 'row is-stacked');
  const list = make('div', 'themes');
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', S.lookTitle);
  for (const theme of [...THEMES, { id: 'own', tint: '', accent: '' }]) {
    const item = make('button', 'theme');
    item.type = 'button';
    item.id = `look-${theme.id}`;
    item.setAttribute('role', 'radio');
    const swatch = make('span', 'theme-swatch');
    item.append(swatch, make('span', '', S.themeNames[theme.id as keyof typeof S.themeNames]));
    item.addEventListener('click', () => void act('look-set', JSON.stringify({ theme: theme.id })));
    updaters.push((next) => {
      const { tint, accent } = theme.id === 'own' ? next.look : theme;
      swatch.style.backgroundImage = `linear-gradient(135deg, ${tint} 50%, ${accent} 50%)`;
      item.setAttribute('aria-checked', String(next.look.theme === theme.id));
    });
    list.append(item);
  }
  row.append(textBox(S.lookTitle, S.lookHint), list);
  const own = make('div', 'row');
  own.append(textBox(S.themeNames.own));
  for (const [key, text] of [['tint', S.edit.tint], ['accent', S.edit.accent]] as const) {
    const picker = make('input', 'color-input');
    picker.type = 'color';
    picker.id = `look-${key}`;
    picker.title = text;
    picker.setAttribute('aria-label', text);
    picker.addEventListener('change', () => void act('look-set', JSON.stringify({ [key]: picker.value })));
    updaters.push((next) => {
      if (document.activeElement !== picker) picker.value = next.look[key];
    });
    own.append(picker);
  }
  const pageRow = make('div', 'row');
  const edit = make('button', 'button', S.edit.open);
  edit.type = 'button';
  edit.id = 'look-edit';
  edit.addEventListener('click', () => void act('look-edit'));
  pageRow.append(textBox(S.customizePage, S.lookPageHint), edit);
  updaters.push((next) => {
    own.hidden = next.look.theme !== 'own';
    applyVars(document.documentElement.style, {
      '--bg': (c) => c.page,
      '--edge': (c) => c.popupEdge,
      '--accent': (c) => c.accent,
      '--accent-soft': (c) => `${c.accent}28`,
      '--accent-ink': (c) => c.ink,
      '--focus': (c) => c.focus,
    }, themeColors(next.look, darkMode.matches));
  });
  darkMode.addEventListener('change', () => {
    if (state) render(state);
  });
  section('aussehen', S.lookSection, 'edit', null, card(row, own, pageRow));
}

function profiles(): void {
  const list = card();
  const error = make('p', 'form-error');
  error.setAttribute('role', 'alert');
  const row = (item: ProfileInfo): HTMLElement => {
    const box = make('div', 'row is-tight profile');
    box.dataset.id = item.id;
    const dot = make('button', 'profile-color');
    dot.type = 'button';
    dot.dataset.color = item.color;
    dot.title = S.profileColor;
    dot.setAttribute('aria-label', S.profileColor);
    dot.addEventListener('click', () => {
      const color = GROUP_COLORS[(GROUP_COLORS.indexOf(item.color) + 1) % GROUP_COLORS.length];
      void act('profile-color', JSON.stringify({ id: item.id, color }));
    });
    const name = make('input', 'text-input profile-name');
    name.type = 'text';
    name.value = item.name;
    name.placeholder = item.main ? S.profileMain : S.profileName;
    name.maxLength = 32;
    name.spellcheck = false;
    name.autocomplete = 'off';
    name.setAttribute('aria-label', S.profileName);
    name.addEventListener('change', async () => {
      if (name.value.trim() === item.name) return;
      const ok = await act('profile-rename', JSON.stringify({ id: item.id, name: name.value }));
      error.textContent = ok ? '' : S.profileInvalid;
      if (!ok) name.value = item.name;
    });
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') name.blur();
      else if (event.key === 'Escape') {
        name.value = item.name;
        name.blur();
      }
    });
    box.append(dot, name);
    if (item.current) {
      box.append(make('span', 'profile-here', S.profileCurrent));
      return box;
    }
    const open = make('button', 'button', S.profileOpenButton);
    open.type = 'button';
    open.dataset.action = 'open';
    open.addEventListener('click', () => void act('profile-launch', JSON.stringify({ id: item.id })));
    box.append(open);
    if (item.main) return box;
    const remove = make('button', 'button is-danger', S.profileRemove);
    remove.type = 'button';
    remove.dataset.action = 'remove';
    armed(remove, S.profileRemove, S.confirmDelete, () => {
      void act('profile-remove', JSON.stringify({ id: item.id })).then((ok) => {
        error.textContent = ok ? '' : S.profileBusy;
      });
    });
    box.append(remove);
    return box;
  };
  const form = make('form', 'row profile-new');
  form.noValidate = true;
  const input = make('input', 'text-input');
  input.type = 'text';
  input.id = 'profile-new';
  input.placeholder = S.profileNew;
  input.maxLength = 32;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', S.profileNew);
  const add = make('button', 'button', S.profileAdd);
  add.type = 'submit';
  add.id = 'profile-add';
  form.append(input, add);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ok = await act('profile-add', JSON.stringify({ name: input.value }));
    error.textContent = ok ? '' : S.profileInvalid;
    if (ok) input.value = '';
  });
  const { link, box } = section('profile', S.profiles, 'user', S.profileNote, list, card(form), error, make('p', 'section-note is-after', S.profileHint));
  let key = '';
  updaters.push((next) => {
    const hidden = next.profiles.length === 0;
    link.hidden = hidden;
    box.hidden = hidden;
    const option = nav.querySelector<HTMLOptionElement>('option[value="profile"]');
    if (option) option.hidden = hidden;
    const now = JSON.stringify(next.profiles);
    if (now === key) return;
    key = now;
    list.replaceChildren(...next.profiles.map(row));
  });
}

function search(): void {
  const list = card();
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', S.engineTitle);
  const engineRow = (engine: { id: string; name: string; keyword: string }, removable: boolean): HTMLElement => {
    const row = make('button', 'row is-tight engine');
    row.type = 'button';
    row.dataset.id = engine.id;
    row.setAttribute('role', 'radio');
    row.setAttribute('aria-checked', String(state?.engine === engine.id));
    row.append(make('span', 'mark'), textBox(engine.name), make('span', 'keyword', `@${engine.keyword}`));
    row.addEventListener('click', () => set('engine', engine.id));
    if (!removable) return row;
    const wrap = make('div', 'row is-tight engine-own');
    const remove = make('button', 'icon-button');
    remove.type = 'button';
    remove.title = S.engineRemove;
    remove.setAttribute('aria-label', S.engineRemove);
    remove.dataset.action = 'remove';
    remove.append(icon('trash'));
    remove.addEventListener('click', () => void act('engine-remove', engine.id));
    wrap.append(row, remove);
    return wrap;
  };
  let engineKey = '';
  updaters.push((next) => {
    const key = JSON.stringify(next.customEngines);
    if (key !== engineKey) {
      engineKey = key;
      list.replaceChildren(...ENGINES.map((engine) => engineRow(engine, false)), ...next.customEngines.map((engine) => engineRow(engine, true)));
    }
    for (const row of list.querySelectorAll<HTMLElement>('.engine')) row.setAttribute('aria-checked', String(next.engine === row.dataset.id));
  });

  const form = make('form', 'card form');
  form.id = 'engine-form';
  form.hidden = true;
  form.noValidate = true;
  const inputs: Record<string, HTMLInputElement> = {};
  for (const [key, label, hint, wide] of [['name', S.engineName, '', false], ['keyword', S.engineKeyword, S.engineKeywordExample, false], ['url', S.engineUrl, S.engineUrlExample, true]] as const) {
    const field = make('label', wide ? 'form-field is-wide' : 'form-field');
    const input = make('input', 'text-input');
    input.type = 'text';
    input.name = key;
    input.placeholder = hint;
    input.autocomplete = 'off';
    input.spellcheck = false;
    field.append(make('span', '', label), input);
    inputs[key] = input;
    form.append(field);
  }
  const error = make('p', 'form-error');
  error.setAttribute('role', 'alert');
  const actions = make('div', 'form-actions');
  const cancel = make('button', 'button', S.afCancel);
  cancel.type = 'button';
  const save = make('button', 'button', S.afSave);
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(error, actions);
  const close = () => {
    form.hidden = true;
    error.textContent = '';
    for (const input of Object.values(inputs)) input.value = '';
  };
  cancel.addEventListener('click', close);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (await act('engine-add', JSON.stringify({ name: inputs.name!.value, url: inputs.url!.value, keyword: inputs.keyword!.value }))) close();
    else error.textContent = S.engineInvalid;
  });
  const addRow = make('div', 'row');
  const add = make('button', 'button', S.engineAdd);
  add.type = 'button';
  add.id = 'engine-add';
  add.addEventListener('click', () => {
    form.hidden = false;
    inputs.name!.focus();
    form.scrollIntoView({ block: 'nearest' });
  });
  addRow.append(make('div', 'row-text'), add);
  section('suche', S.setSearch, 'search', S.searchNote, list, make('p', 'section-note is-after', S.engineHint), card(addRow), form);
}

function shield(): void {
  const defaults = card(...SHIELD_KEYS.map((key) => switchRow(`shield-default-${key}`, S.shieldsPrefs[key] ?? key, S.shieldsHints[key] ?? '', `shield.${key}`, (next) => next.shieldDefaults[key])));
  const list = card();
  list.id = 'shield-list';
  updaters.push((next) => {
    if (next.shieldSites.length === 0) {
      list.replaceChildren(make('div', 'empty', S.shieldNone));
      return;
    }
    list.replaceChildren(
      ...next.shieldSites.map((entry) => {
        const row = make('div', 'row is-tight');
        const button = make('button', 'button', S.shieldRemove);
        button.type = 'button';
        button.addEventListener('click', () => void act('shield-remove', entry.host));
        const parts = [entry.off ? S.shieldSiteOff : '', entry.custom.length ? `${S.shieldSiteCustom(entry.custom.length)}: ${entry.custom.map((key) => S.shieldsPrefs[key] ?? key).join(', ')}` : ''].filter(Boolean).join(' · ');
        row.append(siteIcon(entry.host), textBox(entry.host, parts, true), button);
        return row;
      }),
    );
  });
  const resetRow = make('div', 'row');
  const resetAll = make('button', 'button', S.shieldResetAll);
  resetAll.type = 'button';
  resetAll.id = 'shield-reset-all';
  resetAll.addEventListener('click', () => void act('shield-reset-all'));
  resetRow.append(textBox(S.shieldResetAll, S.shieldResetAllHint), resetAll);
  section('schutz', S.setShield, 'shield', S.shieldNote, card(switchRow('danger', S.dangerSwitchTitle, S.dangerSwitchHint, 'danger', (next) => next.danger)), make('div', 'subhead', S.shieldDefaults), defaults, make('div', 'subhead', S.shieldSites), ...fold(list), card(resetRow));
}

function passwords(): void {
  const options = card(
    switchRow('password-offer', S.pwOfferTitle, S.pwOfferHint, 'passwordOffer', (next) => next.passwordOffer),
    switchRow('password-fill', S.pwFillTitle, S.pwFillHint, 'passwordFill', (next) => next.passwordFill),
  );
  const generateRow = make('div', 'row');
  const generate = make('button', 'button', S.passwordGenerateShort);
  generate.type = 'button';
  generate.id = 'password-generate';
  generate.addEventListener('click', async () => {
    if (await act('password-generate')) flash(generate, S.passwordCopiedShort);
  });
  generateRow.append(textBox(S.passwordGenerateTitle, S.passwordGenerateHint), generate);
  options.append(generateRow);

  const saved = card();
  saved.id = 'password-list';
  const neverHead = make('div', 'subhead', S.pwNeverTitle);
  const never = card();
  never.id = 'never-list';
  updaters.push((next) => {
    if (!next.passwordsAvailable) {
      saved.replaceChildren(make('div', 'empty', S.pwUnavailable));
    } else if (next.passwords.length === 0) {
      saved.replaceChildren(make('div', 'empty', S.pwNone));
    } else {
      saved.replaceChildren(
        ...next.passwords.map((entry) => {
          const row = make('div', 'row is-tight');
          const name = site(entry.origin);
          const text = textBox(name, entry.username || S.passwordNoUser);
          const hint = text.lastElementChild as HTMLElement;
          const copy = make('button', 'icon-button');
          copy.type = 'button';
          copy.title = S.passwordCopy;
          copy.setAttribute('aria-label', S.passwordCopy);
          copy.append(icon('copy'));
          copy.addEventListener('click', async () => {
            if (await act('password-copy', entry.id)) hint.textContent = S.passwordCopied;
          });
          const remove = make('button', 'icon-button');
          remove.type = 'button';
          remove.title = S.passwordDelete;
          remove.setAttribute('aria-label', S.passwordDelete);
          remove.append(icon('trash'));
          remove.addEventListener('click', () => void act('password-delete', entry.id));
          row.append(siteIcon(entry.origin), text, copy, remove);
          return row;
        }),
      );
    }
    neverHead.hidden = next.never.length === 0;
    never.hidden = next.never.length === 0;
    never.replaceChildren(
      ...next.never.map((origin) => {
        const row = make('div', 'row is-tight');
        const button = make('button', 'button', S.pwNeverRemove);
        button.type = 'button';
        button.addEventListener('click', () => void act('never-remove', origin));
        row.append(siteIcon(origin), textBox(site(origin)), button);
        return row;
      }),
    );
  });
  const pwImportRow = make('div', 'row');
  const pwImport = make('button', 'button', S.pwImportButton);
  pwImport.type = 'button';
  pwImport.id = 'passwords-import';
  pwImport.addEventListener('click', () => void act('passwords-import'));
  pwImportRow.append(textBox(S.pwImportTitle, S.pwImportHint), pwImport);
  const pwExportRow = make('div', 'row');
  const pwExport = make('button', 'button', S.pwExportButton);
  pwExport.type = 'button';
  pwExport.id = 'passwords-export';
  armed(pwExport, S.pwExportButton, S.pwExportConfirm, () => void act('passwords-export'));
  pwExportRow.append(textBox(S.pwExportTitle, S.pwExportHint), pwExport);
  options.append(pwImportRow, pwExportRow, ioNote('passwords'));
  section('passwoerter', S.passwords, 'key', S.passwordLocked, options, make('div', 'subhead', S.pwSavedTitle), ...fold(saved, S.pwSearch), neverHead, ...fold(never));
}

function autofill(): void {
  interface FieldSpec {
    key: string;
    label: string;
    wide?: boolean;
    numeric?: boolean;
  }
  const options = card(switchRow('autofill', S.afOnTitle, S.afOnHint, 'autofill', (next) => next.autofill));

  const editor = (id: string, specs: FieldSpec[], action: SettingsAction, invalid: string) => {
    const form = make('form', 'card form');
    form.id = id;
    form.hidden = true;
    form.noValidate = true;
    const inputs = new Map<string, HTMLInputElement>();
    for (const spec of specs) {
      const field = make('label', spec.wide ? 'form-field is-wide' : 'form-field');
      const input = make('input', 'text-input');
      input.type = 'text';
      input.name = spec.key;
      input.autocomplete = 'off';
      input.spellcheck = false;
      if (spec.numeric) input.inputMode = 'numeric';
      field.append(make('span', '', spec.label), input);
      inputs.set(spec.key, input);
      form.append(field);
    }
    const error = make('p', 'form-error');
    error.setAttribute('role', 'alert');
    const actions = make('div', 'form-actions');
    const cancel = make('button', 'button', S.afCancel);
    cancel.type = 'button';
    const save = make('button', 'button', S.afSave);
    save.type = 'submit';
    actions.append(cancel, save);
    form.append(error, actions);
    let current = '';
    const close = () => {
      form.hidden = true;
      error.textContent = '';
    };
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload: Record<string, string> = { id: current };
      for (const [key, input] of inputs) payload[key] = input.value;
      if (await act(action, JSON.stringify(payload))) close();
      else error.textContent = invalid;
    });
    const open = (entryId: string, values: Record<string, string>, hints: Record<string, string> = {}) => {
      current = entryId;
      error.textContent = '';
      for (const [key, input] of inputs) {
        input.value = values[key] ?? '';
        input.placeholder = hints[key] ?? '';
      }
      form.hidden = false;
      inputs.values().next().value?.focus();
      form.scrollIntoView({ block: 'nearest' });
    };
    return { form, open };
  };
  const tools = (edit: () => void, remove: () => void): HTMLButtonElement[] => {
    const editButton = make('button', 'icon-button');
    editButton.type = 'button';
    editButton.title = S.afEdit;
    editButton.setAttribute('aria-label', S.afEdit);
    editButton.dataset.action = 'edit';
    editButton.append(icon('edit'));
    editButton.addEventListener('click', edit);
    const removeButton = make('button', 'icon-button');
    removeButton.type = 'button';
    removeButton.title = S.afDelete;
    removeButton.setAttribute('aria-label', S.afDelete);
    removeButton.dataset.action = 'remove';
    removeButton.append(icon('trash'));
    removeButton.addEventListener('click', remove);
    return [editButton, removeButton];
  };
  const adder = (id: string, text: string, run: () => void): HTMLDivElement => {
    const row = make('div', 'row is-fixed');
    const button = make('button', 'button', text);
    button.type = 'button';
    button.id = id;
    button.addEventListener('click', run);
    row.append(make('div', 'row-text'), button);
    return row;
  };

  const addressEditor = editor(
    'address-form',
    [
      { key: 'name', label: S.afName, wide: true },
      { key: 'company', label: S.afCompany, wide: true },
      { key: 'street', label: S.afStreet, wide: true },
      { key: 'postal', label: S.afPostal },
      { key: 'city', label: S.afCity },
      { key: 'country', label: S.afCountry },
      { key: 'phone', label: S.afPhone },
      { key: 'email', label: S.afEmail, wide: true },
    ],
    'address-save',
    S.afInvalidAddress,
  );
  const cardEditor = editor(
    'card-form',
    [
      { key: 'holder', label: S.afHolder, wide: true },
      { key: 'number', label: S.afNumber, wide: true, numeric: true },
      { key: 'month', label: S.afMonth, numeric: true },
      { key: 'year', label: S.afYear, numeric: true },
    ],
    'card-save',
    S.afInvalidCard,
  );
  const addressList = card();
  addressList.id = 'address-list';
  const cardList = card();
  cardList.id = 'card-list';
  let addressKey = '';
  let cardKey = '';
  updaters.push((next) => {
    const nextAddresses = JSON.stringify([next.passwordsAvailable, next.addresses]);
    if (nextAddresses !== addressKey) {
      addressKey = nextAddresses;
      const rows = next.addresses.map((entry) => {
        const row = make('div', 'row is-tight');
        const title = entry.name || entry.company || entry.street;
        const detail = [entry.street, [entry.postal, entry.city].filter(Boolean).join(' '), entry.country].filter(Boolean).join(', ');
        const { id, ...values } = entry;
        const badge = make('span', 'badge');
        badge.append(icon('user'));
        row.append(badge, textBox(title, detail || entry.email || ' '), ...tools(() => addressEditor.open(id, values), () => void act('address-remove', id)));
        return row;
      });
      addressList.replaceChildren(...(next.passwordsAvailable ? (rows.length ? rows : [make('div', 'empty', S.afNoAddresses)]) : [make('div', 'empty', S.afUnavailable)]), adder('address-add', S.afAddAddress, () => addressEditor.open('', {})));
    }
    const nextCards = JSON.stringify([next.passwordsAvailable, next.cards]);
    if (nextCards !== cardKey) {
      cardKey = nextCards;
      const rows = next.cards.map((entry) => {
        const row = make('div', 'row is-tight');
        const expires = `${String(entry.month).padStart(2, '0')}/${entry.year}`;
        const badge = make('span', 'badge');
        badge.append(icon('card'));
        row.append(badge, textBox(S.afCardEnds(entry.last4), [entry.holder, expires].filter(Boolean).join(', ')), ...tools(() => cardEditor.open(entry.id, { holder: entry.holder, month: String(entry.month).padStart(2, '0'), year: String(entry.year) }, { number: S.afNumberKeep(entry.last4) }), () => void act('card-remove', entry.id)));
        return row;
      });
      cardList.replaceChildren(...(next.passwordsAvailable ? (rows.length ? rows : [make('div', 'empty', S.afNoCards)]) : [make('div', 'empty', S.afUnavailable)]), adder('card-add', S.afAddCard, () => cardEditor.open('', {})));
    }
  });
  section('autofill', S.setAutofill, 'card', S.afNote, options, make('div', 'subhead', S.afAddresses), ...fold(addressList), addressEditor.form, make('div', 'subhead', S.afCards), ...fold(cardList), cardEditor.form, make('p', 'section-note is-after', S.afCardLimit));
}

function shortcuts(): void {
  const list = card();
  list.id = 'key-list';
  let listKey = '';
  updaters.push((next) => {
    const key = JSON.stringify([next.keys, next.keyRecording, next.keyNote]);
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(
      ...next.keys.map((entry) => {
        const row = make('div', 'row is-tight');
        row.dataset.key = entry.id;
        const note = next.keyNote && next.keyNote.id === entry.id ? (next.keyNote.kind === 'taken' ? S.keyTaken(S.keyNames[next.keyNote.other] ?? next.keyNote.other) : S.keyInvalid) : '';
        const text = textBox(S.keyNames[entry.id] ?? entry.id, note || undefined);
        if (note) text.lastElementChild?.classList.add('is-warning');
        const recording = next.keyRecording === entry.id;
        const button = make('button', recording ? 'button key-button is-recording' : 'button key-button', recording ? S.keyPress : keyName(comboLabel(entry.combo)));
        button.type = 'button';
        button.dataset.action = 'record';
        button.addEventListener('click', () => void act(recording ? 'key-cancel' : 'key-record', entry.id));
        row.append(text);
        if (entry.custom) {
          const reset = make('button', 'icon-button');
          reset.type = 'button';
          reset.title = S.keyReset;
          reset.setAttribute('aria-label', S.keyReset);
          reset.dataset.action = 'reset';
          reset.append(icon('undo'));
          reset.addEventListener('click', () => void act('key-reset', entry.id));
          row.append(reset);
        }
        row.append(button);
        return row;
      }),
    );
  });
  const resetRow = make('div', 'row');
  const resetAll = make('button', 'button', S.keyResetAll);
  resetAll.type = 'button';
  resetAll.id = 'key-reset-all';
  resetAll.addEventListener('click', () => void act('key-reset-all'));
  resetRow.append(textBox(S.keyResetAll, S.keyResetAllHint), resetAll);
  section('tasten', S.setKeys, 'keyboard', S.keysNote, list, make('p', 'section-note is-after', S.keysHint), card(resetRow));
}

function ioNote(scope: 'bookmarks' | 'passwords' | 'import'): HTMLParagraphElement {
  const note = make('p', 'section-note io-note');
  note.id = `io-note-${scope}`;
  note.setAttribute('role', 'status');
  note.hidden = true;
  updaters.push((next) => {
    const text = next.ioNote?.scope === scope ? next.ioNote.text : '';
    note.textContent = text;
    note.hidden = !text;
  });
  return note;
}

function armed(button: HTMLButtonElement, idle: string, confirm: string, run: () => void): void {
  let timer = 0;
  button.addEventListener('click', () => {
    if (!timer) {
      button.textContent = confirm;
      button.classList.add('is-armed');
      timer = window.setTimeout(() => {
        timer = 0;
        button.textContent = idle;
        button.classList.remove('is-armed');
      }, 4000);
      return;
    }
    window.clearTimeout(timer);
    timer = 0;
    button.textContent = idle;
    button.classList.remove('is-armed');
    run();
  });
}

function bookmarks(): void {
  const importRow = make('div', 'row');
  const sources = make('div', 'buttons');
  sources.id = 'bookmark-sources';
  const fromFile = make('button', 'button', S.bmImportFile);
  fromFile.type = 'button';
  fromFile.id = 'bookmarks-import-html';
  fromFile.addEventListener('click', () => void act('bookmarks-import', 'html'));
  sources.append(fromFile);
  importRow.append(textBox(S.bmImportTitle, S.bmImportHint), sources);
  const exportRow = make('div', 'row');
  const exportButton = make('button', 'button', S.bmExportButton);
  exportButton.type = 'button';
  exportButton.id = 'bookmarks-export';
  exportButton.addEventListener('click', () => void act('bookmarks-export'));
  exportRow.append(textBox(S.bmExportTitle, S.bmExportHint), exportButton);
  section('lesezeichen', S.setBookmarks, 'bookmark', null, card(importRow, exportRow), ioNote('bookmarks'));
}

function browserImport(): void {
  const chosen: Record<ImportKind, boolean> = { bookmarks: true, history: true, passwords: true, addresses: true };
  const labels: Record<ImportKind, string> = { bookmarks: S.importBookmarks, history: S.importHistory, passwords: S.importPasswords, addresses: S.importAddresses };
  const pick = (kind: ImportKind, hint: string): HTMLDivElement => {
    const row = make('div', 'row');
    const toggle = make('button', 'switch');
    toggle.type = 'button';
    toggle.id = `import-kind-${kind}`;
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', labels[kind]);
    toggle.setAttribute('aria-checked', 'true');
    toggle.addEventListener('click', () => {
      chosen[kind] = !chosen[kind];
      toggle.setAttribute('aria-checked', String(chosen[kind]));
    });
    row.append(textBox(labels[kind], hint), toggle);
    return row;
  };
  const list = make('div', 'card');
  list.id = 'import-sources';
  let known = '';
  updaters.push((next) => {
    const key = next.importSources.map((source) => `${source.id}:${source.name}:${source.has.bookmarks}${source.has.history}${source.has.passwords}${source.has.addresses}`).join('|');
    if (key === known) return;
    known = key;
    if (next.importSources.length === 0) {
      const row = make('div', 'row');
      row.append(textBox(S.importNone, S.importNoneHint));
      list.replaceChildren(row);
      return;
    }
    list.replaceChildren(
      ...next.importSources.map((source) => {
        const row = make('div', 'row');
        const kinds = (Object.keys(labels) as ImportKind[]).filter((kind) => source.has[kind]);
        const button = make('button', 'button', S.importButton);
        button.type = 'button';
        button.id = `import-${source.id}`;
        button.addEventListener('click', () => void act('browser-import', JSON.stringify({ source: source.id, kinds: kinds.filter((kind) => chosen[kind]) })));
        row.append(textBox(source.name, S.importHas(kinds.map((kind) => labels[kind]))), button);
        return row;
      }),
    );
  });
  section('import', S.setImport, 'inbox', S.importNote, make('div', 'subhead', S.importWhat), card(pick('bookmarks', S.importBookmarksHint), pick('history', S.importHistoryHint), pick('passwords', S.importPasswordsHint), pick('addresses', S.importAddressesHint)), make('div', 'subhead', S.importFrom), ...fold(list), ioNote('import'));
}

function data(): void {
  const historyRow = make('div', 'row');
  const ranges = make('div', 'buttons');
  const options: Array<[string, string]> = [['hour', S.rangeHour], ['day', S.rangeDay], ['all', S.rangeAll]];
  for (const [value, text] of options) {
    const button = make('button', 'button', text);
    button.type = 'button';
    button.dataset.range = value;
    button.addEventListener('click', async () => {
      if (await act('clear-history', value)) flash(button, S.done);
    });
    ranges.append(button);
  }
  historyRow.append(textBox(S.dataHistoryTitle, S.dataHistoryHint), ranges);

  const siteRow = make('div', 'row');
  const clear = make('button', 'button is-danger', S.dataSiteButton);
  clear.type = 'button';
  clear.id = 'clear-site-data';
  let armed = 0;
  clear.addEventListener('click', async () => {
    if (!armed) {
      clear.textContent = S.confirmDelete;
      clear.classList.add('is-armed');
      armed = window.setTimeout(() => {
        armed = 0;
        clear.textContent = S.dataSiteButton;
        clear.classList.remove('is-armed');
      }, 4000);
      return;
    }
    window.clearTimeout(armed);
    armed = 0;
    clear.classList.remove('is-armed');
    clear.textContent = S.dataSiteButton;
    if (await act('clear-site-data')) flash(clear, S.done);
  });
  siteRow.append(textBox(S.dataSiteTitle, S.dataSiteHint), clear);
  const cacheRow = make('div', 'row');
  const cacheText = textBox(S.dataCacheTitle, ' ');
  const cacheHint = cacheText.lastElementChild as HTMLElement;
  const cacheButton = make('button', 'button', S.dataCacheButton);
  cacheButton.type = 'button';
  cacheButton.id = 'clear-cache';
  cacheButton.addEventListener('click', async () => {
    if (await act('clear-cache')) flash(cacheButton, S.done);
  });
  updaters.push((next) => {
    cacheHint.textContent = S.dataCacheHint(next.cacheMB);
  });
  cacheRow.append(cacheText, cacheButton);
  const onExit = card(
    switchRow('exit-history', S.exitHistoryTitle, S.exitHistoryHint, 'exitHistory', (next) => next.clearOnExit.history),
    switchRow('exit-site', S.exitSiteTitle, S.exitSiteHint, 'exitSite', (next) => next.clearOnExit.site),
    switchRow('exit-cache', S.exitCacheTitle, S.exitCacheHint, 'exitCache', (next) => next.clearOnExit.cache),
  );
  section('daten', S.setData, 'data', null, card(historyRow, cacheRow, siteRow), make('div', 'subhead', S.exitTitle), onExit);
}

function extensions(): void {
  const list = card();
  list.id = 'extension-list';
  const storeRow = make('div', 'row');
  const store = make('button', 'button', S.extStoreOpen);
  store.type = 'button';
  store.id = 'extension-store';
  store.addEventListener('click', () => void act('extension-store'));
  storeRow.append(textBox(S.extStoreTitle, S.extStoreHint), store);
  const unpackedRow = make('div', 'row');
  const unpacked = make('button', 'button', S.extUnpackedButton);
  unpacked.type = 'button';
  unpacked.id = 'extension-unpacked';
  unpacked.addEventListener('click', () => void act('extension-unpacked'));
  unpackedRow.append(textBox(S.extUnpackedTitle, S.extUnpackedHint), unpacked);
  const sources = card(storeRow, unpackedRow);
  const off = make('div', 'empty', S.extPrivate);
  const installed = make('div', 'subhead', S.extInstalled);
  let key = '';
  updaters.push((next) => {
    installed.hidden = next.extensions === null;
    sources.hidden = next.extensions === null;
    list.hidden = next.extensions === null;
    off.hidden = next.extensions !== null;
    const items = next.extensions ?? [];
    const nextKey = JSON.stringify(items);
    if (nextKey === key) return;
    key = nextKey;
    if (items.length === 0) {
      list.replaceChildren(make('div', 'empty', S.extNone));
      return;
    }
    list.replaceChildren(
      ...items.map((item) => {
        const row = make('div', 'row ext-row');
        row.dataset.ext = item.id;
        const badge = make('span', 'badge ext-badge');
        if (item.icon) {
          const image = document.createElement('img');
          image.alt = '';
          image.src = item.icon;
          badge.append(image);
        } else {
          badge.append(icon('puzzle'));
        }
        const hint = [S.extVersion(item.version), item.unpacked ? S.extUnpacked : ''].filter(Boolean).join(', ');
        const text = textBox(item.name, item.description ? `${hint}. ${item.description}` : hint, true);
        const actions = make('div', 'ext-actions');
        if (item.action) {
          const pin = make('button', 'switch');
          pin.type = 'button';
          pin.setAttribute('role', 'switch');
          pin.setAttribute('aria-checked', String(item.pinned));
          pin.setAttribute('aria-label', `${S.extInBar}: ${item.name}`);
          pin.title = S.extInBar;
          pin.addEventListener('click', () => void act(item.pinned ? 'extension-unpin' : 'extension-pin', item.id));
          actions.append(pin);
        }
        if (item.options) {
          const options = make('button', 'button', S.extOptions);
          options.type = 'button';
          options.addEventListener('click', () => void act('extension-options', item.id));
          actions.append(options);
        }
        const remove = make('button', 'button is-danger', S.extRemove);
        remove.type = 'button';
        remove.setAttribute('aria-label', `${S.extRemove}: ${item.name}`);
        remove.addEventListener('click', () => void act('extension-remove', item.id));
        actions.append(remove);
        row.append(badge, text, actions);
        return row;
      }),
    );
  });
  section('erweiterungen', S.setExtensions, 'puzzle', S.extNote, off, sources, installed, ...fold(list));
}

function tools(): void {
  const row = switchRow('mcp', S.mcpRowTitle, S.mcpHint, 'mcp', (next) => next.mcp !== 'off');
  const status = make('span', 'status');
  status.id = 'mcp-status';
  row.insertBefore(status, row.lastElementChild);
  updaters.push((next) => {
    status.textContent = next.mcp === 'connected' ? S.mcpConnected : next.mcp === 'waiting' ? S.mcpWaiting : S.mcpOff;
    status.classList.toggle('is-live', next.mcp === 'connected');
  });
  const promptRow = make('div', 'row');
  promptRow.append(textBox(S.mcpPromptTitle, S.mcpPromptHint));
  const box = make('div', 'prompt-box');
  const preview = make('pre', 'prompt-preview');
  preview.id = 'mcp-prompt';
  preview.tabIndex = 0;
  preview.setAttribute('aria-label', S.mcpPromptTitle);
  const copy = make('button', 'prompt-copy');
  copy.type = 'button';
  copy.id = 'mcp-prompt-copy';
  copy.title = S.mcpPromptCopy;
  copy.setAttribute('aria-label', S.mcpPromptCopy);
  const copyIcon = icon('copy');
  const doneIcon = icon('check');
  doneIcon.classList.add('prompt-copy-done');
  const copyNote = make('span', 'prompt-copy-note', S.mcpPromptCopied);
  copy.append(copyNote, copyIcon, doneIcon);
  let copyTimer = 0;
  copy.addEventListener('click', async () => {
    if (!(await act('copy-text', preview.textContent ?? ''))) return;
    copy.classList.add('is-done');
    copy.setAttribute('aria-label', S.mcpPromptCopied);
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copy.classList.remove('is-done');
      copy.setAttribute('aria-label', S.mcpPromptCopy);
    }, 1600);
  });
  box.append(preview, copy);
  updaters.push((next) => {
    const prompt = S.mcpPrompt(next.mcpServer);
    if (preview.textContent !== prompt) preview.textContent = prompt;
  });
  section('werkzeuge', S.setTools, 'plug', null, card(row, promptRow), box);
}

function about(): void {
  const box = make('div', 'about');
  const logo = document.createElement('img');
  logo.className = 'about-logo';
  logo.alt = '';
  updaters.push((next) => {
    void themedLogo('assets/logo.png', next.look).then((url) => {
      if (logo.getAttribute('src') !== url) logo.src = url;
    });
  });
  const text = make('div', 'row-text');
  const version = make('div', 'row-hint');
  text.append(make('div', 'about-name', 'Aurum'), make('div', 'row-hint', S.aboutText), version);
  box.append(logo, text);

  const memoryRow = make('div', 'row');
  const memoryText = textBox(' ', ' ');
  const memoryTitle = memoryText.firstElementChild as HTMLElement;
  const memoryHint = memoryText.lastElementChild as HTMLElement;
  const refresh = make('button', 'button', S.aboutRefresh);
  refresh.type = 'button';
  refresh.id = 'about-refresh';
  refresh.addEventListener('click', () => void act('refresh-about', ''));
  memoryRow.append(memoryText, refresh);

  const updateRow = make('div', 'row');
  const updateText = textBox(S.updateTitle, ' ');
  const updateHint = updateText.lastElementChild as HTMLElement;
  updateHint.id = 'update-status';
  const updateButton = make('button', 'button', S.updateCheck);
  updateButton.type = 'button';
  updateButton.id = 'update-button';
  let updateAction: SettingsAction = 'update-check';
  updateButton.addEventListener('click', () => void act(updateAction, ''));
  updateRow.append(updateText, updateButton);
  const autoRow = switchRow('updates', S.updateAutoTitle, S.updateAutoHint, 'updates', (next) => next.update.auto);
  updaters.push((next) => {
    const update = next.update;
    const texts: Record<typeof update.phase, string> = {
      off: update.store ? S.updateStore : S.updateOff,
      idle: S.updateIdle,
      checking: S.updateChecking,
      current: S.updateCurrent,
      available: S.updateAvailable(update.version ?? ''),
      downloading: S.updateDownloading(Math.round(update.progress * 100)),
      installing: S.updateInstalling,
      failed: S.updateFailed,
    };
    updateHint.textContent = texts[update.phase];
    updateButton.hidden = update.phase === 'off';
    autoRow.hidden = update.phase === 'off';
    updateAction = update.phase === 'available' ? 'update-install' : 'update-check';
    updateButton.textContent = update.phase !== 'available' ? S.updateCheck : update.installable ? S.updateInstall : S.updatePage;
    updateButton.disabled = update.phase === 'checking' || update.phase === 'downloading' || update.phase === 'installing';
  });

  const folder = (title: string, action: SettingsAction, read: (next: SettingsState) => string): HTMLDivElement => {
    const row = make('div', 'row');
    const info = textBox(title, ' ');
    const hint = info.lastElementChild as HTMLElement;
    const open = make('button', 'button', S.aboutOpen);
    open.type = 'button';
    open.id = action;
    open.addEventListener('click', () => void act(action, ''));
    row.append(info, open);
    updaters.push((next) => {
      hint.textContent = read(next);
    });
    return row;
  };

  updaters.push((next) => {
    version.textContent = `${S.aboutVersion} ${next.version}, Chromium ${next.chromium}, Electron ${next.electron}`;
    memoryTitle.textContent = S.aboutMemory(next.memoryMB, next.processes);
    memoryHint.textContent = S.aboutTabs(next.tabs, next.sleepingTabs);
  });
  section('ueber', S.setAbout, 'info', null, card(box, updateRow, autoRow, memoryRow, folder(S.aboutProfile, 'open-profile', (next) => next.profileDir), folder(S.aboutDownloads, 'open-downloads', (next) => next.downloadsDir)));
}

function render(next: SettingsState): void {
  state = next;
  for (const update of updaters) update(next);
}

function watchSections(): void {
  const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('.nav-link'));
  const sections = Array.from(content.querySelectorAll<HTMLElement>('.section'));
  const category = make('select', 'nav-category');
  category.setAttribute('aria-label', S.settingsCategory);
  for (const link of links) {
    const option = make('option', '', link.textContent);
    option.value = link.dataset.target ?? '';
    category.append(option);
  }
  nav.append(category);
  category.addEventListener('change', () => {
    document.getElementById(category.value)?.scrollIntoView({ behavior: 'instant' });
  });

  const pick = () => {
    let current = sections[0];
    const boundary = category.getClientRects().length ? nav.getBoundingClientRect().bottom + 42 : 120;
    for (const box of sections) {
      if (!box.hidden && box.getBoundingClientRect().top <= boundary) current = box;
    }
    if (!current) return;
    category.value = current.id;
    for (const link of links) {
      const active = link.dataset.target === current.id;
      link.classList.toggle('is-current', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
  };
  window.addEventListener('scroll', pick, { passive: true });
  window.addEventListener('resize', pick);
  pick();
}

document.title = S.settings;
nav.append(make('h1', 'nav-title', S.settings));
general();
appearance();
profiles();
search();
shield();
passwords();
autofill();
bookmarks();
browserImport();
data();
extensions();
shortcuts();
tools();
about();
watchSections();

if (api) {
  api.onChange(render);
  void api.get().then((first) => {
    if (first && !state) render(first);
  });
}
