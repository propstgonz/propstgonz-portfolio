// A finished page in the visitor's language. It never waits for the AI unless asked to
// (header X-Translate), and never mixes languages: all of it, or the page as it was.
import { getContent, translate, type Translation } from './backend';
import { apply, extract, markUntranslated } from './localize';

// the most the backend takes in one request
const MAX_SEGMENTS = 400;

/** A long page goes in several requests. The answer without texts is the one that failed. */
async function ask(body: Translation, ip: string): Promise<Awaited<ReturnType<typeof translate>>> {
  const texts: (string | null)[] = [];
  for (let i = 0; i < body.segments.length; i += MAX_SEGMENTS) {
    const res = await translate({ ...body, segments: body.segments.slice(i, i + MAX_SEGMENTS) }, ip);
    if (!res.texts) return res;
    texts.push(...res.texts);
  }
  return { status: 200, texts };
}

async function translatePage(html: string, lang: string, page: string, ip: string, wait: boolean) {
  // asked to wait and there is no translation: 204, the browser keeps what it has
  const missing = { status: wait ? 204 : 200, html: markUntranslated(html, lang), fresh: false };
  try {
    const found = extract(html, lang);
    if (!found.segments.length) return { status: 200, html, fresh: false };

    const body = { lang, page, segments: found.segments.map(({ text, lang }) => ({ text, lang })) };
    // what is already stored comes at once, and does not use up the visitor's waits
    let res = await ask(body, ip);
    const fresh = wait && !!res.texts?.includes(null);
    if (fresh) res = await ask({ ...body, wait: true }, ip);

    // switched off just now
    if (res.status === 404) return { status: 200, html, fresh: false };
    if (res.status === 429) return { ...missing, status: wait ? 429 : 200 };
    if (!res.texts) throw new Error(`Backend /translate answered ${res.status}`);
    const done = apply(html, found, res.texts);
    return done === null ? missing : { status: 200, html: done, fresh };
  } catch (err) {
    console.error('[translate]', page, (err as Error).message);
    return missing;
  }
}

/** The response of a public page, translated to `lang` if that can be done. */
export async function localized(response: Response, lang: string | undefined, page: string, ip: string, wait: boolean) {
  const headers = new Headers(response.headers);
  headers.append('Vary', 'Accept-Language, Cookie');
  headers.delete('content-length');

  let html = await response.text();
  const { status } = response;
  const on = lang && (await getContent().catch(() => null))?.features?.translate;
  if (on) {
    const result = await translatePage(html, lang, page, ip, wait);
    if (result.status !== 200) return new Response(null, { status: result.status, headers });
    html = result.html;
    // for warm.ts: this one was not stored yet
    if (result.fresh) headers.set('X-Translated', 'new');
  }
  headers.set('Content-Language', /<html\b[^>]*\slang="([^"]+)"/.exec(html)?.[1] ?? 'en');
  return new Response(html, { status, headers });
}
