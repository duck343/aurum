export const CATALOG_URL = 'https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json';
export const ENGINE_CRATE = '0.13.6';
export const ENGINE_LAYOUT = 2;
export const COOKIE_LIST_UUID = 'AC023D22';
export const COOKIE_LIST_TITLE = 'Cookie notice blocker';

export type ListLayer = 'main' | 'cookies';

const SKIP_SOURCES = [/brave-android-specific\.txt$/, /brave-ios-specific\.txt$/, /fanboy-mobile-notifications\.txt$/];
const MOBILE = new Set(['IOS', 'ANDROID']);

const IF_CONDITIONS = new Map<string, boolean>([
  ['ext_ublock', true],
  ['ext_devbuild', false],
  ['env_devbuild', false],
  ['env_chromium', true],
  ['env_edge', false],
  ['env_firefox', false],
  ['env_legacy', false],
  ['env_safari', false],
  ['cap_html_filtering', false],
  ['cap_user_stylesheet', true],
  ['false', false],
  ['ext_abp', false],
  ['adguard', false],
  ['adguard_app_android', false],
  ['adguard_app_ios', false],
  ['adguard_app_mac', false],
  ['adguard_app_windows', false],
  ['adguard_ext_android_cb', false],
  ['adguard_ext_chromium', true],
  ['adguard_ext_edge', false],
  ['adguard_ext_firefox', false],
  ['adguard_ext_opera', true],
  ['adguard_ext_safari', false],
]);

export interface ListJob {
  url: string;
  title: string;
  hosts: boolean;
  permissions: number;
  layer: ListLayer;
}

interface CatalogSource {
  url?: unknown;
  title?: unknown;
  format?: unknown;
}

interface CatalogEntry {
  uuid?: unknown;
  title?: unknown;
  default_enabled?: unknown;
  platforms?: unknown;
  permission_mask?: unknown;
  sources?: unknown;
}

export function pickSources(catalog: unknown): ListJob[] {
  if (!Array.isArray(catalog)) return [];
  const seen = new Set<string>();
  const jobs: ListJob[] = [];
  for (const entry of catalog as CatalogEntry[]) {
    if (!entry || entry.default_enabled !== true || !Array.isArray(entry.sources)) continue;
    const platforms = Array.isArray(entry.platforms) ? (entry.platforms as unknown[]) : [];
    if (platforms.length > 0 && platforms.every((platform) => typeof platform === 'string' && MOBILE.has(platform))) continue;
    const isCookie = (typeof entry.uuid === 'string' && entry.uuid.toUpperCase().startsWith(COOKIE_LIST_UUID)) || entry.title === COOKIE_LIST_TITLE;
    const layer: ListLayer = isCookie ? 'cookies' : 'main';
    const permissions = typeof entry.permission_mask === 'number' ? entry.permission_mask & 0xff : 0;
    for (const source of entry.sources as CatalogSource[]) {
      const url = typeof source?.url === 'string' ? source.url : '';
      if (!url.startsWith('https://') || seen.has(url) || SKIP_SOURCES.some((pattern) => pattern.test(url))) continue;
      seen.add(url);
      jobs.push({
        url,
        title: typeof source.title === 'string' ? source.title : typeof entry.title === 'string' ? entry.title : url,
        hosts: source.format === 'Hosts',
        permissions,
        layer,
      });
    }
  }
  return jobs;
}

export function preprocess(title: string, text: string): string {
  const NORMAL = 0;
  const TAKE = 1;
  const SKIP = 2;
  const UNKNOWN = 3;
  const stack: number[] = [];
  const pop = (): number => {
    const value = stack.pop();
    if (value === undefined) throw new Error(`${title}: preprocessor underflow`);
    return value;
  };
  const kept = text.split('\n').filter((raw) => {
    const line = raw.trim();
    const state = stack.length === 0 ? NORMAL : stack[stack.length - 1];
    const match = line.match(/^!#if (!?)(.*)$/);
    if (match) {
      if (state === SKIP) {
        stack.push(SKIP);
        return false;
      }
      const value = IF_CONDITIONS.get(match[2] ?? '');
      if (value === undefined) {
        stack.push(UNKNOWN);
        return false;
      }
      stack.push((match[1] === '!' ? !value : value) ? TAKE : SKIP);
      return false;
    }
    if (line === '!#else') {
      const current = pop();
      stack.push(current === UNKNOWN ? UNKNOWN : current === TAKE ? SKIP : TAKE);
      return false;
    }
    if (line === '!#endif') {
      pop();
      return false;
    }
    return state !== SKIP;
  });
  if (stack.length !== 0) throw new Error(`${title}: preprocessor stack not empty`);
  return kept.join('\n');
}
