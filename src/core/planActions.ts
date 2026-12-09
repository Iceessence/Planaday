import { createId, db, getOrInitSettings } from './db';
import { batchApplyChanges, createRecord } from './repository';
import { evaluateAutomations } from './automations';
import { completeChore, logicalTodayFor, type ChoreActionResult } from './choreActions';
import { choreCompletionDateForView } from './choreEngine';
import { addDaysIso } from './temporal';
import { completionKindOf, completionToast, newOperationId } from './completionFeedback';
import type { ToastOptions } from './toastManager';
import type {
  CalendarEventPayload,
  ChorePayload,
  GoalPayload,
  LifeRecord,
  TaskPayload,
  UndoEntry,
} from './types';

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToTime(totalMin: number): string {
  const clamped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function calendarBlockDuration(minutes: number): number {
  return Math.max(15, Number.isFinite(minutes) ? Math.round(minutes) : 30);
}

/**
 * Drag-Anything-to-Timeline (Section 03.02):
 * Schedules any task, chore, habit, goal milestone, bill, or meal-prep step onto a calendar slot
 * creating a linked time block (preserving one authoritative source record; multiple sessions allowed).
 */
export async function scheduleActionOnCalendar(
  sourceRecordId: string,
  dateIso: string,
  startTime: string,
  durationMin?: number,
  milestoneId?: string
): Promise<LifeRecord<CalendarEventPayload> | null> {
  const source = await db.records.get(sourceRecordId);
  if (!source || source.deletedAt) return null;
  const settings = await getOrInitSettings();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) throw new Error("Invalid start time");
  const requested = durationMin ?? source.estimateMin ?? 30;
  const dur = calendarBlockDuration(requested);
  const endMinutes = timeToMinutes(startTime) + dur;
  const endTime = minutesToTime(endMinutes);

  let label = source.title;
  if (milestoneId && source.type === 'goal') {
    const ms = (source.payload as unknown as GoalPayload).milestones?.find((m) => m.id === milestoneId);
    if (ms) label = `${source.title}: ${ms.title}`;
  }

  return createRecord<CalendarEventPayload>(
    'event',
    label,
    {
      startDate: dateIso,
      endDate: addDaysIso(dateIso, Math.floor(endMinutes / 1440)),
      startTime,
      endTime,
      allDay: false,
      floating: false,
      timeZone: settings.defaultTimeZone,
      style: 'soft',
      emoji: source.type === 'chore' ? '🧹' : source.type === 'goal' ? '🎯' : '✅',
      eventStatus: 'confirmed',
      linkedActionId: source.id,
      notes: milestoneId ? `Milestone:${milestoneId}` : undefined,
    },
    {
      workspaceId: source.workspaceId,
      ownerProfileId: source.ownerProfileId ?? null,
      assigneeId: source.assigneeId,
      sharedWithAll: source.sharedWithAll,
      sharedWithProfileIds: source.sharedWithProfileIds,
      category: source.category ?? source.type,
      color: source.color ?? (source.type === 'chore' ? '#4f7a65' : '#a97434'),
      tags: [...(source.tags ?? [])],
      links: [{ targetId: source.id, targetType: source.type, relation: 'scheduled_from', label: source.title }],
    },
    { undoLabel: `Scheduled "${label}" on ${dateIso} ${startTime}` }
  );
}

/**
 * Atomically completes (or uncompletes) a Task, Chore, or Linked Calendar Block across ALL views in ONE undo step!
 * - For Chores: recalculates nextDueDate from actualCompletionDate and appends to completion ledger.
 * - For Multi-step Goals: only logs time or completes the targeted milestone—NEVER prematurely completes the parent Goal!
 * - Updates linked calendar blocks so every view reflects completion atomically.
 */
export async function completeActionAtomically(
  recordId: string,
  options: {
    completedDateIso: string;
    minutesLogged?: number;
    timeLogOnly?: boolean;
    assigneeId?: string | null;
    /** Prompt 2.4.1A1 (OWNER-FIX-03): names the action so its notification undoes exactly its writes. */
    operationId?: string;
  }
): Promise<ChoreActionResult | void> {
  // Prompt 1.3A: chores (and calendar blocks linked to a chore) use the canonical chore engine, which keeps the newest
  // completion as the schedule anchor and only runs automations for work done today. A view showing a future day
  // records the work as done today, because it cannot have happened on a date that has not arrived.
  if (!options.timeLogOnly) {
    const direct = await db.records.get(recordId);
    const linkedId = direct?.type === 'event' ? (direct.payload as unknown as CalendarEventPayload).linkedActionId : null;
    const linked = linkedId ? await db.records.get(linkedId) : null;
    if (direct?.type === 'chore' || linked?.type === 'chore') {
      const today = logicalTodayFor(await getOrInitSettings());
      return completeChore(recordId, {
        completedDate: choreCompletionDateForView(options.completedDateIso, today),
        minutesSpent: options.minutesLogged,
        assigneeId: options.assigneeId,
        operationId: options.operationId,
      });
    }
  }

  const settings = await getOrInitSettings();
  const now = new Date().toISOString();

  let completedSummary: { kind: 'task' | 'chore'; title: string; category?: string; tags?: string[]; workspaceId: string } | null = null;

  await batchApplyChanges(`Completed action`, async () => {
    const rec = await db.records.get(recordId);
    if (!rec || rec.deletedAt) return [];

    // If clicked from a linked Calendar timeblock, resolve to the authoritative ActionItem
    let target = rec;
    if (rec.type === 'event') {
      const linkedId = (rec.payload as unknown as CalendarEventPayload).linkedActionId;
      if (linkedId) {
        const linked = await db.records.get(linkedId);
        if (linked && !linked.deletedAt) target = linked;
      }
    }

    const changes: UndoEntry['changes'] = [];

    if (options.timeLogOnly) {
      if (target.type === 'task') {
        const tp = target.payload as unknown as TaskPayload;
        const updated: LifeRecord = {
          ...target,
          payload: { ...tp, actualMinutes: (tp.actualMinutes ?? 0) + (options.minutesLogged ?? 30) },
          updatedAt: now,
          rev: target.rev + 1,
          deviceId: settings.deviceId,
        };
        changes.push({ recordId: target.id, before: target, after: updated });
      }
      return changes;
    }

    if (target.type === 'goal') {
      // Partial work on a scheduled goal block NEVER prematurely completes a multi-step goal!
      return changes;
    } else {
      const nextStatus = target.status === 'done' ? 'active' : 'done';
      const tp = (target.payload ?? {}) as Record<string, unknown>;
      const updatedTarget: LifeRecord = {
        ...target,
        status: nextStatus,
        updatedAt: now,
        rev: target.rev + 1,
        deviceId: settings.deviceId,
        payload: {
          ...tp,
          completedAt: nextStatus === 'done' ? now : null,
          boardColumn: nextStatus === 'done' ? 'done' : 'next',
          actualMinutes:
            options.minutesLogged !== undefined
              ? (Number(tp.actualMinutes) || 0) + options.minutesLogged
              : tp.actualMinutes,
        },
      };
      changes.push({ recordId: target.id, before: target, after: updatedTarget });
      if (target.type === 'task' && nextStatus === 'done') {
        completedSummary = { kind: 'task', title: target.title, category: target.category, tags: target.tags, workspaceId: target.workspaceId };
      }
    }

    // Atomically update all Calendar blocks linked to this ActionItem (and cancel reminders)
    const allEvents = await db.records.where('type').equals('event').toArray();
    for (const ev of allEvents) {
      if (ev.deletedAt) continue;
      const ep = ev.payload as unknown as CalendarEventPayload;
      if (ep.linkedActionId === target.id) {
        const targetDone = target.type === 'chore' ? true : target.status !== 'done';
        const nextEv: LifeRecord = {
          ...ev,
          status: targetDone ? 'done' : 'active',
          updatedAt: now,
          rev: ev.rev + 1,
          deviceId: settings.deviceId,
          payload: {
            ...ep,
            remindersMin: targetDone ? [] : ep.remindersMin,
          },
        };
        changes.push({ recordId: ev.id, before: ev, after: nextEv });
      }
    }

    return changes;
  }, { operationId: options.operationId });

  if (completedSummary) {
    const info = completedSummary as { kind: 'task' | 'chore'; title: string; category?: string; tags?: string[]; workspaceId: string };
    void evaluateAutomations(info.kind === 'chore' ? 'chore_completed' : 'task_completed', {
      subjectName: info.title,
      category: info.category,
      tags: info.tags,
      workspaceId: info.workspaceId,
      todayIso: options.completedDateIso,
      operationId: options.operationId,
    }).catch(() => undefined);
  }
}

/**
 * Prompt 2.4.1A4 (D-A4-005): completes (or reopens) a task, chore or linked calendar block and reports it the way every
 * completion does: "Task completed" with an Undo bound to exactly this action, merged with completions in quick
 * succession ("3 tasks completed"). A control that only called completeActionAtomically said nothing, and its undo
 * entry, which no notification claimed, broke the merged Undo of the completions around it.
 */
export async function completeWithFeedback(
  record: { id: string; type?: string; status?: string },
  completedDateIso: string,
  pushToast: (message: string, options?: ToastOptions) => unknown,
  describeFailure: (result: ChoreActionResult) => string = () => 'Could not complete this item. Try again.',
): Promise<void> {
  const operationId = newOperationId();
  const completing = record.type === 'chore' || record.status !== 'done';
  const result = await completeActionAtomically(record.id, { completedDateIso, operationId });
  if (result && !result.ok) { pushToast(describeFailure(result), { tone: 'warn' }); return; }
  const feedback = completionToast(completionKindOf(record.type), completing, operationId);
  pushToast(feedback.message, feedback.options);
}

export type RecurringEditScope = 'this' | 'following' | 'series';

/**
 * Edits a recurring event according to explicit user-selected scope (Section 08.03):
 * - 'this': adds occurrenceDate to master's EXDATE exceptions and spawns a detached single override
 * - 'following': sets master UNTIL = occurrenceDate - 1 day and spawns a new recurring series from occurrenceDate
 * - 'series': updates the master series directly
 */
export type RecurringEventPatch = Partial<CalendarEventPayload> & {
  title?: string;
  color?: string;
  category?: string;
  recurrence?: LifeRecord['recurrence'];
  sharedWithAll?: boolean;
  sharedWithProfileIds?: string[];
  isImportant?: boolean;
};

export async function applyRecurringEventEdit(
  masterEventId: string,
  occurrenceDate: string,
  scope: RecurringEditScope,
  patch: RecurringEventPatch
): Promise<void> {
  const settings = await getOrInitSettings();
  const now = new Date().toISOString();
  const {
    title: patchTitle,
    color: patchColor,
    category: patchCategory,
    recurrence: patchRecurrence,
    sharedWithAll: patchSharedWithAll,
    sharedWithProfileIds: patchSharedWithProfileIds,
    isImportant: patchIsImportant,
    ...payloadPatch
  } = patch;
  const hasRecurrencePatch = Object.prototype.hasOwnProperty.call(patch, 'recurrence');

  await batchApplyChanges(`Updated recurring event (${scope})`, async () => {
    const master = (await db.records.get(masterEventId)) as LifeRecord<CalendarEventPayload> | undefined;
    if (!master || master.deletedAt || master.type !== 'event') return [];
    const changes: UndoEntry['changes'] = [];

    if (scope === 'series' || !master.recurrence) {
      const updated: LifeRecord<CalendarEventPayload> = {
        ...master,
        title: patchTitle ?? master.title,
        color: patchColor !== undefined ? patchColor : master.color,
        category: patchCategory !== undefined ? patchCategory : master.category,
        recurrence: hasRecurrencePatch ? patchRecurrence : master.recurrence,
        sharedWithAll: patchSharedWithAll !== undefined ? patchSharedWithAll : master.sharedWithAll,
        sharedWithProfileIds: patchSharedWithProfileIds !== undefined ? patchSharedWithProfileIds : master.sharedWithProfileIds,
        isImportant: patchIsImportant !== undefined ? patchIsImportant : master.isImportant,
        payload: { ...master.payload, ...payloadPatch },
        updatedAt: now,
        rev: master.rev + 1,
        deviceId: settings.deviceId,
      };
      changes.push({ recordId: master.id, before: master as LifeRecord, after: updated as LifeRecord });
      return changes;
    }

    if (scope === 'this') {
      const existingExceptions = new Set(master.recurrence.exceptions ?? []);
      existingExceptions.add(occurrenceDate);
      const updatedMaster: LifeRecord<CalendarEventPayload> = {
        ...master,
        recurrence: { ...master.recurrence, exceptions: Array.from(existingExceptions) },
        updatedAt: now,
        rev: master.rev + 1,
        deviceId: settings.deviceId,
      };
      changes.push({ recordId: master.id, before: master as LifeRecord, after: updatedMaster as LifeRecord });

      const detached: LifeRecord<CalendarEventPayload> = {
        ...master,
        id: createId('ev'),
        title: patchTitle ?? master.title,
        color: patchColor !== undefined ? patchColor : master.color,
        category: patchCategory !== undefined ? patchCategory : master.category,
        sharedWithAll: patchSharedWithAll !== undefined ? patchSharedWithAll : master.sharedWithAll,
        sharedWithProfileIds: patchSharedWithProfileIds !== undefined ? patchSharedWithProfileIds : master.sharedWithProfileIds,
        isImportant: patchIsImportant !== undefined ? patchIsImportant : master.isImportant,
        recurrence: null,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        deviceId: settings.deviceId,
        payload: {
          ...master.payload,
          ...payloadPatch,
          startDate: payloadPatch.startDate ?? occurrenceDate,
          endDate: payloadPatch.endDate ?? payloadPatch.startDate ?? occurrenceDate,
          seriesMasterId: master.id,
          recurrenceExceptionDate: occurrenceDate,
        },
      };
      changes.push({ recordId: detached.id, before: null, after: detached as LifeRecord });
      return changes;
    }

    // scope === 'following'
    const dayBefore = addDaysIso(occurrenceDate, -1);
    const truncatedMaster: LifeRecord<CalendarEventPayload> = {
      ...master,
      recurrence: { ...master.recurrence, until: dayBefore, count: null },
      updatedAt: now,
      rev: master.rev + 1,
      deviceId: settings.deviceId,
    };
    changes.push({ recordId: master.id, before: master as LifeRecord, after: truncatedMaster as LifeRecord });

    const nextRecurrence = hasRecurrencePatch
      ? patchRecurrence
      : { ...master.recurrence, exceptions: [] };
    const newSeries: LifeRecord<CalendarEventPayload> = {
      ...master,
      id: createId('ev'),
      title: patchTitle ?? master.title,
      color: patchColor !== undefined ? patchColor : master.color,
      category: patchCategory !== undefined ? patchCategory : master.category,
      sharedWithAll: patchSharedWithAll !== undefined ? patchSharedWithAll : master.sharedWithAll,
      sharedWithProfileIds: patchSharedWithProfileIds !== undefined ? patchSharedWithProfileIds : master.sharedWithProfileIds,
      isImportant: patchIsImportant !== undefined ? patchIsImportant : master.isImportant,
      recurrence: nextRecurrence,
      createdAt: now,
      updatedAt: now,
      rev: 1,
      deviceId: settings.deviceId,
      payload: {
        ...master.payload,
        ...payloadPatch,
        startDate: payloadPatch.startDate ?? occurrenceDate,
        endDate: payloadPatch.endDate ?? payloadPatch.startDate ?? occurrenceDate,
      },
    };
    changes.push({ recordId: newSeries.id, before: null, after: newSeries as LifeRecord });
    return changes;
  });
}

export async function applyRecurringEventDelete(
  masterEventId: string,
  occurrenceDate: string,
  scope: RecurringEditScope
): Promise<void> {
  const settings = await getOrInitSettings();
  const now = new Date().toISOString();

  await batchApplyChanges(`Removed recurring event (${scope})`, async () => {
    const master = (await db.records.get(masterEventId)) as LifeRecord<CalendarEventPayload> | undefined;
    if (!master || master.deletedAt || master.type !== 'event') return [];
    if (scope === 'series' || !master.recurrence) {
      const deleted: LifeRecord<CalendarEventPayload> = {
        ...master,
        deletedAt: now,
        updatedAt: now,
        rev: master.rev + 1,
        deviceId: settings.deviceId,
      };
      return [{ recordId: master.id, before: master as LifeRecord, after: deleted as LifeRecord }];
    }
    if (scope === 'this') {
      const existingExceptions = new Set(master.recurrence.exceptions ?? []);
      existingExceptions.add(occurrenceDate);
      const updated: LifeRecord<CalendarEventPayload> = {
        ...master,
        recurrence: { ...master.recurrence, exceptions: Array.from(existingExceptions) },
        updatedAt: now,
        rev: master.rev + 1,
        deviceId: settings.deviceId,
      };
      return [{ recordId: master.id, before: master as LifeRecord, after: updated as LifeRecord }];
    }
    // scope === 'following'
    if (occurrenceDate <= master.payload.startDate) {
      const deleted: LifeRecord<CalendarEventPayload> = {
        ...master,
        deletedAt: now,
        updatedAt: now,
        rev: master.rev + 1,
        deviceId: settings.deviceId,
      };
      return [{ recordId: master.id, before: master as LifeRecord, after: deleted as LifeRecord }];
    }
    const dayBefore = addDaysIso(occurrenceDate, -1);
    const truncated: LifeRecord<CalendarEventPayload> = {
      ...master,
      recurrence: { ...master.recurrence, until: dayBefore, count: null },
      updatedAt: now,
      rev: master.rev + 1,
      deviceId: settings.deviceId,
    };
    return [{ recordId: master.id, before: master as LifeRecord, after: truncated as LifeRecord }];
  });
}

// --- Flow Calendar 4-Mode Overlap Engine & Conflict Inspector (Section 07.02) ---

export type OverlapMode = 'equal_split' | 'layered_stagger' | 'expand_columns' | 'offset_columns';

export interface PositionedEvent {
  id: string;
  event: LifeRecord<CalendarEventPayload>;
  occurrenceDate: string;
  startMin: number;
  endMin: number;
  leftPct: number;
  widthPct: number;
  zIndex: number;
  topOffsetPx: number;
  labelShifted: boolean;
  columnIndex: number;
  totalColumns: number;
}

export interface ConflictWindow {
  dateIso: string;
  startMin: number;
  endMin: number;
  eventIds: string[];
  titles: string[];
}

export function layoutDayEvents(
  items: Array<{ event: LifeRecord<CalendarEventPayload>; occurrenceDate: string; startMin?: number; endMin?: number }>,
  mode: OverlapMode,
  calendarDate?: string,
): { positioned: PositionedEvent[]; conflicts: ConflictWindow[] } {
  const timed = items
    .filter((i) => !i.event.payload.allDay)
    .map((i) => {
      const startMin = i.startMin ?? timeToMinutes(i.event.payload.startTime || '09:00');
      const rawEnd = i.endMin ?? timeToMinutes(i.event.payload.endTime || '10:00');
      const endMin = rawEnd > startMin ? rawEnd : startMin + 30;
      return { ...i, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  // Compute strict real conflicts from true time intervals (never distorted by visual min-height)
  const conflicts: ConflictWindow[] = [];
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length; j++) {
      const a = timed[i];
      const b = timed[j];
      if (b.startMin < a.endMin) {
        const overlapStart = Math.max(a.startMin, b.startMin);
        const overlapEnd = Math.min(a.endMin, b.endMin);
        if (overlapEnd > overlapStart) {
          conflicts.push({
            dateIso: calendarDate ?? a.occurrenceDate,
            startMin: overlapStart,
            endMin: overlapEnd,
            eventIds: [a.event.id, b.event.id],
            titles: [a.event.title, b.event.title],
          });
        }
      }
    }
  }

  // Group overlapping clusters
  const clusters: Array<typeof timed> = [];
  for (const item of timed) {
    const lastCluster = clusters[clusters.length - 1];
    if (!lastCluster) {
      clusters.push([item]);
    } else {
      const clusterMaxEnd = Math.max(...lastCluster.map((x) => x.endMin));
      if (item.startMin < clusterMaxEnd) {
        lastCluster.push(item);
      } else {
        clusters.push([item]);
      }
    }
  }

  const positioned: PositionedEvent[] = [];

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assignments = cluster.map((item) => {
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[col] = item.endMin;
      }
      return { item, col };
    });

    const totalCols = Math.max(1, colEnds.length);

    for (const { item, col } of assignments) {
      let leftPct = 0;
      let widthPct = 100;
      let topOffsetPx = 0;
      let labelShifted = false;

      if (mode === 'equal_split') {
        widthPct = 100 / totalCols;
        leftPct = col * widthPct;
      } else if (mode === 'layered_stagger') {
        leftPct = Math.min(col * 12, 48);
        widthPct = Math.max(52, 100 - leftPct);
        topOffsetPx = col > 0 ? col * 14 : 0;
        labelShifted = col > 0;
      } else if (mode === 'expand_columns') {
        widthPct = 100 / totalCols;
        leftPct = col * widthPct;
      } else if (mode === 'offset_columns') {
        const step = totalCols > 1 ? 68 / totalCols : 0;
        leftPct = col * step;
        widthPct = Math.max(42, 100 - step * (totalCols - 1));
      }

      positioned.push({
        id: `${item.event.id}::${item.occurrenceDate}`,
        event: item.event,
        occurrenceDate: item.occurrenceDate,
        startMin: item.startMin,
        endMin: item.endMin,
        leftPct,
        widthPct,
        zIndex: 2 + col,
        topOffsetPx,
        labelShifted,
        columnIndex: col,
        totalColumns: totalCols,
      });
    }
  }

  return { positioned, conflicts };
}

/**
 * Finds 30+ minute free gaps between workWindowStart and workWindowEnd.
 * When `minStartMin` is supplied (e.g., current time on Today), ONLY shows gaps AFTER `minStartMin`!
 */
export function findFreeTimeGaps(
  dayEvents: Array<{ startMin: number; endMin: number }>,
  workStartMin = 8 * 60,
  workEndMin = 21 * 60,
  minGapMin = 30,
  minStartMin?: number
): Array<{ startMin: number; endMin: number; durationMin: number }> {
  const effectiveStart =
    minStartMin !== undefined ? Math.max(workStartMin, Math.ceil(minStartMin / 5) * 5) : workStartMin;
  if (effectiveStart >= workEndMin) return [];

  const sorted = [...dayEvents]
    .filter((e) => Number.isFinite(e.startMin) && Number.isFinite(e.endMin) &&
      e.endMin > e.startMin && e.endMin > effectiveStart && e.startMin < workEndMin)
    .sort((a, b) => a.startMin - b.startMin);

  const gaps: Array<{ startMin: number; endMin: number; durationMin: number }> = [];
  let cursor = effectiveStart;

  for (const ev of sorted) {
    if (ev.startMin > cursor) {
      const dur = ev.startMin - cursor;
      if (dur >= minGapMin) gaps.push({ startMin: cursor, endMin: ev.startMin, durationMin: dur });
    }
    cursor = Math.max(cursor, ev.endMin);
  }
  if (workEndMin > cursor && workEndMin - cursor >= minGapMin) {
    gaps.push({ startMin: cursor, endMin: workEndMin, durationMin: workEndMin - cursor });
  }
  return gaps;
}

export interface ChorePunctualityStats {
  totalTracked: number;
  onTimeCount: number;
  lateCount: number;
  onTimePct: number | null;
  perChore: Array<{
    choreId: string;
    title: string;
    room: string;
    total: number;
    onTime: number;
    onTimePct: number | null;
  }>;
}

export function computeChorePunctualityStats(
  chores: Array<LifeRecord<ChorePayload>>
): ChorePunctualityStats {
  let totalTracked = 0;
  let onTimeCount = 0;
  let lateCount = 0;

  const perChore = chores.map((c) => {
    const completions = c.payload.completions ?? [];
    let cTotal = 0;
    let cOnTime = 0;
    for (const entry of completions) {
      // Prompt 1.3A: history-only entries satisfied no scheduled occurrence, so they say nothing about adherence.
      if (entry.historical && !entry.scheduledDueDate) continue;
      cTotal++;
      // Explicit wasOnTime or infer from scheduledDueDate if present; legacy entries without scheduledDueDate default to on-time
      const onTime =
        entry.wasOnTime !== undefined
          ? entry.wasOnTime
          : entry.scheduledDueDate
            ? entry.completedDate <= entry.scheduledDueDate
            : true;
      if (onTime) cOnTime++;
    }
    totalTracked += cTotal;
    onTimeCount += cOnTime;
    lateCount += cTotal - cOnTime;
    return {
      choreId: c.id,
      title: c.title,
      room: c.payload.room || 'General',
      total: cTotal,
      onTime: cOnTime,
      onTimePct: cTotal > 0 ? Math.round((cOnTime / cTotal) * 100) : null,
    };
  });

  return {
    totalTracked,
    onTimeCount,
    lateCount,
    onTimePct: totalTracked > 0 ? Math.round((onTimeCount / totalTracked) * 100) : null,
    perChore,
  };
}
