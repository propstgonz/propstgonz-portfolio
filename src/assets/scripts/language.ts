// Translations: asks again for a page that arrived untranslated and swaps it in, and
// the picker of the footer. It runs once; the listeners live as long as the tab.
import { navigate } from 'astro:transitions/client';
import { LANG_COOKIE } from '../../lib/languages';

const SAY_MS = 4000;

// the translation being waited for
let waiting: AbortController | undefined;

const picker = () => document.querySelector<HTMLSelectElement>('select[data-lang]');
const nameOf = (lang: string) =>
  [...(picker()?.options ?? [])].find((o) => o.value === lang)?.textContent ?? lang;

/** The visitor is in the middle of something: a new page would lose it. */
const busy = () =>
  !!document.querySelector('[data-busy]') ||
  [...document.querySelectorAll<HTMLInputElement>('input, textarea')].some(
    (f) => !['button', 'submit', 'hidden', 'checkbox', 'radio'].includes(f.type) && f.value !== '',
  );

function pill(text: string, pulse = false) {
  document.querySelector('.lang-pill')?.remove();
  const el = document.createElement('div');
  el.className = pulse ? 'lang-pill busy' : 'lang-pill';
  el.setAttribute('role', 'status');
  // above the consent banner, which takes no room when closed
  el.style.bottom = `${(document.getElementById('consent-banner')?.offsetHeight ?? 0) + 12}px`;
  document.body.append(el);
  // after it is in the page, or screen readers say nothing
  el.textContent = text;
  return el;
}

function drop() {
  waiting?.abort();
  waiting = undefined;
  document.querySelector('.lang-pill')?.remove();
}

/** This same page, translated; null if it cannot be done now. */
async function ask(signal: AbortSignal): Promise<Document | null> {
  try {
    const res = await fetch(location.pathname + location.search, { headers: { 'X-Translate': '1' }, signal });
    // 204: not translated. A missing page is a page too
    if (res.status !== 200 && res.status !== 404) return null;
    return new DOMParser().parseFromString(await res.text(), 'text/html');
  } catch {
    return null;
  }
}

/** Puts in the page already received, without another request or another visit. */
async function swap(page: Document) {
  page.querySelectorAll('noscript').forEach((el) => el.remove());
  // the visit that was counted is the one on screen
  const visit = document.querySelector<HTMLMetaElement>('meta[name=visit]')?.content;
  if (visit) page.querySelector('meta[name=visit]')?.setAttribute('content', visit);

  const { hash, pathname, search } = location;
  const top = scrollY;
  const column = document.getElementById('view')?.scrollTop ?? 0;

  document.addEventListener(
    'astro:before-preparation',
    (e) => {
      e.loader = async () => {
        e.newDocument = page;
      };
    },
    { once: true },
  );
  document.addEventListener(
    'astro:after-swap',
    () => {
      if (hash) history.replaceState(history.state, '', pathname + search + hash);
      scrollTo({ top, behavior: 'instant' });
      document.getElementById('view')?.scrollTo({ top: column, behavior: 'instant' });
    },
    { once: true },
  );
  // without the hash: with it Astro only moves to the anchor, and swaps nothing
  await navigate(pathname + search, { history: 'replace' });
}

// going somewhere else: that page is not this one
document.addEventListener('astro:before-preparation', drop);

// What stays from page to page would stay in the old language. The avatar keeps its video
document.addEventListener('astro:before-swap', (e) => {
  if (e.newDocument.documentElement.lang === document.documentElement.lang) return;
  for (const el of e.newDocument.querySelectorAll('[data-astro-transition-persist]:not(:has(video))')) {
    el.removeAttribute('data-astro-transition-persist');
  }
});

document.addEventListener('astro:page-load', async () => {
  const lang = document.documentElement.dataset.untranslated;
  if (!lang || busy()) return;
  drop();
  const request = (waiting = new AbortController());
  pill(nameOf(lang), true);
  const page = await ask(request.signal);
  if (request.signal.aborted) return;
  drop();
  // typed something while waiting: the next page comes translated
  if (page && !busy()) await swap(page);
});

document.addEventListener('change', async (e) => {
  const select = (e.target as Element).closest<HTMLSelectElement>('select[data-lang]');
  if (!select) return;
  const before = [...select.options].find((o) => o.defaultSelected)?.value ?? 'original';
  const cookie = (value: string, age = 365 * 24 * 60 * 60) =>
    (document.cookie = `${LANG_COOKIE}=${value}; Max-Age=${age}; Path=/; SameSite=Lax; Secure`);
  const previous = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${LANG_COOKIE}=`))
    ?.split('=')[1];

  cookie(select.value);
  drop();
  const request = (waiting = new AbortController());
  if (select.value !== 'original') pill(nameOf(select.value), true);
  const page = await ask(request.signal);
  if (request.signal.aborted) return;
  drop();

  // a page still marked was not translated: the lookup alone answered
  if (page && !page.documentElement.dataset.untranslated) {
    await swap(page);
    picker()?.focus({ preventScroll: true });
    return;
  }
  if (previous) cookie(previous);
  else cookie('', 0);
  select.value = before;
  const el = pill(select.closest<HTMLElement>('[data-t-failed]')!.dataset.tFailed!);
  setTimeout(() => el.remove(), SAY_MS);
});
