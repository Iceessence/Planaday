// Authoritative 10-Star Half-Step Music Rating System for Planaday
// - Stores ratings strictly as exact integer half-star units (0..20):
//   0 = unrated, 1 = 0.5★ (optional), 2 = 1.0★, 3 = 1.5★, ... , 19 = 9.5★, 20 = 10.0★.
// - Scoped strictly by `${profileScope}:${serverId}:${trackId}` for multi-user/family isolation.
// - Never lets Navidrome 1..5 whole-star metadata refreshes overwrite Planaday's precise half-star rating!
// - Optionally syncs approximate 1..5 rating to Navidrome without losing local half-star precision.
// - Emits immediate change events so rating-based smart playlists & stats update reactively.

import { setTrackRating, toggleTrackStar, type NavidromeTrack } from './navidrome';
import {
  isAccountProfileScope,
  isRatingSyncEligible,
  offlineMusicDb,
  type DeviceTrackRatingRecord,
  type MusicSyncState,
  type TrackRatingHistoryItem,
  type TrackRatingRecord,
} from './offlineMusic';
import { getCachedMusicInstallationId } from './musicDeviceIdentity';

/** Prompt 1.8: shared account rating (default) or ratings kept separately per installation. */
export type MusicRatingScope = 'shared' | 'device';

export function makeDeviceRatingKey(profileScope: string, serverId: string, trackId: string, deviceId: string): string {
  return `${profileScope}:${serverId}:${trackId}:${deviceId}`;
}

/** True when the record holds an exact Planaday rating rather than only a favorite or a provider import. */
export function hasPlanadayRating(rec: Pick<TrackRatingRecord, 'ratingUnset' | 'history'> | null | undefined): boolean {
  if (!rec || rec.ratingUnset) return false;
  const history = rec.history ?? [];
  return history.length === 0 || history.some((h) => h.source !== 'navidrome_import');
}

function notifyRatingSyncDirty(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('planaday:music-sync-dirty'));
  } catch {
    // Non-fatal: the next scheduled sync uploads the change.
  }
}

function localChangeStamp(profileScope: string, history: TrackRatingHistoryItem[]): {
  changedAtMs: number;
  changedByDeviceId?: string;
  syncState: MusicSyncState;
} {
  const deviceId = getCachedMusicInstallationId() ?? undefined;
  return {
    changedAtMs: Date.now(),
    changedByDeviceId: deviceId,
    syncState: isRatingSyncEligible({ profileScope, history }) ? 0 : 2,
  };
}
import type { AppSettings, NavidromeServerConfig } from './types';

export function makeRatingKey(profileScope: string, serverId: string, trackId: string): string {
  return `${profileScope}:${serverId}:${trackId}`;
}

export function clampHalfStars(halfStars: number, allowHalfMinimum = true): number {
  const rounded = Math.round(Number(halfStars) || 0);
  if (rounded <= 0) return 0;
  const minVal = allowHalfMinimum ? 1 : 2;
  return Math.max(minVal, Math.min(20, rounded));
}

export function halfStarsToDisplayNumber(halfStars: number): number {
  const clamped = clampHalfStars(halfStars, true);
  return clamped / 2;
}

export function formatHalfStars(halfStars: number): string {
  const clamped = clampHalfStars(halfStars, true);
  if (clamped === 0) return 'Unrated';
  const num = clamped / 2;
  return Number.isInteger(num) ? `${num.toFixed(0)}★` : `${num.toFixed(1)}★`;
}

export function formatHalfStarsNumeric(halfStars: number): string {
  const clamped = clampHalfStars(halfStars, true);
  if (clamped === 0) return '—';
  return `${(clamped / 2).toFixed(1)}`;
}

/**
 * Converts a Planaday 0..20 half-star integer into Navidrome/Subsonic 0..5 whole stars
 * for optional one-way approximate sync (Planaday's halfStars always remains authoritative!).
 */
export function halfStarsToNavidromeFiveStar(halfStars: number): 0 | 1 | 2 | 3 | 4 | 5 {
  const clamped = clampHalfStars(halfStars, true);
  if (clamped === 0) return 0;
  // 1..4 (0.5-2.0★) -> 1, 5..8 (2.5-4.0★) -> 2, 9..12 (4.5-6.0★) -> 3, 13..16 (6.5-8.0★) -> 4, 17..20 (8.5-10.0★) -> 5
  return Math.max(1, Math.min(5, Math.ceil(clamped / 4))) as 1 | 2 | 3 | 4 | 5;
}

/**
 * Converts an imported Navidrome 1..5 rating into Planaday half-star units ONLY when
 * Planaday has no existing authoritative rating for that track.
 */
export function navidromeFiveStarToHalfStars(fiveStar?: number): number {
  const n = Math.round(Number(fiveStar) || 0);
  if (n <= 0) return 0;
  return Math.max(2, Math.min(20, n * 4)); // 1->2★(4), 2->4★(8), 3->6★(12), 4->8★(16), 5->10★(20)
}

export interface RatingChangeEvent {
  profileScope: string;
  serverId: string;
  trackId: string;
  previousHalfStars: number;
  halfStars: number;
}

export interface RatingHistoryTimelineEntry {
  id: string;
  serverId: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  previousHalfStars: number;
  newHalfStars: number;
  currentHalfStars: number;
  deltaHalfStars: number;
  ratedAt: string;
  dateIso: string;
  source: TrackRatingHistoryItem['source'];
  /** Prompt 1.8: installation that made the change (legacy entries: `legacy`). */
  deviceId: string;
}

export interface RatingShiftItem {
  serverId: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  firstHalfStars: number;
  currentHalfStars: number;
  netDeltaHalfStars: number;
  changeCount: number;
  lastRatedAt: string;
}

export interface RatingTrendsReport {
  ratedCount: number;
  avgHalfStars: number;
  distribution: Array<{ halfStars: number; label: string; count: number }>;
  monthlyTrend: Array<{ monthKey: string; avgHalfStars: number; changesCount: number }>;
  risers: RatingShiftItem[];
  fallers: RatingShiftItem[];
  uncertain: RatingShiftItem[];
}

class MusicRatingsStore {
  private cacheByScope = new Map<string, Map<string, TrackRatingRecord>>();
  private deviceCacheByScope = new Map<string, Map<string, DeviceTrackRatingRecord>>();
  private ratingScope: MusicRatingScope = 'shared';

  /** Device preference (musicConfig.ratingScope). Switching never merges or deletes either kind of rating. */
  public setRatingScope(scope: MusicRatingScope | undefined | null): void {
    const next: MusicRatingScope = scope === 'device' ? 'device' : 'shared';
    if (next === this.ratingScope) return;
    this.ratingScope = next;
    this.emit();
  }

  public getRatingScope(): MusicRatingScope {
    return this.ratingScope;
  }
  private listeners = new Set<(ev?: RatingChangeEvent) => void>();
  private version = 0;

  public subscribe = (listener: (ev?: RatingChangeEvent) => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public getVersion = (): number => this.version;

  private emit(ev?: RatingChangeEvent) {
    this.version++;
    for (const l of this.listeners) {
      try {
        l(ev);
      } catch {
        // ignore subscriber errors
      }
    }
  }

  public async ensureScopeLoaded(profileScope: string): Promise<Map<string, TrackRatingRecord>> {
    const existing = this.cacheByScope.get(profileScope);
    if (existing) return existing;
    const [rows, deviceRows] = await Promise.all([
      offlineMusicDb.ratings.where('profileScope').equals(profileScope).toArray(),
      offlineMusicDb.deviceRatings.where('profileScope').equals(profileScope).toArray(),
    ]);
    const map = new Map<string, TrackRatingRecord>();
    for (const row of rows) map.set(row.key, row);
    const deviceMap = new Map<string, DeviceTrackRatingRecord>();
    for (const row of deviceRows) deviceMap.set(row.key, row);
    this.cacheByScope.set(profileScope, map);
    this.deviceCacheByScope.set(profileScope, deviceMap);
    this.emit();
    return map;
  }

  /** Prompt 1.8: reloads a scope after synchronized ratings were written underneath the cache. */
  public async reloadScope(profileScope: string): Promise<void> {
    this.cacheByScope.delete(profileScope);
    this.deviceCacheByScope.delete(profileScope);
    await this.ensureScopeLoaded(profileScope);
  }

  /** This installation's device-specific rating, if one exists. */
  public getCachedDeviceRating(profileScope: string, serverId: string, trackId: string, deviceId = getCachedMusicInstallationId()): DeviceTrackRatingRecord | null {
    if (!deviceId) return null;
    return this.deviceCacheByScope.get(profileScope)?.get(makeDeviceRatingKey(profileScope, serverId, trackId, deviceId)) ?? null;
  }

  /** Every installation's device-specific rating for one track (for the rating details view). */
  public getCachedDeviceRatingsForTrack(profileScope: string, serverId: string, trackId: string): DeviceTrackRatingRecord[] {
    const map = this.deviceCacheByScope.get(profileScope);
    if (!map) return [];
    return [...map.values()].filter((r) => r.serverId === serverId && r.trackId === trackId);
  }

  public getAllCachedDeviceRatingsForScope(profileScope: string): DeviceTrackRatingRecord[] {
    const map = this.deviceCacheByScope.get(profileScope);
    return map ? [...map.values()] : [];
  }

  /** Shared account rating only (never a device rating). */
  public getSharedHalfStars(profileScope: string, serverId: string, trackId: string): number {
    const rec = this.cacheByScope.get(profileScope)?.get(makeRatingKey(profileScope, serverId, trackId));
    return rec && !rec.ratingUnset ? rec.halfStars : 0;
  }

  /**
   * Displayed rating. Shared mode shows the shared account rating. Separate mode shows this installation's rating
   * and falls back to the shared rating where this installation has not rated the track.
   */
  public getCachedHalfStars(profileScope: string, serverId: string, trackId: string): number {
    if (this.ratingScope === 'device') {
      const own = this.getCachedDeviceRating(profileScope, serverId, trackId);
      if (own) return own.halfStars;
    }
    return this.getSharedHalfStars(profileScope, serverId, trackId);
  }

  /** Which rating getCachedHalfStars is showing, for labels in rating views. */
  public describeDisplayedRating(profileScope: string, serverId: string, trackId: string): 'device' | 'shared' | 'none' {
    if (this.ratingScope === 'device' && this.getCachedDeviceRating(profileScope, serverId, trackId)) return 'device';
    return this.getSharedHalfStars(profileScope, serverId, trackId) > 0 ? 'shared' : 'none';
  }

  /** Planaday favorite state when it is newer than what the provider reported (null = use provider value). */
  public getFavoriteOverride(profileScope: string, serverId: string, trackId: string): boolean | null {
    const rec = this.cacheByScope.get(profileScope)?.get(makeRatingKey(profileScope, serverId, trackId));
    return typeof rec?.favorite === 'boolean' ? rec.favorite : null;
  }

  public getCachedRecord(profileScope: string, serverId: string, trackId: string): TrackRatingRecord | null {
    const map = this.cacheByScope.get(profileScope);
    if (!map) return null;
    return map.get(makeRatingKey(profileScope, serverId, trackId)) ?? null;
  }

  public getAllCachedForScope(profileScope: string): TrackRatingRecord[] {
    const map = this.cacheByScope.get(profileScope);
    return map ? Array.from(map.values()) : [];
  }

  /**
   * Resolves effective half-star rating for a track:
   * Authoritative Planaday rating ALWAYS wins over Navidrome metadata!
   */
  public resolveEffectiveHalfStars(profileScope: string, track: Pick<NavidromeTrack, 'serverId' | 'id' | 'userRating'>): number {
    if (this.ratingScope === 'device') {
      const own = this.getCachedDeviceRating(profileScope, track.serverId, track.id);
      if (own) return own.halfStars;
    }
    const rec = this.getCachedRecord(profileScope, track.serverId, track.id);
    if (rec && !rec.ratingUnset) return rec.halfStars; // Even explicit 0 (cleared) in Planaday stays authoritative!
    return 0;
  }

  /**
   * Imports a Navidrome 1..5 rating ONLY if no Planaday rating record exists yet.
   * Never overwrites or downgrades an existing Planaday half-star rating!
   */
  public async importNavidromeRatingIfAbsent(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'userRating' | 'title' | 'artist' | 'album' | 'durationSec'>
  ): Promise<TrackRatingRecord | null> {
    const five = Math.round(Number(track.userRating) || 0);
    if (five <= 0) return null;
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeRatingKey(profileScope, track.serverId, track.id);
    const prior = map.get(key);
    if (prior && !prior.ratingUnset) return prior; // Authoritative Planaday record exists — NEVER overwrite!

    const halfStars = navidromeFiveStarToHalfStars(five);
    const now = new Date().toISOString();
    const rec: TrackRatingRecord = {
      ...(prior ?? {}),
      key,
      profileScope,
      serverId: track.serverId,
      trackId: track.id,
      halfStars,
      ratingUnset: false,
      updatedAt: now,
      syncedNavidromeStars: five,
      history: [...(prior?.history ?? []), { halfStars, ratedAt: now, source: 'navidrome_import' as const }],
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationSec: track.durationSec,
      // Provider imports stay on this installation: an approximate 1-5 value must never replace an exact
      // rating made elsewhere. A pending favorite on the same record still uploads (without this rating).
      syncState: prior?.syncState === 0 ? 0 : 2,
    };
    await offlineMusicDb.ratings.put(rec);
    map.set(key, rec);
    this.emit({ profileScope, serverId: track.serverId, trackId: track.id, previousHalfStars: 0, halfStars });
    return rec;
  }

  /**
   * Sets a track's exact integer half-star rating (0..20) in Planaday, records rating history,
   * and optionally syncs an approximate 1..5 rating to Navidrome without losing local precision.
   */
  public async setRating(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>,
    halfStarsInput: number,
    opts: {
      source?: TrackRatingHistoryItem['source'];
      deliveryId?: string;
      allowHalfStarMinimum?: boolean;
      syncToNavidrome?: boolean;
      server?: NavidromeServerConfig | null;
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
      fetchImpl?: typeof fetch;
      /** Overrides the device preference for this one change. */
      ratingScope?: MusicRatingScope;
    } = {}
  ): Promise<{ record: TrackRatingRecord; navidromeSynced: boolean }> {
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeRatingKey(profileScope, track.serverId, track.id);
    const halfStars = clampHalfStars(halfStarsInput, opts.allowHalfStarMinimum ?? true);
    let navidromeSynced = false;
    const deviceId = getCachedMusicInstallationId();
    if ((opts.ratingScope ?? this.ratingScope) === 'device' && deviceId) {
      const deviceRecord = await this.setDeviceRating(profileScope, track, halfStars, deviceId, opts);
      // Separate mode never touches the shared rating; callers still receive the shared record for context.
      const shared = map.get(key);
      return {
        record: shared ?? {
          key, profileScope, serverId: track.serverId, trackId: track.id, halfStars: deviceRecord.halfStars,
          updatedAt: deviceRecord.updatedAt, history: [], ratingUnset: true,
        },
        navidromeSynced: false,
      };
    }
    const { rec, change } = await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
      const existing = await offlineMusicDb.ratings.get(key);
      if (existing && opts.deliveryId && existing.history.some(entry => entry.deliveryId === opts.deliveryId)) {
        return { rec: existing };
      }
      const now = new Date().toISOString();
      const change: TrackRatingHistoryItem = {
        previousHalfStars: existing && !existing.ratingUnset ? existing.halfStars : 0, halfStars, ratedAt: now,
        source: opts.source ?? 'planaday', deliveryId: opts.deliveryId,
        ...(deviceId ? { deviceId } : {}),
      };
      const history = [...(existing?.history ?? []), change].slice(-100);
      const rec: TrackRatingRecord = {
        ...(existing ?? {}),
        key, profileScope, serverId: track.serverId, trackId: track.id, halfStars, updatedAt: now,
        ratingUnset: false,
        syncedNavidromeStars: existing?.syncedNavidromeStars ?? null,
        history,
        title: track.title, artist: track.artist, album: track.album, durationSec: track.durationSec,
        ...localChangeStamp(profileScope, history),
      };
      await offlineMusicDb.ratings.put(rec);
      return { rec, change };
    });
    if (!change) return { record: rec, navidromeSynced: rec.syncedNavidromeStars === halfStarsToNavidromeFiveStar(rec.halfStars) };
    map.set(key, rec);
    this.emit({ profileScope, serverId: track.serverId, trackId: track.id, previousHalfStars: change.previousHalfStars ?? 0, halfStars });
    if (rec.syncState === 0) notifyRatingSyncDirty();

    if (opts.syncToNavidrome && opts.server && opts.server.id === track.serverId) {
      const approxFive = halfStarsToNavidromeFiveStar(halfStars);
      const ok = await setTrackRating(opts.server, track.id, approxFive, {
        settings: opts.settings,
        fetchImpl: opts.fetchImpl,
      }).catch(() => false);
      if (ok) {
        navidromeSynced = true;
        const updated = await offlineMusicDb.ratings.where(':id').equals(key)
          .filter(row => row.updatedAt === rec.updatedAt && row.halfStars === halfStars)
          .modify({ syncedNavidromeStars: approxFive }).catch(() => 0);
        if (updated) rec.syncedNavidromeStars = approxFive;
      }
    }

    return { record: rec, navidromeSynced };
  }

  /**
   * Adjusts a track rating by delta half-stars (e.g. +1 = +0.5★, -1 = -0.5★) for notification/keyboard shortcuts.
   */
  public async stepRating(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>,
    deltaHalfStars: number,
    opts: Parameters<MusicRatingsStore['setRating']>[3] = {}
  ): Promise<{ record: TrackRatingRecord; navidromeSynced: boolean }> {
    await this.ensureScopeLoaded(profileScope);
    const cur = this.getCachedHalfStars(profileScope, track.serverId, track.id);
    const minStar = opts.allowHalfStarMinimum ? 1 : 2;
    let target: number;
    if (cur === 0 && deltaHalfStars > 0) {
      target = minStar;
    } else {
      target = cur + deltaHalfStars;
      if (target < minStar) target = 0;
      if (target > 20) target = 20;
    }
    return this.setRating(profileScope, track, target, opts);
  }

  public async bulkSetRating(
    profileScope: string,
    tracks: Array<Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>>,
    halfStarsInput: number,
    opts: Parameters<MusicRatingsStore['setRating']>[3] = {}
  ): Promise<number> {
    if (!tracks.length) return 0;
    const map = await this.ensureScopeLoaded(profileScope);
    const halfStars = clampHalfStars(halfStarsInput, opts.allowHalfStarMinimum ?? true);
    const deviceId = getCachedMusicInstallationId();
    if ((opts.ratingScope ?? this.ratingScope) === 'device' && deviceId) {
      for (const track of tracks) await this.setDeviceRating(profileScope, track, halfStars, deviceId, { ...opts, source: 'bulk' });
      return tracks.length;
    }
    const now = new Date().toISOString();
    const toPut: TrackRatingRecord[] = [];

    for (const track of tracks) {
      const key = makeRatingKey(profileScope, track.serverId, track.id);
      const existing = map.get(key);
      const history = [
        ...(existing?.history ?? []),
        {
          previousHalfStars: existing && !existing.ratingUnset ? existing.halfStars : 0, halfStars, ratedAt: now, source: 'bulk' as const,
          ...(deviceId ? { deviceId } : {}),
        },
      ].slice(-100);
      const rec: TrackRatingRecord = {
        ...(existing ?? {}),
        key,
        profileScope,
        serverId: track.serverId,
        trackId: track.id,
        halfStars,
        ratingUnset: false,
        updatedAt: now,
        syncedNavidromeStars: existing?.syncedNavidromeStars ?? null,
        history,
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationSec: track.durationSec,
        ...localChangeStamp(profileScope, history),
      };
      toPut.push(rec);
      map.set(key, rec);
    }

    await offlineMusicDb.ratings.bulkPut(toPut);
    this.emit();
    if (toPut.some((r) => r.syncState === 0)) notifyRatingSyncDirty();

    if (opts.syncToNavidrome && opts.server) {
      const approxFive = halfStarsToNavidromeFiveStar(halfStars);
      for (const track of tracks) {
        if (track.serverId !== opts.server.id) continue;
        await setTrackRating(opts.server, track.id, approxFive, {
          settings: opts.settings,
          fetchImpl: opts.fetchImpl,
        }).catch(() => false);
      }
    }

    return toPut.length;
  }

  /**
   * Rescan resilience: if Navidrome assigns a new track ID after file rename/move,
   * recover an orphaned rating matching (serverId, normalized title+artist+album, duration ±2s).
   */
  public async tryRecoverRescannedRating(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>
  ): Promise<TrackRatingRecord | null> {
    const map = await this.ensureScopeLoaded(profileScope);
    const exactKey = makeRatingKey(profileScope, track.serverId, track.id);
    if (map.has(exactKey)) return map.get(exactKey)!;

    const norm = (s?: string) => (s || '').trim().toLowerCase();
    const tTitle = norm(track.title);
    const tArtist = norm(track.artist);
    const tAlbum = norm(track.album);
    if (!tTitle || !tArtist) return null;

    for (const candidate of map.values()) {
      if (candidate.serverId !== track.serverId) continue;
      if (
        norm(candidate.title) === tTitle &&
        norm(candidate.artist) === tArtist &&
        norm(candidate.album) === tAlbum &&
        Math.abs((candidate.durationSec ?? 0) - (track.durationSec ?? 0)) <= 2
      ) {
        const migrated: TrackRatingRecord = {
          ...candidate,
          key: exactKey,
          trackId: track.id,
          syncState: isAccountProfileScope(profileScope) && hasPlanadayRating(candidate) ? 0 : candidate.syncState ?? 2,
          syncRev: undefined,
        };
        await offlineMusicDb.ratings.put(migrated);
        map.set(exactKey, migrated);
        this.emit();
        return migrated;
      }
    }
    return null;
  }

  /**
   * Returns complete chronological rating change history across all rated songs in this profileScope.
   * Backward-compatibly derives `previousHalfStars` for entries written before v3.
   */
  public getRatingHistoryTimeline(
    profileScope: string,
    opts?: {
      fromDateIso?: string;
      toDateIso?: string;
      direction?: 'all' | 'increased' | 'decreased';
      /** Prompt 1.8: rating activity on these installations only (empty = all devices). */
      deviceMatches?: (deviceId: string) => boolean;
    }
  ): RatingHistoryTimelineEntry[] {
    const records = this.getAllCachedForScope(profileScope);
    const out: Array<RatingHistoryTimelineEntry & { _ord: number }> = [];
    let ord = 0;
    for (const rec of records) {
      let runningPrev = 0;
      const hist = rec.history ?? [];
      for (let i = 0; i < hist.length; i++) {
        const item = hist[i];
        const prev = typeof item.previousHalfStars === 'number' ? item.previousHalfStars : runningPrev;
        const delta = item.halfStars - prev;
        runningPrev = item.halfStars;
        const dt = new Date(item.ratedAt);
        const dateIso = Number.isFinite(dt.getTime())
          ? `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
          : item.ratedAt.slice(0, 10);
        if (opts?.fromDateIso && dateIso < opts.fromDateIso) continue;
        if (opts?.toDateIso && dateIso > opts.toDateIso) continue;
        if (opts?.direction === 'increased' && delta <= 0) continue;
        if (opts?.direction === 'decreased' && delta >= 0) continue;
        const deviceId = item.deviceId || 'legacy';
        if (opts?.deviceMatches && !opts.deviceMatches(deviceId)) continue;
        out.push({
          id: `${rec.key}:${i}:${item.ratedAt}`,
          serverId: rec.serverId,
          trackId: rec.trackId,
          title: rec.title || rec.trackId,
          artist: rec.artist || 'Unknown Artist',
          album: rec.album || 'Unknown Album',
          durationSec: rec.durationSec ?? 0,
          previousHalfStars: prev,
          newHalfStars: item.halfStars,
          currentHalfStars: rec.halfStars,
          deltaHalfStars: delta,
          ratedAt: item.ratedAt,
          dateIso,
          source: item.source,
          deviceId,
          _ord: ord++,
        });
      }
    }
    return out
      .sort((a, b) => b.ratedAt.localeCompare(a.ratedAt) || b._ord - a._ord)
      .map(({ _ord: _drop, ...entry }) => entry);
  }

  /**
   * Restores a song to a specific previous rating value from its history, recording a 'restore' event
   * and triggering reactive smart playlist updates.
   */
  public async restorePreviousRating(
    profileScope: string,
    serverId: string,
    trackId: string,
    targetHalfStars: number,
    opts: Parameters<MusicRatingsStore['setRating']>[3] = {}
  ): Promise<{ record: TrackRatingRecord; navidromeSynced: boolean }> {
    await this.ensureScopeLoaded(profileScope);
    const existing = this.getCachedRecord(profileScope, serverId, trackId);
    return this.setRating(
      profileScope,
      {
        serverId,
        id: trackId,
        title: existing?.title || trackId,
        artist: existing?.artist || 'Unknown Artist',
        album: existing?.album || 'Unknown Album',
        durationSec: existing?.durationSec ?? 0,
      },
      targetHalfStars,
      { ...opts, source: 'restore' }
    );
  }

  /**
   * Computes rating distribution (0.5★..10.0★), monthly average rating trend,
   * songs whose ratings increased or decreased over time, and frequently-changed ("uncertain") songs.
   */
  public getRatingTrends(profileScope: string): RatingTrendsReport {
    const records = this.getAllCachedForScope(profileScope);
    const distribution = Array.from({ length: 20 }, (_, idx) => ({
      halfStars: idx + 1,
      label: formatHalfStars(idx + 1),
      count: 0,
    }));

    let ratedCount = 0;
    let sumHalfStars = 0;
    const risers: RatingShiftItem[] = [];
    const fallers: RatingShiftItem[] = [];
    const uncertain: RatingShiftItem[] = [];
    const monthlyMap = new Map<string, { sum: number; count: number; changes: number }>();

    for (const rec of records) {
      if (rec.halfStars > 0 && rec.halfStars <= 20) {
        ratedCount++;
        sumHalfStars += rec.halfStars;
        distribution[rec.halfStars - 1].count++;
      }

      const hist = rec.history ?? [];
      for (const h of hist) {
        const mk = h.ratedAt.slice(0, 7);
        if (mk.length === 7) {
          const cur = monthlyMap.get(mk) ?? { sum: 0, count: 0, changes: 0 };
          cur.changes++;
          if (h.halfStars > 0) {
            cur.sum += h.halfStars;
            cur.count++;
          }
          monthlyMap.set(mk, cur);
        }
      }

      if (hist.length >= 2) {
        const firstRated = hist.find((h) => h.halfStars > 0) ?? hist[0];
        const latest = hist[hist.length - 1];
        const netDelta = latest.halfStars - firstRated.halfStars;
        const item: RatingShiftItem = {
          serverId: rec.serverId,
          trackId: rec.trackId,
          title: rec.title || rec.trackId,
          artist: rec.artist || 'Unknown Artist',
          album: rec.album || 'Unknown Album',
          firstHalfStars: firstRated.halfStars,
          currentHalfStars: rec.halfStars,
          netDeltaHalfStars: netDelta,
          changeCount: hist.length,
          lastRatedAt: rec.updatedAt,
        };
        if (netDelta > 0) risers.push(item);
        else if (netDelta < 0) fallers.push(item);
        if (hist.length >= 3 || (rec.halfStars >= 8 && rec.halfStars <= 13)) {
          uncertain.push(item);
        }
      }
    }

    risers.sort((a, b) => b.netDeltaHalfStars - a.netDeltaHalfStars || b.currentHalfStars - a.currentHalfStars);
    fallers.sort((a, b) => a.netDeltaHalfStars - b.netDeltaHalfStars || a.currentHalfStars - b.currentHalfStars);
    uncertain.sort((a, b) => b.changeCount - a.changeCount || b.lastRatedAt.localeCompare(a.lastRatedAt));

    const monthlyTrend = Array.from(monthlyMap.entries())
      .map(([monthKey, v]) => ({
        monthKey,
        avgHalfStars: v.count > 0 ? Math.round((v.sum / v.count) * 10) / 10 : 0,
        changesCount: v.changes,
      }))
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey));

    return {
      ratedCount,
      avgHalfStars: ratedCount > 0 ? Math.round((sumHalfStars / ratedCount) * 10) / 10 : 0,
      distribution,
      monthlyTrend,
      risers,
      fallers,
      uncertain,
    };
  }

  /** Prompt 1.8: writes this installation's separate rating. The shared account rating is never changed. */
  private async setDeviceRating(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>,
    halfStars: number,
    deviceId: string,
    opts: { source?: TrackRatingHistoryItem['source']; deliveryId?: string } = {}
  ): Promise<DeviceTrackRatingRecord> {
    await this.ensureScopeLoaded(profileScope);
    const key = makeDeviceRatingKey(profileScope, track.serverId, track.id, deviceId);
    const rec = await offlineMusicDb.transaction('rw', offlineMusicDb.deviceRatings, async () => {
      const existing = await offlineMusicDb.deviceRatings.get(key);
      if (existing && opts.deliveryId && existing.history.some((entry) => entry.deliveryId === opts.deliveryId)) return existing;
      const now = new Date();
      const next: DeviceTrackRatingRecord = {
        ...(existing ?? {}),
        key,
        profileScope,
        serverId: track.serverId,
        trackId: track.id,
        deviceId,
        halfStars,
        changedAtMs: now.getTime(),
        updatedAt: now.toISOString(),
        history: [
          ...(existing?.history ?? []),
          { previousHalfStars: existing?.halfStars ?? 0, halfStars, ratedAt: now.toISOString(), source: opts.source ?? 'planaday', deliveryId: opts.deliveryId, deviceId },
        ].slice(-100),
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationSec: track.durationSec,
        syncState: isAccountProfileScope(profileScope) ? 0 : 2,
      };
      await offlineMusicDb.deviceRatings.put(next);
      return next;
    });
    let deviceMap = this.deviceCacheByScope.get(profileScope);
    if (!deviceMap) {
      deviceMap = new Map();
      this.deviceCacheByScope.set(profileScope, deviceMap);
    }
    const previous = deviceMap.get(key)?.halfStars ?? 0;
    deviceMap.set(key, rec);
    this.emit({ profileScope, serverId: track.serverId, trackId: track.id, previousHalfStars: previous, halfStars: rec.halfStars });
    if (rec.syncState === 0) notifyRatingSyncDirty();
    return rec;
  }

  /**
   * Prompt 1.8: favorites. Navidrome stars stay the provider's favorite list; Planaday records the exact change
   * time and installation so an offline change survives, reaches other devices and is replayed to Navidrome.
   */
  public async setFavorite(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title' | 'artist' | 'album' | 'durationSec'>,
    favorite: boolean,
    opts: {
      server?: NavidromeServerConfig | null;
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
      fetchImpl?: typeof fetch;
    } = {}
  ): Promise<{ record: TrackRatingRecord; providerSynced: boolean }> {
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeRatingKey(profileScope, track.serverId, track.id);
    const deviceId = getCachedMusicInstallationId() ?? undefined;
    const now = new Date();
    const rec = await offlineMusicDb.transaction('rw', offlineMusicDb.ratings, async () => {
      const existing = await offlineMusicDb.ratings.get(key);
      const next: TrackRatingRecord = {
        ...(existing ?? {
          key, profileScope, serverId: track.serverId, trackId: track.id, halfStars: 0, ratingUnset: true, history: [],
          syncedNavidromeStars: null,
        }),
        updatedAt: now.toISOString(),
        title: track.title, artist: track.artist, album: track.album, durationSec: track.durationSec,
        favorite,
        favoriteChangedAtMs: now.getTime(),
        favoriteChangedByDeviceId: deviceId,
        favoritePendingProvider: true,
        syncState: isAccountProfileScope(profileScope) ? 0 : 2,
      };
      await offlineMusicDb.ratings.put(next);
      return next;
    });
    map.set(key, rec);
    this.emit();
    if (rec.syncState === 0) notifyRatingSyncDirty();
    let providerSynced = false;
    if (opts.server && opts.server.id === track.serverId) {
      providerSynced = await toggleTrackStar(opts.server, track.id, favorite, { settings: opts.settings, fetchImpl: opts.fetchImpl }).catch(() => false);
      if (providerSynced) await this.markFavoriteDelivered(profileScope, key, rec.favoriteChangedAtMs!);
    }
    return { record: map.get(key) ?? rec, providerSynced };
  }

  /** Clears the provider retry flag only if no newer favorite change happened meanwhile. */
  public async markFavoriteDelivered(profileScope: string, key: string, changedAtMs: number): Promise<void> {
    await offlineMusicDb.ratings.where(':id').equals(key)
      .filter((row) => row.favoriteChangedAtMs === changedAtMs)
      .modify({ favoritePendingProvider: false }).catch(() => 0);
    const cached = this.cacheByScope.get(profileScope)?.get(key);
    if (cached && cached.favoriteChangedAtMs === changedAtMs) cached.favoritePendingProvider = false;
  }

  /** Favorite changes made on this installation that Navidrome has not confirmed yet. */
  public async listPendingProviderFavorites(profileScope: string): Promise<TrackRatingRecord[]> {
    const rows = await offlineMusicDb.ratings.where('profileScope').equals(profileScope).toArray();
    const local = getCachedMusicInstallationId();
    return rows.filter((r) => r.favoritePendingProvider && typeof r.favorite === 'boolean' && (!r.favoriteChangedByDeviceId || r.favoriteChangedByDeviceId === local));
  }

  public __resetForTests(): void {
    this.cacheByScope.clear();
    this.deviceCacheByScope.clear();
    this.ratingScope = 'shared';
    this.version = 0;
  }
}

export const musicRatings = new MusicRatingsStore();
