// Mandatory Phase 1 Offline Music Download Manager
// - Uses native Android file storage (PlanadayOfflineMusic plugin -> app-private storage) on Android,
//   Electron Node fs storage (userData/offline-music) on Desktop, and OPFS / isolated Cache Storage on Web PWA.
// - Completely isolated from Planaday's main IndexedDB (`dayplana-v2`), backups, and planner sync payloads!
// - Supports individual songs, albums, playlists, favorites, and queues with deduplication, Wi-Fi-only guard,
//   storage limits, progress, cancel/pause/resume, SHA-256 verification, profile isolation, and airplane-mode playback.

import Dexie, { type Table } from 'dexie';
import { getStreamQualityParams, resolveNavidromeMediaUrl, type NavidromeTrack } from './navidrome';
import type { ArtistCreditSource } from './musicArtistCredits';
import type { AppSettings, MusicShuffleMode, MusicStreamQuality, NavidromeServerConfig } from './types';
import { readNetwork, wifiOnlyHold } from './networkInfo';

export type OfflineArtworkStatus =
  | 'saved'
  | 'pending'
  | 'missing'
  | 'failed'
  | 'unavailable_from_source'
  | 'corrupted';

export type ArtworkSourceKind =
  | 'manual_track'
  | 'manual_album'
  | 'local_pinned'
  | 'local_cache'
  | 'embedded_audio'
  | 'navidrome_provider'
  | 'placeholder';

export interface OfflineTrackRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}`
  profileScope: string;
  serverId: string;
  logicalLibraryId?: string;
  trackId: string;
  albumId?: string;
  playlistIds: string[];
  track: NavidromeTrack;
  quality: MusicStreamQuality;
  storageBackend: 'android_native_fs' | 'electron_fs' | 'web_cache';
  fileUri: string; // file:// on Android, http://127.0.0.1:41932/offline-music/... on Electron, cache-key on Web
  sizeBytes: number;
  sha256?: string;
  downloadedAt: string;
  verified: boolean;
  /** Local playback outcome, independent of the original download verification. */
  playbackFailed?: boolean;
  // Prompt 1.7 (MUSIC-ARTWORK-001): Durable offline artwork metadata (purely additive, preserves legacy downloads)
  artworkKey?: string;
  artworkHash?: string;
  artworkRevision?: string;
  artworkSource?: ArtworkSourceKind;
  artworkStatus?: OfflineArtworkStatus;
  artworkLocalUri?: string;
  artworkMimeType?: string;
  artworkSizeBytes?: number;
  artworkWidth?: number;
  artworkHeight?: number;
  artworkUpdatedAt?: string;
  artworkLastSuccessAt?: string;
  artworkLastError?: string;
  artworkUnavailableProviderId?: string;
}

export interface ArtworkAssetRecord {
  /** Immutable 64-char SHA-256 content digest of the verified, metadata-stripped image bytes. */
  hash: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  width: number;
  height: number;
  storageBackend: 'android_native_fs' | 'electron_fs' | 'web_idb';
  /** Durable platform-specific reference (file:// on Android, loopback URL on Electron, web-idb://<hash> on Web). */
  localUri: string;
  /** Durable full bytes on Web (or small fallback); Android/Electron persist bytes in app-private filesystem. */
  data?: ArrayBuffer;
  /** Optional bounded thumbnail bytes for rapid list/grid rendering without full-resolution decode. */
  thumbData?: ArrayBuffer;
  thumbMimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  pinned: boolean;
  /** Active references (offline track keys `offline:<key>` or manual override ids `override:<id>`). */
  refKeys: string[];
  sourceKind: ArtworkSourceKind;
  createdAt: string;
  lastAccessedAt: string;
  lastVerifiedAt: string;
}

export interface ArtworkIndexRecord {
  /** `${profileScope}|${logicalLibraryId}|${entityScope}|${entityId}` */
  key: string;
  profileScope: string;
  logicalLibraryId: string;
  entityScope: 'track' | 'album' | 'provider';
  entityId: string;
  hash: string | null;
  revision: string;
  sourceKind: ArtworkSourceKind;
  status: OfflineArtworkStatus;
  providerCoverId?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
  unavailableUntilMs?: number;
  updatedAt: string;
}

export interface ListeningHistoryEntry {
  id: string;
  profileScope: string;
  serverId: string;
  trackId: string;
  title: string;
  artist: string;
  albumArtist?: string;
  album: string;
  genre?: string;
  year?: number;
  durationSec: number;
  listenedSec: number;
  playedAt: string; // ISO
  dateIso: string; // YYYY-MM-DD for Daily/Weekly/Monthly/Yearly spread stats
  outcome?: 'completed' | 'qualified' | 'partial' | 'early_skip' | 'late_skip';
  uniqueCoveragePct?: number;
  offline?: boolean;
  deviceId?: string;
  playlistId?: string;
}

export interface TrackRatingHistoryItem {
  deliveryId?: string;
  previousHalfStars?: number; // 0..20 before this change
  halfStars: number; // 0..20 (0=unrated, 1=0.5★, 2=1.0★ .. 20=10.0★)
  ratedAt: string;
  source: 'planaday' | 'navidrome_import' | 'media_notification' | 'bulk' | 'restore' | 'rating_queue' | 'sync';
  /** Prompt 1.8: installation that made this change (legacy entries have none). */
  deviceId?: string;
}

/**
 * Prompt 1.8 (MUSIC-SYNC-001) synchronization state for music events and ratings.
 * 0 = waiting to upload, 1 = acknowledged by the server or received from it, 2 = not eligible
 * (recorded while signed out, imported from a provider, or another installation's device rating).
 */
export type MusicSyncState = 0 | 1 | 2;

/** Who played or recorded a listening event. */
export type MusicEventAttribution = 'installation' | 'restored' | 'legacy_platform' | 'imported' | 'unverified';

export interface TrackRatingRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}`
  profileScope: string;
  serverId: string;
  trackId: string;
  halfStars: number; // exact integer half-star units 0..20
  updatedAt: string;
  syncedNavidromeStars?: number | null;
  history: TrackRatingHistoryItem[];
  // Rescan resilience fallback fingerprint
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  // Prompt 1.8 (MUSIC-SYNC-001) shared account rating synchronization
  logicalLibraryId?: string;
  changedAtMs?: number;
  changedByDeviceId?: string;
  /** True when this record only holds a favorite and the track has never been rated. */
  ratingUnset?: boolean;
  favorite?: boolean | null;
  favoriteChangedAtMs?: number;
  favoriteChangedByDeviceId?: string;
  /** Favorite change made on this installation that still has to reach Navidrome. */
  favoritePendingProvider?: boolean;
  syncState?: MusicSyncState;
  /** Server revision of the last acknowledged or received copy. */
  syncRev?: number;
}

/** Prompt 1.8: optional per-installation rating that never overwrites the shared account rating. */
export interface DeviceTrackRatingRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}:${deviceId}`
  profileScope: string;
  serverId: string;
  trackId: string;
  deviceId: string;
  logicalLibraryId?: string;
  halfStars: number;
  changedAtMs: number;
  updatedAt: string;
  history: TrackRatingHistoryItem[];
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  syncState: MusicSyncState;
  syncRev?: number;
}

/** Prompt 1.8: readable label for an installation that recorded music history (current or historical). */
export interface MusicDeviceRecord {
  deviceId: string;
  label: string;
  platform?: 'android' | 'windows' | 'web' | 'unknown';
  revoked?: boolean;
  removed?: boolean;
  createdAt?: string;
  lastUsedAt?: string | null;
  updatedAt: string;
}

/** Prompt 1.8: per-account music sync cursors, migration counters and status. */
export interface MusicSyncMetaRecord {
  id: string;
  [key: string]: unknown;
}

export interface TrackListeningStatsRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}`
  profileScope: string;
  serverId: string;
  trackId: string;
  title: string;
  artist: string;
  albumArtist?: string;
  album: string;
  albumId?: string;
  artistId?: string;
  genre?: string;
  year?: number;
  durationSec: number;
  totalStarts: number;
  qualifiedPlays: number;
  completedPlays: number;
  partialPlays: number;
  totalListenedSec: number;
  skipCount: number;
  earlySkipCount: number;
  lateSkipCount: number;
  sumCoveragePct: number; // divide by totalStarts for average unique song % played
  repeatCount: number;    // consecutive/session repeats of this track
  uniqueSessions: number;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  offlinePlays: number;
  streamedPlays: number;
  importedNavidromePlayCount: number;
  updatedAt: string;
}

export interface ListeningSessionEvent extends ArtistCreditSource {
  id: string; // deterministic sessionId for deduplication across native/JS/sync
  profileScope: string;
  serverId: string;
  trackId: string;
  title: string;
  artist: string;
  albumArtist?: string;
  album: string;
  albumId?: string;
  artistId?: string;
  genre?: string;
  year?: number;
  durationSec: number;
  listenedSec: number;
  uniqueCoveredSec: number;
  uniqueCoveragePct: number; // 0..100 strictly capped
  outcome: 'completed' | 'qualified' | 'partial' | 'early_skip' | 'late_skip';
  qualifiedPlay: boolean;
  completedPlay: boolean;
  skipped: boolean;
  earlySkip: boolean;
  lateSkip: boolean;
  isRepeat: boolean;
  offline: boolean;
  deviceId: string;
  playlistId?: string;
  playlistName?: string;
  queueSource?:
    | 'manual_playlist'
    | 'smart_playlist'
    | 'album'
    | 'artist'
    | 'radio'
    | 'shuffle'
    | 'rating_queue'
    | 'daily_mix'
    | 'direct';
  sessionGroupId?: string;
  imported?: boolean;
  startedAt: string;
  endedAt: string;
  dateIso: string; // YYYY-MM-DD local date
  hourOfDay: number; // 0..23 local hour
  source: 'planaday_web' | 'planaday_android_media3' | 'planaday_android_bg_checkpoint' | 'historical_import';
  // Prompt 1.8 (MUSIC-SYNC-001) cross-device identity and attribution
  logicalLibraryId?: string;
  /** Installation that played this event, `legacy:<platform>`, `external:<source>` or `unverified`. */
  originDeviceId?: string;
  attribution?: MusicEventAttribution;
  originPlatform?: 'android' | 'windows' | 'web' | 'unknown';
  /** Installation that uploaded this event (stamped by the server). */
  uploadedByDeviceId?: string;
  /** Received from another installation through Planaday sync. */
  remote?: boolean;
  /** Rebuilt from the older lightweight history table during the 1.8 backfill. */
  legacyBackfill?: boolean;
  syncState?: MusicSyncState;
}

export interface ActiveSessionCheckpoint {
  id: string; // `active_session_${profileScope}`
  sessionId: string;
  profileScope: string;
  serverId: string;
  track: NavidromeTrack;
  deviceId: string;
  offline: boolean;
  playlistId?: string;
  playlistName?: string;
  queueSource?: ListeningSessionEvent['queueSource'];
  sessionGroupId?: string;
  startedAt: string;
  lastCheckpointAt: string;
  listenedSec: number;
  segments: Array<[number, number]>;
  lastPosSec: number;
  isRepeat: boolean;
  source: 'planaday_web' | 'planaday_android_media3';
}

export interface ExcludedDuplicateRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}`
  profileScope: string;
  serverId: string;
  trackId: string;
  groupId: string;
  reason?: string;
  excludedAt: string;
}

export interface SongSectionBookmark {
  id: string;
  label: string;
  startSec: number;
  endSec?: number;
  color?: string;
  createdAt: string;
}

export interface MusicEntityAnnotationRecord {
  key: string; // `${profileScope}:${serverId}:${entityType}:${entityId}`
  profileScope: string;
  serverId: string;
  entityType: 'track' | 'album' | 'artist';
  entityId: string;
  entityLabel?: string;
  customTags: string[];
  bookmarks: SongSectionBookmark[];
  linkedNoteId?: string | null;
  updatedAt: string;
}

export interface SavedPlaybackQueueRecord {
  id: string;
  profileScope: string;
  name: string;
  description?: string;
  serverId?: string | null;
  tracks: NavidromeTrack[];
  currentIndex: number;
  positionSec: number;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryGrowthSnapshotRecord {
  id: string; // `${profileScope}:${serverId}:${dateIso}`
  profileScope: string;
  serverId: string;
  dateIso: string;
  totalTracks: number;
  totalAlbums: number;
  totalArtists: number;
  totalDurationSec: number;
  losslessCount: number;
  downloadedCount: number;
  downloadedBytes: number;
  ratedCount: number;
  avgHalfStars: number;
}

export interface CatalogTrackRecord {
  key: string; // `${profileScope}:${serverId}:${trackId}`
  profileScope: string;
  serverId: string;
  trackId: string;
  track: NavidromeTrack;
  artistLower: string;
  albumLower: string;
  titleLower: string;
  genreLower: string;
  year: number;
  cachedAt: string;
}

export interface CustomSmartPlaylistRecord {
  id: string;
  profileScope: string;
  name: string;
  description?: string;
  emoji?: string;
  ruleGroup: unknown; // SmartPlaylistRuleGroup typed in musicSmartPlaylists.ts
  sortField: string;
  sortDir: 'asc' | 'desc';
  secondarySortField?: string;
  maxTracks?: number | null;
  maxDurationMin?: number | null;
  autoUpdate: boolean;
  materializedNavidromeId?: string | null;
  materializedServerId?: string | null;
  autoDownloadOffline?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShuffleDeckRecord {
  id: string; // `deck_${profileScope}_${scopeKey}`
  profileScope: string;
  scopeKey: string;
  mode: MusicShuffleMode;
  /** Legacy (before 5.1.2): bare server-local IDs, including tracks consumed when a shuffle was only prepared. */
  playedTrackIds: string[];
  remainingTrackIds: string[];
  updatedAt: string;
  /** Prompt 2.1: version 2 decks key every track as `serverId:trackId` and count a track only once audio starts. */
  version?: 2;
  /** The current No-Repeat cycle, starting at 1. */
  cycle?: number;
  /** Every eligible track of the selection when the cycle was last prepared. */
  memberKeys?: string[];
  /** Tracks whose audio started in this cycle. These are the tracks the cycle has used. */
  startedKeys?: string[];
  /** Tracks that reached their natural end in this cycle. */
  completedKeys?: string[];
  /** Tracks the listener moved past after they started. */
  skippedKeys?: string[];
  /** Tracks that could not start. They stay unused in the cycle. */
  failedKeys?: string[];
}

export interface PersistedPlayerState {
  id: string; // `player_state_${profileScope}`
  serverId?: string | null;
  streamQuality?: MusicStreamQuality;
  queue: NavidromeTrack[];
  unshuffledQueue?: NavidromeTrack[];
  queueRevision?: string;
  queueLength?: number;
  originalQueueLength?: number;
  shuffleOrder?: number[];
  shuffleMode?: MusicShuffleMode;
  currentIndex: number;
  positionSec: number;
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  volume: number;
  speed: number;
  activePlaylistId?: string | null;
  activePlaylistName?: string | null;
  queueSource?: ListeningSessionEvent['queueSource'] | null;
  shuffleScopeKey?: string | null;
  radioSeed?: unknown;
  wasPlaying?: boolean;
  /** Prompt 2.1: a queue started from Offline Downloads plays local files only and never streams instead. */
  offlineOnly?: boolean;
  updatedAt: string;
}

export interface PlaybackQueueChunk {
  id: string;
  stateId: string;
  order: 'active' | 'original';
  offset: number;
  tracks: NavidromeTrack[];
}

export interface CatalogIndexProgress {
  id: string;
  method: 'search3_sweep' | 'album_sweep';
  offset: number;
  indexed: number;
  pageKey?: string;
  complete: boolean;
}

export interface DownloadJobProgress {
  trackId: string;
  title: string;
  artist: string;
  status: 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
}

class OfflineMusicMetaDB extends Dexie {
  downloads!: Table<OfflineTrackRecord, string>;
  history!: Table<ListeningHistoryEntry, string>;
  playerState!: Table<PersistedPlayerState, string>;
  queueChunks!: Table<PlaybackQueueChunk, string>;
  ratings!: Table<TrackRatingRecord, string>;
  trackStats!: Table<TrackListeningStatsRecord, string>;
  listeningEvents!: Table<ListeningSessionEvent, string>;
  activeSessions!: Table<ActiveSessionCheckpoint, string>;
  catalog!: Table<CatalogTrackRecord, string>;
  catalogIndex!: Table<CatalogIndexProgress, string>;
  smartPlaylists!: Table<CustomSmartPlaylistRecord, string>;
  shuffleDecks!: Table<ShuffleDeckRecord, string>;
  excludedDuplicates!: Table<ExcludedDuplicateRecord, string>;
  trackAnnotations!: Table<MusicEntityAnnotationRecord, string>;
  savedQueues!: Table<SavedPlaybackQueueRecord, string>;
  listeningSnapshots!: Table<LibraryGrowthSnapshotRecord, string>;
  artworkAssets!: Table<ArtworkAssetRecord, string>;
  artworkIndex!: Table<ArtworkIndexRecord, string>;
  deviceRatings!: Table<DeviceTrackRatingRecord, string>;
  musicDevices!: Table<MusicDeviceRecord, string>;
  musicSyncMeta!: Table<MusicSyncMetaRecord, string>;

  constructor() {
    super('planaday-offline-music-meta-v1');
    this.version(1).stores({
      downloads: 'key, profileScope, serverId, trackId, albumId, downloadedAt',
      history: 'id, profileScope, dateIso, playedAt, trackId',
      playerState: 'id',
    });
    this.version(2).stores({
      downloads: 'key, profileScope, serverId, trackId, albumId, downloadedAt',
      history: 'id, profileScope, dateIso, playedAt, trackId',
      playerState: 'id',
      ratings: 'key, profileScope, serverId, trackId, halfStars, updatedAt',
      trackStats: 'key, profileScope, serverId, trackId, qualifiedPlays, totalListenedSec, skipCount, lastPlayedAt',
      listeningEvents: 'id, profileScope, serverId, trackId, dateIso, startedAt, outcome',
      activeSessions: 'id',
      catalog: 'key, profileScope, serverId, trackId, artistLower, albumLower, genreLower, year',
      smartPlaylists: 'id, profileScope, updatedAt',
      shuffleDecks: 'id, profileScope, scopeKey',
    });
    this.version(3).stores({
      downloads: 'key, profileScope, serverId, trackId, albumId, downloadedAt',
      history: 'id, profileScope, dateIso, playedAt, trackId',
      playerState: 'id',
      ratings: 'key, profileScope, serverId, trackId, halfStars, updatedAt',
      trackStats: 'key, profileScope, serverId, trackId, qualifiedPlays, totalListenedSec, skipCount, lastPlayedAt',
      listeningEvents: 'id, profileScope, serverId, trackId, dateIso, startedAt, outcome, playlistId, sessionGroupId',
      activeSessions: 'id',
      catalog: 'key, profileScope, serverId, trackId, artistLower, albumLower, genreLower, year',
      smartPlaylists: 'id, profileScope, updatedAt',
      shuffleDecks: 'id, profileScope, scopeKey',
      excludedDuplicates: 'key, profileScope, serverId, trackId, groupId',
      trackAnnotations: 'key, profileScope, serverId, entityType, entityId, linkedNoteId, updatedAt',
      savedQueues: 'id, profileScope, updatedAt',
      listeningSnapshots: 'id, profileScope, serverId, dateIso',
    });
    this.version(4).stores({ queueChunks: 'id, stateId' });
    this.version(5).stores({ catalogIndex: 'id' });
    // Prompt 1.7 (MUSIC-ARTWORK-001): purely additive content-addressed artwork assets & logical index
    this.version(6).stores({
      artworkAssets: 'hash, pinned, lastAccessedAt, sourceKind',
      artworkIndex: 'key, profileScope, logicalLibraryId, hash, status, updatedAt',
    });
    // Prompt 1.8 (MUSIC-SYNC-001): additive sync state, installation attribution and device ratings.
    // Existing events and ratings are kept as they are; only missing fields are filled. Platform-only device IDs
    // become labelled legacy buckets instead of being attributed to an installation.
    this.version(7)
      .stores({
        ratings: 'key, profileScope, serverId, trackId, halfStars, updatedAt, syncState',
        listeningEvents: 'id, profileScope, serverId, trackId, dateIso, startedAt, outcome, playlistId, sessionGroupId, syncState, originDeviceId',
        deviceRatings: 'key, profileScope, serverId, trackId, deviceId, syncState',
        musicDevices: 'deviceId',
        musicSyncMeta: 'id',
      })
      .upgrade(async (tx) => {
        await tx.table('listeningEvents').toCollection().modify((ev: ListeningSessionEvent) => {
          if (ev.syncState === undefined) Object.assign(ev, describeLegacyEventAttribution(ev));
        });
        await tx.table('ratings').toCollection().modify((rec: TrackRatingRecord) => {
          if (rec.syncState !== undefined) return;
          rec.syncState = isRatingSyncEligible(rec) ? 0 : 2;
          if (rec.changedAtMs === undefined) {
            const parsed = Date.parse(rec.updatedAt);
            rec.changedAtMs = Number.isFinite(parsed) ? parsed : 0;
          }
        });
      });
  }
}

/** Platform-only identifiers written before Prompt 1.8 (`android_android`, `windows_desktop`, `web_browser`). */
export function isLegacyPlatformDeviceId(deviceId: string | undefined | null): boolean {
  if (!deviceId) return true;
  return /^(android_[a-z0-9_]*|windows_desktop|web_browser|node_test_device)$/i.test(deviceId);
}

export function legacyPlatformBucket(deviceId: string | undefined | null): string {
  const clean = String(deviceId || 'unknown').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40) || 'unknown';
  return `legacy:${clean}`;
}

export function platformOfLegacyDeviceId(deviceId: string | undefined | null): 'android' | 'windows' | 'web' | 'unknown' {
  const id = String(deviceId || '').toLowerCase();
  if (id.startsWith('android_') || id.startsWith('legacy:android')) return 'android';
  if (id.startsWith('windows_') || id.startsWith('legacy:windows')) return 'windows';
  if (id.startsWith('web_') || id.startsWith('legacy:web')) return 'web';
  return 'unknown';
}

/** Only signed-in account scopes synchronize; signed-out device history stays on the device. */
export function isAccountProfileScope(profileScope: string | undefined | null): boolean {
  return typeof profileScope === 'string' && profileScope.startsWith('u_');
}

function isRatingSyncEligible(rec: Pick<TrackRatingRecord, 'profileScope' | 'history'>): boolean {
  if (!isAccountProfileScope(rec.profileScope)) return false;
  // A rating that only came from a Navidrome refresh is provider data, not an exact Planaday rating.
  const history = rec.history ?? [];
  return history.length === 0 || history.some((h) => h.source !== 'navidrome_import');
}

/** Attribution for an event written before installation IDs existed. Never invents an installation. */
export function describeLegacyEventAttribution(ev: Pick<ListeningSessionEvent, 'deviceId' | 'imported' | 'source' | 'profileScope'>): Pick<ListeningSessionEvent, 'originDeviceId' | 'attribution' | 'originPlatform' | 'syncState'> {
  const eligible = isAccountProfileScope(ev.profileScope);
  if (ev.imported || ev.source === 'historical_import') {
    return { originDeviceId: 'external:historical_import', attribution: 'imported', originPlatform: 'unknown', syncState: eligible ? 0 : 2 };
  }
  if (isLegacyPlatformDeviceId(ev.deviceId)) {
    return {
      originDeviceId: legacyPlatformBucket(ev.deviceId),
      attribution: 'legacy_platform',
      originPlatform: platformOfLegacyDeviceId(ev.deviceId),
      syncState: eligible ? 0 : 2,
    };
  }
  return { originDeviceId: ev.deviceId, attribution: 'installation', originPlatform: 'unknown', syncState: eligible ? 0 : 2 };
}

export { isRatingSyncEligible };

export const offlineMusicDb = new OfflineMusicMetaDB();

const WEB_CACHE_NAME = 'planaday-offline-audio-v1';

export interface NativeArtworkSaveResult {
  ok: boolean;
  fileUri?: string;
  sizeBytes?: number;
  sha256?: string;
  error?: string;
}

export interface NativeArtworkVerifyResult {
  ok: boolean;
  exists: boolean;
  fileUri?: string;
  sizeBytes?: number;
  sha256?: string;
}

export interface NativeEmbeddedArtworkResult {
  ok: boolean;
  found: boolean;
  base64?: string;
  mimeType?: string;
}

export interface NativeOfflineMusicPlugin {
  downloadTrack(opts: {
    trackId: string;
    url: string;
    ext: string;
    profileScope: string;
    wifiOnly: boolean;
    maxStorageBytes: number;
  }): Promise<{ ok: boolean; alreadyExists?: boolean; fileUri: string; sizeBytes: number; sha256?: string }>;
  cancelDownload(opts: { trackId: string; deletePartial?: boolean; profileScope: string }): Promise<{ ok: boolean }>;
  removeDownload(opts: { trackId: string; profileScope: string }): Promise<{ ok: boolean; removed?: boolean }>;
  clearProfileDownloads(opts: { profileScope: string }): Promise<{ ok: boolean; removedCount?: number }>;
  listDownloads(opts: { profileScope: string }): Promise<{ files: Array<{ fileName: string; fileUri: string; sizeBytes: number }>; totalBytes: number }>;
  saveArtwork?(opts: { hash: string; base64: string; ext: string; pinned: boolean }): Promise<NativeArtworkSaveResult>;
  verifyArtwork?(opts: { hash: string; fileUri?: string; pinned?: boolean; checkSha256?: boolean }): Promise<NativeArtworkVerifyResult>;
  deleteArtwork?(opts: { hash: string; pinned?: boolean }): Promise<{ ok: boolean; removed?: boolean }>;
  listArtwork?(): Promise<{ files: Array<{ hash: string; pinned: boolean; fileUri: string; sizeBytes: number }>; pinnedBytes: number; cacheBytes: number }>;
  extractEmbeddedArtwork?(opts: { fileUri: string }): Promise<NativeEmbeddedArtworkResult>;
  addListener?(
    eventName: 'downloadProgress',
    cb: (ev: { trackId: string; downloadedBytes: number; totalBytes: number; percent: number }) => void
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

export interface DesktopOfflineMusicBridge {
  downloadTrack(opts: {
    trackId: string;
    url: string;
    ext: string;
    profileScope: string;
    maxStorageBytes: number;
  }): Promise<{ ok: boolean; alreadyExists?: boolean; fileUri?: string; sizeBytes?: number; sha256?: string; error?: string }>;
  cancelDownload(opts: { trackId: string; deletePartial?: boolean; profileScope: string }): Promise<{ ok: boolean }>;
  removeDownload(opts: { trackId: string; profileScope: string }): Promise<{ ok: boolean; removed?: boolean }>;
  clearProfileDownloads(opts: { profileScope: string }): Promise<{ ok: boolean; removedCount?: number }>;
  listDownloads(opts: { profileScope: string }): Promise<{ files: Array<{ fileName: string; fileUri: string; sizeBytes: number }>; totalBytes: number }>;
  saveArtwork?(opts: { hash: string; base64: string; ext: string; pinned: boolean }): Promise<NativeArtworkSaveResult>;
  verifyArtwork?(opts: { hash: string; fileUri?: string; pinned?: boolean; checkSha256?: boolean }): Promise<NativeArtworkVerifyResult>;
  deleteArtwork?(opts: { hash: string; pinned?: boolean }): Promise<{ ok: boolean; removed?: boolean }>;
  listArtwork?(): Promise<{ files: Array<{ hash: string; pinned: boolean; fileUri: string; sizeBytes: number }>; pinnedBytes: number; cacheBytes: number }>;
  extractEmbeddedArtwork?(opts: { fileUri: string; profileScope: string }): Promise<NativeEmbeddedArtworkResult>;
  onProgress?(cb: (ev: { trackId: string; downloadedBytes: number; totalBytes: number; percent: number }) => void): () => void;
}

export function getNativeOfflinePlugin(): NativeOfflineMusicPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PlanadayOfflineMusic?: NativeOfflineMusicPlugin } };
    }
  ).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayOfflineMusic ?? null : null;
}

export function getDesktopOfflineBridge(): DesktopOfflineMusicBridge | null {
  if (typeof window === 'undefined') return null;
  const desk = (window as unknown as { dayplanaDesktop?: { music?: DesktopOfflineMusicBridge } }).dayplanaDesktop;
  return desk?.music ?? null;
}

export interface OfflineArtworkLifecycleHooks {
  onTrackDownloaded?: (
    record: OfflineTrackRecord,
    server: NavidromeServerConfig,
    opts: {
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'signedInServerId' | 'signedInUserId' | 'activeWorkspaceId' | 'activeProfileId' | 'workspaces' | 'musicConfig'> | null;
      fetchImpl?: typeof fetch;
      audioBytes?: ArrayBuffer;
    }
  ) => Promise<OfflineTrackRecord>;
  onTracksRemoved?: (removedKeys: string[]) => Promise<void>;
}

let offlineArtworkHooks: OfflineArtworkLifecycleHooks = {};

export function registerOfflineArtworkHooks(hooks: OfflineArtworkLifecycleHooks): void {
  offlineArtworkHooks = { ...offlineArtworkHooks, ...hooks };
}

export function getOfflineProfileScope(settings?: Pick<AppSettings, 'signedInServerId' | 'signedInUserId' | 'activeProfileId'> | null): string {
  const userPart = settings?.signedInUserId
    ? `u_${settings.signedInServerId ? `${settings.signedInServerId}_` : ''}${settings.signedInUserId}` : 'local';
  const profPart = settings?.activeProfileId && settings.activeProfileId !== 'all' ? settings.activeProfileId : 'primary';
  return `${userPart}_${profPart}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function makeOfflineKey(profileScope: string, serverId: string, trackId: string): string {
  return `${profileScope}:${serverId}:${trackId}`;
}

/**
 * Why Music's "Wi-Fi only" choice holds a download now, or null on Wi-Fi or Ethernet. Prompt 2.4.1A4 (D-A3-002): until
 * 5.1.11 a connection that did not report its type (every Windows desktop) counted as Wi-Fi; now Windows is asked and
 * an unknown connection holds the download with the reason. Android's native downloader keeps its own check.
 */
export async function musicWifiOnlyHold(): Promise<string | null> {
  return wifiOnlyHold(await readNetwork());
}

class OfflineMusicManager {
  private jobs = new Map<string, DownloadJobProgress>();
  private webAbortControllers = new Map<string, AbortController>();
  private listeners = new Set<() => void>();
  private snapshot: DownloadJobProgress[] = [];
  private nativeListenersWired = false;

  private notify() {
    this.snapshot = Array.from(this.jobs.values());
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // ignore subscriber errors
      }
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.ensureBridgeProgressListeners();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getJobsSnapshot = (): DownloadJobProgress[] => this.snapshot;

  private playbackRevision = 0;
  public getPlaybackRevision = () => this.playbackRevision;

  public async recordPlaybackResult(profileScope: string, track: Pick<NavidromeTrack, 'serverId' | 'id'>, played: boolean) {
    if (!track.serverId || !track.id) return;
    const key = makeOfflineKey(profileScope, track.serverId, track.id);
    const changed = await offlineMusicDb.transaction('rw', offlineMusicDb.downloads, async () => {
      const row = await offlineMusicDb.downloads.get(key);
      if (!row || row.profileScope !== profileScope || row.serverId !== track.serverId || row.trackId !== track.id) return false;
      // An absent result still defers to legacy deck failures. The first direct
      // success must explicitly supersede that history, even outside a shuffle.
      if (row.playbackFailed === !played) return false;
      await offlineMusicDb.downloads.update(key, { playbackFailed: !played });
      return true;
    });
    if (changed) {
      this.playbackRevision++;
      this.notify();
    }
  }

  private ensureBridgeProgressListeners() {
    if (this.nativeListenersWired) return;
    this.nativeListenersWired = true;
    const native = getNativeOfflinePlugin();
    if (native?.addListener) {
      void native.addListener('downloadProgress', (ev) => {
        const cur = this.jobs.get(ev.trackId);
        if (!cur) return;
        this.jobs.set(ev.trackId, {
          ...cur,
          status: 'downloading',
          downloadedBytes: ev.downloadedBytes,
          totalBytes: ev.totalBytes,
          percent: ev.percent >= 0 ? ev.percent : cur.percent,
        });
        this.notify();
      });
    }
    const desk = getDesktopOfflineBridge();
    if (desk?.onProgress) {
      desk.onProgress((ev) => {
        const cur = this.jobs.get(ev.trackId);
        if (!cur) return;
        this.jobs.set(ev.trackId, {
          ...cur,
          status: 'downloading',
          downloadedBytes: ev.downloadedBytes,
          totalBytes: ev.totalBytes,
          percent: ev.percent >= 0 ? ev.percent : cur.percent,
        });
        this.notify();
      });
    }
  }

  public async getOfflineRecord(profileScope: string, serverId: string, trackId: string): Promise<OfflineTrackRecord | null> {
    const rec = await offlineMusicDb.downloads.get(makeOfflineKey(profileScope, serverId, trackId));
    return rec && rec.verified ? rec : null;
  }

  public async listOfflineTracks(profileScope: string): Promise<OfflineTrackRecord[]> {
    const rows = await offlineMusicDb.downloads.where('profileScope').equals(profileScope).reverse().sortBy('downloadedAt');
    // Some stored downloads only identify the server on the enclosing record. Resolve that identity
    // in memory when the full key agrees, without guessing from a bare track ID or the active server.
    return rows.map(row => {
      if (row.track?.serverId || !row.serverId || !row.trackId || row.track?.id !== row.trackId ||
          row.key !== makeOfflineKey(profileScope, row.serverId, row.trackId)) return row;
      return { ...row, track: { ...row.track, serverId: row.serverId } };
    });
  }

  public async getProfileStorageUsageBytes(profileScope: string): Promise<{ usedBytes: number; count: number; backend: string }> {
    const native = getNativeOfflinePlugin();
    const desk = getDesktopOfflineBridge();
    const records = await offlineMusicDb.downloads.where('profileScope').equals(profileScope).toArray();
    const metaBytes = records.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);
    if (native) {
      const info = await native.listDownloads({ profileScope }).catch(() => null);
      return { usedBytes: info?.totalBytes ?? metaBytes, count: records.length, backend: 'Android Native File Storage' };
    }
    if (desk) {
      const info = await desk.listDownloads({ profileScope }).catch(() => null);
      return { usedBytes: info?.totalBytes ?? metaBytes, count: records.length, backend: 'Desktop Local Disk Folder' };
    }
    return { usedBytes: metaBytes, count: records.length, backend: 'Isolated Browser Audio Cache' };
  }

  /**
   * Resolves a verified offline playback URI (`file://`, local Electron HTTP Range URL, or ObjectURL from isolated Cache).
   * Works 100% offline / in airplane mode when Navidrome & Docker are unreachable!
   */
  public async readOfflineAudioBytes(record: Pick<OfflineTrackRecord, 'storageBackend' | 'fileUri' | 'profileScope'>): Promise<ArrayBuffer | null> {
    if (record.storageBackend === 'web_cache' && typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(WEB_CACHE_NAME);
        const match = await cache.match(record.fileUri);
        if (match) return await match.arrayBuffer();
      } catch {
        return null;
      }
    }
    return null;
  }

  public async resolveOfflinePlayableUrl(profileScope: string, serverId: string, trackId: string): Promise<string | null> {
    const rec = await this.getOfflineRecord(profileScope, serverId, trackId);
    if (!rec) return null;
    if (rec.storageBackend === 'android_native_fs' || rec.storageBackend === 'electron_fs') {
      return rec.fileUri;
    }
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(WEB_CACHE_NAME);
        const match = await cache.match(rec.fileUri);
        if (match) {
          const blob = await match.blob();
          return URL.createObjectURL(blob);
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  public async downloadTrack(
    track: NavidromeTrack,
    server: NavidromeServerConfig,
    opts: {
      profileScope: string;
      quality?: MusicStreamQuality;
      wifiOnly?: boolean;
      maxStorageMb?: number;
      playlistId?: string;
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'signedInServerId' | 'signedInUserId' | 'activeWorkspaceId' | 'activeProfileId' | 'workspaces' | 'musicConfig'> | null;
      fetchImpl?: typeof fetch;
    }
  ): Promise<{ ok: boolean; alreadyDownloaded?: boolean; record?: OfflineTrackRecord; error?: string }> {
    this.ensureBridgeProgressListeners();
    const profileScope = opts.profileScope;
    const key = makeOfflineKey(profileScope, server.id, track.id);
    const quality = opts.quality ?? 'original';
    const maxStorageBytes = Math.max(0, (opts.maxStorageMb ?? 2048) * 1024 * 1024);

    // Deduplication: if already downloaded & verified, just link playlistId if provided (and ensure artwork if missing)
    const existing = await offlineMusicDb.downloads.get(key);
    if (existing?.verified) {
      let current = existing;
      if (opts.playlistId && !current.playlistIds.includes(opts.playlistId)) {
        current = { ...current, playlistIds: [...current.playlistIds, opts.playlistId] };
        await offlineMusicDb.downloads.put(current);
      }
      if (offlineArtworkHooks.onTrackDownloaded && current.artworkStatus !== 'saved') {
        current = await offlineArtworkHooks.onTrackDownloaded(current, server, {
          settings: opts.settings,
          fetchImpl: opts.fetchImpl,
        }).catch(() => current);
      }
      return { ok: true, alreadyDownloaded: true, record: current };
    }

    if (opts.wifiOnly && !getNativeOfflinePlugin()) {
      const hold = await musicWifiOnlyHold();
      if (hold) return { ok: false, error: `Wi-Fi-only downloads enabled: ${hold.replace(/.$/, '')}. Connect to Wi-Fi or Ethernet, or turn off Wi-Fi-only downloads in Music settings.` };
    }

    const usage = await this.getProfileStorageUsageBytes(profileScope);
    if (maxStorageBytes > 0 && usage.usedBytes >= maxStorageBytes) {
      return { ok: false, error: `Offline music storage limit (${opts.maxStorageMb ?? 2048} MB) reached.` };
    }

    const qParams = getStreamQualityParams(quality);
    const endpoint = quality === 'original' ? 'download' : 'stream';
    const downloadUrl = await resolveNavidromeMediaUrl(
      server,
      endpoint,
      quality === 'original' ? { id: track.id } : { id: track.id, maxBitRate: qParams.maxBitRate, format: qParams.format },
      { settings: opts.settings, fetchImpl: opts.fetchImpl }
    );
    if (!downloadUrl) {
      return { ok: false, error: 'Could not build authenticated download URL for Navidrome.' };
    }

    const ext =
      quality === 'original'
        ? (track.suffix || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3'
        : qParams.format === 'opus'
          ? 'opus'
          : 'mp3';

    this.jobs.set(track.id, {
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      status: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: track.sizeBytes || 0,
    });
    this.notify();

    try {
      const native = getNativeOfflinePlugin();
      if (native) {
        const res = await native.downloadTrack({
          trackId: track.id,
          url: downloadUrl,
          ext,
          profileScope,
          wifiOnly: Boolean(opts.wifiOnly),
          maxStorageBytes,
        });
        let rec: OfflineTrackRecord = {
          key,
          profileScope,
          serverId: server.id,
          logicalLibraryId: server.logicalLibraryId,
          trackId: track.id,
          albumId: track.albumId,
          playlistIds: opts.playlistId ? [opts.playlistId] : [],
          track,
          quality,
          storageBackend: 'android_native_fs',
          fileUri: res.fileUri,
          sizeBytes: res.sizeBytes,
          sha256: res.sha256,
          downloadedAt: new Date().toISOString(),
          verified: res.sizeBytes > 0,
          artworkStatus: 'pending',
        };
        await offlineMusicDb.downloads.put(rec);
        if (offlineArtworkHooks.onTrackDownloaded) {
          rec = await offlineArtworkHooks.onTrackDownloaded(rec, server, {
            settings: opts.settings,
            fetchImpl: opts.fetchImpl,
          }).catch(() => rec);
        }
        this.jobs.set(track.id, { ...this.jobs.get(track.id)!, status: 'completed', percent: 100, downloadedBytes: res.sizeBytes, totalBytes: res.sizeBytes });
        this.notify();
        return { ok: true, record: rec };
      }

      const desk = getDesktopOfflineBridge();
      if (desk) {
        const res = await desk.downloadTrack({
          trackId: track.id,
          url: downloadUrl,
          ext,
          profileScope,
          maxStorageBytes,
        });
        if (!res.ok || !res.fileUri) {
          throw new Error(res.error || 'Desktop download failed');
        }
        let rec: OfflineTrackRecord = {
          key,
          profileScope,
          serverId: server.id,
          logicalLibraryId: server.logicalLibraryId,
          trackId: track.id,
          albumId: track.albumId,
          playlistIds: opts.playlistId ? [opts.playlistId] : [],
          track,
          quality,
          storageBackend: 'electron_fs',
          fileUri: res.fileUri,
          sizeBytes: res.sizeBytes ?? 0,
          sha256: res.sha256,
          downloadedAt: new Date().toISOString(),
          verified: (res.sizeBytes ?? 0) > 0,
          artworkStatus: 'pending',
        };
        await offlineMusicDb.downloads.put(rec);
        if (offlineArtworkHooks.onTrackDownloaded) {
          rec = await offlineArtworkHooks.onTrackDownloaded(rec, server, {
            settings: opts.settings,
            fetchImpl: opts.fetchImpl,
          }).catch(() => rec);
        }
        this.jobs.set(track.id, { ...this.jobs.get(track.id)!, status: 'completed', percent: 100, downloadedBytes: rec.sizeBytes, totalBytes: rec.sizeBytes });
        this.notify();
        return { ok: true, record: rec };
      }

      // Web PWA fallback: isolated Cache Storage (NEVER stored inside main Planaday `dayplana-v2` DB!)
      const fetchImpl = opts.fetchImpl ?? fetch;
      const ctrl = new AbortController();
      this.webAbortControllers.set(track.id, ctrl);
      const res = await fetchImpl(downloadUrl, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
      const contentLen = Number(res.headers.get('content-length') || 0);
      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0 || (contentLen > 0 && buf.byteLength < contentLen)) {
        throw new Error('Downloaded audio stream failed size verification.');
      }
      if (maxStorageBytes > 0 && usage.usedBytes + buf.byteLength > maxStorageBytes) {
        throw new Error(`Storage limit (${opts.maxStorageMb ?? 2048} MB) would be exceeded.`);
      }

      const cacheUrl = `https://planaday.offline.local/${encodeURIComponent(profileScope)}/${encodeURIComponent(server.id)}/${encodeURIComponent(track.id)}.${ext}`;
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(WEB_CACHE_NAME);
        await cache.put(
          cacheUrl,
          new Response(buf, {
            headers: { 'Content-Type': res.headers.get('content-type') || track.contentType || 'audio/mpeg' },
          })
        );
      }

      let rec: OfflineTrackRecord = {
        key,
        profileScope,
        serverId: server.id,
        logicalLibraryId: server.logicalLibraryId,
        trackId: track.id,
        albumId: track.albumId,
        playlistIds: opts.playlistId ? [opts.playlistId] : [],
        track,
        quality,
        storageBackend: 'web_cache',
        fileUri: cacheUrl,
        sizeBytes: buf.byteLength,
        downloadedAt: new Date().toISOString(),
        verified: true,
        artworkStatus: 'pending',
      };
      await offlineMusicDb.downloads.put(rec);
      if (offlineArtworkHooks.onTrackDownloaded) {
        rec = await offlineArtworkHooks.onTrackDownloaded(rec, server, {
          settings: opts.settings,
          fetchImpl: opts.fetchImpl,
          audioBytes: buf,
        }).catch(() => rec);
      }
      this.jobs.set(track.id, { ...this.jobs.get(track.id)!, status: 'completed', percent: 100, downloadedBytes: buf.byteLength, totalBytes: buf.byteLength });
      this.notify();
      return { ok: true, record: rec };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed';
      const isCancel = /CANCELLED|AbortError/i.test(msg);
      this.jobs.set(track.id, {
        ...this.jobs.get(track.id)!,
        status: isCancel ? 'cancelled' : 'failed',
        error: isCancel ? undefined : msg,
      });
      this.notify();
      return { ok: false, error: msg };
    } finally {
      this.webAbortControllers.delete(track.id);
    }
  }

  public async downloadCollection(
    tracks: NavidromeTrack[],
    server: NavidromeServerConfig,
    opts: {
      profileScope: string;
      quality?: MusicStreamQuality;
      wifiOnly?: boolean;
      maxStorageMb?: number;
      playlistId?: string;
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'signedInServerId' | 'signedInUserId' | 'activeWorkspaceId' | 'activeProfileId' | 'workspaces' | 'musicConfig'> | null;
      fetchImpl?: typeof fetch;
    }
  ): Promise<{ downloaded: number; skipped: number; failed: number; lastError?: string }> {
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let lastError: string | undefined;
    for (const track of tracks) {
      const res = await this.downloadTrack(track, server, opts);
      if (res.ok) {
        if (res.alreadyDownloaded) skipped++;
        else downloaded++;
      } else {
        failed++;
        lastError = res.error;
        if (res.error && /STORAGE_LIMIT|WIFI_REQUIRED/i.test(res.error)) break;
      }
    }
    return { downloaded, skipped, failed, lastError };
  }

  public async cancelDownload(trackId: string, profileScope: string, deletePartial = false): Promise<void> {
    const ctrl = this.webAbortControllers.get(trackId);
    if (ctrl) ctrl.abort();
    const native = getNativeOfflinePlugin();
    if (native) await native.cancelDownload({ trackId, deletePartial, profileScope }).catch(() => undefined);
    const desk = getDesktopOfflineBridge();
    if (desk) await desk.cancelDownload({ trackId, deletePartial, profileScope }).catch(() => undefined);
    const cur = this.jobs.get(trackId);
    if (cur) {
      this.jobs.set(trackId, { ...cur, status: deletePartial ? 'cancelled' : 'paused' });
      this.notify();
    }
  }

  public async removeDownloadedTrack(profileScope: string, serverId: string, trackId: string): Promise<void> {
    const key = makeOfflineKey(profileScope, serverId, trackId);
    const rec = await offlineMusicDb.downloads.get(key);
    const native = getNativeOfflinePlugin();
    if (native) await native.removeDownload({ trackId, profileScope }).catch(() => undefined);
    const desk = getDesktopOfflineBridge();
    if (desk) await desk.removeDownload({ trackId, profileScope }).catch(() => undefined);
    if (rec?.storageBackend === 'web_cache' && typeof caches !== 'undefined') {
      const cache = await caches.open(WEB_CACHE_NAME);
      await cache.delete(rec.fileUri).catch(() => undefined);
    }
    await offlineMusicDb.downloads.delete(key);
    if (offlineArtworkHooks.onTracksRemoved) {
      await offlineArtworkHooks.onTracksRemoved([key]).catch(() => undefined);
    }
    this.jobs.delete(trackId);
    this.notify();
  }

  public async removeAlbumDownloads(profileScope: string, albumId: string): Promise<number> {
    const list = await offlineMusicDb.downloads.where('profileScope').equals(profileScope).filter((r) => r.albumId === albumId).toArray();
    for (const r of list) {
      await this.removeDownloadedTrack(profileScope, r.serverId, r.trackId);
    }
    return list.length;
  }

  public async removePlaylistDownloads(profileScope: string, playlistId: string): Promise<number> {
    const list = await offlineMusicDb.downloads
      .where('profileScope')
      .equals(profileScope)
      .filter((r) => r.playlistIds.includes(playlistId))
      .toArray();
    let removed = 0;
    for (const r of list) {
      const remaining = r.playlistIds.filter((id) => id !== playlistId);
      if (remaining.length > 0) {
        await offlineMusicDb.downloads.put({ ...r, playlistIds: remaining });
      } else {
        await this.removeDownloadedTrack(profileScope, r.serverId, r.trackId);
        removed++;
      }
    }
    return removed;
  }

  public async clearAllProfileDownloads(profileScope: string): Promise<void> {
    const list = await offlineMusicDb.downloads.where('profileScope').equals(profileScope).toArray();
    const native = getNativeOfflinePlugin();
    if (native) await native.clearProfileDownloads({ profileScope }).catch(() => undefined);
    const desk = getDesktopOfflineBridge();
    if (desk) await desk.clearProfileDownloads({ profileScope }).catch(() => undefined);
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(WEB_CACHE_NAME);
      for (const r of list) {
        if (r.storageBackend === 'web_cache') await cache.delete(r.fileUri).catch(() => undefined);
      }
    }
    await offlineMusicDb.downloads.where('profileScope').equals(profileScope).delete();
    if (offlineArtworkHooks.onTracksRemoved && list.length > 0) {
      await offlineArtworkHooks.onTracksRemoved(list.map((r) => r.key)).catch(() => undefined);
    }
    this.jobs.clear();
    this.notify();
  }

  public clearFinishedJobs(): void {
    for (const [id, job] of this.jobs) {
      if (job.status === 'completed' || job.status === 'cancelled') {
        this.jobs.delete(id);
      }
    }
    this.notify();
  }
}

export const offlineMusicManager = new OfflineMusicManager();
