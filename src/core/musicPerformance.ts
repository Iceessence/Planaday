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
