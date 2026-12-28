import type { APIRoute } from 'astro';
import { call, loadSite, type Site } from '../../lib/backend';
import { allowedLink, answerReader, cardsOf, event, siteIndex, translateCards, type Ending } from '../../lib/chat';
import { resolveClientIp } from '../../lib/ip';
import { json } from '../../lib/proxy';
import { isSameOrigin } from '../../lib/session';

const REFUSALS = ['off', 'invalid', 'limit', 'busy', 'unavailable'];
const ROUND_MS = 120;
const LONGEST_MS = 90_000;

// The body's size is checked by the middleware (bodyLimit). Nothing of the conversation
// goes to the log.
export const POST: APIRoute = async (context) => {
  const { request, url } = context;
  let site: Site;
  try {
    site = await loadSite();
  } catch {
    return json({ error: 'unavailable' }, 502);
  }
  if (site.content.features?.chat !== true) return json({ error: 'off' }, 404);
  // JSON does not pass through the middleware's check of forms
  if (!isSameOrigin(request, url)) return json({ error: 'invalid' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'invalid' }, 415);

  const body = await request.text();
  let asked: { lang?: unknown; page?: unknown };
  try {
    asked = Object(JSON.parse(body));
  } catch {
    return json({ error: 'invalid' }, 400);
  }

  const headers = { 'content-type': 'application/json', 'x-client-ip': resolveClientIp(context) };
  const left = new AbortController();
  const signal = AbortSignal.any([request.signal, left.signal, AbortSignal.timeout(LONGEST_MS)]);
  const answer = await call('/chat', { method: 'POST', headers, body, signal }).catch(() => null);
  if (!answer?.ok || !answer.body) {
    const { error } = Object(await answer?.json().catch(() => null));
    return answer && REFUSALS.includes(error)
      ? json({ error }, answer.status)
      : json({ error: 'unavailable' }, 502);
  }

  const pieces = answer.body;
  const reader = answerReader(allowedLink(site, context.site?.origin));
  const encoder = new TextEncoder();

  const cards = (refs: string[]) =>
    translateCards(cardsOf(siteIndex(site), refs), String(asked.lang), async (segments) => {
      // no `wait`: only what is already translated
      const res = await call('/translate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ lang: asked.lang, page: asked.page, segments }),
      });
      return res.ok ? ((await res.json()) as { texts: (string | null)[] }).texts : null;
    });

  const stream = new ReadableStream({
    async start(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const send = (data: object) => {
        try {
          controller.enqueue(encoder.encode(event(data)));
        } catch {
          // the browser has gone
        }
      };
      const failed = (err: unknown) => {
        // only its name: the message could quote the answer
        if (!request.signal.aborted && !left.signal.aborted) console.error('[chat]', (err as Error).name);
        send({ error: 'unavailable' });
      };
      const flush = () => {
        clearTimeout(timer);
        timer = undefined;
        reader.changes().forEach(send);
      };

      try {
        let ending: Ending | undefined;
        for await (const chunk of pieces) {
          ending = reader.read(chunk);
          if (ending) break;
          timer ??= setTimeout(() => {
            try {
              flush();
            } catch (err) {
              // thrown from a timer it would stop the server
              failed(err);
              left.abort();
            }
          }, ROUND_MS);
        }
        flush();
        if (!ending || 'error' in ending) send({ error: 'unavailable' });
        else {
          const { basis, truncated, refs } = ending;
          send({ end: true, basis, truncated, text: reader.text(), cards: await cards(refs) });
        }
      } catch (err) {
        failed(err);
      } finally {
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          // already closed: the browser left
        }
      }
    },
    cancel: () => left.abort(),
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
  });
};
