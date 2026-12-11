// Pure Alarm Scheduling & Next-Trigger Computation Utilities
// Shared by TimeSuiteView, AppContext global alarm loop, and Capacitor native OS scheduling.
import { alarmRampSeconds, alarmVolumePercent } from './alarmVolume';
import { mergeMissedAlarmOccurrences } from '../../server/alarmOccurrenceState.js';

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

export interface AlarmSkippedOccurrence {
  /** Canonical occurrence key: "YYYY-MM-DDTHH:mm" for scheduled alarms, or "snooze:<atMs>" for snoozed occurrence. */
  key: string;
  /** Optional wall-clock epoch ms snapshot (regular alarms match on wall-clock `key` across timezone changes). */
  atMs?: number;
  /** Epoch ms when the occurrence was skipped (deterministic LWW sync stamp; ties favor skip). */
  skippedAtMs: number;
  /** Schedule revision when skipped so editing alarm time/days supersedes stale skips. */
  revision?: string;
  reason?: 'user' | 'snooze_skip';
}

export interface AlarmUnskippedOccurrence {
  key: string;
  restoredAtMs: number;
}

export interface UpcomingAlarmOccurrence {
  /** Stable occurrence identifier: `${alarmId}|${localKey}`. */
  occurrenceId: string;
  alarmId: string;
  title: string;
  time: string;
  dateIso: string;
  /** Wall-clock key ("YYYY-MM-DDTHH:mm") or "snooze:<atMs>". */
  localKey: string;
  atMs: number;
  remainingMs: number;
  countdownText: string;
  scheduleType: 'recurring' | 'once';
  repeatSummary: string;
  profile: string;
  notes?: string;
  isSnoozed: boolean;
  isSkipped: boolean;
  canUndoSkip: boolean;
  skippedAtMs?: number;
  revision: string;
}

export const DEFAULT_UPCOMING_ALARM_WINDOW_HOURS = 12;
export const MIN_UPCOMING_ALARM_WINDOW_HOURS = 1;
export const MAX_UPCOMING_ALARM_WINDOW_HOURS = 48;
export const DEFAULT_ALARM_ADVANCE_REMINDER_MIN = 15;
export const MIN_ALARM_ADVANCE_REMINDER_MIN = 1;
export const MAX_ALARM_ADVANCE_REMINDER_MIN = 120;
export const ALARM_SKIP_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ALARM_SKIP_ENTRIES = 64;
const OCCURRENCE_KEY_RE = /^(?:\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d|snooze:[1-9]\d{9,15})$/;

export function isValidAlarmOccurrenceKey(value: unknown): value is string {
  return typeof value === 'string' && OCCURRENCE_KEY_RE.test(value);
}

export function normalizeUpcomingAlarmWindowHours(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_UPCOMING_ALARM_WINDOW_HOURS;
  return Math.max(MIN_UPCOMING_ALARM_WINDOW_HOURS, Math.min(MAX_UPCOMING_ALARM_WINDOW_HOURS, Math.round(value)));
}

export function normalizeAlarmAdvanceReminderMin(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_ALARM_ADVANCE_REMINDER_MIN;
  return Math.max(MIN_ALARM_ADVANCE_REMINDER_MIN, Math.min(MAX_ALARM_ADVANCE_REMINDER_MIN, Math.round(value)));
}

export function alarmOccurrenceKey(dateIso: string, timeHHMM: string): string {
  return `${dateIso}T${timeHHMM}`;
}

export function snoozeOccurrenceKey(atMs: number): string {
  return `snooze:${Math.round(atMs)}`;
}

export function parseLocalDateIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function parseLocalTimeHHMM(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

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
  /** Prompt 2.4-F1: per-occurrence skipped entries keyed by wall-clock `YYYY-MM-DDTHH:mm` or `snooze:<atMs>`. */
  skippedOccurrences?: AlarmSkippedOccurrence[];
  /** Prompt 2.4-F1: LWW undo-skip tombstones so offline sync converges cleanly without re-skipping restored items. */
  unskippedOccurrences?: AlarmUnskippedOccurrence[];
  notes?: string;
}

export const DAY_SHORT_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function normalizeSkippedList(raw: unknown): AlarmSkippedOccurrence[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, AlarmSkippedOccurrence>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (!isValidAlarmOccurrenceKey(obj.key)) continue;
    const skippedAtMs = typeof obj.skippedAtMs === 'number' && Number.isFinite(obj.skippedAtMs) && obj.skippedAtMs >= 0
      ? Math.round(obj.skippedAtMs)
      : 0;
    const prev = byKey.get(obj.key);
    if (prev && prev.skippedAtMs > skippedAtMs) continue;
    byKey.set(obj.key, {
      key: obj.key,
      ...(typeof obj.atMs === 'number' && Number.isFinite(obj.atMs) && obj.atMs > 0 ? { atMs: Math.round(obj.atMs) } : {}),
      skippedAtMs,
      ...(typeof obj.revision === 'string' && obj.revision ? { revision: obj.revision } : {}),
      ...(obj.reason === 'snooze_skip' ? { reason: 'snooze_skip' as const } : { reason: 'user' as const }),
    });
  }
  return Array.from(byKey.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-MAX_ALARM_SKIP_ENTRIES);
}

function normalizeUnskippedList(raw: unknown): AlarmUnskippedOccurrence[] {
  if (!Array.isArray(raw)) return [];
  const byKey = new Map<string, AlarmUnskippedOccurrence>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (!isValidAlarmOccurrenceKey(obj.key)) continue;
    const restoredAtMs = typeof obj.restoredAtMs === 'number' && Number.isFinite(obj.restoredAtMs) && obj.restoredAtMs >= 0
      ? Math.round(obj.restoredAtMs)
      : 0;
    const prev = byKey.get(obj.key);
    if (prev && prev.restoredAtMs >= restoredAtMs) continue;
    byKey.set(obj.key, { key: obj.key, restoredAtMs });
  }
  return Array.from(byKey.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-MAX_ALARM_SKIP_ENTRIES);
}

export function normalizeAlarmPayload(raw: Record<string, unknown>): AlarmPayload {
  const scheduleType = raw.scheduleType === 'once' ? 'once' : 'recurring';
  const rawDays = Array.isArray(raw.repeatDays)
    ? raw.repeatDays.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
    : undefined;
  const skippedOccurrences = normalizeSkippedList(raw.skippedOccurrences);
  const unskippedOccurrences = normalizeUnskippedList(raw.unskippedOccurrences);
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
    ...(skippedOccurrences.length > 0 ? { skippedOccurrences } : {}),
    ...(unskippedOccurrences.length > 0 ? { unskippedOccurrences } : {}),
    notes: typeof raw.notes === 'string' ? raw.notes : undefined,
  };
}

/** Active skipped occurrence map (`key -> entry`) respecting LWW restore tombstones (ties favor skip) and revision matching. */
export function activeSkippedOccurrencesMap(
  raw: Record<string, unknown>,
  revisionOverride?: string
): Map<string, AlarmSkippedOccurrence> {
  const alarm = normalizeAlarmPayload(raw);
  const currentRev = revisionOverride ?? alarmScheduleRevision(raw);
  const restored = new Map<string, number>();
  for (const item of alarm.unskippedOccurrences ?? []) {
    restored.set(item.key, item.restoredAtMs);
  }
  const active = new Map<string, AlarmSkippedOccurrence>();
  for (const item of alarm.skippedOccurrences ?? []) {
    if (item.revision && item.revision !== currentRev) continue;
    const restoredAt = restored.get(item.key);
    // Deterministic tie-break toward skip so late sync cannot resurrect a skipped occurrence.
    if (restoredAt !== undefined && restoredAt > item.skippedAtMs) continue;
    active.set(item.key, item);
  }
  return active;
}

export function isAlarmOccurrenceSkipped(raw: Record<string, unknown>, localKey: string): boolean {
  return activeSkippedOccurrencesMap(raw).has(localKey);
}

/** Resolves a wall-clock occurrence key (`YYYY-MM-DDTHH:mm`) to local epoch ms, or `snooze:<atMs>` to its epoch ms. */
export function occurrenceKeyToEpochMs(localKey: string): number | null {
  if (localKey.startsWith('snooze:')) {
    const ms = Number(localKey.slice(7));
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(localKey);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), hh = Number(m[4]), mm = Number(m[5]);
  const dt = new Date(y, mo - 1, d, hh, mm, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt.getTime();
}

/** Returns the active skip entry if a one-time alarm's scheduled occurrence is explicitly skipped. */
export function getSkippedOneTimeOccurrence(
  raw: Record<string, unknown>,
  now: Date = new Date()
): { entry: AlarmSkippedOccurrence; atMs: number; canUndo: boolean } | null {
  const alarm = normalizeAlarmPayload(raw);
  if (alarm.scheduleType !== 'once' || !alarm.enabled) return null;
  const active = activeSkippedOccurrencesMap(raw);
  if (alarm.scheduleDate && /^\d{4}-\d{2}-\d{2}$/.test(alarm.scheduleDate)) {
    const key = alarmOccurrenceKey(alarm.scheduleDate, alarm.time);
    const hit = active.get(key);
    if (!hit) return null;
    const atMs = occurrenceKeyToEpochMs(key) ?? hit.atMs ?? 0;
    return { entry: hit, atMs, canUndo: atMs > now.getTime() };
  }
  // One-time alarm without explicit date: match the earliest active non-snooze skipped key in the future (or most recent).
  const candidates = Array.from(active.values()).filter(s => !s.key.startsWith('snooze:'));
  if (!candidates.length) return null;
  const latest = candidates[candidates.length - 1];
  const atMs = occurrenceKeyToEpochMs(latest.key) ?? latest.atMs ?? 0;
  if (atMs <= 0) return null;
  return { entry: latest, atMs, canUndo: atMs > now.getTime() };
}

/** Drops skip/unskip entries older than retention while preserving recent entries for late offline sync safety. */
export function pruneExpiredAlarmSkips(
  raw: Record<string, unknown>,
  nowMs = Date.now(),
  retentionMs = ALARM_SKIP_RETENTION_MS
): Record<string, unknown> {
  const cutoff = nowMs - retentionMs;
  const currentRev = alarmScheduleRevision(raw);
  const skipped = normalizeSkippedList(raw.skippedOccurrences).filter(item => {
    if (item.revision && item.revision !== currentRev) return false;
    const occMs = occurrenceKeyToEpochMs(item.key) ?? item.atMs ?? item.skippedAtMs;
    return occMs >= cutoff || item.skippedAtMs >= cutoff;
  });
  const unskipped = normalizeUnskippedList(raw.unskippedOccurrences).filter(item => {
    const occMs = occurrenceKeyToEpochMs(item.key) ?? item.restoredAtMs;
    return occMs >= cutoff || item.restoredAtMs >= cutoff;
  });
  const next: Record<string, unknown> = { ...raw };
  if (skipped.length > 0) next.skippedOccurrences = skipped.slice(-MAX_ALARM_SKIP_ENTRIES);
  else delete next.skippedOccurrences;
  if (unskipped.length > 0) next.unskippedOccurrences = unskipped.slice(-MAX_ALARM_SKIP_ENTRIES);
  else delete next.unskippedOccurrences;
  return next;
}

/** Idempotently marks a single alarm occurrence skipped without disabling a recurring alarm. */
export function skipAlarmOccurrencePayload(
  raw: Record<string, unknown>,
  localKey: string,
  atMs?: number,
  nowMs = Date.now()
): { ok: boolean; changed: boolean; reason?: 'invalid_key' | 'disabled' | 'expired' | 'already_skipped'; payload: Record<string, unknown> } {
  if (!isValidAlarmOccurrenceKey(localKey)) {
    return { ok: false, changed: false, reason: 'invalid_key', payload: raw };
  }
  const alarm = normalizeAlarmPayload(raw);
  if (!alarm.enabled) {
    return { ok: false, changed: false, reason: 'disabled', payload: raw };
  }
  const resolvedAtMs = typeof atMs === 'number' && Number.isFinite(atMs) && atMs > 0
    ? Math.round(atMs)
    : (occurrenceKeyToEpochMs(localKey) ?? 0);
  if (resolvedAtMs > 0 && resolvedAtMs <= nowMs) {
    return { ok: false, changed: false, reason: 'expired', payload: raw };
  }
  const rev = alarmScheduleRevision(raw);
  const active = activeSkippedOccurrencesMap(raw, rev);
  if (active.has(localKey)) {
    return { ok: true, changed: false, reason: 'already_skipped', payload: raw };
  }
  const restored = normalizeUnskippedList(raw.unskippedOccurrences);
  const prevRestoredAt = restored.find(r => r.key === localKey)?.restoredAtMs ?? 0;
  const skippedAtMs = Math.max(nowMs, prevRestoredAt + 1);
  const existingSkipped = normalizeSkippedList(raw.skippedOccurrences).filter(s => s.key !== localKey);
  existingSkipped.push({
    key: localKey,
    ...(resolvedAtMs > 0 ? { atMs: resolvedAtMs } : {}),
    skippedAtMs,
    revision: rev,
    reason: localKey.startsWith('snooze:') ? 'snooze_skip' : 'user',
  });
  const pruned = pruneExpiredAlarmSkips({
    ...raw,
    skippedOccurrences: existingSkipped,
    unskippedOccurrences: restored,
  }, nowMs);
  return { ok: true, changed: true, payload: pruned };
}

/** Restores a skipped occurrence only while its scheduled instant is still in the future. */
export function undoSkipAlarmOccurrencePayload(
  raw: Record<string, unknown>,
  localKey: string,
  atMs?: number,
  nowMs = Date.now()
): { ok: boolean; changed: boolean; reason?: 'invalid_key' | 'not_skipped' | 'expired'; payload: Record<string, unknown> } {
  if (!isValidAlarmOccurrenceKey(localKey)) {
    return { ok: false, changed: false, reason: 'invalid_key', payload: raw };
  }
  const rev = alarmScheduleRevision(raw);
  const active = activeSkippedOccurrencesMap(raw, rev);
  const hit = active.get(localKey);
  if (!hit) {
    return { ok: false, changed: false, reason: 'not_skipped', payload: raw };
  }
  const resolvedAtMs = typeof atMs === 'number' && Number.isFinite(atMs) && atMs > 0
    ? Math.round(atMs)
    : (occurrenceKeyToEpochMs(localKey) ?? hit.atMs ?? 0);
  if (resolvedAtMs <= nowMs) {
    return { ok: false, changed: false, reason: 'expired', payload: raw };
  }
  const remainingSkipped = normalizeSkippedList(raw.skippedOccurrences).filter(s => s.key !== localKey);
  const restoredAtMs = Math.max(nowMs, hit.skippedAtMs + 1);
  const remainingUnskipped = normalizeUnskippedList(raw.unskippedOccurrences).filter(u => u.key !== localKey);
  remainingUnskipped.push({ key: localKey, restoredAtMs });
  const pruned = pruneExpiredAlarmSkips({
    ...raw,
    skippedOccurrences: remainingSkipped,
    unskippedOccurrences: remainingUnskipped,
  }, nowMs);
  return { ok: true, changed: true, payload: pruned };
}

/** Deterministic LWW-per-occurrence skip state merge so late offline sync never resurrects a skipped occurrence. */
export function mergeAlarmSkipState(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  currentRevision: string,
  nowMs = Date.now()
): { skippedOccurrences?: AlarmSkippedOccurrence[]; unskippedOccurrences?: AlarmUnskippedOccurrence[] } {
  const skipByKey = new Map<string, AlarmSkippedOccurrence>();
  for (const src of [left, right]) {
    for (const item of normalizeSkippedList(src.skippedOccurrences)) {
      if (item.revision && item.revision !== currentRevision) continue;
      const prev = skipByKey.get(item.key);
      if (!prev || item.skippedAtMs > prev.skippedAtMs) skipByKey.set(item.key, item);
    }
  }
  const restoreByKey = new Map<string, AlarmUnskippedOccurrence>();
  for (const src of [left, right]) {
    for (const item of normalizeUnskippedList(src.unskippedOccurrences)) {
      const prev = restoreByKey.get(item.key);
      if (!prev || item.restoredAtMs > prev.restoredAtMs) restoreByKey.set(item.key, item);
    }
  }
  // Remove skipped entries strictly beaten by an explicit later undo-skip (ties keep the skip!).
  for (const [key, r] of restoreByKey.entries()) {
    const s = skipByKey.get(key);
    if (s && r.restoredAtMs > s.skippedAtMs) skipByKey.delete(key);
  }
  const cutoff = nowMs - ALARM_SKIP_RETENTION_MS;
  const skipped = Array.from(skipByKey.values())
    .filter(s => (occurrenceKeyToEpochMs(s.key) ?? s.atMs ?? s.skippedAtMs) >= cutoff || s.skippedAtMs >= cutoff)
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-MAX_ALARM_SKIP_ENTRIES);
  const unskipped = Array.from(restoreByKey.values())
    .filter(u => (occurrenceKeyToEpochMs(u.key) ?? u.restoredAtMs) >= cutoff || u.restoredAtMs >= cutoff)
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-MAX_ALARM_SKIP_ENTRIES);
  return {
    ...(skipped.length > 0 ? { skippedOccurrences: skipped } : {}),
    ...(unskipped.length > 0 ? { unskippedOccurrences: unskipped } : {}),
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
 * The local wall-clock time (HH:MM) at which an alarm time occurs on a date: the time itself, or, when a daylight-saving
 * gap skips it, the time the clock shows at the instant `new Date(y, m, d, hh, mm)` resolves to (the same instant
 * computeNextAlarmTrigger schedules).
 */
export function localAlarmTimeOn(dateIso: string, time: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  if (![y, m, d, hh, mm].every(Number.isFinite)) return time;
  const at = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (at.getHours() === hh && at.getMinutes() === mm) return time;
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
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
  // A daylight-saving gap skips some wall-clock times (02:30 on a spring-forward day). The alarm then rings at the time
  // the clock shows at that instant (03:30), where computeNextAlarmTrigger and Android schedule it (Prompt 2.4.1A2).
  if (alarm.time !== hhmm && localAlarmTimeOn(dateIso, alarm.time) !== hhmm) return false;
  if (isAlarmOccurrenceSkipped(raw, alarmOccurrenceKey(dateIso, alarm.time))) return false;
  const occurrenceKey = alarmOccurrenceKey(dateIso, alarm.time);
  const planned = occurrenceKeyToEpochMs(occurrenceKey);
  if (mergeMissedAlarmOccurrences(raw.missedOccurrencesV1).some(item => item.key === occurrenceKey && item.atMs === planned)) return false;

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
  const skippedMap = activeSkippedOccurrencesMap(raw);
  const missedKeys = new Set(mergeMissedAlarmOccurrences(raw.missedOccurrencesV1).map(item => `${item.key}/${item.atMs}`));

  if (alarm.scheduleType === 'once') {
    if (alarm.scheduleDate && /^\d{4}-\d{2}-\d{2}$/.test(alarm.scheduleDate)) {
      const [y, m, d] = alarm.scheduleDate.split('-').map(Number);
      const target = new Date(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
      if (target.getFullYear() !== y || target.getMonth() !== m - 1 || target.getDate() !== d || target.getTime() <= now.getTime()) return null;
      if (skippedMap.has(alarmOccurrenceKey(alarm.scheduleDate, alarm.time))) return null;
      if (missedKeys.has(`${alarmOccurrenceKey(alarm.scheduleDate, alarm.time)}/${target.getTime()}`)) return null;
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
    const iso = parseLocalDateIso(target);
    if (skippedMap.has(alarmOccurrenceKey(iso, alarm.time)) || missedKeys.has(`${alarmOccurrenceKey(iso, alarm.time)}/${target.getTime()}`)) return null;
    return {
      nextFireMs: target.getTime(),
      countdownText: formatCountdownMs(target.getTime() - now.getTime()),
      dateIso: iso,
    };
  }

  const allowedDays =
    alarm.repeatDays && alarm.repeatDays.length > 0 ? alarm.repeatDays : [0, 1, 2, 3, 4, 5, 6];

  let skippedOne = false;
  for (let offset = 0; offset <= 90; offset++) {
    const cand = new Date(now);
    cand.setDate(now.getDate() + offset);
    cand.setHours(hour, minute, 0, 0);
    if (cand.getTime() <= now.getTime()) continue;
    if (!allowedDays.includes(cand.getDay())) continue;
    const iso = parseLocalDateIso(cand);
    if (skippedMap.has(alarmOccurrenceKey(iso, alarm.time))) continue;
    if (missedKeys.has(`${alarmOccurrenceKey(iso, alarm.time)}/${cand.getTime()}`)) continue;
    if (alarm.skipNext && !skippedOne) {
      skippedOne = true;
      continue;
    }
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

/**
 * Computes every scheduled (and optionally skipped or snoozed) alarm occurrence falling inside
 * `(now, now + windowHours]` in deterministic chronological order.
 * Excludes deleted, disabled, archived, completed, dismissed, invalid, and duplicate entries.
 */
export function computeUpcomingAlarmsInWindow(
  records: ReadonlyArray<{
    id: string;
    type: string;
    title: string;
    status: string;
    deletedAt?: string | null;
    payload: unknown;
  }>,
  now: Date = new Date(),
  windowHours: number = DEFAULT_UPCOMING_ALARM_WINDOW_HOURS,
  opts: {
    snoozesByAlarmId?: ReadonlyMap<string, number> | Record<string, number>;
    includeSkipped?: boolean;
    excludeIds?: ReadonlySet<string>;
  } = {}
): UpcomingAlarmOccurrence[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  const hours = normalizeUpcomingAlarmWindowHours(windowHours);
  const endMs = nowMs + hours * 3_600_000;
  const maxDayOffset = Math.ceil(hours / 24) + 2;
  const seen = new Set<string>();
  const items: UpcomingAlarmOccurrence[] = [];

  const readSnooze = (alarmId: string): number | undefined => {
    if (!opts.snoozesByAlarmId) return undefined;
    const raw = opts.snoozesByAlarmId instanceof Map
      ? opts.snoozesByAlarmId.get(alarmId)
      : (opts.snoozesByAlarmId as Record<string, number>)[alarmId];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
  };

  for (const record of records) {
    if (!record || record.type !== 'alarm' || record.deletedAt || record.status !== 'active') continue;
    if (opts.excludeIds?.has(record.id)) continue;
    if (!record.payload || typeof record.payload !== 'object' || Array.isArray(record.payload)) continue;
    const raw = record.payload as Record<string, unknown>;
    if (typeof raw.time === 'string' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time)) continue;
    const alarm = normalizeAlarmPayload(raw);
    if (!alarm.enabled) continue;
    const rev = alarmScheduleRevision(raw);
    const skippedMap = activeSkippedOccurrencesMap(raw, rev);
    const missedKeys = new Set(mergeMissedAlarmOccurrences(raw.missedOccurrencesV1).map(item => `${item.key}/${item.atMs}`));
    const repeatSummary = formatRepeatDaysSummary(alarm.repeatDays, alarm.scheduleType, alarm.scheduleDate);
    const [hh, mm] = alarm.time.split(':').map(Number);
    const hour = Number.isFinite(hh) ? hh : 7;
    const minute = Number.isFinite(mm) ? mm : 0;

    // 1. Optional active snooze falling inside the window
    const snoozeAtMs = readSnooze(record.id);
    if (snoozeAtMs !== undefined && snoozeAtMs > nowMs && snoozeAtMs <= endMs && !missedKeys.has(`${snoozeOccurrenceKey(snoozeAtMs)}/${snoozeAtMs}`)) {
      const sKey = snoozeOccurrenceKey(snoozeAtMs);
      const skipEntry = skippedMap.get(sKey);
      const isSkipped = Boolean(skipEntry);
      if (!isSkipped || opts.includeSkipped) {
        const occurrenceId = `${record.id}|${sKey}`;
        if (!seen.has(occurrenceId)) {
          seen.add(occurrenceId);
          const sDate = new Date(snoozeAtMs);
          items.push({
            occurrenceId,
            alarmId: record.id,
            title: record.title || 'Alarm',
            time: parseLocalTimeHHMM(sDate),
            dateIso: parseLocalDateIso(sDate),
            localKey: sKey,
            atMs: snoozeAtMs,
            remainingMs: snoozeAtMs - nowMs,
            countdownText: formatCountdownMs(snoozeAtMs - nowMs),
            scheduleType: alarm.scheduleType ?? 'recurring',
            repeatSummary,
            profile: alarm.profile,
            notes: alarm.notes,
            isSnoozed: true,
            isSkipped,
            canUndoSkip: isSkipped && snoozeAtMs > nowMs,
            ...(skipEntry ? { skippedAtMs: skipEntry.skippedAtMs } : {}),
            revision: rev,
          });
        }
      }
    }

    // 2. Scheduled one-time or recurring occurrences in `(nowMs, endMs]`
    if (alarm.scheduleType === 'once') {
      let target: Date | null = null;
      let dateIso = '';
      if (alarm.scheduleDate && /^\d{4}-\d{2}-\d{2}$/.test(alarm.scheduleDate)) {
        const [y, m, d] = alarm.scheduleDate.split('-').map(Number);
        const dt = new Date(y, m - 1, d, hour, minute, 0, 0);
        if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
          target = dt;
          dateIso = alarm.scheduleDate;
        }
      } else {
        const dt = new Date(now);
        dt.setHours(hour, minute, 0, 0);
        if (dt.getTime() <= nowMs) dt.setDate(dt.getDate() + 1);
        target = dt;
        dateIso = parseLocalDateIso(dt);
      }
      if (target) {
        const atMs = target.getTime();
        if (atMs > nowMs && atMs <= endMs && !missedKeys.has(`${alarmOccurrenceKey(dateIso, alarm.time)}/${atMs}`)) {
          const localKey = alarmOccurrenceKey(dateIso, alarm.time);
          const skipEntry = skippedMap.get(localKey);
          const isSkipped = Boolean(skipEntry) || Boolean(alarm.skipNext);
          if (!isSkipped || opts.includeSkipped) {
            const occurrenceId = `${record.id}|${localKey}`;
            if (!seen.has(occurrenceId)) {
              seen.add(occurrenceId);
              items.push({
                occurrenceId,
                alarmId: record.id,
                title: record.title || 'Alarm',
                time: alarm.time,
                dateIso,
                localKey,
                atMs,
                remainingMs: atMs - nowMs,
                countdownText: formatCountdownMs(atMs - nowMs),
                scheduleType: 'once',
                repeatSummary,
                profile: alarm.profile,
                notes: alarm.notes,
                isSnoozed: false,
                isSkipped,
                canUndoSkip: Boolean(skipEntry) && atMs > nowMs,
                ...(skipEntry ? { skippedAtMs: skipEntry.skippedAtMs } : {}),
                revision: rev,
              });
            }
          }
        }
      }
      continue;
    }

    const allowedDays = alarm.repeatDays && alarm.repeatDays.length > 0 ? alarm.repeatDays : [0, 1, 2, 3, 4, 5, 6];
    let consumedLegacySkipNext = false;
    let lastDateIso: string | null = null;
    for (let offset = 0; offset <= maxDayOffset; offset++) {
      const cand = new Date(now);
      cand.setDate(now.getDate() + offset);
      cand.setHours(hour, minute, 0, 0);
      const atMs = cand.getTime();
      if (atMs <= nowMs) continue;
      if (atMs > endMs) break;
      if (!allowedDays.includes(cand.getDay())) continue;
      const dateIso = parseLocalDateIso(cand);
      if (lastDateIso === dateIso) continue;
      lastDateIso = dateIso;
      const localKey = alarmOccurrenceKey(dateIso, alarm.time);
      if (missedKeys.has(`${localKey}/${atMs}`)) continue;
      const skipEntry = skippedMap.get(localKey);
      let isSkipped = Boolean(skipEntry);
      if (!isSkipped && alarm.skipNext && !consumedLegacySkipNext) {
        consumedLegacySkipNext = true;
        isSkipped = true;
      }
      if (isSkipped && !opts.includeSkipped) continue;
      const occurrenceId = `${record.id}|${localKey}`;
      if (seen.has(occurrenceId)) continue;
      seen.add(occurrenceId);
      items.push({
        occurrenceId,
        alarmId: record.id,
        title: record.title || 'Alarm',
        time: alarm.time,
        dateIso,
        localKey,
        atMs,
        remainingMs: atMs - nowMs,
        countdownText: formatCountdownMs(atMs - nowMs),
        scheduleType: 'recurring',
        repeatSummary,
        profile: alarm.profile,
        notes: alarm.notes,
        isSnoozed: false,
        isSkipped,
        canUndoSkip: Boolean(skipEntry) && atMs > nowMs,
        ...(skipEntry ? { skippedAtMs: skipEntry.skippedAtMs } : {}),
        revision: rev,
      });
    }
  }

  return items.sort((a, b) =>
    a.atMs - b.atMs || a.alarmId.localeCompare(b.alarmId) || a.localKey.localeCompare(b.localKey)
  );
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
