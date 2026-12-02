export interface Engine {
  id: string;
  name: string;
  url: string;
  keyword: string;
  ai: boolean;
}

export const ENGINES: Engine[] = [
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=%s', keyword: 'brave', ai: false },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', keyword: 'ddg', ai: false },
  { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=%s', keyword: 'sp', ai: false },
  { id: 'qwant', name: 'Qwant', url: 'https://www.qwant.com/?q=%s', keyword: 'qwant', ai: false },
  { id: 'ecosia', name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s', keyword: 'eco', ai: false },
  { id: 'kagi', name: 'Kagi', url: 'https://kagi.com/search?q=%s', keyword: 'kagi', ai: false },
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s', keyword: 'g', ai: false },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s', keyword: 'bing', ai: false },
];

export const QUICK_ENGINES = ['brave', 'duckduckgo', 'startpage', 'google'];

export const MAX_CUSTOM_ENGINES = 20;
let custom: Engine[] = [];

export function setCustomEngines(list: Engine[]): void {
  custom = list;
}

export function allEngines(): Engine[] {
  return [...ENGINES, ...custom];
}

export function cleanEngine(input: unknown, taken: Engine[]): Engine | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
  const url = typeof raw.url === 'string' ? raw.url.trim().slice(0, 500) : '';
  const keyword = typeof raw.keyword === 'string' ? raw.keyword.trim().replace(/^@/, '').toLowerCase() : '';
  if (!name || !/^[a-z0-9-]{1,16}$/.test(keyword) || url.split('%s').length !== 2) return null;
  try {
    const parsed = new URL(url.replace('%s', 'x'));
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  const id = `custom-${keyword}`;
  if (taken.some((engine) => engine.keyword === keyword || engine.id === keyword || engine.id === id)) return null;
  return { id, name, url, keyword, ai: false };
}

export function cleanEngines(input: unknown): Engine[] {
  const list: Engine[] = [];
  for (const item of Array.isArray(input) ? input.slice(0, MAX_CUSTOM_ENGINES * 2) : []) {
    const engine = cleanEngine(item, [...ENGINES, ...list]);
    if (engine && list.length < MAX_CUSTOM_ENGINES) list.push(engine);
  }
  return list;
}

export function findEngine(id: string | null | undefined): Engine | undefined {
  return allEngines().find((engine) => engine.id === id);
}

export function byKeyword(keyword: string): Engine | undefined {
  const wanted = keyword.toLowerCase();
  return allEngines().find((engine) => engine.keyword === wanted || engine.id === wanted);
}

export function keywordSearch(text: string): { engine: Engine; query: string } | undefined {
  const match = /^@(\S+)\s+(.+)$/s.exec(text.trim());
  if (!match) return;
  const engine = byKeyword(match[1]!);
  if (engine) return { engine, query: match[2]!.trim() };
}
