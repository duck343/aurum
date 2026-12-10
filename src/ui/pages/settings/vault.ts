import type { SettingsAction } from '../../../shared/types';
import { S } from '../../strings';
import { act, armed, button, card, entryBox, flash, fold, group, icon, make, onState, page, row, site, siteIcon, switchRow, textBox } from './kit';
import { ioNote } from './transfer';
import { W } from './words';

export function passwords(): void {
  const options = card(
    switchRow('password-offer', S.pwOfferTitle, S.pwOfferHint, 'passwordOffer', (next) => next.passwordOffer),
    switchRow('password-fill', S.pwFillTitle, S.pwFillHint, 'passwordFill', (next) => next.passwordFill),
  );
  const generateRow = make('div', 'row');
  const generate = make('button', 'button', S.passwordGenerateShort);
  generate.type = 'button';
  generate.id = 'password-generate';
  generate.addEventListener('click', async () => {
    if (await act('password-generate')) flash(generate, S.passwordCopiedShort);
  });
  generateRow.append(textBox(S.passwordGenerateTitle, S.passwordGenerateHint), generate);
  options.append(generateRow);

  const saved = make('div', 'list');
  saved.id = 'password-list';
  const never = make('div', 'list');
  never.id = 'never-list';
  const neverBox = group(S.pwNeverTitle, { folded: true, summary: (next) => String(next.never.length) }, ...fold(never));
  onState((next) => {
    if (!next.passwordsAvailable) {
      saved.replaceChildren(make('div', 'empty', S.pwUnavailable));
    } else if (next.passwords.length === 0) {
      saved.replaceChildren(make('div', 'empty', S.pwNone));
    } else {
      saved.replaceChildren(
        ...next.passwords.map((entry) => {
          const row = make('div', 'row is-tight');
          const name = site(entry.origin);
          const text = entryBox(name, entry.username || S.passwordNoUser);
          const hint = text.lastElementChild as HTMLElement;
          const copy = make('button', 'icon-button');
          copy.type = 'button';
          copy.title = S.passwordCopy;
          copy.setAttribute('aria-label', S.passwordCopy);
          copy.append(icon('copy'));
          copy.addEventListener('click', async () => {
            if (await act('password-copy', entry.id)) hint.textContent = S.passwordCopied;
          });
          const remove = make('button', 'icon-button');
          remove.type = 'button';
          remove.title = S.passwordDelete;
          remove.setAttribute('aria-label', S.passwordDelete);
          remove.append(icon('trash'));
          remove.addEventListener('click', () => void act('password-delete', entry.id));
          row.append(siteIcon(entry.origin), text, copy, remove);
          return row;
        }),
      );
    }
    neverBox.hidden = next.never.length === 0;
    never.replaceChildren(
      ...next.never.map((origin) => {
        const row = make('div', 'row is-tight');
        const button = make('button', 'button', S.pwNeverRemove);
        button.type = 'button';
        button.addEventListener('click', () => void act('never-remove', origin));
        row.append(siteIcon(origin), entryBox(site(origin)), button);
        return row;
      }),
    );
  });
  const pwImport = button(S.pwImportButton, () => void act('passwords-import'));
  pwImport.id = 'passwords-import';
  const pwExport = button(S.pwExportButton);
  pwExport.id = 'passwords-export';
  armed(pwExport, S.pwExportButton, S.pwExportConfirm, () => void act('passwords-export'));
  page(
    'passwoerter',
    S.passwords,
    'key',
    null,
    options,
    group(S.pwSavedTitle, { summary: (next) => String(next.passwords.length) }, ...fold(saved, S.pwSearch)),
    neverBox,
    group(W.pages.transfer, { folded: true }, row(S.pwImportTitle, S.pwImportHint, pwImport), row(S.pwExportTitle, S.pwExportHint, pwExport)),
    ioNote('passwords'),
    make('p', 'section-note', S.passwordLocked),
  );
}

export function autofill(): void {
  interface FieldSpec {
    key: string;
    label: string;
    wide?: boolean;
    numeric?: boolean;
  }
  const options = card(switchRow('autofill', S.afOnTitle, S.afOnHint, 'autofill', (next) => next.autofill));

  const editor = (id: string, specs: FieldSpec[], action: SettingsAction, invalid: string) => {
    const form = make('form', 'form');
    form.id = id;
    form.hidden = true;
    form.noValidate = true;
    const inputs = new Map<string, HTMLInputElement>();
    for (const spec of specs) {
      const field = make('label', spec.wide ? 'form-field is-wide' : 'form-field');
      const input = make('input', 'text-input');
      input.type = 'text';
      input.name = spec.key;
      input.autocomplete = 'off';
      input.spellcheck = false;
      if (spec.numeric) input.inputMode = 'numeric';
      field.append(make('span', '', spec.label), input);
      inputs.set(spec.key, input);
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
    let current = '';
    const close = () => {
      form.hidden = true;
      error.textContent = '';
    };
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const payload: Record<string, string> = { id: current };
      for (const [key, input] of inputs) payload[key] = input.value;
      if (await act(action, JSON.stringify(payload))) close();
      else error.textContent = invalid;
    });
    const open = (entryId: string, values: Record<string, string>, hints: Record<string, string> = {}) => {
      current = entryId;
      error.textContent = '';
      for (const [key, input] of inputs) {
        input.value = values[key] ?? '';
        input.placeholder = hints[key] ?? '';
      }
      form.hidden = false;
      inputs.values().next().value?.focus();
      form.scrollIntoView({ block: 'nearest' });
    };
    return { form, open };
  };
  const tools = (edit: () => void, remove: () => void): HTMLButtonElement[] => {
    const editButton = make('button', 'icon-button');
    editButton.type = 'button';
    editButton.title = S.afEdit;
    editButton.setAttribute('aria-label', S.afEdit);
    editButton.dataset.action = 'edit';
    editButton.append(icon('edit'));
    editButton.addEventListener('click', edit);
    const removeButton = make('button', 'icon-button');
    removeButton.type = 'button';
    removeButton.title = S.afDelete;
    removeButton.setAttribute('aria-label', S.afDelete);
    removeButton.dataset.action = 'remove';
    removeButton.append(icon('trash'));
    removeButton.addEventListener('click', remove);
    return [editButton, removeButton];
  };
  const adder = (id: string, text: string, run: () => void): HTMLDivElement => {
    const row = make('div', 'row is-fixed');
    const button = make('button', 'button', text);
    button.type = 'button';
    button.id = id;
    button.addEventListener('click', run);
    row.append(make('div', 'row-text'), button);
    return row;
  };

  const addressEditor = editor(
    'address-form',
    [
      { key: 'name', label: S.afName, wide: true },
      { key: 'company', label: S.afCompany, wide: true },
      { key: 'street', label: S.afStreet, wide: true },
      { key: 'postal', label: S.afPostal },
      { key: 'city', label: S.afCity },
      { key: 'country', label: S.afCountry },
      { key: 'phone', label: S.afPhone },
      { key: 'email', label: S.afEmail, wide: true },
    ],
    'address-save',
    S.afInvalidAddress,
  );
  const cardEditor = editor(
    'card-form',
    [
      { key: 'holder', label: S.afHolder, wide: true },
      { key: 'number', label: S.afNumber, wide: true, numeric: true },
      { key: 'month', label: S.afMonth, numeric: true },
      { key: 'year', label: S.afYear, numeric: true },
    ],
    'card-save',
    S.afInvalidCard,
  );
  const addressList = make('div', 'list');
  addressList.id = 'address-list';
  const cardList = make('div', 'list');
  cardList.id = 'card-list';
  let addressKey = '';
  let cardKey = '';
  onState((next) => {
    const nextAddresses = JSON.stringify([next.passwordsAvailable, next.addresses]);
    if (nextAddresses !== addressKey) {
      addressKey = nextAddresses;
      const rows = next.addresses.map((entry) => {
        const row = make('div', 'row is-tight');
        const title = entry.name || entry.company || entry.street;
        const detail = [entry.street, [entry.postal, entry.city].filter(Boolean).join(' '), entry.country].filter(Boolean).join(', ');
        const { id, ...values } = entry;
        const badge = make('span', 'badge');
        badge.append(icon('user'));
        row.append(badge, entryBox(title, detail || entry.email || ''), ...tools(() => addressEditor.open(id, values), () => void act('address-remove', id)));
        return row;
      });
      addressList.replaceChildren(...(next.passwordsAvailable ? (rows.length ? rows : [make('div', 'empty', S.afNoAddresses)]) : [make('div', 'empty', S.afUnavailable)]), adder('address-add', S.afAddAddress, () => addressEditor.open('', {})));
    }
    const nextCards = JSON.stringify([next.passwordsAvailable, next.cards]);
    if (nextCards !== cardKey) {
      cardKey = nextCards;
      const rows = next.cards.map((entry) => {
        const row = make('div', 'row is-tight');
        const expires = `${String(entry.month).padStart(2, '0')}/${entry.year}`;
        const badge = make('span', 'badge');
        badge.append(icon('card'));
        row.append(badge, entryBox(S.afCardEnds(entry.last4), [entry.holder, expires].filter(Boolean).join(', ')), ...tools(() => cardEditor.open(entry.id, { holder: entry.holder, month: String(entry.month).padStart(2, '0'), year: String(entry.year) }, { number: S.afNumberKeep(entry.last4) }), () => void act('card-remove', entry.id)));
        return row;
      });
      cardList.replaceChildren(...(next.passwordsAvailable ? (rows.length ? rows : [make('div', 'empty', S.afNoCards)]) : [make('div', 'empty', S.afUnavailable)]), adder('card-add', S.afAddCard, () => cardEditor.open('', {})));
    }
  });
  page(
    'autofill',
    S.setAutofill,
    'card',
    null,
    options,
    group(S.afAddresses, { summary: (next) => String(next.addresses.length) }, ...fold(addressList), addressEditor.form),
    group(S.afCards, { summary: (next) => String(next.cards.length) }, ...fold(cardList), cardEditor.form),
    make('p', 'section-note', `${S.afNote} ${S.afCardLimit}`),
  );
}
