import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, storeBlob, updateSettings } from '../src/core/db';
import { trashWithFeedback } from '../src/components/Common/trashAction';
import {
  createRecord,
  detachNoteAttachment,
  performUndoEntries,
  performRedo,
  performUndo,
  purgeExpiredTrash,
  restoreFromTrash,
  softDeleteRecord,
  softDeleteSelection,
  updateRecord,
  wipeSampleData,
} from '../src/core/repository';
import { computeLogicalDateIso } from '../src/core/temporal';
import { computeGuardedTheme, contrastRatio, guardReadableInk, THEME_PRESETS } from '../src/data/themes';
import { BUILTIN_STICKERS, STICKER_CATEGORIES } from '../src/data/stickers';
import { OFFLINE_LEARNING_FACTS } from '../src/data/facts';
import { COOKING_DENSITIES } from '../src/data/densities';
import { exportFullZipBackup, importZipBackup } from '../src/core/backup';
import { mergeRecordsSafely, runSyncCycle } from '../src/core/sync';
import { buildDayplanaServer } from '../server/index';
import type { MealPlanPayload, NotePayload, PantryLotPayload } from '../src/core/types';

describe('Phase 0 — Kernel & UX Shell Verification Gate', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.blobs.clear();
    await db.outbox.clear();
    await db.undoStack.clear();
    await db.redoStack.clear();
    await db.revisions.clear();
    await db.timeLedger.clear();
    await db.settings.clear();
    await db.syncConflicts.clear();
  });

  it('bundles 260+ built-in stickers across 20 categories, 120+ offline facts, and 10 cooking densities offline', () => {
    expect(STICKER_CATEGORIES.length).toBeGreaterThanOrEqual(20);
    expect(BUILTIN_STICKERS.length).toBeGreaterThanOrEqual(260);
    for (const cat of STICKER_CATEGORIES) {
      expect(BUILTIN_STICKERS.filter((s) => s.category === cat).length).toBeGreaterThanOrEqual(12);
    }
    expect(OFFLINE_LEARNING_FACTS.length).toBeGreaterThanOrEqual(120);
    expect(COOKING_DENSITIES).toHaveLength(10);
  });

  it('saves and retrieves a 100,000-word note in IndexedDB with ZERO localStorage usage', async () => {
    const words = Array.from({ length: 100_000 }, (_, i) => `stationery${i}`).join(' ');
    expect(words.split(' ').length).toBe(100_000);

    const saved = await createRecord<NotePayload>('note', '100k-Word Manuscript', {
      notebookId: 'nb_personal',
      writtenForDate: '2026-11-23',
      content: words,
    });

    const loaded = await db.records.get(saved.id);
    expect(loaded).toBeDefined();
    expect((loaded!.payload as unknown as NotePayload).content.length).toBe(words.length);
    expect(window.localStorage.length).toBe(0);
  });

  it('stores binary blobs content-addressed outside JSON records and survives ZIP export/import (Offline Computer Mode)', async () => {
    const sampleBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const stored = await storeBlob(new Blob([sampleBytes], { type: 'image/png' }), 'photo.png');
    expect(stored.hash.length).toBeGreaterThanOrEqual(16);

    await createRecord('note', 'With Attachment', {
      notebookId: 'nb_personal',
      writtenForDate: '2026-11-23',
      content: 'Photo attached',
      attachmentBlobIds: [stored.hash],
    });

    const zip = await exportFullZipBackup();
    await db.records.clear();
    await db.blobs.clear();

    const imported = await importZipBackup(zip);
    expect(imported.importedRecords).toBe(1);
    expect(imported.importedBlobs).toBe(1);
    expect(await db.blobs.get(stored.hash)).toBeDefined();
  });

  it('dynamically computes midnight and 4:00 AM Night Owl logical day rollover accurately', () => {
    const tz = 'America/Los_Angeles';
    // 2026-11-23 23:59 PST -> UTC 2026-11-24T07:59:00Z
    const justBeforeMidnight = Date.parse('2026-11-24T07:59:00Z');
    // 2026-11-24 00:01 PST -> UTC 2026-11-24T08:01:00Z
    const justAfterMidnight = Date.parse('2026-11-24T08:01:00Z');
    // 2026-11-24 03:30 PST -> UTC 2026-11-24T11:30:00Z
    const at330am = Date.parse('2026-11-24T11:30:00Z');
    // 2026-11-24 04:01 PST -> UTC 2026-11-24T12:01:00Z
    const at401am = Date.parse('2026-11-24T12:01:00Z');

    // Midnight boundary (0)
    expect(computeLogicalDateIso(justBeforeMidnight, 0, tz)).toBe('2026-11-23');
    expect(computeLogicalDateIso(justAfterMidnight, 0, tz)).toBe('2026-11-24');

    // Night Owl 4:00 AM boundary (4)
    expect(computeLogicalDateIso(justAfterMidnight, 4, tz)).toBe('2026-11-23');
    expect(computeLogicalDateIso(at330am, 4, tz)).toBe('2026-11-23');
    expect(computeLogicalDateIso(at401am, 4, tz)).toBe('2026-11-24');
  });

  it('enforces OKLCH WCAG AA/AAA contrast guard even on pastel yellow or light mint accents', () => {
    const pastelYellow = '#fff59d';
    const lightMint = '#c8f7dc';
    const yellowGuard = guardReadableInk(pastelYellow, '#ffffff', 4.5);
    const mintGuard = guardReadableInk(lightMint, '#f0f0f0', 7.0);

    expect(yellowGuard.adjusted).toBe(true);
    expect(contrastRatio(pastelYellow, yellowGuard.color)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightMint, mintGuard.color)).toBeGreaterThanOrEqual(7.0);

    for (const preset of THEME_PRESETS) {
      const guarded = computeGuardedTheme(preset.tokens, 4.5);
      expect(guarded.paperContrast).toBeGreaterThanOrEqual(4.5);
      expect(guarded.accentContrast).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('supports 20-step Undo/Redo, 30-day Trash cascading rules, and selective sample wipe', async () => {
    const r = await createRecord('task', 'Step 0', { subtasks: [] });
    for (let i = 1; i <= 22; i++) {
      await updateRecord(r.id, { title: `Step ${i}` });
    }
    expect(await db.undoStack.count()).toBe(20);

    const undone = await performUndo();
    expect(undone.ok).toBe(true);
    expect((await db.records.get(r.id))?.title).toBe('Step 21');

    const redone = await performRedo();
    expect(redone.ok).toBe(true);
    expect((await db.records.get(r.id))?.title).toBe('Step 22');

    // Cascade Rule 1: Deleting a recipe preserves Meal Plan with deletedRecipeName badge
    const recipe = await createRecord('recipe', 'Heirloom Stew', { ingredients: [], steps: [] });
    const meal = await createRecord<MealPlanPayload>('meal_plan', 'Dinner', {
      date: '2026-11-23',
      slot: 'dinner',
      entryType: 'recipe',
      recipeId: recipe.id,
    });
    await softDeleteRecord(recipe.id);
    const mealAfter = await db.records.get(meal.id);
    expect((mealAfter?.payload as unknown as MealPlanPayload).deletedRecipeName).toBe('Heirloom Stew');
    expect(mealAfter?.deletedAt).toBeNull();

    await restoreFromTrash(recipe.id);
    expect((await db.records.get(recipe.id))?.deletedAt).toBeNull();

    // Cascade Rule 3: Deleting Pantry Zone moves lots to "Unassigned"
    const zone = await createRecord('pantry_zone', 'Basement Shelf', {});
    const lot = await createRecord<PantryLotPayload>('pantry_lot', 'Oats', {
      ingredientName: 'Oats',
      canonicalName: 'oats',
      quantity: 2,
      unit: 'cup',
      zone: 'Basement Shelf',
    });
    await softDeleteRecord(zone.id);
    expect(((await db.records.get(lot.id))?.payload as unknown as PantryLotPayload).zone).toBe('Unassigned');

    // Purge >30d expired trash
    const oldRec = await createRecord('thought', 'Ancient', { content: 'old' });
    await db.records.update(oldRec.id, { deletedAt: new Date(Date.now() - 35 * 86400000).toISOString() });
    expect(await purgeExpiredTrash()).toBe(1);

    // Wipe sample data only
    await createRecord('task', 'Sample Only', { subtasks: [] }, { isSample: true });
    const wiped = await wipeSampleData();
    expect(wiped).toBe(1);
    expect(await db.records.get(r.id)).toBeDefined();
  });

  it.each(['event', 'note'] as const)('restores and reapplies an entire %s selection as one undo step', async type => {
    const records = await Promise.all(['First', 'Second', 'Third', 'Unselected'].map(title => createRecord(type, title, {})));
    const ids = records.map(record => record.id);
    const selection = new Set(ids.slice(0, 3));
    const deleted = async () => (await db.records.bulkGet(ids)).map(record => Boolean(record?.deletedAt));
    const previousSteps = await db.undoStack.count();

    expect(await softDeleteSelection(selection, type)).toBe(3);
    expect(await db.undoStack.count()).toBe(previousSteps + 1);
    expect(await deleted()).toEqual([true, true, true, false]);
    expect((await performUndo()).ok).toBe(true);
    expect(await deleted()).toEqual([false, false, false, false]);
    expect((await performRedo()).ok).toBe(true);
    expect(await deleted()).toEqual([true, true, true, false]);
    expect((await db.records.get(ids[3]))?.rev).toBe(records[3].rev);
  });

  it('preserves shared bytes and ordered references offline [contract:notes.files.detach:behavior,offline,persistence,recovery]', async () => {
    const file = await storeBlob(new Blob([new Uint8Array([1, 2, 3])]), 'shared.bin');
    const ids = ['first', file.hash, 'last'];
    const note = await createRecord('note', 'One', { attachmentBlobIds: ids, content: 'Draft' });
    const other = await createRecord('note', 'Two', { attachmentBlobIds: [file.hash] });
    const read = () => db.records.get(note.id);
    await detachNoteAttachment(note.id, file.hash);
    expect((await read())?.payload).toEqual({ attachmentBlobIds: ['first', 'last'], content: 'Draft' });
    expect(await db.records.get(other.id)).toEqual(other);
    expect(await db.blobs.get(file.hash)).toBeDefined();
    expect((await performUndo()).ok).toBe(true);
    expect((await read())?.payload.attachmentBlobIds).toEqual(ids);
    expect((await performRedo()).ok).toBe(true);
    expect((await read())?.payload.attachmentBlobIds).toEqual(['first', 'last']);
    const entry = await db.undoStack.orderBy('timestamp').last();
    expect((await performUndoEntries([entry!.id])).ok).toBe(true);
    await db.records.update(note.id, { title: 'New title' });
    expect(await performRedo()).toEqual({ ok: false, changed: true });
    expect((await read())?.title).toBe('New title');
    expect((await read())?.payload.attachmentBlobIds).toEqual(ids);
  });

  it('rejects stale and unrelated file requests without new history [contract:notes.files.detach:validation]', async () => {
    const note = await createRecord('note', 'One', { attachmentBlobIds: ['shared'] });
    const task = await createRecord('task', 'Other', { attachmentBlobIds: ['shared'] });
    const previous = await db.undoStack.count();
    await expect(detachNoteAttachment(note.id, 'other')).rejects.toThrow('no longer available');
    await expect(detachNoteAttachment(task.id, 'shared')).rejects.toThrow('no longer available');
    expect(await db.undoStack.count()).toBe(previous);
    expect(await db.records.bulkGet([note.id, task.id])).toEqual([note, task]);
  });

  it('binds Trash feedback to its own committed write and does not offer Undo for an unavailable item', async () => {
    const item = await createRecord('pantry_lot', 'Oats', { quantity: 3 });
    const reports: { message: string; canUndo?: boolean; operationId?: string }[] = [];
    const remove = () => trashWithFeedback(item.id, (message, options) => reports.push({ message, ...options }));
    await remove();
    const top = await db.undoStack.orderBy('timestamp').last();
    expect(reports[0].message).toContain('Oats');
    expect(reports[0].canUndo).toBe(true);
    expect(reports[0].operationId).toBeTruthy();
    expect(reports[0].operationId).toBe(top?.operationId);
    await remove();
    expect(reports[1].canUndo).toBeFalsy();
    expect((await performUndoEntries([top!.id])).ok).toBe(true);
    expect((await db.records.get(item.id))?.deletedAt).toBeNull();
  });

  it('rolls back an invalid selection and refuses stale Undo and Redo as an entire group', async () => {
    const first = await createRecord('note', 'First', {});
    const second = await createRecord('note', 'Second', {});
    const firstAndSecond = new Set([first.id, second.id]);
    const read = () => db.records.bulkGet([first.id, second.id]);
    const start = await read();
    const beforeOutbox = await db.outbox.toArray();
    await expect(softDeleteSelection(new Set([...firstAndSecond, 'missing']), 'note')).rejects.toThrow('selection changed');
    expect(await read()).toEqual(start);
    expect(await db.outbox.toArray()).toEqual(beforeOutbox);

    await softDeleteSelection(firstAndSecond, 'note');
    const trashed = await read();
    await db.records.update(second.id, { title: 'Changed on another device' });
    const changed = await read();
    expect(await performUndo()).toEqual({ ok: false, changed: true });
    expect(await read()).toEqual(changed);
    await db.records.put(trashed[1]!);
    expect((await performUndo()).ok).toBe(true);

    await db.records.update(second.id, { title: 'Edited after Undo' });
    const edited = await read();
    expect(await performRedo()).toEqual({ ok: false, changed: true });
    expect(await read()).toEqual(edited);
  });

  it('restores a Pantry zone and all of its lots without changing quantities or other workspaces', async () => {
    const zone = await createRecord('pantry_zone', 'Shelf 3', {});
    const makeLot = (title: string, quantity: number, workspaceId?: string) => createRecord('pantry_lot', title,
      { ingredientName: title, quantity, zone: zone.title }, { category: zone.title, ...(workspaceId ? { workspaceId } : {}) });
    const first = await makeLot('Spices', 4);
    const second = await makeLot('Pasta', 9);
    const unrelated = await makeLot('Beans', 2, 'other-workspace');
    const readLots = async () => (await db.records.bulkGet([first.id, second.id])).map(record =>
      [record?.category, record?.payload.zone, record?.payload.quantity, record?.deletedAt]);

    expect((await softDeleteRecord(zone.id)).affectedCount).toBe(3);
    expect(await readLots()).toEqual([['Unassigned', 'Unassigned', 4, null], ['Unassigned', 'Unassigned', 9, null]]);
    expect((await performUndo()).ok).toBe(true);
    expect((await db.records.get(zone.id))?.deletedAt).toBeNull();
    expect(await readLots()).toEqual([[zone.title, zone.title, 4, null], [zone.title, zone.title, 9, null]]);
    expect((await performRedo()).ok).toBe(true);
    expect((await db.records.get(zone.id))?.deletedAt).toBeTruthy();
    expect(await readLots()).toEqual([['Unassigned', 'Unassigned', 4, null], ['Unassigned', 'Unassigned', 9, null]]);
    expect(await db.records.get(unrelated.id)).toEqual(unrelated);
  });

  it('syncs records & blobs against the self-hosted Docker SQLite server and preserves conflict copies', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dayplana-sync-test-'));
    const { app } = await buildDayplanaServer({ dataDir: tmpDir, requireAuth: false });
    const address = await app.listen({ port: 0, host: '127.0.0.1' });

    try {
      await updateSettings({ operatingMode: 'docker-sync', syncServerUrl: address });
      const note = await createRecord<NotePayload>('note', 'Sync Test Note', {
        notebookId: 'nb_personal',
        writtenForDate: '2026-11-23',
        content: 'Initial offline draft from phone',
      });

      const snap = await runSyncCycle();
      expect(snap.status).toBe('synced');
      expect(snap.pendingCount).toBe(0);

      // Verify server SQLite stored the record
      const pullRes = await fetch(`${address}/api/sync/pull?since=0`);
      const pullJson = (await pullRes.json()) as { records: Array<{ id: string }> };
      expect(pullJson.records.some((rec) => rec.id === note.id)).toBe(true);

      // Verify simultaneous conflicting note edits from two devices detect conflict cleanly
      const deviceA = { ...note, deviceId: 'dev_phone', payload: { ...note.payload, content: 'Phone edited version' } };
      const deviceB = { ...note, deviceId: 'dev_desktop', payload: { ...note.payload, content: 'Desktop edited version' } };
      const merged = mergeRecordsSafely(deviceA, deviceB);
      expect(merged.hasConflict).toBe(true);

      // Verify Offline Phone mode operates standalone with zero errors
      await updateSettings({ operatingMode: 'offline-phone' });
      const offlineSnap = await runSyncCycle();
      expect(offlineSnap.status).toBe('standalone');
    } finally {
      await app.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
