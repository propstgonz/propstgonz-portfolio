import type { APIRoute } from 'astro';
import { sendConsent } from '../../lib/backend';
import { resolveClientIp } from '../../lib/ip';
import { mayAddDetails, startSession } from '../../lib/session';

// The banner calls this on Accept: the page it was on was already counted without details
export const POST: APIRoute = async ({ request, url, cookies, clientAddress }) => {
  if (!mayAddDetails(request, url, cookies)) return new Response(null, { status: 403 });

  const body = await request.json().catch(() => null);
  try {
    await sendConsent({
      ip: resolveClientIp({ request, clientAddress }),
      visit: body?.visit,
      referrer: body?.referrer,
      userAgent: request.headers.get('user-agent') ?? '',
      session: startSession(cookies),
    });
  } catch (err) {
    console.error('[consent]', (err as Error).message);
  }
  return new Response(null, { status: 204 });
};
