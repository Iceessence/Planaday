// Prompt 2.4.1A1 (OWNER-FIX-03): exact undo for one notification, in the repository.
//
// Writes carry the action's operation identifier, announce their undo entry once written, and performUndoEntries
// reverts exactly a notification's entries in one transaction, refusing when a later change, a sync write or an
// access change would make that unsafe. Outbox and redo stay consistent.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, getOrInitSettings } from '../src/core/db';
import { completeActionAtomically } from '../src/core/planActions';
import {
  createRecord,
  performRedo,
  performUndoEntries,
  subscribeUndoStack,
  updateRecord,
  type UndoStackEvent,
} from '../src/core/repository';
import type { TaskPayload } from '../src/core/types';

let events: UndoStackEvent[] = [];
let unsubscribe: () => void = () => undefined;

beforeEach(async () => {
  await db.records.clear();
  await db.undoStack.clear();
  await db.redoStack.clear();
  await db.outbox.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, operatingMode: 'offline-computer' });
  events = [];
  unsubscribe = subscribeUndoStack(event => events.push(event));
});

afterEach(() => unsubscribe());

async function tasks(count: number) {
  const made = [];
  for (let i = 0; i < count; i++) {
    made.push(await createRecord<TaskPayload>('task', `Task ${i}`, { subtasks: [] }, {}, { skipUndo: true }));
  }
  return made;
}

describe('Prompt 2.4.1A1 scoped undo', () => {
  it('writes carry the operation identifier and announce their entry before returning', async () => {
    const [task] = await tasks(1);
    const announcedBeforeReturn: number[] = [];
    const pending = updateRecord(task.id, { title: 'Renamed' }, { operationId: 'op_rename' }).then(() => announcedBeforeReturn.push(events.length));
    await pending;
    expect(announcedBeforeReturn).toEqual([1]);
    const entries = await db.undoStack.toArray();
    expect(entries).toHaveLength(1);
    expect(entries[0].operationId).toBe('op_rename');
    expect(events[0]).toMatchObject({ kind: 'push', entryId: entries[0].id, operationId: 'op_rename', top: { entryId: entries[0].id } });
    // A write naming no operation stores no operation field.
    await updateRecord(task.id, { title: 'Again' });
    expect((await db.undoStack.orderBy('timestamp').last())!).not.toHaveProperty('operationId');
  });

  it('five completions undo together, exactly, in one step; one redo re-applies them', async () => {
    const list = await tasks(5);
    const unrelated = await createRecord<TaskPayload>('task', 'Unrelated', { subtasks: [] });
    const today = '2026-12-06';
    for (let i = 0; i < 5; i++) await completeActionAtomically(list[i].id, { completedDateIso: today, operationId: `op_${i}` });
    const ids = events.filter(e => e.kind === 'push').slice(1).map(e => (e as Extract<UndoStackEvent, { kind: 'push' }>).entryId);
    expect(ids).toHaveLength(5);
    // One completion wrote one entry: no duplicate writes.
    expect(await db.undoStack.count()).toBe(6);
    for (const t of list) expect((await db.records.get(t.id))!.status).toBe('done');

    const outboxBefore = await db.outbox.count();
    const result = await performUndoEntries(ids, '5 tasks completed');
    expect(result).toMatchObject({ ok: true, entries: 5, records: 5 });
    for (const t of list) expect((await db.records.get(t.id))!.status).toBe('active');
    expect((await db.records.get(unrelated.id))!.deletedAt ?? null).toBeNull();
    // The unrelated creation is still undoable, and is now on top.
    expect(await db.undoStack.count()).toBe(1);
    expect(events.at(-1)).toMatchObject({ kind: 'undo', top: { entryId: (await db.undoStack.toArray())[0].id } });
    // Offline: each record has one queued upsert reflecting the undo.
    const outbox = await db.outbox.toArray();
    expect(outbox.length).toBeGreaterThanOrEqual(outboxBefore);
    for (const t of list) expect(outbox.filter(op => op.recordId === t.id)).toHaveLength(1);
    // One redo entry for the batch.
    expect(await db.redoStack.count()).toBe(1);
    await performRedo();
    for (const t of list) expect((await db.records.get(t.id))!.status).toBe('done');
  });

  it('refuses, changing nothing, when a newer change is on top', async () => {
    const [a, b] = await tasks(2);
    await updateRecord(a.id, { title: 'A2' }, { operationId: 'op_a' });
    const aEntry = (await db.undoStack.orderBy('timestamp').last())!.id;
    await updateRecord(b.id, { title: 'B2' });
    expect(await performUndoEntries([aEntry])).toEqual({ ok: false, reason: 'not-latest' });
    expect((await db.records.get(a.id))!.title).toBe('A2');
    expect((await db.records.get(b.id))!.title).toBe('B2');
    expect(await db.undoStack.count()).toBe(2);
  });

  it('refuses when a record changed since (another tab or a sync write that keeps no undo entry)', async () => {
    const [a] = await tasks(1);
    await updateRecord(a.id, { title: 'Mine' }, { operationId: 'op' });
    const entry = (await db.undoStack.orderBy('timestamp').last())!.id;
    const current = (await db.records.get(a.id))!;
    await db.records.put({ ...current, title: 'From sync', rev: current.rev + 1 });
    expect(await performUndoEntries([entry])).toEqual({ ok: false, reason: 'changed' });
    expect((await db.records.get(a.id))!.title).toBe('From sync');
  });

  it('refuses when a record became read-only', async () => {
    const [a] = await tasks(1);
    await updateRecord(a.id, { title: 'Mine' }, { operationId: 'op' });
    const entry = (await db.undoStack.orderBy('timestamp').last())!.id;
    const current = (await db.records.get(a.id))!;
    // Simulate a share that turned the stored record read-only without a new undo entry.
    await db.records.put({ ...current, sharePermission: 'read', ownerUserId: 'someone-else' } as typeof current);
    const result = await performUndoEntries([entry]);
    expect(result.ok).toBe(false);
  });

  it('repeated updates of one record in a batch restore its value before the first', async () => {
    const [a] = await tasks(1);
    const ids: string[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      await updateRecord(a.id, { title }, { operationId: `op_${title}` });
      ids.push((await db.undoStack.orderBy('timestamp').last())!.id);
    }
    expect(await performUndoEntries(ids)).toMatchObject({ ok: true, entries: 3, records: 1 });
    expect((await db.records.get(a.id))!.title).toBe('Task 0');
  });

  it('records the batch created move to Trash', async () => {
    await createRecord<TaskPayload>('task', 'Made by the action', { subtasks: [] }, {}, { operationId: 'op_make' });
    const entry = (await db.undoStack.orderBy('timestamp').last())!.id;
    expect(await performUndoEntries([entry])).toMatchObject({ ok: true });
    const made = await db.records.filter(r => r.title === 'Made by the action').first();
    expect(made!.deletedAt).toBeTruthy();
  });

  it('runs once: a second concurrent undo of the same entries is refused', async () => {
    const [a] = await tasks(1);
    await updateRecord(a.id, { title: 'Mine' }, { operationId: 'op' });
    const entry = (await db.undoStack.orderBy('timestamp').last())!.id;
    const results = await Promise.all([performUndoEntries([entry]), performUndoEntries([entry])]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect((await db.records.get(a.id))!.title).toBe('Task 0');
  });

  it('a nested write whose outer transaction aborts leaves the stack unchanged', async () => {
    const [a] = await tasks(1);
    await expect(db.transaction('rw', [db.settings, db.records, db.outbox, db.undoStack, db.redoStack, db.revisions], async () => {
      await updateRecord(a.id, { title: 'Never kept' }, { operationId: 'op_abort' });
      throw new Error('abort');
    })).rejects.toThrow('abort');
    expect(await db.undoStack.count()).toBe(0);
    const announced = events.find(e => e.kind === 'push');
    if (announced) {
      // Announced from inside the aborted transaction: the scoped undo re-checks and refuses.
      expect(await performUndoEntries([(announced as Extract<UndoStackEvent, { kind: 'push' }>).entryId])).toEqual({ ok: false, reason: 'not-latest' });
    }
  });
});
