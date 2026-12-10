const SUFFIXES = new Set(('co.uk org.uk ac.uk gov.uk me.uk net.uk ltd.uk plc.uk sch.uk co.at or.at ac.at gv.at com.au net.au org.au edu.au gov.au asn.au id.au co.jp ne.jp or.jp ac.jp co.nz net.nz org.nz ac.nz govt.nz com.br net.br org.br co.in firm.in net.in org.in gen.in ind.in co.za org.za net.za com.tr org.tr com.mx org.mx github.io gitlab.io netlify.app vercel.app pages.dev workers.dev web.app firebaseapp.com herokuapp.com blogspot.com azurewebsites.net cloudfront.net appspot.com onrender.com surge.sh fly.dev').split(' '));

export function hostOfSite(input: unknown): string {
  if (typeof input !== 'string' || !input || input.length > 4096 || /\s/.test(input)) return '';
  try {
    const text = /^[a-f0-9:]+$/i.test(input) && input.includes('::') ? `[${input}]` : input;
    const url = new URL(text.includes('://') ? text : `https://${text.replace(/^\./, '')}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (host.startsWith('[') && host.endsWith(']')) return host;
    return host.length <= 253 && host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ? host : '';
  } catch {
    return '';
  }
}

export function siteOf(hostOrUrl: unknown): string {
  const host = hostOfSite(hostOrUrl);
  if (!host || host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  const labels = host.split('.');
  return labels.slice(SUFFIXES.has(labels.slice(-2).join('.')) ? -3 : -2).join('.');
}

export function validSite(value: unknown): value is string {
  return typeof value === 'string' && !!value && siteOf(value) === value;
}

export function hostMatches(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}
