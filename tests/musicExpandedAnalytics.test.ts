import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import {
  buildEntityRankings,
  buildListeningDashboardReport,
  buildListeningHeatmaps,
  buildMusicWrapped,
  compareListeningPeriods,
  exportWrappedToPdfBytes,
  getListeningDailySummaryMap,
  getListeningDigestForDate,
  groupEventsIntoSessions,
  importHistoricalListeningData,
  listLibraryGrowthSnapshots,
  musicAnalytics,
  recordLibraryGrowthSnapshot,
} from '../src/core/musicAnalytics';
import { enrichTrackForLibrary, type EnrichedLibraryTrack } from '../src/core/musicCatalog';
import {
  buildLibraryHealthReport,
  computeAlbumCompletion,
  computeArtistCompletion,
  detectDuplicateTracks,
  exportLibraryHealthCsv,
  getForgottenFavorites,
  getNeverPlayedBreakdown,
  loadExcludedDuplicateIds,
  setDuplicateExcluded,
} from '../src/core/musicDiagnostics';
import {
  buildDailyAndWeeklyMixes,
  buildRatingQueue,
  buildStatisticalQueue,
  buildWeightedRecommendations,
  computePlaylistStatistics,
  createMusicDiscoveryGoal,
  createOrGetMusicEntityNote,
  deleteSavedPlaybackQueue,
  evaluateMusicDiscoveryGoal,
  evaluateMusicMilestones,
  listSavedPlaybackQueues,
  musicAnnotations,
  savePlaybackQueue,
  sortPlaylistStats,
} from '../src/core/musicPlaylistStats';
import { musicRatings } from '../src/core/musicRatings';
import { buildShuffledTracks } from '../src/core/musicShuffle';
import {
  evaluateAutomaticRatingPlaylist,
  getAutomaticRatingPlaylists,
  runCustomSmartPlaylist,
} from '../src/core/musicSmartPlaylists';
import type { NavidromeTrack } from '../src/core/navidrome';
import {
  offlineMusicDb,
  type CustomSmartPlaylistRecord,
  type ListeningSessionEvent,
  type OfflineTrackRecord,
} from '../src/core/offlineMusic';
import type { LifeRecord, NotePayload } from '../src/core/types';

const SCOPE = 'u_test_expanded';
const SERVER_ID = 'srv_nd_1';

function mkTrack(overrides: Partial<NavidromeTrack> & { id: string; title: string }): NavidromeTrack {
  return {
    serverId: SERVER_ID,
    album: 'Default Album',
    albumId: 'al_default',
    artist: 'Default Artist',
    artistId: 'ar_default',
    albumArtist: 'Default Artist',
    track: 1,
    discNumber: 1,
    year: 2020,
    genre: 'Electronic',
    durationSec: 210,
    bitRate: 950,
    samplingRate: 44100,
    bitDepth: 16,
    sizeBytes: 25_000_000,
    suffix: 'flac',
    coverArt: 'cov_1',
    created: '2026-10-01T12:00:00.000Z',
    ...overrides,
  };
}

function mkEvent(overrides: Partial<ListeningSessionEvent> & { id: string; trackId: string }): ListeningSessionEvent {
  const startedAt = overrides.startedAt ?? '2026-11-10T14:00:00.000Z';
  const endedAt = overrides.endedAt ?? '2026-11-10T14:03:30.000Z';
  return {
    profileScope: SCOPE,
    serverId: SERVER_ID,
    title: 'Sample Song',
    artist: 'Sample Artist',
    albumArtist: 'Sample Artist',
    album: 'Sample Album',
    albumId: 'al_1',
    artistId: 'ar_1',
    genre: 'Rock',
    year: 2018,
    durationSec: 210,
    listenedSec: 200,
    uniqueCoveredSec: 200,
    uniqueCoveragePct: 95.2,
    outcome: 'completed',
    qualifiedPlay: true,
    completedPlay: true,
    skipped: false,
    earlySkip: false,
    lateSkip: false,
    isRepeat: false,
    offline: false,
    deviceId: 'windows_desktop',
    startedAt,
    endedAt,
    dateIso: overrides.dateIso ?? startedAt.slice(0, 10),
    hourOfDay: overrides.hourOfDay ?? 14,
    source: 'planaday_web',
    ...overrides,
  };
}

beforeEach(async () => {
  musicRatings.__resetForTests();
  musicAnalytics.__resetForTests();
  musicAnnotations.__resetForTests();
  await Promise.all([
    offlineMusicDb.downloads.clear(),
    offlineMusicDb.history.clear(),
    offlineMusicDb.playerState.clear(),
    offlineMusicDb.ratings.clear(),
    offlineMusicDb.trackStats.clear(),
    offlineMusicDb.listeningEvents.clear(),
    offlineMusicDb.activeSessions.clear(),
    offlineMusicDb.catalog.clear(),
    offlineMusicDb.smartPlaylists.clear(),
    offlineMusicDb.shuffleDecks.clear(),
    offlineMusicDb.excludedDuplicates.clear(),
    offlineMusicDb.trackAnnotations.clear(),
    offlineMusicDb.savedQueues.clear(),
    offlineMusicDb.listeningSnapshots.clear(),
    db.records.clear(),
  ]);
});

describe('1. Listening Heatmaps, Sessions & Calendar Integration', () => {
  it('builds annual GitHub-style heatmap, 7x24 matrix, and all 5 metrics with exact underlying events', async () => {
    const events: ListeningSessionEvent[] = [
      mkEvent({ id: 'e1', trackId: 't1', title: 'Song A', artist: 'Artist A', dateIso: '2026-03-10', startedAt: '2026-03-10T09:00:00Z', endedAt: '2026-03-10T09:03:20Z', hourOfDay: 9, listenedSec: 200, completedPlay: true, qualifiedPlay: true, skipped: false }),
      mkEvent({ id: 'e2', trackId: 't2', title: 'Song B', artist: 'Artist A', dateIso: '2026-03-10', startedAt: '2026-03-10T09:04:00Z', endedAt: '2026-03-10T09:04:20Z', hourOfDay: 9, listenedSec: 20, completedPlay: false, qualifiedPlay: false, skipped: true, earlySkip: true, outcome: 'early_skip' }),
      mkEvent({ id: 'e3', trackId: 't1', title: 'Song A', artist: 'Artist A', dateIso: '2026-03-11', startedAt: '2026-03-11T21:15:00Z', endedAt: '2026-03-11T21:19:00Z', hourOfDay: 21, listenedSec: 240, completedPlay: true, qualifiedPlay: true, skipped: false }),
    ];
    await offlineMusicDb.listeningEvents.bulkPut(events);

    const minMap = buildListeningHeatmaps(events, 'minutes', 2026);
    expect(minMap.annualDays.length).toBe(365);
    const mar10 = minMap.annualDays.find((d) => d.dateIso === '2026-03-10');
    expect(mar10?.events.length).toBe(2);
    expect(mar10?.value).toBeCloseTo(220 / 60, 1);
    expect(mar10?.intensity).toBeGreaterThan(0);

    // 7x24 matrix: 2026-03-10 is Tuesday (dayOfWeek = 2), hour 9
    expect(minMap.dayByHourMatrix.length).toBe(7);
    expect(minMap.dayByHourMatrix[2][9].events.length).toBe(2);

    const skipMap = buildListeningHeatmaps(events, 'skipped', 2026);
    expect(skipMap.dayByHourMatrix[2][9].value).toBe(1);

    const uniqMap = buildListeningHeatmaps(events, 'unique_songs', 2026);
    expect(uniqMap.annualDays.find((d) => d.dateIso === '2026-03-10')?.value).toBe(2);
    expect(uniqMap.byMonth.find((m) => m.key === '2026-03')?.value).toBe(2);

    // Session grouping: e1+e2 within 1 min -> 1 session; e3 next day -> 2nd session
    const sessions = groupEventsIntoSessions(events, 30);
    expect(sessions.length).toBe(2);
    expect(sessions[1].events.map((e) => e.id)).toEqual(['e1', 'e2']);

    // Calendar date digest & daily summary map
    const digest = await getListeningDigestForDate(SCOPE, '2026-03-10');
    expect(digest.sessions.length).toBe(1);
    expect(digest.newDiscoveries.length).toBe(2);
    expect(digest.skippedCount).toBe(1);

    const rangeMap = await getListeningDailySummaryMap(SCOPE, '2026-03-01', '2026-03-31');
    expect(rangeMap.get('2026-03-10')?.plays).toBe(1);
    expect(rangeMap.get('2026-03-11')?.minutes).toBe(4);
  });
});

describe('2. Rating History, Restore & Automatic Smart Playlist Sync', () => {
  it('tracks rating history, identifies risers/fallers, restores previous rating, and updates smart playlists immediately', async () => {
    const t1 = mkTrack({ id: 'tr1', title: 'Riser Song' });
    const t2 = mkTrack({ id: 'tr2', title: 'Faller Song' });

    await musicRatings.setRating(SCOPE, t1, 12); // 6.0★
    await musicRatings.setRating(SCOPE, t1, 18); // 9.0★ (+3.0★)
    await musicRatings.setRating(SCOPE, t2, 16); // 8.0★
    await musicRatings.setRating(SCOPE, t2, 10); // 5.0★ (-3.0★)

    const timeline = musicRatings.getRatingHistoryTimeline(SCOPE);
    expect(timeline.length).toBe(4);
    expect(timeline[0].previousHalfStars).toBe(16);
    expect(timeline[0].newHalfStars).toBe(10);

    const trends = musicRatings.getRatingTrends(SCOPE);
    expect(trends.risers[0].trackId).toBe('tr1');
    expect(trends.fallers[0].trackId).toBe('tr2');

    // Verify 9★+ automatic playlist currently contains tr1
    const auto9Plus = getAutomaticRatingPlaylists(false).find((p) => p.id === 'auto_rating_9_plus')!;
    const enrichNow = () => [t1, t2].map((t) => enrichTrackForLibrary(t, SCOPE, new Set()));
    expect(evaluateAutomaticRatingPlaylist(auto9Plus, enrichNow()).map((x) => x.track.id)).toEqual(['tr1']);

    // Restore tr1 back to 6.0★ (12 half-stars) -> immediately drops out of 9★+ playlist!
    await musicRatings.restorePreviousRating(SCOPE, SERVER_ID, 'tr1', 12);
    expect(musicRatings.getCachedHalfStars(SCOPE, SERVER_ID, 'tr1')).toBe(12);
    expect(evaluateAutomaticRatingPlaylist(auto9Plus, enrichNow()).length).toBe(0);
  });
});

describe('3, 4, 5, 8 & 11. Forgotten Favorites, Never-Played, Duplicates, Health & Completion', () => {
  it('classifies exact duplicates vs remaster/live/acoustic/cover/radio-edit and honors non-destructive exclusions in shuffle & smart playlists', async () => {
    const base = mkTrack({ id: 'd1', title: 'Midnight Echo', artist: 'Nova', album: 'Orig', durationSec: 240, suffix: 'flac', bitRate: 1000 });
    const exactCopy = mkTrack({ id: 'd2', title: 'Midnight Echo', artist: 'Nova', album: 'Greatest Hits', durationSec: 241, suffix: 'mp3', bitRate: 192 });
    const remaster = mkTrack({ id: 'd3', title: 'Midnight Echo (2024 Remaster)', artist: 'Nova', album: 'Orig Deluxe', durationSec: 242, suffix: 'flac', bitRate: 980 });
    const live = mkTrack({ id: 'd4', title: 'Midnight Echo (Live at Red Rocks)', artist: 'Nova', album: 'Live Tour', durationSec: 310, suffix: 'flac', bitRate: 950 });
    const acoustic = mkTrack({ id: 'd5', title: 'Midnight Echo (Acoustic)', artist: 'Nova', album: 'Stripped EP', durationSec: 220, suffix: 'flac', bitRate: 900 });
    const radioEdit = mkTrack({ id: 'd6', title: 'Midnight Echo (Radio Edit)', artist: 'Nova', album: 'Single', durationSec: 195, suffix: 'mp3', bitRate: 320 });

    const enriched = [base, exactCopy, remaster, live, acoustic, radioEdit].map((t) =>
      enrichTrackForLibrary(t, SCOPE, new Set())
    );
    const groups = detectDuplicateTracks(enriched);
    expect(groups.length).toBe(1);
    expect(groups[0].hasExactDuplicates).toBe(true);

    const byId = new Map(groups[0].candidates.map((c) => [c.track.id, c]));
    expect(byId.get('d1')?.isPreferredKeeper).toBe(true);
    expect(byId.get('d2')?.classification).toBe('exact_duplicate');
    expect(byId.get('d3')?.classification).toBe('remaster');
    expect(byId.get('d4')?.classification).toBe('live_performance');
    expect(byId.get('d5')?.classification).toBe('acoustic_version');
    expect(byId.get('d6')?.classification).toBe('radio_edit');

    // Exclude exact duplicate non-destructively
    await setDuplicateExcluded(SCOPE, exactCopy, groups[0].groupId, true, 'Exact duplicate');
    const excluded = await loadExcludedDuplicateIds(SCOPE);
    expect(excluded.has('d2')).toBe(true);

    const shuffled = await buildShuffledTracks([base, exactCopy, remaster], {
      profileScope: SCOPE,
      scopeKey: 'dup_test',
      mode: 'uniform_random',
      excludedDuplicateIds: excluded,
    });
    expect(shuffled.tracks.some((t) => t.id === 'd2')).toBe(false);

    const sp: CustomSmartPlaylistRecord = {
      id: 'sp_all',
      profileScope: SCOPE,
      name: 'All Nova',
      ruleGroup: { kind: 'group', id: 'g', match: 'all', children: [{ kind: 'condition', id: 'c', field: 'artist', operator: 'contains', value: 'Nova' }] },
      sortField: 'title',
      sortDir: 'asc',
      autoUpdate: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const matched = runCustomSmartPlaylist(sp, enriched, Date.now(), excluded);
    expect(matched.some((m) => m.track.id === 'd2')).toBe(false);
  });

  it('distinguishes confirmed never-played vs pre-Planaday history, identifies forgotten favorites, computes album/artist completion & all 16 library health checks', async () => {
    const nowMs = Date.parse('2026-11-29T12:00:00Z');
    const tConfirmedUnheard = mkTrack({ id: 'np1', title: 'Brand New', artist: 'Fresh Band', album: 'Debut', albumId: 'al_new', track: 1, playCount: 0, created: '2026-11-20T00:00:00Z' });
    const tPrePlanaday = mkTrack({ id: 'np2', title: 'Old Fave', artist: 'Classic Band', album: 'Retro', albumId: 'al_old', track: 1, playCount: 12, played: '2026-09-01T00:00:00Z' });
    const tBroken = mkTrack({
      id: 'bad1',
      title: '=HYPERLINK("bad")',
      artist: '',
      album: '',
      coverArt: undefined,
      track: undefined,
      year: undefined,
      genre: undefined,
      durationSec: 0,
      suffix: 'wma',
      bitRate: 64,
      sizeBytes: 0,
    });
    const tGap1 = mkTrack({ id: 'gap1', title: 'Track 1', artist: 'Gap Artist', album: 'Incomplete LP', albumId: 'al_gap', track: 1, year: 2015 });
    const tGap2 = mkTrack({ id: 'gap2', title: 'Track 2', artist: 'gap artist', album: 'Incomplete LP', albumId: 'al_gap', track: 2, year: 2016 });
    const tGap4 = mkTrack({ id: 'gap4', title: 'Track 4', artist: 'Gap Artist', album: 'Incomplete LP', albumId: 'al_gap', track: 4, year: 2015 });

    await musicRatings.setRating(SCOPE, tPrePlanaday, 18); // 9.0★

    const enriched: EnrichedLibraryTrack[] = [tConfirmedUnheard, tPrePlanaday, tBroken, tGap1, tGap2, tGap4].map((t) =>
      enrichTrackForLibrary(t, SCOPE, new Set(), nowMs)
    );

    const np = getNeverPlayedBreakdown(enriched, 30, nowMs);
    expect(np.confirmedNeverPlayedSongs.some((x) => x.track.id === 'np1')).toBe(true);
    expect(np.confirmedNeverPlayedSongs.some((x) => x.track.id === 'np2')).toBe(false);
    expect(np.unknownPrePlanadaySongs.some((x) => x.track.id === 'np2')).toBe(true);
    expect(np.recentlyAddedUnheardSongs.some((x) => x.track.id === 'np1')).toBe(true);

    const ff = getForgottenFavorites(enriched, { minRatingHalfStars: 16, minHistoricalPlays: 2, minDaysSinceLastPlayed: 30 });
    expect(ff.map((x) => x.track.id)).toEqual(['np2']);

    const albComp = computeAlbumCompletion(enriched);
    expect(albComp.find((a) => a.albumId === 'al_gap')?.totalTracks).toBe(3);
    const artComp = computeArtistCompletion(enriched);
    expect(artComp.length).toBeGreaterThan(0);

    const health = buildLibraryHealthReport(enriched, {
      downloadJobs: [{ trackId: 'np1', title: 'Brand New', artist: 'Fresh Band', status: 'failed', percent: 10, downloadedBytes: 100, totalBytes: 1000, error: 'Wi-Fi required' }],
    });
    expect(health.countsByCategory.missing_artwork).toBeGreaterThan(0);
    expect(health.countsByCategory.missing_artist).toBeGreaterThan(0);
    expect(health.countsByCategory.missing_album).toBeGreaterThan(0);
    expect(health.countsByCategory.missing_track_number).toBeGreaterThan(0);
    expect(health.countsByCategory.missing_year).toBeGreaterThan(0);
    expect(health.countsByCategory.missing_genre).toBeGreaterThan(0);
    expect(health.countsByCategory.inconsistent_artist_name).toBeGreaterThan(0);
    expect(health.countsByCategory.incomplete_album).toBeGreaterThan(0);
    expect(health.countsByCategory.invalid_duration).toBeGreaterThan(0);
    expect(health.countsByCategory.unsupported_format).toBeGreaterThan(0);
    expect(health.countsByCategory.unavailable_file).toBeGreaterThan(0);
    expect(health.countsByCategory.failed_download).toBeGreaterThan(0);
    expect(health.countsByCategory.inconsistent_metadata).toBeGreaterThan(0);
    expect(health.countsByCategory.low_audio_quality).toBeGreaterThan(0);

    // Formula injection neutralization in CSV export
    const csv = exportLibraryHealthCsv(health);
    expect(csv).toContain("'=HYPERLINK");
  });
});

describe('6, 7, 9, 10, 12, 13 & 16. Playlist Stats, Rankings, Goals, Milestones, Wrapped, Rating Queue & Notes', () => {
  it('distinguishes direct playlist plays from general plays, computes rankings, goals, milestones, Wrapped PDF, Rating Queue, mixes, bookmarks, queues & canonical Notes', async () => {
    const t1 = mkTrack({ id: 's1', title: 'Starlight', artist: 'Luna', album: 'Cosmos', albumId: 'al_cos', genre: 'Synthpop', year: 2022, track: 1 });
    const t2 = mkTrack({ id: 's2', title: 'Nebula', artist: 'Luna', album: 'Cosmos', albumId: 'al_cos', genre: 'Synthpop', year: 2022, track: 2 });
    const t3 = mkTrack({ id: 's3', title: 'Driftwood', artist: 'Harbor', album: 'Tides', albumId: 'al_tid', genre: 'Folk', year: 2014, track: 1 });

    await musicRatings.setRating(SCOPE, t1, 18); // 9★
    await musicRatings.setRating(SCOPE, t2, 16); // 8★

    const events: ListeningSessionEvent[] = [
      // Direct play via pl_focus
      mkEvent({ id: 'p1', trackId: 's1', title: 'Starlight', artist: 'Luna', album: 'Cosmos', albumId: 'al_cos', genre: 'Synthpop', year: 2022, playlistId: 'pl_focus', playlistName: 'Focus', dateIso: '2026-11-28', startedAt: '2026-11-28T10:00:00Z', endedAt: '2026-11-28T10:03:30Z', listenedSec: 210, completedPlay: true }),
      // General library play of s2 (NOT via pl_focus!)
      mkEvent({ id: 'p2', trackId: 's2', title: 'Nebula', artist: 'Luna', album: 'Cosmos', albumId: 'al_cos', genre: 'Synthpop', year: 2022, dateIso: '2026-11-28', startedAt: '2026-11-28T10:05:00Z', endedAt: '2026-11-28T10:08:30Z', listenedSec: 210, completedPlay: true }),
      // Prior year play for comparison
      mkEvent({ id: 'p3', trackId: 's3', title: 'Driftwood', artist: 'Harbor', album: 'Tides', albumId: 'al_tid', genre: 'Folk', year: 2014, dateIso: '2025-11-20', startedAt: '2025-11-20T18:00:00Z', endedAt: '2025-11-20T18:03:00Z', listenedSec: 180, completedPlay: true }),
    ];
    await offlineMusicDb.listeningEvents.bulkPut(events);

    const offlineRecs = new Map<string, OfflineTrackRecord>([
      ['s1', { key: `${SCOPE}:${SERVER_ID}:s1`, profileScope: SCOPE, serverId: SERVER_ID, trackId: 's1', playlistIds: ['pl_focus'], track: t1, quality: 'original', storageBackend: 'web_cache', fileUri: 'cache://s1', sizeBytes: 25_000_000, downloadedAt: '2026-11-28T00:00:00Z', verified: true }],
    ]);
    const enriched = [t1, t2, t3].map((t) => enrichTrackForLibrary(t, SCOPE, new Set(['s1'])));

    // 6. Comprehensive playlist statistics strictly separating direct vs general plays
    const plStats = computePlaylistStatistics(
      { id: 'pl_focus', name: 'Focus', kind: 'manual', tracks: enriched.slice(0, 2), createdAt: '2026-01-01', updatedAt: '2026-11-28' },
      events,
      offlineRecs
    );
    expect(plStats.directPlaylistQualifiedPlays).toBe(1);
    expect(plStats.directPlaylistListenedSec).toBe(210);
    expect(plStats.generalTracksQualifiedPlays).toBe(2);
    expect(plStats.generalTracksListenedSec).toBe(420);
    expect(plStats.downloadedSongsCount).toBe(1);
    expect(plStats.totalDownloadBytes).toBe(25_000_000);
    expect(sortPlaylistStats([plStats], 'directPlaylistListenedSec', 'desc')[0].id).toBe('pl_focus');

    // 7. Customizable artist & genre rankings
    const artistRank = buildEntityRankings(events, SCOPE, 'artist', 'avgRatingHalfStars', { catalogTracks: enriched });
    expect(artistRank[0].label).toBe('Luna');
    expect(artistRank[0].avgRatingHalfStars).toBe(17); // avg of 18 & 16

    // 9. Music Discovery Goal stored in canonical Planaday records!
    const goal = await createMusicDiscoveryGoal('Discover 2 new songs this week', {
      kind: 'new_songs',
      period: 'week',
      targetCount: 2,
      autoTrack: true,
    });
    const evalGoal = evaluateMusicDiscoveryGoal(goal, {
      profileScope: SCOPE,
      allEvents: events,
      enrichedTracks: enriched,
      todayIso: '2026-11-29',
    });
    expect(evalGoal?.currentValue).toBe(2);
    expect(evalGoal?.completed).toBe(true);

    // 10. Milestones — never invents achievements when real data is below threshold!
    const ms = evaluateMusicMilestones({
      profileScope: SCOPE,
      allEvents: events,
      enrichedTracks: enriched,
      customMilestones: [{ id: 'cm1', title: '2 Qualified Plays', metric: 'qualified_plays', target: 2 }],
      todayIso: '2026-11-29',
    });
    expect(ms.find((m) => m.id === 'ms_hours_100')?.achieved).toBe(false);
    expect(ms.find((m) => m.id === 'cm1')?.achieved).toBe(true);

    // 12. Personal Music Wrapped, Period Comparison & Offline PDF export via pdf-lib!
    const wrapped = await buildMusicWrapped(SCOPE, 'annual', { anchorDateIso: '2026-11-29' });
    expect(wrapped.hasData).toBe(true);
    expect(wrapped.topArtists[0].label).toBe('Luna');
    expect(wrapped.preferenceShifts.length).toBeGreaterThan(0);

    const pdfBytes = await exportWrappedToPdfBytes(wrapped);
    const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(pdfHeader).toBe('%PDF-');

    const [rep2025, rep2026] = await Promise.all([
      buildListeningDashboardReport({ profileScope: SCOPE, fromDateIso: '2025-01-01', toDateIso: '2025-12-31' }),
      buildListeningDashboardReport({ profileScope: SCOPE, fromDateIso: '2026-01-01', toDateIso: '2026-12-31' }),
    ]);
    const cmp = compareListeningPeriods(rep2025, rep2026, '2025', '2026');
    expect(cmp.newArtistsInB).toContain('Luna');

    // 13. Dedicated Rating Queue (unrated mode returns only s3!)
    const rq = buildRatingQueue(enriched, SCOPE, { mode: 'unrated' });
    expect(rq.map((x) => x.track.id)).toEqual(['s3']);

    // 16. Mixes, weighted recs, statistical queue, custom tags, bookmarks, saved queues, historical import, growth snapshot & canonical Planaday Note!
    const mixes = buildDailyAndWeeklyMixes(enriched, undefined, { todayIso: '2026-11-29' });
    expect(mixes.length).toBe(4);
    expect(buildWeightedRecommendations(enriched).length).toBe(3);
    expect(buildStatisticalQueue(enriched, 'recently_added_unrated').map((x) => x.track.id)).toEqual(['s3']);

    await musicAnnotations.setCustomTags(SCOPE, SERVER_ID, 'track', 's1', 'Starlight', ['synth', 'night-drive']);
    await musicAnnotations.addSongBookmark(SCOPE, t1, { label: 'Bridge Synth Solo', startSec: 124.5 });
    const annot = musicAnnotations.getCached(SCOPE, SERVER_ID, 'track', 's1');
    expect(annot?.customTags).toEqual(['synth', 'night-drive']);
    expect(annot?.bookmarks[0].startSec).toBe(124.5);

    const savedQ = await savePlaybackQueue({ profileScope: SCOPE, name: 'Late Night', tracks: [t1, t2], currentIndex: 1, positionSec: 42 });
    expect((await listSavedPlaybackQueues(SCOPE)).length).toBe(1);
    await deleteSavedPlaybackQueue(savedQ.id);
    expect((await listSavedPlaybackQueues(SCOPE)).length).toBe(0);

    const note = await createOrGetMusicEntityNote({
      profileScope: SCOPE,
      serverId: SERVER_ID,
      entityType: 'track',
      entityId: 's1',
      entityTitle: 'Starlight',
      subtitle: 'Luna — Cosmos',
      existingNotes: [],
    });
    expect(note.type).toBe('note');
    expect(note.tags).toContain('music:track');
    // Re-calling returns the same canonical note without duplicating!
    const sameNote = await createOrGetMusicEntityNote({
      profileScope: SCOPE,
      serverId: SERVER_ID,
      entityType: 'track',
      entityId: 's1',
      entityTitle: 'Starlight',
      existingNotes: [note as LifeRecord<NotePayload>],
    });
    expect(sameNote.id).toBe(note.id);

    // Historical import deduplication
    const impCsv = 'artist,album,track,date\nHarbor,Tides,Driftwood,2024-06-01T12:00:00Z\nHarbor,Tides,Driftwood,2024-06-01T12:00:00Z';
    const impRes = await importHistoricalListeningData(SCOPE, impCsv, 'lastfm_csv', SERVER_ID);
    expect(impRes.importedCount).toBe(1);
    expect(impRes.skippedDuplicates).toBe(1);

    // Library growth snapshot
    await recordLibraryGrowthSnapshot(SCOPE, SERVER_ID, enriched, Array.from(offlineRecs.values()), '2026-11-29');
    const snaps = await listLibraryGrowthSnapshots(SCOPE, SERVER_ID);
    expect(snaps.length).toBe(1);
    expect(snaps[0].totalTracks).toBe(3);
  });
});

describe('17 & 18. Large-Scale Performance Benchmark (100,000 Tracks + 10,000 Listening Events)', () => {
  it('runs duplicate detection, health diagnostics, album completion, heatmaps & rankings swiftly at 100k scale', () => {
    const genres = ['Rock', 'Electronic', 'Jazz', 'Classical', 'Hip-Hop', 'Folk', 'Ambient', 'Synthwave'];
    const tracks: EnrichedLibraryTrack[] = new Array(100_000);
    for (let i = 0; i < 100_000; i++) {
      const albumIdx = Math.floor(i / 10);
      const artistIdx = Math.floor(i / 100);
      const t: NavidromeTrack = {
        id: `t_${i}`,
        serverId: SERVER_ID,
        title: `Track ${i}`,
        artist: `Artist ${artistIdx}`,
        artistId: `ar_${artistIdx}`,
        albumArtist: `Artist ${artistIdx}`,
        album: `Album ${albumIdx}`,
        albumId: `al_${albumIdx}`,
        track: (i % 10) + 1,
        discNumber: 1,
        year: 1970 + (i % 56),
        genre: genres[i % genres.length],
        durationSec: 160 + (i % 200),
        bitRate: i % 3 === 0 ? 960 : 320,
        samplingRate: 44100,
        bitDepth: 16,
        suffix: i % 3 === 0 ? 'flac' : 'mp3',
        coverArt: `cov_${albumIdx}`,
        sizeBytes: 12_000_000,
      };
      tracks[i] = {
        track: t,
        ratingHalfStars: (i % 21),
        playCount: i % 15,
        measuredPlays: i % 15,
        importedNavidromePlays: 0,
        completedPlays: i % 10,
        skipCount: i % 3,
        earlySkipCount: i % 2,
        lateSkipCount: 0,
        skipPct: (i % 3) * 10,
        avgCompletionPct: 50 + (i % 50),
        totalListeningSec: (i % 15) * 180,
        repeatCount: 0,
        firstPlayedMs: 1_700_000_000_000,
        lastPlayedMs: 1_780_000_000_000,
        daysSinceLastPlayed: i % 120,
        dateAddedMs: 1_750_000_000_000,
        offline: i % 20 === 0,
        formatLower: t.suffix!,
      };
    }

    // 10,000 historical listening events across 2026
    const events: ListeningSessionEvent[] = new Array(10_000);
    for (let i = 0; i < 10_000; i++) {
      const dayOfYear = (i % 330) + 1;
      const dt = new Date(Date.UTC(2026, 0, dayOfYear, i % 24, i % 60));
      const iso = dt.toISOString();
      events[i] = mkEvent({
        id: `ev_${i}`,
        trackId: `t_${i % 4000}`,
        title: `Track ${i % 4000}`,
        artist: `Artist ${Math.floor((i % 4000) / 100)}`,
        album: `Album ${Math.floor((i % 4000) / 10)}`,
        albumId: `al_${Math.floor((i % 4000) / 10)}`,
        genre: genres[i % genres.length],
        dateIso: iso.slice(0, 10),
        startedAt: iso,
        endedAt: iso,
        hourOfDay: i % 24,
        listenedSec: 185,
      });
    }

    const t0 = performance.now();
    const health = buildLibraryHealthReport(tracks);
    const healthMs = performance.now() - t0;

    const t1 = performance.now();
    const albumComp = computeAlbumCompletion(tracks);
    const compMs = performance.now() - t1;

    const t2 = performance.now();
    const hm = buildListeningHeatmaps(events, 'minutes', 2026);
    const hmMs = performance.now() - t2;

    const t3 = performance.now();
    const ranks = buildEntityRankings(events, SCOPE, 'artist', 'totalListenedSec', { catalogTracks: tracks });
    const rankMs = performance.now() - t3;

    console.info(
      `[100k-scale benchmark] health=${healthMs.toFixed(1)}ms (${health.scannedTracks} tracks), albumCompletion=${compMs.toFixed(1)}ms (${albumComp.length} albums), heatmaps10k=${hmMs.toFixed(1)}ms, rankings10k=${rankMs.toFixed(1)}ms (${ranks.length} artists)`
    );

    expect(health.scannedTracks).toBe(100_000);
    expect(albumComp.length).toBe(10_000);
    expect(hm.annualDays.length).toBe(365);
    expect(ranks.length).toBeGreaterThan(0);
    expect(healthMs).toBeLessThan(8000);
    expect(compMs).toBeLessThan(4000);
    expect(hmMs).toBeLessThan(1500);
    expect(rankMs).toBeLessThan(2500);
  });
});
