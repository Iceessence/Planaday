// Accurate Playback-Event Tracking & Comprehensive Listening Analytics Engine for Planaday Music
// - Shared state machine for Desktop/Web Audio and Native Android Media3 playback.
// - Tracks actual wall-clock playback duration AND disjoint unique song coverage segments [start, end]:
//   * Paused time = 0s
//   * Buffering time = 0s
//   * Forward seeks do NOT count skipped audio as heard
//   * Replaying a section increases actual listened duration while keeping unique coverage <= 100%
//   * Auto-advancement / track end is counted as completion, NEVER as a skip
//   * Manual skip before completion threshold is classified as early_skip or late_skip
// - Crash-safe periodic checkpointing (every 15s, on pause, and on visibilitychange/pagehide) without hammering IndexedDB every second.
// - O(1) incremental per-track pre-aggregation on session finalization, plus fast multi-dimensional dashboards & Annual Wrapped Review.
// - Clearly distinguishes Planaday-measured stats from imported historical Navidrome play counts (never inventing history!).

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { NavidromeTrack } from './navidrome';
import {
  describeLegacyEventAttribution,
  isAccountProfileScope,
  isLegacyPlatformDeviceId,
  offlineMusicDb,
  platformOfLegacyDeviceId,
  type ActiveSessionCheckpoint,
  type LibraryGrowthSnapshotRecord,
  type ListeningHistoryEntry,
  type ListeningSessionEvent,
  type OfflineTrackRecord,
  type TrackListeningStatsRecord,
} from './offlineMusic';
import { musicRatings, type RatingHistoryTimelineEntry } from './musicRatings';
import { getCachedMusicInstallationId, getCurrentMusicPlatform, getLocalInstallationIds, resolveMusicInstallationId } from './musicDeviceIdentity';
import type { MusicStatsThresholds } from './types';
import { createArtistAttribution, loadArtistAttribution, type ArtistAttribution } from './musicArtistAttribution';
import type { ArtistCreditPolicy, ArtistRoleView } from './musicArtistCredits';

export const DEFAULT_STATS_THRESHOLDS: MusicStatsThresholds = {
  qualifiedPlayMinSec: 30,
  qualifiedPlayMinPct: 50,
  completedMinPct: 80,
  earlySkipMaxPct: 20,
  earlySkipMaxSec: 30,
};

export function makeStatsKey(profileScope: string, serverId: string, trackId: string): string {
  return `${profileScope}:${serverId}:${trackId}`;
}

/**
 * Prompt 1.8 (MUSIC-SYNC-001): adds exactly one finalized event to a track's derived totals. Used for events received
 * from other installations and for the one-time history backfill; callers insert the event and update the totals in
 * the same transaction only when the event ID was absent, so no event is ever counted twice.
 */
export function accumulateTrackStats(
  key: string,
  prev: TrackListeningStatsRecord | undefined,
  ev: ListeningSessionEvent
): TrackListeningStatsRecord {
  return {
    key,
    profileScope: ev.profileScope,
    serverId: ev.serverId,
    trackId: ev.trackId,
    title: ev.title || prev?.title || '',
    artist: ev.artist || prev?.artist || '',
    albumArtist: ev.albumArtist || ev.artist || prev?.albumArtist,
    album: ev.album || prev?.album || '',
    albumId: ev.albumId ?? prev?.albumId,
    artistId: ev.artistId ?? prev?.artistId,
    genre: ev.genre ?? prev?.genre,
    year: ev.year ?? prev?.year,
    durationSec: ev.durationSec || prev?.durationSec || 0,
    totalStarts: (prev?.totalStarts ?? 0) + 1,
    qualifiedPlays: (prev?.qualifiedPlays ?? 0) + (ev.qualifiedPlay ? 1 : 0),
    completedPlays: (prev?.completedPlays ?? 0) + (ev.completedPlay ? 1 : 0),
    partialPlays: (prev?.partialPlays ?? 0) + (!ev.completedPlay ? 1 : 0),
    totalListenedSec: Math.round(((prev?.totalListenedSec ?? 0) + ev.listenedSec) * 10) / 10,
    skipCount: (prev?.skipCount ?? 0) + (ev.skipped ? 1 : 0),
    earlySkipCount: (prev?.earlySkipCount ?? 0) + (ev.earlySkip ? 1 : 0),
    lateSkipCount: (prev?.lateSkipCount ?? 0) + (ev.lateSkip ? 1 : 0),
    sumCoveragePct: Math.round(((prev?.sumCoveragePct ?? 0) + ev.uniqueCoveragePct) * 10) / 10,
    repeatCount: (prev?.repeatCount ?? 0) + (ev.isRepeat ? 1 : 0),
    uniqueSessions: (prev?.uniqueSessions ?? 0) + 1,
    firstPlayedAt: prev?.firstPlayedAt && prev.firstPlayedAt < ev.startedAt ? prev.firstPlayedAt : ev.startedAt,
    lastPlayedAt: prev?.lastPlayedAt && prev.lastPlayedAt > ev.endedAt ? prev.lastPlayedAt : ev.endedAt,
    offlinePlays: (prev?.offlinePlays ?? 0) + (ev.offline ? 1 : 0),
    streamedPlays: (prev?.streamedPlays ?? 0) + (!ev.offline ? 1 : 0),
    // Provider play counts stay a separate, labelled baseline and are never added to measured plays.
    importedNavidromePlayCount: prev?.importedNavidromePlayCount ?? 0,
    updatedAt: prev?.updatedAt && prev.updatedAt > ev.endedAt ? prev.updatedAt : ev.endedAt,
  };
}

export function getLocalDateIso(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Prompt 1.8 (MUSIC-SYNC-001): the stable installation ID once known. The platform-only identifiers below are
 * only a fallback before settings load; such events are re-attributed to the installation when committed.
 */
export function getCurrentDeviceId(): string {
  const installation = getCachedMusicInstallationId();
  if (installation) return installation;
  return getLegacyPlatformDeviceId();
}

export function getLegacyPlatformDeviceId(): string {
  if (typeof window === 'undefined') return 'node_test_device';
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  if (cap?.isNativePlatform?.()) return `android_${cap.getPlatform?.() || 'device'}`;
  const desk = (window as unknown as { dayplanaDesktop?: unknown }).dayplanaDesktop;
  if (desk) return 'windows_desktop';
  return 'web_browser';
}

/**
 * Merges overlapping or adjacent [start, end] playback coverage segments so repeated
 * playback of the same passage never causes unique song coverage to exceed 100%.
 */
export function mergeCoverageSegments(segments: Array<[number, number]>, durationSec: number): Array<[number, number]> {
  const maxDur = Math.max(0, durationSec || 0);
  const cleaned = segments
    .map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.max(a, b)] as [number, number])
    .map(([a, b]) => (maxDur > 0 ? [Math.min(a, maxDur), Math.min(b, maxDur)] as [number, number] : [a, b] as [number, number]))
    .filter(([a, b]) => b - a > 0.05)
    .sort((x, y) => x[0] - y[0]);

  if (!cleaned.length) return [];
  const merged: Array<[number, number]> = [cleaned[0]];
  for (let i = 1; i < cleaned.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = cleaned[i];
    if (cur[0] <= prev[1] + 0.5) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  return merged;
}

export function computeUniqueCoveredSeconds(segments: Array<[number, number]>, durationSec: number): number {
  const merged = mergeCoverageSegments(segments, durationSec);
  const sum = merged.reduce((acc, [a, b]) => acc + (b - a), 0);
  return durationSec > 0 ? Math.min(durationSec, sum) : sum;
}

export function computeUniqueCoveragePct(segments: Array<[number, number]>, durationSec: number): number {
  if (!durationSec || durationSec <= 0) return 0;
  const covered = computeUniqueCoveredSeconds(segments, durationSec);
  return Math.max(0, Math.min(100, (covered / durationSec) * 100));
}

export interface ComputedTrackMetrics {
  key: string;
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
  totalMinutesListened: number;
  totalHoursListened: number;
  skipCount: number;
  earlySkipCount: number;
  lateSkipCount: number;
  avgListeningSec: number;
  avgPlayedPct: number;
  completionPct: number;
  skipPct: number;
  repeatCount: number;
  uniqueSessions: number;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  daysSinceLastPlayed: number | null;
  listeningFrequencyPerMonth: number;
  ratingHalfStars: number;
  offlinePlays: number;
  streamedPlays: number;
  importedNavidromePlayCount: number;
}

export function deriveTrackMetrics(
  rec: TrackListeningStatsRecord,
  ratingHalfStars = 0,
  nowMs = Date.now()
): ComputedTrackMetrics {
  const starts = Math.max(0, rec.totalStarts);
  const avgListeningSec = starts > 0 ? rec.totalListenedSec / starts : 0;
  const avgPlayedPct = starts > 0 ? Math.min(100, rec.sumCoveragePct / starts) : 0;
  const completionPct = starts > 0 ? Math.min(100, (rec.completedPlays / starts) * 100) : 0;
  const skipPct = starts > 0 ? Math.min(100, (rec.skipCount / starts) * 100) : 0;
  const lastMs = rec.lastPlayedAt ? Date.parse(rec.lastPlayedAt) : NaN;
  const firstMs = rec.firstPlayedAt ? Date.parse(rec.firstPlayedAt) : NaN;
  const daysSinceLastPlayed = Number.isFinite(lastMs) ? Math.max(0, Math.floor((nowMs - lastMs) / 86_400_000)) : null;
  const spanMonths = Number.isFinite(firstMs) ? Math.max(1, (nowMs - firstMs) / (30 * 86_400_000)) : 1;
  const listeningFrequencyPerMonth = rec.qualifiedPlays / spanMonths;

  return {
    key: rec.key,
    serverId: rec.serverId,
    trackId: rec.trackId,
    title: rec.title,
    artist: rec.artist,
    albumArtist: rec.albumArtist,
    album: rec.album,
    albumId: rec.albumId,
    artistId: rec.artistId,
    genre: rec.genre,
    year: rec.year,
    durationSec: rec.durationSec,
    totalStarts: starts,
    qualifiedPlays: rec.qualifiedPlays,
    completedPlays: rec.completedPlays,
    partialPlays: rec.partialPlays,
    totalListenedSec: rec.totalListenedSec,
    totalMinutesListened: rec.totalListenedSec / 60,
    totalHoursListened: rec.totalListenedSec / 3600,
    skipCount: rec.skipCount,
    earlySkipCount: rec.earlySkipCount,
    lateSkipCount: rec.lateSkipCount,
    avgListeningSec,
    avgPlayedPct,
    completionPct,
    skipPct,
    repeatCount: rec.repeatCount,
    uniqueSessions: rec.uniqueSessions,
    firstPlayedAt: rec.firstPlayedAt,
    lastPlayedAt: rec.lastPlayedAt,
    daysSinceLastPlayed,
    listeningFrequencyPerMonth,
    ratingHalfStars,
    offlinePlays: rec.offlinePlays,
    streamedPlays: rec.streamedPlays,
    importedNavidromePlayCount: rec.importedNavidromePlayCount,
  };
}

interface LiveSession {
  sessionId: string;
  sessionGroupId: string;
  profileScope: string;
  serverId: string;
  track: NavidromeTrack;
  deviceId: string;
  offline: boolean;
  playlistId?: string;
  playlistName?: string;
  queueSource?: ListeningSessionEvent['queueSource'];
  startedAtIso: string;
  startedAtMs: number;
  lastWallMs: number | null; // null while paused or buffering!
  lastTrackPosSec: number;
  listenedSec: number;
  segments: Array<[number, number]>;
  isPlaying: boolean;
  isBuffering: boolean;
  speed: number;
  isRepeat: boolean;
  source: 'planaday_web' | 'planaday_android_media3';
  lastCheckpointMs: number;
  finalized: boolean;
}

class MusicAnalyticsTracker {
  private active: LiveSession | null = null;
  private lastFinishedTrackKey: string | null = null;
  private activeSessionGroupId: string | null = null;
  private lastSessionEndMs = 0;
  private statsCacheByScope = new Map<string, Map<string, TrackListeningStatsRecord>>();
  private listeners = new Set<() => void>();
  private version = 0;
  private thresholds: MusicStatsThresholds = { ...DEFAULT_STATS_THRESHOLDS };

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

  public setThresholds(thresholds?: Partial<MusicStatsThresholds> | null): void {
    this.thresholds = { ...DEFAULT_STATS_THRESHOLDS, ...(thresholds ?? {}) };
  }

  public getThresholds(): MusicStatsThresholds {
    return this.thresholds;
  }

  public async ensureScopeLoaded(profileScope: string): Promise<Map<string, TrackListeningStatsRecord>> {
    const cached = this.statsCacheByScope.get(profileScope);
    if (cached) return cached;
    const rows = await offlineMusicDb.trackStats.where('profileScope').equals(profileScope).toArray();
    const map = new Map<string, TrackListeningStatsRecord>();
    for (const r of rows) map.set(r.key, r);
    this.statsCacheByScope.set(profileScope, map);
    // Recover any unfinished crash checkpoint cleanly on first load
    await this.recoverCrashCheckpoint(profileScope);
    this.emit();
    return map;
  }

  public getCachedStats(profileScope: string, serverId: string, trackId: string): TrackListeningStatsRecord | null {
    return this.statsCacheByScope.get(profileScope)?.get(makeStatsKey(profileScope, serverId, trackId)) ?? null;
  }

  public getAllCachedStats(profileScope: string): TrackListeningStatsRecord[] {
    const map = this.statsCacheByScope.get(profileScope);
    return map ? Array.from(map.values()) : [];
  }

  public getActiveSessionSnapshot(): { sessionId: string; trackId: string; listenedSec: number; uniqueCoveragePct: number } | null {
    if (!this.active) return null;
    const dur = this.active.track.durationSec || 0;
    return {
      sessionId: this.active.sessionId,
      trackId: this.active.track.id,
      listenedSec: this.active.listenedSec,
      uniqueCoveragePct: computeUniqueCoveragePct(this.active.segments, dur),
    };
  }

  /**
   * Begins tracking a new track playback session. Finalizes any prior session first.
   */
  private sessionStart = 0;

  public cancelPendingSessionStart(): void {
    this.sessionStart++;
  }

  public async startTrackSession(opts: {
    profileScope: string;
    track: NavidromeTrack;
    offline: boolean;
    startPositionSec: number;
    playing: boolean;
    speed?: number;
    playlistId?: string;
    playlistName?: string;
    queueSource?: ListeningSessionEvent['queueSource'];
    source: 'planaday_web' | 'planaday_android_media3';
    previousEndReason?: 'manual_skip' | 'auto_ended' | 'replaced' | 'stopped';
    nowMs?: number;
  }): Promise<void> {
    const start = ++this.sessionStart;
    const nowMs = opts.nowMs ?? Date.now();
    const trackKey = makeStatsKey(opts.profileScope, opts.track.serverId, opts.track.id);

    if (this.active && !this.active.finalized) {
      await this.finalizeActiveSession(opts.previousEndReason ?? 'replaced', nowMs);
    }
    if (start !== this.sessionStart) return;

    // Group continuous tracks played within 30 minutes into one listening session
    if (!this.activeSessionGroupId || nowMs - this.lastSessionEndMs > 30 * 60_000) {
      this.activeSessionGroupId = `grp_${opts.profileScope}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    }
    this.lastSessionEndMs = nowMs;

    const isRepeat = this.lastFinishedTrackKey === trackKey;
    const sessionId = `ms_${opts.profileScope}_${opts.track.serverId}_${opts.track.id}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const pos = Math.max(0, opts.startPositionSec || 0);

    this.active = {
      sessionId,
      sessionGroupId: this.activeSessionGroupId,
      profileScope: opts.profileScope,
      serverId: opts.track.serverId,
      track: opts.track,
      deviceId: getCurrentDeviceId(),
      offline: opts.offline,
      playlistId: opts.playlistId,
      playlistName: opts.playlistName,
      queueSource: opts.queueSource,
      startedAtIso: new Date(nowMs).toISOString(),
      startedAtMs: nowMs,
      lastWallMs: opts.playing ? nowMs : null,
      lastTrackPosSec: pos,
      listenedSec: 0,
      segments: [],
      isPlaying: opts.playing,
      isBuffering: false,
      speed: opts.speed ?? 1.0,
      isRepeat,
      source: opts.source,
      lastCheckpointMs: nowMs,
      finalized: false,
    };

    // Update imported Navidrome play count metadata lazily (distinct from Planaday-measured plays)
    if ((opts.track.playCount ?? 0) > 0) {
      void this.recordImportedNavidromeCount(opts.profileScope, opts.track);
    }
  }

  /**
   * Called on playback state changes (play / pause / buffering / speed).
   * Strictly ensures paused and buffering intervals contribute 0.0 seconds!
   */
  public onPlaybackStateChange(opts: {
    playing: boolean;
    buffering: boolean;
    positionSec: number;
    durationSec?: number;
    speed?: number;
    nowMs?: number;
  }): void {
    const s = this.active;
    if (!s || s.finalized) return;
    const nowMs = opts.nowMs ?? Date.now();
    if (opts.durationSec && opts.durationSec > 0) {
      s.track = { ...s.track, durationSec: opts.durationSec };
    }
    if (opts.speed && opts.speed > 0) s.speed = opts.speed;

    // Accrue elapsed listening time ONLY if we were actively playing & not buffering before this transition
    if (s.isPlaying && !s.isBuffering && s.lastWallMs !== null) {
      this.accrueDelta(s, opts.positionSec, nowMs);
    } else {
      s.lastTrackPosSec = Math.max(0, opts.positionSec);
    }

    s.isPlaying = opts.playing;
    s.isBuffering = opts.buffering;
    s.lastWallMs = opts.playing && !opts.buffering ? nowMs : null;

    if (!opts.playing) {
      void this.writeCheckpoint(s, nowMs);
    }
  }

  /**
   * Called on periodic progress updates (timeupdate / native poll).
   * Detects forward seeks and backward replays accurately without writing to IndexedDB every second!
   */
  public onProgressTick(positionSec: number, durationSec?: number, nowMs = Date.now()): void {
    const s = this.active;
    if (!s || s.finalized) return;
    if (durationSec && durationSec > 0 && s.track.durationSec !== durationSec) {
      s.track = { ...s.track, durationSec };
    }
    if (!s.isPlaying || s.isBuffering) {
      s.lastTrackPosSec = Math.max(0, positionSec);
      s.lastWallMs = null;
      return;
    }
    if (s.lastWallMs === null) {
      s.lastWallMs = nowMs;
      s.lastTrackPosSec = Math.max(0, positionSec);
      return;
    }

    this.accrueDelta(s, positionSec, nowMs);

    // Crash-safe checkpoint every 15 seconds (NOT every second!)
    if (nowMs - s.lastCheckpointMs >= 15_000 && s.listenedSec >= 2) {
      void this.writeCheckpoint(s, nowMs);
    }
  }

  /**
   * Called explicitly when user seeks so skipped regions are NEVER counted as heard!
   */
  public onExplicitSeek(fromSec: number, toSec: number, nowMs = Date.now()): void {
    const s = this.active;
    if (!s || s.finalized) return;
    if (s.isPlaying && !s.isBuffering && s.lastWallMs !== null) {
      // Flush tiny natural progression up to `fromSec` only if plausible
      const wallElapsedSec = Math.max(0, (nowMs - s.lastWallMs) / 1000);
      const posDelta = fromSec - s.lastTrackPosSec;
      if (posDelta > 0 && posDelta <= wallElapsedSec * s.speed + 2.0) {
        s.listenedSec += Math.min(wallElapsedSec, posDelta / Math.max(0.5, s.speed));
        s.segments.push([s.lastTrackPosSec, fromSec]);
        s.segments = mergeCoverageSegments(s.segments, s.track.durationSec);
      }
    }
    s.lastTrackPosSec = Math.max(0, toSec);
    s.lastWallMs = s.isPlaying && !s.isBuffering ? nowMs : null;
  }

  private accrueDelta(s: LiveSession, newPosSec: number, nowMs: number): void {
    if (s.lastWallMs === null) return;
    const wallElapsedSec = Math.max(0, (nowMs - s.lastWallMs) / 1000);
    s.lastWallMs = nowMs;

    const cleanPos = Math.max(0, newPosSec);
    const posDelta = cleanPos - s.lastTrackPosSec;

    if (wallElapsedSec <= 0.02) {
      s.lastTrackPosSec = cleanPos;
      return;
    }

    // Clamp excessive wall gaps (e.g. device sleep without pause event) to reasonable continuity
    const maxExpectedPosAdvance = wallElapsedSec * Math.max(0.5, s.speed) + 2.5;

    if (posDelta > 0 && posDelta <= maxExpectedPosAdvance) {
      // Continuous forward playback: count exact heard audio!
      const heardAudioSec = Math.min(posDelta, wallElapsedSec * Math.max(0.5, s.speed) + 0.5);
      s.listenedSec += Math.min(wallElapsedSec, heardAudioSec / Math.max(0.5, s.speed));
      s.segments.push([s.lastTrackPosSec, cleanPos]);
      s.segments = mergeCoverageSegments(s.segments, s.track.durationSec);
    } else if (posDelta < -1.0) {
      // User scrubbed backward to replay a section: do NOT add jumped gap; future ticks will accrue the replayed audio
      // (increasing listenedSec while mergeCoverageSegments caps unique coverage <= 100%)
    } else if (posDelta > maxExpectedPosAdvance) {
      // Forward seek detected: NEVER count skipped audio as heard!
    }

    s.lastTrackPosSec = cleanPos;
  }

  public async checkpointNow(nowMs = Date.now()): Promise<void> {
    const s = this.active;
    if (!s || s.finalized || s.listenedSec < 1) return;
    await this.writeCheckpoint(s, nowMs);
  }

  private async writeCheckpoint(s: LiveSession, nowMs: number): Promise<void> {
    s.lastCheckpointMs = nowMs;
    const cp: ActiveSessionCheckpoint = {
      id: `active_session_${s.profileScope}`,
      sessionId: s.sessionId,
      profileScope: s.profileScope,
      serverId: s.serverId,
      track: s.track,
      deviceId: s.deviceId,
      offline: s.offline,
      playlistId: s.playlistId,
      playlistName: s.playlistName,
      queueSource: s.queueSource,
      sessionGroupId: s.sessionGroupId,
      startedAt: s.startedAtIso,
      lastCheckpointAt: new Date(nowMs).toISOString(),
      listenedSec: s.listenedSec,
      segments: mergeCoverageSegments(s.segments, s.track.durationSec),
      lastPosSec: s.lastTrackPosSec,
      isRepeat: s.isRepeat,
      source: s.source,
    };
    await offlineMusicDb.activeSessions.put(cp).catch(() => undefined);
  }

  private async recoverCrashCheckpoint(profileScope: string): Promise<void> {
    try {
      const cp = await offlineMusicDb.activeSessions.get(`active_session_${profileScope}`);
      if (!cp) return;
      await offlineMusicDb.activeSessions.delete(cp.id);
      if (cp.listenedSec < 3) return;
      await this.commitFinalizedEvent({
        sessionId: cp.sessionId,
        profileScope: cp.profileScope,
        track: cp.track,
        deviceId: cp.deviceId,
        offline: cp.offline,
        playlistId: cp.playlistId,
        playlistName: cp.playlistName,
        queueSource: cp.queueSource,
        sessionGroupId: cp.sessionGroupId,
        startedAtIso: cp.startedAt,
        endedAtIso: cp.lastCheckpointAt,
        listenedSec: cp.listenedSec,
        segments: cp.segments,
        endReason: 'crash_recovery',
        isRepeat: cp.isRepeat,
        source: cp.source,
      });
    } catch {
      // non-fatal
    }
  }

  /**
   * Ingests native Android background listening telemetry recorded while WebView was suspended/killed.
   * Deduplicated by deterministic native session ID so stats are never inflated!
   */
  public async ingestNativeBackgroundEvent(ev: {
    sessionId: string;
    profileScope: string;
    track: NavidromeTrack;
    listenedSec: number;
    uniqueCoveredSec?: number;
    segments?: Array<[number, number]>;
    completed: boolean;
    manualSkip: boolean;
    offline: boolean;
    startedAtIso: string;
    endedAtIso: string;
    interrupted?: boolean;
    isRepeat?: boolean;
    playlistId?: string;
    playlistName?: string;
    queueSource?: ListeningSessionEvent['queueSource'];
  }): Promise<void> {
    if (!ev.sessionId || ev.listenedSec <= 0) return;
    const dur = Math.max(1, ev.track.durationSec || 1);
    const covEnd = Math.min(dur, Math.max(0, ev.uniqueCoveredSec ?? 0));
    await this.commitFinalizedEvent({
      sessionId: ev.sessionId,
      profileScope: ev.profileScope,
      track: ev.track,
      deviceId: getCurrentDeviceId(),
      offline: ev.offline,
      startedAtIso: ev.startedAtIso,
      endedAtIso: ev.endedAtIso,
      listenedSec: ev.listenedSec,
      segments: ev.segments ?? (covEnd > 0 ? [[0, covEnd]] : []),
      endReason: ev.interrupted ? 'crash_recovery' : ev.completed ? 'auto_ended' : ev.manualSkip ? 'manual_skip' : 'stopped',
      isRepeat: ev.isRepeat ?? false,
      playlistId: ev.playlistId,
      playlistName: ev.playlistName,
      queueSource: ev.queueSource,
      source: 'planaday_android_bg_checkpoint',
    });
  }

  /**
   * Finalizes the active playback session on completion, manual skip, replacement, or stop.
   */
  public async finalizeActiveSession(
    endReason: 'auto_ended' | 'manual_skip' | 'replaced' | 'stopped',
    nowMs = Date.now(),
    finalPosSec?: number
  ): Promise<ListeningSessionEvent | null> {
    const s = this.active;
    if (!s || s.finalized) return null;

    if (s.isPlaying && !s.isBuffering && s.lastWallMs !== null) {
      const pos = typeof finalPosSec === 'number'
        ? finalPosSec
        : endReason === 'auto_ended' && s.track.durationSec > 0
          ? s.track.durationSec
          : s.lastTrackPosSec;
      this.accrueDelta(s, pos, nowMs);
    }

    s.finalized = true;
    this.active = null;
    await offlineMusicDb.activeSessions.delete(`active_session_${s.profileScope}`).catch(() => undefined);

    // Ignore accidental sub-second micro-taps unless explicitly auto-ended
    if (s.listenedSec < 1.0 && endReason !== 'auto_ended' && endReason !== 'manual_skip') {
      return null;
    }

    const trackKey = makeStatsKey(s.profileScope, s.serverId, s.track.id);
    this.lastFinishedTrackKey = trackKey;
    this.lastSessionEndMs = nowMs;

    return this.commitFinalizedEvent({
      sessionId: s.sessionId,
      profileScope: s.profileScope,
      track: s.track,
      deviceId: s.deviceId,
      offline: s.offline,
      playlistId: s.playlistId,
      playlistName: s.playlistName,
      queueSource: s.queueSource,
      sessionGroupId: s.sessionGroupId,
      startedAtIso: s.startedAtIso,
      endedAtIso: new Date(nowMs).toISOString(),
      listenedSec: s.listenedSec,
      segments: s.segments,
      endReason,
      isRepeat: s.isRepeat,
      source: s.source,
    });
  }

  private async commitFinalizedEvent(argsIn: {
    sessionId: string;
    profileScope: string;
    track: NavidromeTrack;
    deviceId: string;
    offline: boolean;
    playlistId?: string;
    playlistName?: string;
    queueSource?: ListeningSessionEvent['queueSource'];
    sessionGroupId?: string;
    imported?: boolean;
    startedAtIso: string;
    endedAtIso: string;
    listenedSec: number;
    segments: Array<[number, number]>;
    endReason: 'auto_ended' | 'manual_skip' | 'replaced' | 'stopped' | 'crash_recovery';
    isRepeat: boolean;
    source: ListeningSessionEvent['source'];
  }): Promise<ListeningSessionEvent | null> {
    // Deduplication check: never double-count the same sessionId!
    const existingEv = await offlineMusicDb.listeningEvents.get(argsIn.sessionId);
    if (existingEv) return existingEv;
    // Prompt 1.8: a session that started before settings loaded still belongs to this installation.
    const installationId = isLegacyPlatformDeviceId(argsIn.deviceId) && !argsIn.imported
      ? await resolveMusicInstallationId()
      : null;
    const args = installationId ? { ...argsIn, deviceId: installationId } : argsIn;

    const dur = Math.max(0, args.track.durationSec || 0);
    const merged = mergeCoverageSegments(args.segments, dur);
    const uniqueCoveredSec = computeUniqueCoveredSeconds(merged, dur);
    const uniqueCoveragePct = dur > 0 ? Math.min(100, (uniqueCoveredSec / dur) * 100) : 0;

    const t = this.thresholds;
    const completedPlay =
      (args.endReason === 'auto_ended' && uniqueCoveragePct >= Math.min(50, t.completedMinPct)) ||
      uniqueCoveragePct >= t.completedMinPct;

    const qualifiedPlay =
      completedPlay ||
      args.listenedSec >= t.qualifiedPlayMinSec ||
      uniqueCoveragePct >= t.qualifiedPlayMinPct;

    const isManualSkip = args.endReason === 'manual_skip' && !completedPlay;
    const earlySkip = isManualSkip && (uniqueCoveragePct <= t.earlySkipMaxPct || args.listenedSec <= t.earlySkipMaxSec);
    const lateSkip = isManualSkip && !earlySkip;
    const skipped = earlySkip || lateSkip;

    const outcome: ListeningSessionEvent['outcome'] = completedPlay
      ? 'completed'
      : earlySkip
        ? 'early_skip'
        : lateSkip
          ? 'late_skip'
          : qualifiedPlay
            ? 'qualified'
            : 'partial';

    const endDate = new Date(args.endedAtIso);
    const event: ListeningSessionEvent = {
      id: args.sessionId,
      profileScope: args.profileScope,
      serverId: args.track.serverId,
      trackId: args.track.id,
      title: args.track.title,
      artist: args.track.artist,
      albumArtist: args.track.albumArtist || args.track.artist,
      album: args.track.album,
      albumId: args.track.albumId,
      artistId: args.track.artistId,
      artistCredits: args.track.artistCredits,
      artistCreditDisplay: args.track.artistCreditDisplay,
      genre: args.track.genre,
      year: args.track.year,
      durationSec: dur,
      listenedSec: Math.round(args.listenedSec * 10) / 10,
      uniqueCoveredSec: Math.round(uniqueCoveredSec * 10) / 10,
      uniqueCoveragePct: Math.round(uniqueCoveragePct * 10) / 10,
      outcome,
      qualifiedPlay,
      completedPlay,
      skipped,
      earlySkip,
      lateSkip,
      isRepeat: args.isRepeat,
      offline: args.offline,
      deviceId: args.deviceId,
      playlistId: args.playlistId,
      playlistName: args.playlistName,
      queueSource: args.queueSource,
      sessionGroupId: args.sessionGroupId,
      imported: args.imported,
      startedAt: args.startedAtIso,
      endedAt: args.endedAtIso,
      dateIso: getLocalDateIso(endDate),
      hourOfDay: endDate.getHours(),
      source: args.source,
      ...(args.imported || args.source === 'historical_import' || isLegacyPlatformDeviceId(args.deviceId)
        ? describeLegacyEventAttribution({ deviceId: args.deviceId, imported: args.imported, source: args.source, profileScope: args.profileScope })
        : {
            originDeviceId: args.deviceId,
            attribution: 'installation' as const,
            originPlatform: getCurrentMusicPlatform(),
            syncState: isAccountProfileScope(args.profileScope) ? (0 as const) : (2 as const),
          }),
    };

    // Also keep lightweight legacy `history` table in sync for Today/Home spread widgets
    const histEntry: ListeningHistoryEntry = {
      id: event.id,
      profileScope: event.profileScope,
      serverId: event.serverId,
      trackId: event.trackId,
      title: event.title,
      artist: event.artist,
      albumArtist: event.albumArtist,
      album: event.album,
      genre: event.genre,
      year: event.year,
      durationSec: event.durationSec,
      listenedSec: event.listenedSec,
      playedAt: event.endedAt,
      dateIso: event.dateIso,
      outcome: event.outcome,
      uniqueCoveragePct: event.uniqueCoveragePct,
      offline: event.offline,
      deviceId: event.deviceId,
      playlistId: event.playlistId,
    };
    // Incremental O(1) update to pre-aggregated per-track stats
    const map = await this.ensureScopeLoaded(args.profileScope);
    const key = makeStatsKey(args.profileScope, args.track.serverId, args.track.id);
    const result = await offlineMusicDb.transaction('rw', [offlineMusicDb.listeningEvents, offlineMusicDb.history, offlineMusicDb.trackStats], async () => {
      const existing = await offlineMusicDb.listeningEvents.get(event.id);
      if (existing) return { event: existing };
      const prev = await offlineMusicDb.trackStats.get(key);
      const next: TrackListeningStatsRecord = {
      key,
      profileScope: args.profileScope,
      serverId: args.track.serverId,
      trackId: args.track.id,
      title: args.track.title,
      artist: args.track.artist,
      albumArtist: args.track.albumArtist || args.track.artist,
      album: args.track.album,
      albumId: args.track.albumId,
      artistId: args.track.artistId,
      genre: args.track.genre,
      year: args.track.year,
      durationSec: dur || prev?.durationSec || 0,
      totalStarts: (prev?.totalStarts ?? 0) + 1,
      qualifiedPlays: (prev?.qualifiedPlays ?? 0) + (qualifiedPlay ? 1 : 0),
      completedPlays: (prev?.completedPlays ?? 0) + (completedPlay ? 1 : 0),
      partialPlays: (prev?.partialPlays ?? 0) + (!completedPlay ? 1 : 0),
      totalListenedSec: Math.round(((prev?.totalListenedSec ?? 0) + args.listenedSec) * 10) / 10,
      skipCount: (prev?.skipCount ?? 0) + (skipped ? 1 : 0),
      earlySkipCount: (prev?.earlySkipCount ?? 0) + (earlySkip ? 1 : 0),
      lateSkipCount: (prev?.lateSkipCount ?? 0) + (lateSkip ? 1 : 0),
      sumCoveragePct: Math.round(((prev?.sumCoveragePct ?? 0) + uniqueCoveragePct) * 10) / 10,
      repeatCount: (prev?.repeatCount ?? 0) + (args.isRepeat ? 1 : 0),
      uniqueSessions: (prev?.uniqueSessions ?? 0) + 1,
      firstPlayedAt: prev?.firstPlayedAt && prev.firstPlayedAt < args.startedAtIso ? prev.firstPlayedAt : args.startedAtIso,
      lastPlayedAt: prev?.lastPlayedAt && prev.lastPlayedAt > args.endedAtIso ? prev.lastPlayedAt : args.endedAtIso,
      offlinePlays: (prev?.offlinePlays ?? 0) + (args.offline ? 1 : 0),
      streamedPlays: (prev?.streamedPlays ?? 0) + (!args.offline ? 1 : 0),
      importedNavidromePlayCount: Math.max(prev?.importedNavidromePlayCount ?? 0, args.track.playCount ?? 0),
      updatedAt: args.endedAtIso,
    };

      await offlineMusicDb.listeningEvents.add(event);
      await offlineMusicDb.history.put(histEntry);
      await offlineMusicDb.trackStats.put(next);
      return { event, next };
    });
    if (result.next) {
      map.set(key, result.next);
      this.emit();
      if (result.event.syncState === 0) notifyMusicSyncDirty();
    }
    return result.event;
  }

  /** Prompt 1.8: lets synchronized remote events refresh cached per-track aggregates. */
  public invalidateScope(profileScope: string): void {
    this.statsCacheByScope.delete(profileScope);
    this.emit();
  }

  private async recordImportedNavidromeCount(profileScope: string, track: NavidromeTrack): Promise<void> {
    if (!track.playCount || track.playCount <= 0) return;
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeStatsKey(profileScope, track.serverId, track.id);
    const prev = map.get(key);
    if (prev && prev.importedNavidromePlayCount >= track.playCount) return;
    const now = new Date().toISOString();
    const rec: TrackListeningStatsRecord = prev
      ? { ...prev, importedNavidromePlayCount: track.playCount, updatedAt: now }
      : {
          key,
          profileScope,
          serverId: track.serverId,
          trackId: track.id,
          title: track.title,
          artist: track.artist,
          albumArtist: track.albumArtist || track.artist,
          album: track.album,
          albumId: track.albumId,
          artistId: track.artistId,
          genre: track.genre,
          year: track.year,
          durationSec: track.durationSec || 0,
          totalStarts: 0,
          qualifiedPlays: 0,
          completedPlays: 0,
          partialPlays: 0,
          totalListenedSec: 0,
          skipCount: 0,
          earlySkipCount: 0,
          lateSkipCount: 0,
          sumCoveragePct: 0,
          repeatCount: 0,
          uniqueSessions: 0,
          firstPlayedAt: null,
          lastPlayedAt: null,
          offlinePlays: 0,
          streamedPlays: 0,
          importedNavidromePlayCount: track.playCount,
          updatedAt: now,
        };
    await offlineMusicDb.trackStats.put(rec).catch(() => undefined);
    map.set(key, rec);
  }

  public __resetForTests(): void {
    this.active = null;
    this.lastFinishedTrackKey = null;
    this.activeSessionGroupId = null;
    this.lastSessionEndMs = 0;
    this.statsCacheByScope.clear();
    this.version = 0;
    this.thresholds = { ...DEFAULT_STATS_THRESHOLDS };
  }
}

export const musicAnalytics = new MusicAnalyticsTracker();

// --- Dashboard Aggregations, Streaks, Annual Wrapped Review & Exports ---

export interface AnalyticsQueryFilter {
  profileScope: string;
  fromDateIso?: string;
  toDateIso?: string;
  serverId?: string;
  playbackMode?: 'all' | 'offline' | 'streamed';
  /**
   * Prompt 1.8 (MUSIC-SYNC-001): originating installations to include. Undefined or empty = All My Devices.
   * Use `this_device` for the current installation, `legacy` for platform-only history, `external` for imports
   * and `unverified` for history whose installation could not be confirmed.
   */
  deviceIds?: string[];
  artistPolicy?: ArtistCreditPolicy;
  artistRole?: ArtistRoleView;
  artistAttribution?: ArtistAttribution;
}

/** Event wake-up for the existing debounced sync scheduler, without importing it into this chunk. */
export function notifyMusicSyncDirty(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('planaday:music-sync-dirty'));
  } catch {
    // Non-fatal: the next scheduled sync uploads the change.
  }
}

/** Device bucket used for attribution, filtering and per-device totals. */
export function eventOriginDeviceKey(ev: Pick<ListeningSessionEvent, 'originDeviceId' | 'deviceId' | 'imported' | 'source' | 'profileScope'>): string {
  if (ev.originDeviceId) return ev.originDeviceId;
  return describeLegacyEventAttribution(ev).originDeviceId ?? 'unverified';
}

export function eventMatchesDeviceFilter(
  ev: Pick<ListeningSessionEvent, 'originDeviceId' | 'deviceId' | 'imported' | 'source' | 'profileScope'>,
  deviceIds: string[] | undefined,
  localInstallationIds: string[] = getLocalInstallationIds()
): boolean {
  if (!deviceIds || deviceIds.length === 0) return true;
  return deviceKeyMatchesFilter(eventOriginDeviceKey(ev), deviceIds, localInstallationIds);
}

/** Shared device-filter rule for listening events and rating history (`legacy` covers platform-only history). */
export function deviceKeyMatchesFilter(
  key: string,
  deviceIds: string[] | undefined,
  localInstallationIds: string[] = getLocalInstallationIds()
): boolean {
  if (!deviceIds || deviceIds.length === 0) return true;
  for (const wanted of deviceIds) {
    if (wanted === key) return true;
    if (wanted === 'this_device' && localInstallationIds.includes(key)) return true;
    if (wanted === 'legacy' && (key === 'legacy' || key.startsWith('legacy:'))) return true;
    if (wanted === 'external' && key.startsWith('external:')) return true;
    if (wanted === 'unverified' && key === 'unverified') return true;
  }
  return false;
}

const LEGACY_PLATFORM_LABELS: Record<'android' | 'windows' | 'web' | 'unknown', string> = {
  android: 'Android',
  windows: 'Windows',
  web: 'browser',
  unknown: 'unattributed',
};

/** Human label for a device bucket, using server-provided installation labels when known. */
export function describeMusicDeviceKey(
  key: string,
  labels: ReadonlyMap<string, { label: string; revoked?: boolean; removed?: boolean }>,
  localInstallationIds: string[] = getLocalInstallationIds()
): string {
  const known = labels.get(key);
  const base = known?.label || (key.startsWith('legacy:')
    ? `Earlier ${LEGACY_PLATFORM_LABELS[platformOfLegacyDeviceId(key)]} history (before device attribution)`
    : key.startsWith('external:')
      ? `Imported (${key.slice(9) || 'external'})`
      : key === 'unverified'
        ? 'Unverified device'
        : key === 'legacy'
          ? 'Earlier history'
          : `Device ${key.slice(0, 8)}`);
  const tags: string[] = [];
  if (localInstallationIds.includes(key)) tags.push('this device');
  if (known?.removed) tags.push('removed');
  else if (known?.revoked) tags.push('signed out');
  return tags.length ? `${base} (${tags.join(', ')})` : base;
}

export interface GroupStatRow {
  key: string;
  label: string;
  subtitle?: string;
  entityId?: string;
  serverId?: string;
  qualifiedPlays: number;
  totalStarts: number;
  completedPlays: number;
  skipCount: number;
  totalListenedSec: number;
  avgCompletionPct: number;
  skipPct: number;
  uniqueTracks: number;
}

export interface ListeningDashboardReport {
  measuredEventsCount: number;
  totalListenedSec: number;
  totalMinutes: number;
  totalHours: number;
  qualifiedPlays: number;
  completedPlays: number;
  skipCount: number;
  earlySkipCount: number;
  lateSkipCount: number;
  avgCompletionPct: number;
  skipPct: number;
  offlineEvents: number;
  streamedEvents: number;
  uniqueTracksPlayed: number;
  uniqueArtistsPlayed: number;
  uniqueAlbumsPlayed: number;
  currentStreakDays: number;
  longestStreakDays: number;
  topSongs: ComputedTrackMetrics[];
  mostSkippedSongs: ComputedTrackMetrics[];
  mostRepeatedSongs: ComputedTrackMetrics[];
  topArtists: GroupStatRow[];
  topAlbumArtists: GroupStatRow[];
  topAlbums: GroupStatRow[];
  byGenre: GroupStatRow[];
  byDecade: GroupStatRow[];
  byYear: GroupStatRow[];
  byDevice: GroupStatRow[];
  byServer: GroupStatRow[];
  byPlaylist: GroupStatRow[];
  byHourOfDay: Array<{ hour: number; minutes: number; plays: number }>;
  byDay: Array<{ dateIso: string; minutes: number; plays: number }>;
  byWeek: Array<{ weekKey: string; minutes: number; plays: number }>;
  byMonth: Array<{ monthKey: string; minutes: number; plays: number }>;
  byCalendarYear: Array<{ year: string; minutes: number; plays: number }>;
  newDiscoveries: Array<{ trackId: string; serverId: string; title: string; artist: string; album: string; firstPlayedAt: string }>;
  events: ListeningSessionEvent[];
  artistAttribution: ArtistAttribution;
  artistDiagnostics: { resolved: number; unresolved: number; corrected: number };
}

function getIsoWeekKey(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function computeListeningStreaks(dateIsos: string[], todayIso = getLocalDateIso()): { current: number; longest: number } {
  const unique = Array.from(new Set(dateIsos.filter(Boolean))).sort();
  if (!unique.length) return { current: 0, longest: 0 };

  const toDayNum = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Math.floor(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
  };
  const nums = unique.map(toDayNum);

  let longest = 1;
  let run = 1;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] === nums[i - 1] + 1) {
      run++;
      if (run > longest) longest = run;
    } else if (nums[i] !== nums[i - 1]) {
      run = 1;
    }
  }

  const todayNum = toDayNum(todayIso);
  const lastNum = nums[nums.length - 1];
  if (todayNum - lastNum > 1) return { current: 0, longest };

  let current = 1;
  for (let i = nums.length - 1; i > 0; i--) {
    if (nums[i] - nums[i - 1] === 1) current++;
    else break;
  }
  return { current, longest };
}

export async function buildListeningDashboardReport(filter: AnalyticsQueryFilter): Promise<ListeningDashboardReport> {
  await musicRatings.ensureScopeLoaded(filter.profileScope);
  const allEvents = await offlineMusicDb.listeningEvents.where('profileScope').equals(filter.profileScope).toArray();
  const artistAttribution = filter.artistAttribution ?? await loadArtistAttribution(filter.profileScope, {
    policy: filter.artistPolicy, role: filter.artistRole, events: allEvents,
  });
  const artistDiagnostics = { resolved: 0, unresolved: 0, corrected: 0 };

  const localIds = getLocalInstallationIds();
  const events = allEvents.filter((ev) => {
    if (filter.fromDateIso && ev.dateIso < filter.fromDateIso) return false;
    if (filter.toDateIso && ev.dateIso > filter.toDateIso) return false;
    if (filter.serverId && ev.serverId !== filter.serverId) return false;
    if (filter.playbackMode === 'offline' && !ev.offline) return false;
    if (filter.playbackMode === 'streamed' && ev.offline) return false;
    if (!eventMatchesDeviceFilter(ev, filter.deviceIds, localIds)) return false;
    return true;
  });

  // Track-level aggregation strictly from filtered events
  const trackMap = new Map<string, TrackListeningStatsRecord>();
  const aggregateGroup = (
    map: Map<string, { label: string; subtitle?: string; entityId?: string; serverId?: string; qualifiedPlays: number; totalStarts: number; completedPlays: number; skipCount: number; totalListenedSec: number; sumCoverage: number; tracks: Set<string> }>,
    key: string,
    label: string,
    ev: ListeningSessionEvent,
    extra?: { subtitle?: string; entityId?: string; serverId?: string },
    weight = 1,
  ) => {
    let row = map.get(key);
    if (!row) {
      row = {
        label,
        subtitle: extra?.subtitle,
        entityId: extra?.entityId,
        serverId: extra?.serverId,
        qualifiedPlays: 0,
        totalStarts: 0,
        completedPlays: 0,
        skipCount: 0,
        totalListenedSec: 0,
        sumCoverage: 0,
        tracks: new Set<string>(),
      };
      map.set(key, row);
    }
    row.totalStarts += weight;
    if (ev.qualifiedPlay) row.qualifiedPlays += weight;
    if (ev.completedPlay) row.completedPlays += weight;
    if (ev.skipped) row.skipCount += weight;
    row.totalListenedSec += ev.listenedSec * weight;
    row.sumCoverage += ev.uniqueCoveragePct * weight;
    row.tracks.add(`${ev.serverId}:${ev.trackId}`);
  };

  const artistMap = new Map<string, any>();
  const albumArtistMap = new Map<string, any>();
  const albumMap = new Map<string, any>();
  const genreMap = new Map<string, any>();
  const decadeMap = new Map<string, any>();
  const yearMap = new Map<string, any>();
  const deviceMap = new Map<string, any>();
  const serverMap = new Map<string, any>();
  const playlistMap = new Map<string, any>();
  const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({ hour, minutes: 0, plays: 0 }));
  const dayMap = new Map<string, { minutes: number; plays: number }>();
  const weekMap = new Map<string, { minutes: number; plays: number }>();
  const monthMap = new Map<string, { minutes: number; plays: number }>();
  const calYearMap = new Map<string, { minutes: number; plays: number }>();

  let totalListenedSec = 0;
  let qualifiedPlays = 0;
  let completedPlays = 0;
  let skipCount = 0;
  let earlySkipCount = 0;
  let lateSkipCount = 0;
  let sumCoverage = 0;
  let offlineEvents = 0;
  let streamedEvents = 0;

  for (const ev of events) {
    totalListenedSec += ev.listenedSec;
    if (ev.qualifiedPlay) qualifiedPlays++;
    if (ev.completedPlay) completedPlays++;
    if (ev.skipped) skipCount++;
    if (ev.earlySkip) earlySkipCount++;
    if (ev.lateSkip) lateSkipCount++;
    sumCoverage += ev.uniqueCoveragePct;
    if (ev.offline) offlineEvents++;
    else streamedEvents++;

    const tk = makeStatsKey(ev.profileScope, ev.serverId, ev.trackId);
    const prev = trackMap.get(tk);
    trackMap.set(tk, {
      key: tk,
      profileScope: ev.profileScope,
      serverId: ev.serverId,
      trackId: ev.trackId,
      title: ev.title,
      artist: ev.artist,
      albumArtist: ev.albumArtist,
      album: ev.album,
      albumId: ev.albumId,
      artistId: ev.artistId,
      genre: ev.genre,
      year: ev.year,
      durationSec: ev.durationSec,
      totalStarts: (prev?.totalStarts ?? 0) + 1,
      qualifiedPlays: (prev?.qualifiedPlays ?? 0) + (ev.qualifiedPlay ? 1 : 0),
      completedPlays: (prev?.completedPlays ?? 0) + (ev.completedPlay ? 1 : 0),
      partialPlays: (prev?.partialPlays ?? 0) + (!ev.completedPlay ? 1 : 0),
      totalListenedSec: (prev?.totalListenedSec ?? 0) + ev.listenedSec,
      skipCount: (prev?.skipCount ?? 0) + (ev.skipped ? 1 : 0),
      earlySkipCount: (prev?.earlySkipCount ?? 0) + (ev.earlySkip ? 1 : 0),
      lateSkipCount: (prev?.lateSkipCount ?? 0) + (ev.lateSkip ? 1 : 0),
      sumCoveragePct: (prev?.sumCoveragePct ?? 0) + ev.uniqueCoveragePct,
      repeatCount: (prev?.repeatCount ?? 0) + (ev.isRepeat ? 1 : 0),
      uniqueSessions: (prev?.uniqueSessions ?? 0) + 1,
      firstPlayedAt: !prev?.firstPlayedAt || ev.startedAt < prev.firstPlayedAt ? ev.startedAt : prev.firstPlayedAt,
      lastPlayedAt: !prev?.lastPlayedAt || ev.endedAt > prev.lastPlayedAt ? ev.endedAt : prev.lastPlayedAt,
      offlinePlays: (prev?.offlinePlays ?? 0) + (ev.offline ? 1 : 0),
      streamedPlays: (prev?.streamedPlays ?? 0) + (!ev.offline ? 1 : 0),
      importedNavidromePlayCount: 0,
      updatedAt: ev.endedAt,
    });

    const { resolved } = artistAttribution.resolve(ev);
    if (resolved.unresolved) artistDiagnostics.unresolved++;
    else artistDiagnostics.resolved++;
    if (resolved.provenance === 'correction') artistDiagnostics.corrected++;
    for (const share of artistAttribution.shares(ev)) {
      aggregateGroup(artistMap, share.key, share.label, ev, { entityId: share.entityId, serverId: ev.serverId }, share.weight);
    }
    const albArtist = ev.albumArtist || ev.artist;
    aggregateGroup(albumArtistMap, albArtist.toLowerCase(), albArtist, ev, { serverId: ev.serverId });
    aggregateGroup(albumMap, `${ev.serverId}:${ev.albumId || ev.album.toLowerCase()}`, ev.album, ev, { subtitle: ev.artist, entityId: ev.albumId, serverId: ev.serverId });
    aggregateGroup(genreMap, (ev.genre || 'Untagged').toLowerCase(), ev.genre || 'Untagged', ev);
    if (ev.year && ev.year > 1800) {
      const dec = `${Math.floor(ev.year / 10) * 10}s`;
      aggregateGroup(decadeMap, dec, dec, ev);
      aggregateGroup(yearMap, String(ev.year), String(ev.year), ev);
    }
    const deviceKey = eventOriginDeviceKey(ev);
    aggregateGroup(deviceMap, deviceKey, deviceKey, ev);
    aggregateGroup(serverMap, ev.serverId, ev.serverId, ev);
    if (ev.playlistId) aggregateGroup(playlistMap, ev.playlistId, ev.playlistId, ev);

    const hr = Math.max(0, Math.min(23, ev.hourOfDay || 0));
    hourBuckets[hr].minutes += ev.listenedSec / 60;
    if (ev.qualifiedPlay) hourBuckets[hr].plays++;

    const addBucket = (m: Map<string, { minutes: number; plays: number }>, k: string) => {
      const cur = m.get(k) ?? { minutes: 0, plays: 0 };
      cur.minutes += ev.listenedSec / 60;
      if (ev.qualifiedPlay) cur.plays++;
      m.set(k, cur);
    };
    addBucket(dayMap, ev.dateIso);
    addBucket(weekMap, getIsoWeekKey(ev.dateIso));
    addBucket(monthMap, ev.dateIso.slice(0, 7));
    addBucket(calYearMap, ev.dateIso.slice(0, 4));
  }

  const finalizeGroups = (m: Map<string, any>): GroupStatRow[] =>
    Array.from(m.entries())
      .map(([key, g]) => ({
        key,
        label: g.label,
        subtitle: g.subtitle,
        entityId: g.entityId,
        serverId: g.serverId,
        qualifiedPlays: g.qualifiedPlays,
        totalStarts: g.totalStarts,
        completedPlays: g.completedPlays,
        skipCount: g.skipCount,
        totalListenedSec: g.totalListenedSec,
        avgCompletionPct: g.totalStarts > 0 ? Math.min(100, g.sumCoverage / g.totalStarts) : 0,
        skipPct: g.totalStarts > 0 ? Math.min(100, (g.skipCount / g.totalStarts) * 100) : 0,
        uniqueTracks: g.tracks.size,
      }))
      .sort((a, b) => b.totalListenedSec - a.totalListenedSec || b.qualifiedPlays - a.qualifiedPlays);

  const trackMetrics = Array.from(trackMap.values()).map((r) =>
    deriveTrackMetrics(r, musicRatings.getCachedHalfStars(filter.profileScope, r.serverId, r.trackId))
  );

  // Discoveries: tracks whose ALL-TIME first play occurred inside this date window
  const allTimeFirstByTrack = new Map<string, string>();
  for (const ev of allEvents) {
    const k = `${ev.serverId}:${ev.trackId}`;
    const prev = allTimeFirstByTrack.get(k);
    if (!prev || ev.startedAt < prev) allTimeFirstByTrack.set(k, ev.startedAt);
  }
  const newDiscoveries = trackMetrics
    .filter((tm) => {
      const first = allTimeFirstByTrack.get(`${tm.serverId}:${tm.trackId}`);
      if (!first) return false;
      const firstIso = getLocalDateIso(new Date(first));
      if (filter.fromDateIso && firstIso < filter.fromDateIso) return false;
      if (filter.toDateIso && firstIso > filter.toDateIso) return false;
      return true;
    })
    .map((tm) => ({
      trackId: tm.trackId,
      serverId: tm.serverId,
      title: tm.title,
      artist: tm.artist,
      album: tm.album,
      firstPlayedAt: allTimeFirstByTrack.get(`${tm.serverId}:${tm.trackId}`)!,
    }))
    .sort((a, b) => b.firstPlayedAt.localeCompare(a.firstPlayedAt));

  const streaks = computeListeningStreaks(events.filter((e) => e.listenedSec >= 10).map((e) => e.dateIso));

  return {
    measuredEventsCount: events.length,
    totalListenedSec,
    totalMinutes: totalListenedSec / 60,
    totalHours: totalListenedSec / 3600,
    qualifiedPlays,
    completedPlays,
    skipCount,
    earlySkipCount,
    lateSkipCount,
    avgCompletionPct: events.length > 0 ? Math.min(100, sumCoverage / events.length) : 0,
    skipPct: events.length > 0 ? Math.min(100, (skipCount / events.length) * 100) : 0,
    offlineEvents,
    streamedEvents,
    uniqueTracksPlayed: trackMetrics.length,
    uniqueArtistsPlayed: artistMap.size,
    uniqueAlbumsPlayed: albumMap.size,
    currentStreakDays: streaks.current,
    longestStreakDays: streaks.longest,
    topSongs: [...trackMetrics].sort((a, b) => b.qualifiedPlays - a.qualifiedPlays || b.totalListenedSec - a.totalListenedSec),
    mostSkippedSongs: [...trackMetrics].filter((t) => t.skipCount > 0).sort((a, b) => b.skipCount - a.skipCount || b.skipPct - a.skipPct),
    mostRepeatedSongs: [...trackMetrics].filter((t) => t.repeatCount > 0).sort((a, b) => b.repeatCount - a.repeatCount),
    topArtists: finalizeGroups(artistMap),
    topAlbumArtists: finalizeGroups(albumArtistMap),
    topAlbums: finalizeGroups(albumMap),
    byGenre: finalizeGroups(genreMap),
    byDecade: finalizeGroups(decadeMap),
    byYear: finalizeGroups(yearMap),
    byDevice: finalizeGroups(deviceMap),
    byServer: finalizeGroups(serverMap),
    byPlaylist: finalizeGroups(playlistMap),
    byHourOfDay: hourBuckets,
    byDay: Array.from(dayMap.entries()).map(([dateIso, v]) => ({ dateIso, ...v })).sort((a, b) => a.dateIso.localeCompare(b.dateIso)),
    byWeek: Array.from(weekMap.entries()).map(([weekKey, v]) => ({ weekKey, ...v })).sort((a, b) => a.weekKey.localeCompare(b.weekKey)),
    byMonth: Array.from(monthMap.entries()).map(([monthKey, v]) => ({ monthKey, ...v })).sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    byCalendarYear: Array.from(calYearMap.entries()).map(([year, v]) => ({ year, ...v })).sort((a, b) => a.year.localeCompare(b.year)),
    newDiscoveries,
    events: [...events].sort((a, b) => b.endedAt.localeCompare(a.endedAt)),
    artistAttribution,
    artistDiagnostics,
  };
}

export interface AnnualMusicReview {
  year: number;
  hasData: boolean;
  totalHours: number;
  totalMinutes: number;
  qualifiedPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  longestStreakDays: number;
  topSong: ComputedTrackMetrics | null;
  topSongs: ComputedTrackMetrics[];
  topArtist: GroupStatRow | null;
  topArtists: GroupStatRow[];
  topAlbum: GroupStatRow | null;
  topGenres: GroupStatRow[];
  peakHourOfDay: number | null;
  peakMonth: { monthKey: string; minutes: number; plays: number } | null;
  offlineSharePct: number;
  avgCompletionPct: number;
  newDiscoveriesCount: number;
}

export async function buildAnnualMusicReview(profileScope: string, year: number): Promise<AnnualMusicReview> {
  const report = await buildListeningDashboardReport({
    profileScope,
    fromDateIso: `${year}-01-01`,
    toDateIso: `${year}-12-31`,
  });
  const peakHour = report.byHourOfDay.reduce<{ hour: number; minutes: number } | null>(
    (best, cur) => (cur.minutes > (best?.minutes ?? 0) ? cur : best),
    null
  );
  const peakMonth = report.byMonth.reduce<{ monthKey: string; minutes: number; plays: number } | null>(
    (best, cur) => (cur.minutes > (best?.minutes ?? 0) ? cur : best),
    null
  );
  const totalMode = report.offlineEvents + report.streamedEvents;
  return {
    year,
    hasData: report.measuredEventsCount > 0,
    totalHours: report.totalHours,
    totalMinutes: report.totalMinutes,
    qualifiedPlays: report.qualifiedPlays,
    uniqueTracks: report.uniqueTracksPlayed,
    uniqueArtists: report.uniqueArtistsPlayed,
    uniqueAlbums: report.uniqueAlbumsPlayed,
    longestStreakDays: report.longestStreakDays,
    topSong: report.topSongs[0] ?? null,
    topSongs: report.topSongs.slice(0, 10),
    topArtist: report.topArtists[0] ?? null,
    topArtists: report.topArtists.slice(0, 10),
    topAlbum: report.topAlbums[0] ?? null,
    topGenres: report.byGenre.slice(0, 8),
    peakHourOfDay: peakHour ? peakHour.hour : null,
    peakMonth,
    offlineSharePct: totalMode > 0 ? (report.offlineEvents / totalMode) * 100 : 0,
    avgCompletionPct: report.avgCompletionPct,
    newDiscoveriesCount: report.newDiscoveries.length,
  };
}

function csvEscape(value: unknown): string {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Exports sanitized listening history & track statistics to CSV (NEVER includes credentials/tokens/URLs).
 */
export function exportListeningHistoryCsv(events: ListeningSessionEvent[], attribution = createArtistAttribution()): string {
  const headers = [
    'Event ID', 'Date', 'Started At', 'Ended At', 'Title', 'Artist', 'Album Artist', 'Album', 'Genre', 'Year',
    'Duration (s)', 'Listened (s)', 'Unique Coverage (%)', 'Outcome', 'Qualified Play', 'Completed', 'Skipped',
    'Early Skip', 'Late Skip', 'Repeat', 'Mode', 'Device', 'Source',
    'Artist Attribution', 'Artist Allocation', 'Artist Role View', 'Attributed Artist Shares',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const e of events) {
    lines.push([
      e.id, e.dateIso, e.startedAt, e.endedAt, e.title, e.artist, e.albumArtist || '', e.album, e.genre || '', e.year || '',
      e.durationSec, e.listenedSec, e.uniqueCoveragePct, e.outcome, e.qualifiedPlay, e.completedPlay, e.skipped,
      e.earlySkip, e.lateSkip, e.isRepeat, e.offline ? 'Offline' : 'Streamed', eventOriginDeviceKey(e), e.source,
      attribution.policy.mode, attribution.policy.allocation, attribution.role,
      JSON.stringify(attribution.shares(e).map(({ key, label, role, weight }) => ({ key, label, role, weight }))),
    ].map(csvEscape).join(','));
  }
  return lines.join('\n');
}

export function exportListeningStatsJson(report: ListeningDashboardReport): string {
  // Strictly sanitized export — zero server URLs, passwords, or tokens
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      schemaVersion: 1,
      artistCredit: { ...report.artistAttribution.policy, role: report.artistAttribution.role, ...report.artistDiagnostics },
      summary: {
        measuredEventsCount: report.measuredEventsCount,
        totalMinutes: Math.round(report.totalMinutes * 10) / 10,
        totalHours: Math.round(report.totalHours * 100) / 100,
        qualifiedPlays: report.qualifiedPlays,
        completedPlays: report.completedPlays,
        skipCount: report.skipCount,
        earlySkipCount: report.earlySkipCount,
        lateSkipCount: report.lateSkipCount,
        avgCompletionPct: Math.round(report.avgCompletionPct * 10) / 10,
        skipPct: Math.round(report.skipPct * 10) / 10,
        uniqueTracksPlayed: report.uniqueTracksPlayed,
        uniqueArtistsPlayed: report.uniqueArtistsPlayed,
        uniqueAlbumsPlayed: report.uniqueAlbumsPlayed,
        currentStreakDays: report.currentStreakDays,
        longestStreakDays: report.longestStreakDays,
      },
      topSongs: report.topSongs.slice(0, 200),
      topArtists: report.topArtists,
      topAlbums: report.topAlbums.slice(0, 100),
      byGenre: report.byGenre,
      byDecade: report.byDecade,
      byMonth: report.byMonth,
      byDay: report.byDay,
      events: report.events.map((event) => ({ ...event, attributedArtistShares: report.artistAttribution.shares(event) })),
    },
    null,
    2
  );
}


// ============================================================================
// EXPANDED ANALYTICS: HEATMAPS, SESSIONS, RANKINGS, WRAPPED, EXPORTS & CALENDAR
// Built on the single authoritative `listeningEvents` / `trackStats` architecture!
// ============================================================================

export type HeatmapMetric = 'minutes' | 'plays' | 'completed' | 'skipped' | 'unique_songs';

export interface HeatmapCell {
  key: string;
  label: string;
  value: number;
  intensity: 0 | 1 | 2 | 3 | 4;
  eventCount: number;
  events: ListeningSessionEvent[];
}

export interface AnnualHeatmapDayCell extends HeatmapCell {
  dateIso: string;
  dayOfWeek: number; // 0=Sun..6=Sat
  weekIndex: number; // 0..53
}

export interface ListeningHeatmapsBundle {
  metric: HeatmapMetric;
  year: number;
  availableYears: number[];
  annualDays: AnnualHeatmapDayCell[];
  dayByHourMatrix: HeatmapCell[][]; // [7 days Sun..Sat][24 hours 0..23]
  byHourOfDay: HeatmapCell[];       // 24 cells
  byDayOfWeek: HeatmapCell[];       // 7 cells
  byWeek: HeatmapCell[];
  byMonth: HeatmapCell[];
  byYear: HeatmapCell[];
  maxValues: {
    annualDay: number;
    dayByHour: number;
    hour: number;
    dayOfWeek: number;
    week: number;
    month: number;
    year: number;
  };
}

const DAY_OF_WEEK_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function computeBucketMetricValue(events: ListeningSessionEvent[], metric: HeatmapMetric): number {
  if (!events.length) return 0;
  switch (metric) {
    case 'minutes':
      return Math.round((events.reduce((s, e) => s + e.listenedSec, 0) / 60) * 10) / 10;
    case 'plays':
      return events.reduce((s, e) => s + (e.qualifiedPlay ? 1 : 0), 0);
    case 'completed':
      return events.reduce((s, e) => s + (e.completedPlay ? 1 : 0), 0);
    case 'skipped':
      return events.reduce((s, e) => s + (e.skipped ? 1 : 0), 0);
    case 'unique_songs': {
      const set = new Set<string>();
      for (const e of events) set.add(`${e.serverId}:${e.trackId}`);
      return set.size;
    }
  }
}

function quantizeIntensity(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || max <= 0) return 0;
  const ratio = value / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function parseLocalDayOfWeek(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1)).getUTCDay();
}

export function buildListeningHeatmaps(
  events: ListeningSessionEvent[],
  metric: HeatmapMetric,
  selectedYear?: number
): ListeningHeatmapsBundle {
  const yearSet = new Set<number>([new Date().getFullYear()]);
  for (const e of events) {
    const y = Number(e.dateIso.slice(0, 4));
    if (Number.isFinite(y) && y > 1990) yearSet.add(y);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const year = selectedYear && yearSet.has(selectedYear) ? selectedYear : availableYears[0];

  const byDate = new Map<string, ListeningSessionEvent[]>();
  const byDowHour: ListeningSessionEvent[][][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => [] as ListeningSessionEvent[])
  );
  const byHour: ListeningSessionEvent[][] = Array.from({ length: 24 }, () => []);
  const byDow: ListeningSessionEvent[][] = Array.from({ length: 7 }, () => []);
  const byWeekMap = new Map<string, ListeningSessionEvent[]>();
  const byMonthMap = new Map<string, ListeningSessionEvent[]>();
  const byYearMap = new Map<string, ListeningSessionEvent[]>();

  for (const ev of events) {
    const dow = parseLocalDayOfWeek(ev.dateIso);
    const hr = Math.max(0, Math.min(23, ev.hourOfDay || 0));
    byDowHour[dow][hr].push(ev);
    byHour[hr].push(ev);
    byDow[dow].push(ev);
    (byDate.get(ev.dateIso) ?? byDate.set(ev.dateIso, []).get(ev.dateIso)!).push(ev);
    const wk = getIsoWeekKey(ev.dateIso);
    (byWeekMap.get(wk) ?? byWeekMap.set(wk, []).get(wk)!).push(ev);
    const mo = ev.dateIso.slice(0, 7);
    (byMonthMap.get(mo) ?? byMonthMap.set(mo, []).get(mo)!).push(ev);
    const yr = ev.dateIso.slice(0, 4);
    (byYearMap.get(yr) ?? byYearMap.set(yr, []).get(yr)!).push(ev);
  }

  // GitHub-style full-year calendar grid (Jan 1 .. Dec 31 of `year`)
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const startDow = jan1.getUTCDay();
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const totalDays = isLeap ? 366 : 365;
  const rawAnnual: Array<{ dateIso: string; dow: number; weekIndex: number; value: number; events: ListeningSessionEvent[] }> = [];
  let maxAnnual = 0;

  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(Date.UTC(year, 0, 1 + i));
    const dateIso = dt.toISOString().slice(0, 10);
    const dow = dt.getUTCDay();
    const weekIndex = Math.floor((startDow + i) / 7);
    const list = byDate.get(dateIso) ?? [];
    const value = computeBucketMetricValue(list, metric);
    if (value > maxAnnual) maxAnnual = value;
    rawAnnual.push({ dateIso, dow, weekIndex, value, events: list });
  }

  const annualDays: AnnualHeatmapDayCell[] = rawAnnual.map((d) => ({
    key: d.dateIso,
    label: d.dateIso,
    dateIso: d.dateIso,
    dayOfWeek: d.dow,
    weekIndex: d.weekIndex,
    value: d.value,
    intensity: quantizeIntensity(d.value, maxAnnual),
    eventCount: d.events.length,
    events: d.events,
  }));

  let maxDayByHour = 0;
  const rawMatrix = byDowHour.map((row) =>
    row.map((list) => {
      const value = computeBucketMetricValue(list, metric);
      if (value > maxDayByHour) maxDayByHour = value;
      return { value, list };
    })
  );
  const dayByHourMatrix: HeatmapCell[][] = rawMatrix.map((row, dow) =>
    row.map((cell, hr) => ({
      key: `${dow}-${hr}`,
      label: `${DAY_OF_WEEK_LABELS[dow]} ${String(hr).padStart(2, '0')}:00`,
      value: cell.value,
      intensity: quantizeIntensity(cell.value, maxDayByHour),
      eventCount: cell.list.length,
      events: cell.list,
    }))
  );

  const finalizeLinear = (entries: Array<{ key: string; label: string; list: ListeningSessionEvent[] }>) => {
    let maxVal = 0;
    const vals = entries.map((e) => {
      const v = computeBucketMetricValue(e.list, metric);
      if (v > maxVal) maxVal = v;
      return { ...e, value: v };
    });
    return {
      maxVal,
      cells: vals.map((e) => ({
        key: e.key,
        label: e.label,
        value: e.value,
        intensity: quantizeIntensity(e.value, maxVal),
        eventCount: e.list.length,
        events: e.list,
      })),
    };
  };

  const hourRes = finalizeLinear(byHour.map((list, h) => ({ key: String(h), label: `${String(h).padStart(2, '0')}:00`, list })));
  const dowRes = finalizeLinear(byDow.map((list, d) => ({ key: String(d), label: DAY_OF_WEEK_LABELS[d], list })));
  const weekRes = finalizeLinear(
    Array.from(byWeekMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, list]) => ({ key: k, label: k, list }))
  );
  const monthRes = finalizeLinear(
    Array.from(byMonthMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, list]) => ({ key: k, label: k, list }))
  );
  const yearRes = finalizeLinear(
    Array.from(byYearMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([k, list]) => ({ key: k, label: k, list }))
  );

  return {
    metric,
    year,
    availableYears,
    annualDays,
    dayByHourMatrix,
    byHourOfDay: hourRes.cells,
    byDayOfWeek: dowRes.cells,
    byWeek: weekRes.cells,
    byMonth: monthRes.cells,
    byYear: yearRes.cells,
    maxValues: {
      annualDay: maxAnnual,
      dayByHour: maxDayByHour,
      hour: hourRes.maxVal,
      dayOfWeek: dowRes.maxVal,
      week: weekRes.maxVal,
      month: monthRes.maxVal,
      year: yearRes.maxVal,
    },
  };
}

// --- Listening Session Reconstructor (Exact Sequences + 1-Click Replay) ---

export interface ReconstructedListeningSession {
  sessionGroupId: string;
  dateIso: string;
  startedAt: string;
  endedAt: string;
  totalListenedSec: number;
  qualifiedPlays: number;
  completedPlays: number;
  skipCount: number;
  uniqueTracks: number;
  deviceId: string;
  playlistName?: string;
  events: ListeningSessionEvent[]; // exact chronological playback order!
}

export function groupEventsIntoSessions(
  events: ListeningSessionEvent[],
  gapMinutes = 30
): ReconstructedListeningSession[] {
  if (!events.length) return [];
  const asc = [...events].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const groups: ListeningSessionEvent[][] = [];
  let cur: ListeningSessionEvent[] = [];
  let lastEndMs = 0;

  for (const ev of asc) {
    const startMs = Date.parse(ev.startedAt) || Date.parse(ev.endedAt) || 0;
    const endMs = Date.parse(ev.endedAt) || startMs;
    const sameExplicitGroup =
      cur.length > 0 && ev.sessionGroupId && cur[cur.length - 1].sessionGroupId === ev.sessionGroupId;
    const withinGap = cur.length > 0 && startMs - lastEndMs <= gapMinutes * 60_000;

    if (cur.length === 0 || sameExplicitGroup || withinGap) {
      cur.push(ev);
    } else {
      groups.push(cur);
      cur = [ev];
    }
    lastEndMs = Math.max(lastEndMs, endMs);
  }
  if (cur.length) groups.push(cur);

  return groups
    .map((list, idx) => {
      const first = list[0];
      const last = list[list.length - 1];
      const uniq = new Set(list.map((e) => `${e.serverId}:${e.trackId}`));
      const playlistName = list.find((e) => e.playlistName)?.playlistName;
      return {
        sessionGroupId: first.sessionGroupId || `session_${first.dateIso}_${idx}`,
        dateIso: first.dateIso,
        startedAt: first.startedAt,
        endedAt: last.endedAt,
        totalListenedSec: Math.round(list.reduce((s, e) => s + e.listenedSec, 0)),
        qualifiedPlays: list.filter((e) => e.qualifiedPlay).length,
        completedPlays: list.filter((e) => e.completedPlay).length,
        skipCount: list.filter((e) => e.skipped).length,
        uniqueTracks: uniq.size,
        deviceId: first.deviceId || 'unknown',
        playlistName,
        events: list,
      };
    })
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

// --- Customizable Artist, Album & Genre Rankings (All 9 Ranking Metrics) ---

export type EntityRankingMetric =
  | 'totalListenedSec'
  | 'qualifiedPlays'
  | 'completedPlays'
  | 'avgRatingHalfStars'
  | 'avgCompletionPct'
  | 'uniqueSongsExplored'
  | 'listeningFrequencyPerMonth'
  | 'recentActivityScore'
  | 'skipPct';

export interface EntityRankingRow {
  key: string;
  label: string;
  subtitle?: string;
  entityType: 'artist' | 'album' | 'genre';
  entityId?: string;
  serverId?: string;
  totalListenedSec: number;
  qualifiedPlays: number;
  completedPlays: number;
  totalStarts: number;
  skipCount: number;
  skipPct: number;
  avgCompletionPct: number;
  avgRatingHalfStars: number;
  ratedTracksCount: number;
  uniqueSongsExplored: number;
  catalogTracksCount: number;
  listeningFrequencyPerMonth: number;
  recentActivityScore: number; // weighted plays in last 14 days
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  topTrackTitles: string[];
  tracks: Array<{ serverId: string; trackId: string; title: string }>;
}

export function buildEntityRankings(
  events: ListeningSessionEvent[],
  profileScope: string,
  entityType: 'artist' | 'album' | 'genre',
  sortBy: EntityRankingMetric = 'totalListenedSec',
  opts: {
    catalogTracks?: Array<{ track: NavidromeTrack; ratingHalfStars: number }>;
    nowMs?: number;
    artistAttribution?: ArtistAttribution;
    deviceIds?: string[];
  } = {}
): EntityRankingRow[] {
  const nowMs = opts.nowMs ?? Date.now();
  const recent14dMs = nowMs - 14 * 86_400_000;

  const attribution = opts.artistAttribution ?? createArtistAttribution(undefined, undefined, opts.catalogTracks?.map((item) => item.track));
  const entities = (t: Pick<NavidromeTrack, 'serverId' | 'artist' | 'album' | 'albumId' | 'genre'>) => {
    if (entityType === 'artist') return attribution.shares(t);
    const label = entityType === 'album' ? t.album || 'Unknown Album' : t.genre || 'Untagged';
    const key = entityType === 'album' ? `${t.serverId}:${t.albumId || label.toLowerCase()}` : label.toLowerCase();
    return [{ key, label, weight: 1, entityId: entityType === 'album' ? t.albumId : undefined }];
  };
  const device = opts.deviceIds?.length === 1 && !['this_device', 'legacy', 'external', 'unverified'].includes(opts.deviceIds[0])
    ? opts.deviceIds[0] : undefined;
  const rating = (serverId: string, trackId: string, fallback?: number) => {
    if (musicRatings.getRatingScope() === 'device' && device) {
      return musicRatings.getCachedDeviceRating(profileScope, serverId, trackId, device)?.halfStars ??
        musicRatings.getSharedHalfStars(profileScope, serverId, trackId);
    }
    return fallback ?? musicRatings.getCachedHalfStars(profileScope, serverId, trackId);
  };
  const catalogMeta = new Map<string, { label: string; entityId?: string; serverId: string; tracks: Map<string, { serverId: string; trackId: string; title: string }>; ratings: Map<string, number> }>();
  for (const item of opts.catalogTracks ?? []) {
    const t = item.track;
    for (const entity of entities(t)) {
      const cur = catalogMeta.get(entity.key) ?? { label: entity.label, entityId: entity.entityId, serverId: t.serverId, tracks: new Map(), ratings: new Map() };
      const tk = JSON.stringify([t.serverId, t.id]);
      cur.tracks.set(tk, { serverId: t.serverId, trackId: t.id, title: t.title });
      const value = rating(t.serverId, t.id, item.ratingHalfStars);
      if (value > 0) cur.ratings.set(tk, value);
      catalogMeta.set(entity.key, cur);
    }
  }

  const buckets = new Map<string, {
    label: string;
    subtitle?: string;
    entityId?: string;
    serverId?: string;
    totalListenedSec: number;
    qualifiedPlays: number;
    completedPlays: number;
    totalStarts: number;
    skipCount: number;
    sumCoverage: number;
    trackSet: Map<string, { serverId: string; trackId: string; title: string }>;
    trackCounts: Map<string, number>;
    ratingByTrack: Map<string, number>;
    firstPlayedAt: string | null;
    lastPlayedAt: string | null;
    recentScore: number;
  }>();

  for (const ev of events) {
    for (const { key, label, weight, entityId } of entities(ev)) {
      let b = buckets.get(key);
      if (!b) {
        b = {
          label,
          subtitle: entityType === 'album' ? ev.artist : undefined,
          entityId,
          serverId: ev.serverId,
          totalListenedSec: 0,
          qualifiedPlays: 0,
          completedPlays: 0,
          totalStarts: 0,
          skipCount: 0,
          sumCoverage: 0,
          trackSet: new Map(),
          trackCounts: new Map(),
          ratingByTrack: new Map(),
          firstPlayedAt: null,
          lastPlayedAt: null,
          recentScore: 0,
        };
        buckets.set(key, b);
      }

      b.totalStarts += weight;
      b.totalListenedSec += ev.listenedSec * weight;
      if (ev.qualifiedPlay) b.qualifiedPlays += weight;
      if (ev.completedPlay) b.completedPlays += weight;
      if (ev.skipped) b.skipCount += weight;
      b.sumCoverage += ev.uniqueCoveragePct * weight;
      const tk = JSON.stringify([ev.serverId, ev.trackId]);
      b.trackSet.set(tk, { serverId: ev.serverId, trackId: ev.trackId, title: ev.title });
      b.trackCounts.set(tk, (b.trackCounts.get(tk) ?? 0) + (ev.qualifiedPlay ? 1 : 0.25) * weight);

      const r = rating(ev.serverId, ev.trackId);
      if (r > 0) b.ratingByTrack.set(tk, r);

      if (!b.firstPlayedAt || ev.startedAt < b.firstPlayedAt) b.firstPlayedAt = ev.startedAt;
      if (!b.lastPlayedAt || ev.endedAt > b.lastPlayedAt) b.lastPlayedAt = ev.endedAt;
      const endMs = Date.parse(ev.endedAt) || 0;
      if (endMs >= recent14dMs) {
        b.recentScore += (ev.listenedSec / 60 + (ev.completedPlay ? 2 : ev.qualifiedPlay ? 1 : 0)) * weight;
      }
    }
  }

  const rows: EntityRankingRow[] = [];
  for (const [key, b] of buckets.entries()) {
    const cat = catalogMeta.get(key);
    const ratings = new Map([...b.ratingByTrack, ...(cat?.ratings ?? [])]);
    const ratedTracksCount = ratings.size;
    const avgRatingHalfStars = ratedTracksCount ? [...ratings.values()].reduce((sum, value) => sum + value, 0) / ratedTracksCount : 0;

    const firstMs = b.firstPlayedAt ? Date.parse(b.firstPlayedAt) : NaN;
    const spanMonths = Number.isFinite(firstMs) ? Math.max(1, (nowMs - firstMs) / (30 * 86_400_000)) : 1;
    const topTrackTitles = Array.from(b.trackCounts.entries())
      .sort((a, x) => x[1] - a[1])
      .slice(0, 5)
      .map(([t]) => b.trackSet.get(t)!.title);
    const tracks = [...new Map([...b.trackSet, ...(cat?.tracks ?? [])]).values()];

    rows.push({
      key,
      label: b.label,
      subtitle: b.subtitle,
      entityType,
      entityId: b.entityId,
      serverId: b.serverId,
      totalListenedSec: b.totalListenedSec,
      qualifiedPlays: b.qualifiedPlays,
      completedPlays: b.completedPlays,
      totalStarts: b.totalStarts,
      skipCount: b.skipCount,
      skipPct: b.totalStarts > 0 ? (b.skipCount / b.totalStarts) * 100 : 0,
      avgCompletionPct: b.totalStarts > 0 ? Math.min(100, b.sumCoverage / b.totalStarts) : 0,
      avgRatingHalfStars,
      ratedTracksCount,
      uniqueSongsExplored: b.trackSet.size,
      catalogTracksCount: tracks.length,
      listeningFrequencyPerMonth: b.qualifiedPlays / spanMonths,
      recentActivityScore: b.recentScore,
      firstPlayedAt: b.firstPlayedAt,
      lastPlayedAt: b.lastPlayedAt,
      topTrackTitles,
      tracks,
    });
  }

  if (entityType === 'artist') {
    for (const [key, cat] of catalogMeta) {
      if (buckets.has(key)) continue;
      rows.push({
        key, label: cat.label, entityId: cat.entityId, serverId: cat.serverId, entityType,
        totalListenedSec: 0, qualifiedPlays: 0, completedPlays: 0, totalStarts: 0, skipCount: 0, skipPct: 0,
        avgCompletionPct: 0, avgRatingHalfStars: cat.ratings.size ? [...cat.ratings.values()].reduce((a, b) => a + b, 0) / cat.ratings.size : 0,
        ratedTracksCount: cat.ratings.size, uniqueSongsExplored: 0, catalogTracksCount: cat.tracks.size,
        listeningFrequencyPerMonth: 0, recentActivityScore: 0, firstPlayedAt: null, lastPlayedAt: null,
        topTrackTitles: [], tracks: [...cat.tracks.values()],
      });
    }
  }
  return rows.sort((a, b) => (b[sortBy] - a[sortBy]) || (b.totalListenedSec - a.totalListenedSec) || a.label.localeCompare(b.label));
}

// --- Diversity Statistics (Shannon Entropy Normalized 0..100) ---

export interface DiversityStats {
  artistDiversityPct: number;
  genreDiversityPct: number;
  topArtistSharePct: number;
  topGenreSharePct: number;
  uniqueArtists: number;
  uniqueGenres: number;
}

export function computeListeningDiversity(report: ListeningDashboardReport): DiversityStats {
  const calcEntropyPct = (groups: GroupStatRow[]) => {
    const total = groups.reduce((s, g) => s + g.totalListenedSec, 0);
    if (total <= 0 || groups.length <= 1) return { diversityPct: groups.length === 1 ? 0 : 0, topSharePct: groups.length ? 100 : 0 };
    let h = 0;
    for (const g of groups) {
      if (g.totalListenedSec <= 0) continue;
      const p = g.totalListenedSec / total;
      h -= p * Math.log2(p);
    }
    const maxH = Math.log2(groups.length);
    return {
      diversityPct: maxH > 0 ? Math.round((h / maxH) * 1000) / 10 : 0,
      topSharePct: Math.round((groups[0].totalListenedSec / total) * 1000) / 10,
    };
  };

  const a = calcEntropyPct(report.topArtists);
  const g = calcEntropyPct(report.byGenre);
  return {
    artistDiversityPct: a.diversityPct,
    genreDiversityPct: g.diversityPct,
    topArtistSharePct: a.topSharePct,
    topGenreSharePct: g.topSharePct,
    uniqueArtists: report.topArtists.length,
    uniqueGenres: report.byGenre.length,
  };
}

// --- Personal Music Wrapped (Weekly / Monthly / Quarterly / Annual / Lifetime / Custom) & Period Comparison ---

export type WrappedPreset = 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'lifetime' | 'custom';

export interface MusicWrappedReport {
  preset: WrappedPreset;
  artistCredit: ArtistCreditPolicy & { role: ArtistRoleView };
  title: string;
  subtitle: string;
  fromDateIso?: string;
  toDateIso?: string;
  hasData: boolean;
  totalHours: number;
  totalMinutes: number;
  totalPlays: number;
  completedPlays: number;
  uniqueSongs: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  longestStreakDays: number;
  avgCompletionPct: number;
  skipPct: number;
  offlineSharePct: number;
  peakHourOfDay: number | null;
  peakDayOfWeek: string | null;
  topSongs: ComputedTrackMetrics[];
  topArtists: GroupStatRow[];
  topAlbums: GroupStatRow[];
  favoriteGenres: GroupStatRow[];
  highestRatedSongs: Array<{ trackId: string; serverId: string; title: string; artist: string; album: string; halfStars: number }>;
  mostSkippedSongs: ComputedTrackMetrics[];
  newDiscoveries: ListeningDashboardReport['newDiscoveries'];
  diversity: DiversityStats;
  trendsByDay: ListeningDashboardReport['byDay'];
  trendsByMonth: ListeningDashboardReport['byMonth'];
  preferenceShifts: Array<{ genre: string; currentSharePct: number; previousSharePct: number; deltaPct: number }>;
  milestonesReachedInPeriod: string[];
  heatmap: ListeningHeatmapsBundle;
}

export interface PeriodComparisonReport {
  labelA: string;
  labelB: string;
  hoursA: number;
  hoursB: number;
  hoursDelta: number;
  playsA: number;
  playsB: number;
  playsDelta: number;
  uniqueSongsA: number;
  uniqueSongsB: number;
  uniqueArtistsA: number;
  uniqueArtistsB: number;
  completionPctA: number;
  completionPctB: number;
  skipPctA: number;
  skipPctB: number;
  diversityA: DiversityStats;
  diversityB: DiversityStats;
  genreShifts: Array<{ genre: string; shareAPct: number; shareBPct: number; deltaPct: number }>;
  newArtistsInB: string[];
  droppedArtistsFromA: string[];
}

export function resolveWrappedBounds(
  preset: WrappedPreset,
  anchorDateIso = getLocalDateIso(),
  customFrom?: string,
  customTo?: string
): { title: string; subtitle: string; fromDateIso?: string; toDateIso?: string; prevFrom?: string; prevTo?: string } {
  const [y, m, d] = anchorDateIso.split('-').map(Number);
  const anchor = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const iso = (dt: Date) => dt.toISOString().slice(0, 10);

  if (preset === 'lifetime') {
    return { title: 'Lifetime Music Review', subtitle: 'All measured Planaday listening history' };
  }
  if (preset === 'custom') {
    return {
      title: 'Custom Music Wrapped',
      subtitle: `${customFrom || 'Start'} to ${customTo || anchorDateIso}`,
      fromDateIso: customFrom || undefined,
      toDateIso: customTo || anchorDateIso,
    };
  }
  if (preset === 'weekly') {
    const start = new Date(anchor.getTime() - 6 * 86_400_000);
    const prevEnd = new Date(start.getTime() - 86_400_000);
    const prevStart = new Date(prevEnd.getTime() - 6 * 86_400_000);
    return {
      title: 'Weekly Music Review',
      subtitle: `${iso(start)} – ${iso(anchor)}`,
      fromDateIso: iso(start),
      toDateIso: iso(anchor),
      prevFrom: iso(prevStart),
      prevTo: iso(prevEnd),
    };
  }
  if (preset === 'monthly') {
    const start = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1));
    const end = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0));
    const prevStart = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - 1, 1));
    const prevEnd = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 0));
    return {
      title: `Monthly Music Wrapped · ${iso(start).slice(0, 7)}`,
      subtitle: `${iso(start)} – ${iso(end)}`,
      fromDateIso: iso(start),
      toDateIso: iso(end),
      prevFrom: iso(prevStart),
      prevTo: iso(prevEnd),
    };
  }
  if (preset === 'quarterly') {
    const q = Math.floor(anchor.getUTCMonth() / 3);
    const start = new Date(Date.UTC(anchor.getUTCFullYear(), q * 3, 1));
    const end = new Date(Date.UTC(anchor.getUTCFullYear(), q * 3 + 3, 0));
    const prevStart = new Date(Date.UTC(anchor.getUTCFullYear(), (q - 1) * 3, 1));
    const prevEnd = new Date(Date.UTC(anchor.getUTCFullYear(), q * 3, 0));
    return {
      title: `Q${q + 1} ${anchor.getUTCFullYear()} Music Wrapped`,
      subtitle: `${iso(start)} – ${iso(end)}`,
      fromDateIso: iso(start),
      toDateIso: iso(end),
      prevFrom: iso(prevStart),
      prevTo: iso(prevEnd),
    };
  }
  // annual
  const yr = anchor.getUTCFullYear();
  return {
    title: `${yr} Annual Music Wrapped`,
    subtitle: `${yr}-01-01 – ${yr}-12-31`,
    fromDateIso: `${yr}-01-01`,
    toDateIso: `${yr}-12-31`,
    prevFrom: `${yr - 1}-01-01`,
    prevTo: `${yr - 1}-12-31`,
  };
}

export function compareListeningPeriods(
  reportA: ListeningDashboardReport,
  reportB: ListeningDashboardReport,
  labelA: string,
  labelB: string
): PeriodComparisonReport {
  const totalA = Math.max(1, reportA.totalListenedSec);
  const totalB = Math.max(1, reportB.totalListenedSec);
  const genreKeys = new Set([...reportA.byGenre.map((g) => g.label), ...reportB.byGenre.map((g) => g.label)]);
  const mapA = new Map(reportA.byGenre.map((g) => [g.label, (g.totalListenedSec / totalA) * 100]));
  const mapB = new Map(reportB.byGenre.map((g) => [g.label, (g.totalListenedSec / totalB) * 100]));
  const genreShifts = Array.from(genreKeys)
    .map((genre) => {
      const shareAPct = Math.round((mapA.get(genre) ?? 0) * 10) / 10;
      const shareBPct = Math.round((mapB.get(genre) ?? 0) * 10) / 10;
      return { genre, shareAPct, shareBPct, deltaPct: Math.round((shareBPct - shareAPct) * 10) / 10 };
    })
    .sort((x, y) => Math.abs(y.deltaPct) - Math.abs(x.deltaPct))
    .slice(0, 12);

  const artistsA = new Set(reportA.topArtists.map((a) => a.key));
  const artistsB = new Set(reportB.topArtists.map((a) => a.key));
  const newArtistsInB = reportB.topArtists.filter((a) => !artistsA.has(a.key)).slice(0, 10).map((a) => a.label);
  const droppedArtistsFromA = reportA.topArtists.filter((a) => !artistsB.has(a.key)).slice(0, 10).map((a) => a.label);

  return {
    labelA,
    labelB,
    hoursA: Math.round(reportA.totalHours * 100) / 100,
    hoursB: Math.round(reportB.totalHours * 100) / 100,
    hoursDelta: Math.round((reportB.totalHours - reportA.totalHours) * 100) / 100,
    playsA: reportA.qualifiedPlays,
    playsB: reportB.qualifiedPlays,
    playsDelta: reportB.qualifiedPlays - reportA.qualifiedPlays,
    uniqueSongsA: reportA.uniqueTracksPlayed,
    uniqueSongsB: reportB.uniqueTracksPlayed,
    uniqueArtistsA: reportA.uniqueArtistsPlayed,
    uniqueArtistsB: reportB.uniqueArtistsPlayed,
    completionPctA: Math.round(reportA.avgCompletionPct * 10) / 10,
    completionPctB: Math.round(reportB.avgCompletionPct * 10) / 10,
    skipPctA: Math.round(reportA.skipPct * 10) / 10,
    skipPctB: Math.round(reportB.skipPct * 10) / 10,
    diversityA: computeListeningDiversity(reportA),
    diversityB: computeListeningDiversity(reportB),
    genreShifts,
    newArtistsInB,
    droppedArtistsFromA,
  };
}

export async function buildMusicWrapped(
  profileScope: string,
  preset: WrappedPreset,
  opts: { anchorDateIso?: string; customFrom?: string; customTo?: string } &
    Pick<AnalyticsQueryFilter, 'serverId' | 'deviceIds' | 'artistAttribution' | 'playbackMode'> = {}
): Promise<MusicWrappedReport> {
  const bounds = resolveWrappedBounds(preset, opts.anchorDateIso, opts.customFrom, opts.customTo);
  const [report, prevReport] = await Promise.all([
    buildListeningDashboardReport({
      profileScope,
      fromDateIso: bounds.fromDateIso,
      toDateIso: bounds.toDateIso,
      serverId: opts.serverId,
      deviceIds: opts.deviceIds,
      artistAttribution: opts.artistAttribution,
      playbackMode: opts.playbackMode,
    }),
    bounds.prevFrom && bounds.prevTo
      ? buildListeningDashboardReport({
          profileScope,
          fromDateIso: bounds.prevFrom,
          toDateIso: bounds.prevTo,
          serverId: opts.serverId,
          deviceIds: opts.deviceIds,
          artistAttribution: opts.artistAttribution,
          playbackMode: opts.playbackMode,
        })
      : Promise.resolve(null),
  ]);

  const heatmapYear = bounds.toDateIso ? Number(bounds.toDateIso.slice(0, 4)) : new Date().getFullYear();
  const heatmap = buildListeningHeatmaps(report.events, 'minutes', heatmapYear);

  const peakHour = report.byHourOfDay.reduce<{ hour: number; minutes: number } | null>(
    (best, cur) => (cur.minutes > (best?.minutes ?? 0) ? cur : best),
    null
  );
  const peakDow = heatmap.byDayOfWeek.reduce<HeatmapCell | null>(
    (best, cur) => (cur.value > (best?.value ?? 0) ? cur : best),
    null
  );
  const totalMode = report.offlineEvents + report.streamedEvents;

  // Highest-rated songs listened to in period (or rated in period)
  await musicRatings.ensureScopeLoaded(profileScope);
  const highestRatedSongs = report.topSongs
    .filter((s) => s.ratingHalfStars > 0)
    .sort((a, b) => b.ratingHalfStars - a.ratingHalfStars || b.qualifiedPlays - a.qualifiedPlays)
    .slice(0, 10)
    .map((s) => ({
      trackId: s.trackId,
      serverId: s.serverId,
      title: s.title,
      artist: s.artist,
      album: s.album,
      halfStars: s.ratingHalfStars,
    }));

  const preferenceShifts = prevReport
    ? compareListeningPeriods(prevReport, report, 'Previous', bounds.title).genreShifts.map((g) => ({
        genre: g.genre,
        currentSharePct: g.shareBPct,
        previousSharePct: g.shareAPct,
        deltaPct: g.deltaPct,
      }))
    : [];

  const milestonesReachedInPeriod: string[] = [];
  if (report.totalHours >= 100) milestonesReachedInPeriod.push(`100+ listening hours (${report.totalHours.toFixed(1)}h)`);
  else if (report.totalHours >= 25) milestonesReachedInPeriod.push(`25+ listening hours (${report.totalHours.toFixed(1)}h)`);
  if (report.uniqueTracksPlayed >= 500) milestonesReachedInPeriod.push(`${report.uniqueTracksPlayed} unique songs explored`);
  else if (report.uniqueTracksPlayed >= 100) milestonesReachedInPeriod.push(`100+ unique songs (${report.uniqueTracksPlayed})`);
  if (report.longestStreakDays >= 7) milestonesReachedInPeriod.push(`${report.longestStreakDays}-day listening streak`);
  if (report.newDiscoveries.length >= 25) milestonesReachedInPeriod.push(`${report.newDiscoveries.length} brand-new discoveries`);

  return {
    preset,
    artistCredit: { ...report.artistAttribution.policy, role: report.artistAttribution.role },
    title: bounds.title,
    subtitle: bounds.subtitle,
    fromDateIso: bounds.fromDateIso,
    toDateIso: bounds.toDateIso,
    hasData: report.measuredEventsCount > 0,
    totalHours: Math.round(report.totalHours * 100) / 100,
    totalMinutes: Math.round(report.totalMinutes * 10) / 10,
    totalPlays: report.qualifiedPlays,
    completedPlays: report.completedPlays,
    uniqueSongs: report.uniqueTracksPlayed,
    uniqueArtists: report.uniqueArtistsPlayed,
    uniqueAlbums: report.uniqueAlbumsPlayed,
    longestStreakDays: report.longestStreakDays,
    avgCompletionPct: Math.round(report.avgCompletionPct * 10) / 10,
    skipPct: Math.round(report.skipPct * 10) / 10,
    offlineSharePct: totalMode > 0 ? Math.round((report.offlineEvents / totalMode) * 1000) / 10 : 0,
    peakHourOfDay: peakHour ? peakHour.hour : null,
    peakDayOfWeek: peakDow && peakDow.value > 0 ? peakDow.label : null,
    topSongs: report.topSongs.slice(0, 10),
    topArtists: report.topArtists.slice(0, 10),
    topAlbums: report.topAlbums.slice(0, 10),
    favoriteGenres: report.byGenre.slice(0, 8),
    highestRatedSongs,
    mostSkippedSongs: report.mostSkippedSongs.slice(0, 8),
    newDiscoveries: report.newDiscoveries.slice(0, 15),
    diversity: computeListeningDiversity(report),
    trendsByDay: report.byDay,
    trendsByMonth: report.byMonth,
    preferenceShifts,
    milestonesReachedInPeriod,
    heatmap,
  };
}

/**
 * Generates a high-resolution PNG share card for Personal Music Wrapped using standard 2D Canvas
 * (100% local, cross-browser, never sends private listening data to external services).
 */
export async function exportWrappedToPngBlob(wrapped: MusicWrappedReport): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 1080, 1350);
  grad.addColorStop(0, '#161b26');
  grad.addColorStop(0.5, '#1f293d');
  grad.addColorStop(1, '#121620');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1350);

  // Subtle decorative glow circles
  ctx.fillStyle = 'rgba(210, 148, 72, 0.14)';
  ctx.beginPath();
  ctx.arc(920, 180, 260, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(92, 164, 140, 0.12)';
  ctx.beginPath();
  ctx.arc(160, 1180, 280, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#e5b168';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText('PLANADAY MUSIC WRAPPED', 72, 92);

  ctx.fillStyle = '#f8f5ef';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.fillText(wrapped.title.slice(0, 34), 72, 164);

  ctx.fillStyle = '#aeb7c7';
  ctx.font = '26px system-ui, sans-serif';
  ctx.fillText(wrapped.subtitle, 72, 208);

  // KPI cards (2x3)
  const kpis = [
    ['Listening Hours', `${wrapped.totalHours.toFixed(1)}h`],
    ['Qualified Plays', String(wrapped.totalPlays)],
    ['Unique Songs', String(wrapped.uniqueSongs)],
    ['Unique Artists', String(wrapped.uniqueArtists)],
    ['Longest Streak', `${wrapped.longestStreakDays} days`],
    ['Avg Completion', `${wrapped.avgCompletionPct.toFixed(0)}%`],
  ];
  kpis.forEach(([label, value], i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 72 + col * 320;
    const y = 250 + row * 130;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x, y, 296, 108);
    ctx.fillStyle = '#aeb7c7';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText(label, x + 20, y + 36);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 38px system-ui, sans-serif';
    ctx.fillText(value, x + 20, y + 84);
  });

  // Top Artists
  ctx.fillStyle = '#e5b168';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText('Top Artists', 72, 566);
  wrapped.topArtists.slice(0, 5).forEach((a, idx) => {
    const y = 612 + idx * 46;
    ctx.fillStyle = '#f8f5ef';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(`${idx + 1}. ${a.label.slice(0, 32)}`, 72, y);
    ctx.fillStyle = '#9aa6ba';
    ctx.fillText(`${(a.totalListenedSec / 60).toFixed(0)}m · ${a.qualifiedPlays} plays`, 660, y);
  });

  // Top Songs
  ctx.fillStyle = '#e5b168';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText('Top Songs', 72, 886);
  wrapped.topSongs.slice(0, 5).forEach((s, idx) => {
    const y = 932 + idx * 46;
    ctx.fillStyle = '#f8f5ef';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(`${idx + 1}. ${s.title.slice(0, 26)} — ${s.artist.slice(0, 18)}`, 72, y);
    ctx.fillStyle = '#9aa6ba';
    ctx.fillText(`${s.qualifiedPlays} plays`, 840, y);
  });

  // Top Genres Footer
  ctx.fillStyle = '#e5b168';
  ctx.font = 'bold 24px system-ui, sans-serif';
  ctx.fillText('Top Genres & Diversity', 72, 1200);
  ctx.fillStyle = '#d3dbe8';
  ctx.font = '22px system-ui, sans-serif';
  const genreLine = wrapped.favoriteGenres.slice(0, 4).map((g) => g.label).join(' · ') || 'Not yet tagged';
  ctx.fillText(
    `${genreLine}  |  Artist Diversity ${wrapped.diversity.artistDiversityPct.toFixed(0)}%`,
    72,
    1240
  );

  ctx.fillStyle = '#7e8aa0';
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillText('Generated privately on-device by Planaday Music (zero external AI upload)', 72, 1304);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

/**
 * Generates a vector PDF summary of Personal Music Wrapped completely offline using `pdf-lib`.
 */
export async function exportWrappedToPdfBytes(wrapped: MusicWrappedReport): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdf.embedFont(StandardFonts.Helvetica);

  const safeAscii = (s: string) => s.replace(/[^\x20-\x7E]/g, '?');
  let y = 744;

  page.drawText('PLANADAY MUSIC WRAPPED', { x: 48, y, size: 11, font: fontBold, color: rgb(0.65, 0.42, 0.16) });
  y -= 24;
  page.drawText(safeAscii(wrapped.title), { x: 48, y, size: 22, font: fontBold, color: rgb(0.12, 0.15, 0.2) });
  y -= 18;
  page.drawText(safeAscii(wrapped.subtitle), { x: 48, y, size: 11, font: fontReg, color: rgb(0.38, 0.42, 0.48) });
  y -= 28;

  const summaryLine = `Hours: ${wrapped.totalHours.toFixed(1)}h  |  Plays: ${wrapped.totalPlays}  |  Songs: ${wrapped.uniqueSongs}  |  Artists: ${wrapped.uniqueArtists}  |  Albums: ${wrapped.uniqueAlbums}  |  Streak: ${wrapped.longestStreakDays}d`;
  page.drawText(safeAscii(summaryLine), { x: 48, y, size: 10.5, font: fontBold, color: rgb(0.18, 0.22, 0.28) });
  y -= 16;
  const qualityLine = `Avg Completion: ${wrapped.avgCompletionPct.toFixed(1)}%  |  Skip Rate: ${wrapped.skipPct.toFixed(1)}%  |  Offline Share: ${wrapped.offlineSharePct.toFixed(1)}%  |  Artist Diversity: ${wrapped.diversity.artistDiversityPct.toFixed(0)}%`;
  page.drawText(safeAscii(qualityLine), { x: 48, y, size: 9.5, font: fontReg, color: rgb(0.35, 0.39, 0.45) });
  y -= 28;

  const drawList = (heading: string, rows: string[]) => {
    if (y < 90) return;
    page.drawText(safeAscii(heading), { x: 48, y, size: 13, font: fontBold, color: rgb(0.14, 0.18, 0.26) });
    y -= 16;
    if (!rows.length) {
      page.drawText('No measured entries in this period.', { x: 56, y, size: 9.5, font: fontReg, color: rgb(0.45, 0.48, 0.54) });
      y -= 18;
      return;
    }
    for (const line of rows) {
      if (y < 60) break;
      page.drawText(safeAscii(line.slice(0, 92)), { x: 56, y, size: 9.5, font: fontReg, color: rgb(0.18, 0.2, 0.24) });
      y -= 14;
    }
    y -= 10;
  };

  drawList(
    'Top Songs',
    wrapped.topSongs.slice(0, 8).map((s, i) => `${i + 1}. ${s.title} - ${s.artist} (${s.qualifiedPlays} plays, ${s.totalMinutesListened.toFixed(1)}m, ${s.avgPlayedPct.toFixed(0)}% avg)`)
  );
  drawList(
    'Top Artists',
    wrapped.topArtists.slice(0, 8).map((a, i) => `${i + 1}. ${a.label} (${(a.totalListenedSec / 60).toFixed(1)}m, ${a.qualifiedPlays} plays, ${a.uniqueTracks} songs)`)
  );
  drawList(
    'Top Albums',
    wrapped.topAlbums.slice(0, 6).map((a, i) => `${i + 1}. ${a.label} - ${a.subtitle || ''} (${(a.totalListenedSec / 60).toFixed(1)}m, ${a.qualifiedPlays} plays)`)
  );
  drawList(
    'Favorite Genres & Milestones',
    [
      ...wrapped.favoriteGenres.slice(0, 5).map((g) => `Genre: ${g.label} (${(g.totalListenedSec / 60).toFixed(1)}m, ${g.qualifiedPlays} plays)`),
      ...wrapped.milestonesReachedInPeriod.map((m) => `Milestone: ${m}`),
    ]
  );

  page.drawText('Generated locally by Planaday Music (private on-device data; no external AI transmission).', {
    x: 48,
    y: 36,
    size: 8.5,
    font: fontReg,
    color: rgb(0.45, 0.48, 0.54),
  });

  return pdf.save();
}

// --- Historical Listening Data Importer (Planaday JSON / ListenBrainz JSON / Last.fm CSV / Spotify JSON) ---

export async function importHistoricalListeningData(
  profileScope: string,
  rawText: string,
  format: 'planaday_json' | 'listenbrainz_json' | 'lastfm_csv' | 'spotify_json',
  defaultServerId = 'imported_history'
): Promise<{ importedCount: number; skippedDuplicates: number; errors: number }> {
  let importedCount = 0;
  let skippedDuplicates = 0;
  let errors = 0;
  const toPut: ListeningSessionEvent[] = [];

  const mkDeterministicId = (ts: string, artist: string, title: string) => {
    const clean = `${profileScope}|${ts}|${artist.toLowerCase()}|${title.toLowerCase()}`;
    let hash = 2166136261;
    for (let i = 0; i < clean.length; i++) {
      hash ^= clean.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `imp_${(hash >>> 0).toString(16)}_${ts.slice(0, 10)}`;
  };

  const pushCandidate = (c: {
    id?: string;
    title: string;
    artist: string;
    album?: string;
    genre?: string;
    year?: number;
    durationSec?: number;
    listenedSec?: number;
    playedAtIso: string;
    trackId?: string;
    serverId?: string;
  }) => {
    if (!c.title?.trim() || !c.artist?.trim()) {
      errors++;
      return;
    }
    const dt = new Date(c.playedAtIso);
    if (!Number.isFinite(dt.getTime())) {
      errors++;
      return;
    }
    const iso = dt.toISOString();
    const dur = Math.max(1, Math.round(c.durationSec || c.listenedSec || 180));
    const listened = Math.max(1, Math.round(c.listenedSec || dur));
    const cov = Math.min(100, Math.round((listened / dur) * 1000) / 10);
    const id = c.id || mkDeterministicId(iso, c.artist, c.title);

    toPut.push({
      id,
      profileScope,
      serverId: c.serverId || defaultServerId,
      trackId: c.trackId || `imp_trk_${c.artist.toLowerCase().replace(/[^a-z0-9]/g, '')}_${c.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      title: c.title.trim(),
      artist: c.artist.trim(),
      albumArtist: c.artist.trim(),
      album: (c.album || 'Imported History').trim(),
      genre: c.genre?.trim() || undefined,
      year: c.year,
      durationSec: dur,
      listenedSec: listened,
      uniqueCoveredSec: Math.min(dur, listened),
      uniqueCoveragePct: cov,
      outcome: cov >= 80 ? 'completed' : listened >= 30 ? 'qualified' : 'partial',
      qualifiedPlay: listened >= 30 || cov >= 50,
      completedPlay: cov >= 80,
      skipped: cov < 50 && listened < 30,
      earlySkip: listened < 30 && cov <= 20,
      lateSkip: false,
      isRepeat: false,
      offline: false,
      deviceId: 'historical_import',
      imported: true,
      startedAt: new Date(dt.getTime() - listened * 1000).toISOString(),
      endedAt: iso,
      dateIso: getLocalDateIso(dt),
      hourOfDay: dt.getHours(),
      source: 'historical_import',
    });
  };

  try {
    if (format === 'planaday_json') {
      const parsed = JSON.parse(rawText) as { events?: ListeningSessionEvent[] };
      for (const ev of parsed.events ?? []) {
        pushCandidate({
          id: ev.id,
          title: ev.title,
          artist: ev.artist,
          album: ev.album,
          genre: ev.genre,
          year: ev.year,
          durationSec: ev.durationSec,
          listenedSec: ev.listenedSec,
          playedAtIso: ev.endedAt || ev.startedAt,
          trackId: ev.trackId,
          serverId: ev.serverId,
        });
      }
    } else if (format === 'listenbrainz_json') {
      const parsed = JSON.parse(rawText);
      const arr = Array.isArray(parsed) ? parsed : parsed?.payload?.listens ?? [];
      for (const item of arr) {
        const meta = item.track_metadata || item;
        const tsMs = typeof item.listened_at === 'number' ? item.listened_at * 1000 : Date.parse(item.listened_at || '');
        pushCandidate({
          title: meta.track_name || meta.title || '',
          artist: meta.artist_name || meta.artist || '',
          album: meta.release_name || meta.album || '',
          durationSec: Math.round((meta.additional_info?.duration_ms ?? 180_000) / 1000),
          playedAtIso: new Date(tsMs).toISOString(),
        });
      }
    } else if (format === 'spotify_json') {
      const parsed = JSON.parse(rawText);
      const arr = Array.isArray(parsed) ? parsed : [];
      for (const item of arr) {
        const title = item.master_metadata_track_name || item.trackName || '';
        const artist = item.master_metadata_album_artist_name || item.artistName || '';
        const album = item.master_metadata_album_album_name || '';
        const msPlayed = Number(item.ms_played ?? item.msPlayed ?? 0);
        const ts = item.ts || item.endTime || '';
        pushCandidate({
          title,
          artist,
          album,
          listenedSec: Math.round(msPlayed / 1000),
          durationSec: Math.max(30, Math.round(msPlayed / 1000)),
          playedAtIso: ts,
        });
      }
    } else if (format === 'lastfm_csv') {
      // CSV format: artist,album,track,date_uts_or_iso (header optional)
      const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
        if (i === 0 && /artist/i.test(cols[0])) continue;
        if (cols.length < 4) {
          errors++;
          continue;
        }
        const [artist, album, title, rawDate] = cols;
        const asNum = Number(rawDate);
        const iso = Number.isFinite(asNum) && asNum > 1_000_000_000 ? new Date(asNum * 1000).toISOString() : rawDate;
        pushCandidate({ artist, album, title, playedAtIso: iso });
      }
    }
  } catch {
    return { importedCount: 0, skippedDuplicates: 0, errors: 1 };
  }

  // Deduplicate against existing listeningEvents
  const existing = await offlineMusicDb.listeningEvents.where('profileScope').equals(profileScope).primaryKeys();
  const existingSet = new Set(existing);
  const fresh: ListeningSessionEvent[] = [];
  for (const ev of toPut) {
    if (existingSet.has(ev.id)) {
      skippedDuplicates++;
    } else {
      existingSet.add(ev.id);
      fresh.push(ev);
    }
  }

  if (fresh.length) {
    // Prompt 1.8: imported history is labelled external, never attributed to an installation, and syncs with the account.
    const labelled = fresh.map((ev) => ({ ...ev, imported: true, ...describeLegacyEventAttribution({ ...ev, imported: true }) }));
    await offlineMusicDb.listeningEvents.bulkPut(labelled);
    if (labelled.some((ev) => ev.syncState === 0)) notifyMusicSyncDirty();
    importedCount = fresh.length;
    // Notify subscribers cleanly
    await musicAnalytics.ensureScopeLoaded(profileScope);
  }
  return { importedCount, skippedDuplicates, errors };
}

// --- Listening History Calendar Digest & Fast Period Map (Calendar / Daily / Weekly / Monthly / Yearly Spreads) ---

export interface DateListeningDigest {
  dateIso: string;
  totalMinutes: number;
  qualifiedPlays: number;
  completedPlays: number;
  skippedCount: number;
  events: ListeningSessionEvent[];
  sessions: ReconstructedListeningSession[];
  uniqueArtists: string[];
  uniqueAlbums: string[];
  newDiscoveries: ListeningSessionEvent[];
  skippedEvents: ListeningSessionEvent[];
  ratingChanges: RatingHistoryTimelineEntry[];
}

export async function getListeningDigestForDate(
  profileScope: string,
  dateIso: string,
  deviceIds?: string[],
  opts: Pick<AnalyticsQueryFilter, 'artistAttribution' | 'serverId' | 'playbackMode'> = {},
): Promise<DateListeningDigest> {
  await musicRatings.ensureScopeLoaded(profileScope);
  const localIds = getLocalInstallationIds();
  const allEvents = (await offlineMusicDb.listeningEvents.where('profileScope').equals(profileScope).toArray())
    .filter((ev) => eventMatchesDeviceFilter(ev, deviceIds, localIds) &&
      (!opts.serverId || ev.serverId === opts.serverId) &&
      (!opts.playbackMode || opts.playbackMode === 'all' || ev.offline === (opts.playbackMode === 'offline')));
  const attribution = opts.artistAttribution ?? await loadArtistAttribution(profileScope, { events: allEvents });
  const dayEvents = allEvents
    .filter((e) => e.dateIso === dateIso)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));

  const firstEverByTrack = new Map<string, string>();
  for (const ev of allEvents) {
    const k = `${ev.serverId}:${ev.trackId}`;
    const prev = firstEverByTrack.get(k);
    if (!prev || ev.dateIso < prev) firstEverByTrack.set(k, ev.dateIso);
  }

  const seenDisc = new Set<string>();
  const newDiscoveries: ListeningSessionEvent[] = [];
  for (const ev of dayEvents) {
    const k = `${ev.serverId}:${ev.trackId}`;
    if (firstEverByTrack.get(k) === dateIso && !seenDisc.has(k)) {
      seenDisc.add(k);
      newDiscoveries.push(ev);
    }
  }

  const ratingChanges = musicRatings.getRatingHistoryTimeline(profileScope, {
    fromDateIso: dateIso,
    toDateIso: dateIso,
  });

  return {
    dateIso,
    totalMinutes: Math.round((dayEvents.reduce((s, e) => s + e.listenedSec, 0) / 60) * 10) / 10,
    qualifiedPlays: dayEvents.filter((e) => e.qualifiedPlay).length,
    completedPlays: dayEvents.filter((e) => e.completedPlay).length,
    skippedCount: dayEvents.filter((e) => e.skipped).length,
    events: dayEvents,
    sessions: groupEventsIntoSessions(dayEvents),
    uniqueArtists: [...new Map(dayEvents.flatMap((e) => attribution.shares(e).map((a) => [a.key, a.label] as const))).values()],
    uniqueAlbums: Array.from(new Set(dayEvents.map((e) => e.album).filter(Boolean))),
    newDiscoveries,
    skippedEvents: dayEvents.filter((e) => e.skipped),
    ratingChanges,
  };
}

export async function getListeningDailySummaryMap(
  profileScope: string,
  fromDateIso: string,
  toDateIso: string
): Promise<Map<string, { minutes: number; plays: number; topArtist: string }>> {
  const rows = await offlineMusicDb.listeningEvents
    .where('profileScope')
    .equals(profileScope)
    .filter((e) => e.dateIso >= fromDateIso && e.dateIso <= toDateIso)
    .toArray();
  const attribution = await loadArtistAttribution(profileScope, { events: rows });
  const byDay = new Map<string, { sec: number; plays: number; artists: Map<string, { label: string; seconds: number }> }>();
  for (const ev of rows) {
    let cur = byDay.get(ev.dateIso);
    if (!cur) {
      cur = { sec: 0, plays: 0, artists: new Map() };
      byDay.set(ev.dateIso, cur);
    }
    cur.sec += ev.listenedSec;
    if (ev.qualifiedPlay) cur.plays++;
    for (const share of attribution.shares(ev)) {
      cur.artists.set(share.key, { label: share.label, seconds: (cur.artists.get(share.key)?.seconds ?? 0) + ev.listenedSec * share.weight });
    }
  }
  const out = new Map<string, { minutes: number; plays: number; topArtist: string }>();
  for (const [dateIso, v] of byDay.entries()) {
    const topArtist = [...v.artists.values()].sort((a, b) => b.seconds - a.seconds)[0]?.label ?? '';
    out.set(dateIso, { minutes: Math.round(v.sec / 60), plays: v.plays, topArtist });
  }
  return out;
}

// --- Library Growth History Snapshots ---

export async function recordLibraryGrowthSnapshot(
  profileScope: string,
  serverId: string,
  enrichedTracks: Array<{ track: NavidromeTrack; ratingHalfStars: number; formatLower: string }>,
  downloads: OfflineTrackRecord[],
  dateIso = getLocalDateIso()
): Promise<LibraryGrowthSnapshotRecord | null> {
  if (!serverId || !enrichedTracks.length) return null;
  const albumSet = new Set<string>();
  const attribution = await loadArtistAttribution(profileScope, { catalog: enrichedTracks.map((t) => t.track) });
  const artistSet = new Set<string>();
  let totalDurationSec = 0;
  let losslessCount = 0;
  let ratedCount = 0;
  let ratingSum = 0;
  const lossless = new Set(['flac', 'alac', 'wav', 'aiff', 'aif', 'dsf', 'dff', 'wv', 'ape']);

  for (const item of enrichedTracks) {
    albumSet.add(item.track.albumId || `${item.track.artist}::${item.track.album}`.toLowerCase());
    for (const share of attribution.shares(item.track)) artistSet.add(share.key);
    totalDurationSec += item.track.durationSec || 0;
    if (lossless.has(item.formatLower)) losslessCount++;
    if (item.ratingHalfStars > 0) {
      ratedCount++;
      ratingSum += item.ratingHalfStars;
    }
  }

  const serverDownloads = downloads.filter((d) => d.serverId === serverId);
  const snap: LibraryGrowthSnapshotRecord = {
    id: `${profileScope}:${serverId}:${dateIso}`,
    profileScope,
    serverId,
    dateIso,
    totalTracks: enrichedTracks.length,
    totalAlbums: albumSet.size,
    totalArtists: artistSet.size,
    totalDurationSec: Math.round(totalDurationSec),
    losslessCount,
    downloadedCount: serverDownloads.length,
    downloadedBytes: serverDownloads.reduce((s, d) => s + (d.sizeBytes || 0), 0),
    ratedCount,
    avgHalfStars: ratedCount > 0 ? Math.round((ratingSum / ratedCount) * 10) / 10 : 0,
  };
  await offlineMusicDb.listeningSnapshots.put(snap).catch(() => undefined);
  return snap;
}

export async function listLibraryGrowthSnapshots(
  profileScope: string,
  serverId?: string
): Promise<LibraryGrowthSnapshotRecord[]> {
  const rows = await offlineMusicDb.listeningSnapshots.where('profileScope').equals(profileScope).toArray();
  return rows
    .filter((r) => !serverId || r.serverId === serverId)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
}
