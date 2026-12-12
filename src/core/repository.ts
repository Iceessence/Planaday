import { createId, db, getOrInitSettings } from './db';
import { blobUrlCache } from './blobCache';
import { stampAlarmSwitch } from './alarmSchedule';
import { canAccessRecord, isRecordReadOnly } from './recordVisibility';
import { requireCommercialRecordWrite } from './entitlements';
import type {
  LifeRecord,
  MealPlanPayload,
  NotePayload,
  OutboxOp,
  PantryLotPayload,
  RecordType,
  UndoEntry,
} from './types';
import { pendingOperationIssue, preservedJson, proposeRecordRepair, recordRenderIssue } from './recordValidation';

export const MAX_UNDO_STEPS = 20;
const TRASH_RETENTION_DAYS = 30;
const MAX_NOTE_REVISIONS = 25;

type ChangeListener = () => void;
const listeners = new Set<ChangeListener>();

// Per-record async mutex ensuring overlapping concurrent edits to the same record
// execute sequentially against the latest committed state inside an atomic Dexie transaction (PD-001 / PF-01).
const recordLocks = new Map<string, Promise<unknown>>();

function withRecordLock<T>(recordId: string, fn: () => Promise<T>): Promise<T> {
  const previous = recordLocks.get(recordId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  const tracked = next
    .then(
      () => undefined,
      () => undefined
    )
    .finally(() => {
      if (recordLocks.get(recordId) === tracked) {
        recordLocks.delete(recordId);
      }
    });
  recordLocks.set(recordId, tracked);
  return next;
}

export function subscribeRepository(fn: ChangeListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch (error) { console.error("Repository listener failed", error); }
  }
}

export interface AlarmChange { before: LifeRecord | null; after: LifeRecord | null }
type AlarmChangeHook = (changes: AlarmChange[], stored: boolean) => Promise<void>;
let alarmChangeHook: AlarmChangeHook | null = null;

/** The alarm scheduler listens here, so every stored alarm or timer change reaches it before the action is acknowledged. */
export function registerAlarmChangeHook(hook: AlarmChangeHook): void {
  alarmChangeHook = hook;
}

async function applyAlarmChanges(changes: AlarmChange[], stored = true): Promise<void> {
  const alarms = changes.filter(change => {
    const type = (change.before ?? change.after)?.type;
    return type === 'alarm' || type === 'timer';
  });
  if (!alarms.length || !alarmChangeHook) return;
  try { await alarmChangeHook(alarms, stored); } catch (error) { console.error('Alarm scheduling follow-up failed', error); }
}

export interface SaveOptions {
  undoLabel?: string;
  skipUndo?: boolean;
  skipOutbox?: boolean;
  skipRevision?: boolean;
  revisionLabel?: string;
  /** Prompt 2.4.1A1 (OWNER-FIX-03): the user action the write belongs to; stored on its undo entry. */
  operationId?: string;
  /** The undo entry's identifier, when the caller needs to name it (scoped undo). */
  undoEntryId?: string;
  guardSnapshots?: true;
}

// --- Prompt 2.4.1A1 (OWNER-FIX-03): undo stack events ---
// The in-app notification manager binds each notification's Undo to the exact entries its action wrote, and hides the
// Undo once a newer entry is on top. It learns about entries from these events. A write announces its entry as soon as
// its own transaction has finished and before the write returns, so the caller's notification always follows it. (A
// write nested in a larger transaction that later aborts may announce an entry that never became durable; the scoped
// undo re-checks the stack and refuses.)

export interface UndoStackTop { entryId: string; operationId: string | null }
export type UndoStackEvent =
  | { kind: 'push'; entryId: string; operationId: string | null; label: string; top: UndoStackTop }
  | { kind: 'undo' | 'redo' | 'refresh'; top: UndoStackTop | null };

const undoStackListeners = new Set<(event: UndoStackEvent) => void>();

export function subscribeUndoStack(listener: (event: UndoStackEvent) => void): () => void {
  undoStackListeners.add(listener);
  return () => undoStackListeners.delete(listener);
}

function emitUndoStack(event: UndoStackEvent): void {
  for (const listener of undoStackListeners) {
    try { listener(event); } catch (error) { console.error('Undo stack listener failed', error); }
  }
}

const topOf = (entry: UndoEntry | undefined): UndoStackTop | null =>
  entry ? { entryId: entry.id, operationId: entry.operationId ?? null } : null;

/** Re-reads the top of the undo stack and announces it, after a change that removed entries by other means. */
export async function announceUndoStackTop(): Promise<void> {
  emitUndoStack({ kind: 'refresh', top: topOf(await db.undoStack.orderBy('timestamp').last()) });
}

function announcePushed(entry: UndoEntry | null): void {
  if (!entry) return;
  const top = { entryId: entry.id, operationId: entry.operationId ?? null };
  emitUndoStack({ kind: 'push', entryId: entry.id, operationId: top.operationId, label: entry.label, top });
}

async function pushUndoEntry(entry: UndoEntry): Promise<UndoEntry> {
  const last = await db.undoStack.orderBy('timestamp').last();
  if (last && entry.timestamp <= last.timestamp) entry = { ...entry, timestamp: new Date(Date.parse(last.timestamp) + 1).toISOString() };
  if (!entry.operationId) delete entry.operationId;
  await db.undoStack.put(entry);
  await db.redoStack.clear();
  const all = await db.undoStack.orderBy('timestamp').toArray();
  if (all.length > MAX_UNDO_STEPS) {
    const excess = all.slice(0, all.length - MAX_UNDO_STEPS).map((e) => e.id);
    await db.undoStack.bulkDelete(excess);
  }
  return entry;
}

/**
 * Coalesces pending sync operations per recordId so editing the same note 2,000 times
 * keeps ONLY 1 queued operation in IndexedDB (preserving the earliest baseRev for safe conflict detection).
 */
async function enqueueOutbox(record: LifeRecord, baseRev: number): Promise<void> {
  const existingOps = (await db.outbox.where('recordId').equals(record.id).toArray())
    .filter(op => !op.alarmRecovery && !pendingOperationIssue(op));
  let effectiveBaseRev = baseRev;
  if (existingOps.length > 0) {
    // Keep the lowest/earliest baseRev across any pending ops for this record
    effectiveBaseRev = existingOps.reduce((min, op) => Math.min(min, op.baseRev), baseRev);
    await db.outbox.bulkDelete(existingOps.map((o) => o.opId));
  }
  await db.outbox.put({
    opId: createId('op'),
    recordId: record.id,
    operation: 'upsert',
    record,
    baseRev: effectiveBaseRev,
    createdAt: new Date().toISOString(),
    attempts: 0,
  });
}

/**
 * Compacts any pre-existing uncoalesced outbox backlog (e.g., from older builds before v2.1.0)
 * down to at most 1 operation per unique recordId without losing a single edit.
 */
export async function compactOutbox(): Promise<{ before: number; after: number; removed: number }> {
  return db.transaction('rw', db.outbox, async () => {
  const all = await db.outbox.orderBy('createdAt').toArray();
  if (all.length <= 1) return { before: all.length, after: all.length, removed: 0 };

  const byRec = new Map<string, typeof all>();
  for (const op of all) {
    const list = byRec.get(op.recordId) ?? [];
    list.push(op);
    byRec.set(op.recordId, list);
  }

  const deleteIds: string[] = [];
  const updates: typeof all = [];
  for (const list of byRec.values()) {
    if (list.length <= 1 || list.some(op => op.alarmRecovery || pendingOperationIssue(op))) continue;
    const earliestBaseRev = list.reduce((min, o) => Math.min(min, o.baseRev), list[0].baseRev);
    const newest = list[list.length - 1];
    for (let i = 0; i < list.length - 1; i++) {
      deleteIds.push(list[i].opId);
    }
    updates.push({ ...newest, baseRev: earliestBaseRev });
  }

  if (deleteIds.length > 0) {
    await db.outbox.bulkDelete(deleteIds);
    await db.outbox.bulkPut(updates);
  }

  return { before: all.length, after: all.length - deleteIds.length, removed: deleteIds.length };
  });
}

export async function createRecord<P = Record<string, unknown>>(
  type: RecordType,
  title: string,
  payload: P,
  extra: Partial<Omit<LifeRecord<P>, 'type' | 'title' | 'payload'>> = {},
  options: SaveOptions = {}
): Promise<LifeRecord<P>> {
  const settings = await getOrInitSettings();
  requireCommercialRecordWrite(settings, type);
  const now = new Date().toISOString();
  const record: LifeRecord<P> = {
    id: extra.id ?? createId(type.slice(0, 4)),
    workspaceId: extra.workspaceId ?? settings.activeWorkspaceId,
    ownerUserId: settings.signedInUserId ?? undefined,
    type,
    title,
    status: extra.status ?? 'active',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    isSample: extra.isSample ?? false,
    dueDate: extra.dueDate ?? null,
    doDate: extra.doDate ?? null,
    priority: extra.priority ?? 'none',
    estimateMin: extra.estimateMin ?? null,
    energy: extra.energy,
    category: extra.category,
    color: extra.color,
    assigneeId: extra.assigneeId ?? null,
    ownerProfileId:
      extra.ownerProfileId !== undefined
        ? extra.ownerProfileId
        : settings.activeProfileId && settings.activeProfileId !== 'all'
          ? settings.activeProfileId
          : null,
    sharedWithAll: extra.sharedWithAll ?? false,
    sharedWithProfileIds: extra.sharedWithProfileIds ?? [],
    isImportant: extra.isImportant ?? false,
    tags: extra.tags ?? [],
    links: extra.links ?? [],
    recurrence: extra.recurrence ?? null,
    payload,
    rev: 1,
    deviceId: settings.deviceId,
    fieldUpdatedAt: { title: now, status: now, payload: now },
  };

  let pushed: UndoEntry | null = null;
  await db.transaction(
    'rw',
    [db.records, db.outbox, db.undoStack, db.redoStack, db.revisions],
    async () => {
      if (await db.records.get(record.id)) throw new Error('A record already uses this identifier.');
      await db.records.put(record as LifeRecord);
      if (!options.skipOutbox) await enqueueOutbox(record as LifeRecord, 0);
      if (!options.skipUndo) {
        pushed = await pushUndoEntry({
          id: options.undoEntryId ?? createId('undo'),
          label: options.undoLabel ?? `Created ${title || type}`,
          timestamp: now,
          operationId: options.operationId,
          changes: [{ recordId: record.id, before: null, after: record as LifeRecord }],
        });
      }

      if (type === 'note' && !options.skipRevision) {
        await saveNoteRevision(record as unknown as LifeRecord<NotePayload>);
      }
    }
  );

  announcePushed(pushed);
  notify();
  await applyAlarmChanges([{ before: null, after: record as LifeRecord }]);
  return record;
}

export async function updateRecord<P = Record<string, unknown>>(
  id: string,
  patch: Partial<LifeRecord<P>> | ((current: LifeRecord<P>) => LifeRecord<P>),
  options: SaveOptions = {}
): Promise<LifeRecord<P> | null> {
  return withRecordLock(id, async () => {
    const settings = await getOrInitSettings();
    let updatedResult: LifeRecord<P> | null = null;
    let didWrite = false;
    let previous: LifeRecord | null = null;
    let pushed: UndoEntry | null = null;

    await db.transaction(
      'rw',
      [db.records, db.outbox, db.undoStack, db.redoStack, db.revisions],
      async () => {
        const existing = (await db.records.get(id)) as LifeRecord<P> | undefined;
        if (!existing || !canAccessRecord(existing, settings) || isRecordReadOnly(existing)) {
          updatedResult = null;
          return;
        }

        const now = new Date().toISOString();
        let nextRaw = typeof patch === 'function' ? patch(structuredClone(existing)) : { ...existing, ...patch };
        if (existing.type === 'alarm') {
          nextRaw = { ...nextRaw, payload: stampAlarmSwitch(existing.payload as Record<string, unknown>,
            nextRaw.payload as Record<string, unknown>) as P };
        }
        if (!nextRaw.deletedAt) requireCommercialRecordWrite(settings, existing.type);

        const fieldUpdatedAt = { ...(existing.fieldUpdatedAt ?? {}) };
        let changed = false;
        for (const key of new Set([...Object.keys(existing), ...Object.keys(nextRaw)]) as Set<keyof LifeRecord<P>>) {
          if (key === 'rev' || key === 'updatedAt' || key === 'fieldUpdatedAt' || key === 'deviceId') continue;
          if (existing[key] !== nextRaw[key] && JSON.stringify(existing[key]) !== JSON.stringify(nextRaw[key])) {
            changed = true;
            fieldUpdatedAt[String(key)] = now;
          }
        }

        if (!changed && !options.revisionLabel) { updatedResult = existing; return; }
        const updated: LifeRecord<P> = {
          ...nextRaw,
          id: existing.id,
          ownerUserId: existing.ownerUserId,
          sharePermission: existing.sharePermission,
          updatedAt: now,
          rev: existing.rev + 1,
          deviceId: settings.deviceId,
          fieldUpdatedAt,
        };

        await db.records.put(updated as LifeRecord);
        if (!options.skipOutbox) await enqueueOutbox(updated as LifeRecord, existing.rev);
        if (!options.skipUndo) {
          pushed = await pushUndoEntry({
            id: options.undoEntryId ?? createId('undo'),
            label: options.undoLabel ?? `Updated ${updated.title || updated.type}`,
            ...(options.guardSnapshots ? { guardSnapshots: true } : {}),
            timestamp: now,
            operationId: options.operationId,
            changes: [{ recordId: existing.id, before: existing as LifeRecord, after: updated as LifeRecord }],
          });
        }

        if (updated.type === 'note' && !options.skipRevision) {
          const oldContent = (existing.payload as unknown as NotePayload)?.content ?? '';
          const newContent = (updated.payload as unknown as NotePayload)?.content ?? '';
          if (oldContent !== newContent || options.revisionLabel) {
            await saveNoteRevision(updated as unknown as LifeRecord<NotePayload>, options.revisionLabel);
          }
        }

        updatedResult = updated;
        previous = existing as LifeRecord;
        didWrite = true;
      }
    );

    if (didWrite) {
      announcePushed(pushed);
      notify();
      await applyAlarmChanges([{ before: previous, after: updatedResult as LifeRecord | null }]);
    }
    return updatedResult;
  });
}

export async function batchApplyChanges(
  label: string,
  mutator: () => Promise<Array<{ recordId: string; before: LifeRecord | null; after: LifeRecord | null }>>,
  options: { skipUndo?: boolean; skipOutbox?: boolean; undoEntryId?: string; operationId?: string; guardSnapshots?: true } = {}
): Promise<boolean> {
  let applied: UndoEntry['changes'] = [];
  let pushed: UndoEntry | null = null;
  const wrote = await db.transaction('rw', [db.records, db.outbox, db.undoStack, db.redoStack, db.revisions, db.settings, db.timeLedger], async () => {
    const settings = await getOrInitSettings();
    const changes = await mutator();
    if (!changes.length) return false;
    applied = changes;
    // Reject stale snapshots rather than silently overwriting edits from another tab or operation.
    const checked = new Set<string>();
    for (const ch of changes) {
      if (checked.has(ch.recordId)) continue;
      checked.add(ch.recordId);
      const current = await db.records.get(ch.recordId);
      if (JSON.stringify(current ?? null) !== JSON.stringify(ch.before ?? null)) {
        throw new Error(`Record changed during operation: ${ch.recordId}. Refresh and retry.`);
      }
      if (current && (!canAccessRecord(current, settings) || isRecordReadOnly(current))) {
        throw new Error('This item is unavailable or read-only in the current workspace and profile.');
      }
      if (current && ch.after && (current.sharePermission !== ch.after.sharePermission || current.ownerUserId !== ch.after.ownerUserId)) {
        throw new Error('Change sharing permissions in the Shared Family Hub.');
      }
    }
    const now = new Date().toISOString();
    for (const ch of changes) {
      if (ch.after) {
        if (!ch.after.deletedAt) requireCommercialRecordWrite(settings, ch.after.type);
        await db.records.put(ch.after);
        if (!options.skipOutbox) await enqueueOutbox(ch.after, ch.before?.rev ?? 0);
      } else if (ch.before) {
        await db.records.delete(ch.recordId);
        if (!options.skipOutbox) await enqueueOutbox({ ...ch.before, deletedAt: now, updatedAt: now, rev: ch.before.rev + 1 }, ch.before.rev);
      }
    }
    if (!options.skipUndo) pushed = await pushUndoEntry({
      id: options.undoEntryId ?? createId('undo'), label, timestamp: now, operationId: options.operationId, changes,
      ...(options.guardSnapshots ? { guardSnapshots: true } : {}),
    });
    return true;
  });
  if (wrote) {
    announcePushed(pushed);
    notify();
    await applyAlarmChanges(applied);
  }
  return wrote;
}

export async function detachNoteAttachment(noteId: string, hash: string): Promise<void> {
  let detached = false;
  await updateRecord<NotePayload>(noteId, current => {
    const ids = current.payload.attachmentBlobIds ?? [];
    if (current.type !== 'note' || current.deletedAt || !ids.includes(hash)) return current;
    detached = true;
    return { ...current, payload: { ...current.payload, attachmentBlobIds: ids.filter(id => id !== hash) } };
  }, { undoLabel: 'Removed an attachment from the note', guardSnapshots: true });
  if (!detached) throw new Error('This attachment is no longer available on the note.');
}

async function saveNoteRevision(note: LifeRecord<NotePayload>, label?: string): Promise<void> {
  const rev = {
    id: createId('nrev'),
    recordId: note.id,
    timestamp: new Date().toISOString(),
    title: note.title,
    content: note.payload?.content ?? '',
    label: label?.trim() || undefined,
  };
  await db.revisions.put(rev);
  const all = await db.revisions.where('recordId').equals(note.id).sortBy('timestamp');
  // Preserve named manual checkpoints preferentially when pruning oldest auto-revisions
  if (all.length > MAX_NOTE_REVISIONS) {
    const autoOnly = all.filter((r) => !r.label);
    const excessCount = all.length - MAX_NOTE_REVISIONS;
    const toDelete = (autoOnly.length >= excessCount ? autoOnly : all).slice(0, excessCount).map((r) => r.id);
    await db.revisions.bulkDelete(toDelete);
  }
}

export async function createNamedNoteCheckpoint(recordId: string, label: string): Promise<boolean> {
  const rec = (await db.records.get(recordId)) as LifeRecord<NotePayload> | undefined;
  if (!rec || rec.type !== 'note') return false;
  await saveNoteRevision(rec, label.trim() || `Checkpoint (${new Date().toLocaleTimeString()})`);
  return true;
}

export async function getNoteRevisions(recordId: string) {
  return (await db.revisions.where('recordId').equals(recordId).sortBy('timestamp')).reverse();
}

// --- 30-Day Trash with Explicit Cascading Rules (Section 15.05) ---

export interface DeleteCascadeOptions {
  personBirthdayAction?: 'unlink' | 'trash';
}

function trashSnapshot(record: LifeRecord, now: string, deviceId: string): LifeRecord {
  return { ...record, deletedAt: now, updatedAt: now, rev: record.rev + 1, deviceId };
}

/** Moves a selection of calendar events or notes as one operation, with one Undo and Redo. */
export async function softDeleteSelection(ids: ReadonlySet<string>, type: 'event' | 'note'): Promise<number> {
  if (!ids.size) return 0;
  const noun = type === 'event' ? 'event' : 'note';
  const label = `Moved ${ids.size} ${noun}${ids.size === 1 ? '' : 's'} to Trash`;
  const wrote = await batchApplyChanges(label, async () => {
    const selected = await db.records.bulkGet([...ids]);
    const settings = await getOrInitSettings();
    const now = new Date().toISOString();
    return selected.map(record => {
      if (!record || record.type !== type || record.deletedAt) {
        throw new Error('The selection changed. Review the items and try again.');
      }
      return { recordId: record.id, before: record, after: trashSnapshot(record, now, settings.deviceId) };
    });
  }, { guardSnapshots: true });
  return wrote ? ids.size : 0;
}

export async function softDeleteRecord(
  id: string,
  cascade: DeleteCascadeOptions = {},
  operationId?: string
): Promise<{ trashed: LifeRecord | null; affectedCount: number }> {
  const target = await db.records.get(id);
  const settings = await getOrInitSettings();
  if (!target || target.deletedAt || !canAccessRecord(target, settings) || isRecordReadOnly(target)) return { trashed: null, affectedCount: 0 };
  const now = new Date().toISOString();
  const changes: UndoEntry['changes'] = [];

  const trashed = trashSnapshot(target, now, settings.deviceId);
  changes.push({ recordId: target.id, before: target, after: trashed });

  // Cascade Rule 1: Deleting a Recipe keeps historical Meal Plan logs intact with a "Deleted Recipe" badge
  if (target.type === 'recipe') {
    const meals = await db.records.where('type').equals('meal_plan').toArray();
    for (const m of meals) {
      const mp = m.payload as unknown as MealPlanPayload;
      if (mp.recipeId === target.id && !m.deletedAt) {
        const updatedMeal: LifeRecord = {
          ...m,
          updatedAt: now,
          rev: m.rev + 1,
          deviceId: settings.deviceId,
          payload: {
            ...mp,
            deletedRecipeName: target.title,
          },
        };
        changes.push({ recordId: m.id, before: m, after: updatedMeal });
      }
    }
  }

  // Cascade Rule 2: Deleting a Person offers to unlink or trash their Birthdays
  if (target.type === 'person') {
    const action = cascade.personBirthdayAction ?? 'unlink';
    const lifeEvents = await db.records.where('type').equals('life_event').toArray();
    for (const ev of lifeEvents) {
      if (ev.deletedAt) continue;
      const linkedToPerson =
        ev.links.some((l) => l.targetId === target.id) ||
        (ev.payload as Record<string, unknown>).personId === target.id;
      if (!linkedToPerson) continue;

      if (action === 'trash') {
        changes.push({
          recordId: ev.id,
          before: ev,
          after: { ...ev, deletedAt: now, updatedAt: now, rev: ev.rev + 1, deviceId: settings.deviceId },
        });
      } else {
        changes.push({
          recordId: ev.id,
          before: ev,
          after: {
            ...ev,
            links: ev.links.filter((l) => l.targetId !== target.id),
            payload: { ...(ev.payload as Record<string, unknown>), personId: null },
            updatedAt: now,
            rev: ev.rev + 1,
            deviceId: settings.deviceId,
          },
        });
      }
    }
  }

  // Silence the alarm or timer before the record moves, so an interruption here can never leave it audible.
  await applyAlarmChanges([{ before: target, after: trashed }], false);
  try {
    await batchApplyChanges(`Moved "${target.title}" to Trash`, async () => {
      // Read the lots in the same transaction as the zone removal so an arriving lot cannot be missed.
      if (target.type === 'pantry_zone') {
        const currentSettings = await getOrInitSettings();
        const lots = await db.records.where('[workspaceId+type]').equals([target.workspaceId, 'pantry_lot']).toArray();
        for (const lot of lots) {
          const payload = lot.payload as unknown as PantryLotPayload;
          if (lot.deletedAt || payload.zone !== target.title || !canAccessRecord(lot, currentSettings)) continue;
          changes.push({
            recordId: lot.id,
            before: lot,
            after: {
              ...lot,
              category: 'Unassigned',
              payload: { ...payload, zone: 'Unassigned' },
              updatedAt: now,
              rev: lot.rev + 1,
              deviceId: currentSettings.deviceId,
            },
          });
        }
      }
      return changes;
    }, {
      guardSnapshots: target.type === 'pantry_zone' ? true : undefined,
      operationId,
    });
  } catch (error) {
    await applyAlarmChanges([{ before: trashed, after: target }]);
    throw error;
  }
  return { trashed, affectedCount: changes.length };
}

export async function restoreFromTrash(id: string): Promise<LifeRecord | null> {
  const existing = await db.records.get(id);
  if (!existing || !existing.deletedAt) return null;
  if (existing.type !== 'alarm') return updateRecord(id, { deletedAt: null }, { undoLabel: `Restored "${existing.title}"` });
  // A restored alarm keeps its settings and waits for the user to turn it on.
  return updateRecord(id, current => ({ ...current, deletedAt: null,
    payload: { ...current.payload, enabled: false, restoredAtMs: Date.now() } }), { undoLabel: `Restored "${existing.title}"` });
}

export async function permanentlyDeleteRecord(id: string): Promise<void> {
  let removed: LifeRecord | null = null;
  await db.transaction('rw', [db.records, db.revisions, db.settings], async () => {
    const current = await db.records.get(id);
    const settings = await getOrInitSettings();
    if (!current?.deletedAt || !canAccessRecord(current, settings) || isRecordReadOnly(current)) {
      throw new Error('Only editable records in this workspace’s Trash can be permanently removed.');
    }
    removed = current;
    await db.records.delete(id);
    await db.revisions.where('recordId').equals(id).delete();
  });
  if (removed) await applyAlarmChanges([{ before: { ...(removed as LifeRecord), deletedAt: null }, after: null }]);
  await runOrphanBlobGC().catch(error => console.warn('Deferred orphan cleanup', error));
  notify();
}

export async function purgeExpiredTrash(nowMs = Date.now()): Promise<number> {
  const cutoffMs = nowMs - TRASH_RETENTION_DAYS * 86400 * 1000;
  const count = await db.transaction('rw', [db.records, db.revisions], async () => {
    const cutoff = new Date(cutoffMs).toISOString();
    const expired = await db.records.where('deletedAt').below(cutoff).filter(r => Boolean(r.deletedAt) && Date.parse(r.deletedAt!) < cutoffMs).primaryKeys();
    if (!expired.length) return 0;
    await db.records.bulkDelete(expired);
    await db.revisions.where('recordId').anyOf(expired).delete();
    return expired.length;
  });
  if (count) { await runOrphanBlobGC().catch(error => console.warn('Deferred orphan cleanup', error)); notify(); }
  return count;
}

/**
 * Runs orphan-blob garbage collection ONLY for blobs no longer referenced by ANY active OR trashed record (15.06).
 */
export async function runOrphanBlobGC(): Promise<number> {
  return db.transaction('rw', [db.records, db.settings, db.undoStack, db.redoStack, db.revisions, db.outbox, db.blobs, db.drafts], async () => {
  const allRecords = await db.records.toArray();
  const referenced = new Set<string>();

  const scan = (val: unknown) => {
    if (!val) return;
    if (typeof val === 'string') {
      for (const match of val.matchAll(/(?:^|[^a-f0-9])([a-f0-9]{16,64})(?=$|[^a-f0-9])/gi)) referenced.add(match[1].toLowerCase());
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) scan(item);
      return;
    }
    if (typeof val === 'object') {
      for (const v of Object.values(val as Record<string, unknown>)) scan(v);
    }
  };

  for (const rec of allRecords) scan(rec.payload);

  scan(await db.settings.toArray());
  scan(await db.undoStack.toArray());
  scan(await db.redoStack.toArray());
  scan(await db.revisions.toArray());
  scan(await db.outbox.toArray());
  scan(await db.drafts.toArray());
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  const orphanHashes = (await db.blobs.where('createdAt').below(cutoff).primaryKeys()).filter(hash => !referenced.has(hash.toLowerCase()));
  if (orphanHashes.length > 0) {
    await db.blobs.bulkDelete(orphanHashes);
    for (const h of orphanHashes) blobUrlCache.invalidateHash(h);
  }
  return orphanHashes.length;
  });
}

// --- 20-Step Global Undo & Redo ---

async function matchesGuardedSnapshots(latest: UndoEntry, side: 'before' | 'after'): Promise<boolean> {
  const settings = await getOrInitSettings();
  const current = await db.records.bulkGet(latest.changes.map(change => change.recordId));
  // Undo and Redo themselves advance synchronization metadata, even when they restore the same record contents.
  const snapshot = (record: LifeRecord) => JSON.stringify({ ...record, updatedAt: '', rev: 0, deviceId: '' });
  return latest.changes.every((change, index) => {
    const record = current[index];
    const expected = change[side];
    return Boolean(record && expected && canAccessRecord(record, settings) && !isRecordReadOnly(record)
      && snapshot(record) === snapshot(expected));
  });
}

export async function performUndo(expectedEntryId?: string): Promise<{ ok: boolean; label?: string; changed?: boolean }> {
  const touched: AlarmChange[] = [];
  let nextTop: UndoStackTop | null = null;
  const result = await db.transaction('rw', [db.records, db.outbox, db.undoStack, db.redoStack, db.settings], async () => {
  const latest = await db.undoStack.orderBy('timestamp').last();
  if (!latest) return { ok: false };
  if (latest.guardSnapshots && !await matchesGuardedSnapshots(latest, 'after')) return { ok: false, changed: true };
  if (expectedEntryId) {
    if (latest.id !== expectedEntryId) return { ok: false };
    const current = await db.records.bulkGet(latest.changes.map(change => change.recordId));
    if (latest.changes.some((change, index) => JSON.stringify(change.after) !== JSON.stringify(current[index] ?? null))) {
      return { ok: false };
    }
  }

  const settings = await getOrInitSettings();
  const now = new Date().toISOString();

  for (let i = latest.changes.length - 1; i >= 0; i--) {
    const ch = latest.changes[i];
    const current = await db.records.get(ch.recordId);
    if (ch.before) {
      const restored: LifeRecord = {
        ...ch.before,
        updatedAt: now,
        rev: Math.max(current?.rev ?? 0, ch.after?.rev ?? 0, ch.before.rev) + 1,
        deviceId: settings.deviceId,
      };
      await db.records.put(restored);
      touched.push({ before: current ?? null, after: restored });
      await enqueueOutbox(restored, current?.rev ?? ch.after?.rev ?? ch.before.rev);
    } else if (ch.after) {
      // Undo creation by soft-deleting cleanly
      const softRemoved: LifeRecord = {
        ...ch.after,
        deletedAt: now,
        updatedAt: now,
        rev: Math.max(current?.rev ?? 0, ch.after.rev) + 1,
        deviceId: settings.deviceId,
      };
      await db.records.put(softRemoved);
      touched.push({ before: current ?? null, after: softRemoved });
      await enqueueOutbox(softRemoved, current?.rev ?? ch.after.rev);
    }
  }

  await db.undoStack.delete(latest.id);
  const top = await db.redoStack.orderBy('timestamp').last();
  await db.redoStack.put({ ...latest, timestamp: top && top.timestamp >= now ? new Date(Date.parse(top.timestamp) + 1).toISOString() : now });
  nextTop = topOf(await db.undoStack.orderBy('timestamp').last());
  return { ok: true, label: latest.label };
  });
  if (result.ok) {
    emitUndoStack({ kind: 'undo', top: nextTop });
    notify();
    await applyAlarmChanges(touched);
  }
  return result;
}

export async function performRedo(): Promise<{ ok: boolean; label?: string; changed?: boolean }> {
  const touched: AlarmChange[] = [];
  let nextTop: UndoStackTop | null = null;
  const result = await db.transaction('rw', [db.records, db.outbox, db.undoStack, db.redoStack, db.settings], async () => {
  const latest = await db.redoStack.orderBy('timestamp').last();
  if (!latest) return { ok: false };
  if (latest.guardSnapshots && !await matchesGuardedSnapshots(latest, 'before')) return { ok: false, changed: true };

  const settings = await getOrInitSettings();
  const now = new Date().toISOString();

  for (const ch of latest.changes) {
    const current = await db.records.get(ch.recordId);
    if (ch.after) {
      const reapplied: LifeRecord = {
        ...ch.after,
        deletedAt: ch.after.deletedAt ?? null,
        updatedAt: now,
        rev: Math.max(current?.rev ?? 0, ch.before?.rev ?? 0, ch.after.rev) + 1,
        deviceId: settings.deviceId,
      };
      await db.records.put(reapplied);
      // Scoped Undo checks the exact persisted revision, including metadata advanced by Redo.
      if (latest.guardSnapshots) ch.after = reapplied;
      touched.push({ before: current ?? null, after: reapplied });
      await enqueueOutbox(reapplied, current?.rev ?? ch.after.rev);
    }
  }

  await db.redoStack.delete(latest.id);
  const top = await db.undoStack.orderBy('timestamp').last();
  await db.undoStack.put({ ...latest, timestamp: top && top.timestamp >= now ? new Date(Date.parse(top.timestamp) + 1).toISOString() : now });
  nextTop = topOf(latest);
  return { ok: true, label: latest.label };
  });
  if (result.ok) {
    emitUndoStack({ kind: 'redo', top: nextTop });
    notify();
    await applyAlarmChanges(touched);
  }
  return result;
}

// --- Prompt 2.4.1A1 (OWNER-FIX-03): scoped undo for one notification ---

export type ScopedUndoResult =
  | { ok: true; label: string; entries: number; records: number }
  | { ok: false; reason: 'empty' | 'not-latest' | 'changed' | 'unavailable' };

/**
 * Undoes exactly the given undo entries, together, in one transaction: the entries a notification's action wrote (one
 * entry, or a batch such as "5 tasks completed" with any follow-up writes of those actions). It refuses, and changes
 * nothing, unless those entries are the newest on the undo stack (so no later change is undone or skipped), every
 * record still holds the value the batch left (no later edit on this device, in another tab or from sync), and every
 * record is still accessible and writable. Each record returns to its value before the batch's first change; records
 * the batch created move to Trash. The outbox receives one upsert per record, so offline changes synchronize as usual.
 * The batch becomes one redo entry.
 */
export async function performUndoEntries(entryIds: readonly string[], label?: string): Promise<ScopedUndoResult> {
  const ids = Array.from(new Set(entryIds));
  if (!ids.length) return { ok: false, reason: 'empty' };
  const touched: AlarmChange[] = [];
  let nextTop: UndoStackTop | null = null;
  const result = await db.transaction('rw', [db.records, db.outbox, db.undoStack, db.redoStack, db.settings], async (): Promise<ScopedUndoResult> => {
    const newest = await db.undoStack.orderBy('timestamp').reverse().limit(ids.length).toArray();
    const wanted = new Set(ids);
    if (newest.length !== ids.length || newest.some(entry => !wanted.has(entry.id))) return { ok: false, reason: 'not-latest' };
    const entries = newest.reverse();

    // One change per record: its value before the batch's first change and after the batch's last.
    const collapsed = new Map<string, UndoEntry['changes'][number]>();
    for (const entry of entries) {
      for (const change of entry.changes) {
        const earlier = collapsed.get(change.recordId);
        collapsed.set(change.recordId, { recordId: change.recordId, before: earlier ? earlier.before : change.before, after: change.after });
      }
    }
    const changes = Array.from(collapsed.values());
    const settings = await getOrInitSettings();
    const current = await db.records.bulkGet(changes.map(change => change.recordId));
    for (let i = 0; i < changes.length; i++) {
      if (JSON.stringify(changes[i].after ?? null) !== JSON.stringify(current[i] ?? null)) return { ok: false, reason: 'changed' };
      const subject = current[i] ?? changes[i].before;
      if (subject && (!canAccessRecord(subject, settings) || isRecordReadOnly(subject))) return { ok: false, reason: 'unavailable' };
    }

    const now = new Date().toISOString();
    for (let i = changes.length - 1; i >= 0; i--) {
      const change = changes[i];
      const present = current[i] ?? null;
      if (change.before) {
        const restored: LifeRecord = {
          ...change.before,
          updatedAt: now,
          rev: Math.max(present?.rev ?? 0, change.after?.rev ?? 0, change.before.rev) + 1,
          deviceId: settings.deviceId,
        };
        await db.records.put(restored);
        touched.push({ before: present, after: restored });
        await enqueueOutbox(restored, present?.rev ?? change.after?.rev ?? change.before.rev);
      } else if (change.after) {
        const softRemoved: LifeRecord = {
          ...change.after,
          deletedAt: now,
          updatedAt: now,
          rev: Math.max(present?.rev ?? 0, change.after.rev) + 1,
          deviceId: settings.deviceId,
        };
        await db.records.put(softRemoved);
        touched.push({ before: present, after: softRemoved });
        await enqueueOutbox(softRemoved, present?.rev ?? change.after.rev);
      }
    }

    await db.undoStack.bulkDelete(entries.map(entry => entry.id));
    const single = entries.length === 1 ? entries[0] : null;
    const redoLabel = label ?? single?.label ?? `${entries.length} changes`;
    const redoTop = await db.redoStack.orderBy('timestamp').last();
    const operationIds = new Set(entries.map(entry => entry.operationId).filter(Boolean));
    await db.redoStack.put({
      id: single?.id ?? createId('undo'),
      label: redoLabel,
      timestamp: redoTop && redoTop.timestamp >= now ? new Date(Date.parse(redoTop.timestamp) + 1).toISOString() : now,
      ...(operationIds.size === 1 ? { operationId: Array.from(operationIds)[0] } : {}),
      ...(entries.some(entry => entry.guardSnapshots) ? { guardSnapshots: true } : {}),
      changes: single ? single.changes : changes,
    });
    nextTop = topOf(await db.undoStack.orderBy('timestamp').last());
    return { ok: true, label: redoLabel, entries: entries.length, records: changes.length };
  });
  if (result.ok) {
    emitUndoStack({ kind: 'undo', top: nextTop });
    notify();
    await applyAlarmChanges(touched);
  }
  return result;
}

/**
 * Removes ONLY sample records (`isSample: true`) without touching any user-created records (14.05).
 */
export async function wipeSampleData(): Promise<number> {
  const all = await db.records.toArray();
  const sampleIds = all.filter((r) => r.isSample === true).map((r) => r.id);
  if (sampleIds.length > 0) {
    await db.records.bulkDelete(sampleIds);
    notify();
  }
  return sampleIds.length;
}

// Prompt 2.0 (KI-114-2): explicit actions for items kept apart because their stored data is damaged, and for queued
// changes the server would refuse. Every action first copies what it replaces into History (revisions), so nothing is
// lost, and none of them runs without a person choosing it.
export const REPAIR_REVISION_LABEL = 'Repair: original kept before repair';

const heldInvalidOps = (ops: OutboxOp[]) => ops.filter(op => !op.alarmRecovery && Boolean(pendingOperationIssue(op)));

function requireRepairAccess(record: LifeRecord, settings: Awaited<ReturnType<typeof getOrInitSettings>>): void {
  let allowed = false;
  try {
    allowed = canAccessRecord(record, settings) && !isRecordReadOnly(record);
  } catch {
    allowed = false;
  }
  if (!allowed) {
    throw new Error('This item belongs to another workspace, profile or account, or is read-only. Repair it where it belongs.');
  }
}

async function keepInHistory(recordId: string, title: string, value: unknown, now: string): Promise<void> {
  await db.revisions.put({ id: createId('rrev'), recordId, timestamp: now, title, content: preservedJson(value), label: REPAIR_REVISION_LABEL });
}

async function replaceDamagedRecord(id: string, today: string, trash: boolean): Promise<LifeRecord | null> {
  return withRecordLock(id, async () => {
    const settings = await getOrInitSettings();
    let change: { before: LifeRecord; after: LifeRecord } | null = null;
    await db.transaction('rw', [db.records, db.outbox, db.revisions], async () => {
      const existing = await db.records.get(id);
      if (!existing) throw new Error('This item no longer exists on this device.');
      if (!recordRenderIssue(existing)) return;
      requireRepairAccess(existing, settings);
      const ops = await db.outbox.where('recordId').equals(id).toArray();
      if (ops.some(op => op.alarmRecovery)) throw new Error('Decide the held restored alarm change for this alarm first.');
      const now = new Date().toISOString();
      const proposed = proposeRecordRepair(existing, today, now);
      if (!proposed) {
        throw new Error('This item cannot be repaired automatically because its identity, workspace or owner is damaged. It stays kept apart and unchanged.');
      }
      if (!trash && !proposed.deletedAt) requireCommercialRecordWrite(settings, proposed.type as RecordType);
      await keepInHistory(id, trash ? 'Damaged copy before moving to Trash' : 'Damaged copy before repair', existing, now);
      const held = heldInvalidOps(ops);
      for (const op of held) await keepInHistory(id, 'Held change replaced by repair', op, now);
      if (held.length) await db.outbox.bulkDelete(held.map(op => op.opId));
      const previousRev = proposed.rev as number;
      const baseRev = Math.min(previousRev, ...held.map(op => op.baseRev).filter(rev => Number.isInteger(rev) && rev >= 0));
      const fieldUpdatedAt: Record<string, string> = existing.fieldUpdatedAt && typeof existing.fieldUpdatedAt === 'object' && !Array.isArray(existing.fieldUpdatedAt)
        ? { ...existing.fieldUpdatedAt } : {};
      const next: Record<string, unknown> = { ...proposed, ...(trash ? { deletedAt: now } : {}) };
      for (const key of new Set([...Object.keys(existing), ...Object.keys(next)])) {
        if (key === 'rev' || key === 'updatedAt' || key === 'fieldUpdatedAt' || key === 'deviceId') continue;
        if (preservedJson((existing as unknown as Record<string, unknown>)[key]) !== preservedJson(next[key])) fieldUpdatedAt[key] = now;
      }
      const after = { ...next, rev: previousRev + 1, updatedAt: now, deviceId: settings.deviceId, fieldUpdatedAt } as unknown as LifeRecord;
      await db.records.put(after);
      await enqueueOutbox(after, baseRev);
      change = { before: existing, after };
    });
    const applied = change as { before: LifeRecord; after: LifeRecord } | null;
    if (applied) {
      notify();
      await applyAlarmChanges([applied]);
    }
    return applied?.after ?? null;
  });
}

/** Saves a repaired copy of a damaged item (the damaged original stays in History) and queues it for sync. */
export function repairDamagedRecord(id: string, today: string): Promise<LifeRecord | null> {
  return replaceDamagedRecord(id, today, false);
}

/** Moves a damaged item to Trash in a form the other devices and the server accept. The original stays in History. */
export function moveDamagedRecordToTrash(id: string, today: string): Promise<LifeRecord | null> {
  return replaceDamagedRecord(id, today, true);
}

/**
 * Resolves a queued change the server would refuse. `discard` removes it from the queue; `send-local` replaces it with
 * this device's current copy of the item. Either way the held change is kept in History first.
 */
export async function resolveHeldOperation(opId: string, mode: 'discard' | 'send-local'): Promise<void> {
  const settings = await getOrInitSettings();
  await db.transaction('rw', [db.records, db.outbox, db.revisions], async () => {
    const op = await db.outbox.get(opId);
    if (!op || op.alarmRecovery) throw new Error('This held change was already resolved.');
    if (!pendingOperationIssue(op)) throw new Error('This change is no longer held. It will be sent with the next sync.');
    const recordId = typeof op.recordId === 'string' && op.recordId ? op.recordId : 'held-operation';
    let local: LifeRecord | undefined;
    if (mode === 'send-local') {
      local = typeof op.recordId === 'string' ? await db.records.get(op.recordId) : undefined;
      if (!local || recordRenderIssue(local)) {
        throw new Error("This device's copy of the item is missing or damaged. Repair it first, or discard the held change.");
      }
      requireRepairAccess(local, settings);
    }
    const now = new Date().toISOString();
    await keepInHistory(recordId, 'Held change removed from the sync queue', op, now);
    await db.outbox.delete(op.opId);
    if (local) {
      const baseRev = Number.isInteger(op.baseRev) && op.baseRev >= 0 ? Math.min(op.baseRev, local.rev) : local.rev;
      await enqueueOutbox(local, baseRev);
    }
  });
  notify();
}
