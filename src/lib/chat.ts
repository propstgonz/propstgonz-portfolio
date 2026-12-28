// What the chat does on the server, apart from talking to the backend: which pages and
// links an answer may point to, and how the answer becomes events for the browser.
import { marked } from 'marked';
import type { Site } from './backend';
import { pagePaths, postItems, projectItems } from './items.ts';
import { renderChat } from './render.ts';

export interface Card {
  href: string;
  title: string;
  text?: string;
  image?: string;
}
/** A page of the site, with the language its texts are written in */
export type Page = Card & { lang: 'en' | 'es' };

/** Every page the assistant may recommend, by its path. */
export function siteIndex({ content, projects, posts }: Site): Map<string, Page> {
  const known = new Map<string, Omit<Page, 'href'>>();
  for (const { id, label, summary, image } of projectItems(projects)) {
    const path = `/projects/${encodeURIComponent(id)}`;
    known.set(path, { title: label, text: summary, image, lang: 'en' });
    known.set(`${path}/docs`, { title: `${label} docs`, text: summary, image, lang: 'en' });
  }
  for (const { id, label, summary, image } of postItems(posts ?? []))
    known.set(`/posts/${encodeURIComponent(id)}`, { title: label, text: summary, image, lang: 'es' });
  for (const { id, name, role } of content.rigs)
    known.set(`/rigs/${encodeURIComponent(id)}`, { title: name, text: role, lang: 'en' });

  return new Map(
    pagePaths(projects, posts ?? [], content.rigs).map((href) => [
      href,
      // the rest are the sections
      { href, ...(known.get(href) ?? { title: href === '/' ? 'about me' : href.slice(1), lang: 'en' }) },
    ]),
  );
}

/**
 * The address a link of an answer may have: a page of this site, or an external address
 * that is written in the content. Anything else gets none.
 */
export function allowedLink(site: Site, origin = 'https://propstgonz.baronette.es') {
  const index = siteIndex(site);
  const { socials, tools, links } = site.content;
  const external = new Set(
    [
      ...site.projects.flatMap((p) => [p.repo, p.extraRepo, p.live]),
      ...[...socials, ...tools, ...links.flatMap((category) => category.items)].map((l) => l.href),
    ].flatMap((href) => (href && /^(https?|mailto):/i.test(href) && URL.canParse(href) ? [new URL(href).href] : [])),
  );

  return (href: string): string | undefined => {
    if (!URL.canParse(href, origin)) return;
    const url = new URL(href, origin);
    // a path or a whole address: "projects" or "#top" are neither
    if (url.origin === origin && /^(\/|https?:\/\/)/i.test(href)) {
      const path = url.pathname.replace(/(?<=.)\/+$/, '');
      if (index.has(path)) return path;
    }
    if (/^(https?|mailto):/i.test(href) && external.has(url.href)) return url.href;
  };
}

/** The cards of the pages an answer refers to; a project and its docs are one. */
export function cardsOf(index: Map<string, Page>, refs: unknown): Page[] {
  const paths = new Set(Array.isArray(refs) ? (refs as string[]) : []);
  return [...paths].flatMap((path) => {
    const page = index.get(path);
    return !page || (path.endsWith('/docs') && paths.has(path.slice(0, -5))) ? [] : [page];
  });
}

/** The cards in the visitor's language, where a translation is already there. */
export async function translateCards(
  pages: Page[],
  lang: string,
  translate: (segments: { text: string; lang: string }[]) => Promise<(string | null)[] | null>,
): Promise<Card[]> {
  const cards: Card[] = pages.map(({ lang: _, ...card }) => card);
  const target = lang.split('-')[0];
  const wanted = pages.flatMap((page, i) =>
    page.lang === target
      ? []
      : (['title', 'text'] as const).flatMap((key) =>
          page[key] ? [{ i, key, segment: { text: page[key], lang: page.lang } }] : [],
        ),
  );
  if (!wanted.length) return cards;

  const texts = await translate(wanted.map((w) => w.segment)).catch(() => null);
  wanted.forEach(({ i, key }, n) => {
    const text = texts?.[n];
    if (text) cards[i][key] = text;
  });
  return cards;
}

/**
 * The answer grows, so it is rendered block by block: each call gives the blocks whose
 * HTML changed since the last one. A block that is gone comes back empty.
 */
export function blockChanges(render: (markdown: string) => string) {
  const sources: string[] = [];
  const sent: string[] = [];

  return (markdown: string) => {
    const tokens = marked.lexer(markdown);
    // [text][1] needs its definition, which may be in any other block
    const definitions = tokens.flatMap((t) => (t.type === 'def' ? [t.raw.trim()] : [])).join('\n');
    const blocks = tokens
      .filter((t) => t.type !== 'space' && t.type !== 'def')
      .map((t) => `${definitions}\n\n${t.raw}`);

    const changed: { i: number; html: string }[] = [];
    for (let i = 0; i < Math.max(blocks.length, sources.length); i++) {
      const source = blocks[i] ?? '';
      if (source === sources[i]) continue;
      sources[i] = source;
      const html = source && render(source);
      if (html !== sent[i]) changed.push({ i, html: (sent[i] = html) });
    }
    return changed;
  };
}

/** The values of a stream of NDJSON: a line, or a character, may arrive split. */
export function ndjson() {
  const decoder = new TextDecoder();
  let rest = '';

  return (chunk: Uint8Array): unknown[] => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop()!;
    return lines.filter((line) => line.trim()).map((line) => JSON.parse(line));
  };
}

export type Ending =
  | { end: true; basis: string; refs: string[]; truncated: boolean }
  | { error: string };

/** Puts together the answer of the backend as it arrives. */
export function answerReader(allowed: (href: string) => string | undefined) {
  const read = ndjson();
  const changes = blockChanges((markdown) => renderChat(markdown, allowed));
  let text = '';

  return {
    /** Takes a piece; says how the answer ended, if it did */
    read(chunk: Uint8Array): Ending | undefined {
      for (const line of read(chunk) as ({ text: string } | Ending)[]) {
        if (!('text' in line)) return line;
        text += line.text;
      }
    },
    changes: () => changes(text),
    text: () => text,
  };
}

export const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;
