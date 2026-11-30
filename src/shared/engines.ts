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

export function findEngine(id: string | null | undefined): Engine | undefined {
  return ENGINES.find((engine) => engine.id === id);
}

export function byKeyword(keyword: string): Engine | undefined {
  const wanted = keyword.toLowerCase();
  return ENGINES.find((engine) => engine.keyword === wanted || engine.id === wanted);
}

export function keywordSearch(text: string): { engine: Engine; query: string } | undefined {
  const match = /^@(\S+)\s+(.+)$/s.exec(text.trim());
  if (!match) return;
  const engine = byKeyword(match[1]!);
  if (engine) return { engine, query: match[2]!.trim() };
}
