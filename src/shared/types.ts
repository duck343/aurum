import type { Look } from './look';

export const SHIELD_KEYS = ['ads', 'banners', 'cookies', 'params', 'https', 'popups', 'fingerprint', 'scripts'] as const;
export type ShieldKey = (typeof SHIELD_KEYS)[number];
export type ShieldPrefs = Record<ShieldKey, boolean>;
export const SHIELD_DEFAULTS: ShieldPrefs = { ads: true, banners: true, cookies: true, params: true, https: true, popups: true, fingerprint: true, scripts: false };

export interface BlockedHost {
  host: string;
  count: number;
}

export type Security = 'secure' | 'insecure' | 'file' | 'internal' | 'error' | 'extension';

export interface TabSummary {
  id: number;
  title: string;
  host: string;
  favicon: string | null;
  loading: boolean;
  pinned: boolean;
  audible: boolean;
  muted: boolean;
  internal: 'settings' | 'start' | null;
  group: string | null;
  sleeping: boolean;
  url: string;
  private: boolean;
}

export interface MediaTab {
  id: number;
  title: string;
  host: string;
  playing: boolean;
  muted: boolean;
}

export interface TabInfo {
  memoryMB: number | null;
  sleeping: boolean;
}

export interface Switcher {
  ids: number[];
  index: number;
}

export type MediaAction = 'toggle' | 'mute' | 'pip' | 'show';

export const GROUP_COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];

export interface ProfileInfo {
  id: string;
  name: string;
  color: GroupColor;
  main: boolean;
  current: boolean;
}

export interface TabGroup {
  id: string;
  name: string;
  color: GroupColor;
  collapsed: boolean;
}

export type GroupAction = 'rename' | 'color' | 'toggle' | 'ungroup' | 'close' | 'menu' | 'new' | 'add';

export interface CertificateInfo {
  subject: string;
  issuer: string;
  validFrom: number;
  validTo: number;
}

export interface ActiveTab {
  id: number;
  url: string;
  displayUrl: string;
  host: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  security: Security;
  bookmarked: boolean;
  zoom: number;
  blocked: number;
  popups: number;
  shields: boolean;
  shieldable: boolean;
  shieldPrefs: ShieldPrefs;
  shieldCustom: boolean;
  private: boolean;
  reader: 'off' | 'available' | 'on';
  translate: 'off' | 'available' | 'on';
  pageLang: string | null;
}

export type DownloadPhase = 'progress' | 'paused' | 'interrupted' | 'done' | 'failed' | 'cancelled';
export type DownloadAction = 'open' | 'show' | 'cancel' | 'remove' | 'pause' | 'resume' | 'retry';

export interface DownloadState {
  id: number;
  name: string;
  phase: DownloadPhase;
  received: number;
  total: number;
  openable: boolean;
  speed: number;
  missing: boolean;
  retryable: boolean;
  time: number;
}

export interface PasswordOffer {
  id: number;
  origin: string;
  username: string;
  update: boolean;
}

export interface PasswordEntry {
  id: string;
  origin: string;
  username: string;
  used: number;
}

export type PermissionKind = 'camera' | 'microphone' | 'location' | 'notifications';

export interface PermissionAsk {
  id: number;
  origin: string;
  kinds: PermissionKind[];
}

export interface SitePermission {
  kind: PermissionKind;
  decision: 'allow' | 'block';
}

export interface ExtensionItem {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;
  pinned: boolean;
  options: boolean;
  action: boolean;
  unpacked: boolean;
}

export interface ExtensionInstallAsk {
  id: string;
  name: string;
  icon: string;
  allSites: boolean;
  sites: string[];
  moreSites: number;
  apis: string[];
  limited: boolean;
}

export interface ExtensionAction {
  id: string;
  title?: string;
  text?: string;
  color?: string;
  popup?: string;
  iconModified?: number;
  tabs: Record<string, { title?: string; text?: string; color?: string; popup?: string; iconModified?: number }>;
}

export interface ExtensionActionState {
  activeTabId?: number;
  actions: ExtensionAction[];
}

export interface AutofillAddress {
  id: string;
  name: string;
  company: string;
  street: string;
  postal: string;
  city: string;
  country: string;
  email: string;
  phone: string;
}

export interface AutofillCard {
  id: string;
  holder: string;
  last4: string;
  month: number;
  year: number;
}

export type UpdatePhase = 'off' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'failed';

export interface UpdateState {
  phase: UpdatePhase;
  version: string | null;
  installable: boolean;
  progress: number;
  auto: boolean;
  store: boolean;
}

export interface CustomEngine {
  id: string;
  name: string;
  url: string;
  keyword: string;
  ai: boolean;
}

export interface KeyEntry {
  id: string;
  combo: string;
  custom: boolean;
}

export interface KeyNote {
  id: string;
  kind: 'invalid' | 'taken';
  other: string;
}

export interface ShellState {
  private: boolean;
  extensions: ExtensionItem[] | null;
  extensionTab: number;
  prompt: { id: string; title: string; detail: string; action: string } | null;
  extensionAsk: ExtensionInstallAsk | null;
  permission: PermissionAsk | null;
  sitePermissions: SitePermission[];
  password: PasswordOffer | null;
  engine: string;
  mcp: 'off' | 'waiting' | 'connected';
  tabs: TabSummary[];
  groups: TabGroup[];
  windows: number;
  activeId: number;
  active: ActiveTab;
  split: number[] | null;
  splitBar: { x: number; width: number } | null;
  splitGap: { x: number; left: number; width: number } | null;
  media: MediaTab[];
  compact: boolean;
  dense: boolean;
  tabsTop: boolean;
  look: Pick<Look, 'theme' | 'tint' | 'accent'>;
  lean: boolean;
  profile: ProfileInfo | null;
  profiles: ProfileInfo[];
  collapsed: boolean;
  downloads: DownloadState[];
  downloadsUnseen: boolean;
  welcome: boolean;
  update: UpdateState;
  customEngines: CustomEngine[];
  keys: Record<string, string>;
}

export interface FindResult {
  matches: number;
  current: number;
}

export interface SuggestionItem {
  url: string;
  title: string;
  kind: 'history' | 'bookmark' | 'search' | 'calc';
}

export interface ListEntry {
  url: string;
  title: string;
  time: number;
  folder?: string;
  icon?: string | null;
}

export type PanelKind = 'history' | 'bookmarks' | 'downloads' | 'passwords';

export type ThemeChoice = 'system' | 'light' | 'dark';

export type LanguageChoice = 'system' | 'de' | 'en';

export type StartMode = 'continue' | 'newtab' | 'pages';
export type NewTabPlace = 'end' | 'next';
export type CloseTo = 'recent' | 'neighbor';
export type LeanChoice = 'auto' | 'on' | 'off';
export type DnsMode = 'off' | 'auto' | 'secure';
export type DnsServer = 'cloudflare' | 'quad9' | 'google' | 'adguard' | 'custom';
export type ProxyMode = 'system' | 'direct' | 'custom';
export type WebRtcPolicy = 'default' | 'proxy';
export type DownloadKeep = 'always' | 'day' | 'exit';
export type ClearRange = 'hour' | 'day' | 'week' | 'month' | 'all';
export type ClearKind = 'history' | 'downloads' | 'cookies' | 'storage' | 'cache' | 'permissions' | 'zoom' | 'closed';
export type SiteClearKind = 'cache' | 'cookies' | 'storage' | 'history' | 'permissions' | 'zoom' | 'shields';

export interface MoreSettings {
  startMode: StartMode;
  startPages: string[];
  newTabPlace: NewTabPlace;
  focusNewTab: boolean;
  closeTo: CloseTo;
  defaultZoom: number;
  fontSize: number;
  minFontSize: number;
  spellLanguages: string[];
  suggestHistory: boolean;
  suggestBookmarks: boolean;
  downloadKeep: DownloadKeep;
  sleepNever: string[];
  lean: LeanChoice;
  hardware: boolean;
  dnsMode: DnsMode;
  dnsServer: DnsServer;
  dnsCustom: string;
  proxyMode: ProxyMode;
  proxyRules: string;
  webRtc: WebRtcPolicy;
  exitDownloads: boolean;
  exitKeep: string[];
}

export const MORE_DEFAULTS: MoreSettings = {
  startMode: 'continue',
  startPages: [],
  newTabPlace: 'end',
  focusNewTab: false,
  closeTo: 'recent',
  defaultZoom: 1,
  fontSize: 16,
  minFontSize: 0,
  spellLanguages: [],
  suggestHistory: true,
  suggestBookmarks: true,
  downloadKeep: 'always',
  sleepNever: [],
  lean: 'auto',
  hardware: true,
  dnsMode: 'auto',
  dnsServer: 'cloudflare',
  dnsCustom: '',
  proxyMode: 'system',
  proxyRules: '',
  webRtc: 'default',
  exitDownloads: false,
  exitKeep: [],
};

export const ZOOM_CHOICES = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export const SLEEP_CHOICES = [1, 2, 5, 10, 15, 30, 60];

export type PermissionChoice = 'ask' | 'allow' | 'block';

export interface SiteSummary {
  site: string;
  bytes: number;
  cookies: number;
  visits: number;
  lastVisit: number;
  logins: number;
  permissions: number;
  zoom: number | null;
  shieldOff: boolean;
  shieldCustom: number;
  keep: boolean;
  noSleep: boolean;
}

export interface SiteOrigin {
  origin: string;
  bytes: number;
  parts: { files: number; database: number; cache: number; worker: number };
}

export interface SiteCookie {
  name: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  expires: number | null;
  size: number;
}

export interface SiteDetail extends SiteSummary {
  origins: SiteOrigin[];
  cookieList: SiteCookie[];
  choices: Record<PermissionKind, PermissionChoice>;
  shield: { on: boolean; prefs: ShieldPrefs; custom: ShieldKey[] };
}

export interface SettingsQueries {
  sites: SiteSummary[];
  site: SiteDetail | null;
  usage: { cacheMB: number | null; cookies: number; storageBytes: number; sites: number; historyEntries: number };
}

export interface SettingsState {
  more: MoreSettings;
  restartNeeded: boolean;
  leanNow: boolean;
  permissionDefaults: Record<PermissionKind, 'ask' | 'block'>;
  spellAvailable: string[];
  engine: string;
  theme: ThemeChoice;
  restore: boolean;
  clearOnExit: { history: boolean; site: boolean; cache: boolean };
  danger: boolean;
  spelling: boolean;
  dense: boolean;
  tabsTop: boolean;
  look: Look;
  sleep: boolean;
  sleepMinutes: number;
  mcp: 'off' | 'waiting' | 'connected';
  passwordsAvailable: boolean;
  passwordOffer: boolean;
  passwordFill: boolean;
  passwords: PasswordEntry[];
  autofill: boolean;
  addresses: AutofillAddress[];
  cards: AutofillCard[];
  never: string[];
  shieldsOff: string[];
  shieldDefaults: ShieldPrefs;
  shieldSites: Array<{ host: string; off: boolean; custom: ShieldKey[] }>;
  version: string;
  chromium: string;
  electron: string;
  memoryMB: number;
  processes: number;
  tabs: number;
  sleepingTabs: number;
  profileDir: string;
  profiles: ProfileInfo[];
  cacheMB: number | null;
  defaultBrowser: 'yes' | 'no' | 'unregistered' | 'unknown';
  defaultWaiting: boolean;
  language: LanguageChoice;
  languageRestart: boolean;
  importSources: Array<{ id: string; name: string; has: Record<ImportKind, boolean> }>;
  ioNote: { scope: 'bookmarks' | 'passwords' | 'import'; text: string } | null;
  downloadsDir: string;
  downloadCustom: boolean;
  downloadAsk: boolean;
  extensions: ExtensionItem[] | null;
  mcpServer: string;
  update: UpdateState;
  customEngines: CustomEngine[];
  keys: KeyEntry[];
  keyRecording: string | null;
  keyNote: KeyNote | null;
}

export type SettingsKey = 'engine' | 'theme' | 'language' | 'restore' | 'sleep' | 'sleepMinutes' | 'mcp' | 'passwordOffer' | 'passwordFill' | 'updates' | 'spelling' | 'dense' | 'tabsTop' | 'downloadDir' | 'downloadAsk' | 'autofill' | 'danger' | 'exitHistory' | 'exitSite' | 'exitCache' | `shield.${ShieldKey}` | `more.${keyof MoreSettings}` | `permission.${PermissionKind}`;

export type ImportKind = 'bookmarks' | 'history' | 'passwords' | 'addresses';

export type SettingsAction = 'look-set' | 'look-reset' | 'look-edit' | 'browser-import' | 'password-copy' | 'password-delete' | 'password-generate' | 'never-remove' | 'shield-remove' | 'shield-reset-all' | 'clear-history' | 'clear-site-data' | 'open-profile' | 'open-downloads' | 'refresh-about' | 'clear-cache' | 'make-default' | 'bookmarks-import' | 'bookmarks-export' | 'passwords-import' | 'passwords-export' | 'relaunch' | 'extension-remove' | 'extension-options' | 'extension-pin' | 'extension-unpin' | 'extension-unpacked' | 'extension-store' | 'copy-text' | 'update-check' | 'update-install' | 'download-dir' | 'address-save' | 'address-remove' | 'card-save' | 'card-remove' | 'engine-add' | 'engine-remove' | 'key-record' | 'key-cancel' | 'key-reset' | 'key-reset-all' | 'profile-add' | 'profile-rename' | 'profile-color' | 'profile-remove' | 'profile-launch' | 'site-clear' | 'site-cookie-remove' | 'site-permission' | 'site-zoom' | 'site-shield' | 'site-shield-on' | 'site-keep' | 'site-sleep' | 'site-forget' | 'data-clear' | 'downloads-clear' | 'settings-reset' | 'copy-diagnostics';

export interface SettingsApi {
  get(): Promise<SettingsState | null>;
  set(key: SettingsKey, value: string | boolean | number | string[]): Promise<void>;
  act(name: SettingsAction, arg?: string): Promise<boolean>;
  query<K extends keyof SettingsQueries>(name: K, arg?: string): Promise<SettingsQueries[K] | null>;
  onChange(listener: (state: SettingsState) => void): void;
}

export interface AurumApi {
  navigate(input: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  stop(): void;
  focusPage(): void;
  ready(): void;
  reportPaint(ms: number): void;
  newTab(): void;
  closeTab(id: number): void;
  activateTab(id: number): void;
  moveTab(id: number, beforeId: number | null, group?: string | null): void;
  tabMenu(id: number): void;
  toggleMute(id: number): void;
  setCollapsed(collapsed: boolean): void;
  setOverlay(open: boolean): void;
  toggleBookmark(): void;
  resetZoom(): void;
  command(name: MenuCommand): void;
  setShields(on: boolean): void;
  setShield(key: ShieldKey, value: boolean): void;
  shieldReset(): void;
  shieldBlocked(): Promise<BlockedHost[]>;
  certificate(): Promise<CertificateInfo | null>;
  newPrivateTab(): void;
  openProfile(id: string): void;
  openBlockedPopup(): void;
  openSettings(section?: string): void;
  welcomeGet(): Promise<SettingsState | null>;
  welcomeSet(key: 'theme' | 'engine', value: string): Promise<void>;
  welcomeAct(name: 'make-default' | 'bookmarks-import', arg?: string): Promise<boolean>;
  welcomeDone(): void;
  passwordAnswer(id: number, choice: 'save' | 'never' | 'dismiss'): void;
  permissionAnswer(id: number, choice: 'allow' | 'block' | 'dismiss'): void;
  permissionReset(): void;
  groupAction(action: GroupAction, id: string, value?: string): void;
  passwordList(): Promise<PasswordEntry[]>;
  passwordCopy(id: string): Promise<boolean>;
  passwordDelete(id: string): Promise<void>;
  passwordGenerate(): Promise<boolean>;
  searchWith(id: string, text: string): void;
  find(text: string, forward: boolean, next: boolean): void;
  stopFind(): void;
  suggest(text: string): Promise<SuggestionItem[]>;
  list(kind: 'history' | 'bookmarks', query: string): Promise<ListEntry[]>;
  removeEntry(kind: 'history' | 'bookmarks', url: string): Promise<void>;
  editBookmark(url: string, title: string, folder: string): Promise<void>;
  openUrl(url: string, newTab: boolean): void;
  openPinned(url: string): void;
  downloadAction(id: number, action: DownloadAction): void;
  downloadIcon(id: number): Promise<string>;
  downloadsSeen(): void;
  copyText(text: string): void;
  tabInfo(id: number): Promise<TabInfo | null>;
  mediaAction(id: number, action: MediaAction): void;
  preconnect(url: string): void;
  setDock(width: number): void;
  setSplit(ratio: number): void;
  extensionState(): Promise<ExtensionActionState | null>;
  extensionActivate(id: string, tabId: number, anchor: { x: number; y: number; width: number; height: number }): void;
  extensionMenu(id: string): void;
  extensionPin(id: string, on: boolean): void;
  promptAnswer(id: string, allow: boolean): void;
  extensionAnswer(id: string, allow: boolean): void;
  extensionsManage(): void;
  extensionStore(): void;
  onExtensionUpdate(listener: () => void): void;
  onSwitcher(listener: (switcher: Switcher | null) => void): void;
  onNotice(listener: (text: string, action?: NoticeAction) => void): void;
  onState(listener: (state: ShellState) => void): void;
  onFocusAddress(listener: () => void): void;
  onFind(listener: (result: FindResult | null) => void): void;
  onPanel(listener: (kind: PanelKind) => void): void;
  onFindOpen(listener: () => void): void;
  onPalette(listener: (mode: 'all' | 'tabs') => void): void;
  onGroupEdit(listener: (id: string) => void): void;
}

export type NoticeAction = 'undo-close';

export type MenuCommand = 'tabs-place' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'find' | 'print' | 'save' | 'devtools' | 'private' | 'reopen' | 'palette' | 'new-window' | 'reader' | 'translate' | 'screenshot' | 'screenshot-full' | 'split' | 'unsplit' | 'dedupe' | 'pip' | 'close-idle' | 'group-site' | 'theme-dark' | 'theme-light' | 'theme-system' | 'copy-url' | 'copy-markdown' | 'downloads-folder' | 'welcome' | 'private-tab' | 'undo-close' | 'update' | 'profiles';

export const CHANNEL = {
  navigate: 'ui:navigate',
  back: 'ui:back',
  forward: 'ui:forward',
  reload: 'ui:reload',
  stop: 'ui:stop',
  focusPage: 'ui:focus-page',
  ready: 'ui:ready',
  paint: 'ui:paint',
  newTab: 'ui:new-tab',
  closeTab: 'ui:close-tab',
  activateTab: 'ui:activate-tab',
  moveTab: 'ui:move-tab',
  tabMenu: 'ui:tab-menu',
  toggleMute: 'ui:toggle-mute',
  collapsed: 'ui:collapsed',
  overlay: 'ui:overlay',
  toggleBookmark: 'ui:toggle-bookmark',
  resetZoom: 'ui:reset-zoom',
  command: 'ui:command',
  shields: 'ui:shields',
  shieldSet: 'ui:shield-set',
  shieldReset: 'ui:shield-reset',
  shieldBlocked: 'ui:shield-blocked',
  certificate: 'ui:certificate',
  newPrivateTab: 'ui:new-private-tab',
  openProfile: 'ui:open-profile',
  openPopup: 'ui:open-popup',
  openSettings: 'ui:open-settings',
  welcomeGet: 'ui:welcome-get',
  welcomeSet: 'ui:welcome-set',
  welcomeAct: 'ui:welcome-act',
  welcomeDone: 'ui:welcome-done',
  passwordAnswer: 'ui:password-answer',
  permissionAnswer: 'ui:permission-answer',
  permissionReset: 'ui:permission-reset',
  groupAction: 'ui:group-action',
  passwordList: 'ui:password-list',
  passwordCopy: 'ui:password-copy',
  passwordDelete: 'ui:password-delete',
  passwordGenerate: 'ui:password-generate',
  searchWith: 'ui:search-with',
  find: 'ui:find',
  stopFind: 'ui:stop-find',
  suggest: 'ui:suggest',
  list: 'ui:list',
  removeEntry: 'ui:remove-entry',
  editBookmark: 'ui:edit-bookmark',
  openUrl: 'ui:open-url',
  openPinned: 'ui:open-pinned',
  downloadAction: 'ui:download-action',
  downloadIcon: 'ui:download-icon',
  downloadsSeen: 'ui:downloads-seen',
  copyText: 'ui:copy-text',
  tabInfo: 'ui:tab-info',
  mediaAction: 'ui:media-action',
  preconnect: 'ui:preconnect',
  dock: 'ui:dock',
  splitRatio: 'ui:split-ratio',
  extensionMenu: 'ui:extension-menu',
  extensionPin: 'ui:extension-pin',
  promptAnswer: 'ui:prompt-answer',
  extensionAnswer: 'ui:extension-answer',
  extensionsManage: 'ui:extensions-manage',
  extensionStore: 'ui:extension-store',
  switcher: 'shell:switcher',
  notice: 'shell:notice',
  state: 'shell:state',
  focusAddress: 'shell:focus-address',
  findResult: 'shell:find-result',
  panel: 'shell:panel',
  findOpen: 'shell:find-open',
  palette: 'shell:palette',
  groupEdit: 'shell:group-edit',
} as const;
