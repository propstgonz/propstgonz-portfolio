import type { AstroCookies } from 'astro';
import { CONSENT_COOKIE, SESSION_COOKIE } from './consent.ts';
import { isPanelRoute } from './visits.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isSameOrigin(request: Request, url: URL): boolean {
  const proto =
    request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    url.protocol.replace(':', '');
  return request.headers.get('origin') === `${proto}://${url.host}`;
}

/** The id that groups the pages of one visit. Only for a visitor who accepted the banner. */
export function startSession(cookies: AstroCookies): string {
  const current = cookies.get(SESSION_COOKIE)?.value;
  if (current && UUID.test(current)) return current;
  const session = crypto.randomUUID();
  // no expiry: it goes away when the browser closes
  cookies.set(SESSION_COOKIE, session, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
  });
  return session;
}

const KB = 1024;
const MB = 1024 * KB;

/** Refuse a body before reading it: 411 if its length is not declared, 413 if too long. */
export function bodyRefusal(request: Request, limit: number): 411 | 413 | undefined {
  // chunked: how long it is would only be known once it has all arrived
  if (request.headers.has('transfer-encoding')) return 411;
  if (Number(request.headers.get('content-length')) > limit) return 413;
}

/**
 * The largest body a route reads, the same as the backend's, and the error the backend
 * gives for a longer one. `path` is what follows /api/panel/.
 */
export function bodyLimit(routePattern: string, path = ''): [number, string] | undefined {
  if (routePattern === '/api/contact') return [64 * KB, 'Missing or invalid fields'];
  if (routePattern === '/api/chat') return [64 * KB, 'invalid'];
  if (routePattern === '/api/contact/[id]/file') return [4 * MB, 'Invalid chunk'];
  if (!isPanelRoute(routePattern)) return;
  if (path === 'upload') return [10 * MB, 'La imagen supera los 10 MB'];
  return [path === 'login' ? 100 * KB : MB, 'El contenido es demasiado grande'];
}

/** May /api/consent act? Asked by this site, by a visitor who accepted, with a short body. */
export function mayAddDetails(request: Request, url: URL, cookies: AstroCookies): boolean {
  return (
    isSameOrigin(request, url) &&
    cookies.get(CONSENT_COOKIE)?.value === 'accepted' &&
    // a visit id and a referrer: anything longer is not from the banner
    !bodyRefusal(request, 4096)
  );
}
