// Prompt 1.3A: the one place that decides how a chore's schedule responds to completions, corrections, skips and
// rescheduling. Pure functions over ChorePayload so every view (Chores, Today, Home, Calendar, Room Health and
// statistics) and every test reaches the same answer. Persistence lives in choreActions.ts.
//
// Model
// - `nextDueDate` is the current occurrence. `rescheduledFrom` keeps its regular date when only that occurrence was
//   moved, so a fixed cadence does not drift.
// - Each completion keeps the actual local date (and time when known) it was done, when it was entered, and the
//   occurrence it satisfied (`scheduledDueDate`). The newest completion by actual date is the schedule anchor.
// - A completion older than the newest one only fills history (`historical: true`). It never moves the schedule and
//   never counts toward on-time statistics.
// - Skips are kept apart from completions and never count as done work.
import {
  addCalendarIntervalIso,
  CHORE_INTERVAL_MAX,
  computeNextChoreDueDate,
  formatChoreDuration,
  isChoreIntervalUnit,
  resolveEffectiveChoreSnooze,
} from './recurrence';
import { addDaysIso, diffDaysIso } from './temporal';
import type {
  ChoreCompletionEntry,
  ChoreDeletedCompletionEntry,
  ChoreIntervalUnit,
  ChorePayload,
  ChoreRescheduleEntry,
  ChoreSkipEntry,
  ModuleCustomizationPrefs,
} from './types';

export const MAX_RESCHEDULE_LOG = 50;
export const MAX_SKIP_LOG = 200;
export const MAX_DELETED_COMPLETIONS = 500;

export type ChoreChangeRefusal =
  | 'invalid_date'
  | 'future_date'
  | 'past_date'
  | 'invalid_interval'
  | 'duplicate_date'
  | 'not_found'
  | 'invalid_time';

export type ChorePlanResult<T = Record<string, never>> =
  | ({ ok: true; payload: ChorePayload } & T)
  | { ok: false; reason: ChoreChangeRefusal };

/** True for a real calendar date written as YYYY-MM-DD (rejects 2026-02-30, 0002-12-05 and partial input). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 9999) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

export function isValidHhmm(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Orders completions by when the work was actually done: date, then time when known, then the stored instant. */
export function compareCompletions(a: ChoreCompletionEntry, b: ChoreCompletionEntry): number {
  if (a.completedDate !== b.completedDate) return a.completedDate < b.completedDate ? -1 : 1;
  const at = a.completedTime ?? '';
  const bt = b.completedTime ?? '';
  if (at !== bt) return at < bt ? -1 : 1;
  return (a.completedAt ?? '').localeCompare(b.completedAt ?? '');
}

export function sortCompletions(list: ChoreCompletionEntry[]): ChoreCompletionEntry[] {
  return [...list].sort(compareCompletions);
}

export function latestCompletion(list: ChoreCompletionEntry[] | undefined): ChoreCompletionEntry | null {
  let latest: ChoreCompletionEntry | null = null;
  for (const entry of list ?? []) if (!latest || compareCompletions(entry, latest) > 0) latest = entry;
  return latest;
}

/** The date a chore is actually waiting for: a later snooze wins over the due date. */
export function effectiveChoreDueDate(chore: Pick<ChorePayload, 'nextDueDate' | 'snoozedUntil'>): string {
  return chore.snoozedUntil && chore.snoozedUntil > chore.nextDueDate ? chore.snoozedUntil : chore.nextDueDate;
}

/** Next due date after completing the occurrence due on `occurrenceDue` on `completionDate`. */
export function nextDueAfterCompletion(chore: ChorePayload, completionDate: string, occurrenceDue?: string | null): string {
  const base = occurrenceDue || chore.rescheduledFrom || chore.nextDueDate || completionDate;
  return computeNextChoreDueDate({ ...chore, nextDueDate: base }, completionDate);
}

/**
 * The actual completion instant. A given time is used as local wall-clock time. Without one, work recorded for
 * today uses the moment it was entered, and work recorded for another day uses local noon so ordering stays stable.
 */
export function completionInstant(completedDate: string, completedTime: string | null | undefined, today: string, nowIso: string): string {
  const [y, m, d] = completedDate.split('-').map(Number);
  if (completedTime && isValidHhmm(completedTime)) {
    const [hh, mm] = completedTime.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
  }
  if (completedDate === today) return nowIso;
  return new Date(y, m - 1, d, 12, 0, 0, 0).toISOString();
}

/** The completion date a planning view should offer: the viewed day when it is in the past, otherwise today. */
export function choreCompletionDateForView(viewedDate: string, today: string): string {
  return isValidIsoDate(viewedDate) && viewedDate < today ? viewedDate : today;
}

export interface PlanCompletionInput {
  choreId: string;
  entryId: string;
  completedDate: string;
  completedTime?: string | null;
  today: string;
  nowIso: string;
  minutesSpent?: number;
  distracted?: boolean;
  notes?: string;
  assigneeId?: string | null;
}

/** Adds a completion. The newest completion moves the schedule; an older one only fills history. */
export function planChoreCompletion(
  chore: ChorePayload,
  input: PlanCompletionInput
): ChorePlanResult<{ entry: ChoreCompletionEntry; movedSchedule: boolean }> {
  if (!isValidIsoDate(input.completedDate)) return { ok: false, reason: 'invalid_date' };
  if (input.completedTime && !isValidHhmm(input.completedTime)) return { ok: false, reason: 'invalid_time' };
  if (input.completedDate > input.today) return { ok: false, reason: 'future_date' };
  const existing = chore.completions ?? [];
  if (existing.some(c => c.completedDate === input.completedDate)) return { ok: false, reason: 'duplicate_date' };

  const latest = latestCompletion(existing);
  const isNewest = !latest || input.completedDate > latest.completedDate;
  const base: ChoreCompletionEntry = {
    id: input.entryId,
    completionId: `${input.choreId}:${input.completedDate}`,
    completedAt: completionInstant(input.completedDate, input.completedTime, input.today, input.nowIso),
    completedDate: input.completedDate,
    completedTime: input.completedTime || null,
    recordedAt: input.nowIso,
    assigneeId: input.assigneeId ?? null,
    ...(input.minutesSpent !== undefined ? { minutesSpent: input.minutesSpent } : {}),
    ...(input.distracted !== undefined ? { distracted: input.distracted } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };

  if (!isNewest) {
    const entry: ChoreCompletionEntry = { ...base, historical: true };
    return {
      ok: true,
      entry,
      movedSchedule: false,
      payload: { ...chore, completions: sortCompletions([...existing, entry]) },
    };
  }

  const scheduledDueDate = chore.nextDueDate || input.completedDate;
  const occurrenceKey = chore.rescheduledFrom || scheduledDueDate;
  const daysDelta = diffDaysIso(scheduledDueDate, input.completedDate);
  const entry: ChoreCompletionEntry = { ...base, scheduledDueDate, occurrenceKey, daysDelta, wasOnTime: daysDelta <= 0 };
  return {
    ok: true,
    entry,
    movedSchedule: true,
    payload: {
      ...chore,
      lastCompletedDate: input.completedDate,
      nextDueDate: nextDueAfterCompletion(chore, input.completedDate),
      rescheduledFrom: null,
      snoozedUntil: null,
      usageCount: 0,
      checklist: (chore.checklist ?? []).map(step => ({ ...step, done: false })),
      completions: sortCompletions([...existing, entry]),
    },
  };
}

/** Rebuilds the anchor after history changed around the newest completion. */
function reanchor(chore: ChorePayload, completions: ChoreCompletionEntry[], fallbackOccurrence: string | null): Pick<ChorePayload, 'lastCompletedDate' | 'nextDueDate' | 'rescheduledFrom'> {
  const latest = latestCompletion(completions);
  if (!latest) {
    return { lastCompletedDate: null, nextDueDate: fallbackOccurrence ?? chore.nextDueDate, rescheduledFrom: null };
  }
  const occurrence = latest.scheduledDueDate ?? fallbackOccurrence ?? latest.completedDate;
  return {
    lastCompletedDate: latest.completedDate,
    nextDueDate: nextDueAfterCompletion({ ...chore, rescheduledFrom: null }, latest.completedDate, occurrence),
    rescheduledFrom: null,
  };
}

/**
 * Removes one completion (undo or delete from history). Removing the newest completion makes its occurrence due
 * again; removing an older one leaves the schedule alone. Records a deletion tombstone (Prompt 1.5) so concurrent
 * offline sync merges do not resurrect the removed completion.
 */
export function planCompletionRemoval(
  chore: ChorePayload,
  entryId: string,
  nowIso: string = new Date().toISOString()
): ChorePlanResult<{ removed: ChoreCompletionEntry }> {
  const existing = chore.completions ?? [];
  const removed = existing.find(c => c.id === entryId);
  if (!removed) return { ok: false, reason: 'not_found' };
  const remaining = existing.filter(c => c.id !== entryId);
  const deletedCompletions = mergeChoreDeletedCompletions(chore.deletedCompletions ?? [], [
    {
      id: removed.id,
      ...(removed.completionId ? { completionId: removed.completionId } : {}),
      completedDate: removed.completedDate,
      deletedAt: nowIso,
    },
  ]);
  const wasNewest = latestCompletion(existing)?.id === entryId;
  if (!wasNewest) {
    return { ok: true, removed, payload: { ...chore, completions: remaining, deletedCompletions } };
  }
  const newLatest = latestCompletion(remaining);
  return {
    ok: true,
    removed,
    payload: {
      ...chore,
      completions: remaining,
      deletedCompletions,
      lastCompletedDate: newLatest?.completedDate ?? null,
      // The occurrence this completion satisfied is due again. Legacy entries without one fall back to recomputing.
      nextDueDate: removed.scheduledDueDate ?? reanchor(chore, remaining, null).nextDueDate,
      rescheduledFrom: null,
    },
  };
}

/** Corrects the actual date (and optionally time) of one completion and re-derives what depends on it. */
export function planCompletionCorrection(
  chore: ChorePayload,
  entryId: string,
  correction: { completedDate: string; completedTime?: string | null; today: string; nowIso: string }
): ChorePlanResult<{ entry: ChoreCompletionEntry }> {
  if (!isValidIsoDate(correction.completedDate)) return { ok: false, reason: 'invalid_date' };
  if (correction.completedTime && !isValidHhmm(correction.completedTime)) return { ok: false, reason: 'invalid_time' };
  if (correction.completedDate > correction.today) return { ok: false, reason: 'future_date' };
  const existing = chore.completions ?? [];
  const current = existing.find(c => c.id === entryId);
  if (!current) return { ok: false, reason: 'not_found' };
  if (existing.some(c => c.id !== entryId && c.completedDate === correction.completedDate)) return { ok: false, reason: 'duplicate_date' };

  const daysDelta = current.scheduledDueDate ? diffDaysIso(current.scheduledDueDate, correction.completedDate) : undefined;
  const entry: ChoreCompletionEntry = {
    ...current,
    completedDate: correction.completedDate,
    completedTime: correction.completedTime ?? null,
    completedAt: completionInstant(correction.completedDate, correction.completedTime, correction.today, current.recordedAt ?? correction.nowIso),
    completionId: current.completionId ? current.completionId.replace(/:\d{4}-\d{2}-\d{2}$/, `:${correction.completedDate}`) : current.completionId,
    ...(daysDelta !== undefined ? { daysDelta, wasOnTime: daysDelta <= 0 } : {}),
  };
  const updated = sortCompletions(existing.map(c => (c.id === entryId ? entry : c)));
  const newestBefore = latestCompletion(existing)?.id === entryId;
  const newestAfter = latestCompletion(updated)?.id === entryId;
  if (!newestBefore && !newestAfter) {
    return { ok: true, entry, payload: { ...chore, completions: updated } };
  }
  // The anchor changed: the schedule follows the newest completion and the occurrence it satisfied.
  const occurrence = current.scheduledDueDate ?? null;
  return { ok: true, entry, payload: { ...chore, completions: updated, ...reanchor(chore, updated, occurrence) } };
}

export type ChoreRescheduleScope = 'occurrence' | 'series';

/**
 * Moves the current occurrence. `occurrence` keeps the regular cadence for later occurrences (fixed schedules);
 * `series` makes the new date the cadence anchor. Either way a stale snooze is cleared, because the person just
 * chose the date.
 */
export function planChoreReschedule(
  chore: ChorePayload,
  input: { newDueDate: string; scope: ChoreRescheduleScope; nowIso: string; entryId: string }
): ChorePlanResult<{ entry: ChoreRescheduleEntry | null }> {
  if (!isValidIsoDate(input.newDueDate)) return { ok: false, reason: 'invalid_date' };
  const from = chore.nextDueDate;
  const regular = chore.rescheduledFrom ?? from;
  const rescheduledFrom = input.scope === 'occurrence' && input.newDueDate !== regular ? regular : null;
  if (input.newDueDate === from && !chore.snoozedUntil && (chore.rescheduledFrom ?? null) === rescheduledFrom) {
    return { ok: true, entry: null, payload: chore };
  }
  const entry: ChoreRescheduleEntry = { id: input.entryId, at: input.nowIso, from, to: input.newDueDate, scope: input.scope };
  return {
    ok: true,
    entry,
    payload: {
      ...chore,
      nextDueDate: input.newDueDate,
      rescheduledFrom,
      snoozedUntil: null,
      snoozeReason: undefined,
      rescheduleLog: [...(chore.rescheduleLog ?? []), entry].slice(-MAX_RESCHEDULE_LOG),
    },
  };
}

const COMPLETION_ANCHORED_MODES: ReadonlySet<ChorePayload['choreMode']> = new Set(['after_completion', 'usage_counter', 'elapsed_hours', 'seasonal']);

/** The due date a skip would produce, shown before the person confirms. */
export function previewSkipDueDate(chore: ChorePayload, today: string): string {
  const occurrence = chore.nextDueDate || today;
  if (COMPLETION_ANCHORED_MODES.has(chore.choreMode)) {
    // A completion-based cycle restarts from the day it is skipped (or from its due day when skipped early).
    const anchor = occurrence < today ? today : occurrence;
    return nextDueAfterCompletion(chore, anchor, occurrence);
  }
  // Calendar-based modes move to the next regular occurrence after the skipped one.
  return nextDueAfterCompletion(chore, chore.rescheduledFrom ?? occurrence, chore.rescheduledFrom ?? occurrence);
}

/** Skips the current occurrence without recording work: no completion, no supplies, no statistics. */
export function planChoreSkip(chore: ChorePayload, input: { today: string; nowIso: string; entryId: string }): ChorePlanResult<{ entry: ChoreSkipEntry }> {
  const scheduledDueDate = chore.nextDueDate || input.today;
  const nextDueDate = previewSkipDueDate(chore, input.today);
  const entry: ChoreSkipEntry = { id: input.entryId, skippedAt: input.nowIso, scheduledDueDate, nextDueDate };
  return {
    ok: true,
    entry,
    payload: {
      ...chore,
      nextDueDate,
      rescheduledFrom: null,
      snoozedUntil: null,
      snoozeReason: undefined,
      skippedOccurrences: [...(chore.skippedOccurrences ?? []), entry].slice(-MAX_SKIP_LOG),
    },
  };
}

export type PlanChoreSnoozeInput =
  | {
      mode: 'default';
      today: string;
      globalPrefs?: Partial<Pick<ModuleCustomizationPrefs, 'defaultChoreSnoozeValue' | 'defaultChoreSnoozeUnit'>>;
      requestId?: string;
    }
  | {
      mode: 'custom';
      today: string;
      value: number;
      unit: ChoreIntervalUnit;
      saveAsDefault?: boolean;
      requestId?: string;
    }
  | {
      mode: 'until';
      today: string;
      untilDate: string;
      requestId?: string;
    }
  | {
      mode: 'clear';
      today: string;
      requestId?: string;
    };

/**
 * Pure chore snooze planner (Prompt 2.4-F1).
 *
 * Anchor policy (consistent and explicit):
 * - Anchor = `max(effectiveChoreDueDate(chore), today)`, so:
 *   - overdue / due-today chores snooze forward from `today`;
 *   - future unsnoozed chores snooze forward from `nextDueDate`;
 *   - intentional repeated snoozes advance forward from the active `snoozedUntil` date.
 * - Idempotency: supplying the same `requestId` as `chore.lastSnoozeRequestId` returns a no-op (`deduplicated: true`)
 *   so duplicate delivery never applies cumulative delays.
 * - Snoozing NEVER changes permanent recurrence (`nextDueDate`, `intervalDays`, `intervalValue`, `intervalUnit`, `recurrenceAnchorDay`).
 */
export function planChoreSnooze(
  chore: ChorePayload,
  input: PlanChoreSnoozeInput
): ChorePlanResult<{ snoozedUntil: string | null; deduplicated: boolean; label: string }> {
  if (input.requestId && chore.lastSnoozeRequestId === input.requestId) {
    return {
      ok: true,
      payload: chore,
      snoozedUntil: chore.snoozedUntil ?? null,
      deduplicated: true,
      label: chore.snoozeReason ?? 'Snoozed',
    };
  }
  if (!isValidIsoDate(input.today)) return { ok: false, reason: 'invalid_date' };
  if (input.mode === 'clear') {
    return {
      ok: true,
      snoozedUntil: null,
      deduplicated: false,
      label: 'Snooze cleared',
      payload: {
        ...chore,
        snoozedUntil: null,
        snoozeReason: undefined,
        ...(input.requestId ? { lastSnoozeRequestId: input.requestId } : {}),
      },
    };
  }
  const eff = effectiveChoreDueDate(chore);
  const anchor = eff && isValidIsoDate(eff) && eff > input.today ? eff : input.today;

  if (input.mode === 'until') {
    if (!isValidIsoDate(input.untilDate)) return { ok: false, reason: 'invalid_date' };
    if (input.untilDate < input.today) return { ok: false, reason: 'past_date' };
    const reason = `Snoozed until ${input.untilDate}`;
    return {
      ok: true,
      snoozedUntil: input.untilDate,
      deduplicated: false,
      label: reason,
      payload: {
        ...chore,
        snoozedUntil: input.untilDate,
        snoozeReason: reason,
        ...(input.requestId ? { lastSnoozeRequestId: input.requestId } : {}),
      },
    };
  }

  let value: number;
  let unit: ChoreIntervalUnit;
  if (input.mode === 'default') {
    const resolved = resolveEffectiveChoreSnooze(chore, input.globalPrefs);
    value = resolved.value;
    unit = resolved.unit;
  } else {
    if (!isChoreIntervalUnit(input.unit)) return { ok: false, reason: 'invalid_interval' };
    const max = CHORE_INTERVAL_MAX[input.unit];
    if (typeof input.value !== 'number' || !Number.isInteger(input.value) || input.value < 1 || input.value > max) {
      return { ok: false, reason: 'invalid_interval' };
    }
    value = input.value;
    unit = input.unit;
  }

  const targetDate = addCalendarIntervalIso(anchor, value, unit);
  const label = `Snoozed ${formatChoreDuration(value, unit)}`;
  const saveDefault = input.mode === 'custom' && Boolean(input.saveAsDefault);
  return {
    ok: true,
    snoozedUntil: targetDate,
    deduplicated: false,
    label,
    payload: {
      ...chore,
      snoozedUntil: targetDate,
      snoozeReason: label,
      ...(saveDefault ? { snoozeMode: 'custom' as const, snoozeValue: value, snoozeUnit: unit } : {}),
      ...(input.requestId ? { lastSnoozeRequestId: input.requestId } : {}),
    },
  };
}

/** Whether a chore should remind on `today` (respects pause, per-chore opt-out and snooze). */
export function isChoreDueForReminder(chore: ChorePayload, today: string): boolean {
  if (chore.paused || chore.notifyEnabled === false) return false;
  return effectiveChoreDueDate(chore) <= today;
}

export function describeChoreRefusal(reason: ChoreChangeRefusal): string {
  switch (reason) {
    case 'future_date': return 'That date is in the future. Record completions on or before today; use Reschedule to plan ahead.';
    case 'past_date': return 'Choose today or a future date to snooze until.';
    case 'invalid_interval': return 'Enter a valid positive whole number and unit (days, weeks, months, or years).';
    case 'duplicate_date': return 'A completion is already recorded on that date. Edit it in History instead.';
    case 'invalid_time': return 'Enter the time as HH:MM, or leave it blank.';
    case 'not_found': return 'That completion no longer exists. It may have been changed on another device.';
    default: return 'Choose a complete date.';
  }
}

/** Days early (negative), on time (0) or late (positive) as a short label. */
export function describeCompletionTiming(entry: ChoreCompletionEntry): string {
  if (entry.historical || entry.daysDelta === undefined || !entry.scheduledDueDate) return 'History';
  if (entry.daysDelta === 0) return 'On time';
  const days = Math.abs(entry.daysDelta);
  return `${days} day${days === 1 ? '' : 's'} ${entry.daysDelta < 0 ? 'early' : 'late'}`;
}



export interface ChoreOccurrenceConflict {
  occurrenceKey: string;
  kept: ChoreCompletionEntry;
  superseded: ChoreCompletionEntry;
}

/** Unions completion deletion tombstones across replicas, keeping the newest deletion timestamp per entry id. */
export function mergeChoreDeletedCompletions(
  local: ChoreDeletedCompletionEntry[] | undefined,
  remote: ChoreDeletedCompletionEntry[] | undefined
): ChoreDeletedCompletionEntry[] {
  const byId = new Map<string, ChoreDeletedCompletionEntry>();
  for (const list of [local ?? [], remote ?? []]) {
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || !item.id) continue;
      const existing = byId.get(item.id);
      if (!existing || String(item.deletedAt ?? '') > String(existing.deletedAt ?? '')) {
        byId.set(item.id, item);
      }
    }
  }
  const sorted = [...byId.values()].sort((a, b) => String(a.deletedAt ?? '').localeCompare(String(b.deletedAt ?? '')));
  return sorted.slice(-MAX_DELETED_COMPLETIONS);
}

function occurrenceKeyForEntry(entry: ChoreCompletionEntry): string | null {
  if (entry.historical) return null;
  const key = entry.occurrenceKey || entry.scheduledDueDate;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

/**
 * Sync (Prompt 1.3A + Prompt 1.5): combines two devices' completion lists for the same chore.
 * - Suppresses completions whose stable `id` appears in `deletedCompletions` tombstones (prevents resurrection).
 * - Same entry (`id`) edited on both sides keeps the newer record's version.
 * - One completion per `completedDate` is kept (newer side wins).
 * - Conflicting non-historical completions of the SAME recurring occurrence (`occurrenceKey` / `scheduledDueDate`)
 *   on DIFFERENT dates keep one deterministic winner and report an explicit `ChoreOccurrenceConflict` rather than
 *   duplicating the occurrence, while preserving all legitimate separate occurrences and historical entries.
 */
export function mergeChoreCompletionListsDetailed(
  local: ChoreCompletionEntry[],
  remote: ChoreCompletionEntry[],
  remoteIsNewer: boolean,
  deletedCompletions?: ChoreDeletedCompletionEntry[]
): { completions: ChoreCompletionEntry[]; occurrenceConflicts: ChoreOccurrenceConflict[] } {
  const deletedIds = new Set((deletedCompletions ?? []).map(d => d.id));
  const newer = (remoteIsNewer ? remote : local).filter(entry => !deletedIds.has(entry.id));
  const older = (remoteIsNewer ? local : remote).filter(entry => !deletedIds.has(entry.id));
  const newerIds = new Set(newer.map(entry => entry.id));
  const byDate = new Map<string, ChoreCompletionEntry>();
  const byOccurrence = new Map<string, ChoreCompletionEntry>();
  const occurrenceConflicts: ChoreOccurrenceConflict[] = [];

  for (const entry of newer) {
    if (!byDate.has(entry.completedDate)) {
      byDate.set(entry.completedDate, entry);
      const occKey = occurrenceKeyForEntry(entry);
      if (occKey && !byOccurrence.has(occKey)) {
        byOccurrence.set(occKey, entry);
      }
    }
  }
  for (const entry of older) {
    if (newerIds.has(entry.id) || byDate.has(entry.completedDate)) continue;
    const occKey = occurrenceKeyForEntry(entry);
    if (occKey) {
      const existingForOccurrence = byOccurrence.get(occKey);
      if (existingForOccurrence) {
        if (existingForOccurrence.completedDate !== entry.completedDate) {
          occurrenceConflicts.push({
            occurrenceKey: occKey,
            kept: existingForOccurrence,
            superseded: entry,
          });
        }
        continue;
      }
      byOccurrence.set(occKey, entry);
    }
    byDate.set(entry.completedDate, entry);
  }
  return { completions: sortCompletions([...byDate.values()]), occurrenceConflicts };
}

/**
 * Sync: combines two devices' completion lists for the same chore.
 */
export function mergeChoreCompletionLists(
  local: ChoreCompletionEntry[],
  remote: ChoreCompletionEntry[],
  remoteIsNewer: boolean,
  deletedCompletions?: ChoreDeletedCompletionEntry[]
): ChoreCompletionEntry[] {
  return mergeChoreCompletionListsDetailed(local, remote, remoteIsNewer, deletedCompletions).completions;
}

/**
 * Sync: after merging, the schedule follows the newest completion. When the merged newest completion is not the one
 * the merged record was anchored on (the other device recorded newer work, or the anchor was removed), the last
 * completed date and next due date are rebuilt from it. When the previous anchor completion was tombstoned, its
 * scheduled occurrence becomes due again rather than leaving a stale completed schedule.
 */
export function reanchorMergedChore(chore: ChorePayload, removedAnchorDueDate: string | null = null): ChorePayload {
  const latest = latestCompletion(chore.completions);
  if (!latest) {
    if (!chore.lastCompletedDate && !removedAnchorDueDate) return chore;
    return {
      ...chore,
      lastCompletedDate: null,
      nextDueDate: removedAnchorDueDate ?? chore.nextDueDate,
      rescheduledFrom: null,
      snoozedUntil: null,
    };
  }
  if (chore.lastCompletedDate === latest.completedDate && !removedAnchorDueDate) return chore;
  return {
    ...chore,
    lastCompletedDate: latest.completedDate,
    nextDueDate: removedAnchorDueDate ?? nextDueAfterCompletion({ ...chore, rescheduledFrom: null }, latest.completedDate, latest.scheduledDueDate ?? null),
    rescheduledFrom: null,
    snoozedUntil: null,
  };
}
