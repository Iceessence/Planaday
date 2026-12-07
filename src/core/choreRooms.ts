// Prompt 2.1 (Checkpoint G, Chores location): canonical rooms. A room is a `room` record with a stable ID. Chores keep
// their `room` display name (so 5.1.1 and older devices still read it) and gain an optional `roomId`.
//
// Rules:
// - The same name, ignoring case and surrounding or repeated spaces, is the same room. Two devices that create it
//   offline compute the same deterministic ID, so sync converges on one record without a merge step.
// - Similar but different names ("Living Room" and "Livingroom") are never merged automatically.
// - Creating a room is always explicit (the combobox's "Create" option). Typing alone never creates one.
// - Renaming keeps the room's ID, so its chores, their history and Room Health stay attached.
// - Chores saved before 5.1.2 have only a name. Their names, and the default rooms, are offered as implicit options;
//   picking one creates the canonical record the first time it is used.
// - Merging rooms that already have different IDs is left to Prompt 10 (household and space model).
import { db, getOrInitSettings } from './db';
import { stableShortHash } from './musicLibraryIdentity';
import { batchApplyChanges, createRecord } from './repository';
import type { ChorePayload, LifeRecord, UndoEntry } from './types';

export const DEFAULT_ROOMS = ['Kitchen', 'Bathroom', 'Bedroom', 'Living Room', 'Laundry', 'Garage', 'Yard', 'Office', 'Car', 'Entryway', 'Home'];

export const ROOM_NAME_MAX = 80;

export interface RoomPayload {
  /** Normalized name, kept for lookups. The display name is the record title. */
  normalizedName: string;
}

export interface RoomOption {
  /** The room record's ID, or null for a name not yet saved as a room (a legacy chore name or a default). */
  id: string | null;
  name: string;
  source: 'room' | 'legacy' | 'default';
  choreCount: number;
}

/** Display form: trimmed, inner whitespace collapsed, at most ROOM_NAME_MAX characters. */
export function cleanRoomName(name: string): string {
  return String(name ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, ROOM_NAME_MAX);
}

/** Identity form: the display form, case-folded. */
export function normalizeRoomName(name: string): string {
  return cleanRoomName(name).toLocaleLowerCase();
}

/** Deterministic room record ID for a workspace and name. `attempt` > 0 gives the collision suffixes. */
export function roomRecordId(workspaceId: string, name: string, attempt = 0): string {
  const base = `room_${stableShortHash(`${workspaceId}|${normalizeRoomName(name)}`)}`;
  return attempt > 0 ? `${base}_${attempt + 1}` : base;
}

/** The options a Location field offers: saved rooms, then legacy chore names and defaults that are not rooms yet. */
export function buildRoomOptions(records: readonly LifeRecord[]): RoomOption[] {
  const rooms = records.filter(record => record.type === 'room' && !record.deletedAt);
  const chores = records.filter(record => record.type === 'chore' && !record.deletedAt) as Array<LifeRecord<ChorePayload>>;
  const byId = new Map<string, RoomOption>();
  const byName = new Map<string, RoomOption>();
  for (const room of rooms) {
    const option: RoomOption = { id: room.id, name: cleanRoomName(room.title), source: 'room', choreCount: 0 };
    byId.set(room.id, option);
    if (!byName.has(normalizeRoomName(room.title))) byName.set(normalizeRoomName(room.title), option);
  }
  for (const chore of chores) {
    const linked = chore.payload.roomId ? byId.get(chore.payload.roomId) : undefined;
    if (linked) { linked.choreCount += 1; continue; }
    const name = cleanRoomName(chore.payload.room);
    if (!name) continue;
    const key = normalizeRoomName(name);
    const existing = byName.get(key);
    if (existing) { existing.choreCount += 1; continue; }
    const option: RoomOption = { id: null, name, source: 'legacy', choreCount: 1 };
    byName.set(key, option);
  }
  for (const name of DEFAULT_ROOMS) {
    const key = normalizeRoomName(name);
    if (!byName.has(key)) byName.set(key, { id: null, name, source: 'default', choreCount: 0 });
  }
  const seen = new Set<RoomOption>();
  return [...byId.values(), ...byName.values()]
    .filter(option => (seen.has(option) ? false : (seen.add(option), true)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** The saved room with this name, if there is one (case and spacing ignored). */
export function findRoomByName(records: readonly LifeRecord[], name: string): LifeRecord | null {
  const key = normalizeRoomName(name);
  if (!key) return null;
  return records.find(record => record.type === 'room' && !record.deletedAt && normalizeRoomName(record.title) === key) ?? null;
}

/**
 * Returns the canonical room for a name, creating it when it does not exist. Call it before creating or moving a
 * chore so the room reaches the outbox first. Idempotent: a second call, or another device, gets the same ID.
 * Pass the operation identifier of the user action the room is created for (D-A1-022), so that action's Undo removes
 * the room it implicitly created as well.
 */
export async function ensureRoom(name: string, options: { operationId?: string } = {}): Promise<{ id: string; name: string; created: boolean }> {
  const display = cleanRoomName(name);
  if (!display) throw new Error('Enter a room name.');
  const settings = await getOrInitSettings();
  const workspaceId = settings.activeWorkspaceId;
  const key = normalizeRoomName(display);
  const existing = (await db.records.where('type').equals('room').toArray())
    .find(record => !record.deletedAt && record.workspaceId === workspaceId && normalizeRoomName(record.title) === key);
  if (existing) return { id: existing.id, name: cleanRoomName(existing.title), created: false };
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const id = roomRecordId(workspaceId, display, attempt);
    const taken = await db.records.get(id);
    if (taken && !taken.deletedAt && normalizeRoomName(taken.title) === key) return { id, name: cleanRoomName(taken.title), created: false };
    // The ID belongs to a room that was renamed or moved to Trash: use the next suffix rather than reviving it.
    if (taken) continue;
    await createRecord<RoomPayload>('room', display, { normalizedName: key }, { id, workspaceId, sharedWithAll: true, ownerProfileId: null },
      { undoLabel: `Created room ${display}`, ...(options.operationId ? { operationId: options.operationId } : {}) });
    return { id, name: display, created: true };
  }
  throw new Error('This room name could not be saved. Try a different name.');
}

/**
 * Renames a room and every chore that belongs to it, in one undo step. Chores linked by ID move with it; chores
 * that only carry the old name (saved before 5.1.2) are linked on the way. Refuses a name another room already has.
 */
export async function renameRoom(roomId: string, newName: string): Promise<{ ok: true; changed: number } | { ok: false; reason: string }> {
  const display = cleanRoomName(newName);
  if (!display) return { ok: false, reason: 'Enter a room name.' };
  const room = await db.records.get(roomId);
  if (!room || room.deletedAt || room.type !== 'room') return { ok: false, reason: 'This room is no longer available.' };
  const key = normalizeRoomName(display);
  const clash = (await db.records.where('type').equals('room').toArray())
    .find(record => record.id !== roomId && !record.deletedAt && record.workspaceId === room.workspaceId && normalizeRoomName(record.title) === key);
  if (clash) return { ok: false, reason: `A room named “${cleanRoomName(clash.title)}” already exists. Rooms are not merged automatically.` };
  const oldKey = normalizeRoomName(room.title);
  const settings = await getOrInitSettings();
  const nowIso = new Date().toISOString();
  const stamp = (record: LifeRecord, fields: string[]) =>
    Object.fromEntries([...Object.entries(record.fieldUpdatedAt ?? {}), ...fields.map(field => [field, nowIso])]);
  let changed = 0;
  await batchApplyChanges(`Renamed room to ${display}`, async () => {
    const changes: UndoEntry['changes'] = [];
    const current = await db.records.get(roomId);
    if (!current) return [];
    changes.push({ recordId: roomId, before: current, after: {
      ...current, title: display, payload: { ...(current.payload as object), normalizedName: key } as LifeRecord['payload'],
      updatedAt: nowIso, rev: current.rev + 1, deviceId: settings.deviceId, fieldUpdatedAt: stamp(current, ['title', 'payload']),
    } });
    const chores = (await db.records.where('type').equals('chore').toArray()) as Array<LifeRecord<ChorePayload>>;
    for (const chore of chores) {
      if (chore.deletedAt || chore.workspaceId !== room.workspaceId) continue;
      const linked = chore.payload.roomId === roomId || (!chore.payload.roomId && normalizeRoomName(chore.payload.room) === oldKey);
      if (!linked) continue;
      changes.push({ recordId: chore.id, before: chore as LifeRecord, after: {
        ...(chore as LifeRecord), category: display,
        payload: { ...chore.payload, room: display, roomId } as unknown as LifeRecord['payload'],
        updatedAt: nowIso, rev: chore.rev + 1, deviceId: settings.deviceId,
        fieldUpdatedAt: stamp(chore as LifeRecord, ['category', 'payload']),
      } });
    }
    changed = changes.length - 1;
    return changes;
  });
  return { ok: true, changed };
}
