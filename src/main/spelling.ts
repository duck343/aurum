import { app, type Session } from 'electron';

const MAX_LANGUAGES = 3;

function pick(available: string[], wanted: string): string | null {
  const lower = wanted.toLowerCase();
  const exact = available.find((code) => code.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  return available.find((code) => code.toLowerCase() === base) ?? available.find((code) => code.toLowerCase().startsWith(`${base}-`)) ?? null;
}

export function spellLanguages(ses: Session): string[] {
  const available = ses.availableSpellCheckerLanguages;
  const wanted = [app.getLocale(), ...app.getPreferredSystemLanguages(), 'en-US'];
  const chosen: string[] = [];
  for (const code of wanted) {
    const hit = pick(available, code);
    if (hit && !chosen.some((code) => code.split('-')[0].toLowerCase() === hit.split('-')[0].toLowerCase())) chosen.push(hit);
    if (chosen.length === MAX_LANGUAGES) break;
  }
  return chosen;
}

export function applySpelling(sessions: Session[], on: boolean, wanted: string[] = []): void {
  for (const ses of new Set(sessions)) {
    ses.setSpellCheckerEnabled(on);
    if (!on) continue;
    try {
      ses.setSpellCheckerLanguages(wanted.length && wanted.length <= 5 && wanted.every((code) => ses.availableSpellCheckerLanguages.includes(code)) ? wanted : spellLanguages(ses));
    } catch {}
  }
}
