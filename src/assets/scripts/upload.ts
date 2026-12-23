// Sends an attachment of the contact form in pieces: long requests are cut at 60 s
const CHUNK_BYTES = 4 * 1024 * 1024;
const RETRIES = 5;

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
  firstWaitMs = 1000,
): Promise<void> {
  let offset = 0;
  let failures = 0;

  while (offset < file.size) {
    let problem = 'error sending, try again later';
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
      const data = await res.json();
      if (res.ok) {
        offset = data.received;
        failures = 0;
        onProgress(offset);
        continue;
      }
      // 409: the server has a different amount. It counts as a failure so it can't loop forever
      if (res.status === 409) offset = data.received;
      problem = data.error || problem;
    } catch (err) {
      if (signal.aborted) throw err;
    }

    if (++failures > RETRIES) throw new Error(problem);
    // 1, 2, 4, 8 and 16 seconds
    await pause(firstWaitMs * 2 ** (failures - 1), signal);
  }
}
