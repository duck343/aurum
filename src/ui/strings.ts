import { comboLabel, labelCombo } from '../shared/keys';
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
  [/Einfg/g, 'Ins'],
  [/Pos1/g, 'Home'],
  [/Ende/g, 'End'],
  [/Bild auf/g, 'Page Up'],
  [/Bild ab/g, 'Page Down'],
  [/Pfeil oben/g, 'Up arrow'],
  [/Pfeil unten/g, 'Down arrow'],
  [/Leertaste/g, 'Space'],
  [/Punkt/g, 'Period'],
  [/Rück/g, 'Backspace'],
];

let keyOverrides: Record<string, string> = {};

export function setKeyOverrides(map: Record<string, string>): boolean {
  if (JSON.stringify(map) === JSON.stringify(keyOverrides)) return false;
  keyOverrides = map;
  return true;
}

export function keyName(label: string): string {
  const moved = keyOverrides[labelCombo(label)];
  const text = moved ? comboLabel(moved) : label;
  if (LANG === 'de') return text;
  return KEY_NAMES.reduce((out, [pattern, name]) => out.replace(pattern, name), text);
}
