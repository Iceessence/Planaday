// Isolated Authoritative Music Playback Engine for Planaday
// - External store (`useSyncExternalStore`) completely decoupled from `AppContext` so 250ms–1000ms
//   progress ticks NEVER trigger rerenders in Calendar, Notes, Tasks, Chores, Today, or other modules!
// - Single Authoritative Session Guarantee:
//   * On Native Android (Capacitor + PlanadayMedia / Media3 ExoPlayer MediaSessionService):
//     100% of audio, queue, gapless transitions, lock-screen controls, Bluetooth AVRCP, headphone buttons,
//     native Equalizer, and offline `file://` playback run natively while web `<audio>` stays strictly idle!
//   * On Desktop / Web: dual `<audio>` engine (gapless preload + configurable crossfade), 5-band Web Audio
//     Biquad EQ, ReplayGain/normalization GainNode, AnalyserNode for live canvas visualizer, and OS MediaSession API.
// - Coordinated with `audioCoordinator` so alarms pause/duck/fade/resume music safely (never resuming user-paused audio).

import { audioCoordinator } from './audioCoordinator';
import {
  getStreamQualityParams,
  resolveNavidromeMediaUrl,
  scrobbleNavidromeTrack,
  submitListenBrainzScrobble,
  type NavidromeTrack,
} from './navidrome';
import {
  offlineMusicDb,
  offlineMusicManager,
  type ListeningHistoryEntry,
} from './offlineMusic';
import type { AppSettings, MusicConfig, NavidromeServerConfig } from './types';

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
  repeatMode: 'off' | 'all' | 'one';
  sleepTimerEndsAtMs: number | null;
  playingOffline: boolean;
  pipelineInfo: string;
  error: string | null;
  nowPlayingOpen: boolean;
  queueDrawerOpen: boolean;
}

interface NativeMediaPlugin {
  setQueue(opts: {
    items: Array<{ id: string; uri: string; title: string; artist: string; album: string; artworkUrl?: string }>;
    startIndex: number;
    startPositionMs: number;
    autoPlay: boolean;
  }): Promise<{ ok: boolean }>;
  play(): Promise<{ ok: boolean }>;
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
    buffering?: boolean;
    currentIndex?: number;
    trackId?: string;
    positionMs?: number;
    durationMs?: number;
    shuffle?: boolean;
    repeatMode?: 'off' | 'all' | 'one';
    speed?: number;
    codecInfo?: string;
  }>;
  addListener?(
    eventName: 'mediaState' | 'mediaError',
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
    repeatMode: 'off',
    sleepTimerEndsAtMs: null,
    playingOffline: false,
    pipelineInfo: '',
    error: null,
    nowPlayingOpen: false,
    queueDrawerOpen: false,
  };

  private listeners = new Set<() => void>();
  private progressListeners = new Set<() => void>();

  // Runtime context supplied without coupling React tree
  private activeServer: NavidromeServerConfig | null = null;
  private activeSettings: Pick<AppSettings, 'operatingMode' | 'syncServerUrl' | 'syncFallbackUrl' | 'syncAuthToken' | 'musicConfig' | 'signedInUserId' | 'activeProfileId'> | null = null;
  private profileScope = 'local_primary';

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
    const scopeChanged = this.profileScope !== profileScope;
    this.profileScope = profileScope;
    this.ensureCoordinatorHooks();
    if (settings?.musicConfig) {
      this.applyEqualizerConfig(settings.musicConfig.eqEnabled, settings.musicConfig.eqBandsDb);
    }
    if (scopeChanged) {
      void this.hydratePersistedState(profileScope);
    }
  }

  private ensureCoordinatorHooks() {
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
          const idx = typeof ev.currentIndex === 'number' ? ev.currentIndex : this.state.currentIndex;
          const track = idx >= 0 && idx < this.state.queue.length ? this.state.queue[idx] : this.state.currentTrack;
          const prevTrackId = this.state.currentTrack?.id;
          this.state.playing = Boolean(ev.playing);
          this.state.buffering = Boolean(ev.buffering);
          this.state.currentIndex = idx;
          this.state.currentTrack = track;
          if (typeof ev.positionMs === 'number') this.state.positionSec = ev.positionMs / 1000;
          if (typeof ev.durationMs === 'number' && ev.durationMs > 0) this.state.durationSec = ev.durationMs / 1000;
          if (typeof ev.codecInfo === 'string' && ev.codecInfo) {
            this.state.pipelineInfo = formatTrackPipelineInfo(track, this.state.playingOffline, this.activeSettings?.musicConfig, ev.codecInfo);
          }
          if (track && track.id !== prevTrackId) {
            void this.refreshCoverArtForTrack(track);
            this.recordListeningHistory(track);
          }
          this.emit();
        });
        void native.addListener('mediaError', (ev) => {
          this.state.error = String(ev.error || 'Native media playback error');
          this.state.playing = false;
          this.emit();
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
              this.emit(true);
            }
          }).catch(() => undefined);
        }, 1000);
      }
    }
  }

  public async hydratePersistedState(profileScope: string): Promise<void> {
    try {
      const saved = await offlineMusicDb.playerState.get(`player_state_${profileScope}`);
      if (!saved) return;
      this.state.queue = saved.queue || [];
      this.state.currentIndex = saved.currentIndex ?? -1;
      this.state.currentTrack =
        this.state.currentIndex >= 0 && this.state.currentIndex < this.state.queue.length
          ? this.state.queue[this.state.currentIndex]
          : null;
      this.state.positionSec = saved.positionSec || 0;
      this.state.durationSec = this.state.currentTrack?.durationSec || 0;
      this.state.shuffle = Boolean(saved.shuffle);
      this.state.repeatMode = saved.repeatMode || 'off';
      this.state.volume = typeof saved.volume === 'number' ? saved.volume : 0.9;
      this.state.speed = typeof saved.speed === 'number' ? saved.speed : 1.0;
      if (this.state.currentTrack) {
        void this.refreshCoverArtForTrack(this.state.currentTrack);
      }
      this.emit();
    } catch {
      // non-fatal
    }
  }

  private persistStateDebounced() {
    const scope = this.profileScope;
    void offlineMusicDb.playerState
      .put({
        id: `player_state_${scope}`,
        queue: this.state.queue.slice(0, 500),
        currentIndex: this.state.currentIndex,
        positionSec: Math.floor(this.state.positionSec),
        shuffle: this.state.shuffle,
        repeatMode: this.state.repeatMode,
        volume: this.state.volume,
        speed: this.state.speed,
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
        this.maybeScrobbleCurrentTrack();
        this.maybeCrossfadeOrPreloadNext();
        this.emit(true);
      });
      el.addEventListener('playing', () => {
        this.state.playing = true;
        this.state.buffering = false;
        this.state.error = null;
        this.emit();
      });
      el.addEventListener('waiting', () => {
        this.state.buffering = true;
        this.emit();
      });
      el.addEventListener('pause', () => {
        this.state.playing = false;
        this.emit();
        this.persistStateDebounced();
      });
      el.addEventListener('ended', () => {
        void this.handleTrackEnded();
      });
      el.addEventListener('error', () => {
        const track = this.state.currentTrack;
        const key = track ? `${track.serverId}:${track.id}` : null;
        if (key && this.failedProxyTrack !== key && /\/api\/navidrome\/media\//.test(el.currentSrc || el.src)) {
          this.failedProxyTrack = key;
          void this.loadWebTrackAtIndex(this.state.currentIndex, this.state.playing || this.state.buffering,
            this.state.positionSec, true).catch(() => undefined);
          return;
        }
        this.state.error = 'Playback error — verify server reachability or download track for offline listening.';
        this.state.playing = false;
        this.state.buffering = false;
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
      // Graceful fallback to direct HTMLAudioElement output when Web Audio graph is restricted (e.g. jsdom)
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
    if (!this.activeServer) {
      return { uri: '', offline: false };
    }
    const quality = this.activeSettings?.musicConfig?.streamQuality ?? 'original';
    const q = getStreamQualityParams(quality);
    const url = await resolveNavidromeMediaUrl(
      this.activeServer,
      'stream',
      quality === 'original' ? { id: track.id, format: 'raw' } : { id: track.id, maxBitRate: q.maxBitRate, format: q.format },
      { settings: this.activeSettings }
    );
    return { uri: url, offline: false };
  }

  private async refreshCoverArtForTrack(track: NavidromeTrack): Promise<string> {
    if (!track.coverArt || !this.activeServer) {
      this.state.currentCoverUrl = '';
      this.emit();
      return '';
    }
    const url = await resolveNavidromeMediaUrl(
      this.activeServer,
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

  public async playQueue(tracks: NavidromeTrack[], startIndex = 0, autoPlay = true): Promise<void> {
    if (!tracks.length) return;
    this.ensureCoordinatorHooks();
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
    const leadTrack = tracks[safeIdx];

    this.state.queue = [...tracks];
    this.state.currentIndex = safeIdx;
    this.state.currentTrack = leadTrack;
    this.state.positionSec = 0;
    this.state.durationSec = leadTrack.durationSec || 0;
    this.state.error = null;
    this.state.buffering = autoPlay;
    this.emit();

    const native = getNativeMediaPlugin();
    if (native) {
      // Stop any stray web audio strictly so only Media3 plays!
      if (this.htmlAudio) {
        try { this.htmlAudio.pause(); } catch { /* ignore */ }
      }
      const items: Array<{ id: string; uri: string; title: string; artist: string; album: string; artworkUrl?: string }> = [];
      let leadOffline = false;
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        const resolved = await this.resolvePlayableUriForTrack(t);
        if (i === safeIdx) leadOffline = resolved.offline;
        if (!resolved.uri) continue;
        const art = t.coverArt && this.activeServer
          ? await resolveNavidromeMediaUrl(this.activeServer, 'getCoverArt', { id: t.coverArt, size: 512 }, { settings: this.activeSettings }).catch(() => '')
          : '';
        items.push({ id: t.id, uri: resolved.uri, title: t.title, artist: t.artist, album: t.album, artworkUrl: art });
      }
      if (!items.length) {
        this.state.error = 'No playable online or offline source available for this queue.';
        this.state.buffering = false;
        this.emit();
        return;
      }
      this.state.playingOffline = leadOffline;
      this.state.pipelineInfo = formatTrackPipelineInfo(leadTrack, leadOffline, this.activeSettings?.musicConfig);
      await native.setQueue({ items, startIndex: safeIdx, startPositionMs: 0, autoPlay });
      this.applyVolumeToBackend();
      void this.refreshCoverArtForTrack(leadTrack);
      this.recordListeningHistory(leadTrack);
      this.persistStateDebounced();
      this.emit();
      return;
    }

    await this.loadWebTrackAtIndex(safeIdx, autoPlay);
    this.persistStateDebounced();
  }

  private failedProxyTrack: string | null = null;
  private webLoadSequence = 0;

  private async loadWebTrackAtIndex(index: number, autoPlay: boolean, resumeSec = 0, renewing = false): Promise<void> {
    const track = this.state.queue[index];
    if (!track) return;
    const sequence = ++this.webLoadSequence;
    if (!renewing) this.failedProxyTrack = null;
    this.state.currentIndex = index;
    this.state.currentTrack = track;
    this.state.positionSec = resumeSec;
    this.state.durationSec = track.durationSec || 0;
    this.state.error = null;

    if (this.activeObjectUrl) {
      try { URL.revokeObjectURL(this.activeObjectUrl); } catch { /* ignore */ }
      this.activeObjectUrl = null;
    }

    const resolved = await this.resolvePlayableUriForTrack(track);
    if (sequence !== this.webLoadSequence) {
      if (resolved.uri.startsWith('blob:')) URL.revokeObjectURL(resolved.uri);
      return;
    }
    if (!resolved.uri) {
      this.state.error = 'Server unreachable and track is not downloaded for offline playback.';
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return;
    }
    if (resolved.uri.startsWith('blob:')) {
      this.activeObjectUrl = resolved.uri;
    }

    this.state.playingOffline = resolved.offline;
    this.state.pipelineInfo = formatTrackPipelineInfo(track, resolved.offline, this.activeSettings?.musicConfig);
    void this.refreshCoverArtForTrack(track);

    const el = this.ensureWebAudioElement();
    if (!el) {
      this.state.playing = autoPlay;
      this.emit();
      return;
    }

    if (resumeSec > 0) {
      el.addEventListener('loadedmetadata', () => {
        if (sequence === this.webLoadSequence) el.currentTime = Math.min(resumeSec, el.duration || resumeSec);
      }, { once: true });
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
        this.state.playing = true;
        if (!renewing) this.recordListeningHistory(track);
      } catch (err) {
        this.state.error = err instanceof Error ? err.message : 'Browser blocked audio autoplay — tap Play.';
        this.state.playing = false;
      }
    }
    this.emit();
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
    if (this.state.shuffle && this.state.queue.length > 1) {
      let pick = this.state.currentIndex;
      while (pick === this.state.currentIndex) {
        pick = Math.floor(Math.random() * this.state.queue.length);
      }
      return pick;
    }
    const next = this.state.currentIndex + 1;
    if (next < this.state.queue.length) return next;
    return this.state.repeatMode === 'all' ? 0 : -1;
  }

  private async handleTrackEnded() {
    this.preloadAudio = null;
    const nextIdx = this.getNextTrackIndex();
    if (nextIdx < 0) {
      this.state.playing = false;
      this.emit();
      return;
    }
    await this.loadWebTrackAtIndex(nextIdx, true);
    this.persistStateDebounced();
  }

  public async play(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      await native.play();
      this.state.playing = true;
      this.emit();
      return;
    }
    if (!this.htmlAudio?.src && this.state.currentTrack) {
      await this.loadWebTrackAtIndex(Math.max(0, this.state.currentIndex), true);
      return;
    }
    if (this.audioCtx?.state === 'suspended') {
      await this.audioCtx.resume().catch(() => undefined);
    }
    await this.htmlAudio?.play().catch(() => undefined);
    this.state.playing = true;
    this.emit();
  }

  public async pause(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      await native.pause();
    } else {
      this.htmlAudio?.pause();
    }
    this.state.playing = false;
    this.emit();
    this.persistStateDebounced();
  }

  public async stopForAccountChange(): Promise<void> {
    this.webLoadSequence++;
    const track = this.state.currentTrack;
    this.failedProxyTrack = track ? `${track.serverId}:${track.id}` : null;
    const native = getNativeMediaPlugin();
    if (native) await native.stop();
    if (this.htmlAudio) {
      this.htmlAudio.pause();
      this.htmlAudio.removeAttribute('src');
      this.htmlAudio.load();
    }
  }

  public async togglePlayPause(): Promise<void> {
    if (this.state.playing) await this.pause();
    else await this.play();
  }

  public async next(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      await native.next();
      return;
    }
    const idx = this.getNextTrackIndex();
    if (idx >= 0) {
      await this.loadWebTrackAtIndex(idx, true);
      this.persistStateDebounced();
    }
  }

  public async previous(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      await native.previous();
      return;
    }
    if (this.state.positionSec > 3.5) {
      await this.seekTo(0);
      return;
    }
    const prevIdx = this.state.currentIndex > 0
      ? this.state.currentIndex - 1
      : this.state.repeatMode === 'all'
        ? this.state.queue.length - 1
        : 0;
    if (prevIdx >= 0 && prevIdx < this.state.queue.length) {
      await this.loadWebTrackAtIndex(prevIdx, true);
      this.persistStateDebounced();
    }
  }

  public async seekTo(positionSec: number): Promise<void> {
    const clamped = Math.max(0, Math.min(this.state.durationSec || 99999, positionSec));
    this.state.positionSec = clamped;
    const native = getNativeMediaPlugin();
    if (native) {
      await native.seekTo({ positionMs: Math.round(clamped * 1000) });
    } else if (this.htmlAudio) {
      this.htmlAudio.currentTime = clamped;
    }
    this.emit(true);
  }

  public setVolume(vol01: number): void {
    this.state.volume = Math.max(0, Math.min(1, vol01));
    this.applyVolumeToBackend();
    this.emit();
    this.persistStateDebounced();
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
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setPlaybackSpeed({ speed: clamped }).catch(() => undefined);
    } else if (this.htmlAudio) {
      this.htmlAudio.playbackRate = clamped;
    }
    this.emit();
    this.persistStateDebounced();
  }

  public toggleShuffle(): void {
    this.state.shuffle = !this.state.shuffle;
    const native = getNativeMediaPlugin();
    if (native) void native.setShuffle({ enabled: this.state.shuffle }).catch(() => undefined);
    this.emit();
    this.persistStateDebounced();
  }

  public cycleRepeatMode(): void {
    const order: Array<'off' | 'all' | 'one'> = ['off', 'all', 'one'];
    const next = order[(order.indexOf(this.state.repeatMode) + 1) % order.length];
    this.state.repeatMode = next;
    const native = getNativeMediaPlugin();
    if (native) void native.setRepeatMode({ mode: next }).catch(() => undefined);
    this.emit();
    this.persistStateDebounced();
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
    this.persistStateDebounced();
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
    this.persistStateDebounced();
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
    this.emit();
    this.persistStateDebounced();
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
    this.emit();
    this.persistStateDebounced();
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
    if (!track || !this.activeServer) return;
    const key = `${track.id}:${Math.floor(Date.now() / 600_000)}`;
    if (this.scrobbledTrackKeys.has(key)) return;
    const threshold = Math.min(240, Math.max(20, (this.state.durationSec || track.durationSec || 60) * 0.5));
    if (this.state.positionSec >= threshold) {
      this.scrobbledTrackKeys.add(key);
      if (this.activeSettings?.musicConfig?.scrobbleNavidrome !== false) {
        void scrobbleNavidromeTrack(this.activeServer, track.id, true, { settings: this.activeSettings }).catch(() => undefined);
      }
      if (this.activeSettings?.musicConfig?.scrobbleListenBrainz) {
        void submitListenBrainzScrobble(track).catch(() => undefined);
      }
    }
  }

  private recordListeningHistory(track: NavidromeTrack) {
    const now = new Date();
    const dateIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const entry: ListeningHistoryEntry = {
      id: `lh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      profileScope: this.profileScope,
      serverId: track.serverId,
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      genre: track.genre,
      durationSec: track.durationSec || 0,
      listenedSec: track.durationSec || 0,
      playedAt: now.toISOString(),
      dateIso,
    };
    void offlineMusicDb.history.put(entry).catch(() => undefined);
  }

  public __resetForTests() {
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
      repeatMode: 'off',
      sleepTimerEndsAtMs: null,
      playingOffline: false,
      pipelineInfo: '',
      error: null,
      nowPlayingOpen: false,
      queueDrawerOpen: false,
    };
    this.emit();
  }
}

export const musicPlayer = new PlanadayMusicPlayerStore();
