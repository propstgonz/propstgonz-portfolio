import assert from 'node:assert/strict';
import test from 'node:test';
import { isPageView, isPanelRoute, visitOf } from './visits.ts';

const html = (status = 200) => new Response('', { status, headers: { 'content-type': 'text/html' } });
const get = (headers: Record<string, string> = {}, method = 'GET') =>
  new Request('https://x.test/blog?q=1', { method, headers });

test('only pages served to a visitor are counted', () => {
  assert.ok(isPageView(get(), html(), '/blog'));
  assert.ok(!isPageView(get({}, 'HEAD'), html(), '/blog'));
  assert.ok(!isPageView(get({}, 'POST'), html(), '/blog'));
  assert.ok(!isPageView(get(), html(404), '/404'));
  assert.ok(!isPageView(get(), html(500), '/blog'));
  assert.ok(!isPageView(get(), Response.json({}), '/api/counter'));
  assert.ok(!isPageView(get(), html(), '/panel'));
  assert.ok(!isPageView(get({ 'sec-purpose': 'prefetch;prerender' }), html(), '/blog'));
  assert.ok(!isPageView(get({ 'x-translate': '1' }), html(), '/blog'));
});

test('panel routes', () => {
  for (const route of ['/panel', '/api/panel/[...path]', '/api/panel/preview']) {
    assert.ok(isPanelRoute(route), route);
  }
  for (const route of ['/', '/404', '/api/contact', '/panels']) assert.ok(!isPanelRoute(route), route);
});

test('without a session only the IP and the page are sent (plus the user-agent)', () => {
  const request = get({ referer: 'https://other.test/', 'user-agent': 'UA' });
  const url = new URL(request.url);
  assert.deepEqual(visitOf('id-1', request, url, '203.0.113.7', false, undefined), {
    id: 'id-1',
    ip: '203.0.113.7',
    path: '/blog',
    lan: false,
    consent: false,
    userAgent: 'UA',
  });
  assert.deepEqual(visitOf('id-1', request, url, '203.0.113.7', false, 'abc'), {
    id: 'id-1',
    ip: '203.0.113.7',
    path: '/blog',
    lan: false,
    consent: true,
    userAgent: 'UA',
    referrer: 'https://other.test/',
    session: 'abc',
  });
});
