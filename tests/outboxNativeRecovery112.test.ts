// Prompt 1.12 (S01.04, S24.08): portable synchronization outbox, native state preservation, backup verification,
// interrupted-restore journal and failure injection. All identities and values are synthetic fixtures.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportFullJsonBackup, exportFullZipBackup } from '../src/core/backup';
import { blobToArrayBuffer, createDefaultSettings, db, getDevicePrefs, getOrInitSettings, sha256Hex, storeBlob } from '../src/core/db';
import {
  RestoreError,
  clearRestoreJournal,
  getPendingRestoreJournal,
  prepareBackupRestore,
  restoreBackupFile,
  undoLastRestore,
  verifyBackupArchive,
} from '../src/core/restore';
import { buildRestoredStopwatchDoc, sanitizeRestoredTimerRecord, type NativeStateBackupSection } from '../src/core/nativeStateBackup';
import { confirmRestoredOutboxForCurrentServer, countOutboxAwaitingServerConfirmation } from '../src/core/sync';
import * as alarmAuthority from '../src/core/alarmAuthority';
import { SyncDatabase } from '../server/db';
import { seedProtectedSettings } from './credentialFixtures';
import type { AppSettings, LifeRecord, OutboxOp } from '../src/core/types';

const SECRET_TOKEN = 'fixture-secret-token-112';

const device = (extra: Partial<AppSettings> = {}): AppSettings => ({
  ...createDefaultSettings(),
  deviceId: 'dev_phone_112',
  syncAuthToken: SECRET_TOKEN,
  signedInServerId: 'srv_home',
  signedInUserId: 'usr_owner',
  lastSyncServerId: 'srv_home',
  onboardingCompleted: true,
  ...extra,
});

function rec(id: string, extra: Partial<LifeRecord> = {}): LifeRecord {
  return {
    id, workspaceId: 'ws_personal', type: 'task', title: `Task ${id}`, status: 'active', createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z', deletedAt: null, tags: [], links: [], payload: {}, rev: 1, deviceId: 'dev_phone_112',
    ownerUserId: 'usr_owner', ...extra,
  };
}

function op(opId: string, record: LifeRecord, extra: Partial<OutboxOp> = {}): OutboxOp {
  return { opId, recordId: record.id, operation: 'upsert', record, baseRev: record.rev - 1, createdAt: record.updatedAt, attempts: 0, ...extra };
}

const asFile = (bytes: string | Uint8Array) => new Blob([typeof bytes === 'string' ? bytes : bytes.slice()]);

/** A JSON backup built from the device's own export, with chosen sections replaced. */
async function exportWith(mutate: (payload: Record<string, unknown>) => void = () => undefined): Promise<string> {
  const payload = JSON.parse(await exportFullJsonBackup()) as Record<string, unknown>;
  mutate(payload);
  return JSON.stringify(payload);
}

async function clearAll() {
  await Promise.all(db.tables.map(table => table.clear()));
}

describe('Prompt 1.12 portable outbox', () => {
  beforeEach(clearAll);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('exports pending operations with stable identities, order, ownership and attachment dependencies, never credentials', async () => {
    await seedProtectedSettings(device());
    const hash = 'ab'.repeat(32);
    const a = rec('rec_a', { rev: 2, updatedAt: '2026-11-02T10:00:00.000Z', payload: { attachmentHash: hash } });
    const b = rec('rec_b', { rev: 1, updatedAt: '2026-11-02T09:00:00.000Z' });
    await db.records.bulkPut([a, b]);
    await db.outbox.bulkPut([op('op_second', a), op('op_first', b), { opId: 'op_del', recordId: 'rec_gone', operation: 'delete', baseRev: 4, createdAt: '2026-11-02T11:00:00.000Z', attempts: 2 }]);

    const text = await exportFullJsonBackup();
    expect(text).not.toContain(SECRET_TOKEN);
    const section = (JSON.parse(text) as { pendingOutbox: { originServerId: string; originUserId: string; operations: Array<Record<string, unknown>> } }).pendingOutbox;
    expect(section.originServerId).toBe('srv_home');
    expect(section.originUserId).toBe('usr_owner');
    expect(section.operations.map(o => o.opId)).toEqual(['op_first', 'op_second', 'op_del']);
    expect(section.operations.map(o => o.sequenceIndex)).toEqual([0, 1, 2]);
    expect(section.operations[1]).toMatchObject({ recordId: 'rec_a', baseRev: 1, operation: 'upsert', referencedBlobHashes: [hash], originWorkspaceId: 'ws_personal' });
    expect(section.operations[2]).toMatchObject({ operation: 'delete', baseRev: 4, attempts: 2 });
  });

  it('restores pending work on a replacement device with the original operation ids, once [contract:sync.outbox.queued:recovery,sync]', async () => {
    await seedProtectedSettings(device());
    const a = rec('rec_a', { rev: 2, title: 'Offline edit' });
    await db.records.put(a);
    await db.outbox.put(op('op_keep', a));
    const zip = await exportFullZipBackup();

    await clearAll();
    await seedProtectedSettings(device({ deviceId: 'dev_new_phone' }));
    const { preview } = await prepareBackupRestore(zip);
    expect(preview.outbox).toMatchObject({ total: 1, valid: 1, newToQueue: 1, alreadyQueued: 0, serverMismatch: false });

    const first = await restoreBackupFile(zip);
    expect(first.report.ok).toBe(true);
    expect(first.report.outbox).toMatchObject({ restored: 1, alreadyQueued: 0 });
    const queued = await db.outbox.get('op_keep');
    expect(queued).toMatchObject({ recordId: 'rec_a', baseRev: 1, originServerId: 'srv_home', originUserId: 'usr_owner' });
    expect(queued?.restoredFromBackupAt).toBeTruthy();
    expect((await db.records.get('rec_a'))?.title).toBe('Offline edit');

    // Restoring the same backup again never queues the operation a second time.
    const second = await restoreBackupFile(zip);
    expect(second.report.outbox).toMatchObject({ restored: 0, alreadyQueued: 1 });
    expect(await db.outbox.count()).toBe(1);
  });

  it('never resurrects a record deleted on this device and records a conflict for a newer offline edit [contract:sync.outbox.queued:sync,offline]', async () => {
    await seedProtectedSettings(device());
    const older = rec('rec_old', { rev: 2, updatedAt: '2026-11-01T08:00:00.000Z', title: 'Old edit' });
    const newer = rec('rec_new', { rev: 2, updatedAt: '2026-11-03T08:00:00.000Z', title: 'Newer edit' });
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-03T09:00:00.000Z',
        operations: [op('op_old', older), op('op_new', newer)] };
    });
    await db.records.bulkPut([
      rec('rec_old', { rev: 3, deletedAt: '2026-11-02T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z' }),
      rec('rec_new', { rev: 3, deletedAt: '2026-11-02T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z' }),
    ]);
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.outbox).toMatchObject({ restored: 0, skippedStale: 1, conflictsRecorded: 1 });
    expect((await db.records.get('rec_old'))?.deletedAt).toBeTruthy();
    expect((await db.records.get('rec_new'))?.deletedAt).toBeTruthy();
    expect(await db.outbox.count()).toBe(0);
    const conflicts = await db.syncConflicts.toArray();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ recordId: 'rec_new', resolved: false });
  });

  it('does not overwrite a newer record on the destination device', async () => {
    await seedProtectedSettings(device());
    const stale = rec('rec_x', { rev: 2, updatedAt: '2026-11-01T08:00:00.000Z', title: 'Stale offline edit' });
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_stale', stale)] };
    });
    await db.records.put(rec('rec_x', { rev: 5, updatedAt: '2026-11-04T08:00:00.000Z', title: 'Current' }));
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.outbox).toMatchObject({ restored: 0, skippedStale: 1 });
    expect((await db.records.get('rec_x'))?.title).toBe('Current');
  });

  it('keeps account and workspace isolation for pending operations [contract:sync.outbox.queued]', async () => {
    await seedProtectedSettings(device());
    const other = rec('rec_other', { ownerUserId: 'usr_someone_else' });
    const foreignWs = rec('rec_ws', { workspaceId: 'ws_not_mine' });
    const mine = rec('rec_mine');
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z',
        operations: [op('op_other', other, { originUserId: 'usr_someone_else' }), op('op_ws', foreignWs), op('op_mine', mine)] };
    });
    const { preview } = await prepareBackupRestore(asFile(backup));
    expect(preview.outbox).toMatchObject({ unauthorized: 2, newToQueue: 1 });
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.outbox).toMatchObject({ restored: 1, skippedUnauthorized: 2 });
    expect((await db.outbox.toArray()).map(o => o.opId)).toEqual(['op_mine']);
  });

  it('holds operations created for a different server until the user approves replay to the current one', async () => {
    await seedProtectedSettings(device({ signedInServerId: 'srv_replacement', lastSyncServerId: 'srv_replacement' }));
    const pending = rec('rec_p');
    const backup = await exportWith(payload => {
      payload.records = [];
      (payload.settings as Record<string, unknown>).signedInServerId = 'srv_replacement';
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_p', pending)] };
    });
    const { preview } = await prepareBackupRestore(asFile(backup));
    expect(preview.outbox?.serverMismatch).toBe(true);
    expect(preview.warnings.join(' ')).toMatch(/different sync server/);
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.outbox).toMatchObject({ restored: 1, awaitingServerConfirmation: 1 });
    expect(await countOutboxAwaitingServerConfirmation()).toBe(1);
    expect(await confirmRestoredOutboxForCurrentServer()).toBe(1);
    expect(await db.outbox.get('op_p')).toMatchObject({ requiresServerConfirmation: false, originServerId: 'srv_replacement' });
    expect(await countOutboxAwaitingServerConfirmation()).toBe(0);
  });

  it('reports missing attachment dependencies and marks present ones for upload again', async () => {
    await seedProtectedSettings(device());
    const bytes = strToU8('pending attachment');
    const present = await sha256Hex(bytes.slice().buffer);
    const missing = 'cd'.repeat(32);
    await db.blobs.put({ hash: present, mimeType: 'text/plain', name: 'p.txt', size: bytes.length, data: new Blob([bytes.slice()]), createdAt: '2026-11-01T00:00:00.000Z', synced: true } as never);
    const withBoth = rec('rec_att', { payload: { attachmentHash: present, coverBlob: `blob:${missing}` } });
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_att', withBoth)] };
    });
    const { preview } = await prepareBackupRestore(asFile(backup));
    expect(preview.outbox).toMatchObject({ missingAttachmentDeps: 1, missingAttachmentHashes: [missing] });
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.outbox?.missingAttachmentDeps).toBe(1);
    expect((await db.blobs.get(present))?.synced).toBe(false);
  });

  it('undo removes only the operations the restore added', async () => {
    await seedProtectedSettings(device());
    await db.outbox.put(op('op_local', rec('rec_local')));
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_restored', rec('rec_restored'))] };
    });
    await db.outbox.clear();
    await db.outbox.put(op('op_local', rec('rec_local')));
    await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect((await db.outbox.toArray()).map(o => o.opId).sort()).toEqual(['op_local', 'op_restored']);
    await undoLastRestore();
    expect((await db.outbox.toArray()).map(o => o.opId)).toEqual(['op_local']);
  });

  it('leaves the device unchanged when writing restored operations fails', async () => {
    await seedProtectedSettings(device());
    const backup = await exportWith(payload => {
      payload.records = [rec('rec_r')];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_r', rec('rec_r2'))] };
    });
    const before = JSON.stringify(await Promise.all([db.records.toArray(), db.outbox.toArray(), db.settings.toArray()]));
    vi.spyOn(db.outbox, 'bulkPut').mockRejectedValueOnce(new Error('database failure (simulated)'));
    await expect(restoreBackupFile(asFile(backup))).rejects.toThrow(/simulated/);
    expect(JSON.stringify(await Promise.all([db.records.toArray(), db.outbox.toArray(), db.settings.toArray()]))).toBe(before);
    expect(await getPendingRestoreJournal()).toBeNull();
  });
});

describe('Prompt 1.12 server replay safety', () => {
  let dir: string;
  let store: SyncDatabase;
  const base = rec('rec_srv', { deviceId: 'phone' });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-112-replay-'));
    store = new SyncDatabase(dir);
  });
  afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('applies a restored operation once even when it is replayed by another device', () => {
    const first = store.applyOperations('phone', [{ opId: 'op_once', recordId: base.id, operation: 'upsert', record: base, baseRev: 0 } as never]);
    expect(first.acceptedOpIds).toEqual(['op_once']);
    const revAfterFirst = store.getRecordsByIds([base.id])[0].rev;
    const replay = store.applyOperations('replacement-phone', [{ opId: 'op_once', recordId: base.id, operation: 'upsert', record: { ...base, title: 'Replayed' }, baseRev: 0 } as never]);
    expect(replay.acceptedOpIds).toEqual(['op_once']);
    expect(replay.conflicts).toEqual([]);
    const stored = store.getRecordsByIds([base.id])[0];
    expect(stored.rev).toBe(revAfterFirst);
    expect(stored.title).toBe(base.title);
  });

  it('refuses an older offline copy from the same device but always honours its deletions', () => {
    store.applyOperations('phone', [{ opId: 'c', recordId: base.id, operation: 'upsert', record: base, baseRev: 0 } as never]);
    store.applyOperations('phone', [{ opId: 'newer', recordId: base.id, operation: 'upsert', record: { ...base, rev: 3, title: 'Newer', updatedAt: '2026-11-05T00:00:00.000Z' }, baseRev: 1 } as never]);
    const late = store.applyOperations('phone', [{ opId: 'late', recordId: base.id, operation: 'upsert', record: { ...base, rev: 2, title: 'Older', updatedAt: '2026-11-02T00:00:00.000Z' }, baseRev: 1 } as never]);
    expect(late.conflicts).toHaveLength(1);
    expect(store.getRecordsByIds([base.id])[0].title).toBe('Newer');
    store.applyOperations('phone', [{ opId: 'del', recordId: base.id, operation: 'delete', record: { ...base, rev: 4, updatedAt: '2026-11-01T00:00:00.000Z', deletedAt: '2026-11-01T00:00:00.000Z' }, baseRev: 1 } as never]);
    expect(store.getRecordsByIds([base.id])[0].deletedAt).toBeTruthy();
  });
});

describe('Prompt 1.12 native state', () => {
  beforeEach(clearAll);
  afterEach(() => vi.restoreAllMocks());

  const NOW = Date.parse('2026-11-10T12:00:00.000Z');

  it('exports stopwatches from wall-clock time with laps, extras and pinned zones, and never monotonic handles', async () => {
    await seedProtectedSettings(device());
    await db.settings.put({ id: 'device-stopwatches', state: {
      swRunning: true, swStartEpochMs: Date.now() - 60_000, swBaseMs: 5_000, swLaps: [{ index: 1, splitMs: 3000, lapMs: 3000 }], swLastNotifiedStep: 0,
      extraStopwatches: [{ id: 'sw_tea', label: 'Tea', running: false, startEpochMs: null, baseMs: 180_000, laps: [] }], pinnedZones: ['Europe/Berlin'],
    } } as never);
    const section = (JSON.parse(await exportFullJsonBackup()) as { nativeState: NativeStateBackupSection }).nativeState;
    expect(section.stopwatches.primary.running).toBe(true);
    expect(section.stopwatches.primary.elapsedAtExportMs).toBeGreaterThanOrEqual(65_000);
    expect(section.stopwatches.primary.elapsedAtExportMs).toBeLessThan(75_000);
    expect(section.stopwatches.extras).toEqual([expect.objectContaining({ id: 'sw_tea', elapsedAtExportMs: 180_000, running: false })]);
    expect(section.stopwatches.pinnedZones).toEqual(['Europe/Berlin']);
    expect(JSON.stringify(section)).not.toMatch(/elapsedRealtime|PendingIntent|swStartEpochMs/);
  });

  it('reconstructs running stopwatches by wall clock, pauses stale ones and clamps a clock that moved backwards', () => {
    const section = (exportedAt: string): NativeStateBackupSection => ({
      schema: 1, exportedAt, timers: [], alarms: [], customSoundBlobHashes: [], permissionsNote: { platform: 'web', note: '' },
      stopwatches: { primary: { running: true, elapsedAtExportMs: 10_000, laps: [] }, extras: [], pinnedZones: null },
    });
    const recent = buildRestoredStopwatchDoc(section(new Date(NOW - 30_000).toISOString()), undefined, 'merge', NOW);
    expect(recent.doc.state).toMatchObject({ swRunning: true, swBaseMs: 40_000, swStartEpochMs: NOW });
    const stale = buildRestoredStopwatchDoc(section(new Date(NOW - 3 * 86_400_000).toISOString()), undefined, 'merge', NOW);
    expect(stale.doc.state).toMatchObject({ swRunning: false, swBaseMs: 10_000, swStartEpochMs: null });
    const ahead = buildRestoredStopwatchDoc(section(new Date(NOW + 3_600_000).toISOString()), undefined, 'merge', NOW);
    expect(ahead.clockSkewClamped).toBe(true);
    expect(ahead.doc.state).toMatchObject({ swRunning: true, swBaseMs: 10_000 });
  });

  it('completes expired countdowns silently, keeps paused time exactly, and clamps impossible future targets', () => {
    const timer = (payload: Record<string, unknown>) => rec('tmr', { type: 'timer', payload: { durationSec: 600, kind: 'countdown', ...payload } });
    const expired = sanitizeRestoredTimerRecord(timer({ targetEndMs: NOW - 1 }), NOW);
    expect(expired.disposition).toBe('expired_done');
    expect(expired.record).toMatchObject({ status: 'done', payload: { targetEndMs: null, expiredDuringRestore: true } });
    const paused = sanitizeRestoredTimerRecord(timer({ targetEndMs: null, remainingSecWhenPaused: 123 }), NOW);
    expect(paused).toMatchObject({ disposition: 'paused_preserved', record: { payload: { remainingSecWhenPaused: 123 } } });
    const running = sanitizeRestoredTimerRecord(timer({ targetEndMs: NOW + 90_000 }), NOW);
    expect(running).toMatchObject({ disposition: 'future_running', record: { payload: { targetEndMs: NOW + 90_000, remainingSecWhenPaused: 90 } } });
    const skewed = sanitizeRestoredTimerRecord(timer({ targetEndMs: NOW + 86_400_000 }), NOW);
    expect(skewed).toMatchObject({ disposition: 'clamped_running', record: { payload: { targetEndMs: NOW + 600_000 } } });
  });

  it('restores timers and alarms without replaying stale or deleted alerts and reconciles native schedules once', async () => {
    await seedProtectedSettings(device());
    const reconcile = vi.spyOn(alarmAuthority, 'reconcileAlarms');
    const schedule = vi.spyOn(alarmAuthority, 'scheduleManagedTimer').mockResolvedValue(undefined as never);
    const now = Date.now();
    const backup = await exportWith(payload => {
      payload.records = [
        rec('tmr_expired', { type: 'timer', payload: { durationSec: 300, kind: 'countdown', targetEndMs: now - 5_000 } }),
        rec('tmr_paused', { type: 'timer', payload: { durationSec: 300, kind: 'countdown', targetEndMs: null, remainingSecWhenPaused: 77 } }),
        rec('tmr_running', { type: 'timer', payload: { durationSec: 300, kind: 'countdown', targetEndMs: now + 120_000 } }),
        rec('alm_deleted_here', { type: 'alarm', payload: { time: '07:00', enabled: true, scheduleType: 'recurring', repeatDays: [1, 2, 3] } }),
        rec('alm_new', { type: 'alarm', payload: { time: '06:30', enabled: true, scheduleType: 'recurring', repeatDays: [1, 2, 3, 4, 5] } }),
      ];
    });
    await db.records.put(rec('alm_deleted_here', { type: 'alarm', rev: 4, deletedAt: '2026-11-05T00:00:00.000Z', updatedAt: '2026-11-05T00:00:00.000Z',
      payload: { time: '07:00', enabled: false, scheduleType: 'recurring', repeatDays: [1, 2, 3] } }));
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['records'] });
    expect(report.ok).toBe(true);
    expect(await db.records.get('tmr_expired')).toMatchObject({ status: 'done' });
    expect((await db.records.get('tmr_paused'))?.payload).toMatchObject({ remainingSecWhenPaused: 77, targetEndMs: null });
    expect((await db.records.get('alm_deleted_here'))?.deletedAt).toBeTruthy();
    expect((await db.records.get('alm_new'))?.payload).toMatchObject({ enabled: false });
    expect(report.nativeState).toMatchObject({ expiredTimersMarkedDone: 1, pausedTimersPreserved: 1, alarmsReconciled: true, enabledAlarmsAfterRestore: 0 });
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(schedule.mock.calls.map(call => call[0].timerId)).not.toContain('tmr_expired');
  });

  it('reports a native scheduling failure without marking the planner restore as lost', async () => {
    await seedProtectedSettings(device());
    vi.spyOn(alarmAuthority, 'reconcileAlarms').mockRejectedValueOnce(new Error('AlarmManager unavailable (simulated)'));
    const backup = await exportWith(payload => {
      payload.records = [rec('alm_x', { type: 'alarm', payload: { time: '06:00', enabled: true, scheduleType: 'recurring', repeatDays: [1] } })];
    });
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['records'] });
    expect(report.nativeState?.alarmsReconciled).toBe(false);
    expect(report.warnings.join(' ')).toMatch(/retry on next launch/);
    expect(await db.records.get('alm_x')).toBeTruthy();
  });

  it('warns when an imported alarm sound is not in the backup', async () => {
    await seedProtectedSettings(device());
    const missing = 'ef'.repeat(32);
    const backup = await exportWith(payload => {
      payload.records = [rec('alm_sound', { type: 'alarm', payload: { time: '06:00', enabled: true, scheduleType: 'recurring', repeatDays: [1], ringtone: `blob:${missing}` } })];
      payload.nativeState = { schema: 1, exportedAt: new Date().toISOString(), stopwatches: { primary: { running: false, elapsedAtExportMs: 0, laps: [] }, extras: [], pinnedZones: null },
        timers: [], alarms: [], customSoundBlobHashes: [missing], permissionsNote: { platform: 'android', note: '' } };
    });
    const { preview } = await prepareBackupRestore(asFile(backup));
    expect(preview.nativeState).toMatchObject({ customSoundBlobCount: 1, missingCustomSoundBlobCount: 1 });
    expect(preview.warnings.join(' ')).toMatch(/custom alarm\/timer sound/);
  });
});

describe('Prompt 1.12 backup verification and interrupted restore', () => {
  beforeEach(clearAll);
  afterEach(() => vi.restoreAllMocks());

  it('verifies a backup without changing data and records the verification separately from creation', async () => {
    await seedProtectedSettings(device());
    await db.records.put(rec('rec_v'));
    const zip = await exportFullZipBackup();
    const before = JSON.stringify(await db.records.toArray());
    const result = await verifyBackupArchive(zip);
    expect(result).toMatchObject({ ok: true, fileKind: 'zip', dataDigestVerified: true, recordCount: 1, problems: [] });
    expect(JSON.stringify(await db.records.toArray())).toBe(before);
    const prefs = await getDevicePrefs();
    expect(prefs.lastVerifiedBackupAt).toBe(result.verifiedAt);
  });

  it('rejects corrupted data, invalid attachment hashes and duplicate archive entries', async () => {
    await seedProtectedSettings(device());
    const { hash } = await storeBlob(new Blob([strToU8('attachment body').slice()], { type: 'text/plain' }), 'a.txt');
    await db.records.put(rec('rec_c', { payload: { attachmentHash: hash } }));
    const files = unzipSync(new Uint8Array(await blobToArrayBuffer(await exportFullZipBackup())));

    const tampered = { ...files, 'dayplana-data.json': strToU8(new TextDecoder().decode(files['dayplana-data.json']).replace('Task rec_c', 'Task rec_C')) };
    await expect(verifyBackupArchive(asFile(zipSync(tampered)))).rejects.toBeInstanceOf(RestoreError);

    const damaged = { ...files, [`blobs/${hash}`]: strToU8('different bytes') };
    const damagedResult = await verifyBackupArchive(asFile(zipSync(damaged)));
    expect(damagedResult.ok).toBe(false);
    expect(damagedResult.problems.join(' ')).toMatch(/checksum or size/);

    const missing = { ...files };
    delete missing[`blobs/${hash}`];
    const missingResult = await verifyBackupArchive(asFile(zipSync(missing)));
    expect(missingResult.ok).toBe(false);
    expect(missingResult.problems.join(' ')).toMatch(/missing/);

    // A second entry renamed to collide with the data file must be refused before extraction.
    const twin = zipSync({ 'dayplana-data.json': files['dayplana-data.json'], 'dayplana-data.jsoX': strToU8('{}'), 'manifest.json': files['manifest.json'] });
    const marker = strToU8('dayplana-data.jsoX');
    for (let i = 0; i <= twin.length - marker.length; i++) {
      if (marker.every((byte, j) => twin[i + j] === byte)) twin[i + marker.length - 1] = 'n'.charCodeAt(0);
    }
    await expect(prepareBackupRestore(asFile(twin))).rejects.toMatchObject({ code: 'DUPLICATE_ZIP_ENTRY' });
  });

  it('keeps an interrupted multi-store restore recoverable instead of reporting success or resetting the app', async () => {
    await seedProtectedSettings(device());
    const musicBackup = await import('../src/core/musicBackup');
    vi.spyOn(musicBackup, 'applyMusicBackupSection').mockRejectedValueOnce(new Error('music database interrupted (simulated)'));
    const backup = await exportWith(payload => {
      payload.records = [rec('rec_j')];
      payload.musicData = { schema: 1, exportedAt: '2026-11-01T00:00:00.000Z', accountScope: null, listeningEvents: [{ id: 'ev1', profileScope: 'local', serverId: 's', trackId: 't', startedAt: '2026-11-01T00:00:00.000Z', endedAt: '2026-11-01T00:03:00.000Z', dateIso: '2026-11-01', durationSec: 180, listenedSec: 180, outcome: 'completed', deviceId: 'dev_phone_112' }], ratings: [], deviceRatings: [], meta: [] };
    });
    const prepared = await prepareBackupRestore(asFile(backup));
    if (!prepared.preview.categories.find(c => c.id === 'music_data')?.available) {
      // The fixture must exercise the second store; fail loudly if the music section was not recognised.
      throw new Error('music section fixture was not accepted');
    }
    await expect(restoreBackupFile(asFile(backup), { categories: ['records', 'music_data'] })).rejects.toThrow(/simulated/);
    const journal = await getPendingRestoreJournal();
    expect(journal).toMatchObject({ phase: 'failed', completedSteps: ['planner_commit'] });
    expect(journal?.lastError).toMatch(/simulated/);
    expect((await getOrInitSettings()).onboardingCompleted).toBe(true);
    expect(await db.records.get('rec_j')).toBeTruthy();

    await undoLastRestore();
    expect(await getPendingRestoreJournal()).toBeNull();
    expect((await db.records.get('rec_j'))?.deletedAt).toBeTruthy();
    await clearRestoreJournal();
  });

  it('never reports a restore that does not read back as successful', async () => {
    await seedProtectedSettings(device());
    const backup = await exportWith(payload => {
      payload.records = [];
      payload.pendingOutbox = { schema: 1, originServerId: 'srv_home', originUserId: 'usr_owner', exportedAt: '2026-11-01T09:00:00.000Z', operations: [op('op_rb', rec('rec_rb'))] };
    });
    const realBulkGet = db.outbox.bulkGet.bind(db.outbox);
    vi.spyOn(db.outbox, 'bulkGet').mockImplementation(((keys: string[]) => realBulkGet(keys).then(rows =>
      keys.includes('op_rb') && rows.some(Boolean) ? rows.map(() => undefined) : rows)) as never);
    const { report } = await restoreBackupFile(asFile(backup), { categories: ['outbox'] });
    expect(report.ok).toBe(false);
    expect(report.verificationProblems.join(' ')).toMatch(/did not read back/);
    expect(await getPendingRestoreJournal()).toBeNull();
    expect((await getDevicePrefs()).lastRestoreVerified).toBe(false);
  });
});
