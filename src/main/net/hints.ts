export interface Brand {
  brand: string;
  version: string;
}

export interface UaData {
  brands: Brand[];
  fullVersionList: Brand[];
  platform: string;
  platformVersion: string;
  architecture: string;
  bitness: string;
  model: string;
  wow64: boolean;
  formFactors: string[];
}

const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const GREASE_VERSIONS = ['8', '99', '24'];
const MAX_ORIGINS = 2000;
const HIGH = ['sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-full-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-model', 'sec-ch-ua-platform-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'];
export const UA_DATA_SCRIPT = "(async()=>{const d=navigator.userAgentData;if(!d)return null;const h=await d.getHighEntropyValues(['architecture','bitness','fullVersionList','platformVersion','model','wow64','formFactors']);return {brands:d.brands,fullVersionList:h.fullVersionList,platform:d.platform,platformVersion:h.platformVersion,architecture:h.architecture,bitness:h.bitness,model:h.model,wow64:h.wow64,formFactors:h.formFactors,languages:navigator.languages}})()";

function fallback(): UaData {
  const full = process.versions.chrome;
  const major = Number(full.split('.')[0]);
  const grease = { brand: `Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand`, version: GREASE_VERSIONS[major % 3]! };
  return {
    brands: [grease, { brand: 'Chromium', version: String(major) }],
    fullVersionList: [{ brand: grease.brand, version: `${grease.version}.0.0.0` }, { brand: 'Chromium', version: full }],
    platform: 'Windows',
    platformVersion: '10.0.0',
    architecture: process.arch === 'arm64' ? 'arm' : 'x86',
    bitness: '64',
    model: '',
    wow64: false,
    formFactors: ['Desktop'],
  };
}

const quote = (value: string) => `"${value.replace(/["\\]/g, '')}"`;
const list = (brands: Brand[]) => brands.map((b) => `${quote(b.brand)};v=${quote(b.version)}`).join(', ');

function trustworthy(url: URL): boolean {
  if (url.protocol === 'https:' || url.protocol === 'wss:') return true;
  return (url.protocol === 'http:' || url.protocol === 'ws:') && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function acceptLanguage(languages: readonly string[]): string {
  const out: string[] = [];
  languages.forEach((lang, index) => {
    if (!out.includes(lang)) out.push(lang);
    const base = lang.split('-')[0]!;
    const later = languages.slice(index + 1).some((other) => other.split('-')[0] === base);
    if (base !== lang && !later && !languages.includes(base) && !out.includes(base)) out.push(base);
  });
  return out.join(',');
}

export class ClientHints {
  private low: Record<string, string> = {};
  private high: Record<string, string> = {};
  private readonly accepted = new Map<string, Set<string>>();

  constructor() {
    this.set(fallback());
  }

  set(data: UaData): void {
    const full = data.fullVersionList.find((b) => b.brand === 'Chromium')?.version ?? process.versions.chrome;
    this.low = {
      'sec-ch-ua': list(data.brands),
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': quote(data.platform),
    };
    this.high = {
      'sec-ch-ua-arch': quote(data.architecture),
      'sec-ch-ua-bitness': quote(data.bitness),
      'sec-ch-ua-full-version': quote(full),
      'sec-ch-ua-full-version-list': list(data.fullVersionList),
      'sec-ch-ua-model': quote(data.model),
      'sec-ch-ua-platform-version': quote(data.platformVersion),
      'sec-ch-ua-wow64': data.wow64 ? '?1' : '?0',
      'sec-ch-ua-form-factors': data.formFactors.map(quote).join(', '),
    };
  }

  learn(url: string, headers: Record<string, string[]> | undefined): void {
    if (!headers) return;
    const key = Object.keys(headers).find((name) => name.toLowerCase() === 'accept-ch');
    let origin: string;
    try {
      const parsed = new URL(url);
      if (!trustworthy(parsed)) return;
      origin = parsed.origin;
    } catch {
      return;
    }
    if (!key) return;
    const wanted = new Set(
      (headers[key] ?? [])
        .join(',')
        .split(',')
        .map((name) => name.trim().toLowerCase())
        .filter((name) => HIGH.includes(name)),
    );
    if (this.accepted.size >= MAX_ORIGINS && !this.accepted.has(origin)) this.accepted.clear();
    this.accepted.set(origin, wanted);
  }

  apply(url: string, top: string | undefined, headers: Record<string, string>): void {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return;
    }
    if (!trustworthy(target)) return;
    const present = new Set(Object.keys(headers).map((name) => name.toLowerCase()));
    for (const [name, value] of Object.entries(this.low)) if (!present.has(name)) headers[name] = value;
    let topOrigin = target.origin;
    if (top) {
      try {
        topOrigin = new URL(top).origin;
      } catch {}
    }
    if (topOrigin !== target.origin) return;
    const wanted = this.accepted.get(target.origin);
    if (!wanted) return;
    for (const name of wanted) if (!present.has(name) && this.high[name] !== undefined) headers[name] = this.high[name]!;
  }
}
