// Pure Alarm Scheduling & Next-Trigger Computation Utilities
// Shared by TimeSuiteView, AppContext global alarm loop, and Capacitor native OS scheduling.
import { alarmRampSeconds, alarmVolumePercent } from './alarmVolume';

export type AlarmRingtoneId =
  | 'sunrise_harp'
  | 'classic_bell'
  | 'radar_pulse'
  | 'morning_chimes'
  | 'retro_digital'
  | 'bright_marimba'
  | 'zen_bowl'
  | 'urgent_siren'
  | 'morning_dew'
  | 'first_light'
  | 'forest_awakening'
  | 'ocean_sunrise'
  | 'bamboo_garden'
  | 'celestial_drift'
  | 'gentle_rain'
  | 'mountain_morning';

export interface AlarmPayload {
  time: string; // HH:MM (24h)
  profile: string;
  enabled: boolean;
  scheduleType?: 'recurring' | 'once';
  repeatDays?: number[]; // 0=Sun, 1=Mon, ..., 6=Sat
  scheduleDate?: string | null; // YYYY-MM-DD when scheduleType === 'once'
  ringtone?: string; // AlarmRingtoneId or `blob:<hash>`
  ringtoneName?: string;
  volume?: number; // 0..100
  vibrate?: boolean;
  challenge: 'none' | 'math' | 'affirmation' | 'memory';
  volumeRampSec: number;
  snoozeMin: number;
  maxSnoozes: number;
  skipNext?: boolean;
  notes?: string;
}

export const DAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function normalizeAlarmPayload(raw: Record<string, unknown>): AlarmPayload {
  const scheduleType = raw.scheduleType === 'once' ? 'once' : 'recurring';
  const rawDays = Array.isArray(raw.repeatDays)
    ? raw.repeatDays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
    : undefined;
  return {
    time: typeof raw.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : '07:00',
    profile: typeof raw.profile === 'string' ? raw.profile : 'Workday',
    enabled: raw.enabled !== false,
    scheduleType,
    repeatDays: rawDays ? Array.from(new Set(rawDays)).sort((a,b) => a-b) : (scheduleType === 'recurring' ? [0, 1, 2, 3, 4, 5, 6] : []),
    scheduleDate: typeof raw.scheduleDate === 'string' && raw.scheduleDate ? raw.scheduleDate : null,
    ringtone: typeof raw.ringtone === 'string' && raw.ringtone ? raw.ringtone : 'sunrise_harp',
    ringtoneName: typeof raw.ringtoneName === 'string' ? raw.ringtoneName : undefined,
    volume: alarmVolumePercent(raw.volume),
    vibrate: raw.vibrate !== false,
    challenge:
      raw.challenge === 'math' || raw.challenge === 'affirmation' || raw.challenge === 'memory'
        ? raw.challenge
        : 'none',
    volumeRampSec: alarmRampSeconds(raw.volumeRampSec),
    snoozeMin: typeof raw.snoozeMin === 'number' && Number.isFinite(raw.snoozeMin) ? Math.max(1, Math.min(1440, Math.round(raw.snoozeMin))) : 9,
    maxSnoozes: typeof raw.maxSnoozes === 'number' && Number.isFinite(raw.maxSnoozes) ? Math.max(0, Math.floor(raw.maxSnoozes)) : 3,
    skipNext: Boolean(raw.skipNext),
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
  };
}

export function formatRepeatDaysSummary(
  repeatDays: number[] | undefined,
  scheduleType: 'recurring' | 'once' = 'recurring',
  scheduleDate?: string | null
): string {
  if (scheduleType === 'once') {
    return scheduleDate ? `Once · ${scheduleDate}` : 'One-time (next)';
  }
  const days = Array.from(new Set(repeatDays ?? [0, 1, 2, 3, 4, 5, 6])).sort((a, b) => a - b);
  if (days.length === 0) return 'One-time';
  if (days.length === 7) return 'Every day';
  const joined = days.join(',');
  if (joined === '1,2,3,4,5') return 'Weekdays';
  if (joined === '0,6') return 'Weekends';
  return days.map((d) => DAY_SHORT_LABELS[d]).join(', ');
}

export function formatCountdownMs(ms: number): string {
  if (ms <= 0) return 'now';
  const totalMin = Math.ceil(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hrs = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `in ${days}d ${hrs}h`;
  if (hrs > 0) return `in ${hrs}h ${mins}m`;
  return `in ${mins}m`;
}

/**
 * Checks whether an alarm should trigger at a specific local date (YYYY-MM-DD),
 * day of week (0=Sun..6=Sat), and HH:MM clock string.
 */
export function doesAlarmMatchMoment(
  raw: Record<string, unknown>,
  dateIso: string,
  weekday: number,
  hhmm: string
): boolean {
  const alarm = normalizeAlarmPayload(raw);
  if (!alarm.enabled || alarm.skipNext) return false;
  if (alarm.time !== hhmm) return false;

  if (alarm.scheduleType === 'once') {
    if (alarm.scheduleDate) {
      return alarm.scheduleDate === dateIso;
    }
    return true;
  }

  const days = alarm.repeatDays && alarm.repeatDays.length > 0 ? alarm.repeatDays : [0, 1, 2, 3, 4, 5, 6];
  return days.includes(weekday);
}

/**
 * Computes the next upcoming fire timestamp (ms) for an alarm from `now`,
 * supporting specific-date one-time alarms, weekday-repeating alarms, and skipNext.
 */
export function computeNextAlarmTrigger(
  raw: Record<string, unknown>,
  now: Date = new Date()
): { nextFireMs: number; countdownText: string; dateIso: string } | null {
  const alarm = normalizeAlarmPayload(raw);
  if (!alarm.enabled || !Number.isFinite(now.getTime()) || (alarm.scheduleType === 'once' && alarm.skipNext)) return null;

  const [hh, mm] = alarm.time.split(':').map(Number);
  const hour = Number.isFinite(hh) ? hh : 7;
  const minute = Number.isFinite(mm) ? mm : 0;

  if (alarm.scheduleType === 'once') {
    if (alarm.scheduleDate && /^\d{4}-\d{2}-\d{2}$/.test(alarm.scheduleDate)) {
      const [y, m, d] = alarm.scheduleDate.split('-').map(Number);
      const target = new Date(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
      if (target.getFullYear() !== y || target.getMonth() !== m - 1 || target.getDate() !== d || target.getTime() <= now.getTime()) return null;
      return {
        nextFireMs: target.getTime(),
        countdownText: formatCountdownMs(target.getTime() - now.getTime()),
        dateIso: alarm.scheduleDate,
      };
    }
    const target = new Date(now);
    target.setHours(hour, minute, 0, 0);
    if (target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }
    const iso = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    return {
      nextFireMs: target.getTime(),
      countdownText: formatCountdownMs(target.getTime() - now.getTime()),
      dateIso: iso,
    };
  }

  const allowedDays =
    alarm.repeatDays && alarm.repeatDays.length > 0 ? alarm.repeatDays : [0, 1, 2, 3, 4, 5, 6];

  let skippedOne = false;
  for (let offset = 0; offset <= 14; offset++) {
    const cand = new Date(now);
    cand.setDate(now.getDate() + offset);
    cand.setHours(hour, minute, 0, 0);
    if (cand.getTime() <= now.getTime()) continue;
    if (!allowedDays.includes(cand.getDay())) continue;
    if (alarm.skipNext && !skippedOne) {
      skippedOne = true;
      continue;
    }
    const iso = `${cand.getFullYear()}-${String(cand.getMonth() + 1).padStart(2, '0')}-${String(cand.getDate()).padStart(2, '0')}`;
    return {
      nextFireMs: cand.getTime(),
      countdownText: formatCountdownMs(cand.getTime() - now.getTime()),
      dateIso: iso,
    };
  }

  return null;
}

/** The next planned times, with their wall-clock form so Android can follow a time zone change. */
export function computeUpcomingAlarmOccurrences(
  raw: Record<string, unknown>,
  now: Date = new Date(),
  limit = 64
): Array<{ atMs: number; local: string }> {
  const occurrences: Array<{ atMs: number; local: string }> = [];
  const normalized = normalizeAlarmPayload(raw);
  let payload = raw;
  let from = now;
  let lastDateIso: string | null = null;
  let guard = 0;
  while (occurrences.length < limit && guard++ < limit * 3) {
    const next = computeNextAlarmTrigger(payload, from);
    if (!next) break;
    // On DST fall-back overlap (e.g. 01:30 occurring twice on the same local date), never schedule two occurrences
    // on the same calendar date for a recurring daily alarm; advance past the ambiguous hour to the next day.
    if (normalized.scheduleType === 'recurring' && lastDateIso === next.dateIso) {
      from = new Date(next.nextFireMs + 60_000);
      payload = { ...raw, skipNext: false };
      continue;
    }
    lastDateIso = next.dateIso;
    occurrences.push({ atMs: next.nextFireMs, local: `${next.dateIso}T${normalized.time}` });
    if (normalized.scheduleType === 'once') break;
    payload = { ...raw, skipNext: false };
    from = new Date(next.nextFireMs);
  }
  return occurrences;
}

export interface AlarmTimingSample {
  alarmId: string;
  kind: string;
  scheduleApi: string;
  scheduledWallMs: number;
  receiverWallMs: number;
  receiverLatencyMs: number; // Signed: negative = early, positive = late
  /** Each stage below is measured from Android's callback. -1 means it was not measured or did not happen. */
  notifDelayMs: number;
  fullScreenDelayMs: number;
  audioDelayMs: number;
  totalOnsetLatencyMs: number | null; // Signed: audioStartWallMs - scheduledWallMs
  exactPermitted: boolean;
  fullScreenAllowed: boolean;
  fullScreenAttached: boolean;
  dozeMode: boolean;
  batterySaver: boolean;
  screenInteractive: boolean;
  keyguardLocked: boolean;
  ignoringBatteryOpt: boolean;
  appAttached: boolean;
  soundSource: string;
  rampSec: number;
  timeZoneId: string;
}

export interface AlarmTimingSummary {
  count: number;
  earlyCount: number;
  over2sCount: number;
  over5sCount: number;
  medianReceiverLatencyMs: number | null;
  p95ReceiverLatencyMs: number | null;
  worstReceiverLatencyMs: number | null;
  earliestReceiverLatencyMs: number | null;
  medianAudioDelayMs: number | null;
  worstAudioDelayMs: number | null;
  worstTotalOnsetLatencyMs: number | null;
  /** Deliveries whose full-screen alert actually appeared. */
  fullScreenShownCount: number;
  worstFullScreenDelayMs: number | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** Summarizes measured alarm delivery latency samples, reporting negative/early deliveries separately. */
export function summarizeTimingSamples(samples: readonly AlarmTimingSample[]): AlarmTimingSummary {
  if (!samples.length) {
    return {
      count: 0, earlyCount: 0, over2sCount: 0, over5sCount: 0,
      medianReceiverLatencyMs: null, p95ReceiverLatencyMs: null, worstReceiverLatencyMs: null,
      earliestReceiverLatencyMs: null, medianAudioDelayMs: null, worstAudioDelayMs: null, worstTotalOnsetLatencyMs: null,
      fullScreenShownCount: 0, worstFullScreenDelayMs: null,
    };
  }
  const rx = samples.map(s => s.receiverLatencyMs).sort((a, b) => a - b);
  const audio = samples.filter(s => s.audioDelayMs >= 0).map(s => s.audioDelayMs).sort((a, b) => a - b);
  const fullScreen = samples.filter(s => s.fullScreenDelayMs >= 0).map(s => s.fullScreenDelayMs).sort((a, b) => a - b);
  const total = samples.filter(s => typeof s.totalOnsetLatencyMs === 'number').map(s => s.totalOnsetLatencyMs as number).sort((a, b) => a - b);
  const earlyCount = samples.filter(s => s.receiverLatencyMs < 0).length;
  const over2sCount = samples.filter(s => (s.totalOnsetLatencyMs ?? s.receiverLatencyMs) > 2000).length;
  const over5sCount = samples.filter(s => (s.totalOnsetLatencyMs ?? s.receiverLatencyMs) > 5000).length;
  return {
    count: samples.length,
    earlyCount,
    over2sCount,
    over5sCount,
    medianReceiverLatencyMs: percentile(rx, 50),
    p95ReceiverLatencyMs: rx.length >= 5 ? percentile(rx, 95) : null,
    worstReceiverLatencyMs: rx[rx.length - 1],
    earliestReceiverLatencyMs: rx[0] < 0 ? rx[0] : null,
    medianAudioDelayMs: percentile(audio, 50),
    worstAudioDelayMs: audio.length ? audio[audio.length - 1] : null,
    worstTotalOnsetLatencyMs: total.length ? total[total.length - 1] : null,
    fullScreenShownCount: fullScreen.length,
    worstFullScreenDelayMs: fullScreen.length ? fullScreen[fullScreen.length - 1] : null,
  };
}

/** A latency that can be early (negative), on time or late. Missing is never shown as a number. */
export function formatSignedLatency(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'not measured';
  if (ms < 0) return `${ms} ms (early)`;
  if (ms === 0) return '0 ms (on time)';
  if (ms >= 1000) return `+${(ms / 1000).toFixed(2)} s (${ms} ms)`;
  return `+${ms} ms`;
}

/** Time from Android's callback to one later stage. Android records -1 when the stage was not measured. */
export function formatStageDelay(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return 'not measured';
  return ms === 0 ? '0 ms' : `+${ms} ms`;
}

/** Why a delivery has no full-screen delay matters: not used, not allowed, or Android chose a notification. */
export function formatFullScreenDelay(sample: Pick<AlarmTimingSample, 'fullScreenDelayMs' | 'fullScreenAttached' | 'fullScreenAllowed'>): string {
  if (sample.fullScreenDelayMs >= 0) return formatStageDelay(sample.fullScreenDelayMs);
  if (!sample.fullScreenAttached) return 'not used for this alert';
  if (!sample.fullScreenAllowed) return 'not allowed by Android';
  // Android shows a heads-up notification instead while the screen is on and unlocked.
  return 'not shown (Android used a notification)';
}

/** Computes remaining duration for a running countdown using monotonic elapsed time, immune to wall-clock jumps. */
export function computeMonotonicCountdownRemainingMs(
  remainingAtAnchorMs: number,
  anchorPerfMs: number,
  nowPerfMs: number
): number {
  const elapsed = Math.max(0, nowPerfMs - anchorPerfMs);
  return Math.max(0, remainingAtAnchorMs - elapsed);
}

/**
 * End of the next auto-repeat round. Rounds follow each other back to back from the previous deadline, so
 * a late notice (the 2.5 s native lead, a slow tick) does not shift every later round. When the planner
 * noticed so late that the next round would end within a second or is already over (the app was closed),
 * a fresh full round starts now instead of ringing at once.
 */
export function nextAutoRepeatEndMs(previousEndMs: number, durationMs: number, nowMs: number): number {
  const backToBack = previousEndMs + durationMs;
  return Number.isFinite(backToBack) && backToBack - nowMs >= 1000 ? backToBack : nowMs + durationMs;
}

/** Changes only when the planned times change. Sound, title and the enabled switch do not affect it. */
export function alarmScheduleRevision(payload: Record<string, unknown>): string {
  const p = normalizeAlarmPayload(payload);
  return [p.scheduleType, p.time, p.scheduleType === 'once' ? p.scheduleDate ?? 'next' : (p.repeatDays ?? []).join(''),
    p.skipNext ? 'skip' : ''].join('|');
}

/** A one-time alarm turns itself off after it rings. That does not cancel its own ring or snooze. */
export function isCompletedOnce(payload: Record<string, unknown>, nowMs = Date.now()): boolean {
  const completedAt = typeof payload.completedAtMs === 'number' ? payload.completedAtMs : 0;
  return payload.enabled === false && payload.scheduleType === 'once' && completedAt > 0 && nowMs - completedAt < 24 * 3600_000;
}

/** Record when the switch itself changed, so a later edit elsewhere cannot turn a disabled alarm back on. */
export function stampAlarmSwitch(before: Record<string, unknown> | undefined, after: Record<string, unknown>, nowMs = Date.now()): Record<string, unknown> {
  if (!before || (before.enabled !== false) === (after.enabled !== false)) return after;
  const { completedAtMs, ...rest } = after;
  return { ...rest, enabledChangedAtMs: nowMs, ...(after.enabled === false && completedAtMs !== undefined ? { completedAtMs } : {}) };
}

/**
 * A backup describes the past. It may keep an alarm on only when the same schedule is on right now. Everything else
 * comes back turned off, so the user decides.
 */
export function quietRestoredAlarm<T extends { type: string; deletedAt?: string | null; status: string; payload: unknown }>(restored: T, current: T | undefined): T {
  if (restored.type !== 'alarm' || restored.deletedAt) return restored;
  const payload = restored.payload as Record<string, unknown>;
  if (payload.enabled === false) return restored;
  const live = current && !current.deletedAt && current.status === 'active' ? current.payload as Record<string, unknown> : null;
  if (live && live.enabled !== false && alarmScheduleRevision(live) === alarmScheduleRevision(payload)) return restored;
  return { ...restored, payload: { ...payload, enabled: false, enabledChangedAtMs: Date.now() } };
}
