import type { WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const READER_URL = 'app://aurum/pages/reader.html';
const WORLD = 1201;
const MAX_ARTICLES = 40;
const MAX_HTML = 4 * 1024 * 1024;

export interface Article {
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

let source: { probe: string; parse: string } | null = null;

function scripts(): { probe: string; parse: string } {
  if (source) return source;
  const dir = path.join(__dirname, '..', 'reader');
  const readability = readFileSync(path.join(dir, 'Readability.js'), 'utf8');
  const readerable = readFileSync(path.join(dir, 'Readability-readerable.js'), 'utf8');
  source = {
    probe: `(() => { var module = undefined; ${readerable}; try { return isProbablyReaderable(document, { minContentLength: 140, minScore: 20 }); } catch (e) { return false; } })()`,
    parse: `(() => { var module = undefined; ${readability}; try {
      const doc = document.cloneNode(true);
      const article = new Readability(doc, { charThreshold: 400, keepClasses: false }).parse();
      if (!article || !article.content) return null;
      return { title: article.title || document.title || '', byline: article.byline || '', site: article.siteName || location.hostname, lang: article.lang || document.documentElement.lang || '', html: article.content, length: article.length || 0, dir: article.dir || '', published: article.publishedTime || '' };
    } catch (e) { return null; } })()`,
  };
  return source;
}

export function isReaderUrl(url: string): boolean {
  return url.startsWith(READER_URL);
}

export function readerSource(url: string): string | null {
  if (!isReaderUrl(url)) return null;
  try {
    const target = new URLSearchParams(new URL(url).hash.slice(1)).get('src') ?? '';
    return /^https?:\/\//i.test(target) ? target : null;
  } catch {
    return null;
  }
}

class Reader {
  private readonly articles = new Map<string, Article>();

  async probe(wc: WebContents): Promise<boolean> {
    if (wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return false;
    try {
      return (await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: scripts().probe }])) === true;
    } catch {
      return false;
    }
  }

  async extract(wc: WebContents): Promise<string | null> {
    const url = wc.getURL();
    if (wc.isDestroyed() || !/^https?:/i.test(url)) return null;
    let found: Omit<Article, 'url'> | null;
    try {
      found = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: scripts().parse }]);
    } catch {
      return null;
    }
    if (!found || typeof found.html !== 'string' || found.html.length > MAX_HTML) return null;
    const id = randomUUID();
    this.articles.set(id, {
      url,
      title: String(found.title ?? '').slice(0, 400),
      byline: String(found.byline ?? '').slice(0, 300),
      site: String(found.site ?? '').slice(0, 200),
      lang: String(found.lang ?? '').slice(0, 20),
      html: found.html,
      length: Number(found.length) || 0,
      dir: found.dir === 'rtl' ? 'rtl' : 'ltr',
      published: String(found.published ?? '').slice(0, 60),
    });
    while (this.articles.size > MAX_ARTICLES) this.articles.delete(this.articles.keys().next().value!);
    return `${READER_URL}#${new URLSearchParams({ id, src: url }).toString()}`;
  }

  get(id: string | null): Article | null {
    return (id && this.articles.get(id)) || null;
  }
}

export const reader = new Reader();
