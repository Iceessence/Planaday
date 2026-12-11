import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { alarmRingingLimitMs, mergeMissedAlarmOccurrences } from '../server/alarmOccurrenceState';
import { SyncDatabase } from '../server/db';
import { startAlarmDeadline } from '../src/core/alarmDeadline';
import { claimLocalAlarm, confirmLocalAlarmDelivery, initializeAlarmObservation, persistMissedAlarm, recoverOverdueAlarms } from '../src/core/alarmRuntime';
import { alarmScheduleRevision, computeNextAlarmTrigger, isCompletedOnce, parseLocalDateIso } from '../src/core/alarmSchedule';
import { db } from '../src/core/db';
import { createRecord } from '../src/core/repository';

const date = new Date(2026, 11, 11, 8, 0);
const atMs = date.getTime();
const key = `${parseLocalDateIso(date)}T08:00`;
const recurring = { enabled: true, scheduleType: 'recurring', time: '08:00' };
const occurrence = { key, atMs, revision: alarmScheduleRevision(recurring) };

describe('A8 alarm occurrence recovery', () => {
  beforeEach(async () => { await Promise.all(db.tables.map(table => table.clear())); });

  it('honors inheritance, explicit unlimited and all supported durations [contract:alarm.ringing.lifecycle:validation]', () => {
    expect(alarmRingingLimitMs(undefined, undefined)).toBe(0);
    expect(alarmRingingLimitMs({ minutes: null, changedAtMs: atMs }, 5)).toBe(300_000);
    expect(alarmRingingLimitMs({ minutes: 0, changedAtMs: atMs }, 5)).toBe(0);
    for (const minutes of [1, 2, 5, 10, 15, 30, 60]) expect(alarmRingingLimitMs(undefined, minutes)).toBe(minutes * 60_000);
  });

  it('owns one elapsed deadline across repeated resume and clears its timer [contract:alarm.ringing.lifecycle:behavior]', () => {
    let time = 0;
    const scheduled = new Set<() => void>();
    const alarmStopped = vi.fn();
    const deadline = startAlarmDeadline(60_000, alarmStopped, {
      now: () => time,
      schedule: callback => { scheduled.add(callback); return () => { scheduled.delete(callback); }; },
    });
    time = 59_999;
    for (let i = 0; i < 100; i += 1) deadline.check();
    expect(alarmStopped).not.toHaveBeenCalled();
    expect(scheduled.size).toBe(1);
    time = 60_000;
    [...scheduled][0]();
    deadline.check();
    expect(alarmStopped).toHaveBeenCalledTimes(1);
    expect(scheduled.size).toBe(0);
  });

  it('claims an occurrence once across competing windows and restart [contract:alarm.ringing.lifecycle:behavior]', async () => {
    expect((await Promise.all(Array.from({ length: 8 }, () => claimLocalAlarm('alarm-a', occurrence, atMs)))).filter(Boolean)).toHaveLength(1);
    const nextSession = await claimLocalAlarm('alarm-a', occurrence, atMs + 15_000);
    expect(nextSession).toBe(false);
    expect(await claimLocalAlarm('alarm-b', occurrence, atMs)).toBe(true);
  });

  it('persists expiry exactly once, preserves recurrence and consumes a one-time alarm [contract:alarm.ringing.lifecycle:behavior]', async () => {
    const alarm = await createRecord('alarm', 'Early fixture', recurring);
    expect(await persistMissedAlarm(alarm.id, occurrence, 'duration_expired')).toBe(true);
    expect(await persistMissedAlarm(alarm.id, occurrence, 'overdue')).toBe(false);
    const stored = (await db.records.get(alarm.id))!;
    expect(stored.payload).toMatchObject({ enabled: true, missedOccurrencesV1: [{ key, atMs, reason: 'duration_expired' }] });
    expect(computeNextAlarmTrigger(stored.payload, new Date(atMs - 1))?.nextFireMs).toBeGreaterThan(atMs);

    const once = await createRecord('alarm', 'One-time fixture', { ...recurring, scheduleType: 'once', scheduleDate: parseLocalDateIso(date) });
    expect(await persistMissedAlarm(once.id, { ...occurrence, revision: alarmScheduleRevision(once.payload) }, 'overdue')).toBe(true);
    const ended = (await db.records.get(once.id))!;
    expect(isCompletedOnce(ended.payload, atMs + 180_000)).toBe(true);
    expect(computeNextAlarmTrigger(ended.payload, new Date(atMs + 180_000))).toBeNull();
  });

  it('recovers an eligible overdue occurrence without inventing history or reviving a delivered alarm [contract:alarm.ringing.lifecycle:offline]', async () => {
    const missed = await createRecord('alarm', 'Missed fixture', recurring);
    const delivered = await createRecord('alarm', 'Delivered fixture', recurring);
    const records = [missed, delivered].map(record => ({ ...record, createdAt: new Date(atMs - 3_600_000).toISOString() }));
    await initializeAlarmObservation(atMs - 3_600_000);
    await claimLocalAlarm(delivered.id, occurrence, atMs);
    await confirmLocalAlarmDelivery(delivered.id, occurrence);
    await recoverOverdueAlarms(records, atMs + 60_000);
    expect((await db.records.get(missed.id))?.payload.missedOccurrencesV1).toBeUndefined();
    await recoverOverdueAlarms(records, atMs + 301_000);
    await recoverOverdueAlarms(records, atMs + 360_000);
    expect((await db.records.get(missed.id))?.payload.missedOccurrencesV1).toEqual([{ key, atMs, reason: 'overdue' }]);
    expect((await db.records.get(delivered.id))?.payload.missedOccurrencesV1).toBeUndefined();
  });

  it('retains additive fields when an older client submits a current revision [contract:alarm.ringing.lifecycle:sync]', () => {
    const folder = mkdtempSync(join(tmpdir(), 'planaday-a8-alarm-sync-'));
    const store = new SyncDatabase(folder);
    try {
      const stamp = date.toISOString();
      const base = { id: 'alarm-a', workspaceId: 'test-workspace', type: 'alarm', title: 'Alarm', status: 'active', createdAt: stamp, updatedAt: stamp, deletedAt: null, rev: 1, deviceId: 'new' };
      const payload = { ...recurring, ringingLimitV1: { minutes: 5, changedAtMs: atMs }, missedOccurrencesV1: [{ key, atMs, reason: 'duration_expired' }] };
      const updated = store.applyOperations('new', [{ opId: 'new-write', recordId: base.id, baseRev: 0, operation: 'upsert', record: { ...base, payload } }]);
      const accepted = store.getRecordById(base.id)!;
      expect(updated.acceptedOpIds).toEqual(['new-write']);
      const older = store.applyOperations('older', [{ opId: 'legacy-write', recordId: base.id, baseRev: accepted.rev, operation: 'upsert', record: { ...base, title: 'Edited from older app', payload: recurring } }]);
      expect(older.acceptedOpIds).toEqual(['legacy-write']);
      expect(store.getRecordById(base.id)).toMatchObject({ title: 'Edited from older app', payload });
      expect(mergeMissedAlarmOccurrences([{ key, atMs, reason: 'overdue' }], payload.missedOccurrencesV1)).toEqual(payload.missedOccurrencesV1);
    } finally {
      store.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
