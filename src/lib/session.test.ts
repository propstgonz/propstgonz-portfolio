import assert from 'node:assert/strict';
import test from 'node:test';
import type { AstroCookies } from 'astro';
import { mayAddDetails, startSession } from './session.ts';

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

test('the session is kept, and a made up one is replaced', () => {
  const { values, cookies } = jar({ 'propstgonz-session': 'anything' });
  const session = startSession(cookies);
  assert.match(session, /^[0-9a-f-]{36}$/);
  assert.equal(values['propstgonz-session'], session);
  assert.equal(startSession(cookies), session);
});
