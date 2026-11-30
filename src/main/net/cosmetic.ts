import { ipcMain, type Session, type WebFrameMain } from 'electron';
import { PAGE_CHANNEL, type PagePayload } from '../../shared/page';
import type { Dispatcher } from './dispatcher';
import type { ShieldService } from './engine';
import { CHROME_SCRIPT, COOKIE_SCRIPT, GPC_SCRIPT, MEDIA_SCRIPT, permissionScript } from './policy';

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
  private generation = 0;
  undecided: ((url: string) => string[]) | null = null;
  mediaAllowed: ((url: string) => boolean) | null = null;

  constructor(
    private readonly session: Session,
    private readonly shield: ShieldService,
    private readonly dispatcher: Dispatcher,
  ) {
    ipcMain.on(PAGE_CHANNEL.cosmetic, (event) => {
      let payload: PagePayload | null = null;
      const started = process.hrtime.bigint();
      try {
        if (event.sender.session === this.session && event.senderFrame) payload = this.answer(event.senderFrame);
      } catch {}
      event.returnValue = payload;
      const micros = Number(process.hrtime.bigint() - started) / 1000;
      this.stats.answerUsTotal += micros;
      if (micros > this.stats.answerUsMax) this.stats.answerUsMax = micros;
    });
    ipcMain.on(PAGE_CHANNEL.gesture, (event) => {
      if (event.sender.session === this.session) this.dispatcher.noteGesture(event.sender.id);
    });
    ipcMain.handle(PAGE_CHANNEL.classes, (event, classes, ids): string => {
      try {
        if (event.sender.session !== this.session || !event.senderFrame) return '';
        const url = this.documentUrl(event.senderFrame);
        const entry = url ? this.cache.get(url) : undefined;
        this.stats.classQueries++;
        return rules(this.shield.hiddenClassId(names(classes), names(ids), entry?.exceptions ?? []));
      } catch {
        return '';
      }
    });
  }

  prepare(url: string): void {
    if (this.generation !== this.shield.generation) {
      this.generation = this.shield.generation;
      this.cache.clear();
    }
    if (this.cache.has(url)) return;
    this.stats.computed++;
    const found = this.shield.cosmetic(url);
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
    this.cache.set(url, entry);
  }

  private documentUrl(frame: WebFrameMain): string | null {
    let current: WebFrameMain | null = frame;
    for (let depth = 0; current && depth < 8; depth++) {
      if (/^https?:/i.test(current.url)) return current.url;
      current = current.parent;
    }
    return null;
  }

  private answer(frame: WebFrameMain): PagePayload | null {
    const url = this.documentUrl(frame);
    if (!url) return null;
    const rawTop = frame.top?.url ?? url;
    const top = /^https?:/i.test(rawTop) ? rawTop : url;
    const chrome = CHROME_SCRIPT + permissionScript(this.undecided?.(url) ?? []) + (this.mediaAllowed?.(url) ? '' : MEDIA_SCRIPT);
    if (this.dispatcher.isOff(top)) return { script: chrome + GPC_SCRIPT, css: '', generic: false, procedural: [] };
    this.stats.answered++;
    if (this.cache.has(url) && this.generation === this.shield.generation) this.stats.cached++;
    else this.prepare(url);
    const found = this.cache.get(url)?.payload ?? null;
    const prefix = chrome + (frame !== frame.top && this.dispatcher.thirdParty(url, top) ? GPC_SCRIPT + COOKIE_SCRIPT : GPC_SCRIPT);
    return { script: prefix + (found?.script ?? ''), css: found?.css ?? '', generic: found?.generic ?? false, procedural: found?.procedural ?? [] };
  }
}
