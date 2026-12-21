import { THEMES, applyVars, themeColors } from '../../../shared/look';
import { SLEEP_CHOICES, ZOOM_CHOICES, type CloseTo, type DnsMode, type DnsServer, type DownloadKeep, type LanguageChoice, type LeanChoice, type NewTabPlace, type ProxyMode, type StartMode, type ThemeChoice, type WebRtcPolicy } from '../../../shared/types';
import { S } from '../../strings';
import { act, button, card, cleanHost, current, entryBox, fieldRow, flash, fold, group, listEditor, make, onState, openSheet, page, pickRow, render, row, segmentRow, set, switchRow, textBox, toggle } from './kit';
import { W } from './words';

function cleanPage(text: string): string {
  const value = text.trim();
  if (!value) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return url.hostname.includes('.') || url.hostname === 'localhost' ? url.href : '';
  } catch {
    return '';
  }
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames([W.locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function pickLanguages(): void {
  const first = current();
  if (!first) return;
  const sheet = openSheet(W.spellTitle);
  const list = make('div', 'list');
  list.id = 'spell-list';
  const chosen = new Set(first.more.spellLanguages);
  const names = [...first.spellAvailable].map((code) => ({ code, name: languageName(code) })).sort((a, b) => Number(chosen.has(b.code)) - Number(chosen.has(a.code)) || a.name.localeCompare(b.name));
  for (const { code, name } of names) {
    const control = toggle(name, (on) => {
      if (on && chosen.size >= 5) return;
      if (on) chosen.add(code);
      else chosen.delete(code);
      control.setAttribute('aria-checked', String(on));
      set('more.spellLanguages', [...chosen]);
    });
    control.setAttribute('aria-checked', String(chosen.has(code)));
    const line = make('div', 'row is-tight');
    line.append(entryBox(name), control);
    list.append(line);
  }
  sheet.body.append(make('p', 'section-note', W.spellHint), ...fold(list, W.findLanguage));
}

export function general(): void {
  const defaultText = textBox(S.defaultTitle, ' ');
  const defaultHint = defaultText.lastElementChild as HTMLElement;
  const defaultState = make('span', 'state');
  defaultState.id = 'default-status';
  const defaultButton = button(S.defaultButton, () => void act('make-default'));
  defaultButton.id = 'make-default';
  const defaultRow = make('div', 'row');
  defaultRow.append(defaultText, defaultState, defaultButton);
  onState((next) => {
    const yes = next.defaultBrowser === 'yes';
    defaultHint.textContent = yes ? S.defaultYes : next.defaultWaiting ? S.defaultWaiting : next.defaultBrowser === 'unregistered' ? S.defaultUnregistered : S.defaultNo;
    defaultHint.hidden = yes;
    defaultState.textContent = yes ? S.defaultIs : S.defaultIsNot;
    defaultState.classList.toggle('is-yes', yes);
    defaultState.hidden = next.defaultBrowser === 'unknown';
    defaultButton.hidden = yes;
  });

  const startNames: Record<StartMode, string> = { continue: W.startContinue, newtab: W.startNew, pages: W.startPages };
  const pages = make('div', 'sub');
  pages.append(...listEditor('start-pages', W.startPagesAdd, 'more.startPages', (next) => next.more.startPages, cleanPage));
  onState((next) => {
    pages.hidden = next.more.startMode !== 'pages';
  });

  const langNote = make('div', 'restart-note');
  langNote.id = 'lang-restart';
  const langRestart = button(S.langRestartButton, () => void act('relaunch'));
  langRestart.id = 'lang-relaunch';
  langNote.append(make('span', '', S.langRestart), langRestart);
  onState((next) => {
    langNote.hidden = !next.languageRestart;
  });
  const langRow = segmentRow<LanguageChoice>(S.langTitle, S.langHint, 'language', [['system', S.langSystem, 'lang-system'], ['de', S.langDe, 'lang-de'], ['en', S.langEn, 'lang-en']], (next) => next.language);
  const spell = button(W.spellEdit, pickLanguages);
  spell.id = 'spell-languages';
  const spellRow = row(W.spellTitle, W.spellHint, spell);
  onState((next) => {
    spellRow.hidden = !next.spelling;
    spell.textContent = next.more.spellLanguages.length ? next.more.spellLanguages.map(languageName).join(', ') : W.spellAuto;
  });

  page(
    'allgemein',
    S.setGeneral,
    'gear',
    null,
    card(defaultRow),
    group(W.start, { summary: (next) => startNames[next.more.startMode] }, segmentRow<StartMode>(W.startTitle, W.startHint, 'more.startMode', [['continue', W.startContinue, 'start-continue'], ['newtab', W.startNew, 'start-newtab'], ['pages', W.startPages, 'start-own']], (next) => next.more.startMode), pages),
    group(
      W.tabs,
      {},
      switchRow('tabs-top', S.tabsTopTitle, S.tabsTopHint, 'tabsTop', (next) => next.tabsTop),
      switchRow('dense', S.denseTitle, S.denseHint, 'dense', (next) => next.dense),
      segmentRow<NewTabPlace>(W.placeTitle, W.placeHint, 'more.newTabPlace', [['end', W.placeEnd, 'tab-end'], ['next', W.placeNext, 'tab-next']], (next) => next.more.newTabPlace),
      segmentRow<CloseTo>(W.closeTitle, W.closeHint, 'more.closeTo', [['recent', W.closeRecent, 'close-recent'], ['neighbor', W.closeNeighbor, 'close-neighbor']], (next) => next.more.closeTo),
      switchRow('focus-new-tab', W.focusTitle, W.focusHint, 'more.focusNewTab', (next) => next.more.focusNewTab),
    ),
    group(W.language, {}, langRow, langNote, switchRow('spelling', S.spellingTitle, S.spellingHint, 'spelling', (next) => next.spelling), spellRow),
  );
}

export function appearance(): void {
  const list = make('div', 'themes');
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', S.lookTitle);
  for (const theme of [...THEMES, { id: 'own', tint: '', accent: '' }]) {
    const item = make('button', 'theme');
    item.type = 'button';
    item.id = `look-${theme.id}`;
    item.setAttribute('role', 'radio');
    const swatch = make('span', 'theme-swatch');
    item.append(swatch, make('span', '', S.themeNames[theme.id as keyof typeof S.themeNames]));
    item.addEventListener('click', () => void act('look-set', JSON.stringify({ theme: theme.id })));
    onState((next) => {
      const { tint, accent } = theme.id === 'own' ? next.look : theme;
      swatch.style.backgroundImage = `linear-gradient(135deg, ${tint} 50%, ${accent} 50%)`;
      item.setAttribute('aria-checked', String(next.look.theme === theme.id));
    });
    list.append(item);
  }
  const own = row(S.themeNames.own, '');
  for (const [key, text] of [['tint', S.edit.tint], ['accent', S.edit.accent]] as const) {
    const color = make('input', 'color-input');
    color.type = 'color';
    color.id = `look-${key}`;
    color.title = text;
    color.setAttribute('aria-label', text);
    color.addEventListener('change', () => void act('look-set', JSON.stringify({ [key]: color.value })));
    onState((next) => {
      if (document.activeElement !== color) color.value = next.look[key];
    });
    own.append(color);
  }
  const edit = button(S.edit.open, () => void act('look-edit'));
  edit.id = 'look-edit';
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  onState((next) => {
    own.hidden = next.look.theme !== 'own';
    applyVars(document.documentElement.style, {
      '--bg': (c) => c.page,
      '--sheet': (c) => c.popup,
      '--edge': (c) => c.popupEdge,
      '--hover': (c) => c.accent + '1c',
      '--press': (c) => c.accent + '32',
      '--focus-fill': (c) => c.accent + '38',
      '--accent': (c) => c.accent,
      '--accent-soft': (c) => `${c.accent}28`,
      '--accent-ink': (c) => c.ink,
      '--focus': (c) => c.focus,
    }, themeColors(next.look, dark.matches));
  });
  dark.addEventListener('change', () => {
    const now = current();
    if (now) render(now);
  });
  const percent = (value: number): string => `${Math.round(value * 100)} %`;
  page(
    'aussehen',
    S.lookSection,
    'edit',
    null,
    card(segmentRow<ThemeChoice>(S.themeTitle, S.themeHint, 'theme', [['system', S.themeSystem, 'theme-system'], ['light', S.themeLight, 'theme-light'], ['dark', S.themeDark, 'theme-dark']], (next) => next.theme)),
    group(S.lookTitle, { summary: (next) => S.themeNames[next.look.theme as keyof typeof S.themeNames] ?? '' }, list, own),
    card(row(S.customizePage, S.lookPageHint, edit)),
    group(
      W.readable,
      { summary: (next) => percent(next.more.defaultZoom) },
      pickRow('default-zoom', W.zoomTitle, W.zoomHint, 'more.defaultZoom', ZOOM_CHOICES.map((value): [number, string] => [value, percent(value)]), (next) => next.more.defaultZoom),
      pickRow('font-size', W.fontTitle, W.fontHint, 'more.fontSize', [12, 14, 16, 18, 20, 24].map((value): [number, string] => [value, String(value)]), (next) => next.more.fontSize),
      pickRow('min-font-size', W.minFontTitle, W.minFontHint, 'more.minFontSize', [[0, W.noLimit], ...[10, 12, 14, 16, 18].map((value): [number, string] => [value, String(value)])], (next) => next.more.minFontSize),
    ),
  );
}

export function downloads(): void {
  const text = textBox(S.downloadDirTitle, ' ');
  const path = text.lastElementChild as HTMLElement;
  path.id = 'download-dir-path';
  const back = button(S.downloadDirReset, () => set('downloadDir', ''));
  back.id = 'download-dir-reset';
  const change = button(S.downloadDirChange, () => void act('download-dir', ''));
  change.id = 'download-dir';
  const dir = make('div', 'row');
  dir.append(text, back, change);
  onState((next) => {
    path.textContent = next.downloadsDir;
    back.hidden = !next.downloadCustom;
  });
  const clear = button(W.listClear, async () => {
    if (await act('downloads-clear')) flash(clear, S.done);
  });
  clear.id = 'downloads-clear';
  page(
    'downloads',
    W.pages.downloads,
    'download',
    null,
    card(dir, switchRow('download-ask', S.downloadAskTitle, S.downloadAskHint, 'downloadAsk', (next) => next.downloadAsk)),
    card(segmentRow<DownloadKeep>(W.keepTitle, W.keepHint, 'more.downloadKeep', [['always', W.keepAlways, 'keep-always'], ['day', W.keepDay, 'keep-day'], ['exit', W.keepExit, 'keep-exit']], (next) => next.more.downloadKeep), row(W.listClearTitle, '', clear)),
  );
}

export function network(): void {
  const names = W.dnsNames;
  const server = pickRow<DnsServer>('dns-server', W.dnsServer, W.dnsServerHint, 'more.dnsServer', (Object.keys(names) as DnsServer[]).map((id): [DnsServer, string] => [id, names[id]]), (next) => next.more.dnsServer);
  const custom = fieldRow('dns-custom', W.dnsCustom, W.dnsCustomHint, 'https://', 'more.dnsCustom', (next) => next.more.dnsCustom);
  const rules = fieldRow('proxy-rules', W.proxyRules, W.proxyRulesHint, '192.168.0.1:8080', 'more.proxyRules', (next) => next.more.proxyRules);
  onState(({ more }) => {
    server.hidden = more.dnsMode !== 'secure';
    custom.hidden = more.dnsMode !== 'secure' || more.dnsServer !== 'custom';
    rules.hidden = more.proxyMode !== 'custom';
  });
  const modes: Record<DnsMode, string> = { off: W.dnsOff, auto: W.dnsAuto, secure: W.dnsSecure };
  const proxies: Record<ProxyMode, string> = { system: W.proxySystem, direct: W.proxyDirect, custom: W.proxyCustom };
  const rtc: Record<WebRtcPolicy, string> = { default: W.rtcDefault, proxy: W.rtcProxy };
  page(
    'verbindung',
    W.pages.net,
    'wire',
    null,
    group(W.dns, { summary: ({ more }) => (more.dnsMode === 'secure' ? names[more.dnsServer] : modes[more.dnsMode]) }, segmentRow<DnsMode>(W.dnsTitle, W.dnsHint, 'more.dnsMode', [['off', W.dnsOff, 'dns-off'], ['auto', W.dnsAuto, 'dns-auto'], ['secure', W.dnsSecure, 'dns-secure']], (next) => next.more.dnsMode), server, custom),
    group(W.proxy, { summary: ({ more }) => proxies[more.proxyMode] }, segmentRow<ProxyMode>(W.proxyTitle, W.proxyHint, 'more.proxyMode', [['system', W.proxySystem, 'proxy-system'], ['direct', W.proxyDirect, 'proxy-direct'], ['custom', W.proxyCustom, 'proxy-custom']], (next) => next.more.proxyMode), rules),
    group(W.rtc, { summary: ({ more }) => rtc[more.webRtc] }, segmentRow<WebRtcPolicy>(W.rtcTitle, W.rtcHint, 'more.webRtc', [['default', W.rtcDefault, 'rtc-default'], ['proxy', W.rtcProxy, 'rtc-proxy']], (next) => next.more.webRtc)),
  );
}

export function power(): void {
  const refresh = button(S.aboutRefresh, () => void act('refresh-about', ''));
  refresh.id = 'about-refresh';
  const memory = make('div', 'row');
  const memoryText = textBox(' ', ' ');
  memory.append(memoryText, refresh);
  onState((next) => {
    memoryText.firstElementChild!.textContent = S.aboutMemory(next.memoryMB, next.processes);
    memoryText.lastElementChild!.textContent = S.aboutTabs(next.tabs, next.sleepingTabs);
  });
  const restart = make('div', 'restart-note');
  restart.id = 'hardware-restart';
  restart.append(make('span', '', W.restart), button(W.restartNow, () => void act('relaunch')));
  onState((next) => {
    restart.hidden = !next.restartNeeded || next.languageRestart;
  });
  const lean = segmentRow<LeanChoice>(W.lean, W.leanHint, 'more.lean', [['auto', W.auto, 'lean-auto'], ['on', W.on, 'lean-on'], ['off', W.off, 'lean-off']], (next) => next.more.lean);
  const leanNow = make('span', 'state');
  lean.insertBefore(leanNow, lean.lastElementChild);
  onState((next) => {
    leanNow.textContent = next.more.lean === 'auto' ? W.leanNow(next.leanNow) : '';
  });
  page(
    'leistung',
    W.pages.power,
    'bolt',
    null,
    group(W.memory, {}, memory),
    group(
      W.sleep,
      { summary: (next) => (next.sleep ? S.minutes(next.sleepMinutes) : W.off) },
      switchRow('sleep', S.sleepTitle, S.sleepHint, 'sleep', (next) => next.sleep),
      segmentRow<number>(S.sleepDelayTitle, S.sleepDelayHint, 'sleepMinutes', SLEEP_CHOICES.map((value): [number, string, string] => [value, S.minutes(value), `sleep-${value}`]), (next) => next.sleepMinutes, (next) => !next.sleep),
    ),
    group(W.sleepNever, { folded: true, summary: ({ more }) => String(more.sleepNever.length) }, ...listEditor('sleep-never', W.hostAdd, 'more.sleepNever', (next) => next.more.sleepNever, cleanHost)),
    group(W.speed, {}, lean, switchRow('hardware', W.hardware, W.hardwareHint, 'more.hardware', (next) => next.more.hardware), restart),
  );
}
