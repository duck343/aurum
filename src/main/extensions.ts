import { app, nativeImage, session as sessions, type BaseWindow, type ContextMenuParams, type MenuItem, type Session, type WebContents } from 'electron';
import { ElectronChromeExtensions, setSessionPartitionResolver } from 'electron-chrome-extensions';
import { installChromeWebStore, installExtension, uninstallExtension } from 'electron-chrome-web-store';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ExtensionInstallAsk, ExtensionItem } from '../shared/types';
import { readJson, writeJson } from './store';

export const EXTENSION_PARTITION = 'aurum-pages';
const FILE = 'extensions.json';
const ICON_SIZE = 32;
const WEAK_APIS = ['webRequest', 'webRequestBlocking', 'declarativeNetRequest', 'declarativeNetRequestWithHostAccess', 'declarativeNetRequestFeedback', 'proxy'];

const STORE_PRELOAD = 'electron-chrome-web-store';
const FRAME_PRELOAD = 'crx-mv2-preload';
const WORKER_PRELOAD = 'aurum-extension-worker';
const POPUP_FALLBACK_MS = 350;
const WORKER_TRIES = 12;
const WORKER_RETRY_MS = 250;
const READY = 'aurum:worker-ready';
const INSTALLED = 'aurum:installed';
const MEASURE = '(() => { const root = document.documentElement; const body = document.body || root; const box = body.getBoundingClientRect(); return { width: Math.ceil(Math.max(box.width, root.scrollWidth, body.scrollWidth)), height: Math.ceil(Math.max(box.height, root.scrollHeight, body.scrollHeight)) }; })()';

interface Saved {
  pinned?: string[];
  unpacked?: string[];
  versions?: Record<string, string>;
}

interface Popup {
  browserWindow?: Electron.BrowserWindow;
  hidden: boolean;
  isDestroyed(): boolean;
  setSize(rect: { width: number; height: number }): void;
  updatePosition(): void;
  show(): void;
  on(event: 'will-move', listener: (position: { x: number; y: number }) => void): void;
}

function narrow(session: Session, id: string, matches: string[]): void {
  const script = session.getPreloadScripts().find((entry) => entry.id === id);
  if (!script) return;
  try {
    session.unregisterPreloadScript(id);
    session.registerPreloadScript({ id, type: script.type, filePath: script.filePath, matches });
  } catch (error) {
    console.error('preload', id, error);
    if (!session.getPreloadScripts().some((entry) => entry.id === id)) session.registerPreloadScript({ id, type: script.type, filePath: script.filePath });
  }
}

export interface ExtensionHost {
  createTab(url: string | undefined, active: boolean, windowId: number | undefined): Promise<[WebContents, BaseWindow]>;
  selectTab(contents: WebContents): void;
  removeTab(contents: WebContents): void;
  createWindow(url: string | undefined): Promise<BaseWindow>;
  removeWindow(win: BaseWindow): void;
  askInstall(ask: ExtensionInstallAsk): Promise<boolean>;
  changed(): void;
}

type Manifest = chrome.runtime.Manifest & { host_permissions?: string[]; options_ui?: { page?: string }; options_page?: string; action?: unknown; browser_action?: unknown };

function permissionsOf(manifest: Manifest): { hosts: string[]; apis: string[] } {
  const hosts = new Set<string>();
  const apis = new Set<string>();
  for (const entry of [...(manifest.permissions ?? []), ...(manifest.host_permissions ?? [])]) {
    if (typeof entry !== 'string') continue;
    if (entry === '<all_urls>' || entry.includes('://')) hosts.add(entry);
    else apis.add(entry);
  }
  for (const script of manifest.content_scripts ?? []) for (const match of script.matches ?? []) hosts.add(match);
  return { hosts: [...hosts], apis: [...apis] };
}

function hostLabel(pattern: string): string | null {
  if (pattern === '<all_urls>') return null;
  const match = /^[^:]+:\/\/([^/]+)/.exec(pattern);
  if (!match) return null;
  const host = match[1]!;
  if (host === '*') return null;
  return host.replace(/^\*\./, '');
}

export class Extensions {
  readonly api: ElectronChromeExtensions;
  private readonly extensionsPath = path.join(app.getPath('userData'), 'Extensions');
  private readonly pinned: Set<string>;
  private readonly unpacked: Set<string>;
  private readonly icons = new Map<string, string>();
  private items: ExtensionItem[] = [];
  private readonly versions: Map<string, string>;
  private readonly pending = new Map<string, Record<string, string>>();
  private readonly readyScopes = new Set<string>();
  private readonly watched = new WeakSet<Electron.ServiceWorkerMain>();
  private detaching = false;
  private quiet = false;
  private started = false;
  readonly ready: Promise<void>;

  constructor(private readonly session: Session, uiSession: Session, private readonly host: ExtensionHost, private readonly offscreen = false) {
    const saved = readJson<Saved>(FILE, {});
    const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
    this.pinned = new Set(strings(saved.pinned));
    this.unpacked = new Set(strings(saved.unpacked));
    this.versions = new Map(Object.entries(saved.versions && typeof saved.versions === 'object' ? saved.versions : {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    setSessionPartitionResolver((partition) => (partition === EXTENSION_PARTITION ? session : sessions.fromPartition(partition)));
    this.api = new ElectronChromeExtensions({
      session,
      createTab: (details) => host.createTab(details.url, details.active !== false, details.windowId),
      selectTab: (contents) => {
        if (!this.quiet) host.selectTab(contents);
      },
      removeTab: (contents) => {
        if (!this.detaching) host.removeTab(contents);
      },
      createWindow: (details) => host.createWindow(Array.isArray(details.url) ? details.url[0] : details.url),
      removeWindow: (win) => host.removeWindow(win),
    });
    narrow(session, FRAME_PRELOAD, ['chrome-extension://*/*']);
    session.registerPreloadScript({ id: WORKER_PRELOAD, type: 'service-worker', filePath: path.join(__dirname, '..', 'preload', 'extension-worker.js') });
    ElectronChromeExtensions.handleCRXProtocol(uiSession);
    this.api.on('browser-action-popup-created', (popup: Popup) => this.preparePopup(popup));
    session.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
      const worker = session.serviceWorkers.getWorkerFromVersionID(versionId);
      const scope = worker?.scope ?? '';
      if (!worker || !scope.startsWith('chrome-extension://')) return;
      if (runningStatus === 'stopping' || runningStatus === 'stopped') {
        this.readyScopes.delete(scope);
        return;
      }
      if (this.watched.has(worker)) return;
      this.watched.add(worker);
      worker.ipc.handle(READY, () => {
        this.readyScopes.add(scope);
        const details = this.pending.get(scope) ?? null;
        this.pending.delete(scope);
        return details;
      });
    });
    const events = session.extensions;
    events.on('extension-loaded', (_event, extension) => {
      const previous = this.versions.get(extension.id);
      if (this.started && previous === undefined) this.pinned.add(extension.id);
      if (this.started && previous !== extension.version) void this.announce(extension, previous === undefined ? { reason: 'install' } : { reason: 'update', previousVersion: previous });
      this.versions.set(extension.id, extension.version);
      this.save();
      this.refresh();
    });
    events.on('extension-unloaded', (_event, extension) => {
      this.icons.delete(extension.id);
      this.refresh();
    });
    this.ready = this.start();
  }

  private preparePopup(popup: Popup): void {
    const win = popup.browserWindow;
    if (!win || win.isDestroyed()) return;
    if (this.offscreen) {
      popup.on('will-move', (position) => {
        position.x -= 8000;
      });
    }
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (popup.isDestroyed() || !popup.hidden || win.isDestroyed()) return;
        void win.webContents
          .executeJavaScript(MEASURE)
          .then((size: { width: number; height: number } | null) => {
            if (!size || popup.isDestroyed() || !popup.hidden) return;
            popup.setSize(size);
            popup.updatePosition();
            popup.show();
          })
          .catch(() => {});
      }, POPUP_FALLBACK_MS);
    });
  }

  private deliver(worker: Electron.ServiceWorkerMain): void {
    const details = this.pending.get(worker.scope);
    if (!details) return;
    this.pending.delete(worker.scope);
    worker.send(INSTALLED, details);
  }

  private async announce(extension: Electron.Extension, details: Record<string, string>): Promise<void> {
    const manifest = extension.manifest as Manifest & { background?: { service_worker?: string } };
    if (!manifest.background?.service_worker) return;
    this.pending.set(extension.url, details);
    let worker: Electron.ServiceWorkerMain | null = null;
    for (let attempt = 0; attempt < WORKER_TRIES && !worker; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, WORKER_RETRY_MS));
      if (!this.session.extensions.getExtension(extension.id) || !this.pending.has(extension.url)) return;
      worker = await this.session.serviceWorkers.startWorkerForScope(extension.url).catch(() => null);
    }
    if (worker && this.readyScopes.has(extension.url)) this.deliver(worker);
  }

  private async start(): Promise<void> {
    const store = installChromeWebStore({
      session: this.session,
      extensionsPath: this.extensionsPath,
      autoUpdate: true,
      beforeInstall: async (details) => ({ action: (await this.confirm(details.id, details.localizedName, details.manifest as Manifest, details.icon)) ? 'allow' : 'deny' }),
    });
    narrow(this.session, STORE_PRELOAD, ['https://chromewebstore.google.com/*']);
    await store.catch((error) => console.error('extensions', error));
    for (const dir of this.unpacked) {
      if (!existsSync(path.join(dir, 'manifest.json'))) continue;
      await this.session.extensions.loadExtension(dir, { allowFileAccess: false }).catch((error) => console.error('extension', dir, error));
    }
    for (const extension of this.session.extensions.getAllExtensions()) this.versions.set(extension.id, extension.version);
    this.started = true;
    this.save();
    this.refresh();
  }

  private confirm(id: string, name: string, manifest: Manifest, image: Electron.NativeImage): Promise<boolean> {
    const { hosts, apis } = permissionsOf(manifest);
    const all = hosts.some((pattern) => hostLabel(pattern) === null);
    const sites = all ? [] : [...new Set(hosts.map(hostLabel).filter((item): item is string => !!item))];
    return this.host.askInstall({
      id,
      name: name || manifest.name,
      icon: image.isEmpty() ? '' : image.resize({ width: 48, height: 48, quality: 'best' }).toDataURL(),
      allSites: all,
      sites: sites.slice(0, 4),
      moreSites: Math.max(0, sites.length - 4),
      apis: apis.filter((api) => !WEAK_APIS.includes(api)),
      limited: apis.some((api) => WEAK_APIS.includes(api)),
    });
  }

  private iconOf(extension: Electron.Extension): string {
    const cached = this.icons.get(extension.id);
    if (cached !== undefined) return cached;
    const icons = (extension.manifest as Manifest).icons ?? {};
    const sizes = Object.keys(icons).map(Number).filter((size) => size > 0).sort((a, b) => a - b);
    const size = sizes.find((value) => value >= ICON_SIZE) ?? sizes.at(-1);
    let url = '';
    if (size !== undefined) {
      const image = nativeImage.createFromPath(path.join(extension.path, String(icons[size]).replace(/^\//, '')));
      if (!image.isEmpty()) url = image.resize({ width: ICON_SIZE, height: ICON_SIZE, quality: 'best' }).toDataURL();
    }
    this.icons.set(extension.id, url);
    return url;
  }

  private refresh(): void {
    this.items = this.session.extensions
      .getAllExtensions()
      .map((extension) => {
        const manifest = extension.manifest as Manifest;
        return {
          id: extension.id,
          name: extension.name,
          version: extension.version,
          description: typeof manifest.description === 'string' && !manifest.description.startsWith('__MSG_') ? manifest.description.slice(0, 160) : '',
          icon: this.iconOf(extension),
          pinned: this.pinned.has(extension.id),
          options: !!(manifest.options_ui?.page || manifest.options_page),
          action: !!(manifest.action || manifest.browser_action),
          unpacked: [...this.unpacked].some((dir) => path.resolve(dir) === path.resolve(extension.path)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    this.host.changed();
  }

  list(): ExtensionItem[] {
    return this.items;
  }

  setPinned(id: string, on: boolean): void {
    if (!this.items.some((item) => item.id === id)) return;
    if (on) this.pinned.add(id);
    else this.pinned.delete(id);
    this.save();
    this.refresh();
  }

  optionsUrl(id: string): string | null {
    const extension = this.session.extensions.getExtension(id);
    if (!extension) return null;
    const manifest = extension.manifest as Manifest;
    const page = manifest.options_ui?.page || manifest.options_page;
    return page ? `${extension.url}${page.replace(/^\//, '')}` : null;
  }

  async remove(id: string): Promise<boolean> {
    const extension = this.session.extensions.getExtension(id);
    if (!extension) return false;
    const dir = [...this.unpacked].find((item) => path.resolve(item) === path.resolve(extension.path));
    if (dir) {
      this.unpacked.delete(dir);
      this.session.extensions.removeExtension(id);
    } else {
      await uninstallExtension(id, { session: this.session, extensionsPath: this.extensionsPath }).catch(() => this.session.extensions.removeExtension(id));
    }
    this.pinned.delete(id);
    this.versions.delete(id);
    this.save();
    this.refresh();
    return true;
  }

  async install(id: string): Promise<void> {
    await installExtension(id, { session: this.session, extensionsPath: this.extensionsPath });
  }

  async loadUnpacked(dir: string): Promise<string | null> {
    if (!existsSync(path.join(dir, 'manifest.json'))) return null;
    const extension = await this.session.extensions.loadExtension(dir, { allowFileAccess: false }).catch(() => null);
    if (!extension) return null;
    this.unpacked.add(dir);
    this.save();
    this.refresh();
    return extension.id;
  }

  private silently(run: () => void): void {
    const before = this.quiet;
    this.quiet = true;
    try {
      run();
    } finally {
      this.quiet = before;
    }
  }

  private ours(contents: WebContents): boolean {
    return !contents.isDestroyed() && contents.session === this.session;
  }

  addTab(contents: WebContents, win: BaseWindow): void {
    if (!this.ours(contents)) return;
    this.silently(() => this.api.addTab(contents, win));
  }

  moveTab(contents: WebContents, win: BaseWindow): void {
    if (!this.ours(contents)) return;
    this.detaching = true;
    try {
      this.api.removeTab(contents);
    } finally {
      this.detaching = false;
    }
    this.silently(() => this.api.addTab(contents, win));
  }

  selectTab(contents: WebContents): void {
    if (this.ours(contents)) this.silently(() => this.api.selectTab(contents));
  }

  menuItems(contents: WebContents, params: ContextMenuParams): MenuItem[] {
    if (this.items.length === 0 || !this.ours(contents)) return [];
    try {
      return this.api.getContextMenuItems(contents, params);
    } catch {
      return [];
    }
  }

  private save(): void {
    writeJson(FILE, { pinned: [...this.pinned], unpacked: [...this.unpacked], versions: Object.fromEntries(this.versions) });
  }
}
