import assert from 'node:assert/strict';
import test from 'node:test';
import { isLanIp, resolveClientIp } from './ip.ts';

const LAN = '192.168.0.0/16, 10.0.0.0/8, fd00::/8';

test('only the listed networks', () => {
  assert.ok(isLanIp('192.168.1.5', LAN));
  assert.ok(isLanIp('10.9.9.9', LAN));
  assert.ok(isLanIp('fd12::1', LAN));
  assert.ok(!isLanIp('203.0.113.7', LAN));
  assert.ok(!isLanIp('2001:db8::1', LAN));
  assert.ok(!isLanIp('unknown', LAN));
});

test('IPv4 mapped in IPv6 counts as IPv4', () => {
  assert.ok(isLanIp('::ffff:192.168.1.5', LAN));
  assert.ok(isLanIp('::FFFF:10.0.0.1', LAN));
  assert.ok(!isLanIp('::ffff:203.0.113.7', LAN));
});

test('empty or wrong list: nobody gets in', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  for (const list of ['', ' , ', '192.168.0.0', '192.168.0.0/33', 'mi-red/8', '10.0.0.0/8, oops']) {
    assert.ok(!isLanIp('10.0.0.1', list), `"${list}"`);
  }
  assert.ok(!isLanIp('10.0.0.1'));
  assert.ok(warn.mock.callCount() >= 6);
});

test('the client IP is the last one of X-Forwarded-For', () => {
  const from = (header: string, clientAddress = '::ffff:172.18.0.2') =>
    resolveClientIp({
      request: new Request('http://x.test', { headers: header ? { 'x-forwarded-for': header } : {} }),
      clientAddress,
    });
  assert.equal(from('192.168.1.5, 203.0.113.7'), '203.0.113.7');
  assert.equal(from('::ffff:192.168.1.5'), '192.168.1.5');
  assert.equal(from(''), '172.18.0.2');
});
