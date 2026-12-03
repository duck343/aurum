import { ipcRenderer } from 'electron';
import { PAGE_CHANNEL } from '../shared/page';
import { S } from '../ui/strings';

type Field = HTMLInputElement | HTMLSelectElement;
type Group = 'address' | 'card';
type Only = 'email' | 'phone' | null;

interface Ask {
  group: Group;
  only: Only;
  login: boolean;
}
type Kind = 'name' | 'given-name' | 'family-name' | 'organization' | 'street' | 'line2' | 'postal' | 'city' | 'country' | 'email' | 'tel' | 'cc-name' | 'cc-number' | 'cc-exp' | 'cc-exp-month' | 'cc-exp-year' | 'cc-csc';

interface Suggestion {
  id: string;
  title: string;
  detail: string;
}

interface Address {
  name: string;
  company: string;
  street: string;
  postal: string;
  city: string;
  country: string;
  email: string;
  phone: string;
}

interface Card {
  holder: string;
  number: string;
  month: number;
  year: number;
}

const TOKENS: Record<string, Kind> = {
  name: 'name',
  'given-name': 'given-name',
  'family-name': 'family-name',
  organization: 'organization',
  'street-address': 'street',
  'address-line1': 'street',
  'address-line2': 'line2',
  'postal-code': 'postal',
  'address-level2': 'city',
  country: 'country',
  'country-name': 'country',
  email: 'email',
  tel: 'tel',
  'tel-national': 'tel',
  'cc-name': 'cc-name',
  'cc-number': 'cc-number',
  'cc-exp': 'cc-exp',
  'cc-exp-month': 'cc-exp-month',
  'cc-exp-year': 'cc-exp-year',
  'cc-csc': 'cc-csc',
};
const NOT_OURS = new Set(['username', 'new-password', 'current-password', 'one-time-code', 'nickname', 'bday', 'url', 'additional-name']);
const SKIP = /user.?name|login|benutzer|search|such|coupon|gutschein|captcha|passwor/;
const RULES: Array<[Kind, RegExp]> = [
  ['cc-csc', /cvc|cvv|csc|security.?code|sicherheitscode|pr(ü|ue)fziffer|kartenpr/],
  ['cc-number', /card.?(number|no\b|num)|cc.?(number|num|no\b)|kartennummer|kreditkartennr/],
  ['cc-name', /card.?holder|name.?on.?card|cc.?name|karteninhaber/],
  ['cc-exp-month', /exp\w*[-_. ]?(month|monat)|c(c|ard)[-_ ]?(exp[-_ ]?)?month|ablaufmonat/],
  ['cc-exp-year', /exp\w*[-_. ]?(year|jahr)|c(c|ard)[-_ ]?(exp[-_ ]?)?year|ablaufjahr/],
  ['cc-exp', /expir|exp.?date|valid.?(thru|until)|ablaufdatum|g(ü|ue)ltig bis|mm\s*\/\s*(yy|jj)/],
  ['email', /e-?mail/],
  ['tel', /phone|telefon|mobil|handy|\btel\b/],
  ['postal', /zip|postal|post.?code|\bplz\b|postleitzahl/],
  ['city', /city|town|\bort\b|stadt|locality|wohnort/],
  ['country', /country|\bland\b/],
  ['line2', /address.?(line)?.?2|adress.?zusatz|apartment|suite/],
  ['street', /street|address|stra(ß|ss)e|adresse|hausnummer/],
  ['organization', /company|organi[sz]ation|firma|unternehmen/],
  ['given-name', /first.?name|given.?name|vorname|\bfname\b/],
  ['family-name', /last.?name|family.?name|surname|nachname|\blname\b/],
  ['name', /full.?name|your.?name|\bname\b/],
];
const CARD_KINDS = new Set<Kind>(['cc-name', 'cc-number', 'cc-exp', 'cc-exp-month', 'cc-exp-year', 'cc-csc']);
const COUNTRIES = [
  ['österreich', 'oesterreich', 'austria', 'at', 'aut'],
  ['deutschland', 'germany', 'de', 'deu'],
  ['schweiz', 'switzerland', 'suisse', 'ch', 'che'],
  ['italien', 'italy', 'italia', 'it', 'ita'],
  ['frankreich', 'france', 'fr', 'fra'],
  ['vereinigtes königreich', 'united kingdom', 'great britain', 'uk', 'gb', 'gbr'],
  ['vereinigte staaten', 'united states', 'united states of america', 'usa', 'us'],
];
const ICONS: Record<Group, string> = {
  address: 'M8 14.25c3-3 4.5-5.4 4.5-7.5a4.5 4.5 0 0 0-9 0c0 2.1 1.5 4.5 4.5 7.5zM8 8.4a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z',
  card: 'M2.75 3.5h10.5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM1.75 6.5h12.5M4.25 10h2.5',
};

export function startAutofill(css: string): void {
  interface Menu {
    host: HTMLElement;
    field: HTMLInputElement;
    group: Group;
    items: Suggestion[];
    rows: HTMLElement[];
    active: number;
  }
  let menu: Menu | null = null;
  let sheet: CSSStyleSheet | null = null;
  let asked = 0;
  let skip: Field | null = null;
  let placing = false;

  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const describe = (field: Field) => `${field.name} ${field.id} ${field.getAttribute('placeholder') ?? ''} ${field.getAttribute('aria-label') ?? ''} ${field.labels?.[0]?.textContent ?? ''}`.toLowerCase();
  const kindOf = (field: Field): Kind | null => {
    if (field.tagName === 'INPUT' && !/^(text|email|tel|number|)$/.test((field as HTMLInputElement).type)) return null;
    const tokens = (field.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    for (const token of tokens.reverse()) {
      if (NOT_OURS.has(token)) return null;
      const hit = TOKENS[token];
      if (hit) return hit;
    }
    const text = describe(field);
    if (SKIP.test(text)) return null;
    for (const [kind, rule] of RULES) if (rule.test(text)) return kind;
    if (field.tagName === 'INPUT' && (field as HTMLInputElement).type === 'email') return 'email';
    return null;
  };
  const scopeOf = (field: Field): ParentNode => field.form ?? document;
  const fieldsIn = (scope: ParentNode) =>
    Array.from(scope.querySelectorAll<Field>('input, select'))
      .slice(0, 300)
      .filter((field) => !field.disabled && visible(field))
      .map((field) => ({ field, kind: kindOf(field) }))
      .filter((entry): entry is { field: Field; kind: Kind } => entry.kind !== null);
  const strong = (field: Field, kind: Kind): boolean => {
    const tokens = (field.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
    if (tokens.some((token) => TOKENS[token] === kind)) return true;
    if (field.tagName !== 'INPUT') return false;
    if (kind === 'email') return true;
    return kind === 'tel' && (field as HTMLInputElement).type === 'tel' && /phone|telefon|mobil|handy|\btel\b/.test(describe(field));
  };
  const groupFor = (field: HTMLInputElement): Ask | null => {
    const kind = kindOf(field);
    if (!kind || kind === 'cc-csc') return null;
    const scope = scopeOf(field);
    const found = fieldsIn(scope);
    if (CARD_KINDS.has(kind)) return found.some((entry) => entry.kind === 'cc-number') ? { group: 'card', only: null, login: false } : null;
    const kinds = new Set(found.filter((entry) => !CARD_KINDS.has(entry.kind)).map((entry) => entry.kind));
    const login = !!scope.querySelector('input[type=password]');
    if (kinds.size >= 3 && !(kind === 'email' && login)) return { group: 'address', only: null, login: false };
    if (!strong(field, kind)) return null;
    return { group: 'address', only: kind === 'email' ? 'email' : kind === 'tel' ? 'phone' : null, login };
  };

  const setInput = (input: HTMLInputElement, value: string) => {
    if (!value) return;
    const limit = input.maxLength > 0 ? input.maxLength : value.length;
    input.value = value.slice(0, limit);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const setSelect = (select: HTMLSelectElement, wanted: string[]) => {
    const norm = (text: string) => text.trim().toLowerCase();
    const targets = wanted.map(norm).filter(Boolean);
    const option = Array.from(select.options).find((item) => targets.includes(norm(item.value)) || targets.includes(norm(item.textContent ?? '')));
    if (!option) return;
    select.value = option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const put = (field: Field, value: string, options: string[] = [value]) => {
    if (field.tagName === 'SELECT') setSelect(field as HTMLSelectElement, options);
    else setInput(field as HTMLInputElement, value);
  };
  const countryNames = (country: string) => {
    const lower = country.trim().toLowerCase();
    return COUNTRIES.find((names) => names.includes(lower)) ?? [lower];
  };
  const fillAddress = (trigger: Field, address: Address) => {
    const parts = address.name.trim().split(/\s+/).filter(Boolean);
    const family = parts.length > 1 ? parts[parts.length - 1]! : '';
    const given = parts.length > 1 ? parts.slice(0, -1).join(' ') : address.name.trim();
    const values: Partial<Record<Kind, string>> = { name: address.name, 'given-name': given, 'family-name': family, organization: address.company, street: address.street, postal: address.postal, city: address.city, country: address.country, email: address.email, tel: address.phone };
    for (const { field, kind } of fieldsIn(scopeOf(trigger))) {
      const value = values[kind];
      if (!value || (field !== trigger && field.tagName === 'INPUT' && field.value)) continue;
      put(field, value, kind === 'country' ? countryNames(value) : [value]);
    }
  };
  const fillCard = (trigger: Field, card: Card) => {
    const month = String(card.month).padStart(2, '0');
    const year = String(card.year);
    for (const { field, kind } of fieldsIn(scopeOf(trigger))) {
      if (kind === 'cc-number') put(field, card.number);
      else if (kind === 'cc-name') put(field, card.holder);
      else if (kind === 'cc-exp-month') put(field, month, [month, String(card.month)]);
      else if (kind === 'cc-exp-year') put(field, field.tagName === 'INPUT' && (field as HTMLInputElement).maxLength === 2 ? year.slice(2) : year, [year, year.slice(2)]);
      else if (kind === 'cc-exp') {
        const long = field.tagName === 'INPUT' && (/(yyyy|jjjj)/i.test(field.getAttribute('placeholder') ?? '') || (field as HTMLInputElement).maxLength >= 7);
        put(field, `${month}/${long ? year : year.slice(2)}`);
      }
    }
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
  const manage = () => {
    closeMenu();
    ipcRenderer.send(PAGE_CHANNEL.autofillManage);
  };
  const choose = (item: Suggestion) => {
    const current = menu;
    closeMenu();
    if (!current) return;
    const { field, group } = current;
    ipcRenderer.invoke(PAGE_CHANNEL.autofillGet, group, item.id).then(
      (found: Address | Card | null) => {
        if (!found || !field.isConnected) return;
        if (group === 'card') fillCard(field, found as Card);
        else fillAddress(field, found as Address);
        skip = field;
        field.focus();
        setTimeout(() => {
          if (skip === field) skip = null;
        }, 300);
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
  const symbol = (group: Group) => {
    const space = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(space, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(space, 'path');
    path.setAttribute('d', ICONS[group]);
    svg.append(path);
    return svg;
  };
  const openMenu = (field: HTMLInputElement, group: Group, only: Only, items: Suggestion[]) => {
    closeMenu();
    if (!sheet) {
      sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
    }
    const host = document.createElement('div');
    for (const [name, value] of [['all', 'initial'], ['position', 'fixed'], ['inset', 'auto'], ['z-index', '2147483647'], ['display', 'block'], ['margin', '0'], ['padding', '0'], ['border', '0'], ['background', 'transparent'], ['overflow', 'visible'], ['left', '0'], ['top', '0']] as const) pin(host, name, value);
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.adoptedStyleSheets = [sheet];
    const box = part('div', 'box');
    const list = part('div', 'list');
    const rows = items.map((item) => {
      const row = part('div', 'row');
      const badge = part('span', 'icon');
      badge.append(symbol(group));
      const text = part('span', 'text');
      text.append(part('span', 'name', item.title), part('span', 'sub', item.detail));
      row.append(badge, text);
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', (event) => {
        if (event.isTrusted) choose(item);
      });
      return row;
    });
    list.append(...rows);
    const foot = part('div', 'row foot');
    foot.append(part('span', 'name none', group === 'card' ? S.autofillManageCards : S.autofillManageAddresses));
    foot.addEventListener('mousedown', (event) => event.preventDefault());
    foot.addEventListener('click', (event) => {
      if (event.isTrusted) manage();
    });
    rows.push(foot);
    box.append(part('div', 'head', group === 'card' ? S.autofillCardHead : only === 'email' ? S.autofillEmailHead : only === 'phone' ? S.autofillPhoneHead : S.autofillAddressHead), list, part('div', 'rule'), foot);
    shadow.append(box);
    host.setAttribute('popover', 'manual');
    document.documentElement.append(host);
    try {
      host.showPopover();
    } catch {}
    menu = { host, field, group, items, rows, active: -1 };
    place();
  };
  const maybeOpen = (target: EventTarget | null) => {
    const field = target as HTMLInputElement | null;
    if (!field || field === skip || field.tagName !== 'INPUT' || field.disabled || field.readOnly || field.value) return;
    if (menu?.field === field) return;
    const ask = groupFor(field);
    if (!ask) return;
    const token = ++asked;
    ipcRenderer.invoke(PAGE_CHANNEL.autofillList, ask.group, { only: ask.only, login: ask.login }).then(
      (items: Suggestion[]) => {
        if (token !== asked || document.activeElement !== field || field.value || !Array.isArray(items) || items.length === 0) return;
        openMenu(field, ask.group, ask.only, items);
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
  document.addEventListener('input', (event) => {
    if (menu && event.isTrusted && event.target === menu.field) closeMenu();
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
      const item = menu.items[menu.active];
      if (item) choose(item);
      else manage();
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
}
