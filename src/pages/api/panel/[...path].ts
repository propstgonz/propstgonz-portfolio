import type { APIRoute } from 'astro';
import { call, clearCache } from '../../../lib/backend';
import { resolveClientIp } from '../../../lib/ip';
import { json, PANEL_COOKIE, passOn, pick } from '../../../lib/proxy';
import { warmSoon } from '../../../lib/warm';

// /api/panel/<path> is /admin/<path> in the backend, with the session kept in a cookie
const COOKIE = { path: '/', secure: true, httpOnly: true, sameSite: 'strict' } as const;

// words separated by /: no dots and no encoded characters, so it cannot leave /admin/
const SAFE_PATH = /^[\p{L}\p{M}\p{N}_-]+(\/[\p{L}\p{M}\p{N}_-]+)*$/u;
const NO_SESSION = 'Sesión no válida: vuelve a entrar';

export const ALL: APIRoute = async ({ params, request, cookies, clientAddress }) => {
  const path = params.path ?? '';
  if (!SAFE_PATH.test(path)) return json({ error: 'No existe' }, 404);

  try {
    if (path === 'login' && request.method === 'POST') {
      const res = await call('/login', {
        method: 'POST',
        body: await request.text(),
        headers: {
          'content-type': 'application/json',
          'x-client-ip': resolveClientIp({ request, clientAddress }),
        },
        // the password hash takes a while on purpose
        signal: AbortSignal.timeout(30_000),
      });
      const data = (await res.json()) as { token: string; expiresAt: string; error?: string };
      if (!res.ok) return json({ error: data.error }, res.status);
      cookies.set(PANEL_COOKIE, data.token, { ...COOKIE, expires: new Date(data.expiresAt) });
      return json({ ok: true });
    }

    const token = cookies.get(PANEL_COOKIE)?.value;
    if (path === 'logout') cookies.delete(PANEL_COOKIE, COOKIE);
    if (!token) return json({ error: NO_SESSION }, 401);

    const res = await passOn(
      `/admin/${path.split('/').map(encodeURIComponent).join('/')}`,
      request,
      { ...pick(request, 'content-type', 'content-length', 'x-filename', 'range'), 'x-session': token },
      // a 3 GB download takes as long as it takes: it ends if the browser gives up
      path.endsWith('/file') ? request.signal : AbortSignal.timeout(60_000),
    );
    // show the change on the site at once, and translate it before anyone asks
    if (request.method !== 'GET' && res.ok) {
      clearCache();
      warmSoon();
    }
    return res;
  } catch (err) {
    console.error('[panel]', path, err);
    return json({ error: 'El servidor de datos no responde. Prueba otra vez en un momento' }, 502);
  }
};
