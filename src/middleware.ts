import { randomUUID } from 'node:crypto';
import { defineMiddleware } from 'astro:middleware';
import { env, sendVisit } from './lib/backend';
// only for its side effect: it has to see every request from the start
import './lib/backpressure';
import { CONSENT_COOKIE, SESSION_COOKIE } from './lib/consent';
import { isLanIp, resolveClientIp } from './lib/ip';
import { isPageView, isPanelRoute, visitOf } from './lib/visits';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const FORM_CONTENT_TYPES = [
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function isFormLike(request: Request): boolean {
  const contentType = request.headers.get('content-type');
  return !contentType || FORM_CONTENT_TYPES.some((t) => contentType.toLowerCase().includes(t));
}

function isSameOrigin(request: Request, url: URL): boolean {
  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    url.protocol.replace(':', '');
  return request.headers.get('origin') === `${proto}://${url.host}`;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request, url, isPrerendered, routePattern, cookies } = context;
  if (isPrerendered) return next();

  const ip = resolveClientIp(context);
  const lan = isLanIp(ip, env('LAN_NETWORKS'));
  // routePattern is the route Astro is about to run, so no spelling of the URL gets around this
  const panel = isPanelRoute(routePattern);
  const hidden = panel && !lan;

  // Forms from another site are refused everywhere; in the panel, every change.
  // A hidden panel only gets the check every other page has, so it cannot be told apart
  const needsOrigin =
    !SAFE_METHODS.includes(request.method) && ((panel && !hidden) || isFormLike(request));
  const forbidden = needsOrigin && !isSameOrigin(request, url);

  // An empty 404 makes Astro render the same page as for any address that does not exist
  if (hidden && !forbidden) return new Response(null, { status: 404 });

  const response = forbidden
    ? new Response(`Cross-site ${request.method} requests are forbidden`, { status: 403 })
    : await next();

  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (panel) {
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  }

  if (isPageView(request, response, routePattern)) {
    let session = cookies.get(SESSION_COOKIE)?.value;
    if (cookies.get(CONSENT_COOKIE)?.value !== 'accepted') {
      if (session !== undefined) cookies.delete(SESSION_COOKIE, { path: '/' });
      session = undefined;
    } else if (!session || !UUID.test(session)) {
      session = randomUUID();
      // no expiry: it goes away when the browser closes
      cookies.set(SESSION_COOKIE, session, {
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
      });
    }
    // not awaited: a slow or broken backend must not delay the page
    sendVisit(visitOf(request, url, ip, lan, session)).catch((err) => {
      console.error('[visits]', err.message);
    });
  }

  return response;
});
