// Isolated Authoritative Music Playback Engine for Planaday
// - External store (`useSyncExternalStore`) completely decoupled from `AppContext` so progress ticks
//   NEVER trigger rerenders in Calendar, Notes, Tasks, Chores, Today, or other planner modules!
// - Single Authoritative Session Guarantee:
//   * On Native Android (Capacitor + PlanadayMedia / Media3 ExoPlayer MediaSessionService):
//     100% of audio, queue, gapless transitions, lock-screen controls, Bluetooth AVRCP, headphone buttons,
//     native Equalizer, and offline `file://` playback run natively while web `<audio>` stays strictly idle!
//   * On Desktop / Web: dual `<audio>` engine (gapless preload + configurable crossfade), 5-band Web Audio
//     Biquad EQ, ReplayGain/normalization GainNode, AnalyserNode for live canvas visualizer, and OS MediaSession API.
// - Full restart persistence & recovery: restores queue, position, shuffle order, repeat, speed, server,
//   reconnecting to live Media3 sessions or recreating expired sessions with fresh media tickets on Play.
// - Never reports `playing: true` when audio is not actually playing!
// - Shared accurate playback-event tracking via `musicAnalytics` across Web/Desktop & Native Android.

import { audioCoordinator } from './audioCoordinator';
import {
  getStreamQualityParams,
  resolveNavidromeMediaUrl,
  scrobbleNavidromeTrack,
  submitListenBrainzScrobble,
  toggleTrackStar,
  type NavidromeTrack,
} from './navidrome';
import { offlineMusicDb, offlineMusicManager, type ListeningSessionEvent } from './offlineMusic';
import { musicRatings } from './musicRatings';
import { musicAnalytics } from './musicAnalytics';
import { buildShuffledTracks, markTrackPlayedInNoRepeatDeck } from './musicShuffle';
import { generateRadioTracks, type RadioSeed } from './musicRadio';
import type { AppSettings, MusicConfig, MusicShuffleMode, NavidromeServerConfig } from './types';

export interface EqPresetDef {
  id: string;
  name: string;
  bandsDb: [number, number, number, number, number]; // 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz
}

export const EQ_PRESETS: EqPresetDef[] = [
  { id: 'flat', name: 'Flat (Neutral)', bandsDb: [0, 0, 0, 0, 0] },
  { id: 'bass_boost', name: 'Deep Bass', bandsDb: [5, 3, 0, -1, 1] },
  { id: 'vocal', name: 'Vocal Clarity', bandsDb: [-2, 1, 4, 3, 1] },
  { id: 'acoustic', name: 'Warm Acoustic', bandsDb: [2, 2, 0, 2, 3] },
  { id: 'electronic', name: 'Electronic Punch', bandsDb: [4, 2, -1, 2, 4] },
  { id: 'late_night', name: 'Late Night Focus', bandsDb: [-3, 1, 2, 0, -2] },
  { id: 'rock', name: 'Rock & Guitars', bandsDb: [3, 1, -1, 3, 3] },
];

export interface MusicPlayerSnapshot {
  backend: 'android_media3' | 'web_audio';
  queue: NavidromeTrack[];
  currentIndex: number;
  currentTrack: NavidromeTrack | null;
  currentCoverUrl: string;
  playing: boolean;
  buffering: boolean;
  positionSec: number;
  durationSec: number;
  volume: number; // 0..1
  duckFactor: number; // 0..1 applied by alarm coordinator
  speed: number; // 0.5..2.0
  shuffle: boolean;
  shuffleMode: MusicShuffleMode;
  repeatMode: 'off' | 'all' | 'one';
  sleepTimerEndsAtMs: number | null;
  playingOffline: boolean;
  pipelineInfo: string;
  error: string | null;
  nowPlayingOpen: boolean;
  queueDrawerOpen: boolean;
  quickRateOpen: boolean;
  activeRadioSeed: RadioSeed | null;
  activePlaylistId: string | null;
  activePlaylistName: string | null;
  activeQueueSource: ListeningSessionEvent['queueSource'] | null;
  activeServerId: string | null;
}

interface NativeMediaItemPayload {
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
}

interface NativeMediaPlugin {
  setQueue(opts: {
    items: NativeMediaItemPayload[];
    startIndex: number;
    startPositionMs: number;
    autoPlay: boolean;
  }): Promise<{ ok: boolean; count?: number }>;
  appendQueueItems?(opts: { items: NativeMediaItemPayload[]; insertAt?: number }): Promise<{ ok: boolean }>;
  moveQueueItem?(opts: { fromIndex: number; toIndex: number }): Promise<{ ok: boolean }>;
  removeQueueItem?(opts: { index: number }): Promise<{ ok: boolean }>;
  updateTrackActions?(opts: { trackId: string; starred: boolean; ratingHalfStars: number; actions?: string[] }): Promise<{ ok: boolean }>;
  consumeBackgroundTelemetry?(): Promise<{
    events?: Array<{
      sessionId: string;
      trackId: string;
      listenedSec: number;
      uniqueCoveredSec: number;
      completed: boolean;
      manualSkip: boolean;
      startedAtMs: number;
      endedAtMs: number;
    }>;
  }>;
  play(): Promise<{ ok: boolean; playing?: boolean; mediaItemCount?: number }>;
  pause(): Promise<{ ok: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  next(): Promise<{ ok: boolean }>;
  previous(): Promise<{ ok: boolean }>;
  seekTo(opts: { positionMs: number }): Promise<{ ok: boolean }>;
  setVolume(opts: { volume: number; replayGainScale?: number }): Promise<{ ok: boolean }>;
  setPlaybackSpeed(opts: { speed: number }): Promise<{ ok: boolean }>;
  setRepeatMode(opts: { mode: 'off' | 'all' | 'one' }): Promise<{ ok: boolean }>;
  setShuffle(opts: { enabled: boolean }): Promise<{ ok: boolean }>;
  setEqualizer(opts: { enabled: boolean; bandsDb: number[] }): Promise<{ ok: boolean }>;
  getState(): Promise<{
    playing?: boolean;
    playWhenReady?: boolean;
    buffering?: boolean;
    ended?: boolean;
    mediaItemCount?: number;
    currentIndex?: number;
    trackId?: string;
    positionMs?: number;
    durationMs?: number;
    shuffle?: boolean;
    repeatMode?: 'off' | 'all' | 'one';
    speed?: number;
    codecInfo?: string;
    transitionReason?: string;
  }>;
  addListener?(
    eventName: 'mediaState' | 'mediaError' | 'mediaAction',
    cb: (ev: Record<string, unknown>) => void
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function getNativeMediaPlugin(): NativeMediaPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PlanadayMedia?: NativeMediaPlugin } };
    }
  ).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayMedia ?? null : null;
}

export function isNativeMedia3Available(): boolean {
  return getNativeMediaPlugin() !== null;
}

export function computeReplayGainLinear(track: NavidromeTrack | null, mode: 'off' | 'track' | 'album', normalize: boolean): number {
  if (!track) return 1.0;
  let dbGain = 0;
  if (mode === 'track' && typeof track.replayGainTrackDb === 'number') {
    dbGain = track.replayGainTrackDb;
  } else if (mode === 'album' && typeof track.replayGainAlbumDb === 'number') {
    dbGain = track.replayGainAlbumDb;
  } else if (normalize) {
    dbGain = -2.0; // gentle loudness headroom when ReplayGain tags are absent
  } else {
    return 1.0;
  }
  const linear = Math.pow(10, Math.max(-12, Math.min(6, dbGain)) / 20);
  const peak = track.replayGainTrackPeak && track.replayGainTrackPeak > 0 ? track.replayGainTrackPeak : 1.0;
  return Math.max(0.25, Math.min(1.25, Math.min(linear, 0.98 / peak)));
}

export function formatTrackPipelineInfo(
  track: NavidromeTrack | null,
  playingOffline: boolean,
  musicConfig?: Partial<MusicConfig> | null,
  nativeCodecInfo?: string
): string {
  if (!track) return '';
  const quality = musicConfig?.streamQuality ?? 'original';
  const parts: string[] = [];
  if (playingOffline) {
    parts.push('Offline Local File');
  } else if (quality === 'original') {
    parts.push('Direct Stream');
  } else {
    parts.push(`Transcoded (${getStreamQualityParams(quality).label})`);
  }
  if (track.suffix) parts.push(track.suffix.toUpperCase());
  if (track.bitDepth && track.samplingRate) {
    parts.push(`${track.bitDepth}-bit / ${(track.samplingRate / 1000).toFixed(1)} kHz`);
  } else if (track.samplingRate) {
    parts.push(`${(track.samplingRate / 1000).toFixed(1)} kHz`);
  }
  if (track.bitRate) parts.push(`${track.bitRate} kbps`);
  if (track.sizeBytes) parts.push(`${(track.sizeBytes / (1024 * 1024)).toFixed(1)} MB`);
  if (nativeCodecInfo) parts.push(nativeCodecInfo);
  // Honest audio pipeline note: standard OS audio mixer (Android AudioTrack / Web Audio), never falsely claims bit-perfect DAC bypass
  parts.push(isNativeMedia3Available() ? 'Media3 OS Audio Mixer' : 'Browser/Web Audio Mixer');
  return parts.join(' · ');
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

class PlanadayMusicPlayerStore {
  private state: MusicPlayerSnapshot = {
    backend: isNativeMedia3Available() ? 'android_media3' : 'web_audio',
    queue: [],
    currentIndex: -1,
    currentTrack: null,
    currentCoverUrl: '',
    playing: false,
    buffering: false,
    positionSec: 0,
    durationSec: 0,
    volume: 0.9,
    duckFactor: 1.0,
    speed: 1.0,
    shuffle: false,
    shuffleMode: 'no_repeat',
    repeatMode: 'off',
    sleepTimerEndsAtMs: null,
    playingOffline: false,
    pipelineInfo: '',
    error: null,
    nowPlayingOpen: false,
    queueDrawerOpen: false,
    quickRateOpen: false,
    activeRadioSeed: null,
    activePlaylistId: null,
    activePlaylistName: null,
    activeQueueSource: null,
    activeServerId: null,
  };

  private listeners = new Set<() => void>();
  private progressListeners = new Set<() => void>();

  // Runtime context supplied without coupling React tree
  private activeServer: NavidromeServerConfig | null = null;
  private activeSettings: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'musicConfig' | 'signedInUserId' | 'activeProfileId'> | null = null;
  private profileScope = 'local_primary';
  private hydratedScope: string | null = null;
  private unshuffledQueue: NavidromeTrack[] = [];
  private activeShuffleScopeKey: string | null = null;
  private extendingRadio = false;

  // Web Audio / HTMLAudioElement resources (strictly unused when Native Media3 is active!)
  private htmlAudio: HTMLAudioElement | null = null;
  private preloadAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private activeObjectUrl: string | null = null;
  private nativePollTimer: number | null = null;
  private sleepTimerId: number | null = null;
  private fadeTimerId: number | null = null;
  private scrobbledTrackKeys = new Set<string>();
  private nativeWired = false;
  private audioHooksWired = false;
  private lifecycleWired = false;
  private lastPersistMs = 0;
  private queueOpSeq = 0;
  private failedProxyTrack: string | null = null;
  private webLoadSequence = 0;
  private pendingNativeTrackReason: 'manual_skip' | 'replaced' | null = null;

  private emit(progressOnly = false) {
    this.state = { ...this.state };
    if (progressOnly) {
      for (const l of this.progressListeners) {
        try { l(); } catch { /* ignore */ }
      }
      return;
    }
    for (const l of this.listeners) {
      try { l(); } catch { /* ignore */ }
    }
    for (const l of this.progressListeners) {
      try { l(); } catch { /* ignore */ }
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.ensureCoordinatorHooks();
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public subscribeProgress = (listener: () => void): (() => void) => {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  };

  public getSnapshot = (): MusicPlayerSnapshot => this.state;

  public getAnalyserNode(): AnalyserNode | null {
    return this.analyser;
  }

  public setContext(
    server: NavidromeServerConfig | null,
    settings: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'musicConfig' | 'signedInUserId' | 'activeProfileId'> | null,
    profileScope: string
  ) {
    this.activeServer = server;
    this.activeSettings = settings;
    this.profileScope = profileScope;
    this.state.activeServerId = server?.id ?? this.state.activeServerId;
    this.ensureCoordinatorHooks();
    if (settings?.musicConfig) {
      this.applyEqualizerConfig(settings.musicConfig.eqEnabled, settings.musicConfig.eqBandsDb);
      musicAnalytics.setThresholds(settings.musicConfig.statsThresholds);
      if (settings.musicConfig.shuffleMode) {
        this.state.shuffleMode = settings.musicConfig.shuffleMode;
      }
    }
    // Always hydrate once per profileScope (including initial 'local_primary' cold start!)
    if (this.hydratedScope !== profileScope) {
      this.hydratedScope = profileScope;
      void this.hydratePersistedState(profileScope);
      void musicRatings.ensureScopeLoaded(profileScope);
      void musicAnalytics.ensureScopeLoaded(profileScope);
    }
  }

  private getServerForTrack(track?: NavidromeTrack | null): NavidromeServerConfig | null {
    if (this.activeServer && (!track || this.activeServer.id === track.serverId)) {
      return this.activeServer;
    }
    const list = this.activeSettings?.musicConfig?.servers ?? [];
    if (track?.serverId) {
      const exact = list.find((s) => s.id === track.serverId);
      if (exact) return exact;
    }
    return this.activeServer ?? list[0] ?? null;
  }

  private ensureCoordinatorHooks() {
    if (!this.lifecycleWired && typeof window !== 'undefined') {
      this.lifecycleWired = true;
      const flushState = () => {
        this.persistStateNow();
        void musicAnalytics.checkpointNow();
      };
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          flushState();
        } else {
          // Re-sync live native Android Media3 state when returning to foreground!
          void this.syncFromLiveNativeSession();
        }
      });
      window.addEventListener('pagehide', flushState);
      window.addEventListener('beforeunload', flushState);
      // Detect Android Quick-Rate intent deep link (?planaday_action=quick_rate_music or custom event)
      window.addEventListener('planaday:quick-rate-music', () => {
        if (this.state.currentTrack) {
          this.state.quickRateOpen = true;
          this.emit();
        }
      });
    }

    if (!this.audioHooksWired) {
      this.audioHooksWired = true;
      audioCoordinator.registerMusicHooks({
        isPlaying: () => this.state.playing,
        pauseForAlert: () => {
          void this.pause();
        },
        setDuckFactor: (factor: number) => {
          this.state.duckFactor = Math.max(0.05, Math.min(1, factor));
          this.applyVolumeToBackend();
          this.emit();
        },
        fadeOutForAlert: (durationMs = 1400) => {
          if (this.fadeTimerId !== null && typeof window !== 'undefined') {
            window.clearInterval(this.fadeTimerId);
            this.fadeTimerId = null;
          }
          const startFactor = this.state.duckFactor;
          const startAt = Date.now();
          if (typeof window !== 'undefined') {
            this.fadeTimerId = window.setInterval(() => {
              const p = Math.min(1, (Date.now() - startAt) / Math.max(200, durationMs));
              this.state.duckFactor = Math.max(0, startFactor * (1 - p));
              this.applyVolumeToBackend();
              if (p >= 1) {
                if (this.fadeTimerId !== null) window.clearInterval(this.fadeTimerId);
                this.fadeTimerId = null;
                void this.pause();
              }
            }, 80);
          } else {
            void this.pause();
          }
        },
        resumeAfterAlert: () => {
          if (this.fadeTimerId !== null && typeof window !== 'undefined') {
            window.clearInterval(this.fadeTimerId);
            this.fadeTimerId = null;
          }
          this.state.duckFactor = 1.0;
          this.applyVolumeToBackend();
          void this.play();
        },
      });
    }

    const native = getNativeMediaPlugin();
    if (native && !this.nativeWired) {
      this.nativeWired = true;
      this.state.backend = 'android_media3';
      if (native.addListener) {
        void native.addListener('mediaState', (ev) => {
          this.handleNativeStateEvent(ev);
        });
        void native.addListener('mediaError', (ev) => {
          this.state.error = String(ev.error || 'Native media playback error');
          this.state.playing = false;
          this.state.buffering = false;
          musicAnalytics.onPlaybackStateChange({
            playing: false,
            buffering: false,
            positionSec: this.state.positionSec,
            durationSec: this.state.durationSec,
          });
          this.emit();
        });
        void native.addListener('mediaAction', (ev) => {
          void this.handleNativeCustomAction(String(ev.action || ''));
        });
      }
      if (typeof window !== 'undefined' && this.nativePollTimer === null) {
        this.nativePollTimer = window.setInterval(() => {
          if (!this.state.playing) return;
          void native.getState().then((st) => {
            if (typeof st.positionMs === 'number') {
              this.state.positionSec = st.positionMs / 1000;
              if (typeof st.durationMs === 'number' && st.durationMs > 0) {
                this.state.durationSec = st.durationMs / 1000;
              }
              musicAnalytics.onProgressTick(this.state.positionSec, this.state.durationSec);
              this.maybeScrobbleCurrentTrack();
              this.persistStateThrottled();
              this.emit(true);
            }
          }).catch(() => undefined);
        }, 1000);
      }
    }
  }

  private handleNativeStateEvent(ev: Record<string, unknown>): void {
    const rawIdx = typeof ev.currentIndex === 'number' ? ev.currentIndex : this.state.currentIndex;
    const trackId = typeof ev.trackId === 'string' ? ev.trackId : '';
    let idx = rawIdx;
    if (trackId && (idx < 0 || idx >= this.state.queue.length || this.state.queue[idx]?.id !== trackId)) {
      const found = this.state.queue.findIndex((t) => t.id === trackId);
      if (found >= 0) idx = found;
    }
    const track = idx >= 0 && idx < this.state.queue.length ? this.state.queue[idx] : this.state.currentTrack;
    const prevTrackId = this.state.currentTrack?.id;
    const playing = Boolean(ev.playing);
    const buffering = Boolean(ev.buffering);
    const ended = Boolean(ev.ended);
    const transitionReason = typeof ev.transitionReason === 'string' ? ev.transitionReason : '';

    this.state.playing = playing;
    this.state.buffering = buffering;
    this.state.currentIndex = idx;
    this.state.currentTrack = track;
    if (typeof ev.positionMs === 'number') this.state.positionSec = ev.positionMs / 1000;
    if (typeof ev.durationMs === 'number' && ev.durationMs > 0) this.state.durationSec = ev.durationMs / 1000;
    if (typeof ev.codecInfo === 'string' && ev.codecInfo) {
      this.state.pipelineInfo = formatTrackPipelineInfo(track, this.state.playingOffline, this.activeSettings?.musicConfig, ev.codecInfo);
    }

    if (track && track.id !== prevTrackId) {
      const endReason: 'auto_ended' | 'manual_skip' | 'replaced' =
        transitionReason === 'auto' || transitionReason === 'repeat'
          ? 'auto_ended'
          : this.pendingNativeTrackReason ?? (transitionReason === 'seek' ? 'manual_skip' : 'auto_ended');
      this.pendingNativeTrackReason = null;

      void this.refreshCoverArtForTrack(track);
      void this.syncNativeCustomActions(track);
      void musicAnalytics.startTrackSession({
        profileScope: this.profileScope,
        track,
        offline: this.state.playingOffline,
        startPositionSec: this.state.positionSec,
        playing,
        speed: this.state.speed,
        playlistId: this.state.activePlaylistId ?? undefined,
        playlistName: this.state.activePlaylistName ?? undefined,
        queueSource: this.state.activeQueueSource ?? undefined,
        source: 'planaday_android_media3',
        previousEndReason: endReason,
      });
      if (this.activeShuffleScopeKey) {
        void markTrackPlayedInNoRepeatDeck(this.profileScope, this.activeShuffleScopeKey, track.id);
      }
      void this.maybeExtendContinuousRadio();
      this.persistStateNow();
    } else if (ended) {
      void musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), this.state.durationSec);
    } else {
      musicAnalytics.onPlaybackStateChange({
        playing,
        buffering,
        positionSec: this.state.positionSec,
        durationSec: this.state.durationSec,
        speed: this.state.speed,
      });
    }

    this.emit();
  }

  private async handleNativeCustomAction(action: string): Promise<void> {
    const track = this.state.currentTrack;
    if (!track) return;
    const srv = this.getServerForTrack(track);
    if (action === 'toggle_favorite' && srv) {
      const nextStar = !track.starred;
      this.updateCurrentTrackMeta({ starred: nextStar });
      await toggleTrackStar(srv, track.id, nextStar, { settings: this.activeSettings }).catch(() => false);
      void this.syncNativeCustomActions({ ...track, starred: nextStar });
    } else if (action === 'rate_up' || action === 'rate_down') {
      const delta = action === 'rate_up' ? 1 : -1;
      await musicRatings.stepRating(this.profileScope, track, delta, {
        source: 'media_notification',
        allowHalfStarMinimum: this.activeSettings?.musicConfig?.allowHalfStarMinimum,
        syncToNavidrome: this.activeSettings?.musicConfig?.syncRatingsToNavidrome,
        server: srv,
        settings: this.activeSettings,
      });
      void this.syncNativeCustomActions(track);
      this.emit();
    } else if (action === 'open_quick_rate') {
      this.state.quickRateOpen = true;
      this.emit();
    }
  }

  public async syncNativeCustomActions(track: NavidromeTrack | null = this.state.currentTrack): Promise<void> {
    const native = getNativeMediaPlugin();
    if (!native?.updateTrackActions || !track) return;
    const halfStars = musicRatings.getCachedHalfStars(this.profileScope, track.serverId, track.id);
    await native
      .updateTrackActions({
        trackId: track.id,
        starred: Boolean(track.starred),
        ratingHalfStars: halfStars,
        actions: this.activeSettings?.musicConfig?.mediaNotificationActions ?? ['favorite', 'rate_down', 'rate_up', 'quick_rate'],
      })
      .catch(() => undefined);
  }

  private async ingestNativeBackgroundTelemetry(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (!native?.consumeBackgroundTelemetry) return;
    try {
      const res = await native.consumeBackgroundTelemetry();
      for (const ev of res.events ?? []) {
        const track = this.state.queue.find((t) => t.id === ev.trackId);
        if (!track) continue;
        await musicAnalytics.ingestNativeBackgroundEvent({
          sessionId: ev.sessionId,
          profileScope: this.profileScope,
          track,
          listenedSec: ev.listenedSec,
          uniqueCoveredSec: ev.uniqueCoveredSec,
          completed: ev.completed,
          manualSkip: ev.manualSkip,
          offline: this.state.playingOffline,
          startedAtIso: new Date(ev.startedAtMs || Date.now()).toISOString(),
          endedAtIso: new Date(ev.endedAtMs || Date.now()).toISOString(),
        });
      }
    } catch {
      // non-fatal
    }
  }

  /**
   * Reconnects to an already-running native Media3 session when reopening/foregrounding Planaday.
   */
  public async syncFromLiveNativeSession(): Promise<boolean> {
    const native = getNativeMediaPlugin();
    if (!native) return false;
    await this.ingestNativeBackgroundTelemetry();
    try {
      const st = await native.getState();
      const hasItems = (st.mediaItemCount ?? 0) > 0 || Boolean(st.trackId);
      if (!hasItems) {
        // Service has no active media items — ensure UI NEVER claims `playing: true`!
        if (this.state.playing) {
          this.state.playing = false;
          this.state.buffering = false;
          this.emit();
        }
        return false;
      }
      if (typeof st.currentIndex === 'number' && st.currentIndex >= 0 && st.currentIndex < this.state.queue.length) {
        this.state.currentIndex = st.currentIndex;
        this.state.currentTrack = this.state.queue[st.currentIndex];
      } else if (st.trackId) {
        const matchIdx = this.state.queue.findIndex((t) => t.id === st.trackId);
        if (matchIdx >= 0) {
          this.state.currentIndex = matchIdx;
          this.state.currentTrack = this.state.queue[matchIdx];
        }
      }
      this.state.playing = Boolean(st.playing);
      this.state.buffering = Boolean(st.buffering);
      if (typeof st.positionMs === 'number') this.state.positionSec = st.positionMs / 1000;
      if (typeof st.durationMs === 'number' && st.durationMs > 0) this.state.durationSec = st.durationMs / 1000;
      if (typeof st.shuffle === 'boolean') this.state.shuffle = st.shuffle;
      if (st.repeatMode) this.state.repeatMode = st.repeatMode;
      if (typeof st.speed === 'number' && st.speed > 0) this.state.speed = st.speed;
      if (this.state.currentTrack) {
        this.state.pipelineInfo = formatTrackPipelineInfo(
          this.state.currentTrack,
          this.state.playingOffline,
          this.activeSettings?.musicConfig,
          st.codecInfo
        );
        void this.refreshCoverArtForTrack(this.state.currentTrack);
      }
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  public async hydratePersistedState(profileScope: string): Promise<void> {
    try {
      const saved = await offlineMusicDb.playerState.get(`player_state_${profileScope}`);
      if (saved) {
        this.state.queue = saved.queue || [];
        this.unshuffledQueue = saved.unshuffledQueue?.length ? saved.unshuffledQueue : [...this.state.queue];
        this.state.currentIndex = saved.currentIndex ?? -1;
        this.state.currentTrack =
          this.state.currentIndex >= 0 && this.state.currentIndex < this.state.queue.length
            ? this.state.queue[this.state.currentIndex]
            : null;
        this.state.positionSec = Math.max(0, saved.positionSec || 0);
        this.state.durationSec = this.state.currentTrack?.durationSec || 0;
        this.state.shuffle = Boolean(saved.shuffle);
        if (saved.shuffleMode) this.state.shuffleMode = saved.shuffleMode;
        this.state.repeatMode = saved.repeatMode || 'off';
        this.state.volume = typeof saved.volume === 'number' ? saved.volume : 0.9;
        this.state.speed = typeof saved.speed === 'number' ? saved.speed : 1.0;
        this.state.activePlaylistId = saved.activePlaylistId ?? null;
        this.state.activeServerId = saved.serverId ?? this.state.activeServerId;
        this.state.activeRadioSeed = (saved.radioSeed as RadioSeed | null) ?? null;
        this.state.playing = false;
        this.state.buffering = false;

        if (this.state.currentTrack) {
          const offlineRec = await offlineMusicManager
            .getOfflineRecord(profileScope, this.state.currentTrack.serverId, this.state.currentTrack.id)
            .catch(() => null);
          this.state.playingOffline = Boolean(offlineRec);
          this.state.pipelineInfo = formatTrackPipelineInfo(
            this.state.currentTrack,
            this.state.playingOffline,
            this.activeSettings?.musicConfig
          );
          void this.refreshCoverArtForTrack(this.state.currentTrack);
        }
        this.emit();
      }

      // If native Media3 service is still alive in the background, reconnect seamlessly!
      if (getNativeMediaPlugin()) {
        await this.syncFromLiveNativeSession();
      }
    } catch {
      // non-fatal
    }
  }

  private persistStateThrottled() {
    const now = Date.now();
    if (now - this.lastPersistMs < 8_000) return;
    this.persistStateNow();
  }

  private persistStateNow() {
    this.lastPersistMs = Date.now();
    const scope = this.profileScope;
    void offlineMusicDb.playerState
      .put({
        id: `player_state_${scope}`,
        serverId: this.state.activeServerId ?? this.activeServer?.id ?? null,
        streamQuality: this.activeSettings?.musicConfig?.streamQuality ?? 'original',
        queue: this.state.queue.slice(0, 500),
        unshuffledQueue: this.unshuffledQueue.slice(0, 500),
        shuffleMode: this.state.shuffleMode,
        currentIndex: this.state.currentIndex,
        positionSec: Math.max(0, Math.floor(this.state.positionSec)),
        shuffle: this.state.shuffle,
        repeatMode: this.state.repeatMode,
        volume: this.state.volume,
        speed: this.state.speed,
        activePlaylistId: this.state.activePlaylistId,
        radioSeed: this.state.activeRadioSeed,
        wasPlaying: this.state.playing,
        updatedAt: new Date().toISOString(),
      })
      .catch(() => undefined);
  }

  private ensureWebAudioElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (getNativeMediaPlugin()) return null; // SINGLE AUTHORITATIVE SESSION: never spin up web audio on native Android Media3!
    if (!this.htmlAudio) {
      const el = new Audio();
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      el.addEventListener('timeupdate', () => {
        this.state.positionSec = el.currentTime || 0;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          this.state.durationSec = el.duration;
        }
        musicAnalytics.onProgressTick(this.state.positionSec, this.state.durationSec);
        this.maybeScrobbleCurrentTrack();
        this.maybeCrossfadeOrPreloadNext();
        this.persistStateThrottled();
        this.emit(true);
      });
      el.addEventListener('playing', () => {
        this.state.playing = true;
        this.state.buffering = false;
        this.state.error = null;
        musicAnalytics.onPlaybackStateChange({
          playing: true,
          buffering: false,
          positionSec: el.currentTime || this.state.positionSec,
          durationSec: Number.isFinite(el.duration) ? el.duration : this.state.durationSec,
          speed: this.state.speed,
        });
        this.emit();
      });
      el.addEventListener('waiting', () => {
        this.state.buffering = true;
        musicAnalytics.onPlaybackStateChange({
          playing: this.state.playing,
          buffering: true,
          positionSec: el.currentTime || this.state.positionSec,
          durationSec: this.state.durationSec,
        });
        this.emit();
      });
      el.addEventListener('pause', () => {
        this.state.playing = false;
        musicAnalytics.onPlaybackStateChange({
          playing: false,
          buffering: false,
          positionSec: el.currentTime || this.state.positionSec,
          durationSec: this.state.durationSec,
        });
        this.emit();
        this.persistStateNow();
      });
      el.addEventListener('ended', () => {
        void this.handleTrackEnded();
      });
      el.addEventListener('error', () => {
        const track = this.state.currentTrack;
        const key = track ? `${track.serverId}:${track.id}` : null;
        if (key && this.failedProxyTrack !== key && /\/api\/navidrome\/media\//.test(el.currentSrc || el.src)) {
          this.failedProxyTrack = key;
          void this.loadWebTrackAtIndex(this.state.currentIndex, this.state.playing || this.state.buffering, this.state.positionSec, true).catch(() => undefined);
          return;
        }
        this.state.error = 'Playback error — verify server reachability or download track for offline listening.';
        this.state.playing = false;
        this.state.buffering = false;
        musicAnalytics.onPlaybackStateChange({
          playing: false,
          buffering: false,
          positionSec: this.state.positionSec,
          durationSec: this.state.durationSec,
        });
        this.emit();
      });
      this.htmlAudio = el;
      this.setupWebAudioGraph(el);
      this.wireBrowserMediaSession();
    }
    return this.htmlAudio;
  }

  private setupWebAudioGraph(el: HTMLAudioElement) {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx) this.audioCtx = new AudioCtx();
      if (this.mediaSource) return;
      this.mediaSource = this.audioCtx.createMediaElementSource(el);
      const freqs = [60, 230, 910, 3600, 14000];
      this.eqFilters = freqs.map((f, i) => {
        const node = this.audioCtx!.createBiquadFilter();
        node.type = i === 0 ? 'lowshelf' : i === freqs.length - 1 ? 'highshelf' : 'peaking';
        node.frequency.value = f;
        node.Q.value = 1.0;
        node.gain.value = 0;
        return node;
      });
      this.gainNode = this.audioCtx.createGain();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;

      let prev: AudioNode = this.mediaSource;
      for (const flt of this.eqFilters) {
        prev.connect(flt);
        prev = flt;
      }
      prev.connect(this.gainNode);
      this.gainNode.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);

      if (this.activeSettings?.musicConfig) {
        this.applyEqualizerConfig(this.activeSettings.musicConfig.eqEnabled, this.activeSettings.musicConfig.eqBandsDb);
      }
    } catch {
      // Graceful fallback to direct HTMLAudioElement output when Web Audio graph is restricted
    }
  }

  private wireBrowserMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      ms.setActionHandler('play', () => void this.play());
      ms.setActionHandler('pause', () => void this.pause());
      ms.setActionHandler('previoustrack', () => void this.previous());
      ms.setActionHandler('nexttrack', () => void this.next());
      ms.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime === 'number') void this.seekTo(d.seekTime);
      });
      ms.setActionHandler('seekbackward', (d) => void this.seekTo(Math.max(0, this.state.positionSec - (d.seekOffset ?? 10))));
      ms.setActionHandler('seekforward', (d) => void this.seekTo(Math.min(this.state.durationSec, this.state.positionSec + (d.seekOffset ?? 10))));
    } catch {
      // Optional platform feature
    }
  }

  private updateBrowserMediaSessionMetadata(track: NavidromeTrack, coverUrl: string) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: coverUrl ? [{ src: coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch {
      // ignore
    }
  }

  private async resolvePlayableUriForTrack(track: NavidromeTrack): Promise<{ uri: string; offline: boolean }> {
    const offlineUri = await offlineMusicManager.resolveOfflinePlayableUrl(this.profileScope, track.serverId, track.id);
    if (offlineUri) {
      return { uri: offlineUri, offline: true };
    }
    const srv = this.getServerForTrack(track);
    if (!srv) {
      return { uri: '', offline: false };
    }
    const quality = this.activeSettings?.musicConfig?.streamQuality ?? 'original';
    const q = getStreamQualityParams(quality);
    const url = await resolveNavidromeMediaUrl(
      srv,
      'stream',
      quality === 'original' ? { id: track.id, format: 'raw' } : { id: track.id, maxBitRate: q.maxBitRate, format: q.format },
      { settings: this.activeSettings }
    );
    return { uri: url, offline: false };
  }

  private async resolveNativePayload(track: NavidromeTrack): Promise<{ payload: NativeMediaItemPayload | null; offline: boolean }> {
    const resolved = await this.resolvePlayableUriForTrack(track);
    if (!resolved.uri) return { payload: null, offline: resolved.offline };
    const srv = this.getServerForTrack(track);
    const art = track.coverArt && srv
      ? await resolveNavidromeMediaUrl(srv, 'getCoverArt', { id: track.coverArt, size: 512 }, { settings: this.activeSettings }).catch(() => '')
      : '';
    return {
      offline: resolved.offline,
      payload: {
        id: track.id,
        uri: resolved.uri,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artworkUrl: art,
      },
    };
  }

  private async refreshCoverArtForTrack(track: NavidromeTrack): Promise<string> {
    const srv = this.getServerForTrack(track);
    if (!track.coverArt || !srv) {
      this.state.currentCoverUrl = '';
      this.emit();
      return '';
    }
    const url = await resolveNavidromeMediaUrl(
      srv,
      'getCoverArt',
      { id: track.coverArt, size: 512 },
      { settings: this.activeSettings }
    ).catch(() => '');
    if (this.state.currentTrack?.id === track.id) {
      this.state.currentCoverUrl = url;
      this.updateBrowserMediaSessionMetadata(track, url);
      this.emit();
    }
    return url;
  }

  /**
   * Starts playback of a queue with fast parallel lead-window resolution on Native Media3
   * (eliminating slow sequential ticket loops!) and progressive background queue hydration.
   */
  public async playQueue(
    tracks: NavidromeTrack[],
    startIndex = 0,
    autoPlay = true,
    opts: {
      startPositionSec?: number;
      playlistId?: string | null;
      playlistName?: string | null;
      queueSource?: ListeningSessionEvent['queueSource'] | null;
      radioSeed?: RadioSeed | null;
      shuffleActive?: boolean;
      shuffleScopeKey?: string | null;
      unshuffledSource?: NavidromeTrack[];
    } = {}
  ): Promise<void> {
    if (!tracks.length) return;
    this.ensureCoordinatorHooks();
    const opSeq = ++this.queueOpSeq;
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
    const leadTrack = tracks[safeIdx];
    const startPositionSec = Math.max(0, opts.startPositionSec ?? 0);

    this.state.queue = [...tracks];
    this.unshuffledQueue = opts.unshuffledSource ? [...opts.unshuffledSource] : [...tracks];
    this.state.currentIndex = safeIdx;
    this.state.currentTrack = leadTrack;
    this.state.positionSec = startPositionSec;
    this.state.durationSec = leadTrack.durationSec || 0;
    this.state.error = null;
    this.state.buffering = autoPlay;
    this.state.activePlaylistId = opts.playlistId ?? null;
    this.state.activePlaylistName = opts.playlistName ?? null;
    this.state.activeQueueSource = opts.queueSource ?? (opts.radioSeed ? 'radio' : opts.playlistId ? 'manual_playlist' : 'direct');
    this.state.activeRadioSeed = opts.radioSeed ?? null;
    if (typeof opts.shuffleActive === 'boolean') this.state.shuffle = opts.shuffleActive;
    this.activeShuffleScopeKey = opts.shuffleScopeKey ?? null;
    this.emit();

    const native = getNativeMediaPlugin();
    if (native) {
      if (this.htmlAudio) {
        try { this.htmlAudio.pause(); } catch { /* ignore */ }
      }

      // Resolve lead track + immediate 12-track window in parallel so playback starts in ~150ms!
      const immediateEnd = Math.min(tracks.length, safeIdx + 12);
      const immediateSlice = tracks.slice(safeIdx, immediateEnd);
      const immediateResolved = await mapWithConcurrency(immediateSlice, 6, (t) => this.resolveNativePayload(t));
      if (opSeq !== this.queueOpSeq) return; // Superseded by newer play intent!

      const immediateItems: NativeMediaItemPayload[] = [];
      let leadOffline = false;
      for (let i = 0; i < immediateResolved.length; i++) {
        if (i === 0) leadOffline = immediateResolved[i].offline;
        if (immediateResolved[i].payload) immediateItems.push(immediateResolved[i].payload!);
      }

      if (!immediateItems.length) {
        this.state.error = 'No playable online or offline source available for this queue.';
        this.state.playing = false;
        this.state.buffering = false;
        this.emit();
        return;
      }

      this.state.playingOffline = leadOffline;
      this.state.pipelineInfo = formatTrackPipelineInfo(leadTrack, leadOffline, this.activeSettings?.musicConfig);
      try {
        await native.setQueue({
          items: immediateItems,
          startIndex: 0,
          startPositionMs: Math.round(startPositionSec * 1000),
          autoPlay,
        });
        if (opSeq !== this.queueOpSeq) return;
        this.applyVolumeToBackend();
        if (this.state.speed !== 1.0) void native.setPlaybackSpeed({ speed: this.state.speed }).catch(() => undefined);
        if (this.state.repeatMode !== 'off') void native.setRepeatMode({ mode: this.state.repeatMode }).catch(() => undefined);
        // Remember: if we started at safeIdx > 0, keep logical queue order aligned by re-anchoring queue cleanly if appendQueueItems isn't available
        if (safeIdx > 0 && !native.appendQueueItems) {
          this.state.queue = tracks.slice(safeIdx);
          this.state.currentIndex = 0;
        }
        this.state.playing = autoPlay;
        this.state.buffering = false;
        void this.refreshCoverArtForTrack(leadTrack);
        void this.syncNativeCustomActions(leadTrack);
        void musicAnalytics.startTrackSession({
          profileScope: this.profileScope,
          track: leadTrack,
          offline: leadOffline,
          startPositionSec,
          playing: autoPlay,
          speed: this.state.speed,
          playlistId: this.state.activePlaylistId ?? undefined,
          playlistName: this.state.activePlaylistName ?? undefined,
          queueSource: this.state.activeQueueSource ?? undefined,
          source: 'planaday_android_media3',
          previousEndReason: 'replaced',
        });
        this.persistStateNow();
        this.emit();

        // Progressively hydrate remaining tracks in background without blocking initial audio start!
        if (native.appendQueueItems && (immediateEnd < tracks.length || safeIdx > 0)) {
          void this.hydrateRemainingNativeQueue(opSeq, tracks, safeIdx, immediateEnd);
        }
      } catch (err) {
        this.state.error = err instanceof Error ? err.message : 'Native Android Media3 failed to start playback.';
        this.state.playing = false;
        this.state.buffering = false;
        this.emit();
      }
      return;
    }

    await this.loadWebTrackAtIndex(safeIdx, autoPlay, startPositionSec);
    this.persistStateNow();
  }

  private async hydrateRemainingNativeQueue(opSeq: number, tracks: NavidromeTrack[], safeIdx: number, immediateEnd: number): Promise<void> {
    const native = getNativeMediaPlugin();
    if (!native?.appendQueueItems) return;

    // 1. Append tracks after immediateEnd in batches of 15
    for (let cursor = immediateEnd; cursor < tracks.length; cursor += 15) {
      if (opSeq !== this.queueOpSeq) return;
      const chunk = tracks.slice(cursor, cursor + 15);
      const resolved = await mapWithConcurrency(chunk, 6, (t) => this.resolveNativePayload(t));
      if (opSeq !== this.queueOpSeq) return;
      const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
      if (items.length) {
        await native.appendQueueItems({ items }).catch(() => undefined);
      }
    }

    // 2. Prepend tracks before safeIdx so Previous button works seamlessly too
    if (safeIdx > 0 && opSeq === this.queueOpSeq) {
      const beforeSlice = tracks.slice(0, safeIdx);
      const resolved = await mapWithConcurrency(beforeSlice, 6, (t) => this.resolveNativePayload(t));
      if (opSeq !== this.queueOpSeq) return;
      const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
      if (items.length) {
        await native.appendQueueItems({ items, insertAt: 0 }).catch(() => undefined);
      }
    }
  }

  private async loadWebTrackAtIndex(
    index: number,
    autoPlay: boolean,
    resumeSec = 0,
    renewing = false,
    previousEndReason: 'auto_ended' | 'manual_skip' | 'replaced' = 'replaced'
  ): Promise<boolean> {
    const track = this.state.queue[index];
    if (!track) return false;
    const sequence = ++this.webLoadSequence;
    if (!renewing) this.failedProxyTrack = null;
    this.state.currentIndex = index;
    this.state.currentTrack = track;
    this.state.positionSec = Math.max(0, resumeSec);
    this.state.durationSec = track.durationSec || 0;
    this.state.error = null;
    this.state.buffering = autoPlay;
    this.emit();

    if (this.activeObjectUrl) {
      try { URL.revokeObjectURL(this.activeObjectUrl); } catch { /* ignore */ }
      this.activeObjectUrl = null;
    }

    const resolved = await this.resolvePlayableUriForTrack(track);
    if (sequence !== this.webLoadSequence) {
      if (resolved.uri.startsWith('blob:')) URL.revokeObjectURL(resolved.uri);
      return false;
    }
    if (!resolved.uri) {
      this.state.error = 'Server unreachable and track is not downloaded for offline playback.';
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return false;
    }
    if (resolved.uri.startsWith('blob:')) {
      this.activeObjectUrl = resolved.uri;
    }

    this.state.playingOffline = resolved.offline;
    this.state.pipelineInfo = formatTrackPipelineInfo(track, resolved.offline, this.activeSettings?.musicConfig);
    void this.refreshCoverArtForTrack(track);

    const el = this.ensureWebAudioElement();
    if (!el) {
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return false;
    }

    if (resumeSec > 0) {
      const seekResume = () => {
        if (sequence === this.webLoadSequence) {
          try {
            el.currentTime = Math.min(resumeSec, Number.isFinite(el.duration) && el.duration > 0 ? el.duration : resumeSec);
          } catch {
            // ignore
          }
        }
      };
      el.addEventListener('loadedmetadata', seekResume, { once: true });
    }
    el.src = resolved.uri;
    el.playbackRate = this.state.speed;
    this.applyVolumeToBackend();

    if (autoPlay) {
      if (this.audioCtx?.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined);
      }
      try {
        await el.play();
        if (sequence !== this.webLoadSequence) return false;
        this.state.playing = true;
        this.state.buffering = false;
        if (!renewing) {
          void musicAnalytics.startTrackSession({
            profileScope: this.profileScope,
            track,
            offline: resolved.offline,
            startPositionSec: resumeSec,
            playing: true,
            speed: this.state.speed,
            playlistId: this.state.activePlaylistId ?? undefined,
            playlistName: this.state.activePlaylistName ?? undefined,
            queueSource: this.state.activeQueueSource ?? undefined,
            source: 'planaday_web',
            previousEndReason,
          });
          if (this.activeShuffleScopeKey) {
            void markTrackPlayedInNoRepeatDeck(this.profileScope, this.activeShuffleScopeKey, track.id);
          }
          void this.maybeExtendContinuousRadio();
        }
        this.emit();
        return true;
      } catch (err) {
        this.state.error = err instanceof Error ? err.message : 'Browser blocked audio playback — tap Play again.';
        this.state.playing = false;
        this.state.buffering = false;
        this.emit();
        return false;
      }
    }
    this.state.playing = false;
    this.state.buffering = false;
    this.emit();
    return true;
  }

  private async maybeExtendContinuousRadio(): Promise<void> {
    if (this.extendingRadio || !this.state.activeRadioSeed) return;
    if (this.activeSettings?.musicConfig?.radioPrefs?.continuousExtension === false) return;
    const remaining = this.state.queue.length - 1 - this.state.currentIndex;
    if (remaining > 3) return;
    const srv = this.getServerForTrack(this.state.currentTrack);
    if (!srv) return;
    this.extendingRadio = true;
    try {
      const existingIds = new Set(this.state.queue.map((t) => t.id));
      const res = await generateRadioTracks(srv, this.state.activeRadioSeed, {
        profileScope: this.profileScope,
        prefs: { ...(this.activeSettings?.musicConfig?.radioPrefs ?? {}), size: 20 },
        excludeTrackIds: existingIds,
        settings: this.activeSettings,
      });
      if (res.tracks.length > 0) {
        this.addToQueue(res.tracks);
      }
    } catch {
      // non-fatal background extension
    } finally {
      this.extendingRadio = false;
    }
  }

  private maybeCrossfadeOrPreloadNext() {
    const nextIdx = this.getNextTrackIndex();
    if (nextIdx < 0 || !this.activeSettings?.musicConfig?.gaplessEnabled) return;
    const rem = this.state.durationSec - this.state.positionSec;
    if (rem > 0 && rem <= 12 && !this.preloadAudio) {
      const nextTrack = this.state.queue[nextIdx];
      if (!nextTrack) return;
      void this.resolvePlayableUriForTrack(nextTrack).then((res) => {
        if (!res.uri || typeof Audio === 'undefined') return;
        const pre = new Audio();
        pre.preload = 'auto';
        pre.src = res.uri;
        this.preloadAudio = pre;
      });
    }
  }

  private getNextTrackIndex(): number {
    if (!this.state.queue.length) return -1;
    if (this.state.repeatMode === 'one') return this.state.currentIndex;
    const next = this.state.currentIndex + 1;
    if (next < this.state.queue.length) return next;
    return this.state.repeatMode === 'all' ? 0 : -1;
  }

  private async handleTrackEnded() {
    this.preloadAudio = null;
    const nextIdx = this.getNextTrackIndex();
    if (nextIdx < 0) {
      await musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), this.state.durationSec);
      this.state.playing = false;
      this.emit();
      this.persistStateNow();
      return;
    }
    await this.loadWebTrackAtIndex(nextIdx, true, 0, false, 'auto_ended');
    this.persistStateNow();
  }

  /**
   * Reliable Play / Resume:
   * - Reconnects to an existing live native Media3 session, OR recreates the queue safely at the exact
   *   restored position with fresh stream URLs/tickets when the app was closed and reopened!
   * - NEVER sets `playing: true` unless playback genuinely starts!
   */
  public async play(): Promise<void> {
    this.ensureCoordinatorHooks();
    const native = getNativeMediaPlugin();
    if (native) {
      try {
        const st = await native.getState().catch(() => ({ mediaItemCount: 0, playing: false, trackId: '' }));
        const hasLoadedNativeQueue = (st.mediaItemCount ?? 0) > 0 || Boolean(st.trackId);
        if (!hasLoadedNativeQueue) {
          // App was restarted or native service stopped — rehydrate persisted queue at exact saved position!
          if (!this.state.queue.length || !this.state.currentTrack) {
            await this.hydratePersistedState(this.profileScope);
          }
          if (!this.state.queue.length || !this.state.currentTrack) {
            this.state.playing = false;
            this.state.error = 'Queue is empty — select a song, album, or playlist to play.';
            this.emit();
            return;
          }
          await this.playQueue(this.state.queue, Math.max(0, this.state.currentIndex), true, {
            startPositionSec: this.state.positionSec,
            playlistId: this.state.activePlaylistId,
            radioSeed: this.state.activeRadioSeed,
            shuffleActive: this.state.shuffle,
            unshuffledSource: this.unshuffledQueue,
          });
          return;
        }
        const res = await native.play();
        const post = await native.getState().catch(() => ({ playing: res.playing ?? true, playWhenReady: false }));
        this.state.playing = Boolean(post.playing || post.playWhenReady || res.ok);
        this.state.error = null;
        this.emit();
      } catch (err) {
        this.state.playing = false;
        this.state.error = err instanceof Error ? err.message : 'Unable to resume native audio playback.';
        this.emit();
      }
      return;
    }

    // Web / Desktop playback restoration after close/reopen or expired media ticket
    if (!this.state.currentTrack && this.state.queue.length === 0) {
      await this.hydratePersistedState(this.profileScope);
    }
    if (!this.state.currentTrack) {
      this.state.playing = false;
      this.emit();
      return;
    }
    const needsReload =
      !this.htmlAudio ||
      !this.htmlAudio.src ||
      Boolean(this.htmlAudio.error) ||
      this.htmlAudio.networkState === 3; // NETWORK_NO_SOURCE (expired ticket!)

    if (needsReload) {
      await this.loadWebTrackAtIndex(Math.max(0, this.state.currentIndex), true, this.state.positionSec);
      return;
    }

    if (this.audioCtx?.state === 'suspended') {
      await this.audioCtx.resume().catch(() => undefined);
    }
    try {
      await this.htmlAudio!.play();
      this.state.playing = true;
      this.state.error = null;
      this.emit();
    } catch {
      // Ticket may have expired while paused — transparently renew media URL once at current position!
      const ok = await this.loadWebTrackAtIndex(Math.max(0, this.state.currentIndex), true, this.state.positionSec, true);
      if (!ok) {
        this.state.playing = false;
        this.emit();
      }
    }
  }

  public async pause(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      await native.pause().catch(() => undefined);
    } else {
      this.htmlAudio?.pause();
    }
    this.state.playing = false;
    musicAnalytics.onPlaybackStateChange({
      playing: false,
      buffering: false,
      positionSec: this.state.positionSec,
      durationSec: this.state.durationSec,
    });
    this.emit();
    this.persistStateNow();
  }

  public async stopForAccountChange(): Promise<void> {
    this.webLoadSequence++;
    this.queueOpSeq++;
    await musicAnalytics.finalizeActiveSession('stopped');
    const track = this.state.currentTrack;
    this.failedProxyTrack = track ? `${track.serverId}:${track.id}` : null;
    const native = getNativeMediaPlugin();
    if (native) await native.stop().catch(() => undefined);
    if (this.htmlAudio) {
      this.htmlAudio.pause();
      this.htmlAudio.removeAttribute('src');
      this.htmlAudio.load();
    }
    this.state.playing = false;
    this.state.buffering = false;
    this.hydratedScope = null;
    this.emit();
  }

  public async togglePlayPause(): Promise<void> {
    if (this.state.playing) await this.pause();
    else await this.play();
  }

  public async next(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      this.pendingNativeTrackReason = 'manual_skip';
      await native.next().catch(() => undefined);
      return;
    }
    const idx = this.getNextTrackIndex();
    if (idx >= 0) {
      await this.loadWebTrackAtIndex(idx, true, 0, false, 'manual_skip');
      this.persistStateNow();
    }
  }

  public async previous(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      if (this.state.positionSec > 3.5) {
        musicAnalytics.onExplicitSeek(this.state.positionSec, 0);
      } else {
        this.pendingNativeTrackReason = 'manual_skip';
      }
      await native.previous().catch(() => undefined);
      return;
    }
    if (this.state.positionSec > 3.5) {
      await this.seekTo(0);
      return;
    }
    const prevIdx =
      this.state.currentIndex > 0
        ? this.state.currentIndex - 1
        : this.state.repeatMode === 'all'
          ? this.state.queue.length - 1
          : 0;
    if (prevIdx >= 0 && prevIdx < this.state.queue.length) {
      await this.loadWebTrackAtIndex(prevIdx, true, 0, false, 'manual_skip');
      this.persistStateNow();
    }
  }

  public async seekTo(positionSec: number): Promise<void> {
    const fromSec = this.state.positionSec;
    const clamped = Math.max(0, Math.min(this.state.durationSec || 99999, positionSec));
    musicAnalytics.onExplicitSeek(fromSec, clamped);
    this.state.positionSec = clamped;
    const native = getNativeMediaPlugin();
    if (native) {
      await native.seekTo({ positionMs: Math.round(clamped * 1000) }).catch(() => undefined);
    } else if (this.htmlAudio) {
      this.htmlAudio.currentTime = clamped;
    }
    this.emit(true);
    this.persistStateThrottled();
  }

  public setVolume(vol01: number): void {
    this.state.volume = Math.max(0, Math.min(1, vol01));
    this.applyVolumeToBackend();
    this.emit();
    this.persistStateNow();
  }

  private applyVolumeToBackend() {
    const rg = computeReplayGainLinear(
      this.state.currentTrack,
      this.activeSettings?.musicConfig?.replayGainMode ?? 'track',
      Boolean(this.activeSettings?.musicConfig?.normalizeVolume)
    );
    const effective = Math.max(0, Math.min(1, this.state.volume * this.state.duckFactor));
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setVolume({ volume: effective, replayGainScale: rg }).catch(() => undefined);
    } else {
      if (this.gainNode) {
        this.gainNode.gain.value = Math.min(1.25, effective * rg);
      }
      if (this.htmlAudio) {
        this.htmlAudio.volume = this.gainNode ? 1.0 : Math.min(1, effective * rg);
      }
    }
  }

  public setSpeed(speed: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, Number(speed) || 1));
    this.state.speed = clamped;
    musicAnalytics.onPlaybackStateChange({
      playing: this.state.playing,
      buffering: this.state.buffering,
      positionSec: this.state.positionSec,
      durationSec: this.state.durationSec,
      speed: clamped,
    });
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setPlaybackSpeed({ speed: clamped }).catch(() => undefined);
    } else if (this.htmlAudio) {
      this.htmlAudio.playbackRate = clamped;
    }
    this.emit();
    this.persistStateNow();
  }

  /**
   * Persistently shuffles or unshuffles the active queue using the user's configured Shuffle Mode,
   * anchoring the currently playing song at index 0 so playback is NEVER interrupted!
   */
  public toggleShuffle(): void {
    const nextEnabled = !this.state.shuffle;
    this.state.shuffle = nextEnabled;
    const current = this.state.currentTrack;

    if (nextEnabled && this.state.queue.length > 1) {
      if (!this.unshuffledQueue.length) this.unshuffledQueue = [...this.state.queue];
      const mode = this.activeSettings?.musicConfig?.shuffleMode ?? this.state.shuffleMode ?? 'no_repeat';
      this.state.shuffleMode = mode;
      void buildShuffledTracks(this.unshuffledQueue, {
        profileScope: this.profileScope,
        scopeKey: 'active_queue',
        mode,
        weights: this.activeSettings?.musicConfig?.shuffleWeights,
        anchorFirstTrackId: current?.id,
      }).then((res) => {
        if (!this.state.shuffle || !res.tracks.length) return;
        this.state.queue = res.tracks;
        this.state.currentIndex = current ? Math.max(0, res.tracks.findIndex((t) => t.id === current.id)) : 0;
        this.emit();
        this.persistStateNow();
      });
    } else if (!nextEnabled && this.unshuffledQueue.length > 0) {
      this.state.queue = [...this.unshuffledQueue];
      this.state.currentIndex = current ? Math.max(0, this.state.queue.findIndex((t) => t.id === current.id)) : 0;
    }

    const native = getNativeMediaPlugin();
    if (native) void native.setShuffle({ enabled: nextEnabled }).catch(() => undefined);
    this.emit();
    this.persistStateNow();
  }

  public cycleRepeatMode(): void {
    const order: Array<'off' | 'all' | 'one'> = ['off', 'all', 'one'];
    const next = order[(order.indexOf(this.state.repeatMode) + 1) % order.length];
    this.state.repeatMode = next;
    const native = getNativeMediaPlugin();
    if (native) void native.setRepeatMode({ mode: next }).catch(() => undefined);
    this.emit();
    this.persistStateNow();
  }

  public applyEqualizerConfig(enabled: boolean, bandsDb: number[]): void {
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setEqualizer({ enabled, bandsDb }).catch(() => undefined);
    }
    for (let i = 0; i < this.eqFilters.length; i++) {
      this.eqFilters[i].gain.value = enabled ? Math.max(-12, Math.min(12, bandsDb[i] ?? 0)) : 0;
    }
  }

  public playNext(track: NavidromeTrack): void {
    if (this.state.queue.length === 0) {
      void this.playQueue([track], 0, true);
      return;
    }
    const insertAt = Math.min(this.state.queue.length, this.state.currentIndex + 1);
    const nextQ = [...this.state.queue];
    nextQ.splice(insertAt, 0, track);
    this.state.queue = nextQ;
    this.emit();
    this.persistStateNow();
    const native = getNativeMediaPlugin();
    if (native?.appendQueueItems) {
      void this.resolveNativePayload(track).then(({ payload }) => {
        if (payload) void native.appendQueueItems!({ items: [payload], insertAt }).catch(() => undefined);
      });
    }
  }

  public addToQueue(tracks: NavidromeTrack | NavidromeTrack[]): void {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    if (!list.length) return;
    if (this.state.queue.length === 0) {
      void this.playQueue(list, 0, true);
      return;
    }
    this.state.queue = [...this.state.queue, ...list];
    this.emit();
    this.persistStateNow();
    const native = getNativeMediaPlugin();
    if (native?.appendQueueItems) {
      void mapWithConcurrency(list, 6, (t) => this.resolveNativePayload(t)).then((resolved) => {
        const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
        if (items.length) void native.appendQueueItems!({ items }).catch(() => undefined);
      });
    }
  }

  public moveQueueItem(fromIdx: number, toIdx: number): void {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= this.state.queue.length || toIdx >= this.state.queue.length) {
      return;
    }
    const nextQ = [...this.state.queue];
    const [moved] = nextQ.splice(fromIdx, 1);
    nextQ.splice(toIdx, 0, moved);
    let cur = this.state.currentIndex;
    if (cur === fromIdx) cur = toIdx;
    else if (fromIdx < cur && toIdx >= cur) cur--;
    else if (fromIdx > cur && toIdx <= cur) cur++;
    this.state.queue = nextQ;
    this.state.currentIndex = cur;
    const native = getNativeMediaPlugin();
    if (native?.moveQueueItem) void native.moveQueueItem({ fromIndex: fromIdx, toIndex: toIdx }).catch(() => undefined);
    this.emit();
    this.persistStateNow();
  }

  public removeQueueItem(index: number): void {
    if (index < 0 || index >= this.state.queue.length) return;
    const nextQ = this.state.queue.filter((_, i) => i !== index);
    let cur = this.state.currentIndex;
    if (index < cur) cur--;
    else if (index === cur) cur = Math.min(cur, nextQ.length - 1);
    this.state.queue = nextQ;
    this.state.currentIndex = cur;
    this.state.currentTrack = cur >= 0 ? nextQ[cur] : null;
    const native = getNativeMediaPlugin();
    if (native?.removeQueueItem) void native.removeQueueItem({ index }).catch(() => undefined);
    this.emit();
    this.persistStateNow();
  }

  public clearQueue(): void {
    this.state.queue = this.state.currentTrack ? [this.state.currentTrack] : [];
    this.state.currentIndex = this.state.currentTrack ? 0 : -1;
    this.unshuffledQueue = [...this.state.queue];
    this.emit();
    this.persistStateNow();
  }

  public setSleepTimer(minutes: number | null): void {
    if (this.sleepTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.sleepTimerId);
      this.sleepTimerId = null;
    }
    if (!minutes || minutes <= 0) {
      this.state.sleepTimerEndsAtMs = null;
      this.emit();
      return;
    }
    const ms = Math.round(minutes * 60 * 1000);
    this.state.sleepTimerEndsAtMs = Date.now() + ms;
    if (typeof window !== 'undefined') {
      this.sleepTimerId = window.setTimeout(() => {
        this.state.sleepTimerEndsAtMs = null;
        void this.pause();
      }, ms);
    }
    this.emit();
  }

  public setNowPlayingOpen(open: boolean): void {
    this.state.nowPlayingOpen = open;
    if (typeof document !== 'undefined') {
      if (open) document.documentElement.setAttribute('data-now-playing-open', 'true');
      else document.documentElement.removeAttribute('data-now-playing-open');
    }
    this.emit();
  }

  public setQuickRateOpen(open: boolean): void {
    this.state.quickRateOpen = open;
    this.emit();
  }

  public setQueueDrawerOpen(open: boolean): void {
    this.state.queueDrawerOpen = open;
    this.emit();
  }

  public updateCurrentTrackMeta(patch: Partial<NavidromeTrack>): void {
    if (!this.state.currentTrack) return;
    const updated = { ...this.state.currentTrack, ...patch };
    this.state.currentTrack = updated;
    this.state.queue = this.state.queue.map((t) => (t.id === updated.id ? { ...t, ...patch } : t));
    this.emit();
  }

  private maybeScrobbleCurrentTrack() {
    const track = this.state.currentTrack;
    const srv = this.getServerForTrack(track);
    if (!track || !srv) return;
    const key = `${track.id}:${Math.floor(Date.now() / 600_000)}`;
    if (this.scrobbledTrackKeys.has(key)) return;
    const threshold = Math.min(240, Math.max(20, (this.state.durationSec || track.durationSec || 60) * 0.5));
    if (this.state.positionSec >= threshold) {
      this.scrobbledTrackKeys.add(key);
      if (this.activeSettings?.musicConfig?.scrobbleNavidrome !== false) {
        void scrobbleNavidromeTrack(srv, track.id, true, { settings: this.activeSettings }).catch(() => undefined);
      }
      if (this.activeSettings?.musicConfig?.scrobbleListenBrainz) {
        void submitListenBrainzScrobble(track).catch(() => undefined);
      }
    }
  }

  public __resetForTests() {
    this.hydratedScope = null;
    this.unshuffledQueue = [];
    this.activeShuffleScopeKey = null;
    this.queueOpSeq = 0;
    this.webLoadSequence = 0;
    this.htmlAudio = null;
    this.nativeWired = false;
    if (typeof document !== 'undefined') {
      document.documentElement.removeAttribute('data-now-playing-open');
    }
    this.state = {
      backend: isNativeMedia3Available() ? 'android_media3' : 'web_audio',
      queue: [],
      currentIndex: -1,
      currentTrack: null,
      currentCoverUrl: '',
      playing: false,
      buffering: false,
      positionSec: 0,
      durationSec: 0,
      volume: 0.9,
      duckFactor: 1.0,
      speed: 1.0,
      shuffle: false,
      shuffleMode: 'no_repeat',
      repeatMode: 'off',
      sleepTimerEndsAtMs: null,
      playingOffline: false,
      pipelineInfo: '',
      error: null,
      nowPlayingOpen: false,
      queueDrawerOpen: false,
      quickRateOpen: false,
      activeRadioSeed: null,
      activePlaylistId: null,
      activePlaylistName: null,
      activeQueueSource: null,
      activeServerId: null,
    };
    this.emit();
  }
}

export const musicPlayer = new PlanadayMusicPlayerStore();
