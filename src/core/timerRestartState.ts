import type { LifeRecord } from './types';

export interface TimerRestartState {
  running: number;
  unknown: boolean;
}

/** The updater uses committed timer records, including timers outside the selected view. */
export function timerRestartState(records: readonly LifeRecord[] | undefined): TimerRestartState {
  const state = { running: 0, unknown: records === undefined };
  for (const record of records ?? []) {
    if (record.type !== 'timer' || record.status !== 'active' || record.deletedAt) continue;
    const timer = record.payload as { targetEndMs?: number | null; remainingSecWhenPaused?: number } | null;
    const end = timer?.targetEndMs;
    const remaining = timer?.remainingSecWhenPaused;
    // Keep expired but still active timers protected until completion has been persisted.
    if (typeof end === 'number' && Number.isFinite(end) && end > 0) state.running++;
    else if (end !== null || typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0) state.unknown = true;
  }
  return state;
}
