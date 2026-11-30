// Full-Library Music Catalog Cache, Indexing, 25-Field Sorting & Multi-Criteria Filtering Engine
// - Persists indexed Navidrome track metadata in isolated `offlineMusicDb.catalog` per (profileScope, serverId)
//   so sorting, filtering, smart playlists, rating playlists, and full-library shuffle operate across the
//   ENTIRE matching library (not merely the currently loaded page!).
// - Designed for high performance on libraries with 100,000+ tracks using precomputed sort keys & Intl.Collator.

import {
  fetchAlbumDetail,
  fetchAlbumList,
  searchNavidromeLibrary,
  type NavidromeTrack,
} from './navidrome';
import { offlineMusicDb, type CatalogIndexProgress, type CatalogTrackRecord } from './offlineMusic';
import { musicRatings } from './musicRatings';
import { musicAnalytics } from './musicAnalytics';
import type { AppSettings, NavidromeServerConfig } from './types';

let customTagLookup: ((profileScope: string, serverId: string, trackId: string) => string[]) | null = null;
export function registerMusicCustomTagLookup(
  fn: (profileScope: string, serverId: string, trackId: string) => string[]
): void {
  customTagLookup = fn;
}

export type MusicSortField =
  | 'title'
  | 'artist'
  | 'albumArtist'
  | 'album'
  | 'track'
  | 'discNumber'
  | 'genre'
  | 'year'
  | 'durationSec'
  | 'rating'
  | 'playCount'
  | 'skipCount'
  | 'skipPct'
  | 'avgCompletionPct'
  | 'totalListeningSec'
  | 'lastPlayedAt'
  | 'firstPlayedAt'
  | 'dateAdded'
  | 'starred'
  | 'sizeBytes'
  | 'bitRate'
  | 'samplingRate'
  | 'bitDepth'
  | 'format'
  | 'offline';

export interface MusicSortFieldDef {
  field: MusicSortField;
  label: string;
  shortLabel: string;
  type: 'text' | 'number' | 'date' | 'boolean';
  defaultDir: 'asc' | 'desc';
}

export const MUSIC_SORT_FIELDS: MusicSortFieldDef[] = [
  { field: 'title', label: 'Song Title', shortLabel: 'Title', type: 'text', defaultDir: 'asc' },
  { field: 'artist', label: 'Artist Name', shortLabel: 'Artist', type: 'text', defaultDir: 'asc' },
  { field: 'albumArtist', label: 'Album Artist', shortLabel: 'Album Artist', type: 'text', defaultDir: 'asc' },
  { field: 'album', label: 'Album Title', shortLabel: 'Album', type: 'text', defaultDir: 'asc' },
  { field: 'track', label: 'Track Number', shortLabel: '#', type: 'number', defaultDir: 'asc' },
  { field: 'discNumber', label: 'Disc Number', shortLabel: 'Disc', type: 'number', defaultDir: 'asc' },
  { field: 'genre', label: 'Genre', shortLabel: 'Genre', type: 'text', defaultDir: 'asc' },
  { field: 'year', label: 'Release Year', shortLabel: 'Year', type: 'number', defaultDir: 'desc' },
  { field: 'durationSec', label: 'Song Length', shortLabel: 'Time', type: 'number', defaultDir: 'desc' },
  { field: 'rating', label: 'Planaday Rating (10★)', shortLabel: 'Rating', type: 'number', defaultDir: 'desc' },
  { field: 'playCount', label: 'Play Count', shortLabel: 'Plays', type: 'number', defaultDir: 'desc' },
  { field: 'skipCount', label: 'Skip Count', shortLabel: 'Skips', type: 'number', defaultDir: 'desc' },
  { field: 'skipPct', label: 'Skip Percentage', shortLabel: 'Skip %', type: 'number', defaultDir: 'desc' },
  { field: 'avgCompletionPct', label: 'Avg Listening %', shortLabel: 'Comp %', type: 'number', defaultDir: 'desc' },
  { field: 'totalListeningSec', label: 'Total Listening Time', shortLabel: 'Listened', type: 'number', defaultDir: 'desc' },
  { field: 'lastPlayedAt', label: 'Last Played', shortLabel: 'Last Played', type: 'date', defaultDir: 'desc' },
  { field: 'firstPlayedAt', label: 'First Played', shortLabel: 'First Played', type: 'date', defaultDir: 'asc' },
  { field: 'dateAdded', label: 'Date Added', shortLabel: 'Added', type: 'date', defaultDir: 'desc' },
  { field: 'starred', label: 'Favorite Status', shortLabel: 'Fav', type: 'boolean', defaultDir: 'desc' },
  { field: 'sizeBytes', label: 'File Size', shortLabel: 'Size', type: 'number', defaultDir: 'desc' },
  { field: 'bitRate', label: 'Bitrate', shortLabel: 'Bitrate', type: 'number', defaultDir: 'desc' },
  { field: 'samplingRate', label: 'Sample Rate', shortLabel: 'Sample', type: 'number', defaultDir: 'desc' },
  { field: 'bitDepth', label: 'Bit Depth', shortLabel: 'Bits', type: 'number', defaultDir: 'desc' },
  { field: 'format', label: 'Audio Format', shortLabel: 'Format', type: 'text', defaultDir: 'asc' },
  { field: 'offline', label: 'Download Status', shortLabel: 'Offline', type: 'boolean', defaultDir: 'desc' },
];

export interface MusicLibraryFilterCriteria {
  query?: string;
  artist?: string;
  albumArtist?: string;
  album?: string;
  genres?: string[];
  formats?: string[]; // e.g., ['flac', 'alac', 'mp3', 'opus']
  losslessOnly?: boolean;
  minRatingHalfStars?: number | null; // 0..20
  maxRatingHalfStars?: number | null; // 0..20
  unratedOnly?: boolean;
  ratedOnly?: boolean;
  starredOnly?: boolean;
  offlineOnly?: boolean;
  minYear?: number | null;
  maxYear?: number | null;
  decade?: number | null; // e.g., 1990, 2000
  minDurationSec?: number | null;
  maxDurationSec?: number | null;
  minPlayCount?: number | null;
  maxPlayCount?: number | null;
  neverPlayedOnly?: boolean;
  minSkipPct?: number | null;
  maxSkipPct?: number | null;
  minAvgCompletionPct?: number | null;
  notPlayedInDays?: number | null;
  playedInLastDays?: number | null;
  minBitRate?: number | null;
  minSampleRate?: number | null;
  minBitDepth?: number | null;
  customTags?: string[];
  excludeDuplicateIds?: ReadonlySet<string>;
}

export interface EnrichedLibraryTrack {
  track: NavidromeTrack;
  ratingHalfStars: number; // 0..20 exact integer half-stars
  playCount: number;       // Planaday qualified plays (falls back to imported Navidrome if 0 only when requested)
  measuredPlays: number;
  importedNavidromePlays: number;
  completedPlays: number;
  skipCount: number;
  earlySkipCount: number;
  lateSkipCount: number;
  skipPct: number;
  avgCompletionPct: number;
  totalListeningSec: number;
  repeatCount: number;
  firstPlayedMs: number;
  lastPlayedMs: number;
  daysSinceLastPlayed: number | null;
  dateAddedMs: number;
  offline: boolean;
  formatLower: string;
  customTags?: string[];
}

const LOSSLESS_FORMATS = new Set(['flac', 'alac', 'wav', 'aiff', 'aif', 'dsf', 'dff', 'wv', 'ape', 'pcm']);
const textCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function isLosslessFormat(suffix?: string): boolean {
  return Boolean(suffix && LOSSLESS_FORMATS.has(suffix.trim().toLowerCase()));
}

export function enrichTrackForLibrary(
  track: NavidromeTrack,
  profileScope: string,
  offlineTrackIds: ReadonlySet<string>,
  nowMs = Date.now()
): EnrichedLibraryTrack {
  const ratingHalfStars = musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id);
  const st = musicAnalytics.getCachedStats(profileScope, track.serverId, track.id);
  const starts = st?.totalStarts ?? 0;
  const measuredPlays = st?.qualifiedPlays ?? 0;
  const importedNavidromePlays = Math.max(st?.importedNavidromePlayCount ?? 0, track.playCount ?? 0);
  const skipCount = st?.skipCount ?? 0;
  const skipPct = starts > 0 ? Math.min(100, (skipCount / starts) * 100) : 0;
  const avgCompletionPct = starts > 0 ? Math.min(100, (st?.sumCoveragePct ?? 0) / starts) : 0;
  const lastPlayedMs = st?.lastPlayedAt ? Date.parse(st.lastPlayedAt) || 0 : track.played ? Date.parse(track.played) || 0 : 0;
  const firstPlayedMs = st?.firstPlayedAt ? Date.parse(st.firstPlayedAt) || 0 : 0;
  const daysSinceLastPlayed = lastPlayedMs > 0 ? Math.max(0, Math.floor((nowMs - lastPlayedMs) / 86_400_000)) : null;
  const dateAddedMs = track.created ? Date.parse(track.created) || 0 : 0;

  return {
    track,
    ratingHalfStars,
    playCount: measuredPlays > 0 ? measuredPlays : importedNavidromePlays,
    measuredPlays,
    importedNavidromePlays,
    completedPlays: st?.completedPlays ?? 0,
    skipCount,
    earlySkipCount: st?.earlySkipCount ?? 0,
    lateSkipCount: st?.lateSkipCount ?? 0,
    skipPct,
    avgCompletionPct,
    totalListeningSec: st?.totalListenedSec ?? 0,
    repeatCount: st?.repeatCount ?? 0,
    firstPlayedMs,
    lastPlayedMs,
    daysSinceLastPlayed,
    dateAddedMs,
    offline: offlineTrackIds.has(track.id),
    formatLower: (track.suffix || '').trim().toLowerCase(),
    customTags: customTagLookup ? customTagLookup(profileScope, track.serverId, track.id) : [],
  };
}

export function matchesLibraryFilter(item: EnrichedLibraryTrack, f: MusicLibraryFilterCriteria): boolean {
  const t = item.track;
  if (f.query && f.query.trim()) {
    const q = f.query.trim().toLowerCase();
    const hay = `${t.title} ${t.artist} ${t.albumArtist || ''} ${t.album} ${t.genre || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  if (f.artist && !t.artist.toLowerCase().includes(f.artist.trim().toLowerCase())) return false;
  if (f.albumArtist && !(t.albumArtist || t.artist).toLowerCase().includes(f.albumArtist.trim().toLowerCase())) return false;
  if (f.album && !t.album.toLowerCase().includes(f.album.trim().toLowerCase())) return false;

  if (f.genres && f.genres.length > 0) {
    const g = (t.genre || '').toLowerCase();
    if (!f.genres.some((want) => g === want.toLowerCase())) return false;
  }
  if (f.formats && f.formats.length > 0) {
    if (!f.formats.some((fmt) => item.formatLower === fmt.toLowerCase())) return false;
  }
  if (f.losslessOnly && !isLosslessFormat(item.formatLower)) return false;

  if (f.unratedOnly && item.ratingHalfStars !== 0) return false;
  if (f.ratedOnly && item.ratingHalfStars === 0) return false;
  if (typeof f.minRatingHalfStars === 'number' && f.minRatingHalfStars > 0 && item.ratingHalfStars < f.minRatingHalfStars) return false;
  if (typeof f.maxRatingHalfStars === 'number' && f.maxRatingHalfStars > 0 && (item.ratingHalfStars === 0 || item.ratingHalfStars > f.maxRatingHalfStars)) return false;

  if (f.starredOnly && !t.starred) return false;
  if (f.offlineOnly && !item.offline) return false;

  if (typeof f.minYear === 'number' && (t.year ?? 0) < f.minYear) return false;
  if (typeof f.maxYear === 'number' && ((t.year ?? 0) === 0 || (t.year ?? 0) > f.maxYear)) return false;
  if (typeof f.decade === 'number') {
    const y = t.year ?? 0;
    if (y < f.decade || y > f.decade + 9) return false;
  }

  if (typeof f.minDurationSec === 'number' && (t.durationSec || 0) < f.minDurationSec) return false;
  if (typeof f.maxDurationSec === 'number' && (t.durationSec || 0) > f.maxDurationSec) return false;

  if (f.neverPlayedOnly && item.playCount > 0) return false;
  if (typeof f.minPlayCount === 'number' && item.playCount < f.minPlayCount) return false;
  if (typeof f.maxPlayCount === 'number' && item.playCount > f.maxPlayCount) return false;

  if (typeof f.minSkipPct === 'number' && item.skipPct < f.minSkipPct) return false;
  if (typeof f.maxSkipPct === 'number' && item.skipPct > f.maxSkipPct) return false;
  if (typeof f.minAvgCompletionPct === 'number' && item.avgCompletionPct < f.minAvgCompletionPct) return false;

  if (typeof f.notPlayedInDays === 'number' && f.notPlayedInDays > 0) {
    if (item.daysSinceLastPlayed !== null && item.daysSinceLastPlayed < f.notPlayedInDays) return false;
  }
  if (typeof f.playedInLastDays === 'number' && f.playedInLastDays > 0) {
    if (item.daysSinceLastPlayed === null || item.daysSinceLastPlayed > f.playedInLastDays) return false;
  }

  if (typeof f.minBitRate === 'number' && (t.bitRate ?? 0) < f.minBitRate) return false;
  if (typeof f.minSampleRate === 'number' && (t.samplingRate ?? 0) < f.minSampleRate) return false;
  if (typeof f.minBitDepth === 'number' && (t.bitDepth ?? 0) < f.minBitDepth) return false;

  if (f.excludeDuplicateIds?.size && f.excludeDuplicateIds.has(t.id)) return false;
  if (f.customTags && f.customTags.length > 0) {
    const itemTags = (item.customTags ?? []).map((x) => x.toLowerCase());
    if (!f.customTags.some((want) => itemTags.includes(want.toLowerCase()))) return false;
  }

  return true;
}

function compareByField(a: EnrichedLibraryTrack, b: EnrichedLibraryTrack, field: MusicSortField): number {
  switch (field) {
    case 'title': return textCollator.compare(a.track.title, b.track.title);
    case 'artist': return textCollator.compare(a.track.artist, b.track.artist);
    case 'albumArtist': return textCollator.compare(a.track.albumArtist || a.track.artist, b.track.albumArtist || b.track.artist);
    case 'album': return textCollator.compare(a.track.album, b.track.album);
    case 'track': return (a.track.track ?? 0) - (b.track.track ?? 0);
    case 'discNumber': return (a.track.discNumber ?? 1) - (b.track.discNumber ?? 1);
    case 'genre': return textCollator.compare(a.track.genre || '', b.track.genre || '');
    case 'year': return (a.track.year ?? 0) - (b.track.year ?? 0);
    case 'durationSec': return (a.track.durationSec ?? 0) - (b.track.durationSec ?? 0);
    case 'rating': return a.ratingHalfStars - b.ratingHalfStars;
    case 'playCount': return a.playCount - b.playCount;
    case 'skipCount': return a.skipCount - b.skipCount;
    case 'skipPct': return a.skipPct - b.skipPct;
    case 'avgCompletionPct': return a.avgCompletionPct - b.avgCompletionPct;
    case 'totalListeningSec': return a.totalListeningSec - b.totalListeningSec;
    case 'lastPlayedAt': return a.lastPlayedMs - b.lastPlayedMs;
    case 'firstPlayedAt': return a.firstPlayedMs - b.firstPlayedMs;
    case 'dateAdded': return a.dateAddedMs - b.dateAddedMs;
    case 'starred': return (a.track.starred ? 1 : 0) - (b.track.starred ? 1 : 0);
    case 'sizeBytes': return (a.track.sizeBytes ?? 0) - (b.track.sizeBytes ?? 0);
    case 'bitRate': return (a.track.bitRate ?? 0) - (b.track.bitRate ?? 0);
    case 'samplingRate': return (a.track.samplingRate ?? 0) - (b.track.samplingRate ?? 0);
    case 'bitDepth': return (a.track.bitDepth ?? 0) - (b.track.bitDepth ?? 0);
    case 'format': return textCollator.compare(a.formatLower, b.formatLower);
    case 'offline': return (a.offline ? 1 : 0) - (b.offline ? 1 : 0);
    default: return 0;
  }
}

export function filterAndSortLibraryTracks(
  items: EnrichedLibraryTrack[],
  filter: MusicLibraryFilterCriteria,
  sortField: MusicSortField,
  sortDir: 'asc' | 'desc' = 'asc',
  secondarySortField?: MusicSortField
): EnrichedLibraryTrack[] {
  const matched = items.filter((item) => matchesLibraryFilter(item, filter));
  const factor = sortDir === 'asc' ? 1 : -1;
  matched.sort((a, b) => {
    const primary = compareByField(a, b, sortField) * factor;
    if (primary !== 0) return primary;
    if (secondarySortField && secondarySortField !== sortField) {
      const sec = compareByField(a, b, secondarySortField);
      if (sec !== 0) return sec;
    }
    return textCollator.compare(a.track.title, b.track.title);
  });
  return matched;
}

export function countActiveFilters(f: MusicLibraryFilterCriteria): number {
  let n = 0;
  if (f.query?.trim()) n++;
  if (f.artist?.trim()) n++;
  if (f.albumArtist?.trim()) n++;
  if (f.album?.trim()) n++;
  if (f.genres?.length) n++;
  if (f.formats?.length) n++;
  if (f.losslessOnly) n++;
  if (f.unratedOnly) n++;
  if (f.ratedOnly) n++;
  if (typeof f.minRatingHalfStars === 'number' && f.minRatingHalfStars > 0) n++;
  if (typeof f.maxRatingHalfStars === 'number' && f.maxRatingHalfStars > 0) n++;
  if (f.starredOnly) n++;
  if (f.offlineOnly) n++;
  if (typeof f.minYear === 'number') n++;
  if (typeof f.maxYear === 'number') n++;
  if (typeof f.decade === 'number') n++;
  if (typeof f.minDurationSec === 'number') n++;
  if (typeof f.maxDurationSec === 'number') n++;
  if (f.neverPlayedOnly) n++;
  if (typeof f.minPlayCount === 'number') n++;
  if (typeof f.maxPlayCount === 'number') n++;
  if (typeof f.minSkipPct === 'number') n++;
  if (typeof f.maxSkipPct === 'number') n++;
  if (typeof f.minAvgCompletionPct === 'number') n++;
  if (typeof f.notPlayedInDays === 'number' && f.notPlayedInDays > 0) n++;
  if (typeof f.playedInLastDays === 'number' && f.playedInLastDays > 0) n++;
  if (typeof f.minBitRate === 'number') n++;
  if (typeof f.minSampleRate === 'number') n++;
  if (typeof f.minBitDepth === 'number') n++;
  if (f.customTags?.length) n++;
  return n;
}

class MusicCatalogStore {
  private memoryByScopeServer = new Map<string, Map<string, NavidromeTrack>>();
  private loadedCatalogs = new Set<string>();
  private metaCache = new Map<string, { value: unknown; expiresAt: number }>();
  private listeners = new Set<() => void>();
  private version = 0;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public getVersion = (): number => this.version;

  private emit() {
    this.version++;
    for (const l of this.listeners) {
      try {
        l();
      } catch {
        // ignore
      }
    }
  }

  private scopeKey(profileScope: string, serverId: string): string {
    return `${profileScope}:${serverId}`;
  }

  // Fast metadata response cache (100–200ms cached browsing across Discover/Albums/Artists/Playlists)
  public getMetaCache<T>(key: string): T | null {
    const entry = this.metaCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.metaCache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  public setMetaCache(key: string, value: unknown, ttlMs = 120_000): void {
    this.metaCache.set(key, { value, expiresAt: Date.now() + ttlMs });
    if (this.metaCache.size > 300) {
      const oldest = this.metaCache.keys().next().value;
      if (oldest) this.metaCache.delete(oldest);
    }
  }

  public clearMetaCacheForServer(serverId: string): void {
    for (const k of Array.from(this.metaCache.keys())) {
      if (k.includes(serverId)) this.metaCache.delete(k);
    }
  }

  public async loadCatalog(profileScope: string, serverId: string): Promise<NavidromeTrack[]> {
    const sk = this.scopeKey(profileScope, serverId);
    const cached = this.memoryByScopeServer.get(sk);
    if (this.loadedCatalogs.has(sk)) return Array.from(cached?.values() ?? []);

    const rows = await offlineMusicDb.catalog
      .where('profileScope')
      .equals(profileScope)
      .filter((r) => r.serverId === serverId)
      .toArray();
    const map = new Map<string, NavidromeTrack>();
    for (const r of rows) map.set(r.trackId, r.track);
    for (const [id, track] of this.memoryByScopeServer.get(sk) ?? []) map.set(id, track);
    this.loadedCatalogs.add(sk);
    this.memoryByScopeServer.set(sk, map);
    this.emit();
    return Array.from(map.values());
  }

  public getCachedTracks(profileScope: string, serverId: string): NavidromeTrack[] {
    const map = this.memoryByScopeServer.get(this.scopeKey(profileScope, serverId));
    return map ? Array.from(map.values()) : [];
  }

  public async upsertTracks(profileScope: string, tracks: NavidromeTrack[], progress?: CatalogIndexProgress): Promise<void> {
    const now = new Date().toISOString();
    const records: CatalogTrackRecord[] = [];
    for (const track of tracks) {
      if (!track.id || !track.serverId) continue;
      records.push({
        key: `${profileScope}:${track.serverId}:${track.id}`,
        profileScope,
        serverId: track.serverId,
        trackId: track.id,
        track,
        artistLower: track.artist.toLowerCase(),
        albumLower: track.album.toLowerCase(),
        titleLower: track.title.toLowerCase(),
        genreLower: (track.genre || '').toLowerCase(),
        year: track.year ?? 0,
        cachedAt: now,
      });
    }
    if (progress) {
      await offlineMusicDb.transaction('rw', [offlineMusicDb.catalog, offlineMusicDb.catalogIndex], async () => {
        await offlineMusicDb.catalog.bulkPut(records);
        await offlineMusicDb.catalogIndex.put(progress);
      });
    } else if (records.length) {
      await offlineMusicDb.catalog.bulkPut(records).catch(() => undefined);
    }
    for (const row of records) {
      const sk = this.scopeKey(profileScope, row.serverId);
      let map = this.memoryByScopeServer.get(sk);
      if (!map) {
        map = new Map();
        this.memoryByScopeServer.set(sk, map);
      }
      map.set(row.trackId, row.track);
    }
    if (!progress && records.length) this.emit();
  }

  public async syncFullLibraryIndex(
    profileScope: string,
    server: NavidromeServerConfig,
    opts: {
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
      signal?: AbortSignal;
      onProgress?: (info: { indexed: number; phase: string }) => void;
      useCompletedIndex?: boolean;
      fetchImpl?: typeof fetch;
    } = {}
  ): Promise<{ indexed: number; method: CatalogIndexProgress['method'] }> {
    const id = this.scopeKey(profileScope, server.id);
    const saved = await offlineMusicDb.catalogIndex.get(id);
    const initial: CatalogIndexProgress = { id, method: 'search3_sweep', offset: 0, indexed: 0, complete: false };
    let progress = saved && (!saved.complete || opts.useCompletedIndex) ? saved : initial;
    let changed = false;
    let lastProgressAt = 0;
    const { signal } = opts;
    const reportProgress = () => {
      const now = Date.now();
      if (now - lastProgressAt < 500) return;
      lastProgressAt = now;
      opts.onProgress?.({ indexed: progress.indexed, phase: 'Indexed ' + progress.indexed.toLocaleString() + ' songs…' });
    };
    const writePage = async (ids: string[], tracks: NavidromeTrack[]) => {
      const pageKey = JSON.stringify([ids[0], ids[ids.length - 1], ids.length]);
      if (pageKey === progress.pageKey) throw new Error('The music server returned the same page twice. Indexing is paused.');
      const next = { ...progress, pageKey, offset: progress.offset + ids.length, indexed: progress.indexed + tracks.length };
      await this.upsertTracks(profileScope, tracks, next);
      progress = next;
      changed = true;
      reportProgress();
    };

    await this.loadCatalog(profileScope, server.id);
    reportProgress();
    try {
      while (!progress.complete && !signal?.aborted && progress.method === 'search3_sweep') {
        const songs = await searchNavidromeLibrary(server, '', {
          ...opts, requireSuccess: true, songCount: 500, artistCount: 0, albumCount: 0, songOffset: progress.offset,
        }).then(result => result.songs).catch(error => {
          if (progress.offset > 0 || signal?.aborted) throw error;
          return [];
        });
        if (signal?.aborted) break;
        if (!songs.length) {
          // Some OpenSubsonic servers allow browsing albums only.
          progress = progress.offset > 0 ? { ...progress, complete: true } : { ...initial, method: 'album_sweep' };
          await offlineMusicDb.catalogIndex.put(progress);
          break;
        }
        await writePage(songs.map(track => track.id), songs);
      }

      while (!progress.complete && !signal?.aborted && progress.method === 'album_sweep') {
        const albums = await fetchAlbumList(server, 'alphabeticalByName', {
          ...opts, requireSuccess: true, size: 100, offset: progress.offset,
        });
        if (signal?.aborted) break;
        if (!albums.length) {
          progress = { ...progress, complete: true };
          await offlineMusicDb.catalogIndex.put(progress);
          break;
        }
        const tracks: NavidromeTrack[] = [];
        for (let i = 0; i < albums.length && !signal?.aborted; i += 6) {
          const details = await Promise.all(albums.slice(i, i + 6).map(album => fetchAlbumDetail(server, album.id, opts)));
          if (signal?.aborted) break;
          if (details.some(detail => !detail)) throw new Error('An album could not be read. Retry to resume indexing.');
          for (const detail of details) tracks.push(...(detail?.songs ?? []));
        }
        if (!signal?.aborted) await writePage(albums.map(album => album.id), tracks);
      }
      return { indexed: progress.indexed, method: progress.method };
    } finally {
      if (changed) this.emit();
    }
  }

  public __resetForTests(): void {
    this.memoryByScopeServer.clear();
    this.loadedCatalogs.clear();
    this.metaCache.clear();
    this.version = 0;
  }
}

export const musicCatalog = new MusicCatalogStore();
