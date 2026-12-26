import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import { PAGE_CHANNEL, type PagePayload } from '../shared/page';
import type { SettingsApi, SettingsState } from '../shared/types';
import { S } from '../ui/strings';
import { startAutofill } from './autofill';
import { reportBusy } from './busy';
import { watchCalm } from './calm';

const BATCH_MS = 60;
const MAX_BATCH = 1500;
const PROCEDURAL_DEBOUNCE_MS = 400;
const MAX_PROCEDURAL_RUNS = 40;

interface Operator {
  type: string;
  arg: string;
}

interface Action {
  type: string;
  arg?: string;
}

interface Procedural {
  selector: Operator[];
  action?: Action;
}

function textMatcher(arg: string): (text: string) => boolean {
  const regex = /^\/(.+)\/([gimsuy]*)$/.exec(arg);
  if (regex) {
    try {
      const pattern = new RegExp(regex[1]!, regex[2]!.replace('g', ''));
      return (text) => pattern.test(text);
    } catch {
      return () => false;
    }
  }
  return (text) => text.includes(arg);
}

function attrMatches(element: Element, arg: string): boolean {
  const split = /^"?([^"=]+)"?(?:="?(.*?)"?)?$/.exec(arg);
  if (!split) return false;
  const name = textMatcher(split[1]!);
  const value = split[2] === undefined ? null : textMatcher(split[2]);
  for (const attribute of Array.from(element.attributes)) {
    if (name(attribute.name) && (!value || value(attribute.value))) return true;
  }
  return false;
}

function cssMatches(element: Element, arg: string, pseudo: string | null): boolean {
  const colon = arg.indexOf(':');
  if (colon < 1) return false;
  const expected = textMatcher(arg.slice(colon + 1).trim());
  return expected(getComputedStyle(element, pseudo).getPropertyValue(arg.slice(0, colon).trim()));
}

function select(filter: Procedural): Element[] {
  let current: Element[] = [];
  for (let index = 0; index < filter.selector.length; index++) {
    const operator = filter.selector[index]!;
    const arg = operator.arg;
    if (operator.type === 'css-selector') {
      if (index === 0) {
        current = Array.from(document.querySelectorAll(arg));
      } else {
        const next = new Set<Element>();
        for (const element of current) for (const found of Array.from(element.querySelectorAll(arg))) next.add(found);
        current = [...next];
      }
    } else if (operator.type === 'has-text') {
      const test = textMatcher(arg);
      current = current.filter((element) => test(element.textContent ?? ''));
    } else if (operator.type === 'upward') {
      const steps = Number(arg);
      const next = new Set<Element>();
      for (const element of current) {
        let target: Element | null = element;
        if (Number.isInteger(steps) && steps > 0) {
          for (let step = 0; step < steps && target; step++) target = target.parentElement;
        } else {
          target = element.parentElement?.closest(arg) ?? null;
        }
        if (target) next.add(target);
      }
      current = [...next];
    } else if (operator.type === 'matches-path') {
      if (!textMatcher(arg)(location.pathname + location.search)) return [];
    } else if (operator.type === 'matches-attr') {
      current = current.filter((element) => attrMatches(element, arg));
    } else if (operator.type === 'matches-css') {
      current = current.filter((element) => cssMatches(element, arg, null));
    } else if (operator.type === 'matches-css-before') {
      current = current.filter((element) => cssMatches(element, arg, '::before'));
    } else if (operator.type === 'matches-css-after') {
      current = current.filter((element) => cssMatches(element, arg, '::after'));
    } else if (operator.type === 'min-text-length') {
      const minimum = Number(arg);
      current = current.filter((element) => (element.textContent ?? '').length >= minimum);
    } else {
      return [];
    }
    if (current.length === 0) return [];
  }
  return current;
}

function apply(filter: Procedural): void {
  const action = filter.action;
  for (const element of select(filter)) {
    if (!action) {
      (element as HTMLElement).style?.setProperty('display', 'none', 'important');
    } else if (action.type === 'remove') {
      element.remove();
    } else if (action.type === 'style' && action.arg) {
      const style = (element as HTMLElement).style;
      if (style && !style.cssText.includes(action.arg)) style.cssText += `;${action.arg}`;
    } else if (action.type === 'remove-attr' && action.arg) {
      element.removeAttribute(action.arg);
    } else if (action.type === 'remove-class' && action.arg) {
      element.classList.remove(action.arg);
    }
  }
}

function whenDocumentExists(run: () => void): void {
  if (document.documentElement) {
    run();
    return;
  }
  const observer = new MutationObserver(() => {
    if (!document.documentElement) return;
    observer.disconnect();
    run();
  });
  observer.observe(document, { childList: true });
}

function startProcedural(raw: string[]): void {
  const filters: Procedural[] = [];
  for (const text of raw) {
    try {
      const parsed = JSON.parse(text) as Procedural;
      if (Array.isArray(parsed.selector) && parsed.selector.length > 0) filters.push(parsed);
    } catch {}
  }
  if (filters.length === 0) return;
  let runs = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    timer = null;
    runs++;
    for (const filter of filters) {
      try {
        apply(filter);
      } catch {}
    }
  };
  const schedule = () => {
    if (timer === null && runs < MAX_PROCEDURAL_RUNS) timer = setTimeout(run, PROCEDURAL_DEBOUNCE_MS);
  };
  whenDocumentExists(() => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  });
}

function startGeneric(): void {
  const seenClasses = new Set<string>();
  const seenIds = new Set<string>();
  let classes: string[] = [];
  let ids: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const note = (element: Element) => {
    const id = element.id;
    if (id && !seenIds.has(id)) {
      seenIds.add(id);
      ids.push(id);
    }
    const list = element.classList;
    for (let index = 0; index < list.length; index++) {
      const name = list[index]!;
      if (!seenClasses.has(name)) {
        seenClasses.add(name);
        classes.push(name);
      }
    }
  };
  const flush = () => {
    timer = null;
    if (classes.length === 0 && ids.length === 0) return;
    const sendClasses = classes.splice(0, MAX_BATCH);
    const sendIds = ids.splice(0, MAX_BATCH);
    ipcRenderer.invoke(PAGE_CHANNEL.classes, sendClasses, sendIds).then(
      (css: string) => {
        if (css) webFrame.insertCSS(css, { cssOrigin: 'user' });
      },
      () => {},
    );
    if (classes.length > 0 || ids.length > 0) timer = setTimeout(flush, BATCH_MS);
  };
  const schedule = () => {
    if (timer === null) timer = setTimeout(flush, BATCH_MS);
  };
  const scan = (root: Element) => {
    if (root.id || root.classList.length) note(root);
    const all = root.querySelectorAll('[id],[class]');
    for (let index = 0; index < all.length; index++) note(all[index]!);
  };

  whenDocumentExists(() => {
    scan(document.documentElement);
    schedule();
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          note(record.target as Element);
          continue;
        }
        for (let index = 0; index < record.addedNodes.length; index++) {
          const node = record.addedNodes[index]!;
          if (node.nodeType === 1) scan(node as Element);
        }
      }
      if (classes.length > 0 || ids.length > 0) schedule();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  });
}

let lastGesture = -1000;
const gesture = (event: Event) => {
  if (!event.isTrusted) return;
  const now = performance.now();
  if (now - lastGesture < 250) return;
  lastGesture = now;
  ipcRenderer.send(PAGE_CHANNEL.gesture);
};
window.addEventListener('pointerdown', gesture, { capture: true, passive: true });
window.addEventListener('keydown', gesture, { capture: true, passive: true });

const MENU_CSS = `
.box {
  box-sizing: border-box;
  width: 100%;
  padding: 5px;
  border: 1px solid #d3d8e1;
  border-radius: 10px;
  background: #ffffff;
  color: #07090d;
  box-shadow: 0 1px 2px rgb(16 19 26 / 0.08), 0 14px 40px rgb(16 19 26 / 0.2);
  font: 13px/1.3 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  text-align: left;
  user-select: none;
  cursor: default;
  -webkit-font-smoothing: antialiased;
  animation: enter 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.head {
  padding: 6px 9px 6px;
  color: #454c59;
  font-size: 11.5px;
  font-weight: 600;
}
.list {
  display: grid;
  gap: 2px;
  max-height: 232px;
  overflow-y: auto;
  scrollbar-width: thin;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 7px 9px;
  border-radius: 7px;
}
.row:hover,
.row.on {
  background: rgb(7 9 13 / 0.07);
}
.row:active {
  background: rgb(7 9 13 / 0.13);
}
.icon {
  flex: none;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  margin: 0 2px;
  color: #8a5a00;
}
.icon svg {
  width: 16px;
  height: 16px;
}
.text {
  min-width: 0;
  display: grid;
  gap: 1px;
}
.name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.name.none {
  color: #454c59;
  font-weight: 400;
}
.rule {
  height: 1px;
  margin: 4px 6px;
  background: #e3e7ee;
}
.foot {
  padding-left: 39px;
}
.dots {
  color: #454c59;
  font-size: 10px;
  letter-spacing: 0.14em;
}
.sub {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: #454c59;
  font-size: 11.5px;
}
@keyframes enter {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}
@media (prefers-color-scheme: dark) {
  .box {
    border-color: #2f3542;
    background: #14171d;
    color: #f7f8fa;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.5), 0 18px 48px rgb(0 0 0 / 0.66);
  }
  .head,
  .dots,
  .sub,
  .name.none {
    color: #a9b1be;
  }
  .rule {
    background: #2a303c;
  }
  .row:hover,
  .row.on {
    background: rgb(255 255 255 / 0.07);
  }
  .row:active {
    background: rgb(255 255 255 / 0.13);
  }
  .icon {
    color: #f2b545;
  }
}
@media (prefers-reduced-motion: reduce) {
  .box {
    animation: none;
  }
}
`;

let menuSheet: CSSStyleSheet | undefined;
let menuColors: import('../shared/look').Colors | null = null;
function refreshMenuSheet(): void {
  const c = menuColors;
  menuSheet?.replaceSync(MENU_CSS + (c ? `
    .box {
      background: ${c.popup};
      border-color: ${c.popupEdge};
    }
    .icon { color: ${c.focus}; }
    .rule { background: ${c.popupEdge}; }
    .row:hover, .row.on { background: ${c.accent}24; }
    .row:active { background: ${c.accent}38; }
  ` : ''));
}
function getMenuSheet(): CSSStyleSheet {
  if (!menuSheet) {
    menuSheet = new CSSStyleSheet();
    refreshMenuSheet();
  }
  return menuSheet;
}

function startPasswords(): void {
  interface Found {
    username: string;
    password: string;
    field: HTMLInputElement;
  }
  let lastSent = '';
  let pending: Found | null = null;
  let filledField: HTMLInputElement | null = null;
  const filled = () => !!filledField && filledField.isConnected;
  let asking = false;
  let tries = 0;
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const inputsIn = (root: ParentNode) => Array.from(root.querySelectorAll('input')).filter((input) => !input.disabled && visible(input));
  const userBefore = (inputs: HTMLInputElement[], password: HTMLInputElement) => {
    const named = inputs.find((input) => input.autocomplete === 'username');
    if (named) return named;
    const before = inputs.slice(0, inputs.indexOf(password)).reverse().find((input) => /^(text|email|tel)$/.test(input.type));
    if (before) return before;
    return Array.from(document.querySelectorAll('input')).find(
      (input) => input !== password && !!input.value && /^(text|email|tel|hidden)$/.test(input.type) && (input.autocomplete === 'username' || /user|e-?mail|login|identifier/i.test(`${input.name} ${input.id}`)),
    );
  };
  const read = (root: ParentNode): Found | null => {
    const inputs = inputsIn(root);
    const passwords = inputs.filter((input) => input.type === 'password' && input.value);
    const first = passwords[0];
    if (!first) return null;
    const last = passwords[passwords.length - 1]!;
    const confirm = passwords.length > 1 && last.value === passwords[passwords.length - 2]!.value;
    return { username: (userBefore(inputs, first)?.value ?? '').trim(), password: confirm ? last.value : first.value, field: first };
  };
  const send = (found: Found) => {
    pending = null;
    const key = `${found.username}\u0000${found.password}`;
    if (key === lastSent) return;
    lastSent = key;
    ipcRenderer.send(PAGE_CHANNEL.credentials, found.username, found.password);
  };
  const capture = (root: ParentNode) => {
    const found = read(root);
    if (found) send(found);
  };
  const flush = () => {
    if (pending) send(pending);
  };
  const set = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const tryFill = () => {
    if (filled() || asking || tries >= 30) return;
    const target = inputsIn(document).find((input) => input.type === 'password' && !input.value);
    if (!target) return;
    tries++;
    asking = true;
    ipcRenderer.invoke(PAGE_CHANNEL.fill).then(
      (login: { username: string; password: string } | null) => {
        asking = false;
        if (!login || filled()) return;
        const inputs = inputsIn(document);
        const field = inputs.find((input) => input.type === 'password' && !input.value);
        if (!field) return;
        filledField = field;
        lastSent = `${login.username}\u0000${login.password}`;
        const user = userBefore(inputs, field);
        if (user && !user.value && login.username) set(user, login.username);
        set(field, login.password);
      },
      () => {
        asking = false;
      },
    );
  };
  interface Login {
    id: string;
    username: string;
  }
  interface Menu {
    host: HTMLElement;
    list: HTMLElement;
    field: HTMLInputElement;
    password: HTMLInputElement;
    logins: Login[];
    shown: Login[];
    rows: HTMLElement[];
    active: number;
  }
  let menu: Menu | null = null;
  let asked = 0;
  let skip: HTMLInputElement | null = null;
  let placing = false;
  const passwordFor = (input: HTMLInputElement): HTMLInputElement | null => {
    if (input.type === 'password') return input;
    if (!/^(text|email|tel)$/.test(input.type)) return null;
    const inputs = inputsIn(input.form ?? document);
    const password = inputs.find((item) => item.type === 'password');
    return password && userBefore(inputs, password) === input ? password : null;
  };
  const closeMenu = () => {
    asked++;
    if (!menu) return;
    menu.host.remove();
    menu = null;
  };
  const pin = (host: HTMLElement, name: string, value: string) => host.style.setProperty(name, value, 'important');
  const place = () => {
    if (!menu) return;
    const { field, host } = menu;
    if (!field.isConnected || !visible(field)) {
      closeMenu();
      return;
    }
    const rect = field.getBoundingClientRect();
    const width = Math.max(Math.min(Math.max(rect.width, 248), 380, window.innerWidth - 16), 120);
    pin(host, 'width', `${width}px`);
    const height = host.offsetHeight;
    const below = rect.bottom + 6;
    const above = rect.top - 6 - height;
    pin(host, 'left', `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`);
    pin(host, 'top', `${below + height > window.innerHeight - 8 && above >= 8 ? above : below}px`);
  };
  const schedule = () => {
    if (!menu || placing) return;
    placing = true;
    requestAnimationFrame(() => {
      placing = false;
      place();
    });
  };
  const mark = (index: number) => {
    if (!menu) return;
    menu.active = index;
    menu.rows.forEach((row, at) => row.classList.toggle('on', at === index));
    menu.rows[index]?.scrollIntoView({ block: 'nearest' });
  };
  const choose = (login: Login) => {
    const password = menu?.password;
    closeMenu();
    if (!password) return;
    ipcRenderer.invoke(PAGE_CHANNEL.login, login.id).then(
      (found: { username: string; password: string } | null) => {
        if (!found || !password.isConnected) return;
        const user = userBefore(inputsIn(password.form ?? document), password);
        filledField = password;
        pending = null;
        lastSent = `${found.username}\u0000${found.password}`;
        if (user && user !== password && user.type !== 'hidden' && found.username && user.value !== found.username) set(user, found.username);
        set(password, found.password);
        skip = password;
        password.focus();
        skip = null;
      },
      () => {},
    );
  };
  const part = (tag: string, name: string, text = '') => {
    const element = document.createElement(tag);
    element.className = name;
    if (text) element.textContent = text;
    return element;
  };
  const keyIcon = () => {
    const space = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(space, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const ring = document.createElementNS(space, 'circle');
    ring.setAttribute('cx', '5.25');
    ring.setAttribute('cy', '10.75');
    ring.setAttribute('r', '3');
    const shaft = document.createElementNS(space, 'path');
    shaft.setAttribute('d', 'm7.4 8.6 6.1-6.1M11.25 4.75l1.75 1.75M9.5 6.5l1.25 1.25');
    svg.append(ring, shaft);
    return svg;
  };
  const fillRows = () => {
    if (!menu) return;
    const typed = menu.field === menu.password ? '' : menu.field.value.trim().toLowerCase();
    const exact = menu.logins.some((login) => login.username.toLowerCase() === typed);
    menu.shown = typed && !exact ? menu.logins.filter((login) => login.username.toLowerCase().startsWith(typed)) : menu.logins;
    if (menu.shown.length === 0) {
      closeMenu();
      return;
    }
    menu.rows = menu.shown.map((login) => {
      const row = part('div', 'row');
      const badge = part('span', 'icon');
      badge.append(keyIcon());
      const text = part('span', 'text');
      text.append(part('span', login.username ? 'name' : 'name none', login.username || S.passwordNoUser), part('span', 'dots', S.passwordDots));
      row.append(badge, text);
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', (event) => {
        if (event.isTrusted) choose(login);
      });
      return row;
    });
    menu.active = -1;
    menu.list.replaceChildren(...menu.rows);
    place();
  };
  const openMenu = (field: HTMLInputElement, password: HTMLInputElement, logins: Login[]) => {
    closeMenu();
    const host = document.createElement('div');
    pin(host, 'all', 'initial');
    pin(host, 'position', 'fixed');
    pin(host, 'inset', 'auto');
    pin(host, 'z-index', '2147483647');
    pin(host, 'display', 'block');
    pin(host, 'margin', '0');
    pin(host, 'padding', '0');
    pin(host, 'border', '0');
    pin(host, 'background', 'transparent');
    pin(host, 'overflow', 'visible');
    pin(host, 'left', '0');
    pin(host, 'top', '0');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.adoptedStyleSheets = [getMenuSheet()];
    const box = part('div', 'box');
    const list = part('div', 'list');
    box.append(part('div', 'head', S.passwordSuggest), list);
    shadow.append(box);
    host.setAttribute('popover', 'manual');
    document.documentElement.append(host);
    try {
      host.showPopover();
    } catch {}
    menu = { host, list, field, password, logins, shown: [], rows: [], active: -1 };
    fillRows();
  };
  const maybeOpen = (target: EventTarget | null) => {
    const field = target as HTMLInputElement | null;
    if (!field || field === skip || field.tagName !== 'INPUT' || field.disabled || field.readOnly) return;
    if (menu?.field === field) return;
    const password = passwordFor(field);
    if (!password) return;
    const token = ++asked;
    ipcRenderer.invoke(PAGE_CHANNEL.logins).then(
      ({ logins, emptyOnly }: { logins: Login[]; emptyOnly: boolean }) => {
        if (token !== asked || document.activeElement !== field || logins.length === 0) return;
        if (password.value && (emptyOnly || logins.length < 2)) return;
        openMenu(field, password, logins);
      },
      () => {},
    );
  };
  document.addEventListener('focusin', (event) => maybeOpen(event.target), true);
  document.addEventListener('click', (event) => {
    if (event.isTrusted) maybeOpen(event.target);
  }, true);
  document.addEventListener('focusout', (event) => {
    if (menu && event.target === menu.field) closeMenu();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (!menu || !event.isTrusted || event.target !== menu.field) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopImmediatePropagation();
      const count = menu.rows.length;
      mark(menu.active < 0 ? (event.key === 'ArrowDown' ? 0 : count - 1) : (menu.active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (event.key === 'Enter' && menu.active >= 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const login = menu.shown[menu.active];
      if (login) choose(login);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeMenu();
    } else if (event.key === 'Tab') {
      closeMenu();
    }
  }, true);
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  window.addEventListener('resize', schedule);
  document.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement | null;
    if (menu && event.isTrusted && target === menu.field) {
      if (target === menu.password) closeMenu();
      else fillRows();
    }
    if (target?.tagName !== 'INPUT' || target.type !== 'password') return;
    pending = read(target.form ?? document);
  }, true);
  document.addEventListener('submit', (event) => capture(event.target as HTMLFormElement), true);
  document.addEventListener('keydown', (event) => {
    const target = event.target as HTMLInputElement | null;
    if (event.isTrusted && event.key === 'Enter' && target?.tagName === 'INPUT') capture(target.form ?? document);
  }, true);
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const button = (event.target as Element | null)?.closest?.('button, input[type=submit], input[type=button], [role=button]') as HTMLButtonElement | null;
    if (button) capture(button.form ?? document);
  }, true);
  window.addEventListener('pagehide', flush);
  whenDocumentExists(() => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryFill, { once: true });
    else tryFill();
    let timer: ReturnType<typeof setTimeout> | null = null;
    new MutationObserver(() => {
      if (timer !== null || (filled() && !pending)) return;
      timer = setTimeout(() => {
        timer = null;
        tryFill();
        if (pending && (!pending.field.isConnected || !visible(pending.field))) flush();
      }, 400);
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
  });
}

function startBackground(): void {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let last = '';
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = (color: string) => color === 'transparent' || /,\s*0\)$/.test(color) || /\/\s*0\)$/.test(color);
  const sample = () => {
    timer = null;
    const root = document.documentElement;
    if (!root) return;
    const rootStyle = getComputedStyle(root);
    let color = rootStyle.backgroundColor;
    if (clear(color) && document.body) color = getComputedStyle(document.body).backgroundColor;
    if (clear(color)) {
      const scheme = rootStyle.colorScheme;
      color = /dark/.test(scheme) && (!/light/.test(scheme) || dark.matches) ? '#121212' : '#ffffff';
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [red = 255, green = 255, blue = 255] = context.getImageData(0, 0, 1, 1).data;
    const key = `${red},${green},${blue}`;
    if (key === last) return;
    last = key;
    ipcRenderer.send(PAGE_CHANNEL.background, red, green, blue);
  };
  const soon = () => {
    if (timer === null) timer = setTimeout(sample, 120);
  };
  const watch = (element: Element) => new MutationObserver(soon).observe(element, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode', 'data-bs-theme', 'data-mode'] });
  document.addEventListener('DOMContentLoaded', () => {
    sample();
    watch(document.documentElement);
    if (document.body) watch(document.body);
  }, { once: true });
  window.addEventListener('load', soon, { once: true });
  window.addEventListener('pageshow', () => {
    last = '';
    soon();
  });
  dark.addEventListener('change', soon);
}

function exposeSettings(): void {
  const api: SettingsApi = {
    get: () => ipcRenderer.invoke(PAGE_CHANNEL.settingsGet),
    set: (key, value) => ipcRenderer.invoke(PAGE_CHANNEL.settingsSet, key, value),
    act: (name, arg) => ipcRenderer.invoke(PAGE_CHANNEL.settingsAct, name, arg),
    query: (name, arg) => ipcRenderer.invoke(PAGE_CHANNEL.settingsQuery, name, arg),
    onChange: (listener) => {
      ipcRenderer.on(PAGE_CHANNEL.settingsChanged, (_event, state: SettingsState) => listener(state));
    },
  };
  contextBridge.exposeInMainWorld('aurumSettings', api);
}

function exposeStart(): void {
  contextBridge.exposeInMainWorld('aurumStart', {
    suggest: (text: unknown) => ipcRenderer.invoke(PAGE_CHANNEL.startSuggest, String(text).slice(0, 512)),
    hide: (url: unknown) => ipcRenderer.invoke(PAGE_CHANNEL.startHide, String(url).slice(0, 2048)),
    lookSet: (patch: unknown) => ipcRenderer.invoke(PAGE_CHANNEL.lookSet, patch),
    lookReset: () => ipcRenderer.invoke(PAGE_CHANNEL.lookReset),
    lookPick: (slot: unknown) => ipcRenderer.invoke(PAGE_CHANNEL.lookFile, slot, ''),
    lookDrop: (slot: unknown, file: File) => {
      const source = webUtils.getPathForFile(file);
      return source ? ipcRenderer.invoke(PAGE_CHANNEL.lookFile, slot, source) : Promise.resolve(null);
    },
    onLook: (listener: (look: unknown) => void) => {
      ipcRenderer.on(PAGE_CHANNEL.lookChanged, (_event, look: unknown) => listener(look));
    },
  });
}

const extensionPage = location.protocol === 'chrome-extension:';
const SCROLLBAR_CSS = `
::-webkit-scrollbar {
  width: 10px;
  height: 10px;
  background: transparent;
}
::-webkit-scrollbar-button {
  display: none;
}
::-webkit-scrollbar-track,
::-webkit-scrollbar-corner {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  border: 3px solid transparent;
  border-radius: 5px;
  background: rgb(128 128 128 / 0.55);
  background-clip: padding-box;
}
::-webkit-scrollbar-thumb:hover,
::-webkit-scrollbar-thumb:active {
  border-width: 2px;
  background-color: rgb(128 128 128 / 0.8);
}
`;

if (!extensionPage) webFrame.insertCSS(SCROLLBAR_CSS, { cssOrigin: 'user' });

if (process.isMainFrame && !extensionPage) {
  startPasswords();
  startAutofill(getMenuSheet);
  ipcRenderer.on(PAGE_CHANNEL.menuTheme, (_event, colors) => {
    menuColors = colors;
    refreshMenuSheet();
    if (location.href.startsWith('app://aurum/pages/') && !/\/(start|settings)\.html$/.test(location.pathname)) {
      const c = menuColors;
      const style = document.documentElement.style;
      style.setProperty('--page', c?.page ?? '');
      style.setProperty('--focus', c?.focus ?? '');
      style.setProperty('--reader-link', c?.focus ?? '');
      style.setProperty('--button', c?.accent ?? '');
      style.setProperty('--button-text', c?.ink ?? '');
      style.setProperty('--hover', c ? c.accent + '1c' : '');
    }
  });
  startBackground();
  if (location.href.startsWith('app://aurum/pages/settings.html')) exposeSettings();
  if (location.href.startsWith('app://aurum/pages/start.html')) exposeStart();
}

const PASSKEY_SCRIPT = "(()=>{try{const P=window.PublicKeyCredential;if(!P)return;const wrap=(o,k,apply)=>{const d=Object.getOwnPropertyDescriptor(o,k);if(d&&typeof d.value==='function')Object.defineProperty(o,k,{...d,value:new Proxy(d.value,{apply})})};wrap(P,'isConditionalMediationAvailable',()=>Promise.resolve(false));wrap(P,'getClientCapabilities',(f,self,args)=>Reflect.apply(f,self,args).then((c)=>Object.assign({},c,{conditionalGet:false,conditionalCreate:false})));const C=window.CredentialsContainer&&window.CredentialsContainer.prototype;if(!C)return;wrap(C,'get',(f,self,args)=>{const options=args[0];if(options&&options.mediation==='conditional'&&options.publicKey){const signal=options.signal;return new Promise((resolve,reject)=>{if(!signal)return;const stop=()=>reject(signal.reason);if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true})})}return Reflect.apply(f,self,args)})}catch(e){}})();";
if (!extensionPage) webFrame.executeJavaScript(PASSKEY_SCRIPT).catch(() => {});

watchCalm();
if (!extensionPage) reportBusy();

const payload = extensionPage ? null : (ipcRenderer.sendSync(PAGE_CHANNEL.cosmetic) as PagePayload | null);
if (payload) {
  if (payload.script) webFrame.executeJavaScript(payload.script).catch(() => {});
  if (payload.css) webFrame.insertCSS(payload.css, { cssOrigin: 'user' });
  if (payload.generic) startGeneric();
  if (payload.procedural.length > 0) startProcedural(payload.procedural);
}
