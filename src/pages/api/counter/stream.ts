import type { APIRoute } from 'astro';
import { counterEvents } from '../../../lib/counterEvents';

// each open tab holds one connection for as long as it lives
const MAX_STREAMS = 1000;

export const GET: APIRoute = async ({ request }) => {
  if (counterEvents.listenerCount('count') >= MAX_STREAMS) return new Response(null, { status: 503 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      // gone already: "abort" would not fire again, and its place would never be freed
      if (request.signal.aborted) return controller.close();

      const send = (count: number) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ count })}\n\n`));
        } catch {
          counterEvents.off('count', send);
        }
      };

      counterEvents.on('count', send);

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': heartbeat\n\n'));
        } catch {
          clearInterval(heartbeat);
        }
      }, 25000);

      request.signal.addEventListener('abort', () => {
        clearInterval(heartbeat);
        counterEvents.off('count', send);
        try {
          controller.close();
        } catch {
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
};
