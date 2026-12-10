import { siteOf } from '../../../shared/site';
import type { ClearKind, ClearRange } from '../../../shared/types';
import { S } from '../../strings';
import { act, armed, ask, button, bytes, card, cleanHost, entryBox, field, flash, group, iconButton, listEditor, make, onState, openSheet, page, row, segments, setSummary, siteIcon, switchRow, toggle } from './kit';
import { W } from './words';

const KINDS: ClearKind[] = ['history', 'cookies', 'storage', 'cache', 'downloads', 'permissions', 'zoom', 'closed'];
const chosen = new Set<ClearKind>(['cache']);
let range: ClearRange = 'all';

export function openClear(): void {
  const sheet = openSheet(W.clearTitle);
  sheet.box.id = 'clear-sheet';
  const except = new Set<string>();
  const amounts = new Map<ClearKind, HTMLSpanElement>();
  const times = segments<ClearRange>(W.clearRange, (Object.keys(W.ranges) as ClearRange[]).map((key): [ClearRange, string, string] => [key, W.ranges[key], `clear-range-${key}`]), (value) => {
    range = value;
    times.show(range);
  });
  times.show(range);
  const go = button(W.clearRun, undefined, 'is-danger');
  go.id = 'clear-run';
  const note = make('p', 'form-error');
  note.setAttribute('role', 'alert');
  const refresh = () => {
    go.disabled = chosen.size === 0;
  };
  const rows = KINDS.map((kind) => {
    const control = toggle(W.kinds[kind], (on) => {
      if (on) chosen.add(kind);
      else chosen.delete(kind);
      control.setAttribute('aria-checked', String(on));
      refresh();
    });
    control.id = `clear-kind-${kind}`;
    control.setAttribute('aria-checked', String(chosen.has(kind)));
    const amount = make('span', 'amount');
    amounts.set(kind, amount);
    return row(W.kinds[kind], W.kindHints[kind], amount, control);
  });
  const list = make('div', 'list');
  const input = field('clear-except', W.exceptAdd, W.exceptAdd);
  const form = make('form', 'row add-row');
  const add = make('button', 'button', W.add);
  add.type = 'submit';
  form.append(input, add);
  const exceptBox = group(W.except, { folded: true }, make('p', 'group-note', W.exceptHint), list, form);
  const paint = () => {
    list.replaceChildren(...[...except].map((site) => {
      const line = make('div', 'row is-tight');
      line.append(siteIcon(site), entryBox(site), iconButton('close', W.remove, () => {
        except.delete(site);
        paint();
      }));
      return line;
    }));
    setSummary(exceptBox, String(except.size));
  };
  paint();
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const site = siteOf(cleanHost(input.value));
    if (site) except.add(site);
    input.value = '';
    paint();
  });
  armed(go, W.clearRun, W.clearSure, () => {
    note.textContent = '';
    void act('data-clear', JSON.stringify({ range, kinds: [...chosen], except: [...except] })).then((ok) => {
      if (!ok) {
        note.textContent = W.clearFail;
        return;
      }
      flash(go, W.clearDone);
      window.setTimeout(sheet.close, 900);
    });
  });
  const foot = make('div', 'sheet-foot');
  foot.append(note, go);
  sheet.body.append(card(row(W.clearRange, W.clearRangeHint, times.box)), card(...rows), exceptBox);
  sheet.box.append(foot);
  refresh();
  void ask('usage').then((usage) => {
    if (!usage) return;
    amounts.get('history')!.textContent = W.usageHistory(usage.historyEntries);
    amounts.get('cookies')!.textContent = usage.cookies.toLocaleString(W.locale);
    amounts.get('storage')!.textContent = usage.storageBytes ? bytes(usage.storageBytes) : '';
    amounts.get('cache')!.textContent = usage.cacheMB === null ? '' : `${usage.cacheMB.toLocaleString(W.locale)} MB`;
  });
}

export function data(): void {
  const choose = button(W.clearOpen, openClear, 'is-main');
  choose.id = 'clear-open';
  const ranges = make('div', 'buttons');
  for (const [value, text] of [['hour', S.rangeHour], ['day', S.rangeDay], ['all', S.rangeAll]] as const) {
    const item = button(text, async () => {
      if (await act('clear-history', value)) flash(item, S.done);
    });
    item.dataset.range = value;
    ranges.append(item);
  }
  const siteData = button(S.dataSiteButton, undefined, 'is-danger');
  siteData.id = 'clear-site-data';
  armed(siteData, S.dataSiteButton, S.confirmDelete, () => {
    void act('clear-site-data').then((ok) => {
      if (ok) flash(siteData, S.done);
    });
  });
  const cache = button(S.dataCacheButton, async () => {
    if (await act('clear-cache')) flash(cache, S.done);
  });
  cache.id = 'clear-cache';
  const size = make('span', 'amount');
  onState((next) => {
    size.textContent = next.cacheMB === null ? '' : `${next.cacheMB.toLocaleString(W.locale)} MB`;
  });
  page(
    'daten',
    S.setData,
    'data',
    null,
    card(row(W.clearTitle, W.clearHint, choose)),
    group(W.quick, {}, row(S.dataHistoryTitle, S.dataHistoryHint, ranges), row(S.dataCacheTitle, S.dataCacheHint(null), size, cache), row(S.dataSiteTitle, S.dataSiteHint, siteData)),
    group(
      S.exitTitle,
      { summary: (next) => [next.clearOnExit.history ? S.exitHistoryTitle : '', next.clearOnExit.site ? W.clearCookies : '', next.clearOnExit.cache ? W.clearCache : '', next.more.exitDownloads ? W.exitDownloads : ''].filter(Boolean).join(', ') || W.exitNone },
      switchRow('exit-history', S.exitHistoryTitle, S.exitHistoryHint, 'exitHistory', (next) => next.clearOnExit.history),
      switchRow('exit-site', S.exitSiteTitle, S.exitSiteHint, 'exitSite', (next) => next.clearOnExit.site),
      switchRow('exit-cache', S.exitCacheTitle, S.exitCacheHint, 'exitCache', (next) => next.clearOnExit.cache),
      switchRow('exit-downloads', W.exitDownloads, W.exitDownloadsHint, 'more.exitDownloads', (next) => next.more.exitDownloads),
    ),
    group(W.exitKeep, { folded: true, summary: (next) => String(next.more.exitKeep.length) }, ...listEditor('exit-keep', W.hostAdd, 'more.exitKeep', (next) => next.more.exitKeep, (text) => siteOf(cleanHost(text)))),
  );
}
