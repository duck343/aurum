import { Menu, clipboard, type BaseWindow, type ContextMenuParams, type MenuItem, type MenuItemConstructorOptions } from 'electron';
import { M } from './i18n';
import { isOpenable } from './navigation';
import { GROUP_COLORS, type TabGroup } from '../shared/types';
import type { Tab } from './tabs';

export interface PageMenuActions {
  extra?: MenuItem[];
  openTab(url: string, background: boolean): void;
  openPrivate?(url: string): void;
  search(text: string): void;
  save(url: string): void;
  inspect(x: number, y: number): void;
  translate(): void;
}

export interface TabMenuActions {
  reload(): void;
  duplicate(): void;
  togglePin(): void;
  toggleMute(): void;
  close(): void;
  closeOthers(): void;
  reopen(): void;
  canReopen: boolean;
  onlyTab: boolean;
  groups: TabGroup[];
  toNewGroup(): void;
  toGroup(id: string): void;
  ungroup(): void;
  toNewWindow(): void;
  split(): void;
  inSplit: boolean;
  dedupe(): void;
  hasDuplicates: boolean;
  sleep(): void;
  canSleep: boolean;
  copy(): void;
  canCopy: boolean;
  closeBelow(): void;
  hasBelow: boolean;
}

export interface GroupMenuActions {
  rename(): void;
  color(color: TabGroup['color']): void;
  newTab(): void;
  ungroup(): void;
  close(): void;
}


const separator: MenuItemConstructorOptions = { type: 'separator' };

export function showPageMenu(window: BaseWindow, tab: Tab, params: ContextMenuParams, actions: PageMenuActions): void {
  const wc = tab.contents;
  if (!wc) return;
  const items: Array<MenuItemConstructorOptions | MenuItem> = [];
  const local = wc.getURL().startsWith('file:');
  const reachable = (url: string): boolean => isOpenable(url) && (local || !url.toLowerCase().startsWith('file:'));
  const link = params.linkURL && reachable(params.linkURL) ? params.linkURL : '';
  const image = params.mediaType === 'image' && reachable(params.srcURL) ? params.srcURL : '';
  const selection = params.selectionText.trim();

  if (link) {
    items.push(
      { label: M().openLinkTab, click: () => actions.openTab(link, true) },
      ...(actions.openPrivate ? [{ label: M().openLinkPrivate, click: () => actions.openPrivate?.(link) }] : []),
      { label: M().copyLink, click: () => clipboard.writeText(link) },
      separator,
    );
  }
  if (image) {
    items.push(
      { label: M().openImageTab, click: () => actions.openTab(image, false) },
      { label: M().saveImage, click: () => actions.save(image) },
      { label: M().copyImage, click: () => clipboard.writeText(image) },
      separator,
    );
  }
  if (params.isEditable && params.misspelledWord) {
    const word = params.misspelledWord;
    const suggestions = params.dictionarySuggestions.slice(0, 5);
    items.push(
      ...(suggestions.length ? suggestions.map((suggestion) => ({ label: suggestion, click: () => wc.replaceMisspelling(suggestion) })) : [{ label: M().noSuggestions, enabled: false }]),
      { label: M().addToDictionary, click: () => wc.session.addWordToSpellCheckerDictionary(word) },
      separator,
    );
  }
  if (params.isEditable) {
    items.push(
      { label: M().cut, role: 'cut', enabled: params.editFlags.canCut },
      { label: M().copy, role: 'copy', enabled: params.editFlags.canCopy },
      { label: M().paste, role: 'paste', enabled: params.editFlags.canPaste },
      { label: M().selectAll, role: 'selectAll', enabled: params.editFlags.canSelectAll },
      separator,
    );
  } else if (selection) {
    const shown = selection.length > 28 ? `${selection.slice(0, 28)}...` : selection;
    items.push(
      { label: M().copy, role: 'copy' },
      { label: M().searchWeb(shown), click: () => actions.search(selection) },
      separator,
    );
  }
  if (!link && !image && !params.isEditable && !selection) {
    const history = wc.navigationHistory;
    items.push(
      { label: M().back, enabled: history.canGoBack(), click: () => tab.back() },
      { label: M().forward, enabled: history.canGoForward(), click: () => tab.forward() },
      { label: M().reload, click: () => tab.reload() },
      ...(/^https?:/i.test(wc.getURL()) ? [{ label: M().translate, click: () => actions.translate() }] : []),
      separator,
    );
  }
  if (actions.extra?.length) items.push(...actions.extra, separator);
  items.push({ label: M().inspect, click: () => actions.inspect(params.x, params.y) });
  Menu.buildFromTemplate(items).popup({ window });
}

export function showTabMenu(window: BaseWindow, tab: Tab, actions: TabMenuActions): void {
  const summary = tab.summary();
  const items: MenuItemConstructorOptions[] = [
    { label: M().reload, click: actions.reload },
    { label: M().duplicate, click: actions.duplicate },
    { label: M().copyAddress, enabled: actions.canCopy, click: actions.copy },
    { label: tab.pinned ? M().unpin : M().pin, click: actions.togglePin },
    { label: summary.muted ? M().unmute : M().mute, click: actions.toggleMute },
    { label: M().sleepTab, enabled: actions.canSleep, click: actions.sleep },
    separator,
    ...groupItems(tab, actions),
    { label: actions.inSplit ? M().unsplit : M().splitView, click: actions.split },
    { label: M().toNewWindow, enabled: !actions.onlyTab, click: actions.toNewWindow },
    separator,
    { label: M().close, click: actions.close },
    { label: M().closeOthers, enabled: !actions.onlyTab, click: actions.closeOthers },
    { label: M().closeBelow, enabled: actions.hasBelow, click: actions.closeBelow },
    { label: M().dedupe, enabled: actions.hasDuplicates, click: actions.dedupe },
    separator,
    { label: M().reopen, enabled: actions.canReopen, click: actions.reopen },
  ];
  Menu.buildFromTemplate(items).popup({ window });
}

function groupItems(tab: Tab, actions: TabMenuActions): MenuItemConstructorOptions[] {
  if (tab.pinned) return [];
  const others = actions.groups.filter((group) => group.id !== tab.group);
  const items: MenuItemConstructorOptions[] = [{ label: M().toNewGroup, click: actions.toNewGroup }];
  if (others.length) {
    items.push({
      label: M().toGroup,
      submenu: others.map((group) => ({ label: group.name || M().colors[group.color]!, click: () => actions.toGroup(group.id) })),
    });
  }
  if (tab.group) items.push({ label: M().ungroupTab, click: actions.ungroup });
  return items;
}

export function showGroupMenu(window: BaseWindow, group: TabGroup, actions: GroupMenuActions): void {
  const items: MenuItemConstructorOptions[] = [
    { label: M().rename, click: actions.rename },
    {
      label: M().color,
      submenu: GROUP_COLORS.map((color) => ({
        label: M().colors[color]!,
        type: 'radio',
        checked: group.color === color,
        click: () => actions.color(color),
      })),
    },
    { label: M().groupNewTab, click: actions.newTab },
    separator,
    { label: M().ungroup, click: actions.ungroup },
    { label: M().closeGroup, click: actions.close },
  ];
  Menu.buildFromTemplate(items).popup({ window });
}
