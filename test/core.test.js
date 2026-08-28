'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EventDeduplicator, formatAuthenticationType, isGrantedUnlock, normalizeEvent, parseSignature, sanitizeId, selectLanAddress, verifySignature } = require('../lib/core');

const payload = { event: 'access.door.unlock', event_object_id: 'evt-1', data: {
  location: { id: 'door-id', name: 'Front Door' }, actor: { id: 'user-1', name: 'Haymo' },
  object: { authentication_type: 'NFC', result: 'Access Granted' }
} };

test('validates official webhook signature and age', () => {
  const raw = Buffer.from(JSON.stringify(payload)); const now = 1700000000000; const timestamp = now / 1000;
  const digest = crypto.createHmac('sha256', 'secret').update(`${timestamp}.`).update(raw).digest('hex');
  assert.equal(verifySignature(raw, `t=${timestamp},v1=${digest}`, 'secret', now), true);
  assert.throws(() => verifySignature(raw, `t=${timestamp},v1=${'0'.repeat(64)}`, 'secret', now), /Invalid webhook signature/);
  assert.throws(() => verifySignature(raw, `t=${timestamp - 301},v1=${digest}`, 'secret', now), /Expired/);
});

test('rejects malformed signatures', () => assert.throws(() => parseSignature('bad'), /Invalid/));
test('filters only successful unlocks', () => {
  assert.equal(isGrantedUnlock(payload), true);
  assert.equal(isGrantedUnlock({ ...payload, data: { ...payload.data, object: { result: 'Blocked' } } }), false);
  assert.equal(isGrantedUnlock({ ...payload, event: 'other' }), false);
});
test('normalizes privacy-safe event metadata', () => assert.deepEqual(normalizeEvent(payload, 0), {
  eventId: 'evt-1', doorId: 'door-id', doorName: 'Front Door', timestamp: '1970-01-01T00:00:00.000Z',
  actorId: 'user-1', actorName: 'Haymo', authenticationType: 'NFC', result: 'Access Granted'
}));
test('deduplicates with a bounded cache', () => {
  const d = new EventDeduplicator(2); d.add('a'); d.add('b'); assert.equal(d.has('a'), true); d.add('c'); assert.equal(d.has('a'), false);
});
test('creates stable state-safe IDs', () => assert.equal(sanitizeId('Door ID: 12'), 'door_id_12'));
test('formats authentication types for logs', () => {
  assert.equal(formatAuthenticationType('NFC'), 'NFC card');
  assert.equal(formatAuthenticationType('PIN_CODE'), 'PIN');
  assert.equal(formatAuthenticationType('TOUCH_PASS'), 'Touch Pass');
  assert.equal(formatAuthenticationType('future_method'), 'Future Method');
  assert.equal(formatAuthenticationType(''), 'Unknown');
});
test('selects a private non-internal LAN address', () => assert.equal(selectLanAddress({
  lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
  vpn: [{ family: 'IPv4', address: '100.64.0.2', internal: false }],
  lan: [{ family: 'IPv4', address: '192.168.1.50', internal: false }]
}), '192.168.1.50'));
