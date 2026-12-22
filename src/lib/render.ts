import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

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
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  transformTags: {
    // one level down: the page title is the only h1
    h1: 'h2',
    h2: 'h3',
    h3: 'h4',
    h4: 'h5',
    h5: 'h6',
    a: (tagName, attribs) => ({
      tagName,
      attribs: /^https?:/i.test(attribs.href ?? '')
        ? { ...attribs, rel: 'noopener noreferrer' }
        : attribs,
    }),
    // without alt, screen readers read the file name out
    img: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, alt: attribs.alt ?? '', loading: 'lazy' },
    }),
  },
  exclusiveFilter: (frame) =>
    frame.tag === 'img' && !/^https?:\/\//i.test(frame.attribs.src ?? ''),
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

/** Markdown of a whole post → safe HTML. */
export function renderMarkdown(markdown: string): string {
  return sanitizeHtml(marked.parse(endHtmlBlocks(markdown), { async: false }), SAFE_HTML);
}

/** One line of markdown or HTML (FAQ answers) → safe HTML, without a wrapping <p>. */
export function renderInline(text: string): string {
  return sanitizeHtml(marked.parseInline(text, { async: false }), SAFE_HTML);
}
