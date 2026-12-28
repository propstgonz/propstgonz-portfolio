// Cuts a finished page into the texts to translate, and writes their translations in
// their place. The result is spliced into the original string: what is not translated
// stays byte for byte. No network here.
import { parseDocument } from 'htmlparser2';

type Document = ReturnType<typeof parseDocument>;
type Node = Document['children'][number];
type Element = Extract<Node, { attribs: unknown }>;

interface Edit {
  start: number;
  end: number;
  value: string;
}

/** An element inside a segment: `<1>…</1>`, `<x2>…</x2>` or `<3/>` */
interface Tag {
  kind: 'pair' | 'opaque' | 'void';
  start: number;
  end: number;
  /** Length of the opening and closing tags, for a pair */
  open: number;
  close: number;
}

export interface Segment {
  text: string;
  /** The language it is written in */
  lang: string;
  start: number;
  end: number;
  /** The element that says the language */
  from?: Element;
  /** For a run of inline content; an attribute has none */
  tags?: Tag[];
  /** Quote around an attribute's value in the source */
  quote?: string;
}

const INLINE = new Set([
  'a', 'strong', 'em', 'b', 'i', 'span', 'code', 'kbd', 'time', 'small', 'sub', 'sup',
  'mark', 'del', 's', 'u', 'abbr', 'q', 'br', 'wbr', 'img', 'samp', 'var',
]);
const VOID = new Set(['br', 'wbr', 'img']);
const OPAQUE = new Set(['code', 'kbd', 'pre', 'samp', 'var']);
const IGNORED = new Set(['script', 'style', 'svg']);
const METAS = new Set(['description', 'og:title', 'og:description', 'og:image:alt']);
const LETTER = /\p{L}/u;
// white space of HTML: a non-breaking space is part of the text
const SPACES = /[\t\n\f\r ]+/g;
const TAG_LIKE = /<\/?x?\d+\/?>/;
// quoted values may hold a ">"
const OPEN_TAG = /<(?:"[^"]*"|'[^']*'|[^"'>])*>/y;
const ATTRIBUTE = /\s([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const isElement = (node: Node): node is Element => 'attribs' in node;
const collapse = (text: string) => text.replace(SPACES, ' ').replace(/^ | $/g, '');
const base = (lang: string) => lang.split('-')[0].toLowerCase();
const opaque = (el: Element) => OPAQUE.has(el.name) || el.attribs.translate === 'no';

const textOf = (node: Node): string =>
  node.type === 'text' ? node.data : isElement(node) ? node.children.map(textOf).join('') : '';

function openTag(html: string, el: Element): string {
  OPEN_TAG.lastIndex = el.startIndex!;
  return OPEN_TAG.exec(html)?.[0] ?? '';
}

function closeTag(html: string, el: Element): string {
  const source = html.slice(el.startIndex!, el.endIndex! + 1);
  return new RegExp(`</${el.name}\\s*>$`, 'i').exec(source)?.[0] ?? '';
}

/** May be part of a segment: inline all the way down, and properly closed. */
function isInline(html: string, node: Node): boolean {
  if (node.type === 'text') return true;
  if (!isElement(node) || !INLINE.has(node.name)) return false;
  return VOID.has(node.name) || (closeTag(html, node) !== '' && node.children.every((c) => isInline(html, c)));
}

/** Where the value of an attribute is in the source, quotes left out. */
function attribute(html: string, el: Element, name: string) {
  for (const match of openTag(html, el).matchAll(ATTRIBUTE)) {
    const raw = match[2];
    if (match[1].toLowerCase() !== name || raw === undefined) continue;
    const quote = raw[0] === '"' || raw[0] === "'" ? raw[0] : '';
    const start = el.startIndex! + match.index + match[0].length - raw.length + quote.length;
    return { start, end: start + raw.length - 2 * quote.length, quote };
  }
}

function language(el: Element | null): { lang: string; from?: Element } {
  for (let node = el; node && isElement(node); node = node.parent as Element | null) {
    if (node.attribs.lang) return { lang: node.attribs.lang, from: node };
  }
  return { lang: 'en' };
}

/** The texts of a page that are not written in `target`. */
export function extract(html: string, target: string) {
  const dom = parseDocument(html, { withStartIndices: true, withEndIndices: true });
  const segments: Segment[] = [];

  const add = (el: Element | null, segment: Omit<Segment, 'lang' | 'from'>) => {
    const written = language(el);
    if (base(written.lang) !== base(target)) segments.push({ ...segment, ...written });
  };

  function attributes(el: Element) {
    const meta = el.name === 'meta' && METAS.has(el.attribs.name ?? el.attribs.property);
    for (const [name, value] of Object.entries(el.attribs)) {
      const translated =
        ['alt', 'title', 'aria-label', 'placeholder'].includes(name) ||
        name.startsWith('data-t-') ||
        (meta && name === 'content');
      const text = collapse(value);
      if (!translated || !LETTER.test(text)) continue;
      const at = attribute(html, el, name);
      if (at) add(el, { text, ...at });
    }
  }

  function segment(run: Node[], parent: Element | null) {
    const tags: Tag[] = [];
    let literal = false;
    const write = (node: Node): string => {
      if (node.type === 'text') {
        literal ||= TAG_LIKE.test(node.data);
        return node.data;
      }
      const el = node as Element;
      // only a hint for long names
      if (el.name === 'wbr') return '';
      const kind = VOID.has(el.name) ? 'void' : opaque(el) ? 'opaque' : 'pair';
      const n = tags.push({
        kind,
        start: el.startIndex!,
        end: el.endIndex! + 1,
        open: openTag(html, el).length,
        close: closeTag(html, el).length,
      });
      if (kind === 'void') return `<${n}/>`;
      if (kind === 'opaque') return `<x${n}>${textOf(el)}</x${n}>`;
      return `<${n}>${el.children.map(write).join('')}</${n}>`;
    };

    const text = collapse(run.map(write).join(''));
    // text that looks like a tag could not be told apart from one
    if (literal) return;

    // the white space around the segment stays in the page
    const source = (node: Node) => html.slice(node.startIndex!, node.endIndex! + 1);
    const blank = (node: Node) => node.type === 'text' && !collapse(node.data);
    const nodes = run.slice(run.findIndex((n) => !blank(n)), run.findLastIndex((n) => !blank(n)) + 1);
    const first = nodes[0];
    const last = nodes.at(-1)!;
    const before = first.type === 'text' ? /^[\t\n\f\r ]*/.exec(source(first))![0].length : 0;
    const after = last.type === 'text' ? /[\t\n\f\r ]*$/.exec(source(last))![0].length : 0;
    add(parent, { text, start: first.startIndex! + before, end: last.endIndex! + 1 - after, tags });
  }

  function walk(nodes: Node[], parent: Element | null) {
    let run: Node[] = [];
    const flush = () => {
      if (run.some((n) => n.type === 'text' && LETTER.test(n.data))) segment(run, parent);
      // no text of its own: each element by itself
      else for (const node of run) if (isElement(node)) visit(node);
      run = [];
    };
    for (const node of nodes) {
      if (isInline(html, node)) run.push(node);
      else {
        flush();
        if (isElement(node)) visit(node);
      }
    }
    flush();
  }

  function visit(el: Element) {
    if (!opaque(el) && !IGNORED.has(el.name) && el.name !== 'textarea') walk(el.children, el);
  }

  // attributes are everywhere, also inside segments and on the textarea
  function scan(nodes: Node[]) {
    for (const node of nodes) {
      if (!isElement(node) || node.attribs.translate === 'no' || IGNORED.has(node.name)) continue;
      attributes(node);
      scan(node.children);
    }
  }

  scan(dom.children);
  walk(dom.children, null);
  const root = dom.children.find((n): n is Element => isElement(n) && n.name === 'html');
  return { target, segments, root };
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c]);

/** The source between two points, with the edits that fall inside. Edits are sorted. */
function splice(html: string, edits: Edit[], from: number, to: number): string {
  let out = '';
  let at = from;
  for (const edit of edits) {
    if (edit.start < at || edit.end > to) continue;
    out += html.slice(at, edit.start) + edit.value;
    at = edit.end;
  }
  return out + html.slice(at, to);
}

/** A translated run back to HTML; null if its tags are not exactly the ones sent. */
function rebuild(html: string, edits: Edit[], tags: Tag[], translation: string): string | null {
  const used = new Set<number>();
  const open: number[] = [];
  // closing tag of the opaque element being skipped: its content is the original one
  let skipping: string | undefined;
  let out = '';

  for (const [i, part] of translation.split(/(<\/?x?\d+\/?>)/).entries()) {
    if (skipping) {
      if (part === skipping) skipping = undefined;
    } else if (i % 2 === 0) {
      out += escape(part);
    } else {
      const [, closing, x, number, selfClosing] = /^<(\/?)(x?)(\d+)(\/?)>$/.exec(part)!;
      const n = Number(number);
      const tag = tags[n - 1];
      if (!tag) return null;
      if (closing) {
        if (x || selfClosing || open.pop() !== n) return null;
        out += splice(html, edits, tag.end - tag.close, tag.end);
        continue;
      }
      if (tag.kind !== (selfClosing ? 'void' : x ? 'opaque' : 'pair') || used.has(n)) return null;
      used.add(n);
      if (tag.kind === 'pair') {
        open.push(n);
        out += splice(html, edits, tag.start, tag.start + tag.open);
      } else {
        out += splice(html, edits, tag.start, tag.end);
        if (tag.kind === 'opaque') skipping = `</x${n}>`;
      }
    }
  }
  return open.length || skipping || used.size !== tags.length ? null : out;
}

const direction = (lang: string) => {
  const locale = new Intl.Locale(lang) as Intl.Locale & {
    getTextInfo?: () => { direction: string };
    textInfo?: { direction: string };
  };
  return (locale.getTextInfo?.() ?? locale.textInfo)?.direction;
};

/** The page with `texts` in the place of the segments; null if any is missing or broken. */
export function apply(
  html: string,
  { target, segments, root }: ReturnType<typeof extract>,
  texts: (string | null)[],
): string | null {
  if (!segments.length) return html;
  const edits: Edit[] = [];
  const sort = () => edits.sort((a, b) => a.start - b.start);
  /** Sets an attribute of an opening tag, adding it if it is not there */
  const set = (el: Element, name: string, value: string) => {
    const at = attribute(html, el, name);
    const after = el.startIndex! + el.name.length + 1;
    edits.push(at ? { ...at, value } : { start: after, end: after, value: ` ${name}="${value}"` });
  };

  const runs: [Segment, string][] = [];
  for (const [i, segment] of segments.entries()) {
    const text = texts[i];
    if (typeof text !== 'string') return null;
    // unchanged: the source stays as it was written
    if (collapse(text) === segment.text) continue;
    if (segment.tags) runs.push([segment, collapse(text)]);
    else {
      const value = escape(collapse(text));
      edits.push({
        start: segment.start,
        end: segment.end,
        value: segment.quote === "'" ? value.replaceAll("'", '&#39;') : segment.quote ? value : `"${value}"`,
      });
    }
  }

  if (root) {
    const after = root.startIndex! + '<html'.length;
    edits.push({ start: after, end: after, value: ' data-translated' });
    set(root, 'lang', target);
    if (direction(target) === 'rtl') set(root, 'dir', 'rtl');
  }
  for (const el of new Set(segments.map((s) => s.from))) {
    if (el && el !== root) set(el, 'lang', target);
  }
  sort();

  // runs last: they take in the changes of the tags they hold
  const rebuilt: Edit[] = [];
  for (const [{ start, end, tags }, text] of runs) {
    const value = rebuild(html, edits, tags!, text);
    if (value === null) return null;
    rebuilt.push({ start, end, value });
  }
  edits.push(...rebuilt);
  sort();
  return splice(html, edits, 0, html.length);
}

/** Tells the page's script that this one should be asked for again, translated. */
export const markUntranslated = (html: string, lang: string) =>
  html.replace(/<html\b/, `<html data-untranslated="${lang}"`);
