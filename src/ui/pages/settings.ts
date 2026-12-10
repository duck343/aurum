import { siteOf } from '../../shared/site';
import { LANG, S } from '../strings';
import { appearance, downloads, general, network, power } from './settings/basics';
import { data } from './settings/clear';
import { api, content, current, make, nav, navGap, render } from './settings/kit';
import { openSite, websites } from './settings/sites';
import { about, extensions, profiles, search, shield, shortcuts, tools } from './settings/tools';
import { transfer } from './settings/transfer';
import { autofill, passwords } from './settings/vault';
import { W } from './settings/words';

document.documentElement.lang = LANG;
document.title = S.settings;
const find = make('input', 'text-input nav-find');
find.type = 'search';
find.id = 'settings-find';
find.placeholder = W.find;
find.setAttribute('aria-label', W.find);
find.spellcheck = false;
nav.append(make('h1', 'nav-title', S.settings), find);

general();
appearance();
search();
downloads();
shortcuts();
navGap();
websites();
data();
shield();
network();
navGap();
passwords();
autofill();
profiles();
transfer();
navGap();
power();
extensions();
tools();
about();

const pages = Array.from(content.querySelectorAll<HTMLElement>(':scope > .section'));
const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('.nav-link'));
const results = make('section', 'section');
results.id = 'treffer';
results.hidden = true;
content.prepend(results);

const category = make('select', 'nav-category select');
category.setAttribute('aria-label', S.settingsCategory);
for (const link of links) {
  const option = make('option', '', link.textContent ?? '');
  option.value = link.dataset.target ?? '';
  category.append(option);
}
nav.append(category);
category.addEventListener('change', () => {
  location.hash = category.value;
});

let shown: HTMLElement | null = null;

function showPage(target: HTMLElement): void {
  const changed = shown !== target;
  shown = target;
  results.hidden = true;
  for (const box of pages) box.hidden = box !== target;
  category.value = target.id;
  for (const link of links) {
    const active = link.dataset.target === target.id;
    link.classList.toggle('is-current', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (changed) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    target.dispatchEvent(new Event('shown'));
  }
}

function reveal(target: HTMLElement): void {
  const box = target.closest<HTMLElement>('.section');
  if (!box || !pages.includes(box)) return;
  showPage(box);
  if (box === target) return;
  for (let up: HTMLElement | null = target; up; up = up.parentElement) if (up.classList.contains('group')) up.dispatchEvent(new Event('unfold'));
  const spot = target.closest<HTMLElement>('.row') ?? target;
  spot.scrollIntoView({ block: 'center', behavior: 'instant' });
  spot.classList.remove('is-found');
  void spot.offsetWidth;
  spot.classList.add('is-found');
}

function route(): void {
  const [id = '', ...rest] = decodeURIComponent(location.hash.slice(1)).split('/');
  const target = id ? document.getElementById(id) : null;
  if (target && content.contains(target)) reveal(target);
  else showPage(pages[0]!);
  if (id === 'websites' && rest[0]) void openSite(siteOf(rest[0]));
}

function found(box: HTMLElement, words: string[]): HTMLElement[] {
  const link = links.find((item) => item.dataset.target === box.id);
  if (!link || link.hidden) return [];
  const pageName = link.textContent ?? '';
  const hits: HTMLElement[] = [];
  for (const spot of box.querySelectorAll<HTMLElement>('.row, .group')) {
    if (spot.closest('.list') || spot.matches('.row[hidden]')) continue;
    const isGroup = spot.classList.contains('group');
    const name = spot.querySelector<HTMLElement>(isGroup ? '.group-title' : '.row-title')?.textContent?.trim();
    if (!name) continue;
    const text = `${name} ${pageName} ${isGroup ? '' : spot.querySelector('.row-hint')?.textContent ?? ''}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) continue;
    const line = make('button', 'row found-row');
    line.type = 'button';
    line.append(make('span', 'row-title', name), make('span', 'amount', pageName));
    line.addEventListener('click', () => {
      find.value = '';
      history.replaceState(null, '', `#${box.id}`);
      reveal(spot);
    });
    hits.push(line);
  }
  return hits;
}

function runFind(): void {
  const words = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (shown) shown.hidden = words.length > 0;
  results.hidden = words.length === 0;
  if (!words.length) return;
  const hits = pages.flatMap((box) => found(box, words));
  const list = make('div', 'card');
  list.append(...hits);
  results.replaceChildren(make('h2', 'section-title', hits.length ? W.findCount(hits.length) : W.findNone), ...(hits.length ? [list] : []));
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function endFind(): void {
  if (!find.value) return;
  find.value = '';
  runFind();
}

find.addEventListener('input', runFind);
find.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') endFind();
  else if (event.key === 'Enter') results.querySelector<HTMLButtonElement>('.found-row')?.click();
});
for (const link of links) {
  link.addEventListener('click', () => {
    endFind();
    if (location.hash === `#${link.dataset.target}` && shown?.id !== link.dataset.target) route();
  });
}
window.addEventListener('hashchange', () => {
  endFind();
  route();
});

route();

if (api) {
  let routed = false;
  api.onChange(render);
  void api.get().then((first) => {
    if (first && !current()) render(first);
    if (!routed && location.hash.length > 1 && shown?.id !== location.hash.slice(1)) route();
    routed = true;
  });
}
