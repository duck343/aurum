import { BaseWindow, ClipboardItem, Menu, WebContentsView, app, clipboard, dialog, ipcMain, nativeImage, nativeTheme, screen, shell, type Input, type IpcMainEvent, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import type { BookmarkEntry, BookmarkImport, HistoryImport, HistorySite } from '../shared/data';
import { agentDrives, releaseAgent } from './agent-pages';
import { leanMachine } from './lean';
import { parseNetscape, toNetscape } from './bookmarks-io';
import { themeColors, type Look } from '../shared/look';
import { importSources, readBrowser } from './browser-import';
import os from 'node:os';
import path from 'node:path';
import { comboOf, partsOf } from '../shared/keys';
import { PAGE_CHANNEL } from '../shared/page';
import { CHANNEL, GROUP_COLORS, SHIELD_KEYS, type ImportKind, type DownloadAction, type ExtensionInstallAsk, type GroupColor, type ListEntry, type MediaTab, type NoticeAction, type PanelKind, type SettingsState, type ShieldKey, type ShellState, type SuggestionItem, type TabGroup, type TabInfo } from '../shared/types';
import { DOWNLOAD_ACTIONS } from './downloads';
import type { Hub, HubWindow, WindowSnapshot } from './hub';
import { SLEEP_CHOICES } from '../shared/types';
import { hostMatches, hostOfSite } from '../shared/site';
import type { SiteData } from './site-data';
import { settingsDataAction } from './settings-data-actions';
import { copyDiagnostics } from './diagnostics';
import { isReaderUrl } from './reader';
import type { SitePermissions } from './site-permissions';
import { M, isGerman } from './i18n';
import { isTranslated } from './translate';
import { showGroupMenu, showPageMenu, showTabMenu } from './menus';
import { certificateOf } from './net/certificate';
import { hostOf, type Dispatcher } from './net/dispatcher';
import { SETTINGS_URL, START_URL, isOpenable, searchUrl, setEngine } from './navigation';
import { readJson, writeJson } from './store';
import { mcpServerPath } from './store-mode';
import { Tab, type TabHost, type TabSnapshot } from './tabs';

const TOOLBAR_HEIGHT = 44;
const SIDEBAR_WIDTH = 248;
const SIDEBAR_COLLAPSED = 56;
const TAB_STRIP = 40;
const BOTTOM_INSET = 8;
const UI_URL = 'app://aurum/index.html';
const BOUNDS_FILE = 'window.json';
const WINDOW_OFFSET = 32;
const SLEEP_BUSY_TABS = 8;
const SLEEP_BUSY_MS = 3 * 60 * 1000;
const SLEEP_LOW_MEMORY_MS = 2 * 60 * 1000;
const SLEEP_LOW_MEMORY_SHARE = 0.15;
const SLEEP_CHECK_MS = 30 * 1000;
const NARROW_WIDTH = 900;
const SPLIT_GAP = 6;
const SPLIT_BAR = 3;
const SPLIT_MIN = 240;
const SWITCHER_DELAY_MS = 140;
const MEDIA_KEEP_MS = 30 * 60 * 1000;
const FULL_SHOT_MAX = 16384;
const PRECONNECT_EVERY_MS = 10 * 1000;
const IDLE_MS = 60 * 60 * 1000;
const STORE_URL = 'https://chromewebstore.google.com/category/extensions';
const THEME = {
  dark: { chrome: '#0b0d11', symbol: '#f7f8fa', page: '#0c1119' },
  light: { chrome: '#dde1e8', symbol: '#07090d', page: '#e8ecf5' },
};

interface SavedBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

const IMPORT_KINDS: ImportKind[] = ['bookmarks', 'history', 'passwords', 'addresses'];

export interface DataPort {
  visit(url: string, title: string, typed: boolean): void;
  setTitle(url: string, title: string): void;
  suggest(text: string): Promise<SuggestionItem[]>;
  isBookmarked(url: string): Promise<boolean>;
  setBookmarked(url: string, title: string, on: boolean): Promise<void>;
  list(kind: 'history' | 'bookmarks', query: string): Promise<ListEntry[]>;
  remove(kind: 'history' | 'bookmarks', url: string): Promise<void>;
  clearHistory(since?: number): Promise<void>;
  historySites(): Promise<HistorySite[]>;
  historySiteClear(site: string): Promise<number>;
  bookmarkEntries(): Promise<BookmarkEntry[]>;
  importBookmarks(items: BookmarkImport[]): Promise<number>;
  importHistory(items: HistoryImport[]): Promise<number>;
  editBookmark(url: string, title: string, folder: string): Promise<void>;
}

export interface ShellOptions {
  uiSession: Session;
  pageSession: Session;
  gate: Promise<void>;
  startUrl: string | null;
  offscreen: boolean;
  inactive: boolean;
  data: DataPort;
  dispatcher: Dispatcher;
  privateSession: Session;
  privateDispatcher: Dispatcher;
  shieldActive(): boolean;
  hub: Hub;
  restore: WindowSnapshot | null;
  adopt?: Tab;
  place?: { x: number; y: number; width: number; height: number };
  private: boolean;
  openPrivate(settings: Record<string, unknown>, url?: string): number | null;
  sites: SitePermissions;
  siteData: SiteData;
  onPaint(epochMs: number): void;
}

const live = new Set<Shell>();
const routed = new Set<string>();

function palette(look: Look) {
  const dark = nativeTheme.shouldUseDarkColors;
  const base = dark ? THEME.dark : THEME.light;
  const colors = themeColors(look, dark);
  return colors ? { ...base, chrome: colors.chrome, page: colors.page } : base;
}

function restorable(tab: TabSnapshot, restore: boolean): boolean {
  return tab.pinned || (restore && (tab.url !== START_URL || (Array.isArray(tab.entries) && tab.entries.some((entry) => entry.url !== START_URL))));
}

export function hasRestorable(snapshot: WindowSnapshot, restore: boolean): boolean {
  return snapshot.tabs.some((tab) => tab && typeof tab.url === 'string' && restorable(tab, restore));
}

function placeAfter(from: BaseWindow): { x: number; y: number; width: number; height: number } {
  const bounds = from.getNormalBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  let x = bounds.x + WINDOW_OFFSET;
  let y = bounds.y + WINDOW_OFFSET;
  if (x + bounds.width > area.x + area.width) x = area.x;
  if (y + bounds.height > area.y + area.height) y = area.y;
  return { x, y, width: bounds.width, height: bounds.height };
}

function restoreBounds(): SavedBounds {
  return fitBounds(readJson<SavedBounds>(BOUNDS_FILE, { width: 1280, height: 860 }));
}

function fitBounds(saved: SavedBounds): SavedBounds {
  const width = Math.max(560, Math.round(saved.width) || 1280);
  const height = Math.max(360, Math.round(saved.height) || 860);
  if (typeof saved.x !== 'number' || typeof saved.y !== 'number') return { width, height, maximized: saved.maximized };
  const area = screen.getDisplayMatching({ x: saved.x, y: saved.y, width, height }).workArea;
  const visible = saved.x < area.x + area.width - 80 && saved.x + width > area.x + 80 && saved.y >= area.y - 8 && saved.y < area.y + area.height - 80;
  return visible ? { x: saved.x, y: saved.y, width, height, maximized: saved.maximized } : { width, height, maximized: saved.maximized };
}

export class Shell implements HubWindow {
  readonly win: BaseWindow;
  readonly ui: WebContentsView;
  lastFocus = 0;
  private readonly tabs: Tab[] = [];
  private readonly groups: TabGroup[] = [];
  private readonly bookmarked = new Map<string, boolean>();
  private current!: Tab;
  private pendingPrompt: { data: NonNullable<ShellState['prompt']>; tab: Tab; resolve: (yes: boolean) => void } | null = null;

  private ask(title: string, detail: string, action = ''): Promise<boolean> {
    if (this.pendingPrompt || this.closing || this.win.isDestroyed()) return Promise.resolve(false);
    return new Promise(resolve => {
      this.pendingPrompt = { data: { id: randomUUID(), title, detail, action }, tab: this.current, resolve };
      this.focusUi();
      this.push();
    });
  }

  private finishPrompt(yes = false): void {
    const pending = this.pendingPrompt;
    if (!pending) return;
    this.pendingPrompt = null;
    pending.resolve(yes && pending.tab === this.current && !!pending.data.action);
    this.push();
  }

  private async askExternal(tab: Tab, url: string): Promise<void> {
    const source = tab.contents?.getURL();
    if (this.pendingPrompt || tab !== this.current || !source || !/^https?:\/\//i.test(source)) return;
    const protocol = url.slice(0, url.indexOf(':') + 1).toLowerCase();
    const name = app.getApplicationNameForProtocol(protocol);
    const de = isGerman();
    const origin = new URL(source).origin;
    if (!name) {
      await this.ask(de ? 'Keine passende App gefunden' : 'No matching app found', origin + ' → ' + protocol);
      return;
    }
    const yes = await this.ask(de ? name + ' öffnen?' : 'Open ' + name + '?',
      origin + (de ? ' möchte einen Link an diese App übergeben (' : ' wants to send a link to this app (') + protocol + ').',
      de ? 'App öffnen' : 'Open app');
    if (!yes || this.win.isDestroyed() || tab !== this.current || tab.contents?.getURL() !== source ||
        app.getApplicationNameForProtocol(protocol) !== name) return;
    try {
      await shell.openExternal(url);
    } catch {
      await this.ask(de ? 'App konnte nicht geöffnet werden' : 'Could not open app', origin + ' → ' + protocol);
    }
  }
  private collapsed = false;
  private overlay = false;
  private chromeHidden = false;
  private fullscreenTab: Tab | null = null;
  private uiReady = false;
  private pendingStartFocus: Tab | null = null;
  private pushQueued = false;
  private closing = false;
  private mru: Tab[] = [];
  private switcher: { ids: number[]; index: number } | null = null;
  private switcherTimer: NodeJS.Timeout | null = null;
  private switcherShown = false;
  private split: [Tab, Tab] | null = null;
  private splitRatio = 0.5;
  private narrowExpanded = false;
  private dock = 0;
  private wasNarrow = false;
  private readonly preconnected = new Map<string, number>();
  private extensionAsk: { ask: ExtensionInstallAsk; resolve: (allow: boolean) => void } | null = null;

  constructor(private readonly options: ShellOptions) {
    this.overlay = options.hub.showWelcome && !options.private;
    if (options.hub.theme !== 'system') nativeTheme.themeSource = options.hub.theme;
    const saved = options.restore?.bounds;
    const bounds: SavedBounds = options.place ?? (saved ? fitBounds(saved) : restoreBounds());
    const colors = palette(options.hub.look);
    this.win = new BaseWindow({
      ...(options.offscreen ? { x: -4000, y: 80, width: 1280, height: 800 } : bounds),
      show: !options.offscreen && !options.inactive,
      minWidth: 560,
      minHeight: 360,
      title: 'Aurum',
      backgroundColor: colors.chrome,
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: colors.chrome, symbolColor: colors.symbol, height: options.hub.tabsTop ? TAB_STRIP : TOOLBAR_HEIGHT },
    });
    if (options.offscreen || options.inactive) this.win.showInactive();
    else if (bounds.maximized) this.win.maximize();

    this.ui = new WebContentsView({
      webPreferences: {
        session: options.uiSession,
        preload: path.join(__dirname, '..', 'preload', 'ui.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        transparent: true,
      },
    });
    this.ui.setBackgroundColor('#00000000');
    this.win.contentView.addChildView(this.ui);

    const uiContents = this.ui.webContents;
    uiContents.on('will-navigate', (event) => event.preventDefault());
    uiContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    uiContents.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown') this.pendingStartFocus = null;
    });
    uiContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') this.pendingStartFocus = null;
      if (this.shortcut(input)) event.preventDefault();
    });
    uiContents.loadURL(this.welcoming ? `${UI_URL}#welcome` : UI_URL).catch(() => {});

    for (const name of ['resize', 'maximize', 'unmaximize', 'restore'] as const) {
      this.win.on(name as 'resize', () => {
        this.layout();
        const narrow = this.narrow;
        if (narrow !== this.wasNarrow) {
          this.wasNarrow = narrow;
          this.narrowExpanded = false;
          this.layout();
          this.push();
        }
      });
    }
    this.win.on('blur', () => this.commitSwitcher());
    this.win.on('leave-full-screen', () => this.setChromeHidden(false, false));
    this.win.on('focus', () => {
      this.lastFocus = Date.now();
      if (!this.options.private) this.hub.refreshProfiles();
      if (this.tabs.some((tab) => tab.isSettings)) void this.hub.checkDefault();
    });
    this.win.on('close', () => {
      this.hub.remove(this);
      this.closing = true;
      if (options.offscreen || options.inactive) return;
      const normal = this.win.getNormalBounds();
      writeJson(BOUNDS_FILE, { ...normal, maximized: this.win.isMaximized() });
    });
    this.win.on('closed', () => {
      this.finishPrompt();
      this.extensionAsk?.resolve(false);
      this.extensionAsk = null;
      nativeTheme.off('updated', this.applyTheme);
      this.unbind();
      if (!uiContents.isDestroyed()) uiContents.close();
      for (const tab of this.tabs) tab.close();
      this.forgetPrivateIfDone();
    });
    nativeTheme.on('updated', this.applyTheme);
    const sleepOverride = !app.isPackaged ? Number(process.argv.find((arg) => arg.startsWith('--aurum-sleep-after='))?.split('=')[1]) || 0 : 0;
    const sleeper = setInterval(() => this.sleepTabs(sleepOverride), sleepOverride ? Math.min(SLEEP_CHECK_MS, sleepOverride) : SLEEP_CHECK_MS);
    sleeper.unref();
    this.win.on('closed', () => clearInterval(sleeper));

    this.bind();
    this.hub.add(this);
    this.restoreSession();
  }

  private get hub(): Hub {
    return this.options.hub;
  }

  nextPlace(): { x: number; y: number; width: number; height: number } {
    return placeAfter(this.win);
  }

  openPrivateWindow(url?: string): number | null {
    return this.options.openPrivate({ more: { ...this.hub.more, startMode: 'newtab', startPages: [], exitKeep: [], sleepNever: [] }, engine: this.hub.engine, theme: this.hub.theme, tabSleep: this.hub.sleep, sleepMinutes: this.hub.sleepMinutes, language: this.hub.language, engines: this.hub.customEngines, spelling: this.hub.spelling, dense: this.hub.dense, tabsTop: this.hub.tabsTop, downloadDir: this.hub.downloadDir, downloadAsk: this.hub.downloadAsk }, url);
  }

  get isPrivate(): boolean {
    return this.options.private;
  }

  tabList(): Tab[] {
    return [...this.tabs];
  }

  currentTab(): Tab {
    return this.current;
  }

  showTab(tab: Tab): void {
    if (!this.tabs.includes(tab)) return;
    this.activate(tab);
    this.focus();
  }

  closeTabFromHost(tab: Tab): void {
    this.closeTab(tab);
  }

  async openFromHost(url: string, newTab: boolean, activate = true): Promise<Tab> {
    await this.options.gate;
    if (newTab) return this.createTab({ url }, { activate, after: activate ? undefined : this.current });
    const tab = this.current;
    await tab.load(url);
    return tab;
  }

  private saveSettings(): void {
    this.hub.saveSettings();
  }

  refresh(): void {
    this.push();
  }

  noteBlocked(webContentsId: number): void {
    const tab = this.tabs.find((item) => item.contents?.id === webContentsId);
    if (!tab) return;
    tab.blocked++;
    if (tab === this.current) this.push();
  }

  private shieldHost(): string {
    const tab = this.current;
    return /^https?:/i.test(tab.pageUrl) ? hostOf(tab.pageUrl) : '';
  }

  private setShields(on: boolean): void {
    const host = this.shieldHost();
    if (!host) return;
    this.hub.shields.setOn(host, on);
    this.current.reload();
    this.hub.pushAll();
  }

  private setShield(key: unknown, value: unknown): void {
    const host = this.shieldHost();
    if (!host || typeof value !== 'boolean' || !SHIELD_KEYS.includes(key as ShieldKey)) return;
    this.hub.shields.set(host, key as ShieldKey, value);
    this.current.reload();
    this.hub.pushAll();
  }

  private resetShield(): void {
    const host = this.shieldHost();
    if (!host) return;
    this.hub.shields.reset(host);
    this.current.reload();
    this.hub.pushAll();
  }

  private dispatcherOf(tab: Tab): Dispatcher {
    return tab.isPrivate ? this.options.privateDispatcher : this.options.dispatcher;
  }

  private forgetPrivateIfDone(): void {
    const session = this.options.privateSession;
    if (session === this.options.pageSession) return;
    if (this.hub.windows.some((window) => window.tabList().some((tab) => tab.isPrivate))) return;
    void session.clearStorageData().catch(() => {});
    void session.clearCache().catch(() => {});
    void session.clearAuthCache().catch(() => {});
    void session.clearHostResolverCache().catch(() => {});
  }

  openPrivateTab(url: string = START_URL, after?: Tab): Tab {
    return this.createTab({ url, private: !this.options.private || undefined }, { activate: true, after });
  }

  focus(): void {
    if (this.win.isMinimized()) this.win.restore();
    this.win.focus();
  }

  open(url: string): void {
    this.createTab({ url }, { activate: true });
  }

  private restoreSession(): void {
    const saved = this.options.restore;
    const usable = saved ? saved.tabs.filter((tab) => tab && typeof tab.url === 'string') : [];
    const activeIndex = Math.min(Math.max(saved?.active ?? 0, 0), Math.max(usable.length - 1, 0));
    const snapshots = usable.filter((tab) => restorable(tab, this.hub.restore));
    const wantedSnapshot = usable.slice(0, activeIndex + 1).findLast((tab) => snapshots.includes(tab)) ?? snapshots[0];
    this.collapsed = !!saved?.collapsed;
    for (const group of Array.isArray(saved?.groups) ? saved.groups : []) {
      if (group && typeof group.id === 'string' && GROUP_COLORS.includes(group.color)) this.groups.push({ id: group.id, name: String(group.name ?? '').slice(0, 60), color: group.color, collapsed: !!group.collapsed });
    }
    const restored = snapshots.map((snapshot) => this.makeTab({ ...snapshot, url: isOpenable(snapshot.url) || snapshot.url === SETTINGS_URL || isReaderUrl(snapshot.url) ? snapshot.url : START_URL }));
    const wanted = wantedSnapshot ? restored[snapshots.indexOf(wantedSnapshot)] ?? null : null;
    this.tabs.push(...restored);
    const pair = saved?.split;
    if (pair && Array.isArray(pair.tabs) && pair.tabs.length === 2) {
      const members = pair.tabs.map((index) => (Number.isInteger(index) && usable[index] ? restored[snapshots.indexOf(usable[index]!)] : undefined));
      const [first, second] = members;
      if (first && second && first !== second) {
        this.split = [first, second];
        if (typeof pair.ratio === 'number' && Number.isFinite(pair.ratio)) this.splitRatio = Math.min(Math.max(pair.ratio, 0.1), 0.9);
      }
    }
    this.sortPinned();
    this.normalizeGroups();
    let target = wanted;
    if (this.hub.windows.length === 1 && !this.options.startUrl && !this.options.adopt && this.hub.more.startMode === 'pages' && this.hub.more.startPages.length) {
      const pages = this.hub.more.startPages.map((url) => this.makeTab({ url }));
      this.tabs.push(...pages);
      target = pages[0]!;
    }
    if (this.options.adopt) {
      target = this.options.adopt;
      target.group = null;
      target.rehost(this.tabHost(target.isPrivate));
      this.tabs.push(target);
      if (target.contents) this.hub.extensions?.moveTab(target.contents, this.win);
    }
    if (this.options.startUrl && !this.options.adopt) {
      target = this.makeTab({ url: this.options.startUrl });
      this.tabs.push(target);
    }
    if (!target) {
      target = this.makeTab({ url: START_URL });
      this.tabs.push(target);
    }
    this.activate(target);
  }

  private makeTab(init: Partial<TabSnapshot> & { url: string }, seed?: WebContentsView): Tab {
    const privateTab = !!init.private && this.options.privateSession !== this.options.pageSession;
    const tab = new Tab(privateTab ? this.options.privateSession : this.options.pageSession, this.tabHost(privateTab), this.options.gate, init, privateTab);
    if (seed) tab.adoptView(seed);
    return tab;
  }

  private tabHost(privateTab = false): TabHost {
    const dispatcher = privateTab ? this.options.privateDispatcher : this.options.dispatcher;
    const keep = privateTab || undefined;
    return {
      onChange: (tab) => {
        if (tab === this.current) this.refreshBookmark();
        this.push();
        this.saveSoon();
      },
      onOpen: (url, disposition, opener) => {
        this.createTab({ url, private: keep }, { activate: disposition === 'foreground' || this.focusLinkedTab(opener), after: opener });
      },
      onOpenView: (view, url, disposition, opener) => {
        const tab = this.createTab({ url: url && url !== 'about:blank' ? url : START_URL, private: keep }, { activate: disposition === 'foreground' || this.focusLinkedTab(opener), after: opener, seed: view });
        tab.opener = opener;
      },
      onShortcut: (input) => this.shortcut(input),
      onFullscreen: (tab, active) => {
        if (active ? tab !== this.current : tab !== this.fullscreenTab) return;
        this.fullscreenTab = active ? tab : null;
        this.setChromeHidden(active, true);
      },
      onView: (contents) => {
        if (!privateTab) this.hub.extensions?.addTab(contents, this.win);
      },
      onContextMenu: (tab, params) =>
        showPageMenu(this.win, tab, params, {
          extra: tab.contents && !privateTab ? this.hub.extensions?.menuItems(tab.contents, params) : undefined,
          openTab: (url, background) => {
            this.createTab({ url, private: keep }, { activate: !background || this.hub.more.focusNewTab, after: tab });
          },
          openPrivate: privateTab || this.options.private ? undefined : (url) => {
            this.openPrivateTab(url, tab);
          },
          search: (text) => {
            this.createTab({ url: searchUrl(text), private: keep }, { activate: true, after: tab });
          },
          save: (url) => (privateTab ? tab.contents?.downloadURL(url) : this.hub.downloads.saveUrl(url)),
          inspect: (x, y) => tab.contents?.inspectElement(x, y),
          translate: () => tab.toggleTranslate(isGerman() ? 'de' : 'en'),
        }),
      onVisit: (url, title, typed) => {
        if (!privateTab && /^https?:/i.test(url) && !isTranslated(url)) this.options.data.visit(url, title, typed);
      },
      onTitle: (url, title) => {
        if (!privateTab && /^https?:/i.test(url) && !isTranslated(url)) this.options.data.setTitle(url, title);
      },
      onFind: (tab, result) => {
        if (tab === this.current && this.uiReady) this.ui.webContents.send(CHANNEL.findResult, result);
      },
      onCommit: (id, url) => {
        if (this.pendingPrompt?.tab.contents?.id === id) this.finishPrompt();
        dispatcher.setTop(id, url);
      },
      onMenuReady: (wc) => this.sendMenuTheme(wc),
      onGone: (id) => {
        dispatcher.forget(id);
        this.hub.vault.forget(id);
        this.options.sites.forget(id);
      },
      onGesture: (id) => dispatcher.noteGesture(id),
      askExternal: (tab, url) => { void this.askExternal(tab, url); },
      popupAllowed: (tab, url) => {
        const id = tab.contents?.id;
        return id === undefined || dispatcher.popupAllowed(id, url, tab.pageUrl);
      },
      onPopupBlocked: (tab) => {
        if (tab === this.current) this.push();
      },
      allow: (kind, url) => dispatcher.allow(kind, url),
      httpsFallback: (url) => dispatcher.httpsFallback(url),
      dangerous: (url) => dispatcher.dangerous(url),
      internalBackground: () => palette(this.hub.look).page,
      onFocus: (tab) => {
        if (tab !== this.current && this.split?.includes(tab) && this.split.includes(this.current)) this.activate(tab);
      },
      settings: () => this.hub.more,
      zoomFor: (url) => this.hub.zoomFor(url),
      onZoom: (url, factor) => this.hub.setZoom(url, factor),
      onPageClosed: (tab, view) => {
        setImmediate(() => {
          if (this.win.isDestroyed()) return;
          try {
            this.win.contentView.removeChildView(view);
          } catch {}
          if (!this.tabs.includes(tab)) return;
          if (this.hub.more.closeTo === 'recent' && tab === this.current && tab.opener && this.tabs.includes(tab.opener)) this.activate(tab.opener);
          this.closeTab(tab);
        });
      },
    };
  }

  private focusLinkedTab(opener: Tab): boolean {
    return this.hub.more.focusNewTab && !opener.pageUrl.startsWith('chrome-extension://') && (!opener.contents || !agentDrives(opener.contents.id));
  }

  private newEmptyTab(): void {
    this.createTab({ url: START_URL }, { activate: true, after: this.hub.more.newTabPlace === 'next' ? this.current : undefined });
  }

  private createTab(init: Partial<TabSnapshot> & { url: string }, how: { activate: boolean; after?: Tab; seed?: WebContentsView }): Tab {
    const tab = this.makeTab(init, how.seed);
    const anchor = how.after ? this.tabs.indexOf(how.after) : -1;
    const firstUnpinned = this.tabs.findIndex((item) => !item.pinned);
    const floor = firstUnpinned < 0 ? this.tabs.length : firstUnpinned;
    this.tabs.splice(anchor >= 0 ? Math.max(anchor + 1, floor) : this.tabs.length, 0, tab);
    if (init.group !== undefined && !tab.pinned) tab.group = init.group ?? null;
    else if (how.after?.group && !tab.pinned) tab.group = how.after.group;
    if (tab.group && !this.groups.some((group) => group.id === tab.group)) tab.group = null;
    this.normalizeGroups();
    if (how.activate) this.activate(tab);
    else tab.ensureView();
    this.push();
    this.saveSoon();
    return tab;
  }

  private sleepTabs(override: number): void {
    if (!this.hub.sleep || this.closing) return;
    let after = override || this.hub.sleepMinutes * 60 * 1000;
    if (this.tabs.filter((tab) => tab.view).length > SLEEP_BUSY_TABS) after = Math.min(after, SLEEP_BUSY_MS);
    if (os.freemem() / os.totalmem() < SLEEP_LOW_MEMORY_SHARE) after = Math.min(after, SLEEP_LOW_MEMORY_MS);
    const now = Date.now();
    let changed = false;
    for (const tab of this.tabs) {
      if (tab === this.current || tab === this.partner() || tab.pinned || !tab.view || now - tab.hiddenAt < after) continue;
      if (this.hub.more.sleepNever.some((entry) => hostMatches(hostOfSite(tab.pageUrl), entry))) continue;
      if (!tab.staysAwake() && tab.discard()) changed = true;
    }
    if (changed) this.saveSession(false);
  }

  private activate(tab: Tab): void {
    const previous = this.current;
    if (previous === tab && tab.view) return;
    this.pendingStartFocus = null;
    const filling = this.fullscreenTab;
    if (filling && filling !== tab) {
      this.fullscreenTab = null;
      filling.leaveFullscreen();
      this.setChromeHidden(false, true);
    }
    this.current = tab;
    tab.lastActive = Date.now();
    this.mru = [tab, ...this.mru.filter((item) => item !== tab && this.tabs.includes(item))];
    const pair = this.split;
    const pairShown = !!pair && pair.includes(tab);
    const keepPrevious = pairShown && !!previous && pair!.includes(previous);
    if (pairShown) for (const member of pair!) if (member !== tab) member.ensureView();
    const folded = tab.group ? this.groups.find((group) => group.id === tab.group && group.collapsed) : undefined;
    if (folded) folded.collapsed = false;
    const view = tab.ensureView();
    this.hub.extensions?.selectTab(view.webContents);
    const openingStart = tab.isStartPage && !tab.isDocumentReady && this.uiReady && !this.options.offscreen && !this.options.inactive;
    if (openingStart) view.setVisible(false);
    this.layout();
    this.restack();
    if (previous && previous !== tab) {
      previous.hiddenAt = Date.now();
      previous.stopFind();
      if (previous.view && !keepPrevious) this.win.contentView.removeChildView(previous.view);
      if (pair && pair.includes(previous) && !pairShown) {
        const other = pair[0] === previous ? pair[1] : pair[0];
        other.hiddenAt = Date.now();
        if (other.view) this.win.contentView.removeChildView(other.view);
      }
      const index = this.tabs.indexOf(previous);
      if (index >= 0 && !keepPrevious && !(pair && pair.includes(previous)) && previous.isEmptyStartPage) {
        this.tabs.splice(index, 1);
        this.normalizeGroups();
        previous.close();
      }
    }
    if (this.uiReady) this.ui.webContents.send(CHANNEL.findResult, null);
    this.refreshBookmark();
    this.push();
    this.saveSoon();
    if (this.options.offscreen || this.options.inactive) return;
    const page = view.webContents;
    if (openingStart) {
      this.pendingStartFocus = tab;
      this.ui.webContents.send(CHANNEL.state, this.state());
      this.focusAddress();
      const holdAddress = () => {
        if (this.current !== tab) page.off('focus', holdAddress);
        else setTimeout(() => {
          if (this.current === tab && !tab.isDocumentReady) this.focusUi();
        }, 0);
      };
      page.on('focus', holdAddress);
      page.once('dom-ready', () => {
        page.off('focus', holdAddress);
        view.setVisible(true);
        if (this.current !== tab || !this.win.isFocused()) return;
        if (this.pendingStartFocus === tab && tab.isStartPage && !this.welcoming) page.focus();
        else this.focusUi();
        this.pendingStartFocus = null;
      });
    } else {
      page.focus();
    }
  }

  private closeTab(tab: Tab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    const snapshot = tab.snapshot();
    if (isOpenable(snapshot.url) && !tab.isPrivate) this.hub.remember({ ...snapshot, group: null });
    this.tabs.splice(index, 1);
    this.mru = this.mru.filter((item) => item !== tab);
    let fallback: Tab | null = null;
    if (this.split?.includes(tab)) {
      const other = this.split[0] === tab ? this.split[1] : this.split[0];
      this.split = null;
      if (this.tabs.includes(other)) fallback = other;
    }
    this.normalizeGroups();
    if (this.tabs.length === 0) {
      const fresh = this.makeTab({ url: START_URL });
      this.tabs.push(fresh);
      this.activate(fresh);
    } else if (tab === this.current) {
      const neighbor = this.tabs[Math.min(index, this.tabs.length - 1)]!;
      this.activate(this.hub.more.closeTo === 'neighbor' ? neighbor : fallback ?? neighbor);
    } else if (fallback) {
      this.layout();
    }
    if (tab.view) this.win.contentView.removeChildView(tab.view);
    tab.close();
    if (tab.isPrivate) this.forgetPrivateIfDone();
    this.push();
    this.saveSoon();
  }

  private reopenClosed(): void {
    const snapshot = this.hub.closed.pop();
    if (snapshot) this.createTab(snapshot, { activate: true });
  }

  private sortPinned(): void {
    const pinned = this.tabs.filter((tab) => tab.pinned);
    const rest = this.tabs.filter((tab) => !tab.pinned);
    this.tabs.splice(0, this.tabs.length, ...pinned, ...rest);
  }

  private togglePin(tab: Tab): void {
    tab.pinned = !tab.pinned;
    tab.group = null;
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const firstUnpinned = this.tabs.findIndex((item) => !item.pinned);
    this.tabs.splice(firstUnpinned < 0 ? this.tabs.length : firstUnpinned, 0, tab);
    this.normalizeGroups();
    this.push();
    this.saveSoon();
  }

  private moveTab(tab: Tab, before: Tab | null, group?: string | null): void {
    if (tab === before) return;
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const index = before ? this.tabs.indexOf(before) : this.tabs.length;
    this.tabs.splice(index < 0 ? this.tabs.length : index, 0, tab);
    this.sortPinned();
    if (!tab.pinned && group !== undefined) {
      tab.group = group && this.groups.some((item) => item.id === group) ? group : null;
    } else if (!tab.pinned) {
      const at = this.tabs.indexOf(tab);
      const prev = this.tabs[at - 1]?.group ?? null;
      const next = this.tabs[at + 1]?.group ?? null;
      if (prev && prev === next) tab.group = prev;
      else if (tab.group && tab.group !== prev && tab.group !== next) tab.group = null;
    }
    this.normalizeGroups();
    this.push();
    this.saveSoon();
  }

  private normalizeGroups(): void {
    for (const tab of this.tabs) if (tab.pinned) tab.group = null;
    for (let i = this.groups.length - 1; i >= 0; i--) {
      if (!this.tabs.some((tab) => tab.group === this.groups[i]!.id)) this.groups.splice(i, 1);
    }
    for (const tab of this.tabs) if (tab.group && !this.groups.some((group) => group.id === tab.group)) tab.group = null;
    const ordered: Tab[] = [];
    const placed = new Set<string>();
    for (const tab of this.tabs) {
      if (!tab.group) {
        ordered.push(tab);
      } else if (!placed.has(tab.group)) {
        placed.add(tab.group);
        ordered.push(...this.tabs.filter((item) => item.group === tab.group));
      }
    }
    this.tabs.splice(0, this.tabs.length, ...ordered);
  }

  private newGroup(tab: Tab, silent = false): string | null {
    if (tab.pinned) return null;
    const used = new Set(this.groups.map((group) => group.color));
    const color: GroupColor = GROUP_COLORS.find((item) => !used.has(item)) ?? GROUP_COLORS[this.groups.length % GROUP_COLORS.length]!;
    const id = randomUUID().slice(0, 8);
    this.groups.push({ id, name: '', color, collapsed: false });
    tab.group = id;
    this.normalizeGroups();
    this.push();
    this.saveSoon();
    if (!silent && this.uiReady) {
      this.focusUi();
      this.ui.webContents.send(CHANNEL.groupEdit, id);
    }
    return id;
  }

  private joinGroup(tab: Tab, id: string): void {
    if (tab.pinned || !this.groups.some((group) => group.id === id)) return;
    tab.group = id;
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const last = this.tabs.findLastIndex((item) => item.group === id);
    this.tabs.splice(last + 1, 0, tab);
    this.normalizeGroups();
    this.push();
    this.saveSoon();
  }

  private leaveGroup(tab: Tab): void {
    const id = tab.group;
    if (!id) return;
    tab.group = null;
    this.tabs.splice(this.tabs.indexOf(tab), 1);
    const last = this.tabs.findLastIndex((item) => item.group === id);
    this.tabs.splice(last + 1, 0, tab);
    this.normalizeGroups();
    this.push();
    this.saveSoon();
  }

  private groupAction(action: string, id: string, value: unknown): void {
    const group = this.groups.find((item) => item.id === id);
    if (!group) return;
    const members = this.tabs.filter((tab) => tab.group === id);
    if (action === 'rename' && typeof value === 'string') {
      group.name = value.trim().slice(0, 60);
    } else if (action === 'color' && GROUP_COLORS.includes(value as GroupColor)) {
      group.color = value as GroupColor;
    } else if (action === 'toggle') {
      if (!group.collapsed && members.includes(this.current)) {
        const outside = this.tabs.filter((tab) => tab.group !== id);
        const after = outside.find((tab) => this.tabs.indexOf(tab) > this.tabs.indexOf(members[members.length - 1]!)) ?? outside[outside.length - 1];
        if (!after) return;
        group.collapsed = true;
        this.activate(after);
      } else {
        group.collapsed = !group.collapsed;
      }
    } else if (action === 'ungroup') {
      for (const tab of members) tab.group = null;
      this.normalizeGroups();
    } else if (action === 'close') {
      for (const tab of members) this.closeTab(tab);
    } else if (action === 'new') {
      const anchor = members[members.length - 1];
      this.createTab({ url: START_URL, group: id }, { activate: true, after: anchor });
    } else if (action === 'add') {
      const tab = this.byId(Number(value));
      if (tab) this.joinGroup(tab, id);
      return;
    } else if (action === 'menu') {
      showGroupMenu(this.win, group, {
        rename: () => {
          this.focusUi();
          this.ui.webContents.send(CHANNEL.groupEdit, id);
        },
        color: (color) => this.groupAction('color', id, color),
        newTab: () => this.groupAction('new', id, null),
        ungroup: () => this.groupAction('ungroup', id, null),
        close: () => this.groupAction('close', id, null),
      });
      return;
    } else {
      return;
    }
    this.push();
    this.saveSoon();
  }

  private moveToNewWindow(tab: Tab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0 || this.tabs.length < 2) return;
    if (this.split?.includes(tab)) this.unsplit();
    this.tabs.splice(index, 1);
    this.mru = this.mru.filter((item) => item !== tab);
    this.normalizeGroups();
    if (tab === this.current) this.activate(this.tabs[Math.min(index, this.tabs.length - 1)]!);
    if (tab.view) this.win.contentView.removeChildView(tab.view);
    tab.pinned = false;
    this.push();
    this.hub.openWindow({ adopt: tab });
    this.saveSoon();
  }

  private cycle(delta: number): void {
    const index = this.tabs.indexOf(this.current);
    const next = this.tabs[(index + delta + this.tabs.length) % this.tabs.length];
    if (next) this.activate(next);
  }

  private byId(id: unknown): Tab | null {
    return typeof id === 'number' ? this.tabs.find((tab) => tab.id === id) ?? null : null;
  }

  applyLook(): void {
    if (this.win.isDestroyed()) return;
    this.applyTheme();
    for (const tab of this.tabs) if (tab.isStartPage) tab.contents?.send(PAGE_CHANNEL.lookChanged, this.hub.look);
    this.push();
  }

  private sendMenuTheme(wc: WebContents): void {
    if (!wc.isDestroyed()) wc.send(PAGE_CHANNEL.menuTheme, themeColors(this.hub.look, nativeTheme.shouldUseDarkColors));
  }

  private readonly applyTheme = (): void => {
    for (const tab of this.tabs) if (tab.contents && tab.isDocumentReady) this.sendMenuTheme(tab.contents);
    const colors = palette(this.hub.look);
    this.win.setBackgroundColor(colors.chrome);
    this.win.setTitleBarOverlay({ color: colors.chrome, symbolColor: colors.symbol, height: this.hub.tabsTop ? TAB_STRIP : TOOLBAR_HEIGHT });
  };

  private layout(): void {
    const [width = 0, height = 0] = this.win.getContentSize();
    if (this.win.isMinimized() || width === 0 || height === 0) return;
    const view = this.current?.view;
    this.ui.setBounds({ x: 0, y: 0, width, height });
    if (!view) return;
    if (this.chromeHidden) {
      view.setBounds({ x: 0, y: 0, width, height });
      return;
    }
    const left = this.leftEdge;
    const top = this.topEdge;
    const area = Math.max(0, width - left - Math.min(this.dock, Math.max(0, width - left - 240)));
    const tall = Math.max(0, height - top - BOTTOM_INSET);
    const pane = this.panes();
    if (pane.length === 2) {
      const first = this.splitFirst(area);
      const y = top + SPLIT_BAR;
      const h = Math.max(0, tall - SPLIT_BAR);
      pane[0]!.view?.setBounds({ x: left, y, width: Math.max(0, first), height: h });
      pane[1]!.view?.setBounds({ x: left + first + SPLIT_GAP, y, width: Math.max(0, area - first - SPLIT_GAP), height: h });
      this.push();
      return;
    }
    view.setBounds({ x: left, y: top, width: area, height: tall });
  }

  private splitFirst(area: number): number {
    const room = Math.max(0, area - SPLIT_GAP);
    const least = Math.min(SPLIT_MIN, Math.floor(room / 2));
    return Math.min(Math.max(Math.round(room * this.splitRatio), least), room - least);
  }

  private splitGap(): { x: number; left: number; width: number } | null {
    if (!this.partner() || this.chromeHidden) return null;
    const [width = 0] = this.win.getContentSize();
    const left = this.leftEdge;
    const area = Math.max(0, width - left - Math.min(this.dock, Math.max(0, width - left - 240)));
    return { x: left + this.splitFirst(area), left, width: area };
  }

  private singleBounds(): { x: number; y: number; width: number; height: number } {
    const [width = 0, height = 0] = this.win.getContentSize();
    const left = this.leftEdge;
    const top = this.topEdge;
    const area = Math.max(0, width - left - Math.min(this.dock, Math.max(0, width - left - 240)));
    return { x: left, y: top, width: Math.max(320, area), height: Math.max(240, height - top - BOTTOM_INSET) };
  }

  async captureTab(tab: Tab): Promise<Electron.NativeImage> {
    const view = tab.ensureView();
    if (this.panes().includes(tab)) return view.webContents.capturePage();
    const root = this.win.contentView;
    view.setBounds(this.singleBounds());
    root.addChildView(view, 0);
    view.setVisible(true);
    try {
      return await Promise.race([
        view.webContents.capturePage(undefined, { stayHidden: true }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('capture timeout')), 8000)),
      ]);
    } finally {
      if (!this.panes().includes(tab) && !view.webContents.isDestroyed()) root.removeChildView(view);
    }
  }

  private get leftEdge(): number {
    if (this.hub.tabsTop) return 0;
    return this.sidebarCollapsed ? SIDEBAR_COLLAPSED : SIDEBAR_WIDTH;
  }

  private get topEdge(): number {
    return TOOLBAR_HEIGHT + 1 + (this.hub.tabsTop ? TAB_STRIP : 0);
  }

  applyTabsPlace(): void {
    this.applyTheme();
    this.layout();
    this.push();
  }

  private get narrow(): boolean {
    const [width = 0] = this.win.getContentSize();
    if (this.win.isMinimized() || width === 0) return this.wasNarrow;
    return width < NARROW_WIDTH;
  }

  private get welcoming(): boolean {
    return this.hub.showWelcome && !this.options.private;
  }

  private get sidebarCollapsed(): boolean {
    return this.narrow ? !this.narrowExpanded : this.collapsed;
  }

  private partner(): Tab | null {
    const pair = this.split;
    if (!pair || !this.current || !pair.includes(this.current)) return null;
    return pair[0] === this.current ? pair[1] : pair[0];
  }

  private panes(): Tab[] {
    if (this.chromeHidden) return this.current ? [this.current] : [];
    return this.partner() ? [...this.split!] : this.current ? [this.current] : [];
  }

  private restack(): void {
    const root = this.win.contentView;
    const view = this.current?.view;
    if (this.chromeHidden) {
      if (view) root.addChildView(view);
      return;
    }
    const views = this.panes().map((tab) => tab.view).filter((item): item is WebContentsView => !!item);
    if (this.overlay) {
      for (const item of views) root.addChildView(item);
      root.addChildView(this.ui);
    } else {
      root.addChildView(this.ui);
      for (const item of views) root.addChildView(item);
    }
  }

  private setChromeHidden(hidden: boolean, syncWindow: boolean): void {
    this.chromeHidden = hidden;
    if (syncWindow && this.win.isFullScreen() !== hidden) this.win.setFullScreen(hidden);
    this.ui.setVisible(!hidden);
    this.layout();
    this.restack();
  }

  private refreshBookmark(): void {
    const url = this.current.pageUrl;
    if (!/^https?:/i.test(url) || this.bookmarked.has(url)) return;
    this.bookmarked.set(url, false);
    this.options.data.isBookmarked(url).then((on) => {
      this.bookmarked.set(url, on);
      if (on && this.current.pageUrl === url) this.push();
    }, () => {});
  }

  private toggleBookmark(): void {
    const tab = this.current;
    const url = tab.pageUrl;
    if (!/^https?:/i.test(url)) return;
    const on = !(this.bookmarked.get(url) ?? false);
    this.bookmarked.set(url, on);
    void this.options.data.setBookmarked(url, tab.pageTitle || url, on).catch(() => {});
    this.push();
  }

  private profileState(): Pick<ShellState, 'profile' | 'profiles'> {
    const list = this.options.private ? [] : this.hub.profiles.list();
    return list.length > 1 ? { profile: list.find((item) => item.current) ?? null, profiles: list } : { profile: null, profiles: [] };
  }

  private state(): ShellState {
    if (this.pendingPrompt && this.pendingPrompt.tab !== this.current) this.finishPrompt();
    const tab = this.current;
    return {
      private: this.options.private,
      extensions: this.hub.extensions?.list() ?? null,
      extensionTab: tab.isPrivate ? -1 : tab.contents?.id ?? -1,
      prompt: this.pendingPrompt?.data ?? null,
      extensionAsk: this.extensionAsk?.ask ?? null,
      permission: this.options.sites.askFor(tab.contents?.id),
      sitePermissions: this.options.sites.forSite(tab.pageUrl),
      password: this.hub.vault.offerFor(tab.contents?.id),
      engine: this.hub.engine,
      mcp: this.hub.mcpStatus,
      tabs: this.tabs.map((item) => item.summary()),
      groups: this.groups.map((group) => ({ ...group })),
      windows: this.hub.windows.length,
      activeId: tab.id,
      split: this.split ? this.split.map((item) => item.id) : null,
      splitBar: this.partner() && !this.chromeHidden && tab.view ? (({ x, width }) => ({ x, width }))(tab.view.getBounds()) : null,
      splitGap: this.splitGap(),
      media: this.mediaTabs(),
      compact: this.narrow,
      dense: this.hub.dense,
      tabsTop: this.hub.tabsTop,
      look: { theme: this.hub.look.theme, tint: this.hub.look.tint, accent: this.hub.look.accent },
      lean: leanMachine(),
      ...this.profileState(),
      active: (() => {
        const prefs = this.hub.shields.forUrl(tab.pageUrl);
        const { on, ...shieldPrefs } = prefs;
        return tab.active({
          bookmarked: this.bookmarked.get(tab.pageUrl) ?? false,
          shields: on,
          shieldable: this.options.shieldActive(),
          language: isGerman() ? 'de' : 'en',
          shieldPrefs,
          shieldCustom: this.hub.shields.custom(hostOf(tab.pageUrl)).length > 0,
        });
      })(),
      collapsed: !this.hub.tabsTop && this.sidebarCollapsed,
      welcome: this.welcoming,
      downloads: this.hub.downloads.list(),
      downloadsUnseen: this.hub.downloads.unseen,
      update: this.hub.updateState(),
      customEngines: this.hub.customEngines,
      keys: this.hub.keymap.changed(),
    };
  }

  push(): void {
    if (this.pushQueued || this.closing) return;
    this.pushQueued = true;
    setImmediate(() => {
      this.pushQueued = false;
      if (this.closing || !this.current || this.win.isDestroyed()) return;
      let state: ShellState;
      try {
        state = this.state();
      } catch (error) {
        if (this.closing || this.win.isDestroyed()) return;
        throw error;
      }
      if (this.win.isDestroyed()) return;
      const name = this.options.private ? M().privateTitle : state.profile?.name ? `Aurum (${state.profile.name})` : 'Aurum';
      this.win.setTitle(state.active.title ? `${state.active.title} - ${name}` : name);
      if (this.uiReady && !this.ui.webContents.isDestroyed()) this.ui.webContents.send(CHANNEL.state, state);
      const pages = this.tabs.filter((tab) => tab.isSettings && tab.contents);
      if (pages.length === 0) return;
      const settings = this.settingsState();
      for (const tab of pages) tab.contents?.send(PAGE_CHANNEL.settingsChanged, settings);
    });
  }

  private note(scope: 'bookmarks' | 'passwords' | 'import', text: string): void {
    this.hub.ioNote = { scope, text };
    this.push();
  }

  private async importBookmarks(source: string): Promise<boolean> {
    let items: BookmarkImport[] = [];
    let label = '';
    try {
      if (source === 'html') {
        const picked = await dialog.showOpenDialog(this.win, { properties: ['openFile'], filters: [{ name: M().bookmarksFilter, extensions: ['html', 'htm'] }] });
        const file = picked.filePaths[0];
        if (picked.canceled || !file) return false;
        label = M().imported;
        items = parseNetscape(await readFile(file, 'utf8'), label);
      } else {
        const found = importSources().find((entry) => entry.id === source);
        if (!found) return false;
        label = found.name;
        items = (await readBrowser(found, ['bookmarks'], M().fromBrowser(found.name))).bookmarks;
      }
    } catch {
      this.note('bookmarks', M().importFailed);
      return false;
    }
    const added = await this.options.data.importBookmarks(items).catch(() => -1);
    if (added < 0) {
      this.note('bookmarks', M().importFailed);
      return false;
    }
    this.bookmarked.clear();
    this.note('bookmarks', M().bookmarksImported(added, items.length, label));
    return true;
  }

  private async importBrowser(arg: string): Promise<boolean> {
    let wanted: { source?: unknown; kinds?: unknown } = {};
    try {
      wanted = JSON.parse(arg) as typeof wanted;
    } catch {}
    const found = importSources().find((entry) => entry.id === wanted.source);
    const kinds = (Array.isArray(wanted.kinds) ? wanted.kinds : []).filter((kind): kind is ImportKind => IMPORT_KINDS.includes(kind as ImportKind));
    if (!found || kinds.length === 0 || this.options.private) return false;
    const batch = await readBrowser(found, kinds, M().fromBrowser(found.name));
    const parts: string[] = [];
    const failed = [...batch.failed];
    if (kinds.includes('bookmarks') && found.has.bookmarks && !failed.includes('bookmarks')) {
      const added = await this.options.data.importBookmarks(batch.bookmarks).catch(() => -1);
      if (added < 0) failed.push('bookmarks');
      else if (batch.bookmarks.length) parts.push(M().importBookmarks(added, batch.bookmarks.length));
      this.bookmarked.clear();
    }
    if (kinds.includes('history') && found.has.history && !failed.includes('history')) {
      const added = await this.options.data.importHistory(batch.history).catch(() => -1);
      if (added < 0) failed.push('history');
      else if (batch.history.length) parts.push(M().importHistory(added, batch.history.length));
    }
    let hint = '';
    if (kinds.includes('passwords') && found.has.passwords && !failed.includes('passwords')) {
      if (!this.hub.vault.available) failed.push('passwords');
      else {
        const result = this.hub.vault.importLogins(batch.logins);
        if (batch.logins.length) parts.push(M().importPasswords(result.added, result.updated, batch.logins.length));
        if (batch.locked > 0) hint = M().importLocked(batch.locked, found.name);
      }
    }
    if (kinds.includes('addresses') && found.has.addresses && !failed.includes('addresses')) {
      if (!this.hub.autofill.available) failed.push('addresses');
      else if (batch.addresses.length) parts.push(M().importAddresses(this.hub.autofill.importAddresses(batch.addresses), batch.addresses.length));
    }
    const text = [parts.length ? M().importDone(found.name, parts) : '', failed.length ? M().importUnread(failed.map((kind) => M().importKind[kind])) : '', hint].filter(Boolean).join(' ');
    this.note('import', parts.length || failed.length ? text : [M().importNothing(found.name), hint].filter(Boolean).join(' '));
    return parts.length > 0;
  }

  private async exportBookmarks(): Promise<boolean> {
    const picked = await dialog.showSaveDialog(this.win, { defaultPath: path.join(app.getPath('documents'), M().bookmarksFile), filters: [{ name: M().bookmarksFilter, extensions: ['html'] }] });
    if (picked.canceled || !picked.filePath) return false;
    const entries = await this.options.data.bookmarkEntries().catch(() => []);
    await writeFile(picked.filePath, toNetscape(entries), 'utf8');
    this.note('bookmarks', M().bookmarksExported(entries.length));
    return true;
  }

  private async importPasswords(): Promise<boolean> {
    const picked = await dialog.showOpenDialog(this.win, { properties: ['openFile'], filters: [{ name: M().passwordsFilter, extensions: ['csv'] }] });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return false;
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text === null) {
      this.note('passwords', M().importFailed);
      return false;
    }
    const result = this.hub.vault.importCsv(text);
    this.note('passwords', M().passwordsImported(result.added, result.updated, result.skipped));
    return result.added + result.updated > 0;
  }

  private async exportPasswords(): Promise<boolean> {
    const picked = await dialog.showSaveDialog(this.win, { defaultPath: path.join(app.getPath('documents'), M().passwordsFile), filters: [{ name: M().passwordsFilter, extensions: ['csv'] }] });
    if (picked.canceled || !picked.filePath) return false;
    await writeFile(picked.filePath, this.hub.vault.exportCsv(), 'utf8');
    this.note('passwords', M().passwordsExported);
    return true;
  }

  private async checkDefault(): Promise<void> {
    await this.hub.checkDefault();
  }


  private async measureCache(): Promise<void> {
    const bytes = await this.options.pageSession.getCacheSize().catch(() => -1);
    const next = bytes < 0 ? null : Math.round(bytes / 1048576);
    if (next === this.hub.cacheMB) return;
    this.hub.cacheMB = next;
    this.push();
  }

  private settingsState(): SettingsState {
    const metrics = app.getAppMetrics();
    return {
      more: this.hub.more,
      restartNeeded: this.hub.language !== this.hub.languageAtStart || this.hub.more.hardware !== this.hub.hardwareAtStart,
      leanNow: leanMachine(),
      permissionDefaults: { ...this.options.sites.defaults },
      spellAvailable: this.options.pageSession.availableSpellCheckerLanguages,
      engine: this.hub.engine,
      theme: this.hub.theme,
      restore: this.hub.restore,
      clearOnExit: { ...this.hub.clearOnExit },
      danger: this.hub.danger,
      spelling: this.hub.spelling,
      dense: this.hub.dense,
      tabsTop: this.hub.tabsTop,
      look: this.hub.look,
      sleep: this.hub.sleep,
      sleepMinutes: this.hub.sleepMinutes,
      mcp: this.hub.mcpStatus,
      passwordsAvailable: this.hub.vault.available,
      passwordOffer: this.hub.vault.offerEnabled,
      passwordFill: this.hub.vault.fillEnabled,
      passwords: this.hub.vault.list(),
      autofill: this.hub.autofill.enabled,
      addresses: this.hub.autofill.addresses(),
      cards: this.hub.autofill.cards(),
      never: this.hub.vault.neverList(),
      shieldsOff: [...this.hub.shields.off].sort(),
      shieldDefaults: { ...this.hub.shields.defaults },
      shieldSites: [...new Set([...this.hub.shields.off, ...this.hub.shields.sites.keys()])].sort().map((host) => ({ host, off: this.hub.shields.off.has(host), custom: this.hub.shields.custom(host) })),
      version: app.getVersion(),
      chromium: process.versions.chrome,
      electron: process.versions.electron,
      memoryMB: Math.round(metrics.reduce((sum, metric) => sum + (metric.memory.privateBytes ?? metric.memory.workingSetSize), 0) / 1024),
      processes: metrics.length,
      tabs: this.hub.totalTabs().all,
      sleepingTabs: this.hub.totalTabs().sleeping,
      profileDir: app.getPath('userData'),
      profiles: this.options.private ? [] : this.hub.profiles.list(),
      cacheMB: this.hub.cacheMB,
      defaultBrowser: this.hub.defaultBrowser,
      defaultWaiting: this.hub.defaultWaiting,
      language: this.hub.language,
      languageRestart: this.hub.language !== this.hub.languageAtStart,
      importSources: importSources().map(({ id, name, has }) => ({ id, name, has })),
      ioNote: this.hub.ioNote,
      downloadsDir: this.hub.downloadsDir(),
      downloadCustom: this.hub.downloadDir !== '',
      downloadAsk: this.hub.downloadAsk,
      extensions: this.hub.extensions?.list() ?? null,
      mcpServer: mcpServerPath(),
      update: this.hub.updateState(),
      customEngines: this.hub.customEngines,
      keys: this.hub.keyEntries(),
      keyRecording: this.hub.keyRecording,
      keyNote: this.hub.keyNote,
    };
  }

  private async setSetting(key: unknown, value: unknown): Promise<void> {
    if (typeof key === 'string' && key.startsWith('more.')) {
      await this.hub.setMore({ [key.slice(5)]: value });
      return;
    }
    if (typeof key === 'string' && key.startsWith('permission.')) {
      if (this.options.sites.setDefault(key.slice(11), value)) this.hub.pushAll();
      return;
    }
    if (typeof key === 'string' && key.startsWith('shield.')) {
      const name = key.slice(7) as ShieldKey;
      if (!SHIELD_KEYS.includes(name) || typeof value !== 'boolean') return;
      this.hub.shields.setDefault(name, value);
      this.hub.pushAll();
      return;
    }
    if (key === 'engine' && typeof value === 'string') {
      this.hub.engine = setEngine(value);
    } else if (key === 'theme' && (value === 'system' || value === 'light' || value === 'dark')) {
      this.hub.theme = value;
      nativeTheme.themeSource = value;
    } else if (key === 'language' && (value === 'system' || value === 'de' || value === 'en')) {
      this.hub.language = value;
    } else if (key === 'restore' && typeof value === 'boolean') {
      this.hub.restore = value;
      if (value) this.hub.more.startMode = 'continue';
      else if (this.hub.more.startMode !== 'pages') this.hub.more.startMode = 'newtab';
    } else if ((key === 'exitHistory' || key === 'exitSite' || key === 'exitCache') && typeof value === 'boolean') {
      this.hub.clearOnExit[key === 'exitHistory' ? 'history' : key === 'exitSite' ? 'site' : 'cache'] = value;
    } else if (key === 'danger' && typeof value === 'boolean') {
      this.hub.danger = value;
    } else if (key === 'autofill' && typeof value === 'boolean') {
      this.hub.autofill.setEnabled(value);
    } else if (key === 'downloadAsk' && typeof value === 'boolean') {
      this.hub.downloadAsk = value;
    } else if (key === 'downloadDir' && typeof value === 'string') {
      if (value !== '' && !(path.isAbsolute(value) && existsSync(value) && statSync(value).isDirectory())) return;
      this.hub.downloadDir = value;
    } else if (key === 'dense' && typeof value === 'boolean') {
      this.hub.dense = value;
    } else if (key === 'tabsTop' && typeof value === 'boolean') {
      this.hub.tabsTop = value;
      for (const window of this.hub.windows) window.applyTabsPlace();
    } else if (key === 'spelling' && typeof value === 'boolean') {
      this.hub.spelling = value;
      this.hub.applySpelling();
    } else if (key === 'updates' && typeof value === 'boolean') {
      this.hub.updates = value;
      this.hub.updater?.setAuto(value);
    } else if (key === 'sleep' && typeof value === 'boolean') {
      this.hub.sleep = value;
    } else if (key === 'sleepMinutes' && typeof value === 'number' && SLEEP_CHOICES.includes(value)) {
      this.hub.sleepMinutes = value;
    } else if (key === 'mcp' && typeof value === 'boolean') {
      if (value) this.hub.control.start();
      else this.hub.control.stop();
      this.hub.mcpStatus = this.hub.control.status;
    } else if (key === 'passwordOffer' && typeof value === 'boolean') {
      this.hub.vault.setOption('offer', value);
    } else if (key === 'passwordFill' && typeof value === 'boolean') {
      this.hub.vault.setOption('fill', value);
    } else {
      return;
    }
    this.saveSettings();
    this.hub.pushAll();
  }

  private async settingsAction(name: unknown, arg: unknown): Promise<boolean> {
    const handled = await settingsDataAction(name, arg, this.hub, this.options.sites, this.options.siteData);
    if (handled !== null) return handled;
    const text = typeof arg === 'string' ? arg : '';
    switch (name) {
      case 'password-copy':
        return this.hub.vault.copy(text);
      case 'password-generate':
        return this.hub.vault.generate();
      case 'password-delete':
        this.hub.vault.remove(text);
        break;
      case 'never-remove':
        this.hub.vault.neverRemove(text);
        break;
      case 'shield-remove':
        if (!this.hub.shields.off.has(text) && !this.hub.shields.sites.has(text)) return false;
        this.hub.shields.reset(text);
        break;
      case 'shield-reset-all':
        this.hub.shields.resetAll();
        break;
      case 'clear-history':
        await this.options.data.clearHistory(text === 'hour' ? Date.now() - 3600000 : text === 'day' ? Date.now() - 86400000 : undefined);
        break;
      case 'clear-site-data':
        await this.options.pageSession.clearStorageData();
        await this.options.pageSession.clearCache();
        await this.measureCache();
        break;
      case 'open-profile':
        return (await shell.openPath(app.getPath('userData'))) === '';
      case 'open-downloads':
        return (await shell.openPath(this.hub.downloadsDir())) === '';
      case 'key-record':
        this.hub.recordKey(text);
        this.hub.pushAll();
        break;
      case 'key-cancel':
        this.hub.recordKey(null);
        this.hub.pushAll();
        break;
      case 'key-reset':
        this.hub.resetKey(text);
        this.hub.pushAll();
        break;
      case 'key-reset-all':
        this.hub.resetKey();
        this.hub.pushAll();
        break;
      case 'engine-add': {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(text);
        } catch {}
        if (!this.hub.addEngine(parsed)) return false;
        this.hub.pushAll();
        break;
      }
      case 'profile-add':
      case 'profile-rename':
      case 'profile-color':
      case 'profile-remove':
      case 'profile-launch': {
        if (this.options.private) return false;
        let parsed: { id?: unknown; name?: unknown; color?: unknown } = {};
        try {
          parsed = JSON.parse(text) ?? {};
        } catch {}
        const id = typeof parsed.id === 'string' ? parsed.id : '';
        const profiles = this.hub.profiles;
        if (name === 'profile-launch') return profiles.launch(id) !== null;
        const done = name === 'profile-add' ? profiles.add(parsed.name, this.hub.profileSeed()) !== null
          : name === 'profile-rename' ? profiles.rename(id, parsed.name)
          : name === 'profile-color' ? profiles.recolor(id, parsed.color)
          : profiles.remove(id) === 'ok';
        this.hub.pushAll();
        return done;
      }
      case 'engine-remove':
        if (!this.hub.removeEngine(text)) return false;
        this.hub.pushAll();
        break;
      case 'address-save':
      case 'card-save': {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(text);
        } catch {}
        if (!(name === 'card-save' ? this.hub.autofill.saveCard(parsed) : this.hub.autofill.saveAddress(parsed))) return false;
        break;
      }
      case 'address-remove':
      case 'card-remove':
        if (!this.hub.autofill.remove(text)) return false;
        break;
      case 'download-dir': {
        const picked = await dialog.showOpenDialog(this.win, { properties: ['openDirectory', 'createDirectory'], title: M().downloadFolder, defaultPath: this.hub.downloadsDir() });
        const dir = picked.filePaths[0];
        if (picked.canceled || !dir) return false;
        this.setSetting('downloadDir', dir);
        return true;
      }
      case 'update-check':
        await this.hub.updater?.check(true);
        break;
      case 'update-install':
        return (await this.hub.updater?.install()) ?? false;
      case 'refresh-about':
        void this.measureCache();
        break;
      case 'bookmarks-import':
        return this.importBookmarks(text);
      case 'browser-import':
        return this.importBrowser(text);
      case 'look-set': {
        let patch: unknown = null;
        try {
          patch = JSON.parse(text);
        } catch {
          return false;
        }
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
        this.hub.setLook(patch);
        return true;
      }
      case 'look-reset':
        this.hub.resetLook();
        return true;
      case 'look-edit':
        this.createTab({ url: `${START_URL}#edit` }, { activate: true });
        return true;
      case 'bookmarks-export':
        return this.exportBookmarks();
      case 'passwords-import':
        return this.importPasswords();
      case 'passwords-export':
        return this.exportPasswords();
      case 'make-default':
        return this.hub.makeDefault();
      case 'copy-diagnostics':
        copyDiagnostics(this.hub);
        return true;
      case 'settings-reset':
        await this.hub.resetSettings();
        for (const kind of ['camera', 'microphone', 'location', 'notifications']) this.options.sites.setDefault(kind, 'ask');
        nativeTheme.themeSource = 'system';
        this.hub.pushAll();
        return true;
      case 'relaunch':
        if (!this.settingsState().restartNeeded) return false;
        app.relaunch();
        app.quit();
        return true;
      case 'clear-cache':
        await this.options.pageSession.clearCache();
        await this.measureCache();
        break;
      case 'extension-remove':
        return this.removeExtension(text);
      case 'extension-options':
        return this.openExtensionOptions(text);
      case 'extension-pin':
      case 'extension-unpin':
        this.hub.extensions?.setPinned(text, name === 'extension-pin');
        break;
      case 'extension-unpacked':
        return this.loadUnpacked();
      case 'copy-text':
        if (!text || text.length > 10000) return false;
        await clipboard.writeText(text);
        return true;
      case 'extension-store':
        this.createTab({ url: STORE_URL }, { activate: true });
        return true;
      default:
        return false;
    }
    this.push();
    return true;
  }

  private async removeExtension(id: string): Promise<boolean> {
    const extensions = this.hub.extensions;
    const item = extensions?.list().find((entry) => entry.id === id);
    if (!extensions || !item) return false;
    if (!await this.ask(M().extensionRemoveAsk(item.name), '', M().extensionRemove)) return false;
    return extensions.remove(id);
  }

  private openExtensionOptions(id: string): boolean {
    const url = this.hub.extensions?.optionsUrl(id);
    if (!url) return false;
    const open = this.tabs.find((tab) => tab.pageUrl === url);
    if (open) this.activate(open);
    else this.createTab({ url }, { activate: true });
    return true;
  }

  private async loadUnpacked(): Promise<boolean> {
    const extensions = this.hub.extensions;
    if (!extensions) return false;
    const picked = await dialog.showOpenDialog(this.win, { properties: ['openDirectory'], title: M().extensionUnpacked });
    const dir = picked.filePaths[0];
    if (picked.canceled || !dir) return false;
    const id = await extensions.loadUnpacked(dir);
    if (!id) this.notice(M().extensionFailed);
    return !!id;
  }

  private extensionMenu(id: string): void {
    const extensions = this.hub.extensions;
    const item = extensions?.list().find((entry) => entry.id === id);
    if (!extensions || !item) return;
    Menu.buildFromTemplate([
      { label: item.name, enabled: false },
      { type: 'separator' },
      { label: M().extensionOptions, enabled: item.options, click: () => this.openExtensionOptions(id) },
      { label: item.pinned ? M().extensionUnpin : M().extensionPin, click: () => extensions.setPinned(id, !item.pinned) },
      { label: M().extensionRemoveMenu, click: () => void this.removeExtension(id) },
      { type: 'separator' },
      { label: M().extensionManage, click: () => this.openSettings('erweiterungen') },
    ]).popup({ window: this.win });
  }

  askExtension(ask: ExtensionInstallAsk): Promise<boolean> {
    this.extensionAsk?.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.extensionAsk = { ask, resolve };
      this.focus();
      this.push();
    });
  }

  private answerExtension(id: string, allow: boolean): void {
    const pending = this.extensionAsk;
    if (!pending || pending.ask.id !== id) return;
    this.extensionAsk = null;
    pending.resolve(allow);
    this.push();
    if (allow) this.notice(M().extensionAdded(pending.ask.name));
  }

  openForExtension(url: string | undefined, active: boolean): [WebContents, BaseWindow] {
    const tab = this.createTab({ url: url || START_URL }, { activate: active, after: active ? this.current : undefined });
    const view = tab.ensureView();
    return [view.webContents, this.win];
  }

  attachExtensions(): void {
    const extensions = this.hub.extensions;
    if (!extensions) return;
    if (this.current?.contents) extensions.addTab(this.current.contents, this.win);
    for (const tab of this.tabs) if (tab.contents) extensions.addTab(tab.contents, this.win);
    if (this.current?.contents) extensions.selectTab(this.current.contents);
  }

  ownsContents(contents: WebContents): Tab | null {
    return this.tabs.find((tab) => tab.contents === contents) ?? null;
  }

  selectContents(contents: WebContents): void {
    const tab = this.ownsContents(contents);
    if (tab && tab !== this.current) this.activate(tab);
  }

  closeContents(contents: WebContents): void {
    const tab = this.ownsContents(contents);
    if (tab) this.closeTab(tab);
  }

  showSettings(section: string): void {
    this.openSettings(section);
  }

  private openSettings(section?: string): void {
    const existing = this.tabs.find((tab) => tab.isSettings);
    if (existing) {
      this.activate(existing);
      if (section) void existing.contents?.executeJavaScript(`location.hash = ${JSON.stringify(section)}`).catch(() => {});
    } else {
      this.createTab({ url: section ? `${SETTINGS_URL}#${section}` : SETTINGS_URL }, { activate: true });
    }
  }

  private hasDuplicates(): boolean {
    const seen = new Set<string>();
    for (const tab of this.tabs) {
      const url = tab.pageUrl.replace(/#.*$/, '');
      if (tab.pinned || !/^https?:/i.test(url)) continue;
      if (seen.has(url)) return true;
      seen.add(url);
    }
    return false;
  }

  private fromStart(event: IpcMainInvokeEvent): boolean {
    try {
      const frame = event.senderFrame;
      return !!frame && frame === event.sender.mainFrame && frame.url.startsWith(START_URL) && this.tabs.some((tab) => tab.contents === event.sender);
    } catch {
      return false;
    }
  }

  private async suggestions(text: string): Promise<SuggestionItem[]> {
    return (await this.options.data.suggest(text).catch(() => [])).filter((item) => item.kind === 'bookmark' ? this.hub.more.suggestBookmarks : this.hub.more.suggestHistory);
  }

  private fromSettings(event: IpcMainInvokeEvent): boolean {
    try {
      const frame = event.senderFrame;
      return !!frame && frame === event.sender.mainFrame && frame.url.startsWith(SETTINGS_URL) && this.tabs.some((tab) => tab.contents === event.sender);
    } catch {
      return false;
    }
  }

  private readonly onBackground = (event: IpcMainEvent, red: unknown, green: unknown, blue: unknown): void => {
    let main = false;
    try {
      main = event.senderFrame === event.sender.mainFrame;
    } catch {}
    const tab = main ? this.tabs.find((item) => item.contents === event.sender) : undefined;
    if (!tab) return;
    const parts = [red, green, blue].map((value) => (typeof value === 'number' && value >= 0 && value <= 255 ? Math.round(value) : -1));
    if (parts.includes(-1)) return;
    tab.setBackground(`#${parts.map((value) => value.toString(16).padStart(2, '0')).join('')}`);
  };

  private saveSoon(): void {
    if (!this.closing) this.hub.saveSoon();
  }

  private saveSession(_sync: boolean): void {
    if (!this.closing) this.hub.saveSession(false);
  }

  snapshot(): WindowSnapshot | null {
    if (!this.current || this.closing || this.win.isDestroyed()) return null;
    const tabs = this.tabs.filter((tab) => !tab.isEmptyStartPage && !tab.isPrivate);
    // If the user closes Aurum on an empty page, restore the last real tab.
    const target = this.current.isEmptyStartPage || this.current.isPrivate
      ? tabs.reduce<Tab | undefined>((latest, tab) => !latest || tab.lastActive > latest.lastActive ? tab : latest, undefined)
      : this.current;
    const normal = this.win.getNormalBounds();
    return {
      tabs: tabs.map((tab) => tab.snapshot()),
      active: target ? Math.max(0, tabs.indexOf(target)) : 0,
      collapsed: this.collapsed,
      groups: this.groups.filter((group) => tabs.some((tab) => tab.group === group.id)).map((group) => ({ ...group })),
      split: this.split && this.split.every((tab) => tabs.includes(tab)) ? { tabs: [tabs.indexOf(this.split[0]), tabs.indexOf(this.split[1])], ratio: this.splitRatio } : undefined,
      bounds: { ...normal, maximized: this.win.isMaximized() },
    };
  }

  private focusUi(): void {
    if (!this.options.offscreen && !this.options.inactive) this.ui.webContents.focus();
  }

  private focusAddress(): void {
    if (this.chromeHidden) return;
    this.focusUi();
    this.ui.webContents.send(CHANNEL.focusAddress);
  }

  private openPanel(kind: PanelKind): void {
    if (this.chromeHidden) return;
    this.focusUi();
    this.ui.webContents.send(CHANNEL.panel, kind);
  }

  private openPalette(mode: 'all' | 'tabs'): void {
    if (this.chromeHidden) return;
    this.focusUi();
    this.ui.webContents.send(CHANNEL.palette, mode);
  }

  private openFind(): void {
    if (this.chromeHidden) return;
    this.focusUi();
    this.ui.webContents.send(CHANNEL.findOpen);
  }

  private setCollapsed(collapsed: boolean): void {
    if (this.hub.tabsTop) return;
    if (this.narrow) this.narrowExpanded = !collapsed;
    else this.collapsed = collapsed;
    this.layout();
    this.push();
    this.saveSoon();
  }

  private command(name: unknown): void {
    const tab = this.current;
    if (name === 'tabs-place') {
      this.setSetting('tabsTop', !this.hub.tabsTop);
      return;
    }
    if (name === 'zoom-in') tab.zoomBy(1);
    else if (name === 'zoom-out') tab.zoomBy(-1);
    else if (name === 'zoom-reset') tab.zoomBy(0);
    else if (name === 'find') this.openFind();
    else if (name === 'print') tab.contents?.print({}, () => {});
    else if (name === 'save') void this.savePage();
    else if (name === 'devtools') this.toggleDevTools();
    else if (name === 'reopen') this.reopenClosed();
    else if (name === 'palette') this.openPalette('all');
    else if (name === 'reader') void this.toggleReader();
    else if (name === 'translate') this.current.toggleTranslate(isGerman() ? 'de' : 'en');
    else if (name === 'new-window') this.hub.openWindow();
    else if (name === 'private') this.openPrivateWindow();
    else if (name === 'update') void this.hub.updater?.install();
    else if (name === 'private-tab') this.openPrivateTab();
    else if (name === 'undo-close') this.undoClose();
    else if (name === 'screenshot') void this.screenshot(false);
    else if (name === 'screenshot-full') void this.screenshot(true);
    else if (name === 'split') this.splitWith(null);
    else if (name === 'unsplit') this.unsplit();
    else if (name === 'dedupe') this.dedupe();
    else if (name === 'pip') void this.mediaAction(this.current, 'pip');
    else if (name === 'close-idle') this.closeIdle();
    else if (name === 'group-site') this.groupSite();
    else if (name === 'profiles' && !this.options.private) this.openSettings('profile');
    else if (name === 'theme-dark' || name === 'theme-light' || name === 'theme-system') this.setSetting('theme', name.slice(6));
    else if (name === 'copy-url' || name === 'copy-markdown') this.copyAddress(tab, name === 'copy-markdown');
    else if (name === 'downloads-folder') void shell.openPath(this.hub.downloadsDir());
    else if (name === 'welcome' && !this.options.private) this.hub.openWelcome();
  }

  private copyAddress(tab: Tab, markdown: boolean): void {
    const url = tab.pageUrl;
    if (!/^https?:/i.test(url)) return;
    const title = (tab.pageTitle || hostOf(url)).replace(/[\[\]]/g, '');
    void clipboard.writeText(markdown ? `[${title}](${url})` : url).catch(() => {});
    this.notice(M().copied);
  }

  private closeIdle(): void {
    const now = Date.now();
    const idle = this.tabs.filter((tab) => tab !== this.current && tab !== this.partner() && !tab.pinned && !tab.summary().audible && now - Math.max(tab.lastActive, tab.hiddenAt) > IDLE_MS);
    this.closeMany(idle, M().closedIdle(idle.length));
  }

  private undoCount = 0;

  private closeMany(tabs: Tab[], text: string): void {
    const before = this.hub.closed.length;
    for (const tab of tabs) this.closeTab(tab);
    this.undoCount = Math.max(0, this.hub.closed.length - before);
    this.notice(text, this.undoCount > 0 ? 'undo-close' : undefined);
  }

  private undoClose(): void {
    const count = this.undoCount;
    this.undoCount = 0;
    const snapshots = this.hub.closed.splice(Math.max(0, this.hub.closed.length - count), count);
    for (const snapshot of snapshots) this.createTab(snapshot, { activate: false });
    this.push();
  }

  private groupSite(): void {
    const host = hostOf(this.current.pageUrl).replace(/^www\./, '');
    if (!host || this.current.pinned) return;
    const same = this.tabs.filter((tab) => !tab.pinned && hostOf(tab.pageUrl).replace(/^www\./, '') === host);
    let id = this.current.group && same.every((tab) => !tab.group || tab.group === this.current.group) ? this.current.group : null;
    if (!id) {
      id = this.newGroup(this.current, true);
      const group = this.groups.find((item) => item.id === id);
      if (group) group.name = host.slice(0, 60);
    }
    if (!id) return;
    for (const tab of same) if (tab.group !== id) this.joinGroup(tab, id);
    this.push();
    this.saveSoon();
  }

  private notice(text: string, action?: NoticeAction): void {
    if (this.uiReady && !this.ui.webContents.isDestroyed()) this.ui.webContents.send(CHANNEL.notice, text, action);
  }

  private async screenshot(full: boolean): Promise<void> {
    const page = this.current.contents;
    if (!page) return;
    try {
      let image: Electron.NativeImage;
      if (full) {
        const debug = page.debugger;
        const owned = !debug.isAttached();
        if (owned) debug.attach('1.3');
        try {
          const metrics = await debug.sendCommand('Page.getLayoutMetrics') as { cssContentSize: { width: number; height: number } };
          const width = Math.ceil(metrics.cssContentSize.width);
          const height = Math.min(Math.ceil(metrics.cssContentSize.height), FULL_SHOT_MAX);
          const shot = await debug.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } }) as { data: string };
          image = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'));
        } finally {
          if (owned) debug.detach();
        }
      } else {
        image = await page.capturePage();
      }
      if (image.isEmpty()) throw new Error('empty');
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })]);
      this.notice(full ? M().screenshotFull : M().screenshotDone);
    } catch {
      this.notice(M().screenshotFailed);
    }
  }

  private splitWith(other: Tab | null): void {
    const tab = this.current;
    if (tab.isSettings && !other) return;
    let partner = other && other !== tab && this.tabs.includes(other) ? other : null;
    if (!partner) partner = this.mru.find((item) => item !== tab && this.tabs.includes(item) && !item.isSettings) ?? null;
    if (!partner) partner = this.createTab({ url: START_URL }, { activate: false, after: tab });
    if (this.split && this.split.includes(tab) && this.split.includes(partner)) return;
    const old = this.split;
    this.split = null;
    if (old) for (const member of old) if (member !== tab && member.view) this.win.contentView.removeChildView(member.view);
    this.split = [tab, partner];
    this.splitRatio = 0.5;
    partner.ensureView();
    this.layout();
    this.restack();
    this.activate(partner);
    this.push();
  }

  private unsplit(): void {
    const pair = this.split;
    if (!pair) return;
    this.split = null;
    for (const member of pair) if (member !== this.current && member.view) {
      member.hiddenAt = Date.now();
      this.win.contentView.removeChildView(member.view);
    }
    this.layout();
    this.restack();
    this.push();
  }

  private dedupe(): void {
    const seen = new Map<string, Tab>();
    const drop: Tab[] = [];
    for (const tab of this.tabs) {
      const url = tab.pageUrl.replace(/#.*$/, '');
      if (tab.pinned || !/^https?:/i.test(url)) continue;
      const first = seen.get(url);
      if (!first) {
        seen.set(url, tab);
      } else if (first === this.current || (tab !== this.current && !this.split?.includes(tab))) {
        drop.push(tab);
      } else {
        drop.push(first);
        seen.set(url, tab);
      }
    }
    this.closeMany(drop, M().deduped(drop.length));
  }

  private mediaTabs(): MediaTab[] {
    const now = Date.now();
    return this.tabs
      .filter((tab) => tab.contents && tab.mediaSeen > 0 && now - tab.mediaSeen < MEDIA_KEEP_MS)
      .sort((a, b) => b.mediaSeen - a.mediaSeen)
      .slice(0, 6)
      .map((tab) => {
        const summary = tab.summary();
        return { id: tab.id, title: summary.title || summary.host, host: summary.host, playing: tab.mediaPlaying || summary.audible, muted: summary.muted };
      });
  }

  private async mediaAction(tab: Tab, action: string): Promise<void> {
    if (action === 'show') {
      this.activate(tab);
    } else if (action === 'mute') {
      tab.toggleMuted();
    } else if (action === 'toggle') {
      await tab.toggleMedia();
    } else if (action === 'pip') {
      const result = await tab.pictureInPicture();
      if (result === 'none') this.notice(M().noVideo);
    }
    this.push();
  }

  private tabInfo(tab: Tab): TabInfo {
    const page = tab.contents;
    if (!page) return { memoryMB: null, sleeping: true };
    const pid = page.getOSProcessId();
    const metric = app.getAppMetrics().find((item) => item.pid === pid);
    const kb = metric ? metric.memory.privateBytes ?? metric.memory.workingSetSize : 0;
    return { memoryMB: metric ? Math.round(kb / 1024) : null, sleeping: false };
  }

  private stepSwitcher(delta: number): void {
    if (!this.switcher) {
      const order = [...this.mru.filter((tab) => this.tabs.includes(tab)), ...this.tabs.filter((tab) => !this.mru.includes(tab))];
      if (order.length < 2) return;
      this.switcher = { ids: order.map((tab) => tab.id), index: 0 };
      this.switcherTimer = setTimeout(() => {
        this.switcherTimer = null;
        if (!this.switcher || !this.uiReady || this.chromeHidden) return;
        this.switcherShown = true;
        this.ui.webContents.send(CHANNEL.switcher, this.switcher);
      }, SWITCHER_DELAY_MS);
    }
    const count = this.switcher.ids.length;
    this.switcher.index = (this.switcher.index + delta + count) % count;
    if (this.switcherShown) this.ui.webContents.send(CHANNEL.switcher, this.switcher);
  }

  private endSwitcher(): { ids: number[]; index: number } | null {
    const switcher = this.switcher;
    if (!switcher) return null;
    this.switcher = null;
    if (this.switcherTimer) clearTimeout(this.switcherTimer);
    this.switcherTimer = null;
    if (this.switcherShown && !this.ui.webContents.isDestroyed()) this.ui.webContents.send(CHANNEL.switcher, null);
    this.switcherShown = false;
    return switcher;
  }

  private commitSwitcher(): void {
    const switcher = this.endSwitcher();
    const target = switcher ? this.byId(switcher.ids[switcher.index]) : null;
    if (target && target !== this.current) this.activate(target);
  }

  private async toggleReader(): Promise<void> {
    const tab = this.current;
    await tab.toggleReader();
    if (tab === this.current) tab.contents?.focus();
  }

  private async savePage(): Promise<void> {
    const page = this.current.contents;
    const url = page?.getURL() ?? '';
    if (!page || !/^https?:|^file:/.test(url)) return;
    const name = (page.getTitle() || hostOf(url) || M().page).replace(/[\/:*?"<>|]+/g, ' ').trim().slice(0, 120) || M().page;
    const result = await dialog.showSaveDialog(this.win, {
      defaultPath: path.join(this.hub.downloadsDir(), `${name}.html`),
      filters: [{ name: M().pageComplete, extensions: ['html'] }, { name: M().pageHtml, extensions: ['htm'] }],
    });
    if (result.canceled || !result.filePath || page.isDestroyed()) return;
    await page.savePage(result.filePath, result.filePath.toLowerCase().endsWith('.htm') ? 'HTMLOnly' : 'HTMLComplete').catch(() => {});
  }

  private toggleDevTools(): void {
    const page = this.current.contents;
    if (!page) return;
    if (page.isDevToolsOpened()) page.closeDevTools();
    else page.openDevTools({ mode: 'detach' });
  }

  private shortcut(input: Input): boolean {
    if (this.switcher && input.type === 'keyUp' && (input.key === 'Control' || input.key === 'Meta')) {
      this.commitSwitcher();
      return false;
    }
    if (input.type !== 'keyDown') return false;
    if (this.switcher && !input.control && !input.meta && input.key !== 'Escape') this.commitSwitcher();
    if (this.switcher && input.key === 'Escape') {
      this.endSwitcher();
      return true;
    }
    this.pendingStartFocus = null;
    if (this.hub.keyRecording) {
      if (input.key === 'Escape') this.hub.recordKey(null);
      else {
        const pressed = comboOf(input);
        if (!pressed) return true;
        this.hub.assignKey(pressed);
      }
      this.hub.pushAll();
      return true;
    }
    if (this.hub.keymap.active) {
      const pressed = comboOf(input);
      const target = pressed ? this.hub.keymap.resolve(pressed) : pressed;
      if (pressed && target === null) return false;
      if (pressed && target && target !== pressed) input = { ...input, ...partsOf(target) } as Input;
    }
    const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const ctrl = input.control && !input.alt;
    const alt = input.alt && !input.control;
    const tab = this.current;
    if (ctrl && !input.shift) {
      switch (key) {
        case 'l':
          this.focusAddress();
          return true;
        case 't':
          this.newEmptyTab();
          return true;
        case 'w':
          this.closeTab(tab);
          return true;
        case 'r':
          tab.reload();
          return true;
        case 'f':
          this.openFind();
          return true;
        case 'd':
          this.toggleBookmark();
          return true;
        case 'h':
          this.openPanel('history');
          return true;
        case 'j':
          this.openPanel('downloads');
          return true;
        case 'b':
          this.setCollapsed(!this.collapsed);
          return true;
        case ',':
          this.openSettings();
          return true;
        case '+':
        case '=':
          tab.zoomBy(1);
          return true;
        case '-':
          tab.zoomBy(-1);
          return true;
        case '0':
          tab.zoomBy(0);
          return true;
        case 'Tab':
          this.stepSwitcher(1);
          return false;
        case 'PageDown':
          this.cycle(1);
          return true;
        case 'PageUp':
          this.cycle(-1);
          return true;
        case 'F5':
          tab.reload(true);
          return true;
        case 'p':
          this.command('print');
          return true;
        case 'k':
          this.openPalette('all');
          return true;
        case 's':
          this.command('save');
          return true;
        case 'n':
          this.command('new-window');
          return true;
      }
      if (/^[1-9]$/.test(key)) {
        const target = key === '9' ? this.tabs[this.tabs.length - 1] : this.tabs[Number(key) - 1];
        if (target) this.activate(target);
        return true;
      }
    }
    if (ctrl && input.shift) {
      switch (key) {
        case 't':
          this.reopenClosed();
          return true;
        case 'Tab':
          this.stepSwitcher(-1);
          return false;
        case 's':
          this.command('screenshot');
          return true;
        case 'r':
          tab.reload(true);
          return true;
        case 'b':
          this.openPanel('bookmarks');
          return true;
        case 'i':
          this.toggleDevTools();
          return true;
        case 'Delete':
          this.openSettings('daten');
          return true;
        case 'n':
          this.command('private-tab');
          return true;
        case 'a':
          this.openPalette('tabs');
          return true;
      }
    }
    if (alt && key === 'd') {
      this.focusAddress();
      return true;
    }
    if (alt && key === 'ArrowLeft') {
      tab.back();
      return true;
    }
    if (alt && key === 'ArrowRight') {
      tab.forward();
      return true;
    }
    switch (key) {
      case 'F6':
        this.focusAddress();
        return true;
      case 'F5':
        tab.reload(input.shift);
        return true;
      case 'F12':
        this.toggleDevTools();
        return true;
      case 'F11':
        this.setChromeHidden(!this.win.isFullScreen(), true);
        return true;
      case 'F3':
        this.openFind();
        return true;
      case 'F9':
        this.command('reader');
        return true;
    }
    if (key === 'Escape' && tab.isLoading) tab.stop();
    return false;
  }

  private fromUi(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const frame = event.senderFrame;
    return !!frame && !this.ui.webContents.isDestroyed() && frame === this.ui.webContents.mainFrame && frame.url.startsWith('app://aurum/');
  }

  private readonly handlers: Array<[string, (...args: unknown[]) => void]> = [
    [CHANNEL.navigate, (input) => {
      if (typeof input !== 'string' || input.length > 8192) return;
      this.freeFromAgent();
      this.current.navigate(input);
      this.current.contents?.focus();
    }],
    [CHANNEL.back, () => this.current.back()],
    [CHANNEL.forward, () => this.current.forward()],
    [CHANNEL.reload, () => {
      this.freeFromAgent();
      this.current.reload();
    }],
    [CHANNEL.stop, () => this.current.stop()],
    [CHANNEL.focusPage, () => this.current.contents?.focus()],
    [CHANNEL.ready, () => {
      this.uiReady = true;
      this.push();
    }],
    [CHANNEL.paint, (epochMs) => {
      if (typeof epochMs === 'number' && Number.isFinite(epochMs)) this.options.onPaint(epochMs);
    }],
    [CHANNEL.newTab, () => {
      this.newEmptyTab();
    }],
    [CHANNEL.closeTab, (id) => {
      const tab = this.byId(id);
      if (tab) this.closeTab(tab);
    }],
    [CHANNEL.activateTab, (id) => {
      const tab = this.byId(id);
      if (tab) this.activate(tab);
    }],
    [CHANNEL.moveTab, (id, beforeId, group) => {
      const tab = this.byId(id);
      if (tab) this.moveTab(tab, this.byId(beforeId), group === undefined ? undefined : typeof group === 'string' ? group : null);
    }],
    [CHANNEL.toggleMute, (id) => this.byId(id)?.toggleMuted()],
    [CHANNEL.tabMenu, (id) => {
      const tab = this.byId(id);
      if (!tab) return;
      showTabMenu(this.win, tab, {
        reload: () => tab.reload(),
        duplicate: () => {
          this.createTab({ ...tab.snapshot(), pinned: false }, { activate: true, after: tab });
        },
        togglePin: () => this.togglePin(tab),
        toggleMute: () => tab.toggleMuted(),
        close: () => this.closeTab(tab),
        closeOthers: () => {
          const others = this.tabs.filter((item) => item !== tab && !item.pinned);
          this.closeMany(others, M().closedTabs(others.length));
        },
        reopen: () => this.reopenClosed(),
        canReopen: this.hub.closed.length > 0,
        onlyTab: this.tabs.length === 1,
        groups: this.groups,
        toNewGroup: () => this.newGroup(tab),
        toGroup: (groupId) => this.joinGroup(tab, groupId),
        ungroup: () => this.leaveGroup(tab),
        toNewWindow: () => this.moveToNewWindow(tab),
        split: () => (this.split?.includes(tab) ? this.unsplit() : tab === this.current ? this.splitWith(null) : this.splitWith(tab)),
        inSplit: !!this.split?.includes(tab),
        dedupe: () => this.dedupe(),
        hasDuplicates: this.hasDuplicates(),
        sleep: () => {
          if (tab !== this.current && tab !== this.partner() && tab.discard()) {
            this.push();
            this.saveSoon();
          }
        },
        canSleep: tab !== this.current && tab !== this.partner() && !!tab.view,
        copy: () => this.copyAddress(tab, false),
        canCopy: /^https?:/i.test(tab.pageUrl),
        closeBelow: () => {
          const below = this.tabs.slice(this.tabs.indexOf(tab) + 1).filter((item) => !item.pinned);
          this.closeMany(below, M().closedTabs(below.length));
        },
        hasBelow: this.tabs.slice(this.tabs.indexOf(tab) + 1).some((item) => !item.pinned),
      });
    }],
    [CHANNEL.groupAction, (action, id, value) => {
      if (typeof id === 'string' && typeof action === 'string') this.groupAction(action, id, value);
    }],
    [CHANNEL.collapsed, (collapsed) => this.setCollapsed(collapsed === true)],
    [CHANNEL.overlay, (open) => {
      this.overlay = open === true;
      this.restack();
    }],
    [CHANNEL.toggleBookmark, () => this.toggleBookmark()],
    [CHANNEL.resetZoom, () => this.current.zoomBy(0)],
    [CHANNEL.command, (name) => this.command(name)],
    [CHANNEL.shields, (on) => this.setShields(on === true)],
    [CHANNEL.shieldSet, (key, value) => this.setShield(key, value)],
    [CHANNEL.shieldReset, () => this.resetShield()],
    [CHANNEL.newPrivateTab, () => {
      this.openPrivateTab();
    }],
    [CHANNEL.openProfile, (id) => {
      if (typeof id === 'string' && !this.options.private) this.hub.profiles.launch(id);
    }],
    [CHANNEL.openSettings, (section) => this.openSettings(typeof section === 'string' && /^websites\/[a-z0-9.:[\]-]{1,253}$/.test(section) ? section : undefined)],
    [CHANNEL.welcomeDone, () => this.hub.finishWelcome()],
    [CHANNEL.passwordAnswer, (id, choice) => {
      const wc = this.current.contents;
      if (wc && typeof id === 'number' && (choice === 'save' || choice === 'never' || choice === 'dismiss')) this.hub.vault.answer(wc.id, id, choice);
    }],
    [CHANNEL.permissionAnswer, (id, choice) => {
      const wc = this.current.contents;
      if (wc && typeof id === 'number' && (choice === 'allow' || choice === 'block' || choice === 'dismiss')) this.options.sites.answer(wc.id, id, choice, !this.current.isPrivate);
    }],
    [CHANNEL.permissionReset, () => {
      this.options.sites.reset(this.current.pageUrl);
      this.push();
    }],
    [CHANNEL.searchWith, (id, text) => {
      if (typeof id !== 'string' || typeof text !== 'string' || !text.trim() || text.length > 4096) return;
      void this.current.load(searchUrl(text.trim(), id));
      this.current.contents?.focus();
    }],
    [CHANNEL.openPopup, () => {
      const tab = this.current;
      const url = tab.lastPopup;
      if (!url || !isOpenable(url)) return;
      tab.lastPopup = null;
      this.createTab({ url }, { activate: true, after: tab });
    }],
    [CHANNEL.find, (text, forward, next) => {
      if (typeof text === 'string' && text.length <= 512) this.current.find(text, forward !== false, next === true);
    }],
    [CHANNEL.stopFind, () => {
      this.current.stopFind();
      this.current.contents?.focus();
    }],
    [CHANNEL.openPinned, (url) => {
      if (typeof url !== 'string' || !/^https?:/i.test(url)) return;
      const known = this.tabs.find((tab) => tab.pinned && tab.pageUrl === url);
      const tab = known ?? this.createTab({ url }, { activate: true });
      if (known) this.activate(known);
      else this.togglePin(tab);
    }],
    [CHANNEL.openUrl, (url, newTab) => {
      if (typeof url !== 'string' || !isOpenable(url)) return;
      if (newTab === true) {
        this.createTab({ url }, { activate: true });
        return;
      }
      this.freeFromAgent();
      void this.current.load(url);
      this.current.contents?.focus();
    }],
    [CHANNEL.downloadAction, (id, action) => {
      if (typeof id === 'number' && typeof action === 'string' && DOWNLOAD_ACTIONS.has(action)) this.hub.downloads.act(id, action as DownloadAction);
    }],
    [CHANNEL.splitRatio, (ratio) => {
      if (typeof ratio !== 'number' || !Number.isFinite(ratio) || !this.split) return;
      const next = Math.min(Math.max(ratio, 0.1), 0.9);
      if (next === this.splitRatio) return;
      this.splitRatio = next;
      this.layout();
      this.hub.saveSoon();
    }],
    [CHANNEL.dock, (width) => {
      const next = typeof width === 'number' && Number.isFinite(width) ? Math.round(Math.min(Math.max(width, 0), 720)) : 0;
      if (next === this.dock) return;
      this.dock = next;
      this.layout();
    }],
    [CHANNEL.copyText, (text) => {
      if (typeof text === 'string' && text.length <= 10000) void clipboard.writeText(text).catch(() => {});
    }],
    [CHANNEL.mediaAction, (id, action) => {
      const tab = this.byId(id);
      if (tab && typeof action === 'string' && ['toggle', 'mute', 'pip', 'show'].includes(action)) void this.mediaAction(tab, action);
    }],
    [CHANNEL.preconnect, (url) => {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || url.length > 2048) return;
      let origin = '';
      try {
        origin = new URL(url).origin;
      } catch {
        return;
      }
      const now = Date.now();
      if (now - (this.preconnected.get(origin) ?? 0) < PRECONNECT_EVERY_MS) return;
      this.preconnected.set(origin, now);
      if (this.preconnected.size > 200) this.preconnected.clear();
      this.options.pageSession.preconnect({ url: origin, numSockets: 1 });
    }],
    [CHANNEL.extensionMenu, (id) => {
      if (typeof id === 'string') this.extensionMenu(id);
    }],
    [CHANNEL.extensionPin, (id, on) => {
      if (typeof id === 'string') this.hub.extensions?.setPinned(id, on === true);
    }],
    [CHANNEL.promptAnswer, (id, yes) => {
      if (this.pendingPrompt && id === this.pendingPrompt.data.id) this.finishPrompt(yes === true);
    }],
    [CHANNEL.extensionAnswer, (id, allow) => {
      if (typeof id === 'string') this.answerExtension(id, allow === true);
    }],
    [CHANNEL.extensionsManage, () => this.openSettings('erweiterungen')],
    [CHANNEL.extensionStore, () => {
      this.createTab({ url: STORE_URL }, { activate: true });
    }],
    [CHANNEL.downloadsSeen, () => {
      this.hub.downloads.unseen = false;
      this.push();
    }],
  ];

  private readonly bound: Array<[string, (event: IpcMainEvent, ...args: unknown[]) => void]> = [];

  private freeFromAgent(): void {
    const contents = this.current.contents;
    if (contents) releaseAgent(contents);
  }

  private bind(): void {
    for (const [channel, handler] of this.handlers) {
      const guarded = (event: IpcMainEvent, ...args: unknown[]) => {
        if (this.fromUi(event)) handler(...args);
      };
      ipcMain.on(channel, guarded);
      this.bound.push([channel, guarded]);
    }
    ipcMain.on(PAGE_CHANNEL.background, this.onBackground);
    live.add(this);
    this.handle(PAGE_CHANNEL.settingsGet, (event) => {
      if (!this.fromSettings(event)) return null;
      void this.measureCache();
      void this.checkDefault();
      if (!this.options.private) this.hub.profiles.refresh();
      return this.settingsState();
    });
    this.handle(PAGE_CHANNEL.settingsSet, (event, key, value) => {
      if (this.fromSettings(event)) return this.setSetting(key, value);
    });
    this.handle(PAGE_CHANNEL.settingsQuery, (event, name, arg) => this.fromSettings(event) ? this.options.siteData.query(name, arg).catch(() => null) : null);
    this.handle(PAGE_CHANNEL.settingsAct, async (event, name, arg) => (this.fromSettings(event) ? this.settingsAction(name, arg).catch(() => false) : false));
    this.handle(CHANNEL.welcomeGet, (event) => {
      if (!this.fromUi(event)) return null;
      void this.checkDefault();
      return this.settingsState();
    });
    this.handle(CHANNEL.welcomeSet, (event, key, value) => {
      if (this.fromUi(event) && (key === 'theme' || key === 'engine')) this.setSetting(key, value);
    });
    this.handle(CHANNEL.welcomeAct, async (event, name, arg) => (this.fromUi(event) && (name === 'make-default' || name === 'bookmarks-import') ? this.settingsAction(name, arg).catch(() => false) : false));
    this.handle(CHANNEL.certificate, (event) => (this.fromUi(event) ? certificateOf(this.current.pageUrl) : null));
    this.handle(CHANNEL.shieldBlocked, (event) => {
      const tab = this.current;
      const id = tab.contents?.id;
      return this.fromUi(event) && id !== undefined ? this.dispatcherOf(tab).blocked(id).slice(0, 60) : [];
    });
    this.handle(CHANNEL.downloadIcon, (event, id) => (this.fromUi(event) && typeof id === 'number' ? this.hub.downloads.icon(id) : ''));
    this.handle(CHANNEL.tabInfo, (event, id) => {
      const tab = this.fromUi(event) ? this.byId(id) : null;
      return tab ? this.tabInfo(tab) : null;
    });
    this.handle(PAGE_CHANNEL.startSuggest, async (event, text): Promise<SuggestionItem[]> => {
      if (!this.fromStart(event) || typeof text !== 'string' || !text.trim() || text.length > 512) return [];
      return (await this.suggestions(text)).slice(0, 6);
    });
    this.handle(PAGE_CHANNEL.startHide, (event, url) => {
      if (!this.fromStart(event) || typeof url !== 'string') return false;
      return this.hub.hideTile(url);
    });
    this.handle(PAGE_CHANNEL.lookSet, (event, patch) => (this.fromStart(event) ? this.hub.setLook(patch) : null));
    this.handle(PAGE_CHANNEL.lookReset, (event) => (this.fromStart(event) ? this.hub.resetLook() : null));
    this.handle(PAGE_CHANNEL.lookFile, async (event, slot, source) => {
      if (!this.fromStart(event) || (slot !== 'background' && slot !== 'logo') || typeof source !== 'string') return null;
      if (source) return path.isAbsolute(source) ? this.hub.setLookFile(slot, source) : null;
      const pictures = ['png', 'apng', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'heic', 'heif', 'tif', 'tiff', 'jxl', 'jxr', 'wdp', 'jp2', 'dds', 'tga', 'psd', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2'];
      const videos = ['mp4', 'm4v', 'webm', 'mov', 'mkv', 'ogv', 'avi', 'wmv', 'mpg', 'mpeg', 'flv'];
      const picked = await dialog.showOpenDialog(this.win, { properties: ['openFile'], filters: [{ name: M().lookFilter, extensions: [...pictures, ...videos] }, { name: '*.*', extensions: ['*'] }] });
      const file = picked.canceled ? undefined : picked.filePaths[0];
      return file ? this.hub.setLookFile(slot, file) : { look: this.hub.look };
    });
    this.handle(CHANNEL.passwordList, (event) => (this.fromUi(event) ? this.hub.vault.list() : []));
    this.handle(CHANNEL.passwordCopy, (event, id) => this.fromUi(event) && typeof id === 'string' && this.hub.vault.copy(id));
    this.handle(CHANNEL.passwordDelete, (event, id) => {
      if (this.fromUi(event) && typeof id === 'string') this.hub.vault.remove(id);
    });
    this.handle(CHANNEL.passwordGenerate, (event) => this.fromUi(event) && this.hub.vault.generate());
    this.handle(CHANNEL.suggest, async (event, text): Promise<SuggestionItem[]> => {
      if (!this.fromUi(event) || typeof text !== 'string' || text.length > 512) return [];
      return this.suggestions(text);
    });
    this.handle(CHANNEL.list, async (event, kind, query): Promise<ListEntry[]> => {
      if (!this.fromUi(event) || (kind !== 'history' && kind !== 'bookmarks') || typeof query !== 'string') return [];
      return this.options.data.list(kind, query.slice(0, 256)).catch(() => []);
    });
    this.handle(CHANNEL.editBookmark, async (event, url, title, folder): Promise<void> => {
      if (!this.fromUi(event) || typeof url !== 'string' || typeof title !== 'string' || typeof folder !== 'string') return;
      const cleanFolder = folder.split('/').map((part) => part.trim()).filter(Boolean).join('/');
      await this.options.data.editBookmark(url, title.trim().slice(0, 500), cleanFolder.slice(0, 300)).catch(() => {});
    });
    this.handle(CHANNEL.removeEntry, async (event, kind, url): Promise<void> => {
      if (!this.fromUi(event) || (kind !== 'history' && kind !== 'bookmarks') || typeof url !== 'string') return;
      await this.options.data.remove(kind, url).catch(() => {});
      if (kind === 'bookmarks') {
        this.bookmarked.set(url, false);
        this.push();
      }
    });
  }

  private unbind(): void {
    for (const [channel, guarded] of this.bound) ipcMain.off(channel, guarded);
    this.bound.length = 0;
    ipcMain.off(PAGE_CHANNEL.background, this.onBackground);
    live.delete(this);
  }

  private readonly handles = new Map<string, (event: IpcMainInvokeEvent, ...args: any[]) => unknown>();

  private handle(channel: string, handler: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void {
    this.handles.set(channel, handler);
    if (routed.has(channel)) return;
    routed.add(channel);
    ipcMain.handle(channel, (event, ...args) => {
      const shells = [...live];
      const owner = shells.find((shell) => shell.fromUi(event) || shell.fromSettings(event) || shell.fromStart(event)) ?? shells[0];
      const found = owner?.handles.get(channel);
      return found ? found(event, ...args) : null;
    });
  }
}
