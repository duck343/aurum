import { applyVars, themeColors } from '../shared/look';
import { fitIcon } from './icon-tone';
import { themedLogo } from './logo-tone';
import type { NoticeAction } from '../shared/types';
import type { AurumApi, DownloadAction, ExtensionActionState, ExtensionItem, MenuCommand, DownloadState, FindResult, ListEntry, MediaTab, PanelKind, PasswordEntry, ShellState, SuggestionItem, Switcher, TabGroup, TabSummary } from '../shared/types';
import type { ShieldKey } from '../shared/types';
import { siteOf } from '../shared/site';
import { calculate } from '../shared/calc';
import { ENGINES, QUICK_ENGINES, findEngine, keywordSearch, setCustomEngines } from '../shared/engines';
import { LANG, LOCALE, S, keyName, setKeyOverrides } from './strings';

declare global {
  interface Window {
    aurum: AurumApi;
  }
}

const ICONS = {
  warn: '<path d="M8 2.4 14 13H2z"/><path d="M8 6.6v3.1M8 11.4v.1"/>',
  user: '<circle cx="8" cy="5.4" r="2.65"/><path d="M2.9 13.5c.55-2.55 2.5-3.9 5.1-3.9s4.55 1.35 5.1 3.9"/>',
  sidebar: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M6.25 3v10"/>',
  menu: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/>',
  plus: '<path d="M8 3.25v9.5M3.25 8h9.5"/>',
  close: '<path d="m4.25 4.25 7.5 7.5M11.75 4.25l-7.5 7.5"/>',
  back: '<path d="M9.75 3.25 5 8l4.75 4.75"/>',
  forward: '<path d="M6.25 3.25 11 8l-4.75 4.75"/>',
  reload: '<path d="M13 8a5 5 0 1 1-1.6-3.67"/><path d="M13.25 2.5v3h-3"/>',
  lock: '<rect x="3.5" y="7.25" width="9" height="6.25" rx="1.5"/><path d="M5.5 7.25V5.5a2.5 2.5 0 0 1 5 0v1.75"/>',
  globe: '<circle cx="8" cy="8" r="6.25"/><path d="M1.75 8h12.5M8 1.75c2 2.1 2 10.4 0 12.5M8 1.75c-2 2.1-2 10.4 0 12.5"/>',
  star: '<path d="m8 2.2 1.75 3.6 3.95.55-2.87 2.77.69 3.93L8 11.18l-3.52 1.87.69-3.93L2.3 6.35l3.95-.55z"/>',
  bookmark: '<path d="M4.25 2.5h7.5v11L8 10.75 4.25 13.5z"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.75V8l2.25 1.5"/>',
  download: '<path d="M8 2.5v7.75M4.75 7.25 8 10.5l3.25-3.25M3 13.25h10"/>',
  pause: '<path d="M5.75 3.5v9M10.25 3.5v9"/>',
  play: '<path d="M5 3.25v9.5L12.5 8z"/>',
  retry: '<path d="M3 8a5 5 0 1 0 1.6-3.67"/><path d="M3 2.75v2.6h2.6"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3 3"/>',
  volume: '<path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5z"/><path d="M10.5 5.75a3.2 3.2 0 0 1 0 4.5M12.25 4a5.6 5.6 0 0 1 0 8"/>',
  volumeOff: '<path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5z"/><path d="m10.75 6.25 3 3.5M13.75 6.25l-3 3.5"/>',
  up: '<path d="M3.75 10 8 5.75 12.25 10"/>',
  down: '<path d="M3.75 6 8 10.25 12.25 6"/>',
  open: '<path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5v2.75a.75.75 0 0 1-.75.75h-7a.75.75 0 0 1-.75-.75v-7A.75.75 0 0 1 3.75 4.5H6.5"/>',
  gear: '<path d="M6.6 2h2.8l.4 1.5 1 .6 1.5-.4 1.4 2.4-1.1 1.1v1.6l1.1 1.1-1.4 2.4-1.5-.4-1 .6-.4 1.5H6.6l-.4-1.5-1-.6-1.5.4-1.4-2.4 1.1-1.1V7.2L2.3 6.1l1.4-2.4 1.5.4 1-.6z"/><circle cx="8" cy="8" r="2"/>',
  check: '<path d="m3.5 8.25 3 3 6-6.5"/>',
  key: '<circle cx="5.25" cy="10.75" r="3"/><path d="m7.4 8.6 6.1-6.1M11.25 4.75l1.75 1.75M9.5 6.5l1.25 1.25"/>',
  copy: '<rect x="5.25" y="5.25" width="8.25" height="8.25" rx="1.5"/><path d="M3 10.5v-7a1 1 0 0 1 1-1h7"/>',
  trash: '<path d="M2.75 4.5h10.5M6.25 4.5V2.75h3.5V4.5M4.25 4.5l.65 8.75h6.2l.65-8.75"/>',
  folder: '<path d="M2.25 4.5a1 1 0 0 1 1-1h3l1.5 1.75h5a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1z"/>',
  shield: '<path d="M8 1.9 13 3.75v4.1c0 3-2.1 5.2-5 6.25-2.9-1.05-5-3.25-5-6.25v-4.1z"/>',
  minus: '<path d="M3.25 8h9.5"/>',
  incognito: '<path d="M1.75 7.25h12.5"/><path d="M4.4 7.25 5.5 3.25h5l1.1 4"/><circle cx="4.9" cy="11" r="1.9"/><circle cx="11.1" cy="11" r="1.9"/><path d="M6.8 10.7c.75-.5 1.65-.5 2.4 0"/>',
  print: '<path d="M4.5 6V2.5h7V6"/><rect x="2.5" y="6" width="11" height="5" rx="1"/><path d="M4.5 9.5h7v4h-7z"/>',
  save: '<path d="M3 2.5h8l2 2v9H3z"/><path d="M5.5 2.5v3h5v-3M5.5 13.5v-4h5v4"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  book: '<path d="M2.25 3.4c2-.55 3.95-.3 5.75.9 1.8-1.2 3.75-1.45 5.75-.9v9.1c-2-.55-3.95-.3-5.75.9-1.8-1.2-3.75-1.45-5.75-.9z"/><path d="M8 4.3v9.1"/>',
  window: '<rect x="2" y="3" width="12" height="10" rx="1.75"/><path d="M2 6.25h12"/>',
  split: '<rect x="2" y="3" width="12" height="10" rx="1.75"/><path d="M8 3v10"/>',
  windowPrivate: '<rect x="2" y="3" width="12" height="10" rx="1.75"/><path d="M2 6.25h12"/><circle cx="6" cy="9.7" r="1.25"/><circle cx="10" cy="9.7" r="1.25"/><path d="M7.25 9.6h1.5"/>',
  zoom: '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3 3M5.25 7h3.5M7 5.25v3.5"/>',
  camera: '<path d="M2.5 5.5a1 1 0 0 1 1-1h1.75l1-1.5h3.5l1 1.5h1.75a1 1 0 0 1 1 1v6.25a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/><circle cx="8" cy="8.5" r="2.25"/>',
  pip: '<rect x="1.75" y="3" width="12.5" height="10" rx="1.5"/><rect x="8" y="8" width="4.5" height="3.25" rx=".6"/>',
  music: '<path d="M6 12V3.75l7-1.5v8.25"/><circle cx="4.25" cy="12" r="1.75"/><circle cx="11.25" cy="10.5" r="1.75"/>',
  layers: '<path d="M8 2.25 14 5.5 8 8.75 2 5.5z"/><path d="m2 8.5 6 3.25 6-3.25"/>',
  moon: '<path d="M13 9.6A5.5 5.5 0 0 1 6.4 3 5.5 5.5 0 1 0 13 9.6z"/>',
  link: '<path d="M6.75 9.25a2.75 2.75 0 0 0 3.9 0l2-2a2.75 2.75 0 0 0-3.9-3.9l-.75.75"/><path d="M9.25 6.75a2.75 2.75 0 0 0-3.9 0l-2 2a2.75 2.75 0 0 0 3.9 3.9l.75-.75"/>',
  sun: '<circle cx="8" cy="8" r="2.75"/><path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05"/>',
  translate: '<path d="M2 3.75h6.5M5.25 2.25v1.5M3.6 3.75c.45 2.3 2 4.1 4.15 4.9M6.9 3.75C6.45 6 4.9 7.8 2.75 8.65"/><path d="m8.75 14 2.6-6.25L13.95 14M9.6 12h3.5"/>',
  puzzle: '<path d="M2.75 5.75h2.6a1.6 1.6 0 1 1 3.15 0h2.75v2.6a1.6 1.6 0 1 1 0 3.15v2H2.75z"/>',
  pin: '<path d="M6 2.5h4l-.6 4 2.35 2.25H4.25L6.6 6.5z"/><path d="M8 8.75v4.75"/>',
  more: '<path d="M3.6 8h.01M8 8h.01M12.4 8h.01" stroke-width="2.4"/>',
  edit: '<path d="M10.6 2.9 13.1 5.4 5.6 12.9 2.75 13.25 3.1 10.4z"/><path d="m9.2 4.3 2.5 2.5"/>',
} as const;

type IconName = keyof typeof ICONS;

function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

function byId<T extends Element>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element as unknown as T;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function label(button: HTMLButtonElement, text: string, keys?: string): void {
  button.title = keys ? `${text} (${keyName(keys)})` : text;
  button.setAttribute('aria-label', text);
  if (keys) {
    button.dataset.keys = keys;
    button.dataset.keyText = text;
  } else {
    delete button.dataset.keys;
    delete button.dataset.keyText;
  }
}

function keyHint(keys: string): HTMLElement {
  const hint = make('kbd', '', keyName(keys));
  hint.dataset.keys = keys;
  return hint;
}

function refreshKeys(): void {
  for (const node of document.querySelectorAll<HTMLElement>('[data-keys]')) {
    const keys = node.dataset.keys ?? '';
    if (node.tagName === 'KBD') node.textContent = keyName(keys);
    else if (node.dataset.keyText) node.title = `${node.dataset.keyText} (${keyName(keys)})`;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

document.documentElement.lang = LANG;
const aurum = window.aurum;
const body = document.body;
const collapse = byId<HTMLButtonElement>('collapse');
const pins = byId<HTMLDivElement>('pins');
const newTab = byId<HTMLButtonElement>('new-tab');
const tabList = byId<HTMLDivElement>('tabs');
const menuToggle = byId<HTMLButtonElement>('menu-toggle');
const appMenu = byId<HTMLElement>('app-menu');
const openBookmarks = byId<HTMLButtonElement>('open-bookmarks');
const openHistory = byId<HTMLButtonElement>('open-history');
const openDownloads = byId<HTMLButtonElement>('open-downloads');
const openSettings = byId<HTMLButtonElement>('open-settings');
const back = byId<HTMLButtonElement>('back');
const forward = byId<HTMLButtonElement>('forward');
const reload = byId<HTMLButtonElement>('reload');
const form = byId<HTMLFormElement>('address-form');
const input = byId<HTMLInputElement>('address');
const hostPart = byId<HTMLSpanElement>('address-host');
const restPart = byId<HTMLSpanElement>('address-rest');
const security = byId<HTMLSpanElement>('security');
const securityIcon = byId<HTMLSpanElement>('security-icon');
const securityLabel = byId<HTMLSpanElement>('security-label');
const zoom = byId<HTMLButtonElement>('zoom');
const bookmark = byId<HTMLButtonElement>('bookmark');
const findForm = byId<HTMLFormElement>('find-form');
const findInput = byId<HTMLInputElement>('find');
const findCount = byId<HTMLSpanElement>('find-count');
const findPrev = byId<HTMLButtonElement>('find-prev');
const findNext = byId<HTMLButtonElement>('find-next');
const findClose = byId<HTMLButtonElement>('find-close');
const shields = byId<HTMLButtonElement>('shields');
const shieldsCount = byId<HTMLSpanElement>('shields-count');
const shieldsPop = byId<HTMLElement>('shields-pop');
const shieldsHost = byId<HTMLHeadingElement>('shields-host');
const shieldsSwitch = byId<HTMLButtonElement>('shields-switch');
const shieldsText = byId<HTMLSpanElement>('shields-text');
const shieldsState = byId<HTMLParagraphElement>('shields-state');
const shieldsTotal = byId<HTMLElement>('shields-total');
const shieldsSettings = byId<HTMLButtonElement>('shields-settings');
const shieldsPrefs = byId<HTMLDivElement>('shields-prefs');
const shieldsReset = byId<HTMLButtonElement>('shields-reset');
const shieldsPeek = byId<HTMLButtonElement>('shields-peek');
const shieldsBlocked = byId<HTMLUListElement>('shields-blocked');
byId<HTMLSpanElement>('shields-mark').append(icon('shield'));
byId<HTMLSpanElement>('shields-pref-title').textContent = S.shieldsPrefTitle;
shieldsReset.textContent = S.shieldsReset;
shieldsReset.title = S.shieldsResetHint;
shieldsReset.addEventListener('click', () => aurum.shieldReset());
const shieldRows = new Map<ShieldKey, HTMLButtonElement>();
const SHIELD_GROUPS: Array<[string, ShieldKey[]]> = [
  [S.shieldsGroupBlock, ['ads', 'banners', 'popups', 'scripts']],
  [S.shieldsGroupPrivacy, ['cookies', 'params', 'https', 'fingerprint']],
];
const shieldRowOf = (key: ShieldKey): HTMLButtonElement => {
  const row = make('button', 'pref');
  row.type = 'button';
  row.dataset.key = key;
  row.setAttribute('role', 'switch');
  row.title = S.shieldsHints[key] ?? '';
  const track = make('span', 'pref-track');
  track.append(make('span', 'pref-knob'));
  row.append(make('span', 'pref-text', S.shieldsPrefs[key] ?? key), track);
  row.addEventListener('click', () => aurum.setShield(key, row.getAttribute('aria-checked') !== 'true'));
  shieldRows.set(key, row);
  return row;
};
byId<HTMLDivElement>('shields-rows').replaceChildren(...SHIELD_GROUPS.map(([name, keys]) => {
  const group = make('div', 'pref-group');
  group.setAttribute('role', 'group');
  const heading = make('span', 'pref-group-name', name);
  heading.id = `pref-group-${keys[0]}`;
  group.setAttribute('aria-labelledby', heading.id);
  group.append(heading, ...keys.map(shieldRowOf));
  return group;
}));
let blockedShown = -1;
async function fillBlocked(): Promise<void> {
  const items = await aurum.shieldBlocked().catch(() => []);
  blockedShown = state?.active.blocked ?? 0;
  shieldsBlocked.replaceChildren(...items.map((item) => {
    const row = make('li', '');
    row.append(make('span', 'blocked-host', item.host), make('span', 'blocked-count', item.count.toLocaleString(LOCALE)));
    return row;
  }));
}
function showBlocked(open: boolean): void {
  shieldsBlocked.hidden = !open;
  shieldsPeek.setAttribute('aria-expanded', String(open));
  shieldsPeek.textContent = open ? S.shieldsPeekHide : S.shieldsPeek;
  if (open) void fillBlocked();
}
shieldsPeek.addEventListener('click', () => showBlocked(shieldsPeek.getAttribute('aria-expanded') !== 'true'));
showBlocked(false);
shieldsSettings.append(make('span', '', S.shieldsSettings), icon('forward'));
shieldsSettings.addEventListener('click', () => {
  const site = state?.active.shieldable ? siteOf(state.active.url) : '';
  closeShields();
  aurum.openSettings(site ? `websites/${site}` : undefined);
});
const shieldsNote = byId<HTMLParagraphElement>('shields-note');
const shieldsPopups = byId<HTMLDivElement>('shields-popups');
const shieldsPopupsText = byId<HTMLSpanElement>('shields-popups-text');
const shieldsPopupOpen = byId<HTMLButtonElement>('shields-popup-open');
const shieldsPerms = byId<HTMLDivElement>('shields-perms');
const shieldsPermList = byId<HTMLUListElement>('shields-perm-list');
const shieldsPermReset = byId<HTMLButtonElement>('shields-perm-reset');
const permPop = byId<HTMLElement>('perm-pop');
const permTitle = byId<HTMLElement>('perm-title');
const permAllow = byId<HTMLButtonElement>('perm-allow');
const permBlock = byId<HTMLButtonElement>('perm-block');
byId<HTMLElement>('perm-note').textContent = S.permNote;
permAllow.textContent = S.permAllow;
permBlock.textContent = S.permBlock;
shieldsPermReset.textContent = S.permReset;
let shownPermission = 0;
function closePermission(): void {
  if (permPop.hidden) return;
  permPop.hidden = true;
  syncOverlay();
}
function renderPermission(next: ShellState): void {
  const ask = next.permission;
  if (!ask) {
    shownPermission = 0;
    closePermission();
    return;
  }
  const site = ask.origin.replace(/^https?:\/\/(www\.)?/, '');
  permTitle.textContent = ask.kinds.length === 1 && ask.kinds[0] === 'notifications' ? S.permNotifyAsk(site) : S.permAsk(site, ask.kinds.map((kind) => S.permKinds[kind]).join(S.permAnd));
  if (ask.id === shownPermission) return;
  shownPermission = ask.id;
  const anchor = byId<HTMLElement>('address-form').getBoundingClientRect();
  permPop.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - 348))}px`;
  permPop.hidden = false;
  growFrom(permPop, anchor);
  syncOverlay();
  permAllow.focus();
}
function answerPermission(choice: 'allow' | 'block' | 'dismiss'): void {
  const ask = state?.permission;
  closePermission();
  if (ask) aurum.permissionAnswer(ask.id, choice);
}
permAllow.addEventListener('click', () => answerPermission('allow'));
permBlock.addEventListener('click', () => answerPermission('block'));
permPop.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    answerPermission('dismiss');
  }
});
shieldsPermReset.addEventListener('click', () => aurum.permissionReset());
const progress = byId<HTMLDivElement>('progress');
const remote = byId<HTMLSpanElement>('remote');
const [remoteShort = '', ...remoteMore] = S.mcpBadge.split(' ');
remote.append(make('span', 'remote-short', remoteShort), ' ', make('span', 'remote-more', remoteMore.join(' ')));
const toolbar = byId<HTMLElement>('bar');
const addressRoom = toolbar.querySelector<HTMLElement>('.address-field')!;
const FIT_LEVELS = 5;
const FIT_ROOM = 96;
function fitToolbar(): void {
  let level = 0;
  for (let step = 1; step <= FIT_LEVELS; step += 1) toolbar.classList.remove(`fit-${step}`);
  while (level < FIT_LEVELS && addressRoom.clientWidth < FIT_ROOM) {
    level += 1;
    toolbar.classList.add(`fit-${level}`);
  }
}
new ResizeObserver(fitToolbar).observe(toolbar);
new MutationObserver(fitToolbar).observe(toolbar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
const notice = byId<HTMLSpanElement>('notice');
const keyButton = byId<HTMLButtonElement>('key');
const pwPop = byId<HTMLElement>('pw-pop');
const pwTitle = byId<HTMLHeadingElement>('pw-title');
const pwSite = byId<HTMLParagraphElement>('pw-site');
const pwUser = byId<HTMLElement>('pw-user');
const pwSave = byId<HTMLButtonElement>('pw-save');
const pwLater = byId<HTMLButtonElement>('pw-later');
const pwNever = byId<HTMLButtonElement>('pw-never');
const openPasswords = byId<HTMLButtonElement>('open-passwords');
let shownOffer = 0;
const scrim = byId<HTMLDivElement>('scrim');
const suggestBox = byId<HTMLDivElement>('suggest');
const panelBox = byId<HTMLElement>('panel');
const panelTitle = byId<HTMLHeadingElement>('panel-title');
const panelClose = byId<HTMLButtonElement>('panel-close');
const panelSearch = byId<HTMLInputElement>('panel-search');
const panelList = byId<HTMLDivElement>('panel-list');
const panelEmpty = byId<HTMLParagraphElement>('panel-empty');
const panelGrip = byId<HTMLDivElement>('panel-grip');
const panelFolder = byId<HTMLButtonElement>('panel-folder');
const panelClear = byId<HTMLButtonElement>('panel-clear');
const DOCKED: ReadonlySet<PanelKind> = new Set<PanelKind>(['history', 'downloads']);
const DOCK_MIN = 280;
const DOCK_MAX = 560;
let dockWidth = Math.min(Math.max(Number(localStorage.getItem('aurum.dock')) || 360, DOCK_MIN), DOCK_MAX);
const dlButton = byId<HTMLButtonElement>('downloads-button');
const dlPop = byId<HTMLElement>('dl-pop');
const dlPopList = byId<HTMLDivElement>('dl-pop-list');
const dlPopAll = byId<HTMLButtonElement>('dl-pop-all');
const dlPopClear = byId<HTMLButtonElement>('dl-pop-clear');
const mediaButton = byId<HTMLButtonElement>('media-button');
const mediaPop = byId<HTMLElement>('media-pop');
const mediaList = byId<HTMLDivElement>('media-list');
const extButton = byId<HTMLButtonElement>('ext-button');
const extPop = byId<HTMLElement>('ext-pop');
const extList = byId<HTMLDivElement>('ext-list');
const extManage = byId<HTMLButtonElement>('ext-manage');
const extStoreButton = byId<HTMLButtonElement>('ext-store');
const extAsk = byId<HTMLElement>('ext-ask');
const extAskIcon = byId<HTMLImageElement>('ext-ask-icon');
const extAskTitle = byId<HTMLHeadingElement>('ext-ask-title');
const extAskCan = byId<HTMLParagraphElement>('ext-ask-can');
const extAskList = byId<HTMLUListElement>('ext-ask-list');
const extAskLimited = byId<HTMLParagraphElement>('ext-ask-limited');
const extAskAdd = byId<HTMLButtonElement>('ext-ask-add');
const extAskCancel = byId<HTMLButtonElement>('ext-ask-cancel');
const openExtensionsItem = byId<HTMLButtonElement>('open-extensions');
const switcherBox = byId<HTMLElement>('switcher');
const switcherList = byId<HTMLDivElement>('switcher-list');
const side = byId<HTMLElement>('side');
const splitBar = byId<HTMLDivElement>('split-bar');
const splitGrip = byId<HTMLDivElement>('split-grip');
let splitDragging = false;
let peeking = false;
let peekTimer = 0;

let state: ShellState | null = null;
let editing = false;
let overlayOn = false;
let welcomeOpen = false;
let panel: PanelKind | null = null;
let suggestions: SuggestionItem[] = [];
let selected = 0;
let typedText = '';
let suggestSeq = 0;
let panelSeq = 0;
interface TabDrop {
  beforeId: number | null;
  group: string | null;
  marker: HTMLElement;
  mark: 'is-drop' | 'is-drop-after' | 'is-drop-into';
}
interface TabDrag {
  id: number;
  x: number;
  y: number;
  pointer: number;
  root: HTMLElement;
  active: boolean;
  drop: TabDrop | null;
  ghost?: HTMLElement;
  offsetY?: number;
  offsetX?: number;
}
let tabDrag: TabDrag | null = null;
let tabsTop = false;
let dragJustEnded = false;
const DRAG_START_PX = 5;

function startTabDrag(event: PointerEvent, id: number, root: HTMLElement): void {
  if (event.button !== 0 || (event.target as Element | null)?.closest('button')) return;
  tabDrag = { id, x: event.clientX, y: event.clientY, pointer: event.pointerId, root, active: false, drop: null };
}

function planTabDrop(x: number, y: number): TabDrop | null {
  if (!state || !tabDrag) return null;
  const dragged = tabDrag.id;
  const order = state.tabs.filter((tab) => !tab.pinned && tab.id !== dragged);
  const hit = document.elementFromPoint(x, y);
  const target = hit?.closest<HTMLElement>('.tab, .group');
  if (!target || !tabList.contains(target)) {
    const visible = Array.from(tabList.querySelectorAll<HTMLElement>('.tab:not([hidden]), .group')).filter((element) => element.dataset.tab !== String(dragged));
    const last = visible[visible.length - 1];
    const end = last?.getBoundingClientRect();
    const strip = side.getBoundingClientRect();
    const past = !!end && (tabsTop ? x > end.right && x <= strip.right && y >= strip.top && y <= strip.bottom : y > end.bottom);
    if (!last || !hit || !(hit === tabList || tabList.contains(hit) || past)) return null;
    if (!tabsTop && x > tabList.getBoundingClientRect().right) return null;
    return { beforeId: null, group: null, marker: last, mark: 'is-drop-after' };
  }
  const rect = target.getBoundingClientRect();
  if (target.classList.contains('group')) {
    const id = target.dataset.group ?? '';
    const first = order.find((tab) => tab.group === id);
    if (!first) return null;
    if (tabsTop ? x < rect.left + rect.width * 0.3 : y < rect.top + rect.height * 0.3) return { beforeId: first.id, group: null, marker: target, mark: 'is-drop' };
    return { beforeId: first.id, group: id, marker: target, mark: 'is-drop-into' };
  }
  const id = Number(target.dataset.tab);
  if (id === dragged) return null;
  const index = order.findIndex((tab) => tab.id === id);
  const tab = order[index];
  if (!tab) return null;
  const after = tabsTop ? x > rect.left + rect.width / 2 : y > rect.top + rect.height / 2;
  return { beforeId: after ? order[index + 1]?.id ?? null : id, group: tab.group, marker: target, mark: after ? 'is-drop-after' : 'is-drop' };
}

function showTabDrop(drop: TabDrop | null): void {
  const previous = tabDrag?.drop;
  if (previous && (previous.marker !== drop?.marker || previous.mark !== drop?.mark)) previous.marker.classList.remove(previous.mark);
  if (drop) drop.marker.classList.add(drop.mark);
  if (tabDrag) tabDrag.drop = drop;
}

function moveTabDrag(event: PointerEvent): void {
  if (!tabDrag || event.pointerId !== tabDrag.pointer) return;
  if (!tabDrag.active) {
    if (Math.hypot(event.clientX - tabDrag.x, event.clientY - tabDrag.y) < DRAG_START_PX) return;
    tabDrag.active = true;
    tabDrag.root.classList.add('is-dragging');
    body.classList.add('is-tab-dragging');
    const rect = tabDrag.root.getBoundingClientRect();
    const ghost = tabDrag.root.cloneNode(true) as HTMLElement;
    ghost.classList.remove('is-dragging', 'is-entering');
    ghost.classList.add('tab-ghost');
    ghost.removeAttribute('data-tab');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    tabDrag.ghost = ghost;
    tabDrag.offsetY = tabDrag.y - rect.top;
    tabDrag.offsetX = tabDrag.x - rect.left;
    body.append(ghost);
    try {
      tabDrag.root.setPointerCapture(tabDrag.pointer);
    } catch {}
  }
  event.preventDefault();
  if (tabDrag.ghost && tabsTop) tabDrag.ghost.style.left = `${event.clientX - (tabDrag.offsetX ?? 0)}px`;
  else if (tabDrag.ghost) tabDrag.ghost.style.top = `${event.clientY - (tabDrag.offsetY ?? 0)}px`;
  showTabDrop(planTabDrop(event.clientX, event.clientY));
}

function endTabDrag(event: PointerEvent | null, commit: boolean): void {
  if (!tabDrag || (event && event.pointerId !== tabDrag.pointer)) return;
  const drag = tabDrag;
  if (drag.active) {
    const drop = commit && event ? planTabDrop(event.clientX, event.clientY) : null;
    showTabDrop(null);
    drag.ghost?.remove();
    drag.root.classList.remove('is-dragging');
    body.classList.remove('is-tab-dragging');
    if (drop) aurum.moveTab(drag.id, drop.beforeId, drop.group);
    dragJustEnded = true;
    setTimeout(() => {
      dragJustEnded = false;
    }, 0);
  }
  tabDrag = null;
}
let deleting = false;

const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
let themeKey = '';
let tabLogo = '';

function paintTheme(next: ShellState): void {
  const key = JSON.stringify([next.look, darkMode.matches]);
  if (key === themeKey) return;
  themeKey = key;
  void themedLogo(LOGO_SMALL, next.look).then((url) => {
    if (themeKey !== key) return;
    tabLogo = url;
    for (const image of document.querySelectorAll<HTMLImageElement>('.tab-logo')) image.src = url;
  });
  applyVars(document.documentElement.style, {
    '--chrome': (c) => c.chrome,
    '--raised': (c) => c.raised,
    '--field': (c) => c.field,
    '--field-rest': (c) => c.fieldRest,
    '--field-focus': (c) => c.fieldFocus,
    '--field-edge': (c) => c.fieldEdge,
    '--popup': (c) => c.popup,
    '--hover': (c) => c.accent + '1c',
    '--press': (c) => c.accent + '32',
    '--focus-fill': (c) => c.accent + '38',
    '--popup-edge': (c) => c.popupEdge,
    '--focus': (c) => c.focus,
    '--focus-ring': (c) => `${c.focus}38`,
    '--progress': (c) => c.accent,
    '--accent-ink': (c) => c.ink,
  }, themeColors(next.look, darkMode.matches));
}

darkMode.addEventListener('change', () => {
  if (state) paintTheme(state);
});

collapse.append(icon('sidebar'));
newTab.append(icon('plus'), make('span', '', S.newTab), keyHint(S.newTabKeys));
label(newTab, S.newTab, S.newTabKeys);
const newPrivate = byId<HTMLButtonElement>('new-private');
newPrivate.append(icon('incognito'));
label(newPrivate, S.newPrivateTab, S.newPrivateKeys);
newPrivate.addEventListener('click', () => aurum.newPrivateTab());
const sideBookmarks = byId<HTMLButtonElement>('side-bookmarks');
sideBookmarks.append(icon('bookmark'));
label(sideBookmarks, S.bookmarks, 'Strg+Umschalt+B');
sideBookmarks.addEventListener('click', () => openPanel('bookmarks'));
const panelAdd = byId<HTMLButtonElement>('panel-add');
panelAdd.append(icon('plus'));
label(panelAdd, S.bookmarkThis);
panelAdd.addEventListener('click', () => {
  aurum.toggleBookmark();
  window.setTimeout(() => {
    if (panel === 'bookmarks') void loadPanel();
  }, 160);
});
const panelFolders = byId<HTMLDivElement>('panel-folders');
panelFolders.setAttribute('aria-label', S.bookmarks);
let bookmarkFolder: string | null = null;
menuToggle.append(icon('menu'));
label(menuToggle, S.menu);
openBookmarks.append(icon('bookmark'), make('span', '', S.bookmarks));
label(openBookmarks, S.bookmarks, 'Strg+Umschalt+B');
openHistory.append(icon('clock'), make('span', '', S.history));
label(openHistory, S.history, 'Strg+H');
openDownloads.append(icon('download'), make('span', '', S.downloads));
label(openDownloads, S.downloads, 'Strg+J');
const dlIdle = icon('download');
dlIdle.classList.add('dl-idle');
const dlRing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
dlRing.setAttribute('viewBox', '0 0 20 20');
dlRing.setAttribute('aria-hidden', 'true');
dlRing.classList.add('dl-ring');
dlRing.innerHTML = '<circle class="dl-ring-track" cx="10" cy="10" r="8.25"/><g class="dl-ring-turn"><circle class="dl-ring-arc" cx="10" cy="10" r="8.25" pathLength="100"/></g><path class="dl-ring-arrow" d="M10 6.25v6.5M7.25 10 10 12.75 12.75 10"/><path class="dl-ring-check" d="m6.75 10.25 2.25 2.25 4.25-4.5"/>';
const dlArc = dlRing.querySelector<SVGCircleElement>('.dl-ring-arc')!;
dlButton.append(dlIdle, dlRing);
label(dlButton, S.downloads, S.downloadsKeys);
byId<HTMLElement>('dl-pop-title').textContent = S.downloadsRecent;
dlPopAll.append(make('span', '', S.downloadsAll), keyHint(S.downloadsKeys));
openPasswords.append(icon('key'), make('span', '', S.passwords));
label(openPasswords, S.passwords);
keyButton.append(icon('key'));
label(keyButton, S.passwordKey);
pwLater.append(icon('close'));
label(pwLater, S.passwordLater, 'Esc');
pwNever.textContent = S.passwordNever;
byId<HTMLSpanElement>('pw-badge').append(icon('key'));
byId<HTMLElement>('pw-user-label').textContent = S.passwordUser;
byId<HTMLElement>('pw-pass-label').textContent = S.passwordField;
byId<HTMLElement>('pw-dots').textContent = S.passwordDots;
openSettings.append(icon('gear'), make('span', '', S.settings));
const palette = byId<HTMLElement>('palette');
const paletteInput = byId<HTMLInputElement>('palette-input');
const paletteList = byId<HTMLDivElement>('palette-list');
interface PaletteItem {
  search?: string;
  text: string;
  meta: string;
  keys?: string;
  symbol: IconName;
  run: () => void;
}
let paletteMode: 'all' | 'tabs' = 'all';
let paletteItems: PaletteItem[] = [];
let paletteIndex = 0;
function paletteActions(): PaletteItem[] {
  const shieldsOn = state?.active.shields ?? true;
  const actions: Array<[string, IconName, string | undefined, () => void]> = [
    [S.actNewTab, 'plus', 'Strg+T', () => aurum.newTab()],
    [S.menuWindow, 'window', 'Strg+N', () => aurum.command('new-window')],
    [S.newPrivateTab, 'incognito', 'Strg+Umschalt+N', () => aurum.newPrivateTab()],
    [S.menuPrivate, 'windowPrivate', undefined, () => aurum.command('private')],
    ...(state?.private ? [] : [[S.profiles, 'user', undefined, () => aurum.command('profiles')] as [string, IconName, string | undefined, () => void]]),
    ...(state?.profiles ?? []).filter((item) => !item.current).map((item) => [S.profileOpen(item.name || S.profileMain), 'user', undefined, () => aurum.openProfile(item.id)] as [string, IconName, string | undefined, () => void]),
    [S.actReopen, 'retry', 'Strg+Umschalt+T', () => aurum.command('reopen')],
    [S.bookmarks, 'bookmark', 'Strg+Umschalt+B', () => openPanel('bookmarks')],
    [S.history, 'clock', 'Strg+H', () => openPanel('history')],
    [S.downloads, 'download', 'Strg+J', () => openPanel('downloads')],
    [S.passwords, 'key', undefined, () => openPanel('passwords')],
    ...(state?.extensions ? [[S.extTitle, 'puzzle', undefined, () => openExtensions()] as [string, IconName, string | undefined, () => void]] : []),
    [S.settings, 'gear', 'Strg+Komma', () => aurum.openSettings()],
    [S.menuFind, 'search', 'Strg+F', () => openFind()],
    [S.menuPrint, 'print', 'Strg+P', () => aurum.command('print')],
    [S.menuSave, 'save', 'Strg+S', () => aurum.command('save')],
    [S.zoomIn, 'plus', 'Strg+Plus', () => aurum.command('zoom-in')],
    [S.zoomOut, 'minus', 'Strg+Minus', () => aurum.command('zoom-out')],
    [S.zoomReset, 'zoom', 'Strg+0', () => aurum.command('zoom-reset')],
    ...(state?.tabsTop ? [] : [[S.actSidebar, 'sidebar', 'Strg+B', () => aurum.setCollapsed(!(state?.collapsed ?? false))] as [string, IconName, string | undefined, () => void]]),
    [state?.tabsTop ? S.actTabsSide : S.actTabsTop, 'sidebar', undefined, () => aurum.command('tabs-place')],
    [shieldsOn ? S.actShieldsOff : S.actShieldsOn, 'shield', undefined, () => aurum.setShields(!shieldsOn)],
    [S.menuDevtools, 'code', 'F12', () => aurum.command('devtools')],
    [state?.split?.includes(state.activeId) ? S.unsplit : S.splitView, 'split', undefined, () => aurum.command(state?.split?.includes(state.activeId) ? 'unsplit' : 'split')],
    [S.screenshot, 'camera', 'Strg+Umschalt+S', () => aurum.command('screenshot')],
    [S.screenshotFull, 'camera', undefined, () => aurum.command('screenshot-full')],
    [S.mediaPip, 'pip', undefined, () => aurum.command('pip')],
    [S.dedupe, 'layers', undefined, () => aurum.command('dedupe')],
    [S.closeIdle, 'moon', undefined, () => aurum.command('close-idle')],
    [S.groupSite, 'layers', undefined, () => aurum.command('group-site')],
    [S.copyAddress, 'link', undefined, () => aurum.command('copy-url')],
    [S.copyMarkdown, 'link', undefined, () => aurum.command('copy-markdown')],
    [S.actThemeDark, 'moon', undefined, () => aurum.command('theme-dark')],
    [S.actThemeLight, 'sun', undefined, () => aurum.command('theme-light')],
    [S.actThemeSystem, 'sun', undefined, () => aurum.command('theme-system')],
    [S.actWelcome, 'open', undefined, () => aurum.command('welcome')],
  ];
  const reader = state?.active.reader ?? 'off';
  if (reader !== 'off') actions.splice(2, 0, [reader === 'on' ? S.readerLeave : S.menuReader, 'book', 'F9', () => aurum.command('reader')]);
  const security = state?.active.security;
  if (security === 'secure' || security === 'insecure') actions.splice(2, 0, [state?.active.translate === 'on' ? S.translateOriginal : S.translate, 'translate', undefined, () => aurum.command('translate')]);
  return actions.map(([text, symbol, keys, run]) => ({ text, meta: S.paletteAction, keys, symbol, run, search: text }));
}
function paletteTabs(): PaletteItem[] {
  return (state?.tabs ?? []).map((tab) => ({
    text: tab.internal === 'settings' ? S.settings : tab.internal === 'start' ? S.startTab : tab.title || tab.host || S.newTab,
    meta: tab.host || S.paletteTab,
    symbol: 'globe' as IconName,
    run: () => aurum.activateTab(tab.id),
    search: `${tab.title} ${tab.host} ${tab.internal === 'settings' ? S.settings : tab.internal === 'start' ? S.startTab : ''}`,
  }));
}
function renderPalette(): void {
  const query = paletteInput.value.trim().toLowerCase();
  const words = query.split(/\s+/).filter(Boolean);
  const pool = paletteMode === 'tabs' ? paletteTabs() : words.length ? [...paletteActions(), ...paletteTabs()] : [...paletteTabs(), ...paletteActions()];
  const matched = pool.filter((item) => words.every((word) => (item.search ?? `${item.text} ${item.meta}`).toLowerCase().includes(word)));
  const starts = (item: PaletteItem) => (words[0] && item.text.toLowerCase().startsWith(words[0]) ? 0 : 1);
  paletteItems = matched.map((item, index) => ({ item, index })).sort((a, b) => starts(a.item) - starts(b.item) || a.index - b.index).map(({ item }) => item).slice(0, 12);
  const typed = paletteInput.value.trim();
  const sum = paletteMode === 'all' && typed ? calculate(typed, LOCALE) : null;
  if (sum) paletteItems.unshift({ text: `= ${sum.text}`, meta: S.calcCopy, symbol: 'copy', run: () => {
    aurum.copyText(sum.unit ? sum.text : String(Math.round(sum.value * 1e10) / 1e10));
    notify(S.calcCopied);
  } });
  if (paletteMode === 'all' && typed) paletteItems.push({ text: S.paletteOpen(typed), meta: '', symbol: 'search', run: () => aurum.navigate(typed) });
  paletteIndex = Math.min(paletteIndex, Math.max(paletteItems.length - 1, 0));
  paletteList.replaceChildren(
    ...paletteItems.map((item, index) => {
      const row = make('div', 'palette-row');
      row.id = `palette-item-${index}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === paletteIndex));
      row.append(icon(item.symbol), make('span', 'palette-text', item.text), make('span', 'palette-meta', item.meta));
      if (item.keys) row.append(keyHint(item.keys));
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => runPalette(index));
      return row;
    }),
  );
  if (!paletteItems.length) paletteList.append(make('div', 'palette-empty', S.paletteNone));
  if (paletteItems.length) paletteInput.setAttribute('aria-activedescendant', `palette-item-${paletteIndex}`);
  else paletteInput.removeAttribute('aria-activedescendant');
  paletteList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function openPalette(mode: 'all' | 'tabs'): void {
  closeSuggest();
  closePanel();
  closeShields();
  setMenuOpen(false);
  paletteMode = mode;
  paletteIndex = 0;
  paletteInput.value = '';
  paletteInput.placeholder = mode === 'tabs' ? S.paletteTabs : S.paletteAll;
  palette.hidden = false;
  scrim.classList.add('is-dim');
  syncOverlay();
  renderPalette();
  stagger(paletteList.children, 10);
  paletteInput.focus();
}
function closePalette(): void {
  if (palette.hidden) return;
  palette.hidden = true;
  scrim.classList.remove('is-dim');
  syncOverlay();
}
function runPalette(index: number): void {
  const item = paletteItems[index];
  closePalette();
  item?.run();
}
paletteInput.addEventListener('input', () => {
  paletteIndex = 0;
  renderPalette();
});
paletteInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closePalette();
    aurum.focusPage();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!paletteItems.length) return;
    paletteIndex = (paletteIndex + (event.key === 'ArrowDown' ? 1 : -1) + paletteItems.length) % paletteItems.length;
    renderPalette();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    runPalette(paletteIndex);
  }
});
paletteInput.addEventListener('blur', () => setTimeout(() => {
  if (document.activeElement !== paletteInput) closePalette();
}, 0));
const profileBadge = byId<HTMLButtonElement>('profile-badge');
const profileBadgeName = make('span', 'profile-badge-name');
profileBadge.append(make('span', 'profile-dot'), profileBadgeName);
profileBadge.title = S.profileBadgeHint;
profileBadge.addEventListener('click', () => aurum.command('profiles'));
const privateBadge = byId<HTMLSpanElement>('private-badge');
privateBadge.textContent = S.privateBadge;
privateBadge.title = S.privateHint;
const menuZoomValue = byId<HTMLButtonElement>('menu-zoom-value');
byId<HTMLSpanElement>('menu-zoom-label').append(icon('zoom'), make('span', '', S.zoomTitle));
const menuZoomOut = byId<HTMLButtonElement>('menu-zoom-out');
const menuZoomIn = byId<HTMLButtonElement>('menu-zoom-in');
menuZoomOut.append(icon('minus'));
label(menuZoomOut, S.zoomOut, 'Strg+Minus');
menuZoomIn.append(icon('plus'));
label(menuZoomIn, S.zoomIn, 'Strg+Plus');
label(menuZoomValue, S.zoomReset, 'Strg+0');
menuZoomOut.addEventListener('click', () => aurum.command('zoom-out'));
menuZoomIn.addEventListener('click', () => aurum.command('zoom-in'));
menuZoomValue.addEventListener('click', () => aurum.command('zoom-reset'));
const menuCommands: Array<[string, IconName, string, string, MenuCommand]> = [
  ['menu-window', 'window', S.menuWindow, 'Strg+N', 'new-window'],
  ['menu-private-tab', 'incognito', S.newPrivateTab, 'Strg+Umschalt+N', 'private-tab'],
  ['menu-private', 'windowPrivate', S.menuPrivate, '', 'private'],
  ['menu-profiles', 'user', S.profiles, '', 'profiles'],
  ['menu-reader', 'book', S.menuReader, 'F9', 'reader'],
  ['menu-split', 'split', S.splitView, '', 'split'],
  ['menu-screenshot', 'camera', S.screenshot, 'Strg+Umschalt+S', 'screenshot'],
  ['menu-find', 'search', S.menuFind, 'Strg+F', 'find'],
  ['menu-print', 'print', S.menuPrint, 'Strg+P', 'print'],
  ['menu-save', 'save', S.menuSave, 'Strg+S', 'save'],
  ['menu-devtools', 'code', S.menuDevtools, 'F12', 'devtools'],
];
const menuTab = byId<HTMLButtonElement>('menu-tab');
menuTab.append(icon('plus'), make('span', '', S.actNewTab), keyHint('Strg+T'));
label(menuTab, S.actNewTab, 'Strg+T');
menuTab.addEventListener('click', () => {
  setMenuOpen(false);
  aurum.newTab();
});
for (const [id, symbol, text, keys, command] of menuCommands) {
  const button = byId<HTMLButtonElement>(id);
  button.append(icon(symbol), make('span', '', text));
  if (keys) button.append(keyHint(keys));
  label(button, text, keys || undefined);
  button.addEventListener('click', () => {
    setMenuOpen(false);
    if (command === 'find') openFind();
    else if (command === 'split' && state?.split?.includes(state.activeId)) aurum.command('unsplit');
    else aurum.command(command);
  });
}
label(openSettings, S.settings, 'Strg+Komma');
back.append(icon('back'));
label(back, S.back, 'Alt+Pfeil links');
forward.append(icon('forward'));
label(forward, S.forward, 'Alt+Pfeil rechts');
const reloadIcon = icon('reload');
const stopIcon = icon('close');
stopIcon.setAttribute('hidden', '');
reload.append(reloadIcon, stopIcon);
securityIcon.append(icon('lock'));
const securityWarn = make('span', 'security-warn');
securityWarn.append(icon('warn'));
security.append(securityWarn);
shields.prepend(icon('shield'));
label(shields, S.shields);
shieldsText.textContent = S.shieldsOn;
shieldsPopupOpen.textContent = S.popupOpen;
bookmark.append(icon('star'));
const translateButton = byId<HTMLButtonElement>('translate');
translateButton.append(icon('translate'));
const languageNames = (() => {
  try {
    return new Intl.DisplayNames([LOCALE], { type: 'language' });
  } catch {
    return null;
  }
})();
function languageName(code: string | null): string {
  if (!code) return '';
  try {
    return languageNames?.of(code) ?? code;
  } catch {
    return code;
  }
}
const readerButton = byId<HTMLButtonElement>('reader');
readerButton.append(icon('book'));
const menuReader = byId<HTMLButtonElement>('menu-reader');
findPrev.append(icon('up'));
label(findPrev, S.findPrev, 'Umschalt+Eingabe');
findNext.append(icon('down'));
label(findNext, S.findNext, 'Eingabe');
findClose.append(icon('close'));
label(findClose, S.close, 'Esc');
panelClose.append(icon('close'));
label(panelClose, S.close, 'Esc');
label(zoom, S.zoomReset, 'Strg+0');
input.placeholder = S.addressPlaceholder;
input.setAttribute('aria-label', S.addressLabel);
findInput.placeholder = S.findPlaceholder;
findInput.setAttribute('aria-label', S.findPlaceholder);

function dismissToast(toast: HTMLElement): void {
  if (toast.classList.contains('is-leaving')) return;
  toast.classList.add('is-leaving');
  window.setTimeout(() => {
    toast.remove();
    if (!notice.childElementCount) notice.hidden = true;
  }, 200);
}

function notify(text: string, action?: NoticeAction): void {
  const toast = make('span', 'toast');
  toast.append(icon('check'), make('span', '', text));
  if (action === 'undo-close') {
    const undo = make('button', 'toast-action', S.undo);
    undo.type = 'button';
    undo.addEventListener('click', () => {
      aurum.command('undo-close');
      dismissToast(toast);
    });
    toast.append(undo);
  }
  notice.append(toast);
  notice.hidden = false;
  const live = Array.from(notice.children).filter((child) => !child.classList.contains('is-leaving'));
  for (const old of live.slice(0, Math.max(0, live.length - 3))) dismissToast(old as HTMLElement);
  window.setTimeout(() => dismissToast(toast), action ? 6000 : 2600);
}

function setPeek(on: boolean): void {
  if (peeking === on) return;
  peeking = on;
  body.classList.toggle('is-peek', on);
  body.classList.toggle('is-collapsed', !!state?.collapsed && !on);
  syncOverlay();
}

function renderSwitcher(next: Switcher | null): void {
  if (!next || !state) {
    switcherBox.hidden = true;
    switcherList.replaceChildren();
    syncOverlay();
    return;
  }
  const tabs = next.ids.map((id) => state!.tabs.find((tab) => tab.id === id)).filter((tab): tab is TabSummary => !!tab);
  const start = Math.max(0, Math.min(next.index - 4, tabs.length - 9));
  switcherList.replaceChildren(...tabs.slice(start, start + 9).map((tab, offset) => {
    const row = make('div', 'switcher-row');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(start + offset === next.index));
    const box = make('span', 'icon');
    if (tab.favicon && !tab.internal) {
      const image = document.createElement('img');
      image.alt = '';
      image.addEventListener('error', () => box.replaceChildren(icon('globe')));
      image.src = tab.favicon;
      box.append(image);
    } else {
      box.append(icon(tab.internal === 'settings' ? 'gear' : 'globe'));
    }
    row.append(box, make('span', 'switcher-name', tabName(tab)), make('span', 'switcher-host', tab.host));
    if (tab.sleeping) row.classList.add('is-sleeping');
    return row;
  }));
  switcherBox.hidden = false;
  syncOverlay();
}

function closeMedia(): void {
  if (mediaPop.hidden) return;
  mediaPop.hidden = true;
  mediaButton.setAttribute('aria-expanded', 'false');
  if (state) mediaButton.hidden = !state.media.some((item) => item.playing);
  syncOverlay();
}

function mediaRow(item: MediaTab): HTMLElement {
  const row = make('div', 'media-row');
  const text = make('button', 'media-text');
  text.type = 'button';
  text.append(make('span', 'media-name', item.title), make('span', 'media-host', item.host));
  label(text, `${S.mediaShow}: ${item.title}`);
  text.addEventListener('click', () => {
    aurum.mediaAction(item.id, 'show');
    closeMedia();
  });
  const play = make('button', 'tool tool-small');
  play.type = 'button';
  play.append(icon(item.playing ? 'pause' : 'play'));
  label(play, item.playing ? S.mediaPause : S.mediaPlay);
  play.addEventListener('click', () => aurum.mediaAction(item.id, 'toggle'));
  const mute = make('button', 'tool tool-small');
  mute.type = 'button';
  mute.append(icon(item.muted ? 'volumeOff' : 'volume'));
  label(mute, item.muted ? S.unmute : S.mute);
  mute.addEventListener('click', () => aurum.mediaAction(item.id, 'mute'));
  const pip = make('button', 'tool tool-small');
  pip.type = 'button';
  pip.append(icon('pip'));
  label(pip, S.mediaPip);
  pip.addEventListener('click', () => aurum.mediaAction(item.id, 'pip'));
  row.dataset.media = String(item.id);
  row.append(text, play, mute, pip);
  return row;
}

let mediaKey = '';
function renderMedia(items: MediaTab[]): void {
  mediaButton.hidden = items.length === 0 || (mediaPop.hidden && !items.some((item) => item.playing));
  mediaButton.classList.toggle('is-playing', items.some((item) => item.playing && !item.muted));
  if (items.length === 0) closeMedia();
  if (mediaPop.hidden) {
    mediaKey = '';
    return;
  }
  const key = JSON.stringify(items);
  if (key === mediaKey) return;
  mediaKey = key;
  const focused = (document.activeElement as HTMLElement | null)?.closest('.media-row') as HTMLElement | null;
  const focusIndex = focused ? Array.from(focused.querySelectorAll('button')).indexOf(document.activeElement as HTMLButtonElement) : -1;
  const focusId = focused?.dataset.media;
  mediaList.replaceChildren(...items.map(mediaRow));
  if (focusId) mediaList.querySelector<HTMLElement>(`[data-media="${focusId}"]`)?.querySelectorAll('button')[focusIndex]?.focus();
}

function openMedia(): void {
  if (!state || mediaButton.hidden) return;
  setMenuOpen(false);
  closeSuggest();
  closePanel();
  closeShields();
  closeDownloadPop();
  const rect = mediaButton.getBoundingClientRect();
  mediaPop.style.left = `${Math.max(8, Math.min(rect.right - 340, window.innerWidth - 348))}px`;
  mediaPop.hidden = false;
  growFrom(mediaPop, rect);
  mediaButton.setAttribute('aria-expanded', 'true');
  mediaKey = '';
  renderMedia(state.media);
  syncOverlay();
  mediaList.querySelector<HTMLElement>('.media-text')?.focus();
}

const EXT_PARTITION = 'aurum-pages';
let extActions: ExtensionActionState | null = null;
let extListKey = '';
let extAskShown = '';
let extFetch = 0;

function badgeColor(value: unknown): string {
  if (Array.isArray(value) && value.length >= 3) return `rgb(${value.slice(0, 3).map((part) => Number(part) || 0).join(' ')} / ${value.length > 3 ? (Number(value[3]) || 0) / 255 : 1})`;
  return typeof value === 'string' && value ? value : '';
}

function actionInfo(id: string): { title: string; text: string; color: string; modified: number } {
  const action = extActions?.actions.find((item) => item.id === id);
  const tab = action && state ? action.tabs[String(state.extensionTab)] : undefined;
  const pick = <K extends 'title' | 'text' | 'color' | 'iconModified'>(key: K) => (tab && tab[key] !== undefined ? tab[key] : action?.[key]);
  return { title: String(pick('title') ?? ''), text: String(pick('text') ?? ''), color: badgeColor(pick('color')), modified: Number(pick('iconModified') ?? 0) };
}

function extImage(item: ExtensionItem, modified: number): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'ext-icon';
  image.alt = '';
  image.decoding = 'async';
  const params = new URLSearchParams({ tabId: String(state?.extensionTab ?? -1), partition: EXT_PARTITION });
  if (modified) params.set('t', String(modified));
  image.src = `crx://extension-icon/${encodeURIComponent(item.id)}/32/2?${params.toString()}`;
  image.addEventListener('error', () => {
    if (item.icon && image.src !== item.icon) image.src = item.icon;
    else image.classList.add('is-missing');
  });
  return image;
}

function activateExtension(item: ExtensionItem, anchor: HTMLElement): void {
  if (!state) return;
  if (!item.action) {
    aurum.extensionMenu(item.id);
    return;
  }
  const rect = anchor.getBoundingClientRect();
  aurum.extensionActivate(item.id, state.extensionTab, { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) });
}

function extRow(item: ExtensionItem): HTMLElement {
  const info = actionInfo(item.id);
  const row = make('div', 'media-row ext-row');
  row.dataset.ext = item.id;
  const main = make('button', 'ext-main');
  main.type = 'button';
  const mark = make('span', 'ext-mark');
  mark.append(extImage(item, info.modified));
  if (info.text) {
    const badge = make('span', 'ext-badge', info.text.slice(0, 4));
    if (info.color) badge.style.background = info.color;
    mark.append(badge);
  }
  const text = make('span', 'ext-text');
  text.append(make('span', 'media-name', item.name));
  if (!item.action) text.append(make('span', 'media-host', S.extNoAction));
  else if (info.title && info.title !== item.name) text.append(make('span', 'media-host', info.title));
  main.append(mark, text);
  label(main, item.name);
  main.addEventListener('click', () => {
    closeExtensions();
    activateExtension(item, extButton);
  });
  main.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    aurum.extensionMenu(item.id);
  });
  const more = make('button', 'tool tool-small');
  more.type = 'button';
  more.append(icon('more'));
  label(more, S.extManage);
  more.addEventListener('click', () => aurum.extensionMenu(item.id));
  row.append(main, more);
  return row;
}

function renderExtensionList(items: ExtensionItem[]): void {
  const key = JSON.stringify([items, state?.extensionTab, extActions]);
  if (key === extListKey) return;
  extListKey = key;
  const focused = (document.activeElement as HTMLElement | null)?.closest('.ext-row') as HTMLElement | null;
  const focusIndex = focused ? Array.from(focused.querySelectorAll('button')).indexOf(document.activeElement as HTMLButtonElement) : -1;
  const focusId = focused?.dataset.ext;
  extList.replaceChildren(...(items.length ? items.map(extRow) : [make('p', 'pop-note ext-empty', S.extEmpty)]));
  if (focusId) extList.querySelector<HTMLElement>(`[data-ext="${CSS.escape(focusId)}"]`)?.querySelectorAll('button')[focusIndex]?.focus();
}

function renderExtensions(): void {
  const items = state?.extensions ?? null;
  extButton.hidden = !items || items.length === 0;
  openExtensionsItem.hidden = items === null;
  if (!extPop.hidden) {
    if (!items || items.length === 0) closeExtensions();
    else renderExtensionList(items);
  }
}

function refreshExtensionActions(): void {
  if (!state?.extensions?.length) return;
  const ticket = ++extFetch;
  void aurum.extensionState().then((next) => {
    if (ticket !== extFetch) return;
    extActions = next;
    renderExtensions();
  });
}

function closeExtensions(): void {
  if (extPop.hidden) return;
  extPop.hidden = true;
  extButton.setAttribute('aria-expanded', 'false');
  syncOverlay();
}

function openExtensions(): void {
  if (!state?.extensions) return;
  if (state.extensions.length === 0) {
    aurum.extensionsManage();
    return;
  }
  setMenuOpen(false);
  closeSuggest();
  closePanel();
  closeShields();
  closeDownloadPop();
  closeMedia();
  const rect = (extButton.hidden ? menuToggle : extButton).getBoundingClientRect();
  extPop.style.left = `${Math.max(8, Math.min(rect.right - 320, window.innerWidth - 328))}px`;
  extPop.hidden = false;
  growFrom(extPop, rect);
  extButton.setAttribute('aria-expanded', 'true');
  extListKey = '';
  renderExtensionList(state.extensions);
  syncOverlay();
  extList.querySelector<HTMLElement>('.ext-main')?.focus();
}

const promptBox = make('dialog', 'aurum-prompt');
const promptTitle = make('h2', 'prompt-title');
const promptDetail = make('p', 'prompt-detail');
const promptActions = make('div', 'pw-actions');
const promptCancel = make('button', 'prompt-cancel');
const promptAccept = make('button', 'pw-primary');
promptTitle.id = 'prompt-title';
promptDetail.id = 'prompt-detail';
promptBox.setAttribute('aria-labelledby', promptTitle.id);
promptBox.setAttribute('aria-describedby', promptDetail.id);
promptActions.append(promptCancel, promptAccept);
promptBox.append(promptTitle, promptDetail, promptActions);
document.body.append(promptBox);
let promptId = '';

function renderPrompt(next: ShellState): void {
  const data = next.prompt;
  if (!data) {
    if (promptBox.open) {
      promptBox.close();
      promptId = '';
      syncOverlay();
      aurum.focusPage();
    }
    return;
  }
  if (promptId === data.id) return;
  promptId = data.id;
  promptTitle.textContent = data.title;
  promptDetail.textContent = data.detail;
  promptDetail.hidden = !data.detail;
  promptCancel.textContent = data.action ? S.extCancel : 'OK';
  promptAccept.hidden = !data.action;
  promptAccept.textContent = data.action;
  promptBox.showModal();
  syncOverlay();
  promptCancel.focus();
}

promptCancel.onclick = () => aurum.promptAnswer(promptId, false);
promptAccept.onclick = () => aurum.promptAnswer(promptId, true);
promptBox.oncancel = (event) => {
  event.preventDefault();
  aurum.promptAnswer(promptId, false);
};
promptBox.addEventListener('keydown', event => event.stopPropagation());

function renderExtensionAsk(next: ShellState): void {
  const ask = next.extensionAsk;
  if (!ask) {
    extAskShown = '';
    if (!extAsk.hidden) {
      extAsk.hidden = true;
      syncOverlay();
    }
    return;
  }
  if (ask.id === extAskShown) return;
  extAskShown = ask.id;
  extAskTitle.textContent = S.extAskTitle(ask.name);
  extAskIcon.hidden = !ask.icon;
  if (ask.icon) extAskIcon.src = ask.icon;
  const lines: string[] = [];
  if (ask.allSites) lines.push(S.extAskAll);
  else if (ask.sites.length) lines.push(S.extAskSites(ask.sites.join(', '), ask.moreSites));
  for (const api of ask.apis) {
    const text = S.extApis[api];
    if (text && !lines.includes(text)) lines.push(text);
  }
  extAskCan.textContent = lines.length ? S.extAskCan : S.extAskNothing;
  extAskList.replaceChildren(...lines.map((line) => make('li', '', line)));
  extAskList.hidden = lines.length === 0;
  extAskLimited.hidden = !ask.limited;
  extAskLimited.textContent = S.extAskLimited;
  const anchor = byId<HTMLElement>('address-form').getBoundingClientRect();
  extAsk.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - 368))}px`;
  extAsk.hidden = false;
  growFrom(extAsk, anchor);
  syncOverlay();
  extAskAdd.focus();
}

function answerExtension(allow: boolean): void {
  const ask = state?.extensionAsk;
  extAsk.hidden = true;
  extAskShown = '';
  syncOverlay();
  if (ask) aurum.extensionAnswer(ask.id, allow);
  aurum.focusPage();
}

function openWelcome(): void {
  if (welcomeOpen) return;
  welcomeOpen = true;
  syncOverlay();
  if (window.aurumWelcome) {
    window.aurumWelcome.open();
    return;
  }
  if (!byIdMaybe('welcome-cover')) {
    const cover = make('div', 'welcome-cover');
    cover.id = 'welcome-cover';
    body.append(cover);
  }
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = 'welcome.css';
  const load = () => {
    const script = document.createElement('script');
    script.src = 'welcome.js';
    document.head.append(script);
  };
  style.addEventListener('load', load, { once: true });
  style.addEventListener('error', load, { once: true });
  document.head.append(style);
}

function byIdMaybe(id: string): HTMLElement | null {
  return document.getElementById(id);
}

window.addEventListener('aurum-welcome-closed', () => {
  welcomeOpen = false;
  syncOverlay();
});

function syncOverlay(): void {
  const popup = !appMenu.hidden || !suggestBox.hidden || (panel !== null && !DOCKED.has(panel)) || !shieldsPop.hidden || !pwPop.hidden || !permPop.hidden || !palette.hidden || !dlPop.hidden || !mediaPop.hidden || !extPop.hidden || !extAsk.hidden;
  const need = promptBox.open || popup || !findForm.hidden || !switcherBox.hidden || peeking || welcomeOpen || splitDragging;
  scrim.hidden = !popup;
  if (need === overlayOn) return;
  overlayOn = need;
  aurum.setOverlay(need);
}

interface GroupNode {
  root: HTMLElement;
  name: HTMLSpanElement;
  count: HTMLSpanElement;
  editor: HTMLInputElement | null;
}

const groupNodes = new Map<string, GroupNode>();

function groupLabel(group: TabGroup): string {
  return group.name || S.groupColors[group.color];
}

function createGroupNode(id: string): GroupNode {
  const root = make('div', 'group');
  root.tabIndex = 0;
  root.setAttribute('role', 'button');
  const dot = make('span', 'group-dot');
  const name = make('span', 'group-name');
  const count = make('span', 'group-count');
  const add = make('button', 'tool tool-small group-add');
  add.type = 'button';
  add.append(icon('plus'));
  label(add, S.groupNewTab);
  add.addEventListener('click', (event) => {
    event.stopPropagation();
    aurum.groupAction('new', id);
  });
  root.dataset.group = id;
  root.append(dot, name, count, add);
  const node: GroupNode = { root, name, count, editor: null };
  root.addEventListener('click', () => {
    if (!node.editor) aurum.groupAction('toggle', id);
  });
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!node.editor) aurum.groupAction('menu', id);
  });
  root.addEventListener('keydown', (event) => {
    if (node.editor) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      aurum.groupAction('toggle', id);
    } else if (event.key === 'F2') {
      event.preventDefault();
      editGroup(id);
    }
  });
  return node;
}

function editGroup(id: string): void {
  const node = groupNodes.get(id);
  const group = state?.groups.find((item) => item.id === id);
  if (!node || !group || node.editor) return;
  if (state?.collapsed) aurum.setCollapsed(false);
  const editor = make('input', 'group-input');
  editor.type = 'text';
  editor.maxLength = 60;
  editor.value = group.name;
  editor.placeholder = S.groupNamePlaceholder;
  editor.setAttribute('aria-label', S.groupRename);
  node.editor = editor;
  node.name.replaceWith(editor);
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    if (save) aurum.groupAction('rename', id, editor.value);
    editor.replaceWith(node.name);
    node.editor = null;
    node.root.focus();
  };
  editor.addEventListener('click', (event) => event.stopPropagation());
  editor.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  });
  editor.addEventListener('blur', () => finish(true));
  editor.focus();
  editor.select();
}

interface TabNode {
  root: HTMLElement;
  iconBox: HTMLSpanElement;
  title: HTMLSpanElement | null;
  hint: HTMLSpanElement | null;
  mute: HTMLButtonElement | null;
  pinned: boolean;
  iconKey: string;
}

const tabNodes = new Map<number, TabNode>();
const LOGO_SMALL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAF20lEQVR42pWXW4gcaRXHf+f7qrq6a7qnM5lhZXIbs2SNusGIuOsKi9ll0QcfRBEU14iCF3xT1JeIiBdQkMUnRXE1ghcI++AusmpWXMwq6C7R0RiJGSWXdZLJjjOZnkv3VHdVfd/xobpnJz09M52CpqGqvjq3//9/zhHAAH5s7N56XNUvCvIe0KOAsMslgJjuvwAKHvB+4OsKMqPoL9eb8o1G4+oKYARg377XHrWB/akID6gqqrqbbayB3EGSKrlTtOtQYIU4EozZ6oiIICKoct7l7iNzc9dnZGpqao/z5pwx9rj3eQYS7BS9SPFwZd1Tjw1vvjfi9ftDqmWh1VEuzaZMX0lJUqVWEZzvz4LmxgSh9+6CNf6RIPfmlDXmuPcuAwl3TLkUUbUz5YMPV/n4O2scmQyIAkEEFOhkyqXZjCeeWeGFfybUY7PZCQEJvXeZMeZ47jkl+w8cvmqMTHXTbnaqt9fCyFc/tIfHT1Rpp0qSKpsrJgIjkaDAF368xC/+3Op3AsCLCN7ry3Lg4OHdC95FS7OjfPPkGB97rMr8sseYHoruvJyHMABV4QPfmufyjYxKSfADLJmiLrsDbi3xvPstMY+fqDK/4gnsYOO999MMqmXhk++qkbttQaVmGLp5hTAQTj4yQu53qFOfE+sdz4P3RewftziFwHbpuqliu35LpADW1D0BbzhQop0WqR/mXO5gom6Z3Gt5peFYbnnSTO9wIhhGbHIHEzXLSFno9H1g1+x5OPX+PTx0tE2r7fnjpTazCzlhIKgO4UAvGucZCKLdzmW5cvxwibceiahEwu8vJnz42wuEm0C45VCfchAGws2lnEazAJ8O6YjX4t31jrKaeFRh5maOc6/a2eJA7rijxqoQBXDztuNPl9tUy1s4PRjeCpWSMBobyqHQaivf/fUqTzy9TLkkqO/DgCpYC9Wy4X8rjlpFNu4DlEP44W/XeOxNFSqRbAFTf+SVkvDXKymnf7fGSsvz8kLO3JIjjgQrr3LfQBFxq+N59FiFZ7/8Gk4cK9NoelbXPUmqtDpK5uDFf7f53I9u0051Ww3YHP3TL7Y484cm01c6NJqeenyn8Y0MSPfQO+4vc2gi4HufnuA30+s897eEWw2HAJNjlgfui3jjwRK5U4L+L/XhqJ0p731bzK/Or290ykGlkwMHD2vBdfjJZyd48HURrbZSHzF4X4iJSBFRYIXcKe1Ud2WE8zBeM/zguTW+cmaZ0VgGzgmml7LQFkZ6Eay0PM3Eb6S0mSiNpqfZ1qHoaA00mp6Tj1Z5qBvUoLKZDZ67Im3S5Z41d7LBmO69uxAhp1AOhfe9PSZ3g0G74UAn99xe9Vgj3KXe7NhBO5ly7FCJ0cpg+ho2AWRmLhtK54dWwi4lq2Wh3G3HMhADQBAIf/lPh3Z6d1o/jBy3s4LGMqD3m17DiEvC36+lXJrNiLcZHu728golK1ydz1ldd1i7TQl6qG22PT8716QUDqaMDjO99AmSCDx/IcH5wYOH2czb0djwzEstzl1sM1Y15G7AHjAsAzzUKsKFaylnpxOqO4BQNxsA+NLPG8wu5tQqssWJYY2XAiFz8PWnlklSxZohRrJeE5ldzPnEdxa5sejYWys8d373Nuy16KYj5WIx+fzpJV6aaVMty3bbktja6NhHjZF6NxOiXfG41XCcnU6YHLPcfyikUjJ41Y3BRPt+RqASCbXYcPlGxmeeXOL5fyTURwam3ouIqnLdjtbH9hljHlbVHLA98JRDYTXxPHs+4eL1lFIg7K1Z6iOGkcgQR0KlVPA7CoROrvzrvxnfP7vG186scHU+ZzTednbIjTGBok/uuJr11rC1pNCG/eOWI5MhU/cE1GODEUhz5daSY2Yu49orOc2Op1Y2WDtwSd2ymg21nPbUMc2UNGdjGe0B10gxtkWhYLtLqQ4Upa3LqQXM2tryojVjTwWhGpBxYHwzOHt1tlYoh0Xq40g2yhB1W7WyI1AVZMarnm41+dTCwrWbgPk/zgDgyoRlKIsAAAAASUVORK5CYII=';

function setTabIcon(node: TabNode, tab: TabSummary): void {
  const key = tab.loading ? 'loading' : tab.internal ?? tab.favicon ?? '';
  if (key === node.iconKey) return;
  node.iconKey = key;
  node.iconBox.replaceChildren();
  if (tab.loading && !tab.internal) {
    node.iconBox.append(make('span', 'spinner'));
  } else if (tab.internal === 'settings') {
    node.iconBox.append(icon('gear'));
  } else if (tab.internal === 'start') {
    const logo = document.createElement('img');
    logo.alt = '';
    logo.className = 'tab-logo';
    logo.src = tabLogo || LOGO_SMALL;
    node.iconBox.append(logo);
  } else if (tab.favicon) {
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => node.iconBox.replaceChildren(icon('globe')));
    image.src = tab.favicon;
    node.iconBox.append(image);
  } else {
    node.iconBox.append(icon('globe'));
  }
}

function createTabNode(tab: TabSummary): TabNode {
  const iconBox = make('span', 'icon');
  const node: TabNode = { root: iconBox, iconBox, title: null, hint: null, mute: null, pinned: tab.pinned, iconKey: '\u0000' };
  if (tab.pinned) {
    const root = make('button', 'pin');
    root.type = 'button';
    root.append(iconBox);
    node.root = root;
  } else {
    const root = make('div', 'tab');
    root.tabIndex = 0;
    root.dataset.tab = String(tab.id);
    const title = make('span', 'tab-title');
    const mute = make('button', 'tool tool-small');
    mute.type = 'button';
    mute.addEventListener('click', (event) => {
      event.stopPropagation();
      aurum.toggleMute(tab.id);
    });
    const close = make('button', 'tool tool-small tab-close');
    close.type = 'button';
    close.append(icon('close'));
    label(close, S.closeTab, 'Strg+W');
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      aurum.closeTab(tab.id);
    });
    const hint = make('span', 'tab-hint');
    const splitMark = make('span', 'tab-split');
    splitMark.append(icon('split'));
    root.append(iconBox, title, hint, splitMark, mute, close);
    node.hint = hint;
    root.addEventListener('pointerdown', (event) => startTabDrag(event, tab.id, root));
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') aurum.activateTab(tab.id);
    });
    node.root = root;
    node.title = title;
    node.mute = mute;
  }
  node.root.setAttribute('role', 'tab');
  node.root.addEventListener('pointerenter', () => hoverTab(tab.id, node));
  node.root.addEventListener('pointerleave', () => window.clearTimeout(hoverTimer));
  node.root.addEventListener('click', () => {
    if (!dragJustEnded) aurum.activateTab(tab.id);
  });
  node.root.addEventListener('auxclick', (event) => {
    if (event.button === 1) aurum.closeTab(tab.id);
  });
  node.root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    aurum.tabMenu(tab.id);
  });
  return node;
}

let hoverTimer = 0;
function tabName(tab: TabSummary): string {
  return tab.internal === 'settings' ? S.settings : tab.internal === 'start' ? S.startTab : tab.title || tab.host || S.newTab;
}
function tabTip(tab: TabSummary, extra?: string): string {
  const name = tabName(tab);
  const lines = [name];
  if (!tab.internal && tab.url && tab.url !== name) lines.push(tab.url);
  if (extra) lines.push(extra);
  else if (tab.sleeping) lines.push(S.tabSleeping);
  return lines.join('\n');
}
function hoverTab(id: number, node: TabNode): void {
  window.clearTimeout(hoverTimer);
  hoverTimer = window.setTimeout(async () => {
    const info = await aurum.tabInfo(id).catch(() => null);
    const tab = state?.tabs.find((item) => item.id === id);
    if (!tab || !info) return;
    node.root.title = tabTip(tab, info.sleeping ? S.tabSleeping : info.memoryMB !== null ? S.tabMemory(info.memoryMB) : undefined);
  }, 300);
}
function duplicateHints(tabs: TabSummary[]): Map<number, string> {
  const byName = new Map<string, TabSummary[]>();
  for (const tab of tabs) {
    if (tab.pinned || tab.internal) continue;
    const name = tabName(tab);
    byName.set(name, [...(byName.get(name) ?? []), tab]);
  }
  const hints = new Map<number, string>();
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const hosts = new Set(group.map((tab) => tab.host));
    for (const tab of group) {
      let hint = tab.host;
      if (hosts.size < group.length) {
        const path = tab.url.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/\/$/, '');
        hint = path ? decodeURIComponent(path.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? path).slice(0, 32) : tab.host;
      }
      hints.set(tab.id, hint);
    }
  }
  return hints;
}

let bookmarkShownFor = '';
let panelFresh = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function enter(element: HTMLElement): void {
  if (reducedMotion.matches) return;
  element.classList.add('is-entering');
  element.addEventListener('animationend', () => element.classList.remove('is-entering'), { once: true });
}

function leave(element: HTMLElement): void {
  if (reducedMotion.matches || !element.isConnected || element.classList.contains('pin')) {
    element.remove();
    return;
  }
  element.style.height = `${element.offsetHeight}px`;
  if (tabsTop) {
    element.style.width = `${element.offsetWidth}px`;
    element.style.flex = 'none';
  }
  element.classList.remove('is-entering', 'is-active');
  element.classList.add('is-leaving');
  const done = () => element.remove();
  element.addEventListener('animationend', done, { once: true });
  window.setTimeout(done, 260);
}

function roll(target: HTMLElement, value: string): void {
  if (target.dataset.value === value) return;
  const animate = !!target.dataset.value && !reducedMotion.matches;
  target.dataset.value = value;
  const visual = make('span', 'roll-visual');
  visual.setAttribute('aria-hidden', 'true');
  for (const char of value) {
    if (!/\d/.test(char)) {
      const sep = make('span', 'roll-sep');
      sep.dataset.char = char;
      visual.append(sep);
      continue;
    }
    const cell = make('span', 'roll-cell');
    const strip = make('span', 'roll-strip');
    strip.style.setProperty('--digit', animate ? '0' : char);
    cell.append(strip);
    visual.append(cell);
    if (animate) requestAnimationFrame(() => requestAnimationFrame(() => strip.style.setProperty('--digit', char)));
  }
  target.replaceChildren(make('span', 'roll-text', value), visual);
}

function growFrom(pop: HTMLElement, anchor: DOMRect): void {
  const box = pop.getBoundingClientRect();
  const wide = anchor.width > 120;
  const x = Math.min(Math.max((wide ? anchor.left + 24 : anchor.left + anchor.width / 2) - box.left, 12), box.width - 12);
  pop.style.transformOrigin = `${Math.round(x)}px 0px`;
}

function stagger(rows: Iterable<Element>, limit = 10): void {
  if (reducedMotion.matches) return;
  let index = 0;
  for (const row of rows) {
    if (index >= limit) break;
    const element = row as HTMLElement;
    element.style.animationDelay = `${index * 16}ms`;
    element.classList.remove('is-staggered');
    void element.offsetWidth;
    element.classList.add('is-staggered');
    element.addEventListener('animationend', () => {
      element.classList.remove('is-staggered');
      element.style.animationDelay = '';
    }, { once: true });
    index++;
  }
}

function replay(element: Element, name: string): void {
  element.classList.remove(name);
  void (element as HTMLElement).offsetWidth;
  element.classList.add(name);
}

function renderTabs(next: ShellState): void {
  const hints = duplicateHints(next.tabs);
  const seen = new Set<number>();
  const pinnedNodes: HTMLElement[] = [];
  const otherNodes: HTMLElement[] = [];
  const shownGroups = new Set<string>();
  for (const tab of next.tabs) {
    seen.add(tab.id);
    let node = tabNodes.get(tab.id);
    if (!node || node.pinned !== tab.pinned) {
      node?.root.remove();
      node = createTabNode(tab);
      tabNodes.set(tab.id, node);
      if (state) enter(node.root);
    }
    const name = tab.internal === 'settings' ? S.settings : tab.internal === 'start' ? S.startTab : tab.title || tab.host || S.newTab;
    const active = tab.id === next.activeId;
    node.root.classList.toggle('is-active', active);
    node.root.setAttribute('aria-selected', String(active));
    node.root.title = tabTip(tab);
    setTabIcon(node, tab);
    if (node.title) node.title.textContent = name;
    if (node.hint) {
      const hint = hints.get(tab.id) ?? '';
      node.hint.textContent = hint;
      node.hint.hidden = !hint;
    }
    node.root.classList.toggle('is-sleeping', tab.sleeping && !active);
    node.root.classList.toggle('is-private', tab.private);
    if (tab.private) node.root.title = `${node.root.title}\n${S.privateTabMark}`;
    node.root.classList.toggle('in-split', !!next.split?.includes(tab.id));
    if (node.mute) {
      const show = tab.audible || tab.muted;
      node.mute.hidden = !show;
      const want = tab.muted ? 'volumeOff' : 'volume';
      if (show && node.mute.dataset.icon !== want) {
        node.mute.dataset.icon = want;
        node.mute.replaceChildren(icon(want));
        label(node.mute, tab.muted ? S.unmute : S.mute);
      }
    }
    const group = tab.group ? next.groups.find((item) => item.id === tab.group) : undefined;
    node.root.classList.toggle('in-group', !!group);
    if (group) node.root.dataset.color = group.color;
    else delete node.root.dataset.color;
    node.root.hidden = !!group?.collapsed && !active;
    if (group && !tab.pinned && !shownGroups.has(group.id)) {
      shownGroups.add(group.id);
      let header = groupNodes.get(group.id);
      if (!header) {
        header = createGroupNode(group.id);
        groupNodes.set(group.id, header);
      }
      const members = next.tabs.filter((item) => item.group === group.id).length;
      header.root.dataset.color = group.color;
      header.root.classList.toggle('is-folded', group.collapsed);
      header.root.setAttribute('aria-expanded', String(!group.collapsed));
      header.root.title = `${groupLabel(group)}, ${S.groupTabs(members)}`;
      header.root.setAttribute('aria-label', header.root.title);
      if (!header.editor) header.name.textContent = groupLabel(group);
      header.name.classList.toggle('is-unnamed', !group.name);
      header.count.textContent = group.collapsed ? String(members) : '';
      otherNodes.push(header.root);
    }
    (tab.pinned ? pinnedNodes : otherNodes).push(node.root);
  }
  for (const [id, node] of tabNodes) {
    if (seen.has(id)) continue;
    leave(node.root);
    tabNodes.delete(id);
  }
  for (const [id, node] of groupNodes) {
    if (shownGroups.has(id)) continue;
    node.root.remove();
    groupNodes.delete(id);
  }
  let lastGroup: HTMLElement | null = null;
  for (const element of otherNodes) {
    if (element.classList.contains('group')) continue;
    const grouped = element.classList.contains('in-group');
    element.classList.remove('group-end');
    if (lastGroup && (!grouped || lastGroup.dataset.color !== element.dataset.color)) lastGroup.classList.add('group-end');
    lastGroup = grouped ? element : null;
  }
  lastGroup?.classList.add('group-end');
  const place = (container: HTMLElement, nodes: HTMLElement[]) => {
    nodes.forEach((element, index) => {
      const live = Array.from(container.children).filter((child) => !child.classList.contains('is-leaving'));
      if (live[index] !== element) container.insertBefore(element, live[index] ?? null);
    });
  };
  place(pins, pinnedNodes);
  place(tabList, otherNodes);
  const activeNode = tabNodes.get(next.activeId)?.root;
  if (activeNode && state?.activeId !== next.activeId) activeNode.scrollIntoView({ block: 'nearest' });
}

function splitUrl(url: string, host: string): [string, string] {
  if (!host) return ['', url];
  const index = url.indexOf(host);
  if (index < 0) return ['', url];
  const shownHost = host.startsWith('www.') ? host.slice(4) : host;
  return [shownHost, url.slice(index + host.length).replace(/^\/$/, '')];
}

function renderAddress(): void {
  if (!state) return;
  const active = state.active;
  const settings = state.tabs.find((tab) => tab.id === active.id)?.internal === 'settings';
  const [host, rest] = splitUrl(active.displayUrl, active.host);
  hostPart.textContent = settings ? S.settingsAddress : host;
  restPart.textContent = rest;
  if (!editing) input.value = active.displayUrl;
  form.classList.toggle('is-resting', !editing && (settings || active.displayUrl !== ''));

  const kind = active.security;
  if (kind === 'extension') hostPart.textContent = state.extensions?.find((item) => item.id === active.host)?.name ?? host;
  const text = kind === 'insecure' ? S.insecure : kind === 'file' ? S.file : kind === 'extension' ? S.extensionPage : '';
  security.hidden = kind !== 'secure' && !text;
  securityIcon.hidden = kind !== 'secure';
  securityLabel.hidden = !text;
  securityLabel.textContent = text;
  security.classList.toggle('is-warning', kind === 'insecure');
  security.title = kind === 'secure' ? S.secure : kind === 'insecure' ? S.insecureHint : kind === 'file' ? S.fileHint : kind === 'extension' ? S.extensionPageHint : '';

  zoom.hidden = active.zoom === 100;
  zoom.textContent = `${active.zoom} %`;
  menuZoomValue.textContent = `${active.zoom} %`;
  translateButton.hidden = active.translate === 'off';
  translateButton.classList.toggle('is-on', active.translate === 'on');
  translateButton.setAttribute('aria-pressed', String(active.translate === 'on'));
  const translateText = active.translate === 'on' ? S.translateOriginal : active.pageLang ? S.translateFrom(languageName(active.pageLang)) : S.translate;
  translateButton.setAttribute('aria-label', translateText);
  translateButton.title = active.translate === 'on' ? translateText : `${translateText}
${S.translateNote}`;
  readerButton.hidden = active.reader === 'off';
  readerButton.classList.toggle('is-on', active.reader === 'on');
  readerButton.setAttribute('aria-pressed', String(active.reader === 'on'));
  label(readerButton, active.reader === 'on' ? S.readerLeave : S.menuReader, 'F9');
  menuReader.disabled = active.reader === 'off';
  const menuReaderText = menuReader.querySelector('span');
  if (menuReaderText) menuReaderText.textContent = active.reader === 'on' ? S.readerLeave : S.menuReader;
  const canBookmark = kind === 'secure' || kind === 'insecure';
  bookmark.hidden = !canBookmark;
  if (active.bookmarked && !bookmark.classList.contains('is-on') && bookmarkShownFor === active.url) replay(bookmark, 'is-pop');
  bookmarkShownFor = active.url;
  bookmark.classList.toggle('is-on', active.bookmarked);
  label(bookmark, active.bookmarked ? S.bookmarkRemove : S.bookmarkAdd, 'Strg+D');
}

function renderShields(): void {
  if (!state) return;
  const active = state.active;
  shields.hidden = !active.shieldable;
  shields.classList.toggle('is-off', !active.shields);
  const total = active.blocked + active.popups;
  shieldsCount.textContent = active.shields && total > 0 ? String(total) : '';
  shieldsPopups.hidden = !active.shields || active.popups === 0;
  shieldsPopupsText.textContent = active.popups === 1 ? S.popupsOne : `${active.popups} ${S.popupsMany}`;
  if (!active.shieldable) {
    closeShields();
    return;
  }
  shieldsHost.textContent = active.host.replace(/^www\./, '');
  const perms = state.sitePermissions;
  shieldsPerms.hidden = perms.length === 0;
  shieldsPermList.replaceChildren(...perms.map((perm) => make('li', perm.decision === 'allow' ? 'is-allowed' : 'is-blocked', `${S.permKinds[perm.kind]}: ${perm.decision === 'allow' ? S.permAllowed : S.permBlocked}`)));
  shieldsSwitch.setAttribute('aria-checked', String(active.shields));
  shieldsPop.classList.toggle('is-off', !active.shields);
  shieldsState.textContent = active.shields ? S.shieldsStateOn : S.shieldsStateOff;
  const counted = active.shields && active.blocked > 0;
  shieldsTotal.hidden = !counted;
  roll(shieldsTotal, counted ? active.blocked.toLocaleString(LOCALE) : '');
  shieldsNote.textContent = !active.shields ? S.shieldsOffNote : active.blocked === 0 ? S.shieldsCountNone : active.blocked === 1 ? S.shieldsCountOneLabel : S.shieldsCountMany;
  shieldsPrefs.hidden = !active.shields;
  for (const [key, row] of shieldRows) row.setAttribute('aria-checked', String(active.shieldPrefs[key]));
  shieldsReset.hidden = !active.shieldCustom;
  shieldsPeek.hidden = !counted;
  if (!counted && !shieldsBlocked.hidden) showBlocked(false);
  else if (!shieldsBlocked.hidden && blockedShown !== active.blocked) void fillBlocked();
  label(shields, counted ? `${S.shields}: ${active.blocked} ${active.blocked === 1 ? S.shieldsCountOneLabel : S.shieldsCountMany}` : S.shields);
}

const shieldsLink = byId<HTMLElement>('shields-link');
const shieldsLinkTitle = byId<HTMLElement>('shields-link-title');
const shieldsLinkDetail = byId<HTMLElement>('shields-link-detail');
let linkToken = 0;

function loadConnection(): void {
  const token = ++linkToken;
  const security = state?.active.security;
  shieldsLink.hidden = security !== 'secure' && security !== 'insecure';
  shieldsLink.classList.toggle('is-open', security === 'insecure');
  shieldsLinkTitle.textContent = security === 'secure' ? S.linkSecure : S.linkInsecure;
  shieldsLinkDetail.textContent = security === 'insecure' ? S.linkInsecureHint : '';
  if (security !== 'secure') return;
  void aurum.certificate().then((info) => {
    if (token !== linkToken || shieldsPop.hidden || !info) return;
    const until = info.validTo ? new Date(info.validTo).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    shieldsLinkDetail.textContent = S.linkCert(info.subject, info.issuer, until);
  });
}

function closeShields(): void {
  if (shieldsPop.hidden) return;
  shieldsPop.hidden = true;
  showBlocked(false);
  syncOverlay();
}

function openShields(): void {
  if (!shieldsPop.hidden) {
    closeShields();
    return;
  }
  closeSuggest();
  closePanel();
  closeDownloadPop();
  const rect = shields.getBoundingClientRect();
  shieldsPop.style.left = `${Math.max(8, Math.min(rect.right - 320, window.innerWidth - 328))}px`;
  shieldsPop.hidden = false;
  loadConnection();
  growFrom(shieldsPop, rect);
  syncOverlay();
  shieldsSwitch.focus();
}

function closePassword(): void {
  if (pwPop.hidden) return;
  pwPop.hidden = true;
  syncOverlay();
}

function openPassword(): void {
  const offer = state?.password;
  if (!offer) return;
  closeSuggest();
  closeShields();
  const rect = keyButton.getBoundingClientRect();
  pwPop.style.left = `${Math.max(8, Math.min(rect.right - 300, window.innerWidth - 308))}px`;
  pwPop.hidden = false;
  growFrom(pwPop, rect);
  syncOverlay();
  pwSave.focus();
}

function renderPassword(next: ShellState): void {
  const offer = next.password;
  keyButton.hidden = !offer;
  keyButton.classList.toggle('has-offer', !!offer);
  if (!offer) {
    closePassword();
    return;
  }
  pwTitle.textContent = offer.update ? S.passwordUpdateTitle : S.passwordSaveTitle;
  pwSite.textContent = offer.origin.replace(/^https?:\/\/(www\.)?/, '');
  pwUser.textContent = offer.username || S.passwordNoUser;
  pwUser.classList.toggle('is-empty', !offer.username);
  pwSave.textContent = offer.update ? S.passwordUpdate : S.passwordSave;
  if (offer.id !== shownOffer && !editing) {
    shownOffer = offer.id;
    openPassword();
  }
}

function answerPassword(choice: 'save' | 'never' | 'dismiss'): void {
  const offer = state?.password;
  closePassword();
  if (offer) aurum.passwordAnswer(offer.id, choice);
  if (offer && choice === 'save') notify(offer.update ? S.passwordUpdated : S.passwordSaved);
  if (offer && choice === 'never') notify(S.passwordNeverDone);
  aurum.focusPage();
}

async function loadPasswords(): Promise<void> {
  const seq = ++panelSeq;
  let entries: PasswordEntry[] = [];
  try {
    entries = await aurum.passwordList();
  } catch {}
  if (seq !== panelSeq || panel !== 'passwords') return;
  const query = panelSearch.value.trim().toLowerCase();
  const shown = entries.filter((entry) => !query || entry.origin.toLowerCase().includes(query) || entry.username.toLowerCase().includes(query));
  const generate = make('button', 'pw-generate', S.passwordGenerate);
  generate.type = 'button';
  generate.addEventListener('click', async () => {
    if (await aurum.passwordGenerate()) generate.textContent = S.passwordGenerated;
  });
  const rows = shown.map((entry) => {
    const row = make('div', 'row is-password');
    const text = make('div', 'row-text');
    const meta = make('div', 'row-meta', entry.username || S.passwordNoUser);
    text.append(make('div', 'row-title', entry.origin.replace(/^https?:\/\/(www\.)?/, '')), meta);
    const copy = make('button', 'tool tool-small');
    copy.type = 'button';
    copy.append(icon('copy'));
    label(copy, S.passwordCopy);
    copy.addEventListener('click', async () => {
      if (await aurum.passwordCopy(entry.id)) meta.textContent = S.passwordCopied;
    });
    const remove = make('button', 'tool tool-small');
    remove.type = 'button';
    remove.append(icon('trash'));
    label(remove, S.passwordDelete);
    remove.addEventListener('click', async () => {
      await aurum.passwordDelete(entry.id);
      void loadPasswords();
    });
    row.append(text, copy, remove);
    return row;
  });
  panelList.replaceChildren(generate, ...rows);
  panelEmpty.hidden = entries.length > 0 && shown.length > 0;
  panelEmpty.textContent = entries.length === 0 ? S.emptyPasswords : S.emptySearch;
}

function renderProgress(loading: boolean, wasLoading: boolean, sameTab: boolean): void {
  if (!sameTab) {
    progress.classList.remove('is-done', 'is-loading');
    if (loading) {
      void progress.offsetWidth;
      progress.classList.add('is-loading');
    }
    return;
  }
  if (loading && !wasLoading) {
    progress.classList.remove('is-done', 'is-loading');
    void progress.offsetWidth;
    progress.classList.add('is-loading');
  } else if (!loading && wasLoading) {
    progress.classList.remove('is-loading');
    progress.classList.add('is-done');
  }
}

function render(next: ShellState): void {
  renderPermission(next);
  renderExtensionAsk(next);
  renderPrompt(next);
  privateBadge.hidden = !next.private && !next.active.private;
  privateBadge.title = next.private ? S.privateHint : S.privateTabHint;
  body.classList.toggle('is-private', next.private);
  body.classList.toggle('is-private-tab', !next.private && next.active.private);
  newPrivate.hidden = next.private;
  byId<HTMLButtonElement>('menu-private-tab').hidden = next.private;
  byId<HTMLButtonElement>('menu-profiles').hidden = next.private;
  profileBadge.hidden = !next.profile;
  if (next.profile) {
    profileBadge.dataset.color = next.profile.color;
    profileBadgeName.textContent = next.profile.name || S.profileMain;
  }
  const previous = state;
  paintTheme(next);
  renderTabs(next);
  state = next;
  const active = next.active;

  if (next.welcome && !welcomeOpen) openWelcome();
  body.classList.toggle('is-collapsed', next.collapsed && !peeking);
  body.classList.toggle('is-dense', next.dense);
  body.classList.toggle('is-lean', next.lean);
  if (tabsTop !== next.tabsTop) {
    tabsTop = next.tabsTop;
    body.classList.toggle('is-top', tabsTop);
    tabList.setAttribute('aria-orientation', tabsTop ? 'horizontal' : 'vertical');
    tabList.scrollTo(0, 0);
  }
  if (peeking && !next.collapsed) {
    window.clearTimeout(peekTimer);
    setPeek(false);
  }
  body.classList.toggle('is-compact', next.compact);
  setCustomEngines(next.customEngines);
  if (setKeyOverrides(next.keys)) refreshKeys();
  renderUpdate(next);
  splitGrip.hidden = !next.splitGap;
  if (next.splitGap) {
    splitGrip.style.left = `${next.splitGap.x}px`;
    splitGrip.setAttribute('aria-valuenow', String(Math.round(((next.splitGap.x - next.splitGap.left) / Math.max(1, next.splitGap.width - 6)) * 100)));
  }
  splitBar.hidden = !next.splitBar;
  if (next.splitBar) {
    splitBar.style.left = `${next.splitBar.x}px`;
    splitBar.style.width = `${next.splitBar.width}px`;
  }
  renderMedia(next.media);
  const extensionsBefore = previous?.extensions ? previous.extensions.map((item) => item.id).join() : null;
  if (previous?.extensionTab !== next.extensionTab || extensionsBefore !== (next.extensions ? next.extensions.map((item) => item.id).join() : null)) refreshExtensionActions();
  renderExtensions();
  label(collapse, next.collapsed ? S.expand : S.collapse, 'Strg+B');
  back.disabled = !active.canGoBack;
  forward.disabled = !active.canGoForward;
  reloadIcon.toggleAttribute('hidden', active.loading);
  stopIcon.toggleAttribute('hidden', !active.loading);
  label(reload, active.loading ? S.stop : S.reload, active.loading ? 'Esc' : 'F5');
  document.title = active.title || active.host || S.newTab;
  renderDownloadButton(next.downloads);
  const newest = next.downloads[0];
  if (previous && newest && !previous.downloads.some((item) => item.id === newest.id) && panel !== 'downloads' && dlPop.hidden) {
    if (editing) notify(S.downloadStarted);
    else openDownloadPop(true);
  }
  if (!dlPop.hidden) renderDownloadPop(next.downloads);

  renderDownloadMarker();

  if (previous && previous.activeId !== next.activeId) {
    if (editing) {
      input.value = active.displayUrl;
      input.select();
    }
    closeSuggest();
    closeShields();
  }
  renderAddress();
  renderShields();
  renderPassword(next);
  renderProgress(active.loading, previous?.active.loading ?? false, previous?.activeId === next.activeId);
  if (panel === 'downloads') renderDownloads(next.downloads);
  remote.hidden = next.mcp !== 'connected';
  remote.title = S.mcpBadgeHint;
}

function looksLikeAddress(text: string): boolean {
  return !/\s/.test(text) && (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^[^/]+\.[a-z]{2,}(?:[:/?#]|$)/i.test(text) || /^localhost(?:[:/]|$)/i.test(text));
}

function closeSuggest(): void {
  suggestSeq++;
  suggestions = [];
  suggestBox.hidden = true;
  suggestBox.replaceChildren();
  input.setAttribute('aria-expanded', 'false');
  syncOverlay();
}

function paintSelection(): void {
  Array.from(suggestBox.children).forEach((row, index) => {
    row.classList.toggle('is-selected', index === selected);
    row.setAttribute('aria-selected', String(index === selected));
  });
}

function choose(index: number): void {
  const item = suggestions[index];
  if (!item) return;
  const text = typedText;
  input.blur();
  if (item.kind === 'calc') {
    aurum.copyText(item.url);
    notify(S.calcCopied);
    aurum.focusPage();
  } else if (item.kind === 'search') aurum.navigate(text);
  else aurum.openUrl(item.url, false);
}

function showSuggest(items: SuggestionItem[]): void {
  suggestions = items;
  selected = 0;
  const rect = form.getBoundingClientRect();
  const text = typedText.trim();
  const keyword = keywordSearch(text);
  const engine = keyword?.engine ?? findEngine(state?.engine) ?? ENGINES[0]!;
  const address = !keyword && looksLikeAddress(text);
  suggestBox.style.left = `${rect.left}px`;
  suggestBox.style.width = `${rect.width}px`;
  suggestBox.replaceChildren(
    ...items.map((item, index) => {
      const row = make('div', 'suggest-row');
      row.setAttribute('role', 'option');
      const kind = item.kind === 'calc' ? 'copy' : item.kind === 'bookmark' ? 'star' : item.kind === 'history' ? 'clock' : address ? 'globe' : 'search';
      if (item.kind === 'calc') row.classList.add('is-calc');
      const box = make('span', 'icon');
      box.append(icon(kind));
      const title = item.kind === 'calc' ? item.title : item.kind === 'search' && !address ? S.searchWith(keyword?.query ?? text, engine.name) : item.title || hostOf(item.url);
      const main = make('span', 'suggest-main', title);
      row.append(box, main);
      if (item.kind === 'calc') {
        row.append(make('span', 'suggest-meta', S.calcCopy));
      } else if (item.kind !== 'search' || address) {
        const meta = item.kind === 'search' ? S.suggestOpen : item.url.replace(/^https?:\/\/(www\.)?/, '');
        row.append(make('span', 'suggest-meta', meta));
      }
      row.addEventListener('mousedown', (event) => {
        event.preventDefault();
        choose(index);
      });
      return row;
    }),
  );
  if (text && !address && !keyword) {
    const chips = make('div', 'suggest-chips');
    chips.append(make('span', 'suggest-chips-label', S.searchAlso));
    for (const id of QUICK_ENGINES) {
      const engine = findEngine(id);
      if (!engine || engine.id === state?.engine) continue;
      const chip = make('button', engine.ai ? 'chip-engine is-ai' : 'chip-engine', engine.name);
      chip.type = 'button';
      chip.addEventListener('mousedown', (event) => {
        event.preventDefault();
        input.blur();
        aurum.searchWith(engine.id, text);
      });
      chips.append(chip);
    }
    suggestBox.append(chips);
  }
  suggestBox.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  paintSelection();
  syncOverlay();
}

async function requestSuggest(): Promise<void> {
  const text = input.value.trim();
  typedText = input.value;
  if (!text) {
    closeSuggest();
    return;
  }
  const seq = ++suggestSeq;
  let found: SuggestionItem[] = [];
  try {
    found = await aurum.suggest(text);
  } catch {}
  if (seq !== suggestSeq || !editing) return;
  const typed = typedText;
  const sum = calculate(text, LOCALE);
  const calcRow: SuggestionItem[] = sum ? [{ url: sum.unit ? sum.text : String(Math.round(sum.value * 1e10) / 1e10), title: `= ${sum.text}`, kind: 'calc' }] : [];
  showSuggest([{ url: '', title: text, kind: 'search' }, ...calcRow, ...found]);
  const lead = found[0];
  if (lead && hostOf(lead.url).toLowerCase().startsWith(text.toLowerCase())) aurum.preconnect(lead.url);
  else if (looksLikeAddress(text) && !/\s/.test(text)) aurum.preconnect(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  if (!deleting && input.value === typed && !/[\s/]/.test(typed)) {
    const lower = typed.toLowerCase();
    const hit = found.find((item) => hostOf(item.url).toLowerCase().startsWith(lower));
    if (hit) {
      const host = hostOf(hit.url);
      input.value = typed + host.slice(typed.length);
      input.setSelectionRange(typed.length, input.value.length);
    }
  }
}

function applyDock(width: number): void {
  panelBox.style.setProperty('--dock', `${width}px`);
  aurum.setDock(width);
}

function closePanel(): void {
  if (panel === null) return;
  if (DOCKED.has(panel)) applyDock(0);
  panelBox.classList.remove('is-docked');
  panel = null;
  panelSeq++;
  panelBox.hidden = true;
  panelList.replaceChildren();
  panelDownloadNodes.clear();
  syncOverlay();
  renderDownloadMarker();
  markPanel();
}

function renderDownloadMarker(): void {
  const unseen = !!state?.downloadsUnseen && panel !== 'downloads' && dlPop.hidden === true;
  openDownloads.classList.toggle('has-news', unseen);
  dlButton.classList.toggle('has-news', unseen && !dlButton.classList.contains('is-active'));
  menuToggle.classList.toggle('has-news', unseen && dlButton.hidden === true);
}

const DAY_MS = 86400000;
const POP_LIMIT = 6;
let liveIds = new Set<number>();
let finishTimer = 0;
let popTimer = 0;

function isLive(item: DownloadState): boolean {
  return item.phase === 'progress' || item.phase === 'paused' || item.phase === 'interrupted';
}

function recentDownloads(items: DownloadState[]): DownloadState[] {
  const now = Date.now();
  return items.filter((item) => isLive(item) || now - item.time < DAY_MS);
}

const DL_SHOW_MS = 600000;
let dlHideTimer = 0;

function renderDownloadButton(items: DownloadState[]): void {
  const now = Date.now();
  const fresh = items.filter((item) => !item.missing && !isLive(item) && now - item.time < DL_SHOW_MS);
  dlButton.hidden = !items.some(isLive) && fresh.length === 0 && !state?.downloadsUnseen && dlPop.hidden;
  window.clearTimeout(dlHideTimer);
  if (fresh.length > 0) {
    const expiry = Math.min(...fresh.map((item) => item.time + DL_SHOW_MS));
    dlHideTimer = window.setTimeout(() => {
      if (state) renderDownloadButton(state.downloads);
      renderDownloadMarker();
    }, Math.max(1000, expiry - now + 50));
  }
  const live = items.filter(isLive);
  const running = live.filter((item) => item.phase === 'progress');
  const known = live.filter((item) => item.total > 0);
  const total = known.reduce((sum, item) => sum + item.total, 0);
  const received = known.reduce((sum, item) => sum + Math.min(item.received, item.total), 0);
  const share = total > 0 ? received / total : 0;
  const finished = items.some((item) => liveIds.has(item.id) && item.phase === 'done');
  liveIds = new Set(live.map((item) => item.id));
  if (finished && live.length === 0) {
    dlButton.classList.add('is-finished');
    window.clearTimeout(finishTimer);
    finishTimer = window.setTimeout(() => dlButton.classList.remove('is-finished'), 1600);
  } else if (live.length > 0) {
    dlButton.classList.remove('is-finished');
  }
  dlButton.classList.toggle('is-active', live.length > 0);
  dlButton.classList.toggle('is-paused', live.length > 0 && running.length === 0);
  dlButton.classList.toggle('is-pending', running.length > 0 && total === 0);
  dlArc.style.strokeDashoffset = String(100 - Math.round(share * 1000) / 10);
  const percent = Math.floor(share * 100);
  dlButton.dataset.progress = live.length > 0 && total > 0 ? String(percent) : '';
  label(dlButton, live.length > 0 && total > 0 ? `${S.downloads}, ${percent} %` : S.downloads, S.downloadsKeys);
}

function renderDownloadPop(items: DownloadState[]): void {
  const recent = recentDownloads(items).filter((item) => !item.missing).slice(0, POP_LIMIT);
  dlPopClear.hidden = !recent.some((item) => !isLive(item));
  if (recent.length === 0) {
    closeDownloadPop();
    return;
  }
  syncDownloadList(dlPopList, recent, popDownloadNodes, true);
}

function closeAfter(ms: number): void {
  window.clearTimeout(popTimer);
  popTimer = window.setTimeout(() => {
    if (dlPop.hidden) return;
    if (dlPop.matches(':hover') || dlPop.contains(document.activeElement)) closeAfter(1500);
    else closeDownloadPop();
  }, ms);
}

function openDownloadPop(auto: boolean): void {
  if (!state || dlButton.hidden) return;
  setMenuOpen(false);
  closeSuggest();
  closePanel();
  closeShields();
  closePassword();
  const rect = dlButton.getBoundingClientRect();
  dlPop.style.left = `${Math.max(8, Math.min(rect.right - 340, window.innerWidth - 348))}px`;
  dlPop.hidden = false;
  growFrom(dlPop, rect);
  dlButton.setAttribute('aria-expanded', 'true');
  renderDownloadPop(state.downloads);
  aurum.downloadsSeen();
  renderDownloadMarker();
  syncOverlay();
  window.clearTimeout(popTimer);
  if (auto) closeAfter(5000);
  else (dlPopList.querySelector<HTMLElement>('.row') ?? dlPopAll).focus();
}

function closeDownloadPop(): void {
  if (dlPop.hidden) return;
  window.clearTimeout(popTimer);
  dlPop.hidden = true;
  dlButton.setAttribute('aria-expanded', 'false');
  if (state) renderDownloadButton(state.downloads);
  syncOverlay();
  renderDownloadMarker();
}

function markPanel(): void {
  openBookmarks.classList.toggle('is-open', panel === 'bookmarks');
  sideBookmarks.classList.toggle('is-open', panel === 'bookmarks');
  openHistory.classList.toggle('is-open', panel === 'history');
  openDownloads.classList.toggle('is-open', panel === 'downloads');
  openPasswords.classList.toggle('is-open', panel === 'passwords');
}

function dayLabel(time: number): string {
  const date = new Date(time);
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= start) return S.today;
  if (time >= start - 86400000) return S.yesterday;
  return date.toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
}

function bookmarkIcon(entry: ListEntry): HTMLElement {
  const box = make('span', 'row-icon');
  box.setAttribute('aria-hidden', 'true');
  box.append(icon('globe'));
  box.dataset.url = entry.url;
  showIcon(box, entry.icon);
  return box;
}

function showIcon(box: HTMLElement, source: string | null | undefined): void {
  if (!source?.startsWith('data:image/') || box.querySelector('img')) return;
  const image = make('img', '');
  image.alt = '';
  image.addEventListener('load', () => {
    fitIcon(image);
    box.replaceChildren(image);
  }, { once: true });
  image.src = source;
}

function lateIcons(): void {
  for (const wait of [900, 3000]) {
    window.setTimeout(async () => {
      const open = [...panelList.querySelectorAll<HTMLElement>('.row-icon')].filter((box) => !box.querySelector('img'));
      if (panel !== 'bookmarks' || open.length === 0) return;
      const known = new Map((await aurum.list('bookmarks', '')).map((entry) => [entry.url, entry.icon]));
      for (const box of open) showIcon(box, known.get(box.dataset.url ?? ''));
    }, wait);
  }
}

function renderFolders(folders: string[]): void {
  const tops = [...new Set(folders.map((folder) => folder.split('/')[0]!))];
  if (bookmarkFolder !== null && !tops.includes(bookmarkFolder)) bookmarkFolder = null;
  panelFolders.hidden = panel !== 'bookmarks' || tops.length < 2;
  panelFolders.replaceChildren(...[null, ...tops].map((folder) => {
    const chip = make('button', 'folder-chip', folder ?? S.bookmarkAll);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(bookmarkFolder === folder));
    chip.addEventListener('click', () => {
      bookmarkFolder = folder;
      void loadPanel();
    });
    return chip;
  }));
}

function renderEntries(kind: 'history' | 'bookmarks', all: ListEntry[], query: string): void {
  panelList.replaceChildren();
  const active = state?.active;
  panelAdd.hidden = kind !== 'bookmarks' || !active || active.bookmarked || !/^https?:/i.test(active.url);
  if (kind === 'bookmarks') renderFolders([...new Set(all.map((entry) => entry.folder ?? '').filter(Boolean))]);
  const entries = kind === 'bookmarks' && bookmarkFolder !== null ? all.filter((entry) => (entry.folder ?? '').split('/')[0] === bookmarkFolder) : all;
  panelEmpty.hidden = entries.length > 0;
  panelEmpty.textContent = query ? S.emptySearch : kind === 'history' ? S.emptyHistory : S.emptyBookmarks;
  let lastDay = '';
  const foldered = kind === 'bookmarks' && entries.some((entry) => entry.folder);
  let lastFolder: string | null = null;
  const folders = [...new Set(all.map((entry) => entry.folder ?? '').filter(Boolean))];
  for (const entry of entries) {
    if (foldered && (entry.folder ?? '') !== lastFolder) {
      lastFolder = entry.folder ?? '';
      panelList.append(make('div', 'panel-day panel-folder', lastFolder ? lastFolder.split('/').join(' / ') : S.noFolder));
    }
    if (kind === 'history') {
      const day = dayLabel(entry.time);
      if (day !== lastDay) {
        lastDay = day;
        panelList.append(make('div', 'panel-day', day));
      }
    }
    const row = make('div', kind === 'bookmarks' ? 'row row-mark' : 'row');
    row.tabIndex = 0;
    if (kind === 'bookmarks') {
      row.title = entry.url;
      row.append(bookmarkIcon(entry));
    }
    const text = make('div', 'row-text');
    const time = kind === 'history' ? `${new Date(entry.time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}, ` : '';
    text.append(make('div', 'row-title', entry.title || hostOf(entry.url)), make('div', 'row-meta', kind === 'bookmarks' ? hostOf(entry.url).replace(/^www\./, '') : `${time}${entry.url.replace(/^https?:\/\/(www\.)?/, '')}`));
    const remove = make('button', 'tool tool-small');
    remove.type = 'button';
    remove.append(icon('close'));
    label(remove, S.remove);
    remove.addEventListener('click', async (event) => {
      event.stopPropagation();
      await aurum.removeEntry(kind, entry.url);
      void loadPanel();
    });
    const go = (inNewTab: boolean) => {
      if (row.classList.contains('is-editing')) return;
      closePanel();
      aurum.openUrl(entry.url, inNewTab);
    };
    row.addEventListener('click', (event) => go(event.ctrlKey));
    row.addEventListener('auxclick', (event) => {
      if (event.button === 1) go(true);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target === row) go(event.ctrlKey);
    });
    row.append(text);
    if (kind === 'bookmarks') {
      const pin = make('button', 'tool tool-small row-pin');
      pin.type = 'button';
      pin.append(icon('pin'));
      label(pin, S.bookmarkPin);
      pin.addEventListener('click', (event) => {
        event.stopPropagation();
        closePanel();
        aurum.openPinned(entry.url);
      });
      row.append(pin);
      const edit = make('button', 'tool tool-small row-edit-button');
      edit.type = 'button';
      edit.append(icon('edit'));
      label(edit, S.bookmarkEdit);
      edit.addEventListener('click', (event) => {
        event.stopPropagation();
        editBookmark(row, entry, folders);
      });
      row.append(edit);
    }
    row.append(remove);
    panelList.append(row);
  }
  if (panelFresh) {
    panelFresh = false;
    stagger(panelList.children, 12);
  }
}

function editBookmark(row: HTMLElement, entry: ListEntry, folders: string[]): void {
  if (row.classList.contains('is-editing')) return;
  const kept = [...row.children];
  const form = make('form', 'row-edit');
  const fields = make('div', 'row-fields');
  const name = make('input', 'row-input');
  name.type = 'text';
  name.name = 'title';
  name.value = entry.title;
  name.placeholder = S.bookmarkName;
  name.spellcheck = false;
  name.setAttribute('aria-label', S.bookmarkName);
  const folder = make('input', 'row-input');
  folder.type = 'text';
  folder.name = 'folder';
  folder.value = entry.folder ?? '';
  folder.placeholder = S.bookmarkFolder;
  folder.spellcheck = false;
  folder.setAttribute('aria-label', S.bookmarkFolder);
  const options = make('datalist', '');
  options.id = 'bookmark-folders';
  for (const item of folders) {
    const option = document.createElement('option');
    option.value = item;
    options.append(option);
  }
  folder.setAttribute('list', options.id);
  fields.append(name, folder, options);
  const save = make('button', 'tool tool-small');
  save.type = 'submit';
  save.append(icon('check'));
  label(save, S.bookmarkSave);
  const cancel = make('button', 'tool tool-small');
  cancel.type = 'button';
  cancel.append(icon('close'));
  label(cancel, S.bookmarkCancel);
  const close = (): void => {
    row.classList.remove('is-editing');
    row.replaceChildren(...kept);
    row.focus();
  };
  cancel.addEventListener('click', (event) => {
    event.stopPropagation();
    close();
  });
  form.addEventListener('click', (event) => event.stopPropagation());
  form.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await aurum.editBookmark(entry.url, name.value, folder.value);
    void loadPanel();
  });
  form.append(fields, save, cancel);
  row.classList.add('is-editing');
  row.replaceChildren(form);
  name.focus();
  name.select();
}

function formatBytes(bytes: number): string {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1).replace('.', ',')} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSpeed(bytes: number): string {
  return `${formatBytes(bytes)}/s`;
}

function formatLeft(seconds: number): string {
  if (seconds < 60) return `${S.downloadLeft} ${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 3600) return `${S.downloadLeft} ${Math.round(seconds / 60)} min`;
  const hours = Math.floor(seconds / 3600);
  return `${S.downloadLeft} ${hours} h ${Math.round((seconds - hours * 3600) / 60)} min`;
}

function downloadStatus(item: DownloadState): string {
  const amount = item.total > 0 ? `${formatBytes(item.received)} ${S.downloadOf} ${formatBytes(item.total)}` : item.received > 0 ? formatBytes(item.received) : '';
  if (item.phase === 'done') return item.missing ? S.downloadMissing : `${S.downloadDone}, ${formatBytes(item.received)}`;
  if (item.phase === 'failed') return S.downloadFailed;
  if (item.phase === 'cancelled') return S.downloadCancelled;
  if (item.phase === 'paused') return [S.downloadPaused, amount].filter(Boolean).join(' \u00b7 ');
  if (item.phase === 'interrupted') return [S.downloadInterrupted, amount].filter(Boolean).join(' \u00b7 ');
  if (!amount) return S.downloadWaiting;
  const parts = [amount];
  if (item.speed > 0) {
    parts.push(formatSpeed(item.speed));
    if (item.total > item.received) parts.push(formatLeft((item.total - item.received) / item.speed));
  }
  return parts.join(' \u00b7 ');
}

interface DownloadNode {
  row: HTMLElement;
  badge: HTMLImageElement;
  badgeKey: string;
  title: HTMLElement;
  meta: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  actions: HTMLSpanElement;
  key: string;
}

const panelDownloadNodes = new Map<number, DownloadNode>();
const popDownloadNodes = new Map<number, DownloadNode>();

function downloadActions(item: DownloadState, compact: boolean): [IconName, string, DownloadAction][] {
  const live = isLive(item);
  const list: [IconName, string, DownloadAction][] = [];
  if (item.phase === 'progress') list.push(['pause', S.downloadPause, 'pause']);
  if (item.phase === 'paused' || item.phase === 'interrupted') list.push(['play', S.downloadResume, 'resume']);
  if (item.phase === 'done' && !item.missing) {
    if (item.openable && !compact) list.push(['open', S.downloadOpen, 'open']);
    list.push(['folder', S.downloadShow, 'show']);
  }
  if (!live && (item.retryable || item.missing)) list.push(['retry', S.downloadRetry, 'retry']);
  if (live) list.push(['close', S.downloadCancel, 'cancel']);
  else if (!compact) list.push(['close', S.remove, 'remove']);
  return list;
}

function downloadNode(id: number, compact: boolean): DownloadNode {
  const row = make('div', 'row is-download');
  row.dataset.download = String(id);
  const text = make('div', 'row-text');
  const title = make('div', 'row-title');
  const meta = make('div', 'row-meta');
  const bar = make('div', 'row-bar');
  const fill = make('span', '');
  bar.append(fill);
  text.append(title, meta, bar);
  const actions = make('span', 'row-actions');
  const badge = make('img', 'dl-badge');
  badge.alt = '';
  badge.draggable = false;
  if (compact) {
    row.tabIndex = 0;
    const openFile = () => {
      const item = state?.downloads.find((entry) => entry.id === id);
      if (!item || item.phase !== 'done' || item.missing) return;
      aurum.downloadAction(id, item.openable ? 'open' : 'show');
      closeDownloadPop();
    };
    row.addEventListener('click', (event) => {
      if (!(event.target as Element).closest('button')) openFile();
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target === row) openFile();
    });
  }
  row.append(badge, text, actions);
  return { row, badge, badgeKey: '', title, meta, bar, fill, actions, key: '' };
}

function updateDownloadNode(node: DownloadNode, item: DownloadState, compact: boolean): void {
  const cls = `row is-download is-${item.phase}${item.missing ? ' is-missing' : ''}${compact ? ' is-compact' : ''}`;
  if (node.row.className !== cls) node.row.className = cls;
  if (node.title.textContent !== item.name) {
    node.title.textContent = item.name;
    node.title.title = item.name;
  }
  const badgeKey = `${item.name}/${item.phase === 'done'}`;
  if (node.badgeKey !== badgeKey) {
    node.badgeKey = badgeKey;
    void aurum.downloadIcon(item.id).then((src) => {
      if (src && node.badgeKey === badgeKey) node.badge.src = src;
    }, () => {});
  }
  const status = downloadStatus(item);
  if (node.meta.textContent !== status) node.meta.textContent = status;
  const showBar = isLive(item) && item.total > 0;
  node.bar.hidden = !showBar;
  if (showBar) node.fill.style.width = `${Math.min(100, (item.received / item.total) * 100).toFixed(1)}%`;
  const actions = downloadActions(item, compact);
  const key = actions.map((entry) => entry[2]).join(',');
  if (key === node.key) return;
  node.key = key;
  node.actions.replaceChildren(
    ...actions.map(([name, text, what]) => {
      const button = make('button', 'tool tool-small');
      button.type = 'button';
      button.dataset.action = what;
      button.append(icon(name));
      label(button, text);
      button.addEventListener('click', () => aurum.downloadAction(item.id, what));
      return button;
    }),
  );
}

function syncDownloadList(list: HTMLElement, items: DownloadState[], nodes: Map<number, DownloadNode>, compact: boolean): void {
  const keep = new Set(items.map((item) => item.id));
  for (const id of nodes.keys()) if (!keep.has(id)) nodes.delete(id);
  const rows = items.map((item) => {
    let node = nodes.get(item.id);
    if (!node) {
      node = downloadNode(item.id, compact);
      nodes.set(item.id, node);
    }
    updateDownloadNode(node, item, compact);
    return node.row;
  });
  const current = list.children;
  if (current.length !== rows.length || rows.some((row, index) => current[index] !== row)) list.replaceChildren(...rows);
}

function renderDownloads(items: DownloadState[]): void {
  panelEmpty.hidden = items.length > 0;
  panelEmpty.textContent = S.emptyDownloads;
  syncDownloadList(panelList, items, panelDownloadNodes, false);
}

async function loadPanel(): Promise<void> {
  if (panel === 'passwords') {
    void loadPasswords();
    return;
  }
  if (panel === null || panel === 'downloads') return;
  const kind = panel;
  const query = panelSearch.value.trim();
  const seq = ++panelSeq;
  let entries: ListEntry[] = [];
  const skeleton = window.setTimeout(() => {
    if (seq !== panelSeq || panel !== kind) return;
    panelEmpty.hidden = true;
    panelList.replaceChildren(...Array.from({ length: 7 }, () => {
      const row = make('div', 'skeleton-row');
      row.append(make('span', 'skeleton-icon'), make('span', 'skeleton-line'));
      return row;
    }));
  }, 120);
  try {
    entries = await aurum.list(kind, query);
  } catch {}
  window.clearTimeout(skeleton);
  if (seq === panelSeq && panel === kind) renderEntries(kind, entries, query);
}

function openPanel(kind: PanelKind): void {
  setMenuOpen(false);
  if (panel === kind) {
    closePanel();
    return;
  }
  closeSuggest();
  closeDownloadPop();
  panel = kind;
  panelFresh = true;
  panelTitle.textContent = kind === 'history' ? S.history : kind === 'bookmarks' ? S.bookmarks : kind === 'passwords' ? S.passwords : S.downloads;
  panelSearch.hidden = kind === 'downloads';
  markPanel();
  panelSearch.value = '';
  panelSearch.placeholder = kind === 'history' ? S.searchHistory : kind === 'passwords' ? S.searchPasswords : S.searchBookmarks;
  panelSearch.setAttribute('aria-label', panelSearch.placeholder);
  panelList.replaceChildren();
  panelEmpty.hidden = true;
  panelBox.dataset.kind = kind;
  panelAdd.hidden = true;
  panelFolders.hidden = true;
  bookmarkFolder = null;
  const docked = DOCKED.has(kind);
  panelBox.classList.toggle('is-docked', docked);
  panelFolder.hidden = kind !== 'downloads';
  panelClear.hidden = kind !== 'downloads';
  panelBox.hidden = false;
  applyDock(docked ? dockWidth : 0);
  syncOverlay();
  if (kind === 'passwords') {
    void loadPasswords();
    panelSearch.focus();
  } else if (kind === 'downloads') {
    aurum.downloadsSeen();
    renderDownloadMarker();
    renderDownloads(state?.downloads ?? []);
    panelClose.focus();
  } else {
    void loadPanel();
    panelSearch.focus();
    if (kind === 'bookmarks') lateIcons();
  }
}

function closeFind(): void {
  if (findForm.hidden) return;
  findForm.hidden = true;
  findInput.value = '';
  findCount.textContent = '';
  syncOverlay();
}

function openFind(): void {
  setMenuOpen(false);
  closeSuggest();
  closePanel();
  closeShields();
  closeDownloadPop();
  findForm.hidden = false;
  syncOverlay();
  findInput.focus();
  findInput.select();
  if (findInput.value) aurum.find(findInput.value, true, false);
}

let updateItem: HTMLButtonElement | null = null;
let updateRule: HTMLDivElement | null = null;

function renderUpdate(next: ShellState): void {
  const update = next.update;
  const shown = update.phase === 'available' || update.phase === 'downloading' || update.phase === 'installing';
  menuToggle.classList.toggle('has-update', shown);
  if (!shown) {
    updateItem?.remove();
    updateRule?.remove();
    updateItem = null;
    updateRule = null;
    return;
  }
  if (!updateItem) {
    updateItem = make('button', 'menu-action menu-update');
    updateItem.type = 'button';
    updateItem.id = 'menu-update';
    updateItem.tabIndex = -1;
    updateItem.setAttribute('role', 'menuitem');
    updateItem.append(icon('download'), make('span', ''));
    updateItem.addEventListener('click', () => {
      setMenuOpen(false);
      aurum.command('update');
    });
    updateRule = make('div', 'menu-rule');
    updateRule.setAttribute('role', 'separator');
    appMenu.prepend(updateItem, updateRule);
  }
  const version = update.version ?? '';
  const text = update.phase === 'downloading' ? S.updateDownloading(Math.round(update.progress * 100)) : update.phase === 'installing' ? S.updateInstalling : update.installable ? S.updateMenu(version) : S.updateMenuPage(version);
  const span = updateItem.lastElementChild as HTMLElement;
  if (span.textContent !== text) span.textContent = text;
  updateItem.disabled = update.phase !== 'available';
}

function setMenuOpen(open: boolean): void {
  if (appMenu.hidden === !open) return;
  if (open) {
    closeSuggest();
    closePanel();
    closeShields();
    closePassword();
    closeDownloadPop();
  }
  menuToggle.setAttribute('aria-expanded', String(open));
  if (open) placeMenu();
  appMenu.hidden = !open;
  if (open) {
    growFrom(appMenu, menuToggle.getBoundingClientRect());
    stagger(appMenu.querySelectorAll('.menu-action, .menu-zoom'), 14);
  }
  syncOverlay();
  if (open) menuTab.focus();
}

function placeMenu(): void {
  const rect = menuToggle.getBoundingClientRect();
  const width = appMenu.offsetWidth || 300;
  const left = rect.right - width >= 8 ? rect.right - width : Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  appMenu.style.left = `${Math.round(left)}px`;
  appMenu.style.top = `${Math.round(rect.bottom + 6)}px`;
}

window.addEventListener('resize', () => {
  if (!appMenu.hidden) placeMenu();
});

menuToggle.addEventListener('click', () => {
  setMenuOpen(appMenu.hidden === true);
  if (appMenu.hidden) menuToggle.focus();
});
menuToggle.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  setMenuOpen(true);
  if (event.key === 'ArrowUp') openSettings.focus();
  else menuTab.focus();
});
appMenu.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') event.preventDefault();
    setMenuOpen(false);
    menuToggle.focus();
    return;
  }
  const items = Array.from(appMenu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(index + step + items.length) % items.length]?.focus();
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    (event.key === 'Home' ? items[0] : items.at(-1))?.focus();
  }
});

collapse.addEventListener('click', () => {
  window.clearTimeout(peekTimer);
  const next = !(state?.collapsed ?? false);
  if (next) setPeek(false);
  aurum.setCollapsed(next);
});
mediaButton.append(icon('music'));
label(mediaButton, S.mediaTitle);
byId<HTMLElement>('media-title').textContent = S.mediaTitle;
mediaButton.addEventListener('click', () => (mediaPop.hidden ? openMedia() : closeMedia()));
mediaPop.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeMedia();
    mediaButton.focus();
  }
});
byId<HTMLElement>('switcher-title').textContent = S.switcherTitle;
dlPopClear.append(icon('trash'));
label(dlPopClear, S.downloadsClear);
newTab.addEventListener('click', () => aurum.newTab());
openBookmarks.addEventListener('click', () => openPanel('bookmarks'));
openHistory.addEventListener('click', () => openPanel('history'));
openDownloads.addEventListener('click', () => openPanel('downloads'));
dlButton.addEventListener('click', () => (dlPop.hidden ? openDownloadPop(false) : closeDownloadPop()));
dlPopAll.addEventListener('click', () => openPanel('downloads'));
dlPopClear.addEventListener('click', () => {
  for (const item of state?.downloads ?? []) if (!isLive(item)) aurum.downloadAction(item.id, 'remove');
  closeDownloadPop();
  aurum.focusPage();
});
dlPop.addEventListener('pointerenter', () => window.clearTimeout(popTimer));
dlPop.addEventListener('pointerleave', () => {
  if (!dlPop.contains(document.activeElement)) closeAfter(1500);
});
dlPop.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeDownloadPop();
    dlButton.focus();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const stops = [...Array.from(dlPopList.querySelectorAll<HTMLElement>('.row')), dlPopAll, ...(dlPopClear.hidden ? [] : [dlPopClear])];
  const at = stops.findIndex((stop) => stop === document.activeElement || stop.contains(document.activeElement));
  event.preventDefault();
  stops[(at + (event.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]?.focus();
});
openSettings.addEventListener('click', () => {
  setMenuOpen(false);
  closePanel();
  aurum.openSettings();
});
openPasswords.addEventListener('click', () => openPanel('passwords'));
keyButton.addEventListener('click', () => (pwPop.hidden ? openPassword() : closePassword()));
pwSave.addEventListener('click', () => answerPassword('save'));
pwLater.addEventListener('click', () => answerPassword('dismiss'));
pwNever.addEventListener('click', () => answerPassword('never'));
pwPop.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closePassword();
  aurum.focusPage();
});
aurum.onGroupEdit((id) => {
  requestAnimationFrame(() => editGroup(id));
});
tabList.addEventListener('wheel', (event) => {
  if (!tabsTop || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
  event.preventDefault();
  tabList.scrollLeft += event.deltaY;
}, { passive: false });
tabList.addEventListener('dblclick', (event) => {
  if (event.target === tabList) aurum.newTab();
});
document.addEventListener('pointermove', (event) => moveTabDrag(event));
document.addEventListener('pointerup', (event) => endTabDrag(event, true));
document.addEventListener('pointercancel', (event) => endTabDrag(event, false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && tabDrag?.active) {
    event.preventDefault();
    endTabDrag(null, false);
  }
}, true);
back.addEventListener('click', () => aurum.back());
forward.addEventListener('click', () => aurum.forward());
reload.addEventListener('click', () => (state?.active.loading ? aurum.stop() : aurum.reload()));
zoom.addEventListener('click', () => aurum.resetZoom());
bookmark.addEventListener('click', () => aurum.toggleBookmark());
readerButton.addEventListener('click', () => aurum.command('reader'));
translateButton.addEventListener('click', () => aurum.command('translate'));
shields.addEventListener('click', openShields);
shieldsPopupOpen.addEventListener('click', () => {
  closeShields();
  aurum.openBlockedPopup();
});
shieldsSwitch.addEventListener('click', () => {
  if (state) aurum.setShields(!state.active.shields);
});
shieldsPop.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closeShields();
  aurum.focusPage();
});
scrim.addEventListener('mousedown', () => {
  setMenuOpen(false);
  closeSuggest();
  closePanel();
  closeShields();
  closePassword();
  closeDownloadPop();
  closeMedia();
  closeExtensions();
  input.blur();
  aurum.focusPage();
});
panelClose.addEventListener('click', () => {
  closePanel();
  aurum.focusPage();
});
panelSearch.addEventListener('input', () => void loadPanel());
panelFolder.append(icon('folder'));
label(panelFolder, S.downloadsFolder);
panelFolder.addEventListener('click', () => aurum.command('downloads-folder'));
panelClear.append(icon('trash'));
label(panelClear, S.downloadsClear);
panelClear.addEventListener('click', () => {
  for (const item of state?.downloads ?? []) if (!isLive(item)) aurum.downloadAction(item.id, 'remove');
});
label(panelGrip as unknown as HTMLButtonElement, S.panelResize);
let gripFrame = 0;
const setDockWidth = (width: number, save: boolean) => {
  dockWidth = Math.round(Math.min(Math.max(width, DOCK_MIN), Math.min(DOCK_MAX, window.innerWidth - 420)));
  panelGrip.setAttribute('aria-valuenow', String(dockWidth));
  if (!gripFrame) gripFrame = requestAnimationFrame(() => {
    gripFrame = 0;
    if (panel && DOCKED.has(panel)) applyDock(dockWidth);
  });
  if (save) localStorage.setItem('aurum.dock', String(dockWidth));
};
label(splitGrip as unknown as HTMLButtonElement, S.splitResize);
splitGrip.setAttribute('aria-valuemin', '10');
splitGrip.setAttribute('aria-valuemax', '90');
const splitTo = (clientX: number) => {
  const gap = state?.splitGap;
  if (gap) aurum.setSplit((clientX - gap.left - 3) / Math.max(1, gap.width - 6));
};
const endSplitDrag = () => {
  if (!splitDragging) return;
  splitDragging = false;
  splitGrip.classList.remove('is-dragging');
  syncOverlay();
};
splitGrip.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  splitGrip.setPointerCapture(event.pointerId);
  splitDragging = true;
  splitGrip.classList.add('is-dragging');
  syncOverlay();
});
splitGrip.addEventListener('pointermove', (event) => {
  if (splitDragging && splitGrip.hasPointerCapture(event.pointerId)) splitTo(event.clientX);
});
splitGrip.addEventListener('pointerup', (event) => {
  if (splitGrip.hasPointerCapture(event.pointerId)) splitGrip.releasePointerCapture(event.pointerId);
  endSplitDrag();
});
splitGrip.addEventListener('pointercancel', endSplitDrag);
splitGrip.addEventListener('lostpointercapture', endSplitDrag);
splitGrip.addEventListener('dblclick', () => aurum.setSplit(0.5));
splitGrip.addEventListener('keydown', (event) => {
  const gap = state?.splitGap;
  if (!gap || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
  event.preventDefault();
  splitTo(gap.x + 3 + (event.key === 'ArrowLeft' ? -24 : 24));
});
panelGrip.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  panelGrip.setPointerCapture(event.pointerId);
  panelBox.classList.add('is-resizing');
});
panelGrip.addEventListener('pointermove', (event) => {
  if (panelGrip.hasPointerCapture(event.pointerId)) setDockWidth(window.innerWidth - event.clientX, false);
});
panelGrip.addEventListener('pointerup', (event) => {
  if (!panelGrip.hasPointerCapture(event.pointerId)) return;
  panelGrip.releasePointerCapture(event.pointerId);
  panelBox.classList.remove('is-resizing');
  setDockWidth(window.innerWidth - event.clientX, true);
});
panelGrip.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  setDockWidth(dockWidth + (event.key === 'ArrowLeft' ? 24 : -24), true);
});
panelBox.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closePanel();
  aurum.focusPage();
});

input.addEventListener('focus', () => {
  setMenuOpen(false);
  editing = true;
  closePanel();
  closeShields();
  closeDownloadPop();
  if (state) input.value = state.active.displayUrl;
  form.classList.remove('is-resting');
  input.select();
});
input.addEventListener('blur', () => {
  editing = false;
  closeSuggest();
  renderAddress();
});
input.addEventListener('input', (event) => {
  deleting = (event as InputEvent).inputType?.startsWith('delete') ?? false;
  void requestSuggest();
});
input.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing) {
    const inline = input.selectionStart === typedText.length && input.selectionEnd === input.value.length &&
      input.value.length > typedText.length && input.value.startsWith(typedText);
    const item = selected > 0 ? suggestions[selected] : suggestions.find(row => row.kind === 'history' || row.kind === 'bookmark');
    const value = inline ? input.value : item && (item.kind === 'history' || item.kind === 'bookmark') ? item.url : '';
    if (suggestions.length && value) {
      event.preventDefault();
      input.value = typedText = value;
      input.setSelectionRange(value.length, value.length);
      closeSuggest();
      return;
    }
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!suggestions.length) return;
    event.preventDefault();
    selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    const item = suggestions[selected];
    input.value = !item || item.kind === 'search' || item.kind === 'calc' ? typedText : item.url;
    if (item && (item.kind === 'history' || item.kind === 'bookmark')) aurum.preconnect(item.url);
    paintSelection();
    return;
  }
  if (event.key !== 'Escape') return;
  event.preventDefault();
  if (!suggestBox.hidden) {
    input.value = typedText;
    closeSuggest();
  } else if (state && input.value !== state.active.displayUrl) {
    input.value = state.active.displayUrl;
    input.select();
  } else {
    input.blur();
    aurum.focusPage();
  }
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (suggestions.length && selected > 0) {
    choose(selected);
    return;
  }
  const value = input.value.trim();
  if (!value) return;
  input.blur();
  aurum.navigate(value);
});
form.addEventListener('mousedown', (event) => {
  const target = event.target as Element;
  if (target === input || target.closest('button')) return;
  event.preventDefault();
  input.focus();
});

findInput.addEventListener('input', () => {
  if (!findInput.value) findCount.textContent = '';
  aurum.find(findInput.value, true, false);
});
findForm.addEventListener('submit', (event) => event.preventDefault());
findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (findInput.value) aurum.find(findInput.value, !event.shiftKey, true);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeFind();
    aurum.stopFind();
  }
});
findPrev.addEventListener('click', () => findInput.value && aurum.find(findInput.value, false, true));
findNext.addEventListener('click', () => findInput.value && aurum.find(findInput.value, true, true));
findClose.addEventListener('click', () => {
  closeFind();
  aurum.stopFind();
});

aurum.onState(render);
let typedAheadAt = 0;
window.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  if (!state || !state.active.url.startsWith('app://aurum/pages/start.html') || welcomeOpen || overlayOn) return;
  closeFind();
  if (!editing) input.value = '';
  editing = true;
  form.classList.remove('is-resting');
  input.focus();
  typedAheadAt = performance.now();
}, true);
aurum.onFocusAddress(() => {
  if (document.activeElement === input && performance.now() - typedAheadAt < 500) return;
  closeFind();
  input.focus();
  editing = true;
  input.value = state?.active.displayUrl ?? '';
  form.classList.remove('is-resting');
  input.select();
});
aurum.onFind((result: FindResult | null) => {
  if (!result) {
    closeFind();
    return;
  }
  if (findForm.hidden) return;
  findCount.textContent = !findInput.value ? '' : result.matches === 0 ? S.findNone : S.findCount(result.current, result.matches);
  const missed = !!findInput.value && result.matches === 0;
  if (missed && !findForm.classList.contains('is-miss')) replay(findForm, 'is-miss');
  else if (!missed) findForm.classList.remove('is-miss');
});
aurum.onPanel(openPanel);
aurum.onNotice((text, action) => notify(text, action));
aurum.onSwitcher(renderSwitcher);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (!dlPop.hidden) {
    closeDownloadPop();
    aurum.focusPage();
  } else if (!mediaPop.hidden) {
    closeMedia();
    aurum.focusPage();
  } else if (!extPop.hidden) {
    closeExtensions();
    extButton.focus();
  } else if (!extAsk.hidden) {
    event.preventDefault();
    answerExtension(false);
  }
});
side.addEventListener('pointerenter', () => {
  if (!state?.collapsed || tabDrag) return;
  window.clearTimeout(peekTimer);
  peekTimer = window.setTimeout(() => setPeek(true), 220);
});
side.addEventListener('pointerleave', () => {
  window.clearTimeout(peekTimer);
  if (peeking) peekTimer = window.setTimeout(() => setPeek(false), 120);
});
aurum.onFindOpen(openFind);
aurum.onPalette((mode) => {
  if (welcomeOpen && window.aurumWelcome?.palette()) return;
  openPalette(mode);
});
aurum.onExtensionUpdate(refreshExtensionActions);
extButton.append(icon('puzzle'));
label(extButton, S.extTitle);
extButton.addEventListener('click', () => (extPop.hidden ? openExtensions() : closeExtensions()));
byId<HTMLElement>('ext-title').textContent = S.extTitle;
extManage.textContent = S.extManage;
extManage.addEventListener('click', () => {
  closeExtensions();
  aurum.extensionsManage();
});
extStoreButton.append(icon('open'));
label(extStoreButton, S.extStore);
extStoreButton.addEventListener('click', () => {
  closeExtensions();
  aurum.extensionStore();
});
openExtensionsItem.append(icon('puzzle'), make('span', '', S.extTitle));
label(openExtensionsItem, S.extTitle);
openExtensionsItem.hidden = true;
openExtensionsItem.addEventListener('click', () => {
  setMenuOpen(false);
  openExtensions();
});
extAskAdd.textContent = S.extAdd;
extAskCancel.textContent = S.extCancel;
extAskAdd.addEventListener('click', () => answerExtension(true));
extAskCancel.addEventListener('click', () => answerExtension(false));

new PerformanceObserver((list, observer) => {
  const paint = list.getEntries().find((entry) => entry.name === 'first-contentful-paint');
  if (!paint) return;
  observer.disconnect();
  aurum.reportPaint(performance.timeOrigin + paint.startTime);
}).observe({ type: 'paint', buffered: true });

window.aurumOpenPalette = () => openPalette('all');
if (location.hash === '#welcome') openWelcome();
aurum.ready();
