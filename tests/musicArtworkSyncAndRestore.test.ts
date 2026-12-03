// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixtureServer } from './helpers/serverFixture';
import { seedProtectedSettings } from './credentialFixtures';
import { resetCredentialStoreForTests } from '../src/core/credentialStore';
import { db, getOrInitSettings, sha256Hex } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { runSyncCycle, mergeRecordsSafely } from '../src/core/sync';
import { exportFullZipBackup } from '../src/core/backup';
import { applyBackupRestore, prepareBackupRestore, undoLastRestore } from '../src/core/restore';
import { musicArtworkManager } from '../src/core/musicArtwork';
import { resolveManualArtworkOverride } from '../src/core/musicArtworkOverrides';
import { offlineMusicDb } from '../src/core/offlineMusic';
import type { AppSettings, LifeRecord, MusicArtworkOverridePayload, NavidromeServerConfig } from '../src/core/types';

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function makeSyntheticPng(r: number, g: number, b: number): Uint8Array<ArrayBuffer> {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const raw = new Uint8Array(14);
  for (let y = 0; y < 2; y++) {
    raw[y * 7] = 0;
    for (let x = 0; x < 2; x++) {
      raw[y * 7 + 1 + x * 3] = r;
      raw[y * 7 + 1 + x * 3 + 1] = g;
      raw[y * 7 + 1 + x * 3 + 2] = b;
    }
  }
  const idat = new Uint8Array(deflateSync(Buffer.from(raw)));
  const parts = [sig, makePngChunk('IHDR', ihdr), makePngChunk('IDAT', idat), makePngChunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((s, p) => s + p.length, 0)));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

describe('Prompt 1.7 (MUSIC-ARTWORK-001) — Cross-Device Sync, Conflict/Tombstone Convergence, Multi-User ACLs & Safe Backup/Restore', () => {
  const cleanups: Array<() => Promise<void>> = [];
  const profileScope = 'prof_sync_art';
  const logicalLibId = 'lib_sync_shared_1';
  const srv: NavidromeServerConfig = {
    id: 'srv_sync_1',
    name: 'Sync Navidrome',
    localUrl: 'http://198.51.100.31:4533',
    remoteUrl: 'https://nas.tailnet.ts.net:4533',
    username: 'owner',
    authMode: 'token',
    useServerProxy: false,
    logicalLibraryId: logicalLibId,
    profileId: 'all',
  };

  let origCreateObjectURL: typeof URL.createObjectURL | undefined;
  let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;
  let seq = 0;

  async function startLiveServer() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-art-sync-'));
    const server = await buildFixtureServer({
      dataDir: dir,
      requireAuth: true,
    });
    await server.app.listen({ host: '127.0.0.1', port: 0 });
    const rawAddr = server.app.server.address();
    const port = typeof rawAddr === 'object' && rawAddr ? rawAddr.port : 0;
    const addr = `http://127.0.0.1:${port}`;
    const setupCode = server.setupCode;
    const stop = async () => {
      server.app.server.closeAllConnections();
      await server.app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    };
    cleanups.push(stop);

    const setupRes = await fetch(`${addr}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupCode,
        ownerName: 'Owner',
        passphrase: 'OwnerStrongPassword17!',
        deviceId: 'dev_owner_A',
        deviceLabel: 'Owner Phone A',
      }),
    });
    expect(setupRes.status).toBe(200);
    const ownerA = (await setupRes.json()) as { token: string; userId: string; serverId?: string };

    // Sign in a second authorized owner device (Device B)
    const signB = await fetch(`${addr}/api/auth/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        passphrase: 'OwnerStrongPassword17!',
        deviceId: 'dev_owner_B',
        deviceLabel: 'Owner Windows B',
      }),
    });
    expect(signB.status).toBe(200);
    const ownerB = (await signB.json()) as { token: string; userId: string };

    // Register an unrelated second account (Sarah) to verify strict ACL isolation
    const regSarah = await fetch(`${addr}/api/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerA.token}` },
      body: JSON.stringify({ username: 'sarah', displayName: 'Sarah', passphrase: 'SarahStrongPassword17!' }),
    });
    expect(regSarah.status).toBe(200);
    const signSarah = await fetch(`${addr}/api/users/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sarah',
        passphrase: 'SarahStrongPassword17!',
        deviceId: 'dev_sarah_1',
        deviceLabel: 'Sarah Phone',
      }),
    });
    expect(signSarah.status).toBe(200);
    const sarah = (await signSarah.json()) as { token: string; user: { userId: string; privateWorkspaceId: string } };

    const health = (await (await fetch(`${addr}/api/health`)).json()) as { serverId: string };
    return { base: addr, serverId: health.serverId, ownerA, ownerB, sarah };
  }

  async function resetLocalDevice(opts: {
    base: string;
    serverId: string;
    token: string;
    userId: string;
    deviceId: string;
    workspaceId?: string;
  }) {
    await db.records.clear();
    await db.blobs.clear();
    await db.outbox.clear();
    await db.revisions.clear();
    await db.timeLedger.clear();
    await db.syncConflicts.clear();
    await offlineMusicDb.downloads.clear();
    await offlineMusicDb.artworkAssets.clear();
    await offlineMusicDb.artworkIndex.clear();
    await musicArtworkManager.__resetForTests();

    resetCredentialStoreForTests();
    const s = await getOrInitSettings();
    const wsId = opts.workspaceId ?? 'ws_personal';
    await seedProtectedSettings({
      ...s,
      deviceId: opts.deviceId,
      operatingMode: 'docker-sync',
      syncServerUrl: opts.base,
      syncFallbackUrl: '',
      syncAuthToken: opts.token,
      signedInUserId: opts.userId,
      signedInServerId: opts.serverId,
      lastSyncServerId: opts.serverId,
      lastSyncSeq: 0,
      activeWorkspaceId: wsId,
      workspaces: [{ id: wsId, name: 'Personal', emoji: '🏠', color: '#a97434' }],
      syncPolicy: { mode: 'continuous', inactivityDelaySec: 1, maxDelaySec: 5, scheduledIntervalMin: 15, wifiOnly: false, chargingOnly: false, selectiveWorkspaceIds: [] },
    });
  }

  beforeEach(async () => {
    seq = 0;
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => `blob:http://localhost/sync-art-${++seq}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
    if (origCreateObjectURL) URL.createObjectURL = origCreateObjectURL;
    if (origRevokeObjectURL) URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('Items 26, 27, 29: offline manual overrides queue durably, synchronize across authorized devices without audio redownloads, and refuse unauthorized users with HTTP 403', async () => {
    const env = await startLiveServer();
    const customPng = makeSyntheticPng(210, 80, 140);

    // 1. Device A makes manual album cover change while offline (queued in db.outbox + db.blobs)
    await resetLocalDevice({
      base: env.base,
      serverId: env.serverId,
      token: env.ownerA.token,
      userId: env.ownerA.userId,
      deviceId: 'dev_owner_A',
    });
    const settingsA = await getOrInitSettings();
    const savedA = await musicArtworkManager.saveManualCover({
      fileOrBytes: customPng,
      profileScope,
      logicalLibraryId: logicalLibId,
      serverId: srv.id,
      targetScope: 'album',
      targetId: 'album_id:al_sync_1',
      albumId: 'al_sync_1',
      albumName: 'Synced Album',
      settings: settingsA,
      skipBrowserDecode: true,
    });
    expect(savedA.ok).toBe(true);
    expect(await db.outbox.count()).toBeGreaterThan(0);

    // 2. Device A reconnects and syncs -> uploads verified SHA-256 blob + music_artwork_override record
    const syncA = await runSyncCycle(fetch, { manual: true });
    expect(syncA.status).toBe('synced');

    // 3. Unauthorized user (Sarah) CANNOT fetch the artwork blob (403) and CANNOT see the override record!
    const sarahBlobRes = await fetch(`${env.base}/api/blobs/${savedA.blobHash}`, {
      headers: { Authorization: `Bearer ${env.sarah.token}` },
    });
    expect(sarahBlobRes.status).toBe(403);
    // Prompt 1.7 review: no browser or proxy cache may keep a denial, a miss, or an anonymous response, and
    // a permitted response is private and keyed by the caller's credential and origin.
    expect(sarahBlobRes.headers.get('cache-control')).toBe('no-store');
    expect(sarahBlobRes.headers.get('vary') ?? '').toMatch(/Authorization/);
    const anonBlobRes = await fetch(`${env.base}/api/blobs/${savedA.blobHash}`);
    expect(anonBlobRes.status).toBe(401);
    expect(anonBlobRes.headers.get('cache-control')).toBe('no-store');
    const missingBlobRes = await fetch(`${env.base}/api/blobs/${'0'.repeat(64)}`, {
      headers: { Authorization: `Bearer ${env.ownerA.token}` },
    });
    expect(missingBlobRes.status).toBe(404);
    expect(missingBlobRes.headers.get('cache-control')).toBe('no-store');
    const ownerBlobRes = await fetch(`${env.base}/api/blobs/${savedA.blobHash}`, {
      headers: { Authorization: `Bearer ${env.ownerA.token}`, Origin: 'http://localhost' },
    });
    expect(ownerBlobRes.status).toBe(200);
    expect(ownerBlobRes.headers.get('cache-control')).toMatch(/^private\b/);
    expect(ownerBlobRes.headers.get('cache-control')).not.toMatch(/public/);
    expect(ownerBlobRes.headers.get('vary') ?? '').toMatch(/Authorization/);
    expect(ownerBlobRes.headers.get('vary') ?? '').toMatch(/Origin/);
    const sarahPull = (await (
      await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${env.sarah.token}` } })
    ).json()) as { records: LifeRecord[] };
    expect(sarahPull.records.some((r) => r.type === 'music_artwork_override')).toBe(false);

    // 4. Newly signed-in Device B (zero local audio downloads!) syncs and immediately displays the exact synced custom cover!
    await resetLocalDevice({
      base: env.base,
      serverId: env.serverId,
      token: env.ownerB.token,
      userId: env.ownerB.userId,
      deviceId: 'dev_owner_B',
    });
    musicArtworkManager.ensureHooksWired();
    const syncB = await runSyncCycle(fetch, { manual: true });
    expect(syncB.status).toBe('synced');

    const settingsB = await getOrInitSettings();
    const resolvedB = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      albumId: 'al_sync_1',
      albumName: 'Synced Album',
      allowRemoteFetch: false,
      settings: settingsB,
    });
    expect(resolvedB.status).toBe('saved');
    expect(resolvedB.isManualOverride).toBe(true);
    expect(resolvedB.hash).toBe(savedA.blobHash);
    expect(resolvedB.webUrl).toBeTruthy();
  });

  it('Item 28: concurrent manual artwork edits converge deterministically and deletion tombstones prevent removed covers from silently resurrecting', async () => {
    const hashOld = 'a'.repeat(64);
    const hashNew = 'b'.repeat(64);
    const makeOverrideRec = (
      deviceId: string,
      rev: number,
      payload: Partial<MusicArtworkOverridePayload>
    ): LifeRecord<MusicArtworkOverridePayload> => ({
      id: 'artov_conflict_1',
      workspaceId: 'ws_personal',
      type: 'music_artwork_override',
      title: 'Album Cover',
      status: 'active',
      createdAt: '2026-04-01T10:00:00.000Z',
      updatedAt: '2026-04-01T10:05:00.000Z',
      deletedAt: null,
      tags: [],
      links: [],
      rev,
      deviceId,
      payload: {
        logicalLibraryId: logicalLibId,
        profileScope,
        targetScope: 'album',
        targetId: 'album_id:al_conf_1',
        state: 'active',
        blobHash: hashOld,
        revision: 'manual:1',
        overrideChangedAtMs: 1000,
        ...payload,
      },
    });

    // 1. Concurrent edits from Device A (older) and Device B (newer) converge identically regardless of merge order!
    const recA = makeOverrideRec('dev_A', 2, { blobHash: hashOld, overrideChangedAtMs: 2000, revision: 'manual:2000' });
    const recB = makeOverrideRec('dev_B', 2, { blobHash: hashNew, overrideChangedAtMs: 3000, revision: 'manual:3000' });

    const ab = mergeRecordsSafely(recA, recB);
    const ba = mergeRecordsSafely(recB, recA);
    expect(ab.hasConflict).toBe(false);
    expect(ba.hasConflict).toBe(false);
    expect((ab.merged.payload as MusicArtworkOverridePayload).blobHash).toBe(hashNew);
    expect((ba.merged.payload as MusicArtworkOverridePayload).blobHash).toBe(hashNew);

    // 2. Removal tombstone on Device A (removedAtMs: 5000) vs stale offline active edit on Device B (overrideChangedAtMs: 4000)
    const removedA = makeOverrideRec('dev_A', 3, {
      state: 'removed',
      blobHash: null,
      overrideChangedAtMs: 5000,
      removedAtMs: 5000,
      revision: 'removed:5000',
    });
    const staleOfflineB = makeOverrideRec('dev_B', 3, {
      state: 'active',
      blobHash: hashOld,
      overrideChangedAtMs: 4000,
      revision: 'manual:4000',
    });

    const m1 = mergeRecordsSafely(staleOfflineB, removedA);
    const m2 = mergeRecordsSafely(removedA, staleOfflineB);
    expect((m1.merged.payload as MusicArtworkOverridePayload).state).toBe('removed');
    expect((m1.merged.payload as MusicArtworkOverridePayload).blobHash).toBeNull();
    expect((m2.merged.payload as MusicArtworkOverridePayload).state).toBe('removed');
    expect((m2.merged.payload as MusicArtworkOverridePayload).blobHash).toBeNull();
  });

  it('Items 32, 33: ZIP backup preserves manual artwork separately from regenerable caches, granular restore preserves credentials/connections, supports undo, and enforces account isolation', async () => {
    const customPng = makeSyntheticPng(15, 190, 95);
    const regenerablePng = makeSyntheticPng(250, 220, 40);

    await db.records.clear();
    await db.blobs.clear();
    await db.outbox.clear();
    await offlineMusicDb.artworkAssets.clear();
    await offlineMusicDb.artworkIndex.clear();
    await musicArtworkManager.__resetForTests();

    resetCredentialStoreForTests();
    const s0 = await getOrInitSettings();
    await seedProtectedSettings({
      ...s0,
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://198.51.100.31:3000',
      syncFallbackUrl: 'https://backup-source.ts.net:3000',
      syncAuthToken: 'source-secret-token-never-exported',
      signedInUserId: 'usr_owner',
      signedInServerId: 'srv_id_1',
      activeWorkspaceId: 'ws_personal',
      workspaces: [{ id: 'ws_personal', name: 'Personal', emoji: '🏠', color: '#a97434' }],
    });

    // Create a planner task, a manual album cover override, AND a regenerable unpinned provider cache asset
    await createRecord('task', 'Backup Planner Task', { notes: 'planner data' }, { workspaceId: 'ws_personal' });
    const savedCover = await musicArtworkManager.saveManualCover({
      fileOrBytes: customPng,
      profileScope,
      logicalLibraryId: logicalLibId,
      serverId: srv.id,
      targetScope: 'album',
      targetId: 'album_id:al_backup_1',
      albumId: 'al_backup_1',
      albumName: 'Backed Up Album',
      settings: await getOrInitSettings(),
      skipBrowserDecode: true,
    });
    expect(savedCover.ok).toBe(true);

    // Regenerable unpinned cache asset lives ONLY in offlineMusicDb, NOT in db.blobs!
    const regenHash = await sha256Hex(regenerablePng.buffer);
    await musicArtworkManager.persistValidatedArtwork({
      bytes: regenerablePng,
      mimeType: 'image/png',
      width: 2,
      height: 2,
      sha256: regenHash,
      sourceKind: 'local_cache',
      pinned: false,
    });

    // Export full ZIP backup
    const zipBlob = await exportFullZipBackup();

    // Prepare a target device with its OWN working connection, credentials, and existing planner task
    await db.records.clear();
    await db.blobs.clear();
    await db.outbox.clear();
    await offlineMusicDb.artworkAssets.clear();
    await offlineMusicDb.artworkIndex.clear();
    await musicArtworkManager.__resetForTests();

    resetCredentialStoreForTests();
    const targetSettings: AppSettings = {
      ...(await getOrInitSettings()),
      operatingMode: 'docker-sync',
      syncServerUrl: 'http://203.0.113.10:3000',
      syncFallbackUrl: 'http://192.0.2.50:3000',
      syncAuthToken: 'target-live-token-keep-me',
      signedInUserId: 'usr_owner',
      signedInServerId: 'srv_id_1',
      activeWorkspaceId: 'ws_personal',
      workspaces: [{ id: 'ws_personal', name: 'Personal', emoji: '🏠', color: '#a97434' }],
    };
    await seedProtectedSettings(targetSettings);
    const localTask = await createRecord('task', 'Existing Target Task', {}, { workspaceId: 'ws_personal' });

    // Preview backup -> verifies music_artwork category is available and regenerable cache is NOT backed up!
    const prepared = await prepareBackupRestore(zipBlob);
    expect(prepared.preview.canRestore).toBe(true);
    expect(prepared.preview.credentials.includedInBackup).toBe(false);
    expect(prepared.preview.musicArtwork.activeOverrides).toBe(1);
    expect(prepared.preview.musicArtwork.assetsIncluded).toBe(1);
    expect(prepared.preview.categories.find((c) => c.id === 'music_artwork')?.available).toBe(true);
    expect(prepared.staged.attachments.some((a) => a.hash === regenHash)).toBe(false);
    expect(prepared.staged.attachments.some((a) => a.hash === savedCover.blobHash)).toBe(true);

    // Granular restore: restore ONLY `music_artwork` (leaving planner records, credentials, and connections intact!)
    const report = await applyBackupRestore(prepared, { categories: ['music_artwork'], mode: 'merge' });
    expect(report.ok).toBe(true);
    expect(report.verified).toBe(true);
    expect(report.records.added).toBe(1);
    expect(report.attachments.added).toBe(1);

    // Existing planner records, credentials & connections were 100% preserved!
    const afterSettings = await getOrInitSettings();
    expect(afterSettings.syncAuthToken).toBe('target-live-token-keep-me');
    expect(afterSettings.syncServerUrl).toBe('http://203.0.113.10:3000');
    expect(await db.records.get(localTask.id)).toBeDefined();
    expect((await db.records.where('type').equals('task').toArray()).map((t) => t.title)).toEqual(['Existing Target Task']);

    // Restored manual album cover resolves immediately offline!
    const restoredArt = await musicArtworkManager.resolveArtwork({
      profileScope,
      server: srv,
      albumId: 'al_backup_1',
      albumName: 'Backed Up Album',
      allowRemoteFetch: false,
      settings: afterSettings,
    });
    expect(restoredArt.status).toBe('saved');
    expect(restoredArt.isManualOverride).toBe(true);
    expect(restoredArt.hash).toBe(savedCover.blobHash);

    // Undo cleanly reverts the restored manual artwork override!
    const undoRes = await undoLastRestore();
    expect(undoRes.recordsTrashed).toBe(1);
    const afterUndo = await resolveManualArtworkOverride({
      profileScope,
      logicalLibraryId: logicalLibId,
      albumId: 'al_backup_1',
      settings: afterSettings,
    });
    expect(afterUndo).toBeNull();

    // Cross-account protection: signing into a different account blocks restoring another account's music_artwork!
    await seedProtectedSettings({ ...afterSettings, signedInUserId: 'usr_different_user' });
    const crossPrepared = await prepareBackupRestore(zipBlob);
    expect(crossPrepared.preview.accountMismatch).toBe(true);
    await expect(applyBackupRestore(crossPrepared, { categories: ['music_artwork'] })).rejects.toThrow(/Sign in to the account/i);
  });
});
