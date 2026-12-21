import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL, type AurumApi, type ExtensionActionState, type FindResult, type PanelKind, type ShellState, type Switcher } from '../shared/types';

const PARTITION = 'aurum-pages';
const remote = (name: string, ...args: unknown[]) => ipcRenderer.invoke('crx-msg-remote', PARTITION, name, ...args);
let observing = false;

const api: AurumApi = {
  navigate: (input) => ipcRenderer.send(CHANNEL.navigate, input),
  back: () => ipcRenderer.send(CHANNEL.back),
  forward: () => ipcRenderer.send(CHANNEL.forward),
  reload: () => ipcRenderer.send(CHANNEL.reload),
  stop: () => ipcRenderer.send(CHANNEL.stop),
  focusPage: () => ipcRenderer.send(CHANNEL.focusPage),
  ready: () => ipcRenderer.send(CHANNEL.ready),
  reportPaint: (ms) => ipcRenderer.send(CHANNEL.paint, ms),
  newTab: () => ipcRenderer.send(CHANNEL.newTab),
  closeTab: (id) => ipcRenderer.send(CHANNEL.closeTab, id),
  activateTab: (id) => ipcRenderer.send(CHANNEL.activateTab, id),
  moveTab: (id, beforeId, group) => ipcRenderer.send(CHANNEL.moveTab, id, beforeId, group === undefined ? undefined : group ?? null),
  tabMenu: (id) => ipcRenderer.send(CHANNEL.tabMenu, id),
  toggleMute: (id) => ipcRenderer.send(CHANNEL.toggleMute, id),
  setCollapsed: (collapsed) => ipcRenderer.send(CHANNEL.collapsed, collapsed),
  setOverlay: (open) => ipcRenderer.send(CHANNEL.overlay, open),
  toggleBookmark: () => ipcRenderer.send(CHANNEL.toggleBookmark),
  resetZoom: () => ipcRenderer.send(CHANNEL.resetZoom),
  command: (name) => ipcRenderer.send(CHANNEL.command, name),
  setShields: (on) => ipcRenderer.send(CHANNEL.shields, on),
  setShield: (key, value) => ipcRenderer.send(CHANNEL.shieldSet, key, value),
  shieldReset: () => ipcRenderer.send(CHANNEL.shieldReset),
  shieldBlocked: () => ipcRenderer.invoke(CHANNEL.shieldBlocked),
  certificate: () => ipcRenderer.invoke(CHANNEL.certificate),
  newPrivateTab: () => ipcRenderer.send(CHANNEL.newPrivateTab),
  openProfile: (id) => ipcRenderer.send(CHANNEL.openProfile, id),
  openBlockedPopup: () => ipcRenderer.send(CHANNEL.openPopup),
  openSettings: (section) => ipcRenderer.send(CHANNEL.openSettings, section),
  welcomeGet: () => ipcRenderer.invoke(CHANNEL.welcomeGet),
  welcomeSet: (key, value) => ipcRenderer.invoke(CHANNEL.welcomeSet, key, value),
  welcomeAct: (name, arg) => ipcRenderer.invoke(CHANNEL.welcomeAct, name, arg),
  welcomeDone: () => ipcRenderer.send(CHANNEL.welcomeDone),
  passwordAnswer: (id, choice) => ipcRenderer.send(CHANNEL.passwordAnswer, id, choice),
  permissionAnswer: (id, choice) => ipcRenderer.send(CHANNEL.permissionAnswer, id, choice),
  permissionReset: () => ipcRenderer.send(CHANNEL.permissionReset),
  groupAction: (action, id, value) => ipcRenderer.send(CHANNEL.groupAction, action, id, value),
  passwordList: () => ipcRenderer.invoke(CHANNEL.passwordList),
  passwordCopy: (id) => ipcRenderer.invoke(CHANNEL.passwordCopy, id),
  passwordDelete: (id) => ipcRenderer.invoke(CHANNEL.passwordDelete, id),
  passwordGenerate: () => ipcRenderer.invoke(CHANNEL.passwordGenerate),
  searchWith: (id, text) => ipcRenderer.send(CHANNEL.searchWith, id, text),
  find: (text, forward, next) => ipcRenderer.send(CHANNEL.find, text, forward, next),
  stopFind: () => ipcRenderer.send(CHANNEL.stopFind),
  suggest: (text) => ipcRenderer.invoke(CHANNEL.suggest, text),
  list: (kind, query) => ipcRenderer.invoke(CHANNEL.list, kind, query),
  removeEntry: (kind, url) => ipcRenderer.invoke(CHANNEL.removeEntry, kind, url),
  editBookmark: (url, title, folder) => ipcRenderer.invoke(CHANNEL.editBookmark, url, title, folder),
  openUrl: (url, newTab) => ipcRenderer.send(CHANNEL.openUrl, url, newTab),
  openPinned: (url) => ipcRenderer.send(CHANNEL.openPinned, url),
  downloadAction: (id, action) => ipcRenderer.send(CHANNEL.downloadAction, id, action),
  downloadIcon: (id) => ipcRenderer.invoke(CHANNEL.downloadIcon, id),
  downloadsSeen: () => ipcRenderer.send(CHANNEL.downloadsSeen),
  copyText: (text) => ipcRenderer.send(CHANNEL.copyText, text),
  tabInfo: (id) => ipcRenderer.invoke(CHANNEL.tabInfo, id),
  mediaAction: (id, action) => ipcRenderer.send(CHANNEL.mediaAction, id, action),
  preconnect: (url) => ipcRenderer.send(CHANNEL.preconnect, url),
  setDock: (width) => ipcRenderer.send(CHANNEL.dock, width),
  setSplit: (ratio) => ipcRenderer.send(CHANNEL.splitRatio, ratio),
  extensionState: () => {
    if (!observing) {
      observing = true;
      remote('browserAction.addObserver').catch(() => {
        observing = false;
      });
    }
    return (remote('browserAction.getState') as Promise<ExtensionActionState | undefined>).then((value) => value ?? null).catch(() => null);
  },
  extensionActivate: (id, tabId, anchor) => {
    remote('browserAction.activate', { eventType: 'click', extensionId: String(id), tabId: Number(tabId), anchorRect: anchor, alignment: 'bottom left' }).catch(() => {});
  },
  extensionMenu: (id) => ipcRenderer.send(CHANNEL.extensionMenu, id),
  extensionPin: (id, on) => ipcRenderer.send(CHANNEL.extensionPin, id, on),
  promptAnswer: (id, allow) => ipcRenderer.send(CHANNEL.promptAnswer, id, allow),
  extensionAnswer: (id, allow) => ipcRenderer.send(CHANNEL.extensionAnswer, id, allow),
  extensionsManage: () => ipcRenderer.send(CHANNEL.extensionsManage),
  extensionStore: () => ipcRenderer.send(CHANNEL.extensionStore),
  onExtensionUpdate: (listener) => {
    ipcRenderer.on('browserAction.update', () => listener());
  },
  onSwitcher: (listener) => {
    ipcRenderer.on(CHANNEL.switcher, (_event, switcher: Switcher | null) => listener(switcher));
  },
  onNotice: (listener) => {
    ipcRenderer.on(CHANNEL.notice, (_event, text, action) => {
      if (typeof text === 'string') listener(text, action === 'undo-close' ? action : undefined);
    });
  },
  onState: (listener) => {
    ipcRenderer.on(CHANNEL.state, (_event, state: ShellState) => listener(state));
  },
  onFocusAddress: (listener) => {
    ipcRenderer.on(CHANNEL.focusAddress, () => listener());
  },
  onFind: (listener) => {
    ipcRenderer.on(CHANNEL.findResult, (_event, result: FindResult | null) => listener(result));
  },
  onPanel: (listener) => {
    ipcRenderer.on(CHANNEL.panel, (_event, kind: PanelKind) => listener(kind));
  },
  onPalette: (listener) => {
    ipcRenderer.on(CHANNEL.palette, (_event, mode) => listener(mode === 'tabs' ? 'tabs' : 'all'));
  },
  onGroupEdit: (listener) => {
    ipcRenderer.on(CHANNEL.groupEdit, (_event, id) => {
      if (typeof id === 'string') listener(id);
    });
  },
  onFindOpen: (listener) => {
    ipcRenderer.on(CHANNEL.findOpen, () => listener());
  },
};

contextBridge.exposeInMainWorld('aurum', api);
