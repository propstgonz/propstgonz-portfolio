import type { APIRoute } from 'astro';
import { json, passOn, pick } from '../../../../lib/proxy';

// One piece (4 MB at most) of the attachment of a message
export const PUT: APIRoute = async ({ params, request }) => {
  const id = params.id ?? '';
  if (!/^[\w-]+$/.test(id)) return json({ error: 'Failed to send' }, 404);

  try {
    return await passOn(
      `/contact/${id}/file`,
      request,
      pick(request, 'content-type', 'content-length', 'x-upload-token', 'x-offset'),
      AbortSignal.timeout(60_000),
    );
  } catch (err) {
    console.error('[contact file]', err);
    return json({ error: 'Failed to send' }, 502);
  }
};
