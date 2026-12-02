export const DEFAULT_ALARM_VOLUME = 85;
export const MAX_ALARM_RAMP_SECONDS = 3600;

export function alarmVolumePercent(value: unknown, fallback = DEFAULT_ALARM_VOLUME): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : fallback;
}

export function alarmRampSeconds(value: unknown, fallback = 30): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(MAX_ALARM_RAMP_SECONDS, Math.round(value)))
    : fallback;
}

export function playbackGain(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function rampGain(target: number, elapsedMs: number, durationMs: number): number {
  return durationMs > 0 ? target * Math.max(0, Math.min(1, elapsedMs / durationMs)) : target;
}
