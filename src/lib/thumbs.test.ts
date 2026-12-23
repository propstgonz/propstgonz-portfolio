import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import sharp from 'sharp';
import { thumbSrc, thumbnail } from './thumbs.ts';

test('thumbSrc: local files as they are, remote ones through /thumb', () => {
  assert.equal(thumbSrc('a', '/img/a.webp', 'post'), '/img/a.webp');
  assert.match(thumbSrc('a b', 'https://x.test/a.png', 'post'), /^\/thumb\/a%20b\?v=\w{8}$/);
  assert.match(thumbSrc('a', 'https://x.test/a.png', 'project'), /^\/thumb\/a\?project&v=\w{8}$/);
  assert.notEqual(thumbSrc('a', 'https://x.test/1.png', 'post'), thumbSrc('a', 'https://x.test/2.png', 'post'));
});

test('thumbnail: 224px webp, one download, 15 MB limit, failures not kept', async (t) => {
  const picture = await sharp({ create: { width: 900, height: 300, channels: 3, background: '#d99058' } })
    .png()
    .toBuffer();
  const hits: Record<string, number> = {};
  const server = createServer((req, res) => {
    const url = req.url!;
    hits[url] = (hits[url] ?? 0) + 1;
    if (url === '/ok') return res.end(picture);
    if (url === '/flaky') return res.writeHead(hits[url] === 1 ? 500 : 200).end(picture);
    // no content-length: the limit has to be noticed while downloading
    const megabyte = Buffer.alloc(1024 * 1024);
    for (let i = 0; i < 16; i++) res.write(megabyte);
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const [first, second] = await Promise.all([thumbnail(`${base}/ok`), thumbnail(`${base}/ok`)]);
  assert.equal(first, second);
  assert.equal(hits['/ok'], 1);
  const { format, width, height } = await sharp(first).metadata();
  assert.deepEqual([format, width, height], ['webp', 224, 75]);

  await assert.rejects(thumbnail(`${base}/huge`), /over 15 MB/);
  await assert.rejects(thumbnail(`${base}/flaky`), /answered 500/);
  assert.ok((await thumbnail(`${base}/flaky`)).length);
});
