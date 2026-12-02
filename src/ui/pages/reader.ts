import { LANG, LOCALE, S } from '../strings';

interface Article {
  url: string;
  title: string;
  byline: string;
  site: string;
  lang: string;
  html: string;
  length: number;
  dir: string;
  published: string;
}


const SIZES = [15, 16, 17, 18, 19, 20, 22, 24, 26, 28];
const KEY = 'aurum-reader';
const BLOCK = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'HR', 'DL', 'DT', 'DD', 'DIV', 'SECTION', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'DETAILS', 'SUMMARY']);
const INLINE = new Set(['A', 'IMG', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'CODE', 'KBD', 'SAMP', 'VAR', 'MARK', 'SMALL', 'SUB', 'SUP', 'BR', 'SPAN', 'ABBR', 'CITE', 'Q', 'TIME', 'DEL', 'INS', 'WBR']);
const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'MATH', 'CANVAS', 'VIDEO', 'AUDIO', 'LINK', 'META', 'TEMPLATE', 'SLOT', 'DIALOG']);
const RENAME: Record<string, string> = { SECTION: 'div', ARTICLE: 'div', ASIDE: 'div', HEADER: 'div', FOOTER: 'div', H1: 'h2' };

interface Prefs {
  size: number;
  serif: boolean;
  wide: boolean;
}

function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return { size: SIZES.includes(raw.size ?? 0) ? raw.size! : 19, serif: raw.serif !== false, wide: raw.wide === true };
  } catch {
    return { size: 19, serif: true, wide: false };
  }
}

function safeLink(value: string | null, base: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? url.href : null;
  } catch {
    return null;
  }
}

function safeImage(value: string | null, base: string): string | null {
  if (!value) return null;
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(value)) return value;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function pickSrcset(value: string | null): string | null {
  if (!value) return null;
  const candidates = value.split(',').map((part) => part.trim().split(/\s+/)).filter((part) => part[0]);
  let best: string | null = null;
  let width = 0;
  for (const [url, descriptor] of candidates) {
    const size = descriptor ? parseFloat(descriptor) : 1;
    if (!best || (size > width && size <= 1600)) {
      best = url!;
      width = size;
    }
  }
  return best;
}

function image(el: Element, base: string): HTMLImageElement | null {
  const src = safeImage(el.getAttribute('src'), base) ?? safeImage(pickSrcset(el.getAttribute('srcset')), base);
  if (!src) return null;
  const img = document.createElement('img');
  img.src = src;
  img.alt = el.getAttribute('alt') ?? '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  return img;
}

function clean(source: Node, target: Node, base: string): void {
  for (const child of Array.from(source.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.appendChild(document.createTextNode(child.textContent ?? ''));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const tag = el.tagName.toUpperCase();
    if (DROP.has(tag)) continue;
    if (tag === 'PICTURE' || tag === 'IMG') {
      const source = tag === 'IMG' ? el : el.querySelector('img');
      const img = source ? image(source, base) : null;
      if (img) target.appendChild(img);
      continue;
    }
    if (!BLOCK.has(tag) && !INLINE.has(tag)) {
      clean(el, target, base);
      continue;
    }
    const out = document.createElement(RENAME[tag] ?? tag.toLowerCase());
    if (tag === 'A') {
      const href = safeLink(el.getAttribute('href'), base);
      if (href) {
        (out as HTMLAnchorElement).href = href;
        (out as HTMLAnchorElement).rel = 'noopener noreferrer';
      }
    } else if (tag === 'TD' || tag === 'TH') {
      for (const name of ['colspan', 'rowspan']) {
        const value = Number(el.getAttribute(name));
        if (value > 1 && value < 100) out.setAttribute(name, String(value));
      }
    } else if (tag === 'ABBR' || tag === 'TIME') {
      const title = el.getAttribute('title');
      if (title) out.title = title.slice(0, 200);
    }
    clean(el, out, base);
    if (tag === 'TABLE') {
      const wrap = document.createElement('div');
      wrap.className = 'reader-table';
      wrap.appendChild(out);
      target.appendChild(wrap);
    } else {
      target.appendChild(out);
    }
  }
}

function tidy(root: HTMLElement): void {
  for (const el of Array.from(root.querySelectorAll('p, div, span, li, figure, figcaption, blockquote'))) {
    if (!el.textContent?.trim() && !el.querySelector('img, br, hr, table, pre')) el.remove();
  }
  const first = root.querySelector('h2');
  const title = document.getElementById('reader-title')?.textContent?.trim();
  if (first && title && first.textContent?.trim() === title) first.remove();
}

function formatDate(value: string, lang: string): string {
  const time = Date.parse(value);
  if (!value || Number.isNaN(time)) return '';
  try {
    return new Intl.DateTimeFormat(lang || LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }).format(time);
  } catch {
    return '';
  }
}

function apply(prefs: Prefs): void {
  const root = document.documentElement;
  root.style.setProperty('--reader-size', `${prefs.size}px`);
  root.classList.toggle('reader-sans', !prefs.serif);
  root.classList.toggle('reader-wide', prefs.wide);
  document.getElementById('reader-face')!.setAttribute('aria-pressed', String(prefs.serif));
  document.getElementById('reader-width')!.setAttribute('aria-pressed', String(prefs.wide));
  (document.getElementById('reader-smaller') as HTMLButtonElement).disabled = prefs.size === SIZES[0];
  (document.getElementById('reader-larger') as HTMLButtonElement).disabled = prefs.size === SIZES[SIZES.length - 1];
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
}

function setupTools(prefs: Prefs): void {
  const label = (id: string, text: string, glyph: string) => {
    const button = document.getElementById(id)!;
    button.textContent = glyph;
    button.title = text;
    button.setAttribute('aria-label', text);
  };
  label('reader-smaller', S.readerSmaller, 'A−');
  label('reader-larger', S.readerLarger, 'A+');
  label('reader-face', S.readerSerif, 'Aa');
  label('reader-width', S.readerWide, '↔');
  const back = document.getElementById('reader-back')!;
  back.textContent = S.readerBack;
  back.addEventListener('click', () => history.back());
  const step = (direction: number) => {
    const index = SIZES.indexOf(prefs.size) + direction;
    if (index < 0 || index >= SIZES.length) return;
    prefs.size = SIZES[index]!;
    apply(prefs);
  };
  document.getElementById('reader-smaller')!.addEventListener('click', () => step(-1));
  document.getElementById('reader-larger')!.addEventListener('click', () => step(1));
  document.getElementById('reader-face')!.addEventListener('click', () => {
    prefs.serif = !prefs.serif;
    apply(prefs);
  });
  document.getElementById('reader-width')!.addEventListener('click', () => {
    prefs.wide = !prefs.wide;
    apply(prefs);
  });
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape') history.back();
  });
  apply(prefs);
}

async function main(): Promise<void> {
  document.documentElement.lang = LANG;
  document.title = S.readerTitle;
  const params = new URLSearchParams(location.hash.slice(1));
  const src = params.get('src') ?? '';
  const prefs = loadPrefs();
  setupTools(prefs);
  let article: Article | null = null;
  try {
    const response = await fetch(`reader.json?id=${encodeURIComponent(params.get('id') ?? '')}`);
    article = (await response.json()) as Article | null;
  } catch {}
  const text = document.getElementById('reader-text')!;
  if (!article) {
    const note = document.createElement('p');
    note.className = 'reader-note';
    note.textContent = /^https?:\/\//i.test(src) ? S.readerMissing : S.readerEmpty;
    text.appendChild(note);
    if (/^https?:\/\//i.test(src)) setTimeout(() => location.replace(src), 600);
    return;
  }
  document.title = article.title || article.site;
  document.documentElement.lang = article.lang || LANG;
  document.getElementById('reader')!.setAttribute('dir', article.dir === 'rtl' ? 'rtl' : 'ltr');
  document.getElementById('reader-site')!.textContent = article.site;
  document.getElementById('reader-title')!.textContent = article.title;
  const parsed = new DOMParser().parseFromString(article.html, 'text/html');
  clean(parsed.body, text, article.url);
  tidy(text);
  if (article.byline) {
    const lead = text.querySelector('p');
    const said = lead?.textContent?.trim() ?? '';
    if (lead && said.includes(article.byline) && said.length < article.byline.length + 12) lead.remove();
  }
  const words = (text.textContent ?? '').trim().split(/\s+/).length;
  const meta = [article.byline, formatDate(article.published, article.lang), S.readerMinutes(Math.max(1, Math.round(words / 220)))].filter(Boolean);
  document.getElementById('reader-meta')!.textContent = meta.join(', ');
  if (!(text.textContent ?? '').trim()) {
    const note = document.createElement('p');
    note.className = 'reader-note';
    note.textContent = S.readerEmpty;
    text.appendChild(note);
  }
}

void main();
