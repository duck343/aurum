import type { NativeImage, WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { AgentPages, FetchOptions } from './agent-pages';
import type { ControlHandler } from './control';
import { ERROR_URL, START_URL, resolveInput } from './navigation';

function allowed(url: string): string {
  if (/^https?:/i.test(url) || url === 'about:blank' || url === START_URL) return url;
  throw new Error('Nur http- und https-Adressen; lokale Dateien und andere Schemas sind per MCP gesperrt');
}
import type { Tab } from './tabs';

const WORLD = 1001;
const LOAD_TIMEOUT_MS = 15000;
const INTERACTIVE = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=option],[role=combobox],[role=textbox],[contenteditable=''],[contenteditable=true],[tabindex]:not([tabindex='-1'])";

const PRELUDE = `
const S = window.__aurum || (window.__aurum = { next: 1, refs: new Map(), ids: new WeakMap() });
const SEL = ${JSON.stringify(INTERACTIVE)};
const clean = (v) => String(v || '').replace(/\\s+/g, ' ').trim();
const nameOf = (e) => clean(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.innerText || e.value || e.placeholder || e.title || e.alt || '').slice(0, 80);
const visible = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none'; };
const refOf = (e) => { let id = S.ids.get(e); if (!id) { id = S.next++; S.ids.set(e, id); S.refs.set(id, new WeakRef(e)); } return id; };
`;

function collectScript(limit: number): string {
  return `(() => { ${PRELUDE}
    const out = [];
    let total = 0;
    for (const e of document.querySelectorAll(SEL)) {
      if (!visible(e)) continue;
      total++;
      if (out.length >= ${limit}) continue;
      const tag = e.tagName;
      const type = (e.getAttribute('type') || '').toLowerCase();
      const role = e.getAttribute('role') || (tag === 'A' ? 'link' : tag === 'BUTTON' || tag === 'SUMMARY' ? 'button' : tag === 'SELECT' ? 'auswahl' : tag === 'TEXTAREA' ? 'textfeld' : tag === 'INPUT' ? (['checkbox', 'radio', 'submit', 'button', 'reset'].includes(type) ? type : 'textfeld') : tag.toLowerCase());
      let line = '[' + refOf(e) + '] ' + role + ' "' + nameOf(e) + '"';
      if (role === 'textfeld' && e.value) line += ' wert="' + clean(e.value).slice(0, 40) + '"';
      if (e.checked) line += ' angehakt';
      if (e.disabled) line += ' deaktiviert';
      const r = e.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) line += ' (scrollen)';
      out.push(line);
    }
    return { title: document.title, url: location.href, elements: out, total };
  })()`;
}

function textScript(max: number): string {
  return `(() => {
    const raw = (document.body ? document.body.innerText : '') || '';
    const text = raw.replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim();
    return { title: document.title, url: location.href, text: text.slice(0, ${max}), length: text.length };
  })()`;
}

interface Target {
  ref?: number;
  selector?: string;
  match?: string;
}

function resolveScript(target: Target): string {
  return `(() => { ${PRELUDE}
    const t = ${JSON.stringify(target)};
    let e = null;
    if (t.ref) { const w = S.refs.get(t.ref); e = w ? w.deref() : null; if (e && !e.isConnected) e = null; }
    if (!e && t.selector) { try { e = document.querySelector(t.selector); } catch (x) { return { error: 'Ungueltiger Selektor' }; } }
    if (!e && t.match) {
      const needle = t.match.toLowerCase();
      const all = Array.from(document.querySelectorAll(SEL)).filter(visible);
      e = all.find((x) => nameOf(x).toLowerCase() === needle) || all.find((x) => nameOf(x).toLowerCase().includes(needle)) || null;
      if (!e) {
        let best = null;
        let bestLength = Infinity;
        for (const x of document.body.querySelectorAll('*')) {
          if (x.children.length > 3) continue;
          const raw = x.textContent;
          if (!raw || raw.length >= bestLength || raw.length > 4000) continue;
          const tx = clean(raw).toLowerCase();
          if (!tx.includes(needle) || !visible(x)) continue;
          best = x;
          bestLength = raw.length;
        }
        e = best;
      }
    }
    if (!e) return { error: 'Element nicht gefunden' };
    e.scrollIntoView({ block: 'center', inline: 'center' });
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, ref: refOf(e), tag: e.tagName.toLowerCase(), name: nameOf(e).slice(0, 60) };
  })()`;
}

function markScript(target: Target, mark: string): string {
  return `(() => {
    let e = null;
    const t = ${JSON.stringify(target)};
    if (t.selector) { try { e = document.querySelector(t.selector); } catch (x) { return { error: 'Ungueltiger Selektor' }; } }
    if (!e && t.ref && window.__aurum) { const w = window.__aurum.refs.get(t.ref); e = w ? w.deref() : null; }
    if (!e && t.match) {
      const needle = t.match.toLowerCase();
      e = Array.from(document.querySelectorAll('input[type=file]')).find((x) => ((x.labels && x.labels[0] && x.labels[0].innerText) || x.getAttribute('aria-label') || x.name || '').toLowerCase().includes(needle)) || null;
    }
    if (!e) e = document.querySelectorAll('input[type=file]').length === 1 ? document.querySelector('input[type=file]') : null;
    if (e && e.tagName !== 'INPUT') { const inner = e.querySelector('input[type=file]'); if (inner) e = inner; }
    if (!e || e.tagName !== 'INPUT' || e.type !== 'file') return { error: 'Kein Datei-Feld gefunden' };
    e.setAttribute('data-aurum-upload', ${JSON.stringify(mark)});
    return { multiple: e.multiple, name: (e.name || e.id || '').slice(0, 60) };
  })()`;
}

async function uploadFiles(wc: WebContents, target: Target, files: string[]): Promise<string> {
  if (files.length === 0) throw new Error('files fehlt');
  const resolved = files.map((file) => {
    if (!path.isAbsolute(file)) throw new Error(`Pfad muss absolut sein: ${file}`);
    let info;
    try {
      info = statSync(file);
    } catch {
      throw new Error(`Datei nicht gefunden: ${file}`);
    }
    if (!info.isFile()) throw new Error(`Keine Datei: ${file}`);
    return path.resolve(file);
  });
  const mark = randomUUID();
  const found = await run<{ error?: string; multiple?: boolean; name?: string }>(wc, markScript(target, mark));
  if (found.error) throw new Error(found.error);
  if (resolved.length > 1 && !found.multiple) throw new Error('Das Feld nimmt nur eine Datei');
  const tool = wc.debugger;
  const owned = !tool.isAttached();
  if (owned) tool.attach('1.3');
  try {
    const { result } = (await tool.sendCommand('Runtime.evaluate', { expression: `document.querySelector('[data-aurum-upload="${mark}"]')` })) as { result: { objectId?: string } };
    if (!result.objectId) throw new Error('Datei-Feld verschwunden');
    await tool.sendCommand('DOM.setFileInputFiles', { files: resolved, objectId: result.objectId });
  } finally {
    if (owned && tool.isAttached()) tool.detach();
    await run(wc, `document.querySelector('[data-aurum-upload="${mark}"]')?.removeAttribute('data-aurum-upload')`).catch(() => {});
  }
  return `${resolved.length} Datei(en) in "${found.name ?? ''}" gesetzt`;
}

function selectScript(target: Target, value: string): string {
  return `(() => {
    const found = ${resolveScript(target)};
    if (found.error) return found;
    const e = window.__aurum.refs.get(found.ref).deref();
    if (!e || e.tagName !== 'SELECT') return { error: 'Element ist keine Auswahlliste' };
    const want = ${JSON.stringify(value)}.toLowerCase();
    const option = Array.from(e.options).find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want) || Array.from(e.options).find((o) => o.text.toLowerCase().includes(want));
    if (!option) return { error: 'Option nicht gefunden' };
    e.value = option.value;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: option.text.trim().slice(0, 60) };
  })()`;
}

const KEYS: Record<string, { code: string; char?: string }> = {
  enter: { code: 'Enter', char: '\r' },
  tab: { code: 'Tab' },
  esc: { code: 'Escape' },
  escape: { code: 'Escape' },
  backspace: { code: 'Backspace' },
  delete: { code: 'Delete' },
  space: { code: 'Space', char: ' ' },
  up: { code: 'Up' },
  down: { code: 'Down' },
  left: { code: 'Left' },
  right: { code: 'Right' },
  pageup: { code: 'PageUp' },
  pagedown: { code: 'PageDown' },
  home: { code: 'Home' },
  end: { code: 'End' },
};
const MODIFIERS: Record<string, 'control' | 'shift' | 'alt' | 'meta'> = { ctrl: 'control', strg: 'control', control: 'control', shift: 'shift', alt: 'alt', win: 'meta', meta: 'meta' };

function pressKeys(wc: WebContents, combo: string): void {
  const parts = combo.toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);
  const modifiers: Array<'control' | 'shift' | 'alt' | 'meta'> = [];
  let key = '';
  for (const part of parts) {
    const modifier = MODIFIERS[part];
    if (modifier) modifiers.push(modifier);
    else key = part;
  }
  if (!key) throw new Error(`Taste fehlt in "${combo}"`);
  const known = KEYS[key];
  const code = known?.code ?? (/^f\d{1,2}$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : '');
  if (!code) throw new Error(`Unbekannte Taste "${key}"`);
  wc.sendInputEvent({ type: 'keyDown', keyCode: code, modifiers });
  const char = known?.char ?? (key.length === 1 && modifiers.every((m) => m === 'shift') ? (modifiers.length ? key.toUpperCase() : key) : undefined);
  if (char !== undefined) wc.sendInputEvent({ type: 'char', keyCode: char, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode: code, modifiers });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function settle(wc: WebContents, timeout = LOAD_TIMEOUT_MS): Promise<void> {
  await sleep(120);
  if (!wc.isDestroyed() && wc.isLoading()) {
    await Promise.race([new Promise<void>((resolve) => wc.once('did-stop-loading', () => resolve())), sleep(timeout)]);
  }
  await sleep(80);
}

function run<T>(wc: WebContents, code: string): Promise<T> {
  return wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], true) as Promise<T>;
}

export interface AutomationHost {
  list(): Tab[];
  current(): Tab;
  byId(id: number): Tab | null;
  open(url: string, newTab: boolean, activate: boolean): Promise<Tab>;
  capture(tab: Tab): Promise<NativeImage>;
  activate(tab: Tab): void;
  close(tab: Tab): void;
  windows(): Array<{ id: number; title: string; focused: boolean; private: boolean; tabs: Tab[]; current: Tab; bounds: { x: number; y: number; width: number; height: number } }>;
  windowOf(tab: Tab): number | null;
  openWindow(url: string): Tab;
  openPrivate(url: string | null): number | null;
  focusWindow(id: number): boolean;
  closeWindow(id: number): boolean;
  agent(): AgentPages | null;
  hold(contents: WebContents): Promise<void>;
  script(contents: WebContents): void;
}

interface Step {
  action?: unknown;
  ref?: unknown;
  selector?: unknown;
  match?: unknown;
  text?: unknown;
  clear?: unknown;
  submit?: unknown;
  keys?: unknown;
  dy?: unknown;
  ms?: unknown;
  wait_text?: unknown;
  url?: unknown;
  value?: unknown;
  files?: unknown;
}

function targetOf(step: Step): Target {
  const target: Target = {};
  if (typeof step.ref === 'number') target.ref = step.ref;
  if (typeof step.selector === 'string') target.selector = step.selector;
  if (typeof step.match === 'string') target.match = step.match;
  if (!target.ref && !target.selector && !target.match) throw new Error('ref, selector oder match fehlt');
  return target;
}

export function automationHandlers(host: AutomationHost): Record<string, ControlHandler> {
  const pick = (value: unknown): Tab => {
    const tab = typeof value === 'number' ? host.byId(value) : host.current();
    if (!tab) throw new Error('Tab nicht gefunden');
    if (tab.isPrivate) throw new Error('Private Tabs sind per MCP gesperrt');
    tab.ensureView();
    return tab;
  };
  const contents = (tab: Tab): WebContents => {
    const wc = tab.contents;
    if (!wc) throw new Error('Tab ist nicht geladen');
    return wc;
  };
  const page = async (tab: Tab): Promise<WebContents> => {
    const wc = contents(tab);
    if (tab.isSettings) throw new Error('Die Einstellungen sind per MCP gesperrt');
    await host.hold(wc);
    return wc;
  };
  const brief = (tab: Tab) => ({ id: tab.id, title: tab.pageTitle, url: tab.pageUrl, window: host.windowOf(tab), ...(tab.currentUrl.startsWith(ERROR_URL) ? { error: tab.pageTitle || 'Seite nicht erreichbar' } : {}) });
  let shooting: Promise<unknown> = Promise.resolve();

  const click = async (wc: WebContents, target: Target): Promise<string> => {
    const found = await run<{ error?: string; x: number; y: number; ref: number; tag: string; name: string }>(wc, resolveScript(target));
    if (found.error) throw new Error(found.error);
    await sleep(60);
    const zoom = wc.getZoomFactor();
    const x = Math.round(found.x * zoom);
    const y = Math.round(found.y * zoom);
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    return `${found.tag} [${found.ref}] "${found.name}"`;
  };

  const step = async (tab: Tab, raw: Step): Promise<string> => {
    const wc = await page(tab);
    switch (raw.action) {
      case 'click': {
        const done = await click(wc, targetOf(raw));
        await settle(wc, 8000);
        return `geklickt ${done}`;
      }
      case 'type': {
        const text = typeof raw.text === 'string' ? raw.text : '';
        let where = 'Fokus';
        if (raw.ref !== undefined || raw.selector !== undefined || raw.match !== undefined) where = await click(wc, targetOf(raw));
        if (raw.clear !== false) pressKeys(wc, 'ctrl+a');
        if (text) await wc.insertText(text);
        if (raw.submit === true) {
          const probe = `(() => { const e = document.activeElement; const v = e && ('value' in e ? e.value : e.textContent); return typeof v === 'string' && v.includes(${JSON.stringify(text.slice(-40))}); })()`;
          const until = Date.now() + 1500;
          while (text && Date.now() < until && !(await run<boolean>(wc, probe).catch(() => true))) await sleep(50);
          await sleep(40);
          pressKeys(wc, 'enter');
          await settle(wc);
        }
        return `getippt in ${where}`;
      }
      case 'key': {
        if (typeof raw.keys !== 'string') throw new Error('keys fehlt');
        for (const combo of raw.keys.split(/\s+/).filter(Boolean)) {
          pressKeys(wc, combo);
          await sleep(30);
        }
        await settle(wc, 8000);
        return `Tasten ${raw.keys}`;
      }
      case 'select': {
        const result = await run<{ error?: string; name?: string }>(wc, selectScript(targetOf(raw), String(raw.value ?? '')));
        if (result.error) throw new Error(result.error);
        return `gewaehlt "${result.name}"`;
      }
      case 'upload': {
        const files = Array.isArray(raw.files) ? raw.files.filter((file): file is string => typeof file === 'string') : [];
        const target: Target = {};
        if (typeof raw.ref === 'number') target.ref = raw.ref;
        if (typeof raw.selector === 'string') target.selector = raw.selector;
        if (typeof raw.match === 'string') target.match = raw.match;
        const done = await uploadFiles(wc, target, files);
        await settle(wc, 8000);
        return done;
      }
      case 'scroll': {
        const dy = typeof raw.dy === 'number' ? raw.dy : 600;
        await run(wc, `window.scrollBy(0, ${Math.max(-20000, Math.min(20000, dy))})`);
        return `gescrollt ${dy}`;
      }
      case 'wait': {
        if (typeof raw.wait_text === 'string') {
          const needle = JSON.stringify(raw.wait_text.toLowerCase());
          const end = Date.now() + Math.min(typeof raw.ms === 'number' ? raw.ms : 10000, 20000);
          while (Date.now() < end) {
            if (await run<boolean>(wc, `(document.body ? document.body.innerText : '').toLowerCase().includes(${needle})`)) return `Text gefunden`;
            await sleep(250);
          }
          throw new Error(`Text "${raw.wait_text}" nicht erschienen`);
        }
        await sleep(Math.min(typeof raw.ms === 'number' ? raw.ms : 1000, 10000));
        return 'gewartet';
      }
      case 'navigate': {
        if (typeof raw.url !== 'string') throw new Error('url fehlt');
        await tab.load(allowed(resolveInput(raw.url)));
        await settle(wc);
        return `geoeffnet ${tab.pageUrl}`;
      }
      case 'back':
        tab.back();
        await settle(wc);
        return 'zurueck';
      case 'forward':
        tab.forward();
        await settle(wc);
        return 'vorwaerts';
      case 'reload':
        tab.reload();
        await settle(wc);
        return 'neu geladen';
      default:
        throw new Error(`Unbekannte Aktion ${String(raw.action)}`);
    }
  };

  const shot = async (tab: Tab, params: Record<string, unknown>) => {
    const wc = await page(tab);
    if (wc.isLoading()) await settle(wc);
    let image = await host.capture(tab);
    const width = Math.max(320, Math.min(typeof params.max_width === 'number' ? params.max_width : 1280, 2560));
    if (image.getSize().width > width) image = image.resize({ width, quality: 'good' });
    return { id: tab.id, mime: 'image/jpeg', data: image.toJPEG(78).toString('base64'), ...image.getSize() };
  };

  return {
    tabs: async () => {
      const current = host.current();
      const actives = new Set(host.windows().map((window) => window.current));
      return host.list().filter((tab) => !tab.isPrivate).map((tab) => ({ ...brief(tab), active: tab === current, shown: actives.has(tab), pinned: tab.pinned }));
    },
    open: async (params) => {
      if (typeof params.input !== 'string' || !params.input.trim()) throw new Error('input fehlt');
      const target = allowed(resolveInput(params.input));
      if (params.in_place === true) pick(undefined);
      const tab = params.new_window === true ? host.openWindow(target) : params.in_place === true ? await host.open(target, false, true) : await host.open(target, true, params.show === true);
      await host.hold(contents(tab));
      await settle(contents(tab));
      return brief(tab);
    },
    read: async (params) => {
      const tab = pick(params.tab);
      const wc = await page(tab);
      if (wc.isLoading()) await settle(wc);
      const mode = params.mode === 'text' || params.mode === 'elements' ? params.mode : 'both';
      const wanted = typeof params.max_chars === 'number' ? params.max_chars : 6000;
      const maxChars = Math.max(200, Math.min(wanted, 60000));
      const limit = Math.max(10, Math.min(typeof params.limit === 'number' ? params.limit : 120, 600));
      const result: Record<string, unknown> = { id: tab.id };
      if (mode !== 'elements') {
        const text = await run<{ length: number }>(wc, textScript(maxChars));
        Object.assign(result, text);
        if (text.length > maxChars) result.truncated = `Text auf ${maxChars} von ${text.length} Zeichen gekuerzt${wanted > 60000 ? ' (Obergrenze 60000)' : ''}`;
      }
      if (mode !== 'text') Object.assign(result, await run(wc, collectScript(limit)));
      return result;
    },
    act: async (params) => {
      const tab = pick(params.tab);
      const steps = Array.isArray(params.steps) ? (params.steps as Step[]) : [];
      if (steps.length === 0 || steps.length > 40) throw new Error('1 bis 40 Schritte noetig');
      const lines: string[] = [];
      let failed = false;
      for (const [index, raw] of steps.entries()) {
        try {
          lines.push(`${index + 1} ok: ${await step(tab, raw ?? {})}`);
        } catch (error) {
          lines.push(`${index + 1} Fehler: ${error instanceof Error ? error.message : String(error)}`);
          failed = true;
          break;
        }
      }
      const result: Record<string, unknown> = { ok: !failed, steps: lines, ...brief(tab) };
      if (params.snapshot === true && tab.contents && !tab.isSettings) Object.assign(result, await run(tab.contents, collectScript(120)));
      return result;
    },
    screenshot: async (params) => {
      const tab = pick(params.tab);
      const turn = shooting.then(() => shot(tab, params));
      shooting = turn.catch(() => {});
      return Promise.race([turn, sleep(15000).then(() => { throw new Error('Bildschirmfoto dauerte zu lange'); })]);
    },
    windows: async () =>
      host.windows().map((window) => ({
        id: window.id,
        title: window.title,
        focused: window.focused,
        private: window.private,
        bounds: window.bounds,
        active: window.current.isPrivate ? null : window.current.id,
        tabs: window.tabs.filter((tab) => !tab.isPrivate).map((tab) => brief(tab)),
      })),
    window: async (params) => {
      const action = params.action;
      const input = typeof params.input === 'string' && params.input.trim() ? resolveInput(params.input) : null;
      if (action === 'open') {
        const tab = host.openWindow(allowed(input ?? resolveInput('')));
        const wc = tab.contents;
        if (wc) await host.hold(wc);
        if (wc && input) await settle(wc);
        return { opened: host.windowOf(tab), tab: brief(tab) };
      }
      if (action === 'private') {
        if (input && !/^https?:/i.test(input)) throw new Error('Privates Fenster oeffnet nur http- oder https-Adressen');
        const pid = host.openPrivate(input);
        return { private: true, pid };
      }
      const id = typeof params.window === 'number' ? params.window : null;
      if (id === null) throw new Error('window fehlt');
      if (action === 'focus') {
        if (!host.focusWindow(id)) throw new Error('Fenster nicht gefunden');
        return { focused: id };
      }
      if (action === 'close') {
        if (!host.closeWindow(id)) throw new Error('Fenster nicht gefunden');
        return { closed: id };
      }
      throw new Error(`Unbekannte Fensteraktion ${String(action)}`);
    },
    fetch: async (params) => {
      const agent = host.agent();
      if (!agent) throw new Error('Unsichtbare Seiten sind in diesem Fenster nicht verfuegbar');
      const urls = (Array.isArray(params.urls) ? params.urls : typeof params.url === 'string' ? [params.url] : []).filter((item): item is string => typeof item === 'string' && item.trim() !== '');
      const extract = params.extract === 'links' || params.extract === 'html' || params.extract === 'none' ? params.extract : 'text';
      const options: FetchOptions = {
        extract,
        evaluate: typeof params.eval === 'string' && params.eval.trim() ? params.eval : null,
        waitText: typeof params.wait_text === 'string' && params.wait_text.trim() ? params.wait_text : null,
        light: params.light !== false,
        timeoutMs: Math.max(3000, Math.min(typeof params.timeout_ms === 'number' ? params.timeout_ms : 20000, 60000)),
        maxChars: Math.max(200, Math.min(typeof params.max_chars === 'number' ? params.max_chars : 8000, 100000)),
        parallel: typeof params.parallel === 'number' ? params.parallel : 4,
      };
      const started = Date.now();
      const pages = await agent.fetch(urls, options);
      return { ms: Date.now() - started, pages };
    },
    eval: async (params) => {
      const tab = pick(params.tab);
      const wc = await page(tab);
      if (wc.isLoading()) await settle(wc);
      if (typeof params.expression !== 'string' || !params.expression.trim()) throw new Error('expression fehlt');
      host.script(wc);
      const code = `(async () => { const value = await (async () => (${params.expression}))(); const json = JSON.stringify(value === undefined ? null : value, (k, v) => (v instanceof Element ? v.outerHTML.slice(0, 2000) : v instanceof NodeList || v instanceof HTMLCollection ? Array.from(v) : v)); return json === undefined ? 'null' : json; })()`;
      const json = await Promise.race([run<string>(wc, code), sleep(20000).then((): string => { throw new Error('Ausdruck lief laenger als 20 s'); })]);
      return { ...brief(tab), value: json.length > 200000 ? `${json.slice(0, 200000)} [gekuerzt]` : JSON.parse(json) };
    },
    tab: async (params) => {
      const tab = pick(params.tab);
      switch (params.action) {
        case 'activate':
          host.activate(tab);
          return brief(tab);
        case 'close':
          host.close(tab);
          return { closed: tab.id };
        default:
          return { id: tab.id, steps: [await step(tab, { action: params.action })] };
      }
    },
  };
}
