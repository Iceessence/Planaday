// Shared by the planner and the sync server. These additive fields survive clients that predate them.
export const ALARM_RING_MINUTES = [0, 1, 2, 5, 10, 15, 30, 60] as const;
export type AlarmRingMinutes = typeof ALARM_RING_MINUTES[number];
export const ALARM_LATE_GRACE_MS = 5 * 60_000;
export const ALARM_HISTORY_DAYS = 7;
const MAX_MISSED_OCCURRENCES = 64;

export type AlarmRingingLimit = { minutes: AlarmRingMinutes | null; changedAtMs: number };
export type MissedAlarmReason = 'duration_expired' | 'interrupted' | 'overdue';
export type MissedAlarmOccurrence = { key: string; atMs: number; reason: MissedAlarmReason };

export function isAlarmRingMinutes(value: unknown): value is AlarmRingMinutes {
  return (ALARM_RING_MINUTES as readonly unknown[]).includes(value);
}

export function readAlarmRingingLimit(value: unknown): AlarmRingingLimit | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Partial<AlarmRingingLimit>;
  if (item.minutes !== null && !isAlarmRingMinutes(item.minutes)) return undefined;
  if (typeof item.changedAtMs !== 'number' || !Number.isSafeInteger(item.changedAtMs) || item.changedAtMs < 0) return undefined;
  return { minutes: item.minutes, changedAtMs: item.changedAtMs };
}

export function alarmRingingLimitMs(override: unknown, preference: unknown): number {
  const minutes = readAlarmRingingLimit(override)?.minutes ?? (isAlarmRingMinutes(preference) ? preference : 0);
  return minutes * 60_000;
}

export function isMissedAlarmOccurrence(value: unknown): value is MissedAlarmOccurrence {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<MissedAlarmOccurrence>;
  return typeof item.atMs === 'number' && Number.isSafeInteger(item.atMs) && item.atMs > 0 && item.atMs <= 8.64e15 &&
    typeof item.key === 'string' && (item.key === `snooze:${item.atMs}` || /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.key)) &&
    (item.reason === 'duration_expired' || item.reason === 'interrupted' || item.reason === 'overdue');
}

export function mergeMissedAlarmOccurrences(...values: unknown[]): MissedAlarmOccurrence[] {
  const byKey = new Map<string, MissedAlarmOccurrence>();
  for (const value of values) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (!isMissedAlarmOccurrence(item)) continue;
      const identity = `${item.key}/${item.atMs}`;
      const previous = byKey.get(identity);
      if (!previous || (item.reason !== previous.reason &&
          (item.reason === 'duration_expired' || (item.reason === 'interrupted' && previous.reason === 'overdue')))) {
        byKey.set(identity, { key: item.key, atMs: item.atMs, reason: item.reason });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => a.atMs - b.atMs || a.key.localeCompare(b.key)).slice(-MAX_MISSED_OCCURRENCES);
}

export function mergeAlarmOccurrenceFields(left: Record<string, unknown>, right: Record<string, unknown>) {
  const a = readAlarmRingingLimit(left.ringingLimitV1);
  const b = readAlarmRingingLimit(right.ringingLimitV1);
  // A legacy omission cannot erase an override. Inherit is an explicit setting with its own stamp.
  const limit = !a || (b && b.changedAtMs >= a.changedAtMs) ? b : a;
  const missed = mergeMissedAlarmOccurrences(left.missedOccurrencesV1, right.missedOccurrencesV1);
  return { ...(limit && { ringingLimitV1: limit }), ...(missed.length && { missedOccurrencesV1: missed }) };
}
