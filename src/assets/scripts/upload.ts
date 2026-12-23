// Sends an attachment of the contact form in pieces: long requests are cut at 60 s.
// 2 MB takes 34 s at 0.5 Mbps (the server accepts up to 4)
const CHUNK_BYTES = 2 * 1024 * 1024;
// waits of 1, 2, 4, 8 and then 16 seconds, until they add up to more than this
const PATIENCE_S = 70;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done, cancel) => {
    signal.throwIfAborted();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      cancel(signal.reason);
    }, { once: true });
  });

/** The server answers how much it has (`received`), and the next piece starts there. */
export async function uploadFile(
  url: string,
  file: Blob,
  token: string,
  signal: AbortSignal,
  onProgress: (sent: number) => void,
  secondMs = 1000, // shorter in the tests
): Promise<void> {
  let offset = 0;
  let tries = 0;
  let waited = 0;

  while (offset < file.size) {
    let status = 0; // stays 0 when there is no answer
    let data: { received?: number; error?: string } = {};
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-upload-token': token,
          'x-offset': String(offset),
        },
        body: file.slice(offset, offset + CHUNK_BYTES),
        signal,
      });
      status = res.status;
      data = await res.json();
    } catch (err) {
      if (signal.aborted) throw err;
    }

    // 200, or 409: the server has a different amount. Either way, go on from there
    if ((status === 200 || status === 409) && typeof data.received === 'number' && data.received !== offset) {
      offset = data.received;
      tries = waited = 0;
      onProgress(offset);
      continue;
    }

    // Any other 4xx, or 507 (no room), won't change by asking again. 429 means another
    // piece of this message is still on its way, so that one is worth waiting for.
    const final = status === 507 || (status >= 400 && status < 500 && status !== 409 && status !== 429);
    if (final || waited >= PATIENCE_S) throw new Error(data.error || 'error sending, try again later');

    const wait = Math.min(2 ** tries++, 16);
    waited += wait;
    await pause(wait * secondMs, signal);
  }
}
