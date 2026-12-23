import type { APIRoute } from 'astro';
import { call } from '../../../lib/backend';
import { json, PANEL_COOKIE } from '../../../lib/proxy';
import { renderMarkdown } from '../../../lib/render';

// Markdown → the same safe HTML the site will show
export const POST: APIRoute = async ({ request, cookies }) => {
  const token = cookies.get(PANEL_COOKIE)?.value;
  try {
    const session = token && (await call('/admin/me', { headers: { 'x-session': token } }));
    if (!session || !session.ok) return json({ error: 'Sesión no válida: vuelve a entrar' }, 401);

    const { markdown } = (await request.json()) as { markdown?: unknown };
    return json({ html: renderMarkdown(typeof markdown === 'string' ? markdown : '') });
  } catch (err) {
    console.error('[preview]', err);
    return json({ error: 'No se ha podido crear la vista previa' }, 502);
  }
};
