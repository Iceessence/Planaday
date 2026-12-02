// Prompt 1.3A: persisted chore actions against the real repository (IndexedDB via fake-indexeddb): what is stored,
// what survives a reload, pantry supplies used exactly once, one undo step, and automations only for live work.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const automationCalls: Array<{ trigger: string; todayIso?: string }> = [];
vi.mock('../src/core/automations', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/core/automations')>()),
  evaluateAutomations: vi.fn(async (trigger: string, ctx: { todayIso?: string }) => {
    automationCalls.push({ trigger, todayIso: ctx.todayIso });
    return [];
  }),
}));

import {
  completeChore,
  correctChoreCompletion,
  logicalTodayFor,
  removeChoreCompletion,
  rescheduleChore,
  skipChoreOccurrence,
} from '../src/core/choreActions';
import { db, getOrInitSettings } from '../src/core/db';
import { completeActionAtomically, scheduleActionOnCalendar } from '../src/core/planActions';
import { createRecord, performUndo, softDeleteRecord, restoreFromTrash } from '../src/core/repository';
import { addDaysIso } from '../src/core/temporal';
import type { ChorePayload, LifeRecord } from '../src/core/types';

let today = '';
const ago = (days: number) => addDaysIso(today, -days);

async function load(id: string): Promise<LifeRecord<ChorePayload>> {
  return (await db.records.get(id)) as unknown as LifeRecord<ChorePayload>;
}
async function lotQty(id: string): Promise<number> {
  return Number(((await db.records.get(id))!.payload as { quantity: number }).quantity);
}
function choreData(extra: Partial<ChorePayload> = {}): ChorePayload {
  return { room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [],
    nextDueDate: ago(5), completions: [], ...extra };
}

beforeEach(async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  automationCalls.length = 0;
  today = logicalTodayFor(await getOrInitSettings());
});

describe('Prompt 1.3A: persisted chore completion', () => {
  it('stores a completion three days ago with its real date and the right next due date', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Clean kitchen', choreData());
    const r = await completeChore(rec.id, { completedDate: ago(3) });
    expect(r).toMatchObject({ ok: true, nextDueDate: addDaysIso(ago(3), 7), movedSchedule: true });
    const stored = await load(rec.id);
    expect(stored.payload.lastCompletedDate).toBe(ago(3));
    expect(stored.payload.completions).toHaveLength(1);
    expect(stored.payload.completions[0]).toMatchObject({ completedDate: ago(3), scheduledDueDate: ago(5), daysDelta: 2, wasOnTime: false });
    expect(Date.parse(stored.payload.completions[0].recordedAt!)).toBeGreaterThan(Date.parse(stored.payload.completions[0].completedAt));
    // A pending outbox operation carries it to the server.
    expect((await db.outbox.toArray()).some(op => op.recordId === rec.id)).toBe(true);
  });

  it('refuses a future completion and a second completion on the same date without changing anything', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Laundry', choreData());
    expect(await completeChore(rec.id, { completedDate: addDaysIso(today, 1) })).toEqual({ ok: false, reason: 'future_date' });
    expect((await load(rec.id)).payload.completions).toHaveLength(0);
    await completeChore(rec.id, { completedDate: today });
    const rev = (await load(rec.id)).rev;
    expect(await completeChore(rec.id, { completedDate: today })).toEqual({ ok: false, reason: 'duplicate_date' });
    expect((await load(rec.id)).rev).toBe(rev);
  });

  it('views that complete on the viewed date never record a future date', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Dust', choreData());
    // Ticking a chore while looking at a future day records it as done today.
    expect(await completeActionAtomically(rec.id, { completedDateIso: addDaysIso(today, 2) })).toMatchObject({ ok: true });
    expect((await load(rec.id)).payload.completions.map(c => c.completedDate)).toEqual([today]);
    // A past viewed day records that day, and as older history it does not move the schedule.
    expect(await completeActionAtomically(rec.id, { completedDateIso: ago(1) })).toMatchObject({ ok: true, movedSchedule: false });
    const p = (await load(rec.id)).payload;
    expect(p.completions.map(c => c.completedDate)).toEqual([ago(1), today]);
    expect(p.lastCompletedDate).toBe(today);
    expect(p.nextDueDate).toBe(addDaysIso(today, 7));
  });

  it('runs chore automations for work done today only, never for entered history', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Water plants', choreData());
    await completeChore(rec.id, { completedDate: ago(2) });
    await new Promise(r => setTimeout(r, 0));
    expect(automationCalls).toEqual([]);
    await completeChore(rec.id, { completedDate: today });
    await new Promise(r => setTimeout(r, 0));
    expect(automationCalls).toEqual([{ trigger: 'chore_completed', todayIso: today }]);
  });

  it('marks a linked calendar block done when the current occurrence is completed', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Mop', choreData());
    await scheduleActionOnCalendar(rec.id, today, '16:00', 30);
    const block = (await db.records.where('type').equals('event').toArray())[0];
    await completeActionAtomically(block.id, { completedDateIso: today });
    expect((await db.records.get(block.id))!.status).toBe('done');
    expect((await load(rec.id)).payload.lastCompletedDate).toBe(today);
  });
});

describe('Prompt 1.3A: linked supplies are used exactly once', () => {
  it('deducts on completion, not again on retry or correction, and returns them on undo', async () => {
    const lot = await createRecord('pantry_lot', 'Dish soap', { ingredientName: 'Dish soap', canonicalName: 'dish soap', quantity: 3, unit: 'bottle', zone: 'Household Storage' });
    const rec = await createRecord<ChorePayload>('chore', 'Dishes', choreData({ linkedSupplies: ['dish soap'] }));
    const done = await completeChore(rec.id, { completedDate: today, deductSupplies: true });
    expect(done).toMatchObject({ ok: true, suppliesDeducted: 1 });
    expect(await lotQty(lot.id)).toBe(2);
    expect((await load(rec.id)).payload.completions[0].supplyUsage).toEqual([{ lotId: lot.id, title: 'Dish soap', quantity: 1 }]);

    await completeChore(rec.id, { completedDate: today, deductSupplies: true }); // repeated tap
    expect(await lotQty(lot.id)).toBe(2);

    const entryId = (await load(rec.id)).payload.completions[0].id;
    expect(await correctChoreCompletion(rec.id, entryId, ago(1))).toMatchObject({ ok: true });
    expect(await lotQty(lot.id)).toBe(2);

    expect(await removeChoreCompletion(rec.id, entryId)).toMatchObject({ ok: true, suppliesRestored: 1 });
    expect(await lotQty(lot.id)).toBe(3);
    expect((await load(rec.id)).payload.nextDueDate).toBe(ago(5));
  });

  it('leaves stock alone for history unless asked, and skips empty or missing supplies', async () => {
    const empty = await createRecord('pantry_lot', 'Bleach', { ingredientName: 'Bleach', canonicalName: 'bleach', quantity: 0, unit: 'bottle', zone: 'Garage' });
    const rec = await createRecord<ChorePayload>('chore', 'Bathroom', choreData({ linkedSupplies: ['bleach', 'sponge'] }));
    expect(await completeChore(rec.id, { completedDate: ago(2) })).toMatchObject({ ok: true, suppliesDeducted: 0 });
    expect(await completeChore(rec.id, { completedDate: ago(1), deductSupplies: true })).toMatchObject({ ok: true, suppliesDeducted: 0 });
    expect(await lotQty(empty.id)).toBe(0);
  });

  it('undo of the whole completion is one step that also returns the supply', async () => {
    const lot = await createRecord('pantry_lot', 'Trash bags', { ingredientName: 'Trash bags', canonicalName: 'trash bags', quantity: 5, unit: 'bag', zone: 'Garage' });
    const rec = await createRecord<ChorePayload>('chore', 'Take out trash', choreData({ linkedSupplies: ['trash bags'] }));
    await completeChore(rec.id, { completedDate: today, deductSupplies: true });
    expect(await lotQty(lot.id)).toBe(4);
    expect((await performUndo()).ok).toBe(true);
    expect(await lotQty(lot.id)).toBe(5);
    expect((await load(rec.id)).payload.completions).toHaveLength(0);
    expect((await load(rec.id)).payload.nextDueDate).toBe(ago(5));
  });
});

describe('Prompt 1.3A: due-date changes persist', () => {
  it('reschedules, survives a reload, and clears an old snooze', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Vacuum', choreData({ nextDueDate: today, snoozedUntil: addDaysIso(today, 4) }));
    expect(await rescheduleChore(rec.id, addDaysIso(today, 2), 'series')).toMatchObject({ ok: true, nextDueDate: addDaysIso(today, 2) });
    db.close();
    await db.open();
    const stored = await load(rec.id);
    expect(stored.payload).toMatchObject({ nextDueDate: addDaysIso(today, 2), snoozedUntil: null });
    expect(stored.payload.rescheduleLog).toHaveLength(1);
    expect(await rescheduleChore(rec.id, 'not-a-date', 'series')).toEqual({ ok: false, reason: 'invalid_date' });
  });

  it('skip records a skipped occurrence, never a completion', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Fridge', choreData({ choreMode: 'fixed', nextDueDate: today }));
    expect(await skipChoreOccurrence(rec.id)).toMatchObject({ ok: true, nextDueDate: addDaysIso(today, 7) });
    const stored = await load(rec.id);
    expect(stored.payload.completions).toHaveLength(0);
    expect(stored.payload.skippedOccurrences).toHaveLength(1);
  });

  it('trash and restore keep completion history once, and a trashed chore cannot be completed', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Windows', choreData());
    await completeChore(rec.id, { completedDate: ago(1) });
    await softDeleteRecord(rec.id);
    expect(await completeChore(rec.id, { completedDate: today })).toEqual({ ok: false, reason: 'unavailable' });
    await restoreFromTrash(rec.id);
    const stored = await load(rec.id);
    expect(stored.deletedAt).toBeFalsy();
    expect(stored.payload.completions).toHaveLength(1);
    expect(stored.payload.nextDueDate).toBe(addDaysIso(ago(1), 7));
  });
});
