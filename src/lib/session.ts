import type { AstroCookies } from 'astro';
import { CONSENT_COOKIE, SESSION_COOKIE } from './consent.ts';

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

/** May /api/consent act? Asked by this site, by a visitor who accepted, with a short body. */
export function mayAddDetails(request: Request, url: URL, cookies: AstroCookies): boolean {
  return (
    isSameOrigin(request, url) &&
    cookies.get(CONSENT_COOKIE)?.value === 'accepted' &&
    // a path and a referrer: anything longer is not from the banner
    Number(request.headers.get('content-length') ?? Infinity) <= 4096
  );
}
