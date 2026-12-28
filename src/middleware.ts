import { defineMiddleware } from 'astro:middleware';
import { env, sendVisit } from './lib/backend';
// only for its side effect: it has to see every request from the start
import './lib/backpressure';
import { CONSENT_COOKIE, SESSION_COOKIE } from './lib/consent';
import { isLanIp, resolveClientIp } from './lib/ip';
import { LANG_COOKIE, pickLanguage } from './lib/languages';
import { bodyLimit, bodyRefusal, isSameOrigin, startSession } from './lib/session';
import { localized } from './lib/translate';
import { isPageView, isPanelRoute, visitOf } from './lib/visits';
// only for its side effect too: it keeps the translations ready
import './lib/warm';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const FORM_CONTENT_TYPES = [
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
];

function isFormLike(request: Request): boolean {
  const contentType = request.headers.get('content-type');
  return !contentType || FORM_CONTENT_TYPES.some((t) => contentType.toLowerCase().includes(t));
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url, isPrerendered, routePattern, cookies } = context;
  if (isPrerendered) return next();

  const ip = resolveClientIp(context);
  const lan = isLanIp(ip, env('LAN_NETWORKS'));
  // routePattern is the route Astro is about to run, so no spelling of the URL gets around this
  const panel = isPanelRoute(routePattern);
  const hidden = panel && !lan;
  // before next(): the layout writes it in the page
  context.locals.visit = crypto.randomUUID();
  // the pages a visitor reads, which can be asked for in another language
  const readable = request.method === 'GET' && !panel;
  // also before next(): the picker of the footer shows it
  if (readable) {
    context.locals.lang = pickLanguage(request.headers.get('accept-language'), cookies.get(LANG_COOKIE)?.value);
  }

  // Forms from another site are refused everywhere; in the panel, every change.
  // A hidden panel only gets the check every other page has, so it cannot be told apart
  const needsOrigin =
    !SAFE_METHODS.includes(request.method) && ((panel && !hidden) || isFormLike(request));
  const forbidden = needsOrigin && !isSameOrigin(request, url);

  // An empty 404 makes Astro render the same page as for any address that does not exist
  if (hidden && !forbidden) return new Response(null, { status: 404 });

  // Before anything reads the body, or it would all be held in memory
  const limit = hidden ? undefined : bodyLimit(routePattern, context.params.path);
  const refused = limit && bodyRefusal(request, limit[0]);

  let response: Response;
  if (forbidden) {
    response = new Response(`Cross-site ${request.method} requests are forbidden`, { status: 403 });
  } else if (refused) {
    // close: or Node goes on taking in what is left of the body
    response = Response.json({ error: limit![1] }, { status: refused, headers: { Connection: 'close' } });
  } else {
    response = await next();
  }

  const isPage = (response.headers.get('content-type') ?? '').startsWith('text/html');
  if (readable && isPage && (response.status === 200 || response.status === 404)) {
    const wait = request.headers.get('x-translate') === '1';
    response = await localized(response, context.locals.lang, url.pathname, ip, wait);
  }

  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (panel && !hidden) {
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  }

  if (isPageView(request, response, routePattern)) {
    let session: string | undefined;
    if (cookies.get(CONSENT_COOKIE)?.value === 'accepted') session = startSession(cookies);
    else if (cookies.has(SESSION_COOKIE)) cookies.delete(SESSION_COOKIE, { path: '/' });
    // not awaited: a slow or broken backend must not delay the page
    sendVisit(visitOf(context.locals.visit, request, url, ip, lan, session)).catch((err) => {
      console.error('[visits]', err.message);
    });
  }

  return response;
});
