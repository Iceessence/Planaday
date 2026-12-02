// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { buildDayplanaServer } from '../server/index.js';
import { SyncDatabase } from '../server/db.js';
import { ServerAlarmScheduler } from '../server/alarmScheduler.js';
import { PushDelivery } from '../server/pushDelivery.js';
import { testServerConnection } from '../src/core/sync';
import { PLANADAY_RELEASE } from '../src/core/releaseInfo';
import { buildFixtureServer } from './helpers/serverFixture';

const directories: string[] = [];
function fixture() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-reliability-'));
  directories.push(dataDir);
  return dataDir;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('server initial ownership and readiness', () => {
  test('a fresh server requires authentication and a setup code', async () => {
    const { app } = await buildDayplanaServer({ dataDir: fixture() });
    try {
      const status = await app.inject('/api/health');
      const setup = await app.inject({
        method: 'POST', url: '/api/auth/setup', payload: { passphrase: 'isolated test passphrase' },
      });
      expect([status.json().authEnabled, setup.statusCode]).toEqual([true, 403]);
    } finally {
      await app.close();
    }
  });

  test('approves the app origin and denies other website origins', async () => {
    const { app } = await buildDayplanaServer({ dataDir: fixture() });
    try {
      const header = 'access-control-allow-origin';
      const appOrigin = await app.inject({ url: '/api/health', headers: { origin: 'http://localhost' } });
      const otherOrigin = await app.inject({ url: '/api/health', headers: { origin: 'https://site.example' } });
      expect(appOrigin.headers[header]).toBe('http://localhost');
      expect(otherOrigin.headers[header]).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  test('marks missing required attachment storage as unavailable', async () => {
    const dataDir = fixture();
    const { app } = await buildDayplanaServer({ dataDir });
    try {
      await app.ready();
      fs.renameSync(path.join(dataDir, 'blobs'), path.join(dataDir, 'blobs-unavailable'));
      const response = await app.inject('/api/health');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ ok: false, ready: false, storageAvailable: false });
      expect((await app.inject('/api/auth/status')).statusCode).toBe(503);
      fs.renameSync(path.join(dataDir, 'blobs-unavailable'), path.join(dataDir, 'blobs'));
      expect((await app.inject('/api/health')).json()).toMatchObject({ ok: true, ready: true });
    } finally {
      await app.close();
    }
  });

  test('stores a verification hash and consumes it atomically for a single initial owner even across restart', async () => {
    const dataDir = fixture();
    const first = await buildFixtureServer({ dataDir });
    const auth = (code: string | undefined) => ({ setupCode: code, passphrase: 'test fixture passphrase', deviceId: 'first-install' });
    const setup = (payload: ReturnType<typeof auth>) => first.app.inject({ method: 'POST', url: '/api/auth/setup', payload });
    let token: string;
    let originalServerId: string;
    try {
      const health = await first.app.inject('/api/health');
      originalServerId = health.json().serverId;
      expect(health.body).not.toContain(first.setupCode);
      expect((await first.app.inject('/api/auth/status')).body).not.toContain(first.setupCode);
      const hash = first.syncDb.getRawDb().prepare('SELECT code_hash FROM auth_initial_setup').get()?.code_hash;
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(hash).not.toContain(first.setupCode);
      expect((await setup(auth('incorrect-fixture-code'))).statusCode).toBe(403);
      const results = await Promise.all([setup(auth(first.setupCode)), setup(auth(first.setupCode))]);
      expect(results.map(response => response.statusCode).sort()).toEqual([200, 409]);
      token = results.find(response => response.statusCode === 200)!.json().token;
      expect(first.syncDb.getRawDb().prepare('SELECT code_hash FROM auth_initial_setup').get()).toBeUndefined();
      expect((await setup(auth(first.setupCode))).statusCode).toBe(409);
    } finally {
      await first.app.close();
    }
    const reopened = await buildFixtureServer({ dataDir, requireExistingDatabase: true });
    try {
      expect(reopened.setupCode).toBeUndefined();
      const status = await reopened.app.inject({ url: '/api/auth/status', headers: { authorization: `Bearer ${token}` } });
      expect(status.json()).toMatchObject({ authenticated: true, setupCodeRequired: false, serverId: originalServerId });
    } finally {
      await reopened.app.close();
    }
  });

  test('rate limits unsuccessful setup and rotates an unused seed at startup', async () => {
    const dataDir = fixture();
    const initial = await buildFixtureServer({ dataDir });
    await initial.app.close();
    const second = await buildFixtureServer({ dataDir });
    try {
      const send = (setupCode?: string) => second.app.inject({ method: 'POST', url: '/api/auth/setup',
        payload: { setupCode, passphrase: 'test fixture passphrase' } });
      expect(second.setupCode).not.toBe(initial.setupCode);
      for (let i = 0; i < 15; i++) expect((await send(initial.setupCode)).statusCode).toBe(403);
      expect((await send(second.setupCode)).statusCode).toBe(429);
    } finally {
      await second.app.close();
    }
  });

  test('allows exact Android, Windows, same-origin and configured cross-origin requests', async () => {
    const configured = 'https://web.example:8443';
    const { app, setupCode } = await buildFixtureServer({ dataDir: fixture(), allowedOrigins: configured });
    try {
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupCode, passphrase: 'fixture passphrase' } });
      const authorization = `Bearer ${setup.json().token}`;
      for (const origin of ['http://localhost', 'https://localhost', 'http://127.0.0.1:41932', 'http://docker.example:3000', configured]) {
        const headers = { host: 'docker.example:3000', origin, authorization };
        const preflight = await app.inject({ method: 'OPTIONS', url: '/api/sync/pull', headers: {
          ...headers, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization',
        } });
        expect(preflight.headers['access-control-allow-origin']).toBe(origin);
        const sync = await app.inject({ url: '/api/sync/pull', headers });
        expect(sync.statusCode).toBe(200);
        expect(sync.headers['access-control-allow-origin']).toBe(origin);
      }
      for (const origin of ['https://localhost.unapproved.example', 'http://127.0.0.1:41931', 'https://web.example', 'null']) {
        const denied = await app.inject({ url: '/api/sync/pull', headers: { origin, authorization } });
        expect(denied.headers['access-control-allow-origin']).toBeUndefined();
      }
      expect((await app.inject({ url: '/api/sync/pull', headers: { authorization } })).statusCode).toBe(200);
      expect((await app.inject({ url: '/api/sync/pull', headers: { origin: configured } })).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  test('rejects invalid startup configuration and protects unavailable existing data', async () => {
    const dataDir = fixture();
    await expect(buildDayplanaServer({ dataDir, allowedOrigins: '*' })).rejects.toThrow('exact HTTP or HTTPS origins');
    await expect(buildDayplanaServer({ dataDir, requireExistingDatabase: true })).rejects.toThrow('configured database is missing');
    expect(fs.existsSync(path.join(dataDir, 'dayplana.sqlite'))).toBe(false);
    fs.writeFileSync(path.join(dataDir, 'dayplana.sqlite-wal'), 'fixture existing WAL');
    await expect(buildDayplanaServer({ dataDir })).rejects.toThrow('configured database is missing');
    expect(fs.existsSync(path.join(dataDir, 'dayplana.sqlite'))).toBe(false);
    const inaccessibleDir = fixture();
    fs.writeFileSync(path.join(inaccessibleDir, 'blobs'), 'fixture blocked directory');
    await expect(buildDayplanaServer({ dataDir: inaccessibleDir })).rejects.toThrow();
    expect(fs.existsSync(path.join(inaccessibleDir, 'dayplana.sqlite'))).toBe(false);
  });

  test('reports database loss without exposing exceptions and distinguishes compatible remote release identities', async () => {
    const { app, syncDb } = await buildFixtureServer({ dataDir: fixture() });
    try {
      const actual = (await app.inject('/api/health')).json();
      expect(actual).toMatchObject({ ok: true, ready: true, version: PLANADAY_RELEASE.version, syncProtocolVersion: 2 });
      vi.spyOn(syncDb, 'getServerIdentity').mockImplementationOnce(() => { throw new Error('fixture sensitive path'); });
      const failure = await app.inject('/api/health');
      expect(failure.statusCode).toBe(503);
      expect(failure.body).not.toContain('fixture sensitive path');
      const response = (json: object, status = 200) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
      const aliases = ['http://local.example:3000', 'https://remote.example'];
      for (const address of aliases) {
        const result = await testServerConnection(address, async () => response({ ...actual, version: '5.0.9' }));
        expect(result).toMatchObject({ ok: true, version: '5.0.9', serverId: actual.serverId, syncEpoch: actual.syncEpoch });
      }
      expect(await testServerConnection(aliases[0], async () => response(failure.json(), 503)))
        .toMatchObject({ ok: false, reachable: true, error: 'Planaday is reachable. Its database is unavailable.' });
    } finally {
      await app.close();
    }
  });

  test('restricts push diagnostics to owners and keeps serving requests after an unexpected error', async () => {
    let setupCode: string | undefined;
    const { app } = await buildDayplanaServer({ dataDir: fixture(), onSetupCode: code => { setupCode = code; } });
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    app.get('/fixture/failure', async () => { throw new Error('fixture sensitive detail'); });
    try {
      await app.ready();
      const setup = await app.inject({ method: 'POST', url: '/api/auth/setup',
        payload: { setupCode, passphrase: 'fixture passphrase' } });
      const authorization = `Bearer ${setup.json().token}`;
      const diagnostics = '/api/push-config/diagnostics';
      expect((await app.inject(diagnostics)).statusCode).toBe(401);
      expect((await app.inject({ url: diagnostics, headers: { authorization } })).json())
        .toMatchObject({ ok: true, destination: 'Unconfigured', retryStatus: 'idle' });
      const pairing = await app.inject({ method: 'POST', url: '/api/auth/pair-code', headers: { authorization }, payload: { role: 'member' } });
      const member = await app.inject({ method: 'POST', url: '/api/auth/pair',
        payload: { code: pairing.json().code, deviceId: 'fixture-member' } });
      expect((await app.inject({ url: diagnostics, headers: { authorization: `Bearer ${member.json().token}` } })).statusCode).toBe(403);
      const failure = await app.inject('/fixture/failure');
      expect(failure.statusCode).toBe(500);
      expect(JSON.stringify([failure.body, log.mock.calls])).not.toContain('fixture sensitive detail');
      expect((await app.inject('/api/health')).json()).toMatchObject({ ok: true, ready: true });
    } finally {
      await app.close();
    }
  });

  test('closes live authenticated event streams before draining a pending write and preserves its data', async () => {
    const dataDir = fixture();
    let setupCode: string | undefined;
    const { app, syncDb } = await buildDayplanaServer({ dataDir, onSetupCode: code => { setupCode = code; } });
    let accept!: () => void;
    let started!: () => void;
    const processing = new Promise<void>(resolve => { started = resolve; });
    const continueWrite = new Promise<void>(resolve => { accept = resolve; });
    app.post('/fixture/pending', async () => {
      started();
      await continueWrite;
      syncDb.setMeta('fixture_pending_write', 'complete');
      return { ok: true };
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const setup = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { setupCode, passphrase: 'fixture passphrase' } });
    const stream = await fetch(address + '/api/sync/events', {
      headers: { Authorization: `Bearer ${setup.json().token}`, Origin: 'http://localhost' },
      signal: AbortSignal.timeout(2500),
    });
    const reader = stream.body!.getReader();
    const write = fetch(address + '/fixture/pending', { method: 'POST', signal: AbortSignal.timeout(4000) });
    let closing: Promise<void> | undefined;
    try {
      await Promise.race([processing, write.then(() => { throw new Error('Pending request finished too early'); })]);
      closing = app.close();
      expect(stream.headers.get('access-control-allow-origin')).toBe('http://localhost');
      expect(Buffer.from((await reader.read()).value!).toString()).toContain('event: connected');
      expect((await reader.read()).done).toBe(true);
      expect(syncDb.getMeta('fixture_pending_write')).toBeNull();
    } finally {
      accept();
      await Promise.all([write, closing ?? app.close()]);
    }
    const reopened = new SyncDatabase(dataDir);
    try { expect(reopened.getMeta('fixture_pending_write')).toBe('complete'); }
    finally { reopened.close(); }
  });
});

describe('notification transport and replay protection', () => {
  test('delivers plain, emoji and multilingual content over local HTTP with redacted diagnostics', async () => {
    vi.stubEnv('PLANADAY_ALLOW_INSECURE_HTTP', 'true');
    vi.stubEnv('PLANADAY_ALLOWED_OUTBOUND_HOSTS', '127.0.0.1');
    vi.stubEnv('NTFY_ACCESS_TOKEN', 'fixture-access-token');
    const messages: Array<{ path: string; auth?: string; body: Record<string, unknown> }> = [];
    let statuses: number[] = [];
    const upstream = http.createServer(async (req, res) => {
      const parts = [];
      for await (const chunk of req) parts.push(chunk);
      messages.push({ path: req.url!, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(parts).toString('utf8')) });
      res.statusCode = statuses.shift() ?? 200;
      res.end('{}');
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}/prefix/private-fixture-topic`;
    const db = new SyncDatabase(fixture());
    const log = vi.fn();
    const delivery = new PushDelivery(db, log);
    try {
      for (const title of ['Plain message', 'Start 🌅', 'おはよう café']) {
        expect(await delivery.send(url, title, 'fixture body', 'high', ['alarm_clock'])).toMatchObject({ ok: true });
        expect(messages.at(-1)).toEqual({ path: '/prefix/', auth: 'Bearer fixture-access-token',
          body: { topic: 'private-fixture-topic', title, message: 'fixture body', priority: 4, tags: ['alarm_clock'] } });
      }
      statuses = [401];
      expect(await delivery.send(url, 'Authentication check', 'fixture', 'default', [])).toMatchObject({ ok: false, status: 401 });
      expect(delivery.diagnostics(url)).toMatchObject({ retryStatus: 'skipped', failureReason: 'Notification service rejected authentication.' });
      statuses = [429, 429, 429];
      const before = messages.length;
      expect(await delivery.send(url, 'Rate limit check', 'fixture', 'default', [])).toMatchObject({ ok: false, status: 429 });
      expect(messages.length - before).toBe(3);
      const diagnostics = delivery.diagnostics(url);
      expect(diagnostics).toMatchObject({ retryStatus: 'exhausted', attempts: 3 });
      expect(diagnostics.lastSuccess).toBeTruthy();
      expect(diagnostics.lastFailure).toBeTruthy();
      expect(JSON.stringify([diagnostics, log.mock.calls])).not.toMatch(/fixture-access-token|private-fixture-topic|127\.0\.0\.1/);
    } finally {
      await new Promise<void>(resolve => upstream.close(() => resolve()));
      db.close();
    }
  });

  test('observes network failure and keeps a claimed occurrence across SQLite reopen', async () => {
    const dataDir = fixture();
    const now = new Date('2026-12-02T15:00:05Z');
    const db = new SyncDatabase(dataDir);
    const log = vi.fn();
    const outbound = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fixture unexpected failure'));
    // An explicitly approved fixture host keeps the test deterministic without using DNS or network.
    vi.stubEnv('PLANADAY_ALLOWED_OUTBOUND_HOSTS', 'push.example');
    const scheduler = new ServerAlarmScheduler(db, log);
    try {
      scheduler.setConfig({ ntfyPushUrl: 'https://push.example/fixture', timeZone: 'UTC', notifyAlarms: false, notifyEvents: false, notifyChores: false });
      db.applyOperations('fixture-device', [{ opId: 'fixture-timer-op', recordId: 'fixture-timer', operation: 'upsert', baseRev: 0,
        record: { id: 'fixture-timer', workspaceId: 'ws_personal', type: 'timer', title: 'Timer', status: 'active', createdAt: now.toISOString(),
          updatedAt: now.toISOString(), deletedAt: null, rev: 1, deviceId: 'fixture-device', payload: { targetEndMs: now.getTime() - 5000 } } }]);
      await Promise.all([scheduler.tick(now), scheduler.tick(now)]);
      expect(outbound).toHaveBeenCalledOnce();
      expect(scheduler.diagnostics()).toMatchObject({ attempts: 1, retryStatus: 'skipped' });
    } finally {
      await scheduler.stop();
      db.close();
    }
    const reopened = new SyncDatabase(dataDir);
    const again = new ServerAlarmScheduler(reopened, log);
    try {
      await again.tick(now);
      expect(outbound).toHaveBeenCalledOnce();
    } finally {
      await again.stop();
      reopened.close();
    }
  });
});
