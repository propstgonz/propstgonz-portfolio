import type { APIRoute } from 'astro';
import { resolveClientIp } from '../../../lib/ip';
import { json, passOn, pick } from '../../../lib/proxy';

// The message of the contact form. The backend checks it and limits how many per IP
export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    return await passOn(
      '/contact',
      request,
      {
        ...pick(request, 'content-type', 'content-length'),
        'x-client-ip': resolveClientIp({ request, clientAddress }),
      },
      // it sends the notification email before answering
      AbortSignal.timeout(60_000),
    );
  } catch (err) {
    console.error('[contact]', err);
    return json({ error: 'Failed to send' }, 502);
  }
};
