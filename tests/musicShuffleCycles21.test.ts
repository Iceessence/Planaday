// Prompt 2.1 (MUSIC-21-01–04): offline shuffle cycles, the 6 → 5 → 4 queue reproduction, Continuous Shuffle,
// repeat precedence, identity across servers and skipping tracks that cannot play.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { musicActionGuard } from '../src/core/musicActionGuard';
import { musicAnalytics } from '../src/core/musicAnalytics';
import { musicCatalog } from '../src/core/musicCatalog';
import { musicPlayer } from '../src/core/musicPlayer';
import { musicRatings } from '../src/core/musicRatings';
import {
  avoidBoundaryRepeat,
  buildAlbumShuffleOrder,
  buildNextShuffleCycle,
  buildShuffledTracks,
  getShuffleCycleProgress,
  offlineDownloadSummary,
  recordShuffleDeckEvent,
  SHUFFLE_MODE_CATALOG,
  shuffleDeckId,
  shuffleTrackKey,
} from '../src/core/musicShuffle';
import type { NavidromeTrack } from '../src/core/navidrome';
import { offlineMusicDb, offlineMusicManager } from '../src/core/offlineMusic';

const ARTISTS = ['Aurora Echoes', 'Basalt', 'Cinder & Wren', 'Dune Static'];

/**
 * A disposable 32-download fixture: varied artists, albums, ratings and formats; two tracks with the same title and
 * different identities; a duplicate-looking copy; missing tags; and two servers whose server-local IDs collide.
 */
function offlineFixture(): NavidromeTrack[] {
  const formats = ['flac', 'mp3', 'm4a', 'wav'];
  const tracks: NavidromeTrack[] = [];
  for (let i = 1; i <= 30; i++) {
    tracks.push({
      id: `t${i}`,
      serverId: 'srv_home',
      title: i === 7 || i === 8 ? 'Same Title' : `Song ${i}`,
      artist: ARTISTS[i % ARTISTS.length],
      album: i % 3 === 0 ? '' : `Album ${i % 6}`,
      albumId: i % 3 === 0 ? undefined : `alb_${i % 6}`,
      durationSec: 4 + (i % 5),
      suffix: formats[i % formats.length],
      track: i,
      userRating: i % 6,
    });
  }
  // Duplicate-looking metadata on a distinct track, and a second server reusing the server-local ID "t1".
  tracks.push({ id: 't31', serverId: 'srv_home', title: 'Song 1', artist: ARTISTS[1], album: 'Album 1', albumId: 'alb_1', durationSec: 5 });
  tracks.push({ id: 't1', serverId: 'srv_nas', title: 'Song 1', artist: ARTISTS[1], album: 'Album 1', durationSec: 5 });
  return tracks;
}

const keys = (tracks: readonly NavidromeTrack[]) => tracks.map(shuffleTrackKey).sort();

async function resetMusic() {
  vi.restoreAllMocks();
  musicActionGuard.__resetForTests();
  musicPlayer.__resetForTests();
  musicRatings.__resetForTests();
  musicAnalytics.__resetForTests();
  musicCatalog.__resetForTests();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  await Promise.all([
    offlineMusicDb.shuffleDecks.clear(),
    offlineMusicDb.playerState.clear(),
    offlineMusicDb.queueChunks.clear(),
    offlineMusicDb.downloads.clear(),
    offlineMusicDb.excludedDuplicates.clear(),
  ]);
}

describe('Prompt 2.1 shuffle cycles', () => {
  beforeEach(resetMusic);

  it('reproduces the 32-download 6 → 5 → 4 shrink on a legacy deck and now offers the full selection', async () => {
    const tracks = offlineFixture();
    expect(tracks).toHaveLength(32);
    // A 5.1.1 deck after 26 starts: bare server-local IDs, written partly when shuffles were only prepared.
    const heard = tracks.slice(0, 26).filter(track => track.serverId === 'srv_home').map(track => track.id);
    await offlineMusicDb.shuffleDecks.put({
      id: shuffleDeckId('local_primary', 'offline'), profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat',
      playedTrackIds: heard, remainingTrackIds: [], updatedAt: new Date().toISOString(),
    });

    const progress = await getShuffleCycleProgress(tracks, { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat' });
    // "t1" exists on two servers, so the legacy bare ID is ambiguous and counts for neither.
    expect(progress).toMatchObject({ total: 32, heard: 25, remaining: 7, partial: true, cycle: 1 });

    // Preparing the shuffle repeatedly no longer uses a track (5.1.1 gave 6, then 5, then 4).
    const sizes: number[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const built = await buildShuffledTracks(tracks, { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat', cycle: 'continue' });
      sizes.push(built.tracks.length);
      expect(built).toMatchObject({ continuedCycle: true, heardInCycle: 25, totalEligible: 32, cycle: 1 });
    }
    expect(sizes).toEqual([7, 7, 7]);

    const fresh = await buildShuffledTracks(tracks, { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat', cycle: 'new' });
    expect(fresh).toMatchObject({ continuedCycle: false, cycle: 2, heardInCycle: 0, totalEligible: 32 });
    expect(keys(fresh.tracks)).toEqual(keys(tracks));
    expect(await getShuffleCycleProgress(tracks, { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat' }))
      .toMatchObject({ heard: 0, remaining: 32, partial: false, cycle: 2 });
  });

  it('uses a track only when its audio starts, and keeps completed, skipped and failed separate', async () => {
    const tracks = offlineFixture();
    const scope = { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat' as const };
    const first = await buildShuffledTracks(tracks, scope);
    const second = await buildShuffledTracks(tracks, scope);
    expect(first.tracks).toHaveLength(32);
    expect(second.tracks).toHaveLength(32);

    const [a, b, c, d] = first.tracks;
    await recordShuffleDeckEvent('local_primary', 'offline', a, 'started', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', a, 'completed', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', b, 'started', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', b, 'skipped', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', c, 'failed', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', d, 'started', 1);
    await recordShuffleDeckEvent('local_primary', 'offline', d, 'started', 1); // repeated events are idempotent

    const deck = await offlineMusicDb.shuffleDecks.get(shuffleDeckId('local_primary', 'offline'));
    expect(deck).toMatchObject({ version: 2, cycle: 1 });
    expect(deck?.startedKeys).toEqual([shuffleTrackKey(a), shuffleTrackKey(b), shuffleTrackKey(d)]);
    expect(deck?.completedKeys).toEqual([shuffleTrackKey(a)]);
    expect(deck?.skippedKeys).toEqual([shuffleTrackKey(b)]);
    expect(deck?.failedKeys).toEqual([shuffleTrackKey(c)]);
    // Older versions still read playedTrackIds; it lists unique track IDs that started (two servers may share a server-local ID).
    expect(deck?.playedTrackIds).toEqual(Array.from(new Set([a.id, b.id, d.id])));

    const progress = await getShuffleCycleProgress(tracks, scope);
    expect(progress).toMatchObject({ heard: 3, remaining: 29, partial: true });
    const continued = await buildShuffledTracks(tracks, { ...scope, cycle: 'continue' });
    expect(continued.tracks).toHaveLength(29);
    expect(continued.tracks.map(shuffleTrackKey)).toContain(shuffleTrackKey(c)); // a failed start stays in the cycle

    // An entry from the next cycle moves the deck on; a late event from the old cycle cannot change it.
    await recordShuffleDeckEvent('local_primary', 'offline', a, 'started', 2);
    await recordShuffleDeckEvent('local_primary', 'offline', b, 'started', 1);
    const moved = await offlineMusicDb.shuffleDecks.get(shuffleDeckId('local_primary', 'offline'));
    expect(moved).toMatchObject({ cycle: 2, startedKeys: [shuffleTrackKey(a)] });
  });

  it('starts a new complete cycle automatically once every eligible track has been heard', async () => {
    const tracks = offlineFixture().slice(0, 5);
    const scope = { profileScope: 'local_primary', scopeKey: 'five', mode: 'no_repeat' as const };
    await buildShuffledTracks(tracks, scope);
    for (const track of tracks) await recordShuffleDeckEvent('local_primary', 'five', track, 'started', 1);
    expect(await getShuffleCycleProgress(tracks, scope)).toMatchObject({ heard: 5, remaining: 0, partial: false });
    const next = await buildShuffledTracks(tracks, scope);
    expect(next).toMatchObject({ cycle: 2, continuedCycle: false });
    expect(keys(next.tracks)).toEqual(keys(tracks));
  });

  it('never excludes a distinct track that shares a server-local ID with an excluded duplicate', async () => {
    const tracks = offlineFixture();
    const keyed = await buildShuffledTracks(tracks, {
      profileScope: 'local_primary', scopeKey: 'dups', mode: 'uniform_random', excludedDuplicateIds: new Set(['srv_home:t1']),
    });
    expect(keyed).toMatchObject({ totalEligible: 31, sourceCount: 32, excludedDuplicates: 1 });
    expect(keyed.tracks.map(shuffleTrackKey)).toContain('srv_nas:t1');
    expect(keyed.tracks.map(shuffleTrackKey)).not.toContain('srv_home:t1');
    // Same title, duplicate-looking metadata and missing tags are all still distinct tracks.
    expect(keyed.tracks.map(shuffleTrackKey)).toEqual(expect.arrayContaining(['srv_home:t7', 'srv_home:t8', 'srv_home:t31', 'srv_home:t3']));
  });

  it('keeps all 12 shuffle modes and orders the complete eligible selection in each', async () => {
    const tracks = offlineFixture();
    expect(SHUFFLE_MODE_CATALOG.map(mode => mode.id)).toEqual([
      'uniform_random', 'no_repeat', 'artist_separation', 'album_separation', 'favor_high_rated', 'favor_less_played',
      'rediscover_forgotten', 'favor_recent_additions', 'avoid_recently_played', 'avoid_frequently_skipped',
      'balanced_discovery', 'album_shuffle',
    ]);
    for (const { id } of SHUFFLE_MODE_CATALOG) {
      const built = await buildShuffledTracks(tracks, { profileScope: 'local_primary', scopeKey: `mode_${id}`, mode: id });
      expect(keys(built.tracks), id).toEqual(keys(tracks));
      const next = buildNextShuffleCycle(tracks, { profileScope: 'local_primary', mode: id, previousTrackKey: shuffleTrackKey(built.tracks[31]) });
      expect(keys(next), id).toEqual(keys(tracks));
    }
  });

  it('never starts a new cycle with the track that just ended, and keeps album order in Album Shuffle', () => {
    const tracks = offlineFixture();
    for (let run = 0; run < 200; run++) {
      const previous = shuffleTrackKey(tracks[run % tracks.length]);
      const next = buildNextShuffleCycle(tracks, { profileScope: 'local_primary', mode: 'uniform_random', previousTrackKey: previous });
      expect(shuffleTrackKey(next[0])).not.toBe(previous);
      expect(next).toHaveLength(32);
    }
    const albumTracks = tracks.filter(track => track.albumId);
    const ordered = buildAlbumShuffleOrder(albumTracks);
    const moved = avoidBoundaryRepeat(ordered, shuffleTrackKey(ordered[0]), 'album_shuffle');
    expect(shuffleTrackKey(moved[0])).not.toBe(shuffleTrackKey(ordered[0]));
    const runs = new Map<string, number[]>();
    // Tracks without a track number (missing tags) follow the numbered ones; the numbered ones keep album order.
    for (const track of moved) if (track.track) runs.set(track.albumId!, [...(runs.get(track.albumId!) ?? []), track.track]);
    for (const order of runs.values()) expect(order).toEqual([...order].sort((x, y) => x - y));
    // A single-track selection has nothing to swap with.
    expect(avoidBoundaryRepeat([tracks[0]], shuffleTrackKey(tracks[0]), 'uniform_random')).toEqual([tracks[0]]);
  });
});

type MediaListener = (event: Record<string, unknown>) => void;

function installNativeMedia(windowed = false) {
  const listeners = new Map<string, MediaListener>();
  const native = {
    configurePerformance: undefined,
    setQueue: vi.fn().mockResolvedValue({ ok: true, count: 1 }),
    appendQueueItems: vi.fn().mockResolvedValue({ ok: true }),
    moveQueueItem: vi.fn().mockResolvedValue({ ok: true }),
    play: vi.fn().mockResolvedValue({ ok: true, playing: true }),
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
    getState: vi.fn().mockResolvedValue({ playing: true, mediaItemCount: 1 }),
    retainQueueWindow: windowed ? vi.fn().mockResolvedValue({ ok: true }) : undefined,
    addListener: vi.fn((name: string, cb: MediaListener) => {
      listeners.set(name, cb);
      return { remove: () => undefined };
    }),
  };
  (window as unknown as { Capacitor: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { PlanadayMedia: native } };
  const emit = (name: 'mediaState' | 'mediaError', event: Record<string, unknown>) => listeners.get(name)?.(event);
  return { native, emit };
}

async function downloaded(tracks: NavidromeTrack[], missing: ReadonlySet<string> = new Set()) {
  await offlineMusicDb.downloads.bulkPut(tracks.filter(track => !missing.has(shuffleTrackKey(track))).map(track => ({
    key: `local_primary:${track.serverId}:${track.id}`, profileScope: 'local_primary', serverId: track.serverId, trackId: track.id,
    playlistIds: [], track, quality: 'original' as const, storageBackend: 'android_native_fs' as const,
    fileUri: `file:///offline/${track.serverId}/${track.id}.${track.suffix ?? 'flac'}`, sizeBytes: 1000,
    downloadedAt: new Date().toISOString(), verified: true,
  })));
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

describe('Prompt 2.1 player: Continuous Shuffle, repeat precedence and unplayable downloads', () => {
  beforeEach(resetMusic);

  it('recovers a missing track server from the exact download key without altering stored metadata or mixing libraries', async () => {
    const songs = ['first', 'second'].map(serverId => ({ serverId, id: 'same-id', title: 'Fixture', album: 'Offline', artist: 'Test', durationSec: 3 }));
    await downloaded(songs);
    const key = 'local_primary:first:same-id';
    await offlineMusicDb.downloads.update(key, { 'track.serverId': undefined });
    const before = await offlineMusicDb.downloads.get(key);
    const list = () => offlineMusicManager.listOfflineTracks('local_primary');
    expect((await list()).map(item => item.track.serverId).sort()).toEqual(['first', 'second']);
    expect(await offlineMusicDb.downloads.get(key)).toEqual(before);
    expect(await offlineMusicManager.listOfflineTracks('unrelated')).toEqual([]);
    await offlineMusicDb.downloads.update(key, { serverId: 'wrong' });
    expect((await list()).find(item => item.key === key)?.track.serverId).toBeUndefined();
    await offlineMusicDb.downloads.update(key, { serverId: 'first', 'track.id': 'different' });
    expect((await list()).find(item => item.key === key)?.track.serverId).toBeUndefined();
  });

  it('updates playable counts on a direct offline failure and a successful retry, isolated by profile and library', async () => {
    const tracks = ['first', 'second'].map(serverId => ({ serverId, id: 'same', title: 'Fixture', album: 'Offline', artist: 'Test', durationSec: 3 }));
    await downloaded(tracks);
    const list = () => offlineMusicManager.listOfflineTracks('local_primary');
    const baseline = await list();
    await offlineMusicManager.recordPlaybackResult('other', tracks[0], false);
    expect(await list()).toEqual(baseline);
    const legacyFailures = new Set(['first:same']);
    expect(offlineDownloadSummary(baseline, legacyFailures).failedPlayback).toBe(1);
    await offlineMusicManager.recordPlaybackResult('local_primary', tracks[0], true);
    expect(offlineDownloadSummary(await list(), legacyFailures).failedPlayback).toBe(0);
    await offlineMusicManager.recordPlaybackResult('local_primary', tracks[0], false);
    const failed = await list();
    expect(offlineDownloadSummary(failed)).toMatchObject({ total: 2, verified: 2, playable: 1, failedPlayback: 1 });
    expect(failed.find(row => row.serverId === 'second')).toEqual(baseline.find(row => row.serverId === 'second'));
    await offlineMusicManager.recordPlaybackResult('local_primary', tracks[0], true);
    const recovered = await list();
    expect(offlineDownloadSummary(recovered, new Set(['first:same']))).toMatchObject({ playable: 2, failedPlayback: 0 });
    expect(recovered.map(r => r.fileUri)).toEqual(baseline.map(r => r.fileUri));
  });

  async function startOfflineShuffle(tracks: NavidromeTrack[], continuous: boolean, repeatMode: 'off' | 'all' | 'one' = 'off', windowed = false) {
    const media = installNativeMedia(windowed);
    musicPlayer.setContext(null, { musicConfig: { continuousShuffle: continuous, excludeDuplicatesFromShuffle: true } } as never, 'local_primary');
    await settle();
    while (musicPlayer.getSnapshot().repeatMode !== repeatMode) musicPlayer.cycleRepeatMode();
    const built = await buildShuffledTracks(tracks, { profileScope: 'local_primary', scopeKey: 'offline', mode: 'no_repeat' });
    await musicPlayer.playQueue(built.tracks, 0, true, {
      shuffleActive: true, shuffleScopeKey: 'offline', queueSource: 'shuffle', unshuffledSource: tracks,
      offlineOnly: true, shuffleCycle: built.cycle,
    });
    return media;
  }

  function playEntry(emit: ReturnType<typeof installNativeMedia>['emit'], index: number, extra: Record<string, unknown> = {}) {
    const entry = musicPlayer.getSnapshot().queue[index];
    emit('mediaState', { profileScope: 'local_primary', queueEntryId: entry.queueEntryId, trackId: entry.id, serverId: entry.serverId,
      queueIndex: index, playing: true, playWhenReady: true, transitionReason: 'auto', positionMs: 0, durationMs: 5000, ...extra });
  }

  it('Continuous Shuffle queues a complete new cycle before the selection ends, offline', async () => {
    const tracks = offlineFixture().slice(0, 6);
    await downloaded(tracks);
    const { native, emit } = await startOfflineShuffle(tracks, true);
    expect(musicPlayer.getSnapshot().queue).toHaveLength(6);
    expect(musicPlayer.getSnapshot().offlineOnly).toBe(true);
    expect(native.setQueue).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ offline: true })] }));

    for (let index = 0; index <= 3; index++) {
      playEntry(emit, index);
      await settle();
    }
    const queue = musicPlayer.getSnapshot().queue;
    expect(queue).toHaveLength(12);
    expect(queue.slice(6).every(entry => entry.shuffleCycle === 2)).toBe(true);
    expect(keys(queue.slice(6))).toEqual(keys(tracks));
    expect(new Set(queue.map(entry => entry.queueEntryId)).size).toBe(12);
    // A new cycle does not join the selection it was drawn from.
    const deck = await offlineMusicDb.shuffleDecks.get(shuffleDeckId('local_primary', 'offline'));
    expect(deck?.startedKeys).toHaveLength(4);
    expect(deck?.completedKeys).toHaveLength(3);

    // The second cycle's first track moves the No-Repeat deck to cycle 2.
    for (let index = 4; index <= 6; index++) {
      playEntry(emit, index);
      await settle();
    }
    const moved = await offlineMusicDb.shuffleDecks.get(shuffleDeckId('local_primary', 'offline'));
    expect(moved).toMatchObject({ cycle: 2 });
    expect(moved?.startedKeys).toEqual([shuffleTrackKey(queue[6])]);
  });

  it('plays two complete 32-download cycles through the windowed Media3 queue without repeating within a cycle', async () => {
    const tracks = offlineFixture();
    await downloaded(tracks);
    const { native, emit } = await startOfflineShuffle(tracks, true, 'off', true);
    const deckId = shuffleDeckId('local_primary', 'offline');
    for (let index = 0; index < 64; index++) {
      playEntry(emit, index);
      await settle();
      if (index === 31) {
        const deck = await offlineMusicDb.shuffleDecks.get(deckId);
        expect(deck).toMatchObject({ cycle: 1 });
        expect(new Set(deck?.startedKeys).size).toBe(32);
      }
    }
    const queue = musicPlayer.getSnapshot().queue;
    expect(queue).toHaveLength(96);
    for (const [cycle, block] of [[1, queue.slice(0, 32)], [2, queue.slice(32, 64)], [3, queue.slice(64)]] as const) {
      expect(keys(block), `cycle ${cycle}`).toEqual(keys(tracks));
      expect(block.every(entry => (entry.shuffleCycle ?? 1) === cycle)).toBe(true);
    }
    // No cycle starts with the track that ended the cycle before it.
    expect(shuffleTrackKey(queue[32])).not.toBe(shuffleTrackKey(queue[31]));
    expect(shuffleTrackKey(queue[64])).not.toBe(shuffleTrackKey(queue[63]));
    const deck = await offlineMusicDb.shuffleDecks.get(deckId);
    expect(deck).toMatchObject({ cycle: 2 });
    expect(new Set(deck?.startedKeys).size).toBe(32);
    // A queue over 32 entries hands Media3 a window around the current entry, and every item is a local file.
    expect(native.retainQueueWindow).toHaveBeenCalled();
    for (const call of native.retainQueueWindow!.mock.calls) {
      for (const item of (call[0] as { items: Array<{ offline: boolean }> }).items) expect(item.offline).toBe(true);
    }
    const persisted = await offlineMusicDb.playerState.toArray();
    expect(persisted.some(row => row.offlineOnly === true)).toBe(true);
  });

  it('Repeat Off without Continuous Shuffle stays finite; Repeat All continues with a new cycle; Repeat One never adds one', async () => {
    const tracks = offlineFixture().slice(0, 4);
    await downloaded(tracks);
    let media = await startOfflineShuffle(tracks, false, 'off');
    for (let index = 0; index < 4; index++) {
      playEntry(media.emit, index);
      await settle();
    }
    const last = musicPlayer.getSnapshot().queue[3];
    media.emit('mediaState', { profileScope: 'local_primary', queueEntryId: last.queueEntryId, queueIndex: 3, playing: false, ended: true, playWhenReady: true });
    await settle();
    expect(musicPlayer.getSnapshot().queue).toHaveLength(4);

    await resetMusic();
    await downloaded(tracks);
    media = await startOfflineShuffle(tracks, false, 'all');
    for (let index = 0; index < 4; index++) {
      playEntry(media.emit, index);
      await settle();
    }
    expect(musicPlayer.getSnapshot().queue).toHaveLength(8);

    await resetMusic();
    await downloaded(tracks);
    media = await startOfflineShuffle(tracks, true, 'one');
    for (let index = 0; index < 4; index++) {
      playEntry(media.emit, index);
      await settle();
    }
    expect(musicPlayer.getSnapshot().queue).toHaveLength(4);
  });

  it('skips a missing download in an offline-only queue without streaming, and stops with a reason when none can play', async () => {
    const tracks = offlineFixture().slice(0, 3);
    const missing = new Set([shuffleTrackKey(tracks[1])]);
    await downloaded(tracks, missing);
    const { native, emit } = installNativeMedia();
    musicPlayer.setContext(null, { musicConfig: { continuousShuffle: false } } as never, 'local_primary');
    await settle();
    await musicPlayer.playQueue([tracks[1], tracks[0], tracks[2]], 0, true, { offlineOnly: true, queueSource: 'direct' });
    await settle();
    // The missing download was never streamed; playback moved to the next downloaded track.
    const snap = musicPlayer.getSnapshot();
    expect(snap.currentIndex).toBe(1);
    expect(snap.playbackNotice).toMatch(/Skipped “Song 2”: The downloaded file is missing or unreadable/);
    for (const call of native.setQueue.mock.calls) {
      for (const item of (call[0] as { items: Array<{ uri: string; offline: boolean }> }).items) {
        expect(item.offline).toBe(true);
        expect(item.uri.startsWith('file:///offline/')).toBe(true);
      }
    }
    playEntry(emit, 1);
    await settle();

    // Every remaining entry failing stops with the reason instead of retrying forever.
    await resetMusic();
    await downloaded([]);
    installNativeMedia();
    musicPlayer.setContext(null, { musicConfig: {} } as never, 'local_primary');
    await settle();
    await musicPlayer.playQueue(tracks, 0, true, { offlineOnly: true });
    await settle();
    const stopped = musicPlayer.getSnapshot();
    expect(stopped.playing).toBe(false);
    expect(stopped.error).toMatch(/Playback stopped/);
  });

  it('turning shuffle off during a later cycle keeps the playing entry in its original place', async () => {
    const tracks = offlineFixture().slice(0, 3);
    await downloaded(tracks);
    const { emit } = await startOfflineShuffle(tracks, true);
    for (let index = 0; index <= 3; index++) {
      playEntry(emit, index);
      await settle();
    }
    const current = musicPlayer.getSnapshot().currentTrack!;
    expect(current.shuffleCycle).toBe(2);
    musicPlayer.toggleShuffle();
    const snap = musicPlayer.getSnapshot();
    expect(snap.shuffle).toBe(false);
    expect(snap.queue).toHaveLength(3);
    expect(snap.queue[snap.currentIndex].queueEntryId).toBe(current.queueEntryId);
  });
});
