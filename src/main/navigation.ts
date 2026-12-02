import { pathToFileURL } from 'node:url';
import { ENGINES, findEngine, keywordSearch, type Engine } from '../shared/engines';
import type { Security } from '../shared/types';
import { readerSource } from './reader';
import { untranslate } from './translate';

export const START_URL = 'app://aurum/pages/start.html';
export const ERROR_URL = 'app://aurum/pages/error.html';
export const SETTINGS_URL = 'app://aurum/pages/settings.html';
let engine: Engine = ENGINES[0]!;

export function setEngine(id: string): string {
  engine = findEngine(id) ?? ENGINES[0]!;
  return engine.id;
}

export function searchUrl(text: string, id?: string): string {
  const chosen = (id ? findEngine(id) : undefined) ?? engine;
  return chosen.url.replace('%s', encodeURIComponent(text));
}
const OPENABLE = new Set(['http:', 'https:', 'file:']);
const HOSTLIKE = /^(localhost|\[[0-9a-f:]+\]|(\d{1,3}\.){3}\d{1,3}|([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62})(:\d{1,5})?([/?#].*)?$/i;
const LOCAL = /^(localhost|\[[0-9a-f:]+\]|(\d{1,3}\.){3}\d{1,3})(:\d{1,5})?([/?#].*)?$/i;
const WINDOWS_PATH = /^[a-z]:[\\/]/i;

export function isOpenable(url: string): boolean {
  try {
    return OPENABLE.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

export function resolveInput(raw: string): string {
  const input = raw.trim();
  if (!input) return START_URL;
  const keyword = keywordSearch(input);
  if (keyword) return searchUrl(keyword.query, keyword.engine.id);
  if (WINDOWS_PATH.test(input)) return pathToFileURL(input).href;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input) || /^file:/i.test(input)) {
    if (isOpenable(input)) return new URL(input).href;
    return searchUrl(input);
  }
  if (!/\s/.test(input) && HOSTLIKE.test(input)) {
    const candidate = (LOCAL.test(input) ? 'http://' : 'https://') + input;
    try {
      return new URL(candidate).href;
    } catch {
      return searchUrl(input);
    }
  }
  return searchUrl(input);
}

export function describe(url: string, failedUrl: string | null): { displayUrl: string; host: string; security: Security } {
  if (url.startsWith(ERROR_URL) && failedUrl) {
    return { displayUrl: failedUrl, host: hostOf(failedUrl), security: 'error' };
  }
  const original = readerSource(url) ?? untranslate(url);
  if (original) {
    return { displayUrl: original, host: hostOf(original), security: original.startsWith('https:') ? 'secure' : 'insecure' };
  }
  if (url === 'about:blank') {
    return { displayUrl: url, host: '', security: 'internal' };
  }
  if (url.startsWith('app://') || url === '') {
    return { displayUrl: '', host: '', security: 'internal' };
  }
  if (url.startsWith('chrome-extension://')) {
    return { displayUrl: url, host: hostOf(url), security: 'extension' };
  }
  let protocol = '';
  try {
    protocol = new URL(url).protocol;
  } catch {
    return { displayUrl: url, host: '', security: 'insecure' };
  }
  const security: Security = protocol === 'https:' ? 'secure' : protocol === 'file:' ? 'file' : 'insecure';
  return { displayUrl: url, host: hostOf(url), security };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
