import { call } from './backend';
import { paced } from './backpressure';

// Holds the panel session. The page's JavaScript cannot read it
export const PANEL_COOKIE = '__Host-panel';

export const json = (body: unknown, status = 200) => Response.json(body, { status });

// What a download needs; nothing else of the backend's answer reaches the browser
const PASSED = ['content-type', 'content-disposition', 'content-length', 'content-range', 'accept-ranges'];

/** The named headers of the browser's request, to send them to the backend. */
export function pick(request: Request, ...names: string[]): Record<string, string> {
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = request.headers.get(name);
      return value === null ? [] : [[name, value]];
    }),
  );
}

/** Sends a request on to the backend, body included, without reading it into memory. */
export async function passOn(
  path: string,
  request: Request,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> {
  // duplex is needed to send a stream
  const res = await call(path, {
    method: request.method,
    headers,
    body: request.body,
    duplex: 'half',
    // the backend never redirects, and to follow one fetch would keep a copy of the whole body
    redirect: 'error',
    signal,
  } as RequestInit);

  return new Response(res.body && paced(res.body), {
    status: res.status,
    headers: Object.fromEntries(
      PASSED.flatMap((name) => (res.headers.has(name) ? [[name, res.headers.get(name)!]] : [])),
    ),
  });
}
