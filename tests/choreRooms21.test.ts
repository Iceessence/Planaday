// Prompt 2.1 (Checkpoint G, S25.03 / S25.08): canonical Chores rooms model, deterministic offline convergence,
// rename association preservation, duplicate prevention and outbox dependency order.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord, performUndo, softDeleteRecord } from '../src/core/repository';
import { mergeRecordsSafely, stopSyncDaemon } from '../src/core/sync';
import {
  buildRoomOptions,
  cleanRoomName,
  ensureRoom,
  findRoomByName,
  normalizeRoomName,
  renameRoom,
  roomRecordId,
  type RoomPayload,
} from '../src/core/choreRooms';
import type { ChorePayload, LifeRecord } from '../src/core/types';

function sampleChore(room: string, roomId?: string): ChorePayload {
  return {
    room,
    ...(roomId ? { roomId } : {}),
    choreMode: 'after_completion',
    intervalDays: 7,
    difficulty: 2,
    checklist: [],
    linkedSupplies: [],
    nextDueDate: '2026-12-06',
    lastCompletedDate: '2026-11-29',
    completions: [
      { id: 'comp_1', completedAt: '2026-11-29T12:00:00.000Z', completedDate: '2026-11-29', scheduledDueDate: '2026-11-29', daysDelta: 0, wasOnTime: true },
    ],
  };
}

describe('Prompt 2.1 G: canonical Chores rooms model', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(t => t.clear()));
    await updateSettings({ operatingMode: 'offline-computer', deviceId: 'dev_phone' });
  });

  afterEach(() => {
    stopSyncDaemon();
  });

  it('computes deterministic IDs and converges identical names created offline on two devices via mergeRecordsSafely', async () => {
    const idA = roomRecordId('ws_personal', 'Living Room');
    const idB = roomRecordId('ws_personal', '  living   room ');
    expect(idA).toBe(idB);
    expect(roomRecordId('ws_work', 'Living Room')).not.toBe(idA);

    const created = await ensureRoom('Living Room');
    expect(created).toEqual({ id: idA, name: 'Living Room', created: true });
    // Idempotent second call returns the same ID without creating a duplicate.
    const again = await ensureRoom('  living   room ');
    expect(again).toEqual({ id: idA, name: 'Living Room', created: false });
    expect(await db.records.where('type').equals('room').count()).toBe(1);

    const localRoom = (await db.records.get(idA))!;
    const remoteRoom: LifeRecord<RoomPayload> = {
      ...structuredClone(localRoom),
      title: 'Living Room',
      deviceId: 'dev_windows',
      updatedAt: new Date(Date.parse(localRoom.updatedAt) + 5_000).toISOString(),
    };
    const { merged, hasConflict } = mergeRecordsSafely(localRoom, remoteRoom);
    expect(hasConflict).toBe(false);
    expect(merged.id).toBe(idA);
    expect(merged.type).toBe('room');
    expect(normalizeRoomName(merged.title)).toBe('living room');
  });

  it('keeps similar but distinct room names separate (Living Room vs Livingroom)', async () => {
    const a = await ensureRoom('Living Room');
    const b = await ensureRoom('Livingroom');
    expect(a.id).not.toBe(b.id);
    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    const allRooms = await db.records.where('type').equals('room').toArray();
    expect(allRooms).toHaveLength(2);
    expect(findRoomByName(allRooms, 'living room')?.id).toBe(a.id);
    expect(findRoomByName(allRooms, 'livingroom')?.id).toBe(b.id);
  });

  it('renames a room preserving its ID, linked chores, legacy chores without roomId, and history in one undo step', async () => {
    const pantry = await ensureRoom('Pantry');
    const linkedChore = await createRecord<ChorePayload>('chore', 'Wipe shelves', sampleChore('Pantry', pantry.id), { category: 'Pantry' });
    const legacyChore = await createRecord<ChorePayload>('chore', 'Check dates', sampleChore('  pantry '), { category: 'pantry' });
    const unrelatedChore = await createRecord<ChorePayload>('chore', 'Sweep', sampleChore('Garage'), { category: 'Garage' });

    const res = await renameRoom(pantry.id, 'Dry Pantry');
    expect(res).toEqual({ ok: true, changed: 2 });

    const updatedRoom = await db.records.get(pantry.id);
    expect(updatedRoom?.title).toBe('Dry Pantry');
    expect((updatedRoom?.payload as RoomPayload).normalizedName).toBe('dry pantry');

    const updatedLinked = (await db.records.get(linkedChore.id)) as unknown as LifeRecord<ChorePayload>;
    const updatedLegacy = (await db.records.get(legacyChore.id)) as unknown as LifeRecord<ChorePayload>;
    const untouched = (await db.records.get(unrelatedChore.id)) as unknown as LifeRecord<ChorePayload>;
    expect(updatedLinked.payload.room).toBe('Dry Pantry');
    expect(updatedLinked.payload.roomId).toBe(pantry.id);
    expect(updatedLinked.payload.completions).toHaveLength(1);
    expect(updatedLegacy.payload.room).toBe('Dry Pantry');
    expect(updatedLegacy.payload.roomId).toBe(pantry.id);
    expect(updatedLegacy.payload.completions).toHaveLength(1);
    expect(untouched.payload.room).toBe('Garage');

    // One undo reverts the room and both chores together.
    const undo = await performUndo();
    expect(undo.ok).toBe(true);
    expect((await db.records.get(pantry.id))?.title).toBe('Pantry');
    expect(((await db.records.get(linkedChore.id)) as unknown as LifeRecord<ChorePayload>).payload.room).toBe('Pantry');
    expect(((await db.records.get(legacyChore.id)) as unknown as LifeRecord<ChorePayload>).payload.roomId).toBeUndefined();
  });

  it('refuses renaming onto an existing room name without auto-merging', async () => {
    const a = await ensureRoom('Kitchen');
    await ensureRoom('Garage');
    const res = await renameRoom(a.id, '  garage ');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/already exists/i);
    expect((await db.records.get(a.id))?.title).toBe('Kitchen');
  });

  it('never revives a renamed or trashed room ID when creating a new room with the old name', async () => {
    const original = await ensureRoom('Sunroom');
    await renameRoom(original.id, 'Conservatory');
    // Re-creating "Sunroom" must get a fresh suffixed ID, leaving Conservatory intact!
    const recreated = await ensureRoom('Sunroom');
    expect(recreated.created).toBe(true);
    expect(recreated.id).not.toBe(original.id);
    expect((await db.records.get(original.id))?.title).toBe('Conservatory');
    expect((await db.records.get(recreated.id))?.title).toBe('Sunroom');

    // Trashing a room and creating a room with the same name also uses a new ID rather than reviving the trashed record.
    const patio = await ensureRoom('Back Patio');
    await softDeleteRecord(patio.id);
    const freshPatio = await ensureRoom('Back Patio');
    expect(freshPatio.created).toBe(true);
    expect(freshPatio.id).not.toBe(patio.id);
    expect((await db.records.get(patio.id))?.deletedAt).toBeTruthy();
    expect((await db.records.get(freshPatio.id))?.deletedAt).toBeNull();
  });

  it('queues room before chore in the outbox and builds combined room options with counts', async () => {
    const settings = await getOrInitSettings();
    expect(cleanRoomName('  Back   Porch  ')).toBe('Back Porch');
    const porch = await ensureRoom('Back Porch');
    const choreRec = await createRecord<ChorePayload>('chore', 'Sweep porch', sampleChore(porch.name, porch.id), { category: porch.name });
    await createRecord<ChorePayload>('chore', 'Clean shed', sampleChore('Garden Shed'), { category: 'Garden Shed' });

    const outbox = await db.outbox.orderBy('createdAt').toArray();
    const roomIdx = outbox.findIndex(op => op.recordId === porch.id);
    const choreIdx = outbox.findIndex(op => op.recordId === choreRec.id);
    expect(roomIdx).toBeGreaterThanOrEqual(0);
    expect(choreIdx).toBeGreaterThan(roomIdx);
    expect(settings.activeWorkspaceId).toBe('ws_personal');

    const all = await db.records.toArray();
    const options = buildRoomOptions(all);
    expect(options.find(o => o.name === 'Back Porch')).toMatchObject({ id: porch.id, source: 'room', choreCount: 1 });
    expect(options.find(o => o.name === 'Garden Shed')).toMatchObject({ id: null, source: 'legacy', choreCount: 1 });
    expect(options.find(o => o.name === 'Kitchen')).toMatchObject({ id: null, source: 'default', choreCount: 0 });
  });
});
