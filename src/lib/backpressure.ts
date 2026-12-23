// Astro's Node adapter writes a response without waiting for the browser (still so in
// Astro 7.5), so a 3 GB download over a slow connection would pile up in memory. This
// keeps hold of Node's own response object, to read from the backend only as fast as the
// browser receives. The middleware imports it, so it listens from the first request on
// (only that very first one after a start is not paced).
import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';
import type { ServerResponse } from 'node:http';

const current = new AsyncLocalStorage<ServerResponse>();
subscribe('http.server.request.start', (message) => {
  current.enterWith((message as { response: ServerResponse }).response);
});

// until the browser has taken what was written, or has gone away
const drained = (response: ServerResponse) =>
  new Promise<void>((resolve) => {
    const done = () => {
      response.off('drain', done).off('close', done);
      resolve();
    };
    response.on('drain', done).on('close', done);
  });

/** The same stream, read no faster than the browser of this request receives it. */
export function paced(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const response = current.getStore();
  if (!response) return body;
  const reader = body.getReader();
  return new ReadableStream(
    {
      async pull(controller) {
        if (response.writableNeedDrain && !response.destroyed) await drained(response);
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    // pull only when the next piece is asked for, that is, after writing the last one
    { highWaterMark: 0 },
  );
}
