// ALARM-CANCEL-001. Failure, race, multi-device and lifecycle cases for the alarm authority.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../src/core/AppContext';
import {
  __resetAlarmAuthorityForTests, alarmIneligibility, canAlarmRingNow, getAlarmDiagnostics, reconcileAlarms, startAlarmAuthority,
} from '../src/core/alarmAuthority';
import { alarmScheduleRevision, computeUpcomingAlarmOccurrences, isCompletedOnce, quietRestoredAlarm } from '../src/core/alarmSchedule';
import { audioCoordinator } from '../src/core/audioCoordinator';
import { db, getOrInitSettings } from '../src/core/db';
import {
  batchApplyChanges, createRecord, performRedo, performUndo, permanentlyDeleteRecord, softDeleteRecord, updateRecord,
} from '../src/core/repository';
import { mergeRecordsSafely } from '../src/core/sync';
import type { LifeRecord } from '../src/core/types';
import { TimeSuiteView } from '../src/modules/time/TimeSuiteView';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

let android: FakeAndroidAlarms;
let root: Root | null = null;

const clock = (offsetMs: number) => {
  const date = new Date(Date.now() + offsetMs);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const daily = (extra: Record<string, unknown> = {}) => ({
  time: clock(2 * 3600_000), profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
  snoozeMin: 9, maxSnoozes: 3, skipNext: false, ...extra,
});
const settle = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
const setEnabled = (id: string, enabled: boolean) =>
  updateRecord(id, current => ({ ...current, payload: { ...current.payload, enabled } }));

beforeEach(async () => {
  await Promise.all(db.tables.map(table => table.clear()));
  __resetAlarmAuthorityForTests();
  startAlarmAuthority();
  audioCoordinator.__resetForTests();
  android = new FakeAndroidAlarms();
  android.install();
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, notificationsEnabled: true,
    notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true } });
});

afterEach(async () => {
  if (root) await act(async () => { root!.unmount(); });
  root = null;
  android.uninstall();
  __resetAlarmAuthorityForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('cancellation paths without the planner screen', () => {
  it.each([
    ['trash', (id: string) => softDeleteRecord(id)],
    ['switch off', (id: string) => setEnabled(id, false)],
    ['archive', (id: string) => updateRecord(id, { status: 'archived' })],
    ['bulk trash', async (id: string) => batchApplyChanges('Trash several', async () => {
      const before = (await db.records.get(id))!;
      return [{ recordId: id, before, after: { ...before, deletedAt: new Date().toISOString(), rev: before.rev + 1 } }];
    })],
  ] as Array<[string, (id: string) => Promise<unknown>]>)('%s silences the alarm before the action returns', async (_name, cancel) => {
    const alarm = await createRecord('alarm', 'Disposable', daily());
    const other = await createRecord('alarm', 'Other', daily());
    await reconcileAlarms();
    expect(android.isArmed(alarm.id)).toBe(true);
    await cancel(alarm.id);
    expect(android.wouldAlert(alarm.id)).toBe(false);
    expect(android.isArmed(other.id)).toBe(true);
  });

  it('permanent deletion is silent and repeating it is harmless', async () => {
    const alarm = await createRecord('alarm', 'Gone', daily());
    await reconcileAlarms();
    await softDeleteRecord(alarm.id);
    await permanentlyDeleteRecord(alarm.id);
    await expect(permanentlyDeleteRecord(alarm.id)).rejects.toThrow();
    await reconcileAlarms();
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('follows undo and redo of a deletion', async () => {
    const alarm = await createRecord('alarm', 'Undo', daily());
    await reconcileAlarms();
    await softDeleteRecord(alarm.id);
    await performUndo();
    await reconcileAlarms();
    expect(android.isArmed(alarm.id)).toBe(true);
    await performRedo();
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('re-enabling gives a fresh schedule', async () => {
    const alarm = await createRecord('alarm', 'Toggle', daily());
    await reconcileAlarms();
    await setEnabled(alarm.id, false);
    await setEnabled(alarm.id, true);
    await reconcileAlarms();
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('editing the time replaces the old schedule and clears its snooze', async () => {
    const alarm = await createRecord('alarm', 'Edited', daily());
    await reconcileAlarms();
    const before = android.registry.get(alarm.id)!;
    await android.ringAndSnooze(alarm.id);
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, time: clock(5 * 3600_000) } }));
    await reconcileAlarms();
    const after = android.registry.get(alarm.id)!;
    expect(after.revision).not.toBe(before.revision);
    expect(after.snoozeAtMs).toBe(0);
    expect(after.occurrences[0].atMs).not.toBe(before.occurrences[0].atMs);
  });

  it('changing only the sound keeps the schedule and a pending snooze', async () => {
    const alarm = await createRecord('alarm', 'Sound', daily());
    await reconcileAlarms();
    await android.ringAndSnooze(alarm.id);
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, ringtone: 'zen_bowl' } }));
    await reconcileAlarms();
    expect(android.hasSnooze(alarm.id)).toBe(true);
  });
});

describe('failures and races', () => {
  it('cancels on retry when Android does not accept the first request', async () => {
    const alarm = await createRecord('alarm', 'Retry', daily());
    await reconcileAlarms();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    android.failInvalidate = 5;
    android.failReconcile = 5;
    const deleting = softDeleteRecord(alarm.id);
    await vi.advanceTimersByTimeAsync(50);
    await deleting;
    expect((await db.records.get(alarm.id))?.deletedAt).toBeTruthy();
    expect(getAlarmDiagnostics()).toMatchObject({ pendingRetry: true, lastError: 'bridge unavailable' });
    expect(android.isArmed(alarm.id)).toBe(true);
    android.failInvalidate = 0;
    android.failReconcile = 0;
    for (let i = 0; i < 40 && (android.isArmed(alarm.id) || getAlarmDiagnostics().lastError); i++) await vi.advanceTimersByTimeAsync(10_000);
    expect(android.wouldAlert(alarm.id)).toBe(false);
    expect(getAlarmDiagnostics().lastError).toBeNull();
  });

  it('a restart reconciles a deletion that Android never heard about', async () => {
    const alarm = await createRecord('alarm', 'Interrupted', daily());
    await reconcileAlarms();
    const stored = (await db.records.get(alarm.id))!;
    await db.records.put({ ...stored, deletedAt: new Date().toISOString() });
    expect(android.isArmed(alarm.id)).toBe(true);
    await reconcileAlarms();
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('silences before the trash is stored, and restores the schedule if storing fails', async () => {
    const alarm = await createRecord('alarm', 'Order', daily());
    await reconcileAlarms();
    let silentBeforeStore = false;
    const hook = () => { silentBeforeStore = !android.isArmed(alarm.id); throw new Error('disk full'); };
    db.records.hook('updating', hook);
    try { await expect(softDeleteRecord(alarm.id)).rejects.toThrow(); } finally { db.records.hook('updating').unsubscribe(hook); }
    expect(silentBeforeStore).toBe(true);
    await reconcileAlarms();
    expect((await db.records.get(alarm.id))?.deletedAt).toBeNull();
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('a slow schedule request cannot revive an alarm that was deleted meanwhile', async () => {
    const alarm = await createRecord('alarm', 'Race', daily());
    await reconcileAlarms();
    const plugin = (window as unknown as { Capacitor: { Plugins: { PlanadayAlarmAudio: { reconcileAlarms: (o: unknown) => Promise<unknown> } } } }).Capacitor.Plugins.PlanadayAlarmAudio;
    const original = plugin.reconcileAlarms;
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    plugin.reconcileAlarms = async options => {
      if (first) { first = false; await held; }
      return original(options);
    };
    const slow = reconcileAlarms();
    await settle();
    await softDeleteRecord(alarm.id);
    release();
    await slow;
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('removes a notification left behind for a deleted timer and keeps a running one', async () => {
    const schedule = (window as unknown as { Capacitor: { Plugins: { LocalNotifications: { schedule: (o: unknown) => Promise<void> } } } }).Capacitor.Plugins.LocalNotifications.schedule;
    const running = await createRecord('timer', 'Running', { durationSec: 60, targetEndMs: Date.now() + 60_000 });
    let hash = 0;
    for (const ch of running.id) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    const runningId = Math.abs(hash % 2000000000) + 1;
    await schedule({ notifications: [
      { id: runningId, title: 'Timer Done: Running', schedule: { at: new Date(Date.now() + 60_000) } },
      { id: 4242, title: 'Timer Done: Deleted', schedule: { at: new Date(Date.now() + 60_000) } },
      { id: 4343, title: 'Upcoming Event: Dentist', schedule: { at: new Date(Date.now() + 60_000) } },
    ] });
    await reconcileAlarms();
    expect([...android.notifications.keys()].sort()).toEqual([4343, runningId].sort());
  });
});

describe('several devices and accounts', () => {
  it('a deletion received by sync cancels here', async () => {
    const alarm = await createRecord('alarm', 'Remote', daily());
    await reconcileAlarms();
    const stored = (await db.records.get(alarm.id))!;
    await db.records.put({ ...stored, deletedAt: new Date().toISOString(), rev: stored.rev + 1, deviceId: 'other-device' });
    await reconcileAlarms();
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });

  it('stays silent while a deletion from elsewhere waits in an unresolved conflict', async () => {
    const alarm = await createRecord('alarm', 'Conflict', daily());
    await reconcileAlarms();
    const local = (await db.records.get(alarm.id))!;
    await db.syncConflicts.put({ id: 'c1', recordId: alarm.id, localRecord: local,
      remoteRecord: { ...local, deletedAt: new Date().toISOString() }, createdAt: new Date().toISOString(), resolved: false });
    await reconcileAlarms();
    expect(android.wouldAlert(alarm.id)).toBe(false);
    expect(await canAlarmRingNow(alarm.id)).toBeNull();
    await db.syncConflicts.update('c1', { resolved: true });
    await reconcileAlarms();
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('merges concurrent edits toward the cancellation, and an explicit restore or later switch wins', () => {
    const base = { id: 'alar_m', workspaceId: 'ws_personal', type: 'alarm', title: 'A', status: 'active', createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z', deletedAt: null, rev: 1, deviceId: 'a', tags: [], links: [], priority: 'none', payload: daily() } as unknown as LifeRecord;
    const deleted = { ...base, rev: 2, updatedAt: '2026-12-01T09:00:00.000Z', deletedAt: '2026-12-01T09:00:00.000Z' };
    const editedLater = { ...base, rev: 2, deviceId: 'b', updatedAt: '2026-12-01T10:00:00.000Z', payload: daily({ volume: 40 }) } as LifeRecord;
    expect(mergeRecordsSafely(editedLater, deleted).merged.deletedAt).toBe(deleted.deletedAt);
    expect(mergeRecordsSafely(deleted, editedLater).merged.deletedAt).toBe(deleted.deletedAt);
    const restored = { ...editedLater, payload: daily({ enabled: false, restoredAtMs: Date.parse('2026-12-01T09:30:00.000Z') }) } as LifeRecord;
    expect(mergeRecordsSafely(deleted, restored).merged.deletedAt).toBeNull();

    const off = { ...base, updatedAt: '2026-12-01T09:00:00.000Z', payload: daily({ enabled: false, enabledChangedAtMs: 200 }) } as LifeRecord;
    expect(mergeRecordsSafely(editedLater, off).merged.payload).toMatchObject({ enabled: false });
    const onLater = { ...editedLater, payload: daily({ enabledChangedAtMs: 300 }) } as LifeRecord;
    expect(mergeRecordsSafely(off, onLater).merged.payload).toMatchObject({ enabled: true });
  });

  it('does not ring alarms of another account', async () => {
    const alarm = await createRecord('alarm', 'Mine', daily());
    const settings = await getOrInitSettings();
    expect(alarmIneligibility({ ...alarm, ownerUserId: 'usr_someone' } as LifeRecord, settings)).toBe('other_account');
    expect(alarmIneligibility({ ...alarm, sharePermission: 'read' } as LifeRecord, { ...settings, signedInUserId: undefined })).toBe('other_account');
  });

  it('keeps a registered alarm when another profile is shown, and does not add hidden ones', async () => {
    const alarm = await createRecord('alarm', 'Parent', daily(), { ownerProfileId: 'parent' });
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, activeProfileId: 'parent' });
    await reconcileAlarms();
    await db.settings.put({ ...settings, activeProfileId: 'child' });
    const hidden = await createRecord('alarm', 'Hidden', daily(), { ownerProfileId: 'parent' });
    await reconcileAlarms();
    expect(android.isArmed(alarm.id)).toBe(true);
    expect(android.isArmed(hidden.id)).toBe(false);
    await db.records.update(alarm.id, { deletedAt: new Date().toISOString() });
    await reconcileAlarms();
    expect(android.wouldAlert(alarm.id)).toBe(false);
  });
});

describe('ringing, one-time and restored alarms', () => {
  let app: ReturnType<typeof useApp>;
  const Probe = () => { app = useApp(); return null; };
  const mount = async () => {
    const host = document.createElement('div');
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><Probe /></AppProvider>); });
    await act(async () => { await settle(300); });
  };

  it('the Enable switch in the alarm list really turns the alarm off and on', async () => {
    const alarm = await createRecord('alarm', 'Switch me', daily());
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><TimeSuiteView initialTab="alarms" /></AppProvider>); });
    await act(async () => { await settle(400); });
    const toggle = () => host.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="Enable Switch me"]')!;
    await act(async () => { toggle().click(); await settle(300); });
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: false });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(android.wouldAlert(alarm.id)).toBe(false);
    await act(async () => { toggle().click(); await settle(300); });
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: true });
    expect(android.isArmed(alarm.id)).toBe(true);
    host.remove();
  });

  it('accepts a blank volume edit, then saves zero, a custom ramp and independent vibration', async () => {
    if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
    }
    if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider><TimeSuiteView initialTab="alarms" /></AppProvider>); });
    await act(async () => { await settle(400); });
    const addBtn = host.querySelector<HTMLButtonElement>('[data-testid="add-alarm-btn"]')!;
    await act(async () => { addBtn.click(); await settle(100); });
    const byLabel = (text: string) => {
      const lbl = [...host.querySelectorAll('label')].find(l => l.textContent?.trim() === text);
      if (lbl?.htmlFor) return document.getElementById(lbl.htmlFor) as HTMLInputElement;
      return host.querySelector<HTMLInputElement>(`[aria-label="${text}"]`)!;
    };
    const change = async (element: HTMLInputElement | HTMLSelectElement, value: string, commit = false) => {
      await act(async () => {
        const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
        element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
        if (commit) element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      });
    };
    await change(byLabel('Individual alarm volume percent'), '');
    expect(byLabel('Individual alarm volume percent').value).toBe('');
    await change(byLabel('Individual alarm volume percent'), '0', true);
    expect(host.querySelector<HTMLInputElement>('[aria-label="Individual alarm volume slider"]')!.value).toBe('0');
    await change(host.querySelector<HTMLSelectElement>('[aria-label="Gradual volume duration"]')!, 'custom');
    await change(byLabel('Custom alarm ramp seconds'), '5', true);
    await change(byLabel('Custom alarm ramp seconds'), '500', true);
    const form = host.querySelector<HTMLFormElement>('#dp-alarm-editor-form')!;
    const vibrate = [...form.querySelectorAll('label')].find(label => label.textContent?.trim() === 'Vibrate')!;
    await act(async () => { vibrate.querySelector('input')!.click(); });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="alarm-editor-save"]')!.click();
      await settle(250);
    });
    const records = await db.records.where('type').equals('alarm').toArray();
    expect(records).toHaveLength(1);
    expect(records[0].payload).toMatchObject({ volume: 0, volumeRampSec: 500, vibrate: false });
    expect(android.isArmed(records[0].id)).toBe(true);
    host.remove();
  });

  it('stops a ringing alarm that is deleted, and leaves a test ring of a switched-off alarm alone', async () => {
    const alarm = await createRecord('alarm', 'Ringing', daily());
    await mount();
    android.activeAlertId = alarm.id;
    await act(async () => { android.emit({ alertId: alarm.id, action: 'fired', timestampMs: Date.now() }); await settle(150); });
    expect(app.ringingAlarm?.id).toBe(alarm.id);
    await act(async () => { await softDeleteRecord(alarm.id); await settle(250); });
    expect(app.ringingAlarm).toBeNull();
    expect(android.activeAlertId).toBeNull();

    const off = await createRecord('alarm', 'Test me', daily({ enabled: false }));
    await act(async () => { app.triggerAlarmRing(off); await settle(250); });
    expect(app.ringingAlarm?.id).toBe(off.id);
    expect(android.started).toContain(off.id);
  });

  it('dismissing one alarm does not stop another that is ringing', async () => {
    const alarm = await createRecord('alarm', 'Dismissed', daily());
    await mount();
    await act(async () => { app.triggerAlarmRing(alarm); await settle(150); });
    android.activeAlertId = 'unrelated';
    await act(async () => { app.dismissRingingAlarm(); await settle(100); });
    expect(android.activeAlertId).toBe('unrelated');
  });

  it('marks a one-time alarm done after Android delivered it, without cancelling its snooze', async () => {
    const alarm = await createRecord('alarm', 'Once', daily({ scheduleType: 'once', scheduleDate: null, repeatDays: [] }));
    await reconcileAlarms();
    await android.ringAndSnooze(alarm.id);
    android.fired = [{ alarmId: alarm.id, revision: alarmScheduleRevision(alarm.payload as Record<string, unknown>), atMs: Date.now() }];
    await reconcileAlarms();
    const stored = (await db.records.get(alarm.id))!;
    expect(stored.payload).toMatchObject({ enabled: false });
    expect(isCompletedOnce(stored.payload as Record<string, unknown>)).toBe(true);
    await reconcileAlarms();
    expect(android.hasSnooze(alarm.id)).toBe(true);
    expect(android.registry.get(alarm.id)?.occurrences).toEqual([]);
    await softDeleteRecord(alarm.id);
    expect(android.hasSnooze(alarm.id)).toBe(false);
  });

  it('keeps a one-time alarm on when it is turned on again after its last delivery', async () => {
    const alarm = await createRecord('alarm', 'Again', daily({ scheduleType: 'once', scheduleDate: null, repeatDays: [], enabled: false, completedAtMs: Date.now() }));
    await reconcileAlarms();
    android.fired = [{ alarmId: alarm.id, revision: alarmScheduleRevision(alarm.payload as Record<string, unknown>), atMs: Date.now() - 1000 }];
    await setEnabled(alarm.id, true);
    await reconcileAlarms();
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: true });
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('turning a completed alarm off or on again clears the completion', async () => {
    const alarm = await createRecord('alarm', 'Once', daily({ scheduleType: 'once', enabled: false, completedAtMs: Date.now() }));
    const on = await setEnabled(alarm.id, true);
    expect(on?.payload).not.toHaveProperty('completedAtMs');
    const off = await setEnabled(alarm.id, false);
    expect(isCompletedOnce(off!.payload as Record<string, unknown>)).toBe(false);
  });

  it('lists upcoming times on the wall clock and honours skip-next and one-time rules', () => {
    const now = new Date(2026, 11, 1, 6, 0, 0);
    const week = computeUpcomingAlarmOccurrences(daily({ time: '07:30', repeatDays: [2, 4] }), now, 3);
    expect(week.map(item => item.local)).toEqual(['2026-12-01T07:30', '2026-12-03T07:30', '2026-12-08T07:30']);
    expect(computeUpcomingAlarmOccurrences(daily({ time: '07:30', repeatDays: [2, 4], skipNext: true }), now, 2).map(item => item.local))
      .toEqual(['2026-12-03T07:30', '2026-12-08T07:30']);
    expect(computeUpcomingAlarmOccurrences(daily({ time: '07:30', scheduleType: 'once', scheduleDate: '2026-12-01' }), now)).toHaveLength(1);
    expect(computeUpcomingAlarmOccurrences(daily({ time: '05:30', scheduleType: 'once', scheduleDate: '2026-12-01' }), now)).toEqual([]);
  });

  it('turns restored historical alarms off unless the same schedule is on now', () => {
    const record = { type: 'alarm', status: 'active', deletedAt: null, payload: daily({ time: '06:00' }) };
    expect(quietRestoredAlarm(record, undefined).payload).toMatchObject({ enabled: false });
    expect(quietRestoredAlarm(record, { ...record, deletedAt: '2026-12-01T00:00:00.000Z' } as never).payload).toMatchObject({ enabled: false });
    expect(quietRestoredAlarm(record, { ...record, payload: daily({ time: '09:00' }) }).payload).toMatchObject({ enabled: false });
    expect(quietRestoredAlarm(record, { ...record }).payload).toMatchObject({ enabled: true });
    expect(quietRestoredAlarm({ ...record, type: 'note' }, undefined).payload).toMatchObject({ enabled: true });
  });
});
