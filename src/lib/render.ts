import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { highlight } from './highlight.ts';

const SAFE_LINK: sanitizeHtml.Transformer = (tagName, attribs) => ({
  tagName,
  attribs: /^https?:/i.test(attribs.href ?? '')
    ? { ...attribs, rel: 'noopener noreferrer' }
    : attribs,
});

// without alt, screen readers read the file name out
const SAFE_IMG: sanitizeHtml.Transformer = (tagName, attribs) => ({
  tagName,
  attribs: { ...attribs, alt: attribs.alt ?? '', loading: 'lazy' },
});

const SAFE_HTML: sanitizeHtml.IOptions = {
  allowedTags: [
    'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote', 'pre', 'code',
    'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'a', 'img', 'strong', 'b', 'em', 'i', 'del', 's', 'sup', 'sub', 'span',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    ol: ['start'],
    th: ['align'],
    td: ['align'],
    // the FAQ writes the visitor's IP in here
    span: [{ name: 'id', values: ['client-ip'] }],
  },
  // the language of a code block, and nothing else
  allowedClasses: { code: ['language-*'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  // the page title is the only h1
  transformTags: { h1: 'h2', a: SAFE_LINK, img: SAFE_IMG },
  // pictures from the web, or from this site: /img/x.webp
  exclusiveFilter: (frame) =>
    frame.tag === 'img' && !/^(https?:\/\/|\/\w)/i.test(frame.attribs.src ?? ''),
};

// Posts use a lone <br> line as a paragraph break, and write <img>, <a> and <h2> blocks
// with text right below. Markdown would treat all that as raw HTML until the next empty
// line, so add the empty lines here. Code blocks are left alone.
function endHtmlBlocks(markdown: string): string {
  let fence = '';

  return markdown
    .split(/\r?\n/)
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      if (/^ {0,3}<br\s*\/?>\s*$/i.test(line)) return '';
      const closesBlock = /^ {0,3}(<img\b[^>]*>|<\/a>|<h[1-6]\b.*<\/h[1-6]>)\s*$/i.test(line);
      return closesBlock ? `${line}\n` : line;
    })
    .join('\n');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

/** The text of a piece of HTML that sanitize-html wrote. */
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]);

// ```flow blocks: one path per line, "a -> b -> c". The text stays escaped as it came.
const flow = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => `<ol class="flow">${line.split('-&gt;').map((step) => `<li>${step.trim()}</li>`).join('')}</ol>`)
    .join('');

function codeBlock(html: string, lang = ''): string {
  if (lang === 'flow') return flow(html);
  const label = lang === 'text' ? '' : lang;
  return `<div class="code"><p>${label && `<span translate="no">${label}</span>`}<button type="button" data-copy>Copy</button></p>${highlight(plain(html), lang)}</div>`;
}

/** Tables and code blocks of HTML that sanitize-html wrote, as the site shows them. */
const boxed = (html: string) =>
  html
    // a wide table scrolls inside its own box
    .replace(/<table>/g, '<div class="table-box"><table>')
    .replace(/<\/table>/g, '</table></div>')
    .replace(
      /<pre><code(?: class="language-([\w+#-]+)[^"]*")?>([\s\S]*?)<\/code><\/pre>/g,
      (_, lang: string | undefined, code: string) => codeBlock(code, lang),
    );

/** Markdown of a project's documentation or a post → safe HTML, plus the list of its ## titles. */
export function renderDoc(markdown: string) {
  const sections: { id: string; title: string }[] = [];
  const used = new Set<string>();

  // The regexes are safe because sanitize-html has already written the HTML: always the
  // same way, only with the attributes allowed above, and with every < of a text escaped
  const html = sanitizeHtml(marked.parse(endHtmlBlocks(markdown), { async: false }), SAFE_HTML)
    .replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner: string) => {
      const title = plain(inner).trim();
      // the prefix keeps them apart from the ids of the page itself
      const base = `doc-${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}`;
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      sections.push({ id, title });
      return `<h2 id="${id}">${inner}</h2>`;
    })
    // GitHub's alerts: > [!NOTE]
    .replace(
      /<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<\/p>\s*<p>)?/g,
      (_, kind: string) =>
        `<blockquote class="alert ${kind.toLowerCase()}"><p class="alert-title">${kind[0]}${kind.slice(1).toLowerCase()}</p><p>`,
    )
    // a line in italics right under a picture or a table is its caption
    .replace(
      /(<img[^>]*>(?:<\/p>)?|<\/table>)\s*<p><em>((?:(?!<\/em>)[\s\S])*)<\/em><\/p>/g,
      '$1<p class="caption">$2</p>',
    );

  return { html: boxed(html), sections };
}

/**
 * Markdown written by an AI → safe HTML: no images, no ids, and only the links that
 * `allowed` gives an address for. Of the others the text stays.
 */
export function renderChat(markdown: string, allowed: (href: string) => string | undefined): string {
  return boxed(
    sanitizeHtml(marked.parse(markdown, { async: false }), {
      ...SAFE_HTML,
      allowedTags: (SAFE_HTML.allowedTags as string[]).filter((tag) => tag !== 'img'),
      allowedAttributes: { a: ['href', 'title', 'rel'], ol: ['start'], th: ['align'], td: ['align'] },
      transformTags: {
        h1: 'h3',
        h2: 'h3',
        a: (_, { href = '' }) => {
          const to = allowed(href);
          return to ? SAFE_LINK('a', { href: to }) : { tagName: 'span', attribs: {} };
        },
      },
      exclusiveFilter: undefined,
    }),
  );
}

/** One line of markdown or HTML (FAQ answers) → safe HTML, without a wrapping <p>. */
export function renderInline(text: string): string {
  return sanitizeHtml(marked.parseInline(text, { async: false }), SAFE_HTML);
}
