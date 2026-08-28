'use strict';

const http = require('http');
const dgram = require('dgram');
const dns = require('dns').promises;
const os = require('os');
const utils = require('@iobroker/adapter-core');
const { AccessApi, EVENT_NAME, EventDeduplicator, formatAuthenticationType, isGrantedUnlock, normalizeEvent, sanitizeId, selectLanAddress, verifySignature } = require('./lib/core');

class UnifiAccessEvents extends utils.Adapter {
  constructor(options = {}) {
    super({ ...options, name: 'unifi-access-events' });
    this.server = null; this.webhookSecret = ''; this.pulseTimers = new Map(); this.deduplicator = new EventDeduplicator();
    this.registrationTimer = null; this.stopping = false;
    this.registrationAttempt = 0;
    this.on('ready', this.onReady.bind(this));
    this.on('unload', this.onUnload.bind(this));
  }

  async onReady() {
    await this.ensureBaseStates();
    if (!this.config.consoleHost || !this.config.apiToken) {
      await this.fail('Configure consoleHost and apiToken'); return;
    }
    try {
      this.advertisedHost = await this.resolveAdvertisedHost();
      await this.setStateAsync('info.webhookEndpoint', this.endpointUrl(), true);
      await this.startServer();
      await this.registerWithRetry();
    } catch (error) { await this.fail(error.message); }
  }

  async ensureBaseStates() {
    const defs = {
      'info.connection': ['UniFi Access connected', 'boolean', 'indicator.connected', false],
      'info.webhookRegistered': ['Webhook registered', 'boolean', 'indicator', false],
      'info.webhookEndpoint': ['Webhook endpoint', 'string', 'text', ''],
      'info.lastEventAt': ['Last event time', 'string', 'date', ''],
      'info.lastError': ['Last error', 'string', 'text', ''],
      'events.trigger': ['Any door unlock trigger', 'boolean', 'button', false],
      'events.unlockCount': ['Total unlock count', 'number', 'value', 0],
      'events.lastDoorId': ['Last door ID', 'string', 'text', ''],
      'events.lastDoorName': ['Last door name', 'string', 'text', ''],
      'events.lastEventId': ['Last event ID', 'string', 'text', ''],
      'events.actorId': ['Last actor ID', 'string', 'text', ''],
      'events.actorName': ['Last actor name', 'string', 'text', ''],
      'events.authenticationType': ['Last authentication type', 'string', 'text', ''],
      'events.result': ['Last result', 'string', 'text', '']
    };
    for (const [id, [name, type, role, def]] of Object.entries(defs)) {
      await this.setObjectNotExistsAsync(id, { type: 'state', common: { name, type, role, read: true, write: false, def }, native: {} });
      const state = await this.getStateAsync(id); if (!state) await this.setStateAsync(id, def, true);
    }
  }

  endpointUrl() {
    const host = String(this.advertisedHost).replace(/^https?:\/\//, '').replace(/\/$/, '');
    return `http://${host}:${Number(this.config.listenPort || 8787)}/unifi-access/${this.instance}`;
  }

  async resolveAdvertisedHost() {
    const configured = String(this.config.advertisedHost || '').trim();
    if (configured) return configured;
    try {
      const target = await dns.lookup(String(this.config.consoleHost), { family: 4 });
      const address = await new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        socket.once('error', (error) => { socket.close(); reject(error); });
        socket.connect(Number(this.config.apiPort || 12445), target.address, () => {
          const local = socket.address().address; socket.close(); resolve(local);
        });
      });
      if (address && address !== '0.0.0.0' && address !== '127.0.0.1') {
        this.log.info(`Automatically detected ioBroker LAN address ${address}`); return address;
      }
    } catch (error) {
      this.log.warn(`Route-based LAN address detection failed: ${error.message}`);
    }
    const fallback = selectLanAddress(os.networkInterfaces());
    if (!fallback) throw new Error('Could not detect an ioBroker LAN address; configure advertisedHost manually');
    this.log.info(`Using detected ioBroker LAN address ${fallback}`); return fallback;
  }

  startServer() {
    const path = `/unifi-access/${this.instance}`;
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        if (req.method !== 'POST' || req.url !== path) { res.writeHead(404).end(); return; }
        if (!String(req.headers['content-type'] || '').toLowerCase().includes('application/json')) { res.writeHead(415).end(); return; }
        const chunks = []; let size = 0;
        req.on('data', (chunk) => { size += chunk.length; if (size <= 1048576) chunks.push(chunk); else req.destroy(); });
        req.on('end', () => {
          try {
            if (!this.webhookSecret) throw new Error('Webhook registration is not ready');
            const raw = Buffer.concat(chunks); verifySignature(raw, req.headers.signature, this.webhookSecret);
            const payload = JSON.parse(raw.toString('utf8'));
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"code":"SUCCESS","data":null,"msg":"success"}');
            setImmediate(() => this.processEvent(payload).catch((error) => this.fail(`Event processing failed: ${error.message}`)));
          } catch (error) {
            this.log.warn(`Rejected webhook: ${error.message}`); res.writeHead(error.message.includes('ready') ? 503 : 401).end();
          }
        });
      });
      this.server.once('error', reject);
      this.server.listen(Number(this.config.listenPort || 8787), this.config.listenAddress || '0.0.0.0', resolve);
    });
  }

  async registerWebhook() {
    const api = new AccessApi({ host: this.config.consoleHost, port: Number(this.config.apiPort || 12445),
      token: this.config.apiToken, verifyTls: this.config.verifyTlsCertificate === true });
    const name = `ioBroker unifi-access-events.${this.instance}`; const endpoint = this.endpointUrl();
    const list = await api.listWebhooks(); const existing = Array.isArray(list) ? list.find((item) => item.name === name) : null;
    const body = { name, endpoint, events: [EVENT_NAME] };
    const registered = existing && existing.endpoint === endpoint && existing.events?.includes(EVENT_NAME)
      ? existing : existing ? await api.updateWebhook(existing.id, body) : await api.createWebhook(body);
    this.webhookSecret = registered?.secret || existing?.secret || '';
    if (!this.webhookSecret) throw new Error('UniFi did not return a webhook signing secret');
    this.registrationAttempt = 0;
    await this.setStateAsync('info.connection', true, true); await this.setStateAsync('info.webhookRegistered', true, true);
    await this.setStateAsync('info.webhookEndpoint', endpoint, true); await this.setStateAsync('info.lastError', '', true);
  }

  async registerWithRetry() {
    try { await this.registerWebhook(); }
    catch (error) {
      await this.fail(`Webhook registration failed: ${error.message}`);
      await this.setStateAsync('info.webhookRegistered', false, true);
      const delays = [5000, 15000, 45000, 60000];
      const delay = delays[Math.min(this.registrationAttempt, delays.length - 1)];
      this.registrationAttempt += 1;
      if (!this.stopping) this.registrationTimer = setTimeout(() => this.registerWithRetry(), delay);
    }
  }

  async ensureDoorStates(event) {
    const root = `doors.${sanitizeId(event.doorId)}`;
    await this.setObjectNotExistsAsync(root, { type: 'channel', common: { name: event.doorName }, native: { doorId: event.doorId, doorName: event.doorName } });
    await this.extendObjectAsync(root, { common: { name: event.doorName }, native: { doorId: event.doorId, doorName: event.doorName } });
    const defs = {
      trigger: ['Unlock trigger', 'boolean', 'button', false], unlockCount: ['Unlock count', 'number', 'value', 0],
      lastUnlockAt: ['Last unlock time', 'string', 'date', ''], lastEventId: ['Last event ID', 'string', 'text', ''],
      actorId: ['Actor ID', 'string', 'text', ''], actorName: ['Actor name', 'string', 'text', ''],
      authenticationType: ['Authentication type', 'string', 'text', ''], result: ['Result', 'string', 'text', '']
    };
    for (const [key, [name, type, role, def]] of Object.entries(defs)) {
      await this.setObjectNotExistsAsync(`${root}.${key}`, { type: 'state', common: { name: `${event.doorName}: ${name}`, type, role, read: true, write: false, def }, native: { doorId: event.doorId, doorName: event.doorName } });
      await this.extendObjectAsync(`${root}.${key}`, { common: { name: `${event.doorName}: ${name}` }, native: { doorId: event.doorId, doorName: event.doorName } });
    }
    return root;
  }

  async processEvent(payload) {
    if (!isGrantedUnlock(payload)) return;
    const event = normalizeEvent(payload); if (this.deduplicator.has(event.eventId)) return;
    const root = await this.ensureDoorStates(event); const previous = await this.getStateAsync(`${root}.lastEventId`);
    if (previous?.val === event.eventId) { this.deduplicator.add(event.eventId); return; }
    this.deduplicator.add(event.eventId);
    const doorCount = Number((await this.getStateAsync(`${root}.unlockCount`))?.val || 0) + 1;
    const totalCount = Number((await this.getStateAsync('events.unlockCount'))?.val || 0) + 1;
    const fields = { lastUnlockAt: event.timestamp, lastEventId: event.eventId, actorId: event.actorId,
      actorName: event.actorName, authenticationType: event.authenticationType, result: event.result };
    for (const [key, value] of Object.entries(fields)) await this.setStateAsync(`${root}.${key}`, value, true);
    await this.setStateAsync(`${root}.unlockCount`, doorCount, true);
    const global = { 'info.lastEventAt': event.timestamp, 'events.unlockCount': totalCount, 'events.lastDoorId': event.doorId,
      'events.lastDoorName': event.doorName, 'events.lastEventId': event.eventId, 'events.actorId': event.actorId,
      'events.actorName': event.actorName, 'events.authenticationType': event.authenticationType, 'events.result': event.result };
    for (const [id, value] of Object.entries(global)) await this.setStateAsync(id, value, true);
    const authType = formatAuthenticationType(event.authenticationType);
    const rawAuthType = event.authenticationType || 'unknown';
    const userName = event.actorName || 'Unknown user';
    const userId = event.actorId || 'unknown';
    this.log.info(`Successful unlock: door "${event.doorName}" (${event.doorId}), user "${userName}" (${userId}), authentication ${authType} (${rawAuthType})`);
    await this.pulse(`${root}.trigger`); await this.pulse('events.trigger');
  }

  async pulse(id) {
    if (this.pulseTimers.has(id)) clearTimeout(this.pulseTimers.get(id));
    await this.setStateAsync(id, true, true);
    const timer = setTimeout(() => { this.pulseTimers.delete(id); this.setStateAsync(id, false, true).catch((e) => this.log.warn(e.message)); }, Number(this.config.pulseDurationMs || 1000));
    this.pulseTimers.set(id, timer);
  }

  async fail(message) {
    this.log.error(message); await this.setStateAsync('info.connection', false, true); await this.setStateAsync('info.lastError', message, true);
  }

  onUnload(callback) {
    this.stopping = true; if (this.registrationTimer) clearTimeout(this.registrationTimer);
    for (const timer of this.pulseTimers.values()) clearTimeout(timer);
    if (this.server) this.server.close(() => callback()); else callback();
  }
}

if (require.main !== module) module.exports = (options) => new UnifiAccessEvents(options);
else new UnifiAccessEvents();
