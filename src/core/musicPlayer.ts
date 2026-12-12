// Isolated Authoritative Music Playback Engine for Planaday
// - External store (`useSyncExternalStore`) completely decoupled from `AppContext` so progress ticks
//   NEVER trigger rerenders in Calendar, Notes, Tasks, Chores, Today, or other planner modules!
// - Single Authoritative Session Guarantee:
//   * On Native Android (Capacitor + PlanadayMedia / Media3 ExoPlayer MediaSessionService):
//     100% of audio, queue, gapless transitions, lock-screen controls, Bluetooth AVRCP, headphone buttons,
//     native Equalizer, and offline `file://` playback run natively while web `<audio>` stays strictly idle!
//   * On Desktop / Web: two `<audio>` elements feeding one Web Audio processing graph (musicAudioGraph.ts): the
//     next track is preloaded for shorter gaps and crossfades, the ten-band EQ, loudness, compressor and limiter follow
//     musicAudioProcessing.ts, and an AnalyserNode drives the visualizer. Only the active element is authoritative.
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
import { buildNextShuffleCycle, buildShuffledTracks, recordShuffleDeckEvent, shuffleTrackKey, type ShuffleDeckEvent } from './musicShuffle';
import { loadExcludedDuplicateKeys } from './musicDiagnostics';
import { generateRadioTracks, type RadioSeed } from './musicRadio';
import { PlaybackQueueStore } from './musicQueueStore';
import { musicPerformanceSettings, originalStreamCacheKey, PlaybackLatencyWindow, type NativeMusicPerformanceSettings } from './musicPerformance';
import type { AppSettings, MusicConfig, MusicShuffleMode, MusicStreamQuality, NavidromeServerConfig } from './types';
import { WebAudioProcessingGraph, type TrackStrip } from './musicAudioGraph';
import {
  ANDROID_DYNAMICS_CAPABILITIES, WEB_AUDIO_CAPABILITIES, crossfadeStartPoint, describeAudioQualityLayers, loudnessPrefsFromConfig,
  equalizerSettingsPatch, legacyBandsToTen, resolveAudioProcessingChain, resolveEqualizer, resolveLoudnessGain, resolveStreamQuality, tenBandsToLegacy,
  sourceLosslessness,
  type AudioProcessingChain, type AudioQualityLayer, type LoudnessResolution, type PlatformAudioCapabilities, type StreamQualityDecision,
} from './musicAudioProcessing';

/** Prompt 1.10B: the stream quality chosen for a track, and whether the decode fallback replaced an original. */
type QualityChoice = { decision: StreamQualityDecision; fallback: boolean };
type NativeAudioOutputInfo = {
  sdk?: number;
  dynamicsProcessing?: boolean;
  processingActive?: boolean;
  deviceEqualizerBands?: number;
  loudnessDb?: number;
  pureAudio?: boolean;
  decoderFormat?: string;
  outputDevice?: string;
  /** Android mixer properties, when the device reports them. */
  mixerSampleRate?: number;
  mixerFramesPerBuffer?: number;
  /** Android 14+ USB bit-perfect route: active, available, unavailable, not_usb, unsupported_android or unknown. */
  bitPerfect?: string;
  /** The AudioTrack Media3 last created for this session. */
  output?: { sampleRate?: number; channels?: number; encoding?: string; bufferMs?: number; startThresholdMs?: number; offload?: boolean;
    audioTrackInits?: number; autoTransitions?: number; reconfiguredTransitions?: number; transitionUnderruns?: number };
};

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
  /** Prompt 2.1: the Now Playing destination requested when it was opened. */
  nowPlayingView?: 'player' | 'details' | 'stats' | 'queue';
  quickRateOpen: boolean;
  activeRadioSeed: RadioSeed | null;
  activePlaylistId: string | null;
  activePlaylistName: string | null;
  activeQueueSource: ListeningSessionEvent['queueSource'] | null;
  activeServerId: string | null;
  /** Prompt 2.1: the queue plays downloaded files only (started from Offline Downloads). */
  offlineOnly?: boolean;
  /** Prompt 2.1: the latest track skipped because it could not play, with the reason. Cleared when a track starts. */
  playbackNotice?: string | null;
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
  cacheKey?: string;
  bitRateKbps?: number;
  sourceBytes?: number;
  remoteRoute?: boolean;
  gainScale?: number;
  rgTrackDb?: number | null;
  rgAlbumDb?: number | null;
  rgTrackPeak?: number | null;
  rgAlbumPeak?: number | null;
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

/** Prompt 2.1: shown when an offline-only queue reaches a download that is missing or unreadable. */
const OFFLINE_ONLY_MISSING = 'The downloaded file is missing or unreadable, and this queue plays downloads only.';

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
    performance?: NativeMusicPerformanceSettings;
    /** Prompt 1.10E: Planaday's processing time before the call, and the wall-clock send time, for the latency breakdown. */
    appMs?: number;
    sentAtMs?: number;
  }): Promise<{ ok: boolean; count?: number }>;
  appendQueueItems?(opts: { items: NativeMediaItemPayload[]; insertAt?: number; revision?: number; order?: string[] }): Promise<{ ok: boolean }>;
  retainQueueWindow?(opts: { items: NativeMediaItemPayload[]; revision: number; order: string[]; currentEntryId: string }): Promise<{ ok: boolean }>;
  getViewportInsets?(): Promise<Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>>;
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
  play(opts?: { profileScope: string; entryId: string; sentAtMs?: number; appMs?: number }): Promise<{ ok: boolean; playing?: boolean; playWhenReady?: boolean; mediaItemCount?: number }>;
  configurePerformance?(options: NativeMusicPerformanceSettings): Promise<{ ok: boolean }>;
  getPerformance?(): Promise<Record<string, number | string>>;
  clearStreamCache?(): Promise<{ ok: boolean }>;
  pause(): Promise<{ ok: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  next(opts?: { entryId?: string; profileScope?: string; play?: boolean; sentAtMs?: number; appMs?: number }): Promise<{ ok: boolean }>;
  previous(opts?: { entryId?: string }): Promise<{ ok: boolean }>;
  seekTo(opts: { positionMs: number; sentAtMs?: number }): Promise<{ ok: boolean }>;
  setVolume(opts: { volume: number; replayGainScale?: number }): Promise<{ ok: boolean }>;
  setPlaybackSpeed(opts: { speed: number }): Promise<{ ok: boolean }>;
  setRepeatMode(opts: { mode: 'off' | 'all' | 'one' }): Promise<{ ok: boolean }>;
  setShuffle(opts: { enabled: boolean }): Promise<{ ok: boolean }>;
  setEqualizer(opts: { enabled: boolean; bandsDb: number[] }): Promise<{ ok: boolean }>;
  setAudioProcessing?(opts: {
    mode: 'custom' | 'pure';
    eqEnabled: boolean;
    bandsDb: number[];
    preampDb: number;
    headroomDb: number;
    compressor: { thresholdDb: number; ratio: number; kneeDb: number; attackSec: number; releaseSec: number } | null;
    limiterEnabled: boolean;
    loudness: { replayGainMode: 'off' | 'track' | 'album'; normalize: boolean; targetLufs: number };
  }): Promise<{ ok: boolean }>;
  getAudioOutputInfo?(): Promise<NativeAudioOutputInfo>;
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

/**
 * Linear loudness gain for a track. Prompt 1.10B: delegates to resolveLoudnessGain, which documents the fallback for
 * missing ReplayGain data (original level, no invented gain) and the single-stage rule.
 */
export function computeReplayGainLinear(
  track: NavidromeTrack | null,
  mode: 'off' | 'track' | 'album',
  normalize: boolean,
  config?: Partial<MusicConfig> | null
): number {
  if (!track) return 1.0;
  return resolveLoudnessGain(track, { ...loudnessPrefsFromConfig(config), replayGainMode: mode, normalize }).linear;
}

export function formatTrackPipelineInfo(
  track: NavidromeTrack | null,
  playingOffline: boolean,
  musicConfig?: Partial<MusicConfig> | null,
  nativeCodecInfo?: string,
  quality?: QualityChoice | null
): string {
  if (!track) return '';
  const selected = quality?.decision.quality ?? musicConfig?.streamQuality ?? 'original';
  const parts: string[] = [];
  if (playingOffline) {
    parts.push('Offline Local File');
  } else if (selected === 'original') {
    parts.push(sourceLosslessness(track) === 'lossless' ? 'Original Stream (lossless)' : 'Original Stream');
  } else {
    parts.push(`Transcoded (${getStreamQualityParams(selected).label}${quality?.fallback ? ', original not decodable here' : ''})`);
  }
  if (musicConfig?.audioMode === 'pure') parts.push('Pure Audio');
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
  private nativeWindowEntries = new Set<string>();
  private nativeWindowRequest = 0;
  private nativeWindowAnchor = -1;
  private selectionAbort: AbortController | null = null;
  private windowAbort: AbortController | null = null;
  private appliedPerformance = '';
  private queueInitMs = 0;
  /** Prompt 1.10E: browser and Windows request-to-playing timing. Android reports its own. */
  private webLatency = new PlaybackLatencyWindow();
  private hydratedScope: string | null = null;
  private readyQueueScope: string | null = null;
  private queueStore = new PlaybackQueueStore();
  private unshuffledQueue: NavidromeTrack[] = [];
  private activeShuffleScopeKey: string | null = null;
  private extendingRadio = false;
  /** Prompt 2.1: queue entries whose audio has started, so a later skip or natural end is recorded once. */
  private startedEntries = new Set<string>();
  private extendingShuffle = false;
  private consecutiveFailures = 0;

  // Web Audio / HTMLAudioElement resources (strictly unused when Native Media3 is active!)
  private htmlAudio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private graph: WebAudioProcessingGraph | null = null;
  private strips = new WeakMap<HTMLAudioElement, TrackStrip>();
  private webElements: HTMLAudioElement[] = [];
  private analyser: AnalyserNode | null = null;
  // Prompt 1.10B: the next track preloaded in the second element (shorter gaps and crossfades) and the outgoing element
  // while it fades out. Neither is authoritative: every element listener first checks that it is the active element.
  private standby: { el: HTMLAudioElement; entry: string; index: number; uri: string; offline: boolean; quality: QualityChoice } | null = null;
  private preparingStandby: string | null = null;
  private crossfadeTail: { el: HTMLAudioElement; timer: ReturnType<typeof setTimeout>; objectUrl: string | null } | null = null;
  private crossfadeArmedFor: string | null = null;
  private fadingIn: { el: HTMLAudioElement; untilSec: number } | null = null;
  private audioSignature = '';
  private audioPreview: Partial<MusicConfig> | null = null;
  private nativeAudioInfo: NativeAudioOutputInfo | null = null;
  private lastNativeAudioInfoRefreshAt = 0;
  private nativeEntryQuality = new Map<string, QualityChoice>();
  private qualityFallbackKey: string | null = null;
  private currentQuality: QualityChoice | null = null;
  private currentLoudness: LoudnessResolution | null = null;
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
      audio: this.getAudioDiagnostics(),
      backgroundJournal: Boolean(getNativeMediaPlugin()?.readPlaybackJournal),
      listeningSession: Boolean(musicAnalytics.getActiveSessionSnapshot()),
      events: [...this.playbackDiagnostics],
    };
  }

  public async getPerformanceDiagnostics() {
    const native = getNativeMediaPlugin();
    const sampled = await native?.getPerformance?.().catch(() => null);
    let bufferMs = 0;
    const audio = this.htmlAudio;
    if (audio) {
      for (let i = 0; i < audio.buffered.length; i++) {
        if (audio.buffered.start(i) <= audio.currentTime && audio.buffered.end(i) >= audio.currentTime) {
          bufferMs = Math.round(1000 * (audio.buffered.end(i) - audio.currentTime));
          break;
        }
      }
    }
    return {
      ...this.getPlaybackDiagnostics(),
      performance: { bufferMs, ...(native ? sampled : this.webLatency.snapshot()), queueInitMs: this.queueInitMs },
    };
  }

  public async clearTemporaryAudio(): Promise<boolean> {
    const result = await getNativeMediaPlugin()?.clearStreamCache?.().catch(() => null);
    return Boolean(result?.ok);
  }

  private cancelSourceResolution() {
    this.selectionAbort?.abort();
    this.windowAbort?.abort();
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

  public getViewportInsets() {
    return getNativeMediaPlugin()?.getViewportInsets?.().catch(() => undefined);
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
    const changingProfile = this.profileScope !== profileScope &&
      (this.hydratedScope !== null || this.readyQueueScope !== null);
    if (changingProfile) {
      this.cancelSourceResolution();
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
      this.applyPlaybackPerformance();
      // Prompt 1.10B: processing, loudness and mode changes apply in place, without reloading the track.
      const signature = this.audioSettingsSignature(settings.musicConfig);
      if (signature !== this.audioSignature) {
        this.audioSignature = signature;
        this.audioPreview = null;
        this.applyAudioProcessing();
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
      if (changingProfile) {
        this.cancelCrossfadeTail(0);
        this.discardStandby();
        this.completeFadeIn();
      }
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
          if (typeof document === 'undefined' || document.hidden) return;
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
    if (ev.queueEntryId) {
      for (const index of [this.state.currentIndex, ev.queueIndex]) {
        if (typeof index === 'number' && queue[index]?.queueEntryId === ev.queueEntryId) return index;
      }
      return queue.findIndex(track => track.queueEntryId === ev.queueEntryId);
    }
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
      offlineOnly: Boolean(this.state.offlineOnly),
    });
  }

  public async playQueuedTrack(index: number): Promise<void> {
    const track = this.state.queue[index];
    if (!track) return;
    const native = getNativeMediaPlugin();
    if (native?.configurePerformance && track.queueEntryId && this.pendingNativeLoad === null && !this.nativeNeedsReload) {
      const operation = this.queueOpSeq;
      const intent = ++this.transportIntent;
      this.wantsPlayback = true;
      const result = await native.next({ entryId: track.queueEntryId, profileScope: this.profileScope, play: true, sentAtMs: Date.now(), appMs: 0 })
        .catch(() => null);
      if (operation !== this.queueOpSeq || intent !== this.transportIntent || result?.ok) return;
    }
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
    const code = typeof event.code === 'string' && /^ERROR_CODE_[A-Z0-9_]+$/.test(event.code) ? event.code : '';
    const status = typeof event.httpStatus === 'number' && event.httpStatus >= 100 && event.httpStatus <= 599 ? event.httpStatus : null;
    const ioFailure = code.startsWith('ERROR_CODE_IO_');
    const interruptedContainer = !event.offline && code === 'ERROR_CODE_PARSING_CONTAINER_MALFORMED';
    this.recordDiagnostic(`Media3: ${code || 'unknown playback error'}${status ? ` (HTTP ${status})` : ''}`);
    const retry = (ioFailure || interruptedContainer || event.offline || code.startsWith('ERROR_CODE_AUDIO_TRACK_')) &&
      event.playWhenReady && this.wantsPlayback && track &&
      attemptKey !== this.nativeRenewalAttempt;
    this.state.buffering = Boolean(retry);
    const errorMessage = event.offline && ioFailure ? 'The downloaded audio file could not be read.'
      : status === 401 || status === 403 ? 'The music server rejected the stream. Check the connection and sign-in.'
      : status === 404 || status === 410 ? 'The stream is no longer available. Retry to request a fresh link.'
      : status !== null ? `The stream request failed (HTTP ${status}).`
      : code.includes('TIMEOUT') ? 'The audio stream timed out.'
      : ioFailure ? 'The music connection was interrupted.'
      : /DECOD|PARSING/.test(code) ? 'This audio format could not be decoded.'
      : code.startsWith('ERROR_CODE_AUDIO_TRACK_') ? 'Android could not open the audio output.'
      : 'The Android audio service could not continue playback.';
    this.state.error = retry ? null : errorMessage;
    this.emit();
    // Prompt 2.1: a file or format that cannot play is skipped while the listener wants playback.
    const skipWhenFailed = Boolean(event.playWhenReady) && this.wantsPlayback;
    if (!retry && skipWhenFailed) {
      void this.skipUnplayable(track, errorMessage);
      return;
    }
    if (retry) {
      this.nativeRenewalAttempt = attemptKey;
      const operation = this.queueOpSeq;
      const intent = this.transportIntent;
      if (server && (ioFailure || interruptedContainer)) {
        const profile = buildNavidromeServiceProfile(server, this.activeSettings ?? {});
        const prevUrl = connectionManager.getActiveEndpointUrl(makeServiceId('navidrome', server.id));
        if (prevUrl && !event.offline && (status === null || status >= 500)) {
          connectionManager.recordRequestFailure(profile, prevUrl, { reason: 'Native audio connection interrupted' });
        }
        invalidateNavidromeUrlCaches(server.id);
        if (!event.offline) await navidromeCall(server, 'ping', {}, { settings: this.activeSettings }).catch(() => undefined);
      }
      // An offline-only queue reads the local file again instead of switching to a stream.
      const resolved = await this.resolvePlayableUriForTrack(track, Boolean(event.offline && ioFailure) && !this.state.offlineOnly)
        .catch(() => ({ uri: '', offline: false }));
      if (scope !== this.profileScope || operation !== this.queueOpSeq ||
          track.queueEntryId !== this.state.currentTrack?.queueEntryId || intent !== this.transportIntent) return;
      const native = getNativeMediaPlugin();
      if (resolved.uri && track.queueEntryId && native?.replaceCurrentSource) {
        const result = await native.replaceCurrentSource({
          entryId: track.queueEntryId, uri: resolved.uri, offline: resolved.offline,
          positionMs: Math.round(this.state.positionSec * 1000),
          play: this.wantsPlayback,
        }).catch(() => null);
        if (scope !== this.profileScope || operation !== this.queueOpSeq) return;
        if (result?.ok) {
          this.nativeNeedsReload = false;
          return;
        }
      }
      this.state.buffering = false;
      this.state.error = errorMessage;
      this.emit();
      if (skipWhenFailed && this.wantsPlayback) void this.skipUnplayable(track, errorMessage);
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
    if (playing) this.state.error = null;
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
      this.state.pipelineInfo = formatTrackPipelineInfo(track, this.state.playingOffline, this.effectiveAudioConfig(), ev.codecInfo, this.currentQuality);
    }

    const legacyAnalytics = !getNativeMediaPlugin()?.readPlaybackJournal;
    const nativeTrackChanged = Boolean(track && (previous?.queueEntryId !== track.queueEntryId || previous?.id !== track.id || previous.serverId !== track.serverId));
    if (nativeTrackChanged && track) {
      this.currentQuality = (track.queueEntryId ? this.nativeEntryQuality.get(track.queueEntryId) : undefined)
        ?? { decision: this.streamQualityFor(this.getServerForTrack(track)), fallback: false };
      void this.refreshAudioOutputInfo();
    } else if (playing && (!this.nativeAudioInfo || (!this.nativeAudioInfo.decoderFormat && Date.now() - this.lastNativeAudioInfoRefreshAt >= 1500))) {
      void this.refreshAudioOutputInfo();
    }
    if (nativeTrackChanged && track) {
      const endReason: 'auto_ended' | 'manual_skip' | 'replaced' =
        transitionReason === 'auto' || transitionReason === 'repeat'
          ? 'auto_ended'
          : this.pendingNativeTrackReason ?? (transitionReason === 'seek' ? 'manual_skip' : 'auto_ended');
      this.pendingNativeTrackReason = null;
      if (endReason !== 'replaced' && previous?.queueEntryId && this.startedEntries.has(previous.queueEntryId)) {
        this.noteShuffleEvent(previous, endReason === 'auto_ended' ? 'completed' : 'skipped');
      }

      void this.refreshCoverArtForTrack(track);
      void this.syncNativeCustomActions(track);
      if (legacyAnalytics) void musicAnalytics.startTrackSession({
        profileScope: this.profileScope,
        track,
        offline: this.state.playingOffline,
        startPositionSec: this.state.positionSec,
        playing,
        speed: this.effectiveSpeed(),
        playlistId: this.state.activePlaylistId ?? undefined,
        playlistName: this.state.activePlaylistName ?? undefined,
        queueSource: this.state.activeQueueSource ?? undefined,
        source: 'planaday_android_media3',
        previousEndReason: endReason,
      });
      void this.maybeExtendContinuousRadio();
      void this.maybeExtendShuffleCycle();
      this.persistStateNow();
    } else if (ended && legacyAnalytics) {
      void musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), this.state.durationSec);
    } else if (legacyAnalytics) {
      musicAnalytics.onPlaybackStateChange({
        playing,
        buffering,
        positionSec: this.state.positionSec,
        durationSec: this.state.durationSec,
        speed: this.effectiveSpeed(),
      });
    }

    if (playing && track) this.noteEntryStarted(track);
    if (ended && track?.queueEntryId && this.startedEntries.has(track.queueEntryId)) this.noteShuffleEvent(track, 'completed');
    if (this.isNativeWindowed() && nativeTrackChanged) this.refreshNativeWindow();
    if (ended && ev.playWhenReady && this.wantsPlayback && !this.state.error) {
      const nextIndex = this.getNextTrackIndex();
      if (nextIndex >= 0 && this.isNativeWindowed()) void this.replayQueue(nextIndex, true, 0);
      // Prompt 2.1: Continuous Shuffle or Repeat All on a shuffle queue continues with a new complete cycle.
      else if (nextIndex < 0) void this.continueAfterQueueEnd();
    }
    this.emit();
  }

  /** Prompt 2.1: the audio of a queue entry started. Records it once, for the No-Repeat cycle and failure count. */
  private noteEntryStarted(track: NavidromeTrack): void {
    const entry = track.queueEntryId;
    if (!entry || this.startedEntries.has(entry)) return;
    if (this.startedEntries.size >= 2000) this.startedEntries.clear();
    this.startedEntries.add(entry);
    this.consecutiveFailures = 0;
    this.noteShuffleEvent(track, 'started');
  }

  private noteShuffleEvent(track: NavidromeTrack, event: ShuffleDeckEvent): void {
    if ((this.state.offlineOnly || this.state.playingOffline) && (event === 'failed' || event === 'started')) {
      void offlineMusicManager.recordPlaybackResult(this.profileScope, track, event === 'started')
        .catch(() => this.recordDiagnostic('Could not save the local playback result'));
    }
    if (!this.activeShuffleScopeKey) return;
    void recordShuffleDeckEvent(this.profileScope, this.activeShuffleScopeKey, track, event, track.shuffleCycle);
  }

  /**
   * Prompt 2.1, one precedence for the end of a queue: Repeat One repeats the track (handled by the next index);
   * otherwise a shuffle queue with Continuous Shuffle or Repeat All continues with a new complete cycle of its
   * selection; otherwise Repeat All wraps to the start; otherwise playback stops.
   */
  private shouldContinueShuffle(): boolean {
    if (!this.state.shuffle || !this.activeShuffleScopeKey || this.state.repeatMode === 'one') return false;
    return this.activeSettings?.musicConfig?.continuousShuffle === true || this.state.repeatMode === 'all';
  }

  /**
   * Queues the next complete shuffle cycle while two or fewer tracks remain, so the native player already holds it
   * when the current cycle ends, even with the screen off. Works offline: the selection is already local.
   */
  private async maybeExtendShuffleCycle(atEnd = false): Promise<boolean> {
    if (this.extendingShuffle || !this.shouldContinueShuffle()) return false;
    const remaining = this.state.queue.length - 1 - this.state.currentIndex;
    if (!atEnd && remaining > 2) return false;
    const source = this.unshuffledQueue.length ? this.unshuffledQueue : this.state.queue;
    if (!source.length) return false;
    const operation = this.queueOpSeq;
    const scope = this.profileScope;
    const queueLength = this.state.queue.length;
    this.extendingShuffle = true;
    try {
      const excluded = this.activeSettings?.musicConfig?.excludeDuplicatesFromShuffle !== false
        ? await loadExcludedDuplicateKeys(scope).catch(() => undefined) : undefined;
      if (operation !== this.queueOpSeq || scope !== this.profileScope || queueLength !== this.state.queue.length) return false;
      const lastCycle = this.state.queue.reduce((max, entry) => Math.max(max, entry.shuffleCycle ?? 1), 1);
      const last = this.state.queue[this.state.queue.length - 1];
      const next = buildNextShuffleCycle(source, {
        profileScope: scope,
        mode: this.state.shuffleMode,
        weights: this.activeSettings?.musicConfig?.shuffleWeights,
        excludedDuplicateIds: excluded,
        previousTrackKey: last ? shuffleTrackKey(last) : null,
      });
      if (!next.length) return false;
      this.appendQueueEntries(next.map(track => ({ ...newQueueEntry(track), shuffleCycle: lastCycle + 1 })), false);
      this.recordDiagnostic(`Shuffle cycle ${lastCycle + 1} queued (${next.length} tracks)`);
      return true;
    } finally {
      this.extendingShuffle = false;
    }
  }

  private async continueAfterQueueEnd(): Promise<boolean> {
    const operation = this.queueOpSeq;
    if (!(await this.maybeExtendShuffleCycle(true)) || operation !== this.queueOpSeq) return false;
    const next = this.getNextTrackIndex();
    if (next < 0) return false;
    if (getNativeMediaPlugin()) await this.replayQueue(next, true, 0);
    else await this.loadWebTrackAtIndex(next, true, 0, false, 'auto_ended');
    this.persistStateNow();
    return true;
  }

  /**
   * Prompt 2.1: a track that cannot play (missing or unreadable download, unsupported format, refused stream) is
   * recorded and skipped to the next queue entry, with the reason kept in diagnostics and on the player. After ten
   * consecutive failures, or with no other entry, playback stops and says why. Nothing is deleted or downloaded.
   */
  private async skipUnplayable(track: NavidromeTrack | null, reason: string): Promise<void> {
    if (!track) return;
    const operation = this.queueOpSeq;
    this.noteShuffleEvent(track, 'failed');
    this.consecutiveFailures++;
    this.recordDiagnostic(`Skipped a track that could not play: ${reason}`);
    const limit = Math.min(10, Math.max(1, this.state.queue.length));
    let next = this.getNextTrackIndex(false);
    if (next < 0 && this.consecutiveFailures < limit && await this.maybeExtendShuffleCycle(true)) next = this.getNextTrackIndex(false);
    if (operation !== this.queueOpSeq) return;
    if (next < 0 || next === this.state.currentIndex || this.consecutiveFailures >= limit) {
      this.wantsPlayback = false;
      this.state.playing = false;
      this.state.buffering = false;
      this.state.error = this.consecutiveFailures >= limit && next >= 0
        ? `Playback stopped after ${this.consecutiveFailures} tracks in a row could not play. Last reason: ${reason}`
        : `Playback stopped: ${reason} No other track in the queue can play.`;
      this.emit();
      this.persistStateNow();
      return;
    }
    this.state.playbackNotice = `Skipped “${track.title || 'Untitled'}”: ${reason}`;
    this.state.error = null;
    this.emit();
    if (getNativeMediaPlugin()) await this.replayQueue(next, true, 0);
    else await this.loadWebTrackAtIndex(next, true, 0, false, 'replaced');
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
      if (typeof st.speed === 'number' && st.speed > 0 && !this.getAudioProcessingChain().speedLocked) this.state.speed = st.speed;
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
        this.state.offlineOnly = Boolean(saved.offlineOnly);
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
        offlineOnly: Boolean(this.state.offlineOnly),
        updatedAt: new Date().toISOString(),
      }, this.state.queue, this.unshuffledQueue)
      .catch(() => undefined);
  }

  private ensureWebAudioElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (getNativeMediaPlugin()) return null; // SINGLE AUTHORITATIVE SESSION: never spin up web audio on native Android Media3!
    if (!this.htmlAudio) {
      this.htmlAudio = this.createWebAudioElement();
      this.wireBrowserMediaSession();
    }
    return this.htmlAudio;
  }

  /**
   * Creates one of at most two audio elements. Prompt 1.10B: listeners act only for the active element; the standby
   * and the fading-out element are handled by the preload and crossfade code, so they can never move the position,
   * end the session or report errors for the current track.
   */
  private createWebAudioElement(): HTMLAudioElement {
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.addEventListener('seeked', () => {
      if (el === this.htmlAudio && !el.paused && this.webLatency.pendingKind() === 'seek') this.webLatency.complete();
    });
    el.addEventListener('timeupdate', () => {
      if (el !== this.htmlAudio) return;
      if (!this.webTrackEntry || this.webTrackEntry !== this.state.currentTrack?.queueEntryId || el.seeking) return;
      // Prompt 1.10B: loading a new source resets the element to 0 and reports it before any metadata exists.
      // That report must not replace the start, resume or failover position the load is about to seek to.
      if (el.readyState < 1) return;
      this.state.positionSec = el.currentTime || 0;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        this.state.durationSec = el.duration;
      }
      musicAnalytics.onProgressTick(this.state.positionSec, this.state.durationSec);
      this.maybeScrobbleCurrentTrack();
      this.maybePrepareTransition(el);
      this.persistStateThrottled();
      this.emit(true);
    });
    el.addEventListener('playing', () => {
      if (el !== this.htmlAudio) return;
      if (!this.wantsPlayback || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) {
        el.pause();
        return;
      }
      this.webLatency.complete();
      this.state.playing = true;
      this.state.buffering = false;
      this.state.error = null;
      musicAnalytics.onPlaybackStateChange({
        playing: true,
        buffering: false,
        positionSec: el.currentTime || this.state.positionSec,
        durationSec: Number.isFinite(el.duration) ? el.duration : this.state.durationSec,
        speed: this.effectiveSpeed(),
      });
      this.emit();
    });
    el.addEventListener('waiting', () => {
      if (el !== this.htmlAudio) return;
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
      if (el !== this.htmlAudio) return;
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
      if (el === this.crossfadeTail?.el) {
        this.cancelCrossfadeTail(0);
        return;
      }
      if (el !== this.htmlAudio) return;
      if (!el.ended || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
      void this.handleTrackEnded();
    });
    el.addEventListener('error', () => {
      if (el === this.crossfadeTail?.el) {
        this.cancelCrossfadeTail(0);
        return;
      }
      if (el === this.standby?.el) {
        this.recordDiagnostic('Preloading the next track failed; it will load when needed');
        this.discardStandby();
        return;
      }
      if (el !== this.htmlAudio) return;
      if (!this.webTrackEntry || this.webTrackEntry !== this.state.currentTrack?.queueEntryId) return;
      const track = this.state.currentTrack;
      const key = track ? `${track.serverId}:${track.id}` : null;
      const currentSrc = el.currentSrc || el.src || '';
      // A decode error is a problem with the file, not with the server address, so it never counts against the route.
      const endpointSuspect = el.error?.code === 2;
      this.recordDiagnostic(endpointSuspect ? 'Browser network read error' : 'Browser audio source or decoder error');
      // Prompt 1.10B: an original file this device cannot decode is replaced by a labelled 320 kbps transcode when
      // the fallback setting allows it. Never silent: the quality indicator and diagnostics say so.
      // Chromium reports a format it cannot decode at load as code 4. On a direct stream that is never a route
      // problem, so the fallback comes first; through the Planaday proxy the other endpoint is tried first.
      const viaProxy = /\/api\/navidrome\/media\//.test(currentSrc);
      if ((el.error?.code === 3 || (el.error?.code === 4 && !viaProxy)) && track && key && this.tryOriginalQualityFallback(track, key)) return;
      if (this.state.playingOffline && track && this.failedProxyTrack !== key && this.getServerForTrack(track) &&
          navigator.onLine && !this.state.offlineOnly) {
        this.failedProxyTrack = key;
        void this.loadWebTrackAtIndex(this.state.currentIndex, this.wantsPlayback, this.state.positionSec, true, 'replaced', true);
        return;
      }
      if (!endpointSuspect && !viaProxy) {
        this.state.error = this.state.playingOffline
          ? 'The downloaded file could not be played. Retry online or check this download.'
          : 'This stream could not be decoded. Try another format or an available download.';
        this.state.playing = this.state.buffering = false;
        this.emit();
        if (this.wantsPlayback) void this.skipUnplayable(track, this.state.playingOffline ? 'The downloaded file could not be played.' : 'The stream could not be decoded.');
        return;
      }
      if (key && !this.state.playingOffline && this.failedProxyTrack !== key && viaProxy) {
        this.failedProxyTrack = key;
        void this.recoverStreamOnAlternateEndpoint(track!, key, this.state.positionSec, endpointSuspect);
        return;
      }
      if (key && !this.state.playingOffline && this.streamFailoverAttempt !== key) {
        this.streamFailoverAttempt = key;
        void this.recoverStreamOnAlternateEndpoint(track!, key, this.state.positionSec, endpointSuspect);
        return;
      }
      if (track && key && el.error?.code === 4 && this.tryOriginalQualityFallback(track, key)) return;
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
      if (this.wantsPlayback) void this.skipUnplayable(track, 'The track could not be played from the server or a download.');
    });
    this.webElements.push(el);
    this.attachElementToGraph(el);
    return el;
  }

  private attachElementToGraph(el: HTMLAudioElement) {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.audioCtx) this.audioCtx = new AudioCtx();
      if (!this.graph) {
        this.graph = new WebAudioProcessingGraph(this.audioCtx);
        this.analyser = this.graph.analyser;
        this.graph.apply(this.getAudioProcessingChain(), 0);
      }
      if (this.strips.has(el)) return;
      this.strips.set(el, this.graph.createStrip(this.audioCtx.createMediaElementSource(el), this.webElements.length <= 1 ? 1 : 0));
    } catch {
      // Graceful fallback to direct HTMLAudioElement output when Web Audio graph is restricted
      this.recordDiagnostic('Web Audio processing unavailable; playing without the equalizer and crossfade');
    }
  }

  /** The element that is neither active nor fading out, created on first use. At most two elements exist. */
  private obtainSpareElement(): HTMLAudioElement | null {
    if (getNativeMediaPlugin() || typeof Audio === 'undefined' || !this.htmlAudio) return null;
    const spare = this.webElements.find((el) => el !== this.htmlAudio && el !== this.crossfadeTail?.el);
    if (spare) return spare;
    if (this.webElements.length >= 2) return null;
    return this.createWebAudioElement();
  }

  private releaseElement(el: HTMLAudioElement) {
    try {
      el.pause();
      el.removeAttribute('src');
      el.load();
    } catch { /* already released */ }
  }

  private discardStandby() {
    const standby = this.standby;
    this.standby = null;
    if (!standby) return;
    if (standby.el !== this.htmlAudio) this.releaseElement(standby.el);
    if (standby.uri.startsWith('blob:')) {
      try { URL.revokeObjectURL(standby.uri); } catch { /* ignore */ }
    }
  }

  /**
   * Called on every progress tick of the active element. Prompt 1.10B: preloads the next track near the end (gapless
   * setting or crossfade) and starts a crossfade when the remaining time reaches the configured length.
   */
  private maybePrepareTransition(el: HTMLAudioElement) {
    const entry = this.webTrackEntry;
    if (!entry || !this.wantsPlayback || el.paused) return;
    const chain = this.getAudioProcessingChain();
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : this.state.durationSec;
    const nextIdx = this.getNextTrackIndex();
    const next = nextIdx >= 0 ? this.state.queue[nextIdx] : undefined;
    if (!next || next.queueEntryId === entry || duration <= 0) return;
    const remaining = duration - el.currentTime;
    const fadeAt = crossfadeStartPoint({ durationSec: duration, crossfadeSec: chain.crossfadeSec, repeatMode: this.state.repeatMode, hasNext: true });
    const preloadLead = (fadeAt === null ? 0 : chain.crossfadeSec) + 12;
    if ((chain.gapless || fadeAt !== null) && remaining <= preloadLead && this.standby?.entry !== next.queueEntryId) {
      void this.prepareStandby(nextIdx);
    }
    if (fadeAt === null || el.currentTime < fadeAt || this.crossfadeArmedFor === entry || this.crossfadeTail || !this.graph) return;
    const standby = this.standby;
    if (!standby || standby.entry !== next.queueEntryId || standby.el.readyState < 3) {
      // Safe fallback: without enough buffered audio the transition happens at the end of the track instead.
      if (el.currentTime >= fadeAt + 1) {
        this.crossfadeArmedFor = entry;
        this.recordDiagnostic('Crossfade skipped: the next track was not buffered in time');
      }
      return;
    }
    this.crossfadeArmedFor = entry;
    const fadeSec = Math.max(0.5, remaining / Math.max(0.5, el.playbackRate || 1));
    void this.startCrossfade(el, nextIdx, fadeSec);
  }

  private async prepareStandby(index: number): Promise<void> {
    const track = this.state.queue[index];
    const entry = track?.queueEntryId;
    if (!track || !entry || this.preparingStandby === entry || this.standby?.entry === entry) return;
    const el = this.obtainSpareElement();
    if (!el) return;
    const sequence = this.webLoadSequence;
    this.preparingStandby = entry;
    const resolved = await this.resolvePlayableUriForTrack(track).catch(() => null);
    if (this.preparingStandby === entry) this.preparingStandby = null;
    const stale = !resolved?.uri || sequence !== this.webLoadSequence || this.state.queue[index]?.queueEntryId !== entry ||
      el === this.htmlAudio || el === this.crossfadeTail?.el;
    if (stale || !resolved) {
      if (resolved?.uri.startsWith('blob:')) URL.revokeObjectURL(resolved.uri);
      return;
    }
    this.discardStandby();
    const strip = this.strips.get(el);
    if (strip && this.graph) this.graph.setStripGain(strip, 0, 0);
    el.preload = 'auto';
    el.src = resolved.uri;
    el.load();
    this.standby = { el, entry, index, uri: resolved.uri, offline: resolved.offline, quality: resolved.quality };
  }

  /**
   * Crossfade. The outgoing element keeps playing under an equal-power fade and is released when the fade ends. Its
   * listening session ends now, at the fade start, as auto-ended (completed when the coverage threshold is met); the
   * overlap is credited only to the incoming track, so global listening time never counts the same second twice.
   */
  private async startCrossfade(outgoing: HTMLAudioElement, nextIdx: number, fadeSec: number): Promise<void> {
    const strip = this.strips.get(outgoing);
    if (!strip || !this.graph) return;
    this.cancelCrossfadeTail(0);
    const objectUrl = this.activeObjectUrl;
    this.activeObjectUrl = null;
    this.graph.fadeStrip(strip, 'out', fadeSec);
    const timer = setTimeout(() => {
      if (this.crossfadeTail?.el === outgoing) this.cancelCrossfadeTail(0);
    }, Math.ceil((fadeSec + 0.6) * 1000));
    this.crossfadeTail = { el: outgoing, timer, objectUrl };
    this.recordDiagnostic(`Crossfade started (${fadeSec.toFixed(1)} s)`);
    await musicAnalytics.finalizeActiveSession('auto_ended', Date.now(), outgoing.currentTime);
    await this.loadWebTrackAtIndex(nextIdx, true, 0, false, 'auto_ended', false, fadeSec);
    this.persistStateNow();
  }

  /** Stops a fading-out element. A short fade avoids a click when a skip, seek or pause interrupts the crossfade. */
  private cancelCrossfadeTail(fadeSec = 0.04) {
    const tail = this.crossfadeTail;
    if (!tail) return;
    this.crossfadeTail = null;
    clearTimeout(tail.timer);
    this.emit();
    const strip = this.strips.get(tail.el);
    const finish = () => {
      if (tail.el !== this.htmlAudio) this.releaseElement(tail.el);
      if (tail.objectUrl) {
        try { URL.revokeObjectURL(tail.objectUrl); } catch { /* ignore */ }
      }
    };
    if (strip && this.graph && fadeSec > 0) {
      this.graph.setStripGain(strip, 0, fadeSec);
      setTimeout(finish, Math.ceil(fadeSec * 1000) + 60);
    } else finish();
  }

  /** Brings a fading-in track to its normal level at once (pause, seek or skip during a crossfade). */
  private completeFadeIn() {
    const fading = this.fadingIn;
    this.fadingIn = null;
    const strip = fading ? this.strips.get(fading.el) : undefined;
    if (strip && this.graph) this.graph.setStripGain(strip, strip.restingGain);
  }

  private tryOriginalQualityFallback(track: NavidromeTrack, key: string): boolean {
    const config = this.activeSettings?.musicConfig;
    const original = !this.state.playingOffline && this.currentQuality?.decision.quality === 'original' && !this.currentQuality.fallback;
    if (!original || this.qualityFallbackKey === key || !this.getServerForTrack(track)) return false;
    if (config?.originalFallback !== 'transcode') {
      this.state.error = 'This original file cannot be decoded on this device. Allow the 320 kbps fallback in Music settings, or download it in a supported format.';
      this.state.playing = this.state.buffering = false;
      this.emit();
      return true;
    }
    this.qualityFallbackKey = key;
    this.recordDiagnostic('Original format not decodable here; using the 320 kbps fallback');
    void this.loadWebTrackAtIndex(this.state.currentIndex, this.wantsPlayback, this.state.positionSec, true, 'replaced', true);
    return true;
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

  private async resolvePlayableUriForTrack(track: NavidromeTrack, skipOffline = false, signal?: AbortSignal): Promise<{ uri: string; offline: boolean; quality: QualityChoice }> {
    const profileScope = this.profileScope;
    const srv = this.getServerForTrack(track);
    const settings = this.activeSettings;
    const decision = this.streamQualityFor(srv);
    const needsAiffPcm = !getNativeMediaPlugin() && /^(aif|aiff|aifc)$/i.test(track.suffix ?? '') && settings?.musicConfig?.aiffPcmFallback !== false;
    const asLosslessPcm = async (uri: string) => {
      if (!uri || !needsAiffPcm) return uri;
      const converted = await import('./musicAiff').then(module => module.resolveAiffPcm(uri, signal)).catch(() => '');
      if (converted) {
        if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
        this.recordDiagnostic('AIFF decoded through lossless PCM conversion');
      }
      return converted || uri;
    };
    const offlineUri = skipOffline ? '' : await offlineMusicManager.resolveOfflinePlayableUrl(profileScope, track.serverId, track.id);
    if (signal?.aborted) {
      if (offlineUri?.startsWith('blob:')) URL.revokeObjectURL(offlineUri);
      return { uri: '', offline: false, quality: { decision, fallback: false } };
    }
    // Prompt 2.1: a queue started from Offline Downloads never streams in place of a missing or unreadable file.
    if (this.state.offlineOnly) {
      return { uri: offlineUri ? await asLosslessPcm(offlineUri) : '', offline: Boolean(offlineUri), quality: { decision, fallback: false } };
    }
    if (offlineUri && (this.activeSettings?.musicConfig?.playbackSource !== 'prefer_stream' || (typeof navigator !== 'undefined' && !navigator.onLine))) {
      return { uri: await asLosslessPcm(offlineUri), offline: true, quality: { decision, fallback: false } };
    }
    if (!srv) {
      return { uri: offlineUri || '', offline: Boolean(offlineUri), quality: { decision, fallback: false } };
    }
    // Prompt 1.10B: an original this browser cannot decode (for example ALAC) uses the labelled fallback, or stops.
    const key = `${track.serverId}:${track.id}`;
    const fallback = decision.quality === 'original' && settings?.musicConfig?.originalFallback === 'transcode' &&
      (this.qualityFallbackKey === key || (!getNativeMediaPlugin() && !this.browserCanDecode(track)));
    const quality: MusicStreamQuality = fallback ? 'high_320' : decision.quality;
    const q = getStreamQualityParams(quality);
    const url = await resolveNavidromeMediaUrl(
      srv,
      'stream',
      quality === 'original' ? { id: track.id, format: 'raw' } : { id: track.id, maxBitRate: q.maxBitRate, format: q.format },
      { settings, signal }
    );
    if (url && offlineUri?.startsWith('blob:')) URL.revokeObjectURL(offlineUri);
    const choice: QualityChoice = { decision: fallback ? { ...decision, quality } : decision, fallback };
    return url ? { uri: quality === 'original' ? await asLosslessPcm(url) : url, offline: false, quality: choice }
      : { uri: await asLosslessPcm(offlineUri || ''), offline: Boolean(offlineUri), quality: choice };
  }

  /** Prompt 1.10B: the quality for the current route. A route change never edits the saved preferences. */
  private streamQualityFor(server: NavidromeServerConfig | null): StreamQualityDecision {
    const conn = typeof navigator === 'undefined' ? undefined : (navigator as unknown as { connection?: { type?: string } }).connection;
    let viaTailscale = false;
    if (server) {
      try {
        const active = connectionManager.getServiceDiagnostics(buildNavidromeServiceProfile(server, this.activeSettings ?? {}))?.activeType;
        viaTailscale = active === 'tailscale_ip' || active === 'tailscale_magicdns';
      } catch { /* diagnostics unavailable */ }
    }
    return resolveStreamQuality(this.effectiveAudioConfig(), { onMobileData: conn?.type === 'cellular', viaTailscale });
  }

  /** Whether this browser reports that it can decode the file's format. Formats it does not name are attempted. */
  private browserCanDecode(track: NavidromeTrack): boolean {
    if (typeof document === 'undefined') return true;
    const suffix = (track.suffix || '').toLowerCase();
    const type = (suffix === 'm4a' && track.bitDepth) || suffix === 'alac' ? 'audio/mp4; codecs="alac"'
      : suffix === 'wma' ? 'audio/x-ms-wma'
        : suffix === 'ape' ? 'audio/ape'
          : '';
    if (!type) return true;
    try {
      return (this.htmlAudio ?? document.createElement('audio')).canPlayType(type) !== '';
    } catch {
      return true;
    }
  }

  private async resolveNativePayload(track: NavidromeTrack, queueIndex = -1, signal?: AbortSignal): Promise<{ payload: NativeMediaItemPayload | null; offline: boolean; quality: QualityChoice | null }> {
    const profileScope = this.profileScope;
    const playlistId = this.state.activePlaylistId ?? undefined;
    const playlistName = this.state.activePlaylistName ?? undefined;
    const queueSource = this.state.activeQueueSource ?? undefined;
    const resolved = await this.resolvePlayableUriForTrack(track, false, signal);
    if (profileScope !== this.profileScope || !resolved.uri) return { payload: null, offline: resolved.offline, quality: null };
    if (track.queueEntryId) {
      if (this.nativeEntryQuality.size >= 500) this.nativeEntryQuality.clear();
      this.nativeEntryQuality.set(track.queueEntryId, resolved.quality);
    }
    return {
      offline: resolved.offline,
      quality: resolved.quality,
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
        cacheKey: !resolved.offline && resolved.quality.decision.quality === 'original'
          ? originalStreamCacheKey(profileScope, this.getServerForTrack(track)?.username ?? '', track) : undefined,
        sourceBytes: resolved.quality.decision.quality === 'original' ? track.sizeBytes : undefined,
        bitRateKbps: track.bitRate,
        remoteRoute: this.isRemoteStreamRoute(track, resolved.uri),
        gainScale: this.loudnessFor(track).linear,
        rgTrackDb: track.replayGainTrackDb ?? null,
        rgAlbumDb: track.replayGainAlbumDb ?? null,
        rgTrackPeak: track.replayGainTrackPeak ?? null,
        rgAlbumPeak: track.replayGainAlbumPeak ?? null,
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

  private isRemoteStreamRoute(track: NavidromeTrack, uri: string): boolean {
    const server = this.getServerForTrack(track);
    const route = server && connectionManager.getServiceDiagnostics(buildNavidromeServiceProfile(server, this.activeSettings ?? {}));
    if (route?.activeType?.startsWith('tailscale')) return true;
    try {
      const hostname = new URL(uri).hostname;
      const [, octet] = /^100\.(\d+)\./.exec(hostname) ?? [];
      return hostname.endsWith('.ts.net') || (Number(octet) >= 64 && Number(octet) <= 127);
    } catch {
      return false;
    }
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
      /** Prompt 2.1: play downloaded files only; a missing download is skipped, never streamed. */
      offlineOnly?: boolean;
      /** Prompt 2.1: the shuffle cycle the new queue entries belong to. */
      shuffleCycle?: number;
    } = {}
  ): Promise<void> {
    if (!tracks.length) return;
    this.ensureCoordinatorHooks();
    this.cancelSourceResolution();
    this.selectionAbort = new AbortController();
    const signal = this.selectionAbort.signal;
    const started = performance.now();
    const opSeq = ++this.queueOpSeq;
    this.transportIntent++;
    this.wantsPlayback = autoPlay;
    this.nativeWindowEntries.clear();
    this.nativeWindowRequest++;
    this.nativeWindowAnchor = -1;
    if (!opts.preserveRenewalAttempt) this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
    const startPositionSec = Math.max(0, opts.startPositionSec ?? 0);

    const replacing = tracks !== this.state.queue;
    if (replacing) {
      const cycle = opts.shuffleCycle;
      this.state.queue = tracks.map(track => typeof cycle === 'number' ? { ...newQueueEntry(track), shuffleCycle: cycle } : newQueueEntry(track));
      this.state.playbackNotice = null;
      this.consecutiveFailures = 0;
    }
    this.state.offlineOnly = opts.offlineOnly ?? (replacing ? false : Boolean(this.state.offlineOnly));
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

      const { payload, offline: leadOffline, quality: leadQuality } = await this.resolveNativePayload(leadTrack, safeIdx, signal)
        .catch(() => ({ payload: null, offline: false, quality: null }));
      if (opSeq !== this.queueOpSeq) return;
      if (!payload) {
        this.pendingNativeLoad = null;
        this.state.error = this.state.offlineOnly ? OFFLINE_ONLY_MISSING
          : 'No playable online or offline source is available for the selected track.';
        this.state.playing = false;
        this.state.buffering = false;
        this.emit();
        if (autoPlay) void this.skipUnplayable(leadTrack, this.state.error);
        return;
      }

      this.state.playingOffline = leadOffline;
      this.currentQuality = leadQuality;
      this.state.pipelineInfo = formatTrackPipelineInfo(leadTrack, leadOffline, this.effectiveAudioConfig(), undefined, leadQuality);
      try {
        const windowed = this.isNativeWindowed();
        const appliedSeek = this.seekIntent;
        const appliedIntent = this.transportIntent;
        const result = await native.setQueue({
          items: [payload],
          startIndex: 0,
          startPositionMs: Math.round(this.state.positionSec * 1000),
          autoPlay: this.wantsPlayback,
          volume: this.state.volume * this.state.duckFactor,
          playbackSpeed: this.effectiveSpeed(),
          repeatMode: windowed && this.state.repeatMode === 'all' ? 'off' : this.state.repeatMode,
          revision: opSeq,
          order: windowed ? [payload.queueEntryId!] : this.getQueueEntryOrder(),
          performance: musicPerformanceSettings(this.activeSettings?.musicConfig?.performance),
          appMs: Math.round(performance.now() - started),
          sentAtMs: Date.now(),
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
        this.queueInitMs = Math.round(performance.now() - started);
        if (payload.queueEntryId) this.nativeWindowEntries.add(payload.queueEntryId);
        if (!windowed) this.syncNativeQueueOrder();
        this.applyVolumeToBackend();
        // The media service may have started just now, after the settings were first sent.
        this.applyAudioProcessing();
        if (this.effectiveSpeed() !== 1.0) void native.setPlaybackSpeed({ speed: this.effectiveSpeed() }).catch(() => undefined);
        if (this.state.repeatMode === 'one' || (!windowed && this.state.repeatMode === 'all')) {
          void native.setRepeatMode({ mode: this.state.repeatMode }).catch(() => undefined);
        }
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
          speed: this.effectiveSpeed(),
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
        if (windowed) {
          this.refreshNativeWindow(true);
        } else if (native.appendQueueItems && this.state.queue.length > 1) {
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

  private isNativeWindowed(): boolean {
    return (this.state.queue.length > 32 || this.nativeWindowAnchor >= 0) && Boolean(getNativeMediaPlugin()?.retainQueueWindow);
  }

  private refreshNativeWindow(force = false): void {
    const native = getNativeMediaPlugin();
    const index = this.state.currentIndex;
    const entryId = this.state.currentTrack?.queueEntryId;
    if (!native?.retainQueueWindow || this.pendingNativeLoad !== null || !entryId || index < 0 ||
        (!force && Math.abs(index - this.nativeWindowAnchor) < 6)) return;
    this.nativeWindowAnchor = index;
    const queue = this.state.queue;
    const start = Math.max(0, index - 4);
    const nearby = queue.slice(start, index + 25);
    this.windowAbort?.abort();
    this.windowAbort = new AbortController();
    const signal = this.windowAbort.signal;
    const request = ++this.nativeWindowRequest;
    const revision = this.queueOpSeq;
    const isCurrent = () => revision === this.queueOpSeq && request === this.nativeWindowRequest;
    void mapWithConcurrency(nearby, 3, async (track, offset) => {
      if (!track.queueEntryId || !isCurrent() || this.nativeWindowEntries.has(track.queueEntryId)) return null;
      return (await this.resolveNativePayload(track, start + offset, signal).catch(() => null))?.payload ?? null;
    }).then(async resolved => {
      if (!isCurrent()) return;
      if (entryId !== this.state.currentTrack?.queueEntryId) {
        this.refreshNativeWindow(true);
        return;
      }
      const available = nearby.map((track, offset) => Boolean(resolved[offset] || this.nativeWindowEntries.has(track.queueEntryId ?? '')));
      const center = index - start;
      let first = center;
      let last = center + 1;
      while (first > 0 && available[first - 1]) first--;
      while (last < nearby.length && available[last]) last++;
      const order = nearby.slice(first, last).map(track => track.queueEntryId!);
      const items = resolved.slice(first, last).filter((item): item is NativeMediaItemPayload => item !== null);
      const result = await native.retainQueueWindow!({ items, revision, order, currentEntryId: entryId });
      if (isCurrent() && result.ok) this.nativeWindowEntries = new Set(order);
    }).catch(() => undefined);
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
    skipOffline = false,
    fadeInSec = 0
  ): Promise<boolean> {
    const track = this.state.queue[index];
    if (!track) return false;
    const previous = this.state.currentTrack;
    if (!renewing && previousEndReason !== 'replaced' && previous?.queueEntryId && previous.queueEntryId !== track.queueEntryId &&
        this.startedEntries.has(previous.queueEntryId)) {
      this.noteShuffleEvent(previous, previousEndReason === 'auto_ended' ? 'completed' : 'skipped');
    }
    const sequence = ++this.webLoadSequence;
    this.wantsPlayback = autoPlay;
    if (autoPlay && !renewing) this.webLatency.request(previousEndReason === 'replaced' ? 'startup' : 'transition');
    else if (!autoPlay) this.webLatency.cancel();
    this.webLoadInFlight = true;
    this.webTrackEntry = undefined;
    // Prompt 1.10B: a crossfade keeps the outgoing element playing under its fade; every other load stops it.
    if (!fadeInSec) this.cancelCrossfadeTail();
    this.completeFadeIn();
    if (this.htmlAudio && this.htmlAudio !== this.crossfadeTail?.el) this.htmlAudio.pause();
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

    // Prompt 1.10B: the preloaded next track starts without another request or buffering wait.
    const standby = !renewing && !skipOffline && this.standby?.entry === track.queueEntryId ? this.standby : null;
    this.selectionAbort?.abort();
    this.selectionAbort = new AbortController();
    const signal = this.selectionAbort.signal;
    if (standby) this.standby = null;
    else this.discardStandby();
    const resolved = standby
      ? { uri: standby.uri, offline: standby.offline, quality: standby.quality }
      : await this.resolvePlayableUriForTrack(track, skipOffline, signal)
        .catch(() => ({ uri: '', offline: false, quality: { decision: this.streamQualityFor(this.getServerForTrack(track)), fallback: false } }));
    if (sequence !== this.webLoadSequence) {
      if (resolved.uri.startsWith('blob:')) URL.revokeObjectURL(resolved.uri);
      return false;
    }
    if (!resolved.uri) {
      this.webLoadInFlight = false;
      this.state.error = this.state.offlineOnly ? OFFLINE_ONLY_MISSING
        : skipOffline ? 'The downloaded file could not be played and an online stream was unavailable.'
        : 'Server unreachable and track is not downloaded for offline playback.';
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      if (autoPlay && !renewing) void this.skipUnplayable(track, this.state.error);
      return false;
    }
    if (resolved.uri.startsWith('blob:')) {
      this.activeObjectUrl = resolved.uri;
    }

    this.state.playingOffline = resolved.offline;
    this.currentQuality = resolved.quality;
    this.state.pipelineInfo = formatTrackPipelineInfo(track, resolved.offline, this.effectiveAudioConfig(), undefined, resolved.quality);
    void this.refreshCoverArtForTrack(track);

    const el = standby ? this.promoteStandbyElement(standby.el) : this.ensureWebAudioElement();
    if (!el) {
      this.webLoadInFlight = false;
      this.state.playing = false;
      this.state.buffering = false;
      this.emit();
      return false;
    }

    if (standby && el.readyState >= 1) {
      const position = this.state.positionSec;
      if (position > 0 || el.currentTime > 0) el.currentTime = Math.min(position, Number.isFinite(el.duration) ? el.duration : position);
    } else {
      el.addEventListener('loadedmetadata', () => {
        if (sequence !== this.webLoadSequence) return;
        const position = this.state.positionSec;
        if (position > 0) el.currentTime = Math.min(position, Number.isFinite(el.duration) ? el.duration : position);
      }, { once: true });
    }
    if (!standby) el.src = resolved.uri;
    this.webTrackEntry = track.queueEntryId;
    el.playbackRate = this.effectiveSpeed();
    const strip = this.strips.get(el);
    if (fadeInSec > 0 && strip && this.graph) {
      // The incoming track of a crossfade starts silent and rises to its loudness gain once it plays.
      this.graph.setStripGain(strip, 0, 0);
      this.fadingIn = { el, untilSec: Number.POSITIVE_INFINITY };
    }
    this.applyVolumeToBackend();

    if (!renewing) {
      void musicAnalytics.startTrackSession({
        profileScope: this.profileScope,
        track,
        offline: resolved.offline,
        startPositionSec: this.state.positionSec,
        playing: false,
        speed: this.effectiveSpeed(),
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
          speed: this.effectiveSpeed(),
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
        if (fadeInSec > 0 && strip && this.graph && this.fadingIn?.el === el) {
          this.graph.fadeStrip(strip, 'in', fadeInSec);
          this.fadingIn = { el, untilSec: (this.audioCtx?.currentTime ?? 0) + fadeInSec };
        }
        this.state.playing = true;
        this.state.buffering = false;
        if (!renewing) {
          this.noteEntryStarted(track);
          void this.maybeExtendContinuousRadio();
          void this.maybeExtendShuffleCycle();
        }
        this.emit();
        return true;
      } catch {
        if (sequence !== this.webLoadSequence || !this.wantsPlayback) return false;
        this.completeFadeIn();
        this.cancelCrossfadeTail();
        // The element's error event runs first and already holds the specific reason, such as an undecodable original.
        this.state.error = this.state.error ?? 'Audio playback could not start. Tap Play to retry.';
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
    if (nextIdx < 0 && await this.continueAfterQueueEnd()) return;
    if (nextIdx < 0) {
      const ended = this.state.currentTrack;
      if (ended?.queueEntryId && this.startedEntries.has(ended.queueEntryId)) this.noteShuffleEvent(ended, 'completed');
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
      // Prompt 1.10E: acknowledge the tap at once. Buffering is shown until Media3 reports that audio is playing.
      if (!this.state.playing && this.state.currentTrack) {
        this.state.buffering = true;
        this.emit();
      }
      try {
        const scope = this.profileScope;
        const entryId = this.state.currentTrack?.queueEntryId;
        if (native.configurePerformance && entryId && !this.nativeNeedsReload) {
          const resumed = await native.play({ profileScope: scope, entryId, sentAtMs: Date.now(), appMs: 0 }).catch(() => null);
          if (scope !== this.profileScope || intent !== this.transportIntent) return;
          if (resumed?.ok) {
            this.state.playing = Boolean(resumed.playing);
            this.state.buffering = !this.state.playing && Boolean(resumed.playWhenReady);
            this.state.error = null;
            this.emit();
            return;
          }
        }
        const st = await native.getState().catch(() => null);
        if (scope !== this.profileScope || intent !== this.transportIntent) return;
        const hasLoadedNativeQueue = !this.nativeNeedsReload && !st?.errorCode &&
          (!entryId || !st?.queueEntryId || entryId === st.queueEntryId) && (!st?.profileScope || st.profileScope === scope) &&
          ((st?.mediaItemCount ?? 0) > 0 || Boolean(st?.trackId));
        if (!hasLoadedNativeQueue) {
          // App was restarted or native service stopped — rehydrate persisted queue at exact saved position!
          if (!this.state.queue.length || !this.state.currentTrack) {
            await this.hydratePersistedState(this.profileScope);
          }
          if (intent !== this.transportIntent) return;
          if (!this.state.queue.length || !this.state.currentTrack) {
            this.state.playing = false;
            this.state.buffering = false;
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
        this.state.buffering = false;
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
    if (this.htmlAudio!.paused) this.webLatency.request('resume');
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
    this.cancelCrossfadeTail();
    this.completeFadeIn();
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
    this.cancelSourceResolution();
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
    this.cancelCrossfadeTail(0);
    this.discardStandby();
    this.completeFadeIn();
    if (this.htmlAudio) {
      this.htmlAudio.pause();
      this.htmlAudio.removeAttribute('src');
      this.htmlAudio.load();
    }
    this.state = { ...this.state, queue: [], currentTrack: null, currentIndex: -1, currentCoverUrl: '',
      currentArtwork: null, currentArtworkStatus: 'missing', currentArtworkSource: 'placeholder',
      positionSec: 0, durationSec: 0, playing: false, buffering: false, playingOffline: false, activeServerId: null,
      activePlaylistId: null, activePlaylistName: null, activeQueueSource: null, activeRadioSeed: null,
      pipelineInfo: '', error: null, quickRateOpen: false, nowPlayingOpen: false, offlineOnly: false, playbackNotice: null };
    this.unshuffledQueue = [];
    this.activeShuffleScopeKey = null;
    this.startedEntries.clear();
    this.consecutiveFailures = 0;
    this.readyQueueScope = null;
    this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    this.nativeWindowEntries.clear();
    this.nativeWindowRequest++;
    this.nativeWindowAnchor = -1;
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
      if (this.pendingNativeLoad !== null || this.nativeNeedsReload) {
        await this.replayQueue(index, this.wantsPlayback, 0);
        return;
      }
      this.pendingNativeTrackReason = 'manual_skip';
      const operation = this.queueOpSeq;
      const result = await native.next({ entryId: this.state.queue[index]?.queueEntryId, sentAtMs: Date.now(), appMs: 0 }).catch(() => null);
      if (operation === this.queueOpSeq && !result?.ok && this.state.queue[index]) {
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
      if (this.pendingNativeLoad !== null || this.nativeNeedsReload) {
        await this.replayQueue(prevIdx, this.wantsPlayback, 0);
        return;
      }
      this.pendingNativeTrackReason = 'manual_skip';
      const operation = this.queueOpSeq;
      const result = await native.previous({ entryId: this.state.queue[prevIdx]?.queueEntryId }).catch(() => null);
      if (operation === this.queueOpSeq && !result?.ok && this.state.queue[prevIdx]) {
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
    this.cancelCrossfadeTail();
    this.completeFadeIn();
    const native = getNativeMediaPlugin();
    if (native && this.pendingNativeLoad === null) {
      await native.seekTo({ positionMs: Math.round(clamped * 1000), sentAtMs: Date.now() }).catch(() => undefined);
    } else if (this.htmlAudio && this.webTrackEntry === this.state.currentTrack?.queueEntryId && this.htmlAudio.readyState > 0) {
      if (!this.htmlAudio.paused) this.webLatency.request('seek');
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

  /**
   * Volume and per-track loudness. Prompt 1.10B: loudness is one stage (ReplayGain or normalization, bypassed by Pure
   * Audio) applied to the active element's strip; the user's volume and ducking apply after all processing. Changes
   * are smoothed, and a crossfade's fade-in is left to finish at the new level.
   */
  private applyVolumeToBackend() {
    const loudness = this.loudnessFor(this.state.currentTrack);
    this.currentLoudness = this.state.currentTrack ? loudness : null;
    const effective = Math.max(0, Math.min(1, this.state.volume * this.state.duckFactor));
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setVolume({ volume: effective, replayGainScale: loudness.linear }).catch(() => undefined);
      return;
    }
    const el = this.htmlAudio;
    const strip = el ? this.strips.get(el) : undefined;
    if (this.graph) {
      this.graph.setVolume(effective);
      if (strip && el) {
        const fading = this.fadingIn?.el === el && (this.audioCtx?.currentTime ?? 0) < this.fadingIn.untilSec;
        if (fading) strip.restingGain = loudness.linear;
        else this.graph.setStripGain(strip, loudness.linear);
      }
    }
    if (el) el.volume = this.graph && strip ? 1.0 : Math.min(1, effective * loudness.linear);
  }

  private loudnessFor(track: NavidromeTrack | null): LoudnessResolution {
    return resolveLoudnessGain(track, loudnessPrefsFromConfig(this.effectiveAudioConfig()));
  }

  /** Playback speed sent to the player. Pure Audio holds 1x and keeps the saved speed for Custom. */
  private effectiveSpeed(): number {
    return this.getAudioProcessingChain().speedLocked ? 1 : this.state.speed;
  }

  private effectiveAudioConfig(): Partial<MusicConfig> | undefined {
    const config = this.activeSettings?.musicConfig;
    return this.audioPreview ? { ...(config ?? {}), ...this.audioPreview } : config;
  }

  private audioCapabilities(): PlatformAudioCapabilities {
    if (!getNativeMediaPlugin()) return WEB_AUDIO_CAPABILITIES;
    const info = this.nativeAudioInfo;
    if (!info || info.dynamicsProcessing !== false) return ANDROID_DYNAMICS_CAPABILITIES;
    return {
      platform: 'android', tenBandEqualizer: false, equalizerBands: info.deviceEqualizerBands || 5, compressor: false, limiter: false,
      positiveGain: false, crossfade: false, gapless: 'sample_accurate',
    };
  }

  private chainCache: { key: string; chain: AudioProcessingChain } | null = null;
  private lastSpeedLocked: boolean | null = null;

  /** The processing chain for the current settings (or a live preview) on this platform. */
  public getAudioProcessingChain(config: Partial<MusicConfig> | null | undefined = this.effectiveAudioConfig()): AudioProcessingChain {
    const caps = this.audioCapabilities();
    const key = `${this.audioSettingsSignature(config)}|${JSON.stringify(caps)}`;
    if (this.chainCache?.key === key) return this.chainCache.chain;
    const chain = resolveAudioProcessingChain(config, caps);
    this.chainCache = { key, chain };
    return chain;
  }

  private audioSettingsSignature(config: Partial<MusicConfig> | null | undefined): string {
    const c = config ?? {};
    return JSON.stringify([c.audioMode, c.eqEnabled, c.eqPreset, c.eqBandsDb, c.eqBands10Db, c.eqLegacyMirror, c.eqPreampDb,
      c.replayGainMode, c.normalizeVolume, c.normalizationTargetLufs, c.compressorEnabled, c.compressorStrength, c.limiterEnabled,
      c.clippingProtection, c.crossfadeSec, c.gaplessEnabled, c.streamQuality, c.streamQualityByRoute, c.originalFallback]);
  }

  private applyPlaybackPerformance(): void {
    const native = getNativeMediaPlugin();
    if (!native?.configurePerformance) return;
    const settings = musicPerformanceSettings(this.activeSettings?.musicConfig?.performance);
    const signature = JSON.stringify(settings);
    if (signature === this.appliedPerformance) return;
    this.appliedPerformance = signature;
    void native.configurePerformance(settings).catch(() => {
      if (this.appliedPerformance === signature) this.appliedPerformance = '';
    });
  }

  /**
   * Applies the current processing settings in place: no reload, no queue change, no new listening session. Pure
   * Audio switches to the direct path; Custom restores the saved settings, which Pure Audio never deletes.
   */
  public applyAudioProcessing(): void {
    const chain = this.getAudioProcessingChain();
    const native = getNativeMediaPlugin();
    if (native) {
      this.applyPlaybackPerformance();
      if (native.setAudioProcessing) {
        void native.setAudioProcessing({
          mode: chain.mode, eqEnabled: chain.eqEnabled, bandsDb: chain.bandsDb, preampDb: chain.preampDb, headroomDb: chain.headroomDb,
          compressor: chain.compressor, limiterEnabled: Boolean(chain.limiter),
          loudness: { replayGainMode: chain.loudness.replayGainMode, normalize: chain.loudness.normalize, targetLufs: chain.loudness.targetLufs },
        }).then(() => this.refreshAudioOutputInfo()).catch(() => undefined);
      } else if (typeof native.setEqualizer === 'function') {
        void native.setEqualizer({ enabled: chain.eqEnabled, bandsDb: tenBandsToLegacy(chain.bandsDb) })
          .then(() => this.refreshAudioOutputInfo()).catch(() => undefined);
      } else if (!this.nativeAudioInfo) {
        void this.refreshAudioOutputInfo();
      }
    } else {
      // Native loudness is resolved by the service per track; on the web it is the active element's strip gain.
      this.graph?.apply(chain);
      this.applyVolumeToBackend();
    }
    if (this.lastSpeedLocked !== null && this.lastSpeedLocked !== chain.speedLocked) {
      const speed = this.effectiveSpeed();
      if (native) void native.setPlaybackSpeed({ speed }).catch(() => undefined);
      else if (this.htmlAudio) this.htmlAudio.playbackRate = speed;
    }
    this.lastSpeedLocked = chain.speedLocked;
    if (this.state.currentTrack) {
      this.state.pipelineInfo = formatTrackPipelineInfo(this.state.currentTrack, this.state.playingOffline, this.effectiveAudioConfig(), undefined, this.currentQuality);
    }
  }

  /** Live preview while a slider moves. Cleared when the saved settings change. */
  public previewAudioSettings(patch: Partial<MusicConfig> | null): void {
    this.audioPreview = patch;
    this.applyAudioProcessing();
    this.emit();
  }

  /** Reads what Android reports about the processing chain and output route. */
  public async refreshAudioOutputInfo(): Promise<void> {
    const native = getNativeMediaPlugin();
    if (!native?.getAudioOutputInfo) return;
    this.lastNativeAudioInfoRefreshAt = Date.now();
    const info = await native.getAudioOutputInfo().catch(() => null);
    if (!info) return;
    const capabilityChanged = info.dynamicsProcessing !== this.nativeAudioInfo?.dynamicsProcessing;
    this.nativeAudioInfo = info;
    if (capabilityChanged) {
      this.chainCache = null;
      this.applyAudioProcessing();
    }
    this.emit();
  }

  /** Prompt 1.10B: the six quality layers, from the original file to the output device. */
  public getAudioQualityLayers(): AudioQualityLayer[] {
    const track = this.state.currentTrack;
    const native = getNativeMediaPlugin();
    const decision = this.currentQuality?.decision ?? this.streamQualityFor(this.getServerForTrack(track));
    return describeAudioQualityLayers({
      track,
      offline: this.state.playingOffline,
      quality: decision,
      qualityLabel: getStreamQualityParams(decision.quality).label,
      fallbackApplied: this.currentQuality?.fallback,
      chain: this.getAudioProcessingChain(),
      loudness: track ? this.loudnessFor(track) : null,
      platform: native ? 'android' : 'web',
      decoderFormat: native ? this.nativeAudioInfo?.decoderFormat || null : null,
      graphSampleRate: native ? null : this.audioCtx?.sampleRate ?? null,
      windowsHost: !native && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent),
      outputDevice: native ? this.nativeAudioInfo?.outputDevice || null : null,
      mixerSampleRate: native ? this.nativeAudioInfo?.mixerSampleRate || null : null,
      outputTrack: native && this.nativeAudioInfo?.output?.sampleRate ? this.nativeAudioInfo.output : null,
      bitPerfect: native ? this.nativeAudioInfo?.bitPerfect || null : null,
    });
  }

  /** Prompt 1.10B: advanced audio diagnostics. No URLs, credentials or device names. */
  public getAudioDiagnostics() {
    const chain = this.getAudioProcessingChain();
    const track = this.state.currentTrack;
    const loudness = track ? this.loudnessFor(track) : null;
    const native = getNativeMediaPlugin();
    return {
      mode: chain.mode,
      stages: chain.stages,
      preampDb: chain.preampDb,
      headroomDb: chain.headroomDb,
      eqBandsDb: chain.eqEnabled ? chain.bandsDb : null,
      loudness: loudness && track ? {
        gainDb: loudness.gainDb, note: loudness.note, peakLimited: loudness.peakLimited,
        trackGainDb: track.replayGainTrackDb ?? null, albumGainDb: track.replayGainAlbumDb ?? null,
        trackPeak: track.replayGainTrackPeak ?? null, albumPeak: track.replayGainAlbumPeak ?? null,
      } : null,
      quality: this.currentQuality ? { requested: this.currentQuality.decision.quality, reason: this.currentQuality.decision.reason, fallback: this.currentQuality.fallback } : null,
      gapless: { enabled: chain.gapless, kind: this.audioCapabilities().gapless, nextPreloaded: Boolean(this.standby && this.standby.el.readyState >= 3) },
      crossfade: { seconds: chain.crossfadeSec, inProgress: Boolean(this.crossfadeTail) },
      path: native ? (this.nativeAudioInfo?.processingActive ? 'Android DynamicsProcessing' : 'Android direct') : this.graph
        ? (chain.mode === 'custom' && chain.processing ? 'Web Audio processing chain' : 'Web Audio direct path') : 'Audio element without Web Audio',
      graphSampleRate: native ? null : this.audioCtx?.sampleRate ?? null,
      graphState: native ? null : this.audioCtx?.state ?? null,
      native: native ? this.nativeAudioInfo : null,
    };
  }

  private promoteStandbyElement(el: HTMLAudioElement): HTMLAudioElement {
    const previous = this.htmlAudio;
    this.htmlAudio = el;
    if (previous && previous !== el && previous !== this.crossfadeTail?.el) this.releaseElement(previous);
    return el;
  }

  public setSpeed(speed: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, Number(speed) || 1));
    this.state.speed = clamped;
    // Pure Audio holds 1x; the chosen speed is kept and returns with Custom Audio.
    const applied = this.effectiveSpeed();
    musicAnalytics.onPlaybackStateChange({
      playing: this.state.playing,
      buffering: this.state.buffering,
      positionSec: this.state.positionSec,
      durationSec: this.state.durationSec,
      speed: applied,
    });
    const native = getNativeMediaPlugin();
    if (native) {
      void native.setPlaybackSpeed({ speed: applied }).catch(() => undefined);
    } else if (this.htmlAudio) {
      this.htmlAudio.playbackRate = applied;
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
      const restored = [...this.unshuffledQueue];
      let index = current ? restored.findIndex(t => t.queueEntryId === current.queueEntryId) : 0;
      if (current && index < 0) {
        // Prompt 2.1: the current entry belongs to a later shuffle cycle. Keep it playing in its original place.
        index = restored.findIndex(t => shuffleTrackKey(t) === shuffleTrackKey(current));
        if (index >= 0) restored[index] = current;
        else restored.unshift(current);
        index = Math.max(0, index);
      }
      this.state.queue = restored;
      this.state.currentIndex = index;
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
    if (native) void native.setRepeatMode({ mode: this.isNativeWindowed() && next === 'all' ? 'off' : next }).catch(() => undefined);
    this.emit();
    this.persistStateNow();
  }

  /** Compatibility preview for five- or ten-band curves. Saved settings still arrive through setContext. */
  public applyEqualizerConfig(enabled: boolean, bandsDb: number[]): void {
    const config = this.activeSettings?.musicConfig;
    const ten = bandsDb.length === 10 ? bandsDb : legacyBandsToTen(bandsDb);
    this.previewAudioSettings({ ...equalizerSettingsPatch({ enabled, presetId: 'custom', bandsDb: ten, preampDb: resolveEqualizer(config).preampDb }) });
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
    if (native?.appendQueueItems && !this.isNativeWindowed()) {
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
    this.appendQueueEntries(list, true);
  }

  /**
   * Appends entries to the queue and to the native player. Added tracks join the selection a shuffle cycles
   * through; a new cycle of that selection (Prompt 2.1) does not.
   */
  private appendQueueEntries(list: NavidromeTrack[], joinSelection: boolean): void {
    const firstNewIndex = this.state.queue.length;
    this.state.queue = [...this.state.queue, ...list];
    if (joinSelection || !this.state.shuffle) {
      this.unshuffledQueue = this.state.shuffle ? [...this.unshuffledQueue, ...list] : this.state.queue;
    }
    this.syncNativeQueueOrder();
    this.emit();
    this.persistStateNow();
    const native = getNativeMediaPlugin();
    if (native?.appendQueueItems && !this.isNativeWindowed()) {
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
    if (this.isNativeWindowed()) {
      this.refreshNativeWindow(true);
      return;
    }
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

  public setNowPlayingOpen(open: boolean, tab: 'player' | 'details' | 'stats' | 'queue' = 'player'): void {
    this.state.nowPlayingOpen = open;
    this.state.queueDrawerOpen = open && tab === 'queue';
    this.state.nowPlayingDetails = open && tab === 'details';
    this.state.nowPlayingView = open ? tab : 'player';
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
    this.cancelSourceResolution();
    this.webLatency = new PlaybackLatencyWindow();
    this.appliedPerformance = '';
    if (this.crossfadeTail) clearTimeout(this.crossfadeTail.timer);
    this.crossfadeTail = null;
    this.standby = null;
    this.preparingStandby = null;
    this.fadingIn = null;
    this.crossfadeArmedFor = null;
    this.graph = null;
    this.strips = new WeakMap();
    this.webElements = [];
    this.analyser = null;
    this.audioSignature = '';
    this.audioPreview = null;
    this.chainCache = null;
    this.lastSpeedLocked = null;
    this.nativeAudioInfo = null;
    this.lastNativeAudioInfoRefreshAt = 0;
    this.nativeEntryQuality.clear();
    this.qualityFallbackKey = null;
    this.currentQuality = null;
    this.currentLoudness = null;
    this.hydratedScope = null;
    this.readyQueueScope = null;
    this.profileScope = 'local_primary';
    this.activeServer = null;
    this.activeSettings = null;
    this.drainingNativeJournal.clear();
    this.nativeRenewalAttempt = null;
    this.nativeNeedsReload = false;
    this.nativeWindowEntries.clear();
    this.nativeWindowRequest++;
    this.nativeWindowAnchor = -1;
    if (this.nativePollTimer !== null) window.clearInterval(this.nativePollTimer);
    this.nativePollTimer = null;
    this.unshuffledQueue = [];
    this.activeShuffleScopeKey = null;
    this.startedEntries.clear();
    this.extendingShuffle = false;
    this.consecutiveFailures = 0;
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
