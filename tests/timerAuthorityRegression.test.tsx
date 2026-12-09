// Prompt 1.2 audit. Countdown timers moved into the native alarm ledger in 5.0.5. These cases check that a timer
// rings once, and that a timer the planner no longer runs (trashed, deleted elsewhere, switched off) stays silent.
// They drive the real provider and repository against a fake Android scheduler that follows PlanadayAlarmLedger.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../src/core/AppContext';
import { startAlarmAuthority } from '../src/core/alarmAuthority';
import { audioCoordinator } from '../src/core/audioCoordinator';
import { db, getOrInitSettings } from '../src/core/db';
import { __resetNativeNotificationChannelStateForTests } from '../src/core/nativeAlarms';
import { createRecord, restoreFromTrash, softDeleteRecord } from '../src/core/repository';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let android: FakeAndroidAlarms;
let app: ReturnType<typeof useApp> | null = null;
let completionSounds: string[] = [];

function Capture() {
  app = useApp();
  return null;
}

async function settle(ms = 300) {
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
  await act(async () => { root!.render(<AppProvider><Capture /></AppProvider>); });
  await settle();
}

async function startTimer(label: string, seconds: number): Promise<string> {
  let id = '';
  await act(async () => { id = await app!.startCountdownTimer(label, seconds); });
  return id;
}

describe('Prompt 1.2 audit: Android countdown timers follow the stored timer', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    __resetNativeNotificationChannelStateForTests();
    audioCoordinator.__resetForTests();
    startAlarmAuthority();
    android = new FakeAndroidAlarms();
    android.install();
    completionSounds = [];
    vi.spyOn(audioCoordinator, 'playCategoryBurst').mockImplementation(async opts => {
      if (opts.category === 'timer_completion' || opts.category === 'pomodoro_completion') completionSounds.push(opts.dedupeKey ?? '');
      return { usedNative: true, stream: 'alarm' } as never;
    });
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true, notifyTimers: true, soundEnabled: true, volume: 80 } });
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    host?.remove();
    root = null;
    host = null;
    app = null;
    android.uninstall();
    vi.restoreAllMocks();
  });

  it('stops the Android timer when a running timer moves to Trash, and keeps another timer', async () => {
    await mountPlanner();
    const trashed = await startTimer('Tea', 600);
    const kept = await startTimer('Pasta', 600);
    await waitUntil('both timers armed', () => android.isTimerArmed(trashed) && android.isTimerArmed(kept));
    await act(async () => { await softDeleteRecord(trashed); });
    await waitUntil('trashed timer stopped', () => !android.isTimerArmed(trashed));
    expect(android.isTimerArmed(kept)).toBe(true);
  });

  it('stops the Android timer when another device deletes it', async () => {
    await mountPlanner();
    const id = await startTimer('Laundry', 600);
    await waitUntil('armed', () => android.isTimerArmed(id));
    const current = (await db.records.get(id))!;
    // Sync stores the remote record directly, without the local repository's change hook.
    await act(async () => {
      await db.records.put({ ...current, deletedAt: new Date().toISOString(), rev: current.rev + 1, deviceId: 'other-device' });
    });
    await waitUntil('deleted timer stopped', () => !android.isTimerArmed(id));
  });

  it('stops Android timers when timer notifications are turned off, and leaves alarms alone', async () => {
    const alarm = await createRecord('alarm', 'Morning', {
      time: '07:00', profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
      scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
      snoozeMin: 9, maxSnoozes: 3, skipNext: false,
    });
    await mountPlanner();
    const id = await startTimer('Oven', 600);
    await waitUntil('timer and alarm armed', () => android.isTimerArmed(id) && android.isArmed(alarm.id));
    const settings = await getOrInitSettings();
    await act(async () => {
      await db.settings.put({ ...settings, notificationPrefs: { ...settings.notificationPrefs, notifyTimers: false } });
    });
    await waitUntil('timer stopped', () => !android.isTimerArmed(id));
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('keeps a running timer armed when alarms change', async () => {
    await mountPlanner();
    const id = await startTimer('Bread', 600);
    await waitUntil('armed', () => android.isTimerArmed(id));
    const reconcilesBefore = android.calls.filter(call => call === 'reconcile').length;
    await act(async () => {
      await createRecord('alarm', 'Later', {
        time: '23:30', profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
        scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
        snoozeMin: 9, maxSnoozes: 3, skipNext: false,
      });
    });
    await waitUntil('reconciled', () => android.calls.filter(call => call === 'reconcile').length > reconcilesBefore);
    await settle(400);
    expect(android.isTimerArmed(id)).toBe(true);
  });

  it('arms a running timer again when it is restored from Trash', async () => {
    await mountPlanner();
    const id = await startTimer('Steep', 600);
    await waitUntil('armed', () => android.isTimerArmed(id));
    await act(async () => { await softDeleteRecord(id); });
    await waitUntil('stopped', () => !android.isTimerArmed(id));
    await act(async () => { await restoreFromTrash(id); });
    await waitUntil('armed again', () => android.isTimerArmed(id));
  });

  it('plays one completion sound when Android delivers the timer first [contract:time.timers.countdown:native]', async () => {
    await mountPlanner();
    const id = await startTimer('Egg', 2);
    await waitUntil('armed', () => android.isTimerArmed(id));
    // Android's exact callback runs at the deadline, before the open planner's next once-a-second check.
    expect(android.fireTimer(id)).toBe(true);
    await settle(4500);
    expect(android.started.filter(started => started === id)).toHaveLength(1);
    expect(completionSounds).toHaveLength(0);
  });

  it('plays one completion sound when the open planner reaches the timer first [contract:time.timers.countdown]', async () => {
    await mountPlanner();
    const id = await startTimer('Rice', 2);
    await waitUntil('armed', () => android.isTimerArmed(id));
    await waitUntil('planner chimed', () => completionSounds.length === 1, 8000);
    // Android's callback arrives after the planner already rang this deadline, so it stays silent.
    expect(android.fireTimer(id)).toBe(false);
    await settle(1500);
    expect(completionSounds).toHaveLength(1);
  });

  it('starts the next auto-repeat round when the last one ended, not when the planner noticed [contract:time.timers.countdown]', async () => {
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, modulePrefs: { ...settings.modulePrefs, defaultTimerAutoRepeat: true } as typeof settings.modulePrefs });
    await mountPlanner();
    const id = await startTimer('Plank', 5);
    await waitUntil('armed', () => android.isTimerArmed(id));
    const firstEnd = ((await db.records.get(id))!.payload as { targetEndMs: number }).targetEndMs;
    await waitUntil('deadline passed', () => Date.now() >= firstEnd, 7000);
    expect(android.fireTimer(id)).toBe(true);
    // The planner waits out Android's 2.5 s lead before it restarts the round.
    await waitUntil('next round stored', async () =>
      ((await db.records.get(id))!.payload as { targetEndMs: number }).targetEndMs !== firstEnd, 8000);
    const nextEnd = ((await db.records.get(id))!.payload as { targetEndMs: number }).targetEndMs;
    expect(Math.abs(nextEnd - firstEnd - 5000)).toBeLessThan(200);
    await waitUntil('next round armed natively', () => android.isTimerArmed(id));
    expect(completionSounds).toHaveLength(0);
  });

  it('repeats after a backward wall-clock change and still honours pause, resume and stop', async () => {
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, modulePrefs: { ...settings.modulePrefs, defaultTimerAutoRepeat: true } as typeof settings.modulePrefs });
    await mountPlanner();
    const id = await startTimer('Stretch', 7);
    const firstEnd = ((await db.records.get(id))!.payload as { targetEndMs: number }).targetEndMs;
    const realNow = Date.now;
    const clockChangeMs = 3_600_000;
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() - clockChangeMs);

    await waitUntil('planner rang and the new native deadline was registered', () => {
      const scheduled = android.registry.get(id)?.occurrences[0]?.atMs;
      return completionSounds.length === 1 && scheduled !== undefined && scheduled !== firstEnd && android.isTimerArmed(id);
    }, 12_000);
    const nextEnd = android.registry.get(id)!.occurrences[0].atMs;
    expect(Math.abs(nextEnd - (firstEnd - clockChangeMs) - 7000)).toBeLessThan(200);
    expect(android.started).toHaveLength(0);

    await act(async () => { await app!.toggleTimerPause(id); });
    expect(android.isTimerArmed(id)).toBe(false);
    expect(android.fireTimer(id)).toBe(false);
    await act(async () => { await app!.toggleTimerPause(id); });
    expect(android.isTimerArmed(id)).toBe(true);
    await act(async () => { await app!.dismissTimer(id); });
    expect(android.isTimerArmed(id)).toBe(false);
    expect(android.fireTimer(id)).toBe(false);
    expect(completionSounds).toHaveLength(1);
  });

  it('does not repeat a countdown paused while the planner is claiming its elapsed round', async () => {
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, modulePrefs: { ...settings.modulePrefs, defaultTimerAutoRepeat: true } as typeof settings.modulePrefs });
    await mountPlanner();
    const id = await startTimer('Cycle', 2);
    const bridge = (window as unknown as { Capacitor: { Plugins: { PlanadayAlarmAudio: {
      claimOccurrence: (request: { alarmId: string; atMs: number }) => Promise<{ claimed: boolean }>;
    } } } }).Capacitor.Plugins.PlanadayAlarmAudio;
    let finishClaim: (() => void) | undefined;
    vi.spyOn(bridge, 'claimOccurrence').mockImplementation(() => new Promise(resolve => {
      finishClaim = () => resolve({ claimed: true });
    }));

    await waitUntil('planner asked to claim the round', () => Boolean(finishClaim), 8000);
    await act(async () => { await app!.toggleTimerPause(id); });
    await act(async () => { finishClaim!(); });
    await settle();
    expect((await db.records.get(id))!.payload.targetEndMs).toBeNull();
    expect(android.isTimerArmed(id)).toBe(false);
    expect(completionSounds).toHaveLength(0);
  });
});

describe('Prompt 1.2 audit: auto-repeat round boundaries [contract:time.timers.countdown]', () => {
  it('keeps rounds back to back and restarts a full round when the last one ended long ago', async () => {
    const { nextAutoRepeatEndMs } = await import('../src/core/alarmSchedule');
    expect(nextAutoRepeatEndMs(100_000, 15_000, 102_500)).toBe(115_000);
    expect(nextAutoRepeatEndMs(100_000, 15_000, 114_500)).toBe(129_500);
    expect(nextAutoRepeatEndMs(100_000, 15_000, 400_000)).toBe(415_000);
    expect(nextAutoRepeatEndMs(Number.NaN, 15_000, 400_000)).toBe(415_000);
  });
});
