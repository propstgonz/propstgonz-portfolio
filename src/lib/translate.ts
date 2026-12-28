// A finished page in the visitor's language. It never waits for the AI unless asked to
// (header X-Translate), and never mixes languages: all of it, or the page as it was.
import { getContent, translate } from './backend';
import { apply, extract, markUntranslated } from './localize';
// importing it also starts its rounds, with the first request
import { prepareLinked } from './warm';

async function translatePage(html: string, lang: string, page: string, ip: string, asked: Headers) {
  const wait = asked.get('x-translate') === '1';
  // asked to wait and there is no translation: 204, the browser keeps what it has
  const missing = { status: wait ? 204 : 200, html: markUntranslated(html, lang) };
  try {
    const found = extract(html, lang);
    const segments = found.segments.map(({ text, lang }) => ({ text, lang, page }));
    // what is already stored comes at once, and does not use up the visitor's waits
    let res = await translate({ lang, segments }, ip);
    if (wait && res.texts?.includes(null)) res = await translate({ lang, segments, wait }, ip);

    // switched off just now
    if (res.status === 404) return { status: 200, html };
    if (res.status === 429) return { ...missing, status: wait ? 429 : 200 };
    if (!res.texts) throw new Error(`Backend /translate answered ${res.status}`);
    const done = apply(html, found, res.texts);
    if (done === null) return missing;
    // for the next click, not awaited; browsers send this header and most robots don't
    if (asked.has('sec-fetch-site')) void prepareLinked(html, lang, ip);
    return { status: 200, html: done };
  } catch (err) {
    console.error('[translate]', page, (err as Error).message);
    return missing;
  }
}

/** The response of a public page, translated to `lang` if that can be done. */
export async function localized(response: Response, lang: string | undefined, page: string, ip: string, asked: Headers) {
  const headers = new Headers(response.headers);
  headers.append('Vary', 'Accept-Language, Cookie');
  headers.delete('content-length');

  let html = await response.text();
  const { status } = response;
  const on = lang && (await getContent().catch(() => null))?.features?.translate;
  if (on) {
    const result = await translatePage(html, lang, page, ip, asked);
    if (result.status !== 200) return new Response(null, { status: result.status, headers });
    html = result.html;
  }
  headers.set('Content-Language', /<html\b[^>]*\slang="([^"]+)"/.exec(html)?.[1] ?? 'en');
  return new Response(html, { status, headers });
}
