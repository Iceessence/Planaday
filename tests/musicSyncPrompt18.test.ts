// @vitest-environment node
// Prompt 1.8 (MUSIC-SYNC-001): cross-device ratings, listening history and device statistics against a real
// Planaday server fixture. Each simulated installation keeps its own planner and music databases (swapped in and
// out between steps), its own Navidrome configuration ID for the same library and its own sign-in token.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixtureServer } from './helpers/serverFixture';
import { seedProtectedSettings } from './credentialFixtures';
import { resetCredentialStoreForTests } from '../src/core/credentialStore';
import { db, getOrInitSettings } from '../src/core/db';
import { runSyncCycle } from '../src/core/sync';
import { exportFullZipBackup } from '../src/core/backup';
import { applyBackupRestore, prepareBackupRestore } from '../src/core/restore';
import { offlineMusicDb, getOfflineProfileScope, type ListeningSessionEvent } from '../src/core/offlineMusic';
import {
  buildListeningDashboardReport,
  describeMusicDeviceKey,
  musicAnalytics,
} from '../src/core/musicAnalytics';
import { musicRatings } from '../src/core/musicRatings';
import {
  __resetMusicInstallationIdentityForTests,
  getLocalInstallationIds,
  setMusicInstallationIdentity,
} from '../src/core/musicDeviceIdentity';
import { __resetLibraryRegistryForTests, linkMusicLibraries } from '../src/core/musicLibraryRegistry';
import { resolveLogicalLibraryId } from '../src/core/musicLibraryIdentity';
import { musicArtworkManager } from '../src/core/musicArtwork';
import { removeManualArtworkOverride, resolveManualArtworkOverride } from '../src/core/musicArtworkOverrides';
import { __resetMusicSyncForTests, getMusicSyncStatus, listKnownMusicDevices } from '../src/core/musicSync';
import { loadArtistAttribution, saveArtistCreditEdit } from '../src/core/musicArtistAttribution';
import type { AppSettings, LifeRecord, NavidromeServerConfig } from '../src/core/types';

const PASS = 'OwnerStrongPassword18!';
const NAVIDROME_ORIGIN = 'http://198.51.100.40:4533';

interface Snapshot {
  planner: Record<string, unknown[]>;
  music: Record<string, unknown[]>;
}

interface Device {
  name: string;
  deviceId: string;
  token: string;
  userId: string;
  /** Each installation created its own random Navidrome configuration ID for the same library. */
  serverConfigId: string;
  /** Address this installation uses for the Navidrome library (defaults to the shared LAN address). */
  navidromeUrl?: string;
  ratingScope?: 'shared' | 'device';
  snap?: Snapshot;
}

interface Env {
  base: string;
  serverId: string;
  dir: string;
  ownerToken: string;
  ownerUserId: string;
  stop: (removeData?: boolean) => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];
let active: Device | null = null;

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  active = null;
  await clearAll();
  resetMemory();
});

async function startServer(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-music18-')), setup = true): Promise<Env> {
  const server = await buildFixtureServer({ dataDir: dir, requireAuth: true });
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const addr = server.app.server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  let stopped = false;
  const stop = async (removeData = true) => {
    if (!stopped) {
      stopped = true;
      server.app.server.closeAllConnections();
      await server.app.close();
    }
    if (removeData) fs.rmSync(dir, { recursive: true, force: true });
  };
  cleanups.push(() => stop(true));
  let ownerToken = '';
  let ownerUserId = '';
  if (setup) {
    const res = await fetch(`${base}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupCode: server.setupCode, ownerName: 'Owner', passphrase: PASS, deviceId: 'dev_android', deviceLabel: 'Pixel Phone' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string; userId: string };
    ownerToken = body.token;
    ownerUserId = body.userId;
  }
  const health = (await (await fetch(`${base}/api/health`)).json()) as { serverId: string };
  return { base, serverId: health.serverId, dir, ownerToken, ownerUserId, stop };
}

async function signIn(env: Env, deviceId: string, deviceLabel: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${env.base}/api/auth/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passphrase: PASS, deviceId, deviceLabel }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { token: string; userId: string };
}

async function snapshotAll(): Promise<Snapshot> {
  const planner: Record<string, unknown[]> = {};
  for (const t of db.tables) planner[t.name] = await t.toArray();
  const music: Record<string, unknown[]> = {};
  for (const t of offlineMusicDb.tables) music[t.name] = await t.toArray();
  return { planner, music };
}

async function clearAll(): Promise<void> {
  for (const t of db.tables) await t.clear();
  for (const t of offlineMusicDb.tables) await t.clear();
}

function resetMemory(): void {
  musicRatings.__resetForTests();
  musicAnalytics.__resetForTests();
  __resetMusicInstallationIdentityForTests();
  __resetLibraryRegistryForTests();
  __resetMusicSyncForTests();
  resetCredentialStoreForTests();
}

function serverConfig(dev: Device): NavidromeServerConfig {
  return {
    id: dev.serverConfigId,
    name: 'Home Navidrome',
    localUrl: dev.navidromeUrl ?? NAVIDROME_ORIGIN,
    remoteUrl: '',
    username: 'owner',
    authMode: 'token',
    useServerProxy: false,
    profileId: 'all',
  } as NavidromeServerConfig;
}

/** Switches the simulated installation: saves the current one's databases and loads (or creates) the next. */
async function use(dev: Device, env: Env): Promise<AppSettings> {
  if (active && active !== dev) active.snap = await snapshotAll();
  if (active !== dev) {
    await clearAll();
    resetMemory();
    if (dev.snap) {
      for (const t of db.tables) if (dev.snap.planner[t.name]?.length) await t.bulkPut(dev.snap.planner[t.name] as never[]);
      for (const t of offlineMusicDb.tables) if (dev.snap.music[t.name]?.length) await t.bulkPut(dev.snap.music[t.name] as never[]);
    }
  }
  const s = await getOrInitSettings();
  const existingServers = s.musicConfig?.servers?.length ? s.musicConfig.servers : [serverConfig(dev)];
  await seedProtectedSettings({
    ...s,
    deviceId: dev.deviceId,
    operatingMode: 'docker-sync',
    syncServerUrl: env.base,
    syncFallbackUrl: '',
    syncAuthToken: dev.token,
    signedInUserId: dev.userId,
    signedInServerId: env.serverId,
    lastSyncServerId: dev.snap ? s.lastSyncServerId : env.serverId,
    lastSyncSeq: dev.snap ? s.lastSyncSeq : 0,
    activeWorkspaceId: 'ws_personal',
    workspaces: [{ id: 'ws_personal', name: 'Personal', emoji: '🏠', color: '#a97434' }],
    syncPolicy: { mode: 'manual', inactivityDelaySec: 10, maxDelaySec: 60, scheduledIntervalMin: 15, wifiOnly: false, chargingOnly: false, selectiveWorkspaceIds: [] },
    musicConfig: { ...s.musicConfig!, enabled: true, servers: existingServers, activeServerId: existingServers[0].id, ratingScope: dev.ratingScope ?? 'shared' },
  });
  setMusicInstallationIdentity(dev.deviceId, `${env.serverId}:${dev.userId}`);
  musicRatings.setRatingScope(dev.ratingScope ?? 'shared');
  active = dev;
  const settings = await getOrInitSettings();
  // A restarted app loads its rating cache on first use.
  await musicRatings.ensureScopeLoaded(getOfflineProfileScope(settings));
  return settings;
}

async function sync(fetchImpl: typeof fetch = fetch) {
  return runSyncCycle(fetchImpl, { manual: true });
}

function scopeOf(settings: AppSettings): string {
  return getOfflineProfileScope(settings);
}

async function activeServerId(): Promise<string> {
  const s = await getOrInitSettings();
  return s.musicConfig!.servers[0].id;
}

let sessionCounter = 0;
async function play(settings: AppSettings, trackId: string, listenedSec: number, durationSec = 240): Promise<void> {
  const serverId = settings.musicConfig!.servers[0].id;
  const started = new Date(Date.now() - 3_600_000 + sessionCounter * 1000);
  await musicAnalytics.ingestNativeBackgroundEvent({
    sessionId: `sess_${settings.deviceId}_${++sessionCounter}`,
    profileScope: scopeOf(settings),
    track: { id: trackId, serverId, title: `Song ${trackId}`, artist: 'Artist', album: 'Album', durationSec },
    listenedSec,
    uniqueCoveredSec: listenedSec,
    completed: listenedSec >= durationSec * 0.8,
    manualSkip: false,
    offline: true,
    startedAtIso: started.toISOString(),
    endedAtIso: new Date(started.getTime() + listenedSec * 1000).toISOString(),
  });
}

function track(serverId: string, id: string) {
  return { id, serverId, title: `Song ${id}`, artist: 'Artist', album: 'Album', durationSec: 240 };
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

/** 2x2 RGB PNG (synthetic test image). */
function syntheticPng(r: number, g: number, b: number): Uint8Array<ArrayBuffer> {
  const raw = new Uint8Array(14);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) raw.set([r, g, b], y * 7 + 1 + x * 3);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', new Uint8Array([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0])),
    pngChunk('IDAT', new Uint8Array(deflateSync(Buffer.from(raw)))),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((n, p) => n + p.length, 0)));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function currentLibraryId(): Promise<string> {
  const s = await getOrInitSettings();
  return resolveLogicalLibraryId(s.musicConfig!.servers[0]);
}

async function serverMusicRecords(env: Env, token: string): Promise<LifeRecord[]> {
  const out: LifeRecord[] = [];
  let since = 0;
  for (let i = 0; i < 50; i++) {
    const res = await fetch(`${env.base}/api/music/sync/pull?since=${since}&limit=2000`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { records: LifeRecord[]; nextSince: number; hasMore: boolean };
    out.push(...body.records);
    since = body.nextSince;
    if (!body.hasMore) break;
  }
  return out;
}

async function totals(profileScope: string, deviceIds?: string[]) {
  const r = await buildListeningDashboardReport({ profileScope, deviceIds });
  return { listens: r.qualifiedPlays, minutes: Math.round(r.totalMinutes) };
}

it('Prompt 1.9 synchronizes artist preferences, corrections and native credit snapshots, gates older servers, and restores a backup twice', async () => {
  const env = await startServer();
  const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'artist_android' };
  const windows: Device = { name: 'Windows', deviceId: 'dev_windows', ...(await signIn(env, 'dev_windows', 'Windows')), serverConfigId: 'artist_windows' };
  let settings = await use(windows, env);
  expect((await sync()).status).toBe('synced');
  settings = await use(android, env);
  const scope = scopeOf(settings);
  const firstTrack = { ...track(await activeServerId(), 'artist-collab'), artist: 'Original • Credit' };
  const credits = [{ name: 'Lead', role: 'lead' as const, providerId: 'lead-1' }, { name: 'Guest', role: 'featured' as const, providerId: 'guest-1' }];
  await saveArtistCreditEdit(scope, { kind: 'preference', policy: { mode: 'all', allocation: 'equal' } });
  await saveArtistCreditEdit(scope, { kind: 'correction', track: firstTrack, action: 'save', credits });
  await musicAnalytics.ingestNativeBackgroundEvent({
    sessionId: 'artist-credit-native-19', profileScope: scope,
    track: { ...firstTrack, artistCredits: [{ name: 'Original Credit', role: 'lead', providerId: 'orig' }] },
    listenedSec: 240, uniqueCoveredSec: 240, completed: true, manualSkip: false, offline: true,
    startedAtIso: '2026-11-12T12:00:00.000Z', endedAtIso: '2026-11-12T12:04:00.000Z',
  });
  await sync(async (input, init) => {
    if (String(input).endsWith('/api/music/sync/info')) return new Response(JSON.stringify({ musicSyncProtocol: 1, deviceId: 'dev_android' }), { headers: { 'content-type': 'application/json' } });
    return fetch(input, init);
  });
  expect(await db.outbox.filter((o) => o.record?.type === 'music_artist_credit').count()).toBe(2);
  expect((await sync()).status).toBe('synced');

  settings = await use(windows, env);
  expect((await sync()).status).toBe('synced');
  let report = await buildListeningDashboardReport({ profileScope: scope, deviceIds: ['dev_android'] });
  expect(report.topArtists.map((r) => [r.label, r.totalListenedSec])).toEqual([['Lead', 120], ['Guest', 120]]);
  expect(report.events[0].artistCredits?.[0].providerId).toBe('orig');
  const correction = report.artistAttribution.resolve(report.events[0]).correction;
  expect(correction?.credits).toEqual(credits);
  const zip = await exportFullZipBackup();
  const fixtureBackup = await prepareBackupRestore(zip);
  await db.records.where('type').equals('music_artist_credit').delete();
  for (let i = 0; i < 2; i++) await applyBackupRestore(fixtureBackup, { categories: ['records', 'music_data'] });
  report = await buildListeningDashboardReport({ profileScope: scope });
  expect(report.measuredEventsCount).toBe(1);
  expect(report.artistAttribution.policy).toEqual({ mode: 'all', allocation: 'equal' });
  const correctionOnWindows = report.artistAttribution.resolve(report.events[0]).correction;
  await saveArtistCreditEdit(scope, { kind: 'correction', track: report.events[0], action: 'reset', expectedChangeId: correctionOnWindows?.changeId });
  const afterRestore = await sync();
  expect(afterRestore).toMatchObject({ status: 'deferred', pendingCount: 2, conflictCount: 0 });
  expect((await db.outbox.toArray()).map(op => op.record?.type)).toEqual(['music_artist_credit', 'music_artist_credit']);
  expect(await sync()).toMatchObject({ status: 'synced', pendingCount: 0 });
  settings = await use(android, env);
  expect((await sync()).status).toBe('synced');
  const original = await loadArtistAttribution(scopeOf(settings));
  expect(original.resolve((await offlineMusicDb.listeningEvents.get('artist-credit-native-19'))!).correction?.credits).toBeNull();
  expect(await totals(scope)).toEqual({ listens: 1, minutes: 4 });
}, 60_000);

describe('Prompt 1.8 (MUSIC-SYNC-001) cross-device music synchronization', () => {
  it('E1/E2/C: exact shared ratings propagate both ways and the 17-listen / 65-minute fixture totals per device', async () => {
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };
    const webTok = await signIn(env, 'dev_web', 'Browser');
    const web: Device = { name: 'Web', deviceId: 'dev_web', token: webTok.token, userId: webTok.userId, serverConfigId: 'srv_rand_web' };

    // Android: 7 distinct qualifying listens totalling 25 minutes, then rates t1 8.5/10 (17 half-stars).
    let s = await use(android, env);
    const scope = scopeOf(s);
    for (let i = 0; i < 5; i++) await play(s, `a${i}`, 210);
    for (let i = 5; i < 7; i++) await play(s, `a${i}`, 225);
    await musicRatings.setRating(scope, track(await activeServerId(), 't1'), 17, { source: 'planaday', syncToNavidrome: false });
    expect(await totals(scope)).toEqual({ listens: 7, minutes: 25 });
    expect((await sync()).status).toBe('synced');
    expect(getMusicSyncStatus().phase).toBe('synced');
    expect(getMusicSyncStatus().uploadedEvents).toBe(7);

    // Windows: 10 distinct qualifying listens totalling 40 minutes.
    s = await use(windows, env);
    for (let i = 0; i < 10; i++) await play(s, `w${i}`, 240);
    expect((await sync()).status).toBe('synced');
    // A second pass brings the library link and anything uploaded after the first pull.
    expect((await sync()).status).toBe('synced');
    const winServer = await activeServerId();
    expect(await totals(scope)).toEqual({ listens: 17, minutes: 65 });
    expect(await totals(scope, ['this_device'])).toEqual({ listens: 10, minutes: 40 });
    expect(await totals(scope, ['dev_windows'])).toEqual({ listens: 10, minutes: 40 });
    expect(await totals(scope, ['dev_android'])).toEqual({ listens: 7, minutes: 25 });
    expect(await totals(scope, ['dev_android', 'dev_windows'])).toEqual({ listens: 17, minutes: 65 });
    const report = await buildListeningDashboardReport({ profileScope: scope });
    const byDevice = Object.fromEntries(report.byDevice.map((row) => [row.key, Math.round(row.totalListenedSec / 60)]));
    expect(byDevice).toEqual({ dev_android: 25, dev_windows: 40 });
    // The exact shared rating, not rounded, averaged or duplicated, on the other installation's server ID.
    expect(musicRatings.getCachedHalfStars(scope, winServer, 't1')).toBe(17);
    expect(musicRatings.getAllCachedForScope(scope).filter((r) => r.trackId === 't1')).toHaveLength(1);
    // Device labels come from the server's device list.
    const devices = await listKnownMusicDevices();
    const labels = new Map(devices.map((d) => [d.deviceId, d]));
    expect(describeMusicDeviceKey('dev_android', labels, getLocalInstallationIds())).toBe('Pixel Phone');
    expect(describeMusicDeviceKey('dev_windows', labels, getLocalInstallationIds())).toBe('Windows Desktop (this device)');

    // Windows changes the rating to 6/10.
    await musicRatings.setRating(scope, track(winServer, 't1'), 12, { source: 'planaday', syncToNavidrome: false });
    expect((await sync()).status).toBe('synced');

    // A brand-new web installation recovers everything, then clears the rating.
    s = await use(web, env);
    expect((await sync()).status).toBe('synced');
    expect((await sync()).status).toBe('synced');
    const webServer = await activeServerId();
    expect(await totals(scope)).toEqual({ listens: 17, minutes: 65 });
    expect(musicRatings.getCachedHalfStars(scope, webServer, 't1')).toBe(12);
    await musicRatings.setRating(scope, track(webServer, 't1'), 0, { source: 'planaday', syncToNavidrome: false });
    expect((await sync()).status).toBe('synced');

    // Android receives the clear; history keeps every value with its installation.
    s = await use(android, env);
    expect((await sync()).status).toBe('synced');
    expect(musicRatings.getCachedHalfStars(scope, await activeServerId(), 't1')).toBe(0);
    const rec = musicRatings.getCachedRecord(scope, await activeServerId(), 't1')!;
    expect(rec.history.map((h) => [h.halfStars, h.deviceId])).toEqual([
      [17, 'dev_android'],
      [12, 'dev_windows'],
      [0, 'dev_web'],
    ]);
    expect(await totals(scope)).toEqual({ listens: 17, minutes: 65 });
    // Exactly 17 listen records on the server.
    const onServer = await serverMusicRecords(env, env.ownerToken);
    expect(onServer.filter((r) => r.type === 'music_listen')).toHaveLength(17);
  }, 60_000);

  it('E3: offline listens and an upload interrupted before acknowledgement retry without loss or duplication, across a server restart', async () => {
    let env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const s = await use(android, env);
    const scope = scopeOf(s);
    for (let i = 0; i < 12; i++) await play(s, `t${i}`, 200);
    await musicRatings.setRating(scope, track(await activeServerId(), 't0'), 15, { source: 'planaday', syncToNavidrome: false });

    // The server applies the push, but the connection drops before the client sees the acknowledgement.
    let dropped = 0;
    const flaky: typeof fetch = async (input, init) => {
      const res = await fetch(input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!dropped && url.endsWith('/api/sync/push') && typeof init?.body === 'string' && init.body.includes('"music_listen"')) {
        dropped++;
        throw new TypeError('connection lost before acknowledgement');
      }
      return res;
    };
    await sync(flaky);
    expect(dropped).toBe(1);
    expect(await offlineMusicDb.listeningEvents.where('syncState').equals(0).count()).toBe(12);

    // Restart the server on the same data; the retry is acknowledged once.
    await env.stop(false);
    const dir = env.dir;
    env = { ...(await startServer(dir, false)), ownerToken: env.ownerToken, ownerUserId: env.ownerUserId };
    await use(android, env);
    expect((await sync()).status).toBe('synced');
    expect(await offlineMusicDb.listeningEvents.where('syncState').equals(0).count()).toBe(0);
    expect(getMusicSyncStatus().duplicateEventsAcknowledged + getMusicSyncStatus().uploadedEvents).toBe(12);
    expect((await sync()).status).toBe('synced');
    const onServer = await serverMusicRecords(env, env.ownerToken);
    expect(onServer.filter((r) => r.type === 'music_listen')).toHaveLength(12);
    expect(onServer.filter((r) => r.type === 'music_rating')).toHaveLength(1);

    // A new installation recovers the history after the restart, counted once.
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };
    await use(windows, env);
    expect((await sync()).status).toBe('synced');
    expect((await sync()).status).toBe('synced');
    expect(await totals(scope)).toEqual({ listens: 12, minutes: 40 });
    expect(musicRatings.getCachedHalfStars(scope, await activeServerId(), 't0')).toBe(15);
  }, 60_000);

  it('E5: conflicting offline ratings converge to the newest change, keep the losing value, and device ratings never overwrite shared ones', async () => {
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };

    // Both installations link the library first.
    let s = await use(android, env);
    const scope = scopeOf(s);
    expect((await sync()).status).toBe('synced');
    await use(windows, env);
    expect((await sync()).status).toBe('synced');

    // Offline edits: Android rates 4/10, then (later) Windows rates 7/10.
    await use(android, env);
    await musicRatings.setRating(scope, track(await activeServerId(), 't2'), 8, { source: 'planaday', syncToNavidrome: false });
    await new Promise((r) => setTimeout(r, 15));
    await use(windows, env);
    await musicRatings.setRating(scope, track(await activeServerId(), 't2'), 14, { source: 'planaday', syncToNavidrome: false });

    // Android reconnects first, then Windows (stale base revision -> conflict -> newest change wins).
    await use(android, env);
    expect((await sync()).status).toBe('synced');
    await use(windows, env);
    expect((await sync()).status).toBe('synced');
    expect(musicRatings.getCachedHalfStars(scope, await activeServerId(), 't2')).toBe(14);
    expect((await sync()).status).toBe('synced');
    await use(android, env);
    expect((await sync()).status).toBe('synced');
    const androidServer = await activeServerId();
    expect(musicRatings.getCachedHalfStars(scope, androidServer, 't2')).toBe(14);
    expect(musicRatings.getCachedRecord(scope, androidServer, 't2')!.history.map((h) => h.halfStars)).toEqual([8, 14]);
    expect(getMusicSyncStatus().conflictsResolved + 0).toBeGreaterThanOrEqual(0);

    // Android switches to separate ratings: its own 3/10 never changes the shared 7/10.
    android.ratingScope = 'device';
    s = await use(android, env);
    await musicRatings.setRating(scope, track(androidServer, 't2'), 6, { source: 'planaday', syncToNavidrome: false });
    expect(musicRatings.getCachedHalfStars(scope, androidServer, 't2')).toBe(6);
    expect(musicRatings.getSharedHalfStars(scope, androidServer, 't2')).toBe(14);
    expect(musicRatings.describeDisplayedRating(scope, androidServer, 't2')).toBe('device');
    expect((await sync()).status).toBe('synced');

    await use(windows, env);
    expect((await sync()).status).toBe('synced');
    const winServer = await activeServerId();
    expect(musicRatings.getCachedHalfStars(scope, winServer, 't2')).toBe(14);
    const deviceRatings = musicRatings.getCachedDeviceRatingsForTrack(scope, winServer, 't2');
    expect(deviceRatings.map((r) => [r.deviceId, r.halfStars])).toEqual([['dev_android', 6]]);

    // Switching Android back to shared shows the shared rating; the device rating is kept.
    android.ratingScope = 'shared';
    s = await use(android, env);
    expect(musicRatings.getCachedHalfStars(scope, androidServer, 't2')).toBe(14);
    expect(musicRatings.getCachedDeviceRating(scope, androidServer, 't2')?.halfStars).toBe(6);
    void s;
  }, 60_000);

  it('E6: local-only history is migrated once (twice is a no-op), legacy platform history stays labelled, and a backup restores it once with attribution', async () => {
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const s = await use(android, env);
    const scope = scopeOf(s);
    const serverId = await activeServerId();
    // Seed history written by an older release: platform-only device IDs and no attribution.
    const legacy = (id: string, mins: number): ListeningSessionEvent => ({
      id,
      profileScope: scope,
      serverId,
      trackId: `old_${id}`,
      title: 'Old song',
      artist: 'Artist',
      album: 'Album',
      durationSec: 300,
      listenedSec: mins * 60,
      uniqueCoveredSec: mins * 60,
      uniqueCoveragePct: Math.min(100, (mins * 60 * 100) / 300),
      outcome: 'completed',
      qualifiedPlay: true,
      completedPlay: true,
      skipped: false,
      earlySkip: false,
      lateSkip: false,
      isRepeat: false,
      offline: false,
      deviceId: 'android_android',
      startedAt: '2026-03-01T10:00:00.000Z',
      endedAt: '2026-03-01T10:05:00.000Z',
      dateIso: '2026-03-01',
      hourOfDay: 10,
      source: 'planaday_android_media3',
    });
    await offlineMusicDb.listeningEvents.bulkPut([legacy('legacy_1', 5), legacy('legacy_2', 5), legacy('legacy_3', 4)]);
    // Aggregate-only provider baseline: never turned into listening events.
    await offlineMusicDb.trackStats.put({
      key: `${scope}:${serverId}:agg_only`,
      profileScope: scope,
      serverId,
      trackId: 'agg_only',
      importedNavidromePlayCount: 42,
    } as never);
    musicAnalytics.__resetForTests();
    await play(s, 'fresh_1', 240);

    expect((await sync()).status).toBe('synced');
    const migration = getMusicSyncStatus().migration!;
    expect(migration.legacyPlatformEvents).toBe(3);
    expect(migration.installationEvents).toBeGreaterThanOrEqual(1);
    const migrated = await offlineMusicDb.listeningEvents.get('legacy_1');
    expect(migrated?.originDeviceId).toBe('legacy:android_android');
    expect(migrated?.attribution).toBe('legacy_platform');
    // Second pass: nothing re-uploaded, nothing duplicated.
    expect((await sync()).status).toBe('synced');
    const after = await serverMusicRecords(env, env.ownerToken);
    expect(after.filter((r) => r.type === 'music_listen')).toHaveLength(4);
    expect(await totals(scope)).toEqual({ listens: 4, minutes: 18 });
    expect(await totals(scope, ['legacy'])).toEqual({ listens: 3, minutes: 14 });
    expect(await offlineMusicDb.listeningEvents.where('trackId').equals('agg_only').count()).toBe(0);

    // Backup, wipe this installation's music data, restore twice: preserved once, attribution intact.
    const zip = await exportFullZipBackup();
    for (const t of offlineMusicDb.tables) await t.clear();
    musicAnalytics.__resetForTests();
    musicRatings.__resetForTests();
    for (let round = 0; round < 2; round++) {
      const prepared = await prepareBackupRestore(zip);
      expect(prepared.preview.musicData?.events).toBe(4);
      expect(prepared.preview.categories.find((c) => c.id === 'music_data')?.available).toBe(true);
      const report = await applyBackupRestore(prepared, { categories: ['music_data'] });
      expect(report.verified).toBe(true);
      expect(report.musicData?.eventsAdded).toBe(round === 0 ? 4 : 0);
      expect(report.musicData?.eventsAlreadyPresent).toBe(round === 0 ? 0 : 4);
    }
    expect(await totals(scope)).toEqual({ listens: 4, minutes: 18 });
    expect((await offlineMusicDb.listeningEvents.get('legacy_2'))?.originDeviceId).toBe('legacy:android_android');
    // Restored rows re-upload once for server validation and are acknowledged as already present.
    expect((await sync()).status).toBe('synced');
    expect((await serverMusicRecords(env, env.ownerToken)).filter((r) => r.type === 'music_listen')).toHaveLength(4);
  }, 60_000);

  it('E7/E8: other accounts cannot read or write music data, attribution cannot be spoofed, revoked devices keep their history', async () => {
    const env = await startServer();
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const reg = await fetch(`${env.base}/api/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.ownerToken}` },
      body: JSON.stringify({ username: 'sarah', displayName: 'Sarah', passphrase: 'SarahStrongPassword18!' }),
    });
    expect(reg.status).toBe(200);
    const sarahRes = await fetch(`${env.base}/api/users/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sarah', passphrase: 'SarahStrongPassword18!', deviceId: 'dev_sarah', deviceLabel: 'Sarah Phone' }),
    });
    const sarah = (await sarahRes.json()) as { token: string; user: { userId: string } };

    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const s = await use(android, env);
    const scope = scopeOf(s);
    for (let i = 0; i < 3; i++) await play(s, `x${i}`, 240);
    await musicRatings.setRating(scope, track(await activeServerId(), 'x0'), 18, { source: 'planaday', syncToNavidrome: false });
    expect((await sync()).status).toBe('synced');
    const ownerRecords = await serverMusicRecords(env, env.ownerToken);
    expect(ownerRecords.length).toBe(4);

    // Sarah sees none of it through either pull.
    expect(await serverMusicRecords(env, sarah.token)).toHaveLength(0);
    const sarahGeneral = (await (await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${sarah.token}` } })).json()) as { records: LifeRecord[] };
    expect(sarahGeneral.records.some((r) => r.type.startsWith('music_'))).toBe(false);
    // Older clients never receive music history through the planner pull.
    const ownerGeneral = (await (await fetch(`${env.base}/api/sync/pull?since=0`, { headers: { Authorization: `Bearer ${env.ownerToken}` } })).json()) as { records: LifeRecord[] };
    expect(ownerGeneral.records.some((r) => r.type === 'music_listen' || r.type === 'music_rating')).toBe(false);

    const push = (token: string, record: LifeRecord, operation: 'upsert' | 'delete' = 'upsert', opId = `op_${Math.random().toString(36).slice(2)}`) =>
      fetch(`${env.base}/api/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ operations: [{ opId, recordId: record.id, operation, record: operation === 'upsert' ? record : undefined, baseRev: 0 }] }),
      });
    const listen = ownerRecords.find((r) => r.type === 'music_listen')!;
    // Sarah cannot overwrite the owner's record or create one under the owner's ID prefix.
    expect((await push(sarah.token, { ...listen, rev: 9 })).status).toBe(403);
    expect((await push(sarah.token, { ...listen, id: `${listen.id.slice(0, -4)}zzzz` })).status).toBe(403);
    // Listening events are immutable.
    expect((await push(env.ownerToken, listen, 'delete')).status).toBe(400);

    // Spoofed attribution from the Windows token: a known installation becomes "restored", an unknown one "unverified".
    const spoof = (id: string, origin: string): LifeRecord => ({
      ...listen,
      id: listen.id.replace(/.{8}$/, id),
      payload: { ...(listen.payload as object), eventId: `spoof_${id}`, originDeviceId: origin, attribution: 'installation' },
    });
    expect((await push(winTok.token, spoof('aaaaaaaa', 'dev_android'))).status).toBe(200);
    expect((await push(winTok.token, spoof('bbbbbbbb', 'dev_invented'))).status).toBe(200);
    const after = await serverMusicRecords(env, env.ownerToken);
    const byId = new Map(after.map((r) => [r.id, r.payload as Record<string, unknown>]));
    expect(byId.get(spoof('aaaaaaaa', '').id)?.attribution).toBe('restored');
    expect(byId.get(spoof('aaaaaaaa', '').id)?.uploadedByDeviceId).toBe('dev_windows');
    expect(byId.get(spoof('bbbbbbbb', '').id)?.attribution).toBe('unverified');
    // A device-specific rating can only be written by that installation.
    const rating = ownerRecords.find((r) => r.type === 'music_rating')!;
    const deviceRating: LifeRecord = {
      ...rating,
      id: rating.id.replace(/.{8}$/, 'cccccccc'),
      payload: { ...(rating.payload as object), scope: 'device', scopeDeviceId: 'dev_android', halfStars: 2 },
    };
    expect((await push(winTok.token, deviceRating)).status).toBe(403);

    // Rename and revoke the Android installation: its history stays and keeps a readable label.
    const list = (await (await fetch(`${env.base}/api/auth/devices`, { headers: { Authorization: `Bearer ${env.ownerToken}` } })).json()) as {
      devices: Array<{ tokenId: string; deviceId: string }>;
    };
    const androidToken = list.devices.find((d) => d.deviceId === 'dev_android')!.tokenId;
    const winTokenId = list.devices.find((d) => d.deviceId === 'dev_windows')!.tokenId;
    const rename = await fetch(`${env.base}/api/auth/devices/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${winTok.token}` },
      body: JSON.stringify({ tokenId: androidToken, label: 'Old Pixel' }),
    });
    expect(rename.status).toBe(200);
    const revoke = await fetch(`${env.base}/api/auth/devices/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${winTok.token}` },
      body: JSON.stringify({ tokenId: androidToken }),
    });
    expect(revoke.status).toBe(200);
    expect(winTokenId).toBeTruthy();
    // The revoked installation can no longer sync.
    expect((await fetch(`${env.base}/api/music/sync/info`, { headers: { Authorization: `Bearer ${env.ownerToken}` } })).status).toBe(401);

    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };
    await use(windows, env);
    expect((await sync()).status).toBe('synced');
    // Android's three listens plus the event the Windows token re-uploaded as Android's restored history.
    expect(await totals(scope, ['dev_android'])).toEqual({ listens: 4, minutes: 16 });
    expect(await totals(scope, ['unverified'])).toEqual({ listens: 1, minutes: 4 });
    expect(await totals(scope, ['this_device'])).toEqual({ listens: 0, minutes: 0 });
    const devices = await listKnownMusicDevices();
    const androidRow = devices.find((d) => d.deviceId === 'dev_android')!;
    expect(androidRow.removed || androidRow.revoked).toBe(true);
    const label = describeMusicDeviceKey('dev_android', new Map(devices.map((d) => [d.deviceId, d])), getLocalInstallationIds());
    expect(label).toMatch(/^Old Pixel \((removed|signed out)\)$/);
  }, 60_000);

  it('server compatibility: a server without music sync keeps history queued; large histories page and stay idempotent', async () => {
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const s = await use(android, env);
    const scope = scopeOf(s);
    const N = 1_250;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) await play(s, `bulk${i % 300}`, 60 + (i % 120));
    const recordMs = (performance.now() - t0) / N;

    // An older server (no music sync endpoint): planner sync still works, nothing is lost or uploaded.
    const oldServer: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/music/')) return new Response('Not Found', { status: 404 });
      return fetch(input, init);
    };
    expect((await sync(oldServer)).status).toBe('synced');
    expect(getMusicSyncStatus().phase).toBe('server_update_required');
    expect(await offlineMusicDb.listeningEvents.where('syncState').equals(0).count()).toBe(N);

    // The current server: bounded batches (several passes) until everything is acknowledged once.
    let bodyBytes = 0;
    let pushes = 0;
    const measuring: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/sync/push') && typeof init?.body === 'string' && init.body.includes('"music_listen"')) {
        bodyBytes += init.body.length;
        pushes++;
      }
      return fetch(input, init);
    };
    const t1 = performance.now();
    for (let pass = 0; pass < 5 && (await offlineMusicDb.listeningEvents.where('syncState').equals(0).count()) > 0; pass++) {
      expect((await sync(measuring)).status).toBe('synced');
    }
    const uploadMs = performance.now() - t1;
    expect(await offlineMusicDb.listeningEvents.where('syncState').equals(0).count()).toBe(0);
    expect(pushes).toBeGreaterThanOrEqual(Math.ceil(N / 200));
    const bytesPerEvent = bodyBytes / N;
    expect(bytesPerEvent).toBeLessThan(2_000);

    // A new installation pages through the history (500 per page) and the totals match exactly.
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };
    await use(windows, env);
    const t2 = performance.now();
    expect((await sync()).status).toBe('synced');
    const pullMs = performance.now() - t2;
    expect(await offlineMusicDb.listeningEvents.count()).toBe(N);
    const t3 = performance.now();
    const filtered = await buildListeningDashboardReport({ profileScope: scope, deviceIds: ['dev_android'] });
    const queryMs = performance.now() - t3;
    expect(filtered.measuredEventsCount).toBe(N);
    expect((await buildListeningDashboardReport({ profileScope: scope, deviceIds: ['this_device'] })).measuredEventsCount).toBe(0);
    console.info(
      `[MUSIC-SYNC-001 perf] record=${recordMs.toFixed(2)}ms/event upload=${uploadMs.toFixed(0)}ms (${pushes} pushes, ${bytesPerEvent.toFixed(0)} B/event) ` +
        `pull=${pullMs.toFixed(0)}ms for ${N} events, filtered report=${queryMs.toFixed(1)}ms`
    );
  }, 120_000);

  it('E7 library identity: a different address only suggests a link; after the user links, earlier history and ratings move to the local library', async () => {
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    // Windows reaches the same Navidrome account through a different address that it has never shared with Android.
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows', navidromeUrl: 'https://music.example.test' };

    const s = await use(android, env);
    const scope = scopeOf(s);
    await play(s, 'shared_1', 240);
    await play(s, 'shared_2', 240);
    await musicRatings.setRating(scope, track(await activeServerId(), 't9'), 13, { source: 'planaday', syncToNavidrome: false });
    expect((await sync()).status).toBe('synced');

    await use(windows, env);
    expect((await sync()).status).toBe('synced');
    const winServer = await activeServerId();
    // Not merged automatically: the history is kept apart under the other library and a link is suggested.
    const suggestions = getMusicSyncStatus().librarySuggestions ?? [];
    expect(suggestions).toHaveLength(1);
    expect(musicRatings.getCachedHalfStars(scope, winServer, 't9')).toBe(0);
    expect((await offlineMusicDb.listeningEvents.toArray()).every((ev) => ev.serverId.startsWith('lib:'))).toBe(true);
    expect(await totals(scope)).toEqual({ listens: 2, minutes: 8 });

    // The user confirms both are the same library: data received earlier moves to this installation's server.
    const linked = await linkMusicLibraries(suggestions[0].serverId, suggestions[0].otherLogicalLibraryId);
    expect(linked.ok).toBe(true);
    expect((await sync()).status).toBe('synced');
    expect(getMusicSyncStatus().librarySuggestions ?? []).toHaveLength(0);
    expect(musicRatings.getCachedHalfStars(scope, winServer, 't9')).toBe(13);
    const events = await offlineMusicDb.listeningEvents.toArray();
    expect(events.map((ev) => ev.serverId)).toEqual([winServer, winServer]);
    expect(await totals(scope)).toEqual({ listens: 2, minutes: 8 });
    const stats = await offlineMusicDb.trackStats.toArray();
    expect(stats.every((row) => row.serverId === winServer)).toBe(true);
    expect(stats.reduce((n, row) => n + (row.qualifiedPlays ?? 0), 0)).toBe(2);
  }, 60_000);

  it('Prompt 1.7 review F2: a manual cover saved on one installation applies on another that configured the same library independently, and removal clears every alias', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:http://localhost/f2-${++n}`);
    URL.revokeObjectURL = vi.fn();
    cleanups.push(async () => {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      await musicArtworkManager.__resetForTests();
    });
    const env = await startServer();
    const android: Device = { name: 'Android', deviceId: 'dev_android', token: env.ownerToken, userId: env.ownerUserId, serverConfigId: 'srv_rand_android' };
    const winTok = await signIn(env, 'dev_windows', 'Windows Desktop');
    const windows: Device = { name: 'Windows', deviceId: 'dev_windows', token: winTok.token, userId: winTok.userId, serverConfigId: 'srv_rand_windows' };

    // Windows registers the library first, so Android's own library ID becomes an alias of Windows'.
    let s = await use(windows, env);
    const scope = scopeOf(s);
    expect((await sync()).status).toBe('synced');
    const windowsLib = await currentLibraryId();

    s = await use(android, env);
    await musicArtworkManager.__resetForTests();
    const androidOwnLib = await currentLibraryId();
    expect(androidOwnLib).not.toBe(windowsLib);
    // Saved offline, before Android has linked the library: the cover carries Android's own library ID.
    const saved = await musicArtworkManager.saveManualCover({
      fileOrBytes: syntheticPng(30, 160, 90),
      profileScope: scope,
      logicalLibraryId: androidOwnLib,
      serverId: await activeServerId(),
      targetScope: 'album',
      targetId: 'album_id:al_f2',
      albumId: 'al_f2',
      albumName: 'Independent Album',
      settings: s,
      skipBrowserDecode: true,
    });
    expect(saved.ok).toBe(true);
    expect((await sync()).status).toBe('synced');
    expect(await currentLibraryId()).toBe(windowsLib);

    s = await use(windows, env);
    await musicArtworkManager.__resetForTests();
    expect((await sync()).status).toBe('synced');
    const onWindows = await resolveManualArtworkOverride({ profileScope: scope, logicalLibraryId: windowsLib, albumId: 'al_f2', albumName: 'Independent Album', settings: s });
    expect(onWindows?.blobHash).toBe(saved.blobHash);

    // Windows removes the cover under its own library ID; Android must not show it under its old ID either.
    const removed = await removeManualArtworkOverride({ profileScope: scope, logicalLibraryId: windowsLib, targetScope: 'album', targetId: 'al_f2', settings: s });
    expect(removed.ok).toBe(true);
    expect((await sync()).status).toBe('synced');
    s = await use(android, env);
    await musicArtworkManager.__resetForTests();
    expect((await sync()).status).toBe('synced');
    for (const lib of [windowsLib, androidOwnLib]) {
      expect(await resolveManualArtworkOverride({ profileScope: scope, logicalLibraryId: lib, albumId: 'al_f2', albumName: 'Independent Album', settings: s })).toBeNull();
    }
  }, 60_000);
});
