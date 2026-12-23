import assert from 'node:assert/strict';
import test from 'node:test';
import { uploadFile } from './upload.ts';

const MB = 1024 * 1024;
const file = new Blob([new Uint8Array(5 * MB)]);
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

test('pieces of 2 MB; after a failure or a 409 it goes on from what the server has', async (t) => {
  const seen = server(t, [
    () => answer(200, { received: 2 * MB }),
    () => { throw new TypeError('network'); },
    () => answer(409, { error: 'x', received: 4 * MB }),
    () => answer(200, { received: 5 * MB, done: true }),
  ]);
  const sent: number[] = [];
  await run(undefined, sent);
  assert.deepEqual(seen, [[0, 2 * MB], [2 * MB, 2 * MB], [2 * MB, 2 * MB], [4 * MB, MB]]);
  assert.deepEqual(sent, [2 * MB, 4 * MB, 5 * MB]);
});

test('a 409 that says everything arrived means done', async (t) => {
  const seen = server(t, [() => answer(409, { error: 'x', received: file.size })]);
  await run();
  assert.equal(seen.length, 1);
});

for (const status of [400, 403, 507]) {
  test(`${status} is not retried, also halfway, and its message is shown`, async (t) => {
    const seen = server(t, [
      () => answer(200, { received: 2 * MB }),
      () => answer(status, { error: 'No room' }),
    ]);
    await assert.rejects(run(), { message: 'No room' });
    assert.equal(seen.length, 2);
  });
}

// 1 + 2 + 4 + 8 + 16 * 4 = 79 "seconds" of waiting, over the 70 asked for
for (const [name, reply] of [
  ['429', () => answer(429, { error: 'busy' })],
  ['502 without JSON', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
  ['no network', () => { throw new TypeError('network'); }],
] as [string, () => Response][]) {
  test(`${name} is retried for over 70 s, then gives up`, async (t) => {
    const seen = server(t, Array.from({ length: 9 }, () => reply));
    await assert.rejects(run(), name === '429' ? { message: 'busy' } : { message: /try again later/ });
    assert.equal(seen.length, 9);
  });
}

test('goes on when the other piece finishes (429)', async (t) => {
  const busy = () => answer(429, { error: 'busy' });
  server(t, [busy, busy, busy, busy, busy, busy, () => answer(409, { error: 'x', received: file.size })]);
  await run();
});

test('cancel stops it, also while waiting to retry', async (t) => {
  const cancel = new AbortController();
  const seen = server(t, [() => { setTimeout(() => cancel.abort()); return answer(500, {}); }]);
  await assert.rejects(uploadFile('/x', file, 'token', cancel.signal, () => {}, 60_000), { name: 'AbortError' });
  assert.equal(seen.length, 1);
});
