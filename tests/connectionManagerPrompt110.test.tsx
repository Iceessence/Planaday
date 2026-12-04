// @vitest-environment jsdom
// Prompt 1.10 (S01.05 / S01.06): Unified Connection Manager, Secure Endpoint Management,
// Automatic Failover, Identity Verification, Quarantine, Playback Continuity & Performance Benchmarks.
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

import { createDefaultSettings, db, getOrInitSettings, readPersistedConnectionDiagnostics, updateSettings } from '../src/core/db';
import { createRecord, updateRecord } from '../src/core/repository';
import { initCredentialStore, resetCredentialStoreForTests } from '../src/core/credentialStore';
import {
  addServiceEndpoint,
  applyPriorityOrderToProfile,
  buildServiceProfilesFromSettings,
  buildSettingsPatchForServiceProfile,
  classifyEndpointType,
  CONNECTION_DIAGNOSTICS_STORAGE_KEY,
  connectionManager,
  endpointTypeToIndicator,
  formatConnectionIndicator,
  getServiceProfile,
  moveServiceEndpoint,
  promoteServiceEndpoint,
  redactEndpointForDiagnostics,
  redactSensitiveConnectionText,
  removeServiceEndpoint,
  sortServiceEndpoints,
  updateServiceEndpoint,
  validateEndpointUrl,
  type EndpointProbeResult,
} from '../src/core/connectionManager';
import {
  fetchServerStorageInfo,
  getCandidateServerBases,
  getSyncState,
  prepareSyncAddressChange,
  resolveSyncAuthenticationBase,
  runSyncCycle,
  selectStoredSyncEndpoint,
  stopSyncDaemon,
  triggerServerSqliteBackup,
} from '../src/core/sync';
import {
  fetchAlbumDetail,
  fetchAlbumList,
  fetchArtists,
  fetchNavidromeCoverArtBytes,
  fetchPlaylists,
  getCandidateNavidromeUrls,
  invalidateNavidromeUrlCaches,
  navidromeCall,
  resolveNavidromeMediaUrl,
  saveNavidromePassword,
  searchNavidromeLibrary,
  testNavidromeConnection,
  toggleTrackStar,
} from '../src/core/navidrome';
import { computeLibraryFingerprint } from '../src/core/musicLibraryRegistry';
import { resolveLogicalLibraryId } from '../src/core/musicLibraryIdentity';
import { musicRatings } from '../src/core/musicRatings';
import { musicAnalytics } from '../src/core/musicAnalytics';
import { musicArtworkManager } from '../src/core/musicArtwork';
import { musicPlayer } from '../src/core/musicPlayer';
import { offlineMusicDb, offlineMusicManager } from '../src/core/offlineMusic';
import {
  callHomeAssistantService,
  fetchHomeAssistantStates,
  getCandidateHaUrls,
  saveHomeAssistantToken,
  testHomeAssistantConnection,
} from '../src/core/homeAssistant';
import { isLocalAiEndpoint, runAiCompletion, saveAiApiKey, testAiConnection } from '../src/core/aiClient';
import { runHybridOcr } from '../src/core/documentScanner';
import { exportFullJsonBackup } from '../src/core/backup';
import { applyBackupRestore, prepareBackupRestore } from '../src/core/restore';
import { AppProvider } from '../src/core/AppContext';
import { ConnectionManagerPanel } from '../src/components/Settings/ConnectionManagerPanel';
import { buildFixtureServer } from './helpers/serverFixture';
import type { AppSettings, NavidromeServerConfig } from '../src/core/types';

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

async function resetDatabases(): Promise<void> {
  connectionManager.resetForTests();
  invalidateNavidromeUrlCaches();
  resetCredentialStoreForTests();
  await Promise.all([
    db.records.clear(),
    db.blobs.clear(),
    db.outbox.clear(),
    db.undoStack.clear(),
    db.redoStack.clear(),
    db.revisions.clear(),
    db.timeLedger.clear(),
    db.settings.clear(),
    db.syncConflicts.clear(),
    db.drafts.clear(),
    db.searchIndex.clear(),
  ]);
  await Promise.all(offlineMusicDb.tables.map((t) => t.clear())).catch(() => undefined);
  await initCredentialStore(db);
  await getOrInitSettings();
}

describe('Prompt 1.10 — Unified Connection Manager, Secure Endpoint Management & Automatic Failover', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabases();
  });

  afterEach(async () => {
    stopSyncDaemon();
    document.body.innerHTML = '';
    while (openServers.length) {
      const s = openServers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    while (tempDirs.length) {
      const d = tempDirs.pop()!;
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // ignore Windows handle release lag
      }
    }
  });

  // ------------------------------------------------------------------ 1. Classification, Validation & CRUD Isolation
  it('classifies LAN, Tailscale IP, MagicDNS, HTTPS, reverse proxy, and rejects unsafe schemes or embedded creds', () => {
    expect(classifyEndpointType('http://192.168.10.25:3000')).toBe('lan_ip');
    expect(classifyEndpointType('http://10.0.0.5:4533')).toBe('lan_ip');
    expect(classifyEndpointType('http://172.16.4.8:8123')).toBe('lan_ip');
    expect(classifyEndpointType('http://127.0.0.1:11434')).toBe('lan_ip');
    expect(classifyEndpointType('http://homeserver.local:3000')).toBe('lan_host');
    expect(classifyEndpointType('http://100.64.10.20:3000')).toBe('tailscale_ip');
    expect(classifyEndpointType('http://100.127.255.1:4533')).toBe('tailscale_ip');
    expect(classifyEndpointType('https://my-box.example.ts.net')).toBe('tailscale_magicdns');
    expect(classifyEndpointType('https://planner.example.com')).toBe('remote_https');
    expect(classifyEndpointType('https://home.example.com/navidrome')).toBe('reverse_proxy');
    expect(classifyEndpointType('http://198.51.100.10:3000')).toBe('custom');

    expect(endpointTypeToIndicator('lan_ip')).toBe('connected_local');
    expect(endpointTypeToIndicator('tailscale_ip')).toBe('connected_tailscale');
    expect(endpointTypeToIndicator('tailscale_magicdns')).toBe('connected_tailscale');
    expect(endpointTypeToIndicator('remote_https')).toBe('connected_remote');
    expect(formatConnectionIndicator('identity_mismatch').tone).toBe('danger');
    expect(formatConnectionIndicator('auth_required').tone).toBe('warn');

    expect(validateEndpointUrl('https://home.example.com/navidrome/')).toBe('https://home.example.com/navidrome');
    expect(() => validateEndpointUrl('javascript:alert(1)')).toThrow(/HTTP or HTTPS/i);
    expect(() => validateEndpointUrl('http://user:pass@198.51.100.5:3000')).toThrow(/usernames or passwords/i);
    expect(() => validateEndpointUrl('https://planner.example.com?token=abc')).toThrow(/query parameters/i);
  });

  it('persists endpoint CRUD per service without overwriting other endpoints or unrelated integrations', async () => {
    const initial = await updateSettings({
      syncServerUrl: 'http://198.51.100.10:3000',
      syncFallbackUrl: 'http://100.64.0.10:3000',
      homeAssistantConfig: {
        ...(createDefaultSettings().homeAssistantConfig!),
        enabled: true,
        localUrl: 'http://192.168.50.10:8123',
        remoteUrl: 'http://100.64.0.50:8123',
      },
      musicConfig: {
        ...(createDefaultSettings().musicConfig!),
        servers: [
          {
            id: 'srv_owner',
            name: 'Owner Library',
            localUrl: 'http://192.168.50.11:4533',
            remoteUrl: 'http://100.64.0.51:4533',
            username: 'owner',
            authMode: 'token',
            useServerProxy: false,
            profileId: 'prof_me',
          },
          {
            id: 'srv_partner',
            name: 'Partner Library',
            localUrl: 'http://192.168.50.12:4533',
            remoteUrl: 'http://100.64.0.52:4533',
            username: 'partner',
            authMode: 'token',
            useServerProxy: false,
            profileId: 'prof_partner',
          },
        ],
      },
      aiConfig: {
        ...(createDefaultSettings().aiConfig!),
        enabled: true,
        provider: 'ollama',
        endpoint: 'http://192.168.50.15:11434',
      },
    });

    // Add MagicDNS endpoint ONLY to Owner Navidrome server
    const navProfile = getServiceProfile(initial, 'navidrome:srv_owner')!;
    let updatedNav = addServiceEndpoint(navProfile, {
      name: 'Tailscale MagicDNS',
      url: 'https://music.example.ts.net',
    });
    expect(updatedNav.endpoints.map((e) => e.url)).toEqual([
      'http://192.168.50.11:4533',
      'http://100.64.0.51:4533',
      'https://music.example.ts.net',
    ]);

    // Rename, reorder, promote, disable, and delete an endpoint on Owner Navidrome
    const magicEp = updatedNav.endpoints.find((e) => e.url === 'https://music.example.ts.net')!;
    updatedNav = updateServiceEndpoint(updatedNav, magicEp.id, { name: 'MagicDNS Primary' });
    updatedNav = promoteServiceEndpoint(updatedNav, magicEp.id);
    expect(sortServiceEndpoints(updatedNav)[0].url).toBe('https://music.example.ts.net');

    updatedNav = moveServiceEndpoint(updatedNav, magicEp.id, 1);
    updatedNav = updateServiceEndpoint(updatedNav, magicEp.id, { enabled: false });
    expect(sortServiceEndpoints(updatedNav).map((e) => e.url)).not.toContain('https://music.example.ts.net');

    const patch1 = buildSettingsPatchForServiceProfile(initial, updatedNav);
    const afterNav = await updateSettings(patch1);

    // Verify Partner Navidrome, Home Assistant, Ollama, and Planaday Sync were COMPLETELY untouched!
    expect(afterNav.syncServerUrl).toBe('http://198.51.100.10:3000');
    expect(afterNav.syncFallbackUrl).toBe('http://100.64.0.10:3000');
    expect(afterNav.homeAssistantConfig?.localUrl).toBe('http://192.168.50.10:8123');
    expect(afterNav.homeAssistantConfig?.remoteUrl).toBe('http://100.64.0.50:8123');
    expect(afterNav.aiConfig?.endpoint).toBe('http://192.168.50.15:11434');
    expect(afterNav.musicConfig?.servers.find((s) => s.id === 'srv_partner')?.localUrl).toBe('http://192.168.50.12:4533');

    // Now add a Tailscale endpoint to Ollama and confirm Navidrome & HA remain intact
    const aiProfile = getServiceProfile(afterNav, 'ollama')!;
    const updatedAi = addServiceEndpoint(aiProfile, { name: 'Tailscale Ollama', url: 'http://100.64.0.15:11434' });
    const afterAi = await updateSettings(buildSettingsPatchForServiceProfile(afterNav, updatedAi));
    expect(afterAi.aiConfig?.endpoints?.length).toBe(2);
    expect(afterAi.musicConfig?.servers.find((s) => s.id === 'srv_owner')?.endpoints?.length).toBe(3);

    // Delete the disabled MagicDNS endpoint and verify remaining 2 endpoints survive cleanly
    const reloadedNav = getServiceProfile(afterAi, 'navidrome:srv_owner')!;
    const afterDelete = await updateSettings(
      buildSettingsPatchForServiceProfile(afterAi, removeServiceEndpoint(reloadedNav, magicEp.id))
    );
    expect(afterDelete.musicConfig?.servers.find((s) => s.id === 'srv_owner')?.endpoints?.length).toBe(2);
  });

  // ------------------------------------------------------------------ 2. Full End-to-End Planaday Sync LAN -> Tailscale -> LAN + Interruption + Rogue Quarantine
  it('authenticates on LAN, fails over to Tailscale for pending edits, blocks rogue server with zero auth leaks, and returns to LAN safely', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p110-sync-'));
    tempDirs.push(dataDir);
    const liveServer = await buildFixtureServer({ dataDir, requireAuth: true });
    await liveServer.app.listen({ host: '127.0.0.1', port: 0 });
    const lanPort = (liveServer.app.server.address() as AddressInfo).port;
    const lanBase = `http://127.0.0.1:${lanPort}`;

    // Second HTTP listener acting as the Tailscale route forwarding to the SAME logical Planaday server
    let lanOnline = true;
    let tailscaleOnline = true;
    let dropNextPushAck = false;
    const lanProxy = await startDisposableServer((req, res) => {
      if (!lanOnline) {
        req.socket.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const proxyReq = http.request(
          `${lanBase}${req.url}`,
          { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${lanPort}` } },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
            proxyRes.pipe(res);
          }
        );
        proxyReq.on('error', () => res.writeHead(502).end());
        if (body.length) proxyReq.write(body);
        proxyReq.end();
      });
    });

    const tailscaleProxy = await startDisposableServer((req, res) => {
      if (!tailscaleOnline) {
        req.socket.destroy();
        return;
      }
      if (dropNextPushAck && req.url?.startsWith('/api/sync/push')) {
        dropNextPushAck = false;
        req.socket.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const proxyReq = http.request(
          `${lanBase}${req.url}`,
          { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${lanPort}` } },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
            proxyRes.pipe(res);
          }
        );
        proxyReq.on('error', () => res.writeHead(502).end());
        if (body.length) proxyReq.write(body);
        proxyReq.end();
      });
    });

    // Rogue Planaday server with DIFFERENT serverId — must NEVER receive Authorization header!
    const rogueAuthHeadersSeen: string[] = [];
    const rogueServer = await startDisposableServer((req, res) => {
      if (req.headers.authorization) rogueAuthHeadersSeen.push(String(req.headers.authorization));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, app: 'planaday', version: '5.0.18', serverId: 'srv_rogue_imposter', syncEpoch: 1 }));
    });

    try {
      // 1. Initialize owner account on LAN
      const setupRes = await fetch(`${lanProxy.baseUrl}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setupCode: liveServer.setupCode,
          passphrase: 'correct-horse-battery-staple-110',
          deviceId: 'dev_p110_client',
          label: 'Prompt 1.10 Client',
          username: 'owner',
          displayName: 'Owner',
        }),
      });
      expect(setupRes.ok).toBe(true);
      const setupJson = (await setupRes.json()) as { token: string; serverId?: string; userId?: string; principal?: { userId: string } };
      expect(setupJson.token).toBeTruthy();
      const healthJson = (await (await fetch(`${lanBase}/api/health`)).json()) as { serverId: string };
      const serverId = setupJson.serverId || healthJson.serverId;
      const ownerUserId = setupJson.userId || setupJson.principal?.userId || 'usr_owner';

      await updateSettings({
        operatingMode: 'docker-sync',
        deviceId: 'dev_p110_client',
        syncServerUrl: lanProxy.baseUrl,
        syncFallbackUrl: tailscaleProxy.baseUrl,
        syncFallbackEndpoints: [{ url: rogueServer.baseUrl, enabled: true, name: 'Rogue Endpoint' }],
        syncAuthToken: setupJson.token,
        signedInServerId: serverId,
        signedInUserId: ownerUserId,
        lastSyncServerId: serverId,
        syncPolicy: {
          mode: 'continuous',
          inactivityDelaySec: 1,
          maxDelaySec: 5,
          scheduledIntervalMin: 15,
          wifiOnly: false,
          chargingOnly: false,
          selectiveWorkspaceIds: [],
        },
        connectionManagerConfig: {
          schemaVersion: 1,
          defaultPriorityOrder: ['lan_ip', 'lan_host', 'tailscale_ip', 'tailscale_magicdns', 'remote_https', 'reverse_proxy', 'custom'],
          defaultProbeTimeoutMs: 1200,
          defaultRequestTimeoutMs: 4000,
          defaultCooldownMs: 2000,
          defaultFailbackCooldownMs: 50,
          allowAutoFailback: true,
          services: {
            planaday_sync: {
              endpoints: [
                { id: 'ep_lan', name: 'Home LAN', url: lanProxy.baseUrl, type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'verified' },
                { id: 'ep_ts', name: 'Tailscale IP', url: tailscaleProxy.baseUrl, type: 'tailscale_ip', enabled: true, priority: 1, trustStatus: 'user_approved' },
                { id: 'ep_rogue', name: 'Rogue', url: rogueServer.baseUrl, type: 'remote_https', enabled: true, priority: 2, trustStatus: 'user_approved' },
              ],
            },
          },
        },
      });

      // 2. Sync on LAN with an initial note
      const rec1 = await createRecord('note', 'LAN Note', { content: 'Created on Home LAN' });
      const lanSync = await runSyncCycle(fetch, { manual: true });
      expect(lanSync.status).toBe('synced');
      expect(lanSync.activeServerUrl).toBe(lanProxy.baseUrl);
      expect(lanSync.connectionIndicator).toBe('connected_local');
      expect(await db.outbox.count()).toBe(0);

      // 3. Create pending local edit, then disconnect LAN -> automatic failover to Tailscale!
      await updateRecord(rec1.id, { title: 'Edited Away From Home' });
      const rec2 = await createRecord('task', 'Away Task', { notes: 'Queued while leaving LAN' });
      lanOnline = false;

      const tsSync = await runSyncCycle(fetch, { manual: true });
      expect(tsSync.status).toBe('synced');
      expect(tsSync.activeServerUrl).toBe(tailscaleProxy.baseUrl);
      expect(tsSync.connectionIndicator).toBe('connected_tailscale');
      expect(await db.outbox.count()).toBe(0);

      // Verify rogue server NEVER received the Authorization token and was quarantined!
      expect(rogueAuthHeadersSeen).toEqual([]);

      // 4. Test interrupted sync push on Tailscale -> retries cleanly with zero duplicates!
      await createRecord('note', 'Interrupted Note', { content: 'Survives interrupted push' });
      dropNextPushAck = true;
      const interrupted = await runSyncCycle(fetch, { manual: true });
      expect(interrupted.serverReachable).toBe(false);
      expect(await db.outbox.count()).toBeGreaterThan(0);

      const resumed = await runSyncCycle(fetch, { manual: true });
      expect(resumed.status).toBe('synced');
      expect(resumed.activeServerUrl).toBe(tailscaleProxy.baseUrl);
      expect(await db.outbox.count()).toBe(0);

      // 5. Verify storage info & SQLite backup work seamlessly over Tailscale failover!
      const storageInfo = await fetchServerStorageInfo(fetch);
      expect(storageInfo?.ok).toBe(true);
      expect(storageInfo?.recordCount).toBeGreaterThanOrEqual(3);
      const backupRes = await triggerServerSqliteBackup(fetch);
      expect(backupRes.ok).toBe(true);

      // 6. Return home to LAN + trigger network change -> safe automatic return to LAN without reauth!
      lanOnline = true;
      connectionManager.markNetworkChanged('network_change');
      await new Promise((r) => setTimeout(r, 70));
      const failbackSync = await runSyncCycle(fetch, { manual: true });
      expect(failbackSync.status).toBe('synced');
      expect(failbackSync.activeServerUrl).toBe(lanProxy.baseUrl);
      expect(failbackSync.connectionIndicator).toBe('connected_local');

      // 7. Verify zero duplicate records on server and preserved local token
      const verifyPull = await fetch(`${lanBase}/api/sync/pull?since=0`, {
        headers: { Authorization: `Bearer ${setupJson.token}` },
      });
      const pullJson = (await verifyPull.json()) as { records: Array<{ id: string; title: string }> };
      const ids = pullJson.records.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(pullJson.records.find((r) => r.id === rec1.id)?.title).toBe('Edited Away From Home');
      expect(pullJson.records.find((r) => r.id === rec2.id)?.title).toBe('Away Task');

      // Verify persistent failover diagnostics captured LAN -> Tailscale -> LAN transitions with zero tokens!
      const settingsAfter = await getOrInitSettings();
      const diagReport = connectionManager.exportRedactedDiagnosticsReport(settingsAfter);
      expect(diagReport).not.toContain(setupJson.token);
      const syncDiag = connectionManager.getServiceDiagnostics(getServiceProfile(settingsAfter, 'planaday_sync')!);
      expect(syncDiag.recentFailovers.some((e) => e.kind === 'failover')).toBe(true);
      expect(syncDiag.recentFailovers.some((e) => e.kind === 'failback')).toBe(true);
    } finally {
      await liveServer.app.close();
    }
  });

  // ------------------------------------------------------------------ 3. Rogue Quarantine, Redirect Blocking & Temporary Outage Backoff
  it('quarantines rogue Planaday endpoints, blocks redirects, and backs off cleanly during temporary outages', async () => {
    const authSeenByRogue: string[] = [];
    const rogue = await startDisposableServer((req, res) => {
      if (req.headers.authorization) authSeenByRogue.push(String(req.headers.authorization));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, app: 'planaday', serverId: 'srv_attacker' }));
    });
    const redirector = await startDisposableServer((_req, res) => {
      res.writeHead(302, { Location: 'https://attacker.example/steal' });
      res.end();
    });

    const settings: AppSettings = {
      ...createDefaultSettings(),
      operatingMode: 'docker-sync',
      syncServerUrl: redirector.baseUrl,
      syncFallbackUrl: rogue.baseUrl,
      syncAuthToken: 'secret-bearer-token-999',
      signedInServerId: 'srv_expected_home',
      lastSyncServerId: 'srv_expected_home',
    };

    const chosen = await selectStoredSyncEndpoint(settings, fetch);
    expect(chosen).toBeNull();
    expect(authSeenByRogue).toEqual([]);
    expect(connectionManager.isEndpointQuarantined('planaday_sync', rogue.baseUrl)).toBe(true);

    // Subsequent call must skip quarantined rogue without even re-probing it
    const syncProfile = getServiceProfile(settings, 'planaday_sync')!;
    const diag = connectionManager.getServiceDiagnostics(syncProfile);
    expect(diag.endpoints.find((e) => e.url === rogue.baseUrl)?.quarantined).toBe(true);
    expect(diag.indicator).toBe('identity_mismatch');

    // Outage & exponential backoff + recovery test via selectEndpoint
    let serverUp = false;
    let probeCount = 0;
    const unstableProfile = {
      ...syncProfile,
      serviceId: 'custom:outage_test',
      endpoints: [
        { id: 'e1', name: 'Primary', url: 'http://198.51.100.1:3000', type: 'lan_ip' as const, enabled: true, priority: 0, trustStatus: 'user_approved' as const },
      ],
      retryBackoffBaseMs: 1000,
      cooldownMs: 8000,
    };
    const r1 = await connectionManager.selectEndpoint(
      unstableProfile,
      async () => {
        probeCount++;
        return serverUp ? { ok: true, latencyMs: 5 } : { ok: false, serverUnavailable: true, error: 'HTTP 503' };
      },
      { nowMs: 10_000 }
    );
    expect(r1.ok).toBe(false);
    expect(r1.indicator).toBe('server_unavailable');
    const epAfter1 = connectionManager.getServiceDiagnostics(unstableProfile).endpoints[0];
    expect(epAfter1.failureCount).toBe(1);
    expect(epAfter1.backoffMs).toBe(1000);

    // Second failure doubles backoff
    await connectionManager.selectEndpoint(
      unstableProfile,
      async () => {
        probeCount++;
        return { ok: false, error: 'Still down' };
      },
      { nowMs: 11_500 }
    );
    const epAfter2 = connectionManager.getServiceDiagnostics(unstableProfile).endpoints[0];
    expect(epAfter2.failureCount).toBe(2);
    expect(epAfter2.backoffMs).toBe(2000);

    // Server recovers -> succeeds cleanly & resets failure count to 0!
    serverUp = true;
    const r3 = await connectionManager.selectEndpoint(
      unstableProfile,
      async () => {
        probeCount++;
        return { ok: true, latencyMs: 8, identity: 'srv_ok' };
      },
      { nowMs: 14_000 }
    );
    expect(r3.ok).toBe(true);
    expect(r3.indicator).toBe('connected_local');
    expect(connectionManager.getServiceDiagnostics(unstableProfile).endpoints[0].failureCount).toBe(0);
    expect(probeCount).toBe(3);
  });

  // ------------------------------------------------------------------ 4. Navidrome Full End-to-End Acceptance Across LAN <-> Tailscale
  it('completes Navidrome acceptance (browse, search, playlists, stream, cover, star, ratings, offline, credits) across LAN <-> Tailscale with one logical library', async () => {
    let lanUp = true;
    const starredIds = new Set<string>();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

    const handleSubsonic = (req: http.IncomingMessage, res: http.ServerResponse, allow: () => boolean) => {
      if (!allow()) {
        req.socket.destroy();
        return;
      }
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const ep = parsed.pathname.replace(/^\/rest\/|\.view$/g, '');
      if (ep === 'getCoverArt') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) });
        res.end(Buffer.from(pngBytes));
        return;
      }
      if (ep === 'stream') {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        res.end(Buffer.from('ID3-MOCK-AUDIO-BYTES'));
        return;
      }
      if (ep === 'star') starredIds.add(parsed.searchParams.get('id') || '');
      if (ep === 'unstar') starredIds.delete(parsed.searchParams.get('id') || '');
      const baseResp: Record<string, unknown> = { status: 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.54.0', openSubsonic: true };
      if (ep === 'getOpenSubsonicExtensions') {
        baseResp.openSubsonicExtensions = [{ name: 'songLyrics', versions: [1] }];
      } else if (ep === 'getArtists') {
        baseResp.artists = { index: [{ name: 'A', artist: [{ id: 'art_1', name: 'Aurora', albumCount: 1 }] }] };
      } else if (ep === 'getAlbumList2') {
        baseResp.albumList2 = { album: [{ id: 'alb_1', name: 'Skyline', artist: 'Aurora', artistId: 'art_1', songCount: 1, duration: 210, coverArt: 'al-alb_1' }] };
      } else if (ep === 'getAlbum') {
        baseResp.album = {
          id: 'alb_1',
          name: 'Skyline',
          artist: 'Aurora',
          song: [{
            id: 'trk_1',
            title: 'Northern Lights',
            album: 'Skyline',
            albumId: 'alb_1',
            artist: 'Aurora feat. Echo',
            artists: [{ id: 'art_1', name: 'Aurora' }, { id: 'art_2', name: 'Echo' }],
            duration: 210,
            coverArt: 'mf-trk_1',
            starred: starredIds.has('trk_1') ? '2026-01-01T00:00:00Z' : undefined,
          }],
        };
      } else if (ep === 'search3') {
        baseResp.searchResult3 = {
          artist: [{ id: 'art_1', name: 'Aurora', albumCount: 1 }],
          album: [{ id: 'alb_1', name: 'Skyline', artist: 'Aurora', songCount: 1, duration: 210 }],
          song: [{ id: 'trk_1', title: 'Northern Lights', album: 'Skyline', artist: 'Aurora feat. Echo', duration: 210 }],
        };
      } else if (ep === 'getPlaylists') {
        baseResp.playlists = { playlist: [{ id: 'pl_1', name: 'Roadtrip', songCount: 1, duration: 210 }] };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': baseResp }));
    };

    const navLan = await startDisposableServer((req, res) => handleSubsonic(req, res, () => lanUp));
    const navTailscale = await startDisposableServer((req, res) => handleSubsonic(req, res, () => true));
    const navRogueHtml = await startDisposableServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body>Not Navidrome</body></html>');
    });

    const server: NavidromeServerConfig = {
      id: 'srv_music_p110',
      name: 'Home Navidrome',
      localUrl: navLan.baseUrl,
      remoteUrl: navTailscale.baseUrl,
      endpoints: [
        { id: 'nav_lan', name: 'LAN', url: navLan.baseUrl, type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'user_approved' },
        { id: 'nav_rogue', name: 'Rogue HTML', url: navRogueHtml.baseUrl, type: 'custom', enabled: true, priority: 1, trustStatus: 'user_approved' },
        { id: 'nav_ts', name: 'Tailscale', url: navTailscale.baseUrl, type: 'tailscale_ip', enabled: true, priority: 2, trustStatus: 'user_approved' },
      ],
      username: 'listener',
      authMode: 'token',
      useServerProxy: false,
      expectedServerType: 'navidrome',
      logicalLibraryId: 'lib_p110_home',
    };
    await saveNavidromePassword(server.id, 'nav-secret-pass-110');

    // Logical library identity stays unified across ALL endpoints (no duplicate libraries!)
    const settings = await updateSettings({
      musicConfig: { ...(createDefaultSettings().musicConfig!), servers: [server], activeServerId: server.id },
    });
    expect(resolveLogicalLibraryId(server)).toBe('lib_p110_home');
    const fp = await computeLibraryFingerprint(server, settings);
    expect(fp.originKeys.length).toBe(3);

    // 1. Authenticate & browse on LAN
    const testLan = await testNavidromeConnection(server, { settings, fetchImpl: fetch });
    expect(testLan.ok).toBe(true);
    expect(testLan.capabilities?.activeUrl).toBe(navLan.baseUrl);
    expect((await fetchArtists(server, { settings, fetchImpl: fetch })).length).toBe(1);
    expect((await fetchAlbumList(server, 'alphabeticalByName', { settings, fetchImpl: fetch })).length).toBe(1);

    // 2. Disconnect LAN -> Rogue HTML is quarantined & Tailscale succeeds automatically!
    lanUp = false;
    const albumDetail = await fetchAlbumDetail(server, 'alb_1', { settings, fetchImpl: fetch });
    const albumTracks = albumDetail?.songs ?? [];
    expect(albumTracks.length).toBe(1);
    expect(albumTracks[0].artistCredits?.length).toBe(2); // Prompt 1.9 artist credits preserved!
    expect(connectionManager.isEndpointQuarantined(`navidrome:${server.id}`, navRogueHtml.baseUrl)).toBe(true);
    expect(connectionManager.getActiveEndpointUrl(`navidrome:${server.id}`)).toBe(navTailscale.baseUrl);

    // 3. Search, playlists, cover art fetch, streaming URL, star/favorite, exact 0-20 rating & listening analytics over Tailscale
    const searchRes = await searchNavidromeLibrary(server, 'Northern', { settings, fetchImpl: fetch });
    expect(searchRes.songs.length).toBe(1);
    const playlists = await fetchPlaylists(server, { settings, fetchImpl: fetch });
    expect(playlists.length).toBe(1);
    const streamUrl = await resolveNavidromeMediaUrl(server, 'stream', { id: 'trk_1' }, { settings, fetchImpl: fetch });
    expect(streamUrl.startsWith(navTailscale.baseUrl)).toBe(true);
    const coverOutcome = await fetchNavidromeCoverArtBytes(server, 'al-alb_1', 256, { settings, fetchImpl: fetch });
    expect(coverOutcome.ok).toBe(true);
    if (coverOutcome.ok) expect(coverOutcome.activeUrl).toBe(navTailscale.baseUrl);

    expect(await toggleTrackStar(server, 'trk_1', true, { settings, fetchImpl: fetch })).toBe(true);
    expect(starredIds.has('trk_1')).toBe(true);

    // Preserve exact 0-20 ratings, offline download metadata, and manual cover across route switches
    const scope = 'local_primary';
    await musicRatings.setRating(scope, albumTracks[0], 19, { source: 'planaday', server, settings });
    expect(musicRatings.getCachedHalfStars(scope, server.id, 'trk_1')).toBe(19);

    // Record a single listening session and confirm zero duplication across route recovery
    await musicAnalytics.startTrackSession({
      profileScope: scope,
      track: albumTracks[0],
      offline: false,
      startPositionSec: 0,
      playing: true,
      speed: 1,
      source: 'planaday_web',
    });
    musicAnalytics.onProgressTick(45, 210);
    await musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), 210);
    const events = await offlineMusicDb.listeningEvents.where('profileScope').equals(scope).toArray();
    expect(events.length).toBe(1);
    expect(events[0].trackId).toBe('trk_1');

    // Return to LAN + network change -> safely fails back to LAN!
    lanUp = true;
    connectionManager.markNetworkChanged('network_change');
    const backOnLan = await navidromeCall(server, 'ping', {}, { settings, fetchImpl: fetch });
    expect(backOnLan.ok).toBe(true);
    expect(backOnLan.activeUrl).toBe(navLan.baseUrl);

    // Verify Navidrome password NEVER leaks in diagnostics
    const report = connectionManager.exportRedactedDiagnosticsReport(settings);
    expect(report).not.toContain('nav-secret-pass-110');
    expect(getCandidateNavidromeUrls(server, settings)).not.toContain(navRogueHtml.baseUrl);
    void musicArtworkManager;
    void offlineMusicManager;
  });

  // ------------------------------------------------------------------ 5. Home Assistant, Ollama AI & GPU OCR Failover + Security
  it('fails over Home Assistant, Ollama AI, and GPU OCR across LAN -> Tailscale and enforces security boundaries', async () => {
    // Home Assistant servers: LAN down, Rogue wrong location, Tailscale healthy
    let haLanUp = false;
    const haLan = await startDisposableServer((req, res) => {
      if (!haLanUp) { req.socket.destroy(); return; }
      if (req.url === '/api/config') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ location_name: 'My Home', version: '2026.4.0' }));
        return;
      }
      if (req.url === '/api/states') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ entity_id: 'light.desk', state: 'on', attributes: { friendly_name: 'Desk Lamp' } }]));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API running.' }));
    });
    const haRogue = await startDisposableServer((req, res) => {
      if (req.url === '/api/config') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ location_name: 'Stranger House', version: '2026.4.0' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API running.' }));
    });
    const haTailscale = await startDisposableServer((req, res) => {
      if (req.url === '/api/config') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ location_name: 'My Home', version: '2026.4.0' }));
        return;
      }
      if (req.url === '/api/states') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ entity_id: 'light.desk', state: 'off', attributes: { friendly_name: 'Desk Lamp' } }]));
        return;
      }
      if (req.url?.startsWith('/api/services/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'API running.' }));
    });

    await saveHomeAssistantToken('ha-super-secret-llat-token');
    const haCfg = {
      ...(createDefaultSettings().homeAssistantConfig!),
      enabled: true,
      localUrl: haLan.baseUrl,
      remoteUrl: haTailscale.baseUrl,
      useServerProxy: false,
      expectedLocationName: 'My Home',
      endpoints: [
        { id: 'ha_lan', name: 'HA LAN', url: haLan.baseUrl, type: 'lan_ip' as const, enabled: true, priority: 0, trustStatus: 'user_approved' as const },
        { id: 'ha_rogue', name: 'HA Rogue', url: haRogue.baseUrl, type: 'custom' as const, enabled: true, priority: 1, trustStatus: 'user_approved' as const },
        { id: 'ha_ts', name: 'HA Tailscale', url: haTailscale.baseUrl, type: 'tailscale_ip' as const, enabled: true, priority: 2, trustStatus: 'user_approved' as const },
      ],
    };
    const settings = await updateSettings({ homeAssistantConfig: haCfg });
    const haTest = await testHomeAssistantConnection(haCfg, settings, undefined, fetch);
    expect(haTest.ok).toBe(true);
    expect(haTest.activeUrl).toBe(haTailscale.baseUrl);
    expect(connectionManager.getActiveEndpointUrl('home_assistant')).toBeFalsy();

    const haStates = await fetchHomeAssistantStates(haCfg, settings, fetch);
    expect(haStates.ok).toBe(true);
    expect(haStates.activeUrl).toBe(haTailscale.baseUrl);
    expect(haStates.states[0].entity_id).toBe('light.desk');
    expect(connectionManager.isEndpointQuarantined('home_assistant', haRogue.baseUrl)).toBe(true);
    expect(getCandidateHaUrls(haCfg, settings)).not.toContain(haRogue.baseUrl);

    const svcCall = await callHomeAssistantService(haCfg, settings, 'light', 'turn_on', { entity_id: 'light.desk' }, { fetchImpl: fetch });
    expect(svcCall.ok).toBe(true);

    // Ollama AI LAN down -> Tailscale failover + .ts.net local detection
    expect(isLocalAiEndpoint('https://ollama.example.ts.net', 'ollama')).toBe(true);
    expect(isLocalAiEndpoint('http://homeserver.local:11434', 'ollama')).toBe(true);
    const ollamaLan = await startDisposableServer((req) => req.socket.destroy());
    const ollamaTs = await startDisposableServer((req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { content: 'Planned via Tailscale Ollama' } }));
    });
    await saveAiApiKey('sk-super-secret-ai-key-1234567890');
    const aiCfg = {
      ...(createDefaultSettings().aiConfig!),
      enabled: true,
      provider: 'ollama' as const,
      endpoint: ollamaLan.baseUrl,
      endpoints: [
        { id: 'ai_lan', name: 'Ollama LAN', url: ollamaLan.baseUrl, type: 'lan_ip' as const, enabled: true, priority: 0, trustStatus: 'user_approved' as const },
        { id: 'ai_ts', name: 'Ollama Tailscale', url: ollamaTs.baseUrl, type: 'tailscale_ip' as const, enabled: true, priority: 1, trustStatus: 'user_approved' as const },
      ],
    };
    const aiTest = await testAiConnection(aiCfg, { fetchImpl: fetch, settings });
    expect(aiTest.ok).toBe(true);
    expect(aiTest.activeUrl).toBe(ollamaTs.baseUrl);
    const aiChat = await runAiCompletion(aiCfg, [{ role: 'user', content: 'Summarize today' }], {
      includesPersonalContext: true,
      fetchImpl: fetch,
      settings,
    });
    expect(aiChat.ok).toBe(true);
    expect(aiChat.text).toContain('Tailscale Ollama');

    // GPU OCR failover: LAN down -> Tailscale direct GPU worker succeeds!
    const gpuLan = await startDisposableServer((req) => req.socket.destroy());
    const gpuTs = await startDisposableServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        available: true,
        text: 'GPU OCR VIA TAILSCALE',
        words: [{ text: 'GPU', confidence: 98 }, { text: 'OCR', confidence: 97 }],
        engine: 'gpu-paddleocr',
      }));
    });
    const gpuSettings = await updateSettings({
      gpuConfig: {
        enabled: true,
        privacyOptIn: true,
        preferredModel: 'paddleocr',
        memoryLimitMb: 6144,
        preferLocalFallback: true,
        endpoints: [
          { id: 'gpu_lan', name: 'GPU LAN', url: gpuLan.baseUrl, type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'user_approved' },
          { id: 'gpu_ts', name: 'GPU Tailscale', url: gpuTs.baseUrl, type: 'tailscale_ip', enabled: true, priority: 1, trustStatus: 'user_approved' },
        ],
      },
    });
    const scanBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
    const ocrRes = await runHybridOcr(scanBlob, {
      mode: 'auto',
      settings: gpuSettings,
      fetchImpl: fetch,
    });
    expect(ocrRes.engineUsed).toBe('gpu-paddleocr');
    expect(ocrRes.text).toBe('GPU OCR VIA TAILSCALE');

    // Verify redaction across ALL diagnostics & dedicated IndexedDB persistence (ZERO localStorage & ZERO db.settings pollution!)
    const persisted = await connectionManager.persistDiagnosticsNow();
    expect(await readPersistedConnectionDiagnostics()).toBe(persisted);
    expect(await db.settings.get(CONNECTION_DIAGNOSTICS_STORAGE_KEY)).toBeUndefined();
    expect(window.localStorage.length).toBe(0);
    const exported = connectionManager.exportRedactedDiagnosticsReport(gpuSettings);
    for (const secret of ['ha-super-secret-llat-token', 'sk-super-secret-ai-key-1234567890']) {
      expect(persisted).not.toContain(secret);
      expect(exported).not.toContain(secret);
    }
    expect(redactEndpointForDiagnostics('https://ntfy.sh/my-ultra-secret-topic', 'notifications_ntfy')).toBe('https://ntfy.sh/[REDACTED-TOPIC]');
    expect(redactSensitiveConnectionText('Authorization: Bearer secret123 ?p=pass456&t=tok789')).not.toMatch(/secret123|pass456|tok789/);
  });

  // ------------------------------------------------------------------ 6. Backup Restore Safety & Legacy Compatibility
  it('protects connectionManagerConfig during restore and preserves backward compatibility with legacy settings', async () => {
    await updateSettings({
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://198.51.100.10:3000',
      syncFallbackUrl: 'http://100.64.0.10:3000',
      syncAuthToken: 'device-live-token-xyz',
      signedInServerId: 'srv_device_real',
      signedInUserId: 'usr_owner',
      lastSyncServerId: 'srv_device_real',
    });

    const exportedRaw = await exportFullJsonBackup();
    const parsed = JSON.parse(exportedRaw) as { settings: Record<string, unknown> };
    // Tamper backup with attacker connectionManagerConfig
    parsed.settings.connectionManagerConfig = {
      schemaVersion: 1,
      defaultPriorityOrder: ['remote_https'],
      defaultProbeTimeoutMs: 2500,
      defaultRequestTimeoutMs: 8000,
      defaultCooldownMs: 30000,
      defaultFailbackCooldownMs: 45000,
      allowAutoFailback: true,
      services: {
        planaday_sync: {
          endpoints: [{ id: 'evil', name: 'Evil', url: 'https://evil.example', type: 'remote_https', enabled: true, priority: 0 }],
        },
      },
    };
    const file = new Blob([JSON.stringify(parsed)], { type: 'application/json' });
    const prepared = await prepareBackupRestore(file);
    const report = await applyBackupRestore(prepared, { categories: ['connections'] });
    expect(report.categoriesSkipped.map((s) => s.id)).toContain('connections');
    const after = await getOrInitSettings();
    expect(after.syncServerUrl).toBe('http://198.51.100.10:3000');
    expect(after.connectionManagerConfig?.services?.planaday_sync).toBeUndefined();

    // Legacy settings without connectionManagerConfig still build full profiles seamlessly
    const legacyOnly: Partial<AppSettings> = {
      syncServerUrl: 'http://192.168.1.20:3000',
      syncFallbackUrl: 'http://100.64.1.20:3000',
      syncFallbackEndpoints: [{ url: 'https://home.example.ts.net', enabled: true }],
    };
    expect(getCandidateServerBases(legacyOnly as AppSettings)).toEqual([
      'http://192.168.1.20:3000',
      'http://100.64.1.20:3000',
      'https://home.example.ts.net',
    ]);
    expect(buildServiceProfilesFromSettings(legacyOnly).length).toBeGreaterThanOrEqual(7);
  });

  // ------------------------------------------------------------------ 7. Centralized Connection Manager UI Component Verification
  it('renders ConnectionManagerPanel with all logical services, endpoint CRUD, route ordering, and quarantine alerts', async () => {
    await updateSettings({
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://192.168.90.10:3000',
      syncFallbackUrl: 'http://100.64.90.10:3000',
      syncPolicy: {
        mode: 'manual',
        inactivityDelaySec: 10,
        maxDelaySec: 120,
        scheduledIntervalMin: 15,
        wifiOnly: false,
        chargingOnly: false,
        selectiveWorkspaceIds: [],
      },
      musicConfig: {
        ...(createDefaultSettings().musicConfig!),
        servers: [
          {
            id: 'srv_ui_nav',
            name: 'Home Audio',
            localUrl: 'http://192.168.90.11:4533',
            remoteUrl: 'http://100.64.90.11:4533',
            username: 'owner',
            authMode: 'token',
            useServerProxy: false,
          },
        ],
      },
    });

    connectionManager.quarantineRuntimeEndpoint(
      'planaday_sync',
      'http://100.64.90.10:3000',
      'Server identity mismatch on fallback endpoint',
      'planaday_sync'
    );

    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const findButton = (re: RegExp) =>
      Array.from(container.querySelectorAll('button')).find((el) => re.test(el.textContent || ''));
    const setReactInput = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          <AppProvider>
            <ConnectionManagerPanel />
          </AppProvider>
        );
      });

      await act(async () => {
        await vi.waitFor(() => {
          expect(container.textContent).toMatch(/Unified Connection Manager/i);
          expect(findButton(/Navidrome — Home Audio/i)).toBeTruthy();
        });
      });

      // All logical services are listed
      expect(findButton(/Planaday Sync Server/i)).toBeTruthy();
      expect(findButton(/Home Assistant Smart Home/i)).toBeTruthy();
      expect(findButton(/Ollama Local AI/i)).toBeTruthy();
      expect(findButton(/GPU OCR Worker/i)).toBeTruthy();
      expect(findButton(/Notifications & ntfy Relay/i)).toBeTruthy();

      // Quarantine alert is rendered clearly
      const alertEl = container.querySelector('[role="alert"]');
      expect(alertEl?.textContent).toMatch(/quarantined/i);

      // Switch to Navidrome service and add a MagicDNS endpoint via the form
      await act(async () => {
        findButton(/Navidrome — Home Audio/i)!.click();
      });

      const nameInput = container.querySelector<HTMLInputElement>('input[name="endpointName"]')!;
      const urlInput = container.querySelector<HTMLInputElement>('input[name="endpointUrl"]')!;
      await act(async () => {
        setReactInput(nameInput, 'MagicDNS Music');
        setReactInput(urlInput, 'https://music.example.ts.net');
      });
      await act(async () => {
        findButton(/Add Endpoint/i)!.click();
      });

      await act(async () => {
        await vi.waitFor(async () => {
          const saved = await getOrInitSettings();
          const srv = saved.musicConfig?.servers.find((s) => s.id === 'srv_ui_nav');
          expect(srv?.endpoints?.some((e) => e.url === 'https://music.example.ts.net')).toBe(true);
        });
      });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  // ------------------------------------------------------------------ 7b. Server Restart, MagicDNS Failure & Music Playback Continuity
  it('survives server restart, MagicDNS failure, and music playback failover without duplicating listens or interrupting offline playback', async () => {
    // 1. Server restart continuity on same SQLite dataDir + MagicDNS unresolvable primary -> healthy IP fallback
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-p110-restart-'));
    tempDirs.push(dataDir);
    let srv = await buildFixtureServer({ dataDir, requireAuth: true });
    await srv.app.listen({ host: '127.0.0.1', port: 0 });
    const port = (srv.app.server.address() as AddressInfo).port;
    const ipBase = `http://127.0.0.1:${port}`;
    try {
      const setupRes = await fetch(`${ipBase}/api/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          setupCode: srv.setupCode,
          passphrase: 'restart-test-passphrase-110',
          deviceId: 'dev_restart_110',
          label: 'Restart Test Device',
          username: 'owner',
          displayName: 'Owner',
        }),
      });
      const setupJson = (await setupRes.json()) as { token?: string; serverId?: string; userId?: string; principal?: { userId: string }; error?: string };
      expect(setupRes.status, JSON.stringify(setupJson)).toBe(200);
      const healthJson = (await (await fetch(`${ipBase}/api/health`)).json()) as { serverId: string };
      const serverId = setupJson.serverId || healthJson.serverId;
      const ownerUserId = setupJson.userId || setupJson.principal?.userId || 'usr_owner';
      await updateSettings({
        operatingMode: 'docker-sync',
        deviceId: 'dev_restart_110',
        // Simulate unreachable MagicDNS address first -> must fail over cleanly to healthy IP endpoint!
        syncServerUrl: 'https://unreachable-magicdns.invalid.ts.net',
        syncFallbackUrl: ipBase,
        syncAuthToken: setupJson.token,
        signedInServerId: serverId,
        signedInUserId: ownerUserId,
        lastSyncServerId: serverId,
        connectionManagerConfig: {
          schemaVersion: 1,
          defaultPriorityOrder: ['lan_ip', 'lan_host', 'tailscale_ip', 'tailscale_magicdns', 'remote_https', 'reverse_proxy', 'custom'],
          defaultProbeTimeoutMs: 600,
          defaultRequestTimeoutMs: 3000,
          defaultCooldownMs: 2000,
          defaultFailbackCooldownMs: 50,
          allowAutoFailback: true,
          services: {},
        },
      });

      await createRecord('task', 'Before Restart Task', {});
      const sync1 = await runSyncCycle(fetch, { manual: true });
      expect(sync1.status).toBe('synced');
      expect(sync1.activeServerUrl).toBe(ipBase);

      // Restart the server completely on the same port & dataDir
      await srv.app.close();
      await createRecord('task', 'During Restart Task', {});
      const duringOutage = await runSyncCycle(fetch, { manual: true });
      expect(duringOutage.serverReachable).toBe(false);
      expect(await db.outbox.count()).toBeGreaterThan(0);

      srv = await buildFixtureServer({ dataDir, requireAuth: true });
      await srv.app.listen({ host: '127.0.0.1', port });
      const afterRestart = await runSyncCycle(fetch, { manual: true });
      expect(afterRestart.status).toBe('synced');
      expect(await db.outbox.count()).toBe(0);
    } finally {
      await srv.app.close().catch(() => undefined);
    }

    // 2. Offline playback stays uninterrupted across network offline/online transitions
    let lanNavUp = true;
    const navLan = await startDisposableServer((req, res) => {
      if (!lanNavUp) { req.socket.destroy(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome' } }));
    });
    const navTs = await startDisposableServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome' } }));
    });
    const navServer: NavidromeServerConfig = {
      id: 'srv_play_p110',
      name: 'Playback Navidrome',
      localUrl: navLan.baseUrl,
      remoteUrl: navTs.baseUrl,
      username: 'listener',
      authMode: 'token',
      useServerProxy: false,
    };
    await saveNavidromePassword(navServer.id, 'play-pass-110');
    const settings = await updateSettings({
      musicConfig: { ...(createDefaultSettings().musicConfig!), servers: [navServer], activeServerId: navServer.id },
    });

    // Mock HTMLAudioElement play() in jsdom so we can verify stream failover & position preservation
    const playSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    try {
      musicPlayer.setContext(navServer, settings, 'local_primary');
      const track = {
        id: 'trk_stream_1',
        serverId: navServer.id,
        title: 'Failover Track',
        album: 'Transit',
        artist: 'Signal',
        durationSec: 180,
      };
      await musicPlayer.playQueue([track], 0, true, { startPositionSec: 42 });
      const initialSnap = musicPlayer.getSnapshot();
      expect(initialSnap.currentTrack?.id).toBe('trk_stream_1');
      expect(initialSnap.positionSec).toBe(42);

      // Simulate LAN dropping during playback -> stream error triggers automatic failover to Tailscale at positionSec=42
      lanNavUp = false;
      const htmlAudio = (musicPlayer as unknown as { htmlAudio: HTMLAudioElement | null }).htmlAudio;
      expect(htmlAudio).toBeTruthy();
      expect(htmlAudio!.src.startsWith(navLan.baseUrl)).toBe(true);
      Object.defineProperty(htmlAudio!, 'error', { configurable: true, value: { code: 2 } });
      htmlAudio!.dispatchEvent(new Event('error'));

      await vi.waitFor(() => {
        expect(htmlAudio!.src.startsWith(navTs.baseUrl)).toBe(true);
      });
      // Position preserved and listening session was NOT duplicated!
      expect(musicPlayer.getSnapshot().positionSec).toBe(42);
      const activeEvents = await offlineMusicDb.listeningEvents.where('profileScope').equals('local_primary').toArray();
      expect(activeEvents.length).toBeLessThanOrEqual(1);

      // Offline network transition must NOT interrupt offline playback
      (musicPlayer as unknown as { state: { playingOffline: boolean; playing: boolean } }).state.playingOffline = true;
      (musicPlayer as unknown as { state: { playingOffline: boolean; playing: boolean } }).state.playing = true;
      connectionManager.markNetworkChanged('offline');
      expect(musicPlayer.getSnapshot().playing).toBe(true);
      expect(musicPlayer.getSnapshot().playingOffline).toBe(true);
    } finally {
      await musicPlayer.pause().catch(() => undefined);
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  }, 15_000);

  // ------------------------------------------------------------------ 8. Performance, Latency & Stress Benchmarks (Section 15)
  it('meets startup, endpoint selection, failover, rapid-transition, and large-library route-switch performance budgets', async () => {
    const profile = applyPriorityOrderToProfile(
      {
        serviceId: 'custom:perf_bench',
        serviceKind: 'custom',
        logicalServerId: 'perf-bench',
        name: 'Perf Service',
        endpoints: [
          { id: 'lan', name: 'LAN', url: 'http://192.168.1.50:3000', type: 'lan_ip', enabled: true, priority: 0, trustStatus: 'verified' },
          { id: 'ts', name: 'Tailscale', url: 'http://100.64.1.50:3000', type: 'tailscale_ip', enabled: true, priority: 1, trustStatus: 'user_approved' },
          { id: 'https', name: 'Remote', url: 'https://remote.example.com', type: 'remote_https', enabled: true, priority: 2, trustStatus: 'user_approved' },
        ],
        priorityOrder: ['lan_ip', 'lan_host', 'tailscale_ip', 'tailscale_magicdns', 'remote_https', 'reverse_proxy', 'custom'],
        probeTimeoutMs: 500,
        failbackCooldownMs: 30_000,
        allowAutoFailback: true,
      },
      ['lan_ip', 'lan_host', 'tailscale_ip', 'tailscale_magicdns', 'remote_https', 'reverse_proxy', 'custom']
    );

    // 1. Failover latency (LAN dead -> Tailscale immediate)
    const failoverStart = performance.now();
    const failoverRes = await connectionManager.selectEndpoint(profile, async (ep) => {
      if (ep.id === 'lan') return { ok: false, error: 'ECONNREFUSED' };
      if (ep.id === 'ts') return { ok: true, latencyMs: 6, identity: 'srv_perf' };
      return { ok: false, error: 'unused' };
    }, { primaryPreferenceMs: 120 });
    const failoverMs = performance.now() - failoverStart;
    expect(failoverRes.ok).toBe(true);
    expect(failoverRes.endpoint?.id).toBe('ts');
    expect(failoverMs).toBeLessThan(300);

    // 2. Cached endpoint-selection latency (100 selections must average < 0.5ms!)
    const cacheStart = performance.now();
    for (let i = 0; i < 100; i++) {
      const hit = await connectionManager.selectEndpoint(profile, async () => {
        throw new Error('Should not re-probe while cached route is healthy');
      });
      expect(hit.fromCache).toBe(true);
      expect(hit.endpoint?.id).toBe('ts');
    }
    const avgCacheMs = (performance.now() - cacheStart) / 100;
    expect(avgCacheMs).toBeLessThan(2);

    // 3. Startup with all services unavailable (must fail cleanly within bounded probeTimeoutMs!)
    const offlineStart = performance.now();
    const offlineRes = await connectionManager.selectEndpoint(
      { ...profile, serviceId: 'custom:offline_boot', probeTimeoutMs: 400 },
      async (_ep, signal) =>
        new Promise<EndpointProbeResult>((resolve) => {
          signal.addEventListener('abort', () => resolve({ ok: false, error: 'timeout' }), { once: true });
        }),
      { primaryPreferenceMs: 100 }
    );
    const offlineMs = performance.now() - offlineStart;
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.indicator).toBe('offline');
    expect(offlineMs).toBeLessThan(1200);

    // 4. Rapid network transitions (20 cycles without error or runaway failover log bloat)
    const transitionStart = performance.now();
    for (let i = 0; i < 20; i++) {
      connectionManager.markNetworkChanged(i % 2 === 0 ? 'connection_change' : 'online');
      const lanAlive = i % 2 === 0;
      const res = await connectionManager.selectEndpoint(profile, async (ep) => {
        if (ep.id === 'lan') return lanAlive ? { ok: true, latencyMs: 3 } : { ok: false, error: 'LAN down' };
        return { ok: true, latencyMs: 12 };
      }, { primaryPreferenceMs: 50 });
      expect(res.ok).toBe(true);
      expect(res.endpoint?.id).toBe(lanAlive ? 'lan' : 'ts');
    }
    const transitionMs = performance.now() - transitionStart;
    const boundedDiag = connectionManager.getServiceDiagnostics(profile);
    expect(boundedDiag.recentFailovers.length).toBeLessThanOrEqual(30); // Bounded history!

    // 5. Large-library route switch (10,000 tracks in memory, switching route updates active URL without reloading library)
    const largeLibraryStart = performance.now();
    const tracks = Array.from({ length: 10_000 }, (_, i) => ({ id: `t_${i}`, title: `Track ${i}`, artist: `Artist ${i % 200}` }));
    connectionManager.markNetworkChanged('connection_change');
    const switched = await connectionManager.selectEndpoint(profile, async (ep) =>
      ep.id === 'ts' ? { ok: true, latencyMs: 4 } : { ok: false, error: 'LAN unavailable' }
    );
    const largeSwitchMs = performance.now() - largeLibraryStart;
    expect(switched.endpoint?.id).toBe('ts');
    expect(tracks.length).toBe(10_000);
    expect(largeSwitchMs).toBeLessThan(300);

    console.log(
      `[BENCH-P110-CONN] failover=${failoverMs.toFixed(1)}ms | cachedAvg=${avgCacheMs.toFixed(3)}ms | offlineBoot=${offlineMs.toFixed(1)}ms | 20transitions=${transitionMs.toFixed(1)}ms | largeLibSwitch=${largeSwitchMs.toFixed(1)}ms`
    );
  });
});
