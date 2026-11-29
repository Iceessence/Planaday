import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetNativeNotificationChannelStateForTests,
  checkNativeExactAlarmStatus,
  fireLocalAlert,
  PLANADAY_ALERT_CHANNEL_ID,
  requestAlarmNotificationPermission,
  scheduleNativeNotification,
  sendNativeImmediateNotification,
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
});
