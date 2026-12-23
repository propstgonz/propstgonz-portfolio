import type { APIRoute } from 'astro';
import { getCount } from '../../lib/backend';
import { counterEvents } from '../../lib/counterEvents';
import { json } from '../../lib/proxy';

async function handle(method: 'GET' | 'POST'): Promise<Response> {
  try {
    const count = await getCount(method);
    // the live stream only hears about clicks
    if (method === 'POST') counterEvents.emit('count', count);
    return json({ count });
  } catch (err) {
    console.error('[counter]', err);
    return json({ error: 'Counter unavailable' }, 502);
  }
}

export const GET: APIRoute = () => handle('GET');
export const POST: APIRoute = () => handle('POST');
