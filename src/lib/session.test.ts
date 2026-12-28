import assert from 'node:assert/strict';
import test from 'node:test';
import type { AstroCookies } from 'astro';
import { bodyLimit, bodyRefusal, mayAddDetails, startSession } from './session.ts';

// Only get and set are used
function jar(values: Record<string, string> = {}) {
  const cookies = {
    get: (name: string) => (name in values ? { value: values[name] } : undefined),
    set: (name: string, value: string) => void (values[name] = value),
  };
  return { values, cookies: cookies as unknown as AstroCookies };
}

const url = new URL('http://site.test/api/consent');
const post = (headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { origin: 'https://site.test', 'x-forwarded-proto': 'https', 'content-length': '40', ...headers },
  });
const accepted = jar({ 'propstgonz-consent': 'accepted' }).cookies;

test('acts only for this site and a visitor who accepted', () => {
  assert.ok(mayAddDetails(post(), url, accepted));
  assert.ok(!mayAddDetails(post({ origin: 'https://evil.test' }), url, accepted));
  assert.ok(!mayAddDetails(post({ origin: 'http://site.test' }), url, accepted));
  assert.ok(!mayAddDetails(new Request(url, { method: 'POST', headers: { 'content-length': '40' } }), url, accepted));
  assert.ok(!mayAddDetails(post(), url, jar().cookies));
  assert.ok(!mayAddDetails(post(), url, jar({ 'propstgonz-consent': 'declined' }).cookies));
  assert.ok(!mayAddDetails(post({ 'content-length': '5000000' }), url, accepted));
});

test('a body is refused by its headers: too long 413, without a length 411', () => {
  assert.equal(bodyRefusal(post({ 'content-length': '64' }), 64), undefined);
  assert.equal(bodyRefusal(post({ 'content-length': '65' }), 64), 413);
  // no body at all: a DELETE sends neither header
  assert.equal(bodyRefusal(new Request(url, { method: 'DELETE' }), 64), undefined);
  assert.equal(bodyRefusal(new Request(url, { method: 'POST', headers: { 'transfer-encoding': 'chunked' } }), 64), 411);
});

test('the limit of each route that reads a body', () => {
  assert.equal(bodyLimit('/api/contact')![0], 64 * 1024);
  assert.deepEqual(bodyLimit('/api/chat'), [64 * 1024, 'invalid']);
  assert.equal(bodyLimit('/api/contact/[id]/file')![0], 4 * 1024 ** 2);
  assert.equal(bodyLimit('/api/panel/[...path]', 'upload')![0], 10 * 1024 ** 2);
  assert.equal(bodyLimit('/api/panel/[...path]', 'login')![0], 100 * 1024);
  assert.equal(bodyLimit('/api/panel/[...path]', 'posts/uno')![0], 1024 ** 2);
  assert.equal(bodyLimit('/api/panel/preview')![0], 1024 ** 2);
  assert.equal(bodyLimit('/404'), undefined);
});

test('the session is kept, and a made up one is replaced', () => {
  const { values, cookies } = jar({ 'propstgonz-session': 'anything' });
  const session = startSession(cookies);
  assert.match(session, /^[0-9a-f-]{36}$/);
  assert.equal(values['propstgonz-session'], session);
  assert.equal(startSession(cookies), session);
});
