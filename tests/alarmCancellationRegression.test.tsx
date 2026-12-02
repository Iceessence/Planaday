// ALARM-CANCEL-001. These cases describe the owner's report and the closely related failure paths.
// They drive the real provider, repository, backup importer and server store against a fake Android scheduler.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider } from '../src/core/AppContext';
import { startAlarmAuthority } from '../src/core/alarmAuthority';
import { audioCoordinator } from '../src/core/audioCoordinator';
import { exportFullJsonBackup, importJsonBackup } from '../src/core/backup';
import { restoreBackupFile } from '../src/core/restore';
import { db, getOrInitSettings } from '../src/core/db';
import { __resetNativeNotificationChannelStateForTests } from '../src/core/nativeAlarms';
import { createRecord, restoreFromTrash, softDeleteRecord, updateRecord } from '../src/core/repository';
import { ServerAlarmScheduler } from '../server/alarmScheduler';
import { SyncDatabase } from '../server/db';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let android: FakeAndroidAlarms;

async function settle(ms = 400) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
}

async function waitUntil(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await settle(50);
  }
  expect(await check(), what).toBe(true);
}

async function mountPlanner() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<AppProvider><span>planner</span></AppProvider>); });
  await settle();
}

const inTwoHours = () => {
  const date = new Date(Date.now() + 2 * 3600_000);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const daily = (extra: Record<string, unknown> = {}) => ({
  time: inTwoHours(), profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
  snoozeMin: 9, maxSnoozes: 3, skipNext: false, ...extra,
});

describe('ALARM-CANCEL-001 deleted and disabled alarms', { timeout: 20_000 }, () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    __resetNativeNotificationChannelStateForTests();
    audioCoordinator.__resetForTests();
    startAlarmAuthority();
    android = new FakeAndroidAlarms();
    android.install();
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true } });
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    host?.remove();
    root = null;
    host = null;
    android.uninstall();
    vi.restoreAllMocks();
  });

  it('cancels the Android schedule when an alarm moves to trash, and keeps an unrelated alarm', async () => {
    const removed = await createRecord('alarm', 'Disposable alarm', daily());
    const kept = await createRecord('alarm', 'Keep this alarm', daily());
    await mountPlanner();
    await waitUntil('both armed', () => android.isArmed(removed.id) && android.isArmed(kept.id));
    await softDeleteRecord(removed.id);
    await waitUntil('cancelled', () => !android.isArmed(removed.id));
    expect((await db.records.get(removed.id))?.deletedAt).toBeTruthy();
    expect(android.isArmed(kept.id)).toBe(true);
    expect(android.wouldAlert(removed.id)).toBe(false);
  });

  it('cancels when alarm notifications are turned off and restores valid alarms when turned on', async () => {
    const alarm = await createRecord('alarm', 'Daily', daily());
    await mountPlanner();
    await waitUntil('armed', () => android.isArmed(alarm.id));
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, notificationPrefs: { ...settings.notificationPrefs, notifyAlarms: false } });
    await waitUntil('cancelled', () => !android.wouldAlert(alarm.id));
    await db.settings.put({ ...settings, notificationPrefs: { ...settings.notificationPrefs, notifyAlarms: true } });
    await waitUntil('armed', () => android.isArmed(alarm.id));
  });

  it('cancels a pending snooze together with its alarm', async () => {
    const alarm = await createRecord('alarm', 'Snoozed', daily());
    await mountPlanner();
    await waitUntil('armed', () => android.isArmed(alarm.id));
    await android.ringAndSnooze(alarm.id);
    await settle();
    expect(android.hasSnooze(alarm.id)).toBe(true);
    await softDeleteRecord(alarm.id);
    await waitUntil('cancelled', () => !android.hasSnooze(alarm.id));
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('keeps alarms armed when only the visible view scope changes', async () => {
    const alarm = await createRecord('alarm', 'Personal', daily());
    await mountPlanner();
    await waitUntil('armed', () => android.isArmed(alarm.id));
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, activeViewScope: 'shared' });
    await settle(700);
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('uses one audible authority per occurrence', async () => {
    const alarm = await createRecord('alarm', 'Single', daily());
    await mountPlanner();
    await waitUntil('armed', () => android.isArmed(alarm.id));
    expect(android.audibleSchedulers(alarm.id)).toBe(1);
  });

  it('clears orphaned schedules left by earlier versions', async () => {
    const trashed = await createRecord('alarm', 'Old orphan', daily());
    await softDeleteRecord(trashed.id);
    android.seedLegacy(trashed.id, Date.now() + 3600_000);
    await mountPlanner();
    await waitUntil('cancelled', () => !android.wouldAlert(trashed.id));
  });

  it('restores a trashed alarm disabled until the user enables it', async () => {
    const alarm = await createRecord('alarm', 'Restored', daily());
    await mountPlanner();
    await softDeleteRecord(alarm.id);
    await restoreFromTrash(alarm.id);
    const restored = await db.records.get(alarm.id);
    expect(restored?.deletedAt).toBeNull();
    expect((restored?.payload as { enabled: boolean }).enabled).toBe(false);
    await settle(700);
    expect(android.wouldAlert(alarm.id)).toBe(false);
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: true } }));
    await waitUntil('armed', () => android.isArmed(alarm.id));
  });

  it('never activates alarms from a restored backup', async () => {
    const deleted = await createRecord('alarm', 'Deleted later', daily());
    const still = await createRecord('alarm', 'Still enabled', daily());
    const backup = await exportFullJsonBackup();
    await softDeleteRecord(deleted.id);
    // Prompt 1.6 intentionally changed the default: a merge restore keeps the newer local deletion instead of
    // overwriting it with the older backup copy. An explicit "replace" restore brings it back switched off.
    await importJsonBackup(backup);
    expect((await db.records.get(deleted.id))?.deletedAt).toBeTruthy();
    expect((await db.records.get(still.id))?.payload).toMatchObject({ enabled: true });
    await restoreBackupFile(new Blob([backup]), { mode: 'replace', categories: ['records'] });
    expect(await db.records.get(deleted.id)).toMatchObject({ deletedAt: null, payload: { enabled: false } });
    expect((await db.records.get(still.id))?.payload).toMatchObject({ enabled: true });
  });

  describe('server', () => {
    const base = { id: 'alar_server', recordId: 'alar_server', workspaceId: 'ws_personal', type: 'alarm', title: 'Alarm', status: 'active', rev: 1,
      deviceId: 'phone', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z', deletedAt: null as string | null, payload: daily() };
    const op = (opId: string, record: Record<string, unknown>, baseRev: number) =>
      ({ opId, recordId: base.id, operation: 'upsert', record, baseRev }) as never;
    let dir: string;
    let store: SyncDatabase;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planaday-alarm-cancel-'));
      store = new SyncDatabase(dir);
      store.applyOperations('phone', [op('create', base, 0)]);
    });
    afterEach(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });

    it('does not let a delayed push resurrect a deleted or disabled alarm', () => {
      store.applyOperations('phone', [op('delete', { ...base, rev: 3, updatedAt: '2026-12-01T09:00:00.000Z', deletedAt: '2026-12-01T09:00:00.000Z' }, 1)]);
      const late = store.applyOperations('phone', [op('late-edit', { ...base, rev: 2, updatedAt: '2026-12-01T08:30:00.000Z' }, 1)]);
      expect(late.conflicts).toHaveLength(1);
      expect(store.getActiveRecordsByType('alarm')).toEqual([]);
    });

    it('still accepts legitimate later changes from the same device, including a restore and a deletion', () => {
      store.applyOperations('phone', [op('off', { ...base, rev: 5, updatedAt: '2026-12-01T09:00:00.000Z', payload: daily({ enabled: false }) }, 1)]);
      expect(store.applyOperations('phone', [op('on', { ...base, rev: 6, updatedAt: '2026-12-01T09:05:00.000Z' }, 2)]).conflicts).toEqual([]);
      expect(store.getActiveRecordsByType('alarm')[0].payload).toMatchObject({ enabled: true });
      store.applyOperations('phone', [op('clock-back-delete', { ...base, rev: 7, updatedAt: '2026-12-01T07:00:00.000Z', deletedAt: '2026-12-01T07:00:00.000Z' }, 2)]);
      expect(store.getActiveRecordsByType('alarm')).toEqual([]);
    });

    it('does not push for an alarm that is deleted while an earlier push is in progress', async () => {
      const at = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
      for (const id of ['alar_first', 'alar_second']) store.applyOperations('phone', [{ ...(op(id, { ...base, id, payload: daily({ time: at }) }, 0) as object), recordId: id } as never]);
      const scheduler = new ServerAlarmScheduler(store, vi.fn());
      scheduler.setConfig({ ntfyPushUrl: 'https://push.invalid/topic', timeZone: 'UTC', notifyEvents: false, notifyChores: false, notifyTimers: false });
      const sent: string[] = [];
      (scheduler as unknown as { sendPush: (title: string) => Promise<void> }).sendPush = async title => {
        sent.push(title);
        const other = store.getActiveRecordsByType('alarm').find(item => item.id === 'alar_second');
        if (other) store.applyOperations('phone', [{ ...(op('remove-second', { ...other, rev: 9, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, 1) as object), recordId: 'alar_second' } as never]);
      };
      await scheduler.tick();
      expect(sent).toHaveLength(1);
    });
  });
});
