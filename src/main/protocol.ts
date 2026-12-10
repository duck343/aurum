import type { Session } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { OLD_HOST } from './legacy';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const CSP_UI = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https: crx:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const CSP_READER = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; media-src https:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const CSP_PAGES = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export type Scope = 'ui' | 'pages';

export function registerAppProtocol(ses: Session, scope: Scope, dynamic: Record<string, (url: URL) => Promise<unknown>> = {}, files: Record<string, (request: Request) => Promise<Response>> = {}, rewrite: Record<string, (html: string) => string> = {}): void {
  const base = path.join(__dirname, '..', 'ui');
  const notFound = () => new Response(null, { status: 404 });
  ses.protocol.handle('app', async (request) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return notFound();
    }
    if (url.host === OLD_HOST && request.method === 'GET') {
      return new Response(null, { status: 307, headers: { location: `app://aurum${url.pathname}${url.search}` } });
    }
    if (url.host !== 'aurum' || request.method !== 'GET') return notFound();
    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } catch {
      return notFound();
    }
    if (relative === '') relative = 'index.html';
    const served = files[relative];
    if (served) return served(request).catch(notFound);
    const producer = dynamic[relative];
    if (producer) {
      const value = await producer(url).catch(() => null);
      return new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
      });
    }
    const file = path.normalize(path.join(base, relative));
    const type = TYPES[path.extname(file)];
    if (!type || !file.startsWith(base + path.sep)) return notFound();
    relative = path.relative(base, file).split(path.sep).join('/');
    const inPages = relative.startsWith('pages/');
    if ((scope === 'ui') === inPages) return notFound();
    try {
      const change = rewrite[relative];
      const raw = await readFile(file);
      const data = change ? Buffer.from(change(raw.toString('utf8'))) : raw;
      return new Response(new Uint8Array(data), {
        headers: {
          'content-type': type,
          'content-security-policy': scope === 'ui' ? CSP_UI : relative === 'pages/reader.html' ? CSP_READER : CSP_PAGES,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return notFound();
    }
  });
}
