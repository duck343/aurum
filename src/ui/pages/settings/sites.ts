import { SHIELD_KEYS, ZOOM_CHOICES, type PermissionChoice, type PermissionKind, type SettingsAction, type SiteClearKind, type SiteDetail, type SiteSummary } from '../../../shared/types';
import { S } from '../../strings';
import { act, armed, ask, button, bytes, day, entryBox, flash, group, iconButton, make, openSheet, page, picker, row, segmentRow, segments, setSummary, siteIcon, toggle, type Sheet } from './kit';
import { W } from './words';

const KINDS: PermissionKind[] = ['camera', 'microphone', 'location', 'notifications'];
const SHOWN = 40;
type SiteSort = 'size' | 'recent' | 'name';

let reload: () => void = () => {};
let open: Sheet | null = null;

function flags(entry: SiteSummary): string {
  return [entry.shieldOff ? W.flagShield : entry.shieldCustom ? W.flagShieldOwn : '', entry.permissions ? W.flagPerm : '', entry.zoom ? `${Math.round(entry.zoom * 100)} %` : '', entry.keep ? W.flagKeep : '', entry.noSleep ? W.flagAwake : ''].filter(Boolean).join(', ');
}

function expiry(seconds: number): number {
  return seconds < 1e11 ? seconds * 1000 : seconds;
}

function fill(sheet: Sheet, detail: SiteDetail): void {
  const name = detail.site;
  const folded = new Map(Array.from(sheet.body.querySelectorAll<HTMLElement>('.group')).map((box) => [box.id, !box.classList.contains('is-open')]));
  const scroll = sheet.body.scrollTop;
  const isFolded = (id: string, first: boolean) => folded.get(id) ?? first;
  const refresh = async (): Promise<void> => {
    reload();
    const next = await ask('site', name);
    if (sheet.box.isConnected && next) fill(sheet, next);
  };
  const run = async (action: SettingsAction, arg: unknown): Promise<void> => {
    await act(action, JSON.stringify(arg));
    await refresh();
  };
  const clearRow = (kind: SiteClearKind, title: string, hint: string, amount: string): HTMLDivElement => {
    const go = button(W.clearOne, async () => {
      const ok = await act('site-clear', JSON.stringify({ site: name, what: [kind] }));
      flash(go, ok ? W.clearDone : W.clearFail);
      window.setTimeout(() => void refresh(), 900);
    });
    go.dataset.clear = kind;
    return row(title, hint, make('span', 'amount', amount), go);
  };
  const all = button(W.clearAll, undefined, 'is-danger');
  all.dataset.clear = 'all';
  armed(all, W.clearAll, W.clearSure, () => {
    void act('site-forget', name).then((ok) => {
      reload();
      if (ok) sheet.close();
      else flash(all, W.clearFail);
    });
  });

  const permissionRow = (kind: PermissionKind): HTMLDivElement => {
    const control = segments<PermissionChoice>(S.permKinds[kind] ?? kind, [['ask', W.permAsk], ['allow', W.permAllow], ['block', W.permBlock]], (choice) => void run('site-permission', { site: name, kind, choice }));
    control.show(detail.choices[kind]);
    const line = row(S.permKinds[kind] ?? kind, '', control.box);
    line.dataset.permission = kind;
    return line;
  };
  const shieldOn = toggle(W.siteShieldOn, (on) => void run('site-shield-on', { site: name, on }));
  shieldOn.setAttribute('aria-checked', String(detail.shield.on));
  shieldOn.dataset.shield = 'on';
  const shieldRows = SHIELD_KEYS.map((key) => {
    const control = toggle(S.shieldsPrefs[key] ?? key, (value) => void run('site-shield', { site: name, key, value }));
    control.setAttribute('aria-checked', String(detail.shield.prefs[key]));
    control.disabled = !detail.shield.on;
    control.dataset.shield = key;
    const line = row(S.shieldsPrefs[key] ?? key, S.shieldsHints[key] ?? '', control);
    line.classList.toggle('is-own', detail.shield.custom.includes(key));
    return line;
  });
  const zoom = picker<number>(W.siteZoom, [[0, W.siteZoomDefault], ...ZOOM_CHOICES.map((value): [number, string] => [value, `${Math.round(value * 100)} %`])], (value) => void run('site-zoom', { site: name, factor: value || null }));
  zoom.show(detail.zoom ?? 0);
  const keep = toggle(W.siteKeep, (on) => void run('site-keep', { site: name, on }));
  keep.setAttribute('aria-checked', String(detail.keep));
  keep.dataset.site = 'keep';
  const awake = toggle(W.siteAwake, (on) => void run('site-sleep', { site: name, on }));
  awake.setAttribute('aria-checked', String(detail.noSleep));
  awake.dataset.site = 'awake';

  const cookies = detail.cookieList.map((cookie) => {
    const line = make('div', 'row is-tight');
    const until = cookie.expires ? W.cookieUntil(day(expiry(cookie.expires))) : W.cookieSession;
    line.append(entryBox(cookie.name || '-', `${cookie.domain.replace(/^\./, '')}, ${until}`), iconButton('trash', W.cookieRemove, () => void run('site-cookie-remove', { site: name, name: cookie.name, domain: cookie.domain, path: cookie.path })));
    return line;
  });
  const stored = detail.origins.filter((origin) => origin.bytes > 0).map((origin) => {
    const parts = (Object.keys(W.siteParts) as Array<keyof typeof W.siteParts>).filter((part) => origin.parts[part] > 0).map((part) => `${W.siteParts[part]} ${bytes(origin.parts[part])}`);
    const line = make('div', 'row is-tight');
    line.append(entryBox(origin.origin.replace(/^https?:\/\//, ''), parts.join(', ')), make('span', 'amount', bytes(origin.bytes)));
    return line;
  });
  const asked = KINDS.filter((kind) => detail.choices[kind] !== 'ask');

  const clearBox = group(
    W.siteClear,
    { id: 'sheet-clear', folded: isFolded('sheet-clear', false) },
    clearRow('cache', W.clearCache, W.clearCacheHint, ''),
    clearRow('cookies', W.clearCookies, W.clearCookiesHint, detail.cookies ? String(detail.cookies) : ''),
    clearRow('storage', W.clearStorage, W.clearStorageHint, detail.bytes ? bytes(detail.bytes) : ''),
    clearRow('history', W.clearHistory, W.clearHistoryHint, detail.visits ? W.visits(detail.visits) : ''),
    row(W.clearAllTitle, W.clearAllHint, all),
  );
  const permissionBox = group(W.sitePerms, { id: 'sheet-permissions', folded: isFolded('sheet-permissions', true) }, ...KINDS.map(permissionRow));
  setSummary(permissionBox, asked.length ? asked.map((kind) => `${S.permKinds[kind]} ${detail.choices[kind] === 'allow' ? S.permAllowed : S.permBlocked}`).join(', ') : W.permAsk);
  const shieldBox = group(W.siteShield, { id: 'sheet-shield', folded: isFolded('sheet-shield', true) }, row(W.siteShieldOn, '', shieldOn), ...shieldRows);
  setSummary(shieldBox, detail.shield.on ? W.siteShieldOwn(detail.shield.custom.length) : W.off);
  const behaveBox = group(W.siteBehave, { id: 'sheet-behave', folded: isFolded('sheet-behave', true) }, row(W.siteZoom, '', zoom.box), row(W.siteKeep, W.siteKeepHint, keep), row(W.siteAwake, '', awake));
  setSummary(behaveBox, [detail.zoom ? `${Math.round(detail.zoom * 100)} %` : '', detail.keep ? W.flagKeep : '', detail.noSleep ? W.flagAwake : ''].filter(Boolean).join(', '));
  const cookieBox = group(W.siteCookies, { id: 'sheet-cookies', folded: isFolded('sheet-cookies', true) }, ...(cookies.length ? cookies : [make('div', 'empty', W.siteCookieNone)]));
  setSummary(cookieBox, String(detail.cookies));
  const storedBox = group(W.siteStored, { id: 'sheet-stored', folded: isFolded('sheet-stored', true) }, ...(stored.length ? stored : [make('div', 'empty', W.siteStoredNone)]));
  setSummary(storedBox, bytes(detail.bytes));
  sheet.body.replaceChildren(make('p', 'section-note', detail.visits ? W.siteVisit(detail.visits, day(detail.lastVisit)) : W.siteNoVisit), clearBox, permissionBox, shieldBox, behaveBox, cookieBox, storedBox);
  sheet.body.scrollTop = scroll;
}

export async function openSite(name: string): Promise<void> {
  const detail = await ask('site', name);
  if (!detail) return;
  open?.close();
  const sheet = openSheet(detail.site, siteIcon(detail.site), () => {
    if (open === sheet) open = null;
  });
  open = sheet;
  sheet.box.id = 'site-sheet';
  sheet.box.dataset.site = detail.site;
  fill(sheet, detail);
}

export function websites(): void {
  let sites: SiteSummary[] | null = null;
  let sort: SiteSort = 'size';
  let everything = false;
  let run = 0;
  const search = make('input', 'text-input');
  search.type = 'search';
  search.id = 'sites-search';
  search.placeholder = W.sitesFind;
  search.setAttribute('aria-label', W.sitesFind);
  search.spellcheck = false;
  const order = picker<SiteSort>(W.sitesSort, [['size', W.sortSize], ['recent', W.sortRecent], ['name', W.sortName]], (value) => {
    sort = value;
    paint();
  });
  order.box.id = 'sites-sort';
  const bar = make('div', 'toolbar');
  bar.append(search, order.box);
  const sum = make('p', 'section-note');
  sum.id = 'sites-sum';
  const list = make('div', 'list');
  list.id = 'site-list';
  const more = make('button', 'fold-more');
  more.type = 'button';
  more.id = 'site-list-more';
  more.addEventListener('click', () => {
    everything = true;
    paint();
  });
  const line = (entry: SiteSummary): HTMLElement => {
    const box = make('div', 'row is-tight site-row');
    box.dataset.site = entry.site;
    const name = make('button', 'site-open');
    name.type = 'button';
    name.append(siteIcon(entry.site), entryBox(entry.site, flags(entry)));
    name.addEventListener('click', () => void openSite(entry.site));
    const cache = button(W.cacheQuick, async () => {
      flash(cache, (await act('site-clear', JSON.stringify({ site: entry.site, what: ['cache'] }))) ? W.clearDone : W.clearFail);
    }, 'is-quiet');
    cache.dataset.action = 'cache';
    box.append(name, cache, make('span', 'amount is-wide', entry.cookies ? W.cookies(entry.cookies) : ''), make('span', 'amount', entry.bytes ? bytes(entry.bytes) : ''));
    return box;
  };
  const paint = () => {
    if (!sites) return;
    const needle = search.value.trim().toLowerCase();
    const found = sites.filter((entry) => entry.site.includes(needle));
    if (sort === 'name') found.sort((a, b) => a.site.localeCompare(b.site));
    else if (sort === 'recent') found.sort((a, b) => b.lastVisit - a.lastVisit);
    else found.sort((a, b) => b.bytes - a.bytes || b.cookies - a.cookies || b.lastVisit - a.lastVisit);
    const shown = everything || needle ? found : found.slice(0, SHOWN);
    list.replaceChildren(...(shown.length ? shown.map(line) : [make('div', 'empty', W.sitesNone)]));
    more.hidden = shown.length === found.length;
    more.textContent = W.sitesAll(found.length);
    sum.textContent = W.sitesSum(sites.length, bytes(sites.reduce((all, entry) => all + entry.bytes, 0)), sites.reduce((all, entry) => all + entry.cookies, 0));
  };
  const load = async () => {
    const mine = ++run;
    if (!sites) {
      sum.textContent = W.sitesLoad;
      more.hidden = true;
    }
    const next = await ask('sites');
    if (mine !== run) return;
    if (next) sites = next;
    else if (!sites) sum.textContent = W.sitesFail;
    paint();
  };
  search.addEventListener('input', paint);
  const holder = make('div', 'card');
  holder.append(list, more);
  const { box } = page(
    'websites',
    W.pages.websites,
    'globe',
    W.sitesNote,
    bar,
    sum,
    holder,
    group(
      W.permDefaults,
      { id: 'permission-defaults', folded: true, summary: (next) => KINDS.filter((kind) => next.permissionDefaults[kind] === 'block').map((kind) => `${S.permKinds[kind]} ${S.permBlocked}`).join(', ') || W.permAsk },
      ...KINDS.map((kind) => segmentRow<'ask' | 'block'>(S.permKinds[kind] ?? kind, W.permDefaultHint, `permission.${kind}`, [['ask', W.permAsk, `permission-${kind}-ask`], ['block', W.permBlock, `permission-${kind}-block`]], (next) => next.permissionDefaults[kind])),
    ),
  );
  reload = () => {
    if (!box.hidden) void load();
  };
  box.addEventListener('shown', () => void load());
}
