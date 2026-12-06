// Prompt 2.0 (KI-114-2): one client-side check for a record before it reaches the planner views, native scheduling,
// sync reconciliation or a restore. It reuses the canonical date and time validators of the chore engine and the
// server's own push validator, so no second schema exists. A record that fails is never deleted or rewritten here:
// callers keep it apart (quarantine), report it and offer an explicit repair.
import { validateIncomingSyncPayload } from '../../server/syncValidation';
import { isValidHhmm, isValidIsoDate } from './choreEngine';
import type { LifeRecord, OutboxOp } from './types';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const WORKSPACE_ID = /^[a-zA-Z0-9._:-]{1,120}$/;
const RECURRENCE_FREQ = new Set(['daily', 'weekly', 'monthly', 'yearly']);

/** Same identifier rule as the server push validator. */
export const validRecordId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && !CONTROL_CHARS.test(value) && value.trim() === value;

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isInteger = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const isInstant = (value: unknown) => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
/** Absent, null and (for legacy forms) empty values are allowed; anything else must pass. */
const optional = (value: unknown, valid: (entry: unknown) => boolean) => value === undefined || value === null || valid(value);
const optionalText = (value: unknown, valid: (entry: unknown) => boolean) => optional(value, entry => entry === '' || valid(entry));
const isStringList = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
const isWeekdayList = (value: unknown) => Array.isArray(value) && value.every(day => isInteger(day, 0, 6));
/** Times written by older imports and assistants may omit the leading zero; 24:00 ends a day in the planner. */
const isClockText = (value: unknown) => typeof value === 'string' && (/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value) || value === '24:00');

export function recurrenceIssue(rule: unknown): string | undefined {
  if (rule === undefined || rule === null) return undefined;
  if (!isObject(rule) || typeof rule.freq !== 'string' || !RECURRENCE_FREQ.has(rule.freq)) return 'Invalid recurrence rule.';
  if (!isInteger(rule.interval, 1, 10_000)) return 'Invalid recurrence interval.';
  if (!optional(rule.byWeekday, isWeekdayList)) return 'Invalid recurrence weekdays.';
  if (!optional(rule.bySetPos, value => isInteger(value, -5, 5) && value !== 0)) return 'Invalid recurrence position.';
  if (!optionalText(rule.until, isIsoDateValue)) return 'Invalid recurrence end date.';
  if (!optional(rule.count, value => isInteger(value, 1))) return 'Invalid recurrence count.';
  if (!optional(rule.exceptions, value => Array.isArray(value) && value.every(isIsoDateValue))) return 'Invalid recurrence exception date.';
  return undefined;
}

function isIsoDateValue(value: unknown): boolean {
  return isValidIsoDate(value);
}

const CHORE_INTERVAL_UNITS = new Set(['days', 'weeks', 'months', 'years']);
const CHORE_UNIT_MAX: Record<string, number> = { days: 3650, weeks: 520, months: 120, years: 10 };
const ALARM_OCCURRENCE_KEY_RE = /^(?:\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d|snooze:[1-9]\d{9,15})$/;

function isValidChoreIntervalUnit(value: unknown): value is string {
  return typeof value === 'string' && CHORE_INTERVAL_UNITS.has(value);
}

function choreIssue(p: Record<string, unknown>): string | undefined {
  if (!isValidIsoDate(p.nextDueDate)) return 'Missing or invalid chore due date.';
  if (!optionalText(p.lastCompletedDate, isIsoDateValue) || !optionalText(p.snoozedUntil, isIsoDateValue) ||
    !optionalText(p.rescheduledFrom, isIsoDateValue)) return 'Invalid chore date.';
  if (!optional(p.completions, entries => Array.isArray(entries) && entries.every(entry =>
    isObject(entry) && isValidIsoDate(entry.completedDate) && optionalText(entry.scheduledDueDate, isIsoDateValue) &&
    optionalText(entry.completedTime, isClockText)))) {
    return 'Invalid chore completion date or history.';
  }
  if (!optional(p.intervalDays, value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
    !optional(p.usageCount, value => typeof value === 'number' && Number.isFinite(value))) return 'Invalid chore interval or count.';
  if (!optional(p.intervalUnit, isValidChoreIntervalUnit)) return 'Invalid chore recurrence unit.';
  const unitMax = typeof p.intervalUnit === 'string' && CHORE_UNIT_MAX[p.intervalUnit] ? CHORE_UNIT_MAX[p.intervalUnit] : 3650;
  if (!optional(p.intervalValue, value => isInteger(value, 1, unitMax))) return 'Invalid chore interval or count.';
  if (!optional(p.recurrenceAnchorDay, value => isInteger(value, 1, 31))) return 'Invalid chore recurrence anchor day.';
  if (!optional(p.snoozeMode, value => value === 'global' || value === 'custom')) return 'Invalid chore snooze mode.';
  if (!optional(p.snoozeUnit, value => value === null || isValidChoreIntervalUnit(value))) return 'Invalid chore snooze unit.';
  const snoozeMax = typeof p.snoozeUnit === 'string' && CHORE_UNIT_MAX[p.snoozeUnit] ? CHORE_UNIT_MAX[p.snoozeUnit] : 3650;
  if (!optional(p.snoozeValue, value => value === null || isInteger(value, 1, snoozeMax))) return 'Invalid chore snooze duration.';
  if (p.snoozeMode === 'custom' && (p.snoozeValue === undefined || p.snoozeValue === null || !isValidChoreIntervalUnit(p.snoozeUnit))) {
    return 'Invalid chore snooze duration.';
  }
  if (!optional(p.checklist, Array.isArray) || !optional(p.linkedSupplies, isStringList) ||
    !optional(p.rotationQueueIds, isStringList) || !optional(p.room, value => typeof value === 'string')) {
    return 'Invalid chore detail or association.';
  }
  if (!optionalText(p.customReminderTime, isClockText)) return 'Invalid chore reminder time.';
  // Unknown schedule types written by a newer release are kept; the engine treats them like after-completion chores.
  if (!optional(p.choreMode, value => typeof value === 'string')) return 'Invalid chore schedule type.';
  return undefined;
}

function eventIssue(p: Record<string, unknown>): string | undefined {
  if (!isValidIsoDate(p.startDate) || !optionalText(p.endDate, isIsoDateValue)) return 'Invalid calendar date.';
  if (!optionalText(p.startTime, isClockText) || !optionalText(p.endTime, isClockText)) return 'Invalid calendar time.';
  return undefined;
}

/** Fields an alarm needs to be shown. Scheduling uses `alarmScheduleIssue`, which is stricter. */
function alarmIssue(p: Record<string, unknown>): string | undefined {
  if (!optional(p.repeatDays, isWeekdayList)) return 'Invalid alarm repeat days.';
  if (!optionalText(p.scheduleDate, isIsoDateValue)) return 'Invalid alarm date.';
  if (!optional(p.skippedOccurrences, entries => Array.isArray(entries) && entries.every(entry =>
    isObject(entry) && typeof entry.key === 'string' && ALARM_OCCURRENCE_KEY_RE.test(entry.key) &&
    optional(entry.skippedAtMs, isFiniteNumber)))) {
    return 'Invalid skipped alarm occurrence list.';
  }
  if (!optional(p.unskippedOccurrences, entries => Array.isArray(entries) && entries.every(entry =>
    isObject(entry) && typeof entry.key === 'string' && ALARM_OCCURRENCE_KEY_RE.test(entry.key) &&
    optional(entry.restoredAtMs, isFiniteNumber)))) {
    return 'Invalid restored alarm occurrence list.';
  }
  return undefined;
}

const isObjectList = (value: unknown) => Array.isArray(value) && value.every(isObject);
const isFiniteNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

/** Fields the Thought Inbox, Recipes, Meal Planner and Physical Planner read from every item they list. */
function listedDetailIssue(type: string, p: Record<string, unknown>): string | undefined {
  if (type === 'thought' && typeof p.content !== 'string') return 'Missing thought text.';
  if (type === 'recipe') {
    if (!Array.isArray(p.ingredients) || !p.ingredients.every(entry => isObject(entry) && optional(entry.quantity, isFiniteNumber) &&
      typeof entry.unit === 'string' && typeof entry.name === 'string')) return 'Missing or invalid recipe ingredients.';
    if (!isObjectList(p.steps)) return 'Missing or invalid recipe steps.';
    if (!isStringList(p.dietaryBadges) || !['mealTypes', 'allergens', 'equipment'].every(key => optional(p[key], isStringList))) {
      return 'Invalid recipe labels.';
    }
  }
  if ((type === 'meal_plan' || type === 'food_log') && !isValidIsoDate(p.date)) return 'Missing or invalid meal date.';
  if (type === 'meal_plan' && typeof p.slot !== 'string') return 'Missing meal slot.';
  if (type === 'planner_book' && (!isObjectList(p.pages) || !isObjectList(p.tabs))) return 'Missing or invalid planner pages.';
  return undefined;
}

/**
 * The reason a record cannot be shown safely, or undefined. Deleted records (Trash) only need their identity, since the
 * views show their title and category. Unknown optional legacy fields are left alone.
 */
export function recordRenderIssue(record: unknown): string | undefined {
  if (!isObject(record)) return 'The record is not an object.';
  if (!validRecordId(record.id)) return 'Invalid record identifier.';
  if (typeof record.type !== 'string' || !record.type || typeof record.title !== 'string' || typeof record.status !== 'string') {
    return 'Missing record title, category or status.';
  }
  if (typeof record.workspaceId !== 'string' || !WORKSPACE_ID.test(record.workspaceId) ||
    !optional(record.ownerProfileId, validRecordId) || !optional(record.ownerUserId, validRecordId)) {
    return 'Invalid workspace or owner association.';
  }
  if (!isInteger(record.rev, 0) || !isInstant(record.updatedAt) || !optional(record.createdAt, isInstant)) {
    return 'Invalid record revision or timestamp.';
  }
  if (record.deletedAt) return isInstant(record.deletedAt) ? undefined : 'Invalid deletion timestamp.';
  if (!isObject(record.payload)) return 'Missing record details.';
  if (!optionalText(record.dueDate, isIsoDateValue) || !optionalText(record.doDate, isIsoDateValue)) return 'Invalid planner date.';
  if (!optional(record.tags, isStringList) || !optional(record.links, Array.isArray)) return 'Invalid tags or links.';
  const rule = recurrenceIssue(record.recurrence);
  if (rule) return rule;
  const payload = record.payload;
  if (record.type === 'chore') return choreIssue(payload);
  if (record.type === 'event') return eventIssue(payload);
  if (record.type === 'alarm') return alarmIssue(payload);
  return listedDetailIssue(record.type, payload);
}

/** Stricter check before an alarm may be scheduled from a recovery decision. */
export function alarmScheduleIssue(payload: unknown): string | undefined {
  if (!isObject(payload)) return 'Missing alarm details.';
  if (!isValidHhmm(payload.time)) return 'Invalid alarm time.';
  if (!optional(payload.enabled, value => typeof value === 'boolean')) return 'Invalid alarm switch state.';
  if (!optional(payload.scheduleType, value => value === 'recurring' || value === 'once')) return 'Invalid alarm schedule type.';
  if (payload.scheduleType === 'once' && !optional(payload.scheduleDate, isIsoDateValue)) return 'Invalid alarm date.';
  return alarmIssue(payload);
}

/** The wire form the push route receives (sync.ts sends the same fields). */
function wireOperation(op: OutboxOp): Record<string, unknown> {
  return {
    opId: op.opId,
    recordId: op.recordId,
    operation: op.operation,
    ...(op.record !== undefined ? { record: op.record } : {}),
    baseRev: op.baseRev,
  };
}

/**
 * Why the server would refuse this queued operation, or undefined. The server refuses a whole push batch for one invalid
 * operation, so the client holds such an operation back (with its data untouched) and lets the rest of the queue go.
 */
export function pendingOperationIssue(op: OutboxOp): string | undefined {
  if (!isObject(op)) return 'The queued operation is not an object.';
  const result = validateIncomingSyncPayload({ operations: [wireOperation(op)] });
  if (result.ok) return undefined;
  switch (result.code) {
    case 'INVALID_RECORD': return 'The queued copy of this item is incomplete or damaged, so the server would refuse it.';
    default: return 'The queued change is missing a required field, such as its identifier or revision, so the server would refuse it.';
  }
}

export interface RecordIssueSummary {
  id: string;
  type: string;
  workspaceId: string | null;
  issue: string;
}

/** Display-safe summary: no title, payload or other record contents. */
export function summarizeRecordIssue(record: unknown, issue: string): RecordIssueSummary {
  const raw = isObject(record) ? record : {};
  return {
    id: validRecordId(raw.id) ? raw.id : '(missing identifier)',
    type: typeof raw.type === 'string' && /^[a-z0-9_.-]{1,80}$/i.test(raw.type) ? raw.type : 'unknown',
    workspaceId: typeof raw.workspaceId === 'string' && WORKSPACE_ID.test(raw.workspaceId) ? raw.workspaceId : null,
    issue,
  };
}

/** Split records into those that can be shown and those kept apart for repair. The input order is kept. */
export function partitionRenderableRecords<T>(records: readonly T[]): { usable: T[]; quarantined: Array<{ record: T; issue: string }> } {
  let quarantined: Array<{ record: T; issue: string }> | null = null;
  let usable: T[] | null = null;
  for (let i = 0; i < records.length; i++) {
    const issue = recordRenderIssue(records[i]);
    if (!issue) {
      usable?.push(records[i]);
      continue;
    }
    if (!usable) usable = records.slice(0, i) as T[];
    (quarantined ??= []).push({ record: records[i], issue });
  }
  return { usable: usable ?? (records as T[]), quarantined: quarantined ?? [] };
}

/** Lossless text copy of any stored value for History, without throwing on unusual input. */
export function preservedJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'null';
  } catch {
    return '"(unreadable)"';
  }
}

const dropInvalid = (target: Record<string, unknown>, key: string, valid: (value: unknown) => boolean) => {
  if (!optionalText(target[key], valid)) delete target[key];
};

/**
 * A repaired copy of a damaged record, or null when it cannot be repaired safely without a person deciding (its
 * identity, category, workspace or owner is damaged). Only damaged or missing fields change: a missing chore or calendar
 * date becomes `today`, a damaged optional value is removed, a damaged list keeps its valid entries and a chore missing
 * its schedule type or lists gets the values a new chore starts with. The caller keeps the original in History before
 * saving the copy.
 */
export function proposeRecordRepair(input: unknown, today: string, now: string): Record<string, unknown> | null {
  if (!isObject(input) || !validRecordId(input.id) || typeof input.type !== 'string' || !/^[a-z0-9_.-]{1,80}$/i.test(input.type)) return null;
  if (typeof input.workspaceId !== 'string' || !WORKSPACE_ID.test(input.workspaceId) ||
    !optional(input.ownerProfileId, validRecordId) || !optional(input.ownerUserId, validRecordId)) return null;
  if (!isValidIsoDate(today)) return null;
  let copy: Record<string, unknown>;
  try {
    copy = structuredClone(input) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof copy.title !== 'string') copy.title = typeof copy.title === 'number' ? String(copy.title) : 'Untitled item';
  if (typeof copy.status !== 'string' || !copy.status) copy.status = 'active';
  if (!isInteger(copy.rev, 0)) copy.rev = 0;
  if (!isInstant(copy.updatedAt)) copy.updatedAt = now;
  if (!optional(copy.createdAt, isInstant)) copy.createdAt = copy.updatedAt;
  if (copy.deletedAt && !isInstant(copy.deletedAt)) copy.deletedAt = now;
  if (!isObject(copy.payload)) copy.payload = {};
  dropInvalid(copy, 'dueDate', isIsoDateValue);
  dropInvalid(copy, 'doDate', isIsoDateValue);
  if (!optional(copy.tags, isStringList)) copy.tags = Array.isArray(copy.tags) ? copy.tags.filter(tag => typeof tag === 'string') : [];
  if (!optional(copy.links, Array.isArray)) copy.links = [];
  if (recurrenceIssue(copy.recurrence)) copy.recurrence = null;
  const p = copy.payload as Record<string, unknown>;
  const fallbackDate = isValidIsoDate(copy.dueDate) ? copy.dueDate as string : today;
  if (copy.type === 'chore') {
    if (!isValidIsoDate(p.nextDueDate)) p.nextDueDate = fallbackDate;
    for (const key of ['lastCompletedDate', 'snoozedUntil', 'rescheduledFrom']) dropInvalid(p, key, isIsoDateValue);
    if (typeof p.choreMode !== 'string') p.choreMode = 'after_completion';
    p.completions = (Array.isArray(p.completions) ? p.completions : [])
      .filter(entry => isObject(entry) && isValidIsoDate(entry.completedDate))
      .map(entry => {
        const kept = { ...(entry as Record<string, unknown>) };
        dropInvalid(kept, 'scheduledDueDate', isIsoDateValue);
        dropInvalid(kept, 'completedTime', isClockText);
        return kept;
      });
    if (!optional(p.intervalDays, value => typeof value === 'number' && Number.isFinite(value) && value >= 0)) delete p.intervalDays;
    if (!optional(p.intervalUnit, isValidChoreIntervalUnit)) delete p.intervalUnit;
    const repairUnitMax = typeof p.intervalUnit === 'string' && CHORE_UNIT_MAX[p.intervalUnit] ? CHORE_UNIT_MAX[p.intervalUnit] : 3650;
    if (!optional(p.intervalValue, value => isInteger(value, 1, repairUnitMax))) delete p.intervalValue;
    if (!optional(p.recurrenceAnchorDay, value => isInteger(value, 1, 31))) delete p.recurrenceAnchorDay;
    if (!optional(p.snoozeMode, value => value === 'global' || value === 'custom')) delete p.snoozeMode;
    if (!optional(p.snoozeUnit, value => value === null || isValidChoreIntervalUnit(value))) delete p.snoozeUnit;
    const repairSnoozeMax = typeof p.snoozeUnit === 'string' && CHORE_UNIT_MAX[p.snoozeUnit] ? CHORE_UNIT_MAX[p.snoozeUnit] : 3650;
    if (!optional(p.snoozeValue, value => value === null || isInteger(value, 1, repairSnoozeMax))) delete p.snoozeValue;
    if (p.snoozeMode === 'custom' && (p.snoozeValue === undefined || p.snoozeValue === null || !isValidChoreIntervalUnit(p.snoozeUnit))) {
      p.snoozeMode = 'global';
      delete p.snoozeValue;
      delete p.snoozeUnit;
    }
    if (!optional(p.usageCount, value => typeof value === 'number' && Number.isFinite(value))) delete p.usageCount;
    if (!Array.isArray(p.checklist)) p.checklist = [];
    if (!isStringList(p.linkedSupplies)) p.linkedSupplies = Array.isArray(p.linkedSupplies) ? p.linkedSupplies.filter(item => typeof item === 'string') : [];
    if (!optional(p.rotationQueueIds, isStringList)) {
      p.rotationQueueIds = Array.isArray(p.rotationQueueIds) ? p.rotationQueueIds.filter(item => typeof item === 'string') : [];
    }
    if (!optional(p.room, value => typeof value === 'string')) delete p.room;
    dropInvalid(p, 'customReminderTime', isClockText);
  } else if (copy.type === 'event') {
    if (!isValidIsoDate(p.startDate)) p.startDate = fallbackDate;
    dropInvalid(p, 'endDate', isIsoDateValue);
    dropInvalid(p, 'startTime', isClockText);
    dropInvalid(p, 'endTime', isClockText);
  } else if (copy.type === 'alarm') {
    if (!optional(p.repeatDays, isWeekdayList)) {
      p.repeatDays = Array.isArray(p.repeatDays) ? p.repeatDays.filter(day => isInteger(day, 0, 6)) : [];
    }
    dropInvalid(p, 'scheduleDate', isIsoDateValue);
    if (p.skippedOccurrences !== undefined) {
      p.skippedOccurrences = Array.isArray(p.skippedOccurrences)
        ? p.skippedOccurrences.filter(entry => isObject(entry) && typeof entry.key === 'string' && ALARM_OCCURRENCE_KEY_RE.test(entry.key) && optional(entry.skippedAtMs, isFiniteNumber))
        : [];
    }
    if (p.unskippedOccurrences !== undefined) {
      p.unskippedOccurrences = Array.isArray(p.unskippedOccurrences)
        ? p.unskippedOccurrences.filter(entry => isObject(entry) && typeof entry.key === 'string' && ALARM_OCCURRENCE_KEY_RE.test(entry.key) && optional(entry.restoredAtMs, isFiniteNumber))
        : [];
    }
  } else if (copy.type === 'thought') {
    if (typeof p.content !== 'string') p.content = typeof p.content === 'number' ? String(p.content) : '';
  } else if (copy.type === 'recipe') {
    p.ingredients = (Array.isArray(p.ingredients) ? p.ingredients : []).filter(isObject).map(entry => {
      const kept = { ...(entry as Record<string, unknown>) };
      if (!optional(kept.quantity, isFiniteNumber)) kept.quantity = 0;
      if (typeof kept.unit !== 'string') kept.unit = '';
      if (typeof kept.name !== 'string') kept.name = typeof kept.canonicalName === 'string' ? kept.canonicalName : '';
      return kept;
    });
    p.steps = (Array.isArray(p.steps) ? p.steps : []).filter(isObject);
    for (const key of ['mealTypes', 'dietaryBadges', 'allergens', 'equipment']) {
      if (!isStringList(p[key])) p[key] = Array.isArray(p[key]) ? (p[key] as unknown[]).filter(item => typeof item === 'string') : [];
    }
  } else if (copy.type === 'meal_plan' || copy.type === 'food_log') {
    // A meal without a date is placed on the day it was recorded.
    const recorded = typeof copy.createdAt === 'string' ? copy.createdAt.slice(0, 10) : '';
    if (!isValidIsoDate(p.date)) p.date = isValidIsoDate(recorded) ? recorded : today;
    if (copy.type === 'meal_plan' && typeof p.slot !== 'string') p.slot = 'dinner';
  } else if (copy.type === 'planner_book') {
    for (const key of ['pages', 'tabs']) p[key] = (Array.isArray(p[key]) ? p[key] as unknown[] : []).filter(isObject);
  }
  return recordRenderIssue(copy) ? null : copy;
}

export type { LifeRecord };
