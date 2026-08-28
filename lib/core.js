'use strict';

const crypto = require('crypto');
const https = require('https');

const EVENT_NAME = 'access.door.unlock';

function parseSignature(header) {
  const parts = Object.fromEntries(String(header || '').split(',').map((part) => part.trim().split('=')));
  const timestamp = Number(parts.t);
  if (!Number.isInteger(timestamp) || !/^[a-f0-9]{64}$/i.test(parts.v1 || '')) {
    throw new Error('Invalid Signature header');
  }
  return { timestamp, digest: Buffer.from(parts.v1, 'hex') };
}

function verifySignature(rawBody, header, secret, nowMs = Date.now(), maxAgeSec = 300) {
  const { timestamp, digest } = parseSignature(header);
  if (Math.abs(Math.floor(nowMs / 1000) - timestamp) > maxAgeSec) throw new Error('Expired webhook signature');
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  if (digest.length !== expected.length || !crypto.timingSafeEqual(digest, expected)) throw new Error('Invalid webhook signature');
  return true;
}

function isGrantedUnlock(payload) {
  if (payload?.event !== EVENT_NAME) return false;
  const result = String(payload?.data?.object?.result || '').trim().toLowerCase();
  return result === 'access granted' || result === 'access';
}

function normalizeEvent(payload, receivedAt = Date.now()) {
  const data = payload?.data || {};
  const location = data.location || {};
  if (!payload?.event_object_id || !location.id) throw new Error('Unlock event is missing event or door ID');
  return {
    eventId: String(payload.event_object_id),
    doorId: String(location.id),
    doorName: String(location.name || location.id),
    timestamp: new Date(receivedAt).toISOString(),
    actorId: String(data.actor?.id || ''),
    actorName: String(data.actor?.name || ''),
    authenticationType: String(data.object?.authentication_type || ''),
    result: String(data.object?.result || '')
  };
}

function formatAuthenticationType(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'Unknown';
  const key = raw.toUpperCase().replace(/[\s-]+/g, '_');
  const labels = {
    NFC: 'NFC card',
    PIN: 'PIN',
    PIN_CODE: 'PIN',
    CALL: 'doorbell call',
    MOBILE: 'mobile unlock',
    MOBILE_BUTTON: 'mobile button',
    MOBILE_TAP: 'mobile tap',
    REMOTE: 'remote unlock',
    REMOTE_UNLOCK: 'remote unlock',
    FACE: 'face recognition',
    FACE_RECOGNITION: 'face recognition',
    FINGERPRINT: 'fingerprint',
    QR: 'QR code',
    QR_CODE: 'QR code',
    TOUCH_PASS: 'Touch Pass',
    HAND_WAVE: 'hand wave',
    LICENSE_PLATE: 'license plate'
  };
  return labels[key] || raw.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function sanitizeId(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'unknown';
}

function selectLanAddress(interfaces) {
  const addresses = Object.values(interfaces || {}).flat().filter((entry) =>
    entry && entry.family === 'IPv4' && !entry.internal && entry.address && !entry.address.startsWith('169.254.')
  );
  const privateAddress = addresses.find((entry) => /^10\./.test(entry.address) || /^192\.168\./.test(entry.address) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(entry.address));
  return (privateAddress || addresses[0])?.address || '';
}

class EventDeduplicator {
  constructor(limit = 100) { this.limit = limit; this.ids = new Map(); }
  has(id) { return this.ids.has(id); }
  add(id) {
    this.ids.set(id, true);
    while (this.ids.size > this.limit) this.ids.delete(this.ids.keys().next().value);
  }
}

class AccessApi {
  constructor({ host, port = 12445, token, verifyTls = false, timeoutMs = 10000 }) {
    this.host = host; this.port = port; this.token = token; this.verifyTls = verifyTls; this.timeoutMs = timeoutMs;
  }
  request(method, path, body) {
    const payload = body === undefined ? '' : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = https.request({ hostname: this.host, port: this.port, path, method,
        rejectUnauthorized: this.verifyTls, timeout: this.timeoutMs,
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}) }
      }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed; try { parsed = text ? JSON.parse(text) : {}; } catch (_) { parsed = null; }
          if (res.statusCode < 200 || res.statusCode >= 300 || !parsed || (parsed.code && parsed.code !== 'SUCCESS')) {
            const error = new Error(`UniFi Access API ${method} ${path} failed (${res.statusCode}): ${parsed?.msg || text}`);
            error.statusCode = res.statusCode; reject(error); return;
          }
          resolve(parsed.data);
        });
      });
      req.on('timeout', () => req.destroy(new Error('UniFi Access API request timed out')));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }
  listWebhooks() { return this.request('GET', '/api/v1/developer/webhooks/endpoints'); }
  createWebhook(body) { return this.request('POST', '/api/v1/developer/webhooks/endpoints', body); }
  updateWebhook(id, body) { return this.request('PUT', `/api/v1/developer/webhooks/endpoints/${encodeURIComponent(id)}`, body); }
}

module.exports = { AccessApi, EVENT_NAME, EventDeduplicator, formatAuthenticationType, isGrantedUnlock, normalizeEvent, parseSignature, sanitizeId, selectLanAddress, verifySignature };
