// Prompt 1.3A: persisted chore actions. Each one is a single atomic batch (one undo step, one outbox entry per
// record) built from the pure plans in choreEngine.ts.
import { evaluateAutomations } from './automations';
import {
  planChoreCompletion,
  planChoreReschedule,
  planChoreSkip,
  planChoreSnooze,
  planCompletionCorrection,
  planCompletionRemoval,
  type ChoreChangeRefusal,
  type ChoreRescheduleScope,
} from './choreEngine';
import { createId, db, getOrInitSettings } from './db';
import { batchApplyChanges } from './repository';
import { computeLogicalDateIso } from './temporal';
import type { AppSettings, CalendarEventPayload, ChoreCompletionEntry, ChoreIntervalUnit, ChorePayload, LifeRecord, UndoEntry } from './types';

export type ChoreActionResult =
  | { ok: true; nextDueDate: string; snoozedUntil?: string | null; deduplicated?: boolean; label?: string; entryId?: string; movedSchedule?: boolean; suppliesDeducted?: number; suppliesRestored?: number }
  | { ok: false; reason: ChoreChangeRefusal | 'unavailable' };

type Change = UndoEntry['changes'][number];

export function logicalTodayFor(settings: Pick<AppSettings, 'dayBoundaryHour' | 'defaultTimeZone'>, nowMs = Date.now()): string {
  return computeLogicalDateIso(nowMs, settings.dayBoundaryHour, settings.defaultTimeZone);
}

function bump(record: LifeRecord, payload: unknown, deviceId: string, nowIso: string, extra: Partial<LifeRecord> = {}): LifeRecord {
  return { ...record, ...extra, payload: payload as LifeRecord['payload'], updatedAt: nowIso, rev: record.rev + 1, deviceId };
}

async function resolveChore(recordId: string): Promise<LifeRecord | null> {
  const rec = await db.records.get(recordId);
  if (!rec || rec.deletedAt) return null;
  if (rec.type === 'chore') return rec;
  if (rec.type === 'event') {
    const linkedId = (rec.payload as unknown as CalendarEventPayload).linkedActionId;
    if (linkedId) {
      const linked = await db.records.get(linkedId);
      if (linked && !linked.deletedAt && linked.type === 'chore') return linked;
    }
  }
  return null;
}

/** Deducts one unit of each linked supply from the first matching pantry lot that has stock. */
async function planSupplyDeduction(chore: ChorePayload, deviceId: string, nowIso: string): Promise<{ changes: Change[]; usage: NonNullable<ChoreCompletionEntry['supplyUsage']> }> {
  const names = (chore.linkedSupplies ?? []).map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!names.length) return { changes: [], usage: [] };
  const lots = (await db.records.where('type').equals('pantry_lot').toArray()).filter(l => !l.deletedAt);
  const changes: Change[] = [];
  const usage: NonNullable<ChoreCompletionEntry['supplyUsage']> = [];
  const touched = new Map<string, LifeRecord>();
  for (const name of names) {
    const lot = lots.find(l => l.title.toLowerCase().includes(name) && Number((touched.get(l.id) ?? l).payload?.quantity ?? 0) > 0);
    if (!lot) continue;
    const before = touched.get(lot.id) ?? lot;
    const quantity = Number((before.payload as { quantity?: number }).quantity ?? 0);
    const after = bump(lot, { ...(before.payload as object), quantity: Math.max(0, quantity - 1) }, deviceId, nowIso);
    touched.set(lot.id, after);
    usage.push({ lotId: lot.id, title: lot.title, quantity: 1 });
  }
  for (const [id, after] of touched) changes.push({ recordId: id, before: lots.find(l => l.id === id)!, after });
  return { changes, usage };
}

/** Returns exactly the pantry units a completion deducted, to lots that still exist. */
async function planSupplyRestore(usage: ChoreCompletionEntry['supplyUsage'], deviceId: string, nowIso: string): Promise<{ changes: Change[]; restored: number }> {
  const totals = new Map<string, number>();
  for (const u of usage ?? []) totals.set(u.lotId, (totals.get(u.lotId) ?? 0) + Math.max(0, Number(u.quantity) || 0));
  const changes: Change[] = [];
  let restored = 0;
  for (const [lotId, qty] of totals) {
    const lot = await db.records.get(lotId);
    if (!lot || lot.deletedAt || qty <= 0) continue;
    const quantity = Number((lot.payload as { quantity?: number }).quantity ?? 0);
    changes.push({ recordId: lot.id, before: lot, after: bump(lot, { ...(lot.payload as object), quantity: quantity + qty }, deviceId, nowIso) });
    restored += qty;
  }
  return { changes, restored };
}

export interface CompleteChoreOptions {
  completedDate: string;
  completedTime?: string | null;
  minutesSpent?: number;
  distracted?: boolean;
  notes?: string;
  assigneeId?: string | null;
  /** Deduct linked supplies. Defaults to false; callers pass the person's choice. */
  deductSupplies?: boolean;
  /** Prompt 2.4.1A1 (OWNER-FIX-03): names the action so its notification undoes exactly its writes. */
  operationId?: string;
}

/**
 * Records that a chore was done on `completedDate`. Future dates and a second completion on the same date are
 * refused. Automations run only for work recorded as done today, so entering history never replays them.
 */
export async function completeChore(recordId: string, options: CompleteChoreOptions): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const today = logicalTodayFor(settings);
  const nowIso = new Date().toISOString();
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  let summary: { title: string; category?: string; tags?: string[]; workspaceId: string } | null = null;

  await batchApplyChanges('Completed chore', async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const cp = target.payload as unknown as ChorePayload;
    const plan = planChoreCompletion(cp, {
      choreId: target.id,
      entryId: createId('cmp'),
      completedDate: options.completedDate,
      completedTime: options.completedTime ?? null,
      today,
      nowIso,
      minutesSpent: options.minutesSpent ?? target.estimateMin ?? 15,
      distracted: options.distracted,
      notes: options.notes,
      assigneeId: options.assigneeId ?? target.assigneeId ?? null,
    });
    if (!plan.ok) {
      result = plan;
      return [];
    }
    const changes: Change[] = [];
    let payload = plan.payload;
    let suppliesDeducted = 0;
    if (options.deductSupplies) {
      const supply = await planSupplyDeduction(cp, settings.deviceId, nowIso);
      if (supply.usage.length) {
        payload = { ...payload, completions: payload.completions.map(c => (c.id === plan.entry.id ? { ...c, supplyUsage: supply.usage } : c)) };
        suppliesDeducted = supply.usage.length;
        changes.push(...supply.changes);
      }
    }
    changes.unshift({ recordId: target.id, before: target, after: bump(target, payload, settings.deviceId, nowIso, { status: 'active' }) });

    if (plan.movedSchedule) {
      // Calendar blocks scheduled for this chore are done once the current occurrence is.
      for (const ev of await db.records.where('type').equals('event').toArray()) {
        if (ev.deletedAt) continue;
        const ep = ev.payload as unknown as CalendarEventPayload;
        if (ep.linkedActionId !== target.id || ev.status === 'done') continue;
        changes.push({ recordId: ev.id, before: ev, after: bump(ev, { ...ep, remindersMin: [] }, settings.deviceId, nowIso, { status: 'done' }) });
      }
    }
    result = { ok: true, nextDueDate: payload.nextDueDate, entryId: plan.entry.id, movedSchedule: plan.movedSchedule, suppliesDeducted };
    if (options.completedDate === today) {
      summary = { title: target.title, category: target.category || cp.room, tags: target.tags, workspaceId: target.workspaceId };
    }
    return changes;
  }, { operationId: options.operationId });

  if (summary) {
    const info = summary as { title: string; category?: string; tags?: string[]; workspaceId: string };
    void evaluateAutomations('chore_completed', {
      subjectName: info.title,
      category: info.category,
      tags: info.tags,
      workspaceId: info.workspaceId,
      todayIso: today,
      operationId: options.operationId,
    }).catch(() => undefined);
  }
  return result;
}

/** Undoes or deletes one completion and returns any pantry units it deducted. */
export async function removeChoreCompletion(recordId: string, entryId: string): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const nowIso = new Date().toISOString();
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  await batchApplyChanges('Removed chore completion', async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const plan = planCompletionRemoval(target.payload as unknown as ChorePayload, entryId, nowIso);
    if (!plan.ok) {
      result = plan;
      return [];
    }
    const supply = await planSupplyRestore(plan.removed.supplyUsage, settings.deviceId, nowIso);
    result = { ok: true, nextDueDate: plan.payload.nextDueDate, suppliesRestored: supply.restored };
    return [{ recordId: target.id, before: target, after: bump(target, plan.payload, settings.deviceId, nowIso) }, ...supply.changes];
  });
  return result;
}

/** Corrects when a completion actually happened. Supplies are never deducted again. */
export async function correctChoreCompletion(recordId: string, entryId: string, completedDate: string, completedTime?: string | null): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const today = logicalTodayFor(settings);
  const nowIso = new Date().toISOString();
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  await batchApplyChanges('Corrected chore completion', async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const plan = planCompletionCorrection(target.payload as unknown as ChorePayload, entryId, { completedDate, completedTime, today, nowIso });
    if (!plan.ok) {
      result = plan;
      return [];
    }
    result = { ok: true, nextDueDate: plan.payload.nextDueDate, entryId };
    return [{ recordId: target.id, before: target, after: bump(target, plan.payload, settings.deviceId, nowIso) }];
  });
  return result;
}

export async function rescheduleChore(recordId: string, newDueDate: string, scope: ChoreRescheduleScope): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const nowIso = new Date().toISOString();
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  await batchApplyChanges('Rescheduled chore', async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const plan = planChoreReschedule(target.payload as unknown as ChorePayload, { newDueDate, scope, nowIso, entryId: createId('rsc') });
    if (!plan.ok) {
      result = plan;
      return [];
    }
    result = { ok: true, nextDueDate: plan.payload.nextDueDate };
    if (!plan.entry) return [];
    return [{ recordId: target.id, before: target, after: bump(target, plan.payload, settings.deviceId, nowIso) }];
  });
  return result;
}

export async function skipChoreOccurrence(recordId: string): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const today = logicalTodayFor(settings);
  const nowIso = new Date().toISOString();
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  await batchApplyChanges('Skipped chore occurrence', async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const plan = planChoreSkip(target.payload as unknown as ChorePayload, { today, nowIso, entryId: createId('skp') });
    if (!plan.ok) {
      result = plan;
      return [];
    }
    result = { ok: true, nextDueDate: plan.payload.nextDueDate };
    return [{ recordId: target.id, before: target, after: bump(target, plan.payload, settings.deviceId, nowIso) }];
  });
  return result;
}

export type SnoozeChoreOptions =
  | { mode: 'default'; requestId?: string }
  | { mode: 'custom'; value: number; unit: ChoreIntervalUnit; saveAsDefault?: boolean; requestId?: string }
  | { mode: 'until'; untilDate: string; requestId?: string }
  | { mode: 'clear'; requestId?: string };

/**
 * Atomic, undoable, offline-safe snooze action (Prompt 2.4-F1).
 * Never mutates permanent recurrence (`nextDueDate`, `intervalValue`, `intervalUnit`, `intervalDays`).
 * Repeated delivery with the same `requestId` is a deduplicated no-op.
 */
export async function snoozeChore(recordId: string, options: SnoozeChoreOptions): Promise<ChoreActionResult> {
  const settings = await getOrInitSettings();
  const today = logicalTodayFor(settings);
  const nowIso = new Date().toISOString();
  const reqId = options.requestId ?? createId('snz');
  let result: ChoreActionResult = { ok: false, reason: 'unavailable' };
  const label = options.mode === 'clear' ? 'Cleared chore snooze' : 'Snoozed chore';

  await batchApplyChanges(label, async () => {
    const target = await resolveChore(recordId);
    if (!target) return [];
    const cp = target.payload as unknown as ChorePayload;
    const plan = options.mode === 'default'
      ? planChoreSnooze(cp, { mode: 'default', today, globalPrefs: settings.modulePrefs, requestId: reqId })
      : options.mode === 'custom'
        ? planChoreSnooze(cp, { mode: 'custom', today, value: options.value, unit: options.unit, saveAsDefault: options.saveAsDefault, requestId: reqId })
        : options.mode === 'until'
          ? planChoreSnooze(cp, { mode: 'until', today, untilDate: options.untilDate, requestId: reqId })
          : planChoreSnooze(cp, { mode: 'clear', today, requestId: reqId });
    if (!plan.ok) {
      result = plan;
      return [];
    }
    result = {
      ok: true,
      nextDueDate: plan.payload.nextDueDate,
      snoozedUntil: plan.snoozedUntil,
      deduplicated: plan.deduplicated,
      label: plan.label,
    };
    if (plan.deduplicated) return [];
    return [{ recordId: target.id, before: target, after: bump(target, plan.payload, settings.deviceId, nowIso) }];
  });
  return result;
}
