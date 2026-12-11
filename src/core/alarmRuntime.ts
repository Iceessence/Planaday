import {
  ALARM_HISTORY_DAYS, ALARM_LATE_GRACE_MS, mergeMissedAlarmOccurrences, type MissedAlarmOccurrence, type MissedAlarmReason,
} from '../../server/alarmOccurrenceState.js';
import { alarmScheduleRevision, computeUpcomingAlarmOccurrences, isAlarmOccurrenceSkipped, isCompletedOnce } from './alarmSchedule';
import { db, getDevicePrefs, updateDevicePrefs } from './db';
import { updateRecord } from './repository';
import type { LifeRecord } from './types';

const HISTORY_MS = ALARM_HISTORY_DAYS * 86_400_000;
const MAX_LOCAL_CLAIMS = 1024;

export interface AlarmDeliveryState {
  observingSinceMs: number;
  claimed: Array<{ alarmId: string; key: string; atMs: number; revision: string; startedAtMs?: number; limitMs?: number; settled?: boolean }>;
  snoozes?: Array<{ alarmId: string; atMs: number; revision: string }>;
}

const lockName = (alarmId: string, key: string) => `planaday:alarm:${JSON.stringify([db.name, alarmId, key])}`;

export async function holdAlarmDelivery(alarmId: string, key: string): Promise<(() => void) | null> {
  if (typeof navigator === 'undefined' || !navigator.locks) return () => undefined;
  return new Promise(resolve => {
    void navigator.locks.request(lockName(alarmId, key), { ifAvailable: true }, lock => {
      if (!lock) return resolve(null);
      return new Promise<void>(release => resolve(release));
    }).catch(() => resolve(null));
  });
}

export interface AlarmOccurrenceRef {
  key: string;
  atMs: number;
  revision: string;
}

export async function initializeAlarmObservation(nowMs = Date.now()): Promise<void> {
  await updateDevicePrefs(prefs => prefs.alarmDelivery ? prefs : {
    ...prefs, alarmDelivery: { observingSinceMs: nowMs, claimed: [] },
  });
}

/** IndexedDB serializes competing claims from all windows on this installation. */
export async function claimLocalAlarm(alarmId: string, occurrence: AlarmOccurrenceRef, nowMs = Date.now()): Promise<boolean> {
  let claimed = false;
  await updateDevicePrefs(prefs => {
    const state = prefs.alarmDelivery ?? { observingSinceMs: nowMs, claimed: [] };
    if (state.claimed.some(item => item.alarmId === alarmId && item.key === occurrence.key)) return prefs;
    claimed = true;
    const recent = state.claimed.filter(item => item.atMs >= nowMs - HISTORY_MS);
    recent.push({ alarmId, key: occurrence.key, atMs: occurrence.atMs, revision: occurrence.revision });
    return { ...prefs, alarmDelivery: {
      ...state,
      claimed: recent.slice(-MAX_LOCAL_CLAIMS),
      snoozes: state.snoozes?.filter(item => item.alarmId !== alarmId || item.atMs !== occurrence.atMs),
    } };
  });
  return claimed;
}

async function updateAlarmDelivery(alarmId: string, occurrence: AlarmOccurrenceRef,
  patch: { startedAtMs?: number; limitMs?: number; settled?: true }): Promise<void> {
  await updateDevicePrefs(prefs => {
    const state = prefs.alarmDelivery;
    if (!state) return prefs;
    const item = state.claimed.find(claim => claim.alarmId === alarmId && claim.key === occurrence.key);
    if (!item || item.settled || (patch.startedAtMs !== undefined && item.startedAtMs !== undefined)) return prefs;
    return { ...prefs, alarmDelivery: { ...state, claimed: state.claimed.map(claim => claim === item ? { ...claim, ...patch } : claim) } };
  });
}

export function confirmLocalAlarmDelivery(alarmId: string, occurrence: AlarmOccurrenceRef, limitMs = 0): Promise<void> {
  return updateAlarmDelivery(alarmId, occurrence, { startedAtMs: Date.now(), limitMs });
}

export function settleLocalAlarmDelivery(alarmId: string, occurrence: AlarmOccurrenceRef): Promise<void> {
  return updateAlarmDelivery(alarmId, occurrence, { settled: true });
}

/** Include stored snoozes and claims awaiting delivery in the final Windows update decision. */
export function nextPendingAlarmAt(state: AlarmDeliveryState | undefined, records: readonly LifeRecord[], nowMs: number): number | null {
  if (!state) return null;
  const recordsById = new Map(records.map(record => [record.id, record]));
  let earliest = Infinity;
  for (const item of [...(state.snoozes ?? []), ...state.claimed.filter(claim => !claim.settled && claim.startedAtMs === undefined)]) {
    if (item.atMs < nowMs - ALARM_LATE_GRACE_MS) continue;
    const record = recordsById.get(item.alarmId);
    if (!record || record.type !== 'alarm' || record.deletedAt || record.status !== 'active') continue;
    const payload = record.payload as Record<string, unknown>;
    if ((payload.enabled === false && !isCompletedOnce(payload, nowMs)) || alarmScheduleRevision(payload) !== item.revision) continue;
    earliest = Math.min(earliest, Math.max(item.atMs, nowMs));
  }
  return Number.isFinite(earliest) ? earliest : null;
}

export async function queueLocalAlarmSnooze(alarmId: string, atMs: number, revision: string): Promise<void> {
  await updateDevicePrefs(prefs => {
    const nowMs = Date.now();
    const state = prefs.alarmDelivery ?? { observingSinceMs: nowMs, claimed: [] };
    const snoozes = (state.snoozes ?? []).filter(item => item.alarmId !== alarmId && item.atMs >= nowMs - HISTORY_MS);
    snoozes.push({ alarmId, atMs, revision });
    return { ...prefs, alarmDelivery: { ...state, snoozes } };
  });
}

export async function persistMissedAlarm(alarmId: string, occurrence: AlarmOccurrenceRef, reason: MissedAlarmReason): Promise<boolean> {
  let first = false;
  await updateRecord(alarmId, current => {
    if (current.type !== 'alarm' || current.deletedAt || current.status !== 'active') return current;
    const payload = current.payload as Record<string, unknown>;
    if (alarmScheduleRevision(payload) !== occurrence.revision || isAlarmOccurrenceSkipped(payload, occurrence.key)) return current;
    if (typeof payload.enabledChangedAtMs === 'number' && payload.enabledChangedAtMs > occurrence.atMs && payload.completedAtMs !== occurrence.atMs) {
      return current;
    }
    if (payload.enabled === false && payload.completedAtMs !== occurrence.atMs &&
      !(occurrence.key.startsWith('snooze:') && isCompletedOnce(payload, occurrence.atMs))) return current;
    const before = mergeMissedAlarmOccurrences(payload.missedOccurrencesV1);
    const missed: MissedAlarmOccurrence = { key: occurrence.key, atMs: occurrence.atMs, reason };
    const after = mergeMissedAlarmOccurrences(before, [missed]);
    if (JSON.stringify(before) === JSON.stringify(after)) return current;
    const same = (item: MissedAlarmOccurrence) => item.key === occurrence.key && item.atMs === occurrence.atMs;
    first = !before.some(same) && after.some(same);
    const completeOnce = payload.scheduleType === 'once' && !occurrence.key.startsWith('snooze:');
    return {
      ...current,
      payload: {
        ...payload,
        ...(completeOnce && { enabled: false, completedAtMs: occurrence.atMs }),
        missedOccurrencesV1: after,
      },
    };
  }, { skipUndo: true });
  return first;
}

export async function recoverOverdueAlarms(
  records: readonly LifeRecord[], nowMs = Date.now(), ringIfDue?: (alarm: LifeRecord, occurrence: AlarmOccurrenceRef) => Promise<void>,
): Promise<number | undefined> {
  if (!records.length) return undefined;
  await initializeAlarmObservation(nowMs);
  const state = (await getDevicePrefs()).alarmDelivery;
  if (!state) return undefined;
  const consumed = new Set(state.claimed.map(item => JSON.stringify([item.alarmId, item.key])));
  const activeIds = new Set(records.map(record => record.id));
  let nextCheck = Infinity;
  for (const item of state.claimed) {
    if (item.settled || !activeIds.has(item.alarmId)) continue;
    const bounded = Boolean(typeof navigator !== 'undefined' && navigator.locks && item.startedAtMs !== undefined && item.limitMs);
    if (item.startedAtMs !== undefined && !bounded) continue;
    const due = Math.max(item.atMs + ALARM_LATE_GRACE_MS + 1, bounded ? item.startedAtMs! + item.limitMs! : 0);
    if (nowMs < due) { nextCheck = Math.min(nextCheck, due); continue; }
    const release = await holdAlarmDelivery(item.alarmId, item.key);
    if (!release) { nextCheck = Math.min(nextCheck, nowMs + 60_000); continue; }
    try {
      const live = (await getDevicePrefs()).alarmDelivery?.claimed.find(claim => claim.alarmId === item.alarmId && claim.key === item.key);
      if (live && !live.settled && (live.startedAtMs === undefined || bounded)) {
        await persistMissedAlarm(item.alarmId, item, live.startedAtMs === undefined ? 'overdue' : 'interrupted');
        await settleLocalAlarmDelivery(item.alarmId, item);
      }
    } finally { release(); }
  }
  const oldest = Math.max(state.observingSinceMs, nowMs - HISTORY_MS);
  for (const alarm of records) {
    const payload = alarm.payload as Record<string, unknown>;
    const created = Date.parse(alarm.createdAt);
    const from = Math.max(oldest, Number.isFinite(created) ? created : nowMs,
      typeof payload.enabledChangedAtMs === 'number' ? payload.enabledChangedAtMs : 0);
    if (payload.skipNext || from >= nowMs) continue;
    for (const occurrence of computeUpcomingAlarmOccurrences(payload, new Date(from), ALARM_HISTORY_DAYS + 1)) {
      if (occurrence.atMs > nowMs) break;
      if (consumed.has(JSON.stringify([alarm.id, occurrence.local]))) continue;
      const instance = {
        key: occurrence.local, atMs: occurrence.atMs, revision: alarmScheduleRevision(payload),
      };
      if (nowMs - occurrence.atMs > ALARM_LATE_GRACE_MS) await persistMissedAlarm(alarm.id, instance, 'overdue');
      else if (ringIfDue) await ringIfDue(alarm, instance);
    }
  }
  return Number.isFinite(nextCheck) ? nextCheck : undefined;
}
