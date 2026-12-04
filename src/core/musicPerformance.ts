import { sha256Bytes } from './portableCrypto';
import type { NavidromeTrack } from './navidrome';

export interface MusicPerformancePreferences {
  preloadMode?: 'off' | 'battery' | 'balanced' | 'instant' | 'custom';
  nextTracks?: number;
  previousTracks?: number;
  preloadSeconds?: number;
  preloadBudgetMb?: number;
  preloadOnCellular?: boolean;
  preloadOnTailscale?: boolean;
  preloadWhenCharging?: boolean;
  cacheMb?: number;
  /** Fill the temporary stream cache until 1 GiB of device storage remains free. */
  cacheUnlimited?: boolean;
  fullTrackCache?: boolean;
  bufferMode?: 'low_latency' | 'balanced' | 'stable' | 'custom';
  startupMs?: number;
  minBufferMs?: number;
  maxBufferMs?: number;
}

const modes = {
  off: [0, 0, 0],
  battery: [1, 0, 6],
  balanced: [2, 1, 18],
  instant: [4, 1, 35],
  custom: [2, 1, 18],
} as const;

function bounded(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value!))) : fallback;
}

export function musicPerformanceSettings(settings?: MusicPerformancePreferences) {
  const mode = settings?.preloadMode ?? 'balanced';
  const preset = modes[mode] ?? modes.balanced;
  const custom = mode === 'custom';
  const bufferMode = settings?.bufferMode ?? 'balanced';
  const [startup, minBuffer, maxBuffer] = bufferMode === 'stable' ? [1100, 15000, 45000]
    : bufferMode === 'low_latency' ? [100, 4500, 20000] : [250, 8000, 32000];
  const startupMs = bufferMode === 'custom' ? bounded(settings?.startupMs, startup, 100, 2500) : startup;
  const minBufferMs = bufferMode === 'custom' ? bounded(settings?.minBufferMs, minBuffer, 3000, 30000) : minBuffer;
  return {
    nextTracks: custom ? bounded(settings?.nextTracks, preset[0], 0, 5) : preset[0],
    previousTracks: custom ? bounded(settings?.previousTracks, preset[1], 0, 4) : preset[1],
    preloadSeconds: custom ? bounded(settings?.preloadSeconds, preset[2], 3, 60) : preset[2],
    preloadBudgetMb: bounded(settings?.preloadBudgetMb, 12, 1, 64),
    cacheMb: bounded(settings?.cacheMb, 512, 0, 25 * 1024),
    cacheUnlimited: settings?.cacheUnlimited === true,
    preloadOnCellular: settings?.preloadOnCellular === true,
    preloadOnTailscale: settings?.preloadOnTailscale === true,
    preloadWhenCharging: settings?.preloadWhenCharging === true,
    fullTrackCache: settings?.fullTrackCache === true,
    startupMs,
    minBufferMs,
    maxBufferMs: bufferMode === 'custom' ? bounded(settings?.maxBufferMs, maxBuffer, minBufferMs, 90000) : maxBuffer,
  };
}

export type NativeMusicPerformanceSettings = ReturnType<typeof musicPerformanceSettings>;

/** No URL or authorization parameter becomes a disk-cache identity. */
export function originalStreamCacheKey(scope: string, username: string, track: NavidromeTrack): string | undefined {
  if (!scope || !username || !track.serverId || !track.id) return undefined;
  const revision = track.fileHash || track.sourceRevision || (
    track.sizeBytes && track.durationSec && track.created
      ? [track.sizeBytes, track.durationSec, track.created, track.suffix, track.bitRate, track.samplingRate, track.bitDepth, track.channelCount]
      : undefined);
  if (!revision) return undefined;
  const identity = JSON.stringify([scope, track.serverId, username, track.id, revision, 'raw']);
  const hex = Array.from(sha256Bytes(new TextEncoder().encode(identity)), byte => byte.toString(16).padStart(2, '0')).join('');
  return `planaday-audio-v1:${hex}`;
}

/** Prompt 1.10E: the offered temporary stream cache sizes, in MiB. */
export const musicCachePresetsMb = [256, 512, 1024, 2048, 5120, 10240, 25600] as const;

export type MusicCacheChoice = 'off' | 'custom' | 'unlimited' | `${(typeof musicCachePresetsMb)[number]}`;

export function musicCacheChoice(settings?: MusicPerformancePreferences): MusicCacheChoice {
  if (settings?.cacheUnlimited) return 'unlimited';
  const mb = musicPerformanceSettings(settings).cacheMb;
  if (mb === 0) return 'off';
  return (musicCachePresetsMb as readonly number[]).includes(mb) ? `${mb}` as MusicCacheChoice : 'custom';
}

export function musicCachePatch(choice: MusicCacheChoice, current?: MusicPerformancePreferences): Partial<MusicPerformancePreferences> {
  if (choice === 'unlimited') return { cacheUnlimited: true };
  if (choice === 'off') return { cacheUnlimited: false, cacheMb: 0 };
  if (choice === 'custom') return { cacheUnlimited: false, cacheMb: musicPerformanceSettings(current).cacheMb || 768 };
  return { cacheUnlimited: false, cacheMb: Number(choice) };
}

/** Share of streamed audio bytes served from the temporary cache instead of the network, including preloads. */
export function musicCacheEfficiency(reusedBytes: number, networkBytes: number): { hitRate: number | null; savedBytes: number } {
  const reused = Number.isFinite(reusedBytes) && reusedBytes > 0 ? reusedBytes : 0;
  const network = Number.isFinite(networkBytes) && networkBytes > 0 ? networkBytes : 0;
  return { hitRate: reused + network > 0 ? reused / (reused + network) : null, savedBytes: reused };
}

export function formatStorageBytes(bytes: number | undefined | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${Math.round(bytes)} B`;
}

export type PlaybackRequestKind = 'startup' | 'resume' | 'transition' | 'seek';

export function latencyStatistics(values: readonly number[]): { count: number; mean?: number; median?: number; p95?: number } {
  if (!values.length) return { count: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length,
    mean: Math.round(sum / sorted.length),
    median: Math.round((sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2),
    p95: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)],
  };
}

/**
 * Prompt 1.10E: request-to-playing timing for the browser and Windows player, with the same bounded window and field
 * names as Android. The audio element's playing event marks readiness. It is not the moment sound leaves the speaker.
 */
export class PlaybackLatencyWindow {
  private readonly windows: Record<'startup' | 'transition', number[]> = { startup: [], transition: [] };
  private readonly last: Partial<Record<PlaybackRequestKind, number>> = {};
  private pending: { kind: PlaybackRequestKind; at: number } | null = null;

  constructor(private readonly limit = 80) {}

  request(kind: PlaybackRequestKind, now = Date.now()): void { this.pending = { kind, at: now }; }
  cancel(): void { this.pending = null; }
  pendingKind(): PlaybackRequestKind | null { return this.pending?.kind ?? null; }

  complete(now = Date.now()): number | null {
    const pending = this.pending;
    if (!pending) return null;
    this.pending = null;
    const ms = Math.max(0, Math.round(now - pending.at));
    if (ms > 120_000) return null;
    this.last[pending.kind] = ms;
    // A resume continues buffered audio, so it is reported on its own and never lowers the startup statistics.
    const window = pending.kind === 'transition' ? this.windows.transition : pending.kind === 'startup' ? this.windows.startup : null;
    if (window) {
      window.push(ms);
      if (window.length > this.limit) window.shift();
    }
    return ms;
  }

  snapshot(): Record<string, number> {
    const startup = latencyStatistics(this.windows.startup);
    const transition = latencyStatistics(this.windows.transition);
    const out: Record<string, number> = {
      lastStartupMs: this.last.startup ?? -1,
      lastTransitionMs: this.last.transition ?? -1,
      lastSeekMs: this.last.seek ?? -1,
      lastResumeMs: this.last.resume ?? -1,
      startupSampleCount: startup.count,
      transitionSampleCount: transition.count,
    };
    if (startup.count) Object.assign(out, { meanStartupMs: startup.mean, medianStartupMs: startup.median, p95StartupMs: startup.p95 });
    if (transition.count) Object.assign(out, { meanTransitionMs: transition.mean, medianTransitionMs: transition.median, p95TransitionMs: transition.p95 });
    return out;
  }
}
