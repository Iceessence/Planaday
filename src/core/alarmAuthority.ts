// Decides which alarms may ring on this device and keeps the Android scheduler in step with the planner.
//
// The planner record is the source of truth. A record that is trashed, disabled, missing, or no longer available to
// this account is not eligible, whatever an older registration says. Android keeps its own durable copy of the result
// (android-native/PlanadayAlarmLedger.java), because callbacks arrive while the WebView is not running.

import {
  alarmScheduleRevision, computeNextAlarmTrigger, computeUpcomingAlarmOccurrences, isCompletedOnce, normalizeAlarmPayload,
} from './alarmSchedule';
import { resolveAudioStreamForCategory } from './audioCoordinator';
import { db, DEFAULT_AUDIO_ROUTING_PREFS, getOrInitSettings } from './db';
import { scheduleNativeNotification } from './nativeAlarms';
import { isRecordVisibleForProfile } from './recordVisibility';
import { registerAlarmChangeHook, type AlarmChange } from './repository';
import type { AppSettings, LifeRecord } from './types';

const OCCURRENCES_PER_ALARM = 64;
const RETRY_DELAYS_MS = [5_000, 30_000, 120_000];
const BRIDGE_TIMEOUT_MS = 4_000;

export type AlarmIneligibleReason =
  | 'missing' | 'trashed' | 'disabled' | 'archived' | 'other_account' | 'conflict' | 'notifications_off';

export interface AlarmDiagnosticsState {
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  pendingRetry: boolean;
  degraded: string[];
}

interface NativeAlarmRequest {
  alarmId: string;
  revision: string;
  retainOnly: boolean;
  occurrences: Array<{ atMs: number; local: string }>;
  [param: string]: unknown;
}

export interface NativeAlarmRegistry {
  initialized: boolean;
  corrupt?: boolean;
  activeAlertId?: string | null;
  entries: Array<{ alarmId: string; revision: string; active: boolean; reason?: string; changedAtMs?: number;
    nextAtMs?: number; snoozeAtMs?: number; exact?: boolean; error?: string }>;
  events: Array<{ atMs: number; alarmId: string; kind: string; detail: string }>;
}

interface NativeAlarmScheduler {
  reconcileAlarms?: (opts: { scope: string; seq: number; alarms: NativeAlarmRequest[]; knownIds: string[] }) => Promise<{
    ok: boolean;
    results?: Array<{ alarmId: string; armed: boolean; exact?: boolean; atMs?: number; error?: string }>;
    fired?: Array<{ alarmId: string; revision: string; atMs: number }>;
  }>;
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
let diagnostics: AlarmDiagnosticsState = { lastAttemptAt: null, lastSuccessAt: null, lastError: null, pendingRetry: false, degraded: [] };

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
    const [settings, records, conflicts] = await Promise.all([getOrInitSettings(),
      db.records.where('type').equals('alarm').toArray(), conflictedAlarmIds()]);
    const now = new Date();
    const routing = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(settings.notificationPrefs.audioRouting ?? {}) };
    const alarms: NativeAlarmRequest[] = [];
    for (const record of records) {
      if (alarmIneligibility(record, settings, conflicts, now.getTime())) continue;
      const payload = record.payload as Record<string, unknown>;
      const p = normalizeAlarmPayload(payload);
      alarms.push({
        alarmId: record.id,
        revision: alarmScheduleRevision(payload),
        retainOnly: !isRecordVisibleForProfile(record, settings.activeProfileId),
        occurrences: p.enabled ? computeUpcomingAlarmOccurrences(payload, now, OCCURRENCES_PER_ALARM) : [],
        title: `⏰ ${record.title}`.slice(0, 200),
        body: `${p.time} (${p.profile})`.slice(0, 200),
        usage: resolveAudioStreamForCategory('alarm', routing),
        soundId: p.ringtone && p.ringtone !== 'default' ? p.ringtone : 'sunrise_harp',
        volume: String(Math.max(0.05, Math.min(1, (p.volume ?? settings.notificationPrefs.volume ?? 85) / 100))),
        rampSec: String(p.volumeRampSec ?? 15),
        loop: 'true',
        vibrate: String(p.vibrate !== false),
        musicPolicy: routing.alarmMusicPolicy,
        duckLevel: String(Math.max(0.05, Math.min(0.8, routing.duckLevelPct / 100))),
        autoResume: String(routing.autoResumeMusicAfterAlert),
        snoozeMin: String(p.snoozeMin),
      });
    }
    const plugin = nativePlugins()?.PlanadayAlarmAudio;
    if (!plugin?.reconcileAlarms) {
      await reconcileNotifications(records.filter(record => !alarmIneligibility(record, settings, conflicts, now.getTime())), now);
      publish({ lastSuccessAt: new Date().toISOString(), lastError: null, pendingRetry: false });
      return;
    }
    const result = await withTimeout(plugin.reconcileAlarms({ scope: db.name, seq, alarms, knownIds: records.map(record => record.id) }));
    await reconcileNotifications([], now);
    await recordCompletedOnce(result.fired ?? [], records);
    retryIndex = 0;
    publish({
      lastSuccessAt: new Date().toISOString(), lastError: null, pendingRetry: false,
      degraded: (result.results ?? []).filter(item => item.error && item.error !== 'stale').map(item => item.alarmId),
    });
    if ((result.results ?? []).some(item => item.error === 'stale')) again = true;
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

/** Android can deliver a one-time alarm while the planner is closed. Turn it off the next time the planner runs. */
async function recordCompletedOnce(fired: Array<{ alarmId: string; revision: string; atMs: number }>, records: LifeRecord[]) {
  for (const item of fired) {
    const record = records.find(candidate => candidate.id === item.alarmId);
    const payload = record?.payload as Record<string, unknown> | undefined;
    if (!payload || payload.enabled === false || payload.scheduleType !== 'once') continue;
    if (alarmScheduleRevision(payload) !== item.revision) continue;
    // Turned on again after that delivery.
    if (typeof payload.enabledChangedAtMs === 'number' && payload.enabledChangedAtMs > item.atMs) continue;
    await completeOnceAlarm(item.alarmId, item.atMs);
  }
}

export async function completeOnceAlarm(alarmId: string, atMs = Date.now()): Promise<void> {
  const { updateRecord } = await import('./repository');
  await updateRecord(alarmId, current => ({ ...current, payload: { ...current.payload, enabled: false, completedAtMs: atMs } }), { skipUndo: true });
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
    if (next) await scheduleNativeNotification(record.id, `Planaday Alarm: ${record.title}`, `${p.time} (${p.profile})`, next.nextFireMs);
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
}

async function followAlarmChanges(changes: AlarmChange[], stored: boolean): Promise<void> {
  const stopped = changes.filter(change => change.before?.type === 'alarm' && stillRunnable(change.before) && !stillRunnable(change.after));
  await Promise.all(stopped.map(change => invalidateAlarm(change.before!.id,
    !change.after ? 'removed' : change.after.deletedAt ? 'trashed' : 'disabled')));
  if (!stored) return; // The record is about to change. Reading it now would register the alarm again.
  if (stopped.length) {
    const { scheduleDebouncedSync } = await import('./sync');
    scheduleDebouncedSync(250); // Other devices should learn about a cancellation quickly.
  }
  if (changes.some(change => (change.before ?? change.after)?.type === 'alarm')) void reconcileAlarms();
}

export function __resetAlarmAuthorityForTests(): void {
  if (retry) clearTimeout(retry);
  retry = null;
  retryIndex = 0;
  again = false;
  diagnostics = { lastAttemptAt: null, lastSuccessAt: null, lastError: null, pendingRetry: false, degraded: [] };
}
