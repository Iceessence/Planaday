// Prompt 2.0 (KI-114-1): restored alarm changes on the device itself. Native scheduling stays quiet while a change is
// held, follows the decision, survives a reboot without a second schedule, never replays an old snooze or a passed
// one-time alarm, and the review panel drives the choices. A fake Android alarm ledger stands in for the platform.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetAlarmAuthorityForTests, alarmIneligibility, reconcileAlarms, startAlarmAuthority } from '../src/core/alarmAuthority';
import { audioCoordinator } from '../src/core/audioCoordinator';
import { exportFullJsonBackup } from '../src/core/backup';
import { db, getOrInitSettings } from '../src/core/db';
import { createRecord, updateRecord } from '../src/core/repository';
import { restoreBackupFile } from '../src/core/restore';
import { alarmRecoveryReceiptId, listAlarmRecoveries, reviewRecoveredAlarm } from '../src/core/alarmRecovery';
import { AppProvider, useApp } from '../src/core/AppContext';
import { AlarmRecoveryPanel } from '../src/components/Settings/RecoveryPanels';
import { stopSyncDaemon } from '../src/core/sync';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

let android: FakeAndroidAlarms;

const daily = (extra: Record<string, unknown> = {}) => ({
  time: '06:45', profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
  snoozeMin: 9, maxSnoozes: 3, skipNext: false, ...extra,
});

async function wipeDeviceKeepingSettings() {
  await Promise.all(db.tables.filter(table => table.name !== 'settings').map(table => table.clear()));
}

/** A backup whose only unsent change is `change` to a new alarm, then a device that lost everything but its settings. */
async function restoredHold(initial: Record<string, unknown>, change: Record<string, unknown>) {
  const alarm = await createRecord('alarm', 'Morning', daily(initial));
  await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, ...change } }));
  const backup = await exportFullJsonBackup();
  await wipeDeviceKeepingSettings();
  await reconcileAlarms();
  const { report } = await restoreBackupFile(new Blob([backup]), { categories: ['records', 'outbox'] });
  expect(report.outbox?.awaitingAlarmReview).toBe(1);
  const [op] = await listAlarmRecoveries();
  return { alarmId: alarm.id, opId: op.opId, backup };
}

beforeEach(async () => {
  await Promise.all(db.tables.map(table => table.clear()));
  __resetAlarmAuthorityForTests();
  startAlarmAuthority();
  audioCoordinator.__resetForTests();
  android = new FakeAndroidAlarms();
  android.install();
  const settings = await getOrInitSettings();
  await db.settings.put({
    ...settings, onboardingCompleted: true, operatingMode: 'offline-phone', notificationsEnabled: true,
    notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true },
  });
});

afterEach(() => {
  stopSyncDaemon();
  android.uninstall();
  __resetAlarmAuthorityForTests();
  vi.restoreAllMocks();
});

describe('Prompt 2.0 KI-114-1 on the device', () => {
  it('schedules nothing while held, schedules the approved alarm once, and keeps exactly one schedule after a reboot', async () => {
    const { alarmId, opId } = await restoredHold({ enabled: false }, { enabled: true });
    const settings = await getOrInitSettings();
    await reconcileAlarms();
    expect(alarmIneligibility(await db.records.get(alarmId), settings)).toBe('disabled');
    expect(android.wouldAlert(alarmId)).toBe(false);

    await reviewRecoveredAlarm(opId, 'original');
    const applied = await db.records.get(alarmId);
    expect((applied?.payload as { enabled?: boolean }).enabled).toBe(true);
    expect(applied?.rev).toBe(3);
    expect((await db.syncConflicts.get(alarmRecoveryReceiptId(opId)))?.alarmRecoveryReceipt).toBe('applied');
    await reconcileAlarms();
    expect(android.isArmed(alarmId)).toBe(true);
    expect(android.audibleSchedulers(alarmId)).toBe(1);

    // Reboot: the alarm authority starts again from stored state.
    __resetAlarmAuthorityForTests();
    startAlarmAuthority();
    await reconcileAlarms();
    await reconcileAlarms();
    expect(android.isArmed(alarmId)).toBe(true);
    expect(android.audibleSchedulers(alarmId)).toBe(1);
  });

  it('restoring switched off keeps the restored settings and schedules nothing', async () => {
    const { alarmId, opId } = await restoredHold({ enabled: false }, { enabled: true, time: '05:05' });
    await reviewRecoveredAlarm(opId, 'disabled');
    expect((await db.records.get(alarmId))?.payload).toMatchObject({ enabled: false, time: '05:05' });
    await reconcileAlarms();
    expect(android.wouldAlert(alarmId)).toBe(false);
    expect(await db.outbox.count()).toBe(0);
  });

  it('never replays an old snooze or ring from the backup', async () => {
    const { alarmId, opId } = await restoredHold({ enabled: false },
      { enabled: true, snoozedUntilMs: Date.now() + 5 * 60_000, snoozeCount: 1, ringingSinceMs: Date.now() - 30_000 });
    const held = await db.records.get(alarmId);
    expect(held?.payload).not.toHaveProperty('snoozedUntilMs');
    await reconcileAlarms();
    expect(android.hasSnooze(alarmId)).toBe(false);
    await reviewRecoveredAlarm(opId, 'original');
    const applied = await db.records.get(alarmId);
    for (const key of ['snoozedUntilMs', 'snoozeCount', 'ringingSinceMs']) expect(applied?.payload).not.toHaveProperty(key);
    await reconcileAlarms();
    expect(android.hasSnooze(alarmId)).toBe(false);
    expect(android.isArmed(alarmId)).toBe(true);
  });

  it('a one-time alarm whose time has passed cannot be restored switched on', async () => {
    const day = new Date(Date.now() - 86_400_000);
    const yesterday = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const { alarmId, opId } = await restoredHold({ enabled: false, scheduleType: 'once', repeatDays: [] },
      { enabled: true, scheduleType: 'once', scheduleDate: yesterday });
    await expect(reviewRecoveredAlarm(opId, 'original')).rejects.toThrow(/no future time/);
    expect(await db.outbox.count()).toBe(1);
    await reviewRecoveredAlarm(opId, 'disabled');
    await reconcileAlarms();
    expect(android.wouldAlert(alarmId)).toBe(false);
  });

  it('does not let a newer change made on this device after the backup be overwritten by the restore', async () => {
    const alarm = await createRecord('alarm', 'Morning', daily({ enabled: false }));
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: true } }));
    const backup = await exportFullJsonBackup();
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, time: '09:00' } }));
    const { report } = await restoreBackupFile(new Blob([backup]), { categories: ['records', 'outbox'] });
    expect(report.outbox?.awaitingAlarmReview ?? 0).toBe(0);
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ time: '09:00' });
    expect(await listAlarmRecoveries()).toHaveLength(0);
  });

  it('the review panel shows the held change and applies the chosen action', async () => {
    const { alarmId } = await restoredHold({ enabled: false }, { enabled: true, time: '06:20' });
    function ReadyGate({ children }: { children: React.ReactNode }) {
      const { ready } = useApp();
      return ready ? <>{children}</> : null;
    }
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<AppProvider><ReadyGate><AlarmRecoveryPanel /></ReadyGate></AppProvider>);
      });
      for (let i = 0; i < 40 && !container.textContent?.includes('Restored alarm changes (1)'); i++) {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      }
      expect(container.textContent).toContain('Restored alarm changes (1)');
      expect(container.textContent).toContain('In the backup: 06:20');
      expect(container.textContent).toContain('Held: waiting for your decision');
      const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent === 'Restore switched off')!;
      await act(async () => { button.click(); });
      for (let i = 0; i < 40 && container.querySelector('[data-testid="alarm-recovery-panel"]'); i++) {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      }
      expect(await db.outbox.count()).toBe(0);
      expect((await db.records.get(alarmId))?.payload).toMatchObject({ enabled: false, time: '06:20' });
      expect(container.querySelector('[data-testid="alarm-recovery-panel"]')).toBeNull();
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
