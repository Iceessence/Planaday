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

import type { NavidromeTrack } from './navidrome';
import {
  offlineMusicDb,
  type ActiveSessionCheckpoint,
  type ListeningHistoryEntry,
  type ListeningSessionEvent,
  type TrackListeningStatsRecord,
} from './offlineMusic';
import { musicRatings } from './musicRatings';
import type { MusicStatsThresholds } from './types';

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

export function getLocalDateIso(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function getCurrentDeviceId(): string {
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
  profileScope: string;
  serverId: string;
  track: NavidromeTrack;
  deviceId: string;
  offline: boolean;
  playlistId?: string;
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
  public async startTrackSession(opts: {
    profileScope: string;
    track: NavidromeTrack;
    offline: boolean;
    startPositionSec: number;
    playing: boolean;
    speed?: number;
    playlistId?: string;
    source: 'planaday_web' | 'planaday_android_media3';
    previousEndReason?: 'manual_skip' | 'auto_ended' | 'replaced' | 'stopped';
    nowMs?: number;
  }): Promise<void> {
    const nowMs = opts.nowMs ?? Date.now();
    const trackKey = makeStatsKey(opts.profileScope, opts.track.serverId, opts.track.id);

    if (this.active && !this.active.finalized) {
      await this.finalizeActiveSession(opts.previousEndReason ?? 'replaced', nowMs);
    }

    const isRepeat = this.lastFinishedTrackKey === trackKey;
    const sessionId = `ms_${opts.profileScope}_${opts.track.serverId}_${opts.track.id}_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const pos = Math.max(0, opts.startPositionSec || 0);

    this.active = {
      sessionId,
      profileScope: opts.profileScope,
      serverId: opts.track.serverId,
      track: opts.track,
      deviceId: getCurrentDeviceId(),
      offline: opts.offline,
      playlistId: opts.playlistId,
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
    uniqueCoveredSec: number;
    completed: boolean;
    manualSkip: boolean;
    offline: boolean;
    startedAtIso: string;
    endedAtIso: string;
  }): Promise<void> {
    if (!ev.sessionId || ev.listenedSec < 1) return;
    const dur = Math.max(1, ev.track.durationSec || 1);
    const covEnd = Math.min(dur, Math.max(0, ev.uniqueCoveredSec));
    await this.commitFinalizedEvent({
      sessionId: ev.sessionId,
      profileScope: ev.profileScope,
      track: ev.track,
      deviceId: getCurrentDeviceId(),
      offline: ev.offline,
      startedAtIso: ev.startedAtIso,
      endedAtIso: ev.endedAtIso,
      listenedSec: ev.listenedSec,
      segments: covEnd > 0 ? [[0, covEnd]] : [],
      endReason: ev.completed ? 'auto_ended' : ev.manualSkip ? 'manual_skip' : 'stopped',
      isRepeat: false,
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

    return this.commitFinalizedEvent({
      sessionId: s.sessionId,
      profileScope: s.profileScope,
      track: s.track,
      deviceId: s.deviceId,
      offline: s.offline,
      playlistId: s.playlistId,
      startedAtIso: s.startedAtIso,
      endedAtIso: new Date(nowMs).toISOString(),
      listenedSec: s.listenedSec,
      segments: s.segments,
      endReason,
      isRepeat: s.isRepeat,
      source: s.source,
    });
  }

  private async commitFinalizedEvent(args: {
    sessionId: string;
    profileScope: string;
    track: NavidromeTrack;
    deviceId: string;
    offline: boolean;
    playlistId?: string;
    startedAtIso: string;
    endedAtIso: string;
    listenedSec: number;
    segments: Array<[number, number]>;
    endReason: 'auto_ended' | 'manual_skip' | 'replaced' | 'stopped' | 'crash_recovery';
    isRepeat: boolean;
    source: ListeningSessionEvent['source'];
  }): Promise<ListeningSessionEvent | null> {
    // Deduplication check: never double-count the same sessionId!
    const existingEv = await offlineMusicDb.listeningEvents.get(args.sessionId);
    if (existingEv) return existingEv;

    const dur = Math.max(0, args.track.durationSec || 0);
    const merged = mergeCoverageSegments(args.segments, dur);
    let uniqueCoveredSec = computeUniqueCoveredSeconds(merged, dur);
    let uniqueCoveragePct = dur > 0 ? Math.min(100, (uniqueCoveredSec / dur) * 100) : 0;

    // If auto-ended cleanly after continuous listening near the end, count remaining tail safely
    if (args.endReason === 'auto_ended' && dur > 0 && args.listenedSec >= dur * 0.75) {
      uniqueCoveragePct = Math.max(uniqueCoveragePct, Math.min(100, (args.listenedSec / dur) * 100));
      uniqueCoveredSec = Math.min(dur, (uniqueCoveragePct / 100) * dur);
    }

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
      startedAt: args.startedAtIso,
      endedAt: args.endedAtIso,
      dateIso: getLocalDateIso(endDate),
      hourOfDay: endDate.getHours(),
      source: args.source,
    };

    await offlineMusicDb.listeningEvents.put(event);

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
    await offlineMusicDb.history.put(histEntry).catch(() => undefined);

    // Incremental O(1) update to pre-aggregated per-track stats
    const map = await this.ensureScopeLoaded(args.profileScope);
    const key = makeStatsKey(args.profileScope, args.track.serverId, args.track.id);
    const prev = map.get(key);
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
      firstPlayedAt: prev?.firstPlayedAt ?? args.startedAtIso,
      lastPlayedAt: args.endedAtIso,
      offlinePlays: (prev?.offlinePlays ?? 0) + (args.offline ? 1 : 0),
      streamedPlays: (prev?.streamedPlays ?? 0) + (!args.offline ? 1 : 0),
      importedNavidromePlayCount: Math.max(prev?.importedNavidromePlayCount ?? 0, args.track.playCount ?? 0),
      updatedAt: args.endedAtIso,
    };

    await offlineMusicDb.trackStats.put(next);
    map.set(key, next);
    this.emit();
    return event;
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

  const events = allEvents.filter((ev) => {
    if (filter.fromDateIso && ev.dateIso < filter.fromDateIso) return false;
    if (filter.toDateIso && ev.dateIso > filter.toDateIso) return false;
    if (filter.serverId && ev.serverId !== filter.serverId) return false;
    if (filter.playbackMode === 'offline' && !ev.offline) return false;
    if (filter.playbackMode === 'streamed' && ev.offline) return false;
    return true;
  });

  // Track-level aggregation strictly from filtered events
  const trackMap = new Map<string, TrackListeningStatsRecord>();
  const aggregateGroup = (
    map: Map<string, { label: string; subtitle?: string; entityId?: string; serverId?: string; qualifiedPlays: number; totalStarts: number; completedPlays: number; skipCount: number; totalListenedSec: number; sumCoverage: number; tracks: Set<string> }>,
    key: string,
    label: string,
    ev: ListeningSessionEvent,
    extra?: { subtitle?: string; entityId?: string; serverId?: string }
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
    row.totalStarts++;
    if (ev.qualifiedPlay) row.qualifiedPlays++;
    if (ev.completedPlay) row.completedPlays++;
    if (ev.skipped) row.skipCount++;
    row.totalListenedSec += ev.listenedSec;
    row.sumCoverage += ev.uniqueCoveragePct;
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

    aggregateGroup(artistMap, ev.artist.toLowerCase(), ev.artist, ev, { entityId: ev.artistId, serverId: ev.serverId });
    const albArtist = ev.albumArtist || ev.artist;
    aggregateGroup(albumArtistMap, albArtist.toLowerCase(), albArtist, ev, { entityId: ev.artistId, serverId: ev.serverId });
    aggregateGroup(albumMap, `${ev.serverId}:${ev.albumId || ev.album.toLowerCase()}`, ev.album, ev, { subtitle: ev.artist, entityId: ev.albumId, serverId: ev.serverId });
    aggregateGroup(genreMap, (ev.genre || 'Untagged').toLowerCase(), ev.genre || 'Untagged', ev);
    if (ev.year && ev.year > 1800) {
      const dec = `${Math.floor(ev.year / 10) * 10}s`;
      aggregateGroup(decadeMap, dec, dec, ev);
      aggregateGroup(yearMap, String(ev.year), String(ev.year), ev);
    }
    aggregateGroup(deviceMap, ev.deviceId || 'unknown', ev.deviceId || 'Unknown Device', ev);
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
export function exportListeningHistoryCsv(events: ListeningSessionEvent[]): string {
  const headers = [
    'Event ID', 'Date', 'Started At', 'Ended At', 'Title', 'Artist', 'Album Artist', 'Album', 'Genre', 'Year',
    'Duration (s)', 'Listened (s)', 'Unique Coverage (%)', 'Outcome', 'Qualified Play', 'Completed', 'Skipped',
    'Early Skip', 'Late Skip', 'Repeat', 'Mode', 'Device', 'Source',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const e of events) {
    lines.push([
      e.id, e.dateIso, e.startedAt, e.endedAt, e.title, e.artist, e.albumArtist || '', e.album, e.genre || '', e.year || '',
      e.durationSec, e.listenedSec, e.uniqueCoveragePct, e.outcome, e.qualifiedPlay, e.completedPlay, e.skipped,
      e.earlySkip, e.lateSkip, e.isRepeat, e.offline ? 'Offline' : 'Streamed', e.deviceId, e.source,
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
      topArtists: report.topArtists.slice(0, 100),
      topAlbums: report.topAlbums.slice(0, 100),
      byGenre: report.byGenre,
      byDecade: report.byDecade,
      byMonth: report.byMonth,
      byDay: report.byDay,
      events: report.events,
    },
    null,
    2
  );
}
