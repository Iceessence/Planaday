// Prompt 1.8 (MUSIC-SYNC-001): cross-device synchronization of exact ratings, favorites and listening history.
//
// Data model and transport
// - The music database stays the source of truth on each installation. Unsynchronized events and rating changes are
//   the durable queue (syncState 0), so nothing is copied into the planner outbox and nothing is lost on restart.
// - Uploads reuse the existing /api/sync/push write path (operation IDs, revisions, sequence numbers). Operation IDs
//   are deterministic, so a retried upload is recognized by the server; listening events are immutable there.
// - Downloads use the paged, account-private /api/music/sync/pull with its own cursor, so the planner pull and older
//   clients never carry bulk music history.
// - Shared ratings converge by the newest change (changedAtMs, then installation ID); every value is kept in the
//   rating history. Device-specific ratings are written only by their own installation.
// - Listening events are inserted once by event ID; derived per-track totals are updated in the same transaction.
//
// This module is loaded on demand from sync.ts so the music code never enters the boot chunk.

import { getOrInitSettings, sha256Hex } from './db';
import {
  describeLegacyEventAttribution,
  getOfflineProfileScope,
  isAccountProfileScope,
  isLegacyPlatformDeviceId,
  offlineMusicDb,
  type DeviceTrackRatingRecord,
  type ListeningHistoryEntry,
  type ListeningSessionEvent,
  type MusicDeviceRecord,
  type TrackListeningStatsRecord,
  type TrackRatingHistoryItem,
  type TrackRatingRecord,
} from './offlineMusic';
import { accumulateTrackStats, getLocalDateIso, makeStatsKey, musicAnalytics, DEFAULT_STATS_THRESHOLDS } from './musicAnalytics';
import { hasPlanadayRating, makeDeviceRatingKey, makeRatingKey, musicRatings } from './musicRatings';
import { confirmMusicInstallationId, getCachedMusicInstallationId, getLocalInstallationIds, musicAccountKey, resolveMusicInstallationId } from './musicDeviceIdentity';
import {
  findServerForLibrary,
  getLibraryAliasesSync,
  type LibraryLinkSuggestion,
  reconcileMusicLibraryRegistry,
  resolvePrivateWorkspaceId,
} from './musicLibraryRegistry';
import { resolveLogicalLibraryId } from './musicLibraryIdentity';
import { toggleTrackStar } from './navidrome';
import type { AppSettings, LifeRecord, NavidromeServerConfig } from './types';

import { readArtistCredits } from './musicArtistCredits';

export const MUSIC_PUSH_BATCH = 200;
const MAX_PUSH_BATCHES_PER_PASS = 25;
export const MUSIC_PULL_PAGE = 500;
const MAX_PULL_PAGES_PER_PASS = 40;
const MAX_FAVORITE_REPLAYS_PER_PASS = 25;
const MAX_RATING_HISTORY = 100;

export type MusicSyncPhase =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'server_update_required'
  | 'signed_out'
  | 'error';

export interface MusicMigrationSummary {
  completedAt?: string;
  historyBackfilled: number;
  legacyPlatformEvents: number;
  installationEvents: number;
  importedEvents: number;
  unassignedSignedOutEvents: number;
  ratingsQueued: number;
  providerOnlyRatings: number;
  providerPlayCountTracks: number;
  normalizedToConfirmedInstallation: number;
}

export interface MusicSyncStatus {
  phase: MusicSyncPhase;
  pendingEvents: number;
  pendingRatings: number;
  pendingDeviceRatings: number;
  pendingProviderFavorites: number;
  uploadedEvents: number;
  duplicateEventsAcknowledged: number;
  uploadedRatings: number;
  receivedEvents: number;
  receivedRatings: number;
  conflictsResolved: number;
  lastSyncAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
  serverSupportsMusicSync?: boolean;
  migration?: MusicMigrationSummary;
  /** Libraries on other installations that may be the same Navidrome library but need the user's approval to link. */
  librarySuggestions?: LibraryLinkSuggestion[];
}

export interface MusicSyncPassResult {
  status: MusicSyncStatus;
  uploaded: number;
  received: number;
}

type SyncSettings = Pick<
  AppSettings,
  'signedInServerId' | 'signedInUserId' | 'syncAuthToken' | 'deviceId' | 'musicConfig' | 'activeWorkspaceId' | 'activeProfileId'
>;

const EMPTY_STATUS: MusicSyncStatus = {
  phase: 'idle',
  pendingEvents: 0,
  pendingRatings: 0,
  pendingDeviceRatings: 0,
  pendingProviderFavorites: 0,
  uploadedEvents: 0,
  duplicateEventsAcknowledged: 0,
  uploadedRatings: 0,
  receivedEvents: 0,
  receivedRatings: 0,
  conflictsResolved: 0,
};

let currentStatus: MusicSyncStatus = { ...EMPTY_STATUS };
const statusListeners = new Set<(s: MusicSyncStatus) => void>();

export function getMusicSyncStatus(): MusicSyncStatus {
  return currentStatus;
}

export function subscribeMusicSyncStatus(listener: (s: MusicSyncStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function publishStatus(next: MusicSyncStatus): void {
  currentStatus = next;
  for (const l of statusListeners) {
    try {
      l(next);
    } catch {
      // ignore listener errors
    }
  }
}

function sanitizeScopePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Profile-scope prefix of this signed-in account (all its family profiles). */
export function accountScopePrefix(settings: Pick<AppSettings, 'signedInServerId' | 'signedInUserId'>): string | null {
  if (!settings.signedInServerId || !settings.signedInUserId) return null;
  return `u_${sanitizeScopePart(settings.signedInServerId)}_${sanitizeScopePart(settings.signedInUserId)}_`;
}

function sha256Text(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  return sha256Hex(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
}

async function recordIdFor(prefix: 'mlis_' | 'mrat_', userId: string, natural: string): Promise<string> {
  return `${prefix}${userId}_${(await sha256Text(natural)).slice(0, 32)}`;
}

function statusRowId(account: string, kind: 'status' | 'cursor' | 'migration'): string {
  return `${kind}:${account}`;
}

async function readMeta<T>(id: string): Promise<T | null> {
  const row = await offlineMusicDb.musicSyncMeta.get(id).catch(() => undefined);
  return row ? (row.value as T) : null;
}

async function writeMeta(id: string, value: unknown): Promise<void> {
  await offlineMusicDb.musicSyncMeta.put({ id, value, updatedAt: new Date().toISOString() });
}

function authHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra, Authorization: `Bearer ${token.trim()}` };
}

function libraryForServerId(serverId: string, servers: NavidromeServerConfig[]): string {
  if (serverId.startsWith('lib:')) return serverId.slice(4);
  const server = servers.find((s) => s.id === serverId);
  return server ? resolveLogicalLibraryId(server) : resolveLogicalLibraryId(null, serverId);
}

function localServerIdForLibrary(logicalLibraryId: string, servers: NavidromeServerConfig[]): string {
  return findServerForLibrary(logicalLibraryId, servers)?.id ?? `lib:${logicalLibraryId}`;
}

// ------------------------------------------------------------------------------------------------ outgoing records

const LISTEN_PAYLOAD_FIELDS = [
  'trackId', 'title', 'artist', 'albumArtist', 'album', 'albumId', 'artistId', 'genre', 'year', 'durationSec', 'listenedSec',
  'uniqueCoveredSec', 'uniqueCoveragePct', 'outcome', 'qualifiedPlay', 'completedPlay', 'skipped', 'earlySkip', 'lateSkip',
  'isRepeat', 'offline', 'playlistId', 'playlistName', 'queueSource', 'sessionGroupId', 'startedAt', 'endedAt', 'source',
  'legacyBackfill',
] as const;

export async function buildListenRecord(
  ev: ListeningSessionEvent,
  settings: SyncSettings,
  privateWorkspaceId: string,
  servers: NavidromeServerConfig[]
): Promise<LifeRecord> {
  const userId = settings.signedInUserId!;
  const payload: Record<string, unknown> = {
    schema: 1,
    eventId: ev.id,
    profileScope: ev.profileScope,
    logicalLibraryId: ev.logicalLibraryId ?? libraryForServerId(ev.serverId, servers),
  };
  for (const field of LISTEN_PAYLOAD_FIELDS) if (ev[field] !== undefined) payload[field] = ev[field];
  if (ev.artistCredits) payload.artistCredits = readArtistCredits(ev.artistCredits);
  if (ev.artistCreditDisplay) payload.artistCreditDisplay = ev.artistCreditDisplay.slice(0, 500);
  const attribution = ev.attribution ?? describeLegacyEventAttribution(ev).attribution;
  payload.originDeviceId = ev.originDeviceId ?? describeLegacyEventAttribution(ev).originDeviceId;
  payload.attribution = attribution;
  payload.originPlatform = ev.originPlatform ?? 'unknown';
  return {
    id: await recordIdFor('mlis_', userId, `${ev.profileScope}|${ev.id}`),
    workspaceId: privateWorkspaceId,
    type: 'music_listen',
    title: `${ev.title || ev.trackId}`.slice(0, 200),
    status: 'active',
    createdAt: ev.endedAt,
    updatedAt: ev.endedAt,
    deletedAt: null,
    tags: [],
    links: [],
    payload,
    rev: 1,
    deviceId: settings.deviceId,
    ownerUserId: userId,
  };
}

function trimHistory(history: TrackRatingHistoryItem[]): TrackRatingHistoryItem[] {
  return history.slice(-MAX_RATING_HISTORY).map((h) => ({
    halfStars: h.halfStars,
    previousHalfStars: h.previousHalfStars,
    ratedAt: h.ratedAt,
    source: h.source,
    ...(h.deviceId ? { deviceId: h.deviceId } : {}),
    ...(h.deliveryId ? { deliveryId: h.deliveryId } : {}),
  }));
}

export async function buildSharedRatingRecord(
  rec: TrackRatingRecord,
  settings: SyncSettings,
  privateWorkspaceId: string,
  servers: NavidromeServerConfig[]
): Promise<LifeRecord> {
  const userId = settings.signedInUserId!;
  const logicalLibraryId = rec.logicalLibraryId ?? libraryForServerId(rec.serverId, servers);
  const rated = hasPlanadayRating(rec);
  const payload: Record<string, unknown> = {
    schema: 1,
    scope: 'shared',
    profileScope: rec.profileScope,
    logicalLibraryId,
    trackId: rec.trackId,
    // null = this installation holds no exact Planaday rating (favorite only or a provider import).
    halfStars: rated ? rec.halfStars : null,
    changedAtMs: rated ? rec.changedAtMs ?? (Date.parse(rec.updatedAt) || 0) : 0,
    changedByDeviceId: rated ? rec.changedByDeviceId ?? 'unverified' : 'unverified',
    history: trimHistory((rec.history ?? []).filter((h) => h.source !== 'navidrome_import')),
    title: rec.title,
    artist: rec.artist,
    album: rec.album,
    durationSec: rec.durationSec,
  };
  if (typeof rec.favorite === 'boolean') {
    payload.favorite = rec.favorite;
    payload.favoriteChangedAtMs = rec.favoriteChangedAtMs ?? 0;
    payload.favoriteChangedByDeviceId = rec.favoriteChangedByDeviceId ?? 'unverified';
  }
  return {
    id: await recordIdFor('mrat_', userId, `${rec.profileScope}|${logicalLibraryId}|${rec.trackId}|shared`),
    workspaceId: privateWorkspaceId,
    type: 'music_rating',
    title: `${rec.title || rec.trackId}`.slice(0, 200),
    status: 'active',
    createdAt: rec.updatedAt,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    tags: [],
    links: [],
    payload,
    rev: (rec.syncRev ?? 0) + 1,
    deviceId: settings.deviceId,
    ownerUserId: userId,
  };
}

export async function buildDeviceRatingRecord(
  rec: DeviceTrackRatingRecord,
  settings: SyncSettings,
  privateWorkspaceId: string,
  servers: NavidromeServerConfig[]
): Promise<LifeRecord> {
  const userId = settings.signedInUserId!;
  const logicalLibraryId = rec.logicalLibraryId ?? libraryForServerId(rec.serverId, servers);
  return {
    id: await recordIdFor('mrat_', userId, `${rec.profileScope}|${logicalLibraryId}|${rec.trackId}|device:${rec.deviceId}`),
    workspaceId: privateWorkspaceId,
    type: 'music_rating',
    title: `${rec.title || rec.trackId}`.slice(0, 200),
    status: 'active',
    createdAt: rec.updatedAt,
    updatedAt: new Date().toISOString(),
    deletedAt: null,
    tags: [],
    links: [],
    payload: {
      schema: 1,
      scope: 'device',
      scopeDeviceId: rec.deviceId,
      profileScope: rec.profileScope,
      logicalLibraryId,
      trackId: rec.trackId,
      halfStars: rec.halfStars,
      changedAtMs: rec.changedAtMs,
      changedByDeviceId: rec.deviceId,
      history: trimHistory(rec.history ?? []),
      title: rec.title,
      artist: rec.artist,
      album: rec.album,
      durationSec: rec.durationSec,
    },
    rev: (rec.syncRev ?? 0) + 1,
    deviceId: settings.deviceId,
    ownerUserId: userId,
  };
}

// ------------------------------------------------------------------------------------------------ rating merge

interface RemoteRatingPayload {
  scope: 'shared' | 'device';
  scopeDeviceId?: string;
  profileScope: string;
  logicalLibraryId: string;
  trackId: string;
  halfStars: number | null;
  changedAtMs: number;
  changedByDeviceId?: string;
  history?: TrackRatingHistoryItem[];
  favorite?: boolean;
  favoriteChangedAtMs?: number;
  favoriteChangedByDeviceId?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
}

function newerChange(aMs: number, aDevice: string | undefined, bMs: number, bDevice: string | undefined): 'a' | 'b' {
  if (aMs !== bMs) return aMs > bMs ? 'a' : 'b';
  return String(aDevice ?? '') >= String(bDevice ?? '') ? 'a' : 'b';
}

export function mergeRatingHistories(a: TrackRatingHistoryItem[] = [], b: TrackRatingHistoryItem[] = []): TrackRatingHistoryItem[] {
  const seen = new Map<string, TrackRatingHistoryItem>();
  for (const item of [...a, ...b]) {
    if (!item || typeof item.halfStars !== 'number' || typeof item.ratedAt !== 'string') continue;
    const key = `${item.ratedAt}|${item.halfStars}|${item.deviceId ?? ''}|${item.deliveryId ?? ''}`;
    if (!seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()].sort((x, y) => x.ratedAt.localeCompare(y.ratedAt)).slice(-MAX_RATING_HISTORY);
}

/**
 * Deterministic shared-rating merge. The newest rating change wins (never an average); the newest favorite change
 * wins independently; both histories are kept so a losing value stays recoverable.
 */
export function mergeSharedRating(
  local: TrackRatingRecord | undefined,
  remote: RemoteRatingPayload,
  base: Pick<TrackRatingRecord, 'key' | 'profileScope' | 'serverId' | 'trackId'>
): { merged: TrackRatingRecord; localWins: boolean } {
  const localRated = hasPlanadayRating(local);
  const remoteRated = typeof remote.halfStars === 'number';
  let halfStars = local?.halfStars ?? 0;
  let ratingUnset = local ? Boolean(local.ratingUnset) : true;
  let changedAtMs = local?.changedAtMs ?? 0;
  let changedByDeviceId = local?.changedByDeviceId;
  let localWins = false;
  if (remoteRated) {
    if (!localRated || newerChange(remote.changedAtMs, remote.changedByDeviceId, changedAtMs, changedByDeviceId) === 'a') {
      halfStars = remote.halfStars as number;
      ratingUnset = false;
      changedAtMs = remote.changedAtMs;
      changedByDeviceId = remote.changedByDeviceId;
    } else {
      localWins = true;
    }
  } else if (localRated) {
    localWins = true;
  }

  let favorite = local?.favorite;
  let favoriteChangedAtMs = local?.favoriteChangedAtMs;
  let favoriteChangedByDeviceId = local?.favoriteChangedByDeviceId;
  let favoritePendingProvider = local?.favoritePendingProvider;
  if (typeof remote.favorite === 'boolean') {
    if (typeof favorite !== 'boolean' ||
      newerChange(remote.favoriteChangedAtMs ?? 0, remote.favoriteChangedByDeviceId, favoriteChangedAtMs ?? 0, favoriteChangedByDeviceId) === 'a') {
      favorite = remote.favorite;
      favoriteChangedAtMs = remote.favoriteChangedAtMs ?? 0;
      favoriteChangedByDeviceId = remote.favoriteChangedByDeviceId;
      // Only the installation that made a favorite change replays it to Navidrome.
      favoritePendingProvider = false;
    } else if (typeof favorite === 'boolean') {
      localWins = true;
    }
  } else if (typeof favorite === 'boolean') {
    localWins = true;
  }

  const providerHistory = (local?.history ?? []).filter((h) => h.source === 'navidrome_import');
  const merged: TrackRatingRecord = {
    ...(local ?? {}),
    ...base,
    halfStars,
    ratingUnset,
    updatedAt: new Date(Math.max(changedAtMs, favoriteChangedAtMs ?? 0, Date.parse(local?.updatedAt ?? '') || 0) || Date.now()).toISOString(),
    syncedNavidromeStars: local?.syncedNavidromeStars ?? null,
    history: mergeRatingHistories(
      [...providerHistory, ...(local?.history ?? []).filter((h) => h.source !== 'navidrome_import')],
      (remote.history ?? []).map((h) => ({ ...h, source: h.source ?? 'sync' }))
    ),
    title: local?.title ?? remote.title,
    artist: local?.artist ?? remote.artist,
    album: local?.album ?? remote.album,
    durationSec: local?.durationSec ?? remote.durationSec,
    logicalLibraryId: remote.logicalLibraryId,
    changedAtMs,
    changedByDeviceId,
    favorite,
    favoriteChangedAtMs,
    favoriteChangedByDeviceId,
    favoritePendingProvider,
  };
  return { merged, localWins };
}

// ------------------------------------------------------------------------------------------------ incoming records

function eventFromRemote(rec: LifeRecord, servers: NavidromeServerConfig[]): ListeningSessionEvent | null {
  const p = (rec.payload ?? {}) as Record<string, unknown>;
  const eventId = typeof p.eventId === 'string' ? p.eventId : '';
  const profileScope = typeof p.profileScope === 'string' ? p.profileScope : '';
  const trackId = typeof p.trackId === 'string' ? p.trackId : '';
  const lib = typeof p.logicalLibraryId === 'string' ? p.logicalLibraryId : '';
  const endedAt = typeof p.endedAt === 'string' ? p.endedAt : '';
  if (!eventId || !profileScope || !trackId || !lib || !endedAt || Number.isNaN(Date.parse(endedAt))) return null;
  const end = new Date(endedAt);
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const bool = (v: unknown) => v === true;
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const outcome = str(p.outcome);
  return {
    id: eventId,
    profileScope,
    serverId: localServerIdForLibrary(lib, servers),
    trackId,
    title: str(p.title) ?? '',
    artist: str(p.artist) ?? '',
    albumArtist: str(p.albumArtist),
    album: str(p.album) ?? '',
    albumId: str(p.albumId),
    artistId: str(p.artistId),
    artistCredits: readArtistCredits(p.artistCredits),
    artistCreditDisplay: str(p.artistCreditDisplay)?.slice(0, 500),
    genre: str(p.genre),
    year: typeof p.year === 'number' ? p.year : undefined,
    durationSec: num(p.durationSec),
    listenedSec: num(p.listenedSec),
    uniqueCoveredSec: num(p.uniqueCoveredSec),
    uniqueCoveragePct: Math.min(100, num(p.uniqueCoveragePct)),
    outcome: (['completed', 'qualified', 'partial', 'early_skip', 'late_skip'].includes(outcome ?? '') ? outcome : 'partial') as ListeningSessionEvent['outcome'],
    qualifiedPlay: bool(p.qualifiedPlay),
    completedPlay: bool(p.completedPlay),
    skipped: bool(p.skipped),
    earlySkip: bool(p.earlySkip),
    lateSkip: bool(p.lateSkip),
    isRepeat: bool(p.isRepeat),
    offline: bool(p.offline),
    deviceId: str(p.originDeviceId) ?? 'unverified',
    playlistId: str(p.playlistId),
    playlistName: str(p.playlistName),
    queueSource: str(p.queueSource) as ListeningSessionEvent['queueSource'],
    sessionGroupId: str(p.sessionGroupId),
    imported: p.attribution === 'imported' ? true : undefined,
    startedAt: str(p.startedAt) ?? endedAt,
    endedAt,
    // UTC instants are stored; the calendar day and hour are derived in this device's time zone.
    dateIso: getLocalDateIso(end),
    hourOfDay: end.getHours(),
    source: (str(p.source) ?? 'planaday_web') as ListeningSessionEvent['source'],
    logicalLibraryId: lib,
    originDeviceId: str(p.originDeviceId) ?? 'unverified',
    attribution: (str(p.attribution) ?? 'unverified') as ListeningSessionEvent['attribution'],
    originPlatform: (str(p.originPlatform) ?? 'unknown') as ListeningSessionEvent['originPlatform'],
    uploadedByDeviceId: str(p.uploadedByDeviceId),
    legacyBackfill: p.legacyBackfill === true ? true : undefined,
    remote: true,
    syncState: 1,
  };
}

function historyEntryFor(ev: ListeningSessionEvent): ListeningHistoryEntry {
  return {
    id: ev.id,
    profileScope: ev.profileScope,
    serverId: ev.serverId,
    trackId: ev.trackId,
    title: ev.title,
    artist: ev.artist,
    albumArtist: ev.albumArtist,
    album: ev.album,
    genre: ev.genre,
    year: ev.year,
    durationSec: ev.durationSec,
    listenedSec: ev.listenedSec,
    playedAt: ev.endedAt,
    dateIso: ev.dateIso,
    outcome: ev.outcome,
    uniqueCoveragePct: ev.uniqueCoveragePct,
    offline: ev.offline,
    deviceId: ev.originDeviceId ?? ev.deviceId,
    playlistId: ev.playlistId,
  };
}

/**
 * Inserts events that are not present yet and adds each inserted event to the per-track totals exactly once.
 * Returns the number of newly inserted events.
 */
export async function insertEventsOnce(events: ListeningSessionEvent[]): Promise<number> {
  if (!events.length) return 0;
  return offlineMusicDb.transaction('rw', [offlineMusicDb.listeningEvents, offlineMusicDb.history, offlineMusicDb.trackStats], async () => {
    const existing = await offlineMusicDb.listeningEvents.bulkGet(events.map((e) => e.id));
    const seen = new Set<string>();
    const fresh = events.filter((e, i) => {
      if (existing[i] || seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    });
    if (!fresh.length) return 0;
    const keys = [...new Set(fresh.map((e) => makeStatsKey(e.profileScope, e.serverId, e.trackId)))];
    const prevRows = await offlineMusicDb.trackStats.bulkGet(keys);
    const stats = new Map(keys.map((k, i) => [k, prevRows[i]]));
    for (const ev of fresh) {
      const key = makeStatsKey(ev.profileScope, ev.serverId, ev.trackId);
      stats.set(key, accumulateTrackStats(key, stats.get(key), ev));
    }
    await offlineMusicDb.listeningEvents.bulkAdd(fresh);
    const historyIds = await offlineMusicDb.history.bulkGet(fresh.map((e) => e.id));
    const newHistory = fresh.filter((_, i) => !historyIds[i]).map(historyEntryFor);
    if (newHistory.length) await offlineMusicDb.history.bulkPut(newHistory);
    await offlineMusicDb.trackStats.bulkPut([...stats.values()].filter((r): r is NonNullable<typeof r> => Boolean(r)));
    return fresh.length;
  });
}

async function applyRemoteRatings(records: LifeRecord[], settings: SyncSettings, servers: NavidromeServerConfig[], prefix: string): Promise<{ applied: number; scopes: Set<string> }> {
  const scopes = new Set<string>();
  let applied = 0;
  for (const rec of records) {
    const p = rec.payload as RemoteRatingPayload | undefined;
    if (!p || !p.profileScope?.startsWith(prefix) || typeof p.trackId !== 'string' || typeof p.logicalLibraryId !== 'string') continue;
    const serverId = localServerIdForLibrary(p.logicalLibraryId, servers);
    scopes.add(p.profileScope);
    if (p.scope === 'device') {
      if (!p.scopeDeviceId || typeof p.halfStars !== 'number') continue;
      const key = makeDeviceRatingKey(p.profileScope, serverId, p.trackId, p.scopeDeviceId);
      await offlineMusicDb.transaction('rw', offlineMusicDb.deviceRatings, async () => {
        const local = await offlineMusicDb.deviceRatings.get(key);
        if (local && local.syncState === 0 && local.changedAtMs >= p.changedAtMs) return; // our newer edit uploads next
        await offlineMusicDb.deviceRatings.put({
          key,
          profileScope: p.profileScope,
          serverId,
          trackId: p.trackId,
          deviceId: p.scopeDeviceId!,
          logicalLibraryId: p.logicalLibraryId,
          halfStars: p.halfStars as number,
          changedAtMs: p.changedAtMs,
          updatedAt: new Date(p.changedAtMs || Date.now()).toISOString(),
          history: mergeRatingHistories(local?.history, p.history),
          title: p.title ?? local?.title,
          artist: p.artist ?? local?.artist,
          album: p.album ?? local?.album,
          durationSec: p.durationSec ?? local?.durationSec,
          syncState: 1,
          syncRev: rec.rev,
        });
      });
      applied++;
      continue;
    }
    const key = makeRatingKey(p.profileScope, serverId, p.trackId);
    await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
      const local = await offlineMusicDb.ratings.get(key);
      const { merged, localWins } = mergeSharedRating(local, p, { key, profileScope: p.profileScope, serverId, trackId: p.trackId });
      merged.syncRev = Math.max(rec.rev, local?.syncRev ?? 0);
      // A pending local edit that is newer stays queued and uploads on top of this revision.
      merged.syncState = localWins && local?.syncState === 0 ? 0 : 1;
      await offlineMusicDb.ratings.put(merged);
    });
    applied++;
  }
  return { applied, scopes };
}

// ------------------------------------------------------------------------------------------------ library links

/**
 * Rows received before this installation knew that a remote library is its own library are stored under the
 * placeholder server ID `lib:<logicalLibraryId>`. Once the libraries are linked they move to the local server:
 * events keep their IDs (their totals move with them), ratings merge by the newest change and keep both histories.
 */
export async function rehomeLinkedLibraryRows(servers: NavidromeServerConfig[]): Promise<number> {
  const target = (serverId: string): string | null => {
    if (!serverId.startsWith('lib:')) return null;
    return findServerForLibrary(serverId.slice(4), servers)?.id ?? null;
  };
  const [events, ratings, deviceRatings] = await Promise.all([
    offlineMusicDb.listeningEvents.where('serverId').startsWith('lib:').toArray(),
    offlineMusicDb.ratings.where('serverId').startsWith('lib:').toArray(),
    offlineMusicDb.deviceRatings.where('serverId').startsWith('lib:').toArray(),
  ]);
  const movedEvents = events.filter((ev) => target(ev.serverId));
  const movedRatings = ratings.filter((r) => target(r.serverId));
  const movedDeviceRatings = deviceRatings.filter((r) => target(r.serverId));
  if (!movedEvents.length && !movedRatings.length && !movedDeviceRatings.length) return 0;
  const scopes = new Set<string>();

  if (movedEvents.length) {
    await offlineMusicDb.transaction('rw', [offlineMusicDb.listeningEvents, offlineMusicDb.history, offlineMusicDb.trackStats], async () => {
      const stats = new Map<string, TrackListeningStatsRecord | undefined>();
      const oldKeys = new Set<string>();
      for (const ev of movedEvents) {
        const to = target(ev.serverId)!;
        oldKeys.add(makeStatsKey(ev.profileScope, ev.serverId, ev.trackId));
        const key = makeStatsKey(ev.profileScope, to, ev.trackId);
        if (!stats.has(key)) stats.set(key, await offlineMusicDb.trackStats.get(key));
        const moved = { ...ev, serverId: to };
        stats.set(key, accumulateTrackStats(key, stats.get(key), moved));
        await offlineMusicDb.listeningEvents.put(moved);
        const hist = await offlineMusicDb.history.get(ev.id);
        if (hist) await offlineMusicDb.history.put({ ...hist, serverId: to });
        scopes.add(ev.profileScope);
      }
      // Placeholder server IDs never receive local plays or provider imports, so their totals came only from these events.
      await offlineMusicDb.trackStats.bulkDelete([...oldKeys]);
      await offlineMusicDb.trackStats.bulkPut([...stats.values()].filter((r): r is NonNullable<typeof r> => Boolean(r)));
    });
  }

  for (const rec of movedRatings) {
    const to = target(rec.serverId)!;
    const key = makeRatingKey(rec.profileScope, to, rec.trackId);
    scopes.add(rec.profileScope);
    await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
      const local = await offlineMusicDb.ratings.get(key);
      if (!local) {
        await offlineMusicDb.ratings.put({ ...rec, key, serverId: to });
      } else {
        const { merged, localWins } = mergeSharedRating(
          local,
          {
            scope: 'shared',
            profileScope: rec.profileScope,
            logicalLibraryId: rec.logicalLibraryId ?? local.logicalLibraryId ?? '',
            trackId: rec.trackId,
            halfStars: hasPlanadayRating(rec) ? rec.halfStars : null,
            changedAtMs: rec.changedAtMs ?? 0,
            changedByDeviceId: rec.changedByDeviceId,
            history: rec.history,
            favorite: typeof rec.favorite === 'boolean' ? rec.favorite : undefined,
            favoriteChangedAtMs: rec.favoriteChangedAtMs,
            favoriteChangedByDeviceId: rec.favoriteChangedByDeviceId,
          },
          { key, profileScope: rec.profileScope, serverId: to, trackId: rec.trackId }
        );
        merged.syncRev = Math.max(rec.syncRev ?? 0, local.syncRev ?? 0);
        merged.syncState = localWins && local.syncState === 0 ? 0 : 1;
        await offlineMusicDb.ratings.put(merged);
      }
      await offlineMusicDb.ratings.delete(rec.key);
    });
  }

  for (const rec of movedDeviceRatings) {
    const to = target(rec.serverId)!;
    const key = makeDeviceRatingKey(rec.profileScope, to, rec.trackId, rec.deviceId);
    scopes.add(rec.profileScope);
    await offlineMusicDb.transaction('rw', offlineMusicDb.deviceRatings, async () => {
      const local = await offlineMusicDb.deviceRatings.get(key);
      if (!local || local.changedAtMs < rec.changedAtMs) {
        await offlineMusicDb.deviceRatings.put({ ...rec, key, serverId: to, history: mergeRatingHistories(local?.history, rec.history) });
      }
      await offlineMusicDb.deviceRatings.delete(rec.key);
    });
  }

  for (const scope of scopes) {
    musicAnalytics.invalidateScope(scope);
    await musicRatings.reloadScope(scope).catch(() => undefined);
  }
  return movedEvents.length + movedRatings.length + movedDeviceRatings.length;
}

// ------------------------------------------------------------------------------------------------ migration

/**
 * One-time, resumable, idempotent recovery of local history (per account). Rebuilds events for lightweight history
 * rows that never had an event, attributes platform-only IDs to labelled legacy buckets and records counts.
 * Nothing is deleted; provider play counts stay a separate baseline.
 */
export async function runMusicHistoryMigration(settings: SyncSettings): Promise<MusicMigrationSummary> {
  const account = musicAccountKey(settings) ?? 'local';
  const existing = await readMeta<MusicMigrationSummary>(statusRowId(account, 'migration'));
  if (existing?.completedAt) return existing;
  const prefix = accountScopePrefix(settings);
  const t = { ...DEFAULT_STATS_THRESHOLDS, ...(settings.musicConfig?.statsThresholds ?? {}) };
  const summary: MusicMigrationSummary = {
    historyBackfilled: 0,
    legacyPlatformEvents: 0,
    installationEvents: 0,
    importedEvents: 0,
    unassignedSignedOutEvents: 0,
    ratingsQueued: 0,
    providerOnlyRatings: 0,
    providerPlayCountTracks: 0,
    normalizedToConfirmedInstallation: 0,
  };

  const historyRows = await offlineMusicDb.history.toArray();
  const eventIds = new Set((await offlineMusicDb.listeningEvents.toCollection().primaryKeys()) as string[]);
  const backfill: ListeningSessionEvent[] = [];
  for (const h of historyRows) {
    if (eventIds.has(h.id) || !h.playedAt || Number.isNaN(Date.parse(h.playedAt))) continue;
    const duration = Math.max(0, h.durationSec || 0);
    const pct = typeof h.uniqueCoveragePct === 'number' ? Math.min(100, h.uniqueCoveragePct) : duration > 0 ? Math.min(100, (h.listenedSec / duration) * 100) : 0;
    const completed = h.outcome ? h.outcome === 'completed' : pct >= t.completedMinPct;
    const qualified = h.outcome ? h.outcome === 'completed' || h.outcome === 'qualified' || h.outcome === 'late_skip'
      : completed || h.listenedSec >= t.qualifiedPlayMinSec || pct >= t.qualifiedPlayMinPct;
    const end = new Date(h.playedAt);
    const outcome: ListeningSessionEvent['outcome'] = h.outcome ?? (completed ? 'completed' : qualified ? 'qualified' : 'partial');
    const base = {
      id: h.id,
      profileScope: h.profileScope,
      serverId: h.serverId,
      trackId: h.trackId,
      title: h.title,
      artist: h.artist,
      albumArtist: h.albumArtist,
      album: h.album,
      genre: h.genre,
      year: h.year,
      durationSec: duration,
      listenedSec: h.listenedSec,
      uniqueCoveredSec: Math.round(((pct / 100) * duration) * 10) / 10,
      uniqueCoveragePct: Math.round(pct * 10) / 10,
      outcome,
      qualifiedPlay: qualified,
      completedPlay: completed,
      skipped: outcome === 'early_skip' || outcome === 'late_skip',
      earlySkip: outcome === 'early_skip',
      lateSkip: outcome === 'late_skip',
      isRepeat: false,
      offline: Boolean(h.offline),
      deviceId: h.deviceId || 'legacy_unknown',
      playlistId: h.playlistId,
      startedAt: new Date(end.getTime() - Math.max(0, h.listenedSec) * 1000).toISOString(),
      endedAt: end.toISOString(),
      dateIso: h.dateIso || getLocalDateIso(end),
      hourOfDay: end.getHours(),
      source: 'planaday_web' as const,
      legacyBackfill: true,
    };
    backfill.push({ ...base, ...describeLegacyEventAttribution(base) });
  }
  for (let i = 0; i < backfill.length; i += 500) summary.historyBackfilled += await insertEventsOnce(backfill.slice(i, i + 500));

  // Events recorded under the settings device ID before the server confirmed this installation's ID.
  const confirmed = getCachedMusicInstallationId();
  const localIds = getLocalInstallationIds().filter((id) => id !== confirmed);
  if (confirmed && localIds.length) {
    summary.normalizedToConfirmedInstallation = await offlineMusicDb.listeningEvents
      .where('originDeviceId').anyOf(localIds)
      .filter((ev) => !ev.remote && ev.attribution === 'installation' && ev.syncState !== 1)
      .modify({ originDeviceId: confirmed });
  }

  // Rows written without attribution (older importers or journals) get labelled attribution; nothing is invented.
  await offlineMusicDb.listeningEvents
    .filter((ev) => !ev.attribution || !ev.originDeviceId || ev.syncState === undefined)
    .modify((ev) => {
      const described = describeLegacyEventAttribution(ev);
      ev.originDeviceId = ev.originDeviceId ?? described.originDeviceId;
      ev.attribution = ev.attribution ?? described.attribution;
      ev.originPlatform = ev.originPlatform ?? described.originPlatform;
      if (ev.syncState === undefined) ev.syncState = described.syncState;
    });

  await offlineMusicDb.listeningEvents.each((ev) => {
    if (!isAccountProfileScope(ev.profileScope)) {
      summary.unassignedSignedOutEvents++;
      return;
    }
    if (prefix && !ev.profileScope.startsWith(prefix)) return;
    if (ev.attribution === 'legacy_platform') summary.legacyPlatformEvents++;
    else if (ev.attribution === 'imported') summary.importedEvents++;
    else summary.installationEvents++;
  });
  await offlineMusicDb.ratings.each((r) => {
    if (prefix && !r.profileScope.startsWith(prefix)) return;
    if (r.syncState === 0) summary.ratingsQueued++;
    else if (!hasPlanadayRating(r)) summary.providerOnlyRatings++;
  });
  await offlineMusicDb.trackStats.each((s) => {
    if (prefix && !s.profileScope.startsWith(prefix)) return;
    if ((s.importedNavidromePlayCount ?? 0) > 0) summary.providerPlayCountTracks++;
  });
  summary.completedAt = new Date().toISOString();
  await writeMeta(statusRowId(account, 'migration'), summary);
  return summary;
}

/**
 * Explicit, user-approved adoption of history recorded on this installation while signed out. Moves nothing out of
 * other accounts and is never automatic.
 */
export async function adoptSignedOutHistory(settingsInput?: SyncSettings | null): Promise<number> {
  const settings = settingsInput ?? (await getOrInitSettings());
  const prefix = accountScopePrefix(settings);
  if (!prefix) return 0;
  const installation = (await resolveMusicInstallationId()) ?? undefined;
  const targetScope = getOfflineProfileScope(settings);
  if (!targetScope.startsWith(prefix)) return 0;
  const rows = await offlineMusicDb.listeningEvents.filter((ev) => !isAccountProfileScope(ev.profileScope)).toArray();
  const adopted: ListeningSessionEvent[] = rows.map((ev) => ({
    ...ev,
    id: `adopt_${ev.id}`,
    profileScope: targetScope,
    originDeviceId: ev.attribution === 'installation' || !ev.attribution ? installation ?? ev.originDeviceId : ev.originDeviceId,
    attribution: ev.attribution === 'legacy_platform' || ev.attribution === 'imported' ? ev.attribution : 'installation',
    syncState: 0,
  }));
  const count = await insertEventsOnce(adopted);
  if (count) {
    musicAnalytics.invalidateScope(targetScope);
    notifyDirty();
  }
  return count;
}

function notifyDirty(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('planaday:music-sync-dirty'));
  } catch {
    // ignore
  }
}

// ------------------------------------------------------------------------------------------------ pass

async function countPending(prefix: string, localDevice: string | null) {
  const [events, ratings, deviceRatings] = await Promise.all([
    offlineMusicDb.listeningEvents.where('syncState').equals(0).filter((e) => e.profileScope.startsWith(prefix)).count(),
    offlineMusicDb.ratings.where('syncState').equals(0).filter((r) => r.profileScope.startsWith(prefix)).count(),
    offlineMusicDb.deviceRatings.where('syncState').equals(0).filter((r) => r.profileScope.startsWith(prefix) && r.deviceId === localDevice).count(),
  ]);
  const favorites = (await offlineMusicDb.ratings.where('profileScope').startsWith(prefix).filter((r) => Boolean(r.favoritePendingProvider)).count());
  return { events, ratings, deviceRatings, favorites };
}

class MusicSyncHttpError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function pushBatch(
  base: string,
  settings: SyncSettings,
  operations: Array<{ opId: string; recordId: string; operation: 'upsert'; record: LifeRecord; baseRev: number }>,
  fetchImpl: typeof fetch
): Promise<{ accepted: Set<string>; conflicts: Array<{ recordId: string; serverRecord: LifeRecord }> }> {
  const res = await fetchImpl(`${base}/api/sync/push`, {
    method: 'POST',
    headers: authHeaders(settings.syncAuthToken!, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ deviceId: settings.deviceId, operations }),
  });
  if (!res.ok) {
    let code: string | undefined;
    try {
      code = ((await res.json()) as { code?: string }).code;
    } catch {
      // not JSON
    }
    throw new MusicSyncHttpError(`Music upload failed (HTTP ${res.status}${code ? ` ${code}` : ''})`, res.status, code);
  }
  const json = (await res.json()) as { acceptedOpIds?: string[]; conflicts?: Array<{ recordId: string; serverRecord: LifeRecord }> };
  return { accepted: new Set(json.acceptedOpIds ?? []), conflicts: json.conflicts ?? [] };
}

async function requeueAfterServerChange(prefix: string): Promise<void> {
  await offlineMusicDb.listeningEvents.where('syncState').equals(1).filter((e) => e.profileScope.startsWith(prefix)).modify((ev) => {
    ev.syncState = 0;
    // Another installation's event re-uploaded by this one keeps its origin and is verified by the server.
    if (ev.remote && ev.attribution === 'installation') ev.attribution = 'restored';
  });
  await offlineMusicDb.ratings.where('syncState').equals(1).filter((r) => r.profileScope.startsWith(prefix)).modify({ syncState: 0, syncRev: undefined });
  const local = getCachedMusicInstallationId();
  await offlineMusicDb.deviceRatings.where('syncState').equals(1).filter((r) => r.profileScope.startsWith(prefix) && r.deviceId === local).modify({ syncState: 0, syncRev: undefined });
}

/**
 * One music synchronization pass against a verified Planaday server base URL. Never throws for music-only failures;
 * the planner sync result is unaffected and the music status explains what is pending.
 */
export async function runMusicSyncPass(
  base: string,
  settingsInput: SyncSettings,
  fetchImpl: typeof fetch,
  opts: { serverChanged?: boolean } = {}
): Promise<MusicSyncPassResult> {
  const settings = { ...settingsInput };
  const account = musicAccountKey(settings);
  const prefix = accountScopePrefix(settings);
  const nowIso = () => new Date().toISOString();
  const previous = (account ? await readMeta<MusicSyncStatus>(statusRowId(account, 'status')) : null) ?? { ...EMPTY_STATUS };
  const status: MusicSyncStatus = { ...EMPTY_STATUS, ...previous, phase: 'syncing', lastAttemptAt: nowIso(), lastError: undefined };
  const finish = async (phase: MusicSyncPhase, extra: Partial<MusicSyncStatus> = {}, uploaded = 0, received = 0): Promise<MusicSyncPassResult> => {
    Object.assign(status, extra, { phase });
    if (account && prefix) {
      const pending = await countPending(prefix, getCachedMusicInstallationId()).catch(() => null);
      if (pending) {
        status.pendingEvents = pending.events;
        status.pendingRatings = pending.ratings;
        status.pendingDeviceRatings = pending.deviceRatings;
        status.pendingProviderFavorites = pending.favorites;
        if (phase === 'synced' && pending.events + pending.ratings + pending.deviceRatings > 0) status.phase = 'pending';
      }
      await writeMeta(statusRowId(account, 'status'), status).catch(() => undefined);
    }
    publishStatus({ ...status });
    return { status: { ...status }, uploaded, received };
  };

  if (!account || !prefix || !settings.syncAuthToken) return finish('signed_out');
  publishStatus({ ...status });

  // The library registry rides the planner pull, so it links libraries even before the server supports music sync.
  const registry = await reconcileMusicLibraryRegistry(settings as unknown as Parameters<typeof reconcileMusicLibraryRegistry>[0]).catch(() => null);
  if (registry) status.librarySuggestions = registry.suggestions;
  {
    const linked = await getOrInitSettings().catch(() => null);
    const linkedServers = linked?.musicConfig?.servers ?? settings.musicConfig?.servers ?? [];
    for (const s of linkedServers) getLibraryAliasesSync(resolveLogicalLibraryId(s));
    await rehomeLinkedLibraryRows(linkedServers).catch(() => 0);
  }

  let info: { serverId?: string; syncEpoch?: number; privateWorkspaceId?: string | null; deviceId?: string | null; maxPullLimit?: number };
  try {
    const res = await fetchImpl(`${base}/api/music/sync/info`, { headers: authHeaders(settings.syncAuthToken) });
    if (res.status === 404) return finish('server_update_required', { serverSupportsMusicSync: false });
    if (!res.ok) return finish('error', { lastError: `Music sync is unavailable (HTTP ${res.status}).` });
    const ct = res.headers?.get?.('content-type') ?? 'application/json';
    if (ct && !ct.includes('json')) return finish('server_update_required', { serverSupportsMusicSync: false });
    info = (await res.json()) as typeof info;
  } catch (err) {
    return finish('offline', { lastError: err instanceof Error ? err.message : 'Server unreachable' });
  }
  status.serverSupportsMusicSync = true;
  await confirmMusicInstallationId(account, info.deviceId ?? null);
  await resolveMusicInstallationId();
  const localDevice = getCachedMusicInstallationId();
  const privateWorkspaceId = info.privateWorkspaceId || resolvePrivateWorkspaceId(settings);

  let uploaded = 0;
  let received = 0;
  try {
    const freshSettings = await getOrInitSettings();
    const servers = freshSettings.musicConfig?.servers ?? settings.musicConfig?.servers ?? [];
    for (const s of servers) getLibraryAliasesSync(resolveLogicalLibraryId(s));

    const cursorId = statusRowId(account, 'cursor');
    const cursor = (await readMeta<{ serverId?: string; syncEpoch?: number; since: number }>(cursorId)) ?? { since: 0 };
    const serverChanged = Boolean(opts.serverChanged) ||
      Boolean(cursor.serverId && info.serverId && cursor.serverId !== info.serverId) ||
      Boolean(cursor.syncEpoch && info.syncEpoch && cursor.syncEpoch !== info.syncEpoch);
    if (serverChanged) {
      await requeueAfterServerChange(prefix);
      cursor.since = 0;
    }
    cursor.serverId = info.serverId;
    cursor.syncEpoch = info.syncEpoch;

    status.migration = await runMusicHistoryMigration(settings);

    // ---- upload
    for (let batch = 0; batch < MAX_PUSH_BATCHES_PER_PASS; batch++) {
      const events = await offlineMusicDb.listeningEvents.where('syncState').equals(0)
        .filter((e) => e.profileScope.startsWith(prefix)).limit(MUSIC_PUSH_BATCH).toArray();
      const room = MUSIC_PUSH_BATCH - events.length;
      const ratings = room > 0
        ? await offlineMusicDb.ratings.where('syncState').equals(0).filter((r) => r.profileScope.startsWith(prefix)).limit(room).toArray()
        : [];
      const room2 = room - ratings.length;
      const deviceRows = room2 > 0
        ? await offlineMusicDb.deviceRatings.where('syncState').equals(0).filter((r) => r.profileScope.startsWith(prefix)).limit(room2).toArray()
        : [];
      // Another installation's device rating is never uploaded from here.
      const foreignDevice = deviceRows.filter((r) => r.deviceId !== localDevice);
      if (foreignDevice.length) await offlineMusicDb.deviceRatings.bulkPut(foreignDevice.map((r) => ({ ...r, syncState: 2 as const })));
      const ownDevice = deviceRows.filter((r) => r.deviceId === localDevice);
      if (!events.length && !ratings.length && !ownDevice.length) break;

      const ops: Array<{ opId: string; recordId: string; operation: 'upsert'; record: LifeRecord; baseRev: number; kind: 'event' | 'rating' | 'device'; ref: unknown }> = [];
      for (const ev of events) {
        const record = await buildListenRecord(ev, settings, privateWorkspaceId, servers);
        // Same event, same operation ID: a retried upload is recognized and never written twice.
        ops.push({ opId: `mlop_${record.id}`, recordId: record.id, operation: 'upsert', record, baseRev: 0, kind: 'event', ref: ev });
      }
      for (const r of ratings) {
        const record = await buildSharedRatingRecord(r, settings, privateWorkspaceId, servers);
        // The server acknowledges a repeated operation ID without writing, so every new change or base revision
        // (for example after a conflict merge) gets its own operation ID.
        ops.push({ opId: `mrop_${record.id}_${r.changedAtMs ?? 0}_${r.favoriteChangedAtMs ?? 0}_${r.syncRev ?? 0}`, recordId: record.id, operation: 'upsert', record, baseRev: r.syncRev ?? 0, kind: 'rating', ref: r });
      }
      for (const r of ownDevice) {
        const record = await buildDeviceRatingRecord(r, settings, privateWorkspaceId, servers);
        ops.push({ opId: `mdop_${record.id}_${r.changedAtMs}_${r.syncRev ?? 0}`, recordId: record.id, operation: 'upsert', record, baseRev: r.syncRev ?? 0, kind: 'device', ref: r });
      }

      const { accepted, conflicts } = await pushBatch(base, settings, ops.map(({ kind: _k, ref: _r, ...op }) => op), fetchImpl);
      const conflictIds = new Set(conflicts.map((c) => c.recordId));
      const acceptedEvents = ops.filter((o) => o.kind === 'event' && accepted.has(o.opId)).map((o) => (o.ref as ListeningSessionEvent).id);
      if (acceptedEvents.length) {
        await offlineMusicDb.listeningEvents.where('id').anyOf(acceptedEvents).modify({ syncState: 1 });
        status.uploadedEvents += acceptedEvents.length;
        uploaded += acceptedEvents.length;
      }
      for (const o of ops) {
        if (o.kind === 'event' || !accepted.has(o.opId) || conflictIds.has(o.recordId)) continue;
        if (o.kind === 'rating') {
          const r = o.ref as TrackRatingRecord;
          await offlineMusicDb.ratings.where(':id').equals(r.key)
            .filter((row) => row.changedAtMs === r.changedAtMs && row.favoriteChangedAtMs === r.favoriteChangedAtMs)
            .modify({ syncState: 1, syncRev: o.record.rev });
        } else {
          const r = o.ref as DeviceTrackRatingRecord;
          await offlineMusicDb.deviceRatings.where(':id').equals(r.key)
            .filter((row) => row.changedAtMs === r.changedAtMs)
            .modify({ syncState: 1, syncRev: o.record.rev });
        }
        status.uploadedRatings++;
        uploaded++;
      }
      // A rating changed elsewhere since this installation last saw it: merge deterministically and keep both values.
      for (const c of conflicts) {
        const op = ops.find((o) => o.recordId === c.recordId);
        if (!op || op.kind === 'event') continue;
        status.conflictsResolved++;
        if (op.kind === 'rating') {
          const r = op.ref as TrackRatingRecord;
          const p = c.serverRecord.payload as RemoteRatingPayload;
          await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
            const local = await offlineMusicDb.ratings.get(r.key);
            const { merged, localWins } = mergeSharedRating(local, p, { key: r.key, profileScope: r.profileScope, serverId: r.serverId, trackId: r.trackId });
            merged.syncRev = c.serverRecord.rev;
            merged.syncState = localWins ? 0 : 1;
            await offlineMusicDb.ratings.put(merged);
          });
        } else {
          const r = op.ref as DeviceTrackRatingRecord;
          await offlineMusicDb.deviceRatings.where(':id').equals(r.key).modify({ syncRev: c.serverRecord.rev });
        }
      }
      if (events.length + ratings.length + ownDevice.length < MUSIC_PUSH_BATCH && !conflicts.length) break;
    }

    // ---- download (paged, own cursor)
    const touchedScopes = new Set<string>();
    const limit = Math.min(MUSIC_PULL_PAGE, info.maxPullLimit ?? MUSIC_PULL_PAGE);
    for (let page = 0; page < MAX_PULL_PAGES_PER_PASS; page++) {
      const res = await fetchImpl(`${base}/api/music/sync/pull?since=${cursor.since}&limit=${limit}`, { headers: authHeaders(settings.syncAuthToken) });
      if (!res.ok) throw new MusicSyncHttpError(`Music download failed (HTTP ${res.status})`, res.status);
      const json = (await res.json()) as { records?: LifeRecord[]; nextSince?: number; hasMore?: boolean };
      const records = (json.records ?? []).filter((r) => (r.payload as { profileScope?: string } | undefined)?.profileScope?.startsWith(prefix));
      const listens = records.filter((r) => r.type === 'music_listen' && !r.deletedAt);
      const events = listens.map((r) => eventFromRemote(r, servers)).filter((e): e is ListeningSessionEvent => Boolean(e));
      const inserted = await insertEventsOnce(events);
      for (const ev of events) touchedScopes.add(ev.profileScope);
      status.receivedEvents += inserted;
      received += inserted;
      const ratingResult = await applyRemoteRatings(records.filter((r) => r.type === 'music_rating' && !r.deletedAt), settings, servers, prefix);
      for (const sc of ratingResult.scopes) touchedScopes.add(sc);
      status.receivedRatings += ratingResult.applied;
      received += ratingResult.applied;
      if (typeof json.nextSince === 'number' && json.nextSince >= cursor.since) cursor.since = json.nextSince;
      await writeMeta(cursorId, cursor);
      if (!json.hasMore) break;
    }
    for (const sc of touchedScopes) {
      musicAnalytics.invalidateScope(sc);
      await musicRatings.reloadScope(sc).catch(() => undefined);
    }

    // ---- readable device labels (current, renamed, revoked and removed installations)
    try {
      const res = await fetchImpl(`${base}/api/music/devices`, { headers: authHeaders(settings.syncAuthToken) });
      if (res.ok) {
        const json = (await res.json()) as { devices?: Array<{ deviceId: string; label: string; createdAt?: string; lastUsedAt?: string | null; revoked?: boolean; removed?: boolean }> };
        const now = nowIso();
        const rows: MusicDeviceRecord[] = (json.devices ?? []).filter((d) => d && typeof d.deviceId === 'string').map((d) => ({
          deviceId: d.deviceId,
          label: String(d.label || 'Device').slice(0, 120),
          revoked: Boolean(d.revoked),
          removed: Boolean(d.removed),
          createdAt: d.createdAt,
          lastUsedAt: d.lastUsedAt ?? null,
          updatedAt: now,
        }));
        if (rows.length) await offlineMusicDb.musicDevices.bulkPut(rows);
      }
    } catch {
      // Labels are cosmetic; history keeps its installation IDs.
    }

    // ---- replay favorite changes made here to Navidrome (provider favorites stay authoritative)
    const pendingFavorites = (await offlineMusicDb.ratings.where('profileScope').startsWith(prefix)
      .filter((r) => Boolean(r.favoritePendingProvider) && typeof r.favorite === 'boolean' &&
        (!r.favoriteChangedByDeviceId || r.favoriteChangedByDeviceId === localDevice || isLegacyPlatformDeviceId(r.favoriteChangedByDeviceId)))
      .limit(MAX_FAVORITE_REPLAYS_PER_PASS).toArray());
    for (const fav of pendingFavorites) {
      const server = servers.find((s) => s.id === fav.serverId);
      if (!server) continue;
      const ok = await toggleTrackStar(server, fav.trackId, Boolean(fav.favorite), { settings: freshSettings, fetchImpl }).catch(() => false);
      if (ok) await musicRatings.markFavoriteDelivered(fav.profileScope, fav.key, fav.favoriteChangedAtMs ?? 0);
    }

    return await finish('synced', { lastSyncAt: nowIso() }, uploaded, received);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const phase: MusicSyncPhase = err instanceof TypeError ? 'offline' : 'error';
    return finish(phase, { lastError: message }, uploaded, received);
  }
}

/** Device labels known on this installation (for statistics selectors). */
export async function listKnownMusicDevices(): Promise<MusicDeviceRecord[]> {
  return offlineMusicDb.musicDevices.toArray();
}

export async function loadStoredMusicSyncStatus(settingsInput?: Pick<AppSettings, 'signedInServerId' | 'signedInUserId'> | null): Promise<MusicSyncStatus> {
  const settings = settingsInput ?? (await getOrInitSettings());
  const account = musicAccountKey(settings);
  if (!account) return { ...EMPTY_STATUS, phase: 'signed_out' };
  const stored = await readMeta<MusicSyncStatus>(statusRowId(account, 'status'));
  const prefix = accountScopePrefix(settings)!;
  const pending = await countPending(prefix, getCachedMusicInstallationId()).catch(() => null);
  const merged: MusicSyncStatus = { ...EMPTY_STATUS, ...(stored ?? {}) };
  if (pending) {
    merged.pendingEvents = pending.events;
    merged.pendingRatings = pending.ratings;
    merged.pendingDeviceRatings = pending.deviceRatings;
    merged.pendingProviderFavorites = pending.favorites;
  }
  return merged;
}

export function __resetMusicSyncForTests(): void {
  currentStatus = { ...EMPTY_STATUS };
  statusListeners.clear();
}

export type { RemoteRatingPayload };
export { libraryForServerId, localServerIdForLibrary };
