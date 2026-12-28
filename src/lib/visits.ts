export function isPanelRoute(routePattern: string): boolean {
  return /^\/(api\/)?panel(\/|$)/.test(routePattern);
}

/** A page served to a visitor: not the panel, not an error, not a preload, not the
 * translation of the page already on screen. */
export function isPageView(request: Request, response: Response, routePattern: string): boolean {
  return (
    request.method === 'GET' &&
    response.status === 200 &&
    (response.headers.get('content-type') ?? '').startsWith('text/html') &&
    !isPanelRoute(routePattern) &&
    !request.headers.get('sec-purpose')?.includes('prefetch') &&
    request.headers.get('x-translate') !== '1'
  );
}

export interface Visit {
  id: string;
  ip: string;
  path: string;
  lan: boolean;
  consent: boolean;
  userAgent: string;
  referrer?: string;
  session?: string;
}

/**
 * What the backend is told about a page view. There is a session only if the visitor
 * accepted: without it nothing but the IP and the page is kept (the user-agent goes to
 * spot bots, the backend never stores it). The consent banner promises exactly this.
 */
export function visitOf(
  id: string,
  request: Request,
  url: URL,
  ip: string,
  lan: boolean,
  session: string | undefined,
): Visit {
  const visit: Visit = {
    id,
    ip,
    path: url.pathname.slice(0, 200),
    lan,
    consent: Boolean(session),
    userAgent: request.headers.get('user-agent') ?? '',
  };
  if (!session) return visit;
  return { ...visit, referrer: request.headers.get('referer') ?? '', session };
}
