// Comprehensive Playlist Statistics, Music Discovery Goals, Listening Milestones,
// Dedicated Rating Queue, Daily/Weekly Mixes, Weighted Recommendations,
// Custom Tags, Song Section Bookmarks, Saved Queues & Canonical Planaday Notes Integration.

import { createId } from './db';
import { getLocalDateIso, computeListeningStreaks } from './musicAnalytics';
import { createArtistAttribution, type ArtistAttribution } from './musicArtistAttribution';
import { artistNameKey } from './musicArtistCredits';
import {
  filterAndSortLibraryTracks,
  isLosslessFormat,
  registerMusicCustomTagLookup,
  type EnrichedLibraryTrack,
  type MusicLibraryFilterCriteria,
} from './musicCatalog';
import { computeAlbumCompletion } from './musicDiagnostics';
import { formatHalfStars, musicRatings } from './musicRatings';
import type { NavidromeTrack } from './navidrome';
import {
  offlineMusicDb,
  type ListeningSessionEvent,
  type MusicEntityAnnotationRecord,
  type OfflineTrackRecord,
  type SavedPlaybackQueueRecord,
  type SongSectionBookmark,
} from './offlineMusic';
import { createRecord } from './repository';
import type {
  GoalPayload,
  LifeRecord,
  MusicCustomMilestoneDef,
  MusicDiscoveryGoalConfig,
  MusicRecommendationWeights,
  NotePayload,
} from './types';

// ============================================================================
// 1. COMPREHENSIVE 20-METRIC PLAYLIST STATISTICS & COMPARISON
// ============================================================================

export interface PlaylistStatsInput {
  id: string;
  name: string;
  kind: 'manual' | 'smart' | 'auto_rating';
  tracks: EnrichedLibraryTrack[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ComprehensivePlaylistStats {
  id: string;
  name: string;
  kind: PlaylistStatsInput['kind'];
  totalSongs: number;
  totalDurationSec: number;
  avgRatingHalfStars: number;
  ratedSongsCount: number;
  ratingDistribution: Array<{ label: string; halfStars: number; count: number }>;
  uniqueArtists: number;
  uniqueAlbums: number;
  genreDistribution: Array<{ genre: string; count: number; pct: number }>;
  releaseYearDistribution: Array<{ decade: string; count: number; pct: number }>;
  // Listening STRICTLY attributable to playback started through THIS playlist!
  directPlaylistListenedSec: number;
  directPlaylistQualifiedPlays: number;
  directPlaylistCompletedPlays: number;
  directPlaylistSkipCount: number;
  directPlaylistSkipRatePct: number;
  directPlaylistAvgCompletionPct: number;
  directPlaylistLastPlayedAt: string | null;
  // General library listening to songs that happen to belong to this playlist (distinct!)
  generalTracksListenedSec: number;
  generalTracksQualifiedPlays: number;
  generalTracksSkipRatePct: number;
  generalTracksAvgCompletionPct: number;
  neverPlayedSongsCount: number;
  unratedSongsCount: number;
  downloadedSongsCount: number;
  totalDownloadBytes: number;
  audioQualityDistribution: Array<{ tier: string; count: number; pct: number }>;
  createdAt: string | null;
  lastModifiedAt: string | null;
  lastPlayedAt: string | null;
}

export type PlaylistStatSortKey =
  | 'name'
  | 'totalSongs'
  | 'totalDurationSec'
  | 'avgRatingHalfStars'
  | 'directPlaylistListenedSec'
  | 'directPlaylistQualifiedPlays'
  | 'directPlaylistSkipRatePct'
  | 'directPlaylistAvgCompletionPct'
  | 'neverPlayedSongsCount'
  | 'downloadedSongsCount'
  | 'totalDownloadBytes'
  | 'lastPlayedAt';

function classifyAudioQualityTier(t: NavidromeTrack): string {
  const fmt = (t.suffix || '').trim().toLowerCase();
  if (isLosslessFormat(fmt)) {
    if ((t.bitDepth ?? 16) >= 24 || (t.samplingRate ?? 44100) >= 88200) return 'Hi-Res Lossless';
    return 'Lossless (CD)';
  }
  const br = t.bitRate ?? 0;
  if (br >= 256) return 'High Lossy (256+ kbps)';
  if (br >= 160) return 'Standard Lossy (160–255 kbps)';
  if (br > 0) return 'Low Bitrate (<160 kbps)';
  return fmt ? fmt.toUpperCase() : 'Unknown';
}

export function computePlaylistStatistics(
  input: PlaylistStatsInput,
  allEvents: ListeningSessionEvent[],
  offlineByTrackId: ReadonlyMap<string, OfflineTrackRecord>,
  attribution = createArtistAttribution(undefined, undefined, input.tracks.map((item) => item.track)),
): ComprehensivePlaylistStats {
  const tracks = input.tracks;
  const totalSongs = tracks.length;
  const memberIds = new Set<string>(tracks.map((t) => `${t.track.serverId}:${t.track.id}`));

  let totalDurationSec = 0;
  let ratedSongsCount = 0;
  let ratingSum = 0;
  let neverPlayedSongsCount = 0;
  let unratedSongsCount = 0;
  let downloadedSongsCount = 0;
  let totalDownloadBytes = 0;
  const artistSet = new Set<string>();
  const albumSet = new Set<string>();
  const ratingCounts = new Map<number, number>();
  const genreCounts = new Map<string, number>();
  const decadeCounts = new Map<string, number>();
  const qualityCounts = new Map<string, number>();

  for (const item of tracks) {
    const t = item.track;
    totalDurationSec += t.durationSec || 0;
    for (const artist of attribution.shares(t)) artistSet.add(artist.key);
    if (t.album) albumSet.add(t.albumId || `${t.artist}::${t.album}`.toLowerCase());
    if (item.ratingHalfStars > 0) {
      ratedSongsCount++;
      ratingSum += item.ratingHalfStars;
      ratingCounts.set(item.ratingHalfStars, (ratingCounts.get(item.ratingHalfStars) ?? 0) + 1);
    } else {
      unratedSongsCount++;
    }
    if (item.measuredPlays === 0 && item.totalListeningSec === 0 && item.importedNavidromePlays === 0) {
      neverPlayedSongsCount++;
    }
    const off = offlineByTrackId.get(t.id);
    if (off || item.offline) {
      downloadedSongsCount++;
      totalDownloadBytes += off?.sizeBytes ?? t.sizeBytes ?? 0;
    }
    const g = t.genre?.trim() || 'Untagged';
    genreCounts.set(g, (genreCounts.get(g) ?? 0) + 1);
    const dec = t.year && t.year > 1800 ? `${Math.floor(t.year / 10) * 10}s` : 'Unknown';
    decadeCounts.set(dec, (decadeCounts.get(dec) ?? 0) + 1);
    const qt = classifyAudioQualityTier(t);
    qualityCounts.set(qt, (qualityCounts.get(qt) ?? 0) + 1);
  }

  // Strictly separate DIRECT playlist listening (ev.playlistId === input.id)
  // vs GENERAL library listening of songs that happen to be inside this playlist!
  let directSec = 0;
  let directPlays = 0;
  let directCompleted = 0;
  let directSkips = 0;
  let directStarts = 0;
  let directSumCov = 0;
  let directLastPlayed: string | null = null;

  let generalSec = 0;
  let generalPlays = 0;
  let generalSkips = 0;
  let generalStarts = 0;
  let generalSumCov = 0;
  let generalLastPlayed: string | null = null;

  for (const ev of allEvents) {
    const isDirect = Boolean(ev.playlistId && ev.playlistId === input.id);
    const isMember = memberIds.has(`${ev.serverId}:${ev.trackId}`);

    if (isDirect) {
      directStarts++;
      directSec += ev.listenedSec;
      if (ev.qualifiedPlay) directPlays++;
      if (ev.completedPlay) directCompleted++;
      if (ev.skipped) directSkips++;
      directSumCov += ev.uniqueCoveragePct;
      if (!directLastPlayed || ev.endedAt > directLastPlayed) directLastPlayed = ev.endedAt;
    }
    if (isMember) {
      generalStarts++;
      generalSec += ev.listenedSec;
      if (ev.qualifiedPlay) generalPlays++;
      if (ev.skipped) generalSkips++;
      generalSumCov += ev.uniqueCoveragePct;
      if (!generalLastPlayed || ev.endedAt > generalLastPlayed) generalLastPlayed = ev.endedAt;
    }
  }

  const denom = Math.max(1, totalSongs);
  return {
    id: input.id,
    name: input.name,
    kind: input.kind,
    totalSongs,
    totalDurationSec: Math.round(totalDurationSec),
    avgRatingHalfStars: ratedSongsCount > 0 ? Math.round((ratingSum / ratedSongsCount) * 10) / 10 : 0,
    ratedSongsCount,
    ratingDistribution: Array.from(ratingCounts.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([halfStars, count]) => ({ halfStars, label: formatHalfStars(halfStars), count })),
    uniqueArtists: artistSet.size,
    uniqueAlbums: albumSet.size,
    genreDistribution: Array.from(genreCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([genre, count]) => ({ genre, count, pct: Math.round((count / denom) * 1000) / 10 })),
    releaseYearDistribution: Array.from(decadeCounts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([decade, count]) => ({ decade, count, pct: Math.round((count / denom) * 1000) / 10 })),
    directPlaylistListenedSec: Math.round(directSec),
    directPlaylistQualifiedPlays: directPlays,
    directPlaylistCompletedPlays: directCompleted,
    directPlaylistSkipCount: directSkips,
    directPlaylistSkipRatePct: directStarts > 0 ? Math.round((directSkips / directStarts) * 1000) / 10 : 0,
    directPlaylistAvgCompletionPct: directStarts > 0 ? Math.round(Math.min(100, directSumCov / directStarts) * 10) / 10 : 0,
    directPlaylistLastPlayedAt: directLastPlayed,
    generalTracksListenedSec: Math.round(generalSec),
    generalTracksQualifiedPlays: generalPlays,
    generalTracksSkipRatePct: generalStarts > 0 ? Math.round((generalSkips / generalStarts) * 1000) / 10 : 0,
    generalTracksAvgCompletionPct: generalStarts > 0 ? Math.round(Math.min(100, generalSumCov / generalStarts) * 10) / 10 : 0,
    neverPlayedSongsCount,
    unratedSongsCount,
    downloadedSongsCount,
    totalDownloadBytes,
    audioQualityDistribution: Array.from(qualityCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tier, count]) => ({ tier, count, pct: Math.round((count / denom) * 1000) / 10 })),
    createdAt: input.createdAt ?? null,
    lastModifiedAt: input.updatedAt ?? input.createdAt ?? null,
    lastPlayedAt: directLastPlayed ?? generalLastPlayed,
  };
}

export function sortPlaylistStats(
  rows: ComprehensivePlaylistStats[],
  sortBy: PlaylistStatSortKey,
  dir: 'asc' | 'desc' = 'desc'
): ComprehensivePlaylistStats[] {
  const factor = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name) * factor;
    if (sortBy === 'lastPlayedAt') return ((a.lastPlayedAt || '').localeCompare(b.lastPlayedAt || '')) * factor;
    return ((a[sortBy] as number) - (b[sortBy] as number)) * factor;
  });
}

// ============================================================================
// 2. MUSIC DISCOVERY GOALS (INTEGRATED WITH PLANADAY CANONICAL GOALS)
// ============================================================================

export interface EvaluatedMusicGoal {
  goalId: string;
  title: string;
  config: MusicDiscoveryGoalConfig;
  currentValue: number;
  targetValue: number;
  percent: number;
  completed: boolean;
  windowLabel: string;
  detailText: string;
}

export const MUSIC_GOAL_TEMPLATES: Array<{ title: string; config: MusicDiscoveryGoalConfig }> = [
  { title: 'Listen to 10 new songs each week', config: { kind: 'new_songs', period: 'week', targetCount: 10, autoTrack: true } },
  { title: 'Discover 5 new artists each month', config: { kind: 'new_artists', period: 'month', targetCount: 5, autoTrack: true } },
  { title: 'Complete 2 full albums each week', config: { kind: 'complete_albums', period: 'week', targetCount: 2, autoTrack: true } },
  { title: 'Rate 100 songs each month', config: { kind: 'rate_songs', period: 'month', targetCount: 100, autoTrack: true } },
  { title: 'Explore Jazz genre (15 songs)', config: { kind: 'explore_genre', period: 'month', targetCount: 15, targetGenre: 'Jazz', autoTrack: true } },
];

function getGoalPeriodStartIso(period: MusicDiscoveryGoalConfig['period'], todayIso = getLocalDateIso()): string | null {
  if (period === 'lifetime') return null;
  const [y, m, d] = todayIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  if (period === 'week') {
    // ISO Monday-start week so Saturday & Sunday stay in the same week
    const daysSinceMonday = (dt.getUTCDay() + 6) % 7;
    const start = new Date(dt.getTime() - daysSinceMonday * 86_400_000);
    return start.toISOString().slice(0, 10);
  }
  if (period === 'month') {
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  }
  return `${String(y).padStart(4, '0')}-01-01`;
}

export function evaluateMusicDiscoveryGoal(
  goal: Pick<LifeRecord<GoalPayload>, 'id' | 'title' | 'payload'>,
  opts: {
    profileScope: string;
    allEvents: ListeningSessionEvent[];
    enrichedTracks: EnrichedLibraryTrack[];
    playlistTrackIdsById?: ReadonlyMap<string, Set<string>>;
    todayIso?: string;
    artistAttribution?: ArtistAttribution;
  }
): EvaluatedMusicGoal | null {
  const cfg = goal.payload?.musicGoal;
  if (!cfg) return null;
  const attribution = opts.artistAttribution ?? createArtistAttribution();
  const todayIso = opts.todayIso ?? getLocalDateIso();
  const startIso = getGoalPeriodStartIso(cfg.period, todayIso);
  const windowLabel =
    cfg.period === 'week' ? 'This Week' : cfg.period === 'month' ? 'This Month' : cfg.period === 'year' ? 'This Year' : 'Lifetime';

  // Only count measured (non-imported) events unless explicitly lifetime
  const events = opts.allEvents.filter((e) => !cfg.serverId || e.serverId === cfg.serverId);
  const inWindow = startIso ? events.filter((e) => e.dateIso >= startIso && e.dateIso <= todayIso) : events;

  let currentValue = 0;
  let targetValue = Math.max(1, cfg.targetCount || 1);
  let detailText = '';

  if (cfg.kind === 'new_songs') {
    const firstDateByTrack = new Map<string, string>();
    for (const ev of events) {
      if (!ev.qualifiedPlay) continue;
      const k = `${ev.serverId}:${ev.trackId}`;
      const prev = firstDateByTrack.get(k);
      if (!prev || ev.dateIso < prev) firstDateByTrack.set(k, ev.dateIso);
    }
    for (const d of firstDateByTrack.values()) {
      if (!startIso || (d >= startIso && d <= todayIso)) currentValue++;
    }
    detailText = `${currentValue} / ${targetValue} newly discovered songs (${windowLabel})`;
  } else if (cfg.kind === 'new_artists') {
    const firstDateByArtist = new Map<string, string>();
    for (const ev of events) {
      if (!ev.qualifiedPlay) continue;
      for (const artist of attribution.shares(ev)) {
        const prev = firstDateByArtist.get(artist.key);
        if (!prev || ev.dateIso < prev) firstDateByArtist.set(artist.key, ev.dateIso);
      }
    }
    for (const d of firstDateByArtist.values()) {
      if (!startIso || (d >= startIso && d <= todayIso)) currentValue++;
    }
    detailText = `${currentValue} / ${targetValue} newly discovered artists (${windowLabel})`;
  } else if (cfg.kind === 'complete_albums') {
    // Albums where every catalog track has a completedPlay inside the window (or overall for lifetime)
    const completedInWindowByAlbum = new Map<string, Set<string>>();
    for (const ev of inWindow) {
      if (!ev.completedPlay) continue;
      const albKey = `${ev.serverId}:${ev.albumId || `${ev.albumArtist || ev.artist}::${ev.album}`.toLowerCase()}`;
      (completedInWindowByAlbum.get(albKey) ?? completedInWindowByAlbum.set(albKey, new Set()).get(albKey)!).add(ev.trackId);
    }
    const albums = computeAlbumCompletion(opts.enrichedTracks);
    for (const alb of albums) {
      if (alb.totalTracks < 2) continue;
      const doneSet = completedInWindowByAlbum.get(alb.albumKey);
      if (doneSet && doneSet.size >= alb.totalTracks) currentValue++;
    }
    detailText = `${currentValue} / ${targetValue} full albums completed (${windowLabel})`;
  } else if (cfg.kind === 'rate_songs') {
    const timeline = musicRatings.getRatingHistoryTimeline(opts.profileScope, {
      fromDateIso: startIso ?? undefined,
      toDateIso: todayIso,
    });
    const ratedTracks = new Set(timeline.filter((r) => r.newHalfStars > 0).map((r) => `${r.serverId}:${r.trackId}`));
    currentValue = ratedTracks.size;
    detailText = `${currentValue} / ${targetValue} unique songs rated (${windowLabel})`;
  } else if (cfg.kind === 'explore_genre') {
    const want = (cfg.targetGenre || '').trim().toLowerCase();
    const uniq = new Set<string>();
    for (const ev of inWindow) {
      if (!ev.qualifiedPlay) continue;
      if (want && (ev.genre || '').toLowerCase().includes(want)) {
        uniq.add(`${ev.serverId}:${ev.trackId}`);
      }
    }
    currentValue = uniq.size;
    detailText = `${currentValue} / ${targetValue} songs in ${cfg.targetGenre || 'genre'} (${windowLabel})`;
  } else if (cfg.kind === 'complete_playlist') {
    const memberIds = cfg.targetPlaylistId ? opts.playlistTrackIdsById?.get(cfg.targetPlaylistId) : undefined;
    const heard = new Set<string>();
    for (const ev of inWindow) {
      if (!ev.qualifiedPlay) continue;
      if (memberIds ? memberIds.has(ev.trackId) : ev.playlistId === cfg.targetPlaylistId) {
        heard.add(ev.trackId);
      }
    }
    currentValue = heard.size;
    targetValue = Math.max(1, memberIds?.size || cfg.targetCount || 1);
    detailText = `${currentValue} / ${targetValue} songs heard in ${cfg.targetPlaylistName || 'selected playlist'}`;
  } else if (cfg.kind === 'complete_artist_discography') {
    const wantArtist = artistNameKey(cfg.targetArtistName || '');
    const catalogIds = new Set(
      opts.enrichedTracks
        .filter((t) => wantArtist && attribution.shares(t.track).some((a) => artistNameKey(a.label) === wantArtist))
        .map((t) => JSON.stringify([t.track.serverId, t.track.id]))
    );
    const heard = new Set<string>();
    for (const ev of inWindow) {
      if (ev.qualifiedPlay && attribution.shares(ev).some((a) => artistNameKey(a.label) === wantArtist)) {
        heard.add(JSON.stringify([ev.serverId, ev.trackId]));
      }
    }
    currentValue = heard.size;
    targetValue = Math.max(1, catalogIds.size || cfg.targetCount || 1);
    detailText = `${currentValue} / ${targetValue} tracks explored for ${cfg.targetArtistName || 'artist'}`;
  }

  const percent = Math.min(100, Math.round((currentValue / Math.max(1, targetValue)) * 1000) / 10);
  return {
    goalId: goal.id,
    title: goal.title,
    config: cfg,
    currentValue,
    targetValue,
    percent,
    completed: currentValue >= targetValue,
    windowLabel,
    detailText,
  };
}

export async function createMusicDiscoveryGoal(
  title: string,
  config: MusicDiscoveryGoalConfig,
  description?: string
): Promise<LifeRecord<GoalPayload>> {
  return createRecord<GoalPayload>(
    'goal',
    title.trim(),
    {
      description: description || `Auto-tracked Planaday Music Discovery Goal (${config.period})`,
      area: 'Music',
      targetDate: null,
      milestones: [],
      musicGoal: { ...config, autoTrack: true },
    },
    { tags: ['music', 'music-discovery'] }
  );
}

// ============================================================================
// 3. PERSONAL LISTENING MILESTONES & ACHIEVEMENTS (ZERO INVENTED HISTORY!)
// ============================================================================

export interface EvaluatedMilestone {
  id: string;
  title: string;
  description: string;
  emoji: string;
  category: 'listening' | 'exploration' | 'ratings' | 'streaks' | 'anniversary' | 'custom';
  currentValue: number;
  targetValue: number;
  unit: string;
  percent: number;
  achieved: boolean;
  achievedDateIso: string | null; // Strict actual measured date, NEVER invented!
  isCustom?: boolean;
}

export function evaluateMusicMilestones(opts: {
  profileScope: string;
  allEvents: ListeningSessionEvent[];
  enrichedTracks: EnrichedLibraryTrack[];
  customMilestones?: MusicCustomMilestoneDef[];
  todayIso?: string;
  artistAttribution?: ArtistAttribution;
}): EvaluatedMilestone[] {
  const todayIso = opts.todayIso ?? getLocalDateIso();
  const attribution = opts.artistAttribution ?? createArtistAttribution();
  // Strictly use actual chronologically sorted measured events
  const asc = [...opts.allEvents]
    .filter((e) => !e.imported)
    .sort((a, b) => a.endedAt.localeCompare(b.endedAt));

  let runningSec = 0;
  let runningPlays = 0;
  const seenSongs = new Set<string>();
  const seenArtists = new Set<string>();
  const seenGenres = new Set<string>();

  const hourTargets = [100, 500, 1000, 10000];
  const hourAchievedAt = new Map<number, string>();
  const songTargets = [100, 500, 1000, 5000];
  const songAchievedAt = new Map<number, string>();
  const playTargets = [100, 1000, 10000];
  const playAchievedAt = new Map<number, string>();
  const artistTargets = [25, 100, 250];
  const artistAchievedAt = new Map<number, string>();
  const genreTargets = [5, 15, 30];
  const genreAchievedAt = new Map<number, string>();

  const firstEventDateIso = asc[0]?.dateIso ?? null;

  for (const ev of asc) {
    runningSec += ev.listenedSec;
    const hrs = runningSec / 3600;
    for (const t of hourTargets) {
      if (hrs >= t && !hourAchievedAt.has(t)) hourAchievedAt.set(t, ev.dateIso);
    }
    if (ev.qualifiedPlay) {
      runningPlays++;
      for (const t of playTargets) {
        if (runningPlays >= t && !playAchievedAt.has(t)) playAchievedAt.set(t, ev.dateIso);
      }
      seenSongs.add(`${ev.serverId}:${ev.trackId}`);
      for (const t of songTargets) {
        if (seenSongs.size >= t && !songAchievedAt.has(t)) songAchievedAt.set(t, ev.dateIso);
      }
      for (const artist of attribution.shares(ev)) seenArtists.add(artist.key);
      for (const t of artistTargets) {
        if (seenArtists.size >= t && !artistAchievedAt.has(t)) artistAchievedAt.set(t, ev.dateIso);
      }
      if (ev.genre?.trim()) {
        seenGenres.add(ev.genre.trim().toLowerCase());
        for (const t of genreTargets) {
          if (seenGenres.size >= t && !genreAchievedAt.has(t)) genreAchievedAt.set(t, ev.dateIso);
        }
      }
    }
  }

  const totalHours = Math.round((runningSec / 3600) * 10) / 10;
  const ratedRecs = musicRatings.getAllCachedForScope(opts.profileScope).filter((r) => r.halfStars > 0);
  const ratedAsc = [...ratedRecs].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const ratedCount = ratedRecs.length;
  const completedAlbums = computeAlbumCompletion(opts.enrichedTracks).filter(
    (a) => a.totalTracks >= 2 && a.tracksCompleted === a.totalTracks
  ).length;
  const streaks = computeListeningStreaks(
    asc.filter((e) => e.listenedSec >= 10).map((e) => e.dateIso),
    todayIso
  );

  // Listening anniversary (years since first real Planaday listening event!)
  let anniversaryYears = 0;
  let firstAnniversaryDate: string | null = null;
  if (firstEventDateIso) {
    const firstMs = Date.parse(`${firstEventDateIso}T00:00:00Z`);
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    if (Number.isFinite(firstMs) && Number.isFinite(todayMs) && todayMs > firstMs) {
      anniversaryYears = Math.floor((todayMs - firstMs) / (365.25 * 86_400_000));
      if (anniversaryYears >= 1) {
        const anniv = new Date(firstMs + 365 * 86_400_000);
        firstAnniversaryDate = anniv.toISOString().slice(0, 10);
      }
    }
  }

  const mk = (
    id: string,
    title: string,
    description: string,
    emoji: string,
    category: EvaluatedMilestone['category'],
    currentValue: number,
    targetValue: number,
    unit: string,
    achievedDateIso: string | null,
    isCustom = false
  ): EvaluatedMilestone => ({
    id,
    title,
    description,
    emoji,
    category,
    currentValue: Math.round(currentValue * 10) / 10,
    targetValue,
    unit,
    percent: Math.min(100, Math.round((currentValue / Math.max(1, targetValue)) * 1000) / 10),
    achieved: currentValue >= targetValue,
    achievedDateIso: currentValue >= targetValue ? achievedDateIso : null,
    isCustom,
  });

  const milestones: EvaluatedMilestone[] = [
    mk('ms_hours_100', '100 Listening Hours', 'Accumulate 100 hours of measured playback.', '🎧', 'listening', totalHours, 100, 'hrs', hourAchievedAt.get(100) ?? null),
    mk('ms_hours_500', '500 Listening Hours', 'Accumulate 500 hours of measured playback.', '🎼', 'listening', totalHours, 500, 'hrs', hourAchievedAt.get(500) ?? null),
    mk('ms_hours_1000', '1,000 Listening Hours', 'Accumulate 1,000 hours of measured playback.', '🏅', 'listening', totalHours, 1000, 'hrs', hourAchievedAt.get(1000) ?? null),
    mk('ms_hours_10000', '10,000 Listening Hours', 'Master-level 10,000 listening hours.', '👑', 'listening', totalHours, 10000, 'hrs', hourAchievedAt.get(10000) ?? null),
    mk('ms_songs_1000', '1,000 Unique Songs Heard', 'Play 1,000 distinct songs in Planaday.', '🎵', 'exploration', seenSongs.size, 1000, 'songs', songAchievedAt.get(1000) ?? null),
    mk('ms_plays_10000', '10,000 Qualified Plays', 'Reach 10,000 qualified plays.', '🔥', 'listening', runningPlays, 10000, 'plays', playAchievedAt.get(10000) ?? null),
    mk('ms_artists_100', '100 Artists Explored', 'Listen to 100 unique artists.', '🎤', 'exploration', seenArtists.size, 100, 'artists', artistAchievedAt.get(100) ?? null),
    mk('ms_rated_500', '500 Songs Rated', 'Rate 500 songs on Planaday’s 10-star scale.', '⭐', 'ratings', ratedCount, 500, 'songs', ratedAsc[499]?.updatedAt.slice(0, 10) ?? null),
    mk('ms_albums_100', '100 Albums Completed', 'Finish every track on 100 full albums.', '💿', 'exploration', completedAlbums, 100, 'albums', completedAlbums >= 100 ? todayIso : null),
    mk('ms_streak_30', '30-Day Listening Streak', 'Listen to music 30 consecutive days.', '📅', 'streaks', streaks.longest, 30, 'days', streaks.longest >= 30 ? todayIso : null),
    mk('ms_genres_15', '15 Genres Explored', 'Explore tracks across 15 distinct genres.', '🧭', 'exploration', seenGenres.size, 15, 'genres', genreAchievedAt.get(15) ?? null),
    mk('ms_anniv_1y', '1-Year Listening Anniversary', 'One full year since your first Planaday play.', '🎂', 'anniversary', anniversaryYears, 1, 'yr', firstAnniversaryDate),
  ];

  // Append user custom milestones
  for (const cm of opts.customMilestones ?? []) {
    const valMap: Record<MusicCustomMilestoneDef['metric'], { val: number; unit: string }> = {
      hours: { val: totalHours, unit: 'hrs' },
      unique_songs: { val: seenSongs.size, unit: 'songs' },
      qualified_plays: { val: runningPlays, unit: 'plays' },
      artists: { val: seenArtists.size, unit: 'artists' },
      rated_songs: { val: ratedCount, unit: 'songs' },
      completed_albums: { val: completedAlbums, unit: 'albums' },
      streak_days: { val: streaks.longest, unit: 'days' },
      genres: { val: seenGenres.size, unit: 'genres' },
    };
    const info = valMap[cm.metric];
    milestones.push(
      mk(
        cm.id,
        cm.title,
        `Custom milestone: reach ${cm.target} ${info.unit}.`,
        '🎯',
        'custom',
        info.val,
        Math.max(1, cm.target),
        info.unit,
        info.val >= cm.target ? todayIso : null,
        true
      )
    );
  }

  return milestones;
}

// ============================================================================
// 4. DEDICATED RATING QUEUE BUILDER
// ============================================================================

export type RatingQueueSourceMode =
  | 'unrated'
  | 'artist'
  | 'album'
  | 'recently_added'
  | 'stale_ratings'
  | 'uncertain_ratings'
  | 'custom_filter';

export function buildRatingQueue(
  enrichedTracks: EnrichedLibraryTrack[],
  profileScope: string,
  opts: {
    mode: RatingQueueSourceMode;
    artistName?: string;
    albumName?: string;
    recentDays?: number;
    staleDays?: number;
    customFilter?: MusicLibraryFilterCriteria;
    artistAttribution?: ArtistAttribution;
    limit?: number;
    nowMs?: number;
  }
): EnrichedLibraryTrack[] {
  const nowMs = opts.nowMs ?? Date.now();
  const limit = Math.max(1, Math.min(500, opts.limit ?? 100));
  let pool: EnrichedLibraryTrack[] = [];

  if (opts.mode === 'unrated') {
    pool = enrichedTracks
      .filter((t) => t.ratingHalfStars === 0)
      .sort((a, b) => b.playCount - a.playCount || b.dateAddedMs - a.dateAddedMs);
  } else if (opts.mode === 'artist') {
    const want = artistNameKey(opts.artistName || '');
    const attribution = opts.artistAttribution ?? createArtistAttribution();
    pool = enrichedTracks
      .filter((t) => want && attribution.shares(t.track).some((artist) => artistNameKey(artist.label).includes(want)))
      .sort((a, b) => a.ratingHalfStars - b.ratingHalfStars || (a.track.album || '').localeCompare(b.track.album || ''));
  } else if (opts.mode === 'album') {
    const want = (opts.albumName || '').trim().toLowerCase();
    pool = enrichedTracks
      .filter((t) => want && (t.track.album || '').toLowerCase().includes(want))
      .sort((a, b) => (a.track.discNumber ?? 1) - (b.track.discNumber ?? 1) || (a.track.track ?? 999) - (b.track.track ?? 999));
  } else if (opts.mode === 'recently_added') {
    const cutoff = nowMs - (opts.recentDays ?? 45) * 86_400_000;
    pool = enrichedTracks
      .filter((t) => t.dateAddedMs >= cutoff)
      .sort((a, b) => b.dateAddedMs - a.dateAddedMs);
  } else if (opts.mode === 'stale_ratings') {
    const cutoff = nowMs - (opts.staleDays ?? 180) * 86_400_000;
    pool = enrichedTracks
      .filter((t) => {
        if (t.ratingHalfStars === 0) return false;
        const rec = musicRatings.getCachedRecord(profileScope, t.track.serverId, t.track.id);
        const updatedMs = rec?.updatedAt ? Date.parse(rec.updatedAt) : 0;
        return updatedMs > 0 && updatedMs <= cutoff;
      })
      .sort((a, b) => {
        const ra = musicRatings.getCachedRecord(profileScope, a.track.serverId, a.track.id)?.updatedAt || '';
        const rb = musicRatings.getCachedRecord(profileScope, b.track.serverId, b.track.id)?.updatedAt || '';
        return ra.localeCompare(rb);
      });
  } else if (opts.mode === 'uncertain_ratings') {
    // Songs whose ratings changed >= 2 times OR sit in the uncertain 4.0★..6.5★ band
    pool = enrichedTracks
      .filter((t) => {
        const rec = musicRatings.getCachedRecord(profileScope, t.track.serverId, t.track.id);
        const historyLen = rec?.history?.length ?? 0;
        return historyLen >= 2 || (t.ratingHalfStars >= 8 && t.ratingHalfStars <= 13);
      })
      .sort((a, b) => {
        const ha = musicRatings.getCachedRecord(profileScope, a.track.serverId, a.track.id)?.history?.length ?? 0;
        const hb = musicRatings.getCachedRecord(profileScope, b.track.serverId, b.track.id)?.history?.length ?? 0;
        return hb - ha || Math.abs(a.ratingHalfStars - 10) - Math.abs(b.ratingHalfStars - 10);
      });
  } else {
    pool = filterAndSortLibraryTracks(enrichedTracks, opts.customFilter ?? {}, 'rating', 'asc');
  }

  return pool.slice(0, limit);
}

// ============================================================================
// 5. DAILY & WEEKLY MIXES, WEIGHTED RECOMMENDATIONS & STATISTICAL QUEUE BUILDER
// ============================================================================

export interface GeneratedMusicMix {
  id: string;
  name: string;
  subtitle: string;
  cadence: 'daily' | 'weekly';
  emoji: string;
  tracks: EnrichedLibraryTrack[];
}

function seededRand(seedStr: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildWeightedRecommendations(
  enrichedTracks: EnrichedLibraryTrack[],
  weights: Partial<MusicRecommendationWeights> = {},
  opts: {
    size?: number;
    seedKey?: string;
    excludedDuplicateIds?: ReadonlySet<string>;
    preferredGenres?: ReadonlySet<string>;
  } = {}
): EnrichedLibraryTrack[] {
  const w: MusicRecommendationWeights = {
    ratingWeight: 0.35,
    recencyWeight: 0.2,
    discoveryWeight: 0.25,
    completionWeight: 0.25,
    skipPenaltyWeight: 0.45,
    genreAffinityWeight: 0.25,
    ...weights,
  };
  const rand = seededRand(opts.seedKey || getLocalDateIso());
  const pool = opts.excludedDuplicateIds?.size
    ? enrichedTracks.filter((t) => !opts.excludedDuplicateIds!.has(t.track.id))
    : enrichedTracks;

  const scored = pool.map((item) => {
    const ratingNorm = item.ratingHalfStars / 20; // 0..1
    const recencyNorm = item.daysSinceLastPlayed === null ? 0.85 : Math.min(1, item.daysSinceLastPlayed / 60);
    const discoveryNorm = 1 / (1 + item.playCount * 0.45);
    const completionNorm = item.measuredPlays > 0 ? item.avgCompletionPct / 100 : 0.65;
    const skipPenalty = item.skipPct / 100;
    const genreBoost = opts.preferredGenres?.has((item.track.genre || '').toLowerCase()) ? 1 : 0.25;

    const score =
      ratingNorm * w.ratingWeight +
      recencyNorm * w.recencyWeight +
      discoveryNorm * w.discoveryWeight +
      completionNorm * w.completionWeight +
      genreBoost * w.genreAffinityWeight -
      skipPenalty * w.skipPenaltyWeight +
      rand() * 0.22; // gentle deterministic variety per day/week

    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, opts.size ?? 30)).map((s) => s.item);
}

export function buildDailyAndWeeklyMixes(
  enrichedTracks: EnrichedLibraryTrack[],
  weights?: Partial<MusicRecommendationWeights>,
  opts: { todayIso?: string; excludedDuplicateIds?: ReadonlySet<string> } = {}
): GeneratedMusicMix[] {
  if (!enrichedTracks.length) return [];
  const todayIso = opts.todayIso ?? getLocalDateIso();
  const weekSeed = todayIso.slice(0, 7) + '_w' + Math.ceil(Number(todayIso.slice(8, 10)) / 7);

  // Determine top listened genres for affinity
  const genreScore = new Map<string, number>();
  for (const t of enrichedTracks) {
    if (!t.track.genre) continue;
    genreScore.set(t.track.genre.toLowerCase(), (genreScore.get(t.track.genre.toLowerCase()) ?? 0) + t.totalListeningSec + t.ratingHalfStars * 15);
  }
  const topGenres = Array.from(genreScore.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);

  return [
    {
      id: `daily_mix_main_${todayIso}`,
      name: 'Daily Mix · Personal Blend',
      subtitle: `Refreshed for ${todayIso} using your ratings, completion & diversity weights`,
      cadence: 'daily',
      emoji: '☀️',
      tracks: buildWeightedRecommendations(enrichedTracks, weights, {
        size: 25,
        seedKey: `daily_main_${todayIso}`,
        excludedDuplicateIds: opts.excludedDuplicateIds,
        preferredGenres: new Set(topGenres),
      }),
    },
    {
      id: `daily_mix_fresh_${todayIso}`,
      name: 'Daily Mix · Deep Cuts & Unheard',
      subtitle: 'Weighted toward low-play & never-played gems',
      cadence: 'daily',
      emoji: '🧭',
      tracks: buildWeightedRecommendations(
        enrichedTracks,
        { ratingWeight: 0.2, discoveryWeight: 0.75, recencyWeight: 0.4, completionWeight: 0.15, skipPenaltyWeight: 0.5, genreAffinityWeight: 0.15 },
        { size: 25, seedKey: `daily_deep_${todayIso}`, excludedDuplicateIds: opts.excludedDuplicateIds }
      ),
    },
    {
      id: `weekly_mix_favorites_${weekSeed}`,
      name: 'Weekly Mix · Top-Rated Rotation',
      subtitle: 'High-rated favorites with low skip rates & spacing',
      cadence: 'weekly',
      emoji: '🌟',
      tracks: buildWeightedRecommendations(
        enrichedTracks,
        { ratingWeight: 0.8, discoveryWeight: 0.1, recencyWeight: 0.35, completionWeight: 0.45, skipPenaltyWeight: 0.7, genreAffinityWeight: 0.2 },
        { size: 35, seedKey: `weekly_fav_${weekSeed}`, excludedDuplicateIds: opts.excludedDuplicateIds }
      ),
    },
    {
      id: `weekly_mix_rediscover_${weekSeed}`,
      name: 'Weekly Mix · Time Capsule Rediscovery',
      subtitle: 'Loved songs you have not played in a while',
      cadence: 'weekly',
      emoji: '🕰️',
      tracks: buildWeightedRecommendations(
        enrichedTracks,
        { ratingWeight: 0.55, discoveryWeight: 0.15, recencyWeight: 0.85, completionWeight: 0.3, skipPenaltyWeight: 0.4, genreAffinityWeight: 0.15 },
        { size: 35, seedKey: `weekly_retro_${weekSeed}`, excludedDuplicateIds: opts.excludedDuplicateIds }
      ),
    },
  ];
}

export type StatisticalQueueCondition =
  | 'high_completion_low_plays'
  | 'high_rating_long_unheard'
  | 'zero_skips_favorites'
  | 'lossless_top_rated'
  | 'recently_added_unrated';

export function buildStatisticalQueue(
  enrichedTracks: EnrichedLibraryTrack[],
  condition: StatisticalQueueCondition,
  limit = 40
): EnrichedLibraryTrack[] {
  let res: EnrichedLibraryTrack[];
  switch (condition) {
    case 'high_completion_low_plays':
      res = enrichedTracks
        .filter((t) => t.avgCompletionPct >= 85 && t.playCount <= 5)
        .sort((a, b) => b.avgCompletionPct - a.avgCompletionPct || b.ratingHalfStars - a.ratingHalfStars);
      break;
    case 'high_rating_long_unheard':
      res = enrichedTracks
        .filter((t) => t.ratingHalfStars >= 16 && (t.daysSinceLastPlayed === null || t.daysSinceLastPlayed >= 30))
        .sort((a, b) => (b.daysSinceLastPlayed ?? 9999) - (a.daysSinceLastPlayed ?? 9999));
      break;
    case 'zero_skips_favorites':
      res = enrichedTracks
        .filter((t) => t.skipCount === 0 && (t.ratingHalfStars >= 14 || t.track.starred || t.completedPlays >= 2))
        .sort((a, b) => b.ratingHalfStars - a.ratingHalfStars || b.completedPlays - a.completedPlays);
      break;
    case 'lossless_top_rated':
      res = enrichedTracks
        .filter((t) => isLosslessFormat(t.formatLower) && t.ratingHalfStars >= 14)
        .sort((a, b) => b.ratingHalfStars - a.ratingHalfStars);
      break;
    case 'recently_added_unrated':
      res = enrichedTracks
        .filter((t) => t.ratingHalfStars === 0)
        .sort((a, b) => b.dateAddedMs - a.dateAddedMs);
      break;
  }
  return res.slice(0, limit);
}

// ============================================================================
// 6. CUSTOM TAGS, FAVORITE SONG SECTIONS, SAVED QUEUES & CANONICAL PLANADAY NOTES
// ============================================================================

export function makeAnnotationKey(
  profileScope: string,
  serverId: string,
  entityType: 'track' | 'album' | 'artist',
  entityId: string
): string {
  return `${profileScope}:${serverId}:${entityType}:${entityId}`;
}

class MusicAnnotationsStore {
  private cacheByScope = new Map<string, Map<string, MusicEntityAnnotationRecord>>();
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
      try { l(); } catch { /* ignore */ }
    }
  }

  public async ensureScopeLoaded(profileScope: string): Promise<Map<string, MusicEntityAnnotationRecord>> {
    const existing = this.cacheByScope.get(profileScope);
    if (existing) return existing;
    const rows = await offlineMusicDb.trackAnnotations.where('profileScope').equals(profileScope).toArray();
    const map = new Map<string, MusicEntityAnnotationRecord>();
    for (const r of rows) map.set(r.key, r);
    this.cacheByScope.set(profileScope, map);
    this.emit();
    return map;
  }

  public getCached(
    profileScope: string,
    serverId: string,
    entityType: 'track' | 'album' | 'artist',
    entityId: string
  ): MusicEntityAnnotationRecord | null {
    return this.cacheByScope.get(profileScope)?.get(makeAnnotationKey(profileScope, serverId, entityType, entityId)) ?? null;
  }

  public getAllCustomTags(profileScope: string): string[] {
    const map = this.cacheByScope.get(profileScope);
    if (!map) return [];
    const set = new Set<string>();
    for (const rec of map.values()) {
      for (const t of rec.customTags ?? []) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private async upsert(
    profileScope: string,
    serverId: string,
    entityType: 'track' | 'album' | 'artist',
    entityId: string,
    entityLabel: string,
    mutate: (cur: MusicEntityAnnotationRecord) => MusicEntityAnnotationRecord
  ): Promise<MusicEntityAnnotationRecord> {
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeAnnotationKey(profileScope, serverId, entityType, entityId);
    const prev: MusicEntityAnnotationRecord = map.get(key) ?? {
      key,
      profileScope,
      serverId,
      entityType,
      entityId,
      entityLabel,
      customTags: [],
      bookmarks: [],
      linkedNoteId: null,
      updatedAt: new Date().toISOString(),
    };
    const next = { ...mutate(prev), entityLabel: entityLabel || prev.entityLabel, updatedAt: new Date().toISOString() };
    await offlineMusicDb.trackAnnotations.put(next);
    map.set(key, next);
    this.emit();
    return next;
  }

  public async setCustomTags(
    profileScope: string,
    serverId: string,
    entityType: 'track' | 'album' | 'artist',
    entityId: string,
    entityLabel: string,
    tags: string[]
  ): Promise<MusicEntityAnnotationRecord> {
    const clean = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
    return this.upsert(profileScope, serverId, entityType, entityId, entityLabel, (cur) => ({
      ...cur,
      customTags: clean,
    }));
  }

  public async addSongBookmark(
    profileScope: string,
    track: Pick<NavidromeTrack, 'serverId' | 'id' | 'title'>,
    bookmark: { label: string; startSec: number; endSec?: number; color?: string }
  ): Promise<MusicEntityAnnotationRecord> {
    const bm: SongSectionBookmark = {
      id: createId('sbm'),
      label: bookmark.label.trim() || `Section @ ${Math.floor(bookmark.startSec)}s`,
      startSec: Math.max(0, Math.round(bookmark.startSec * 10) / 10),
      endSec: typeof bookmark.endSec === 'number' && bookmark.endSec > bookmark.startSec ? Math.round(bookmark.endSec * 10) / 10 : undefined,
      color: bookmark.color,
      createdAt: new Date().toISOString(),
    };
    return this.upsert(profileScope, track.serverId, 'track', track.id, track.title, (cur) => ({
      ...cur,
      bookmarks: [...cur.bookmarks, bm].sort((a, b) => a.startSec - b.startSec),
    }));
  }

  public async removeSongBookmark(
    profileScope: string,
    serverId: string,
    trackId: string,
    bookmarkId: string
  ): Promise<void> {
    const map = await this.ensureScopeLoaded(profileScope);
    const key = makeAnnotationKey(profileScope, serverId, 'track', trackId);
    const prev = map.get(key);
    if (!prev) return;
    const next = { ...prev, bookmarks: prev.bookmarks.filter((b) => b.id !== bookmarkId), updatedAt: new Date().toISOString() };
    await offlineMusicDb.trackAnnotations.put(next);
    map.set(key, next);
    this.emit();
  }

  public async setLinkedNoteId(
    profileScope: string,
    serverId: string,
    entityType: 'track' | 'album' | 'artist',
    entityId: string,
    entityLabel: string,
    noteId: string | null
  ): Promise<MusicEntityAnnotationRecord> {
    return this.upsert(profileScope, serverId, entityType, entityId, entityLabel, (cur) => ({
      ...cur,
      linkedNoteId: noteId,
    }));
  }

  public __resetForTests(): void {
    this.cacheByScope.clear();
    this.version = 0;
  }
}

export const musicAnnotations = new MusicAnnotationsStore();
registerMusicCustomTagLookup(
  (profileScope, serverId, trackId) =>
    musicAnnotations.getCached(profileScope, serverId, 'track', trackId)?.customTags ?? []
);

/**
 * Integrates personal song, album, and artist notes directly with Planaday's canonical Notes & relationship system!
 */
export async function createOrGetMusicEntityNote(opts: {
  profileScope: string;
  serverId: string;
  entityType: 'track' | 'album' | 'artist';
  entityId: string;
  entityTitle: string;
  subtitle?: string;
  existingNotes: LifeRecord<NotePayload>[];
  initialContent?: string;
}): Promise<LifeRecord<NotePayload>> {
  const refTag = `music-ref:${opts.entityType}:${opts.entityId}`;
  const existingAnnot = (await musicAnnotations.ensureScopeLoaded(opts.profileScope)).get(
    makeAnnotationKey(opts.profileScope, opts.serverId, opts.entityType, opts.entityId)
  );
  const found =
    (existingAnnot?.linkedNoteId && opts.existingNotes.find((n) => n.id === existingAnnot.linkedNoteId && !n.deletedAt)) ||
    opts.existingNotes.find((n) => !n.deletedAt && (n.tags ?? []).includes(refTag));

  if (found) {
    if (existingAnnot?.linkedNoteId !== found.id) {
      await musicAnnotations.setLinkedNoteId(opts.profileScope, opts.serverId, opts.entityType, opts.entityId, opts.entityTitle, found.id);
    }
    return found;
  }

  const kindLabel = opts.entityType === 'track' ? 'Song Note' : opts.entityType === 'album' ? 'Album Note' : 'Artist Note';
  const todayIso = getLocalDateIso();
  const created = await createRecord<NotePayload>(
    'note',
    `${kindLabel}: ${opts.entityTitle}`,
    {
      notebookId: 'nb_music',
      writtenForDate: todayIso,
      content:
        opts.initialContent ??
        `# ${opts.entityTitle}\n${opts.subtitle ? `_${opts.subtitle}_\n\n` : '\n'}Listening reflections, favorite moments, lyrics notes, and production details:\n\n- `,
    },
    {
      tags: ['music', `music:${opts.entityType}`, refTag],
    }
  );
  await musicAnnotations.setLinkedNoteId(opts.profileScope, opts.serverId, opts.entityType, opts.entityId, opts.entityTitle, created.id);
  return created;
}

// --- Saved Playback Queues CRUD ---

export async function listSavedPlaybackQueues(profileScope: string): Promise<SavedPlaybackQueueRecord[]> {
  const rows = await offlineMusicDb.savedQueues.where('profileScope').equals(profileScope).toArray();
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function savePlaybackQueue(opts: {
  id?: string;
  profileScope: string;
  name: string;
  description?: string;
  serverId?: string | null;
  tracks: NavidromeTrack[];
  currentIndex: number;
  positionSec: number;
}): Promise<SavedPlaybackQueueRecord> {
  const now = new Date().toISOString();
  const rec: SavedPlaybackQueueRecord = {
    id: opts.id || createId('mq'),
    profileScope: opts.profileScope,
    name: opts.name.trim() || `Saved Queue (${opts.tracks.length} tracks)`,
    description: opts.description,
    serverId: opts.serverId ?? opts.tracks[0]?.serverId ?? null,
    tracks: [...opts.tracks],
    currentIndex: Math.max(0, Math.min(Math.max(0, opts.tracks.length - 1), opts.currentIndex)),
    positionSec: Math.max(0, opts.positionSec || 0),
    createdAt: now,
    updatedAt: now,
  };
  await offlineMusicDb.savedQueues.put(rec);
  return rec;
}

export async function deleteSavedPlaybackQueue(id: string): Promise<void> {
  await offlineMusicDb.savedQueues.delete(id);
}
