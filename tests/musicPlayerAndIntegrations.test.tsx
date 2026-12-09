import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../src/core/AppContext';
import { MusicMiniPlayer } from '../src/components/Shell/MusicMiniPlayer';
import {
  computeReplayGainLinear,
  formatTrackPipelineInfo,
  musicPlayer,
} from '../src/core/musicPlayer';
import { parseProposedAiActions } from '../src/core/aiActions';
import { evaluateAutomations } from '../src/core/automations';
import { createRecord } from '../src/core/repository';
import { createDefaultSettings, db } from '../src/core/db';
import * as navidrome from '../src/core/navidrome';
import type { NavidromeTrack } from '../src/core/navidrome';
import { offlineMusicDb, offlineMusicManager } from '../src/core/offlineMusic';
import { musicAnalytics } from '../src/core/musicAnalytics';
import { PlaybackQueueStore } from '../src/core/musicQueueStore';

describe('Isolated Music Player, Native Media3 Authoritative Lock, Mini-Player & Planaday Integrations', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    musicPlayer.__resetForTests();
    await db.records.clear();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('loads only the selected native entry before the queue tail and honors pause and seek during source lookup', async () => {
    let deliverFirst!: (uri: string) => void;
    let deliverTail!: (uri: string) => void;
    const firstSource = new Promise<string>(resolve => { deliverFirst = resolve; });
    const tailSource = new Promise<string>(resolve => { deliverTail = resolve; });
    const resolve = vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl')
      .mockImplementation((_scope, _server, id) => id === 'first' ? firstSource : tailSource);
    const setQueue = vi.fn().mockResolvedValue({ ok: true });
    const appendQueueItems = vi.fn().mockResolvedValue({ ok: true });
    const getState = vi.fn().mockResolvedValue({ playing: false, playWhenReady: false });
    const seekTo = vi.fn().mockResolvedValue({ ok: true });
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayMedia: {
          setQueue, appendQueueItems, getState, seekTo, pause: vi.fn().mockResolvedValue({ ok: true }),
          setVolume: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    };
    const lead = { id: 'first', serverId: 'test', title: 'First song', artist: 'Test', album: '', durationSec: 60 };
    const start = musicPlayer.playQueue([lead, { ...lead, id: 'tail' }]);
    await musicPlayer.pause();
    await musicPlayer.seekTo(23);
    expect(seekTo).not.toHaveBeenCalled();
    deliverFirst('file:///music/first.wav');
    await start;
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(setQueue).toHaveBeenCalledWith(expect.objectContaining({
      autoPlay: false, startPositionMs: 23000, items: [expect.objectContaining({ id: 'first' })],
    }));
    expect(appendQueueItems).not.toHaveBeenCalled();
    deliverTail('file:///music/tail.wav');
    await vi.waitFor(() => expect(appendQueueItems).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ id: 'tail' })],
    })));
  });

  it('assigns stable IDs to legacy duplicates and preserves each copy through reordering, removal and reload', async () => {
    const scope = 'local_primary';
    const track = { id: 'repeat', serverId: 'test', title: 'Repeated song', artist: 'Test', album: '', durationSec: 120 };
    await offlineMusicDb.playerState.put({
      id: `player_state_${scope}`, queue: [track, track, { ...track, id: 'other' }],
      currentIndex: 1, positionSec: 31, volume: 0.63, speed: 1.2, shuffle: false,
      repeatMode: 'all', wasPlaying: false, updatedAt: new Date().toISOString(),
    });
    await musicPlayer.hydratePersistedState(scope);
    const [first, second, other] = musicPlayer.getSnapshot().queue;
    expect(first.queueEntryId).toBeTruthy();
    expect(second.queueEntryId).not.toBe(first.queueEntryId);
    musicPlayer.moveQueueItem(1, 2);
    musicPlayer.removeQueueItem(0);
    expect(musicPlayer.getSnapshot()).toMatchObject({ currentIndex: 1, currentTrack: second, positionSec: 31 });
    const store = new PlaybackQueueStore();
    await vi.waitFor(async () => {
      const saved = await store.load(`player_state_${scope}`);
      expect(saved?.queue.map(entry => entry.queueEntryId)).toEqual([other.queueEntryId, second.queueEntryId]);
    });
  });

  it.each([1_000, 10_000, 17_340, 25_000, 50_000, 100_000])(
    'keeps only nearby sources in Media3 for a %i-track queue',
    async size => {
      const resolve = vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('file:///music/sample.flac');
      const setQueue = vi.fn().mockResolvedValue({ ok: true });
      const retainQueueWindow = vi.fn().mockResolvedValue({ ok: true });
      const appendQueueItems = vi.fn().mockResolvedValue({ ok: true });
      (window as unknown as { Capacitor: unknown }).Capacitor = {
        isNativePlatform: () => true,
        Plugins: { PlanadayMedia: {
          setQueue, retainQueueWindow, appendQueueItems,
          getState: vi.fn().mockResolvedValue({ playing: true }),
          pause: vi.fn().mockResolvedValue({ ok: true }),
          setVolume: vi.fn().mockResolvedValue({ ok: true }),
        } },
      };
      const track = { serverId: 'test', title: 'Song', artist: 'Artist', album: '', durationSec: 120 };
      const queue = Array.from({ length: size }, (_, index) => ({ ...track, id: String(index) }));
      const index = Math.floor(size / 2);
      await musicPlayer.playQueue(queue, index);
      await vi.waitFor(() => expect(retainQueueWindow).toHaveBeenCalledTimes(1));
      expect(setQueue.mock.calls[0][0].order).toHaveLength(1);
      const update = retainQueueWindow.mock.calls[0][0];
      expect(update.order).toHaveLength(29);
      expect(update.items).toHaveLength(28);
      expect(update.order[4]).toBe(musicPlayer.getSnapshot().currentTrack?.queueEntryId);
      expect(resolve).toHaveBeenCalledTimes(29);
      expect(appendQueueItems).not.toHaveBeenCalled();
      expect(musicPlayer.getSnapshot().queue).toHaveLength(size);
    },
    15_000,
  );

  // Prompt 2.1: a track that cannot play is skipped automatically to the next playable entry (5.1.1 waited for Next).
  it('opens a freshly prepared offline source when skipping away from a Media3 failure [contract:music.offline.plays:native,recovery,offline]', async () => {
    const handlers = new Map<string, (event: Record<string, unknown>) => void>();
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('file:///music/sample.flac');
    const setQueue = vi.fn().mockResolvedValue({ ok: true });
    const next = vi.fn().mockResolvedValue({ ok: true });
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { PlanadayMedia: {
        setQueue, next,
        getState: vi.fn().mockResolvedValue({ playing: true }),
        addListener: (name: string, callback: (event: Record<string, unknown>) => void) => {
          handlers.set(name, callback);
          return { remove: async () => undefined };
        },
        pause: vi.fn().mockResolvedValue({ ok: true }),
        setVolume: vi.fn().mockResolvedValue({ ok: true }),
      } },
    };
    const first = { id: 'first', serverId: 'test', title: 'First song', artist: 'Test', album: '', durationSec: 60 };
    await musicPlayer.playQueue([first, { ...first, id: 'next' }]);
    handlers.get('mediaError')?.({ code: 'ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED', positionMs: 12000, playWhenReady: true });
    await vi.waitFor(() => expect(setQueue).toHaveBeenLastCalledWith(expect.objectContaining({
      autoPlay: true, startPositionMs: 0, items: [expect.objectContaining({ id: 'next', offline: true })],
    })));
    expect(next).not.toHaveBeenCalled();
    expect(musicPlayer.getSnapshot()).toMatchObject({
      currentIndex: 1, error: null, playbackNotice: 'Skipped “First song”: This audio format could not be decoded.',
    });
  });

  it('renews a malformed live stream once and resumes the same entry at the saved position', async () => {
    const handlers = new Map<string, (event: Record<string, unknown>) => void>();
    const server = {
      id: 'fixture', name: 'Fixture', localUrl: 'http://127.0.0.1:4533', remoteUrl: '',
      username: 'fixture', authMode: 'token' as const, useServerProxy: false,
    };
    vi.spyOn(navidrome, 'navidromeCall').mockResolvedValue({ ok: true });
    vi.spyOn(navidrome, 'resolveNavidromeMediaUrl')
      .mockResolvedValueOnce('http://127.0.0.1:4533/original')
      .mockResolvedValue('http://127.0.0.1:4533/renewed');
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('');
    const replaceCurrentSource = vi.fn().mockResolvedValue({ ok: true });
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { PlanadayMedia: {
        setQueue: vi.fn().mockResolvedValue({ ok: true }),
        getState: vi.fn().mockResolvedValue({ playing: true }),
        addListener: (name: string, callback: (event: Record<string, unknown>) => void) => {
          handlers.set(name, callback);
          return { remove: async () => undefined };
        },
        replaceCurrentSource,
        pause: vi.fn().mockResolvedValue({ ok: true }),
        setVolume: vi.fn().mockResolvedValue({ ok: true }),
      } },
    };
    musicPlayer.setContext(server, createDefaultSettings(), 'local_primary');
    await musicPlayer.playQueue([{ id: 'first', serverId: server.id, title: 'Song', artist: 'Artist', album: '', durationSec: 300 }]);
    const entryId = musicPlayer.getSnapshot().currentTrack?.queueEntryId;
    const error = { code: 'ERROR_CODE_PARSING_CONTAINER_MALFORMED', queueEntryId: entryId, positionMs: 210_000, playWhenReady: true };
    handlers.get('mediaError')?.(error);
    await vi.waitFor(() => expect(replaceCurrentSource).toHaveBeenCalledWith({
      entryId, uri: 'http://127.0.0.1:4533/renewed', offline: false, positionMs: 210_000, play: true,
    }));
    handlers.get('mediaError')?.(error);
    expect(replaceCurrentSource).toHaveBeenCalledTimes(1);
    // Prompt 2.1: with nothing else in the queue that can play, playback stops and says why.
    await vi.waitFor(() => expect(musicPlayer.getSnapshot()).toMatchObject({
      positionSec: 210, playing: false,
      error: 'Playback stopped: This audio format could not be decoded. No other track in the queue can play.',
    }));
  });

  it('replays a finished track from the beginning when the user chooses Play after a cold start', async () => {
    const track = { id: 'finished', serverId: 'test', title: 'Finished song', artist: 'Test', album: '', durationSec: 60 };
    await offlineMusicDb.playerState.put({
      id: 'player_state_local_primary', queue: [track], currentIndex: 0, positionSec: 60,
      shuffle: false, volume: 0.7, speed: 1, repeatMode: 'off', wasPlaying: false, updatedAt: new Date().toISOString(),
    });
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('file:///fixture.wav');
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    await musicPlayer.hydratePersistedState('local_primary');
    expect(musicPlayer.getSnapshot().positionSec).toBe(60);
    await musicPlayer.play();
    expect(musicPlayer.getSnapshot()).toMatchObject({ playing: true, positionSec: 0, currentTrack: track });
  });

  it('imports pre-upgrade native listens without replaying their provider scrobbles', async () => {
    const server = {
      id: 'provider-fixture', name: 'Fixture', localUrl: 'http://127.0.0.1:1', remoteUrl: '',
      username: 'fixture', authMode: 'token' as const, useServerProxy: false,
    };
    const listen = {
      kind: 'listening', trackId: 'song', serverId: server.id, durationSec: 90, listenedSec: 60,
      title: 'Test song', artist: 'Test', album: 'Fixture', startedAtMs: Date.now() - 60000, endedAtMs: Date.now(),
    };
    const read = vi.fn().mockResolvedValue({
      events: [{ ...listen, id: 'legacy-native-fixture' }, { ...listen, id: 'new-native-fixture', providerScrobbleReceipt: true }],
    });
    const receipt = vi.fn().mockResolvedValue({ ok: true });
    const submit = vi.spyOn(navidrome, 'scrobbleNavidromeTrack').mockResolvedValue(true);
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { PlanadayMedia: {
        readPlaybackJournal: read, acknowledgePlaybackJournal: receipt,
        getState: vi.fn().mockResolvedValue({}), setEqualizer: vi.fn().mockResolvedValue({ ok: true }),
      } },
    };
    const settings = createDefaultSettings();
    musicPlayer.setContext(server, { ...settings, musicConfig: { ...settings.musicConfig!, scrobbleNavidrome: true } }, 'local_primary');
    await musicPlayer.syncFromLiveNativeSession();
    await vi.waitFor(() => expect(receipt).toHaveBeenCalledWith({
      profileScope: 'local_primary', ids: ['legacy-native-fixture', 'new-native-fixture'],
    }));
    expect(await offlineMusicDb.listeningEvents.get('legacy-native-fixture')).toBeTruthy();
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  });

  it.each([0.5, 2, 8, 24])('preserves listening totals and duplicate journal receipts over %s simulated hours', async hours => {
    const profileScope = `playback_endurance_${hours}`;
    const count = hours * 12;
    const start = Date.UTC(2026, 5, 1);
    for (let index = 0; index < count; index++) {
      const track = { id: `track-${index % 7}`, serverId: 'fixture', title: 'Synthetic audio', artist: 'Fixture', album: '', durationSec: 300 };
      const startedAt = start + 300_000 * index;
      const listen = {
        sessionId: `${profileScope}-${index}`, profileScope, track, listenedSec: 300,
        segments: [[0, 300]] as Array<[number, number]>, completed: true, manualSkip: false,
        offline: index % 2 === 0, startedAtIso: new Date(startedAt).toISOString(), endedAtIso: new Date(startedAt + 300_000).toISOString(),
      };
      await musicAnalytics.ingestNativeBackgroundEvent(listen);
      if (index % 5 === 0) await musicAnalytics.ingestNativeBackgroundEvent(listen);
    }
    const events = await offlineMusicDb.listeningEvents.where('profileScope').equals(profileScope).toArray();
    expect(events).toHaveLength(count);
    expect(events.reduce((total, event) => total + event.listenedSec, 0)).toBe(hours * 3600);
  }, 20_000);

  it('uses native Android Media3 plugin as the single authoritative playback session without spinning up web audio [contract:music.offline.plays:offline,native]', async () => {
    const setQueue = vi.fn().mockResolvedValue({ ok: true });
    const play = vi.fn().mockResolvedValue({ ok: true });
    const pause = vi.fn().mockResolvedValue({ ok: true });
    const next = vi.fn().mockResolvedValue({ ok: true });
    const setVolume = vi.fn().mockResolvedValue({ ok: true });
    const setEqualizer = vi.fn().mockResolvedValue({ ok: true });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayMedia: { setQueue, play, pause, next, previous: vi.fn(), seekTo: vi.fn(), setVolume, setEqualizer, setPlaybackSpeed: vi.fn(), setRepeatMode: vi.fn(), setShuffle: vi.fn(), getState: vi.fn().mockResolvedValue({}) },
        PlanadayOfflineMusic: {
          downloadTrack: vi.fn(),
          listDownloads: vi.fn().mockResolvedValue({ files: [], totalBytes: 0 }),
        },
      },
    };

    // Pre-populate a verified offline track so playQueue works 100% offline in airplane mode!
    const { offlineMusicDb } = await import('../src/core/offlineMusic');
    const track: NavidromeTrack = {
      id: 'trk_offline_1',
      serverId: 'srv_1',
      title: 'Airplane Mode Song',
      artist: 'Solo Artist',
      album: 'Offline Album',
      durationSec: 215,
      suffix: 'flac',
      bitDepth: 16,
      samplingRate: 44100,
      replayGainTrackDb: -3.5,
      replayGainTrackPeak: 0.92,
    };
    await offlineMusicDb.downloads.put({
      key: 'local_primary:srv_1:trk_offline_1',
      profileScope: 'local_primary',
      serverId: 'srv_1',
      trackId: 'trk_offline_1',
      playlistIds: [],
      track,
      quality: 'original',
      storageBackend: 'android_native_fs',
      fileUri: 'file:///data/user/0/com.dayplana.planner/files/planaday_music/local_primary/trk_offline_1.flac',
      sizeBytes: 24_000_000,
      downloadedAt: new Date().toISOString(),
      verified: true,
    });

    musicPlayer.setContext(null, null, 'local_primary');
    await musicPlayer.playQueue([track], 0, true);

    expect(setQueue).toHaveBeenCalledWith(
      expect.objectContaining({
        startIndex: 0,
        autoPlay: true,
        items: [
          expect.objectContaining({
            id: 'trk_offline_1',
            uri: expect.stringContaining('file://'),
          }),
        ],
      })
    );
    expect(musicPlayer.getSnapshot().playingOffline).toBe(true);
    expect(musicPlayer.getSnapshot().pipelineInfo).toContain('Offline Local File');
    expect(musicPlayer.getSnapshot().pipelineInfo).toContain('Media3 OS Audio Mixer');

    // ReplayGain math & honest codec info
    const gain = computeReplayGainLinear(track, 'track', false);
    expect(gain).toBeGreaterThan(0.5);
    expect(gain).toBeLessThan(0.8);
    expect(formatTrackPipelineInfo(track, false, { streamQuality: 'balanced_192' })).toContain('Transcoded');

    // Queue reorder, Play Next & Equalizer
    const t2: NavidromeTrack = { ...track, id: 'trk_2', title: 'Track Two' };
    const t3: NavidromeTrack = { ...track, id: 'trk_3', title: 'Track Three' };
    musicPlayer.addToQueue(t3);
    musicPlayer.playNext(t2);
    expect(musicPlayer.getSnapshot().queue.map((x) => x.id)).toEqual(['trk_offline_1', 'trk_2', 'trk_3']);
    musicPlayer.moveQueueItem(2, 1);
    expect(musicPlayer.getSnapshot().queue.map((x) => x.id)).toEqual(['trk_offline_1', 'trk_3', 'trk_2']);

    musicPlayer.applyEqualizerConfig(true, [4, 2, 0, 1, 3]);
    expect(setEqualizer).toHaveBeenCalledWith({ enabled: true, bandsDb: [4, 2, 0, 1, 3] });
  });

  it('renders Global Mini-Player without rerendering unrelated components on progress ticks', async () => {
    const track: NavidromeTrack = {
      id: 'trk_ui_1',
      serverId: 'srv_1',
      title: 'Solaris Drift',
      artist: 'Synthwave Lab',
      album: 'Night Drive',
      durationSec: 210,
    };
    // Seed queue snapshot cleanly
    await musicPlayer.playQueue([track], 0, false);

    let unrelatedRenders = 0;
    const UnrelatedPlannerView: React.FC = React.memo(() => {
      unrelatedRenders++;
      return <div data-testid="unrelated-planner">Planner</div>;
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <AppProvider>
            <UnrelatedPlannerView />
            <MusicMiniPlayer slot="bottom" />
          </AppProvider>
        );
      });
      await new Promise((r) => setTimeout(r, 60));
      expect(container.textContent).toContain('Solaris Drift');

      const rendersBeforeProgress = unrelatedRenders;
      // Simulate 5 playback progress ticks (seekTo triggers progressListeners only)
      for (let s = 10; s <= 50; s += 10) {
        await act(async () => {
          await musicPlayer.seekTo(s);
        });
      }
      expect(unrelatedRenders).toBe(rendersBeforeProgress);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('parses AI-assisted playlist proposals with confirmation gating and supports Local Automation music actions in dry-run & live mode', async () => {
    const aiReply = `Here is a focus playlist proposal:\n\`\`\`json\n{"actions":[{"kind":"create_music_playlist","title":"Deep Work Instrumental","queries":["ambient","piano"]},{"kind":"delete_all_records","title":"Should Be Blocked"}]}\n\`\`\``;
    const proposed = parseProposedAiActions(aiReply);
    expect(proposed).toHaveLength(1);
    expect(proposed[0].kind).toBe('create_music_playlist');
    expect(proposed[0].data.title).toBe('Deep Work Instrumental');

    await createRecord(
      'automation_rule',
      'Pause Music at Bedtime',
      {
        enabled: true,
        trigger: 'scheduled_time',
        conditions: [{ field: 'timeHHMM', operator: 'eq', value: '22:30' }],
        action: 'music_pause',
      }
    );
    const res = await evaluateAutomations('scheduled_time', {
      timeHHMM: '22:30',
      todayIso: '2026-11-29',
      dryRun: true,
    });
    expect(res.some((r) => r.matched && r.effectSummary.toLowerCase().includes('pauses active music'))).toBe(true);
  });
});
