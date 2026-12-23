import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadFile } from './upload.ts';

const MB = 1024 * 1024;
const file = new Blob([new Uint8Array(9 * MB)]);
const answer = (status: number, body: object) => new Response(JSON.stringify(body), { status });

// each entry answers one request; a number is the size that piece must have
function server(t: test.TestContext, replies: (() => Response)[]) {
  const seen: [number, number][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    seen.push([Number((init.headers as Record<string, string>)['x-offset']), (init.body as Blob).size]);
    return replies.shift()!();
  });
  return seen;
}

const run = (signal = new AbortController().signal, sent: number[] = []) =>
  uploadFile('/x', file, 'token', signal, (n) => sent.push(n), 1);

test('pieces of 4 MB; after a failure or a 409 it goes on from what the server has', async (t) => {
  const seen = server(t, [
    () => answer(200, { received: 4 * MB }),
    () => { throw new TypeError('network'); },
    () => answer(409, { error: 'x', received: 8 * MB }),
    () => answer(200, { received: 9 * MB, done: true }),
  ]);
  const sent: number[] = [];
  await run(undefined, sent);
  assert.deepEqual(seen, [[0, 4 * MB], [4 * MB, 4 * MB], [4 * MB, 4 * MB], [8 * MB, MB]]);
  assert.deepEqual(sent, [4 * MB, 9 * MB]);
});

test('gives up after 5 retries, with the message of the server', async (t) => {
  const seen = server(t, Array.from({ length: 6 }, () => () => answer(507, { error: 'No room' })));
  await assert.rejects(run(), /No room/);
  assert.equal(seen.length, 6);
});

test('cancel stops it, also while waiting to retry', async (t) => {
  const cancel = new AbortController();
  const seen = server(t, [() => { setTimeout(() => cancel.abort()); return answer(500, {}); }]);
  await assert.rejects(uploadFile('/x', file, 'token', cancel.signal, () => {}, 60_000), { name: 'AbortError' });
  assert.equal(seen.length, 1);
});
