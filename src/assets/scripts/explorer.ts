// Keyboard and scrolling of the columns. It runs once; the listeners live as long as the tab.
import { navigate } from 'astro:transitions/client';

// holding an arrow must not ask for one page per key
const DELAY_MS = 120;

let wanted = ''; // page picked with the arrows that is not on screen yet
let timer = 0;
let quiet = 0; // until when scrolling the documentation must not move the mark

const list = () => [...document.querySelectorAll<HTMLAnchorElement>('.now .items a')];

function mark(link?: HTMLAnchorElement) {
  if (!link) return;
  for (const a of list()) {
    if (a === link) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
}

const reveal = () =>
  document.querySelector('.now [aria-current]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });

function forget() {
  clearTimeout(timer);
  wanted = '';
}

function choose(step: 1 | -1) {
  const links = list();
  const at = links.findIndex((a) => a.hasAttribute('aria-current'));
  const next = links[Math.max(0, Math.min(links.length - 1, at + step))];
  if (!next || next === links[at]) return;
  forget();
  mark(next);
  next.scrollIntoView({ block: 'nearest' });

  if (next.hash.startsWith('#doc-')) {
    quiet = Date.now() + 700;
    document.querySelector(next.hash)?.scrollIntoView();
  } else {
    wanted = next.pathname;
    timer = window.setTimeout(() => navigate(next.pathname), DELAY_MS);
  }
}

document.addEventListener('keydown', (e) => {
  const main = document.querySelector<HTMLElement>('main.cols');
  const target = e.target as Element;
  if (!main || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  // in a field the keys type, and in the right column the arrows scroll
  if (target.closest('input, textarea, select, summary, #view')) return;

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // on a phone the list is hidden outside /: the arrows scroll the content instead,
    // which only happens with the focus on it
    if (!list()[0]?.checkVisibility()) return document.getElementById('view')?.focus({ preventScroll: true });
    e.preventDefault();
    return choose(e.key === 'ArrowDown' ? 1 : -1);
  }

  let url: string | undefined;
  if (e.key === 'ArrowRight' || (e.key === 'Enter' && !target.closest('a, button'))) url = main.dataset.enter;
  if (e.key === 'ArrowLeft' || e.key === 'Escape') url = main.dataset.up;
  if (!url) return;
  e.preventDefault();
  forget();
  navigate(url);
});

document.addEventListener('click', forget);

// each column keeps its scroll, also when the middle one becomes the left one
const scrolls = new Map<string, number>();
const columns = () => document.querySelectorAll<HTMLElement>('[data-col]');

// the content column: each history entry remembers it, for back, forward and reload
const scrollers = () => [...document.querySelectorAll('#main, #view')]; // on a phone, / scrolls #main
let shown = location.pathname; // page on screen: the URL changes before the new one arrives

function restore(tops: number[] | undefined = history.state?.tops) {
  // instant: the column scrolls smoothly by default
  if (tops) scrollers().forEach((el, i) => el.scrollTo({ top: tops[i], behavior: 'instant' }));
}

document.addEventListener('scrollend', (e) => {
  if (!history.state || location.pathname !== shown || !scrollers().includes(e.target as Element)) return;
  history.replaceState({ ...history.state, tops: scrollers().map((el) => el.scrollTop) }, '');
}, true);

// between anchors of one page Astro only changes the URL, without swapping
addEventListener('popstate', (e) => {
  if (e.state && location.pathname === shown) restore(e.state.tops ?? [0, 0]);
});

document.addEventListener('astro:before-swap', () => {
  for (const col of columns()) scrolls.set(col.dataset.col!, col.scrollTop);
});

document.addEventListener('astro:after-swap', () => {
  for (const col of columns()) col.scrollTop = scrolls.get(col.dataset.col!) ?? 0;
  reveal();
  shown = location.pathname;
  restore();
  // the arrows may already be further down than the page that just arrived
  if (wanted === location.pathname) wanted = '';
  else if (wanted) mark(list().find((a) => a.pathname === wanted));
});

// in the documentation the mark follows what is being read
document.addEventListener('astro:page-load', () => {
  reveal();
  restore(); // after a reload, or once the images are in
  const view = document.getElementById('view');
  const index = list().filter((a) => a.hash.startsWith('#doc-'));
  if (!view || !index.length) return;

  view.addEventListener('scroll', () => {
    if (Date.now() < quiet) return;
    const line = view.getBoundingClientRect().top + 160;
    const read = index.filter((a) => (document.querySelector(a.hash)?.getBoundingClientRect().top ?? line) < line);
    mark(read.at(-1) ?? index[0]);
  }, { passive: true });
});
