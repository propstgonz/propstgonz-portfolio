// The assistant in the browser. Loaded by components/Chat.astro the first time it is wanted.
// The conversation lives here and in sessionStorage: it ends with the tab.
import type { Card } from '../../lib/chat';

const KEY = 'propstgonz-chat';
// what the backend is sent, and what /api/chat accepts
const MAX_MESSAGES = 12;
const MAX_CHARS = 4000;
const MAX_BYTES = 64 * 1024;

interface Turn {
  role: 'user' | 'assistant';
  /** Markdown, or what arrived as plain text if it was stopped */
  text: string;
  html?: string;
  basis?: string;
  truncated?: boolean;
  cards?: Card[];
}

function stored(): { open: boolean; turns: Turn[] } {
  try {
    const { open, turns } = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    const good = Array.isArray(turns) && turns.every((t) => typeof t?.text === 'string' && /^(user|assistant)$/.test(t.role));
    return { open: open === true, turns: good ? turns : [] };
  } catch {
    return { open: false, turns: [] };
  }
}

const state = stored();
let busy: AbortController | null = null;
// not set while the module is only preloaded
let root: HTMLElement | undefined;
const mounted = new WeakSet<HTMLElement>();
const phone = matchMedia('(max-width: 720px)');

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // full or blocked: the conversation lasts as long as the page
  }
}

const find = <T extends HTMLElement = HTMLElement>(selector: string) => root!.querySelector<T>(selector)!;
const text = (key: string) => root!.dataset[key] ?? '';

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', content = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = content;
  return el;
}

/** Changes the list, and follows its end only if the visitor was already there. */
function follow(change: () => void) {
  const box = find('.chat-scroll');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  change();
  if (atEnd) box.scrollTop = box.scrollHeight;
}

/** Pages with a text as rows, like the lists of the site; the sections as small links. */
function cardList(cards: Card[]) {
  const rows = make('ul', 'rows');
  const links = make('p', 'chat-links');
  for (const card of cards) {
    const link = make('a');
    link.href = card.href;
    if (!card.text) {
      link.textContent = card.title;
      links.append(link);
      continue;
    }
    if (card.image) {
      const box = make('span', card.image.startsWith('/icons/') ? 'th logo' : 'th');
      const image = make('img');
      image.src = card.image;
      image.alt = '';
      box.append(image);
      link.append(box);
    }
    const words = make('div');
    words.append(make('b', '', card.title), make('p', '', card.text));
    link.append(words);
    const item = make('li');
    item.append(link);
    rows.append(item);
  }
  return [rows, links].filter((list) => list.childElementCount);
}

/** Under an answer: where it comes from, and the pages it mentions. */
function footnotes(turn: Turn) {
  const notes: HTMLElement[] = [];
  const origin = turn.basis && text(`t${turn.basis[0].toUpperCase()}${turn.basis.slice(1)}`);
  if (origin) notes.push(make('p', 'chat-origin', origin));
  if (turn.truncated) notes.push(make('p', 'chat-cut', text('tCut')));
  return [...notes, ...cardList(turn.cards ?? [])];
}

function turnElement(turn: Turn) {
  const el = make('div', `chat-turn ${turn.role}`);
  if (turn.role === 'user') {
    el.textContent = turn.text;
    return el;
  }
  const answer = make('div', 'prose chat-answer');
  // our server wrote it, and it is read from our own key
  if (turn.html) answer.innerHTML = turn.html;
  else answer.textContent = turn.text;
  el.append(answer, ...footnotes(turn));
  return el;
}

function toEnd() {
  const box = find('.chat-scroll');
  box.scrollTop = box.scrollHeight;
}

function paint() {
  find('.chat-log').replaceChildren(...state.turns.map(turnElement));
  find('.chat-suggest').hidden = state.turns.length > 0;
}

function setBusy(on: boolean) {
  // the translation of the page waits while an answer is arriving
  root!.toggleAttribute('data-busy', on);
  find('.chat-log').setAttribute('aria-busy', String(on));
  find('[data-send]').hidden = on;
  find('[data-stop]').hidden = !on;
}

/** The last messages, without the questions that got no answer. */
function request() {
  const messages = state.turns
    .filter((t, i) => t.text && (t.role === 'assistant' || i === state.turns.length - 1 || state.turns[i + 1].role === 'assistant'))
    .slice(-MAX_MESSAGES)
    .map((t) => ({ role: t.role, text: t.text.slice(0, MAX_CHARS) }));

  const body = () => JSON.stringify({ messages, lang: document.documentElement.lang, page: location.pathname });
  while (messages.length > 1 && (messages[0].role !== 'user' || new Blob([body()]).size > MAX_BYTES)) messages.shift();
  return body();
}

/** The events of the answer, however the pieces are cut. */
async function* events(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (rest + decoder.decode(value, { stream: true })).split('\n\n');
    rest = parts.pop()!;
    for (const part of parts) if (part.startsWith('data: ')) yield JSON.parse(part.slice(6));
  }
}

function failure(code: string) {
  const box = make('div', 'chat-error');
  const message = code === 'limit' ? text('tLimit') : code === 'busy' ? text('tBusy') : text('tUnavailable');
  const retry = make('button', 'btn-secondary', text('tRetry'));
  retry.type = 'button';
  retry.addEventListener('click', () => {
    if (busy) return;
    box.remove();
    find('textarea').focus();
    answer();
  });
  box.append(make('p', '', message), retry);
  return box;
}

/** Asks for the answer to the last question and shows it as it arrives. */
async function answer() {
  const controller = (busy = new AbortController());
  const turn: Turn = { role: 'assistant', text: '' };
  const element = turnElement(turn);
  const blocks = element.querySelector<HTMLElement>('.chat-answer')!;
  const wait = make('span', 'chat-wait');
  wait.setAttribute('aria-hidden', 'true');
  element.append(wait);
  const body = request();
  setBusy(true);
  follow(() => find('.chat-log').append(element));

  let code = 'unavailable';
  let done = false;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal,
    });
    if (!res.ok || !res.body) code = (await res.json()).error;
    else
      for await (const data of events(res.body)) {
        if (data.error) break;
        follow(() => {
          wait.remove();
          if (data.end) {
            Object.assign(turn, { basis: data.basis, truncated: data.truncated, cards: data.cards, text: data.text });
            element.append(...footnotes(turn));
            done = true;
          } else {
            while (blocks.children.length <= data.i) blocks.append(make('div'));
            blocks.children[data.i].innerHTML = data.html;
            turn.text = blocks.textContent ?? '';
          }
          turn.html = blocks.innerHTML;
          // kept from the first block on, so a reload doesn't lose it
          if (!state.turns.includes(turn)) state.turns.push(turn);
        });
      }
  } catch {
    // stopped, or the network failed
  }

  // a new conversation was started meanwhile
  if (busy !== controller) return;
  busy = null;
  wait.remove();
  setBusy(false);
  // stopped: what had arrived stays
  if (!done && !controller.signal.aborted) {
    state.turns = state.turns.filter((t) => t !== turn);
    follow(() => element.replaceWith(failure(code)));
  } else if (!state.turns.includes(turn)) element.remove();
  save();
}

function ask(question: string) {
  if (busy || !question.trim()) return false;
  root!.querySelector('.chat-error')?.remove();
  const turn: Turn = { role: 'user', text: question.trim() };
  state.turns.push(turn);
  save();
  find('.chat-suggest').hidden = true;
  find('.chat-log').append(turnElement(turn));
  toEnd();
  answer();
  return true;
}

function grow() {
  const input = find<HTMLTextAreaElement>('textarea');
  input.style.height = 'auto';
  // the border is not part of scrollHeight
  if (input.value) input.style.height = `${input.scrollHeight + 2}px`;
}

// only the panel of a phone covers the page
function modal() {
  if (phone.matches) find('.chat-panel').setAttribute('aria-modal', 'true');
  else find('.chat-panel').removeAttribute('aria-modal');
}

function show(open: boolean) {
  state.open = open;
  save();
  find('.chat-panel').hidden = !open;
  find('.chat-open').setAttribute('aria-expanded', String(open));
  modal();
}

function close() {
  show(false);
  find('.chat-open').focus();
}

async function copy(button: HTMLElement) {
  try {
    await navigator.clipboard.writeText(button.closest('.code')!.querySelector('pre')!.textContent!);
    button.textContent = text('tCopied');
  } catch {
    button.textContent = text('tFailed');
  }
  setTimeout(() => (button.textContent = text('tCopy')), 1500);
}

function mount() {
  const input = find<HTMLTextAreaElement>('textarea');
  const form = find<HTMLFormElement>('form');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return busy.abort();
    if (ask(input.value)) {
      input.value = '';
      grow();
    }
  });
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => {
    // 229: the Enter that ends a composition, in Safari
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    // Enter never stops an answer
    if (!busy) form.requestSubmit();
  });

  root!.addEventListener('keydown', (e) => {
    if (find('.chat-panel').hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      return close();
    }
    if (e.key !== 'Tab' || !phone.matches) return;
    const inside = [...find('.chat-panel').querySelectorAll<HTMLElement>('button, a[href], textarea')].filter((el) => el.offsetParent);
    const [first, last] = [inside[0], inside.at(-1)!];
    if (document.activeElement !== (e.shiftKey ? first : last)) return;
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  });

  root!.addEventListener('click', (e) => {
    const target = e.target as Element;
    const button = target.closest<HTMLElement>('button');
    if (button?.matches('[data-copy]')) {
      // Document.astro has its own listener on the document: not twice
      e.stopPropagation();
      copy(button);
    } else if (button?.matches('[data-ask]')) {
      input.focus();
      ask(button.textContent!);
    } else if (button?.matches('[data-close]')) close();
    else if (button?.matches('[data-new]')) {
      busy?.abort();
      busy = null;
      setBusy(false);
      state.turns = [];
      save();
      paint();
      input.focus();
    }

    // on a phone the panel would hide the page just asked for
    const link = target.closest('a');
    if (link && link.origin === location.origin && phone.matches && !e.ctrlKey && !e.metaKey && !e.shiftKey) show(false);
  });
}

export function open(element: HTMLElement, focus = true) {
  root = element;
  const fresh = !mounted.has(element);
  if (fresh) {
    mounted.add(element);
    mount();
    paint();
  }
  show(true);
  // only once it is visible does it have a height to scroll
  if (fresh) toEnd();
  if (focus) find('textarea').focus();
}

// Astro moves the block to the new page, and a moved element forgets its scroll and focus
let scrolled = 0;
let focused: HTMLElement | null = null;
document.addEventListener('astro:before-swap', () => {
  if (!root) return;
  scrolled = find('.chat-scroll').scrollTop;
  focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
});
document.addEventListener('astro:after-swap', () => {
  // not there after a change of language: the new block paints itself
  if (!root?.isConnected) return;
  find('.chat-scroll').scrollTop = scrolled;
  focused?.focus({ preventScroll: true });
});

addEventListener('pagehide', save);
phone.addEventListener('change', () => root && modal());

// the keyboard of a phone covers the page without making it shorter
const viewport = window.visualViewport;
const fit = () => {
  root?.style.setProperty('--vv', `${viewport!.height}px`);
  root?.style.setProperty('--vt', `${viewport!.offsetTop}px`);
};
viewport?.addEventListener('resize', fit);
viewport?.addEventListener('scroll', fit);
