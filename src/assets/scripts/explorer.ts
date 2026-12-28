// Keyboard of the explorer and of documents, and scrolling of the columns. It runs once; the listeners live as long as the tab.
import { navigate } from 'astro:transitions/client';

// holding an arrow must not ask for one page per key
const DELAY_MS = 120;

let wanted = ''; // page picked with the arrows that is not on screen yet
let timer = 0;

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

  wanted = next.pathname;
  timer = window.setTimeout(() => navigate(next.pathname), DELAY_MS);
}

document.addEventListener('keydown', (e) => {
  const main = document.querySelector<HTMLElement>('main.cols, main.document');
  const target = e.target as Element;
  if (!main || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  // the chat has its own keys
  if (target.closest('.chat')) return;
  // a document scrolls natively: only going up. In code and tables ← scrolls sideways
  const doc = main.matches('.document');
  if (doc && e.key !== 'ArrowLeft' && e.key !== 'Escape') return;
  // in a field the keys type, and in the right column the arrows scroll
  if (target.closest(doc ? 'input, textarea, select, pre, .table-box' : 'input, textarea, select, summary, #view')) return;

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // on a phone the arrows scroll the page
    if (matchMedia('(max-width: 720px)').matches) return;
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

// the content column: each history entry remembers it, for back, forward and reload.
// On phones and in documents the page scrolls, and Astro remembers that
const view = () => document.getElementById('view');
let shown = location.pathname; // page on screen: the URL changes before the new one arrives

function restore(top: number | undefined = history.state?.top) {
  // instant: the column scrolls smoothly by default
  if (top !== undefined) view()?.scrollTo({ top, behavior: 'instant' });
}

document.addEventListener('scrollend', (e) => {
  const column = view();
  if (!history.state || location.pathname !== shown || !column || e.target !== column) return;
  history.replaceState({ ...history.state, top: column.scrollTop }, '');
}, true);

// between anchors of one page Astro only changes the URL, without swapping
addEventListener('popstate', (e) => {
  if (e.state && location.pathname === shown) restore(e.state.top ?? 0);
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

document.addEventListener('astro:page-load', () => {
  reveal();
  restore(); // after a reload, or once the images are in
});
