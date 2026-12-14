import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { musicActionGuard } from '../src/core/musicActionGuard';
import {
  buildAnnualMusicReview,
  buildListeningDashboardReport,
  computeUniqueCoveragePct,
  exportListeningHistoryCsv,
  exportListeningStatsJson,
  musicAnalytics,
} from '../src/core/musicAnalytics';
import {
  enrichTrackForLibrary,
  filterAndSortLibraryTracks,
  musicCatalog,
  type EnrichedLibraryTrack,
} from '../src/core/musicCatalog';
import { musicPlayer } from '../src/core/musicPlayer';
import { PlaybackQueueStore } from '../src/core/musicQueueStore';
import {
  formatHalfStars,
  halfStarsToNavidromeFiveStar,
  musicRatings,
} from '../src/core/musicRatings';
import {
  buildAlbumShuffleOrder,
  buildShuffledTracks,
  fisherYatesShuffle,
} from '../src/core/musicShuffle';
import {
  evaluateAutomaticRatingPlaylist,
  exportTracksToM3U,
  getAutomaticRatingPlaylists,
  parseM3UEntries,
  runCustomSmartPlaylist,
  type SmartPlaylistRuleGroup,
} from '../src/core/musicSmartPlaylists';
import type { NavidromeTrack } from '../src/core/navidrome';
import * as navidrome from '../src/core/navidrome';
import { offlineMusicDb } from '../src/core/offlineMusic';

function makeTrack(id: string, overrides: Partial<NavidromeTrack> = {}): NavidromeTrack {
  return {
    id,
    serverId: 'srv_home',
    title: `Song ${id}`,
    artist: 'Aurora Echoes',
    albumArtist: 'Aurora Echoes',
    album: 'Starlight',
    albumId: 'alb_1',
    artistId: 'art_1',
    durationSec: 200,
    year: 2022,
    genre: 'Synthwave',
    suffix: 'flac',
    bitRate: 1024,
    samplingRate: 44100,
    bitDepth: 16,
    sizeBytes: 25_000_000,
    ...overrides,
  };
}

describe('Planaday Music Critical Repairs, 10-Star Ratings, Smart Playlists, Shuffle & Analytics', () => {
  it('requires enough unique coverage even when a song ends naturally', async () => {
    const now = Date.now();
    for (const listened of [10, 99, 100]) {
      const track = makeTrack('end-' + listened, { durationSec: 200 });
      await musicAnalytics.startTrackSession({
        profileScope: 'local_primary', track, offline: false, startPositionSec: 200 - listened,
        playing: true, source: 'planaday_web', nowMs: now,
      });
      const event = await musicAnalytics.finalizeActiveSession('auto_ended', now + listened * 1000, 200);
      expect(event?.uniqueCoveragePct).toBe(listened / 2);
      expect(event?.completedPlay).toBe(listened >= 100);
      expect(event?.qualifiedPlay).toBe(listened >= 30);
      expect(event?.skipped).toBe(false);
    }
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    musicActionGuard.__resetForTests();
    musicPlayer.__resetForTests();
    musicRatings.__resetForTests();
    musicAnalytics.__resetForTests();
    musicCatalog.__resetForTests();
    await offlineMusicDb.downloads.clear();
    await offlineMusicDb.history.clear();
    await offlineMusicDb.playerState.clear();
    await offlineMusicDb.queueChunks.clear();
    await offlineMusicDb.ratings.clear();
    await offlineMusicDb.trackStats.clear();
    await offlineMusicDb.listeningEvents.clear();
    await offlineMusicDb.activeSessions.clear();
    await offlineMusicDb.catalog.clear();
    await offlineMusicDb.catalogIndex.clear();
    await offlineMusicDb.smartPlaylists.clear();
    await offlineMusicDb.shuffleDecks.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('restores an entire shuffled playlist and an exact cursor beyond the old 500-track limit', async () => {
    const original = Array.from({ length: 1025 }, (_, index) => makeTrack(`large_${index}`));
    const built = await buildShuffledTracks(original, { profileScope: 'local_primary', scopeKey: 'large', mode: 'no_repeat' });
    expect(built.tracks).toHaveLength(original.length);
    expect(new Set(built.tracks.map(track => track.id))).toEqual(new Set(original.map(track => track.id)));
    const queue = [...original].reverse();
    const state = { id: 'player_state_local_primary', serverId: 'srv_home', currentIndex: 624, positionSec: 79.421,
      shuffle: true, shuffleMode: 'no_repeat' as const, repeatMode: 'all' as const, volume: 0.7, speed: 1.25,
      activePlaylistName: 'Large queue', queueSource: 'radio' as const, shuffleScopeKey: 'artist:aurora',
      radioSeed: { kind: 'artist', id: 'aurora', label: 'Aurora Radio' }, updatedAt: new Date().toISOString() };
    const store = new PlaybackQueueStore();
    await store.save(state, queue, original);
    const revision = (await offlineMusicDb.playerState.get(state.id))?.queueRevision;
    const chunks = await offlineMusicDb.queueChunks.toArray();
    expect(chunks).toHaveLength(10);
    await store.save({ ...state, positionSec: 80.123 }, queue, original);
    expect(await offlineMusicDb.queueChunks.toArray()).toEqual(chunks);
    const restored = await new PlaybackQueueStore().load(state.id);
    expect(restored).toMatchObject({ ...state, positionSec: 80.123, queueRevision: revision, queue, unshuffledQueue: original });
    await musicPlayer.hydratePersistedState('local_primary');
    expect(musicPlayer.getSnapshot()).toMatchObject({ queue, currentIndex: 624,
      currentTrack: { id: queue[624].id }, positionSec: 80.123, activeRadioSeed: state.radioSeed });
  });

  it('resumes a catalog scan from committed pages even when the server returns short pages', async () => {
    const fixture = Array.from({ length: 575 }, (_, index) => makeTrack(`catalog_${index}`));
    const offsets: number[] = [];
    let unavailable = true;
    vi.spyOn(navidrome, 'searchNavidromeLibrary').mockImplementation(async (_server, _query, options) => {
      const offset = options?.songOffset ?? 0;
      offsets.push(offset);
      if (offset === 250 && unavailable) throw new Error('Fixture connection lost');
      return { songs: fixture.slice(offset, offset + 250), albums: [], artists: [] };
    });
    const server = { id: 'srv_home' } as Parameters<typeof musicCatalog.syncFullLibraryIndex>[1];
    await expect(musicCatalog.syncFullLibraryIndex('local_primary', server)).rejects.toThrow('Fixture connection lost');
    expect(await offlineMusicDb.catalog.count()).toBe(250);
    expect(await offlineMusicDb.catalogIndex.get('local_primary:srv_home')).toMatchObject({ offset: 250, complete: false });
    unavailable = false;
    musicCatalog.__resetForTests();
    await expect(musicCatalog.syncFullLibraryIndex('local_primary', server)).resolves.toMatchObject({ indexed: 575 });
    expect(offsets).toEqual([0, 250, 250, 500, 575]);
    const restored = await musicCatalog.loadCatalog('local_primary', 'srv_home');
    expect(restored).toHaveLength(fixture.length);
    expect(new Set(restored.map(track => track.id))).toEqual(new Set(fixture.map(track => track.id)));
  });

  it('imports real playback intervals once, even when the native journal event is delivered concurrently', async () => {
    const track = makeTrack('exact_intervals', { durationSec: 100 });
    const payload = { sessionId: 'm3_exact', profileScope: 'local_primary', track, listenedSec: 90,
      segments: [[5, 15], [8, 12], [95, 100]] as Array<[number, number]>, completed: true, manualSkip: false,
      offline: true, isRepeat: true, startedAtIso: '2026-11-28T18:00:00.000Z', endedAtIso: '2026-11-28T18:02:00.000Z' };
    await Promise.all([musicAnalytics.ingestNativeBackgroundEvent(payload), musicAnalytics.ingestNativeBackgroundEvent(payload)]);
    expect(await offlineMusicDb.listeningEvents.toArray()).toEqual([expect.objectContaining({
      listenedSec: 90, uniqueCoveredSec: 15, uniqueCoveragePct: 15, completedPlay: false, isRepeat: true, offline: true,
    })]);
    expect(await offlineMusicDb.history.count()).toBe(1);
    expect((await offlineMusicDb.trackStats.toArray())[0]).toMatchObject({ totalStarts: 1, totalListenedSec: 90 });
    const action = { source: 'media_notification' as const, deliveryId: 'm3_command_once' };
    await Promise.all([musicRatings.setRating('local_primary', track, 11, action), musicRatings.setRating('local_primary', track, 11, action)]);
    const [rating] = await offlineMusicDb.ratings.toArray();
    expect(rating.halfStars).toBe(11);
    expect(rating.history).toHaveLength(1);
  });

  it('retries a native journal acknowledgement and imports more than 200 sessions without duplicate totals', async () => {
    let pending = Array.from({ length: 235 }, (_, index) => ({
      id: `native_${index}`, kind: 'listening' as const, serverId: 'srv_home', trackId: 'background',
      title: 'Background playback', artist: 'Fixture', album: 'Fixture', durationSec: 300,
      listenedSec: 2, segments: [[30, 32]], startedAtMs: Date.now() - 3000, endedAtMs: Date.now(),
    }));
    const acknowledge = vi.fn()
      .mockResolvedValueOnce({ ok: false })
      .mockImplementation(async ({ ids }: { ids: string[] }) => {
        pending = pending.filter(event => !ids.includes(event.id));
        return { ok: true };
      });
    const read = vi.fn().mockImplementation(async () => ({ events: pending.slice(0, 100) }));
    (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: {
      PlanadayMedia: { getState: async () => ({ mediaItemCount: 0 }), readPlaybackJournal: read, acknowledgePlaybackJournal: acknowledge },
    } };
    await musicPlayer.syncFromLiveNativeSession();
    await vi.waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(1));
    expect(pending).toHaveLength(235);
    expect(await offlineMusicDb.listeningEvents.count()).toBe(100);
    await musicPlayer.syncFromLiveNativeSession();
    await vi.waitFor(() => expect(pending).toHaveLength(0), { timeout: 2500 });
    expect(await offlineMusicDb.listeningEvents.count()).toBe(235);
    expect((await offlineMusicDb.trackStats.toArray())[0]).toMatchObject({ totalStarts: 235, totalListenedSec: 470 });
  });

  it('guarantees opaque Now Playing CSS tokens and hides mobile shell overlays when expanded', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/music.css'), 'utf8');
    // Must never reference broken/undefined variables that cause transparent IACVT backgrounds
    expect(css).not.toContain('var(--dp-bg)');
    expect(css).not.toContain('var(--dp-surface-muted)');
    expect(css).not.toContain('var(--dp-text-muted)');
    expect(css).not.toContain('var(--dp-accent-ink)');
    // Must define opaque theme surface + overscroll containment + shell suppression
    expect(css).toContain('background-color: var(--dp-canvas');
    expect(css).toContain('overscroll-behavior: contain');
    expect(css).toContain(":root[data-now-playing-open='true'] .dp-mobile-nav");
    expect(css).toContain(":root[data-now-playing-open='true'] .dp-mobile-fab");
    expect(css).toContain(":root[data-now-playing-open='true'] .dp-music-miniplayer");

    musicPlayer.setNowPlayingOpen(true);
    expect(document.documentElement.getAttribute('data-now-playing-open')).toBe('true');
    musicPlayer.setNowPlayingOpen(false);
    expect(document.documentElement.getAttribute('data-now-playing-open')).toBeNull();
  });

  it('restores playback state after closing/reopening Planaday and rehydrates empty native Media3 on Play', async () => {
    const t1 = makeTrack('tr_restore_1', { title: 'Restart Song', durationSec: 240 });
    const t2 = makeTrack('tr_restore_2', { title: 'Next Song', durationSec: 180 });
    // Pre-populate verified offline files so restore works even offline
    await offlineMusicDb.downloads.bulkPut([
      {
        key: 'local_primary:srv_home:tr_restore_1',
        profileScope: 'local_primary',
        serverId: 'srv_home',
        trackId: 'tr_restore_1',
        playlistIds: [],
        track: t1,
        quality: 'original',
        storageBackend: 'android_native_fs',
        fileUri: 'file:///offline/tr_restore_1.flac',
        sizeBytes: 12_000_000,
        downloadedAt: new Date().toISOString(),
        verified: true,
      },
      {
        key: 'local_primary:srv_home:tr_restore_2',
        profileScope: 'local_primary',
        serverId: 'srv_home',
        trackId: 'tr_restore_2',
        playlistIds: [],
        track: t2,
        quality: 'original',
        storageBackend: 'android_native_fs',
        fileUri: 'file:///offline/tr_restore_2.flac',
        sizeBytes: 10_000_000,
        downloadedAt: new Date().toISOString(),
        verified: true,
      },
    ]);

    await offlineMusicDb.playerState.put({
      id: 'player_state_local_primary',
      serverId: 'srv_home',
      queue: [t1, t2],
      unshuffledQueue: [t1, t2],
      currentIndex: 0,
      positionSec: 74,
      shuffle: false,
      repeatMode: 'all',
      volume: 0.85,
      speed: 1.25,
      updatedAt: new Date().toISOString(),
    });

    const setQueue = vi.fn().mockResolvedValue({ ok: true, count: 2 });
    const nativePlay = vi.fn().mockResolvedValue({ ok: true, playing: true, mediaItemCount: 2 });
    // Simulate process restart: native service has 0 items initially!
    const getState = vi.fn().mockResolvedValue({ playing: false, mediaItemCount: 0, trackId: '' });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayMedia: {
          setQueue,
          play: nativePlay,
          pause: vi.fn().mockResolvedValue({ ok: true }),
          stop: vi.fn().mockResolvedValue({ ok: true }),
          next: vi.fn().mockResolvedValue({ ok: true }),
          previous: vi.fn().mockResolvedValue({ ok: true }),
          seekTo: vi.fn().mockResolvedValue({ ok: true }),
          setVolume: vi.fn().mockResolvedValue({ ok: true }),
          setPlaybackSpeed: vi.fn().mockResolvedValue({ ok: true }),
          setRepeatMode: vi.fn().mockResolvedValue({ ok: true }),
          setShuffle: vi.fn().mockResolvedValue({ ok: true }),
          setEqualizer: vi.fn().mockResolvedValue({ ok: true }),
          getState,
        },
      },
    };

    // Cold-start context setup on default 'local_primary' MUST hydrate (previously skipped!)
    musicPlayer.setContext(null, null, 'local_primary');
    await new Promise((r) => setTimeout(r, 30));

    expect(musicPlayer.getSnapshot().currentTrack?.id).toBe('tr_restore_1');
    expect(musicPlayer.getSnapshot().positionSec).toBe(74);
    expect(musicPlayer.getSnapshot().repeatMode).toBe('all');
    expect(musicPlayer.getSnapshot().speed).toBe(1.25);
    expect(musicPlayer.getSnapshot().playing).toBe(false); // Never lies about playing state!

    // Pressing Play recreates native queue at exact saved position 74,000ms!
    getState.mockResolvedValueOnce({ playing: false, mediaItemCount: 0, trackId: '' })
      .mockResolvedValueOnce({ playing: false, buffering: true, playWhenReady: true, mediaItemCount: 2, trackId: t1.id });
    await musicPlayer.play();
    expect(setQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        startIndex: 0,
        startPositionMs: 74_000,
        autoPlay: true,
      })
    );
    expect(musicPlayer.getSnapshot()).toMatchObject({ playing: false, buffering: true });
    getState.mockResolvedValue({ playing: true, mediaItemCount: 2, trackId: t1.id });
    await musicPlayer.syncFromLiveNativeSession();
    expect(musicPlayer.getSnapshot().playing).toBe(true);
  });

  it('deduplicates 4 rapid Artist Radio taps into 1 request and cancels stale intents when superseded', async () => {
    let executedCount = 0;
    let firstAborted = false;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => { releaseFirst = r; });

    const tapArtistRadio = () =>
      musicActionGuard.run(
        { lane: 'playback_intent', actionKey: 'radio:artist:art_1', label: 'Artist Radio' },
        async ({ signal }) => {
          executedCount++;
          signal.addEventListener('abort', () => { firstAborted = true; }, { once: true });
          await firstGate;
          return 'artist_radio_done';
        }
      );

    // Rapidly press Artist Radio 4 times while pending
    const p1 = tapArtistRadio();
    const p2 = tapArtistRadio();
    const p3 = tapArtistRadio();
    const p4 = tapArtistRadio();

    expect(await p2).toEqual({ status: 'deduped' });
    expect(await p3).toEqual({ status: 'deduped' });
    expect(await p4).toEqual({ status: 'deduped' });
    expect(executedCount).toBe(1);

    // Unrelated lane (playlist_mutation) runs immediately without blocking
    const unrelated = await musicActionGuard.run(
      { lane: 'playlist_mutation', actionKey: 'pl:add', label: 'Add to playlist' },
      async () => 'ok'
    );
    expect(unrelated).toEqual({ status: 'completed', value: 'ok' });

    // Now tap Album Radio (different intent in same lane) -> cancels stale Artist Radio!
    const albumPromise = musicActionGuard.run(
      { lane: 'playback_intent', actionKey: 'radio:album:alb_2', label: 'Album Radio' },
      async () => 'album_radio_won'
    );
    expect(firstAborted).toBe(true);
    releaseFirst();
    expect((await p1).status).toBe('cancelled');
    expect(await albumPromise).toEqual({ status: 'completed', value: 'album_radio_won' });
  });

  it('supports exact 10-star half-step ratings, protects precision from Navidrome 5★ refreshes, and updates auto-rating playlists reactively', async () => {
    const t1 = makeTrack('r1', { title: 'Masterpiece' });
    const t2 = makeTrack('r2', { title: 'Unrated Track' });

    // Rate t1 as 8.5 stars (17 half-star integer units)
    await musicRatings.setRating('prof_peter', t1, 17);
    expect(musicRatings.getCachedHalfStars('prof_peter', 'srv_home', 'r1')).toBe(17);
    expect(formatHalfStars(17)).toBe('8.5★');
    expect(halfStarsToNavidromeFiveStar(17)).toBe(5);

    // Profile isolation: wife's profile does NOT see Peter's rating
    await musicRatings.ensureScopeLoaded('prof_wife');
    expect(musicRatings.getCachedHalfStars('prof_wife', 'srv_home', 'r1')).toBe(0);

    // Subsequent Navidrome 5★ refresh (e.g., 4★) must NEVER overwrite Planaday's 8.5★!
    await musicRatings.importNavidromeRatingIfAbsent('prof_peter', { ...t1, userRating: 4 });
    expect(musicRatings.getCachedHalfStars('prof_peter', 'srv_home', 'r1')).toBe(17);

    // Automatic rating playlists immediately reflect 8.5★ -> then react to change to 9.5★
    const autoLists = getAutomaticRatingPlaylists(false);
    const pl85 = autoLists.find((d) => d.id === 'auto_rating_exact_17')!;
    const pl95 = autoLists.find((d) => d.id === 'auto_rating_exact_19')!;
    const pl9Plus = autoLists.find((d) => d.id === 'auto_rating_9_plus')!;
    const plUnrated = autoLists.find((d) => d.id === 'auto_rating_unrated')!;

    const buildEnriched = () => [t1, t2].map((t) => enrichTrackForLibrary(t, 'prof_peter', new Set()));
    expect(evaluateAutomaticRatingPlaylist(pl85, buildEnriched()).map((x) => x.track.id)).toEqual(['r1']);
    expect(evaluateAutomaticRatingPlaylist(pl9Plus, buildEnriched())).toHaveLength(0);
    expect(evaluateAutomaticRatingPlaylist(plUnrated, buildEnriched()).map((x) => x.track.id)).toEqual(['r2']);

    // Upgrade t1 to 9.5★ (19 half-stars) -> leaves 8.5★ and enters 9.5★ & 9★+ immediately!
    await musicRatings.setRating('prof_peter', t1, 19);
    expect(evaluateAutomaticRatingPlaylist(pl85, buildEnriched())).toHaveLength(0);
    expect(evaluateAutomaticRatingPlaylist(pl95, buildEnriched()).map((x) => x.track.id)).toEqual(['r1']);
    expect(evaluateAutomaticRatingPlaylist(pl9Plus, buildEnriched()).map((x) => x.track.id)).toEqual(['r1']);
  });

  it('tracks accurate listening sessions (excludes pause/buffer/forward-seek, caps unique coverage at 100%, distinguishes auto-end vs skip, deduplicates)', async () => {
    const song = makeTrack('stat_1', { title: 'Long Anthem', artist: 'Nova', album: 'Pulse', durationSec: 200, genre: 'Rock', year: 2015 });
    const baseMs = Date.UTC(2026, 5, 10, 14, 0, 0);

    // Session 1: play 0->40s, pause for 60s (MUST NOT COUNT!), buffer for 20s (MUST NOT COUNT!),
    // seek forward 40s->150s (110s skipped MUST NOT COUNT!), play 150->170s, replay 0->40s again!
    await musicAnalytics.startTrackSession({
      profileScope: 'local_primary',
      track: song,
      offline: true,
      startPositionSec: 0,
      playing: true,
      source: 'planaday_web',
      nowMs: baseMs,
    });
    musicAnalytics.onProgressTick(40, 200, baseMs + 40_000);
    // Pause for 60 seconds
    musicAnalytics.onPlaybackStateChange({ playing: false, buffering: false, positionSec: 40, nowMs: baseMs + 40_000 });
    musicAnalytics.onProgressTick(40, 200, baseMs + 100_000);
    // Resume then buffer 20s
    musicAnalytics.onPlaybackStateChange({ playing: true, buffering: true, positionSec: 40, nowMs: baseMs + 100_000 });
    musicAnalytics.onProgressTick(40, 200, baseMs + 120_000);
    // Active play resumes, then forward seek to 150s
    musicAnalytics.onPlaybackStateChange({ playing: true, buffering: false, positionSec: 40, nowMs: baseMs + 120_000 });
    musicAnalytics.onExplicitSeek(40, 150, baseMs + 120_000);
    musicAnalytics.onProgressTick(170, 200, baseMs + 140_000); // +20s real listening
    // Rewind to 0 and replay 0->40s (+40s real listening, but same unique segment [0,40]!)
    musicAnalytics.onExplicitSeek(170, 0, baseMs + 140_000);
    musicAnalytics.onProgressTick(40, 200, baseMs + 180_000); // +40s real listening

    const ev1 = await musicAnalytics.finalizeActiveSession('stopped', baseMs + 180_000);
    expect(ev1).not.toBeNull();
    // Actual listened time = 40 + 20 + 40 = 100s (NOT 180s wall time, NOT 110s forward-seek gap!)
    expect(ev1!.listenedSec).toBeCloseTo(100, 0);
    // Unique coverage = [0,40] (40s) + [150,170] (20s) = 60s / 200s = 30% (NEVER inflated by replay!)
    expect(ev1!.uniqueCoveragePct).toBeCloseTo(30, 0);
    expect(ev1!.uniqueCoveragePct).toBeLessThanOrEqual(100);
    expect(ev1!.qualifiedPlay).toBe(true);
    expect(ev1!.completedPlay).toBe(false);
    expect(ev1!.offline).toBe(true);

    // Session 2: Manual early skip after 10s
    await musicAnalytics.startTrackSession({
      profileScope: 'local_primary',
      track: song,
      offline: false,
      startPositionSec: 0,
      playing: true,
      source: 'planaday_web',
      nowMs: baseMs + 200_000,
    });
    musicAnalytics.onProgressTick(10, 200, baseMs + 210_000);
    const ev2 = await musicAnalytics.finalizeActiveSession('manual_skip', baseMs + 210_000);
    expect(ev2!.earlySkip).toBe(true);
    expect(ev2!.skipped).toBe(true);
    expect(ev2!.isRepeat).toBe(true); // Same track back-to-back

    // Session 3: Complete full song auto-end -> completedPlay = true, skipped = false
    await musicAnalytics.startTrackSession({
      profileScope: 'local_primary',
      track: song,
      offline: false,
      startPositionSec: 0,
      playing: true,
      source: 'planaday_web',
      nowMs: baseMs + 300_000,
    });
    musicAnalytics.onProgressTick(198, 200, baseMs + 498_000);
    const ev3 = await musicAnalytics.finalizeActiveSession('auto_ended', baseMs + 500_000, 200);
    expect(ev3!.completedPlay).toBe(true);
    expect(ev3!.skipped).toBe(false);

    // Coverage merge safety: repeating a 200s song 3 times still yields <= 100% unique coverage
    expect(computeUniqueCoveragePct([[0, 200], [0, 200], [50, 180]], 200)).toBe(100);

    // Dashboard & Annual Replay & Sanitized Exports
    const report = await buildListeningDashboardReport({ profileScope: 'local_primary' });
    expect(report.measuredEventsCount).toBe(3);
    expect(report.completedPlays).toBe(1);
    expect(report.earlySkipCount).toBe(1);
    expect(report.offlineEvents).toBe(1);
    expect(report.streamedEvents).toBe(2);

    const replay = await buildAnnualMusicReview('local_primary', 2026);
    expect(replay.hasData).toBe(true);
    expect(replay.topArtist?.label).toBe('Nova');

    const csv = exportListeningHistoryCsv(report.events);
    const json = exportListeningStatsJson(report);
    expect(csv).toContain('Long Anthem');
    expect(json).toContain('Long Anthem');
    expect(json).not.toContain('password');
  });

  it('supports combined filters, nested smart playlists, M3U import/export, advanced shuffle modes, and 100,000-track scale performance', async () => {
    // 1. Combined Filter: FLAC rated >= 8.5★, released after 2010, > 3 min, not played in 30+ days
    const nowMs = Date.now();
    const matchTrack = makeTrack('flt_match', { suffix: 'flac', year: 2018, durationSec: 245, played: new Date(nowMs - 45 * 86_400_000).toISOString() });
    const mp3Track = makeTrack('flt_mp3', { suffix: 'mp3', year: 2018, durationSec: 245 });
    const shortTrack = makeTrack('flt_short', { suffix: 'flac', year: 2018, durationSec: 120 });
    const recentTrack = makeTrack('flt_recent', { suffix: 'flac', year: 2018, durationSec: 245, played: new Date(nowMs - 2 * 86_400_000).toISOString() });

    for (const tr of [matchTrack, mp3Track, shortTrack, recentTrack]) {
      await musicRatings.setRating('local_primary', tr, 17); // 8.5★
    }
    const enriched = [matchTrack, mp3Track, shortTrack, recentTrack].map((t) => enrichTrackForLibrary(t, 'local_primary', new Set(), nowMs));
    const filtered = filterAndSortLibraryTracks(
      enriched,
      { formats: ['flac'], minRatingHalfStars: 17, minYear: 2011, minDurationSec: 181, notPlayedInDays: 30 },
      'rating',
      'desc'
    );
    expect(filtered.map((x) => x.track.id)).toEqual(['flt_match']);

    // 2. Nested AND/OR smart playlist with Exclude
    const ruleGroup: SmartPlaylistRuleGroup = {
      kind: 'group',
      id: 'root',
      match: 'all',
      children: [
        { kind: 'condition', id: 'c1', field: 'rating', operator: 'gte', value: 8.5 },
        {
          kind: 'group',
          id: 'sub',
          match: 'any',
          children: [
            { kind: 'condition', id: 'c2', field: 'format', operator: 'equals', value: 'flac' },
            { kind: 'condition', id: 'c3', field: 'durationSec', operator: 'gt', value: 300 },
          ],
        },
        { kind: 'condition', id: 'c4', field: 'durationSec', operator: 'lt', value: 150, negate: true },
      ],
    };
    const smartRes = runCustomSmartPlaylist({ ruleGroup, sortField: 'title', sortDir: 'asc', maxTracks: 50, maxDurationMin: null }, enriched, nowMs);
    expect(smartRes.map((x) => x.track.id)).toEqual(['flt_match', 'flt_recent']);

    // 3. M3U Export & Parse Round-trip
    const m3u = exportTracksToM3U('Test Mix', [matchTrack, mp3Track]);
    const parsedM3u = parseM3UEntries(m3u);
    expect(parsedM3u).toHaveLength(2);
    expect(parsedM3u[0].title).toBe(matchTrack.title);

    // 4. Album Shuffle preserves disc & track order inside each album
    const albTracks = [
      makeTrack('a1_2', { albumId: 'A', discNumber: 1, track: 2 }),
      makeTrack('a1_1', { albumId: 'A', discNumber: 1, track: 1 }),
      makeTrack('b1_2', { albumId: 'B', discNumber: 1, track: 2 }),
      makeTrack('b1_1', { albumId: 'B', discNumber: 1, track: 1 }),
    ];
    const albShuffled = buildAlbumShuffleOrder(albTracks);
    expect(albShuffled).toHaveLength(4);
    expect(albShuffled[0].albumId).toBe(albShuffled[1].albumId);
    expect(albShuffled[0].track).toBe(1);
    expect(albShuffled[1].track).toBe(2);

    // 5. Artist Separation & No-Repeat Pool Shuffle
    const multiArtist = Array.from({ length: 12 }, (_, i) => makeTrack(`sh_${i}`, { artist: `Artist_${i % 4}` }));
    const separated = await buildShuffledTracks(multiArtist, { profileScope: 'local_primary', scopeKey: 'sep', mode: 'artist_separation' });
    expect(separated.tracks).toHaveLength(12);
    for (let i = 1; i < separated.tracks.length; i++) {
      expect(separated.tracks[i].artist).not.toBe(separated.tracks[i - 1].artist);
    }

    // 6. 100,000-track scale performance benchmark (filtering + sorting + shuffle)
    const bigN = 100_000;
    const bigEnriched: EnrichedLibraryTrack[] = new Array(bigN);
    for (let i = 0; i < bigN; i++) {
      bigEnriched[i] = {
        track: {
          id: `trk_${i}`,
          serverId: 'srv_home',
          title: `Track ${i}`,
          artist: `Artist ${i % 1000}`,
          album: `Album ${i % 5000}`,
          durationSec: 150 + (i % 240),
          year: 1970 + (i % 55),
          genre: i % 3 === 0 ? 'Rock' : i % 3 === 1 ? 'Electronic' : 'Jazz',
          suffix: i % 2 === 0 ? 'flac' : 'mp3',
        },
        ratingHalfStars: i % 21,
        playCount: i % 40,
        measuredPlays: i % 40,
        importedNavidromePlays: 0,
        completedPlays: i % 30,
        skipCount: i % 5,
        earlySkipCount: i % 3,
        lateSkipCount: i % 2,
        skipPct: (i % 5) * 10,
        avgCompletionPct: 50 + (i % 50),
        totalListeningSec: (i % 40) * 180,
        repeatCount: 0,
        firstPlayedMs: 0,
        lastPlayedMs: nowMs - (i % 90) * 86_400_000,
        daysSinceLastPlayed: i % 90,
        dateAddedMs: nowMs - (i % 365) * 86_400_000,
        offline: i % 10 === 0,
        formatLower: i % 2 === 0 ? 'flac' : 'mp3',
      };
    }

    const tStart = performance.now();
    const bigFiltered = filterAndSortLibraryTracks(
      bigEnriched,
      { formats: ['flac'], minRatingHalfStars: 17, minYear: 2010, minDurationSec: 180, notPlayedInDays: 30 },
      'rating',
      'desc'
    );
    const filterSortMs = performance.now() - tStart;

    const tShuf = performance.now();
    const shuffledIds = fisherYatesShuffle(bigEnriched);
    const shuffle100kMs = performance.now() - tShuf;

    expect(bigFiltered.length).toBeGreaterThan(500);
    expect(shuffledIds.length).toBe(bigN);
    expect(filterSortMs).toBeLessThan(3000);
    expect(shuffle100kMs).toBeLessThan(1000);
    console.info(`[PERF_100K] filter+sort=${filterSortMs.toFixed(1)}ms (${bigFiltered.length} matched), fisherYates100k=${shuffle100kMs.toFixed(1)}ms`);
  });
});
