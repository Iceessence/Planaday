// Coordinated Audio System & Native Android AudioAttributes Router
// - Routes Alarms & Timer Completions through AudioAttributes.USAGE_ALARM (system Alarm volume),
//   Pomodoro/Stopwatch Laps through configurable Alarm/Notification/Media streams,
//   Ordinary Reminders through USAGE_NOTIFICATION, and Music/Soundscapes through USAGE_MEDIA.
// - Never silently mutates the user's hardware volume settings.
// - Coordinates Alarms/Timers cleanly with Music playback (pause, duck, continue, fade_out) and
//   remembers whether music was ALREADY paused so user-paused music never unexpectedly resumes.
// - Prevents duplicate/overlapping alert playback across simultaneous timers and alarms.

import { audioEngine } from './audio';
import { alarmRampSeconds, alarmVolumePercent, playbackGain } from './alarmVolume';
import { blobToArrayBuffer, db, DEFAULT_AUDIO_ROUTING_PREFS } from './db';
import type {
  AlarmMusicInteractionPolicy,
  AndroidAudioStreamCategory,
  AudioRoutingPreferences,
  ChimeStyle,
  NotificationPreferences,
} from './types';

export type PlanadayAudioCategory =
  | 'alarm'
  | 'timer_completion'
  | 'pomodoro_completion'
  | 'stopwatch_lap'
  | 'reminder'
  | 'music'
  | 'soundscape';

export interface NativeAudioDiagnostics {
  nativeAvailable: boolean;
  alarmVolume?: number;
  alarmMaxVolume?: number;
  notificationVolume?: number;
  notificationMaxVolume?: number;
  mediaVolume?: number;
  mediaMaxVolume?: number;
  ringerMode?: number; // 0=SILENT, 1=VIBRATE, 2=NORMAL
  notificationsEnabled?: boolean;
  canScheduleExactAlarms?: boolean;
  dndFilter?: number; // 1=ALL, 2=PRIORITY, 3=NONE, 4=ALARMS
  lastAlert?: NativePlaybackDiagnostics;
  lastPreview?: NativePlaybackDiagnostics;
  lastOneShot?: NativePlaybackDiagnostics;
}

export interface NativePlaybackDiagnostics {
  configuredVolumePercent: number;
  targetGain: number;
  initialGain: number | null;
  maximumAppliedGain: number | null;
  lastAppliedGain: number | null;
  rampElapsedMs: number;
  rampSec: number;
  rampComplete: boolean;
  playing: boolean;
  playbackStarted: boolean;
  intentionallySilent: boolean;
  fallbackUsed: boolean;
  duplicateSuppressed: boolean;
  soundSource: string;
  usage: AndroidAudioStreamCategory;
  audioAttributesUsage: number;
  audioContentType: number;
  stream: number;
  alarmVolumeAtStart: number;
  alarmVolume: number;
  alarmMaxVolume: number;
  mediaVolumeAtStart: number;
  mediaVolume: number;
  systemVolumeChangeObserved: boolean;
}

interface PlanadayAlarmAudioNativePlugin {
  startAlarm(opts: {
    alertId: string;
    title: string;
    body: string;
    usage: AndroidAudioStreamCategory;
    soundId: string;
    customBase64?: string;
    customExt?: string;
    volume: number;
    configuredVolume?: number;
    rampSec: number;
    loop: boolean;
    vibrate: boolean;
    musicPolicy: AlarmMusicInteractionPolicy;
    duckLevel: number;
    autoResume: boolean;
    delivery?: AlarmLoopDelivery;
  }): Promise<{ ok: boolean }>;
  stopAlarm(opts?: { alertId?: string; occurrenceAtMs?: number }): Promise<{ ok: boolean }>;
  playOnce(opts: {
    usage: AndroidAudioStreamCategory;
    soundId: string;
    customBase64?: string;
    customExt?: string;
    volume: number;
  }): Promise<{ ok: boolean; suppressed?: boolean; usage?: string }>;
  playAlarmPreview?(opts: {
    soundId: string;
    customBase64?: string;
    customExt?: string;
    volume: number;
    rampSec: number;
  }): Promise<{ ok: boolean; suppressed?: boolean; silent?: boolean }>;
  stopAlarmPreview?(): Promise<{ ok: boolean }>;
  openAlarmVolumeSettings?(): Promise<{ ok: boolean }>;
  cacheCustomAlarmSound?(opts: {
    soundId: string; base64: string; ext?: string;
  }): Promise<{ ok: boolean }>;
  getAudioDiagnostics(): Promise<NativeAudioDiagnostics>;
  drainPendingEvents?(): Promise<{ events?: NativeAlarmEvent[] }>;
  addListener?(
    eventName: 'alarmAudioEvent',
    listener: (ev: NativeAlarmEvent) => void
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

interface AlarmLoopDelivery {
  key: string;
  atMs: number;
  revision: string;
  maxRingMs: number;
  autoSnooze: boolean;
}

export interface NativeAlarmEvent {
  alertId: string;
  action: 'dismiss' | 'snooze' | 'fired' | 'missed' | 'skip_occurrence' | 'open_upcoming' | 'open_route' | 'unpin_notification';
  timestampMs?: number;
  handled?: boolean;
  localKey?: string;
  occurrenceAtMs?: number;
  skippedAtMs?: number;
  revision?: string;
  alreadySkipped?: boolean;
  route?: string;
}

export interface MusicAlertHooks {
  isPlaying: () => boolean;
  pauseForAlert: () => void;
  setDuckFactor: (factor: number) => void;
  fadeOutForAlert: (durationMs?: number) => void;
  resumeAfterAlert: () => void;
}

function getNativeAlarmAudioPlugin(): PlanadayAlarmAudioNativePlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { PlanadayAlarmAudio?: PlanadayAlarmAudioNativePlugin } };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  return cap.Plugins?.PlanadayAlarmAudio ?? null;
}

export function hasNativeAlarmAudioPlugin(): boolean {
  return getNativeAlarmAudioPlugin() !== null;
}

export function resolveAudioStreamForCategory(
  category: PlanadayAudioCategory,
  routing?: Partial<AudioRoutingPreferences>
): AndroidAudioStreamCategory {
  const cfg: AudioRoutingPreferences = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(routing ?? {}) };
  switch (category) {
    case 'alarm':
      return 'alarm';
    case 'timer_completion':
      return cfg.timerCompletionStream || 'alarm';
    case 'pomodoro_completion':
      return cfg.pomodoroCompletionStream || 'alarm';
    case 'stopwatch_lap':
      return cfg.stopwatchLapStream || 'notification';
    case 'reminder':
      return cfg.remindersStream || 'notification';
    case 'music':
    case 'soundscape':
    default:
      return 'media';
  }
}

async function resolveCustomBlobBase64(soundId?: string): Promise<{ base64?: string; ext?: string }> {
  if (!soundId || !soundId.startsWith('blob:')) return {};
  const hash = soundId.slice(5);
  try {
    const rec = await db.blobs.get(hash);
    const raw = rec?.data || rec?.blob;
    if (!raw) return {};
    const ab = await blobToArrayBuffer(raw);
    const bytes = new Uint8Array(ab);
    if (bytes.byteLength === 0 || bytes.byteLength > 8 * 1024 * 1024) return {};
    let bin = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    const extFromName = rec?.name?.split('.').pop()?.toLowerCase() || '';
    const ext = /^[a-z0-9]{2,5}$/.test(extFromName)
      ? extFromName
      : rec?.mimeType?.includes('wav')
        ? 'wav'
        : rec?.mimeType?.includes('ogg')
          ? 'ogg'
          : 'mp3';
    return { base64: btoa(bin), ext };
  } catch {
    return {};
  }
}

class CoordinatedAudioManager {
  private musicHooks: MusicAlertHooks | null = null;
  private activeAlerts = new Map<string, { policy: AlarmMusicInteractionPolicy; autoResume: boolean; startedAt: number }>();
  private wasMusicPlayingBeforeAlert = false;
  private recentBurstKeys = new Map<string, number>();
  private activeLoopId: string | null = null;
  private previewGeneration = 0;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private previewActive = false;

  public registerMusicHooks(hooks: MusicAlertHooks | null): () => void {
    this.musicHooks = hooks;
    return () => {
      if (this.musicHooks === hooks) this.musicHooks = null;
    };
  }

  public getActiveAlertIds(): string[] {
    return Array.from(this.activeAlerts.keys());
  }

  public getWasMusicPlayingBeforeAlert(): boolean {
    return this.wasMusicPlayingBeforeAlert;
  }

  private beginMusicCoordination(alertId: string, policy: AlarmMusicInteractionPolicy, duckLevelPct: number, autoResume: boolean) {
    if (this.activeAlerts.size === 0) {
      this.wasMusicPlayingBeforeAlert = Boolean(this.musicHooks?.isPlaying());
    }
    this.activeAlerts.set(alertId, { policy, autoResume, startedAt: Date.now() });

    if (!this.wasMusicPlayingBeforeAlert || !this.musicHooks) return;
    if (policy === 'pause') {
      this.musicHooks.pauseForAlert();
    } else if (policy === 'duck') {
      this.musicHooks.setDuckFactor(Math.max(0.05, Math.min(0.8, duckLevelPct / 100)));
    } else if (policy === 'fade_out') {
      this.musicHooks.fadeOutForAlert(1400);
    }
  }

  private finishMusicCoordination(alertId?: string) {
    const entry = alertId ? this.activeAlerts.get(alertId) : Array.from(this.activeAlerts.values())[0];
    if (alertId) this.activeAlerts.delete(alertId);
    else this.activeAlerts.clear();

    if (this.activeAlerts.size > 0) return;

    const shouldResume = Boolean(this.wasMusicPlayingBeforeAlert && (entry?.autoResume ?? true));
    const policy = entry?.policy ?? 'duck';
    this.wasMusicPlayingBeforeAlert = false;

    if (!this.musicHooks) return;
    this.musicHooks.setDuckFactor(1.0);
    if (shouldResume && (policy === 'pause' || policy === 'fade_out')) {
      this.musicHooks.resumeAfterAlert();
    }
  }

  /**
   * Starts a continuous looping alarm or urgent timer completion sound.
   * On Android Capacitor, uses native PlanadayAlarmAudioService (AudioAttributes.USAGE_ALARM)
   * so muting Media volume does NOT silence the alarm!
   */
  public async startAlertLoop(opts: {
    alertId: string;
    category: 'alarm' | 'timer_completion' | 'pomodoro_completion';
    title: string;
    body: string;
    soundId?: string;
    volume01: number;
    rampSec?: number;
    vibrate?: boolean;
    prefs?: Partial<NotificationPreferences>;
    delivery?: AlarmLoopDelivery;
  }): Promise<{ usedNative: boolean; stream: AndroidAudioStreamCategory; started: boolean }> {
    const routing = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(opts.prefs?.audioRouting ?? {}) };
    const stream = resolveAudioStreamForCategory(opts.category, routing);
    const soundId = opts.soundId && opts.soundId !== 'default' ? opts.soundId : 'sunrise_harp';
    const configured = playbackGain(opts.volume01);
    const relVol = opts.prefs?.soundEnabled === false ? 0 : configured;
    const rampSec = alarmRampSeconds(opts.rampSec, 15);

    const native = getNativeAlarmAudioPlugin();
    if (this.activeLoopId === opts.alertId) return { usedNative: Boolean(native), stream, started: true };
    this.stopAlarmPreview();
    this.activeLoopId = opts.alertId;
    if (relVol > 0) this.beginMusicCoordination(opts.alertId, routing.alarmMusicPolicy, routing.duckLevelPct, routing.autoResumeMusicAfterAlert);

    if (native) {
      try {
        const custom = relVol > 0 ? await resolveCustomBlobBase64(soundId) : {};
        if (custom.base64 && native.cacheCustomAlarmSound) {
          await native.cacheCustomAlarmSound({ soundId, base64: custom.base64, ext: custom.ext }).catch(() => undefined);
        }
        if (this.activeLoopId !== opts.alertId) return { usedNative: false, stream, started: false };
        const result = await native.startAlarm({
          alertId: opts.alertId,
          title: opts.title,
          body: opts.body,
          usage: stream,
          soundId,
          customBase64: native.cacheCustomAlarmSound ? undefined : custom.base64,
          customExt: native.cacheCustomAlarmSound ? undefined : custom.ext,
          volume: relVol,
          configuredVolume: configured,
          rampSec,
          loop: true,
          vibrate: opts.vibrate !== false,
          musicPolicy: routing.alarmMusicPolicy,
          duckLevel: Math.max(0.05, Math.min(0.8, routing.duckLevelPct / 100)),
          autoResume: routing.autoResumeMusicAfterAlert,
          delivery: opts.delivery,
        });
        return { usedNative: true, stream, started: result.ok };
      } catch {
        await this.stopAlertLoop(opts.alertId);
        return { usedNative: false, stream, started: false };
      }
    }

    try {
      await audioEngine.startAlarmLoop(soundId, relVol, rampSec);
      return { usedNative: false, stream, started: this.activeLoopId === opts.alertId };
    } catch {
      if (this.activeLoopId === opts.alertId) await this.stopAlertLoop(opts.alertId);
      return { usedNative: false, stream, started: false };
    }
  }

  public async stopAlertLoop(alertId?: string, occurrenceAtMs?: number): Promise<void> {
    if (!alertId || this.activeLoopId === alertId) {
      if (this.activeLoopId) audioEngine.stopAlarmLoop();
      this.activeLoopId = null;
    }
    const native = getNativeAlarmAudioPlugin();
    if (native) {
      await native.stopAlarm(alertId ? { alertId, occurrenceAtMs } : undefined).catch(() => undefined);
    }
    if (!alertId || this.activeAlerts.has(alertId)) this.finishMusicCoordination(alertId);
  }

  public async startAlarmPreview(soundId: string, volume: number, rampSec: number): Promise<boolean> {
    this.stopAlarmPreview();
    if (this.activeLoopId !== null) return false;
    const target = playbackGain(volume);
    const duration = alarmRampSeconds(rampSec, 0);
    const native = getNativeAlarmAudioPlugin();
    const generation = this.previewGeneration;
    this.previewActive = true;
    if (native) {
      const custom = target > 0 ? await resolveCustomBlobBase64(soundId) : {};
      if (generation !== this.previewGeneration) return false;
      const result = await native.playAlarmPreview?.({
        soundId, volume: target, rampSec: duration, customBase64: custom.base64, customExt: custom.ext,
      }).catch(() => undefined);
      if (generation !== this.previewGeneration) return false;
      if (!result?.ok || result.silent) {
        this.previewActive = false;
        return Boolean(result?.ok);
      }
    } else {
      if (target === 0) {
        this.previewActive = false;
        return true;
      }
      void audioEngine.startAlarmLoop(soundId, target, duration);
    }
    this.previewTimer = setTimeout(() => this.stopAlarmPreview(), duration ? duration * 1000 + 5000 : 15_000);
    return true;
  }

  public stopAlarmPreview(): void {
    this.previewGeneration++;
    clearTimeout(this.previewTimer);
    if (!this.previewActive) return;
    this.previewActive = false;
    const native = getNativeAlarmAudioPlugin();
    if (native) void native.stopAlarmPreview?.().catch(() => undefined);
    else audioEngine.stopAlarmLoop();
  }

  public async openAlarmVolumeSettings(): Promise<boolean> {
    return Boolean((await getNativeAlarmAudioPlugin()?.openAlarmVolumeSettings?.().catch(() => undefined))?.ok);
  }

  /**
   * Plays a one-shot alert (timer completion chime, Pomodoro ding, stopwatch lap tick, reminder, or Settings category test)
   * with duplicate burst suppression (2.5s dedupe window) and exact Android AudioAttributes stream routing!
   */
  public async playCategoryBurst(opts: {
    category: PlanadayAudioCategory;
    soundId?: string;
    volume01?: number;
    dedupeKey?: string;
    prefs?: Partial<NotificationPreferences>;
    coordinateMusic?: boolean;
  }): Promise<{ usedNative: boolean; stream: AndroidAudioStreamCategory; suppressed?: boolean }> {
    const routing = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(opts.prefs?.audioRouting ?? {}) };
    const stream = resolveAudioStreamForCategory(opts.category, routing);

    if (opts.dedupeKey) {
      const now = Date.now();
      const prev = this.recentBurstKeys.get(opts.dedupeKey) ?? 0;
      if (now - prev < 2500) {
        return { usedNative: false, stream, suppressed: true };
      }
      this.recentBurstKeys.set(opts.dedupeKey, now);
      if (this.recentBurstKeys.size > 60) {
        for (const [k, ts] of this.recentBurstKeys) {
          if (now - ts > 15000) this.recentBurstKeys.delete(k);
        }
      }
    }

    const soundId = opts.soundId && opts.soundId !== 'default' ? opts.soundId : opts.prefs?.chimeStyle || 'bell';
    const relVol = opts.prefs?.soundEnabled === false ? 0
      : playbackGain(opts.volume01 ?? alarmVolumePercent(opts.prefs?.volume, 75) / 100);
    if (relVol === 0) return { usedNative: false, stream };
    const shouldCoord =
      opts.coordinateMusic !== false &&
      (opts.category === 'alarm' || opts.category === 'timer_completion' || opts.category === 'pomodoro_completion');

    const burstId = `burst_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (shouldCoord) {
      this.beginMusicCoordination(burstId, routing.alarmMusicPolicy, routing.duckLevelPct, routing.autoResumeMusicAfterAlert);
    }

    try {
      const native = getNativeAlarmAudioPlugin();
      if (native) {
        const custom = await resolveCustomBlobBase64(soundId);
        const result = await native.playOnce({
          usage: stream,
          soundId,
          customBase64: custom.base64,
          customExt: custom.ext,
          volume: relVol,
        });
        if (result?.suppressed) {
          if (shouldCoord) this.finishMusicCoordination(burstId);
          return { usedNative: false, stream, suppressed: true };
        }
        if (shouldCoord) {
          setTimeout(() => this.finishMusicCoordination(burstId), 2600);
        }
        return { usedNative: true, stream };
      }

      if (this.activeLoopId || this.previewActive) {
        if (shouldCoord) this.finishMusicCoordination(burstId);
        return { usedNative: false, stream, suppressed: true };
      }
      const classicChimes = new Set(['soft', 'bell', 'complete', 'marimba', 'classic_alarm', 'woodblock', 'bright']);
      if (classicChimes.has(soundId)) {
        audioEngine.playChime(soundId as ChimeStyle | 'complete', relVol);
      } else {
        await audioEngine.playRingtoneOnce(soundId, relVol);
      }
      if (shouldCoord) {
        setTimeout(() => this.finishMusicCoordination(burstId), 2400);
      }
      return { usedNative: false, stream };
    } catch {
      if (shouldCoord) this.finishMusicCoordination(burstId);
      return { usedNative: false, stream };
    }
  }

  public async getNativeAudioDiagnostics(): Promise<NativeAudioDiagnostics> {
    const native = getNativeAlarmAudioPlugin();
    if (!native) return { nativeAvailable: false };
    try {
      const res = await native.getAudioDiagnostics();
      return { ...res, nativeAvailable: true };
    } catch {
      return { nativeAvailable: false };
    }
  }

  public subscribeNativeAlarmEvents(
    handler: (ev: NativeAlarmEvent) => void
  ): () => void {
    const native = getNativeAlarmAudioPlugin();
    if (!native) return () => undefined;
    let disposed = false;
    let removeFn: (() => void) | null = null;

    if (native.addListener) {
      const res = native.addListener('alarmAudioEvent', (ev) => {
        if (!disposed) handler(ev);
      });
      if (res && typeof (res as Promise<{ remove: () => Promise<void> }>).then === 'function') {
        void (res as Promise<{ remove: () => Promise<void> }>).then((h) => {
          if (disposed) void h.remove();
          else removeFn = () => void h.remove();
        });
      } else if (res && 'remove' in res) {
        removeFn = () => (res as { remove: () => void }).remove();
      }
    }
    if (native.drainPendingEvents) {
      void native.drainPendingEvents().then((out) => {
        if (disposed || !Array.isArray(out?.events)) return;
        for (const ev of out.events) handler(ev);
      }).catch(() => undefined);
    }
    return () => {
      disposed = true;
      removeFn?.();
    };
  }

  public __resetForTests(): void {
    this.stopAlarmPreview();
    this.activeLoopId = null;
    this.activeAlerts.clear();
    this.wasMusicPlayingBeforeAlert = false;
    this.recentBurstKeys.clear();
  }
}

export const audioCoordinator = new CoordinatedAudioManager();
