import { DE } from './strings.de';
import { EN } from './strings.en';

export const LANG: 'de' | 'en' = typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
export const LOCALE = LANG === 'de' ? 'de-DE' : 'en-US';
export const S: typeof DE = LANG === 'de' ? DE : EN;

const KEY_NAMES: Array<[RegExp, string]> = [
  [/Strg/g, 'Ctrl'],
  [/Umschalt/g, 'Shift'],
  [/Eingabe/g, 'Enter'],
  [/Pfeil links/g, 'Left arrow'],
  [/Pfeil rechts/g, 'Right arrow'],
  [/Komma/g, 'Comma'],
  [/Entf/g, 'Del'],
];

export function keyName(text: string): string {
  if (LANG === 'de') return text;
  return KEY_NAMES.reduce((out, [pattern, name]) => out.replace(pattern, name), text);
}
