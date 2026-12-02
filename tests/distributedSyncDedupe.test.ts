import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SyncDatabase } from '../server/db';
import { confirmReceiptImport, type ConfirmReceiptImportOptions } from '../src/core/receiptReconciliation';
import { mergeRecordsSafely } from '../src/core/sync';
import { db } from '../src/core/db';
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
});
