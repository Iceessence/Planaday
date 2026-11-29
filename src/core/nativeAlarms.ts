// Unified Native OS (Capacitor LocalNotifications), Desktop (Electron/Web Notification),
// Audio Chimes (with custom volume & sound styles), and Background Docker ntfy Push Bridge.

import { audioEngine } from './audio';
import { getOrInitSettings } from './db';
import type { ChimeStyle, NotificationPreferences } from './types';

export const PLANADAY_ALERT_CHANNEL_ID = 'planaday_alerts';
export const PLANADAY_STATUS_CHANNEL_ID = 'planaday_status';

export type PersistentStatusSlot = 'clock' | 'timer' | 'stopwatch' | 'alarm';

const PERSISTENT_SLOT_IDS: Record<PersistentStatusSlot, number> = {
  clock: 910001,
  timer: 910002,
  stopwatch: 910003,
  alarm: 910004,
};

export interface NativeBridgeInfo {
  platform: 'capacitor-native' | 'electron-desktop' | 'web-pwa';
  canWakeWhenBrowserClosed: boolean;
}

interface CapacitorLocalNotificationItem {
  id: number;
  title: string;
  body: string;
  channelId?: string;
  ongoing?: boolean;
  autoCancel?: boolean;
  schedule?: { at: Date; allowWhileIdle?: boolean };
  sound?: string;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    LocalNotifications?: {
      checkPermissions?: () => Promise<{ display: string }>;
      requestPermissions: () => Promise<{ display: string }>;
      createChannel?: (channel: {
        id: string;
        name: string;
        description?: string;
        importance?: 1 | 2 | 3 | 4 | 5;
        visibility?: -1 | 0 | 1;
        vibration?: boolean;
        lights?: boolean;
        lightColor?: string;
      }) => Promise<void>;
      checkExactNotificationSetting?: () => Promise<{ exact_alarm: 'granted' | 'denied' | string }>;
      changeExactNotificationSetting?: () => Promise<{ exact_alarm: 'granted' | 'denied' | string }>;
      schedule: (opts: { notifications: CapacitorLocalNotificationItem[] }) => Promise<void>;
      cancel: (opts: { notifications: Array<{ id: number }> }) => Promise<void>;
    };
  };
}

let channelReadyPromise: Promise<void> | null = null;
let statusChannelReadyPromise: Promise<void> | null = null;

export function __resetNativeNotificationChannelStateForTests(): void {
  channelReadyPromise = null;
  statusChannelReadyPromise = null;
}

function getCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

export function detectRuntimePlatform(): NativeBridgeInfo {
  const cap = getCapacitor();
  if (cap?.isNativePlatform?.()) {
    return { platform: 'capacitor-native', canWakeWhenBrowserClosed: true };
  }
  if (typeof window !== 'undefined' && 'dayplanaDesktop' in window) {
    return { platform: 'electron-desktop', canWakeWhenBrowserClosed: true };
  }
  return { platform: 'web-pwa', canWakeWhenBrowserClosed: false };
}

function hashIdToInt(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h % 2000000000) + 1;
}

/**
 * Creates a High-Importance, Lock-Screen-Visible Android 8+ notification channel once per session.
 * Omitting `sound` uses Android's system default notification tone cleanly without requiring a custom res/raw file.
 */
export async function ensureNativeNotificationChannel(): Promise<void> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin?.createChannel) return;
  if (!channelReadyPromise) {
    channelReadyPromise = plugin
      .createChannel({
        id: PLANADAY_ALERT_CHANNEL_ID,
        name: 'Planaday Alerts & Timers',
        description: 'High-priority alarms, timers, calendar events, chores, and medication reminders',
        importance: 5, // MAX: heads-up banner + sound + wake
        visibility: 1, // PUBLIC: show on lock screen
        vibration: true,
        lights: true,
        lightColor: '#a97434',
      })
      .catch(() => {
        // Non-fatal (e.g. iOS or older WebView); allow retry later
        channelReadyPromise = null;
      });
  }
  await channelReadyPromise;
}

/**
 * Creates a silent, low-importance, lock-screen-visible Android 8+ channel for ongoing status notifications
 * (Current Time, Running Timers, Running Stopwatch, Next Upcoming Alarm) so they stay pinned without beeping.
 */
export async function ensureNativeStatusChannel(): Promise<void> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin?.createChannel) return;
  if (!statusChannelReadyPromise) {
    statusChannelReadyPromise = plugin
      .createChannel({
        id: PLANADAY_STATUS_CHANNEL_ID,
        name: 'Planaday Live Status (Clock, Stopwatch & Alarms)',
        description: 'Silent ongoing notifications showing current time, active timers, stopwatch, and upcoming alarms',
        importance: 2, // LOW: silent (no beep/popup), quietly visible in shade & lock screen
        visibility: 1, // PUBLIC: visible on lock screen
        vibration: false,
        lights: false,
      })
      .catch(() => {
        statusChannelReadyPromise = null;
      });
  }
  await statusChannelReadyPromise;
}

/**
 * Updates (or posts) a quiet ongoing notification in a fixed slot ID so it refreshes in place without duplicates.
 */
export async function upsertPersistentStatusNotification(
  slot: PersistentStatusSlot,
  title: string,
  body: string
): Promise<boolean> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return false;
  await ensureNativeStatusChannel();
  try {
    await plugin.schedule({
      notifications: [
        {
          id: PERSISTENT_SLOT_IDS[slot],
          title,
          body,
          channelId: PLANADAY_STATUS_CHANNEL_ID,
          ongoing: true,
          autoCancel: false,
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function clearPersistentStatusNotification(slot: PersistentStatusSlot): Promise<void> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return;
  try {
    await plugin.cancel({ notifications: [{ id: PERSISTENT_SLOT_IDS[slot] }] });
  } catch {
    // non-fatal
  }
}

export async function checkNativeExactAlarmStatus(): Promise<'granted' | 'denied' | 'unsupported'> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin?.checkExactNotificationSetting) return 'unsupported';
  try {
    const res = await plugin.checkExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export async function openNativeExactAlarmSettings(): Promise<'granted' | 'denied' | 'unsupported'> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin?.changeExactNotificationSetting) return 'unsupported';
  try {
    const res = await plugin.changeExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export async function requestAlarmNotificationPermission(): Promise<boolean> {
  const cap = getCapacitor();
  if (cap?.isNativePlatform?.() && cap.Plugins?.LocalNotifications) {
    try {
      await ensureNativeNotificationChannel();
      const perm = await cap.Plugins.LocalNotifications.requestPermissions();
      return perm.display === 'granted';
    } catch {
      return false;
    }
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') return true;
    if (Notification.permission !== 'denied') {
      try {
        const res = await Notification.requestPermission();
        return res === 'granted';
      } catch {
        return false;
      }
    }
  }
  return false;
}

/**
 * Schedules a real OS-level native alarm/timer/event notification on Android/iOS (Capacitor)
 * so alerts fire even when the app is closed and the screen is locked.
 * Automatically falls back to inexact scheduling if Android 14+ blocks `allowWhileIdle` before
 * the user grants "Alarms & reminders" permission.
 */
export async function scheduleNativeNotification(
  id: string,
  title: string,
  body: string,
  fireAtMs: number
): Promise<boolean> {
  if (!Number.isFinite(fireAtMs) || fireAtMs <= Date.now()) return false;
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return false;
  await ensureNativeNotificationChannel();
  const notifId = hashIdToInt(id);
  try {
    await plugin.schedule({
      notifications: [
        {
          id: notifId,
          title,
          body,
          channelId: PLANADAY_ALERT_CHANNEL_ID,
          schedule: { at: new Date(fireAtMs), allowWhileIdle: true },
        },
      ],
    });
    return true;
  } catch {
    // Android 14+ throws SecurityException when SCHEDULE_EXACT_ALARM is not granted yet.
    // Retry without allowWhileIdle so the reminder still delivers instead of silently dropping!
    try {
      await plugin.schedule({
        notifications: [
          {
            id: notifId,
            title,
            body,
            channelId: PLANADAY_ALERT_CHANNEL_ID,
            schedule: { at: new Date(fireAtMs) },
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Fires an immediate (or short-delay lock-screen test) native Android/iOS OS notification.
 * Returns true if handed to Capacitor LocalNotifications cleanly.
 */
export async function sendNativeImmediateNotification(
  title: string,
  body: string,
  delayMs = 0
): Promise<boolean> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return false;
  await ensureNativeNotificationChannel();
  const notifId = hashIdToInt(`now:${Date.now()}:${title}`);
  if (delayMs > 0) {
    return scheduleNativeNotification(`delay:${notifId}`, title, body, Date.now() + delayMs);
  }
  try {
    await plugin.schedule({
      notifications: [
        {
          id: notifId,
          title,
          body,
          channelId: PLANADAY_ALERT_CHANNEL_ID,
        },
      ],
    });
    return true;
  } catch {
    // Some Android versions prefer an explicit +500ms schedule timestamp over omitted schedule
    return scheduleNativeNotification(`immed:${notifId}`, title, body, Date.now() + 500);
  }
}

export async function cancelNativeNotification(id: string): Promise<void> {
  const cap = getCapacitor();
  if (cap?.isNativePlatform?.() && cap.Plugins?.LocalNotifications) {
    try {
      await cap.Plugins.LocalNotifications.cancel({
        notifications: [{ id: hashIdToInt(id) }],
      });
    } catch {
      // non-fatal
    }
  }
}

export function fireLocalAlert(
  title: string,
  body: string,
  chime: ChimeStyle | 'complete' = 'bell',
  prefs?: Partial<NotificationPreferences>
) {
  if (prefs?.enabled === false) return;
  const vol01 = Math.max(0, Math.min(1, (prefs?.volume ?? 75) / 100));
  const style = prefs?.chimeStyle ?? chime;
  if (prefs?.soundEnabled !== false && vol01 > 0) {
    audioEngine.playChime(style, vol01);
  }
  if (prefs?.osPushEnabled !== false) {
    const cap = getCapacitor();
    if (cap?.isNativePlatform?.() && cap.Plugins?.LocalNotifications) {
      void sendNativeImmediateNotification(title, body, 0);
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: '/icons/icon.svg' });
      } catch {
        // fallback to in-app chime/toast
      }
    }
  }
}

export interface ServerPushConfigPayload {
  ntfyPushUrl: string;
  timeZone: string;
  notifyTimers?: boolean;
  notifyAlarms?: boolean;
  notifyEvents?: boolean;
  eventLeadMinutes?: number;
  notifyChores?: boolean;
  choreReminderTime?: string;
}

/**
 * Syncs background push relay URL & notification preferences to the Docker server
 * so timers, alarms, upcoming events, and chores notify your phone even when Chrome is closed.
 */
export async function syncPushConfigToServer(
  serverBase: string,
  ntfyPushUrl: string,
  timeZone: string,
  prefs?: Partial<NotificationPreferences>
): Promise<boolean> {
  try {
    const base = serverBase.trim().replace(/\/+$/, '');
    const body: ServerPushConfigPayload = {
      ntfyPushUrl: ntfyPushUrl.trim(),
      timeZone,
      notifyTimers: prefs?.notifyTimers ?? true,
      notifyAlarms: prefs?.notifyAlarms ?? true,
      notifyEvents: prefs?.notifyEvents ?? true,
      eventLeadMinutes: prefs?.eventLeadMinutes ?? 15,
      notifyChores: prefs?.notifyChores ?? true,
      choreReminderTime: prefs?.choreReminderTime ?? '09:00',
    };
    const settings = await getOrInitSettings();
    const configured = (settings.syncServerUrl || '').trim().replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (base === configured && settings.syncAuthToken) headers.Authorization = `Bearer ${settings.syncAuthToken}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${base}/api/push-config`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(body),
      });
      return res.ok;
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return false;
  }
}

export interface LiveStopwatchSnapshot {
  running: boolean;
  /** Effective epoch start so elapsed ms = now - startedAtMs when running. */
  startedAtMs: number | null;
  elapsedMsWhenPaused: number;
  lapCount: number;
}

let liveStopwatchSnapshot: LiveStopwatchSnapshot | null = null;
const liveStopwatchListeners = new Set<() => void>();

export function setLiveStopwatchSnapshot(snapshot: LiveStopwatchSnapshot | null): void {
  liveStopwatchSnapshot = snapshot;
  for (const listener of liveStopwatchListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber error
    }
  }
}

export function getLiveStopwatchSnapshot(): LiveStopwatchSnapshot | null {
  return liveStopwatchSnapshot;
}

export function subscribeLiveStopwatch(listener: () => void): () => void {
  liveStopwatchListeners.add(listener);
  return () => {
    liveStopwatchListeners.delete(listener);
  };
}
