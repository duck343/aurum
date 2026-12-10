import { app, type BaseWindow, type Session, type WebContents } from 'electron';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KEY_ACTIONS, Keymap, cleanKeys } from '../shared/keys';
import { LOOK_DEFAULT, cleanLook, mergeLook, type Look, type LookSlot, type LookState } from '../shared/look';
import type { KeyEntry, KeyNote, LanguageChoice, SettingsState, TabGroup, ThemeChoice, UpdateState } from '../shared/types';
import { agentDrives, clearPasswordFields, noteAgent, noteScript, userMayPick, watchAgent, type AgentPages } from './agent-pages';
import { Autofill } from './autofill';
import { automationHandlers } from './automation';
import { ControlServer, type ControlStatus } from './control';
import { defaultStatus, openDefaultsPage, registerSelf } from './default-browser';
import { Downloads } from './downloads';
import { LookError, cleanLookFile, importLookFile, removeLookFile } from './look-files';
import { Profiles } from './profiles';
import { currentUrls } from './legacy';
import { ENGINES, cleanEngine, cleanEngines, setCustomEngines, type Engine } from '../shared/engines';
import { START_URL, setEngine } from './navigation';
import { PasswordVault } from './passwords';
import type { ShieldRules } from './shield-rules';
import { applySpelling } from './spelling';
import { readJson, writeJson } from './store';
import type { Extensions } from './extensions';
import type { Tab, TabSnapshot } from './tabs';
import type { Updater } from './updater';
import { MORE_DEFAULTS, SLEEP_CHOICES } from '../shared/types';
import { siteOf } from '../shared/site';
import { cleanMore } from './more-settings';
import { setLean } from './lean';
import { applyDns, applyProxy } from './network-settings';

const SESSION_FILE = 'session.json';
const ZOOM_FILE = 'zoom.json';
const TILES_FILE = 'tiles.json';
const LOOK_FILE = 'look.json';
const ZOOM_LIMIT = 500;
const SETTINGS_FILE = 'settings.json';
const MAX_CLOSED = 20;

export interface WindowSnapshot {
  tabs: TabSnapshot[];
  active: number;
  collapsed: boolean;
  groups: TabGroup[];
  split?: { tabs: number[]; ratio: number };
  bounds?: { x: number; y: number; width: number; height: number; maximized: boolean };
}

interface SavedSession {
  version: 1 | 2;
  tabs?: TabSnapshot[];
  active?: number;
  collapsed?: boolean;
  windows?: WindowSnapshot[];
}

export interface HubWindow {
  readonly win: BaseWindow;
  lastFocus: number;
  tabList(): Tab[];
  currentTab(): Tab;
  showTab(tab: Tab): void;
  closeTabFromHost(tab: Tab): void;
  openFromHost(url: string, newTab: boolean, activate?: boolean): Promise<Tab>;
  captureTab(tab: Tab): Promise<Electron.NativeImage>;
  snapshot(): WindowSnapshot | null;
  push(): void;
  applyTabsPlace(): void;
  applyLook(): void;
  noteBlocked(webContentsId: number): void;
  open(url: string): void;
  focus(): void;
  nextPlace(): { x: number; y: number; width: number; height: number };
  openPrivateWindow(url?: string): number | null;
  readonly isPrivate: boolean;
  askExtension(ask: import('../shared/types').ExtensionInstallAsk): Promise<boolean>;
  openForExtension(url: string | undefined, active: boolean): [WebContents, BaseWindow];
  ownsContents(contents: WebContents): Tab | null;
  showSettings(section: string): void;
  selectContents(contents: WebContents): void;
  closeContents(contents: WebContents): void;
  attachExtensions(): void;
}

export interface NewWindow {
  restore: WindowSnapshot | null;
  startUrl: string | null;
  adopt?: Tab;
  place?: { x: number; y: number; width: number; height: number };
}

function zoomHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname.replace(/^www\./, '') : null;
  } catch {
    return null;
  }
}

export class Hub {
  readonly windows: HubWindow[] = [];
  readonly downloads: Downloads;
  readonly vault: PasswordVault;
  readonly autofill: Autofill;
  readonly control: ControlServer;
  readonly closed: TabSnapshot[] = [];
  readonly profiles = new Profiles();
  private readonly zoom = new Map<string, number>(Object.entries(readJson<Record<string, number>>(ZOOM_FILE, {})).filter(([, value]) => typeof value === 'number' && value >= 0.25 && value <= 5));
  readonly hiddenTiles = new Set<string>(readJson<{ hidden?: string[] }>(TILES_FILE, {}).hidden ?? []);
  private readonly saved = readJson<{ more?: unknown; engine?: string; mcp?: boolean; theme?: string; restore?: boolean; tabSleep?: boolean; sleepMinutes?: number; language?: string; updates?: boolean; spelling?: boolean; dense?: boolean; tabsTop?: boolean; downloadDir?: string; downloadAsk?: boolean; danger?: boolean; engines?: unknown; keys?: unknown; clearOnExit?: { history?: boolean; site?: boolean; cache?: boolean } }>(SETTINGS_FILE, {});
  more = cleanMore(this.saved.more, { ...MORE_DEFAULTS, startMode: this.saved.restore === false ? 'newtab' : 'continue' });
  readonly hardwareAtStart = this.more.hardware;
  customEngines: Engine[] = this.loadEngines();
  engine = setEngine(this.saved.engine ?? 'brave');
  theme: ThemeChoice = this.saved.theme === 'light' || this.saved.theme === 'dark' ? this.saved.theme : 'system';
  restore = this.more.startMode === 'continue';
  updates = this.saved.updates !== false;
  spelling = this.saved.spelling !== false;
  dense = this.saved.dense === true;
  tabsTop = this.saved.tabsTop === true;
  look: Look = cleanLook(readJson<unknown>(LOOK_FILE, {}), cleanLookFile);
  danger = this.saved.danger !== false;
  readonly keymap = new Keymap(cleanKeys(this.saved.keys));
  keyRecording: string | null = null;
  keyNote: KeyNote | null = null;
  private keyTimer: NodeJS.Timeout | null = null;
  clearOnExit = { history: this.saved.clearOnExit?.history === true, site: this.saved.clearOnExit?.site === true, cache: this.saved.clearOnExit?.cache === true };
  downloadDir = typeof this.saved.downloadDir === 'string' ? this.saved.downloadDir : '';
  downloadAsk = this.saved.downloadAsk === true;
  spellSessions: Session[] = [];
  updater: Updater | null = null;
  language: LanguageChoice = this.saved.language === 'de' || this.saved.language === 'en' ? this.saved.language : 'system';
  readonly languageAtStart = this.language;
  showWelcome = process.argv.includes('--aurum-welcome') || (!process.argv.includes('--aurum-test-offscreen') && ![SETTINGS_FILE, SESSION_FILE].some((name) => existsSync(path.join(app.getPath('userData'), name))));
  sleep = this.saved.tabSleep === true;
  sleepMinutes = SLEEP_CHOICES.includes(this.saved.sleepMinutes ?? 0) ? this.saved.sleepMinutes! : 5;
  mcpStatus: ControlStatus = 'off';
  cacheMB: number | null = null;
  ioNote: SettingsState['ioNote'] = null;
  defaultBrowser: SettingsState['defaultBrowser'] = 'unknown';
  quitting = false;
  defaultWaiting = false;
  private defaultTimer: NodeJS.Timeout | null = null;
  create: ((init: NewWindow) => HubWindow) | null = null;
  extensions: Extensions | null = null;
  agent: AgentPages | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(pageSession: Session, readonly shields: ShieldRules, mcpForced: boolean) {
    setLean(this.more.lean);
    shields.onChange(() => {
      this.applyPageSettings();
      this.pushAll();
    });
    this.downloads = new Downloads(pageSession, () => this.pushAll(), () => ({ dir: this.downloadsDir(), ask: this.downloadAsk }), () => this.more.downloadKeep);
    this.vault = new PasswordVault(pageSession, () => this.pushAll(), agentDrives, userMayPick);
    this.autofill = new Autofill(pageSession, () => this.mcpStatus !== 'connected', (origin) => this.vault.hasLogin(origin), (contents) => this.windows.find((window) => window.ownsContents(contents))?.showSettings('autofill'));
    this.control = new ControlServer(
      watchAgent(automationHandlers({
        list: () => this.windows.flatMap((window) => window.tabList()),
        current: () => this.focused()!.currentTab(),
        byId: (id) => this.windows.flatMap((window) => window.tabList()).find((tab) => tab.id === id) ?? null,
        open: (url, newTab, activate) => this.focused()!.openFromHost(url, newTab, activate),
        capture: (tab) => {
          const owner = this.ownerOf(tab);
          if (!owner) throw new Error('Tab nicht gefunden');
          return owner.captureTab(tab);
        },
        activate: (tab) => {
          const owner = this.ownerOf(tab);
          owner?.showTab(tab);
        },
        close: (tab) => this.ownerOf(tab)?.closeTabFromHost(tab),
        windows: () => {
          const focused = this.focused();
          return this.windows.map((window) => ({ id: window.win.id, title: window.win.getTitle(), focused: window === focused, private: window.isPrivate, tabs: window.tabList(), current: window.currentTab(), bounds: window.win.getBounds() }));
        },
        windowOf: (tab) => this.ownerOf(tab)?.win.id ?? null,
        agent: () => this.agent,
        script: (wc) => noteScript(wc),
        hold: async (wc) => {
          noteAgent(wc);
          if (!this.vault.filledIn(wc.id)) return;
          await clearPasswordFields(wc);
          await new Promise<void>((resolve) => setTimeout(resolve, 150));
          await clearPasswordFields(wc);
        },
        openWindow: (url) => {
          const made = this.openWindow({ startUrl: url });
          if (!made) throw new Error('Fenster konnte nicht geoeffnet werden');
          made.focus();
          return made.currentTab();
        },
        openPrivate: (url) => {
          const from = this.focused();
          if (!from) throw new Error('Kein Fenster offen');
          return from.openPrivateWindow(url ?? undefined);
        },
        focusWindow: (id) => {
          const target = this.windows.find((window) => window.win.id === id);
          if (!target) return false;
          target.focus();
          target.lastFocus = Date.now();
          return true;
        },
        closeWindow: (id) => {
          const target = this.windows.find((window) => window.win.id === id);
          if (!target) return false;
          target.win.close();
          return true;
        },
      })),
      (status) => {
        this.mcpStatus = status;
        this.pushAll();
      },
    );
    app.on('before-quit', () => {
      this.quitting = true;
      this.saveSession(true);
    });
    if (this.saved.mcp === true || mcpForced) this.control.start();
  }

  add(window: HubWindow): void {
    this.windows.push(window);
    window.lastFocus = Date.now();
    this.pushAll();
  }

  remove(window: HubWindow): void {
    const index = this.windows.indexOf(window);
    if (index < 0) return;
    const last = this.windows.length === 1;
    if (last && !this.quitting) this.saveSession(true);
    if (last) this.control.stop();
    this.windows.splice(index, 1);
    if (!this.quitting && !last) this.saveSession(true);
    this.pushAll();
  }

  focused(): HubWindow | null {
    return this.windows.reduce<HubWindow | null>((best, window) => (!best || window.lastFocus > best.lastFocus ? window : best), null);
  }

  ownerOf(tab: Tab): HubWindow | null {
    return this.windows.find((window) => window.tabList().includes(tab)) ?? null;
  }

  openWindow(init: Partial<NewWindow> = {}): HubWindow | null {
    if (!this.create) return null;
    const from = this.focused();
    return this.create({ restore: init.restore ?? null, startUrl: init.startUrl ?? (init.restore || init.adopt ? null : START_URL), adopt: init.adopt, place: init.place ?? (from && !init.restore ? from.nextPlace() : undefined) });
  }

  async checkDefault(): Promise<void> {
    const next = await defaultStatus().catch(() => 'unknown' as const);
    if (next === 'yes') this.stopDefaultWatch();
    if (next === this.defaultBrowser) return;
    this.defaultBrowser = next;
    this.pushAll();
  }

  async makeDefault(): Promise<boolean> {
    if (app.isPackaged) await registerSelf(process.execPath);
    await this.checkDefault();
    if (this.defaultBrowser === 'yes') return true;
    await openDefaultsPage(this.defaultBrowser !== 'unregistered');
    this.stopDefaultWatch();
    this.defaultWaiting = true;
    this.pushAll();
    const end = Date.now() + 120000;
    this.defaultTimer = setInterval(() => {
      if (Date.now() > end) {
        this.stopDefaultWatch();
        this.pushAll();
        return;
      }
      void this.checkDefault();
    }, 1500);
    this.defaultTimer.unref();
    return true;
  }

  private stopDefaultWatch(): void {
    if (this.defaultTimer) clearInterval(this.defaultTimer);
    this.defaultTimer = null;
    if (this.defaultWaiting) {
      this.defaultWaiting = false;
      this.pushAll();
    }
  }

  pushAll(): void {
    for (const window of this.windows) window.push();
  }

  refreshProfiles(): void {
    const before = JSON.stringify(this.profiles.list());
    this.profiles.refresh();
    if (JSON.stringify(this.profiles.list()) !== before) this.pushAll();
  }

  profileSeed(): Record<string, unknown> {
    return { more: this.more, restore: this.restore, engine: this.engine, theme: this.theme, language: this.language, tabSleep: this.sleep, sleepMinutes: this.sleepMinutes, spelling: this.spelling, dense: this.dense, tabsTop: this.tabsTop, danger: this.danger, keys: this.keymap.custom, engines: this.customEngines.map(({ name, url, keyword }) => ({ name, url, keyword })) };
  }

  remember(snapshot: TabSnapshot): void {
    this.closed.push(snapshot);
    if (this.closed.length > MAX_CLOSED) this.closed.shift();
  }

  finishWelcome(): void {
    if (!this.showWelcome) return;
    this.showWelcome = false;
    this.saveSettings();
    this.pushAll();
  }

  openWelcome(): void {
    this.showWelcome = true;
    this.pushAll();
  }

  saveSettings(): void {
    writeJson(SETTINGS_FILE, { more: this.more, engine: this.engine, mcp: this.mcpStatus !== 'off', theme: this.theme, restore: this.restore, tabSleep: this.sleep, sleepMinutes: this.sleepMinutes, language: this.language, updates: this.updates, spelling: this.spelling, dense: this.dense, tabsTop: this.tabsTop, downloadDir: this.downloadDir, downloadAsk: this.downloadAsk, danger: this.danger, clearOnExit: this.clearOnExit, keys: this.keymap.custom, engines: this.customEngines.map(({ name, url, keyword }) => ({ name, url, keyword })) });
  }

  keyEntries(): KeyEntry[] {
    const custom = this.keymap.custom;
    return KEY_ACTIONS.map((action) => ({ id: action.id, combo: this.keymap.comboFor(action.id), custom: !!custom[action.id] }));
  }

  recordKey(id: string | null): void {
    if (this.keyTimer) clearTimeout(this.keyTimer);
    this.keyTimer = null;
    this.keyRecording = id && KEY_ACTIONS.some((action) => action.id === id) ? id : null;
    if (this.keyRecording) {
      this.keyNote = null;
      this.keyTimer = setTimeout(() => {
        this.keyRecording = null;
        this.pushAll();
      }, 15000);
      this.keyTimer.unref();
    }
  }

  assignKey(combo: string): void {
    const id = this.keyRecording;
    if (!id) return;
    const result = this.keymap.set(id, combo);
    this.recordKey(null);
    if (result === 'ok') {
      this.keyNote = null;
      this.saveSettings();
    } else {
      this.keyNote = result === 'invalid' ? { id, kind: 'invalid', other: '' } : { id, kind: 'taken', other: result.taken };
    }
  }

  resetKey(id?: string): void {
    this.recordKey(null);
    this.keyNote = null;
    this.keymap.reset(id);
    this.saveSettings();
  }

  private loadEngines(): Engine[] {
    const list = cleanEngines(this.saved.engines);
    setCustomEngines(list);
    return list;
  }

  addEngine(input: unknown): boolean {
    const engine = cleanEngine(input, [...ENGINES, ...this.customEngines]);
    if (!engine || this.customEngines.length >= 20) return false;
    this.customEngines = [...this.customEngines, engine];
    setCustomEngines(this.customEngines);
    this.saveSettings();
    return true;
  }

  removeEngine(id: string): boolean {
    if (!this.customEngines.some((engine) => engine.id === id)) return false;
    this.customEngines = this.customEngines.filter((engine) => engine.id !== id);
    setCustomEngines(this.customEngines);
    if (this.engine === id) this.engine = setEngine('brave');
    this.saveSettings();
    return true;
  }

  downloadsDir(): string {
    if (this.downloadDir && path.isAbsolute(this.downloadDir)) {
      try {
        if (statSync(this.downloadDir).isDirectory()) return this.downloadDir;
      } catch {}
    }
    return app.getPath('downloads');
  }

  applySpelling(): void {
    applySpelling(this.spellSessions, this.spelling, this.more.spellLanguages);
  }

  async setMore(input: unknown): Promise<void> {
    const before = this.more;
    this.more = cleanMore(input, before);
    this.restore = this.more.startMode === 'continue';
    this.saveSettings();
    setLean(this.more.lean);
    if (JSON.stringify(before.spellLanguages) !== JSON.stringify(this.more.spellLanguages)) this.applySpelling();
    if ((before.dnsMode !== 'auto' || this.more.dnsMode !== 'auto') && (before.dnsMode !== this.more.dnsMode || before.dnsServer !== this.more.dnsServer || before.dnsCustom !== this.more.dnsCustom)) applyDns(this.more);
    if (before.proxyMode !== this.more.proxyMode || before.proxyRules !== this.more.proxyRules) await applyProxy(this.spellSessions, this.more);
    this.applyPageSettings();
    this.pushAll();
  }

  async resetSettings(): Promise<void> {
    this.engine = setEngine('brave');
    this.theme = 'system';
    this.dense = false;
    this.tabsTop = false;
    this.sleep = false;
    this.sleepMinutes = 5;
    this.spelling = true;
    this.danger = true;
    this.updates = true;
    this.updater?.setAuto(true);
    this.clearOnExit = { history: false, site: false, cache: false };
    this.downloadDir = '';
    this.downloadAsk = false;
    this.resetKey();
    this.shields.resetDefaults();
    this.resetLook();
    this.hiddenTiles.clear();
    writeJson(TILES_FILE, { hidden: [] });
    this.vault.setOption('offer', true);
    this.vault.setOption('fill', true);
    this.autofill.setEnabled(true);
    await this.setMore(MORE_DEFAULTS);
    this.applySpelling();
    for (const window of this.windows) window.applyTabsPlace();
  }

  applyPageSettings(): void {
    for (const window of this.windows) for (const tab of window.tabList()) tab.applySettings();
  }

  zoomEntries(): Array<[string, number]> {
    return [...this.zoom];
  }

  clearZoom(site?: string): void {
    for (const host of this.zoom.keys()) if (!site || siteOf(host) === site) this.zoom.delete(host);
    writeJson(ZOOM_FILE, Object.fromEntries(this.zoom));
    this.applyPageSettings();
  }

  siteZoom(site: string, factor: number | null): void {
    this.clearZoom(site);
    if (factor !== null) {
      const hosts = new Set([site, ...this.windows.flatMap((window) => window.tabList()).map((tab) => zoomHost(tab.pageUrl)).filter((host): host is string => !!host && siteOf(host) === site)]);
      for (const host of hosts) this.setZoom(`https://${host}`, factor);
    }
    this.applyPageSettings();
  }

  updateState(): UpdateState {
    return this.updater?.state ?? { phase: 'off', version: null, installable: false, progress: 0, auto: this.updates, store: false };
  }

  zoomFor(url: string): number | null {
    const host = zoomHost(url);
    return host ? this.zoom.get(host) ?? this.more.defaultZoom : null;
  }

  setZoom(url: string, factor: number): void {
    const host = zoomHost(url);
    if (!host || !Number.isFinite(factor) || factor < 0.25 || factor > 5) return;
    if (Math.abs(factor - this.more.defaultZoom) < 0.001) this.zoom.delete(host);
    else this.zoom.set(host, Math.round(factor * 100) / 100);
    while (this.zoom.size > ZOOM_LIMIT) this.zoom.delete(this.zoom.keys().next().value!);
    writeJson(ZOOM_FILE, Object.fromEntries(this.zoom));
    this.applyPageSettings();
  }

  private useLook(next: unknown): LookState {
    const before = this.look;
    this.look = cleanLook(next, cleanLookFile);
    writeJson(LOOK_FILE, this.look);
    for (const slot of ['background', 'logo'] as const) {
      const old = before[slot].file?.file;
      if (old && old !== this.look[slot].file?.file) setTimeout(() => void removeLookFile(old), 4000).unref();
    }
    for (const window of this.windows) window.applyLook();
    return { look: this.look };
  }

  setLook(patch: unknown): LookState {
    return this.useLook(mergeLook(this.look, patch));
  }

  resetLook(): LookState {
    return this.useLook(LOOK_DEFAULT);
  }

  async setLookFile(slot: LookSlot, source: string): Promise<LookState> {
    try {
      const file = await importLookFile(slot, source);
      return this.useLook({ ...this.look, [slot]: { ...this.look[slot], kind: 'file', file } });
    } catch (error) {
      return { look: this.look, error: error instanceof LookError ? error.code : 'unsupported' };
    }
  }

  hideTile(url: string): boolean {
    const host = zoomHost(url);
    if (!host) return false;
    this.hiddenTiles.add(host);
    writeJson(TILES_FILE, { hidden: [...this.hiddenTiles].slice(-400) });
    return true;
  }

  totalTabs(): { all: number; sleeping: number } {
    const tabs = this.windows.flatMap((window) => window.tabList());
    return { all: tabs.length, sleeping: tabs.filter((tab) => !tab.view).length };
  }

  readSession(): WindowSnapshot[] {
    const saved = currentUrls(readJson<SavedSession | null>(SESSION_FILE, null));
    if (!saved) return [];
    if (saved.version === 2 && Array.isArray(saved.windows)) return saved.windows.filter((window) => window && Array.isArray(window.tabs));
    if (saved.version === 1 && Array.isArray(saved.tabs)) return [{ tabs: saved.tabs, active: saved.active ?? 0, collapsed: !!saved.collapsed, groups: [] }];
    return [];
  }

  saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveSession(false);
    }, 1500);
  }

  saveSession(sync: boolean): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const windows = this.windows.map((window) => window.snapshot()).filter((window): window is WindowSnapshot => !!window && window.tabs.length > 0);
    if (!windows.length) return;
    const data: SavedSession = { version: 2, windows };
    if (!sync) {
      writeJson(SESSION_FILE, data);
      return;
    }
    try {
      writeFileSync(path.join(app.getPath('userData'), SESSION_FILE), JSON.stringify(data));
    } catch {}
  }
}
