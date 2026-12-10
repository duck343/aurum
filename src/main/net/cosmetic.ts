import { ipcMain, type Session, type WebFrameMain } from 'electron';
import { PAGE_CHANNEL, type PagePayload } from '../../shared/page';
import { layersOf, type Dispatcher } from './dispatcher';
import type { ShieldService } from './engine';
import { CHROME_SCRIPT, COOKIE_SCRIPT, FEDCM_HIDE_SCRIPT, GPC_SCRIPT, MEDIA_SCRIPT, fingerprintScript, isGoogleOwned, isIdentityProvider, isSignInPage, permissionScript } from './policy';

const MAX_ENTRIES = 300;
const MAX_NAMES = 2500;
const MAX_NAME_LENGTH = 200;

interface Entry {
  payload: PagePayload | null;
  exceptions: string[];
}

function rules(selectors: string[]): string {
  return selectors.length ? `${selectors.join('{display:none!important}\n')}{display:none!important}` : '';
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0 && item.length <= MAX_NAME_LENGTH) result.push(item);
    if (result.length >= MAX_NAMES) break;
  }
  return result;
}

export class Cosmetics {
  readonly stats = { answered: 0, cached: 0, computed: 0, classQueries: 0, answerUsTotal: 0, answerUsMax: 0 };
  private readonly cache = new Map<string, Entry>();
  private readonly sessions = new Map<Session, Dispatcher>();
  private generation = 0;
  undecided: ((url: string) => string[]) | null = null;
  mediaAllowed: ((url: string) => boolean) | null = null;

  constructor(private readonly shield: ShieldService) {
    ipcMain.on(PAGE_CHANNEL.cosmetic, (event) => {
      let payload: PagePayload | null = null;
      const started = process.hrtime.bigint();
      try {
        const dispatcher = this.sessions.get(event.sender.session);
        if (dispatcher && event.senderFrame) payload = this.answer(event.senderFrame, dispatcher);
      } catch {}
      event.returnValue = payload;
      const micros = Number(process.hrtime.bigint() - started) / 1000;
      this.stats.answerUsTotal += micros;
      if (micros > this.stats.answerUsMax) this.stats.answerUsMax = micros;
    });
    ipcMain.on(PAGE_CHANNEL.gesture, (event) => {
      this.sessions.get(event.sender.session)?.noteGesture(event.sender.id);
    });
    ipcMain.handle(PAGE_CHANNEL.classes, (event, classes, ids): string => {
      try {
        const dispatcher = this.sessions.get(event.sender.session);
        if (!dispatcher || !event.senderFrame) return '';
        const url = this.documentUrl(event.senderFrame);
        if (!url) return '';
        const layers = layersOf(dispatcher.prefsForUrl(this.topUrl(event.senderFrame, url)));
        if (layers === 0) return '';
        const entry = this.cache.get(`${layers}|${url}`);
        this.stats.classQueries++;
        return rules(this.shield.hiddenClassId(names(classes), names(ids), entry?.exceptions ?? [], layers));
      } catch {
        return '';
      }
    });
  }

  attach(session: Session, dispatcher: Dispatcher): void {
    this.sessions.set(session, dispatcher);
  }

  prepare(url: string, layers: number): void {
    if (layers === 0) return;
    if (this.generation !== this.shield.generation) {
      this.generation = this.shield.generation;
      this.cache.clear();
    }
    const key = `${layers}|${url}`;
    if (this.cache.has(key)) return;
    this.stats.computed++;
    const found = this.shield.cosmetic(url, layers);
    const entry: Entry = { payload: null, exceptions: [] };
    if (found) {
      entry.exceptions = found.exceptions;
      entry.payload = {
        script: found.injectedScript ? `(function(){const scriptletGlobals={};
${found.injectedScript}
})();` : '',
        css: rules(found.hideSelectors),
        generic: !found.generichide,
        procedural: found.proceduralActions,
      };
    }
    if (this.cache.size >= MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, entry);
  }

  private documentUrl(frame: WebFrameMain): string | null {
    let current: WebFrameMain | null = frame;
    for (let depth = 0; current && depth < 8; depth++) {
      if (/^https?:/i.test(current.url)) return current.url;
      current = current.parent;
    }
    return null;
  }

  private topUrl(frame: WebFrameMain, url: string): string {
    const raw = frame.top?.url ?? url;
    return /^https?:/i.test(raw) ? raw : url;
  }

  private answer(frame: WebFrameMain, dispatcher: Dispatcher): PagePayload | null {
    const url = this.documentUrl(frame);
    if (!url) return null;
    const top = this.topUrl(frame, url);
    const prefs = dispatcher.prefsForUrl(top);
    if (isSignInPage(top)) return { script: CHROME_SCRIPT + permissionScript(this.undecided?.(url) ?? []), css: '', generic: false, procedural: [] };
    const chrome = CHROME_SCRIPT + (isGoogleOwned(top) ? '' : FEDCM_HIDE_SCRIPT) + permissionScript(this.undecided?.(url) ?? []) + (this.mediaAllowed?.(url) ? '' : MEDIA_SCRIPT);
    if (!prefs.on) return { script: chrome + GPC_SCRIPT, css: '', generic: false, procedural: [] };
    const guard = (prefs.fingerprint ? fingerprintScript(dispatcher.siteOf(top)) : '') + GPC_SCRIPT + (prefs.cookies && frame !== frame.top && dispatcher.thirdParty(url, top) && !isIdentityProvider(url) ? COOKIE_SCRIPT : '');
    const layers = layersOf(prefs);
    if (layers === 0) return { script: chrome + guard, css: '', generic: false, procedural: [] };
    this.stats.answered++;
    const key = `${layers}|${url}`;
    if (this.cache.has(key) && this.generation === this.shield.generation) this.stats.cached++;
    else this.prepare(url, layers);
    const found = this.cache.get(key)?.payload ?? null;
    return { script: chrome + guard + (found?.script ?? ''), css: found?.css ?? '', generic: found?.generic ?? false, procedural: found?.procedural ?? [] };
  }
}
