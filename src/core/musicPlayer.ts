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
import { buildNavidromeServiceProfile, connectionManager, makeServiceId, redactSensitiveConnectionText } from './connectionManager';
import {
  getStreamQualityParams,
  invalidateNavidromeUrlCaches,
  navidromeCall,
  resolveNavidromeMediaUrl,
  scrobbleNavidromeTrack,
  submitListenBrainzScrobble,
  type NavidromeTrack,
} from './navidrome';
import { offlineMusicDb, offlineMusicManager, type ArtworkSourceKind, type ListeningSessionEvent, type OfflineArtworkStatus } from './offlineMusic';
import { musicArtworkManager, trackToArtworkTarget, type ResolvedArtwork } from './musicArtwork';
import { musicRatings } from './musicRatings';
import { musicAnalytics } from './musicAnalytics';
import { readArtistCredits } from './musicArtistCredits';
import { musicAccountKey, resolveMusicInstallationId, setMusicInstallationIdentity } from './musicDeviceIdentity';
import { buildShuffledTracks, markTrackPlayedInNoRepeatDeck } from './musicShuffle';
import { generateRadioTracks, type RadioSeed } from './musicRadio';
import { PlaybackQueueStore } from './musicQueueStore';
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
  currentArtwork: ResolvedArtwork | null;
  currentArtworkStatus: OfflineArtworkStatus;
  currentArtworkSource: ArtworkSourceKind;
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
  nowPlayingDetails?: boolean;
  quickRateOpen: boolean;
  activeRadioSeed: RadioSeed | null;
  activePlaylistId: string | null;
  activePlaylistName: string | null;
  activeQueueSource: ListeningSessionEvent['queueSource'] | null;
  activeServerId: string | null;
}

interface NativeMediaItemPayload {
  id: string;
  queueEntryId?: string;
  profileScope: string;
  serverId: string;
  queueIndex: number;
  uri: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
  artworkFileUri?: string;
  durationSec: number;
  offline: boolean;
  gainScale?: number;
  starred?: boolean;
  ratingHalfStars: number;
  albumArtist?: string;
  albumId?: string;
  artistId?: string;
  artistCreditPayload?: string;
  artistCreditDisplay?: string;
  genre?: string;
  year?: number;
  playlistId?: string;
  playlistName?: string;
  queueSource?: ListeningSessionEvent['queueSource'];
}

type NativeTrackIdentity = { profileScope?: string; serverId?: string; trackId?: string; queueEntryId?: string; queueIndex?: number; currentIndex?: number };
type PlaybackDiagnostic = { time: string; event: string };

function newQueueEntry(track: NavidromeTrack): NavidromeTrack {
  return { ...track, queueEntryId: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}` };
}

function matchQueueEntries(original: NavidromeTrack[], queue: NavidromeTrack[]): NavidromeTrack[] {
  const byTrack = new Map<string, NavidromeTrack[]>();
  for (const item of queue) {
    const key = JSON.stringify([item.serverId, item.id]);
    const matches = byTrack.get(key) ?? [];
    matches.push(item);
    byTrack.set(key, matches);
  }
  return original.map(item => item.queueEntryId
    ? item
    : byTrack.get(JSON.stringify([item.serverId, item.id]))?.shift() ?? newQueueEntry(item));
}
type NativeJournalEvent = {
  id: string;
  kind: 'listening' | 'rating' | 'favorite' | 'quick_rate';
  trackId: string;
  serverId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  artistId?: string;
  artistCreditPayload?: string;
  artistCreditDisplay?: string;
  albumArtist?: string;
  albumId?: string;
  genre?: string;
  year?: number;
  listenedSec?: number;
  segments?: Array<[number, number]>;
  completed?: boolean;
  manualSkip?: boolean;
  providerScrobbleReceipt?: boolean;
  offline?: boolean;
  isRepeat?: boolean;
  interrupted?: boolean;
  startedAtMs?: number;
  endedAtMs?: number;
  playlistId?: string;
  playlistName?: string;
  queueSource?: ListeningSessionEvent['queueSource'];
  halfStars?: number;
  starred?: boolean;
};

interface NativeMediaPlugin {
  setQueue(opts: {
    items: NativeMediaItemPayload[];
    startIndex: number;
    startPositionMs: number;
    autoPlay: boolean;
    volume?: number;
    playbackSpeed?: number;
    repeatMode?: 'off' | 'all' | 'one';
    shuffle?: boolean;
    revision?: number;
    order?: string[];
  }): Promise<{ ok: boolean; count?: number }>;
  appendQueueItems?(opts: { items: NativeMediaItemPayload[]; insertAt?: number; revision?: number; order?: string[] }): Promise<{ ok: boolean }>;
  moveQueueItem?(opts: { fromIndex: number; toIndex: number; revision?: number; order?: string[] }): Promise<{ ok: boolean }>;
  removeQueueItem?(opts: { index: number; entryId?: string; revision?: number }): Promise<{ ok: boolean }>;
  keepCurrentQueueItem?(): Promise<{ ok: boolean }>;
  replaceCurrentSource?(opts: { entryId: string; uri: string; offline: boolean; positionMs: number; play: boolean }): Promise<{ ok: boolean }>;
  consumeNotificationNavigation?(): Promise<{ pending: boolean }>;
  updateTrackArtwork?(opts: {
    profileScope: string;
    serverId: string;
    trackId: string;
    albumId?: string;
    artworkUrl?: string;
    artworkFileUri?: string;
  }): Promise<{ ok: boolean; updated?: boolean }>;
  updateTrackActions?(opts: { profileScope: string; serverId: string; trackId: string; starred: boolean; ratingHalfStars: number; actions?: string[] }): Promise<{ ok: boolean }>;
  readPlaybackJournal?(opts: { profileScope: string }): Promise<{ events: NativeJournalEvent[] }>;
  readPlaybackCursor?(opts: { profileScope: string }): Promise<{ entryId?: string; positionMs?: number; savedAtMs?: number }>;
  acknowledgePlaybackJournal?(opts: { profileScope: string; ids: string[] }): Promise<{ ok: boolean }>;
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
  next(opts?: { entryId?: string }): Promise<{ ok: boolean }>;
  previous(opts?: { entryId?: string }): Promise<{ ok: boolean }>;
  seekTo(opts: { positionMs: number }): Promise<{ ok: boolean }>;
  setVolume(opts: { volume: number; replayGainScale?: number }): Promise<{ ok: boolean }>;
  setPlaybackSpeed(opts: { speed: number }): Promise<{ ok: boolean }>;
  setRepeatMode(opts: { mode: 'off' | 'all' | 'one' }): Promise<{ ok: boolean }>;
  setShuffle(opts: { enabled: boolean }): Promise<{ ok: boolean }>;
  setEqualizer(opts: { enabled: boolean; bandsDb: number[] }): Promise<{ ok: boolean }>;
  getState(): Promise<NativeTrackIdentity & {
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
    errorCode?: string;
    offline?: boolean;
    sessionId?: string;
    listenedSec?: number;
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
    currentArtwork: null,
    currentArtworkStatus: 'missing',
    currentArtworkSource: 'placeholder',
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
  private activeSettings: (Pick<
    AppSettings,
    | 'operatingMode'
    | 'syncServerUrl'
    | 'syncFallbackUrl'
    | 'syncAuthToken'
    | 'musicConfig'
    | 'signedInServerId'
    | 'signedInUserId'
    | 'activeWorkspaceId'
    | 'activeProfileId'
    | 'workspaces'
  > & Partial<Pick<AppSettings, 'syncFallbackEndpoints' | 'lastSyncServerId' | 'connectionManagerConfig'>>) | null = null;
  private profileScope = 'local_primary';
  private coverRequestSeq = 0;
  private artworkUnsub: (() => void) | null = null;
  private drainingNativeJournal = new Map<string, Promise<void>>();
  private nativeRenewalAttempt: string | null = null;
  private streamFailoverAttempt: string | null = null;
  private networkUnsub: (() => void) | null = null;
  private nativeNeedsReload = false;
  private hydratedScope: string | null = null;
  private readyQueueScope: string | null = null;
  private queueStore = new PlaybackQueueStore();
  private unshuffledQueue: NavidromeTrack[] = [];
  private activeShuffleScopeKey: string | null = null;
  private extendingRadio = false;

  // Web Audio / HTMLAudioElement resources (strictly unused when Native Media3 is active!)
  private htmlAudio: HTMLAudioElement | null = null;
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
  private transportIntent = 0;
  private wantsPlayback = false;
  private seekIntent = 0;
  private webTrackEntry: string | undefined;
  private webLoadInFlight = false;
  private pendingNativeLoad: number | null = null;
  private lastProgressEmission = 0;
  private pendingNativeTrackReason: 'manual_skip' | 'replaced' | null = null;
  private alertResumeIntent: number | null = null;
  private playbackDiagnostics: PlaybackDiagnostic[] = [];
  private lastNativeTransportReason = '';

  private emit(progressOnly = false) {
    if (progressOnly) {
      const now = Date.now();
      if (now - this.lastProgressEmission < 200) return;
      this.lastProgressEmission = now;
    }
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

  public getQueueRevision(): number {
    return this.queueOpSeq;
  }

  private recordDiagnostic(event: string) {
    this.playbackDiagnostics.push({ time: new Date().toISOString(), event: redactSensitiveConnectionText(event, 120) });
    if (this.playbackDiagnostics.length > 40) this.playbackDiagnostics.shift();
  }

  public getPlaybackDiagnostics() {
    const current = this.state;
    const config = this.activeSettings?.musicConfig;
    const server = this.getServerForTrack(current.currentTrack);
    const route = server && connectionManager.getServiceDiagnostics(buildNavidromeServiceProfile(server, this.activeSettings ?? {}));
    return {
      engine: current.backend,
      state: current.buffering ? 'Buffering' : current.playing ? 'Playing' : current.currentTrack ? 'Paused' : 'Idle',
      source: current.currentTrack ? current.playingOffline ? 'Download' : 'Stream' : 'None',
      format: redactSensitiveConnectionText(current.pipelineInfo, 160),
      route: current.playingOffline ? 'Local file' : route?.activeType ?? 'No route selected',
      queue: current.queue.length,
      volume: Math.round(current.volume * 100),
      equalizer: Boolean(config?.eqEnabled),
      replayGain: config?.replayGainMode ?? 'track',
      normalization: Boolean(config?.normalizeVolume),
      backgroundJournal: Boolean(getNativeMediaPlugin()?.readPlaybackJournal),
      listeningSession: Boolean(musicAnalytics.getActiveSessionSnapshot()),
      events: [...this.playbackDiagnostics],
    };
  }

  public async consumeNotificationNavigation(): Promise<boolean> {
    if (!this.state.currentTrack || this.pendingNativeLoad !== null) return false;
    const native = getNativeMediaPlugin();
    const scope = this.profileScope;
    const result = await native?.consumeNotificationNavigation?.().catch(() => null);
    return scope === this.profileScope && Boolean(result?.pending);
  }

  private clearDisplayedArtwork() {
    this.state.currentCoverUrl = '';
    this.state.currentArtwork = null;
    this.state.currentArtworkStatus = 'missing';
    this.state.currentArtworkSource = 'placeholder';
  }

  public getAnalyserNode(): AnalyserNode | null {
    return this.analyser;
  }

  public setContext(
    server: NavidromeServerConfig | null,
    settings: (Pick<
      AppSettings,
      | 'operatingMode'
      | 'syncServerUrl'
      | 'syncFallbackUrl'
      | 'syncAuthToken'
      | 'musicConfig'
      | 'signedInServerId'
      | 'signedInUserId'
      | 'activeWorkspaceId'
      | 'activeProfileId'
      | 'workspaces'
    > & Partial<Pick<AppSettings, 'syncFallbackEndpoints' | 'lastSyncServerId' | 'connectionManagerConfig'>>) | null,
    profileScope: string
  ) {
    const previousConfig = this.activeSettings?.musicConfig;
    const changingProfile = this.profileScope !== profileScope &&
      (this.hydratedScope !== null || this.readyQueueScope !== null);
    if (changingProfile) {
      musicAnalytics.cancelPendingSessionStart();
      this.persistStateNow();
      this.queueOpSeq++;
      this.webLoadSequence++;
      this.transportIntent++;
      this.wantsPlayback = false;
      this.pendingNativeLoad = null;
      this.webLoadInFlight = false;
      this.webTrackEntry = undefined;
      this.playbackDiagnostics = [];
      this.coverRequestSeq++;
      this.state = { ...this.state, queue: [], currentTrack: null, currentIndex: -1, currentCoverUrl: '',
        currentArtwork: null, currentArtworkStatus: 'missing', currentArtworkSource: 'placeholder',
        playing: false, buffering: false, positionSec: 0, durationSec: 0, activePlaylistId: null,
        activePlaylistName: null, activeRadioSeed: null, activeQueueSource: null, activeServerId: null };
      this.unshuffledQueue = [];
      this.activeShuffleScopeKey = null;
      this.readyQueueScope = null;
      this.emit();
    }
    this.activeServer = server;
    this.activeSettings = settings;
    this.profileScope = profileScope;
    this.state.activeServerId = server?.id ?? this.state.activeServerId;
    this.ensureCoordinatorHooks();
    if (settings) {
      // Prompt 1.8: stable installation attribution and the device's rating-scope preference.
      const installationDeviceId = (settings as Partial<AppSettings>).deviceId;
      if (installationDeviceId) setMusicInstallationIdentity(installationDeviceId, musicAccountKey(settings));
      void resolveMusicInstallationId();
      musicRatings.setRatingScope(settings.musicConfig?.ratingScope);
    }
    if (settings?.musicConfig) {
      if (!previousConfig || previousConfig.eqEnabled !== settings.musicConfig.eqEnabled ||
          previousConfig.eqBandsDb.join(',') !== settings.musicConfig.eqBandsDb.join(',')) {
        this.applyEqualizerConfig(settings.musicConfig.eqEnabled, settings.musicConfig.eqBandsDb);
      }
      musicAnalytics.setThresholds(settings.musicConfig.statsThresholds);
      if (settings.musicConfig.shuffleMode) {
        this.state.shuffleMode = settings.musicConfig.shuffleMode;
      }
    }
    // Always hydrate once per profileScope (including initial 'local_primary' cold start!)
    if (this.hydratedScope !== profileScope) {
      this.hydratedScope = profileScope;
      const stopped = changingProfile
        ? Promise.all([getNativeMediaPlugin()?.stop(), musicAnalytics.finalizeActiveSession('stopped')])
        : Promise.resolve();
      if (changingProfile && this.htmlAudio) {
        this.htmlAudio.pause();
        this.htmlAudio.removeAttribute('src');
        this.htmlAudio.load();
      }
      void stopped.catch(() => undefined).then(() => {
        if (this.profileScope === profileScope && this.readyQueueScope !== profileScope) {
          return this.hydratePersistedState(profileScope);
        }
      });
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
      return list.find((s) => s.id === track.serverId) ?? null;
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
        if (getNativeMediaPlugin()?.readPlaybackJournal) {
          void this.ingestNativeBackgroundTelemetry();
          return;
        }
        if (this.state.currentTrack) {
          this.state.quickRateOpen = true;
          this.emit();
        }
      });
    }

    if (!this.artworkUnsub) {
      musicArtworkManager.ensureHooksWired();
      this.artworkUnsub = musicArtworkManager.subscribe(() => {
        if (this.state.currentTrack) {
          void this.refreshCoverArtForTrack(this.state.currentTrack, false);
        }
      });
    }

    if (!this.networkUnsub) {
      this.networkUnsub = connectionManager.subscribeNetworkChanges((reason) => {
        this.recordDiagnostic(reason === 'offline' ? 'Network went offline' : 'Network route changed');
        // Offline playback MUST continue completely uninterrupted across network changes!
        if (this.state.playingOffline) return;
        if (reason !== 'offline') {
          this.streamFailoverAttempt = null;
          this.nativeRenewalAttempt = null;
        }
      });
    }

    if (!this.audioHooksWired) {
      this.audioHooksWired = true;
      audioCoordinator.registerMusicHooks({
        isPlaying: () => this.state.playing,
        pauseForAlert: () => {
          if (getNativeMediaPlugin()) return;
          void this.pause();
          this.alertResumeIntent = this.transportIntent;
        },
        setDuckFactor: (factor: number) => {
          if (getNativeMediaPlugin()) return;
          this.state.duckFactor = Math.max(0.05, Math.min(1, factor));
          this.applyVolumeToBackend();
          this.emit();
        },
        fadeOutForAlert: (durationMs = 1400) => {
          if (getNativeMediaPlugin()) return;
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
                this.alertResumeIntent = this.transportIntent;
              }
            }, 80);
          } else {
            void this.pause();
          }
        },
        resumeAfterAlert: () => {
          if (getNativeMediaPlugin()) return;
          if (this.fadeTimerId !== null && typeof window !== 'undefined') {
            window.clearInterval(this.fadeTimerId);
            this.fadeTimerId = null;
          }
          this.state.duckFactor = 1.0;
          this.applyVolumeToBackend();
          if (this.alertResumeIntent === this.transportIntent) void this.play();
          this.alertResumeIntent = null;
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
          void this.handleNativePlaybackError(ev);
        });
        void native.addListener('mediaAction', (ev) => {
          if (ev.action === 'open_notification') {
            window.dispatchEvent(new Event('planaday:open-music-notification'));
            return;
          }
          if (native.readPlaybackJournal) void this.ingestNativeBackgroundTelemetry();
          else void this.handleNativeCustomAction(String(ev.action || ''));
        });
      }
      if (typeof window !== 'undefined' && this.nativePollTimer === null) {
        this.nativePollTimer = window.setInterval(() => {
          if (document.hidden) return;
          if (native.readPlaybackJournal && Date.now() - this.lastNativeJournalPoll >= 15_000) {
            void this.ingestNativeBackgroundTelemetry();
          }
          if (!this.state.playing) return;
          const operation = this.queueOpSeq;
          const seek = this.seekIntent;
          void native.getState().then((st) => {
            if (operation !== this.queueOpSeq || seek !== this.seekIntent || this.pendingNativeLoad !== null) return;
            if (st.profileScope && st.profileScope !== this.profileScope) return;
            if (st.trackId && this.nativeQueueIndex(st) !== this.state.currentIndex) return;
            if (typeof st.positionMs === 'number') {
              this.state.positionSec = st.positionMs / 1000;
              if (typeof st.durationMs === 'number' && st.durationMs > 0) {
                this.state.durationSec = st.durationMs / 1000;
              }
              if (!native.readPlaybackJournal) musicAnalytics.onProgressTick(this.state.positionSec, this.state.durationSec);
              this.maybeScrobbleCurrentTrack(st.sessionId, st.listenedSec);
              this.persistStateThrottled();
              this.emit(true);
            }
          }).catch(() => undefined);
        }, 1000);
      }
    }
  }

  private nativeQueueIndex(ev: NativeTrackIdentity): number {
    const queue = this.state.queue;
    if (ev.queueEntryId) return queue.findIndex((track) => track.queueEntryId === ev.queueEntryId);
    const matches = (track: NavidromeTrack | undefined) => Boolean(track && (!ev.trackId || track.id === ev.trackId) &&
      (!ev.serverId || track.serverId === ev.serverId));
    for (const index of [ev.queueIndex, ev.currentIndex, this.state.currentIndex]) {
      if (typeof index === 'number' && matches(queue[index])) return index;
    }
    return ev.trackId ? queue.findIndex(matches) : -1;
  }

  private replayQueue(index: number, autoPlay: boolean, positionSec: number, preserveRenewalAttempt = false) {
    return this.playQueue(this.state.queue, index, autoPlay, {
      startPositionSec: positionSec,
      playlistId: this.state.activePlaylistId,
      playlistName: this.state.activePlaylistName,
      queueSource: this.state.activeQueueSource,
      radioSeed: this.state.activeRadioSeed,
      shuffleActive: this.state.shuffle,
      shuffleScopeKey: this.activeShuffleScopeKey,
      unshuffledSource: this.unshuffledQueue,
      preserveRenewalAttempt,
    });
  }

  public async playQueuedTrack(index: number): Promise<void> {
    if (!this.state.queue[index]) return;
    await this.replayQueue(index, true, 0);
  }

  private resumePositionSec(): number {
    const { positionSec, durationSec } = this.state;
    return durationSec > 0 && positionSec >= durationSec ? 0 : positionSec;
  }

  private async handleNativePlaybackError(event: Record<string, unknown>) {
    const scope = this.profileScope;
    if (this.pendingNativeLoad !== null || (event.profileScope && event.profileScope !== scope)) return;
    const position = typeof event.positionMs === 'number' ? event.positionMs / 1000 : this.state.positionSec;
    const track = this.state.currentTrack;
    if (event.queueEntryId && event.queueEntryId !== track?.queueEntryId) return;
    if (event.trackId && (event.trackId !== track?.id || (event.serverId && event.serverId !== track?.serverId))) return;
    this.state.positionSec = position;
    this.state.playing = false;
    this.nativeNeedsReload = true;
    const server = this.getServerForTrack(track);
    const attemptKey = track ? `${scope}:${track.queueEntryId ?? track.id}` : '';
    const ioFailure = typeof event.code === 'string' && event.code.startsWith('ERROR_CODE_IO_');
    this.recordDiagnostic(ioFailure ? 'Native stream or file I/O error' : 'Native playback or decoder error');
    const retry = (ioFailure || event.offline) && event.playWhenReady && server && track &&
      attemptKey !== this.nativeRenewalAttempt;
    this.state.buffering = Boolean(retry);
    this.state.error = retry ? null : 'Audio could not continue. Playback position was kept.';
    this.emit();
    if (retry) {
      this.nativeRenewalAttempt = attemptKey;
      const operation = this.queueOpSeq;
      const intent = this.transportIntent;
      const profile = buildNavidromeServiceProfile(server, this.activeSettings ?? {});
      const prevUrl = connectionManager.getActiveEndpointUrl(makeServiceId('navidrome', server.id));
      if (prevUrl && ioFailure && !event.offline) {
        connectionManager.recordRequestFailure(profile, prevUrl, { reason: 'Native audio connection interrupted' });
      }
      invalidateNavidromeUrlCaches(server.id);
      if (!event.offline) await navidromeCall(server, 'ping', {}, { settings: this.activeSettings }).catch(() => undefined);
      const resolved = await this.resolvePlayableUriForTrack(track, Boolean(event.offline)).catch(() => ({ uri: '', offline: false }));
      if (scope !== this.profileScope || operation !== this.queueOpSeq ||
          track.queueEntryId !== this.state.currentTrack?.queueEntryId) return;
      const native = getNativeMediaPlugin();
      if (resolved.uri && track.queueEntryId && native?.replaceCurrentSource) {
        const result = await native.replaceCurrentSource({
          entryId: track.queueEntryId, uri: resolved.uri, offline: resolved.offline,
          positionMs: Math.round(this.state.positionSec * 1000),
          play: intent === this.transportIntent && Boolean(event.playWhenReady),
        }).catch(() => null);
        if (scope !== this.profileScope || operation !== this.queueOpSeq) return;
        if (result?.ok) {
          this.nativeNeedsReload = false;
          return;
        }
      }
      this.state.buffering = false;
      this.state.error = event.offline ? 'The downloaded file could not be played. Check the download or retry online.'
        : 'The stream could not reconnect. Tap Play to retry from this position.';
      this.emit();
    }
  }

  private handleNativeStateEvent(ev: Record<string, unknown>): void {
    if (ev.profileScope && ev.profileScope !== this.profileScope) return;
    if (this.pendingNativeLoad !== null) return;
    const idx = this.nativeQueueIndex(ev as NativeTrackIdentity);
    if (ev.trackId && idx < 0) return;
    const track = idx >= 0 && idx < this.state.queue.length ? this.state.queue[idx] : this.state.currentTrack;
    const previous = this.state.currentTrack;
    const playing = Boolean(ev.playing);
    const buffering = Boolean(ev.buffering);
    const ended = Boolean(ev.ended);
    const transitionReason = typeof ev.transitionReason === 'string' ? ev.transitionReason : '';
    if (typeof ev.transportReason === 'string' && ev.transportReason !== this.lastNativeTransportReason) {
      this.lastNativeTransportReason = ev.transportReason;
      if (ev.transportReason === 'audio_focus') this.recordDiagnostic('Android audio focus interrupted playback');
      if (ev.transportReason === 'output_disconnected') this.recordDiagnostic('Android audio output disconnected');
    }

    if (buffering && !this.state.buffering && ev.playWhenReady) this.recordDiagnostic('Native player buffering');
    this.state.playing = playing;
    this.state.buffering = buffering && Boolean(ev.playWhenReady);
    if (typeof ev.playWhenReady === 'boolean') this.wantsPlayback = ev.playWhenReady;
    this.state.currentIndex = idx;
    if (previous?.queueEntryId !== track?.queueEntryId) this.clearDisplayedArtwork();
    this.state.currentTrack = track;
    if (typeof ev.offline === 'boolean') this.state.playingOffline = ev.offline;
    if (typeof ev.positionMs === 'number') this.state.positionSec = ev.positionMs / 1000;
    if (typeof ev.durationMs === 'number' && ev.durationMs > 0) this.state.durationSec = ev.durationMs / 1000;
    if (typeof ev.codecInfo === 'string' && ev.codecInfo) {
      this.state.pipelineInfo = formatTrackPipelineInfo(track, this.state.playingOffline, this.activeSettings?.musicConfig, ev.codecInfo);
    }

    const legacyAnalytics = !getNativeMediaPlugin()?.readPlaybackJournal;
    if (track && (previous?.queueEntryId !== track.queueEntryId || previous?.id !== track.id || previous.serverId !== track.serverId)) {
      const endReason: 'auto_ended' | 'manual_skip' | 'replaced' =
        transitionReason === 'auto' || transitionReason === 'repeat'
          ? 'auto_ended'
          : this.pendingNativeTrackReason ?? (transitionReason === 'seek' ? 'manual_skip' : 'auto_ended');
      this.pendingNativeTrackReason = null;

      void this.refreshCoverArtForTrack(track);
      void this.syncNativeCustomActions(track);
      if (legacyAnalytics) void musicAnalytics.startTrackSession({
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
    } else if (ended && legacyAnalytics) {
      void musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), this.state.durationSec);
    } else if (legacyAnalytics) {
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
      // Prompt 1.8: recorded durably first; music sync retries Navidrome when it is unreachable right now.
      await musicRatings.setFavorite(this.profileScope, track, nextStar, { server: srv, settings: this.activeSettings }).catch(() => null);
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
    if (!native?.updateTrackActions || !track || track.queueEntryId !== this.state.currentTrack?.queueEntryId) return;
    const halfStars = musicRatings.getCachedHalfStars(this.profileScope, track.serverId, track.id);
    await native
      .updateTrackActions({
        profileScope: this.profileScope,
        serverId: track.serverId,
        trackId: track.id,
        starred: Boolean(track.starred),
        ratingHalfStars: halfStars,
        actions: this.activeSettings?.musicConfig?.mediaNotificationActions ?? ['favorite', 'rate_down', 'rate_up', 'quick_rate'],
      })
      .catch(() => undefined);
  }

  private async ingestNativeBackgroundTelemetry(): Promise<void> {
    const native = getNativeMediaPlugin();
    const profileScope = this.profileScope;
    this.lastNativeJournalPoll = Date.now();
    if (native?.readPlaybackJournal && native.acknowledgePlaybackJournal) {
      const previous = this.drainingNativeJournal.get(profileScope);
      if (previous) return previous;
      const drain = this.drainNativePlaybackJournal(native, profileScope).catch(() => undefined).finally(() => {
        this.drainingNativeJournal.delete(profileScope);
      });
      this.drainingNativeJournal.set(profileScope, drain);
      return drain;
    }
    if (!native?.consumeBackgroundTelemetry) return;
    try {
      const res = await native.consumeBackgroundTelemetry();
      if (profileScope !== this.profileScope) return;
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

  private lastNativeJournalPoll = 0;

  private async drainNativePlaybackJournal(native: NativeMediaPlugin, profileScope: string): Promise<void> {
    while (profileScope === this.profileScope) {
      const { events } = await native.readPlaybackJournal!({ profileScope });
      const ids: string[] = [];
      for (const event of events) {
        if (profileScope !== this.profileScope) break;
        if (!event.id || !event.serverId || !event.trackId) continue;
        const track: NavidromeTrack = {
          serverId: event.serverId, id: event.trackId, title: event.title, artist: event.artist, album: event.album,
          albumId: event.albumId || undefined, artistId: event.artistId || undefined, albumArtist: event.albumArtist || undefined,
          durationSec: event.durationSec, genre: event.genre || undefined, year: event.year || undefined,
          artistCreditDisplay: event.artistCreditDisplay || undefined,
        };
        if (event.artistCreditPayload) {
          try { track.artistCredits = readArtistCredits(JSON.parse(event.artistCreditPayload)); }
          catch { /* Historical journal rows can still be read using their original credit. */ }
        }
        const current = this.state.currentTrack;
        const isCurrent = current?.serverId === track.serverId && current.id === track.id;
        const server = this.getServerForTrack(track);
        try {
          if (event.kind === 'listening') {
            await musicAnalytics.ingestNativeBackgroundEvent({
              sessionId: event.id, profileScope, track, listenedSec: event.listenedSec ?? 0, segments: event.segments,
              completed: Boolean(event.completed), manualSkip: Boolean(event.manualSkip),
              offline: Boolean(event.offline), interrupted: event.interrupted, isRepeat: event.isRepeat,
              startedAtIso: new Date(event.startedAtMs ?? Date.now()).toISOString(),
              endedAtIso: new Date(event.endedAtMs ?? Date.now()).toISOString(),
              playlistName: event.playlistName || undefined, playlistId: event.playlistId || undefined,
              queueSource: event.queueSource || undefined,
            });
            // Pre-upgrade journals may already have been scrobbled by the old in-memory sender.
            if (profileScope === this.profileScope && event.providerScrobbleReceipt === true) {
              this.scrobbleSession(profileScope, track, event.id, event.listenedSec ?? 0, track.durationSec);
            }
          } else if (event.kind === 'rating' && typeof event.halfStars === 'number') {
            await musicRatings.setRating(profileScope, track, event.halfStars, {
              source: 'media_notification', deliveryId: event.id,
              allowHalfStarMinimum: this.activeSettings?.musicConfig?.allowHalfStarMinimum,
              syncToNavidrome: this.activeSettings?.musicConfig?.syncRatingsToNavidrome,
              server, settings: this.activeSettings,
            });
          } else if (event.kind === 'favorite') {
            // Prompt 1.8: the journal entry is consumed once Planaday has recorded the change durably (in order).
            // Music sync replays it to Navidrome and to other devices if Navidrome is unreachable right now.
            await musicRatings.setFavorite(profileScope, track, Boolean(event.starred), { server, settings: this.activeSettings });
            if (profileScope === this.profileScope && this.state.currentTrack?.serverId === track.serverId &&
                this.state.currentTrack.id === track.id) this.updateCurrentTrackMeta({ starred: event.starred });
          } else if (event.kind === 'quick_rate') {
            if (!isCurrent) { ids.push(event.id); continue; }
            if (document.visibilityState !== 'visible') continue;
            this.state.quickRateOpen = true;
            this.emit();
          } else continue;
          ids.push(event.id);
        } catch {
          // Retain the event so the next drain can retry after storage or connection recovery.
        }
      }
      if (!ids.length) return;
      const receipt = await native.acknowledgePlaybackJournal!({ profileScope, ids });
      if (!receipt.ok || events.length < 100) return;
    }
  }

  /**
   * Reconnects to an already-running native Media3 session when reopening/foregrounding Planaday.
   */
  public async syncFromLiveNativeSession(): Promise<boolean> {
    const native = getNativeMediaPlugin();
    if (!native) return false;
    const scope = this.profileScope;
    const operation = this.queueOpSeq;
    void this.ingestNativeBackgroundTelemetry();
    try {
      const st = await native.getState();
      if (scope !== this.profileScope || operation !== this.queueOpSeq || this.pendingNativeLoad !== null ||
          (st.profileScope && st.profileScope !== scope)) return false;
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
      const index = this.nativeQueueIndex(st);
      if (index >= 0) {
        this.state.currentIndex = index;
        this.state.currentTrack = this.state.queue[index];
      } else if (st.trackId) {
        return false;
      }
      this.state.playing = Boolean(st.playing);
      this.state.buffering = Boolean(st.buffering);
      if (typeof st.offline === 'boolean') this.state.playingOffline = st.offline;
      if (typeof st.positionMs === 'number') this.state.positionSec = st.positionMs / 1000;
      if (typeof st.durationMs === 'number' && st.durationMs > 0) this.state.durationSec = st.durationMs / 1000;
      this.wantsPlayback = Boolean(st.playWhenReady);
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
    const operation = this.queueOpSeq;
    try {
      const [saved, cursor] = await Promise.all([
        this.queueStore.load(`player_state_${profileScope}`),
        getNativeMediaPlugin()?.readPlaybackCursor?.({ profileScope }).catch(() => null),
      ]);
      if (profileScope !== this.profileScope || operation !== this.queueOpSeq) return;
      this.readyQueueScope = profileScope;
      if (saved) {
        const legacy = saved.queue || [];
        this.state.queue = legacy.map(track => track.queueEntryId ? track : newQueueEntry(track));
        this.unshuffledQueue = saved.unshuffledQueue?.length
          ? matchQueueEntries(saved.unshuffledQueue, this.state.queue) : this.state.queue;
        this.state.currentIndex = saved.currentIndex ?? -1;
        const nativeIndex = cursor?.entryId && (cursor.savedAtMs ?? 0) > Date.parse(saved.updatedAt)
          ? this.state.queue.findIndex(track => track.queueEntryId === cursor.entryId) : -1;
        if (nativeIndex >= 0) this.state.currentIndex = nativeIndex;
        this.state.currentTrack =
          this.state.currentIndex >= 0 && this.state.currentIndex < this.state.queue.length
            ? this.state.queue[this.state.currentIndex]
            : null;
        this.state.positionSec = Math.max(0, nativeIndex >= 0 ? (cursor?.positionMs ?? 0) / 1000 : saved.positionSec || 0);
        this.state.durationSec = this.state.currentTrack?.durationSec || 0;
        this.state.shuffle = Boolean(saved.shuffle);
        if (saved.shuffleMode) this.state.shuffleMode = saved.shuffleMode;
        this.state.repeatMode = saved.repeatMode || 'off';
        this.state.volume = typeof saved.volume === 'number' ? saved.volume : 0.9;
        this.state.speed = typeof saved.speed === 'number' ? saved.speed : 1.0;
        this.state.activePlaylistId = saved.activePlaylistId ?? null;
        this.state.activePlaylistName = saved.activePlaylistName ?? null;
        this.state.activeQueueSource = saved.queueSource ?? null;
        this.activeShuffleScopeKey = saved.shuffleScopeKey ?? null;
        this.state.activeServerId = saved.serverId ?? this.state.activeServerId;
        this.state.activeRadioSeed = (saved.radioSeed as RadioSeed | null) ?? null;
        this.state.playing = false;
        this.state.buffering = false;

        if (this.state.currentTrack) {
          const offlineRec = await offlineMusicManager
            .getOfflineRecord(profileScope, this.state.currentTrack.serverId, this.state.currentTrack.id)
            .catch(() => null);
          if (profileScope !== this.profileScope || operation !== this.queueOpSeq) return;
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
      if (profileScope === this.profileScope && operation === this.queueOpSeq) {
        this.state.error = 'Could not restore the saved playback queue.';
        this.emit();
      }
    }
  }

  private persistStateThrottled() {
    const now = Date.now();
    if (now - this.lastPersistMs < 8_000) return;
    this.persistStateNow();
  }

  private persistStateNow() {
    const scope = this.profileScope;
    if (this.readyQueueScope !== scope && this.state.queue.length === 0) return;
    this.lastPersistMs = Date.now();
    void this.queueStore
      .save({
        id: `player_state_${scope}`,
        serverId: this.state.activeServerId ?? this.activeServer?.id ?? null,
        streamQuality: this.activeSettings?.musicConfig?.streamQuality ?? 'original',
        shuffleMode: this.state.shuffleMode,
        currentIndex: this.state.currentIndex,
        positionSec: Math.max(0, this.state.positionSec),
        shuffle: this.state.shuffle,
        repeatMode: this.state.repeatMode,
        volume: this.state.volume,
        speed: this.state.speed,
        activePlaylistId: this.state.activePlaylistId,
        activePlaylistName: this.state.activePlaylistName,
        queueSource: this.state.activeQueueSource,
        shuffleScopeKey: this.activeShuffleScopeKey,
        radioSeed: this.state.activeRadioSeed,
        wasPlaying: this.state.playing,
        updatedAt: new Date().toISOString(),
      }, this.state.queue, this.unshuffledQueue)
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
        if (!this.webTrackEntry || this.webTrackEntry !== this.state.currentTrack?.queueEntryId || el.seeking) return;
        this.state.positionSec = el.currentTime || 0;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          this.state.durationSec = el.duration;
        }
        musicAnalytics.onProgressTick(this.state.positionSec, this.state.durationSec);
        this.maybeScrobbleCurrentTrack();
        this.persistStateThrottled();
        this.emit(true);
      });
      el.addEventListener('playing', () => {
        if (!this.wantsPlayback || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) {
          el.pause();
          return;
        }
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
        if (!this.wantsPlayback || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
        if (!this.state.buffering) this.recordDiagnostic('Browser player buffering');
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
        if (!el.paused || !this.webTrackEntry || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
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
        if (!el.ended || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
        void this.handleTrackEnded();
      });
      el.addEventListener('error', () => {
        if (!this.webTrackEntry || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
        const track = this.state.currentTrack;
        const key = track ? `${track.serverId}:${track.id}` : null;
        const currentSrc = el.currentSrc || el.src || '';
        // A decode error is a problem with the file, not with the server address, so it never counts against the route.
        const endpointSuspect = el.error?.code === 2;
        this.recordDiagnostic(endpointSuspect ? 'Browser network read error' : 'Browser audio source or decoder error');
        if (this.state.playingOffline && track && this.failedProxyTrack !== key && this.getServerForTrack(track) &&
            navigator.onLine) {
          this.failedProxyTrack = key;
          void this.loadWebTrackAtIndex(this.state.currentIndex, this.wantsPlayback, this.state.positionSec, true, 'replaced', true);
          return;
        }
        if (!endpointSuspect && !/\/api\/navidrome\/media\//.test(currentSrc)) {
          this.state.error = this.state.playingOffline
            ? 'The downloaded file could not be played. Retry online or check this download.'
            : 'This stream could not be decoded. Try another format or an available download.';
          this.state.playing = this.state.buffering = false;
          this.emit();
          return;
        }
        if (key && !this.state.playingOffline && this.failedProxyTrack !== key && /\/api\/navidrome\/media\//.test(currentSrc)) {
          this.failedProxyTrack = key;
          void this.recoverStreamOnAlternateEndpoint(track!, key, this.state.positionSec, endpointSuspect);
          return;
        }
        if (key && !this.state.playingOffline && this.streamFailoverAttempt !== key) {
          this.streamFailoverAttempt = key;
          void this.recoverStreamOnAlternateEndpoint(track!, key, this.state.positionSec, endpointSuspect);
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

  private updateBrowserMediaSessionMetadata(track: NavidromeTrack, coverUrl: string, resolved?: ResolvedArtwork | null) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      // Prefer durable loopback URL on Windows/Electron when available for reliable SMTC artwork display
      const candidate =
        resolved?.nativeFileUri && /^https?:\/\//i.test(resolved.nativeFileUri)
          ? resolved.nativeFileUri
          : coverUrl;
      const url = candidate ? new URL(candidate, window.location.href) : null;
      const sessionSrc = url && (url.protocol === 'blob:' || url.protocol === 'data:' ||
        (url.origin === window.location.origin && url.pathname.startsWith('/offline-artwork/'))) ? candidate : '';
      const mimeType = resolved?.mimeType || 'image/jpeg';
      const sizes = resolved && resolved.width > 0 && resolved.height > 0 ? `${resolved.width}x${resolved.height}` : '512x512';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: sessionSrc ? [{ src: sessionSrc, sizes, type: mimeType }] : [],
      });
    } catch {
      // ignore
    }
  }

  private async resolvePlayableUriForTrack(track: NavidromeTrack, skipOffline = false): Promise<{ uri: string; offline: boolean }> {
    const profileScope = this.profileScope;
    const srv = this.getServerForTrack(track);
    const settings = this.activeSettings;
    const offlineUri = skipOffline ? '' : await offlineMusicManager.resolveOfflinePlayableUrl(profileScope, track.serverId, track.id);
    if (offlineUri && (this.activeSettings?.musicConfig?.playbackSource !== 'prefer_stream' || (typeof navigator !== 'undefined' && !navigator.onLine))) {
      return { uri: offlineUri, offline: true };
    }
    if (!srv) {
      return { uri: offlineUri || '', offline: Boolean(offlineUri) };
    }
    const quality = settings?.musicConfig?.streamQuality ?? 'original';
    const q = getStreamQualityParams(quality);
    const url = await resolveNavidromeMediaUrl(
      srv,
      'stream',
      quality === 'original' ? { id: track.id, format: 'raw' } : { id: track.id, maxBitRate: q.maxBitRate, format: q.format },
      { settings }
    );
    if (url && offlineUri?.startsWith('blob:')) URL.revokeObjectURL(offlineUri);
    return url ? { uri: url, offline: false } : { uri: offlineUri || '', offline: Boolean(offlineUri) };
  }

  private async resolveNativePayload(track: NavidromeTrack, queueIndex = -1): Promise<{ payload: NativeMediaItemPayload | null; offline: boolean }> {
    const profileScope = this.profileScope;
    const playlistId = this.state.activePlaylistId ?? undefined;
    const playlistName = this.state.activePlaylistName ?? undefined;
    const queueSource = this.state.activeQueueSource ?? undefined;
    const resolved = await this.resolvePlayableUriForTrack(track);
    if (profileScope !== this.profileScope || !resolved.uri) return { payload: null, offline: resolved.offline };
    return {
      offline: resolved.offline,
      payload: {
        id: track.id,
        queueEntryId: track.queueEntryId,
        profileScope,
        serverId: track.serverId,
        queueIndex,
        uri: resolved.uri,
        title: track.title,
        artist: track.artist,
        album: track.album,
        offline: resolved.offline,
        gainScale: computeReplayGainLinear(track, this.activeSettings?.musicConfig?.replayGainMode ?? 'track',
          Boolean(this.activeSettings?.musicConfig?.normalizeVolume)),
        durationSec: track.durationSec || 0,
        starred: track.starred,
        ratingHalfStars: musicRatings.getCachedHalfStars(profileScope, track.serverId, track.id),
        albumArtist: track.albumArtist,
        albumId: track.albumId,
        artistId: track.artistId,
        artistCreditPayload: track.artistCredits?.length ? JSON.stringify(track.artistCredits) : undefined,
        artistCreditDisplay: track.artistCreditDisplay,
        genre: track.genre,
        year: track.year,
        playlistId,
        playlistName,
        queueSource,
      },
    };
  }

  public async refreshCurrentArtwork(forceRefresh = false): Promise<string> {
    if (!this.state.currentTrack) return '';
    return this.refreshCoverArtForTrack(this.state.currentTrack, forceRefresh);
  }

  private async refreshCoverArtForTrack(track: NavidromeTrack, forceRefresh = false): Promise<string> {
    const scope = this.profileScope;
    const reqSeq = ++this.coverRequestSeq;
    const srv = this.getServerForTrack(track);

    // Prevent displaying a previous track's cover while resolving a newly selected track
    const resolved = await musicArtworkManager
      .resolveArtwork(
        trackToArtworkTarget(track, {
          profileScope: scope,
          server: srv,
          variant: 'full',
          settings: this.activeSettings,
          allowRemoteFetch: true,
          forceRefresh,
        })
      )
      .catch(() => null);

    // Discard stale asynchronous artwork responses after rapid track switches!
    if (
      reqSeq !== this.coverRequestSeq ||
      scope !== this.profileScope ||
      this.state.currentTrack?.id !== track.id ||
      this.state.currentTrack.serverId !== track.serverId
    ) {
      return '';
    }

    const url = resolved?.webUrl || '';
    const changed =
      this.state.currentCoverUrl !== url ||
      this.state.currentArtwork?.revision !== resolved?.revision ||
      this.state.currentArtworkStatus !== (resolved?.status ?? 'missing') ||
      this.state.currentArtworkSource !== (resolved?.source ?? 'placeholder');

    this.state.currentCoverUrl = url;
    this.state.currentArtwork = resolved;
    this.state.currentArtworkStatus = resolved?.status ?? 'missing';
    this.state.currentArtworkSource = resolved?.source ?? 'placeholder';
    this.updateBrowserMediaSessionMetadata(track, url, resolved);

    // Keep native Android Media3 / lock-screen / notification artwork synchronized in place
    // WITHOUT restarting audio or clearing the queue!
    const native = getNativeMediaPlugin();
    if (native?.updateTrackArtwork && resolved) {
      const nativeFileUri = resolved.nativeFileUri?.startsWith('file://') ? resolved.nativeFileUri : '';
      if (nativeFileUri || resolved.source === 'placeholder') {
        void native
          .updateTrackArtwork({
            profileScope: scope,
            serverId: track.serverId,
            trackId: track.id,
            albumId: track.albumId,
            artworkFileUri: nativeFileUri,
          })
          .catch(() => undefined);
      }
    }

    if (changed) this.emit();
    return url;
  }

  /**
   * Resolves the selected track first and fills the native queue in the background.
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
      preserveRenewalAttempt?: boolean;
    } = {}
  ): Promise<void> {
    if (!tracks.length) return;
    this.ensureCoordinatorHooks();
    const opSeq = ++this.queueOpSeq;
    this.transportIntent++;
    this.wantsPlayback = autoPlay;
    if (!opts.preserveRenewalAttempt) this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
    const startPositionSec = Math.max(0, opts.startPositionSec ?? 0);

    if (tracks !== this.state.queue) this.state.queue = tracks.map(newQueueEntry);
    tracks = this.state.queue;
    if (!opts.unshuffledSource) this.unshuffledQueue = this.state.queue;
    else if (opts.unshuffledSource !== this.unshuffledQueue) {
      this.unshuffledQueue = matchQueueEntries(opts.unshuffledSource.map(item => ({ ...item, queueEntryId: undefined })), tracks);
    }
    const leadTrack = tracks[safeIdx];
    this.state.currentIndex = safeIdx;
    if (this.state.currentTrack?.queueEntryId !== leadTrack.queueEntryId) this.clearDisplayedArtwork();
    this.state.currentTrack = leadTrack;
    this.state.playing = false;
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
    this.readyQueueScope = this.profileScope;
    this.persistStateNow();
    this.emit();

    const native = getNativeMediaPlugin();
    if (native) {
      this.pendingNativeLoad = opSeq;
      void native.pause().catch(() => undefined);
      if (this.htmlAudio) {
        try { this.htmlAudio.pause(); } catch { /* ignore */ }
      }

      const { payload, offline: leadOffline } = await this.resolveNativePayload(leadTrack, safeIdx)
        .catch(() => ({ payload: null, offline: false }));
      if (opSeq !== this.queueOpSeq) return;
      if (!payload) {
        this.pendingNativeLoad = null;
        this.state.error = 'No playable online or offline source is available for the selected track.';
        this.state.playing = false;
        this.state.buffering = false;
        this.emit();
        return;
      }

      this.state.playingOffline = leadOffline;
      this.state.pipelineInfo = formatTrackPipelineInfo(leadTrack, leadOffline, this.activeSettings?.musicConfig);
      try {
        const appliedSeek = this.seekIntent;
        const appliedIntent = this.transportIntent;
        const result = await native.setQueue({
          items: [payload],
          startIndex: 0,
          startPositionMs: Math.round(this.state.positionSec * 1000),
          autoPlay: this.wantsPlayback,
          volume: this.state.volume * this.state.duckFactor,
          playbackSpeed: this.state.speed,
          repeatMode: this.state.repeatMode,
          revision: opSeq,
          order: this.getQueueEntryOrder(),
        });
        if (opSeq !== this.queueOpSeq) return;
        if (!result.ok) throw new Error('Native Android Media3 did not load the playback queue.');
        if (appliedSeek !== this.seekIntent) {
          await native.seekTo({ positionMs: Math.round(this.state.positionSec * 1000) });
        }
        if (opSeq !== this.queueOpSeq) return;
        if (appliedIntent !== this.transportIntent && this.wantsPlayback) await native.play();
        const nativeState = await native.getState().catch(() => null);
        if (opSeq !== this.queueOpSeq) return;
        this.pendingNativeLoad = null;
        this.syncNativeQueueOrder();
        this.applyVolumeToBackend();
        if (this.state.speed !== 1.0) void native.setPlaybackSpeed({ speed: this.state.speed }).catch(() => undefined);
        if (this.state.repeatMode !== 'off') void native.setRepeatMode({ mode: this.state.repeatMode }).catch(() => undefined);
        this.state.playing = this.wantsPlayback && Boolean(nativeState?.playing);
        this.state.buffering = this.wantsPlayback && Boolean(!nativeState?.ended && !this.state.playing && (nativeState?.playWhenReady ?? autoPlay));
        void this.refreshCoverArtForTrack(leadTrack);
        void this.syncNativeCustomActions(leadTrack);
        if (!native.readPlaybackJournal) void musicAnalytics.startTrackSession({
          profileScope: this.profileScope,
          track: leadTrack,
          offline: leadOffline,
          startPositionSec,
          playing: this.state.playing,
          speed: this.state.speed,
          playlistId: this.state.activePlaylistId ?? undefined,
          playlistName: this.state.activePlaylistName ?? undefined,
          queueSource: this.state.activeQueueSource ?? undefined,
          source: 'planaday_android_media3',
          previousEndReason: 'replaced',
        });
        this.persistStateNow();
        this.emit();
        if (nativeState?.errorCode) {
          void this.handleNativePlaybackError({ ...nativeState, code: nativeState.errorCode });
        }

        // Progressively hydrate remaining tracks in background without blocking initial audio start!
        if (native.appendQueueItems && this.state.queue.length > 1) {
          const index = this.state.queue.findIndex(track => track.queueEntryId === leadTrack.queueEntryId);
          if (index >= 0) void this.hydrateRemainingNativeQueue(opSeq, this.state.queue, index, index + 1).catch(() => undefined);
        }
      } catch {
        if (opSeq !== this.queueOpSeq) return;
        this.pendingNativeLoad = null;
        this.state.error = 'Native Android Media3 failed to start playback.';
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
      const resolved = await mapWithConcurrency(chunk, 6, (t, i) => this.resolveNativePayload(t, cursor + i));
      if (opSeq !== this.queueOpSeq) return;
      const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
      await this.appendNativeQueueItems(opSeq, items);
    }

    // 2. Prepend tracks before safeIdx so Previous button works seamlessly too
    for (let end = safeIdx; end > 0; end -= 15) {
      if (opSeq !== this.queueOpSeq) return;
      const start = Math.max(0, end - 15);
      const beforeSlice = tracks.slice(start, end);
      const resolved = await mapWithConcurrency(beforeSlice, 6, (t, i) => this.resolveNativePayload(t, start + i));
      if (opSeq !== this.queueOpSeq) return;
      const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
      await this.appendNativeQueueItems(opSeq, items);
    }
  }

  private getQueueEntryOrder(): string[] {
    return this.state.queue.flatMap(item => item.queueEntryId ? [item.queueEntryId] : []);
  }

  private async appendNativeQueueItems(revision: number, items: NativeMediaItemPayload[]) {
    if (revision !== this.queueOpSeq || !items.length) return;
    await getNativeMediaPlugin()?.appendQueueItems?.({ items, revision }).catch(() => undefined);
  }

  private async recoverStreamOnAlternateEndpoint(
    track: NavidromeTrack,
    attemptKey: string,
    resumeSec: number,
    endpointSuspect = true
  ): Promise<boolean> {
    const server = this.getServerForTrack(track);
    if (!server) return false;
    const opSeq = this.queueOpSeq;
    // next(), previous() and a new selection load another track through loadWebTrackAtIndex, which bumps this.
    const loadSeq = this.webLoadSequence;
    const scope = this.profileScope;
    const profile = buildNavidromeServiceProfile(server, this.activeSettings ?? {});
    const failingUrl = connectionManager.getActiveEndpointUrl(makeServiceId('navidrome', server.id));
    if (failingUrl && endpointSuspect) {
      connectionManager.recordRequestFailure(profile, failingUrl, {
        reason: 'Audio stream interrupted — checking alternate verified endpoint',
      });
    }
    invalidateNavidromeUrlCaches(server.id);
    this.state.buffering = this.wantsPlayback;
    this.state.error = null;
    this.emit();

    const ping = await navidromeCall(server, 'ping', {}, { settings: this.activeSettings }).catch(() => ({ ok: false }));
    if (scope !== this.profileScope || opSeq !== this.queueOpSeq) return false;
    // Independent Prompt 1.10 review: the person may have moved to another track while the ping ran. Leave that
    // playback alone rather than pausing it or reloading the failed track over it.
    const stillCurrent = loadSeq === this.webLoadSequence && this.state.currentTrack &&
      `${this.state.currentTrack.serverId}:${this.state.currentTrack.id}` === attemptKey;
    if (!stillCurrent) return false;
    if (!ping.ok) {
      this.state.error = 'Server unreachable — playback paused at current position until connection recovers.';
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return false;
    }
    // `renewing = true` keeps the listening session (no duplicate listen). Resume from the latest position, so a seek
    // made while recovery ran is kept; resumeSec is the position when the error happened.
    const latestSec = Number.isFinite(this.state.positionSec) ? this.state.positionSec : resumeSec;
    return this.loadWebTrackAtIndex(this.state.currentIndex, this.wantsPlayback, Math.max(0, latestSec), true).catch(() => false);
  }

  private async loadWebTrackAtIndex(
    index: number,
    autoPlay: boolean,
    resumeSec = 0,
    renewing = false,
    previousEndReason: 'auto_ended' | 'manual_skip' | 'replaced' = 'replaced',
    skipOffline = false
  ): Promise<boolean> {
    const track = this.state.queue[index];
    if (!track) return false;
    const sequence = ++this.webLoadSequence;
    this.wantsPlayback = autoPlay;
    this.webLoadInFlight = true;
    this.webTrackEntry = undefined;
    this.htmlAudio?.pause();
    if (!renewing) {
      musicAnalytics.cancelPendingSessionStart();
      this.failedProxyTrack = null;
      this.streamFailoverAttempt = null;
    }
    this.state.currentIndex = index;
    if (this.state.currentTrack?.queueEntryId !== track.queueEntryId) this.clearDisplayedArtwork();
    this.state.currentTrack = track;
    this.state.playing = false;
    this.state.positionSec = Math.max(0, resumeSec);
    this.state.durationSec = track.durationSec || 0;
    this.state.error = null;
    this.state.buffering = autoPlay;
    this.emit();

    if (this.activeObjectUrl) {
      try { URL.revokeObjectURL(this.activeObjectUrl); } catch { /* ignore */ }
      this.activeObjectUrl = null;
    }

    const resolved = await this.resolvePlayableUriForTrack(track, skipOffline).catch(() => ({ uri: '', offline: false }));
    if (sequence !== this.webLoadSequence) {
      if (resolved.uri.startsWith('blob:')) URL.revokeObjectURL(resolved.uri);
      return false;
    }
    if (!resolved.uri) {
      this.webLoadInFlight = false;
      this.state.error = skipOffline ? 'The downloaded file could not be played and an online stream was unavailable.'
        : 'Server unreachable and track is not downloaded for offline playback.';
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
      this.webLoadInFlight = false;
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return false;
    }

    el.addEventListener('loadedmetadata', () => {
      if (sequence !== this.webLoadSequence) return;
      const position = this.state.positionSec;
      if (position > 0) el.currentTime = Math.min(position, Number.isFinite(el.duration) ? el.duration : position);
    }, { once: true });
    el.src = resolved.uri;
    this.webTrackEntry = track.queueEntryId;
    el.playbackRate = this.state.speed;
    this.applyVolumeToBackend();

    if (!renewing) {
      void musicAnalytics.startTrackSession({
        profileScope: this.profileScope,
        track,
        offline: resolved.offline,
        startPositionSec: this.state.positionSec,
        playing: false,
        speed: this.state.speed,
        playlistId: this.state.activePlaylistId ?? undefined,
        playlistName: this.state.activePlaylistName ?? undefined,
        queueSource: this.state.activeQueueSource ?? undefined,
        source: 'planaday_web',
        previousEndReason,
      }).then(() => {
        if (sequence !== this.webLoadSequence || el.paused) return;
        musicAnalytics.onPlaybackStateChange({
          playing: this.state.playing,
          buffering: this.state.buffering,
          positionSec: this.state.positionSec,
          durationSec: this.state.durationSec,
          speed: this.state.speed,
        });
      });
    }
    this.webLoadInFlight = false;
    if (this.wantsPlayback) {
      if (this.audioCtx?.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined);
      }
      try {
        await el.play();
        if (sequence !== this.webLoadSequence || !this.wantsPlayback) return false;
        this.state.playing = true;
        this.state.buffering = false;
        if (!renewing) {
          if (this.activeShuffleScopeKey) {
            void markTrackPlayedInNoRepeatDeck(this.profileScope, this.activeShuffleScopeKey, track.id);
          }
          void this.maybeExtendContinuousRadio();
        }
        this.emit();
        return true;
      } catch {
        if (sequence !== this.webLoadSequence || !this.wantsPlayback) return false;
        this.state.error = 'Audio playback could not start. Tap Play to retry.';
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
    const queueRevision = this.queueOpSeq;
    const seed = this.state.activeRadioSeed;
    this.extendingRadio = true;
    try {
      const existingIds = new Set(this.state.queue.map((t) => t.id));
      const res = await generateRadioTracks(srv, seed, {
        profileScope: this.profileScope,
        prefs: { ...(this.activeSettings?.musicConfig?.radioPrefs ?? {}), size: 20 },
        excludeTrackIds: existingIds,
        settings: this.activeSettings,
      });
      if (this.queueOpSeq === queueRevision && this.state.activeRadioSeed === seed && res.tracks.length > 0) {
        this.addToQueue(res.tracks);
      }
    } catch {
      // non-fatal background extension
    } finally {
      this.extendingRadio = false;
    }
  }

  private getNextTrackIndex(automatic = true): number {
    if (!this.state.queue.length) return -1;
    if (automatic && this.state.repeatMode === 'one') return this.state.currentIndex;
    const next = this.state.currentIndex + 1;
    if (next < this.state.queue.length) return next;
    return this.state.repeatMode === 'all' ? 0 : -1;
  }

  private async handleTrackEnded() {
    const nextIdx = this.getNextTrackIndex();
    if (nextIdx < 0) {
      void musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), this.state.durationSec);
      this.wantsPlayback = false;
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
    const intent = ++this.transportIntent;
    this.wantsPlayback = true;
    if (this.pendingNativeLoad !== null || this.webLoadInFlight) {
      this.state.buffering = true;
      this.emit();
      return;
    }
    const native = getNativeMediaPlugin();
    if (native) {
      try {
        const scope = this.profileScope;
        const st = await native.getState().catch(() => null);
        if (scope !== this.profileScope || intent !== this.transportIntent) return;
        const hasLoadedNativeQueue = !this.nativeNeedsReload && (!st?.profileScope || st.profileScope === scope) &&
          ((st?.mediaItemCount ?? 0) > 0 || Boolean(st?.trackId));
        if (!hasLoadedNativeQueue) {
          // App was restarted or native service stopped — rehydrate persisted queue at exact saved position!
          if (!this.state.queue.length || !this.state.currentTrack) {
            await this.hydratePersistedState(this.profileScope);
          }
          if (intent !== this.transportIntent) return;
          if (!this.state.queue.length || !this.state.currentTrack) {
            this.state.playing = false;
            this.state.error = 'Queue is empty — select a song, album, or playlist to play.';
            this.emit();
            return;
          }
          this.nativeRenewalAttempt = null;
          await this.replayQueue(Math.max(0, this.state.currentIndex), true, this.resumePositionSec(), true);
          return;
        }
        const res = await native.play();
        if (!res.ok) throw new Error('Native Android Media3 could not start playback.');
        const post = await native.getState().catch(() => null);
        if (intent !== this.transportIntent || scope !== this.profileScope || (post?.profileScope && post.profileScope !== scope)) return;
        this.state.playing = Boolean(post?.playing ?? res.playing);
        this.state.buffering = Boolean(!this.state.playing && !post?.ended && (post?.buffering || post?.playWhenReady));
        this.state.error = null;
        this.emit();
      } catch {
        if (intent !== this.transportIntent) return;
        this.state.playing = false;
        this.state.error = 'Unable to resume native audio playback.';
        this.emit();
      }
      return;
    }

    // Web / Desktop playback restoration after close/reopen or expired media ticket
    if (!this.state.currentTrack && this.state.queue.length === 0) {
      await this.hydratePersistedState(this.profileScope);
    }
    if (intent !== this.transportIntent) return;
    if (!this.state.currentTrack) {
      this.state.playing = false;
      this.emit();
      return;
    }
    const needsReload =
      !this.htmlAudio ||
      this.webTrackEntry !== this.state.currentTrack.queueEntryId ||
      !this.htmlAudio.src ||
      this.htmlAudio.ended ||
      Boolean(this.htmlAudio.error) ||
      this.htmlAudio.networkState === 3; // NETWORK_NO_SOURCE (expired ticket!)

    if (needsReload) {
      await this.loadWebTrackAtIndex(Math.max(0, this.state.currentIndex), true, this.resumePositionSec());
      return;
    }

    if (this.audioCtx?.state === 'suspended') {
      await this.audioCtx.resume().catch(() => undefined);
    }
    if (intent !== this.transportIntent) return;
    try {
      await this.htmlAudio!.play();
      if (intent !== this.transportIntent) return;
      this.state.playing = true;
      this.state.error = null;
      this.emit();
    } catch {
      if (intent !== this.transportIntent) return;
      // Ticket may have expired while paused — transparently renew media URL once at current position!
      const ok = await this.loadWebTrackAtIndex(Math.max(0, this.state.currentIndex), true, this.state.positionSec, true);
      if (!ok) {
        this.state.playing = false;
        this.emit();
      }
    }
  }

  public async pause(): Promise<void> {
    this.transportIntent++;
    this.wantsPlayback = false;
    const native = getNativeMediaPlugin();
    const paused = native ? native.pause().catch(() => undefined) : this.htmlAudio?.pause();
    this.state.playing = false;
    this.state.buffering = false;
    musicAnalytics.onPlaybackStateChange({
      playing: false,
      buffering: false,
      positionSec: this.state.positionSec,
      durationSec: this.state.durationSec,
    });
    this.emit();
    this.persistStateNow();
    await paused;
  }

  public async stopForAccountChange(): Promise<void> {
    this.persistStateNow();
    this.webLoadSequence++;
    this.queueOpSeq++;
    this.transportIntent++;
    this.wantsPlayback = false;
    this.pendingNativeLoad = null;
    this.webLoadInFlight = false;
    this.webTrackEntry = undefined;
    musicAnalytics.cancelPendingSessionStart();
    this.playbackDiagnostics = [];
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
    this.state = { ...this.state, queue: [], currentTrack: null, currentIndex: -1, currentCoverUrl: '',
      currentArtwork: null, currentArtworkStatus: 'missing', currentArtworkSource: 'placeholder',
      positionSec: 0, durationSec: 0, playing: false, buffering: false, playingOffline: false, activeServerId: null,
      activePlaylistId: null, activePlaylistName: null, activeQueueSource: null, activeRadioSeed: null,
      pipelineInfo: '', error: null, quickRateOpen: false, nowPlayingOpen: false };
    this.unshuffledQueue = [];
    this.activeShuffleScopeKey = null;
    this.readyQueueScope = null;
    this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    document.documentElement.removeAttribute('data-now-playing-open');
    this.hydratedScope = null;
    this.emit();
  }

  public async togglePlayPause(): Promise<void> {
    if (this.state.playing || (this.state.buffering && this.wantsPlayback)) await this.pause();
    else await this.play();
  }

  public async next(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (native) {
      const index = this.getNextTrackIndex(false);
      if (index < 0) return;
      if (this.pendingNativeLoad !== null) {
        await this.replayQueue(index, this.wantsPlayback, 0);
        return;
      }
      this.pendingNativeTrackReason = 'manual_skip';
      const operation = this.queueOpSeq;
      const result = await native.next({ entryId: this.state.queue[index]?.queueEntryId }).catch(() => null);
      if (operation === this.queueOpSeq && result && !result.ok && this.state.queue[index]) {
        await this.replayQueue(index, this.wantsPlayback || this.state.playing, 0);
      }
      return;
    }
    const idx = this.getNextTrackIndex(false);
    if (idx >= 0) {
      await this.loadWebTrackAtIndex(idx, true, 0, false, 'manual_skip');
      this.persistStateNow();
    }
  }

  public async previous(): Promise<void> {
    if (this.state.positionSec > 3.5) {
      await this.seekTo(0);
      return;
    }
    const prevIdx = this.state.currentIndex > 0
      ? this.state.currentIndex - 1
      : this.state.repeatMode === 'all' ? this.state.queue.length - 1 : this.state.currentIndex;
    const native = getNativeMediaPlugin();
    if (native) {
      if (prevIdx < 0 || prevIdx === this.state.currentIndex) {
        await this.seekTo(0);
        return;
      }
      if (this.pendingNativeLoad !== null) {
        await this.replayQueue(prevIdx, this.wantsPlayback, 0);
        return;
      }
      this.pendingNativeTrackReason = 'manual_skip';
      const operation = this.queueOpSeq;
      const result = await native.previous({ entryId: this.state.queue[prevIdx]?.queueEntryId }).catch(() => null);
      if (operation === this.queueOpSeq && result && !result.ok && this.state.queue[prevIdx]) {
        await this.replayQueue(prevIdx, this.wantsPlayback || this.state.playing, 0);
      }
      return;
    }
    if (prevIdx === this.state.currentIndex) {
      await this.seekTo(0);
      return;
    }
    if (prevIdx >= 0 && prevIdx < this.state.queue.length) {
      await this.loadWebTrackAtIndex(prevIdx, true, 0, false, 'manual_skip');
      this.persistStateNow();
    }
  }

  public async seekTo(positionSec: number): Promise<void> {
    if (!Number.isFinite(positionSec)) return;
    this.seekIntent++;
    const fromSec = this.state.positionSec;
    const clamped = Math.max(0, Math.min(this.state.durationSec || 99999, positionSec));
    musicAnalytics.onExplicitSeek(fromSec, clamped);
    this.state.positionSec = clamped;
    const native = getNativeMediaPlugin();
    if (native && this.pendingNativeLoad === null) {
      await native.seekTo({ positionMs: Math.round(clamped * 1000) }).catch(() => undefined);
    } else if (this.htmlAudio && this.webTrackEntry === this.state.currentTrack?.queueEntryId && this.htmlAudio.readyState > 0) {
      this.htmlAudio.currentTime = clamped;
    }
    this.lastProgressEmission = 0;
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
    const operation = this.queueOpSeq;
    const source = this.state.queue;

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
        if (!this.state.shuffle || this.queueOpSeq !== operation || this.state.queue !== source || !res.tracks.length) return;
        const playing = this.state.currentTrack;
        const shuffledIds = new Set(res.tracks.map(track => track.queueEntryId));
        const allEntries = [...res.tracks, ...source.filter(track => !shuffledIds.has(track.queueEntryId))];
        const queue = playing ? [playing, ...allEntries.filter(track => track.queueEntryId !== playing.queueEntryId)] : allEntries;
        this.state.queue = queue;
        this.state.currentIndex = playing ? queue.findIndex(t => t.queueEntryId === playing.queueEntryId) : 0;
        this.syncNativeQueueOrder();
        this.emit();
        this.persistStateNow();
      });
    } else if (!nextEnabled && this.unshuffledQueue.length > 0) {
      this.state.queue = [...this.unshuffledQueue];
      this.state.currentIndex = current ? this.state.queue.findIndex(t => t.queueEntryId === current.queueEntryId) : 0;
      this.syncNativeQueueOrder();
    }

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
    track = newQueueEntry(track);
    const insertAt = Math.min(this.state.queue.length, this.state.currentIndex + 1);
    const nextQ = [...this.state.queue];
    nextQ.splice(insertAt, 0, track);
    if (this.state.shuffle) {
      const original = [...this.unshuffledQueue];
      const current = this.state.currentTrack;
      const after = current ? original.findIndex(item => item.queueEntryId === current.queueEntryId) : -1;
      original.splice(after < 0 ? original.length : after + 1, 0, track);
      this.unshuffledQueue = original;
    } else this.unshuffledQueue = nextQ;
    this.state.queue = nextQ;
    this.syncNativeQueueOrder();
    this.emit();
    this.persistStateNow();
    const native = getNativeMediaPlugin();
    if (native?.appendQueueItems) {
      const operation = this.queueOpSeq;
      void this.resolveNativePayload(track, insertAt).then(({ payload }) => {
        if (payload) void this.appendNativeQueueItems(operation, [payload]);
      }).catch(() => undefined);
    }
  }

  public addToQueue(tracks: NavidromeTrack | NavidromeTrack[]): void {
    const list = (Array.isArray(tracks) ? tracks : [tracks]).map(newQueueEntry);
    if (!list.length) return;
    if (this.state.queue.length === 0) {
      void this.playQueue(list, 0, true);
      return;
    }
    const firstNewIndex = this.state.queue.length;
    this.state.queue = [...this.state.queue, ...list];
    this.unshuffledQueue = this.state.shuffle ? [...this.unshuffledQueue, ...list] : this.state.queue;
    this.syncNativeQueueOrder();
    this.emit();
    this.persistStateNow();
    const native = getNativeMediaPlugin();
    if (native?.appendQueueItems) {
      const operation = this.queueOpSeq;
      void mapWithConcurrency(list, 6, (t, index) => this.resolveNativePayload(t, firstNewIndex + index)).then((resolved) => {
        const items = resolved.map((r) => r.payload).filter((p): p is NativeMediaItemPayload => Boolean(p));
        void this.appendNativeQueueItems(operation, items);
      }).catch(() => undefined);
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
    if (!this.state.shuffle) this.unshuffledQueue = nextQ;
    this.syncNativeQueueOrder(fromIdx, toIdx);
    this.emit();
    this.persistStateNow();
  }

  private syncNativeQueueOrder(fromIndex = -1, toIndex = -1) {
    void getNativeMediaPlugin()?.moveQueueItem?.({
      fromIndex, toIndex, revision: this.queueOpSeq, order: this.getQueueEntryOrder(),
    }).catch(() => undefined);
  }

  public removeQueueItem(index: number): void {
    if (index < 0 || index >= this.state.queue.length) return;
    const removed = this.state.queue[index];
    const nextQ = this.state.queue.filter((_, i) => i !== index);
    if (this.state.shuffle) {
      this.unshuffledQueue = this.unshuffledQueue.filter(item => item.queueEntryId !== removed.queueEntryId);
    } else this.unshuffledQueue = nextQ;
    let cur = this.state.currentIndex;
    if (index < cur) cur--;
    else if (index === cur) cur = Math.min(cur, nextQ.length - 1);
    this.state.queue = nextQ;
    this.state.currentIndex = cur;
    const native = getNativeMediaPlugin();
    if (this.state.currentTrack?.queueEntryId === removed.queueEntryId) {
      if (cur >= 0) {
        void this.replayQueue(cur, this.wantsPlayback || this.state.playing, 0);
        return;
      }
      this.queueOpSeq++;
      this.pendingNativeLoad = null;
      this.webLoadSequence++;
      this.webLoadInFlight = false;
      this.webTrackEntry = undefined;
      void this.pause();
      void native?.stop().catch(() => undefined);
      void musicAnalytics.finalizeActiveSession('stopped');
      this.state.currentTrack = null;
      this.state.positionSec = this.state.durationSec = 0;
      this.clearDisplayedArtwork();
    } else if (native?.removeQueueItem) {
      void native.removeQueueItem({ index, entryId: removed.queueEntryId, revision: this.queueOpSeq }).catch(() => undefined);
    }
    this.emit();
    this.persistStateNow();
  }

  public clearQueue(): void {
    this.state.queue = this.state.currentTrack ? [this.state.currentTrack] : [];
    this.state.currentIndex = this.state.currentTrack ? 0 : -1;
    this.unshuffledQueue = [...this.state.queue];
    this.syncNativeQueueOrder();
    void getNativeMediaPlugin()?.keepCurrentQueueItem?.().catch(() => undefined);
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

  public setNowPlayingOpen(open: boolean, tab: 'player' | 'details' | 'queue' = 'player'): void {
    this.state.nowPlayingOpen = open;
    this.state.queueDrawerOpen = open && tab === 'queue';
    this.state.nowPlayingDetails = open && tab === 'details';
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
    const matches = (track: NavidromeTrack) => track.id === updated.id && track.serverId === updated.serverId;
    this.state.queue = this.state.queue.map(track => matches(track) ? { ...track, ...patch } : track);
    this.unshuffledQueue = this.unshuffledQueue.map(track => matches(track) ? { ...track, ...patch } : track);
    this.persistStateNow();
    this.emit();
  }

  private maybeScrobbleCurrentTrack(sessionId?: string, listenedSec?: number) {
    const track = this.state.currentTrack;
    if (!track) return;
    if (!sessionId) {
      const active = musicAnalytics.getActiveSessionSnapshot();
      if (!active || active.trackId !== track.id) return;
      sessionId = active.sessionId;
      listenedSec = active.listenedSec;
    }
    if (listenedSec === undefined) return;
    this.scrobbleSession(this.profileScope, track, sessionId, listenedSec, this.state.durationSec);
  }

  private scrobbleSession(scope: string, track: NavidromeTrack, sessionId: string, listenedSec: number, durationSec: number) {
    const srv = this.getServerForTrack(track);
    const settings = this.activeSettings;
    if (!srv || (settings?.musicConfig?.scrobbleNavidrome === false && !settings.musicConfig.scrobbleListenBrainz)) return;
    const key = `${scope}:${sessionId}`;
    if (this.scrobbledTrackKeys.has(key)) return;
    const threshold = Math.min(240, Math.max(20, (durationSec || track.durationSec || 60) * 0.5));
    if (listenedSec >= threshold) {
      this.scrobbledTrackKeys.add(key);
      if (this.scrobbledTrackKeys.size > 256) {
        const oldest = this.scrobbledTrackKeys.values().next().value;
        if (oldest) this.scrobbledTrackKeys.delete(oldest);
      }
      const receipts = offlineMusicDb.musicSyncMeta;
      const receiptId = `player_scrobble:${scope}`;
      // Claim before a non-repeatable write. A lost response is ambiguous and must never cause a replay.
      void offlineMusicDb.transaction('rw', receipts, async () => {
        const existing = await receipts.get(receiptId);
        const values = Array.isArray(existing?.value) ? existing.value : [];
        if (values.includes(sessionId)) return false;
        await receipts.put({ id: receiptId, value: [...values.slice(-1023), sessionId] });
        return true;
      }).then(claimed => {
        if (!claimed || scope !== this.profileScope) return;
        if (settings?.musicConfig?.scrobbleNavidrome !== false) {
          void scrobbleNavidromeTrack(srv, track.id, true, { settings }).catch(() => undefined);
        }
        if (settings?.musicConfig?.scrobbleListenBrainz) {
          void submitListenBrainzScrobble(track).catch(() => undefined);
        }
      }).catch(() => undefined);
    }
  }

  public __resetForTests() {
    this.hydratedScope = null;
    this.readyQueueScope = null;
    this.profileScope = 'local_primary';
    this.activeServer = null;
    this.activeSettings = null;
    this.drainingNativeJournal.clear();
    this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    if (this.nativePollTimer !== null) window.clearInterval(this.nativePollTimer);
    this.nativePollTimer = null;
    this.unshuffledQueue = [];
    this.activeShuffleScopeKey = null;
    this.queueOpSeq = 0;
    this.webLoadSequence = 0;
    this.coverRequestSeq = 0;
    if (this.artworkUnsub) {
      this.artworkUnsub();
      this.artworkUnsub = null;
    }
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
      currentArtwork: null,
      currentArtworkStatus: 'missing',
      currentArtworkSource: 'placeholder',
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
