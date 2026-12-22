import type { APIRoute } from 'astro';
import { sendContact } from '../../lib/backend';
import { resolveClientIp } from '../../lib/ip';

// 25MB attachment plus the text fields. The backend does the rest of the checks
const MAX_BODY_BYTES = 25 * 1024 * 1024 + 64 * 1024;

function reply(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return reply(JSON.stringify({ error: 'Your file exceeds 25MB' }), 400);
  }

  try {
    const res = await sendContact(request.body, {
      'content-type': request.headers.get('content-type') ?? '',
      'x-client-ip': resolveClientIp({ request, clientAddress }),
    });
    return reply(await res.text(), res.status);
  } catch (err) {
    console.error('[sendMail]', err);
    return reply(JSON.stringify({ error: 'Failed to send' }), 502);
  }
};
