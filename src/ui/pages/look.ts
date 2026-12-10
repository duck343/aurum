import { applyVars, cleanLook, hsl, luminance, themeColors, themeOf, type Look, type LookAsset } from '../../shared/look';
import { themedLogo } from '../logo-tone';
import { LOCALE, S } from '../strings';

export const keepAsset = (entry: unknown): LookAsset | null => (entry && typeof entry === 'object' ? (entry as LookAsset) : null);

const root = document.documentElement;
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const main = document.getElementById('start') as HTMLElement;
const backdrop = document.getElementById('backdrop') as HTMLElement;
const mark = document.getElementById('block-logo') as HTMLElement;
const stockLogo = document.getElementById('start-logo') as HTMLImageElement;
const input = document.getElementById('start-input') as HTMLInputElement;
const tiles = document.getElementById('tiles') as HTMLElement;

export const blocks: Record<'logo' | 'search' | 'tiles', HTMLElement> = {
  logo: mark,
  search: document.getElementById('start-form') as HTMLElement,
  tiles,
};

let look: Look = cleanLook({}, () => null);
let backdropKey = '';
let markKey = '';
let clockTimer = 0;
let mediaFailed: () => void = () => {};

export function onMediaFailed(listener: () => void): void {
  mediaFailed = listener;
}

export function currentLook(): Look {
  return look;
}

function playing(video: HTMLVideoElement): void {
  if (document.hidden || calm.matches) video.pause();
  else void video.play().catch(() => {});
}

function movie(src: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.setAttribute('aria-hidden', 'true');
  video.addEventListener('loadeddata', () => playing(video));
  video.addEventListener('error', () => mediaFailed());
  video.src = src;
  return video;
}

document.addEventListener('visibilitychange', () => {
  for (const video of document.querySelectorAll('video')) playing(video);
});

let token = '';

export function setToken(value: unknown): void {
  token = typeof value === 'string' ? value : '';
}

const source = (slot: 'background' | 'logo', file: LookAsset) => `look/${slot}?t=${token}&v=${file.rev}`;

function paintBackdrop(): void {
  const bg = look.background;
  const plain = bg.kind === 'waves' && look.theme === 'aurum' && bg.dim === 0 && bg.blur === 0;
  backdrop.hidden = plain;
  if (bg.kind === 'waves' && look.theme !== 'aurum') root.dataset.ground = 'black';
  else delete root.dataset.ground;
  main.classList.toggle('is-clear', !plain);
  root.style.setProperty('--dim', String(bg.dim / 100));
  root.style.setProperty('--blur', `${bg.blur}px`);
  root.style.setProperty('--wave-tint', themeOf(look).accent);
  const key = JSON.stringify([bg.kind, bg.kind === 'file' ? bg.file?.rev : 0, plain]);
  if (key !== backdropKey) {
    backdropKey = key;
    backdrop.replaceChildren();
    if (!plain) {
      const layer = bg.kind === 'file' && bg.file?.kind === 'video' ? movie(source('background', bg.file)) : document.createElement('div');
      layer.classList.add('backdrop-layer');
      backdrop.append(layer);
    }
  }
  const layer = backdrop.firstElementChild as HTMLElement | null;
  if (!layer) return;
  layer.dataset.kind = bg.kind;
  layer.dataset.fit = bg.fit;
  if (look.theme === 'aurum') delete layer.dataset.tinted;
  else layer.dataset.tinted = hsl(themeOf(look).accent)[1] < 0.3 ? 'gray' : 'color';
  layer.style.backgroundImage = '';
  if (bg.kind === 'color') layer.style.backgroundImage = `linear-gradient(165deg, ${bg.color}, ${bg.color2})`;
  else if (bg.kind === 'theme') {
    const theme = themeOf(look);
    const page = themeColors(look, dark.matches)?.page ?? (dark.matches ? '#0c0f14' : '#e8ecf5');
    layer.style.backgroundImage = `radial-gradient(90% 70% at 18% 108%, color-mix(in oklab, ${theme.accent} 62%, ${page}), transparent 70%), radial-gradient(80% 60% at 92% 100%, color-mix(in oklab, ${theme.tint} 85%, ${page}), transparent 72%), linear-gradient(${page}, ${page})`;
  } else if (bg.kind === 'file' && bg.file?.kind === 'image') layer.style.backgroundImage = `url("${source('background', bg.file)}")`;
}

function clockText(): string {
  return new Date().toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

function paintMark(): void {
  const logo = look.logo;
  root.style.setProperty('--logo-size', `${logo.size}px`);
  mark.hidden = logo.kind === 'none';
  mark.dataset.kind = logo.kind;
  const bg = look.background;
  const ink = bg.kind === 'color' ? (luminance(bg.color) > 0.35 ? 'dark' : 'light') : bg.kind === 'file' ? 'light' : '';
  if (ink) root.dataset.ink = ink;
  else delete root.dataset.ink;
  const key = JSON.stringify([logo.kind, logo.kind === 'file' ? logo.file?.rev : 0, logo.kind === 'text' ? logo.text : '']);
  if (key === markKey) return;
  markKey = key;
  window.clearInterval(clockTimer);
  if (logo.kind === 'file' && logo.file) {
    const video = logo.file.kind === 'video';
    const media = video ? movie(source('logo', logo.file)) : document.createElement('img');
    media.className = 'start-logo is-own';
    media.addEventListener(video ? 'loadedmetadata' : 'load', placeBlocks);
    if (media instanceof HTMLImageElement) {
      media.alt = '';
      media.src = source('logo', logo.file);
    }
    mark.replaceChildren(media);
  } else if (logo.kind === 'text' || logo.kind === 'clock') {
    const words = document.createElement('div');
    words.className = 'start-words';
    words.textContent = logo.kind === 'clock' ? clockText() : logo.text || 'Aurum';
    if (logo.kind === 'clock') clockTimer = window.setInterval(() => { words.textContent = clockText(); }, 1000);
    mark.replaceChildren(words);
  } else mark.replaceChildren(stockLogo);
}

function paintSearch(): void {
  const search = look.search;
  const radius = search.shape === 'square' ? 6 : search.shape === 'round' ? 14 : search.height / 2;
  root.style.setProperty('--search-width', `${search.width}px`);
  root.style.setProperty('--search-height', `${search.height}px`);
  root.style.setProperty('--search-radius', `${radius}px`);
  root.style.setProperty('--search-glass', String(search.glass / 100));
  input.placeholder = search.text || S.startPlaceholder;
  blocks.search.classList.toggle('is-off', search.hidden);
}

function paintTiles(): void {
  tiles.style.setProperty('--tile-columns', String(look.tiles.columns));
  tiles.classList.toggle('is-nameless', !look.tiles.names);
}

export function placeBlocks(): void {
  for (const name of ['logo', 'search', 'tiles'] as const) {
    const element = blocks[name];
    const { x, y } = look[name];
    element.style.transform = '';
    if (x === 0 && y === 0) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0) continue;
    const top = rect.top + window.scrollY;
    const bottom = rect.bottom + window.scrollY;
    const left = Math.min(0, 8 - rect.left);
    const right = Math.max(0, window.innerWidth - rect.right - 8);
    const up = Math.min(0, 8 - top);
    const down = Math.max(0, window.innerHeight - bottom - 8);
    const dx = Math.min(right, Math.max(left, (x * window.innerWidth) / 100));
    const dy = Math.min(down, Math.max(up, (y * window.innerHeight) / 100));
    element.style.transform = `translate(${dx}px, ${dy}px)`;
  }
}

let logoRun = 0;

function paintStock(): void {
  const run = ++logoRun;
  void themedLogo('assets/logo.png', look).then((url) => {
    if (run !== logoRun) return;
    if (stockLogo.getAttribute('src') !== url) stockLogo.src = url;
    delete root.dataset.themed;
  });
}

export function applyLook(next: unknown): void {
  look = cleanLook(next, keepAsset);
  applyVars(root.style, {
    '--focus': (c) => c.focus,
    '--button': (c) => c.accent,
    '--button-text': (c) => c.ink,
    '--start-base': (c) => c.page,
    '--page': (c) => c.raised,
    '--panel': (c) => c.popup,
    '--control': (c) => c.raised,
  }, themeColors(look, dark.matches));
  paintBackdrop();
  paintMark();
  paintStock();
  paintSearch();
  paintTiles();
  placeBlocks();
}

dark.addEventListener('change', () => applyLook(look));
window.addEventListener('resize', placeBlocks);
