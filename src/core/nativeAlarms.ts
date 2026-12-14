// Unified Native OS (Capacitor LocalNotifications), Desktop (Electron/Web Notification),
// Audio Chimes (with custom volume & sound styles), and Background Docker ntfy Push Bridge.

import { audioEngine } from './audio';
import { getOrInitSettings } from './db';
import type { ChimeStyle, ChronometerNotificationAction, NotificationPreferences } from './types';

export const PLANADAY_ALERT_CHANNEL_ID = 'planaday_alerts';
export const PLANADAY_STATUS_CHANNEL_ID = 'planaday_status';
export const PLANADAY_CHRONOMETER_CHANNEL_ID = 'planaday_chronometer';

export interface NativeChronometerPayload {
  id: string;
  kind: 'timer' | 'stopwatch';
  title: string;
  body: string;
  subText?: string;
  linkedRecordId?: string | null;
  running: boolean;
  countDown: boolean;
  ongoing?: boolean;
  baseEpochMs: number;
  actions?: ChronometerNotificationAction[];
  liveTimeEnabled?: boolean;
  useCustomLayout?: boolean;
  showProgressBar?: boolean;
  lockScreenVisible?: boolean;
  groupMode?: 'individual' | 'grouped';
  quickAddSec?: number;
  progressMaxSec?: number;
  progressElapsedSec?: number;
  lapCount?: number;
  lastLapText?: string;
  staticTimeLabel?: string;
}

export interface NativeChronometerActionEvent {
  id: string;
  kind: 'timer' | 'stopwatch';
  action: ChronometerNotificationAction;
  deltaSec?: number;
  linkedRecordId?: string;
  timestampMs?: number;
}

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
    PlanadayAlarmAudio?: {
      getDeviceDiagnostics?: () => Promise<{
        androidApi?: number;
        targetSdk?: number;
        exactAlarms?: boolean;
        fullScreenAlarms?: boolean;
        notifications?: boolean;
        localNetwork?: boolean;
        localNetworkPermissionRequired?: boolean;
        permissionStates?: {
          localNetwork?: string;
          [key: string]: string | undefined;
        };
      }>;
      openAppPermissionSettings?: () => Promise<{ ok?: boolean }>;
      openExactAlarmSettings?: () => Promise<{ ok?: boolean }>;
      openFullScreenIntentSettings?: () => Promise<{ ok?: boolean }>;
      openNotificationSettings?: () => Promise<{ ok?: boolean }>;
      openBatteryOptimizationSettings?: () => Promise<{ ok?: boolean }>;
      requestRuntimePermission?: (opts: { permission: 'camera' | 'location_coarse' | 'location_fine' | 'notifications' | 'local_network' }) => Promise<{ status: string }>;
    };
    PlanadayChronometer?: {
      upsertChronometer: (opts: NativeChronometerPayload) => Promise<{ ok: boolean; notificationId?: number }>;
      cancelChronometer: (opts: { id: string }) => Promise<{ ok: boolean }>;
      cancelGroupSummary?: () => Promise<{ ok: boolean }>;
      drainPendingActions?: () => Promise<{ actions?: NativeChronometerActionEvent[] }>;
      addListener?: (
        eventName: 'chronometerAction',
        listenerFunc: (event: NativeChronometerActionEvent) => void
      ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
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
  if (!cap?.isNativePlatform?.()) return 'unsupported';
  const alarmAudio = cap.Plugins?.PlanadayAlarmAudio;
  if (alarmAudio?.getDeviceDiagnostics) {
    try {
      const diag = await alarmAudio.getDeviceDiagnostics();
      if (typeof diag?.exactAlarms === 'boolean') return diag.exactAlarms ? 'granted' : 'denied';
    } catch {
      // fall through to LocalNotifications check
    }
  }
  const plugin = cap.Plugins?.LocalNotifications;
  if (!plugin?.checkExactNotificationSetting) return 'unsupported';
  try {
    const res = await plugin.checkExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/** Reads the notification permission without asking for it. A permission not yet requested is 'unknown'. */
export async function checkNativeNotificationPermission(): Promise<'granted' | 'denied' | 'unknown'> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin?.checkPermissions) return 'unknown';
  try {
    const { display } = await plugin.checkPermissions();
    return display === 'granted' ? 'granted' : display === 'denied' ? 'denied' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function openNativeExactAlarmSettings(): Promise<'granted' | 'denied' | 'unsupported'> {
  const cap = getCapacitor();
  if (!cap?.isNativePlatform?.()) return 'unsupported';
  const alarmAudio = cap.Plugins?.PlanadayAlarmAudio;
  if (alarmAudio?.openExactAlarmSettings) {
    try {
      await alarmAudio.openExactAlarmSettings();
      return await checkNativeExactAlarmStatus();
    } catch {
      // fall through
    }
  }
  const plugin = cap.Plugins?.LocalNotifications;
  if (!plugin?.changeExactNotificationSetting) return 'unsupported';
  try {
    const res = await plugin.changeExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

export async function openNativeFullScreenIntentSettings(): Promise<boolean> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.openFullScreenIntentSettings) return false;
  try {
    await alarmAudio.openFullScreenIntentSettings();
    return true;
  } catch {
    return false;
  }
}

export async function openNativeNotificationSettings(): Promise<boolean> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.openNotificationSettings) return false;
  try {
    await alarmAudio.openNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export async function openNativeBatteryOptimizationSettings(): Promise<boolean> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.openBatteryOptimizationSettings) return false;
  try {
    await alarmAudio.openBatteryOptimizationSettings();
    return true;
  } catch {
    return false;
  }
}

export async function openNativeAppPermissionSettings(): Promise<boolean> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.openAppPermissionSettings) return false;
  try {
    await alarmAudio.openAppPermissionSettings();
    return true;
  } catch {
    return false;
  }
}

export type NativeLocalNetworkPermissionState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'permanently_denied'
  | 'not_applicable'
  | 'unknown';

export interface NativeLocalNetworkPermissionStatus {
  required: boolean;
  granted: boolean;
  state: NativeLocalNetworkPermissionState;
  androidApi?: number;
  targetSdk?: number;
}

export async function getNativeLocalNetworkPermissionStatus(): Promise<NativeLocalNetworkPermissionStatus> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.getDeviceDiagnostics) {
    return { required: false, granted: true, state: 'not_applicable' };
  }
  try {
    const diag = await alarmAudio.getDeviceDiagnostics();
    const androidApi = typeof diag?.androidApi === 'number' ? diag.androidApi : undefined;
    const targetSdk = typeof diag?.targetSdk === 'number' ? diag.targetSdk : undefined;
    const required = Boolean(
      diag?.localNetworkPermissionRequired ??
      (typeof androidApi === 'number' && typeof targetSdk === 'number' && androidApi >= 37 && targetSdk >= 37)
    );
    const rawState = diag?.permissionStates?.localNetwork;
    const state: NativeLocalNetworkPermissionState = !required
      ? 'not_applicable'
      : rawState === 'granted' || rawState === 'prompt' || rawState === 'denied' || rawState === 'permanently_denied' || rawState === 'not_applicable'
        ? rawState
        : diag?.localNetwork
          ? 'granted'
          : 'unknown';
    const granted = !required || Boolean(diag?.localNetwork) || state === 'granted';
    return { required, granted, state, androidApi, targetSdk };
  } catch {
    return { required: false, granted: true, state: 'unknown' };
  }
}

export async function requestNativeRuntimePermission(
  permission: 'camera' | 'location_coarse' | 'location_fine' | 'notifications' | 'local_network'
): Promise<'granted' | 'denied' | 'permanently_denied' | 'not_applicable' | 'unsupported'> {
  const cap = getCapacitor();
  const alarmAudio = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayAlarmAudio : null;
  if (!alarmAudio?.requestRuntimePermission) return 'unsupported';
  try {
    const res = await alarmAudio.requestRuntimePermission({ permission });
    if (res?.status === 'granted' || res?.status === 'denied' || res?.status === 'permanently_denied' || res?.status === 'not_applicable') {
      return res.status;
    }
    return 'denied';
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
  fireAtMs: number,
  visualOnly = false,
): Promise<boolean> {
  if (!Number.isFinite(fireAtMs) || fireAtMs <= Date.now()) return false;
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return false;
  await (visualOnly ? ensureNativeStatusChannel() : ensureNativeNotificationChannel());
  const channelId = visualOnly ? PLANADAY_STATUS_CHANNEL_ID : PLANADAY_ALERT_CHANNEL_ID;
  const notifId = hashIdToInt(id);
  try {
    await plugin.schedule({
      notifications: [
        {
          id: notifId,
          title,
          body,
          channelId,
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
            channelId,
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
  delayMs = 0,
  visualOnly = false,
): Promise<boolean> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.LocalNotifications : null;
  if (!plugin) return false;
  await (visualOnly ? ensureNativeStatusChannel() : ensureNativeNotificationChannel());
  const notifId = hashIdToInt(`now:${Date.now()}:${title}`);
  if (delayMs > 0) {
    return scheduleNativeNotification(`delay:${notifId}`, title, body, Date.now() + delayMs, visualOnly);
  }
  try {
    await plugin.schedule({
      notifications: [
        {
          id: notifId,
          title,
          body,
          channelId: visualOnly ? PLANADAY_STATUS_CHANNEL_ID : PLANADAY_ALERT_CHANNEL_ID,
        },
      ],
    });
    return true;
  } catch {
    // Some Android versions prefer an explicit +500ms schedule timestamp over omitted schedule
    return scheduleNativeNotification(`immed:${notifId}`, title, body, Date.now() + 500, visualOnly);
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
      void sendNativeImmediateNotification(title, body, 0, true);
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, icon: '/icons/icon.svg', silent: true });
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
): Promise<'saved' | 'temporary' | 'local-only'> {
  try {
    const { isProtectedSyncAddress } = await import('./credentialRotation');
    const { resolveSyncAuthenticationBase, getCandidateServerBases, testServerConnection } = await import('./sync');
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
    const { connectionManager, getServiceProfile } = await import('./connectionManager');
    const configured = (settings.syncServerUrl || '').trim().replace(/\/+$/, '');
    const normalizedInput = serverBase.trim().replace(/\/+$/, '');
    const knownBases = new Set([configured, ...getCandidateServerBases(settings)]);
    if (normalizedInput && !knownBases.has(normalizedInput)) return 'local-only';
    let base = await resolveSyncAuthenticationBase(settings);
    if (body.ntfyPushUrl && !isProtectedSyncAddress(base)) {
      const expected = settings.signedInServerId ?? settings.lastSyncServerId;
      if (!expected) return 'local-only';
      const candidates = getCandidateServerBases(settings).filter(isProtectedSyncAddress);
      const checks = await Promise.all(candidates.map(candidate => testServerConnection(candidate)));
      const chosen = candidates[checks.findIndex(result => result.ok && result.serverId === expected)];
      if (chosen === undefined) return 'local-only';
      base = chosen;
    }
    const notifProfile = getServiceProfile(settings, 'notifications_ntfy');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.syncAuthToken) headers.Authorization = `Bearer ${settings.syncAuthToken}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const started = Date.now();
    try {
      const res = await fetch(`${base}/api/push-config`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        credentials: 'omit', cache: 'no-store', redirect: 'error',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        if (notifProfile) {
          connectionManager.recordRequestFailure(notifProfile, base, {
            reason: `Push relay HTTP ${res.status}`,
            authRequired: res.status === 401 || res.status === 403,
            serverUnavailable: res.status >= 500,
          });
        }
        return 'local-only';
      }
      if (notifProfile) {
        connectionManager.recordRequestSuccess(notifProfile, base, {
          latencyMs: Date.now() - started,
          authVerified: Boolean(settings.syncAuthToken),
        });
      }
      const result = await res.json().catch(() => null) as { config?: { credentialStorage?: string } } | null;
      return result?.config?.credentialStorage === 'temporary' ? 'temporary' : 'saved';
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return 'local-only';
  }
}

export interface LiveStopwatchSnapshot {
  id?: string;
  label?: string;
  running: boolean;
  /** Effective epoch start so elapsed ms = now - startedAtMs when running. */
  startedAtMs: number | null;
  elapsedMsWhenPaused: number;
  lapCount: number;
  lastLapMs?: number | null;
}

export function formatChronometerDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(s / 86400);
  const hrs = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${p(hrs)}:${p(mins)}:${p(secs)}`;
  if (hrs > 0) return `${p(hrs)}:${p(mins)}:${p(secs)}`;
  return `${p(mins)}:${p(secs)}`;
}

let liveStopwatchSnapshot: LiveStopwatchSnapshot | null = null;
let liveExtraStopwatches: LiveStopwatchSnapshot[] = [];
const liveStopwatchListeners = new Set<() => void>();
const stopwatchCommandListeners = new Set<(cmd: { id: string; action: ChronometerNotificationAction }) => void>();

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

export function setLiveExtraStopwatches(list: LiveStopwatchSnapshot[]): void {
  liveExtraStopwatches = list;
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

export function getAllLiveStopwatches(): LiveStopwatchSnapshot[] {
  const out: LiveStopwatchSnapshot[] = [];
  if (liveStopwatchSnapshot && (liveStopwatchSnapshot.running || liveStopwatchSnapshot.elapsedMsWhenPaused > 0)) {
    out.push({ id: 'primary_stopwatch', label: 'Stopwatch', ...liveStopwatchSnapshot });
  }
  for (const extra of liveExtraStopwatches) {
    if (extra.running || extra.elapsedMsWhenPaused > 0) {
      out.push(extra);
    }
  }
  return out;
}

export function subscribeLiveStopwatch(listener: () => void): () => void {
  liveStopwatchListeners.add(listener);
  return () => {
    liveStopwatchListeners.delete(listener);
  };
}

export function emitStopwatchCommand(id: string, action: ChronometerNotificationAction): void {
  for (const listener of stopwatchCommandListeners) {
    try {
      listener({ id, action });
    } catch {
      // ignore
    }
  }
}

export function subscribeStopwatchCommands(
  listener: (cmd: { id: string; action: ChronometerNotificationAction }) => void
): () => void {
  stopwatchCommandListeners.add(listener);
  return () => {
    stopwatchCommandListeners.delete(listener);
  };
}

/**
 * Posts or updates a native Android OS Chronometer notification (setUsesChronometer + lock-screen actions).
 * Returns true if handled by the native PlanadayChronometer plugin; returns false if unavailable so callers
 * can cleanly fall back to LocalNotifications silent status notifications.
 */
export async function upsertNativeChronometerNotification(payload: NativeChronometerPayload): Promise<boolean> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayChronometer : null;
  if (!plugin) return false;
  try {
    const res = await plugin.upsertChronometer({
      ...payload,
      ongoing: payload.ongoing !== false,
    });
    return Boolean(res?.ok !== false);
  } catch {
    return false;
  }
}

export async function cancelNativeChronometerNotification(id: string): Promise<boolean> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayChronometer : null;
  if (!plugin) return false;
  try {
    await plugin.cancelChronometer({ id });
    return true;
  } catch {
    return false;
  }
}

export async function cancelNativeChronometerGroupSummary(): Promise<void> {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayChronometer : null;
  if (!plugin?.cancelGroupSummary) return;
  try {
    await plugin.cancelGroupSummary();
  } catch {
    // non-fatal
  }
}

export function hasNativeChronometerPlugin(): boolean {
  const cap = getCapacitor();
  return Boolean(cap?.isNativePlatform?.() && cap.Plugins?.PlanadayChronometer);
}

export function subscribeNativeChronometerActions(
  handler: (event: NativeChronometerActionEvent) => void
): () => void {
  const cap = getCapacitor();
  const plugin = cap?.isNativePlatform?.() ? cap.Plugins?.PlanadayChronometer : null;
  if (!plugin) return () => undefined;

  let removed = false;
  let handleRemove: (() => void) | null = null;

  const drain = () => {
    if (!plugin.drainPendingActions) return;
    void plugin.drainPendingActions().then((res) => {
      if (removed || !Array.isArray(res?.actions)) return;
      for (const ev of res.actions) handler(ev);
    }).catch(() => undefined);
  };

  if (plugin.addListener) {
    const maybePromise = plugin.addListener('chronometerAction', (ev) => {
      if (!removed) handler(ev);
    });
    if (maybePromise && typeof (maybePromise as Promise<{ remove: () => Promise<void> }>).then === 'function') {
      void (maybePromise as Promise<{ remove: () => Promise<void> }>).then((h) => {
        if (removed) void h.remove();
        else handleRemove = () => void h.remove();
      });
    } else if (maybePromise && 'remove' in maybePromise) {
      handleRemove = () => (maybePromise as { remove: () => void }).remove();
    }
  }

  drain();
  const onVis = () => {
    if (typeof document !== 'undefined' && !document.hidden) drain();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVis);
  }

  return () => {
    removed = true;
    handleRemove?.();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVis);
    }
  };
}
