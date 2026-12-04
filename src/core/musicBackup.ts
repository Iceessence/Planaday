// Prompt 1.8 (MUSIC-SYNC-001): listening history, exact ratings, rating history, device attribution, migration state
// and pending music operations in Planaday backups.
//
// The music database is separate from the planner database, so this section travels as `musicData` beside the
// planner payload. Older releases ignore the field. Restore is a merge: listening events are inserted once by their
// immutable ID (totals are accumulated only for newly inserted events), shared ratings use the same newest-change rule
// as synchronization, and nothing on this device is deleted. Rows from another account are never restored.
// Loaded on demand by backup.ts and restore.ts so the music code stays out of the core bundle.

import {
  describeLegacyEventAttribution,
  isAccountProfileScope,
  offlineMusicDb,
  type CustomSmartPlaylistRecord,
  type DeviceTrackRatingRecord,
  type ExcludedDuplicateRecord,
  type ListeningSessionEvent,
  type MusicEntityAnnotationRecord,
  type MusicSyncMetaRecord,
  type SavedPlaybackQueueRecord,
  type TrackRatingHistoryItem,
  type TrackRatingRecord,
} from './offlineMusic';
import { accountScopePrefix, insertEventsOnce, mergeRatingHistories, mergeSharedRating, type RemoteRatingPayload } from './musicSync';
import { findServerForLibrary, getLibraryAliases } from './musicLibraryRegistry';
import { musicAnalytics, notifyMusicSyncDirty } from './musicAnalytics';
import { readArtistCredits } from './musicArtistCredits';
import { hasPlanadayRating, makeDeviceRatingKey, makeRatingKey, musicRatings } from './musicRatings';
import type { AppSettings, NavidromeServerConfig } from './types';

export const MUSIC_BACKUP_SCHEMA = 1;
export const MUSIC_BACKUP_LIMITS = { maxEvents: 2_000_000, maxRatings: 500_000, maxDeviceRatings: 500_000, maxMeta: 500, maxIssues: 50 };
const INSERT_CHUNK = 2_000;

export interface MusicBackupSection {
  schema: typeof MUSIC_BACKUP_SCHEMA;
  listeningEvents: ListeningSessionEvent[];
  ratings: TrackRatingRecord[];
  deviceRatings: DeviceTrackRatingRecord[];
  /** Migration summaries only. Sync cursors and the installation identity stay with the installation. */
  meta: MusicSyncMetaRecord[];
  /** Prompt 1.12: additive local music organization metadata (smart playlists, saved queues, annotations, duplicate exclusions). */
  smartPlaylists?: CustomSmartPlaylistRecord[];
  savedQueues?: SavedPlaybackQueueRecord[];
  trackAnnotations?: MusicEntityAnnotationRecord[];
  excludedDuplicates?: ExcludedDuplicateRecord[];
}

export interface MusicBackupPreview {
  events: number;
  newEvents: number;
  ratings: number;
  deviceRatings: number;
  smartPlaylists?: number;
  savedQueues?: number;
  trackAnnotations?: number;
  excludedDuplicates?: number;
  pendingOperations: number;
  otherAccountRows: number;
  invalid: number;
}

export interface MusicRestoreResult {
  eventsAdded: number;
  eventsAlreadyPresent: number;
  ratingsAdded: number;
  ratingsUpdated: number;
  ratingsKeptOnDevice: number;
  deviceRatingsAdded: number;
  deviceRatingsUpdated: number;
  smartPlaylistsRestored?: number;
  savedQueuesRestored?: number;
  trackAnnotationsRestored?: number;
  excludedDuplicatesRestored?: number;
  migrationStateRestored: number;
  skippedOtherAccount: number;
  queuedForSync: number;
  /** Restored events and ratings that did not read back afterwards (0 when verified). */
  missingAfterRestore: number;
}

// ---------------------------------------------------------------- export

export async function exportMusicBackupSection(): Promise<MusicBackupSection> {
  const [listeningEvents, ratings, deviceRatings, meta, smartPlaylists, savedQueues, trackAnnotations, excludedDuplicates] =
    await offlineMusicDb.transaction(
      'r',
      [
        offlineMusicDb.listeningEvents,
        offlineMusicDb.ratings,
        offlineMusicDb.deviceRatings,
        offlineMusicDb.musicSyncMeta,
        offlineMusicDb.smartPlaylists,
        offlineMusicDb.savedQueues,
        offlineMusicDb.trackAnnotations,
        offlineMusicDb.excludedDuplicates,
      ],
      () =>
        Promise.all([
          offlineMusicDb.listeningEvents.toArray(),
          offlineMusicDb.ratings.toArray(),
          offlineMusicDb.deviceRatings.toArray(),
          offlineMusicDb.musicSyncMeta.toArray(),
          offlineMusicDb.smartPlaylists.toArray(),
          offlineMusicDb.savedQueues.toArray(),
          offlineMusicDb.trackAnnotations.toArray(),
          offlineMusicDb.excludedDuplicates.toArray(),
        ])
    );
  return {
    schema: MUSIC_BACKUP_SCHEMA,
    listeningEvents,
    ratings,
    deviceRatings,
    meta: meta.filter((row) => typeof row.id === 'string' && row.id.startsWith('migration:')),
    smartPlaylists,
    savedQueues,
    trackAnnotations,
    excludedDuplicates,
  };
}

// ---------------------------------------------------------------- validation (untrusted input)

const OUTCOMES = new Set(['completed', 'qualified', 'partial', 'early_skip', 'late_skip']);
const SOURCES = new Set(['planaday_web', 'planaday_android_media3', 'planaday_android_bg_checkpoint', 'historical_import']);
const QUEUE_SOURCES = new Set(['manual_playlist', 'smart_playlist', 'album', 'artist', 'radio', 'shuffle', 'rating_queue', 'daily_mix', 'direct']);
const ATTRIBUTIONS = new Set(['installation', 'legacy_platform', 'imported', 'restored', 'unverified']);
const PLATFORMS = new Set(['android', 'windows', 'web', 'unknown']);
const HISTORY_SOURCES = new Set(['planaday', 'navidrome_import', 'media_notification', 'bulk', 'restore', 'rating_queue', 'sync']);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown, max = 300): string | undefined {
  return typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;
}
function text(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}
function num(v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
}
function halfStars(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20 ? v : undefined;
}
function isoTime(v: unknown): string | undefined {
  return typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : undefined;
}
function optional<T>(target: Record<string, unknown>, key: string, value: T | undefined): void {
  if (value !== undefined) target[key] = value;
}

function cleanEvent(raw: unknown): ListeningSessionEvent | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id, 200);
  const profileScope = str(raw.profileScope, 200);
  const serverId = str(raw.serverId, 200);
  const trackId = str(raw.trackId, 300);
  const startedAt = isoTime(raw.startedAt);
  const endedAt = isoTime(raw.endedAt) ?? startedAt;
  const dateIso = typeof raw.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateIso) ? raw.dateIso : undefined;
  const durationSec = num(raw.durationSec, 0, 86_400 * 7);
  const listenedSec = num(raw.listenedSec, 0, 86_400 * 7);
  const outcome = typeof raw.outcome === 'string' && OUTCOMES.has(raw.outcome) ? (raw.outcome as ListeningSessionEvent['outcome']) : undefined;
  if (!id || !profileScope || !serverId || !trackId || !startedAt || !endedAt || !dateIso || durationSec === undefined || listenedSec === undefined || !outcome) {
    return null;
  }
  const ev: Record<string, unknown> = {
    id,
    profileScope,
    serverId,
    trackId,
    title: text(raw.title),
    artist: text(raw.artist),
    album: text(raw.album),
    durationSec,
    listenedSec,
    uniqueCoveredSec: num(raw.uniqueCoveredSec, 0, 86_400 * 7) ?? Math.min(listenedSec, durationSec || listenedSec),
    uniqueCoveragePct: Math.min(100, num(raw.uniqueCoveragePct, 0) ?? 0),
    outcome,
    qualifiedPlay: raw.qualifiedPlay === true,
    completedPlay: raw.completedPlay === true,
    skipped: raw.skipped === true,
    earlySkip: raw.earlySkip === true,
    lateSkip: raw.lateSkip === true,
    isRepeat: raw.isRepeat === true,
    offline: raw.offline === true,
    deviceId: str(raw.deviceId, 200) ?? 'unknown',
    startedAt,
    endedAt,
    dateIso,
    hourOfDay: Math.max(0, Math.min(23, Math.floor(num(raw.hourOfDay, 0, 23) ?? 0))),
    source: typeof raw.source === 'string' && SOURCES.has(raw.source) ? raw.source : 'historical_import',
  };
  optional(ev, 'albumArtist', str(raw.albumArtist, 500));
  optional(ev, 'albumId', str(raw.albumId, 300));
  optional(ev, 'artistId', str(raw.artistId, 300));
  optional(ev, 'artistCredits', readArtistCredits(raw.artistCredits));
  optional(ev, 'artistCreditDisplay', str(raw.artistCreditDisplay, 500));
  optional(ev, 'genre', str(raw.genre, 200));
  optional(ev, 'year', num(raw.year, 0, 3000));
  optional(ev, 'playlistId', str(raw.playlistId, 300));
  optional(ev, 'playlistName', str(raw.playlistName, 500));
  if (typeof raw.queueSource === 'string' && QUEUE_SOURCES.has(raw.queueSource)) ev.queueSource = raw.queueSource;
  optional(ev, 'sessionGroupId', str(raw.sessionGroupId, 200));
  if (raw.imported === true) ev.imported = true;
  optional(ev, 'logicalLibraryId', str(raw.logicalLibraryId, 200));
  optional(ev, 'originDeviceId', str(raw.originDeviceId, 200));
  if (typeof raw.attribution === 'string' && ATTRIBUTIONS.has(raw.attribution)) ev.attribution = raw.attribution;
  if (typeof raw.originPlatform === 'string' && PLATFORMS.has(raw.originPlatform)) ev.originPlatform = raw.originPlatform;
  optional(ev, 'uploadedByDeviceId', str(raw.uploadedByDeviceId, 200));
  if (raw.remote === true) ev.remote = true;
  if (raw.legacyBackfill === true) ev.legacyBackfill = true;
  if (raw.syncState === 0 || raw.syncState === 1 || raw.syncState === 2) ev.syncState = raw.syncState;
  return ev as unknown as ListeningSessionEvent;
}

function cleanHistory(raw: unknown): TrackRatingHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TrackRatingHistoryItem[] = [];
  for (const item of raw.slice(-200)) {
    if (!isObj(item)) continue;
    const hs = halfStars(item.halfStars);
    const ratedAt = isoTime(item.ratedAt);
    if (hs === undefined || !ratedAt) continue;
    const h: TrackRatingHistoryItem = {
      halfStars: hs,
      ratedAt,
      source: typeof item.source === 'string' && HISTORY_SOURCES.has(item.source) ? (item.source as TrackRatingHistoryItem['source']) : 'restore',
    };
    const prev = halfStars(item.previousHalfStars);
    if (prev !== undefined) h.previousHalfStars = prev;
    const deviceId = str(item.deviceId, 200);
    if (deviceId) h.deviceId = deviceId;
    const deliveryId = str(item.deliveryId, 200);
    if (deliveryId) h.deliveryId = deliveryId;
    out.push(h);
  }
  return out;
}

function cleanRating(raw: unknown): TrackRatingRecord | null {
  if (!isObj(raw)) return null;
  const profileScope = str(raw.profileScope, 200);
  const serverId = str(raw.serverId, 200);
  const trackId = str(raw.trackId, 300);
  const hs = halfStars(raw.halfStars);
  if (!profileScope || !serverId || !trackId || hs === undefined) return null;
  const rec: Record<string, unknown> = {
    key: makeRatingKey(profileScope, serverId, trackId),
    profileScope,
    serverId,
    trackId,
    halfStars: hs,
    updatedAt: isoTime(raw.updatedAt) ?? new Date(0).toISOString(),
    history: cleanHistory(raw.history),
  };
  optional(rec, 'title', str(raw.title, 500));
  optional(rec, 'artist', str(raw.artist, 500));
  optional(rec, 'album', str(raw.album, 500));
  optional(rec, 'durationSec', num(raw.durationSec, 0, 86_400 * 7));
  optional(rec, 'logicalLibraryId', str(raw.logicalLibraryId, 200));
  optional(rec, 'changedAtMs', num(raw.changedAtMs));
  optional(rec, 'changedByDeviceId', str(raw.changedByDeviceId, 200));
  if (raw.ratingUnset === true) rec.ratingUnset = true;
  if (typeof raw.favorite === 'boolean') rec.favorite = raw.favorite;
  optional(rec, 'favoriteChangedAtMs', num(raw.favoriteChangedAtMs));
  optional(rec, 'favoriteChangedByDeviceId', str(raw.favoriteChangedByDeviceId, 200));
  if (raw.favoritePendingProvider === true) rec.favoritePendingProvider = true;
  if (raw.syncState === 0 || raw.syncState === 1 || raw.syncState === 2) rec.syncState = raw.syncState;
  optional(rec, 'syncRev', num(raw.syncRev));
  const stars = raw.syncedNavidromeStars;
  if (typeof stars === 'number' && Number.isInteger(stars) && stars >= 0 && stars <= 5) rec.syncedNavidromeStars = stars;
  return rec as unknown as TrackRatingRecord;
}

function cleanDeviceRating(raw: unknown): DeviceTrackRatingRecord | null {
  if (!isObj(raw)) return null;
  const profileScope = str(raw.profileScope, 200);
  const serverId = str(raw.serverId, 200);
  const trackId = str(raw.trackId, 300);
  const deviceId = str(raw.deviceId, 200);
  const hs = halfStars(raw.halfStars);
  const changedAtMs = num(raw.changedAtMs);
  if (!profileScope || !serverId || !trackId || !deviceId || hs === undefined || changedAtMs === undefined) return null;
  const rec: Record<string, unknown> = {
    key: makeDeviceRatingKey(profileScope, serverId, trackId, deviceId),
    profileScope,
    serverId,
    trackId,
    deviceId,
    halfStars: hs,
    changedAtMs,
    updatedAt: isoTime(raw.updatedAt) ?? new Date(changedAtMs).toISOString(),
    history: cleanHistory(raw.history),
    syncState: raw.syncState === 1 || raw.syncState === 2 ? raw.syncState : 0,
  };
  optional(rec, 'logicalLibraryId', str(raw.logicalLibraryId, 200));
  optional(rec, 'title', str(raw.title, 500));
  optional(rec, 'artist', str(raw.artist, 500));
  optional(rec, 'album', str(raw.album, 500));
  optional(rec, 'durationSec', num(raw.durationSec, 0, 86_400 * 7));
  optional(rec, 'syncRev', num(raw.syncRev));
  return rec as unknown as DeviceTrackRatingRecord;
}

function cleanMeta(raw: unknown): MusicSyncMetaRecord | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id, 300);
  if (!id || !id.startsWith('migration:')) return null;
  const row: MusicSyncMetaRecord = { id };
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'id') continue;
    if (typeof value === 'number' && Number.isFinite(value)) row[key] = value;
    else if (key === 'completedAt' && isoTime(value)) row[key] = value;
  }
  return row;
}

function cleanSmartPlaylist(raw: unknown): CustomSmartPlaylistRecord | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id, 200);
  const profileScope = str(raw.profileScope, 200);
  const name = str(raw.name, 200);
  if (!id || !profileScope || !name) return null;
  return { ...(raw as unknown as CustomSmartPlaylistRecord), id, profileScope, name };
}

function cleanSavedQueue(raw: unknown): SavedPlaybackQueueRecord | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id, 200);
  const profileScope = str(raw.profileScope, 200);
  const name = str(raw.name, 200);
  if (!id || !profileScope || !name || !Array.isArray(raw.trackIds)) return null;
  return { ...(raw as unknown as SavedPlaybackQueueRecord), id, profileScope, name };
}

function cleanTrackAnnotation(raw: unknown): MusicEntityAnnotationRecord | null {
  if (!isObj(raw)) return null;
  const key = str(raw.key, 400);
  const profileScope = str(raw.profileScope, 200);
  const serverId = str(raw.serverId, 200);
  const entityId = str(raw.entityId, 300);
  if (!key || !profileScope || !serverId || !entityId) return null;
  return { ...(raw as unknown as MusicEntityAnnotationRecord), key, profileScope, serverId, entityId };
}

function cleanExcludedDuplicate(raw: unknown): ExcludedDuplicateRecord | null {
  if (!isObj(raw)) return null;
  const key = str(raw.key, 400);
  const profileScope = str(raw.profileScope, 200);
  const serverId = str(raw.serverId, 200);
  const trackId = str(raw.trackId, 300);
  if (!key || !profileScope || !serverId || !trackId) return null;
  return { ...(raw as unknown as ExcludedDuplicateRecord), key, profileScope, serverId, trackId };
}

export interface ValidatedMusicBackup {
  section: MusicBackupSection;
  invalid: number;
  issues: string[];
}

/** Validates the `musicData` section of an untrusted backup. Returns null when the backup has none. */
export function validateMusicBackupSection(raw: unknown): ValidatedMusicBackup | null {
  if (raw === undefined || raw === null) return null;
  const issues: string[] = [];
  if (!isObj(raw) || raw.schema !== MUSIC_BACKUP_SCHEMA) {
    return { section: { schema: MUSIC_BACKUP_SCHEMA, listeningEvents: [], ratings: [], deviceRatings: [], meta: [] }, invalid: 1, issues: ['The music history section uses a format this version does not recognise.'] };
  }
  let invalid = 0;
  const take = <T>(list: unknown, max: number, label: string, clean: (v: unknown) => T | null): T[] => {
    if (!Array.isArray(list)) return [];
    if (list.length > max) throw new Error(`The backup contains more ${label} than can be restored at once.`);
    const out: T[] = [];
    list.forEach((item, index) => {
      const value = clean(item);
      if (value) out.push(value);
      else {
        invalid++;
        if (issues.length < MUSIC_BACKUP_LIMITS.maxIssues) issues.push(`${label} #${index + 1} is incomplete and was skipped.`);
      }
    });
    return out;
  };
  return {
    section: {
      schema: MUSIC_BACKUP_SCHEMA,
      listeningEvents: take(raw.listeningEvents, MUSIC_BACKUP_LIMITS.maxEvents, 'listening events', cleanEvent),
      ratings: take(raw.ratings, MUSIC_BACKUP_LIMITS.maxRatings, 'ratings', cleanRating),
      deviceRatings: take(raw.deviceRatings, MUSIC_BACKUP_LIMITS.maxDeviceRatings, 'device ratings', cleanDeviceRating),
      meta: take(raw.meta, MUSIC_BACKUP_LIMITS.maxMeta, 'migration records', cleanMeta),
      smartPlaylists: take(raw.smartPlaylists, 5_000, 'smart playlists', cleanSmartPlaylist),
      savedQueues: take(raw.savedQueues, 5_000, 'saved queues', cleanSavedQueue),
      trackAnnotations: take(raw.trackAnnotations, 100_000, 'track annotations', cleanTrackAnnotation),
      excludedDuplicates: take(raw.excludedDuplicates, 100_000, 'duplicate exclusions', cleanExcludedDuplicate),
    },
    invalid,
    issues,
  };
}

// ---------------------------------------------------------------- account rules

type RestoreSettings = Pick<AppSettings, 'signedInServerId' | 'signedInUserId'> & { musicConfig?: { servers?: NavidromeServerConfig[] } };

/** Rows of the signed-in account, or signed-out rows of this installation. Other accounts are never restored. */
function scopeAllowed(profileScope: string, prefix: string | null): boolean {
  if (!isAccountProfileScope(profileScope)) return true;
  return Boolean(prefix && profileScope.startsWith(prefix));
}

export async function previewMusicBackupSection(validated: ValidatedMusicBackup, settings: RestoreSettings): Promise<MusicBackupPreview> {
  const prefix = accountScopePrefix(settings);
  const { section } = validated;
  const allowedEvents = section.listeningEvents.filter((ev) => scopeAllowed(ev.profileScope, prefix));
  let present = 0;
  for (let i = 0; i < allowedEvents.length; i += INSERT_CHUNK) {
    const ids = allowedEvents.slice(i, i + INSERT_CHUNK).map((ev) => ev.id);
    present += (await offlineMusicDb.listeningEvents.bulkGet(ids)).filter(Boolean).length;
  }
  const otherAccountRows =
    section.listeningEvents.length - allowedEvents.length +
    section.ratings.filter((r) => !scopeAllowed(r.profileScope, prefix)).length +
    section.deviceRatings.filter((r) => !scopeAllowed(r.profileScope, prefix)).length +
    (section.smartPlaylists ?? []).filter((r) => !scopeAllowed(r.profileScope, prefix)).length +
    (section.savedQueues ?? []).filter((r) => !scopeAllowed(r.profileScope, prefix)).length +
    (section.trackAnnotations ?? []).filter((r) => !scopeAllowed(r.profileScope, prefix)).length +
    (section.excludedDuplicates ?? []).filter((r) => !scopeAllowed(r.profileScope, prefix)).length;
  return {
    events: section.listeningEvents.length,
    newEvents: allowedEvents.length - present,
    ratings: section.ratings.length,
    deviceRatings: section.deviceRatings.length,
    smartPlaylists: (section.smartPlaylists ?? []).length,
    savedQueues: (section.savedQueues ?? []).length,
    trackAnnotations: (section.trackAnnotations ?? []).length,
    excludedDuplicates: (section.excludedDuplicates ?? []).length,
    pendingOperations:
      section.listeningEvents.filter((ev) => ev.syncState === 0).length +
      section.ratings.filter((r) => r.syncState === 0 || r.favoritePendingProvider).length +
      section.deviceRatings.filter((r) => r.syncState === 0).length,
    otherAccountRows,
    invalid: validated.invalid,
  };
}

// ---------------------------------------------------------------- apply

async function serverMapper(section: MusicBackupSection, servers: NavidromeServerConfig[]): Promise<(serverId: string, lib?: string) => string> {
  const libs = new Set<string>();
  for (const row of [...section.listeningEvents, ...section.ratings, ...section.deviceRatings]) {
    if (row.logicalLibraryId) libs.add(row.logicalLibraryId);
  }
  for (const lib of libs) await getLibraryAliases(lib).catch(() => [lib]);
  const cache = new Map<string, string>();
  return (serverId, lib) => {
    if (!lib) return serverId;
    if (!cache.has(lib)) cache.set(lib, findServerForLibrary(lib, servers)?.id ?? '');
    return cache.get(lib) || serverId;
  };
}

/**
 * Merges a validated music section into this installation. Account rows that were added or changed are queued for
 * the next music sync, where the server validates their attribution again (restored events from another
 * installation of the account are recorded as restored, unknown ones as unverified).
 */
export async function applyMusicBackupSection(validated: ValidatedMusicBackup, settings: RestoreSettings): Promise<MusicRestoreResult> {
  const prefix = accountScopePrefix(settings);
  const servers = settings.musicConfig?.servers ?? [];
  const { section } = validated;
  const mapServer = await serverMapper(section, servers);
  const result: MusicRestoreResult = {
    eventsAdded: 0,
    eventsAlreadyPresent: 0,
    ratingsAdded: 0,
    ratingsUpdated: 0,
    ratingsKeptOnDevice: 0,
    deviceRatingsAdded: 0,
    deviceRatingsUpdated: 0,
    migrationStateRestored: 0,
    skippedOtherAccount: 0,
    queuedForSync: 0,
    missingAfterRestore: 0,
  };
  const scopes = new Set<string>();

  // Listening events: insert once by immutable ID; totals accumulate only for newly inserted events.
  const events: ListeningSessionEvent[] = [];
  for (const ev of section.listeningEvents) {
    if (!scopeAllowed(ev.profileScope, prefix)) {
      result.skippedOtherAccount++;
      continue;
    }
    const account = isAccountProfileScope(ev.profileScope);
    const described = ev.attribution && ev.originDeviceId ? null : describeLegacyEventAttribution(ev);
    const restored: ListeningSessionEvent = {
      ...ev,
      originDeviceId: ev.originDeviceId ?? described?.originDeviceId,
      attribution: ev.attribution ?? described?.attribution,
      originPlatform: ev.originPlatform ?? described?.originPlatform,
      serverId: mapServer(ev.serverId, ev.logicalLibraryId),
      syncState: account ? 0 : 2,
    };
    events.push(restored);
    scopes.add(ev.profileScope);
  }
  for (const group of [events.filter((ev) => ev.syncState === 0), events.filter((ev) => ev.syncState !== 0)]) {
    for (let i = 0; i < group.length; i += INSERT_CHUNK) {
      const chunk = group.slice(i, i + INSERT_CHUNK);
      const added = await insertEventsOnce(chunk);
      result.eventsAdded += added;
      result.eventsAlreadyPresent += chunk.length - added;
      if (chunk[0]?.syncState === 0) result.queuedForSync += added;
    }
  }

  // Shared ratings: the same newest-change rule as synchronization; both histories are kept.
  for (const raw of section.ratings) {
    if (!scopeAllowed(raw.profileScope, prefix)) {
      result.skippedOtherAccount++;
      continue;
    }
    const serverId = mapServer(raw.serverId, raw.logicalLibraryId);
    const key = makeRatingKey(raw.profileScope, serverId, raw.trackId);
    const account = isAccountProfileScope(raw.profileScope);
    scopes.add(raw.profileScope);
    await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
      const local = await offlineMusicDb.ratings.get(key);
      if (!local) {
        const eligible = account && (hasPlanadayRating(raw) || typeof raw.favorite === 'boolean');
        await offlineMusicDb.ratings.put({ ...raw, key, serverId, syncState: eligible ? 0 : 2, syncRev: raw.syncRev ?? 0 });
        result.ratingsAdded++;
        if (eligible) result.queuedForSync++;
        return;
      }
      const candidate: RemoteRatingPayload = {
        scope: 'shared',
        profileScope: raw.profileScope,
        logicalLibraryId: raw.logicalLibraryId ?? local.logicalLibraryId ?? '',
        trackId: raw.trackId,
        halfStars: hasPlanadayRating(raw) ? raw.halfStars : null,
        changedAtMs: raw.changedAtMs ?? (Date.parse(raw.updatedAt) || 0),
        changedByDeviceId: raw.changedByDeviceId,
        history: raw.history.filter((h) => h.source !== 'navidrome_import'),
        favorite: typeof raw.favorite === 'boolean' ? raw.favorite : undefined,
        favoriteChangedAtMs: raw.favoriteChangedAtMs,
        favoriteChangedByDeviceId: raw.favoriteChangedByDeviceId,
        title: raw.title,
        artist: raw.artist,
        album: raw.album,
        durationSec: raw.durationSec,
      };
      const { merged } = mergeSharedRating(local, candidate, { key, profileScope: raw.profileScope, serverId, trackId: raw.trackId });
      if (!merged.logicalLibraryId) delete merged.logicalLibraryId;
      const changed =
        merged.halfStars !== local.halfStars ||
        Boolean(merged.ratingUnset) !== Boolean(local.ratingUnset) ||
        merged.favorite !== local.favorite ||
        merged.history.length !== (local.history ?? []).length;
      if (!changed) {
        result.ratingsKeptOnDevice++;
        return;
      }
      const eligible = account && (hasPlanadayRating(merged) || typeof merged.favorite === 'boolean');
      merged.syncRev = local.syncRev ?? 0;
      merged.syncState = eligible ? 0 : local.syncState ?? 2;
      await offlineMusicDb.ratings.put(merged);
      result.ratingsUpdated++;
      if (eligible) result.queuedForSync++;
    });
  }

  // Device-specific ratings: the newer change wins; history is merged.
  for (const raw of section.deviceRatings) {
    if (!scopeAllowed(raw.profileScope, prefix)) {
      result.skippedOtherAccount++;
      continue;
    }
    const serverId = mapServer(raw.serverId, raw.logicalLibraryId);
    const key = makeDeviceRatingKey(raw.profileScope, serverId, raw.trackId, raw.deviceId);
    const account = isAccountProfileScope(raw.profileScope);
    scopes.add(raw.profileScope);
    await offlineMusicDb.transaction('rw', offlineMusicDb.deviceRatings, async () => {
      const local = await offlineMusicDb.deviceRatings.get(key);
      if (local && local.changedAtMs >= raw.changedAtMs) {
        const history = mergeRatingHistories(local.history, raw.history);
        if (history.length !== local.history.length) await offlineMusicDb.deviceRatings.put({ ...local, history });
        return;
      }
      await offlineMusicDb.deviceRatings.put({
        ...raw,
        key,
        serverId,
        history: mergeRatingHistories(local?.history, raw.history),
        syncState: account ? 0 : 2,
        syncRev: local?.syncRev ?? raw.syncRev ?? 0,
      });
      if (local) result.deviceRatingsUpdated++;
      else result.deviceRatingsAdded++;
      if (account) result.queuedForSync++;
    });
  }

  // Migration summaries: kept when this installation has none (migration itself is idempotent).
  for (const row of section.meta) {
    const existing = await offlineMusicDb.musicSyncMeta.get(row.id);
    if (existing) continue;
    await offlineMusicDb.musicSyncMeta.put({ ...row, restoredAt: new Date().toISOString() });
    result.migrationStateRestored++;
  }

  // Prompt 1.12: idempotent merge of smart playlists, saved queues, track annotations, and duplicate exclusions.
  let smartPlaylistsRestored = 0;
  for (const sp of section.smartPlaylists ?? []) {
    if (!scopeAllowed(sp.profileScope, prefix)) { result.skippedOtherAccount++; continue; }
    const existing = await offlineMusicDb.smartPlaylists.get(sp.id);
    if (!existing || (sp.updatedAt && existing.updatedAt && sp.updatedAt > existing.updatedAt)) {
      await offlineMusicDb.smartPlaylists.put(sp);
      smartPlaylistsRestored++;
    }
  }
  let savedQueuesRestored = 0;
  for (const q of section.savedQueues ?? []) {
    if (!scopeAllowed(q.profileScope, prefix)) { result.skippedOtherAccount++; continue; }
    const existing = await offlineMusicDb.savedQueues.get(q.id);
    if (!existing || (q.updatedAt && existing.updatedAt && q.updatedAt > existing.updatedAt)) {
      await offlineMusicDb.savedQueues.put(q);
      savedQueuesRestored++;
    }
  }
  let trackAnnotationsRestored = 0;
  for (const ann of section.trackAnnotations ?? []) {
    if (!scopeAllowed(ann.profileScope, prefix)) { result.skippedOtherAccount++; continue; }
    const existing = await offlineMusicDb.trackAnnotations.get(ann.key);
    if (!existing || (ann.updatedAt && existing.updatedAt && ann.updatedAt > existing.updatedAt)) {
      await offlineMusicDb.trackAnnotations.put(ann);
      trackAnnotationsRestored++;
    }
  }
  let excludedDuplicatesRestored = 0;
  for (const dup of section.excludedDuplicates ?? []) {
    if (!scopeAllowed(dup.profileScope, prefix)) { result.skippedOtherAccount++; continue; }
    const existing = await offlineMusicDb.excludedDuplicates.get(dup.key);
    if (!existing) {
      await offlineMusicDb.excludedDuplicates.put(dup);
      excludedDuplicatesRestored++;
    }
  }
  if (smartPlaylistsRestored) result.smartPlaylistsRestored = smartPlaylistsRestored;
  if (savedQueuesRestored) result.savedQueuesRestored = savedQueuesRestored;
  if (trackAnnotationsRestored) result.trackAnnotationsRestored = trackAnnotationsRestored;
  if (excludedDuplicatesRestored) result.excludedDuplicatesRestored = excludedDuplicatesRestored;

  // Read back every restored event and rating key.
  for (let i = 0; i < events.length; i += INSERT_CHUNK) {
    const back = await offlineMusicDb.listeningEvents.bulkGet(events.slice(i, i + INSERT_CHUNK).map((ev) => ev.id));
    result.missingAfterRestore += back.filter((row) => !row).length;
  }
  const ratingKeys = section.ratings
    .filter((r) => scopeAllowed(r.profileScope, prefix))
    .map((r) => makeRatingKey(r.profileScope, mapServer(r.serverId, r.logicalLibraryId), r.trackId));
  for (let i = 0; i < ratingKeys.length; i += INSERT_CHUNK) {
    const back = await offlineMusicDb.ratings.bulkGet(ratingKeys.slice(i, i + INSERT_CHUNK));
    result.missingAfterRestore += back.filter((row) => !row).length;
  }

  for (const scope of scopes) {
    musicAnalytics.invalidateScope(scope);
    await musicRatings.reloadScope(scope).catch(() => undefined);
  }
  if (result.queuedForSync > 0) notifyMusicSyncDirty();
  return result;
}
