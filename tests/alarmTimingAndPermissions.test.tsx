// Prompt 1.2 (ALARM-TIMING-001 & S01.12): Exact alarm timing telemetry, degraded fallback visibility,
// Android permissions diagnostics, full-screen declaration, custom sound caching, monotonic timers, and DST rules.
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlarmReliabilityPanel } from '../src/components/Settings/AlarmReliabilityPanel';
import { AndroidReliabilityPanel } from '../src/components/Settings/AndroidReliabilityPanel';
import { AppProvider } from '../src/core/AppContext';
import {
  __resetAlarmAuthorityForTests,
  cancelManagedTimer,
  getAlarmDiagnostics,
  reconcileAlarms,
  scheduleManagedTimer,
  startAlarmAuthority,
} from '../src/core/alarmAuthority';
import {
  computeMonotonicCountdownRemainingMs,
  computeUpcomingAlarmOccurrences,
  formatFullScreenDelay,
  formatSignedLatency,
  formatStageDelay,
  summarizeTimingSamples,
  type AlarmTimingSample,
} from '../src/core/alarmSchedule';
import { db, getOrInitSettings, storeBlob } from '../src/core/db';
import { createRecord } from '../src/core/repository';

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function settle(ms = 120) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
}

function makeSample(overrides: Partial<AlarmTimingSample> = {}): AlarmTimingSample {
  return {
    alarmId: 'alar_1',
    kind: 'main',
    scheduleApi: 'setAlarmClock',
    scheduledWallMs: 1_800_000_000_000,
    receiverWallMs: 1_800_000_000_250,
    receiverLatencyMs: 250,
    notifDelayMs: 18,
    fullScreenDelayMs: 65,
    audioDelayMs: 92,
    totalOnsetLatencyMs: 342,
    exactPermitted: true,
    fullScreenAllowed: true,
    fullScreenAttached: true,
    dozeMode: false,
    batterySaver: false,
    screenInteractive: false,
    keyguardLocked: true,
    ignoringBatteryOpt: false,
    appAttached: false,
    soundSource: 'synth',
    rampSec: 15,
    timeZoneId: 'America/Los_Angeles',
    ...overrides,
  };
}

describe('Prompt 1.2 — ALARM-TIMING-001 & S01.12', () => {
  const originalCapacitor = (window as unknown as { Capacitor?: unknown }).Capacitor;

  beforeEach(async () => {
    await Promise.all(db.tables.map(t => t.clear()));
    __resetAlarmAuthorityForTests();
    startAlarmAuthority();
    const settings = await getOrInitSettings();
    await db.settings.put({
      ...settings,
      notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true, notifyTimers: true },
    });
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    host?.remove();
    root = null;
    host = null;
    (window as unknown as { Capacitor?: unknown }).Capacitor = originalCapacitor;
    __resetAlarmAuthorityForTests();
    vi.restoreAllMocks();
  });

  it('summarizes timing samples with separate early counts, median, p95 (when n>=5), and >2s/>5s thresholds', () => {
    expect(summarizeTimingSamples([])).toMatchObject({ count: 0, p95ReceiverLatencyMs: null });

    const small = summarizeTimingSamples([
      makeSample({ receiverLatencyMs: -120, audioDelayMs: 40, totalOnsetLatencyMs: -80 }),
      makeSample({ receiverLatencyMs: 300, audioDelayMs: 100, totalOnsetLatencyMs: 400 }),
      makeSample({ receiverLatencyMs: 2400, audioDelayMs: 200, totalOnsetLatencyMs: 2600 }),
    ]);
    expect(small.count).toBe(3);
    expect(small.earlyCount).toBe(1);
    expect(small.earliestReceiverLatencyMs).toBe(-120);
    expect(small.p95ReceiverLatencyMs).toBeNull();
    expect(small.over2sCount).toBe(1);
    expect(small.over5sCount).toBe(0);

    const large = summarizeTimingSamples([
      makeSample({ receiverLatencyMs: 100, audioDelayMs: 50, totalOnsetLatencyMs: 150 }),
      makeSample({ receiverLatencyMs: 200, audioDelayMs: 60, totalOnsetLatencyMs: 260 }),
      makeSample({ receiverLatencyMs: 300, audioDelayMs: 70, totalOnsetLatencyMs: 370 }),
      makeSample({ receiverLatencyMs: 400, audioDelayMs: 80, totalOnsetLatencyMs: 480 }),
      makeSample({ receiverLatencyMs: 6200, audioDelayMs: 120, totalOnsetLatencyMs: 6320 }),
    ]);
    expect(large.p95ReceiverLatencyMs).toBe(6200);
    expect(large.medianReceiverLatencyMs).toBe(300);
    expect(large.worstAudioDelayMs).toBe(120);
    expect(large.over5sCount).toBe(1);
  });

  it('labels missing, zero, early and late timing values honestly, including the full-screen delay', () => {
    expect(formatSignedLatency(250)).toBe('+250 ms');
    expect(formatSignedLatency(2400)).toBe('+2.40 s (2400 ms)');
    expect(formatSignedLatency(-120)).toBe('-120 ms (early)');
    expect(formatSignedLatency(0)).toBe('0 ms (on time)');
    expect(formatSignedLatency(null)).toBe('not measured');
    expect(formatStageDelay(0)).toBe('0 ms');
    expect(formatStageDelay(18)).toBe('+18 ms');
    expect(formatStageDelay(-1)).toBe('not measured');
    expect(formatStageDelay(undefined)).toBe('not measured');
    expect(formatFullScreenDelay(makeSample({ fullScreenDelayMs: 65 }))).toBe('+65 ms');
    expect(formatFullScreenDelay(makeSample({ fullScreenDelayMs: 0 }))).toBe('0 ms');
    expect(formatFullScreenDelay(makeSample({ fullScreenDelayMs: -1 }))).toBe('not shown (Android used a notification)');
    expect(formatFullScreenDelay(makeSample({ fullScreenDelayMs: -1, fullScreenAllowed: false }))).toBe('not allowed by Android');
    expect(formatFullScreenDelay(makeSample({ fullScreenDelayMs: -1, fullScreenAttached: false }))).toBe('not used for this alert');
    const summary = summarizeTimingSamples([makeSample({ fullScreenDelayMs: -1 }), makeSample({ fullScreenDelayMs: 65 }), makeSample({ fullScreenDelayMs: 120 })]);
    expect(summary.worstFullScreenDelayMs).toBe(120);
    expect(summary.fullScreenShownCount).toBe(2);
    expect(summarizeTimingSamples([makeSample({ fullScreenDelayMs: -1, audioDelayMs: -1 })])).toMatchObject({
      worstFullScreenDelayMs: null, worstAudioDelayMs: null, fullScreenShownCount: 0,
    });
  });

  it('computes monotonic countdown remaining time immune to wall-clock changes', () => {
    expect(computeMonotonicCountdownRemainingMs(60_000, 10_000, 25_000)).toBe(45_000);
    expect(computeMonotonicCountdownRemainingMs(60_000, 10_000, 80_000)).toBe(0);
    expect(computeMonotonicCountdownRemainingMs(60_000, 10_000, 5_000)).toBe(60_000);
  });

  it('never generates duplicate recurring alarm occurrences on the same local date across DST transitions', () => {
    const start = new Date(2026, 9, 31, 0, 0, 0, 0); // Oct 31, 2026 (before US fall-back Nov 1)
    const occs = computeUpcomingAlarmOccurrences(
      { time: '01:30', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6] },
      start,
      10
    );
    const dates = occs.map(o => o.local.slice(0, 10));
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('surfaces degraded inexact scheduling and caches custom blob alarm sounds before reconciling', async () => {
    const blobRec = await storeBlob(new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }), 'dawn.mp3');
    const alarm = await createRecord('alarm', 'Private Morning Label', {
      time: '07:00',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [0, 1, 2, 3, 4, 5, 6],
      ringtone: `blob:${blobRec.hash}`,
      volume: 85,
      vibrate: true,
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
    });

    const cacheCustomAlarmSound = vi.fn().mockResolvedValue({ ok: true, bytes: 4 });
    const reconcileNative = vi.fn().mockResolvedValue({
      ok: true,
      results: [{ alarmId: alarm.id, armed: true, exact: false, scheduleApi: 'setAndAllowWhileIdle', atMs: Date.now() + 60_000 }],
      fired: [],
    });
    const openExactAlarmSettings = vi.fn().mockResolvedValue({ ok: true });
    let copied = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async (text: string) => { copied = text; }) },
    });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: {
          cacheCustomAlarmSound,
          reconcileAlarms: reconcileNative,
          openExactAlarmSettings,
          getAlarmRegistry: vi.fn().mockResolvedValue({
            initialized: true,
            canScheduleExactAlarms: false,
            canUseFullScreenIntent: false,
            notificationsEnabled: true,
            powerSaveMode: false,
            deviceIdleMode: false,
            ignoringBatteryOptimizations: false,
            osNextAlarmClockMs: 0,
            osNextAlarmIsPlanaday: false,
            timeZoneId: 'America/Los_Angeles',
            entries: [{
              alarmId: alarm.id,
              entryType: 'alarm',
              revision: 'recurring|07:00|0123456|',
              active: true,
              nextAtMs: Date.now() + 60_000,
              exact: false,
              scheduleApi: 'setAndAllowWhileIdle',
            }],
            events: [],
            timingSamples: [makeSample({ alarmId: alarm.id, scheduleApi: 'setAndAllowWhileIdle', exactPermitted: false, receiverLatencyMs: 180_000, totalOnsetLatencyMs: 180_120, notifDelayMs: -1, fullScreenDelayMs: -1, fullScreenAllowed: false })],
          }),
        },
        LocalNotifications: {
          getPending: vi.fn().mockResolvedValue({ notifications: [] }),
          cancel: vi.fn().mockResolvedValue(undefined),
        },
      },
    };

    await reconcileAlarms();
    expect(cacheCustomAlarmSound).toHaveBeenCalledWith(expect.objectContaining({ soundId: `blob:${blobRec.hash}`, ext: 'mp3' }));
    expect(getAlarmDiagnostics().inexactAlarms).toEqual([alarm.id]);

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<AppProvider><AlarmReliabilityPanel /></AppProvider>);
    });
    await settle(250);

    expect(host.textContent).toContain('Degraded reliability (inexact scheduling)');
    expect(host.textContent).toContain('Full-screen alarm display restricted');
    expect(host.textContent).toContain('setAndAllowWhileIdle');
    expect(host.textContent).toContain('Measured delivery timing (1 sample)');
    expect(host.textContent).not.toContain('+-');
    expect(host.textContent).toContain('full screen not allowed by Android');
    expect(host.textContent).toContain('notification not measured');

    const copyBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Copy diagnostics'));
    expect(copyBtn).toBeTruthy();
    await act(async () => { copyBtn!.click(); });
    await settle(50);
    expect(copied).toContain('"scheduleApi": "setAndAllowWhileIdle"');
    expect(copied).not.toContain('Private Morning Label');
  });

  it('routes managed countdown timers through native ELAPSED_REALTIME_WAKEUP without duplicate LocalNotifications', async () => {
    const scheduleNativeTimer = vi.fn().mockResolvedValue({ ok: true, exact: true, scheduleApi: 'setExactAndAllowWhileIdle' });
    const cancelNativeTimer = vi.fn().mockResolvedValue({ ok: true });
    const cancelLocalNotif = vi.fn().mockResolvedValue(undefined);
    const scheduleLocalNotif = vi.fn().mockResolvedValue(undefined);

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: { scheduleNativeTimer, cancelNativeTimer },
        LocalNotifications: { cancel: cancelLocalNotif, schedule: scheduleLocalNotif },
      },
    };

    const res = await scheduleManagedTimer({
      timerId: 'tmr_abc',
      label: 'Pasta',
      remainingMs: 300_000,
      targetWallMs: Date.now() + 300_000,
    });
    expect(res).toMatchObject({ ok: true, exact: true, scheduleApi: 'setExactAndAllowWhileIdle' });
    expect(scheduleNativeTimer).toHaveBeenCalledTimes(1);
    expect(cancelLocalNotif).toHaveBeenCalledTimes(1);
    expect(scheduleLocalNotif).not.toHaveBeenCalled();

    await cancelManagedTimer('tmr_abc', 'paused');
    expect(cancelNativeTimer).toHaveBeenCalledWith(expect.objectContaining({ timerId: 'tmr_abc', reason: 'paused' }));
  });

  it('renders Android permissions diagnostics with all S01.12 permissions, denied states, and settings shortcuts', async () => {
    const openExact = vi.fn().mockResolvedValue({ ok: true });
    const openFs = vi.fn().mockResolvedValue({ ok: true });
    const openNotif = vi.fn().mockResolvedValue({ ok: true });
    const openApp = vi.fn().mockResolvedValue({ ok: true });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: {
          getDeviceDiagnostics: vi.fn().mockResolvedValue({
            packageName: 'com.dayplana.planner',
            androidApi: 36,
            versionName: '5.0.5',
            versionCode: 5032,
            camera: false,
            approximateLocation: true,
            preciseLocation: false,
            notifications: true,
            exactAlarms: false,
            fullScreenAlarms: false,
            permissionStates: {
              camera: 'permanently_denied',
              approximateLocation: 'granted',
              preciseLocation: 'prompt',
              notifications: 'granted',
              exactAlarms: 'denied',
              fullScreenAlarms: 'denied',
            },
            alarmChannelBlocked: false,
            alarmVolume: 0,
            alarmMaxVolume: 7,
            powerSaveMode: true,
            deviceIdleMode: false,
            ignoringBatteryOptimizations: false,
            timeZoneId: 'America/Los_Angeles',
          }),
          openExactAlarmSettings: openExact,
          openFullScreenIntentSettings: openFs,
          openNotificationSettings: openNotif,
          openAppPermissionSettings: openApp,
          openBatteryOptimizationSettings: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    };

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<AndroidReliabilityPanel />);
    });
    await settle(150);

    expect(host.textContent).toContain('Degraded alarm timing');
    expect(host.textContent).toContain('Full-screen alarm restricted');
    expect(host.textContent).toContain('System Alarm volume is 0');
    expect(host.textContent).toContain('permanently denied');
    expect(host.textContent).toContain('Battery Saver: On');
    expect(host.textContent).toContain('exact alarms work without blanket exemption');

    const fsBtn = Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Full-screen alarm settings'));
    expect(fsBtn).toBeTruthy();
    await act(async () => { fsBtn!.click(); });
    expect(openFs).toHaveBeenCalledTimes(1);
  });

  it('never reports notifications as granted when Android has them turned off for Planaday', async () => {
    const openApp = vi.fn().mockResolvedValue({ ok: true });
    const requestRuntimePermission = vi.fn().mockResolvedValue({ status: 'granted' });
    const diagnostics = {
      packageName: 'com.dayplana.planner', androidApi: 36, versionName: '5.0.6', versionCode: 5034,
      camera: true, approximateLocation: false, preciseLocation: false,
      // The runtime permission is still granted, but the App info switch turned notifications off.
      notifications: false, exactAlarms: true, fullScreenAlarms: true,
      notificationRuntimePermission: 'granted',
      permissionStates: {
        camera: 'granted', approximateLocation: 'prompt', preciseLocation: 'prompt',
        notifications: 'granted', exactAlarms: 'granted', fullScreenAlarms: 'granted',
      },
      alarmChannelBlocked: false, reminderChannelBlocked: true, notificationsPaused: true,
      powerSaveMode: false, deviceIdleMode: false, ignoringBatteryOptimizations: false,
    };
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: {
          getDeviceDiagnostics: vi.fn(async () => JSON.parse(JSON.stringify(diagnostics))),
          requestRuntimePermission,
          openAppPermissionSettings: openApp,
          openNotificationSettings: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<AndroidReliabilityPanel />); });
    await settle(150);

    const row = Array.from(host.querySelectorAll('dt')).find(dt => dt.textContent?.startsWith('Notifications'));
    expect(row?.textContent).not.toContain('Granted');
    expect(row?.textContent).toContain('Off in Android settings');
    expect(host.textContent).toContain('Runtime permission: granted');
    expect(host.textContent).toContain('Reminder channel muted');
    expect(host.textContent).toContain('Notifications paused');
    // Asking for the runtime permission again cannot turn the App info switch back on.
    const buttons = Array.from(host.querySelectorAll('button')).map(button => button.textContent ?? '');
    expect(buttons).not.toContain('Request Notifications');
    const appInfo = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Open App info for Notifications');
    await act(async () => { appInfo!.click(); });
    expect(openApp).toHaveBeenCalledTimes(1);
    expect(requestRuntimePermission).not.toHaveBeenCalled();

    // Negative control: on and granted reads Granted, with no warning.
    diagnostics.notifications = true;
    diagnostics.permissionStates.notifications = 'granted';
    diagnostics.reminderChannelBlocked = false;
    diagnostics.notificationsPaused = false;
    await act(async () => { Array.from(host!.querySelectorAll('button')).find(b => b.textContent === 'Refresh permissions')!.click(); });
    await settle(150);
    const refreshed = Array.from(host.querySelectorAll('dt')).find(dt => dt.textContent?.startsWith('Notifications'));
    expect(refreshed?.textContent).toContain('Granted');
    expect(host.textContent).not.toContain('Reminder channel muted');
  });

  it('configures Android manifest with USE_FULL_SCREEN_INTENT and PlanadayAlarmActivity without broad storage or background location', () => {
    const script = fs.readFileSync(path.resolve('scripts/configure-android.mjs'), 'utf8');
    expect(script).toContain("'USE_FULL_SCREEN_INTENT'");
    expect(script).toContain("'SCHEDULE_EXACT_ALARM'");
    expect(script).toContain("'POST_NOTIFICATIONS'");
    expect(script).toContain("'CAMERA'");
    expect(script).toContain("'ACCESS_COARSE_LOCATION'");
    expect(script).toContain("'ACCESS_FINE_LOCATION'");
    expect(script).toContain('PlanadayAlarmActivity');
    expect(script).toContain('android:showWhenLocked="true"');
    expect(script).toContain('android:turnScreenOn="true"');
    expect(script).not.toContain('ACCESS_BACKGROUND_LOCATION');
    expect(script).not.toContain('MANAGE_EXTERNAL_STORAGE');
    expect(script).not.toContain('READ_EXTERNAL_STORAGE');
    expect(script).not.toContain('WRITE_EXTERNAL_STORAGE');
  });

  it('keeps the sounding alert out of Android automatic notification grouping so its full-screen screen still opens', () => {
    // Android 16 skipped the full-screen launch once four other Planaday notifications were showing and the alert
    // was folded into the app's automatic group (reproduced on an API 36 emulator during the 5.0.6 audit).
    const service = fs.readFileSync(path.resolve('android-native/PlanadayAlarmAudioService.java'), 'utf8');
    const builder = service.slice(service.indexOf('new NotificationCompat.Builder(this, ALARM_CHANNEL_ID)'));
    expect(builder.indexOf('.setGroup(ACTIVE_ALERT_GROUP)')).toBeGreaterThan(0);
    expect(builder.indexOf('.setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)')).toBeGreaterThan(0);
    expect(builder.indexOf('b.setFullScreenIntent(fsPi, true)')).toBeGreaterThan(0);
    expect(service).toMatch(/ACTIVE_ALERT_GROUP = "com\.dayplana\.planner\.ACTIVE_ALERT"/);
    // A replacing alarm takes over the open screen in place: with the display on, Android turns the new full-screen
    // intent into a heads-up notification, so closing the old screen would leave the new alarm without one.
    const sampleSaved = service.indexOf('PlanadayAlarmScheduler.recordDeliveryTiming(this, sample)');
    const takeover = service.indexOf('PlanadayAlarmActivity.takeOver(replacedAlertId');
    expect(sampleSaved).toBeGreaterThan(0);
    expect(takeover).toBeGreaterThan(sampleSaved);
    expect(service.indexOf('if (!switched) PlanadayAlarmActivity.finishIfMatching(replacedAlertId)')).toBeGreaterThan(takeover);
    const activity = fs.readFileSync(path.resolve('android-native/PlanadayAlarmActivity.java'), 'utf8');
    expect(activity).toMatch(/public static boolean takeOver\(String replacedAlertId, Intent next\)/);
    expect(activity).toMatch(/!replacedAlertId\.equals\(activeAlertId\)\) return false;/);
    // No other Planaday notification may join that group, or Android could treat the alert as a group child again.
    for (const file of fs.readdirSync(path.resolve('android-native')).filter(name => name.endsWith('.java'))) {
      const source = fs.readFileSync(path.resolve('android-native', file), 'utf8');
      const uses = source.match(/\.setGroup\(ACTIVE_ALERT_GROUP\)/g)?.length ?? 0;
      expect(uses, file).toBe(file === 'PlanadayAlarmAudioService.java' ? 1 : 0);
    }
  });
});
