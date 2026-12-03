import { ipcMain, safeStorage, type Session, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { PAGE_CHANNEL } from '../shared/page';
import type { AutofillAddress, AutofillCard } from '../shared/types';
import { loginOrigin } from './passwords';
import { realInputWithin } from './real-input';
import { readJson, writeJson } from './store';

const FILE = 'autofill.json';
const MAX_ENTRIES = 30;
const INPUT_WINDOW_MS = 10000;
const ADDRESS_KEYS = ['name', 'company', 'street', 'postal', 'city', 'country', 'email', 'phone'] as const;
const LIMITS: Record<(typeof ADDRESS_KEYS)[number], number> = { name: 120, company: 120, street: 200, postal: 20, city: 120, country: 80, email: 200, phone: 40 };

type AddressFields = Omit<AutofillAddress, 'id'>;

interface CardFields {
  holder: string;
  number: string;
  month: number;
  year: number;
}

interface Item {
  id: string;
  kind: 'address' | 'card';
  secret: string;
  used: number;
}

interface Data {
  version: 1;
  on: boolean;
  items: Item[];
}

export interface AutofillSuggestion {
  id: string;
  title: string;
  detail: string;
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let value = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
  }
  return sum % 10 === 0;
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function masked(last4: string): string {
  return `•••• ${last4}`;
}

function expiry(card: { month: number; year: number }): string {
  return `${String(card.month).padStart(2, '0')}/${card.year}`;
}

export class Autofill {
  private readonly data: Data;

  constructor(
    private readonly session: Session,
    private readonly cardsAllowed: () => boolean,
    private readonly hasLogin: (origin: string) => boolean = () => false,
    private readonly onManage: (contents: WebContents) => void = () => {},
  ) {
    const raw = readJson<Partial<Data>>(FILE, {});
    this.data = {
      version: 1,
      on: raw.on !== false,
      items: Array.isArray(raw.items) ? raw.items.filter((item) => item && typeof item.id === 'string' && typeof item.secret === 'string' && (item.kind === 'address' || item.kind === 'card')).slice(0, MAX_ENTRIES * 2) : [],
    };

    ipcMain.handle(PAGE_CHANNEL.autofillList, (event, kind: unknown, wanted: unknown): AutofillSuggestion[] => {
      const origin = loginOrigin(event.senderFrame);
      if (event.sender.session !== this.session || !this.usable(kind) || !origin || !realInputWithin(event.sender.id, INPUT_WINDOW_MS)) return [];
      if (kind === 'card') {
        return this.cards().map((card) => ({ id: card.id, title: masked(card.last4), detail: [card.holder, expiry(card)].filter(Boolean).join(' · ') }));
      }
      const options = wanted && typeof wanted === 'object' ? (wanted as { only?: unknown; login?: unknown }) : {};
      if (options.login === true && this.hasLogin(origin)) return [];
      if (options.only === 'email' || options.only === 'phone') {
        const key = options.only;
        const seen = new Set<string>();
        return this.addresses().flatMap((address) => {
          const value = address[key].trim();
          if (!value || seen.has(value.toLowerCase())) return [];
          seen.add(value.toLowerCase());
          return [{ id: address.id, title: value, detail: address.name || address.company || address.street }];
        });
      }
      return this.addresses().map((address) => ({ id: address.id, title: address.name || address.company || address.street, detail: [address.street, [address.postal, address.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') }));
    });

    ipcMain.on(PAGE_CHANNEL.autofillManage, (event) => {
      if (event.sender.session !== this.session || !loginOrigin(event.senderFrame) || !realInputWithin(event.sender.id, INPUT_WINDOW_MS)) return;
      this.onManage(event.sender);
    });

    ipcMain.handle(PAGE_CHANNEL.autofillGet, (event, kind: unknown, id: unknown): AddressFields | CardFields | null => {
      if (event.sender.session !== this.session || !this.usable(kind) || typeof id !== 'string' || !loginOrigin(event.senderFrame) || !realInputWithin(event.sender.id, INPUT_WINDOW_MS)) return null;
      const item = this.data.items.find((entry) => entry.id === id && entry.kind === kind);
      const fields = item ? this.reveal<AddressFields | CardFields>(item) : null;
      if (!item || !fields) return null;
      item.used = Date.now();
      this.save();
      return fields;
    });
  }

  get available(): boolean {
    return safeStorage.isEncryptionAvailable();
  }

  importAddresses(list: unknown[]): number {
    if (!this.available) return 0;
    const keyOf = (fields: AddressFields) => [fields.name, fields.street, fields.postal, fields.email].map((part) => part.trim().toLowerCase()).join('|');
    const known = new Set(this.addresses().map(keyOf));
    let added = 0;
    for (const entry of list.slice(0, MAX_ENTRIES)) {
      if (!entry || typeof entry !== 'object') continue;
      const raw = entry as Record<string, unknown>;
      const fields = Object.fromEntries(ADDRESS_KEYS.map((key) => [key, text(raw[key], LIMITS[key])])) as AddressFields;
      if ((!fields.name && !fields.street && !fields.email) || known.has(keyOf(fields))) continue;
      if (!this.store('address', '', fields)) break;
      known.add(keyOf(fields));
      added++;
    }
    return added;
  }

  get enabled(): boolean {
    return this.data.on;
  }

  setEnabled(on: boolean): void {
    this.data.on = on;
    this.save();
  }

  addresses(): AutofillAddress[] {
    return this.sorted('address').flatMap((item) => {
      const fields = this.reveal<AddressFields>(item);
      return fields ? [{ id: item.id, ...fields }] : [];
    });
  }

  cards(): AutofillCard[] {
    return this.sorted('card').flatMap((item) => {
      const fields = this.reveal<CardFields>(item);
      return fields ? [{ id: item.id, holder: fields.holder, last4: fields.number.slice(-4), month: fields.month, year: fields.year }] : [];
    });
  }

  saveAddress(input: unknown): boolean {
    if (!this.available || !input || typeof input !== 'object') return false;
    const raw = input as Record<string, unknown>;
    const fields = Object.fromEntries(ADDRESS_KEYS.map((key) => [key, text(raw[key], LIMITS[key])])) as AddressFields;
    if (!fields.name && !fields.street && !fields.email) return false;
    return this.store('address', typeof raw.id === 'string' ? raw.id : '', fields);
  }

  saveCard(input: unknown): boolean {
    if (!this.available || !input || typeof input !== 'object') return false;
    const raw = input as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const existing = id ? this.data.items.find((entry) => entry.id === id && entry.kind === 'card') : undefined;
    const previous = existing ? this.reveal<CardFields>(existing) : null;
    const typed = text(raw.number, 40).replace(/[\s-]/g, '');
    const number = typed || previous?.number || '';
    const month = Number(raw.month);
    let year = Number(raw.year);
    if (Number.isInteger(year) && year >= 0 && year < 100) year += 2000;
    if (!/^\d{12,19}$/.test(number) || !luhn(number)) return false;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) return false;
    return this.store('card', id, { holder: text(raw.holder, 120), number, month, year });
  }

  remove(id: string): boolean {
    const index = this.data.items.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    this.data.items.splice(index, 1);
    this.save();
    return true;
  }

  private usable(kind: unknown): kind is 'address' | 'card' {
    if (!this.available || !this.data.on) return false;
    if (kind === 'card') return this.cardsAllowed();
    return kind === 'address';
  }

  private sorted(kind: Item['kind']): Item[] {
    return this.data.items.filter((item) => item.kind === kind).sort((a, b) => b.used - a.used);
  }

  private store(kind: Item['kind'], id: string, fields: AddressFields | CardFields): boolean {
    const secret = safeStorage.encryptString(JSON.stringify(fields)).toString('base64');
    const existing = id ? this.data.items.find((entry) => entry.id === id && entry.kind === kind) : undefined;
    if (existing) {
      existing.secret = secret;
    } else {
      if (id || this.data.items.filter((entry) => entry.kind === kind).length >= MAX_ENTRIES) return false;
      this.data.items.push({ id: randomUUID(), kind, secret, used: Date.now() });
    }
    this.save();
    return true;
  }

  private reveal<T>(item: Item): T | null {
    try {
      return JSON.parse(safeStorage.decryptString(Buffer.from(item.secret, 'base64'))) as T;
    } catch {
      return null;
    }
  }

  private save(): void {
    writeJson(FILE, this.data);
  }
}
