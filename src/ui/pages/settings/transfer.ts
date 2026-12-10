import type { ImportKind } from '../../../shared/types';
import { S } from '../../strings';
import { act, button, entryBox, fold, group, make, onState, page, row, toggle } from './kit';
import { W } from './words';

export function ioNote(scope: 'bookmarks' | 'passwords' | 'import'): HTMLParagraphElement {
  const note = make('p', 'section-note io-note');
  note.id = `io-note-${scope}`;
  note.setAttribute('role', 'status');
  note.hidden = true;
  onState((next) => {
    const text = next.ioNote?.scope === scope ? next.ioNote.text : '';
    note.textContent = text;
    note.hidden = !text;
  });
  return note;
}

export function transfer(): void {
  const chosen: Record<ImportKind, boolean> = { bookmarks: true, history: true, passwords: true, addresses: true };
  const labels: Record<ImportKind, string> = { bookmarks: S.importBookmarks, history: S.importHistory, passwords: S.importPasswords, addresses: S.importAddresses };
  const pick = (kind: ImportKind, hint: string): HTMLDivElement => {
    const control = toggle(labels[kind], (on) => {
      chosen[kind] = on;
      control.setAttribute('aria-checked', String(on));
    });
    control.id = `import-kind-${kind}`;
    control.setAttribute('aria-checked', 'true');
    return row(labels[kind], hint, control);
  };
  const list = make('div', 'list');
  list.id = 'import-sources';
  let known = '';
  onState((next) => {
    const key = next.importSources.map((source) => `${source.id}:${source.name}:${source.has.bookmarks}${source.has.history}${source.has.passwords}${source.has.addresses}`).join('|');
    if (key === known) return;
    known = key;
    if (next.importSources.length === 0) {
      list.replaceChildren(row(S.importNone, S.importNoneHint));
      return;
    }
    list.replaceChildren(
      ...next.importSources.map((source) => {
        const line = make('div', 'row is-tight');
        const kinds = (Object.keys(labels) as ImportKind[]).filter((kind) => source.has[kind]);
        const run = button(S.importButton, () => void act('browser-import', JSON.stringify({ source: source.id, kinds: kinds.filter((kind) => chosen[kind]) })));
        run.id = `import-${source.id}`;
        line.append(entryBox(source.name, S.importHas(kinds.map((kind) => labels[kind]))), run);
        return line;
      }),
    );
  });
  const fromFile = button(S.bmImportFile, () => void act('bookmarks-import', 'html'));
  fromFile.id = 'bookmarks-import-html';
  const toFile = button(S.bmExportButton, () => void act('bookmarks-export'));
  toFile.id = 'bookmarks-export';
  page(
    'import',
    W.pages.transfer,
    'inbox',
    null,
    group(S.importFrom, { summary: (next) => String(next.importSources.length) }, ...fold(list)),
    group(S.importWhat, {}, pick('bookmarks', S.importBookmarksHint), pick('history', S.importHistoryHint), pick('passwords', S.importPasswordsHint), pick('addresses', S.importAddressesHint)),
    ioNote('import'),
    group(W.bookmarks, { id: 'lesezeichen' }, row(S.bmImportTitle, S.bmImportHint, fromFile), row(S.bmExportTitle, S.bmExportHint, toFile)),
    ioNote('bookmarks'),
    make('p', 'section-note', S.importNote),
  );
}
