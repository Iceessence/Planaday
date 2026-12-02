import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SyncDatabase, type IncomingOp } from '../server/db';
import { planChoreCompletion, planCompletionRemoval } from '../src/core/choreEngine';
import { completeChore, correctChoreCompletion, logicalTodayFor, removeChoreCompletion } from '../src/core/choreActions';
import { confirmReceiptImport, type ConfirmReceiptImportOptions } from '../src/core/receiptReconciliation';
import { createRecord } from '../src/core/repository';
import { mergeRecordsSafely } from '../src/core/sync';
import { db, getOrInitSettings } from '../src/core/db';
import type { ChorePayload, LifeRecord, ReceiptPayload } from '../src/core/types';

function makeChore(id: string, deviceId: string, completions: ChorePayload['completions']): LifeRecord<ChorePayload> {
  return {
    id,
    workspaceId: 'ws_personal',
    ownerProfileId: null,
    sharedWithAll: true,
    sharedWithProfileIds: [],
    tags: [],
    links: [],
    type: 'chore',
    title: 'Vacuum Living Room',
    status: 'active',
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-01-02T08:00:00.000Z',
    deletedAt: null,
    rev: 2,
    deviceId,
    payload: {
      room: 'Living Room',
      choreMode: 'after_completion',
      intervalDays: 7,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      lastCompletedDate: completions.at(-1)?.completedDate ?? null,
      nextDueDate: '2026-02-22',
      completions,
    },
  };
}

describe('Distributed Offline Deduplication & Conflict Safety', () => {
  let tmpDir: string;

  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-dedupe-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unions chore completions across offline devices without dropping or duplicating entries', () => {
    const devA = makeChore('c1', 'dev_phone', [
      { id: 'c_1', completionId: 'shared-comp-1', completedDate: '2026-02-01', completedAt: '2026-02-01T10:00:00Z' },
      { id: 'c_2', completionId: 'phone-comp-2', completedDate: '2026-02-08', completedAt: '2026-02-08T10:00:00Z' },
    ]);
    const devB = makeChore('c1', 'dev_desktop', [
      { id: 'c_1', completionId: 'shared-comp-1', completedDate: '2026-02-01', completedAt: '2026-02-01T10:00:00Z' },
      { id: 'c_3', completionId: 'desk-comp-3', completedDate: '2026-02-15', completedAt: '2026-02-15T12:00:00Z' },
    ]);

    const { merged, hasConflict } = mergeRecordsSafely(devA, devB);
    expect(hasConflict).toBe(false);
    const comps = (merged.payload as ChorePayload).completions;
    expect(comps.map((c) => c.completionId)).toEqual(['shared-comp-1', 'phone-comp-2', 'desk-comp-3']);
    // Prompt 1.3A: the schedule follows the newest completion from either device.
    expect((merged.payload as ChorePayload).lastCompletedDate).toBe('2026-02-15');
    expect((merged.payload as ChorePayload).nextDueDate).toBe('2026-02-22');
  });

  it('Prompt 1.3A: a completion corrected on one device appears once after merging', () => {
    const original = { id: 'c_1', completionId: 'c1:2026-02-10', completedDate: '2026-02-10', completedAt: '2026-02-10T12:00:00Z', scheduledDueDate: '2026-02-08', daysDelta: 2 };
    const phone = makeChore('c1', 'dev_phone', [{ ...original, completionId: 'c1:2026-02-07', completedDate: '2026-02-07', completedAt: '2026-02-07T12:00:00Z', daysDelta: -1 }]);
    phone.payload.nextDueDate = '2026-02-14';
    phone.updatedAt = '2026-02-11T09:00:00.000Z';
    const desktop = makeChore('c1', 'dev_desktop', [original]);
    desktop.payload.nextDueDate = '2026-02-17';
    desktop.payload.notifyEnabled = false;
    desktop.updatedAt = '2026-02-10T20:00:00.000Z';

    const { merged } = mergeRecordsSafely(desktop, phone);
    const p = merged.payload as ChorePayload;
    expect(p.completions.map((c) => c.completedDate)).toEqual(['2026-02-07']);
    expect(p.lastCompletedDate).toBe('2026-02-07');
    expect(p.nextDueDate).toBe('2026-02-14');
  });

  it('Prompt 1.3A: an older offline completion merged later does not move the schedule back', () => {
    const phone = makeChore('c1', 'dev_phone', [{ id: 'p1', completionId: 'c1:2026-02-03', completedDate: '2026-02-03', completedAt: '2026-02-03T12:00:00Z', historical: true }]);
    phone.payload.lastCompletedDate = '2026-02-03';
    phone.payload.nextDueDate = '2026-02-10';
    phone.updatedAt = '2026-02-12T09:00:00.000Z';
    const desktop = makeChore('c1', 'dev_desktop', [{ id: 'd1', completionId: 'c1:2026-02-09', completedDate: '2026-02-09', completedAt: '2026-02-09T18:00:00Z', scheduledDueDate: '2026-02-09', daysDelta: 0 }]);
    desktop.payload.nextDueDate = '2026-02-16';
    desktop.updatedAt = '2026-02-11T09:00:00.000Z';

    const { merged } = mergeRecordsSafely(desktop, phone);
    const p = merged.payload as ChorePayload;
    expect(p.completions.map((c) => c.completedDate)).toEqual(['2026-02-03', '2026-02-09']);
    expect(p.lastCompletedDate).toBe('2026-02-09');
    expect(p.nextDueDate).toBe('2026-02-16');
  });

  it('rejects duplicate server-side singleton records via dedupe_key conflict', () => {
    const sdb = new SyncDatabase(tmpDir);
    try {
      const r1 = sdb.applyOperations('dev_phone', [
        {
          opId: 'op_1',
          recordId: 'random_phone_uuid',
          operation: 'upsert',
          baseRev: 0,
          record: {
            id: 'random_phone_uuid',
            workspaceId: 'ws_personal',
            ownerProfileId: null,
            type: 'note',
            title: 'Daily Journal — 2026-03-04',
            status: 'active',
            createdAt: '2026-03-04T09:00:00Z',
            updatedAt: '2026-03-04T09:00:00Z',
            deletedAt: null,
            rev: 1,
            deviceId: 'dev_phone',
            payload: { isDailyNote: true, dailyRole: 'journal', sourcePlannerDate: '2026-03-04', content: 'Phone draft' },
          },
        },
      ]);
      expect(r1.conflicts).toHaveLength(0);

      const r2 = sdb.applyOperations('dev_desktop', [
        {
          opId: 'op_2',
          recordId: 'random_desktop_uuid',
          operation: 'upsert',
          baseRev: 0,
          record: {
            id: 'random_desktop_uuid',
            workspaceId: 'ws_personal',
            ownerProfileId: null,
            type: 'note',
            title: 'Daily Journal — 2026-03-04',
            status: 'active',
            createdAt: '2026-03-04T09:05:00Z',
            updatedAt: '2026-03-04T09:05:00Z',
            deletedAt: null,
            rev: 1,
            deviceId: 'dev_desktop',
            payload: { isDailyNote: true, dailyRole: 'journal', sourcePlannerDate: '2026-03-04', content: 'Desktop draft' },
          },
        },
      ]);
      expect(r2.conflicts).toHaveLength(1);
      expect(r2.conflicts[0].recordId).toBe('random_desktop_uuid');
      expect(r2.conflicts[0].serverRecord.id).toBe('random_phone_uuid');
    } finally {
      sdb.close();
    }
  });

  it('prevents accidental duplicate receipt import unless explicitly overridden', async () => {
    const baseOpts: ConfirmReceiptImportOptions = {
      merchant: 'Fresh Mart',
      transactionDate: '2026-04-02',
      subtotalCents: 1000,
      taxCents: 80,
      discountCents: 0,
      depositCents: 0,
      totalCents: 1080,
      computedSubtotalCents: 1000,
      computedTotalCents: 1080,
      discrepancyCents: 0,
      reconciliationStatus: 'balanced',
      currency: 'USD',
      rawOcrText: 'FRESH MART\nMILK 10.00\nTAX 0.80\nTOTAL 10.80',
      fieldConfidence: { merchant: 95, date: 95, total: 95, overall: 95 },
      pages: [],
      createExpense: true,
      lines: [
        {
          id: 'l1',
          rawDescriptions: ['MILK'],
          rawLineNumbers: [1],
          normalizedName: 'Whole Milk',
          canonicalIngredient: 'whole milk',
          kind: 'item',
          quantity: 1,
          unit: 'gal',
          unitPriceCents: 1000,
          extendedPriceCents: 1000,
          discountCents: 0,
          taxable: true,
          category: 'Dairy & Eggs',
          expenseCategory: 'Groceries',
          confidence: 95,
          uncertain: false,
          action: 'create_product_and_lot',
          targetZone: 'Fridge',
          expirationDate: '2026-04-12',
          expirationDateKind: 'estimated',
          rememberMapping: true,
        },
      ],
    };

    const first = await confirmReceiptImport(baseOpts);
    const saved = (await db.records.get(first.receiptId)) as LifeRecord<ReceiptPayload> | undefined;
    expect(saved?.payload.importKey).toBeTruthy();

    await expect(confirmReceiptImport(baseOpts)).rejects.toThrow(/Duplicate receipt detected/i);
  });

  it('Prompt 1.5 Problem A: deleted chore completion does not resurrect when two offline devices edit the same chore, and re-completing the date later still works', () => {
    const basePayload: ChorePayload = {
      room: 'Living Room',
      choreMode: 'after_completion',
      intervalDays: 7,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      nextDueDate: '2026-12-01',
      completions: [],
    };
    const done1 = planChoreCompletion(basePayload, {
      choreId: 'c1',
      entryId: 'cmp_1',
      completedDate: '2026-12-01',
      today: '2026-12-05',
      nowIso: '2026-12-01T10:00:00.000Z',
    });
    if (!done1.ok) throw new Error(done1.reason);

    // Phone deletes cmp_1 offline
    const removed = planCompletionRemoval(done1.payload, 'cmp_1');
    if (!removed.ok) throw new Error(removed.reason);
    const phone = makeChore('c1', 'dev_phone', removed.payload.completions);
    phone.payload = removed.payload;
    phone.updatedAt = '2026-12-02T09:00:00.000Z';

    // Desktop (still offline with cmp_1) edits chore notes AFTER Phone deleted cmp_1
    const desktop = makeChore('c1', 'dev_desktop', done1.payload.completions);
    desktop.payload = { ...done1.payload, notifyEnabled: false };
    desktop.updatedAt = '2026-12-02T10:00:00.000Z';

    // Merging in EITHER direction MUST keep cmp_1 deleted and re-anchor nextDueDate back to 2026-12-01!
    for (const [left, right] of [
      [desktop, phone],
      [phone, desktop],
    ]) {
      const { merged, hasConflict } = mergeRecordsSafely(left, right);
      expect(hasConflict).toBe(false);
      const p = merged.payload as ChorePayload;
      expect(p.completions).toHaveLength(0);
      expect(p.lastCompletedDate).toBeNull();
      expect(p.nextDueDate).toBe('2026-12-01');
    }

    // Negative control: re-completing 2026-12-01 later with a new entry id MUST NOT be suppressed by cmp_1's tombstone!
    const { merged: afterDelete } = mergeRecordsSafely(desktop, phone);
    const redone = planChoreCompletion(afterDelete.payload as ChorePayload, {
      choreId: 'c1',
      entryId: 'cmp_2_new',
      completedDate: '2026-12-01',
      today: '2026-12-05',
      nowIso: '2026-12-03T10:00:00.000Z',
    });
    if (!redone.ok) throw new Error(redone.reason);
    const phoneRedone = makeChore('c1', 'dev_phone', redone.payload.completions);
    phoneRedone.payload = redone.payload;
    phoneRedone.updatedAt = '2026-12-03T10:00:00.000Z';
    const { merged: afterRedo } = mergeRecordsSafely(desktop, phoneRedone);
    expect((afterRedo.payload as ChorePayload).completions.map((c) => c.id)).toEqual(['cmp_2_new']);
  });

  it('Prompt 1.5 Problem B: conflicting offline completions of the same recurring occurrence do not duplicate, while legitimate separate occurrences and historical entries are preserved', () => {
    const basePayload: ChorePayload = {
      room: 'Kitchen',
      choreMode: 'fixed',
      intervalDays: 7,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      nextDueDate: '2026-12-01',
      completions: [],
    };

    // Phone and Desktop BOTH complete the SAME 2026-12-01 occurrence offline on DIFFERENT dates (Dec 1 vs Dec 3)
    const phoneDone = planChoreCompletion(basePayload, {
      choreId: 'c2',
      entryId: 'cmp_phone_occ1',
      completedDate: '2026-12-01',
      today: '2026-12-05',
      nowIso: '2026-12-01T11:00:00.000Z',
    });
    const desktopDone = planChoreCompletion(basePayload, {
      choreId: 'c2',
      entryId: 'cmp_desk_occ1',
      completedDate: '2026-12-03',
      today: '2026-12-05',
      nowIso: '2026-12-03T14:00:00.000Z',
    });
    if (!phoneDone.ok || !desktopDone.ok) throw new Error('setup failed');

    const phone = makeChore('c2', 'dev_phone', phoneDone.payload.completions);
    phone.payload = phoneDone.payload;
    phone.updatedAt = '2026-12-01T11:00:00.000Z';

    const desktop = makeChore('c2', 'dev_desktop', desktopDone.payload.completions);
    desktop.payload = desktopDone.payload;
    desktop.updatedAt = '2026-12-03T14:00:00.000Z';

    const { merged, hasConflict } = mergeRecordsSafely(phone, desktop);
    // MUST NOT keep two duplicate completions for the same 2026-12-01 scheduled occurrence!
    expect((merged.payload as ChorePayload).completions).toHaveLength(1);
    // AND MUST flag the date conflict so sync does not silently hide the alternate completion date!
    expect(hasConflict).toBe(true);

    // Negative control 1: same occurrence completed on the SAME date converges cleanly without conflict
    const sameDayDesktop = planChoreCompletion(basePayload, {
      choreId: 'c2',
      entryId: 'cmp_desk_same_day',
      completedDate: '2026-12-01',
      today: '2026-12-05',
      nowIso: '2026-12-01T12:00:00.000Z',
    });
    if (!sameDayDesktop.ok) throw new Error('setup failed');
    const deskSame = makeChore('c2', 'dev_desktop', sameDayDesktop.payload.completions);
    deskSame.payload = sameDayDesktop.payload;
    deskSame.updatedAt = '2026-12-01T12:00:00.000Z';
    const sameDayMerged = mergeRecordsSafely(phone, deskSame);
    expect((sameDayMerged.merged.payload as ChorePayload).completions).toHaveLength(1);
    expect(sameDayMerged.hasConflict).toBe(false);

    // Negative control 2: two legitimate separate occurrences (Dec 1 and Dec 2 for a daily chore) are BOTH preserved!
    const dailyBase: ChorePayload = { ...basePayload, intervalDays: 1, nextDueDate: '2026-12-01' };
    const day1 = planChoreCompletion(dailyBase, {
      choreId: 'c3',
      entryId: 'cmp_d1',
      completedDate: '2026-12-01',
      today: '2026-12-05',
      nowIso: '2026-12-01T10:00:00.000Z',
    });
    if (!day1.ok) throw new Error('setup failed');
    const day2 = planChoreCompletion(day1.payload, {
      choreId: 'c3',
      entryId: 'cmp_d2',
      completedDate: '2026-12-02',
      today: '2026-12-05',
      nowIso: '2026-12-02T10:00:00.000Z',
    });
    if (!day2.ok) throw new Error('setup failed');
    const devDailyA = makeChore('c3', 'dev_phone', day1.payload.completions);
    devDailyA.payload = day1.payload;
    devDailyA.updatedAt = '2026-12-01T10:00:00.000Z';
    const devDailyB = makeChore('c3', 'dev_desktop', day2.payload.completions);
    devDailyB.payload = day2.payload;
    devDailyB.updatedAt = '2026-12-02T10:00:00.000Z';
    const dailyMerged = mergeRecordsSafely(devDailyA, devDailyB);
    expect(dailyMerged.hasConflict).toBe(false);
    expect((dailyMerged.merged.payload as ChorePayload).completions.map((c) => c.completedDate)).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('Prompt 1.5 linked supplies: repeated completions, idempotent server retries, date corrections, and undo keep pantry stock exact', async () => {
    const settings = await getOrInitSettings();
    const today = logicalTodayFor(settings);
    const sdb = new SyncDatabase(tmpDir);
    try {
      const lot = await createRecord('pantry_lot', 'Floor Cleaner', {
        ingredientName: 'Floor Cleaner',
        canonicalName: 'floor cleaner',
        quantity: 4,
        unit: 'bottle',
        zone: 'Utility',
      });
      const chore = await createRecord<ChorePayload>('chore', 'Mop Floors', {
        room: 'Kitchen',
        choreMode: 'after_completion',
        intervalDays: 7,
        difficulty: 2,
        checklist: [],
        linkedSupplies: ['floor cleaner'],
        nextDueDate: today,
        completions: [],
      });

      const done = await completeChore(chore.id, { completedDate: today, deductSupplies: true });
      expect(done).toMatchObject({ ok: true, suppliesDeducted: 1 });
      // Repeated completion on same date refused with zero extra deduction
      expect(await completeChore(chore.id, { completedDate: today, deductSupplies: true })).toEqual({ ok: false, reason: 'duplicate_date' });

      const ops = (await db.outbox.toArray()) as unknown as IncomingOp[];
      const firstPush = sdb.applyOperations(settings.deviceId, ops);
      const retryPush = sdb.applyOperations(settings.deviceId, ops);
      expect(retryPush.acceptedOpIds).toEqual(firstPush.acceptedOpIds);
      expect(retryPush.seq).toBe(firstPush.seq);
      expect((sdb.getRecordById(lot.id)?.payload as { quantity: number }).quantity).toBe(3);

      // Editing completion date does not deduct additional stock
      const entryId = ((await db.records.get(chore.id))!.payload as ChorePayload).completions[0].id;
      const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      expect(await correctChoreCompletion(chore.id, entryId, yesterday)).toMatchObject({ ok: true });
      expect(((await db.records.get(lot.id))!.payload as { quantity: number }).quantity).toBe(3);

      // Removing completion restores exact stock and records a deletion tombstone
      expect(await removeChoreCompletion(chore.id, entryId)).toMatchObject({ ok: true, suppliesRestored: 1 });
      expect(((await db.records.get(lot.id))!.payload as { quantity: number }).quantity).toBe(4);
      const removedChore = (await db.records.get(chore.id))!.payload as ChorePayload;
      expect(removedChore.deletedCompletions?.some((d) => d.id === entryId)).toBe(true);
    } finally {
      sdb.close();
    }
  });
});
