// Decides which alarms may ring on this device and keeps the Android scheduler in step with the planner.
//
// The planner record is the source of truth. A record that is trashed, disabled, missing, or no longer available to
// this account is not eligible, whatever an older registration says. Android keeps its own durable copy of the result
// (android-native/PlanadayAlarmLedger.java), because callbacks arrive while the WebView is not running.

import {
  alarmScheduleRevision, computeNextAlarmTrigger, computeUpcomingAlarmOccurrences, formatRepeatDaysSummary,
  isCompletedOnce, normalizeAlarmAdvanceReminderMin, normalizeAlarmPayload, normalizeUpcomingAlarmWindowHours,
  skipAlarmOccurrencePayload, undoSkipAlarmOccurrencePayload,
  type AlarmTimingSample,
} from './alarmSchedule';
import { resolveAudioStreamForCategory } from './audioCoordinator';
import { alarmVolumePercent } from './alarmVolume';
import { applyNativeUnpins, normalizeAlarmPins, pruneAlarmPins, type NativeUnpin } from './alarmPins';
import {
  blobToArrayBuffer, db, DEFAULT_AUDIO_ROUTING_PREFS, getDevicePrefs, getOrInitSettings, subscribeDevicePrefs, updateDevicePrefs,
  type DeviceLocalPrefs,
} from './db';
import { cancelNativeNotification, scheduleNativeNotification } from './nativeAlarms';
import { isRecordVisibleForProfile } from './recordVisibility';
import { recordRenderIssue } from './recordValidation';
import { registerAlarmChangeHook, type AlarmChange } from './repository';
import type { AppSettings, LifeRecord } from './types';
import { alarmRingingLimitMs, isMissedAlarmOccurrence, mergeMissedAlarmOccurrences, type MissedAlarmOccurrence } from '../../server/alarmOccurrenceState.js';
import { persistMissedAlarm } from './alarmRuntime';

const OCCURRENCES_PER_ALARM = 64;
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000];
const BRIDGE_TIMEOUT_MS = 4_000;

export type AlarmIneligibleReason =
  | 'missing' | 'damaged' | 'trashed' | 'disabled' | 'archived' | 'other_account' | 'conflict' | 'notifications_off';

export interface AlarmDiagnosticsState {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  pendingRetry: boolean;
  degraded: string[];
  inexactAlarms: string[];
  /**
   * Prompt 2.4.1A1: whether Android lets Planaday show pinned alarm notifications (null until Android has answered, or
   * on a device without them), and which alarms it shows right now.
   */
  pinnedNotificationsAllowed: boolean | null;
  pinnedNotificationIds: string[];
}

interface NativeAlarmRequest {
  alarmId: string;
  revision: string;
  retainOnly: boolean;
  occurrences: Array<{ atMs: number; local: string }>;
  [param: string]: unknown;
}

export interface NativeAlarmRegistryEntry {
  alarmId: string;
  entryType?: 'alarm' | 'timer' | string;
  revision: string;
  active: boolean;
  reason?: string;
  changedAtMs?: number;
  nextAtMs?: number;
  snoozeAtMs?: number;
  exact?: boolean;
  scheduleApi?: string;
  scheduledAtWallMs?: number;
  timeZoneId?: string;
  error?: string;
}

export interface NativeAlarmRegistry {
  initialized: boolean;
  corrupt?: boolean;
  activeAlertId?: string | null;
  canScheduleExactAlarms?: boolean;
  canUseFullScreenIntent?: boolean;
  notificationsEnabled?: boolean;
  powerSaveMode?: boolean;
  deviceIdleMode?: boolean;
  ignoringBatteryOptimizations?: boolean;
  osNextAlarmClockMs?: number;
  osNextAlarmIsPlanaday?: boolean;
  timeZoneId?: string;
  entries: NativeAlarmRegistryEntry[];
  events: Array<{ atMs: number; alarmId: string; kind: string; detail: string }>;
  timingSamples?: AlarmTimingSample[];
}

interface NativePendingSkip {
  alarmId: string;
  localKey: string;
  atMs: number;
  skippedAtMs: number;
  revision?: string;
  kind?: string;
}

interface NativeUpcomingConfig {
  enabled: boolean;
  windowHours: number;
  showActions: boolean;
  groupMode: 'grouped' | 'summary_only';
  privacyPrivate: boolean;
  advanceEnabled: boolean;
  advanceMin: number;
  notificationsEnabled: boolean;
  notifyAlarms: boolean;
  use24Hour: boolean;
}

interface NativeAlarmScheduler {
  reconcileAlarms?: (opts: {
    scope: string; seq: number; alarms: NativeAlarmRequest[]; knownIds: string[];
    /** Countdown timers that may still ring. Android stops any other timer it holds. */
    timerIds: string[];
    upcomingConfig?: NativeUpcomingConfig;
    /** Prompt 2.4.1A1: the alarms pinned to notifications on this device, with when each pin was switched on. */
    pinnedAlarms?: Array<{ alarmId: string; sinceMs: number }>;
  }) => Promise<{
    ok: boolean;
    results?: Array<{ alarmId: string; armed: boolean; exact?: boolean; scheduleApi?: string; atMs?: number; error?: string }>;
    fired?: Array<{ alarmId: string; revision: string; atMs: number }>;
    missed?: Array<MissedAlarmOccurrence & { alarmId: string; revision: string }>;
    pendingSkips?: NativePendingSkip[];
    snoozes?: Array<{ alarmId: string; atMs: number }>;
    pendingUnpins?: NativeUnpin[];
    pinnedNotifications?: { allowed: boolean; shown: string[] };
  }>;
  skipAlarmOccurrence?: (opts: { alarmId: string; localKey: string; atMs: number; revision?: string }) => Promise<{ ok: boolean; alreadySkipped?: boolean; reason?: string }>;
  undoSkipAlarmOccurrence?: (opts: { alarmId: string; localKey: string; atMs: number }) => Promise<{ ok: boolean; reason?: string }>;
  refreshUpcomingAlarms?: () => Promise<{ ok: boolean }>;
  drainPendingRoute?: () => Promise<{ route?: string }>;
  scheduleNativeTimer?: (opts: {
    timerId: string;
    seq: number;
    remainingMs: number;
    targetWallMs: number;
    title: string;
    body: string;
    usage: string;
    soundId: string;
    volume: string;
    configuredVolume?: string;
    rampSec: string;
    loop: string;
    vibrate: string;
    musicPolicy: string;
    duckLevel: string;
    autoResume: string;
  }) => Promise<{ ok: boolean; exact?: boolean; scheduleApi?: string; error?: string }>;
  cancelNativeTimer?: (opts: { timerId: string; seq: number; reason?: string }) => Promise<{ ok: boolean }>;
  cacheCustomAlarmSound?: (opts: { soundId: string; base64: string; ext: string }) => Promise<{ ok: boolean; bytes?: number }>;
  invalidateAlarm?: (opts: { alarmId: string; seq: number; reason: string }) => Promise<{ ok: boolean }>;
  snoozeAlarm?: (opts: { alarmId: string; atMs: number }) => Promise<{ ok: boolean }>;
  claimOccurrence?: (opts: { alarmId: string; atMs: number }) => Promise<{ claimed: boolean }>;
  getAlarmRegistry?: () => Promise<NativeAlarmRegistry>;
}

interface PendingNotification { id: number; title?: string; extra?: Record<string, unknown> | null }

interface NotificationScheduler {
  getPending?: () => Promise<{ notifications: PendingNotification[] }>;
  cancel: (opts: { notifications: Array<{ id: number }> }) => Promise<void>;
}

function nativePlugins(): { PlanadayAlarmAudio?: NativeAlarmScheduler; LocalNotifications?: NotificationScheduler } | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean;
    Plugins?: { PlanadayAlarmAudio?: NativeAlarmScheduler; LocalNotifications?: NotificationScheduler } } }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins ?? null : null;
}

/** True when Android owns alarm delivery through the durable ledger. */
export function hasNativeAlarmLedger(): boolean {
  return Boolean(nativePlugins()?.PlanadayAlarmAudio?.reconcileAlarms);
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Android did not answer in time.')), BRIDGE_TIMEOUT_MS);
    work.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

let lastSeq = 0;
function nextSeq(): number {
  lastSeq = Math.max(lastSeq + 1, Date.now());
  return lastSeq;
}

function belongsToAccount(record: LifeRecord, settings: Pick<AppSettings, 'signedInUserId'>): boolean {
  if (record.sharePermission === 'read' || record.sharePermission === 'edit') return Boolean(settings.signedInUserId);
  return !record.ownerUserId || record.ownerUserId === (settings.signedInUserId ?? 'usr_owner');
}

/**
 * Why a record may not ring, or null when it may. The visible workspace, profile and view scope are left out on
 * purpose: looking at something else must not cancel an alarm that was set.
 */
export function alarmIneligibility(
  record: LifeRecord | null | undefined,
  settings: Pick<AppSettings, 'signedInUserId' | 'notificationsEnabled' | 'notificationPrefs'>,
  conflictedIds: ReadonlySet<string> = new Set(),
  nowMs = Date.now()
): AlarmIneligibleReason | null {
  if (!record || record.type !== 'alarm') return 'missing';
  // Prompt 2.0 (KI-114-2): a damaged alarm stays quiet and is listed for repair instead of breaking every alarm.
  if (recordRenderIssue(record)) return 'damaged';
  if (record.deletedAt) return 'trashed';
  if (record.status !== 'active') return 'archived';
  const payload = record.payload as Record<string, unknown>;
  if (payload.enabled === false && !isCompletedOnce(payload, nowMs)) return 'disabled';
  if (!belongsToAccount(record, settings)) return 'other_account';
  if (conflictedIds.has(record.id)) return 'conflict';
  if (!settings.notificationsEnabled || !settings.notificationPrefs.enabled || !settings.notificationPrefs.notifyAlarms) return 'notifications_off';
  return null;
}

/** Alarms whose other copy was deleted or disabled elsewhere stay quiet until the user resolves the conflict. */
export async function conflictedAlarmIds(): Promise<Set<string>> {
  const conflicts = await db.syncConflicts.filter(item => !item.resolved && item.remoteRecord?.type === 'alarm').toArray();
  return new Set(conflicts.filter(item => item.remoteRecord.deletedAt ||
    (item.remoteRecord.payload as Record<string, unknown>)?.enabled === false).map(item => item.recordId));
}

/** Last check before any sound. Reads the stored record instead of trusting a scheduled callback or React state. */
export async function canAlarmRingNow(alarmId: string): Promise<LifeRecord | null> {
  const [record, settings, conflicts] = await Promise.all([db.records.get(alarmId), getOrInitSettings(), conflictedAlarmIds()]);
  return record && !alarmIneligibility(record, settings, conflicts) ? record : null;
}

const listeners = new Set<() => void>();
const snoozeListeners = new Set<() => void>();
let nativeSnoozes = new Map<string, number>();
let diagnostics: AlarmDiagnosticsState = {
  lastAttemptAt: null, lastSuccessAt: null, lastError: null, pendingRetry: false, degraded: [], inexactAlarms: [],
  pinnedNotificationsAllowed: null, pinnedNotificationIds: [],
};
const cachedNativeSounds = new Set<string>();

export function getNativeAlarmSnoozes(): Map<string, number> {
  return new Map(nativeSnoozes);
}

export function subscribeAlarmSnoozes(listener: () => void): () => void {
  snoozeListeners.add(listener);
  return () => snoozeListeners.delete(listener);
}

export function setTrackedAlarmSnooze(alarmId: string, atMs: number | null): void {
  const prev = nativeSnoozes.get(alarmId);
  if (atMs === null || atMs <= Date.now()) {
    if (prev === undefined) return;
    nativeSnoozes.delete(alarmId);
  } else {
    if (prev === atMs) return;
    nativeSnoozes.set(alarmId, atMs);
  }
  for (const listener of snoozeListeners) listener();
}

function replaceNativeSnoozes(items: Array<{ alarmId: string; atMs: number }>, nowMs: number): void {
  const next = new Map<string, number>();
  for (const item of items) {
    if (item && typeof item.alarmId === 'string' && typeof item.atMs === 'number' && item.atMs > nowMs) {
      next.set(item.alarmId, item.atMs);
    }
  }
  nativeSnoozes = next;
  for (const listener of snoozeListeners) listener();
}

async function ensureCustomSoundCachedNatively(soundId: string): Promise<void> {
  if (!soundId.startsWith('blob:') || cachedNativeSounds.has(soundId)) return;
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.cacheCustomAlarmSound) return;
  const hash = soundId.slice(5);
  try {
    const rec = await db.blobs.get(hash);
    const raw = rec?.data || rec?.blob;
    if (!raw) return;
    const ab = await blobToArrayBuffer(raw);
    const bytes = new Uint8Array(ab);
    if (bytes.byteLength === 0 || bytes.byteLength > 8 * 1024 * 1024) return;
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + 8192)));
    }
    const extFromName = rec?.name?.split('.').pop()?.toLowerCase() || '';
    const ext = /^[a-z0-9]{2,5}$/.test(extFromName)
      ? extFromName
      : rec?.mimeType?.includes('wav')
        ? 'wav'
        : rec?.mimeType?.includes('ogg')
          ? 'ogg'
          : 'mp3';
    const res = await withTimeout(plugin.cacheCustomAlarmSound({ soundId, base64: btoa(bin), ext }));
    if (res?.ok) cachedNativeSounds.add(soundId);
  } catch {
    // Non-fatal: Android falls back cleanly to built-in alarm tone if custom cache fails.
  }
}

export function getAlarmDiagnostics(): AlarmDiagnosticsState {
  return diagnostics;
}

export function subscribeAlarmDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(patch: Partial<AlarmDiagnosticsState>) {
  diagnostics = { ...diagnostics, ...patch };
  for (const listener of listeners) listener();
}

export async function readNativeAlarmRegistry(): Promise<NativeAlarmRegistry | null> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.getAlarmRegistry) return null;
  return withTimeout(plugin.getAlarmRegistry());
}

let running: Promise<void> | null = null;
let again = false;
let retry: ReturnType<typeof setTimeout> | null = null;
let retryIndex = 0;

/** Bring Android in line with the stored records. Calls made while one is running share a single follow-up run. */
export function reconcileAlarms(): Promise<void> {
  if (!nativePlugins()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await runReconcile();
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

async function runReconcile(): Promise<void> {
  if (retry) { clearTimeout(retry); retry = null; }
  publish({ lastAttemptAt: new Date().toISOString() });
  try {
    // Take the sequence first. A deletion that lands after this point gets a higher number and wins.
    const seq = nextSeq();
    const [settings, records, conflicts, timers, devicePrefs] = await Promise.all([getOrInitSettings(),
      db.records.where('type').equals('alarm').toArray(), conflictedAlarmIds(), db.records.where('type').equals('timer').toArray(),
      getDevicePrefs()]);
    const now = new Date();
    const routing = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(settings.notificationPrefs.audioRouting ?? {}) };
    const alarms: NativeAlarmRequest[] = [];
    for (const record of records) {
      if (alarmIneligibility(record, settings, conflicts, now.getTime())) continue;
      try {
        const payload = record.payload as Record<string, unknown>;
        const p = normalizeAlarmPayload(payload);
        alarms.push({
          alarmId: record.id,
          revision: alarmScheduleRevision(payload),
          retainOnly: !isRecordVisibleForProfile(record, settings.activeProfileId),
          occurrences: p.enabled ? computeUpcomingAlarmOccurrences(payload, now, OCCURRENCES_PER_ALARM) : [],
          ...(p.skippedOccurrences?.length ? { skippedOccurrences: p.skippedOccurrences } : {}),
          ...(p.unskippedOccurrences?.length ? { unskippedOccurrences: p.unskippedOccurrences } : {}),
          title: `⏰ ${record.title}`.slice(0, 200),
          plainTitle: (record.title || 'Planaday Alarm').slice(0, 180),
          repeatSummary: formatRepeatDaysSummary(p.repeatDays, p.scheduleType, p.scheduleDate).slice(0, 120),
          profile: (p.profile || '').slice(0, 80),
          body: `${p.time} (${p.profile})`.slice(0, 200),
          usage: resolveAudioStreamForCategory('alarm', routing),
          soundId: p.ringtone && p.ringtone !== 'default' ? p.ringtone : 'sunrise_harp',
          volume: String(settings.notificationPrefs.soundEnabled === false ? 0 : alarmVolumePercent(p.volume) / 100),
          configuredVolume: String(alarmVolumePercent(p.volume) / 100),
          rampSec: String(p.volumeRampSec ?? 15),
          loop: 'true',
          vibrate: String(settings.notificationPrefs.vibrateEnabled !== false && p.vibrate !== false),
          musicPolicy: routing.alarmMusicPolicy,
          duckLevel: String(Math.max(0.05, Math.min(0.8, routing.duckLevelPct / 100))),
          autoResume: String(routing.autoResumeMusicAfterAlert),
          snoozeMin: String(p.snoozeMin),
          maxRingMs: String(alarmRingingLimitMs(payload.ringingLimitV1, settings.notificationPrefs.alarmMaxRingMinutes)),
          autoSnoozeOnExpiry: String(settings.notificationPrefs.alarmAutoSnoozeOnExpiry === true && p.maxSnoozes > 0),
        });
      } catch (error) {
        // One alarm whose schedule cannot be computed must not stop every other alarm from being scheduled.
        console.error('Planaday: an alarm could not be scheduled', error);
      }
    }
    const plugin = nativePlugins()?.PlanadayAlarmAudio;
    if (!plugin?.reconcileAlarms) {
      await reconcileNotifications(records.filter(record => !alarmIneligibility(record, settings, conflicts, now.getTime())), now);
      publish({ lastSuccessAt: new Date().toISOString(), lastError: null, pendingRetry: false, inexactAlarms: [] });
      return;
    }
    for (const item of alarms) {
      if (typeof item.soundId === 'string' && item.soundId.startsWith('blob:')) {
        await ensureCustomSoundCachedNatively(item.soundId);
      }
    }
    const timerIds = timerAlertsEnabled(settings) ? timers.filter(isRunningTimer).map(record => record.id) : [];
    const alarmCatPrefs = settings.notificationPrefs.categoryPrefs?.alarms;
    const upcomingConfig: NativeUpcomingConfig = {
      enabled: Boolean(settings.notificationPrefs.persistentUpcomingAlarmNotification),
      windowHours: normalizeUpcomingAlarmWindowHours(settings.notificationPrefs.upcomingAlarmWindowHours),
      showActions: settings.notificationPrefs.upcomingAlarmShowActions !== false,
      groupMode: settings.notificationPrefs.upcomingAlarmGroupMode === 'summary_only' ? 'summary_only' : 'grouped',
      privacyPrivate: Boolean(alarmCatPrefs?.detailLevel === 'private' || alarmCatPrefs?.hideSensitiveOnLockScreen),
      advanceEnabled: Boolean(settings.notificationPrefs.alarmAdvanceReminderEnabled),
      advanceMin: normalizeAlarmAdvanceReminderMin(settings.notificationPrefs.alarmAdvanceReminderMin),
      notificationsEnabled: Boolean(settings.notificationsEnabled && settings.notificationPrefs.enabled),
      notifyAlarms: Boolean(settings.notificationPrefs.notifyAlarms),
      use24Hour: settings.timeFormat === '24h',
    };
    const pinnedAlarms = notificationPinsFor(devicePrefs, new Set(records.map(record => record.id)));
    lastPinSignature = pinSignature(devicePrefs);
    const result = await withTimeout(plugin.reconcileAlarms({
      scope: db.name, seq, alarms, knownIds: records.map(record => record.id), timerIds, upcomingConfig, pinnedAlarms,
    }));
    await reconcileNotifications([], now);
    if (Array.isArray(result.snoozes)) {
      replaceNativeSnoozes(result.snoozes, now.getTime());
    }
    const ingestedSkips = await ingestNativePendingSkips(result.pendingSkips ?? [], records);
    // An Unpin tapped in a notification becomes this device's preference; the next request acknowledges it.
    if (Array.isArray(result.pendingUnpins) && result.pendingUnpins.length) await ingestNativeUnpins(result.pendingUnpins);
    if (result.pinnedNotifications) {
      publish({
        pinnedNotificationsAllowed: Boolean(result.pinnedNotifications.allowed),
        pinnedNotificationIds: Array.isArray(result.pinnedNotifications.shown) ? result.pinnedNotifications.shown.filter(id => typeof id === 'string') : [],
      });
    }
    if (Array.isArray(result.missed)) {
      const byId = new Map(records.map(record => [record.id, record]));
      for (const item of result.missed) {
        if (!isMissedAlarmOccurrence(item) || typeof item.alarmId !== 'string' || typeof item.revision !== 'string') continue;
        const record = byId.get(item.alarmId);
        if (!record || !belongsToAccount(record, settings) || conflicts.has(item.alarmId)) continue;
        const previous = mergeMissedAlarmOccurrences(record.payload.missedOccurrencesV1);
        if (previous.some(value => value.key === item.key && value.atMs === item.atMs && (value.reason === item.reason || value.reason === 'duration_expired'))) continue;
        await persistMissedAlarm(item.alarmId, item, item.reason);
      }
    }
    await recordCompletedOnce(result.fired ?? [], records);
    if (ingestedSkips > 0) again = true;
    retryIndex = 0;
    const resultItems = result.results ?? [];
    publish({
      lastSuccessAt: new Date().toISOString(),
      lastError: null,
      pendingRetry: false,
      degraded: resultItems.filter(item => item.error && item.error !== 'stale').map(item => item.alarmId),
      inexactAlarms: resultItems.filter(item => item.armed && item.exact === false).map(item => item.alarmId),
    });
    if (resultItems.some(item => item.error === 'stale')) again = true;
  } catch (error) {
    scheduleRetry(error);
  }
}

function scheduleRetry(error: unknown) {
  const delay = RETRY_DELAYS_MS[Math.min(retryIndex++, RETRY_DELAYS_MS.length - 1)];
  publish({ lastError: error instanceof Error ? error.message : 'Alarm update failed.', pendingRetry: true });
  if (retry) clearTimeout(retry);
  retry = setTimeout(() => { retry = null; void reconcileAlarms(); }, delay);
}

/** The notification pins sent to Android: only alarms that still exist in this workspace. */
function notificationPinsFor(prefs: DeviceLocalPrefs, existing: ReadonlySet<string>): Array<{ alarmId: string; sinceMs: number }> {
  const pins = normalizeAlarmPins(prefs.alarmPins);
  return Object.entries(pins)
    .filter(([alarmId, pin]) => pin.notification && existing.has(alarmId))
    .map(([alarmId, pin]) => ({ alarmId, sinceMs: pin.notificationAtMs }));
}

/** Changes whenever a notification pin is switched, so a change reaches Android without touching any alarm. */
function pinSignature(prefs: DeviceLocalPrefs): string {
  const pins = normalizeAlarmPins(prefs.alarmPins);
  return Object.entries(pins).filter(([, pin]) => pin.notification)
    .map(([alarmId, pin]) => alarmId + '@' + pin.notificationAtMs).sort().join('|');
}

let lastPinSignature: string | null = null;
let stopFollowingPins: (() => void) | null = null;

/** Records Unpin taps made in Android notifications (the later change wins). Returns how many pins changed. */
export async function ingestNativeUnpins(unpins: readonly NativeUnpin[]): Promise<number> {
  let changed = 0;
  await updateDevicePrefs(current => {
    const before = normalizeAlarmPins(current.alarmPins);
    const after = applyNativeUnpins(before, unpins);
    if (after === before) return current;
    changed = Object.keys(before).filter(id => before[id].notification && !after[id]?.notification).length;
    return { ...current, alarmPins: { ...after } };
  });
  return changed;
}

/**
 * Forgets the pins of alarms that no longer exist (deleted permanently or purged from Trash). An alarm in Trash keeps
 * its pin until it is purged, so restoring it from Trash restores the pin.
 */
export async function pruneDeletedAlarmPins(): Promise<number> {
  const prefs = await getDevicePrefs();
  const pins = normalizeAlarmPins(prefs.alarmPins);
  if (Object.keys(pins).length === 0) return 0;
  const existing = new Set((await db.records.where('type').equals('alarm').primaryKeys()) as string[]);
  let removed = 0;
  await updateDevicePrefs(current => {
    const before = normalizeAlarmPins(current.alarmPins);
    const after = pruneAlarmPins(before, existing);
    if (after === before) return current;
    removed = Object.keys(before).length - Object.keys(after).length;
    return { ...current, alarmPins: { ...after } };
  });
  return removed;
}

/** Persists native "Skip this one" actions performed while the WebView was closed into IndexedDB records. */
export async function ingestNativePendingSkips(
  pendingSkips: NativePendingSkip[],
  preloaded?: LifeRecord[]
): Promise<number> {
  if (!pendingSkips.length) return 0;
  const { updateRecord } = await import('./repository');
  let applied = 0;
  for (const item of pendingSkips) {
    if (!item || !item.alarmId || !item.localKey) continue;
    const record = preloaded?.find(candidate => candidate.id === item.alarmId) ?? await db.records.get(item.alarmId);
    if (!record || record.type !== 'alarm' || record.deletedAt || record.status !== 'active') continue;
    const raw = (record.payload ?? {}) as Record<string, unknown>;
    if (item.revision && alarmScheduleRevision(raw) !== item.revision) continue;
    const outcome = skipAlarmOccurrencePayload(raw, item.localKey, item.atMs, item.skippedAtMs || Date.now());
    if (!outcome.ok || !outcome.changed) continue;
    // Allow importing a native skip even if the occurrence time has since elapsed while the app was closed.
    await updateRecord(item.alarmId, current => {
      const curRaw = (current.payload ?? {}) as Record<string, unknown>;
      if (item.revision && alarmScheduleRevision(curRaw) !== item.revision) return current;
      const stamped = skipAlarmOccurrencePayload(curRaw, item.localKey, item.atMs, item.skippedAtMs || Date.now());
      return stamped.changed ? { ...current, payload: stamped.payload } : current;
    }, { skipUndo: true });
    if (item.localKey.startsWith('snooze:')) setTrackedAlarmSnooze(item.alarmId, null);
    applied++;
  }
  return applied;
}

/** Skips a single scheduled (or snoozed) alarm occurrence in IndexedDB and immediately updates Android's native ledger. */
export async function skipAlarmOccurrence(
  alarmId: string,
  localKey: string,
  atMs: number,
  nowMs = Date.now()
): Promise<{ ok: boolean; changed: boolean; reason?: string }> {
  const record = await db.records.get(alarmId);
  if (!record || record.type !== 'alarm' || record.deletedAt || record.status !== 'active') {
    return { ok: false, changed: false, reason: 'unavailable' };
  }
  const raw = (record.payload ?? {}) as Record<string, unknown>;
  const rev = alarmScheduleRevision(raw);
  const planned = skipAlarmOccurrencePayload(raw, localKey, atMs, nowMs);
  if (!planned.ok) return { ok: false, changed: false, reason: planned.reason };
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (plugin?.skipAlarmOccurrence) {
    try {
      const nativeRes = await withTimeout(plugin.skipAlarmOccurrence({ alarmId, localKey, atMs, revision: rev }));
      if (nativeRes && !nativeRes.ok && nativeRes.reason === 'currently_ringing') {
        return { ok: false, changed: false, reason: 'currently_ringing' };
      }
    } catch {
      // Proceed with durable IndexedDB update; reconcileAlarms retries native update.
    }
  }
  if (planned.changed) {
    const { updateRecord } = await import('./repository');
    await updateRecord(alarmId, current => {
      const res = skipAlarmOccurrencePayload((current.payload ?? {}) as Record<string, unknown>, localKey, atMs, nowMs);
      return res.changed ? { ...current, payload: res.payload } : current;
    });
  }
  if (localKey.startsWith('snooze:')) setTrackedAlarmSnooze(alarmId, null);
  return { ok: true, changed: planned.changed, reason: planned.reason };
}

/** Undoes a single occurrence skip while the occurrence time is still in the future. */
export async function undoSkipAlarmOccurrence(
  alarmId: string,
  localKey: string,
  atMs: number,
  nowMs = Date.now()
): Promise<{ ok: boolean; changed: boolean; reason?: string }> {
  const record = await db.records.get(alarmId);
  if (!record || record.type !== 'alarm' || record.deletedAt || record.status !== 'active') {
    return { ok: false, changed: false, reason: 'unavailable' };
  }
  const raw = (record.payload ?? {}) as Record<string, unknown>;
  const planned = undoSkipAlarmOccurrencePayload(raw, localKey, atMs, nowMs);
  if (!planned.ok) return { ok: false, changed: false, reason: planned.reason };
  const { updateRecord } = await import('./repository');
  await updateRecord(alarmId, current => {
    const res = undoSkipAlarmOccurrencePayload((current.payload ?? {}) as Record<string, unknown>, localKey, atMs, nowMs);
    return res.changed ? { ...current, payload: res.payload } : current;
  });
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (plugin?.undoSkipAlarmOccurrence) {
    try {
      await withTimeout(plugin.undoSkipAlarmOccurrence({ alarmId, localKey, atMs }));
    } catch {
      // Reconcile follows automatically from updateRecord hook.
    }
  }
  return { ok: true, changed: planned.changed };
}

export async function refreshNativeUpcomingAlarms(): Promise<void> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.refreshUpcomingAlarms) return;
  try {
    await withTimeout(plugin.refreshUpcomingAlarms());
  } catch {
    // Non-fatal
  }
}

export async function drainNativeAlarmRoute(): Promise<string | null> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.drainPendingRoute) return null;
  try {
    const res = await withTimeout(plugin.drainPendingRoute());
    return typeof res?.route === 'string' && res.route ? res.route : null;
  } catch {
    return null;
  }
}

/** Android can deliver a one-time alarm while the planner is closed. Turn it off the next time the planner runs. */
async function recordCompletedOnce(fired: Array<{ alarmId: string; revision: string; atMs: number }>, records: LifeRecord[]) {
  for (const item of fired) {
    const record = records.find(candidate => candidate.id === item.alarmId);
    const payload = record?.payload as Record<string, unknown> | undefined;
    if (!payload || payload.enabled === false || payload.scheduleType !== 'once') continue;
    if (alarmScheduleRevision(payload) !== item.revision) continue;
    // Turned on again after that delivery.
    if (typeof payload.enabledChangedAtMs === 'number' && payload.enabledChangedAtMs > item.atMs) continue;
    await completeOnceAlarm(item.alarmId, item.atMs, item.revision);
  }
}

export async function completeOnceAlarm(alarmId: string, atMs: number, revision: string): Promise<void> {
  const { updateRecord } = await import('./repository');
  await updateRecord(alarmId, current => {
    const payload = current.payload as Record<string, unknown>;
    if (current.type !== 'alarm' || current.deletedAt || current.status !== 'active' || payload.enabled === false ||
      payload.scheduleType !== 'once' || alarmScheduleRevision(payload) !== revision ||
      (typeof payload.enabledChangedAtMs === 'number' && payload.enabledChangedAtMs > atMs)) return current;
    return { ...current, payload: { ...payload, enabled: false, completedAtMs: atMs } };
  }, { skipUndo: true });
}

/**
 * Earlier versions also scheduled each alarm as an ordinary notification, and Android keeps those across restarts.
 * Remove every one that is not wanted. With the ledger present none are, because it is the only audible authority.
 */
async function reconcileNotifications(wanted: LifeRecord[], now: Date): Promise<void> {
  const plugin = nativePlugins()?.LocalNotifications;
  if (!plugin?.getPending) return;
  const keep = new Set(wanted.map(record => hashNotificationId(record.id)));
  const timers = new Set((await db.records.where('type').equals('timer').toArray())
    .filter(record => !record.deletedAt && record.status === 'active').map(record => hashNotificationId(record.id)));
  const { notifications } = await withTimeout(plugin.getPending());
  const orphans = notifications.filter(item => {
    const title = item.title ?? '';
    if (/^(Planaday Alarm|Snoozed Alarm): /.test(title)) return !keep.has(item.id);
    return title.startsWith('Timer Done: ') && !timers.has(item.id);
  });
  if (orphans.length) await withTimeout(plugin.cancel({ notifications: orphans.map(item => ({ id: item.id })) }));
  for (const record of wanted) {
    const payload = record.payload as Record<string, unknown>;
    const next = computeNextAlarmTrigger(payload, now);
    const p = normalizeAlarmPayload(payload);
    if (next) await scheduleNativeNotification(record.id, `Planaday Alarm: ${record.title}`, `${p.time} (${p.profile})`, next.nextFireMs, true);
  }
}

function hashNotificationId(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return Math.abs(h % 2000000000) + 1;
}

/**
 * Stop one alarm on this device now. Works without a network or server. If Android does not answer, the stored record
 * remains the durable instruction: reconciliation retries here and again at every start.
 */
export async function invalidateAlarm(alarmId: string, reason: string): Promise<boolean> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.invalidateAlarm) return true;
  try {
    await withTimeout(plugin.invalidateAlarm({ alarmId, seq: nextSeq(), reason }));
    return true;
  } catch (error) {
    scheduleRetry(error);
    return false;
  }
}

/** Ask Android to snooze an alarm it manages. False means the caller must keep its own timer. */
export async function snoozeManagedAlarm(alarmId: string, atMs: number): Promise<boolean> {
  setTrackedAlarmSnooze(alarmId, atMs);
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.snoozeAlarm) return false;
  try {
    return (await withTimeout(plugin.snoozeAlarm({ alarmId, atMs }))).ok;
  } catch {
    return false;
  }
}

/** The open planner and Android can both notice the same minute. Only the first one rings. */
export async function claimAlarmOccurrence(alarmId: string, atMs: number): Promise<boolean> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (!plugin?.claimOccurrence) return true;
  try {
    return (await withTimeout(plugin.claimOccurrence({ alarmId, atMs }))).claimed;
  } catch {
    return true;
  }
}

/** A countdown that is counting down now. Paused, finished, dismissed, trashed and stopwatch timers never ring. */
export function isRunningTimer(record: LifeRecord | null | undefined): record is LifeRecord {
  if (!record || record.type !== 'timer' || record.deletedAt || record.status !== 'active') return false;
  const payload = record.payload as Record<string, unknown>;
  return payload.kind !== 'stopwatch' && typeof payload.targetEndMs === 'number';
}

function timerAlertsEnabled(settings: Pick<AppSettings, 'notificationsEnabled' | 'notificationPrefs'>): boolean {
  return Boolean(settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers);
}

function stillRunnable(record: LifeRecord | null): boolean {
  if (!record || record.deletedAt || record.status !== 'active') return false;
  const payload = record.payload as Record<string, unknown>;
  return payload.enabled !== false || isCompletedOnce(payload);
}

/**
 * Every stored change passes here before the action is acknowledged, including bulk actions, undo and redo.
 * Started by the app once all modules are loaded. Registering while modules load breaks the bundled chunk order.
 */
export function startAlarmAuthority(): void {
  registerAlarmChangeHook(followAlarmChanges);
  // Prompt 2.4.1A1: switching a notification pin (here or in a notification) reaches Android at once. Starting again
  // replaces the earlier subscription instead of adding a second one.
  stopFollowingPins?.();
  stopFollowingPins = subscribeDevicePrefs(prefs => {
    if (lastPinSignature !== null && pinSignature(prefs) !== lastPinSignature) void reconcileAlarms();
  });
  void pruneDeletedAlarmPins().catch(() => undefined);
}

async function followAlarmChanges(changes: AlarmChange[], stored: boolean): Promise<void> {
  const stopped = changes.filter(change => change.before?.type === 'alarm' && stillRunnable(change.before) && !stillRunnable(change.after));
  // A countdown that stops running (trashed, deleted, paused, finished) must not ring from Android's copy either.
  const stoppedTimers = changes.filter(change => isRunningTimer(change.before) && !isRunningTimer(change.after));
  await Promise.all([
    ...stopped.map(change => invalidateAlarm(change.before!.id,
      !change.after ? 'removed' : change.after.deletedAt ? 'trashed' : 'disabled')),
    ...stoppedTimers.map(change => cancelManagedTimer(change.before!.id,
      !change.after ? 'removed' : change.after.deletedAt ? 'trashed' : 'stopped')),
  ]);
  if (!stored) return; // The record is about to change. Reading it now would register the alarm again.
  // A running countdown back from Trash rings again. Starting, resuming and adding time arm it where they happen.
  for (const change of changes) {
    if (change.before?.deletedAt && isRunningTimer(change.after)) await rearmRestoredTimer(change.after);
  }
  if (stopped.length) {
    const { scheduleDebouncedSync } = await import('./sync');
    scheduleDebouncedSync(250); // Other devices should learn about a cancellation quickly.
  }
  if (changes.some(change => change.before?.type === 'alarm' && !change.after)) void pruneDeletedAlarmPins().catch(() => undefined);
  if (changes.some(change => (change.before ?? change.after)?.type === 'alarm')) void reconcileAlarms();
}

async function rearmRestoredTimer(record: LifeRecord): Promise<void> {
  const payload = record.payload as Record<string, unknown>;
  const targetEndMs = payload.targetEndMs as number;
  const remainingMs = targetEndMs - Date.now();
  if (remainingMs <= 0 || !timerAlertsEnabled(await getOrInitSettings())) return;
  const kind = payload.kind;
  await scheduleManagedTimer({
    timerId: record.id,
    label: record.title,
    remainingMs,
    targetWallMs: targetEndMs,
    category: kind === 'pomodoro' || kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
    customSound: typeof payload.customSound === 'string' ? payload.customSound : undefined,
    customVolume: typeof payload.customVolume === 'number' ? payload.customVolume : null,
  });
}

/** Schedule a countdown timer on Android via ELAPSED_REALTIME_WAKEUP (or LocalNotifications fallback). */
export async function scheduleManagedTimer(opts: {
  timerId: string;
  label: string;
  remainingMs: number;
  targetWallMs: number;
  category?: 'timer_completion' | 'pomodoro_completion';
  customSound?: string;
  customVolume?: number | null;
}): Promise<{ ok: boolean; exact?: boolean; scheduleApi?: string }> {
  if (!Number.isFinite(opts.remainingMs) || opts.remainingMs <= 0) return { ok: false };
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (plugin?.scheduleNativeTimer) {
    try {
      const settings = await getOrInitSettings();
      const routing = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(settings.notificationPrefs.audioRouting ?? {}) };
      const soundId = opts.customSound && opts.customSound !== 'default'
        ? opts.customSound
        : (settings.notificationPrefs.chimeStyle || 'sunrise_harp');
      if (soundId.startsWith('blob:')) await ensureCustomSoundCachedNatively(soundId);
      const effVol = typeof opts.customVolume === 'number' && Number.isFinite(opts.customVolume)
        ? opts.customVolume
        : (settings.notificationPrefs.volume ?? 85);
      // Cancel any legacy LocalNotifications timer notification so only the ledger fires it.
      await cancelNativeNotification(opts.timerId);
      const res = await withTimeout(plugin.scheduleNativeTimer({
        timerId: opts.timerId,
        seq: nextSeq(),
        remainingMs: Math.max(500, Math.round(opts.remainingMs)),
        targetWallMs: Math.round(opts.targetWallMs),
        title: `⏱️ ${opts.label}`.slice(0, 200),
        body: 'Countdown finished — tap Dismiss to stop.',
        usage: resolveAudioStreamForCategory(opts.category ?? 'timer_completion', routing),
        soundId,
        volume: String(settings.notificationPrefs.soundEnabled === false ? 0 : alarmVolumePercent(effVol) / 100),
        configuredVolume: String(alarmVolumePercent(effVol) / 100),
        rampSec: '0',
        loop: 'true',
        vibrate: String(settings.notificationPrefs.vibrateEnabled !== false),
        musicPolicy: routing.alarmMusicPolicy,
        duckLevel: String(Math.max(0.05, Math.min(0.8, routing.duckLevelPct / 100))),
        autoResume: String(routing.autoResumeMusicAfterAlert),
      }));
      return { ok: Boolean(res?.ok), exact: res?.exact, scheduleApi: res?.scheduleApi };
    } catch {
      // Fall back to LocalNotifications if native timer method fails.
    }
  }
  const ok = await scheduleNativeNotification(
    opts.timerId,
    `Timer Done: ${opts.label}`,
    `Your Planaday timer "${opts.label}" finished!`,
    opts.targetWallMs,
    true
  );
  return { ok, scheduleApi: ok ? 'localNotifications' : 'failed' };
}

export async function cancelManagedTimer(timerId: string, reason = 'cancelled'): Promise<void> {
  const plugin = nativePlugins()?.PlanadayAlarmAudio;
  if (plugin?.cancelNativeTimer) {
    try {
      await withTimeout(plugin.cancelNativeTimer({ timerId, seq: nextSeq(), reason }));
    } catch {
      // non-fatal
    }
  }
  await cancelNativeNotification(timerId);
}

export function __resetAlarmAuthorityForTests(): void {
  if (retry) clearTimeout(retry);
  retry = null;
  retryIndex = 0;
  again = false;
  cachedNativeSounds.clear();
  nativeSnoozes.clear();
  diagnostics = {
    lastAttemptAt: null, lastSuccessAt: null, lastError: null, pendingRetry: false, degraded: [], inexactAlarms: [],
    pinnedNotificationsAllowed: null, pinnedNotificationIds: [],
  };
  lastPinSignature = null;
}
