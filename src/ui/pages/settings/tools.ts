import { comboLabel } from '../../../shared/keys';
import { GROUP_COLORS, SHIELD_KEYS, type ProfileInfo, type SettingsAction, type SettingsState } from '../../../shared/types';
import { ENGINES } from '../../../shared/engines';
import { themedLogo } from '../../logo-tone';
import { S, keyName } from '../../strings';
import { act, armed, button, card, current, entryBox, flash, fold, group, icon, make, nav, onState, page, row, set, siteIcon, switchRow, textBox } from './kit';
import { W } from './words';

export function profiles(): void {
  const list = card();
  const error = make('p', 'form-error');
  error.setAttribute('role', 'alert');
  const row = (item: ProfileInfo): HTMLElement => {
    const box = make('div', 'row is-tight profile');
    box.dataset.id = item.id;
    const dot = make('button', 'profile-color');
    dot.type = 'button';
    dot.dataset.color = item.color;
    dot.title = S.profileColor;
    dot.setAttribute('aria-label', S.profileColor);
    dot.addEventListener('click', () => {
      const color = GROUP_COLORS[(GROUP_COLORS.indexOf(item.color) + 1) % GROUP_COLORS.length];
      void act('profile-color', JSON.stringify({ id: item.id, color }));
    });
    const name = make('input', 'text-input profile-name');
    name.type = 'text';
    name.value = item.name;
    name.placeholder = item.main ? S.profileMain : S.profileName;
    name.maxLength = 32;
    name.spellcheck = false;
    name.autocomplete = 'off';
    name.setAttribute('aria-label', S.profileName);
    name.addEventListener('change', async () => {
      if (name.value.trim() === item.name) return;
      const ok = await act('profile-rename', JSON.stringify({ id: item.id, name: name.value }));
      error.textContent = ok ? '' : S.profileInvalid;
      if (!ok) name.value = item.name;
    });
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') name.blur();
      else if (event.key === 'Escape') {
        name.value = item.name;
        name.blur();
      }
    });
    box.append(dot, name);
    if (item.current) {
      box.append(make('span', 'profile-here', S.profileCurrent));
      return box;
    }
    const open = make('button', 'button', S.profileOpenButton);
    open.type = 'button';
    open.dataset.action = 'open';
    open.addEventListener('click', () => void act('profile-launch', JSON.stringify({ id: item.id })));
    box.append(open);
    if (item.main) return box;
    const remove = make('button', 'button is-danger', S.profileRemove);
    remove.type = 'button';
    remove.dataset.action = 'remove';
    armed(remove, S.profileRemove, S.confirmDelete, () => {
      void act('profile-remove', JSON.stringify({ id: item.id })).then((ok) => {
        error.textContent = ok ? '' : S.profileBusy;
      });
    });
    box.append(remove);
    return box;
  };
  const form = make('form', 'row profile-new');
  form.noValidate = true;
  const input = make('input', 'text-input');
  input.type = 'text';
  input.id = 'profile-new';
  input.placeholder = S.profileNew;
  input.maxLength = 32;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', S.profileNew);
  const add = make('button', 'button', S.profileAdd);
  add.type = 'submit';
  add.id = 'profile-add';
  form.append(input, add);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ok = await act('profile-add', JSON.stringify({ name: input.value }));
    error.textContent = ok ? '' : S.profileInvalid;
    if (ok) input.value = '';
  });
  const { link, box } = page('profile', S.profiles, 'user', S.profileNote, list, card(form), error, make('p', 'section-note', S.profileHint));
  let key = '';
  onState((next) => {
    const hidden = next.profiles.length === 0;
    link.hidden = hidden;
    if (hidden) box.hidden = true;
    const option = nav.querySelector<HTMLOptionElement>('option[value="profile"]');
    if (option) option.hidden = hidden;
    const now = JSON.stringify(next.profiles);
    if (now === key) return;
    key = now;
    list.replaceChildren(...next.profiles.map(row));
  });
}

export function search(): void {
  const list = make('div', 'list');
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', S.engineTitle);
  const engineRow = (engine: { id: string; name: string; keyword: string }, removable: boolean): HTMLElement => {
    const row = make('button', 'row is-tight engine');
    row.type = 'button';
    row.dataset.id = engine.id;
    row.setAttribute('role', 'radio');
    row.setAttribute('aria-checked', String(current()?.engine === engine.id));
    row.append(make('span', 'mark'), textBox(engine.name), make('span', 'keyword', `@${engine.keyword}`));
    row.addEventListener('click', () => set('engine', engine.id));
    if (!removable) return row;
    const wrap = make('div', 'row is-tight engine-own');
    const remove = make('button', 'icon-button');
    remove.type = 'button';
    remove.title = S.engineRemove;
    remove.setAttribute('aria-label', S.engineRemove);
    remove.dataset.action = 'remove';
    remove.append(icon('trash'));
    remove.addEventListener('click', () => void act('engine-remove', engine.id));
    wrap.append(row, remove);
    return wrap;
  };
  let engineKey = '';
  onState((next) => {
    const key = JSON.stringify(next.customEngines);
    if (key !== engineKey) {
      engineKey = key;
      list.replaceChildren(...ENGINES.map((engine) => engineRow(engine, false)), ...next.customEngines.map((engine) => engineRow(engine, true)));
    }
    for (const row of list.querySelectorAll<HTMLElement>('.engine')) row.setAttribute('aria-checked', String(next.engine === row.dataset.id));
  });

  const form = make('form', 'form');
  form.id = 'engine-form';
  form.hidden = true;
  form.noValidate = true;
  const inputs: Record<string, HTMLInputElement> = {};
  for (const [key, label, hint, wide] of [['name', S.engineName, '', false], ['keyword', S.engineKeyword, S.engineKeywordExample, false], ['url', S.engineUrl, S.engineUrlExample, true]] as const) {
    const field = make('label', wide ? 'form-field is-wide' : 'form-field');
    const input = make('input', 'text-input');
    input.type = 'text';
    input.name = key;
    input.placeholder = hint;
    input.autocomplete = 'off';
    input.spellcheck = false;
    field.append(make('span', '', label), input);
    inputs[key] = input;
    form.append(field);
  }
  const error = make('p', 'form-error');
  error.setAttribute('role', 'alert');
  const actions = make('div', 'form-actions');
  const cancel = make('button', 'button', S.afCancel);
  cancel.type = 'button';
  const save = make('button', 'button', S.afSave);
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(error, actions);
  const close = () => {
    form.hidden = true;
    error.textContent = '';
    for (const input of Object.values(inputs)) input.value = '';
  };
  cancel.addEventListener('click', close);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (await act('engine-add', JSON.stringify({ name: inputs.name!.value, url: inputs.url!.value, keyword: inputs.keyword!.value }))) close();
    else error.textContent = S.engineInvalid;
  });
  const add = button(S.engineAdd, () => {
    form.hidden = false;
    inputs.name!.focus();
    form.scrollIntoView({ block: 'nearest' });
  });
  add.id = 'engine-add';
  const addRow = make('div', 'row');
  addRow.append(make('div', 'row-text'), add);
  page(
    'suche',
    S.setSearch,
    'search',
    S.searchNote,
    group(S.engineTitle, {}, list, addRow, form),
    group(W.suggest, {}, switchRow('suggest-history', W.suggestHistory, '', 'more.suggestHistory', (next) => next.more.suggestHistory), switchRow('suggest-bookmarks', W.suggestBookmarks, '', 'more.suggestBookmarks', (next) => next.more.suggestBookmarks)),
    make('p', 'section-note', S.engineHint),
  );
}

export function shield(): void {
  const defaults = SHIELD_KEYS.map((key) => switchRow(`shield-default-${key}`, S.shieldsPrefs[key] ?? key, S.shieldsHints[key] ?? '', `shield.${key}`, (next) => next.shieldDefaults[key]));
  const list = make('div', 'list');
  list.id = 'shield-list';
  onState((next) => {
    if (next.shieldSites.length === 0) {
      list.replaceChildren(make('div', 'empty', S.shieldNone));
      return;
    }
    list.replaceChildren(
      ...next.shieldSites.map((entry) => {
        const line = make('div', 'row is-tight');
        const parts = [entry.off ? S.shieldSiteOff : '', entry.custom.length ? `${S.shieldSiteCustom(entry.custom.length)}: ${entry.custom.map((key) => S.shieldsPrefs[key] ?? key).join(', ')}` : ''].filter(Boolean).join(', ');
        line.append(siteIcon(entry.host), entryBox(entry.host, parts), button(S.shieldRemove, () => void act('shield-remove', entry.host)));
        return line;
      }),
    );
  });
  const resetAll = button(S.shieldResetAll, () => void act('shield-reset-all'));
  resetAll.id = 'shield-reset-all';
  page(
    'schutz',
    S.setShield,
    'shield',
    S.shieldNote,
    card(switchRow('danger', S.dangerSwitchTitle, S.dangerSwitchHint, 'danger', (next) => next.danger)),
    group(S.shieldDefaults, { summary: (next) => `${SHIELD_KEYS.filter((key) => next.shieldDefaults[key]).length} / ${SHIELD_KEYS.length}` }, ...defaults),
    group(S.shieldSites, { summary: (next) => String(next.shieldSites.length) }, ...fold(list)),
    card(row(S.shieldResetAll, S.shieldResetAllHint, resetAll)),
  );
}

export function shortcuts(): void {
  const list = card();
  list.id = 'key-list';
  let listKey = '';
  onState((next) => {
    const key = JSON.stringify([next.keys, next.keyRecording, next.keyNote]);
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(
      ...next.keys.map((entry) => {
        const row = make('div', 'row is-tight');
        row.dataset.key = entry.id;
        const note = next.keyNote && next.keyNote.id === entry.id ? (next.keyNote.kind === 'taken' ? S.keyTaken(S.keyNames[next.keyNote.other] ?? next.keyNote.other) : S.keyInvalid) : '';
        const text = textBox(S.keyNames[entry.id] ?? entry.id, note || undefined, true);
        if (note) text.lastElementChild?.classList.add('is-warning');
        const recording = next.keyRecording === entry.id;
        const button = make('button', recording ? 'button key-button is-recording' : 'button key-button', recording ? S.keyPress : keyName(comboLabel(entry.combo)));
        button.type = 'button';
        button.dataset.action = 'record';
        button.addEventListener('click', () => void act(recording ? 'key-cancel' : 'key-record', entry.id));
        row.append(text);
        if (entry.custom) {
          const reset = make('button', 'icon-button');
          reset.type = 'button';
          reset.title = S.keyReset;
          reset.setAttribute('aria-label', S.keyReset);
          reset.dataset.action = 'reset';
          reset.append(icon('undo'));
          reset.addEventListener('click', () => void act('key-reset', entry.id));
          row.append(reset);
        }
        row.append(button);
        return row;
      }),
    );
  });
  const resetAll = button(S.keyResetAll, () => void act('key-reset-all'));
  resetAll.id = 'key-reset-all';
  page('tasten', S.setKeys, 'keyboard', S.keysNote, list, card(row(S.keyResetAll, S.keyResetAllHint, resetAll)), make('p', 'section-note', S.keysHint));
}

export function extensions(): void {
  const list = make('div', 'list');
  list.id = 'extension-list';
  const store = button(S.extStoreOpen, () => void act('extension-store'));
  store.id = 'extension-store';
  const unpacked = button(S.extUnpackedButton, () => void act('extension-unpacked'));
  unpacked.id = 'extension-unpacked';
  const sources = card(row(S.extStoreTitle, S.extStoreHint, store), row(S.extUnpackedTitle, S.extUnpackedHint, unpacked));
  const off = make('div', 'empty', S.extPrivate);
  const installed = group(S.extInstalled, { summary: (next) => String(next.extensions?.length ?? 0) }, ...fold(list));
  let key = '';
  onState((next) => {
    installed.hidden = next.extensions === null;
    sources.hidden = next.extensions === null;
    off.hidden = next.extensions !== null;
    const items = next.extensions ?? [];
    const nextKey = JSON.stringify(items);
    if (nextKey === key) return;
    key = nextKey;
    if (items.length === 0) {
      list.replaceChildren(make('div', 'empty', S.extNone));
      return;
    }
    list.replaceChildren(
      ...items.map((item) => {
        const row = make('div', 'row ext-row');
        row.dataset.ext = item.id;
        const badge = make('span', 'badge ext-badge');
        if (item.icon) {
          const image = document.createElement('img');
          image.alt = '';
          image.src = item.icon;
          badge.append(image);
        } else {
          badge.append(icon('puzzle'));
        }
        const hint = [S.extVersion(item.version), item.unpacked ? S.extUnpacked : ''].filter(Boolean).join(', ');
        const text = textBox(item.name, item.description ? `${hint}. ${item.description}` : hint);
        const actions = make('div', 'ext-actions');
        if (item.action) {
          const pin = make('button', 'switch');
          pin.type = 'button';
          pin.setAttribute('role', 'switch');
          pin.setAttribute('aria-checked', String(item.pinned));
          pin.setAttribute('aria-label', `${S.extInBar}: ${item.name}`);
          pin.title = S.extInBar;
          pin.addEventListener('click', () => void act(item.pinned ? 'extension-unpin' : 'extension-pin', item.id));
          actions.append(pin);
        }
        if (item.options) {
          const options = make('button', 'button', S.extOptions);
          options.type = 'button';
          options.addEventListener('click', () => void act('extension-options', item.id));
          actions.append(options);
        }
        const remove = make('button', 'button is-danger', S.extRemove);
        remove.type = 'button';
        remove.setAttribute('aria-label', `${S.extRemove}: ${item.name}`);
        remove.addEventListener('click', () => void act('extension-remove', item.id));
        actions.append(remove);
        row.append(badge, text, actions);
        return row;
      }),
    );
  });
  page('erweiterungen', S.setExtensions, 'puzzle', null, off, installed, sources, make('p', 'section-note', S.extNote));
}

export function tools(): void {
  const access = switchRow('mcp', S.mcpRowTitle, S.mcpHint, 'mcp', (next) => next.mcp !== 'off');
  const status = make('span', 'status');
  status.id = 'mcp-status';
  access.insertBefore(status, access.lastElementChild);
  onState((next) => {
    status.textContent = next.mcp === 'connected' ? S.mcpConnected : next.mcp === 'waiting' ? S.mcpWaiting : S.mcpOff;
    status.classList.toggle('is-live', next.mcp === 'connected');
  });
  const box = make('div', 'prompt-box');
  const preview = make('pre', 'prompt-preview');
  preview.id = 'mcp-prompt';
  preview.tabIndex = 0;
  preview.setAttribute('aria-label', S.mcpPromptTitle);
  const copy = make('button', 'prompt-copy');
  copy.type = 'button';
  copy.id = 'mcp-prompt-copy';
  copy.title = S.mcpPromptCopy;
  copy.setAttribute('aria-label', S.mcpPromptCopy);
  const copyIcon = icon('copy');
  const doneIcon = icon('check');
  doneIcon.classList.add('prompt-copy-done');
  const copyNote = make('span', 'prompt-copy-note', S.mcpPromptCopied);
  copy.append(copyNote, copyIcon, doneIcon);
  let copyTimer = 0;
  copy.addEventListener('click', async () => {
    if (!(await act('copy-text', preview.textContent ?? ''))) return;
    copy.classList.add('is-done');
    copy.setAttribute('aria-label', S.mcpPromptCopied);
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copy.classList.remove('is-done');
      copy.setAttribute('aria-label', S.mcpPromptCopy);
    }, 1600);
  });
  box.append(preview, copy);
  onState((next) => {
    const prompt = S.mcpPrompt(next.mcpServer);
    if (preview.textContent !== prompt) preview.textContent = prompt;
  });
  page('werkzeuge', S.setTools, 'plug', null, card(access), group(S.mcpPromptTitle, {}, make('p', 'section-note', S.mcpPromptHint), box));
}

export function about(): void {
  const box = make('div', 'about');
  const logo = document.createElement('img');
  logo.className = 'about-logo';
  logo.alt = '';
  onState((next) => {
    void themedLogo('assets/logo.png', next.look).then((url) => {
      if (logo.getAttribute('src') !== url) logo.src = url;
    });
  });
  const text = make('div', 'row-text');
  const version = make('div', 'row-hint');
  text.append(make('div', 'about-name', 'Aurum'), make('div', 'row-hint', S.aboutText), version);
  box.append(logo, text);

  const updateRow = make('div', 'row');
  const updateText = textBox(S.updateTitle, ' ');
  const updateHint = updateText.lastElementChild as HTMLElement;
  updateHint.id = 'update-status';
  const updateButton = make('button', 'button', S.updateCheck);
  updateButton.type = 'button';
  updateButton.id = 'update-button';
  let updateAction: SettingsAction = 'update-check';
  updateButton.addEventListener('click', () => void act(updateAction, ''));
  updateRow.append(updateText, updateButton);
  const autoRow = switchRow('updates', S.updateAutoTitle, S.updateAutoHint, 'updates', (next) => next.update.auto);
  onState((next) => {
    const update = next.update;
    const texts: Record<typeof update.phase, string> = {
      off: update.store ? S.updateStore : S.updateOff,
      idle: S.updateIdle,
      checking: S.updateChecking,
      current: S.updateCurrent,
      available: S.updateAvailable(update.version ?? ''),
      downloading: S.updateDownloading(Math.round(update.progress * 100)),
      installing: S.updateInstalling,
      failed: S.updateFailed,
    };
    updateHint.textContent = texts[update.phase];
    updateButton.hidden = update.phase === 'off';
    autoRow.hidden = update.phase === 'off';
    updateAction = update.phase === 'available' ? 'update-install' : 'update-check';
    updateButton.textContent = update.phase !== 'available' ? S.updateCheck : update.installable ? S.updateInstall : S.updatePage;
    updateButton.disabled = update.phase === 'checking' || update.phase === 'downloading' || update.phase === 'installing';
  });

  const folder = (title: string, action: SettingsAction, read: (next: SettingsState) => string): HTMLDivElement => {
    const row = make('div', 'row');
    const info = textBox(title, ' ');
    const hint = info.lastElementChild as HTMLElement;
    const open = make('button', 'button', S.aboutOpen);
    open.type = 'button';
    open.id = action;
    open.addEventListener('click', () => void act(action, ''));
    row.append(info, open);
    onState((next) => {
      hint.textContent = read(next);
    });
    return row;
  };

  onState((next) => {
    version.textContent = `${S.aboutVersion} ${next.version}, Chromium ${next.chromium}, Electron ${next.electron}`;
  });
  const diagnostics = button(W.diagCopy, async () => {
    if (await act('copy-diagnostics')) flash(diagnostics, S.mcpPromptCopied);
  });
  diagnostics.id = 'copy-diagnostics';
  const reset = button(W.reset, undefined, 'is-danger');
  reset.id = 'settings-reset';
  armed(reset, W.reset, W.resetSure, () => {
    void act('settings-reset').then((ok) => {
      if (ok) flash(reset, S.done);
    });
  });
  page(
    'ueber',
    S.setAbout,
    'info',
    null,
    card(box),
    group(W.version, {}, updateRow, autoRow, row(W.diagTitle, W.diagHint, diagnostics)),
    group(W.folders, {}, folder(S.aboutProfile, 'open-profile', (next) => next.profileDir), folder(S.aboutDownloads, 'open-downloads', (next) => next.downloadsDir)),
    card(row(W.resetTitle, W.resetHint, reset)),
  );
}
