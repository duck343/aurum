import { hsl, rgb, themeOf, type Look } from '../shared/look';

const done = new Map<string, Promise<string>>();

function channel(n: number, h: number, s: number, l: number): number {
  const k = (n + h / 30) % 12;
  return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
}

async function paint(source: string, accent: string): Promise<string> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return source;
  context.drawImage(image, 0, 0);
  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = frame;
  const [hue, saturation, lightness] = hsl(accent);
  const lift = (lightness - 0.56) * 0.8;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3] === 0) continue;
    const r = data[at]! / 255;
    const g = data[at + 1]! / 255;
    const b = data[at + 2]! / 255;
    const max = Math.max(r, g, b);
    const spread = max - Math.min(r, g, b);
    if (spread < 0.1 || r < g || g < b) continue;
    const share = Math.min(1, spread / 0.45);
    const l = Math.min(0.97, max - spread / 2 + lift * share);
    const s = Math.min(1, spread / 0.7) * saturation;
    data[at] = channel(0, hue, s, l);
    data[at + 1] = channel(8, hue, s, l);
    data[at + 2] = channel(4, hue, s, l);
  }
  context.putImageData(frame, 0, 0);
  return canvas.toDataURL('image/png');
}

export function themedLogo(source: string, look: Pick<Look, 'theme' | 'tint' | 'accent'>): Promise<string> {
  if (look.theme === 'aurum') return Promise.resolve(source);
  const { accent } = themeOf(look);
  const key = `${accent} ${source}`;
  const known = done.get(key);
  if (known) return known;
  const job = paint(source, rgb(accent).some(Number.isNaN) ? '#f2b545' : accent).catch(() => source);
  if (done.size > 12) done.clear();
  done.set(key, job);
  return job;
}
