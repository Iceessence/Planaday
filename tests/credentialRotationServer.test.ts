// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerAuthStore } from '../server/auth';
import { SyncDatabase } from '../server/db';
import { buildDayplanaServer } from '../server/index';

const id = () => randomBytes(24).toString('hex');
const authorization = (token: string) => ({ authorization: 'Bearer ' + token });
const dirs: string[] = [];
const createDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'planaday-credential-rotation-'));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('targeted device credential rotation', () => {
  it('resumes through restart, rejects duplicate concurrent operations, and retains device authorization and audit identity', async () => {
    const dir = await createDir();
    let db = new SyncDatabase(dir);
    try {
      let auth = new ServerAuthStore(db.getRawDb(), true);
      const owner = auth.issueDeviceToken('device-owner', 'Owner', 'owner', null);
      const member = auth.issueDeviceToken('device-shared', 'Restricted', 'member', ['ws_personal']);
      const before = auth.verifyBearerToken(member.token);
      const operation = id();
      expect(auth.startTokenRotation('not-a-valid-credential', operation)).toBe('unauthorized');
      const started = auth.startTokenRotation(member.token, operation);
      if (typeof started === 'string') throw new Error(started);
      expect(auth.verifyBearerToken(started.token)).toBeNull();
      expect(auth.startTokenRotation(owner.token, operation)).toBe('pending');
      expect(auth.startTokenRotation(member.token, id())).toBe('pending');
      expect(auth.confirmTokenRotation(owner.token, operation)).toBeNull();
      db.close();
      db = new SyncDatabase(dir);
      auth = new ServerAuthStore(db.getRawDb(), true);
      expect(auth.startTokenRotation(member.token, operation)).toEqual(started);
      expect(auth.confirmTokenRotation(started.token, operation)).toEqual({ tokenId: member.tokenId, changed: true });
      expect(auth.confirmTokenRotation(started.token, operation)).toEqual({ tokenId: member.tokenId, changed: false });
      const historicalBackup = JSON.stringify({ settings: { syncAuthToken: member.token } });
      expect(auth.verifyBearerToken(JSON.parse(historicalBackup).settings.syncAuthToken)).toBeNull();
      expect(auth.verifyBearerToken(started.token)).toEqual(before);
      expect(auth.verifyBearerToken(owner.token)?.deviceId).toBe('device-owner');
      expect(auth.listDevices()).toHaveLength(2);
      db.close();
      db = new SyncDatabase(dir);
      auth = new ServerAuthStore(db.getRawDb(), true);
      expect(auth.verifyBearerToken(member.token)).toBeNull();
      expect(auth.verifyBearerToken(started.token)).toEqual(before);
      const sqliteBytes = Buffer.concat(await Promise.all(['dayplana.sqlite', 'dayplana.sqlite-wal']
        .map(file => readFile(join(dir, file)).catch(() => Buffer.alloc(0)))));
      expect(sqliteBytes.includes(member.token)).toBe(false);
      expect(sqliteBytes.includes(started.token)).toBe(false);
    } finally { db.close(); }
  });

  it('expires an unfinished rotation without disturbing sign-in and prevents a revoked device from completing it', async () => {
    const db = new SyncDatabase(await createDir());
    try {
      const auth = new ServerAuthStore(db.getRawDb(), true);
      const device = auth.issueDeviceToken('old-device', 'Device', 'owner', null);
      const operation = id();
      const now = Date.now();
      const started = auth.startTokenRotation(device.token, operation, now);
      if (typeof started === 'string') throw new Error(started);
      expect(auth.confirmTokenRotation(started.token, operation, started.expiresAt)).toBeNull();
      expect(auth.verifyBearerToken(device.token)).not.toBeNull();
      const nextId = id();
      const next = auth.startTokenRotation(device.token, nextId, started.expiresAt);
      if (typeof next === 'string') throw new Error(next);
      expect(auth.revokeToken(device.tokenId).ok).toBe(true);
      expect(auth.confirmTokenRotation(next.token, nextId, started.expiresAt)).toBeNull();
      expect(auth.verifyBearerToken(device.token)).toBeNull();
    } finally { db.close(); }
  });

  it('closes an active old stream while preserving other devices and rejects old credentials on protected routes', async () => {
    let code = '';
    const { app } = await buildDayplanaServer({ dataDir: await createDir(), onSetupCode: value => { code = value; } });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const request = (url: string, token?: string, body?: object, method = body ? 'POST' : 'GET') => fetch(address + url, {
      method, headers: { ...token && authorization(token), ...body && { 'content-type': 'application/json' } },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(3000),
    });
    try {
      const owner = await request('/api/auth/setup', undefined, { setupCode: code, passphrase: 'isolated fixture owner phrase', deviceId: 'owner' }).then(r => r.json());
      const pairing = await request('/api/auth/pair-code', owner.token, { role: 'member', allowedWorkspaces: ['ws_personal'] }).then(r => r.json());
      const member = await request('/api/auth/pair', undefined, { code: pairing.code, deviceId: 'member' }).then(r => r.json());
      expect((await request('/api/auth/revoke', member.token, { tokenId: owner.tokenId })).status).toBe(403);
      const events = await request('/api/sync/events', member.token);
      const reader = events.body!.getReader();
      expect(Buffer.from((await reader.read()).value!).toString()).toContain('event: connected');

      const rotationId = id();
      const created = await request('/api/auth/rotation/start', member.token, { rotationId });
      expect(created.headers.get('cache-control')).toBe('no-store');
      const { token: replacement } = await created.json();
      expect((await request('/api/sync/pull', replacement)).status).toBe(401);
      expect((await request('/api/auth/rotation/confirm', replacement, { rotationId })).status).toBe(200);
      expect((await reader.read()).done).toBe(true);
      for (const [url, method] of [
        ['/api/sync/pull', 'GET'], ['/api/sync/push', 'POST'], ['/api/sync/events', 'GET'],
        ['/api/blobs/' + 'b'.repeat(64), 'GET'], ['/api/blobs/' + 'b'.repeat(64), 'PUT'], ['/api/storage/info', 'GET'],
      ]) {
        expect((await request(url, member.token, method === 'POST' ? {} : undefined, method)).status).toBe(401);
      }
      expect((await request('/api/sync/pull', replacement)).status).toBe(200);
      expect((await request('/api/sync/pull', owner.token)).status).toBe(200);
      const rejectedTransport = await app.inject({
        method: 'POST', url: '/api/auth/rotation/start', remoteAddress: '192.0.2.10',
        headers: { ...authorization(owner.token), 'x-forwarded-proto': 'https' }, payload: { rotationId: id() },
      });
      expect(rejectedTransport.json().code).toBe('PROTECTED_TRANSPORT_REQUIRED');
    } finally { await app.close(); }
  });

  it('encrypts relay credentials with the external key and returns redacted configuration', async () => {
    const dir = await createDir();
    const outside = await createDir();
    const keyFile = join(outside, 'relay.key');
    await writeFile(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
    vi.stubEnv('PLANADAY_PUSH_KEY_FILE', keyFile);
    let { app } = await buildDayplanaServer({ dataDir: dir, requireAuth: false });
    try {
      const destination = 'https://ntfy.invalid/' + id();
      const save = await app.inject({ method: 'POST', url: '/api/push-config', payload: { ntfyPushUrl: destination, notifyAlarms: true } });
      expect(save.json()).toMatchObject({ ok: true, config: { destinationConfigured: true, credentialStorage: 'protected' } });
      expect(save.body).not.toContain(destination);
      await app.close();
      expect((await readFile(join(dir, 'dayplana.sqlite'))).includes(destination)).toBe(false);
      ({ app } = await buildDayplanaServer({ dataDir: dir, requireAuth: false }));
      expect((await app.inject('/api/push-config')).json()).toMatchObject({ destinationConfigured: true, credentialStorage: 'protected' });
    } finally { await app.close(); }
  });
});
