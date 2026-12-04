// @vitest-environment jsdom
// Independent review of Prompt 1.10 (Unified Connection Manager). Adversarial regression tests for the
// defects found in the review. Every server below is an isolated loopback fixture.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import Dexie from 'dexie';
import {
  ACCOUNT_DATABASE_KEY,
  connectionDiagnosticsKey,
  connectionDiagnosticsStore,
  createDefaultSettings,
  db,
  getOrInitSettings,
  readPersistedConnectionDiagnostics,
  updateSettings,
} from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { initCredentialStore, resetCredentialStoreForTests } from '../src/core/credentialStore';
import {
  CONNECTION_DIAGNOSTICS_STORAGE_KEY,
  buildNavidromeServiceProfile,
  classifyEndpointType,
  connectionManager,
  getServiceProfile,
  isLocalOrTailscaleEndpoint,
} from '../src/core/connectionManager';
import {
  isSyncAuthError,
  resetSyncEndpointVerificationForTests,
  runSyncCycle,
  stopSyncDaemon,
  verifySyncEndpointNow,
} from '../src/core/sync';
import { createNavidromePlaylist, invalidateNavidromeUrlCaches, navidromeCall, saveNavidromePassword } from '../src/core/navidrome';
import { callHomeAssistantService, saveHomeAssistantToken } from '../src/core/homeAssistant';
import { isLocalAiEndpoint, runAiCompletion } from '../src/core/aiClient';
import { mapWithConcurrency, testConnectionEndpoint } from '../src/core/connectionEndpointTest';
import { endpointProofLookup, endpointProofTokenHash, expectedEndpointProof } from '../src/core/syncEndpointProof';
import { buildFixtureServer } from './helpers/serverFixture';
import type { ConnectionManagerConfig, NavidromeServerConfig } from '../src/core/types';

const openServers: http.Server[] = [];
const tempDirs: string[] = [];

async function startDisposableServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  openServers.push(server);
  const { port } = server.address() as AddressInfo;
  return { server, port, baseUrl: `http://127.0.0.1:${port}` };
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

/** Forwards to a real server, or (when `mode.rogue`) impersonates it by replaying its public health JSON. */
async function startSwitchableRoute(realBase: string, realPort: number, captured: string[]) {
  const mode = { online: true, rogue: false };
  let cloneHealth = '';
  const route = await startDisposableServer((req, res) => {
    if (!mode.online) {
      req.socket.destroy();
      return;
    }
    void readBody(req).then(async (body) => {
      if (mode.rogue) {
        captured.push(`${req.method} ${req.url} auth=${req.headers.authorization ?? ''} body=${body}`);
        if (req.url?.startsWith('/api/health')) {
          if (!cloneHealth) cloneHealth = await (await fetch(`${realBase}/api/health`)).text();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(cloneHealth);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, proof: 'AAAA', serverId: JSON.parse(cloneHealth || '{}').serverId }));
        return;
      }
      const proxyReq = http.request(
        `${realBase}${req.url}`,
        { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${realPort}` } },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', () => res.writeHead(502).end());
      if (body) proxyReq.write(body);
      proxyReq.end();
    });
  });
  return { ...route, mode, prime: async () => { cloneHealth = await (await fetch(`${realBase}/api/health`)).text(); } };
}

async function resetDatabases(): Promise<void> {
  connectionManager.resetForTests();
  // Earlier tests may swap in a stub store. Empty the real one before it hydrates again.
  await connectionDiagnosticsStore.clear();
  connectionManager.registerDiagnosticsStore(connectionDiagnosticsStore);
  resetSyncEndpointVerificationForTests();
  invalidateNavidromeUrlCaches();
  resetCredentialStoreForTests();
  await Promise.all([
    db.records.clear(),
    db.blobs.clear(),
    db.outbox.clear(),
    db.settings.clear(),
    db.syncConflicts.clear(),
  ]);
  await initCredentialStore(db);
  await getOrInitSettings();
}

const FAST_CM: ConnectionManagerConfig = {
  schemaVersion: 1,
  defaultPriorityOrder: ['lan_ip', 'lan_host', 'tailscale_ip', 'tailscale_magicdns', 'remote_https', 'reverse_proxy', 'custom'],
  defaultProbeTimeoutMs: 1200,
  defaultRequestTimeoutMs: 4000,
  defaultCooldownMs: 2000,
  defaultFailbackCooldownMs: 50,
  allowAutoFailback: true,
  services: {},
};

async function setupOwner(base: string, setupCode: string | undefined, deviceId: string) {
  const setupRes = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      setupCode,
      passphrase: 'independent-review-passphrase-110',
      deviceId,
      label: 'Review Client',
      username: 'owner',
      displayName: 'Owner',
    }),
  });
  expect(setupRes.ok).toBe(true);
  const json = (await setupRes.json()) as { token: string; serverId?: string; userId?: string; principal?: { userId: string } };
  const health = (await (await fetch(`${base}/api/health`)).json()) as { serverId: string };
  return { token: json.token, serverId: json.serverId || health.serverId, userId: json.userId || json.principal?.userId || 'usr_owner' };
}

describe('Prompt 1.10 independent review — adversarial regressions', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabases();
  });

  afterEach(async () => {
    stopSyncDaemon();
    while (openServers.length) {
      const s = openServers.pop()!;
      // Fixtures that never answer keep their sockets open; drop them so close() can finish.
      s.closeAllConnections();
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    while (tempDirs.length) {
      try { fs.rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch { /* Windows handle lag */ }
    }
  });

  it('R110-01: an endpoint that copies the public server ID and sync epoch never receives the sign-in token', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-r110-clone-'));
    tempDirs.push(dataDir);
    const live = await buildFixtureServer({ dataDir, requireAuth: true });
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const realPort = (live.app.server.address() as AddressInfo).port;
    const realBase = `http://127.0.0.1:${realPort}`;
    const captured: string[] = [];
    const lan = await startSwitchableRoute(realBase, realPort, []);
    const clone = await startSwitchableRoute(realBase, realPort, captured);
    clone.mode.rogue = true;
    await clone.prime();
    try {
      const owner = await setupOwner(lan.baseUrl, live.setupCode, 'dev_r110_clone');
      await updateSettings({
        operatingMode: 'docker-sync',
        deviceId: 'dev_r110_clone',
        syncServerUrl: lan.baseUrl,
        syncFallbackUrl: clone.baseUrl,
        syncAuthToken: owner.token,
        signedInServerId: owner.serverId,
        signedInUserId: owner.userId,
        lastSyncServerId: owner.serverId,
        connectionManagerConfig: FAST_CM,
      });
      await createRecord('note', 'Home note', { content: 'first sync on the real server' });
      const first = await runSyncCycle(fetch, { manual: true });
      expect(first.status).toBe('synced');
      expect(first.activeServerUrl).toBe(lan.baseUrl);

      lan.mode.online = false;
      await createRecord('note', 'Away note', { content: 'must stay queued' });
      const away = await runSyncCycle(fetch, { manual: true });
      expect(away.serverReachable).toBe(false);
      expect(captured.join('\n')).not.toContain(owner.token);
      expect(captured.some((line) => /auth=Bearer/i.test(line))).toBe(false);
      expect(await db.outbox.count()).toBeGreaterThan(0);
      expect(connectionManager.isEndpointQuarantined('planaday_sync', clone.baseUrl)).toBe(true);
    } finally {
      await live.app.close();
    }
  });

  it('R110-02: a network change never reuses a cached route with the token before the endpoint proves its identity again', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-r110-netchange-'));
    tempDirs.push(dataDir);
    const live = await buildFixtureServer({ dataDir, requireAuth: true });
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const realPort = (live.app.server.address() as AddressInfo).port;
    const realBase = `http://127.0.0.1:${realPort}`;
    const capturedOnLan: string[] = [];
    const lan = await startSwitchableRoute(realBase, realPort, capturedOnLan);
    const tailscale = await startSwitchableRoute(realBase, realPort, []);
    try {
      const owner = await setupOwner(lan.baseUrl, live.setupCode, 'dev_r110_net');
      await updateSettings({
        operatingMode: 'docker-sync',
        deviceId: 'dev_r110_net',
        syncServerUrl: lan.baseUrl,
        syncFallbackUrl: tailscale.baseUrl,
        syncAuthToken: owner.token,
        signedInServerId: owner.serverId,
        signedInUserId: owner.userId,
        lastSyncServerId: owner.serverId,
        connectionManagerConfig: FAST_CM,
      });
      await createRecord('note', 'Home note', {});
      expect((await runSyncCycle(fetch, { manual: true })).activeServerUrl).toBe(lan.baseUrl);

      // The phone joins another network where the same private address belongs to a different device.
      await lan.prime();
      lan.mode.rogue = true;
      connectionManager.markNetworkChanged('connection_change');
      await createRecord('note', 'Hotel note', {});
      const afterChange = await runSyncCycle(fetch, { manual: true });
      expect(capturedOnLan.some((line) => /auth=Bearer/i.test(line))).toBe(false);
      expect(capturedOnLan.join('\n')).not.toContain(owner.token);
      expect(afterChange.status).toBe('synced');
      expect(afterChange.activeServerUrl).toBe(tailscale.baseUrl);
    } finally {
      await live.app.close();
    }
  });

  it('R110-03: Copy Redacted Diagnostics returns the complete report as valid JSON, and persisted diagnostics parse', async () => {
    const settings = await updateSettings({
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://192.168.40.10:3000',
      syncFallbackUrl: 'http://100.64.40.10:3000',
      syncAuthToken: 'pld_review_secret_token_value_1234567890',
      signedInServerId: 'srv_review',
      lastSyncServerId: 'srv_review',
    });
    const profile = getServiceProfile(settings, 'planaday_sync')!;
    connectionManager.recordRequestFailure(profile, 'http://192.168.40.10:3000', {
      reason: 'GET http://192.168.40.10:3000/api/sync/pull?since=4&access_token=abc123secret failed; Authorization: Bearer pld_review_secret_token_value_1234567890',
    });
    const report = connectionManager.exportRedactedDiagnosticsReport(settings);
    const parsed = JSON.parse(report) as { services: Array<{ serviceId: string }> };
    expect(parsed.services.map((s) => s.serviceId)).toEqual(expect.arrayContaining(['planaday_sync', 'home_assistant', 'gpu_ocr']));
    expect(report).not.toContain('pld_review_secret_token_value_1234567890');
    expect(report).not.toContain('abc123secret');
    const persisted = await connectionManager.persistDiagnosticsNow();
    expect(() => JSON.parse(persisted)).not.toThrow();
    expect(persisted).not.toContain('abc123secret');
  });

  it('R110-04: public hostnames that begin with fc or fd are not treated as private, so AI privacy rules still apply', async () => {
    expect(classifyEndpointType('https://fdroid-mirror.example.org')).toBe('remote_https');
    expect(classifyEndpointType('https://fcloud-ai.example.com')).toBe('remote_https');
    expect(classifyEndpointType('http://[fd12:3456::10]:11434')).toBe('lan_ip');
    expect(classifyEndpointType('http://[fe80::1]:3000')).toBe('lan_ip');
    expect(isLocalOrTailscaleEndpoint('https://fd-ai.example.com')).toBe(false);
    expect(isLocalAiEndpoint('https://fd-ai.example.com/v1', 'openai_compatible')).toBe(false);

    let requests = 0;
    const external = await startDisposableServer((_req, res) => {
      requests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'leaked' } }] }));
    });
    const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      fetch(String(input).replace('https://fd-ai.example.com/v1', external.baseUrl), init)
    ) as unknown as typeof fetch;
    const result = await runAiCompletion(
      { ...(createDefaultSettings().aiConfig!), enabled: true, provider: 'openai_compatible', endpoint: 'https://fd-ai.example.com/v1', allowExternalData: false },
      [{ role: 'user', content: 'My private planner notes' }],
      { includesPersonalContext: true, apiKeyOverride: 'sk-review-key', fetchImpl: fetchSpy }
    );
    expect(result.ok).toBe(false);
    expect(requests).toBe(0);
  });

  it('R110-05: a Home Assistant command whose response is lost is never repeated on another endpoint', async () => {
    const executed: string[] = [];
    const haLan = await startDisposableServer((req, res) => {
      if (req.url?.startsWith('/api/services/')) {
        executed.push('lan');
        // The command reaches Home Assistant, but the response never arrives before the client timeout.
        setTimeout(() => { try { res.writeHead(200).end('[]'); } catch { /* closed */ } }, 4000);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API running.' }));
    });
    const haTs = await startDisposableServer((req, res) => {
      if (req.url?.startsWith('/api/services/')) executed.push('tailscale');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(req.url?.startsWith('/api/services/') ? '[]' : JSON.stringify({ message: 'API running.' }));
    });
    await saveHomeAssistantToken('ha-review-llat');
    const haCfg = {
      ...(createDefaultSettings().homeAssistantConfig!),
      enabled: true,
      localUrl: haLan.baseUrl,
      remoteUrl: haTs.baseUrl,
      useServerProxy: false,
      timeoutMs: 2000,
      endpoints: [
        { id: 'ha_lan', name: 'HA LAN', url: haLan.baseUrl, type: 'lan_ip' as const, enabled: true, priority: 0, trustStatus: 'user_approved' as const },
        { id: 'ha_ts', name: 'HA Tailscale', url: haTs.baseUrl, type: 'tailscale_ip' as const, enabled: true, priority: 1, trustStatus: 'user_approved' as const },
      ],
    };
    const settings = await updateSettings({ homeAssistantConfig: haCfg });
    const result = await callHomeAssistantService(haCfg, settings, 'switch', 'toggle', { entity_id: 'switch.kettle' }, { fetchImpl: fetch });
    expect(result.ok).toBe(false);
    expect(result.outcomeUnknown).toBe(true);
    expect(executed).toEqual(['lan']);
  }, 15000);

  it('R110-06: restored diagnostics never show a service as connected before it is checked again', async () => {
    const stale = JSON.stringify({
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      services: {
        planaday_sync: {
          serviceKind: 'planaday_sync', logicalServerId: 'srv_x', name: 'Planaday Sync Server', indicator: 'connected_local',
          activeUrl: 'http://192.168.1.5:3000', activeType: 'lan_ip', recentFailovers: [{ kind: 'selected', at: 'x' }, 'corrupt', null],
        },
      },
    });
    connectionManager.registerDiagnosticsStore({ load: async () => stale, save: async () => undefined });
    await new Promise((r) => setTimeout(r, 20));
    const settings = await updateSettings({ operatingMode: 'docker-sync', syncServerUrl: 'http://192.168.1.5:3000' });
    const diag = connectionManager.getServiceDiagnostics(getServiceProfile(settings, 'planaday_sync')!);
    expect(diag.indicator.startsWith('connected_')).toBe(false);
    expect(diag.activeUrl).toBeNull();
    expect(diag.recentFailovers.every((e) => e && typeof e === 'object' && typeof e.kind === 'string')).toBe(true);
  });

  it('R110-07: the endpoint-proof route answers only a signed-in device and never echoes a credential', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-r110-proof-'));
    tempDirs.push(dataDir);
    const live = await buildFixtureServer({ dataDir, requireAuth: true });
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(live.app.server.address() as AddressInfo).port}`;
    try {
      const owner = await setupOwner(base, live.setupCode, 'dev_r110_proof');
      const health = (await (await fetch(`${base}/api/health`)).json()) as { endpointProof?: number };
      expect(health.endpointProof).toBe(1);
      const post = (body: unknown) => fetch(`${base}/api/auth/endpoint-proof`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      expect((await post({ lookup: 'not-hex', nonce: 'n'.repeat(32) })).status).toBe(400);
      expect((await post({ lookup: 'a'.repeat(64), nonce: 'short' })).status).toBe(400);
      const stranger = await post({ lookup: endpointProofLookup(endpointProofTokenHash('pld_unknown_device_token_000000000000')), nonce: 'n'.repeat(32) });
      expect(stranger.status).toBe(401);

      const tokenHash = endpointProofTokenHash(owner.token);
      const nonce = `r110_${'a'.repeat(32)}`;
      const res = await post({ lookup: endpointProofLookup(tokenHash), nonce });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
      const json = (await res.json()) as { serverId: string; proof: string };
      expect(json.serverId).toBe(owner.serverId);
      expect(json.proof).toBe(expectedEndpointProof(tokenHash, owner.serverId, nonce));
      const raw = JSON.stringify(json);
      expect(raw).not.toContain(owner.token);
      expect(raw).not.toContain(tokenHash);
      // Each nonce gives a different proof, so a recorded answer cannot be replayed to another device.
      const other = (await (await post({ lookup: endpointProofLookup(tokenHash), nonce: 'b'.repeat(40) })).json()) as { proof: string };
      expect(other.proof).not.toBe(json.proof);

      // The route is rate limited like the other unauthenticated auth routes.
      const statuses: number[] = [];
      for (let i = 0; i < 125; i++) statuses.push((await post({ lookup: 'a'.repeat(64), nonce: 'n'.repeat(32) })).status);
      expect(statuses).toContain(429);
    } finally {
      await live.app.close();
    }
  }, 20000);

  it('R110-08: proof succeeds against a current server, a legacy server keeps the server-ID rule, and a proved server cannot downgrade', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-r110-downgrade-'));
    tempDirs.push(dataDir);
    const live = await buildFixtureServer({ dataDir, requireAuth: true });
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(live.app.server.address() as AddressInfo).port}`;
    try {
      const owner = await setupOwner(base, live.setupCode, 'dev_r110_downgrade');
      const settings = await updateSettings({
        operatingMode: 'docker-sync', deviceId: 'dev_r110_downgrade', syncServerUrl: base, syncAuthToken: owner.token,
        signedInServerId: owner.serverId, signedInUserId: owner.userId, connectionManagerConfig: FAST_CM,
      });
      const proven = await verifySyncEndpointNow(settings, base, fetch);
      expect(proven.ok && proven.proven).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      expect((await getOrInitSettings()).syncEndpointProofServerIds).toContain(owner.serverId);

      // A server from before 5.0.19 answers with the same public server ID and has no proof route.
      const seen: string[] = [];
      const legacy = await startDisposableServer((req, res) => {
        void readBody(req).then((body) => {
          seen.push(`${req.method} ${req.url} auth=${req.headers.authorization ?? ''} body=${body}`);
          if (req.url?.startsWith('/api/health')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, app: 'planaday', serverId: owner.serverId }));
            return;
          }
          res.writeHead(404, { 'Content-Type': 'application/json' }).end('{}');
        });
      });

      // A device that has never seen this server prove itself keeps the earlier rule: the signed-in server ID.
      resetSyncEndpointVerificationForTests();
      const fresh = await updateSettings({ syncEndpointProofServerIds: [] });
      const legacyCheck = await verifySyncEndpointNow(fresh, legacy.baseUrl, fetch);
      expect(legacyCheck.ok).toBe(true);
      expect(legacyCheck.ok && legacyCheck.proven).toBe(false);

      // Once the device has seen a proof from this server, a missing proof is impersonation.
      resetSyncEndpointVerificationForTests();
      const sticky = await updateSettings({ syncEndpointProofServerIds: [owner.serverId] });
      const blocked = await verifySyncEndpointNow(sticky, legacy.baseUrl, fetch);
      expect(blocked.ok).toBe(false);
      expect(!blocked.ok && blocked.identityMismatch).toBe(true);
      expect(seen.join('\n')).not.toContain(owner.token);
      expect(seen.some((line) => /auth=Bearer/i.test(line))).toBe(false);
    } finally {
      await live.app.close();
    }
  });

  it('R110-09: a manual endpoint test never moves live traffic, and a mismatched address is quarantined', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-r110-manual-'));
    tempDirs.push(dataDir);
    const live = await buildFixtureServer({ dataDir, requireAuth: true });
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const realPort = (live.app.server.address() as AddressInfo).port;
    const realBase = `http://127.0.0.1:${realPort}`;
    const lan = await startSwitchableRoute(realBase, realPort, []);
    const tailscale = await startSwitchableRoute(realBase, realPort, []);
    const stranger = await startDisposableServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, app: 'planaday', serverId: 'srv_someone_else' }));
    });
    try {
      const owner = await setupOwner(lan.baseUrl, live.setupCode, 'dev_r110_manual');
      const settings = await updateSettings({
        operatingMode: 'docker-sync', deviceId: 'dev_r110_manual',
        syncServerUrl: lan.baseUrl, syncFallbackUrl: tailscale.baseUrl,
        syncFallbackEndpoints: [{ url: stranger.baseUrl, enabled: true }],
        syncAuthToken: owner.token, signedInServerId: owner.serverId, signedInUserId: owner.userId,
        lastSyncServerId: owner.serverId, connectionManagerConfig: FAST_CM,
      });
      await createRecord('note', 'Route note', {});
      expect((await runSyncCycle(fetch, { manual: true })).activeServerUrl).toBe(lan.baseUrl);
      const profile = getServiceProfile(settings, 'planaday_sync')!;
      const tsEndpoint = profile.endpoints.find((e) => e.url === tailscale.baseUrl)!;
      const strangerEndpoint = profile.endpoints.find((e) => e.url === stranger.baseUrl)!;

      const tsResult = await testConnectionEndpoint(profile, tsEndpoint, settings, fetch);
      expect(tsResult.ok).toBe(true);
      const diag = connectionManager.getServiceDiagnostics(profile);
      expect(diag.activeUrl).toBe(lan.baseUrl);
      expect(diag.endpoints.find((e) => e.url === tailscale.baseUrl)?.status).toBe('healthy');

      const strangerResult = await testConnectionEndpoint(profile, strangerEndpoint, settings, fetch);
      expect(strangerResult.ok).toBe(false);
      expect(strangerResult.quarantineReason).toBeTruthy();
      expect(connectionManager.isEndpointQuarantined('planaday_sync', stranger.baseUrl)).toBe(true);
      expect(connectionManager.getServiceDiagnostics(profile).activeUrl).toBe(lan.baseUrl);
    } finally {
      await live.app.close();
    }
  });

  it('R110-10: a GPU test through the Planaday server never sends the sign-in token to an unverified address', async () => {
    const seen: string[] = [];
    const gpuBox = await startDisposableServer((req, res) => {
      seen.push(`${req.method} ${req.url} auth=${req.headers.authorization ?? ''}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(req.url?.startsWith('/api/health')
        ? JSON.stringify({ ok: true, app: 'planaday', serverId: 'srv_not_the_signed_in_server' })
        : JSON.stringify({ ok: true }));
    });
    const token = 'pld_gpu_review_token_value_abcdefghijklmnop';
    const settings = await updateSettings({
      operatingMode: 'docker-sync', syncServerUrl: 'http://127.0.0.1:9', syncAuthToken: token,
      signedInServerId: 'srv_owner_real', connectionManagerConfig: FAST_CM,
      gpuConfig: {
        ...createDefaultSettings().gpuConfig!, enabled: true, useSyncServerProxy: true,
        endpoints: [{ id: 'gpu_box', name: 'GPU box', url: gpuBox.baseUrl, type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'user_approved' }],
      },
    });
    const profile = getServiceProfile(settings, 'gpu_ocr')!;
    expect(profile.useServerProxy).toBe(true);
    const result = await testConnectionEndpoint(profile, profile.endpoints[0], settings, fetch);
    expect(result.ok).toBe(false);
    expect(seen.some((line) => line.includes('/api/gpu/'))).toBe(false);
    expect(seen.join('\n')).not.toContain(token);
  });

  it('R110-11: while a fallback works, an unreachable higher-priority address costs only the short probe timeout', async () => {
    // The home address accepts the connection and never answers, as on a foreign network that drops LAN traffic.
    const blackhole = await startDisposableServer(() => undefined);
    const music = await startDisposableServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.53.3' } }));
    });
    const server: NavidromeServerConfig = {
      id: 'nav_r110', name: 'Review music', localUrl: blackhole.baseUrl, remoteUrl: music.baseUrl,
      username: 'listener', authMode: 'token', useServerProxy: false, timeoutMs: 9000,
    };
    await saveNavidromePassword(server.id, 'review-music-password');
    const settings = await updateSettings({ connectionManagerConfig: FAST_CM });
    const profile = buildNavidromeServiceProfile(server, settings);
    connectionManager.syncFetchContext(profile.serviceId, profile, fetch);
    // The fallback is the healthy cached route, and the failback window has passed.
    connectionManager.recordRequestFailure(profile, blackhole.baseUrl, { reason: 'timed out' });
    connectionManager.recordRequestSuccess(profile, music.baseUrl, { latencyMs: 5 });
    await new Promise((r) => setTimeout(r, 120));
    const route = connectionManager.orderCandidates(profile, [blackhole.baseUrl, music.baseUrl], { fetchIdentity: fetch });
    expect(route.cachedUrl).toBe(music.baseUrl);
    expect([...route.failbackProbeUrls]).toEqual([blackhole.baseUrl]);
    expect(route.ordered).toEqual([blackhole.baseUrl, music.baseUrl]);

    const started = Date.now();
    const res = await navidromeCall(server, 'getPlaylists', {}, { settings, fetchImpl: fetch });
    const elapsed = Date.now() - started;
    expect(res.ok).toBe(true);
    expect(res.activeUrl).toBe(music.baseUrl);
    // Probe timeout 1.2 s, against a 9 s request timeout.
    expect(elapsed).toBeLessThan(4000);
  }, 15000);

  it('R110-12: probes cancelled because another endpoint won are not recorded as failures', async () => {
    const settings = await updateSettings({
      operatingMode: 'docker-sync', syncServerUrl: 'http://192.168.77.10:3000', syncFallbackUrl: 'http://100.77.0.10:3000',
      connectionManagerConfig: FAST_CM,
    });
    const profile = getServiceProfile(settings, 'planaday_sync')!;
    const selection = await connectionManager.selectEndpoint(profile, async (ep, signal) => {
      if (ep.url === 'http://100.77.0.10:3000') return { ok: true, latencyMs: 3 };
      // The LAN probe is still in flight when the fallback wins, and is then cancelled.
      await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
      return { ok: false, latencyMs: 0 };
    }, { forceProbe: true, primaryPreferenceMs: 20 });
    expect(selection.endpoint?.url).toBe('http://100.77.0.10:3000');
    await new Promise((r) => setTimeout(r, 20));
    const lanState = connectionManager.getServiceDiagnostics(profile).endpoints.find((e) => e.url === 'http://192.168.77.10:3000');
    expect(lanState?.status).not.toBe('unhealthy');
    expect(lanState?.failureCount ?? 0).toBe(0);
  });

  it('R110-13: a late success from a removed or disabled endpoint never becomes the active route', async () => {
    const settings = await updateSettings({
      operatingMode: 'docker-sync', syncServerUrl: 'http://192.168.78.10:3000',
      syncFallbackEndpoints: [{ url: 'http://100.78.0.10:3000', enabled: false }],
    });
    const profile = getServiceProfile(settings, 'planaday_sync')!;
    connectionManager.recordRequestSuccess(profile, 'http://10.78.78.78:3000', { latencyMs: 4 });
    connectionManager.recordRequestSuccess(profile, 'http://100.78.0.10:3000', { latencyMs: 4 });
    expect(connectionManager.getServiceDiagnostics(profile).activeUrl).toBeNull();
    connectionManager.recordRequestSuccess(profile, 'http://192.168.78.10:3000', { latencyMs: 4 });
    expect(connectionManager.getServiceDiagnostics(profile).activeUrl).toBe('http://192.168.78.10:3000');
  });

  it('R110-14: a Navidrome playlist change whose response is lost is not sent again to another address', async () => {
    const executed: string[] = [];
    const ok = (res: http.ServerResponse, extra: Record<string, unknown> = {}) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', ...extra } }));
    };
    const lan = await startDisposableServer((req, res) => {
      if (req.url?.includes('/rest/createPlaylist')) {
        executed.push('lan');
        setTimeout(() => { try { ok(res, { playlist: { id: 'pl_1' } }); } catch { /* closed */ } }, 4000);
        return;
      }
      ok(res);
    });
    const remote = await startDisposableServer((req, res) => {
      if (req.url?.includes('/rest/createPlaylist')) executed.push('remote');
      ok(res, { playlist: { id: 'pl_2' } });
    });
    const server: NavidromeServerConfig = {
      id: 'nav_r110_write', name: 'Review music', localUrl: lan.baseUrl, remoteUrl: remote.baseUrl,
      username: 'listener', authMode: 'token', useServerProxy: false, timeoutMs: 2000,
    };
    await saveNavidromePassword(server.id, 'review-music-password');
    const settings = await updateSettings({ connectionManagerConfig: FAST_CM });
    const result = await createNavidromePlaylist(server, 'Road trip', ['song_1'], { settings, fetchImpl: fetch });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/may have been applied/i);
    expect(executed).toEqual(['lan']);
  }, 15000);

  it('R110-15: only an explicit 401/403 or sign-in instruction counts as an authentication failure', () => {
    expect(isSyncAuthError('Sync failed: HTTP 401')).toBe(true);
    expect(isSyncAuthError('HTTP 403 Forbidden')).toBe(true);
    expect(isSyncAuthError('Sign in again to continue syncing.')).toBe(true);
    expect(isSyncAuthError('This device revoked by the owner')).toBe(true);
    expect(isSyncAuthError('Server responded with HTTP 4010 bytes')).toBe(false);
    expect(isSyncAuthError('Upload of 401 records failed')).toBe(false);
    expect(isSyncAuthError('Could not reach server; please sign in again later')).toBe(false);
    expect(isSyncAuthError('Authorization header missing from proxy log')).toBe(false);
  });

  it('R110-16: Test All runs a bounded number of checks at once and keeps the result order', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([50, 10, 30, 5, 20, 1, 15], 3, async (ms) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, ms));
      inFlight--;
      return ms * 2;
    });
    expect(results).toEqual([100, 20, 60, 10, 40, 2, 30]);
    expect(peak).toBe(3);
    expect(await mapWithConcurrency([], 3, async () => 1)).toEqual([]);
  });

  it('R110-17: connection history is kept per account, discards the unscoped 5.0.18 history, and clears', async () => {
    const original = localStorage.getItem(ACCOUNT_DATABASE_KEY);
    const accountA = 'dayplana-v2.account.srv_a.usr_a';
    const accountB = 'dayplana-v2.account.srv_a.usr_b';
    const raw = new Dexie('planaday-connection-diagnostics');
    raw.version(1).stores({ kv: 'id' });
    try {
      await raw.table('kv').put({ id: CONNECTION_DIAGNOSTICS_STORAGE_KEY, serialized: '{"version":1,"services":{}}' });
      localStorage.setItem(ACCOUNT_DATABASE_KEY, accountA);
      expect(connectionDiagnosticsKey()).toBe(`${CONNECTION_DIAGNOSTICS_STORAGE_KEY}:${accountA}`);
      expect(await readPersistedConnectionDiagnostics()).toBeNull();
      expect(await raw.table('kv').get(CONNECTION_DIAGNOSTICS_STORAGE_KEY)).toBeUndefined();

      const settings = await updateSettings({ operatingMode: 'docker-sync', syncServerUrl: 'http://192.168.79.10:3000' });
      const profile = getServiceProfile(settings, 'planaday_sync')!;
      connectionManager.recordRequestFailure(profile, 'http://192.168.79.10:3000', { reason: 'Account A endpoint failed' });
      await connectionManager.persistDiagnosticsNow();
      expect(await readPersistedConnectionDiagnostics()).toContain('Account A endpoint failed');

      localStorage.setItem(ACCOUNT_DATABASE_KEY, accountB);
      expect(await readPersistedConnectionDiagnostics()).toBeNull();

      localStorage.setItem(ACCOUNT_DATABASE_KEY, accountA);
      await connectionManager.clearDiagnostics();
      expect(await readPersistedConnectionDiagnostics()).toBeNull();
    } finally {
      raw.close();
      if (original === null) localStorage.removeItem(ACCOUNT_DATABASE_KEY);
      else localStorage.setItem(ACCOUNT_DATABASE_KEY, original);
    }
  });
});
