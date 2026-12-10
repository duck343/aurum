import { Menu, app, protocol, session, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AgentPages } from './agent-pages';
import { DataStore } from './data';
import { startDrm } from './drm';
import { FaviconCache } from './favicons';
import { allEngines } from '../shared/engines';
import { adoptDatabase, profileDir } from './legacy';
import { isOpenable, resolveInput } from './navigation';
import { Cosmetics } from './net/cosmetic';
import { DangerList } from './net/danger';
import { Dispatcher } from './net/dispatcher';
import { UA_DATA_SCRIPT, acceptLanguage, type UaData } from './net/hints';
import { leanMachine } from './lean';
import { applyDns, applyProxy } from './network-settings';
import { SiteData } from './site-data';
import { cleanMore } from './more-settings';
import { ShieldService } from './net/engine';
import { serveLookFile } from './look-files';
import { lockDownPages, lockDownUi } from './permissions';
import { isPrivate, openPrivateWindow, removeOwnProfileOnQuit, sweepPrivate } from './private';
import { registerAppProtocol } from './protocol';
import { shareMcpServer, storeBuild } from './store-mode';
import { reader } from './reader';
import { ShieldRules } from './shield-rules';
import { Updater } from './updater';
import { SitePermissions } from './site-permissions';
import { readJson, writeJson } from './store';
import type { Extensions as ExtensionService, ExtensionHost } from './extensions';
import { Hub, type HubWindow, type NewWindow } from './hub';
import { Shell, hasRestorable, type DataPort } from './window';

const CHROME_MAJOR = process.versions.chrome.split('.')[0];
const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`;

function option(name: string): string | null {
  const hit = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

const EXTENSIONS_DEFER_MS = 1200;

function extensionsInstalled(): boolean {
  const saved = readJson<{ unpacked?: unknown[] }>('extensions.json', {});
  if (Array.isArray(saved.unpacked) && saved.unpacked.length > 0) return true;
  try {
    return readdirSync(path.join(app.getPath('userData'), 'Extensions')).length > 0;
  } catch {
    return false;
  }
}

function urlFromArgs(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-') || arg === '.') continue;
    if (isOpenable(arg)) return resolveInput(arg);
    if (/^[a-z]:[\\/]/i.test(arg) && /\.(html?|pdf|svg|txt|xml|json|mhtml?)$/i.test(arg) && existsSync(arg)) return resolveInput(arg);
  }
  return null;
}

if (app.isPackaged && !process.env.NODE_ENV) process.env.NODE_ENV = 'production';
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', profileDir(storeBuild));
}
const earlySettings = readJson<{ language?: string; more?: unknown }>('settings.json', {});
const chosenLanguage = earlySettings.language;
if (!cleanMore(earlySettings.more).hardware) app.disableHardwareAcceleration();
const forcedLanguage = option('aurum-lang') ?? chosenLanguage;
if (forcedLanguage === 'de' || forcedLanguage === 'en') app.commandLine.appendSwitch('lang', forcedLanguage === 'de' ? 'de-DE' : 'en-US');
app.commandLine.appendSwitch('enable-features', 'ParallelDownloading');
app.commandLine.appendSwitch('disable-gpu-rasterization');
if (option('aurum-perf') !== null || process.argv.includes('--aurum-test-offscreen')) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}
if (!app.isPackaged && process.argv.includes('--aurum-test-offscreen')) app.commandLine.appendSwitch('mute-audio');
if (!app.isPackaged && process.argv.includes('--aurum-test-offscreen')) {
  process.on('uncaughtException', (error) => {
    const text = `UNCAUGHT ${new Date().toISOString()} ${process.argv.slice(2).join(' ')}\n${error?.stack ?? String(error)}\n`;
    console.error(text);
    try {
      appendFileSync(path.join(os.tmpdir(), 'aurum-test-errors.log'), text);
    } catch {}
  });
}
app.userAgentFallback = USER_AGENT;
app.enableSandbox();
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'aurum-res', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true } },
]);

let hub: Hub | null = null;
let store: DataStore | null = null;
let siteData: SiteData | null = null;
let exitCleared = false;
const EXIT_CLEAR_LIMIT_MS = 4000;

function exitClearWanted(): boolean {
  const want = hub?.clearOnExit;
  return !exitCleared && !isPrivate && !!want && (want.history || want.site || want.cache || hub!.more.exitDownloads || hub!.more.downloadKeep === 'exit');
}

async function clearForExit(): Promise<void> {
  if (!exitClearWanted()) return;
  exitCleared = true;
  const want = hub!.clearOnExit;
  const kinds: import('../shared/types').ClearKind[] = [];
  if (want.history) kinds.push('history');
  if (want.site) kinds.push('cookies', 'storage');
  if (want.cache || want.site) kinds.push('cache');
  if (hub!.more.exitDownloads || hub!.more.downloadKeep === 'exit') kinds.push('downloads');
  await Promise.race([siteData?.clearData(kinds, hub!.more.exitKeep).catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, EXIT_CLEAR_LIMIT_MS))]);
}

const HINTS_FILE = 'hints.json';

function dataPort(source: DataStore, favicons: FaviconCache): DataPort {
  return {
    visit: (url, title, typed) => (isPrivate ? Promise.resolve() : source.visit(url, title, typed)),
    setTitle: (url, title) => (isPrivate ? Promise.resolve() : source.setTitle(url, title)),
    suggest: async (text) => (await source.suggest(text, 6)).map(({ url, title, kind }) => ({ url, title, kind })),
    isBookmarked: (url) => source.bookmarkHas(url),
    setBookmarked: (url, title, on) => (on ? source.bookmarkAdd(url, title) : source.bookmarkRemove(url)),
    list: async (kind, query) => {
      if (kind === 'history') {
        const rows = await source.historyList({ query: query || undefined, limit: 200 });
        return rows.map((row) => ({ url: row.url, title: row.title, time: row.lastVisit }));
      }
      const needle = query.toLowerCase();
      const rows = await source.bookmarkList();
      void favicons.ensure(rows.slice(0, 80).map((row) => row.url));
      return rows
        .filter((row) => !needle || row.url.toLowerCase().includes(needle) || row.title.toLowerCase().includes(needle) || row.folder.toLowerCase().includes(needle))
        .map((row) => ({ url: row.url, title: row.title, time: row.addedAt, folder: row.folder, icon: favicons.icon(row.url) }));
    },
    remove: (kind, url) => (kind === 'history' ? source.historyRemove(url) : source.bookmarkRemove(url)),
    clearHistory: (since) => source.historyClear(since),
    historySites: () => source.historySites(),
    historySiteClear: (site) => source.historySiteClear(site),
    bookmarkEntries: () => source.bookmarkList(),
    importBookmarks: (items) => source.bookmarkImport(items),
    importHistory: (items) => source.historyImport(items),
    editBookmark: (url, title, folder) => source.bookmarkEdit(url, title, folder),
  };
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const target = hub?.focused();
    if (!target) return;
    target.focus();
    const url = urlFromArgs(argv);
    if (url) target.open(url);
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('select-bluetooth-device', (event, _devices, callback) => {
      event.preventDefault();
      callback('');
    });
  });
  app.on('window-all-closed', () => {
    void clearForExit()
      .then(() => {
        const closing = store ? store.close().catch(() => {}) : Promise.resolve();
        const limit = new Promise<void>((resolve) => setTimeout(resolve, 1500));
        return Promise.race([closing, limit]);
      })
      .finally(() => app.quit());
  });
  app.on('will-quit', (event) => {
    if (!exitClearWanted()) return;
    event.preventDefault();
    void clearForExit().finally(() => app.quit());
  });

  void app.whenReady().then(async () => {
    const readyAt = Date.now();
    Menu.setApplicationMenu(null);
    const created = process.getCreationTime() ?? readyAt;
    const uiSession = session.fromPartition('aurum-ui');
    const pageSession = isPrivate ? session.fromPartition('aurum-private') : session.defaultSession;
    const privateSession = isPrivate ? pageSession : session.fromPartition('aurum-private-tabs');
    if (isPrivate) removeOwnProfileOnQuit();
    else setTimeout(sweepPrivate, 5000).unref();
    const favicons = new FaviconCache(pageSession);
    app.on('web-contents-created', (_event, contents) => {
      if (contents.session !== pageSession) return;
      contents.on('page-favicon-updated', (_iconEvent, icons) => {
        const found = icons.find((icon) => icon.startsWith('https://'));
        if (found) favicons.remember(contents.getURL(), found);
      });
    });
    registerAppProtocol(uiSession, 'ui');
    const engineHosts = (): Set<string> => new Set(allEngines().map((engine) => new URL(engine.url.replace('%s', 'x')).hostname));
    const lookToken = randomUUID();
    const lookFile = (slot: 'background' | 'logo') => async (request: Request) => {
      if (new URL(request.url).searchParams.get('t') !== lookToken) return new Response(null, { status: 404 });
      return serveLookFile(request, hub?.look[slot].file ?? null);
    };
    const siteIcon = async (request: Request) => {
      const query = new URL(request.url).searchParams;
      const site = query.get('u') ?? '';
      if (query.get('t') !== lookToken || !/^https?:\/\//i.test(site)) return new Response(null, { status: 404 });
      await favicons.ensure([site]);
      const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(favicons.icon(site) ?? '');
      if (!match) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(Buffer.from(match[2]!, 'base64')), {
        headers: { 'content-type': match[1]!, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
      });
    };
    const escapeAttribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const startPage = {
      'pages/start.html': (html: string) => html.replace('<html lang="de">', () => `<html lang="de" data-look="${escapeAttribute(JSON.stringify(hub?.look ?? {}))}" data-token="${lookToken}"${leanMachine() ? ' data-lean' : ''}${hub && hub.look.theme !== 'aurum' ? ' data-themed' : ''}>`),
    };
    const lookFiles = { 'pages/look/background': lookFile('background'), 'pages/look/logo': lookFile('logo'), 'pages/icon': siteIcon };
    registerAppProtocol(pageSession, 'pages', {
      'pages/look.json': async () => ({ look: hub?.look ?? null, token: lookToken }),
      'pages/reader.json': async (url) => reader.get(url.searchParams.get('id')),
      'pages/top.json': async () => {
        if (!store || hub?.look.tiles.source === 'none') return [];
        const limit = hub?.look.tiles.count ?? 8;
        if (hub?.look.tiles.source === 'bookmarks') {
          const saved = (await store.bookmarkList()).filter((row) => /^https?:/i.test(row.url)).slice(0, limit);
          await favicons.ensure(saved.map((row) => row.url));
          return saved.map((row) => ({ url: row.url, title: row.title, name: row.title, icon: favicons.icon(row.url) }));
        }
        const seen = new Set<string>();
        const searchHosts = engineHosts();
        const tiles: Array<{ url: string; title: string; icon?: string | null }> = [];
        for (const row of await store.top(Math.max(40, limit * 4))) {
          let host = '';
          try {
            const url = new URL(row.url);
            if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
            host = url.hostname.replace(/^www\./, '');
            if (searchHosts.has(url.hostname)) continue;
          } catch {
            continue;
          }
          if (seen.has(host) || hub?.hiddenTiles.has(host)) continue;
          seen.add(host);
          tiles.push({ url: row.url, title: row.title });
          if (tiles.length >= limit) break;
        }
        await favicons.ensure(tiles.map((tile) => tile.url));
        for (const tile of tiles) tile.icon = favicons.icon(tile.url);
        return tiles;
      },
    }, lookFiles, startPage);
    if (privateSession !== pageSession) registerAppProtocol(privateSession, 'pages', {
      'pages/look.json': async () => ({ look: hub?.look ?? null, token: lookToken }),
      'pages/reader.json': async (url) => reader.get(url.searchParams.get('id')),
      'pages/top.json': async () => [],
    }, lookFiles, startPage);
    lockDownUi(uiSession);
    setTimeout(() => void shareMcpServer().catch(() => {}), 3000).unref();
    const drm = startDrm();
    const drmRetry = new Set<WebContents>();
    const sites = new SitePermissions(() => hub?.pushAll());
    lockDownPages(pageSession, (contents) => {
      if (drm.isReady() || drmRetry.has(contents)) return;
      drmRetry.add(contents);
      if (drmRetry.size === 1) {
        void drm.settled.then(() => {
          for (const waiting of drmRetry) if (!waiting.isDestroyed()) waiting.reload();
          drmRetry.clear();
        });
      }
    }, sites);
    const languages = acceptLanguage([...new Set([app.getLocale(), ...app.getPreferredSystemLanguages()])]);
    pageSession.setUserAgent(USER_AGENT, languages);
    if (privateSession !== pageSession) {
      lockDownPages(privateSession, (contents) => {
        if (!drm.isReady()) void drm.settled.then(() => {
          if (!contents.isDestroyed()) contents.reload();
        });
      }, sites);
      privateSession.setUserAgent(USER_AGENT, languages);
    }

    adoptDatabase(app.getPath('userData'), 'aurum.db');
    store = new DataStore(path.join(app.getPath('userData'), 'aurum.db'));
    const testing = process.argv.includes('--aurum-test-offscreen') || option('aurum-perf') !== null;
    const shield = new ShieldService(!testing && !isPrivate);
    const shieldRules = new ShieldRules(!isPrivate);
    const cosmetics = new Cosmetics(shield);
    const debounceFile = path.join(__dirname, '..', 'shield', 'debounce.json');
    const hooks = {
      onBlocked: (id: number) => {
        for (const window of hub?.windows ?? []) window.noteBlocked(id);
      },
      onRange: (url: string) => hub?.downloads.noteRange(url),
      onDocument: (url: string, layers: number) => cosmetics.prepare(url, layers),
    };
    const dispatcher = new Dispatcher(pageSession, shield, shieldRules, hooks, debounceFile);
    cosmetics.attach(pageSession, dispatcher);
    const privateDispatcher = privateSession === pageSession ? dispatcher : new Dispatcher(privateSession, shield, shieldRules, hooks, debounceFile);
    if (privateDispatcher !== dispatcher) cosmetics.attach(privateSession, privateDispatcher);
    const useHints = (data: UaData | null | undefined): boolean => {
      if (!data?.brands?.length || !data.fullVersionList?.length) return false;
      dispatcher.hints.set(data);
      privateDispatcher.hints.set(data);
      return true;
    };
    const knownHints = readJson<{ chrome?: string; os?: string; data?: UaData }>(HINTS_FILE, {});
    if (knownHints.chrome === process.versions.chrome && knownHints.os === os.release()) useHints(knownHints.data);
    const dangerFeed = !app.isPackaged ? option('aurum-danger-feed') : null;
    const danger = new DangerList({ seed: path.join(__dirname, '..', 'shield', 'danger.txt'), sources: dangerFeed ? dangerFeed.split(',') : undefined, enabled: () => hub?.danger !== false });
    dispatcher.danger = danger;
    privateDispatcher.danger = danger;
    void danger.start();
    cosmetics.undecided = (url) => sites.undecided(url);
    cosmetics.mediaAllowed = (url) => sites.forSite(url).some((entry) => (entry.kind === 'camera' || entry.kind === 'microphone') && entry.decision === 'allow');
    if (!app.isPackaged) (globalThis as Record<string, unknown>).aurumDebug = { shield, dispatcher, privateDispatcher, shieldRules, cosmetics, reader, danger };
    const perfFile = option('aurum-perf');
    let painted = false;
    hub = new Hub(pageSession, shieldRules, !isPrivate && !app.isPackaged && process.argv.includes('--aurum-mcp-test'));
    if (privateSession !== pageSession) hub.downloads.watch(privateSession, true);
    hub.spellSessions = [pageSession, privateSession];
    hub.applySpelling();
    applyDns(hub.more, true);
    await applyProxy([pageSession, privateSession], hub.more, true);
    const data = dataPort(store, favicons);
    siteData = new SiteData(pageSession, hub, sites, data);
    const updateFeed = !app.isPackaged ? option('aurum-update-feed') : null;
    hub.updater = new Updater({
      supported: !isPrivate && hub.profiles.isMain && process.platform === 'win32' && (updateFeed !== null || (app.isPackaged && !storeBuild)),
      store: storeBuild,
      auto: hub.updates,
      feed: updateFeed ?? undefined,
      run: updateFeed ? (file, args) => void writeFile(path.join(app.getPath('userData'), 'update-run.json'), JSON.stringify({ file, args })).catch(() => {}) : undefined,
      open: (url) => hub?.focused()?.open(url),
      onChange: () => hub?.pushAll(),
    });
    hub.updater.start();
    if (!isPrivate) hub.agent = new AgentPages(pageSession, dispatcher);
    const offscreen = !app.isPackaged && process.argv.includes('--aurum-test-offscreen');
    const common = {
      uiSession,
      pageSession,
      gate: shield.ready.then(() => undefined),
      dispatcher,
      privateSession,
      privateDispatcher,
      shieldActive: () => shield.active,
      hub,
      private: isPrivate,
      openPrivate: (settings: Record<string, unknown>, url?: string) => openPrivateWindow(settings, url),
      sites,
      data,
      siteData,
      offscreen,
      inactive: perfFile !== null,
    };
    const makeWindow = (init: NewWindow, onPaint: (epochMs: number) => void = () => {}): HubWindow => {
      const made = new Shell({ ...common, restore: init.restore, startUrl: init.startUrl, adopt: init.adopt, place: offscreen ? undefined : init.place, onPaint });
      if (!app.isPackaged) made.win.setIcon(path.join(__dirname, '..', 'ui', 'pages', 'assets', 'icon.png'));
      return made;
    };
    hub.create = (init) => makeWindow(init);
    const startExtensions = () => {
      if (!hub || hub.extensions) return;
      const owner = (windowId?: number) => hub!.windows.find((window) => window.win.id === windowId) ?? hub!.focused();
      const { Extensions } = require(path.join(__dirname, 'extensions.js')) as { Extensions: new (session: Electron.Session, ui: Electron.Session, host: ExtensionHost, offscreen: boolean) => ExtensionService };
      hub.extensions = new Extensions(pageSession, uiSession, {
        createTab: async (url, active, windowId) => {
          const target = owner(windowId) ?? hub!.openWindow({ startUrl: null });
          if (!target) throw new Error('no window');
          return target.openForExtension(url, active);
        },
        selectTab: (contents) => hub!.windows.find((window) => window.ownsContents(contents))?.selectContents(contents),
        removeTab: (contents) => hub!.windows.find((window) => window.ownsContents(contents))?.closeContents(contents),
        createWindow: async (url) => {
          const made = hub!.openWindow({ startUrl: url || null });
          if (!made) throw new Error('no window');
          made.focus();
          return made.win;
        },
        removeWindow: (win) => hub!.windows.find((window) => window.win === win)?.win.close(),
        askInstall: (ask) => hub!.focused()?.askExtension(ask) ?? Promise.resolve(false),
        changed: () => hub!.pushAll(),
      }, offscreen);
      for (const window of hub.windows) window.attachExtensions();
      hub.pushAll();
    };
    const extensionsWanted = !isPrivate && !process.argv.includes('--aurum-no-extensions');
    if (extensionsWanted && extensionsInstalled()) startExtensions();
    else if (extensionsWanted) setTimeout(startExtensions, EXTENSIONS_DEFER_MS).unref();
    if (!app.isPackaged) Object.assign((globalThis as Record<string, unknown>).aurumDebug as object, { hub });
    const savedWindows = hub.readSession();
    const shell = makeWindow({ restore: savedWindows[0] ?? null, startUrl: urlFromArgs(process.argv) }, (epochMs) => {
      if (painted || !perfFile) return;
      painted = true;
      const windowAt = windowCreatedAt;
      const updated = process.argv.includes('--aurum-perf-update') ? shield.update(true) : Promise.resolve(null);
      const drmLimit = new Promise<{ ok: boolean; ms: number; detail: string }>((resolve) => setTimeout(() => resolve({ ok: false, ms: 8000, detail: 'timeout' }), 8000));
      void Promise.all([Promise.race([drm.settled, drmLimit]), updated]).then(([drmResult, updateResult]) =>
        writeFile(perfFile, JSON.stringify({
          packaged: app.isPackaged,
          electron: process.versions.electron,
          readyMs: Math.round(readyAt - created),
          windowMs: Math.round(windowAt - created),
          firstPaintMs: Math.round(epochMs - created),
          drm: { ok: drmResult.ok, ms: drmResult.ms },
          shield: { active: shield.active, from: shield.loadedFrom, loadMs: shield.loadMs, requests: dispatcher.stats.requests, blocked: dispatcher.stats.blocked },
          update: updateResult,
        })),
      ).finally(() => {
        if (process.argv.includes('--aurum-exit-after-paint')) app.quit();
      });
    }) as Shell;
    const windowCreatedAt = Date.now();
    for (const saved of savedWindows.slice(1)) {
      if (hasRestorable(saved, hub.restore)) makeWindow({ restore: saved, startUrl: null });
    }
    shell.ui.webContents.once('did-finish-load', () => {
      void shell.ui.webContents
        .executeJavaScript(UA_DATA_SCRIPT)
        .then((data: (UaData & { languages: string[] }) | null) => {
          if (useHints(data) && JSON.stringify(knownHints.data) !== JSON.stringify(data)) writeJson(HINTS_FILE, { chrome: process.versions.chrome, os: os.release(), data });
        })
        .catch(() => {});
    });
  });
}
