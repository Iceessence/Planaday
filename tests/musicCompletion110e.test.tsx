import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MiniOverflowMenu } from '../src/components/Shell/MusicMiniPlayer';
import {
  formatStorageBytes, latencyStatistics, musicCacheChoice, musicCacheEfficiency, musicCachePatch, musicPerformanceSettings,
  PlaybackLatencyWindow,
} from '../src/core/musicPerformance';
import {
  defaultPlayerLayout, miniInlineCapacity, normalizePlayerLayout, playerLayoutRevision, splitMiniPlayerParts, type PlayerComponent,
} from '../src/core/musicPlayerLayouts';
import { describeAndroidOutput } from '../src/core/musicAudioProcessing';
import { MUSIC_PLAYLIST_PANEL_EVENT, openPlaylistPanel } from '../src/core/musicPlaylistPanel';
import { musicPlayer } from '../src/core/musicPlayer';
import { offlineMusicManager } from '../src/core/offlineMusic';
import type { NavidromeTrack } from '../src/core/navidrome';

describe('Prompt 1.10E audio cache settings', () => {
  it('offers the listed sizes, custom and unlimited without touching other performance settings', () => {
    expect(musicCacheChoice(undefined)).toBe('512');
    expect(musicCacheChoice({ cacheMb: 0 })).toBe('off');
    expect(musicCacheChoice({ cacheMb: 2048 })).toBe('2048');
    expect(musicCacheChoice({ cacheMb: 777 })).toBe('custom');
    expect(musicCacheChoice({ cacheMb: 256, cacheUnlimited: true })).toBe('unlimited');
    expect(musicCachePatch('25600')).toEqual({ cacheUnlimited: false, cacheMb: 25600 });
    expect(musicCachePatch('unlimited')).toEqual({ cacheUnlimited: true });
    expect(musicCachePatch('custom', { cacheMb: 1024 })).toEqual({ cacheUnlimited: false, cacheMb: 1024 });
    expect(musicCachePatch('custom', { cacheMb: 0 })).toEqual({ cacheUnlimited: false, cacheMb: 768 });
    expect(musicPerformanceSettings({ cacheUnlimited: true, preloadMode: 'battery' })).toMatchObject({ cacheUnlimited: true, nextTracks: 1 });
    expect(musicPerformanceSettings({})).toMatchObject({ cacheUnlimited: false, cacheMb: 512 });
  });

  it('reports hit rate and data saved only from measured bytes', () => {
    expect(musicCacheEfficiency(0, 0)).toEqual({ hitRate: null, savedBytes: 0 });
    expect(musicCacheEfficiency(300, 100)).toEqual({ hitRate: 0.75, savedBytes: 300 });
    expect(musicCacheEfficiency(Number.NaN, -5)).toEqual({ hitRate: null, savedBytes: 0 });
    expect(formatStorageBytes(1536 * 1024 * 1024)).toBe('1.50 GiB');
    expect(formatStorageBytes(undefined)).toBe('Unavailable');
  });
});

describe('Prompt 1.10E playback latency statistics', () => {
  it('computes mean, median and 95th percentile', () => {
    expect(latencyStatistics([])).toEqual({ count: 0 });
    expect(latencyStatistics([100, 300, 200, 400])).toEqual({ count: 4, mean: 250, median: 250, p95: 400 });
    const twenty = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(latencyStatistics(twenty).p95).toBe(19);
  });

  it('times startups, transitions and seeks separately and keeps a bounded window', () => {
    const window = new PlaybackLatencyWindow(3);
    window.request('startup', 1000); expect(window.complete(1210)).toBe(210);
    window.request('transition', 2000); window.complete(2090);
    window.request('seek', 3000); window.complete(3040);
    window.request('resume', 4000); window.complete(4030);
    for (let index = 0; index < 3; index++) { window.request('startup', 5000); window.complete(5100); }
    const snapshot = window.snapshot();
    expect(snapshot).toMatchObject({ lastStartupMs: 100, lastTransitionMs: 90, lastSeekMs: 40, lastResumeMs: 30, startupSampleCount: 3, transitionSampleCount: 1 });
    expect(snapshot.medianTransitionMs).toBe(90);
    const resumeApart = new PlaybackLatencyWindow();
    resumeApart.request('startup', 0); resumeApart.complete(200);
    resumeApart.request('resume', 1000); resumeApart.complete(1010);
    expect(resumeApart.snapshot()).toMatchObject({ startupSampleCount: 1, medianStartupMs: 200, lastStartupMs: 200, lastResumeMs: 10 });
    expect(window.complete(9999)).toBeNull();
    window.request('startup', 0);
    window.cancel();
    expect(window.complete(50)).toBeNull();
  });
});

describe('Prompt 1.10E mini player layout', () => {
  it('starts with Download and the less frequent actions in the More menu', () => {
    const layout = defaultPlayerLayout('mini');
    const visible = layout.components.filter(item => item.visible).map(item => item.id);
    expect(visible).toEqual(expect.arrayContaining(['playlist', 'favorite', 'rating', 'download', 'previous', 'play', 'next', 'shuffle', 'repeat']));
    expect(layout.components.filter(item => item.overflow).map(item => item.id).sort()).toEqual(['download', 'queue', 'rating', 'repeat', 'shuffle']);
  });

  it('keeps play in the row and moves the last actions to the menu when the row is too narrow', () => {
    const components: PlayerComponent[] = ['title', 'playlist', 'previous', 'play', 'next', 'favorite', 'rating'].map(id => ({ id, visible: true, size: 100 } as PlayerComponent));
    const split = splitMiniPlayerParts(components, 3);
    expect(split.inline.map(item => item.id)).toEqual(['title', 'playlist', 'previous', 'play']);
    expect(split.overflow.map(item => item.id)).toEqual(['next', 'favorite', 'rating']);
    const playLast = splitMiniPlayerParts([...components.filter(item => item.id !== 'play'), { id: 'play', visible: true, size: 100 }], 3);
    expect(playLast.inline.some(item => item.id === 'play')).toBe(true);
    expect(splitMiniPlayerParts(components, 99).overflow).toHaveLength(0);
    expect(miniInlineCapacity(360, 44, 5)).toBe(4);
    expect(miniInlineCapacity(200, 64, 24)).toBe(3);
  });

  it('accepts the More menu choice only for actions other than play', () => {
    const layout = normalizePlayerLayout({ components: [{ id: 'play', visible: true, overflow: true }, { id: 'title', visible: true, overflow: true },
      { id: 'shuffle', visible: true, overflow: true }, { id: 'favorite', visible: true }] }, 'mini');
    const byId = Object.fromEntries(layout.components.map(item => [item.id, item]));
    expect(byId.play.overflow).toBeUndefined();
    expect(byId.title.overflow).toBeUndefined();
    expect(byId.shuffle.overflow).toBe(true);
    expect(byId.favorite.overflow).toBeUndefined();
    expect(byId.download).toMatchObject({ visible: true, overflow: true });
  });

  it('offers Download in mini layouts saved before it existed, and keeps a later choice to hide it', () => {
    // 5.0.25 stored every element and marked Download hidden although the mini player could not show it.
    const legacy = { components: [{ id: 'play', visible: true }, { id: 'next', visible: true }, { id: 'download', visible: false }] };
    const migrated = normalizePlayerLayout(legacy, 'mini');
    expect(migrated.revision).toBe(playerLayoutRevision);
    expect(migrated.components.find(item => item.id === 'download')).toMatchObject({ visible: true, overflow: true });
    const hiddenLater = normalizePlayerLayout({ ...migrated, components: migrated.components.map(item => item.id === 'download' ? { ...item, visible: false } : item) }, 'mini');
    expect(normalizePlayerLayout(hiddenLater, 'mini').components.find(item => item.id === 'download')?.visible).toBe(false);
    const phone = normalizePlayerLayout(legacy, 'phone');
    expect(phone.components.find(item => item.id === 'download')?.visible).toBe(false);
  });
});

describe('Prompt 1.10E Android output description', () => {
  it('states resampling and bit-perfect availability only as reported', () => {
    expect(describeAndroidOutput({ track: null })).toEqual({ text: 'Android audio mixer. The device has not reported its output format yet.', measured: false });
    const resampled = describeAndroidOutput({ track: null, mixerSampleRate: 48000, outputTrack: { sampleRate: 44100, channels: 2, encoding: 'PCM 16-bit' } });
    expect(resampled.measured).toBe(true);
    expect(resampled.text).toContain('44,100 Hz');
    expect(resampled.text).toContain('Android resamples this audio');
    const matching = describeAndroidOutput({ track: null, mixerSampleRate: 48000, outputTrack: { sampleRate: 48000, encoding: 'PCM float' } });
    expect(matching.text).not.toContain('resamples');
    expect(describeAndroidOutput({ track: null, bitPerfect: 'available' }).text).toContain('does not select');
    const active = describeAndroidOutput({ track: null, bitPerfect: 'active' }).text;
    expect(active).toContain('cannot confirm');
    expect(active.toLowerCase()).not.toContain('verified');
  });
});

describe('Prompt 1.10E mini player More menu (a readable action sheet since Prompt 2.1)', () => {
  it('opens a sheet with full labels, moves focus into it, supports arrow keys, and returns focus when it closes', async () => {
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.removeAttribute('open'); };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const download = vi.fn();
    const actions = [
      { id: 'download', label: 'Download song', icon: null, action: download },
      { id: 'shuffle', label: 'Shuffle', icon: null, action: vi.fn(), pressed: false },
      { id: 'queue', label: 'Open playback queue', icon: null, action: vi.fn() },
    ];
    await act(async () => { root.render(<MiniOverflowMenu actions={actions} subtitle="Song · Artist" />); });
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
    expect(toggle.getAttribute('aria-haspopup')).toBe('dialog');
    await act(async () => { toggle.click(); });
    // The sheet is portalled to the document so no parent width or overflow can clip it.
    const menu = document.body.querySelector<HTMLElement>('.dp-action-sheet[role="menu"]')!;
    expect(container.contains(menu)).toBe(false);
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(items.map(item => item.textContent)).toEqual(['Download song', 'Shuffle', 'Open playback queue']);
    expect(items.map(item => item.getAttribute('role'))).toEqual(['menuitem', 'menuitemcheckbox', 'menuitem']);
    expect(document.activeElement).toBe(items[0]);
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(document.activeElement).toBe(items[1]);
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(document.activeElement).toBe(items[2]);
    await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
    expect(document.activeElement).toBe(items[0]);
    const dialog = menu.closest('dialog')!;
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(document.body.querySelector('.dp-action-sheet')).toBeNull();
    expect(document.activeElement).toBe(toggle);
    await act(async () => { toggle.click(); });
    await act(async () => { document.body.querySelector<HTMLButtonElement>('.dp-action-sheet button')!.click(); });
    expect(download).toHaveBeenCalledOnce();
    expect(document.body.querySelector('.dp-action-sheet')).toBeNull();
    await act(async () => { root.unmount(); });
    container.remove();
  });
});

describe('Prompt 1.10E playlist panel and play acknowledgement', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    musicPlayer.__resetForTests();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('opens the shared playlist panel with the selected song', () => {
    const track = { id: 'song', serverId: 'server', title: 'Song', artist: 'Artist', album: 'Album', durationSec: 60 } as NavidromeTrack;
    const listener = vi.fn();
    window.addEventListener(MUSIC_PLAYLIST_PANEL_EVENT, listener);
    openPlaylistPanel(track);
    window.removeEventListener(MUSIC_PLAYLIST_PANEL_EVENT, listener);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toBe(track);
  });

  it('shows Buffering at once and Playing only after Android reports audio', async () => {
    vi.spyOn(offlineMusicManager, 'resolveOfflinePlayableUrl').mockResolvedValue('file:///music/song.flac');
    let finishPlay!: (value: { ok: boolean; playing: boolean; playWhenReady: boolean }) => void;
    const play = vi.fn(() => new Promise<{ ok: boolean; playing: boolean; playWhenReady: boolean }>(resolve => { finishPlay = resolve; }));
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: { PlanadayMedia: {
        setQueue: vi.fn().mockResolvedValue({ ok: true }), appendQueueItems: vi.fn().mockResolvedValue({ ok: true }),
        getState: vi.fn().mockResolvedValue({ playing: false, playWhenReady: false }), play, pause: vi.fn().mockResolvedValue({ ok: true }),
        setVolume: vi.fn().mockResolvedValue({ ok: true }), configurePerformance: vi.fn().mockResolvedValue({ ok: true }),
      } },
    };
    const track = { id: 'song', serverId: 'server', title: 'Song', artist: 'Artist', album: 'Album', durationSec: 60 } as NavidromeTrack;
    await musicPlayer.playQueue([track], 0, false);
    expect(musicPlayer.getSnapshot().playing).toBe(false);
    const pending = musicPlayer.play();
    expect(musicPlayer.getSnapshot()).toMatchObject({ playing: false, buffering: true });
    await vi.waitFor(() => expect(play).toHaveBeenCalledWith(expect.objectContaining({ sentAtMs: expect.any(Number) })));
    finishPlay({ ok: true, playing: true, playWhenReady: true });
    await pending;
    expect(musicPlayer.getSnapshot()).toMatchObject({ playing: true, buffering: false });
  });
});
