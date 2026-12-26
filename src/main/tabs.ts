import path from 'node:path';
import { WebContentsView, webFrameMain, type ContextMenuParams, type Input, type NavigationEntry, type Session, type WebContents } from 'electron';
import { PAGE_CHANNEL } from '../shared/page';
import type { ActiveTab, FindResult, MoreSettings, ShieldPrefs, TabSummary } from '../shared/types';
import { applyWebRtc } from './network-settings';
import { ERROR_URL, SETTINGS_URL, START_URL, describe, isOpenable, resolveInput } from './navigation';
import { isReaderUrl, reader, readerSource } from './reader';
import { noteRealInput } from './real-input';
import { detectLanguage, isTranslated, translateUrl, untranslate } from './translate';

const GO_PREFIX = 'app://aurum/pages/go?';
const ALLOW_PREFIX = 'app://aurum/pages/allow?';
const PAGES_PREFIX = 'app://aurum/pages/';
const ERR_ABORTED = -3;
const CRASH_QUIET_MS = 10000;
const MAX_SAVED_ENTRIES = 25;
const BLANK = '#ffffff';
const BRAVE_SEARCH_RESULTS = /^https:\/\/search\.brave\.com\/search(?:[?#]|$)/;
// Brave Search keeps both desktop columns at fixed widths near its layout breakpoint.
const BRAVE_SEARCH_LAYOUT = `
  @media (width >= 817px) and (width < 1254px) {
    .serp-layout:has(.serp-columns-side) {
      padding-inline-start: clamp(16px, 5vw, 72px);
    }

    .serp-layout .serp-columns:has(> .serp-columns-side) {
      min-width: 0;
      width: 100%;
      grid-template-columns: minmax(0, 1fr) minmax(0, min(36%, 400px));
      column-gap: clamp(16px, 3vw, 48px);
    }
  }
`;
const MEDIA_WORLD = 1204;
const MEDIA_TOGGLE = `(() => {
  const held = (globalThis.__aurumHeld ||= new WeakSet());
  const media = [...document.querySelectorAll('video, audio')];
  const playing = media.filter((m) => !m.paused && !m.ended);
  if (playing.length) {
    for (const m of playing) {
      held.add(m);
      m.pause();
    }
    return 'paused';
  }
  const marked = media.filter((m) => held.has(m));
  const target = marked.length ? marked : media.slice(0, 1);
  for (const m of target) {
    held.delete(m);
    m.play().catch(() => {});
  }
  return target.length ? 'playing' : 'none';
})()`;
const PIP_SCRIPT = `(async () => {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return 'off';
  }
  const videos = [...document.querySelectorAll('video')].filter((v) => v.readyState > 0);
  if (!videos.length) return 'none';
  videos.sort((a, b) => (!b.paused - !a.paused) || b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight);
  const video = videos[0];
  video.disablePictureInPicture = false;
  await video.requestPictureInPicture();
  return 'on';
})()`;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export type OpenDisposition = 'foreground' | 'background';

export interface TabHost {
  onChange(tab: Tab): void;
  onOpen(url: string, disposition: OpenDisposition, opener: Tab): void;
  onOpenView(view: WebContentsView, url: string, disposition: OpenDisposition, opener: Tab): void;
  onShortcut(input: Input): boolean;
  onFullscreen(tab: Tab, active: boolean): void;
  onContextMenu(tab: Tab, params: ContextMenuParams): void;
  onVisit(url: string, title: string, typed: boolean): void;
  onTitle(url: string, title: string): void;
  onFind(tab: Tab, result: FindResult): void;
  onMenuReady(wc: WebContents): void;
  onCommit(webContentsId: number, url: string): void;
  onGone(webContentsId: number): void;
  onGesture(webContentsId: number): void;
  askExternal(tab: Tab, url: string): void;
  popupAllowed(tab: Tab, url: string): boolean;
  onPopupBlocked(tab: Tab): void;
  allow(kind: 'http' | 'block' | 'danger', url: string): void;
  dangerous(url: string): boolean;
  httpsFallback(url: string): string | null;
  internalBackground(): string;
  onFocus(tab: Tab): void;
  onView(contents: WebContents): void;
  onPageClosed(tab: Tab, view: WebContentsView): void;
  zoomFor(url: string): number | null;
  onZoom(url: string, factor: number): void;
  settings(): MoreSettings;
}

export interface TabSnapshot {
  url: string;
  title: string;
  favicon: string | null;
  pinned: boolean;
  entries: Array<{ url: string; title: string }>;
  index: number;
  group?: string | null;
  private?: boolean;
}

let nextId = 1;

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export class Tab {
  readonly id = nextId++;
  pinned: boolean;
  view: WebContentsView | null = null;
  lastActive = 0;
  hiddenAt = Date.now();
  sleeping = false;
  private readonly busyFrames = new Set<number>();
  blocked = 0;
  popups = 0;
  lastPopup: string | null = null;
  readerable = false;
  pageLang: string | null = null;
  group: string | null;
  mediaSeen = 0;
  mediaPlaying = false;
  private probeToken = 0;
  private url: string;
  private title: string;
  private favicon: string | null;
  private pending: { entries: NavigationEntry[]; index: number } | null;
  private failedUrl: string | null = null;
  private crashedAt = 0;
  private loading = false;
  private documentReady = false;
  private typed = false;
  private background = BLANK;
  private origin = '';
  private seed: WebContentsView | null = null;
  private loadWatch: NodeJS.Timeout | null = null;
  opener: Tab | null = null;

  constructor(
    private readonly session: Session,
    private host: TabHost,
    private readonly gate: Promise<void>,
    init: Partial<TabSnapshot> & { url: string },
    readonly isPrivate = false,
  ) {
    this.url = init.url;
    this.title = init.title ?? '';
    this.favicon = init.favicon ?? null;
    this.pinned = init.pinned ?? false;
    this.group = this.pinned ? null : init.group ?? null;
    const entries = (init.entries ?? []).filter((entry) => isOpenable(entry.url) || entry.url.startsWith(PAGES_PREFIX));
    this.pending = entries.length > 1 ? { entries, index: Math.min(Math.max(init.index ?? entries.length - 1, 0), entries.length - 1) } : null;
  }

  adoptView(view: WebContentsView): void {
    if (!this.view) this.seed = view;
  }

  rehost(host: TabHost): void {
    this.host = host;
  }

  get contents(): WebContents | null {
    const wc = this.view?.webContents;
    return wc && !wc.isDestroyed() ? wc : null;
  }

  ensureView(): WebContentsView {
    if (this.view) return this.view;
    const seeded = this.seed;
    this.seed = null;
    const view = seeded ?? new WebContentsView({
      webPreferences: { session: this.session, ...this.pagePreferences() },
    });
    this.view = view;
    this.hiddenAt = Date.now();
    this.sleeping = false;
    this.background = this.url.startsWith('app://') ? this.host.internalBackground() : BLANK;
    view.setBackgroundColor(this.background);
    this.attach(view.webContents);
    const id = view.webContents.id;
    view.webContents.once('destroyed', () => {
      if (this.view !== view) return;
      this.view = null;
      this.loading = false;
      this.documentReady = false;
      this.host.onGone(id);
      this.host.onPageClosed(this, view);
    });
    this.host.onView(view.webContents);
    const pending = this.pending;
    this.pending = null;
    if (seeded) {
      this.loading = true;
    } else if (pending) {
      void this.gate.then(() => view.webContents.navigationHistory.restore(pending)).catch(() => this.load(this.url));
    } else {
      void this.load(this.url);
    }
    return view;
  }

  private attach(wc: WebContents): void {
    applyWebRtc(wc, this.host.settings());
    wc.on('dom-ready', () => {
      this.documentReady = true;
      this.host.onMenuReady(wc);
      if (BRAVE_SEARCH_RESULTS.test(wc.getURL())) {
        void wc.insertCSS(BRAVE_SEARCH_LAYOUT).catch(() => {});
      }
    });
    wc.on('did-start-loading', () => {
      this.loading = true;
      this.changed();
      this.watchLoading(wc);
    });
    wc.on('did-stop-loading', () => {
      this.loading = false;
      this.changed();
      this.probeReader(wc);
    });
    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      this.documentReady = false;
      this.probeToken++;
      if (this.readerable || this.pageLang) {
        this.readerable = false;
        this.pageLang = null;
        this.changed();
      }
    });
    wc.ipc.on(PAGE_CHANNEL.busy, (event, busy: unknown) => {
      const frame = event.senderFrame?.frameTreeNodeId;
      if (frame === undefined) return;
      if (busy === true) this.busyFrames.add(frame);
      else this.busyFrames.delete(frame);
    });
    wc.on('did-frame-navigate', (_event, _url, _code, _status, main, processId, routingId) => {
      const frame = webFrameMain.fromId(processId, routingId)?.frameTreeNodeId;
      if (main) this.busyFrames.clear();
      else if (frame !== undefined) this.busyFrames.delete(frame);
    });
    wc.on('did-navigate', (_event, url, httpResponseCode) => {
      if (url.startsWith(ERROR_URL)) this.dropFailedEntry(wc);
      else this.failedUrl = null;
      const origin = originOf(readerSource(url) ?? url);
      if (url.startsWith('app://')) this.setBackground(this.host.internalBackground());
      else if (origin !== this.origin) this.setBackground(BLANK);
      if (origin !== this.origin && (this.origin !== '' || !this.favicon)) this.favicon = origin.startsWith('https://') ? `${origin}/favicon.ico` : null;
      if (origin !== this.origin) {
        const zoom = /^https?:/i.test(url) ? this.host.zoomFor(url) : 1;
        if (zoom && Math.abs(wc.getZoomFactor() - zoom) > 0.001) wc.setZoomFactor(zoom);
      }
      this.origin = origin;
      this.url = url;
      applyWebRtc(wc, this.host.settings());
      this.blocked = 0;
      this.popups = 0;
      this.lastPopup = null;
      this.host.onCommit(wc.id, url);
      if (httpResponseCode < 400) this.host.onVisit(url, wc.getTitle(), this.typed);
      this.typed = false;
      this.changed();
    });
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.url = url;
      this.host.onVisit(url, wc.getTitle(), false);
      this.changed();
    });
    wc.on('page-title-updated', (_event, title) => {
      if (!wc.getURL().startsWith('app://')) {
        this.title = title;
        this.host.onTitle(wc.getURL(), title);
      }
      this.changed();
    });
    wc.on('page-favicon-updated', (_event, favicons) => {
      const found = favicons.find((icon) => icon.startsWith('https://'));
      if (!found || found === this.favicon) return;
      this.favicon = found;
      this.changed();
    });
    wc.on('audio-state-changed', (event) => {
      if (event.audible) {
        this.mediaSeen = Date.now();
        this.mediaPlaying = true;
      }
      this.changed();
    });
    wc.on('focus', () => this.host.onFocus(this));
    wc.on('media-started-playing', () => {
      this.mediaSeen = Date.now();
      this.mediaPlaying = true;
      this.changed();
    });
    wc.on('media-paused', () => {
      this.mediaPlaying = false;
      this.changed();
    });
    wc.on('did-fail-load', (_event, code, description, validatedUrl, isMainFrame) => {
      if (!isMainFrame || code === ERR_ABORTED || validatedUrl.startsWith('app://')) return;
      const connection = code <= -100 && code > -300 && code !== -105 && code !== -106;
      const fallback = connection ? this.host.httpsFallback(validatedUrl) : null;
      this.failedUrl = fallback ?? validatedUrl;
      const query = new URLSearchParams({ code: String(code), reason: fallback ? 'AURUM_HTTPS' : this.host.dangerous(validatedUrl) ? 'AURUM_DANGER' : description, url: this.failedUrl });
      wc.loadURL(`${ERROR_URL}?${query.toString()}`).catch(() => {});
    });
    wc.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || wc.isDestroyed() || this.contents !== wc) return;
      const repeated = Date.now() - this.crashedAt < CRASH_QUIET_MS;
      this.crashedAt = Date.now();
      const url = wc.getURL();
      if (!url || url.startsWith(ERROR_URL)) return;
      if (url.startsWith('app://')) {
        if (!repeated) wc.reload();
        return;
      }
      this.failedUrl = url;
      const query = new URLSearchParams({ code: String(details.exitCode), reason: 'AURUM_CRASH', kind: details.reason, url });
      wc.loadURL(`${ERROR_URL}?${query.toString()}`).catch(() => {});
    });
    const external = (url: string) => {
      const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
      if (!scheme || /^(https?|app|about|blob|data|javascript|file|filesystem|ftp|ws|wss|devtools|view-source|chrome.*|edge|shell|search-ms|ms-msdt|ms-appinstaller|ms-settings|vbscript|[a-z])$/.test(scheme)) return false;
      if (url.length <= 2048 && !/[\\\x00-\x20"<>]/.test(url)) this.host.askExternal(this, url);
      return true;
    };
    wc.on('will-frame-navigate', (event) => {
      if (event.isMainFrame && external(event.url)) return event.preventDefault();
      if (!event.url.startsWith('app:')) return;
      const own = wc.mainFrame;
      const by = event.initiator;
      const fromPages = event.isMainFrame && wc.getURL().startsWith(PAGES_PREFIX) && !!by && by.processId === own.processId && by.routingId === own.routingId;
      if (!fromPages) {
        event.preventDefault();
        return;
      }
      if (event.url.startsWith(GO_PREFIX)) {
        event.preventDefault();
        const query = new URL(event.url).searchParams.get('q') ?? '';
        this.navigate(query);
      } else if (event.url.startsWith(ALLOW_PREFIX)) {
        event.preventDefault();
        const params = new URL(event.url).searchParams;
        const target = params.get('u') ?? '';
        const kind = params.get('k');
        if (isOpenable(target) && (kind === 'http' || kind === 'block' || kind === 'danger')) {
          this.host.allow(kind, target);
          void this.load(target);
        }
      }
    });
    wc.on('will-redirect', (event) => {
      if (event.url.startsWith('app:') || (event.isMainFrame && external(event.url))) event.preventDefault();
    });
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (external(url)) return { action: 'deny' };
      if (!isOpenable(url) && url !== 'about:blank' && !(url.startsWith('chrome-extension://') && wc.getURL().startsWith('chrome-extension://'))) return { action: 'deny' };
      if (disposition !== 'background-tab' && !this.host.popupAllowed(this, url)) {
        this.popups++;
        this.lastPopup = url;
        this.host.onPopupBlocked(this);
        return { action: 'deny' };
      }
      const how = disposition === 'background-tab' ? 'background' : 'foreground';
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.pagePreferences(url) },
        createWindow: (options) => {
          const view = new WebContentsView(options as Electron.WebContentsViewConstructorOptions);
          this.host.onOpenView(view, url, how, this);
          return view.webContents;
        },
      };
    });
    wc.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type !== 'mouseDown') return;
      noteRealInput(wc);
      this.host.onGesture(wc.id);
      this.host.onFocus(this);
    });
    wc.on('before-input-event', (event, input) => {
      if (this.host.onShortcut(input)) event.preventDefault();
      else if (input.type === 'keyDown') {
        noteRealInput(wc);
        this.host.onGesture(wc.id);
      }
    });
    wc.on('enter-html-full-screen', () => this.host.onFullscreen(this, true));
    wc.on('leave-html-full-screen', () => this.host.onFullscreen(this, false));
    wc.on('context-menu', (_event, params) => this.host.onContextMenu(this, params));
    wc.on('found-in-page', (_event, result) => {
      this.host.onFind(this, { matches: result.matches, current: result.activeMatchOrdinal });
    });
  }

  private probeReader(wc: WebContents): void {
    if (wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return;
    const token = ++this.probeToken;
    void Promise.all([reader.probe(wc), detectLanguage(wc)]).then(([found, language]) => {
      if (token !== this.probeToken || (found === this.readerable && language === this.pageLang)) return;
      this.readerable = found;
      this.pageLang = language;
      this.changed();
    });
  }

  get isReader(): boolean {
    return isReaderUrl(this.currentUrl);
  }

  translateState(target: string): 'off' | 'available' | 'on' {
    const url = this.currentUrl;
    if (isTranslated(url)) return 'on';
    if (!/^https?:/i.test(url) || !this.pageLang) return 'off';
    return this.pageLang === target || this.pageLang === 'de' || this.pageLang === 'en' ? 'off' : 'available';
  }

  toggleTranslate(target: string): boolean {
    const url = this.currentUrl;
    const original = untranslate(url);
    if (original) {
      void this.load(original);
      return true;
    }
    if (!/^https?:/i.test(url)) return false;
    void this.load(translateUrl(url, target));
    return true;
  }

  async toggleReader(): Promise<boolean> {
    const wc = this.contents;
    if (!wc) return false;
    if (this.isReader) {
      const history = wc.navigationHistory;
      if (history.canGoBack()) history.goBack();
      else void this.load(readerSource(this.currentUrl) ?? START_URL);
      return true;
    }
    if (!this.readerable) return false;
    const target = await reader.extract(wc);
    if (!target || wc.isDestroyed()) return false;
    void this.load(target);
    return true;
  }

  private dropFailedEntry(wc: WebContents): void {
    const history = wc.navigationHistory;
    const index = history.getActiveIndex();
    if (index < 1 || !this.failedUrl) return;
    const previous = history.getEntryAtIndex(index - 1);
    if (previous && (previous.url === this.failedUrl || previous.url.startsWith('chrome-error:'))) history.removeEntryAtIndex(index - 1);
  }

  async load(url: string): Promise<void> {
    this.url = url;
    const wc = this.contents;
    if (!wc) return;
    if (/^https?:/i.test(url)) await this.gate;
    if (!wc.isDestroyed()) wc.loadURL(url).catch(() => {});
  }

  navigate(input: string): void {
    this.typed = true;
    const url = resolveInput(input);
    if (this.view) void this.load(url);
    else this.url = url;
  }

  back(): void {
    const history = this.contents?.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  forward(): void {
    const history = this.contents?.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  reload(ignoreCache = false): void {
    const wc = this.contents;
    if (!wc) return;
    if (this.failedUrl && wc.getURL().startsWith(ERROR_URL)) {
      void this.load(this.failedUrl);
      return;
    }
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }

  stop(): void {
    this.contents?.stop();
  }

  zoomBy(direction: -1 | 0 | 1): void {
    const wc = this.contents;
    if (!wc) return;
    if (wc.getURL().startsWith('app://')) {
      wc.setZoomFactor(1);
      return;
    }
    if (direction === 0) {
      wc.setZoomFactor(/^https?:/i.test(wc.getURL()) ? this.host.settings().defaultZoom : 1);
    } else {
      const current = wc.getZoomFactor();
      const next = direction > 0 ? ZOOM_STEPS.find((step) => step > current + 0.005) : [...ZOOM_STEPS].reverse().find((step) => step < current - 0.005);
      if (next) wc.setZoomFactor(next);
    }
    if (!this.isPrivate && /^https?:/i.test(wc.getURL())) this.host.onZoom(wc.getURL(), wc.getZoomFactor());
    this.changed();
  }

  private pagePreferences(url = this.url): Electron.WebPreferences {
    return {
      preload: path.join(__dirname, '..', 'preload', 'page.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true,
      webviewTag: false,
      safeDialogs: true,
      spellcheck: true,
      ...this.fontSettings(url),
    };
  }

  private fontSettings(url = this.url): Electron.WebPreferences {
    if (url.startsWith('app://')) return {};
    const more = this.host.settings();
    return { defaultFontSize: more.fontSize, defaultMonospaceFontSize: more.fontSize - 3, minimumFontSize: more.minFontSize };
  }

  applySettings(): void {
    const wc = this.contents;
    if (!wc) return;
    const url = wc.getURL();
    const zoom = /^https?:/i.test(url) ? this.host.zoomFor(url) : 1;
    if (zoom && Math.abs(wc.getZoomFactor() - zoom) > 0.001) wc.setZoomFactor(zoom);
    applyWebRtc(wc, this.host.settings());
  }

  async toggleMedia(): Promise<'paused' | 'playing' | 'none'> {
    const wc = this.contents;
    if (!wc) return 'none';
    const result = await wc.executeJavaScriptInIsolatedWorld(MEDIA_WORLD, [{ code: MEDIA_TOGGLE }], true).catch(() => 'none');
    if (result === 'paused') this.mediaPlaying = false;
    if (result === 'playing') {
      this.mediaPlaying = true;
      this.mediaSeen = Date.now();
    }
    this.changed();
    return result === 'paused' || result === 'playing' ? result : 'none';
  }

  async pictureInPicture(): Promise<'on' | 'off' | 'none'> {
    const wc = this.contents;
    if (!wc) return 'none';
    const result = await wc.executeJavaScriptInIsolatedWorld(MEDIA_WORLD, [{ code: PIP_SCRIPT }], true).catch(() => 'none');
    return result === 'on' || result === 'off' ? result : 'none';
  }

  toggleMuted(): void {
    const wc = this.contents;
    if (!wc) return;
    wc.setAudioMuted(!wc.isAudioMuted());
    this.changed();
  }

  find(text: string, forward: boolean, next: boolean): void {
    if (text) this.contents?.findInPage(text, { forward, findNext: next });
    else this.contents?.stopFindInPage('clearSelection');
  }

  stopFind(): void {
    this.contents?.stopFindInPage('keepSelection');
  }

  setBackground(color: string): void {
    if (color === this.background) return;
    this.background = color;
    this.view?.setBackgroundColor(color);
  }

  leaveFullscreen(): void {
    this.contents?.executeJavaScript('document.exitFullscreen()').catch(() => {});
  }

  staysAwake(): boolean {
    if (!this.busyFrames.size || !this.contents) return false;
    const busy = this.contents.mainFrame.framesInSubtree.filter((frame) => this.busyFrames.has(frame.frameTreeNodeId));
    for (const frame of busy) frame.send(PAGE_CHANNEL.busy);
    return busy.length > 0;
  }

  discard(): boolean {
    const wc = this.contents;
    if (!wc || this.loading || wc.isCurrentlyAudible() || wc.isDevToolsOpened()) return false;
    const url = wc.getURL();
    if (!url || url.startsWith(ERROR_URL)) return false;
    const entries = wc.navigationHistory.getAllEntries();
    if (!entries.length) return false;
    this.url = url;
    this.title = this.pageTitle || this.title;
    this.pending = { entries, index: Math.min(Math.max(wc.navigationHistory.getActiveIndex(), 0), entries.length - 1) };
    this.view = null;
    this.loading = false;
    this.documentReady = false;
    this.sleeping = true;
    this.busyFrames.clear();
    this.mediaPlaying = false;
    this.host.onGone(wc.id);
    wc.close();
    return true;
  }

  close(): void {
    this.stopLoadWatch();
    const wc = this.contents;
    this.view = null;
    if (!wc) return;
    this.host.onGone(wc.id);
    wc.close();
  }

  get isDocumentReady(): boolean {
    return this.documentReady;
  }

  private watchLoading(wc: WebContents): void {
    if (this.loadWatch) return;
    this.loadWatch = setInterval(() => {
      if (wc.isDestroyed() || !this.loading || this.contents !== wc) {
        this.stopLoadWatch();
        return;
      }
      if (wc.isLoading()) return;
      this.stopLoadWatch();
      this.loading = false;
      this.changed();
      this.probeReader(wc);
    }, 500);
  }

  private stopLoadWatch(): void {
    if (this.loadWatch) clearInterval(this.loadWatch);
    this.loadWatch = null;
  }

  get isLoading(): boolean {
    return this.loading;
  }

  get currentUrl(): string {
    return this.contents?.getURL() || this.url;
  }

  get pageUrl(): string {
    const url = this.currentUrl;
    return url.startsWith(ERROR_URL) && this.failedUrl ? this.failedUrl : url;
  }

  get isStartPage(): boolean {
    return this.currentUrl.startsWith(START_URL);
  }

  get isEmptyStartPage(): boolean {
    if (this.pinned || this.pending || this.url !== START_URL || !this.isStartPage) return false;
    const history = this.contents?.navigationHistory;
    return !history?.canGoBack() && !history?.canGoForward();
  }

  get isSettings(): boolean {
    return this.currentUrl.startsWith(SETTINGS_URL);
  }

  get pageTitle(): string {
    const url = this.currentUrl;
    if (isReaderUrl(url) || url.startsWith(ERROR_URL)) return this.contents?.getTitle() || this.title;
    if (url.startsWith('app://')) return '';
    return this.contents?.getTitle() || this.title;
  }

  summary(): TabSummary {
    const wc = this.contents;
    const shown = describe(this.currentUrl, this.failedUrl);
    return {
      id: this.id,
      title: this.pageTitle,
      host: shown.host,
      favicon: this.favicon,
      loading: this.loading,
      pinned: this.pinned,
      audible: wc ? wc.isCurrentlyAudible() : false,
      muted: wc ? wc.isAudioMuted() : false,
      internal: this.isSettings ? 'settings' : this.isStartPage ? 'start' : null,
      group: this.group,
      sleeping: !this.view,
      url: shown.displayUrl,
      private: this.isPrivate,
    };
  }

  active(extra: { bookmarked: boolean; shields: boolean; shieldable: boolean; language: string; shieldPrefs: ShieldPrefs; shieldCustom: boolean }): ActiveTab {
    const wc = this.contents;
    const url = this.currentUrl;
    const shown = describe(url, this.failedUrl);
    const history = wc?.navigationHistory;
    return {
      id: this.id,
      url,
      displayUrl: shown.displayUrl,
      host: shown.host,
      title: this.pageTitle,
      loading: this.loading,
      canGoBack: history?.canGoBack() ?? false,
      canGoForward: history?.canGoForward() ?? false,
      security: shown.security,
      bookmarked: extra.bookmarked,
      zoom: wc ? Math.round(wc.getZoomFactor() * 100) : 100,
      blocked: this.blocked,
      popups: this.popups,
      shields: extra.shields,
      shieldPrefs: extra.shieldPrefs,
      shieldCustom: extra.shieldCustom,
      private: this.isPrivate,
      shieldable: extra.shieldable && (shown.security === 'secure' || shown.security === 'insecure'),
      reader: this.isReader ? 'on' : this.readerable ? 'available' : 'off',
      translate: this.translateState(extra.language),
      pageLang: isTranslated(url) ? null : this.pageLang,
    };
  }

  snapshot(): TabSnapshot {
    const wc = this.contents;
    let entries: Array<{ url: string; title: string }> = [];
    let index = 0;
    if (wc) {
      const all = wc.navigationHistory.getAllEntries();
      const active = wc.navigationHistory.getActiveIndex();
      const from = Math.max(0, Math.min(active - MAX_SAVED_ENTRIES + 5, all.length - MAX_SAVED_ENTRIES));
      const kept = all.slice(from, from + MAX_SAVED_ENTRIES).filter((entry) => !entry.url.startsWith(ERROR_URL));
      entries = kept.map((entry) => ({ url: entry.url, title: entry.title }));
      index = Math.min(Math.max(active - from, 0), Math.max(entries.length - 1, 0));
    } else if (this.pending) {
      entries = this.pending.entries.map((entry) => ({ url: entry.url, title: entry.title }));
      index = this.pending.index;
    }
    const onError = this.currentUrl.startsWith(ERROR_URL);
    return { url: this.pageUrl, title: onError ? '' : this.pageTitle || this.title, favicon: this.favicon, pinned: this.pinned, entries, index, group: this.group, private: this.isPrivate || undefined };
  }

  private changed(): void {
    this.host.onChange(this);
  }
}
