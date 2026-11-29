import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetNativeNotificationChannelStateForTests,
  checkNativeExactAlarmStatus,
  clearPersistentStatusNotification,
  fireLocalAlert,
  getLiveStopwatchSnapshot,
  PLANADAY_ALERT_CHANNEL_ID,
  PLANADAY_STATUS_CHANNEL_ID,
  requestAlarmNotificationPermission,
  scheduleNativeNotification,
  sendNativeImmediateNotification,
  setLiveStopwatchSnapshot,
  subscribeLiveStopwatch,
  upsertPersistentStatusNotification,
} from '../src/core/nativeAlarms';

describe('Capacitor Native Android Notifications & Exact Alarm Fallback', () => {
  const originalCapacitor = (window as unknown as { Capacitor?: unknown }).Capacitor;

  beforeEach(() => {
    __resetNativeNotificationChannelStateForTests();
  });

  afterEach(() => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = originalCapacitor;
    vi.restoreAllMocks();
  });

  it('creates a high-importance lock-screen-public Android channel and routes fireLocalAlert to LocalNotifications', async () => {
    const createChannel = vi.fn().mockResolvedValue(undefined);
    const requestPermissions = vi.fn().mockResolvedValue({ display: 'granted' });
    const schedule = vi.fn().mockResolvedValue(undefined);
    const checkExactNotificationSetting = vi.fn().mockResolvedValue({ exact_alarm: 'granted' });

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          createChannel,
          requestPermissions,
          schedule,
          cancel: vi.fn().mockResolvedValue(undefined),
          checkExactNotificationSetting,
        },
      },
    };

    const granted = await requestAlarmNotificationPermission();
    expect(granted).toBe(true);
    expect(createChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: PLANADAY_ALERT_CHANNEL_ID,
        importance: 5,
        visibility: 1,
        vibration: true,
      })
    );

    expect(await checkNativeExactAlarmStatus()).toBe('granted');

    // Immediate native test notification
    const ok = await sendNativeImmediateNotification('Planaday Test', 'Hello Android', 0);
    expect(ok).toBe(true);
    expect(schedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          title: 'Planaday Test',
          body: 'Hello Android',
          channelId: PLANADAY_ALERT_CHANNEL_ID,
        }),
      ],
    });

    // fireLocalAlert must call Capacitor LocalNotifications instead of WebView Notification()
    schedule.mockClear();
    fireLocalAlert('Timer Done', '1m timer finished', 'bell', {
      enabled: true,
      soundEnabled: false,
      osPushEnabled: true,
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(schedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          title: 'Timer Done',
          body: '1m timer finished',
          channelId: PLANADAY_ALERT_CHANNEL_ID,
        }),
      ],
    });
  });

  it('retries without allowWhileIdle when Android 14+ rejects SCHEDULE_EXACT_ALARM', async () => {
    const schedule = vi
      .fn()
      .mockRejectedValueOnce(new Error('SecurityException: SCHEDULE_EXACT_ALARM denied'))
      .mockResolvedValueOnce(undefined);

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          createChannel: vi.fn().mockResolvedValue(undefined),
          requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
          schedule,
          cancel: vi.fn().mockResolvedValue(undefined),
        },
      },
    };

    const fireAt = Date.now() + 5000;
    const ok = await scheduleNativeNotification('test-5s', 'Lock Test', 'Body', fireAt);
    expect(ok).toBe(true);
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(schedule.mock.calls[0][0].notifications[0].schedule.allowWhileIdle).toBe(true);
    expect(schedule.mock.calls[1][0].notifications[0].schedule.allowWhileIdle).toBeUndefined();
  });

  it('posts and clears silent ongoing lock-screen status notifications for clock, timer, stopwatch, and alarm', async () => {
    const createChannel = vi.fn().mockResolvedValue(undefined);
    const schedule = vi.fn().mockResolvedValue(undefined);
    const cancel = vi.fn().mockResolvedValue(undefined);

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          createChannel,
          requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
          schedule,
          cancel,
        },
      },
    };

    const slots = ['clock', 'timer', 'stopwatch', 'alarm'] as const;
    for (const slot of slots) {
      const ok = await upsertPersistentStatusNotification(slot, `Title ${slot}`, `Body ${slot}`);
      expect(ok).toBe(true);
    }

    expect(createChannel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: PLANADAY_STATUS_CHANNEL_ID,
        importance: 2,
        visibility: 1,
        vibration: false,
      })
    );
    expect(schedule).toHaveBeenCalledTimes(4);
    for (let i = 0; i < slots.length; i++) {
      const item = schedule.mock.calls[i][0].notifications[0];
      expect(item.channelId).toBe(PLANADAY_STATUS_CHANNEL_ID);
      expect(item.ongoing).toBe(true);
      expect(item.autoCancel).toBe(false);
    }

    await clearPersistentStatusNotification('stopwatch');
    expect(cancel).toHaveBeenCalledWith({ notifications: [{ id: 910003 }] });
  });

  it('publishes live stopwatch snapshots to subscribers cleanly', () => {
    const listener = vi.fn();
    const unsub = subscribeLiveStopwatch(listener);
    setLiveStopwatchSnapshot({ running: true, startedAtMs: 1000, elapsedMsWhenPaused: 0, lapCount: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getLiveStopwatchSnapshot()?.lapCount).toBe(2);
    setLiveStopwatchSnapshot(null);
    expect(getLiveStopwatchSnapshot()).toBeNull();
    unsub();
  });
});
