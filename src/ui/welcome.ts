import type { SettingsState, ThemeChoice } from '../shared/types';
import { QUICK_ENGINES, findEngine } from '../shared/engines';
import { S } from './strings';

declare global {
  interface Window {
    aurumWelcome?: { open(): void; palette(): boolean };
    aurumOpenPalette?: () => void;
  }
}

type Step = 'hello' | 'look' | 'setup' | 'keys';

const STEPS: Step[] = ['hello', 'look', 'setup', 'keys'];
const DUCK = 'duck.png';
const BASE = 152;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

const aurum = window.aurum;
let stage: HTMLDivElement | null = null;
let panel: HTMLDivElement | null = null;
let duck: HTMLDivElement | null = null;
let line: HTMLDivElement | null = null;
let back: HTMLButtonElement | null = null;
let skip: HTMLButtonElement | null = null;
let step: Step = 'hello';
let settings: SettingsState | null = null;
let poll = 0;
let leaving = false;
const imported = new Map<string, 'done' | 'fail' | 'busy'>();

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, reduced.matches ? Math.min(ms, 60) : ms));
}

function geometry(): { w: number; h: number; horizon: number; left: number; right: number; heroY: number; heroSize: number } {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const horizon = h - Math.round(Math.min(96, Math.max(64, h * 0.11)));
  const heroSize = Math.round(Math.min(BASE, Math.max(96, h * 0.2)));
  return { w, h, horizon, left: Math.round(w * 0.06), right: Math.round(w * 0.94), heroY: Math.round(h * 0.4), heroSize };
}

function place(target: Step | 'gone', drawn = true): void {
  if (!stage || !duck || !line) return;
  const g = geometry();
  stage.style.setProperty('--w-horizon', `${g.horizon}px`);
  stage.style.setProperty('--w-hero-y', `${g.heroY}px`);
  stage.style.setProperty('--w-below', `${g.h - g.horizon}px`);
  line.style.left = `${g.left}px`;
  line.style.width = `${g.right - g.left}px`;
  line.style.top = `${g.horizon}px`;
  const span = g.right - g.left;
  if (target === 'hello') {
    const scale = drawn ? Math.min(1, (g.heroSize * 1.9) / span) : 0;
    line.style.transform = `translateY(${g.heroY - g.horizon}px) scaleX(${scale})`;
    duck.style.transform = `translate(${g.w / 2}px, ${g.heroY}px) scale(${g.heroSize / BASE})`;
    return;
  }
  line.style.transform = 'translateY(0) scaleX(1)';
  const index = target === 'gone' ? 3.6 : STEPS.indexOf(target);
  const share = 0.08 + ((index - 1) / 2) * 0.84;
  const size = Math.round(Math.min(40, Math.max(30, g.h * 0.05)));
  duck.style.transform = `translate(${g.left + span * share}px, ${g.horizon}px) scale(${size / BASE})`;
}

function stepTitle(id: string, text: string): HTMLHeadingElement {
  const title = make('h1', 'w-title', text);
  title.id = id;
  title.tabIndex = -1;
  return title;
}

function stagger(...nodes: HTMLElement[]): HTMLElement[] {
  nodes.forEach((node, index) => node.style.setProperty('--i', String(index)));
  return nodes;
}

function hello(): HTMLElement {
  const box = make('div', 'w-hello');
  const start = button('w-primary', S.wStart, () => go('look'));
  start.dataset.primary = '';
  box.append(...stagger(stepTitle('w-heading', S.wHelloTitle), make('p', 'w-text', S.wHelloText), start));
  return box;
}

function theme(): ThemeChoice {
  return settings?.theme ?? 'system';
}

function tone(choice: ThemeChoice): 'dark' | 'light' {
  return choice === 'system' ? (darkQuery.matches ? 'dark' : 'light') : choice;
}

function preview(): HTMLElement {
  const frame = make('div', 'w-preview');
  frame.dataset.tone = tone(theme());
  frame.setAttribute('aria-hidden', 'true');
  const side = make('div', 'wp-side');
  for (let i = 0; i < 5; i += 1) side.append(make('i', i === 1 ? 'is-on' : ''));
  const main = make('div', 'wp-main');
  const bar = make('div', 'wp-bar');
  bar.append(make('span', 'wp-addr'));
  const page = make('div', 'wp-page');
  const mark = document.createElement('img');
  mark.src = DUCK;
  mark.alt = '';
  mark.className = 'wp-mark';
  const tiles = make('div', 'wp-tiles');
  for (let i = 0; i < 6; i += 1) tiles.append(make('i'));
  page.append(mark, make('div', 'wp-search'), tiles);
  main.append(bar, page);
  frame.append(side, main);
  return frame;
}

function radioGroup(label: string, items: Array<{ id: string; text: string; swatch?: string }>, current: string, pick: (id: string) => void, className: string): HTMLElement {
  const group = make('div', `w-radios ${className}`);
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  const buttons = items.map((item) => {
    const option = make('button', 'w-radio');
    option.type = 'button';
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-checked', String(item.id === current));
    option.tabIndex = item.id === current ? 0 : -1;
    if (item.swatch) {
      const swatch = make('span', `w-swatch is-${item.swatch}`);
      swatch.setAttribute('aria-hidden', 'true');
      option.append(swatch);
    }
    option.append(make('span', 'w-radio-text', item.text));
    option.addEventListener('click', () => pick(item.id));
    return option;
  });
  group.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = buttons[(index + step + buttons.length) % buttons.length]!;
    next.focus();
    next.click();
  });
  group.append(...buttons);
  return group;
}

function look(): HTMLElement {
  const box = make('div', 'w-step');
  const left = make('div', 'w-col');
  const themes = radioGroup(S.wThemeLabel, [
    { id: 'system', text: S.wThemeSystem, swatch: 'system' },
    { id: 'dark', text: S.wThemeDark, swatch: 'dark' },
    { id: 'light', text: S.wThemeLight, swatch: 'light' },
  ], theme(), (id) => {
    if (settings) settings.theme = id as ThemeChoice;
    void aurum.welcomeSet('theme', id);
    refreshLook();
  }, 'is-themes');
  const engineIds = [...QUICK_ENGINES];
  const current = settings?.engine ?? 'brave';
  if (!engineIds.includes(current) && findEngine(current)) engineIds.push(current);
  const engines = radioGroup(S.wEngineLabel, engineIds.map((id) => ({ id, text: findEngine(id)?.name ?? id })), current, (id) => {
    if (settings) settings.engine = id;
    void aurum.welcomeSet('engine', id);
    refreshLook();
  }, 'is-chips');
  const next = button('w-primary', S.wNext, () => go('setup'));
  next.dataset.primary = '';
  left.append(...stagger(
    stepTitle('w-heading', S.wLookTitle),
    make('p', 'w-text', S.wLookText),
    make('div', 'w-label', S.wThemeLabel),
    themes,
    make('div', 'w-label', S.wEngineLabel),
    engines,
    next,
  ));
  const right = make('div', 'w-specimen');
  right.append(preview());
  box.append(left, right);
  return box;
}

function refreshLook(): void {
  if (step !== 'look' || !panel) return;
  const focused = document.activeElement?.closest('.w-radios')?.classList.contains('is-chips') ? 'is-chips' : 'is-themes';
  const fresh = look();
  fresh.classList.add('is-settled');
  panel.replaceChildren(fresh);
  (panel.querySelector(`.${focused} [aria-checked="true"]`) as HTMLElement | null)?.focus();
}

function row(title: string, text: string, action: HTMLElement): HTMLElement {
  const item = make('div', 'w-row');
  const copy = make('div', 'w-row-text');
  copy.append(make('div', 'w-row-title', title), make('div', 'w-row-hint', text));
  item.append(copy, action);
  return item;
}

function status(text: string, done: boolean): HTMLElement {
  const note = make('span', done ? 'w-status is-done' : 'w-status', text);
  note.setAttribute('role', 'status');
  return note;
}

function setup(): HTMLElement {
  const box = make('div', 'w-step is-single');
  const left = make('div', 'w-col is-wide');
  const rows = make('div', 'w-rows');
  const found = (settings?.importSources ?? []).filter((source) => source.has.bookmarks);
  const sources = [...found.filter((source) => !source.id.includes('-')), ...found.filter((source) => source.id.includes('-'))].slice(0, 3);
  for (const source of sources) {
    const state = imported.get(source.id);
    const action = state === 'done' ? status(S.wImportDone, true) : state === 'fail' ? status(S.wImportFail, false) : button('w-secondary', S.wImportGo, async () => {
      imported.set(source.id, 'busy');
      action.setAttribute('disabled', '');
      const ok = await aurum.welcomeAct('bookmarks-import', source.id).catch(() => false);
      imported.set(source.id, ok ? 'done' : 'fail');
      refreshSetup();
    });
    if (state === 'busy') action.setAttribute('disabled', '');
    rows.append(row(S.wImportTitle(source.name), S.wImportText, action));
  }
  if (!sources.length) rows.append(make('p', 'w-row-hint w-none', S.wImportNone));
  const def = settings?.defaultBrowser;
  const defAction = def === 'yes' ? status(S.wDefaultDone, true) : settings?.defaultWaiting ? status(S.wDefaultWaiting, false) : button('w-secondary', S.wDefaultGo, async () => {
    await aurum.welcomeAct('make-default').catch(() => false);
    await refreshSettings();
  });
  rows.append(row(S.wDefaultTitle, S.wDefaultText, defAction));
  const next = button('w-primary', S.wNext, () => go('keys'));
  next.dataset.primary = '';
  left.append(...stagger(stepTitle('w-heading', S.wSetupTitle), make('p', 'w-text', S.wSetupText), rows, next));
  box.append(left);
  return box;
}

function refreshSetup(): void {
  if (step !== 'setup' || !panel) return;
  const active = document.activeElement;
  const hadFocus = !!active && panel.contains(active);
  const fresh = setup();
  fresh.classList.add('is-settled');
  panel.replaceChildren(fresh);
  if (hadFocus) (panel.querySelector<HTMLElement>('.w-rows button:not([disabled])') ?? panel.querySelector<HTMLElement>('[data-primary]'))?.focus();
}

async function refreshSettings(): Promise<void> {
  const next = await aurum.welcomeGet().catch(() => null);
  if (!next) return;
  const before = settings ? `${settings.defaultBrowser}|${settings.defaultWaiting}|${settings.importSources.length}` : '';
  settings = next;
  if (step === 'setup' && before !== `${next.defaultBrowser}|${next.defaultWaiting}|${next.importSources.length}`) refreshSetup();
}

function keycap(text: string, key: string): HTMLElement {
  const cap = make('kbd', 'w-key', text);
  cap.dataset.key = key;
  return cap;
}

function keys(): HTMLElement {
  const box = make('div', 'w-step');
  const left = make('div', 'w-col');
  const finish = button('w-primary', S.wFinish, () => void leave(false));
  finish.dataset.primary = '';
  left.append(...stagger(stepTitle('w-heading', S.wKeysTitle), make('p', 'w-text', S.wKeysText), finish));
  const right = make('div', 'w-specimen');
  const caps = make('div', 'w-keys');
  caps.setAttribute('aria-hidden', 'true');
  caps.append(keycap(S.wCtrl, 'ctrl'), make('span', 'w-plus', '+'), keycap('K', 'k'));
  const hint = make('div', 'w-hint', S.wKeysHint);
  right.append(caps, hint);
  box.append(left, right);
  return box;
}

function render(target: Step): HTMLElement {
  if (target === 'hello') return hello();
  if (target === 'look') return look();
  if (target === 'setup') return setup();
  return keys();
}

function chrome(): void {
  if (!back || !skip || !stage) return;
  const index = STEPS.indexOf(step);
  back.hidden = index <= 1;
  skip.hidden = step === 'keys';
  stage.dataset.step = step;
  const progress = stage.querySelector<HTMLElement>('.w-progress');
  if (progress) progress.textContent = step === 'hello' ? '' : S.wStep(index, STEPS.length - 1);
}

async function go(target: Step): Promise<void> {
  if (!panel || leaving || target === step) return;
  const from = step;
  step = target;
  window.clearInterval(poll);
  if (target === 'setup') poll = window.setInterval(() => void refreshSettings(), 1500);
  const old = panel.firstElementChild as HTMLElement | null;
  const forward = STEPS.indexOf(target) > STEPS.indexOf(from);
  stage?.style.setProperty('--w-dir', forward ? '1' : '-1');
  old?.classList.add('is-out');
  place(target);
  chrome();
  await wait(from === 'hello' ? 380 : 200);
  if (step !== target || !panel) return;
  const fresh = render(target);
  panel.replaceChildren(fresh);
  requestAnimationFrame(() => fresh.classList.add('is-in'));
  stage?.focus({ preventScroll: true });
}

async function leave(palette: boolean): Promise<void> {
  if (!stage || leaving) return;
  leaving = true;
  window.clearInterval(poll);
  aurum.welcomeDone();
  stage.classList.add('is-leaving');
  place('gone');
  await wait(520);
  stage.classList.add('is-gone');
  await wait(560);
  stage.remove();
  stage = null;
  panel = duck = line = null;
  back = skip = null;
  window.removeEventListener('resize', onResize);
  window.dispatchEvent(new CustomEvent('aurum-welcome-closed'));
  if (palette) window.aurumOpenPalette?.();
  else aurum.focusPage();
}

function onResize(): void {
  if (!stage) return;
  stage.classList.add('is-instant');
  place(step);
  requestAnimationFrame(() => stage?.classList.remove('is-instant'));
}

function pressKey(name: string, down: boolean): void {
  stage?.querySelector(`.w-key[data-key="${name}"]`)?.classList.toggle('is-down', down);
}

function onKey(event: KeyboardEvent): void {
  if (!stage || leaving) return;
  if (event.key === 'Control') pressKey('ctrl', event.type === 'keydown');
  if (event.type !== 'keydown') return;
  if (event.key === 'Enter' && event.target === stage) {
    event.preventDefault();
    panel?.querySelector<HTMLElement>('[data-primary]')?.click();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    void leave(false);
  } else if (event.key === 'Tab') {
    const focusable = [...stage.querySelectorAll<HTMLElement>('button:not([disabled]):not([hidden]), [tabindex="0"]')].filter((node) => node.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

function palette(): boolean {
  if (!stage || leaving) return !!stage;
  if (step !== 'keys') return true;
  pressKey('ctrl', true);
  pressKey('k', true);
  window.setTimeout(() => {
    pressKey('k', false);
    pressKey('ctrl', false);
    void leave(true);
  }, reduced.matches ? 0 : 180);
  return true;
}

async function intro(): Promise<void> {
  if (!stage || !panel) return;
  stage.classList.add('is-instant');
  place('hello', false);
  void stage.offsetWidth;
  stage.classList.remove('is-instant');
  await wait(140);
  place('hello');
  await wait(420);
  stage?.classList.add('is-surfaced');
  await wait(620);
  if (!panel) return;
  const first = hello();
  panel.replaceChildren(first);
  requestAnimationFrame(() => first.classList.add('is-in'));
  stage?.focus({ preventScroll: true });
}

function open(): void {
  if (stage) return;
  step = 'hello';
  leaving = false;
  imported.clear();
  stage = make('div', 'w-stage');
  stage.setAttribute('role', 'dialog');
  stage.setAttribute('aria-modal', 'true');
  stage.setAttribute('aria-label', S.wDialog);
  stage.tabIndex = -1;
  stage.dataset.step = 'hello';
  const drag = make('div', 'w-drag');
  line = make('div', 'w-line');
  duck = make('div', 'w-duck');
  const img = document.createElement('img');
  img.src = DUCK;
  img.alt = '';
  img.draggable = false;
  duck.append(img);
  panel = make('div', 'w-panel');
  panel.setAttribute('aria-live', 'polite');
  const foot = make('div', 'w-foot');
  back = button('w-link', S.wBack, () => {
    const index = STEPS.indexOf(step);
    if (index > 1) void go(STEPS[index - 1]!);
  });
  skip = button('w-link', S.wSkip, () => void leave(false));
  const progress = make('span', 'w-progress');
  foot.append(back, progress, skip);
  stage.append(drag, line, duck, panel, foot);
  document.body.append(stage);
  document.getElementById('welcome-cover')?.remove();
  chrome();
  stage.addEventListener('keydown', onKey);
  stage.addEventListener('keyup', onKey);
  window.addEventListener('resize', onResize);
  void refreshSettings();
  void intro();
}

window.aurumWelcome = { open, palette };
darkQuery.addEventListener('change', () => refreshLook());
open();

export {};
