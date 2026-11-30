const PROXY = '.translate.goog';
const WORLD = 1202;
const DETECT = `(() => {
  const raw = document.documentElement.getAttribute('lang') || (document.querySelector('meta[http-equiv="content-language" i]') || {}).content || '';
  return String(raw).trim().toLowerCase().split(/[-_,;\\s]/)[0] || null;
})()`;

export function isTranslated(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(PROXY);
  } catch {
    return false;
  }
}

export function translateUrl(url: string, target: string): string {
  return `https://translate.google.com/translate?${new URLSearchParams({ sl: 'auto', tl: target, hl: target, u: url }).toString()}`;
}

export function untranslate(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!parsed.hostname.endsWith(PROXY)) return null;
  const label = parsed.hostname.slice(0, -PROXY.length);
  const host = label.replace(/--/g, '\u0000').replace(/-/g, '.').replace(/\u0000/g, '-');
  const params = new URLSearchParams(parsed.search);
  for (const key of [...params.keys()]) if (key.startsWith('_x_tr_')) params.delete(key);
  const query = params.toString();
  return `https://${host}${parsed.pathname}${query ? `?${query}` : ''}${parsed.hash}`;
}

export async function detectLanguage(contents: Electron.WebContents): Promise<string | null> {
  try {
    const found = await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: DETECT }]);
    return typeof found === 'string' && /^[a-z]{2,3}$/.test(found) ? found : null;
  } catch {
    return null;
  }
}
