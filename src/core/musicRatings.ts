// Authoritative 10-Star Half-Step Music Rating System for Planaday
// - Stores ratings strictly as exact integer half-star units (0..20):
//   0 = unrated, 1 = 0.5★ (optional), 2 = 1.0★, 3 = 1.5★, ... , 19 = 9.5★, 20 = 10.0★.
// - Scoped strictly by `${profileScope}:${serverId}:${trackId}` for multi-user/family isolation.
// - Never lets Navidrome 1..5 whole-star metadata refreshes overwrite Planaday's precise half-star rating!
// - Optionally syncs approximate 1..5 rating to Navidrome without losing local half-star precision.
// - Emits immediate change events so rating-based smart playlists & stats update reactively.

import { setTrackRating, type NavidromeTrack } from './navidrome';
import {
  offlineMusicDb,
  type TrackRatingHistoryItem,
  type TrackRatingRecord,
} from './offlineMusic';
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

class MusicRatingsStore {
  private cacheByScope = new Map<string, Map<string, TrackRatingRecord>>();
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
    const rows = await offlineMusicDb.ratings.where('profileScope').equals(profileScope).toArray();
    const map = new Map<string, TrackRatingRecord>();
    for (const row of rows) map.set(row.key, row);
    this.cacheByScope.set(profileScope, map);
    this.emit();
    return map;
  }

  public getCachedHalfStars(profileScope: string, serverId: string, trackId: string): number {
    const map = this.cacheByScope.get(profileScope);
    if (!map) return 0;
    return map.get(makeRatingKey(profileScope, serverId, trackId))?.halfStars ?? 0;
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
    const rec = this.getCachedRecord(profileScope, track.serverId, track.id);
    if (rec) return rec.halfStars; // Even explicit 0 (cleared) in Planaday stays authoritative!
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
    if (map.has(key)) return map.get(key)!; // Authoritative Planaday record exists — NEVER overwrite!

    const halfStars = navidromeFiveStarToHalfStars(five);
    const now = new Date().toISOString();
    const rec: TrackRatingRecord = {
      key,
      profileScope,
      serverId: track.serverId,
      trackId: track.id,
      halfStars,
      updatedAt: now,
      syncedNavidromeStars: five,
      history: [{ halfStars, ratedAt: now, source: 'navidrome_import' }],
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationSec: track.durationSec,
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
      allowHalfStarMinimum?: boolean;
      syncToNavidrome?: boolean;
      server?: NavidromeServerConfig | null;
      settings?: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken'> | null;
      fetchImpl?: typeof fetch;
    } = {}
  ): Promise<{ record: TrackRatingRecord; navidromeSynced: boolean }> {
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeRatingKey(profileScope, track.serverId, track.id);
    const existing = map.get(key);
    const previousHalfStars = existing?.halfStars ?? 0;
    const halfStars = clampHalfStars(halfStarsInput, opts.allowHalfStarMinimum ?? true);
    const now = new Date().toISOString();

    const nextHistory = [
      ...(existing?.history ?? []),
      { halfStars, ratedAt: now, source: opts.source ?? 'planaday' as const },
    ].slice(-50);

    let syncedNavidromeStars = existing?.syncedNavidromeStars ?? null;
    let navidromeSynced = false;

    const rec: TrackRatingRecord = {
      key,
      profileScope,
      serverId: track.serverId,
      trackId: track.id,
      halfStars,
      updatedAt: now,
      syncedNavidromeStars,
      history: nextHistory,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationSec: track.durationSec,
    };

    // Persist authoritative Planaday rating immediately before any network call
    await offlineMusicDb.ratings.put(rec);
    map.set(key, rec);
    this.emit({ profileScope, serverId: track.serverId, trackId: track.id, previousHalfStars, halfStars });

    if (opts.syncToNavidrome && opts.server && opts.server.id === track.serverId) {
      const approxFive = halfStarsToNavidromeFiveStar(halfStars);
      const ok = await setTrackRating(opts.server, track.id, approxFive, {
        settings: opts.settings,
        fetchImpl: opts.fetchImpl,
      }).catch(() => false);
      if (ok) {
        navidromeSynced = true;
        syncedNavidromeStars = approxFive;
        rec.syncedNavidromeStars = approxFive;
        await offlineMusicDb.ratings.put(rec).catch(() => undefined);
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
    const now = new Date().toISOString();
    const toPut: TrackRatingRecord[] = [];

    for (const track of tracks) {
      const key = makeRatingKey(profileScope, track.serverId, track.id);
      const existing = map.get(key);
      const rec: TrackRatingRecord = {
        key,
        profileScope,
        serverId: track.serverId,
        trackId: track.id,
        halfStars,
        updatedAt: now,
        syncedNavidromeStars: existing?.syncedNavidromeStars ?? null,
        history: [...(existing?.history ?? []), { halfStars, ratedAt: now, source: 'bulk' as const }].slice(-50),
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationSec: track.durationSec,
      };
      toPut.push(rec);
      map.set(key, rec);
    }

    await offlineMusicDb.ratings.bulkPut(toPut);
    this.emit();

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
        const migrated: TrackRatingRecord = { ...candidate, key: exactKey, trackId: track.id };
        await offlineMusicDb.ratings.put(migrated);
        map.set(exactKey, migrated);
        this.emit();
        return migrated;
      }
    }
    return null;
  }

  public __resetForTests(): void {
    this.cacheByScope.clear();
    this.version = 0;
  }
}

export const musicRatings = new MusicRatingsStore();
