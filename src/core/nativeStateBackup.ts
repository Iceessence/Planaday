// Prompt 1.12: Portable logical native state preservation (stopwatches, active/paused timers,
// alarm scheduling summaries, imported custom alarm sound blob references, and safe post-restore
// reconciliation). Never exports or restores Android PendingIntents, AlarmManager handles,
// monotonic elapsedRealtime boot ticks, or OS permission grants.

import { normalizeAlarmPayload } from './alarmSchedule';
import { getAlarmDiagnostics, reconcileAlarms, scheduleManagedTimer, cancelManagedTimer } from './alarmAuthority';
import { db, getOrInitSettings } from './db';
import { checkNativeExactAlarmStatus, detectRuntimePlatform } from './nativeAlarms';
import { loadStopwatches, persistedTimeState, type ExtraStopwatchItem, type StopwatchLap } from './stopwatchService';
import type { AppSettings, LifeRecord } from './types';

export interface TimerRecordPayload {
  durationSec?: number;
  targetEndMs?: number | null;
  remainingSecWhenPaused?: number;
  kind?: 'countdown' | 'pomodoro' | 'interval' | 'stopwatch';
  linkedRecordId?: string | null;
  startedAtIso?: string;
  customSound?: string;
  customVolume?: number | null;
}

export const NATIVE_STATE_BACKUP_SCHEMA = 1;
/** Running stopwatches restored more than 24 hours after export pause cleanly at export time instead of showing runaway elapsed times. */
export const MAX_STOPWATCH_RECOVERY_ADVANCE_MS = 24 * 60 * 60 * 1000;
const MAX_STOPWATCH_ELAPSED_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_LAPS = 5_000;
const MAX_EXTRA_STOPWATCHES = 200;
const BLOB_RING_RE = /^blob:([a-f0-9]{16,64})$/i;

export interface PortableStopwatchSnapshot {
  running: boolean;
  /** Authoritative elapsed duration in milliseconds at exportedAt (never raw monotonic boot ticks). */
  elapsedAtExportMs: number;
  laps: StopwatchLap[];
  lastNotifiedStep?: number;
}

export interface PortableExtraStopwatchSnapshot extends PortableStopwatchSnapshot {
  id: string;
  label: string;
}

export interface PortableTimerSummary {
  id: string;
  title: string;
  kind: NonNullable<TimerRecordPayload['kind']>;
  durationSec: number;
  paused: boolean;
  /** Wall-clock remaining seconds at exportedAt. */
  remainingSecAtExport: number;
  targetEndMs: number | null;
  linkedRecordId: string | null;
  customSound?: string;
  customVolume?: number | null;
}

export interface PortableAlarmSummary {
  id: string;
  title: string;
  enabled: boolean;
  scheduleType: 'recurring' | 'once';
  time: string;
  repeatDays: number[];
  scheduleDate?: string;
  skipNext: boolean;
  skippedOccurrenceKeys?: string[];
  ringtone: string;
  volume: number;
  volumeRampSec: number;
  vibrate: boolean;
  customSoundBlobHash: string | null;
}

export interface NativeStateBackupSection {
  schema: typeof NATIVE_STATE_BACKUP_SCHEMA;
  exportedAt: string;
  stopwatches: {
    primary: PortableStopwatchSnapshot;
    extras: PortableExtraStopwatchSnapshot[];
    pinnedZones: string[] | null;
  };
  timers: PortableTimerSummary[];
  alarms: PortableAlarmSummary[];
  /** SHA-256 hashes of imported custom alarm/timer audio blobs referenced by alarms, timers, or settings.customRingtones. */
  customSoundBlobHashes: string[];
  /** Strictly informational snapshot of runtime permissions at export. OS permissions are never restored from backups. */
  permissionsNote: {
    platform: string;
    note: string;
  };
}

export interface ValidatedNativeState {
  section: NativeStateBackupSection;
  stopwatchCount: number;
  runningStopwatchCount: number;
  lapCount: number;
  pinnedZoneCount: number;
  activeTimersInBackup: number;
  pausedTimersInBackup: number;
  expiredTimersOnThisDevice: number;
  alarmsInBackup: number;
  customSoundBlobHashes: string[];
  missingCustomSoundBlobHashes: string[];
  clockSkewDetected: boolean;
  warnings: string[];
  invalidEntries: Array<{ ref?: string; reason: string }>;
}

export interface NativeStateRestoreOutcome {
  stopwatchesRestored: boolean;
  primaryStopwatchElapsedMs: number;
  extraStopwatchesRestored: number;
  pinnedZonesRestored: number;
  clockSkewClamped: boolean;
  expiredTimersMarkedDone: number;
  pausedTimersPreserved: number;
  runningTimersReArmed: number;
  alarmsReconciled: boolean;
  enabledAlarmsAfterRestore: number;
  missingCustomSoundBlobs: string[];
  permissions: {
    platform: string;
    exactAlarms: 'granted' | 'denied' | 'unsupported';
    notificationsEnabled: boolean | null;
    needsAttention: boolean;
  };
  warnings: string[];
}

export interface PersistedStopwatchDoc {
  id: 'device-stopwatches';
  state: typeof persistedTimeState;
}

export function extractCustomSoundBlobHash(soundId: unknown): string | null {
  if (typeof soundId !== 'string') return null;
  const match = BLOB_RING_RE.exec(soundId.trim());
  return match ? match[1].toLowerCase() : null;
}

export function collectCustomSoundBlobHashes(records: LifeRecord[], settings?: Partial<AppSettings> | null): string[] {
  const hashes = new Set<string>();
  for (const r of settings?.customRingtones ?? []) {
    if (r && typeof r.hash === 'string' && /^[a-f0-9]{16,64}$/i.test(r.hash)) {
      hashes.add(r.hash.toLowerCase());
    }
  }
  for (const rec of records) {
    if (rec.deletedAt) continue;
    const payload = rec.payload as Record<string, unknown> | undefined;
    if (!payload) continue;
    if (rec.type === 'alarm') {
      const h = extractCustomSoundBlobHash(payload.ringtone);
      if (h) hashes.add(h);
    } else if (rec.type === 'timer') {
      const h = extractCustomSoundBlobHash(payload.customSound);
      if (h) hashes.add(h);
    }
  }
  return [...hashes].sort();
}

function safeElapsedMs(baseMs: number, running: boolean, startEpochMs: number | null, nowMs: number): number {
  const safeBase = Number.isFinite(baseMs) && baseMs >= 0 ? Math.min(MAX_STOPWATCH_ELAPSED_MS, Math.round(baseMs)) : 0;
  if (!running || startEpochMs === null || !Number.isFinite(startEpochMs)) return safeBase;
  const delta = Math.max(0, Math.min(MAX_STOPWATCH_ELAPSED_MS - safeBase, Math.round(nowMs - startEpochMs)));
  return safeBase + delta;
}

export function buildNativeStateBackupSection(input: {
  exportedAt: string;
  records: LifeRecord[];
  settings: Partial<AppSettings> | null;
  stopwatchEntry: { state?: typeof persistedTimeState } | undefined;
  platform: string;
  nowMs?: number;
}): NativeStateBackupSection {
  const nowMs = input.nowMs ?? (Date.parse(input.exportedAt) || Date.now());
  const sw = input.stopwatchEntry?.state;

  const primary: PortableStopwatchSnapshot = {
    running: Boolean(sw?.swRunning),
    elapsedAtExportMs: sw ? safeElapsedMs(sw.swBaseMs, sw.swRunning, sw.swStartEpochMs, nowMs) : 0,
    laps: Array.isArray(sw?.swLaps) ? sw.swLaps.slice(0, MAX_LAPS).map(l => ({ ...l })) : [],
    lastNotifiedStep: typeof sw?.swLastNotifiedStep === 'number' && Number.isFinite(sw.swLastNotifiedStep) ? sw.swLastNotifiedStep : 0,
  };

  const extras: PortableExtraStopwatchSnapshot[] = Array.isArray(sw?.extraStopwatches)
    ? sw.extraStopwatches.slice(0, MAX_EXTRA_STOPWATCHES).map(item => ({
        id: String(item.id),
        label: String(item.label || 'Stopwatch'),
        running: Boolean(item.running),
        elapsedAtExportMs: safeElapsedMs(item.baseMs, item.running, item.startEpochMs, nowMs),
        laps: Array.isArray(item.laps) ? item.laps.slice(0, MAX_LAPS).map(l => ({ ...l })) : [],
      }))
    : [];

  const pinnedZones = Array.isArray(sw?.pinnedZones) ? sw.pinnedZones.filter((z): z is string => typeof z === 'string').slice(0, 64) : null;

  const timers: PortableTimerSummary[] = [];
  const alarms: PortableAlarmSummary[] = [];
  for (const rec of input.records) {
    if (rec.deletedAt) continue;
    if (rec.type === 'timer' && rec.status === 'active') {
      const p = (rec.payload ?? {}) as TimerRecordPayload;
      const durationSec = typeof p.durationSec === 'number' && Number.isFinite(p.durationSec) && p.durationSec >= 0 ? Math.round(p.durationSec) : 0;
      const paused = p.targetEndMs === null || p.targetEndMs === undefined;
      const targetEndMs = typeof p.targetEndMs === 'number' && Number.isFinite(p.targetEndMs) ? p.targetEndMs : null;
      const remSec = paused
        ? Math.max(0, Math.round(typeof p.remainingSecWhenPaused === 'number' ? p.remainingSecWhenPaused : durationSec))
        : p.kind === 'stopwatch'
          ? Math.max(0, Math.round((nowMs - (targetEndMs ?? nowMs)) / 1000))
          : Math.max(0, Math.ceil(((targetEndMs ?? nowMs) - nowMs) / 1000));
      timers.push({
        id: rec.id,
        title: rec.title,
        kind: p.kind ?? 'countdown',
        durationSec,
        paused,
        remainingSecAtExport: remSec,
        targetEndMs,
        linkedRecordId: p.linkedRecordId ?? null,
        customSound: p.customSound,
        customVolume: p.customVolume ?? null,
      });
    } else if (rec.type === 'alarm') {
      const p = normalizeAlarmPayload((rec.payload ?? {}) as Record<string, unknown>);
      alarms.push({
        id: rec.id,
        title: rec.title,
        enabled: p.enabled !== false,
        scheduleType: p.scheduleType === 'once' ? 'once' : 'recurring',
        time: p.time,
        repeatDays: Array.isArray(p.repeatDays) ? [...p.repeatDays] : [],
        scheduleDate: p.scheduleDate ?? undefined,
        skipNext: Boolean(p.skipNext),
        ...(p.skippedOccurrences?.length ? { skippedOccurrenceKeys: p.skippedOccurrences.map(s => s.key) } : {}),
        ringtone: p.ringtone ?? 'sunrise_harp',
        volume: typeof p.volume === 'number' ? p.volume : 75,
        volumeRampSec: typeof p.volumeRampSec === 'number' ? p.volumeRampSec : 0,
        vibrate: p.vibrate !== false,
        customSoundBlobHash: extractCustomSoundBlobHash(p.ringtone),
      });
    }
  }

  return {
    schema: NATIVE_STATE_BACKUP_SCHEMA,
    exportedAt: input.exportedAt,
    stopwatches: { primary, extras, pinnedZones },
    timers,
    alarms,
    customSoundBlobHashes: collectCustomSoundBlobHashes(input.records, input.settings),
    permissionsNote: {
      platform: input.platform,
      note: 'Operating-system permissions (notifications, exact alarms, full-screen alerts, local network) are checked live after restore and cannot be transferred via backup.',
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanLaps(raw: unknown): StopwatchLap[] {
  if (!Array.isArray(raw)) return [];
  const laps: StopwatchLap[] = [];
  for (const item of raw.slice(0, MAX_LAPS)) {
    if (!isPlainObject(item)) continue;
    const index = typeof item.index === 'number' && Number.isInteger(item.index) && item.index >= 1 ? item.index : laps.length + 1;
    const splitMs = typeof item.splitMs === 'number' && Number.isFinite(item.splitMs) && item.splitMs >= 0 ? Math.min(MAX_STOPWATCH_ELAPSED_MS, Math.round(item.splitMs)) : null;
    const lapMs = typeof item.lapMs === 'number' && Number.isFinite(item.lapMs) && item.lapMs >= 0 ? Math.min(MAX_STOPWATCH_ELAPSED_MS, Math.round(item.lapMs)) : null;
    if (splitMs === null || lapMs === null) continue;
    laps.push({ index, splitMs, lapMs });
  }
  return laps;
}

export function validateNativeStateBackup(
  raw: unknown,
  context: {
    records: LifeRecord[];
    settings: Partial<AppSettings>;
    availableBlobHashes: Set<string>;
    nowMs?: number;
  }
): ValidatedNativeState | null {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) return null;
  const nowMs = context.nowMs ?? Date.now();
  const warnings: string[] = [];
  const invalidEntries: Array<{ ref?: string; reason: string }> = [];

  if (typeof raw.schema === 'number' && raw.schema > NATIVE_STATE_BACKUP_SCHEMA) {
    warnings.push(`Native state backup uses newer schema v${raw.schema}; restoring supported fields only.`);
  }
  const exportedAt = typeof raw.exportedAt === 'string' && Number.isFinite(Date.parse(raw.exportedAt))
    ? raw.exportedAt
    : new Date(nowMs).toISOString();
  const exportedAtMs = Date.parse(exportedAt);
  const clockSkewDetected = exportedAtMs > nowMs + 60_000;
  if (clockSkewDetected) {
    warnings.push('Backup timestamp is ahead of this device clock; running stopwatches and timers will clamp elapsed time safely.');
  }

  const rawSw = isPlainObject(raw.stopwatches) ? raw.stopwatches : {};
  const rawPrimary = isPlainObject(rawSw.primary) ? rawSw.primary : {};
  const primaryElapsed = typeof rawPrimary.elapsedAtExportMs === 'number' && Number.isFinite(rawPrimary.elapsedAtExportMs) && rawPrimary.elapsedAtExportMs >= 0
    ? Math.min(MAX_STOPWATCH_ELAPSED_MS, Math.round(rawPrimary.elapsedAtExportMs))
    : 0;
  const primary: PortableStopwatchSnapshot = {
    running: Boolean(rawPrimary.running),
    elapsedAtExportMs: primaryElapsed,
    laps: cleanLaps(rawPrimary.laps),
    lastNotifiedStep: typeof rawPrimary.lastNotifiedStep === 'number' && Number.isFinite(rawPrimary.lastNotifiedStep) && rawPrimary.lastNotifiedStep >= 0
      ? Math.round(rawPrimary.lastNotifiedStep)
      : 0,
  };

  const extras: PortableExtraStopwatchSnapshot[] = [];
  const seenExtraIds = new Set<string>();
  if (Array.isArray(rawSw.extras)) {
    for (const item of rawSw.extras.slice(0, MAX_EXTRA_STOPWATCHES)) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim() || seenExtraIds.has(item.id)) {
        invalidEntries.push({ ref: typeof (item as Record<string, unknown>)?.id === 'string' ? String((item as Record<string, unknown>).id) : 'stopwatch', reason: 'Invalid extra stopwatch entry' });
        continue;
      }
      seenExtraIds.add(item.id);
      const elapsed = typeof item.elapsedAtExportMs === 'number' && Number.isFinite(item.elapsedAtExportMs) && item.elapsedAtExportMs >= 0
        ? Math.min(MAX_STOPWATCH_ELAPSED_MS, Math.round(item.elapsedAtExportMs))
        : 0;
      extras.push({
        id: item.id.slice(0, 120),
        label: typeof item.label === 'string' && item.label.trim() ? item.label.slice(0, 120) : 'Stopwatch',
        running: Boolean(item.running),
        elapsedAtExportMs: elapsed,
        laps: cleanLaps(item.laps),
      });
    }
  }

  const pinnedZones = Array.isArray(rawSw.pinnedZones)
    ? [...new Set(rawSw.pinnedZones.filter((z): z is string => typeof z === 'string' && z.trim().length > 0 && z.length <= 80))].slice(0, 64)
    : null;

  const customSoundSet = new Set<string>(collectCustomSoundBlobHashes(context.records, context.settings));
  if (Array.isArray(raw.customSoundBlobHashes)) {
    for (const h of raw.customSoundBlobHashes) {
      if (typeof h === 'string' && /^[a-f0-9]{16,64}$/i.test(h)) customSoundSet.add(h.toLowerCase());
    }
  }
  const customSoundBlobHashes = [...customSoundSet].sort();
  const missingCustomSoundBlobHashes = customSoundBlobHashes.filter(h => !context.availableBlobHashes.has(h));
  if (missingCustomSoundBlobHashes.length > 0) {
    warnings.push(
      `${missingCustomSoundBlobHashes.length} imported custom alarm/timer sound file${missingCustomSoundBlobHashes.length === 1 ? ' is' : 's are'} missing from this backup; affected alarms will fall back to built-in sounds until re-imported.`
    );
  }

  let activeTimersInBackup = 0;
  let pausedTimersInBackup = 0;
  let expiredTimersOnThisDevice = 0;
  let alarmsInBackup = 0;
  for (const rec of context.records) {
    if (rec.deletedAt) continue;
    if (rec.type === 'alarm') alarmsInBackup++;
    if (rec.type === 'timer' && rec.status === 'active') {
      const p = (rec.payload ?? {}) as TimerRecordPayload;
      if (p.kind === 'stopwatch') continue;
      if (p.targetEndMs === null || p.targetEndMs === undefined) {
        pausedTimersInBackup++;
      } else if (typeof p.targetEndMs === 'number' && p.targetEndMs <= nowMs) {
        expiredTimersOnThisDevice++;
      } else {
        activeTimersInBackup++;
      }
    }
  }
  if (expiredTimersOnThisDevice > 0) {
    warnings.push(
      `${expiredTimersOnThisDevice} countdown timer${expiredTimersOnThisDevice === 1 ? '' : 's'} already expired before restore and will be marked completed without replaying stale alerts or automations.`
    );
  }

  const hasPrimaryStopwatch = primary.running || primary.elapsedAtExportMs > 0 || primary.laps.length > 0;
  const stopwatchCount = (hasPrimaryStopwatch ? 1 : 0) + extras.length;
  const runningStopwatchCount = (primary.running ? 1 : 0) + extras.filter(e => e.running).length;
  const lapCount = primary.laps.length + extras.reduce((sum, e) => sum + e.laps.length, 0);

  const section: NativeStateBackupSection = {
    schema: NATIVE_STATE_BACKUP_SCHEMA,
    exportedAt,
    stopwatches: { primary, extras, pinnedZones },
    timers: Array.isArray(raw.timers) ? (raw.timers as PortableTimerSummary[]) : [],
    alarms: Array.isArray(raw.alarms) ? (raw.alarms as PortableAlarmSummary[]) : [],
    customSoundBlobHashes,
    permissionsNote: isPlainObject(raw.permissionsNote) && typeof raw.permissionsNote.platform === 'string'
      ? { platform: raw.permissionsNote.platform, note: String(raw.permissionsNote.note ?? '') }
      : { platform: 'unknown', note: 'OS permissions are checked live on this device.' },
  };

  return {
    section,
    stopwatchCount,
    runningStopwatchCount,
    lapCount,
    pinnedZoneCount: pinnedZones?.length ?? 0,
    activeTimersInBackup,
    pausedTimersInBackup,
    expiredTimersOnThisDevice,
    alarmsInBackup,
    customSoundBlobHashes,
    missingCustomSoundBlobHashes,
    clockSkewDetected,
    warnings,
    invalidEntries,
  };
}

/**
 * Reconstruct a wall-clock safe stopwatch entry (`device-stopwatches`) from a validated backup section.
 * Never reuses monotonic device ticks; clamps backward clock jumps and pauses stopwatches older than 24h.
 */
export function buildRestoredStopwatchDoc(
  section: NativeStateBackupSection,
  existing: { state?: typeof persistedTimeState } | undefined,
  mode: 'merge' | 'skip-existing' | 'replace',
  nowMs = Date.now()
): { doc: PersistedStopwatchDoc; clockSkewClamped: boolean; warnings: string[] } {
  const warnings: string[] = [];
  const exportedAtMs = Date.parse(section.exportedAt);
  const rawDelta = Number.isFinite(exportedAtMs) ? nowMs - exportedAtMs : 0;
  let clockSkewClamped = false;
  let advanceMs = 0;
  let pauseStaleRunning = false;

  if (rawDelta < -5_000) {
    clockSkewClamped = true;
    advanceMs = 0;
    warnings.push('Device clock is behind backup timestamp; restored running stopwatches started from their backed-up elapsed time without negative drift.');
  } else if (rawDelta > MAX_STOPWATCH_RECOVERY_ADVANCE_MS) {
    pauseStaleRunning = true;
    advanceMs = 0;
    warnings.push('Backup is more than 24 hours old; previously running stopwatches were paused at their backed-up duration so they do not show runaway elapsed time.');
  } else {
    advanceMs = Math.max(0, rawDelta);
  }

  const reconstructOne = (snap: PortableStopwatchSnapshot): { running: boolean; startEpochMs: number | null; baseMs: number; laps: StopwatchLap[] } => {
    const laps = snap.laps.map(l => ({ ...l }));
    if (!snap.running) {
      return { running: false, startEpochMs: null, baseMs: snap.elapsedAtExportMs, laps };
    }
    if (pauseStaleRunning) {
      return { running: false, startEpochMs: null, baseMs: snap.elapsedAtExportMs, laps };
    }
    const totalBase = Math.min(MAX_STOPWATCH_ELAPSED_MS, snap.elapsedAtExportMs + advanceMs);
    return { running: true, startEpochMs: nowMs, baseMs: totalBase, laps };
  };

  const cur = existing?.state;
  const curHasPrimary = Boolean(cur && (cur.swRunning || cur.swBaseMs > 0 || (cur.swLaps?.length ?? 0) > 0));
  const backupPrimary = reconstructOne(section.stopwatches.primary);
  const backupHasPrimary = section.stopwatches.primary.running || section.stopwatches.primary.elapsedAtExportMs > 0 || section.stopwatches.primary.laps.length > 0;

  let swRunning = cur?.swRunning ?? false;
  let swStartEpochMs = cur?.swStartEpochMs ?? null;
  let swBaseMs = cur?.swBaseMs ?? 0;
  let swLaps = cur?.swLaps ? cur.swLaps.map(l => ({ ...l })) : [];
  let swLastNotifiedStep = cur?.swLastNotifiedStep ?? 0;

  if (backupHasPrimary && (mode === 'replace' || !curHasPrimary)) {
    swRunning = backupPrimary.running;
    swStartEpochMs = backupPrimary.startEpochMs;
    swBaseMs = backupPrimary.baseMs;
    swLaps = backupPrimary.laps;
    swLastNotifiedStep = section.stopwatches.primary.lastNotifiedStep ?? 0;
  }

  const extrasMap = new Map<string, ExtraStopwatchItem>();
  if (mode !== 'replace') {
    for (const item of cur?.extraStopwatches ?? []) extrasMap.set(item.id, structuredClone(item));
  }
  for (const snap of section.stopwatches.extras) {
    if (mode === 'skip-existing' && extrasMap.has(snap.id)) continue;
    if (mode === 'merge' && extrasMap.has(snap.id)) continue;
    const r = reconstructOne(snap);
    extrasMap.set(snap.id, {
      id: snap.id,
      label: snap.label,
      running: r.running,
      startEpochMs: r.startEpochMs,
      baseMs: r.baseMs,
      laps: r.laps,
    });
  }

  let pinnedZones: string[] | null = cur?.pinnedZones ? [...cur.pinnedZones] : null;
  if (section.stopwatches.pinnedZones && section.stopwatches.pinnedZones.length > 0) {
    if (mode === 'replace' || !pinnedZones) {
      pinnedZones = [...section.stopwatches.pinnedZones];
    } else {
      pinnedZones = [...new Set([...pinnedZones, ...section.stopwatches.pinnedZones])];
    }
  }

  return {
    doc: {
      id: 'device-stopwatches',
      state: {
        swRunning,
        swStartEpochMs,
        swBaseMs,
        swLaps,
        swLastNotifiedStep,
        extraStopwatches: [...extrasMap.values()],
        pinnedZones,
      },
    },
    clockSkewClamped,
    warnings,
  };
}

/**
 * Sanitize a restored timer record before committing to IndexedDB so:
 * - Already-expired countdown timers are marked `status: 'done'` silently (never firing stale alerts or automations).
 * - Paused timers retain exact `remainingSecWhenPaused`.
 * - Still-future running timers clamp any abnormal clock-jump excess to `durationSec`.
 */
export function sanitizeRestoredTimerRecord(
  record: LifeRecord,
  nowMs = Date.now()
): { record: LifeRecord; disposition: 'not_timer' | 'expired_done' | 'paused_preserved' | 'future_running' | 'clamped_running' } {
  if (record.type !== 'timer' || record.deletedAt || record.status !== 'active') {
    return { record, disposition: 'not_timer' };
  }
  const p = (record.payload ?? {}) as TimerRecordPayload & Record<string, unknown>;
  if (p.kind === 'stopwatch') {
    return { record, disposition: 'not_timer' };
  }
  const durationSec = typeof p.durationSec === 'number' && Number.isFinite(p.durationSec) && p.durationSec > 0 ? Math.round(p.durationSec) : 60;
  if (p.targetEndMs === null || p.targetEndMs === undefined) {
    const safeRem = typeof p.remainingSecWhenPaused === 'number' && Number.isFinite(p.remainingSecWhenPaused)
      ? Math.max(0, Math.min(durationSec, Math.round(p.remainingSecWhenPaused)))
      : durationSec;
    return {
      record: {
        ...record,
        payload: { ...p, durationSec, targetEndMs: null, remainingSecWhenPaused: safeRem },
      },
      disposition: 'paused_preserved',
    };
  }
  const targetEndMs = Number(p.targetEndMs);
  if (!Number.isFinite(targetEndMs) || targetEndMs <= nowMs) {
    return {
      record: {
        ...record,
        status: 'done',
        payload: {
          ...p,
          durationSec,
          targetEndMs: null,
          remainingSecWhenPaused: 0,
          expiredDuringRestore: true,
          expiredAtMs: Number.isFinite(targetEndMs) ? targetEndMs : nowMs,
        },
      },
      disposition: 'expired_done',
    };
  }
  const remainingMs = targetEndMs - nowMs;
  const maxAllowedMs = durationSec * 1000;
  if (remainingMs > maxAllowedMs + 5_000) {
    const clampedEndMs = nowMs + maxAllowedMs;
    return {
      record: {
        ...record,
        payload: { ...p, durationSec, targetEndMs: clampedEndMs, remainingSecWhenPaused: durationSec },
      },
      disposition: 'clamped_running',
    };
  }
  return {
    record: {
      ...record,
      payload: { ...p, durationSec, targetEndMs, remainingSecWhenPaused: Math.max(1, Math.ceil(remainingMs / 1000)) },
    },
    disposition: 'future_running',
  };
}

/**
 * Reconcile in-memory stopwatches, Android native alarm schedules, active/expired timers,
 * and read live OS permission status after a backup restore finishes.
 */
export async function reconcileNativeStateAfterRestore(options: {
  writtenRecords: LifeRecord[];
  stopwatchesRestored: boolean;
  clockSkewClamped: boolean;
  expiredTimersMarkedDone: number;
  pausedTimersPreserved: number;
  missingCustomSoundBlobs: string[];
  nowMs?: number;
}): Promise<NativeStateRestoreOutcome> {
  const nowMs = options.nowMs ?? Date.now();
  const warnings: string[] = [];

  if (options.stopwatchesRestored) {
    await loadStopwatches().catch(() => undefined);
  }

  let runningTimersReArmed = 0;
  const settings = await getOrInitSettings();
  const timersEnabled = Boolean(settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers);

  for (const rec of options.writtenRecords) {
    if (rec.type !== 'timer') continue;
    const p = (rec.payload ?? {}) as TimerRecordPayload;
    if (p.kind === 'stopwatch') continue;
    if (rec.deletedAt || rec.status !== 'active' || p.targetEndMs === null || p.targetEndMs === undefined) {
      await cancelManagedTimer(rec.id, 'restored_inactive').catch(() => undefined);
      continue;
    }
    const remMs = p.targetEndMs - nowMs;
    if (remMs <= 0) {
      await cancelManagedTimer(rec.id, 'restored_expired').catch(() => undefined);
      continue;
    }
    if (timersEnabled) {
      await scheduleManagedTimer({
        timerId: rec.id,
        label: rec.title,
        remainingMs: remMs,
        targetWallMs: p.targetEndMs,
        category: p.kind === 'pomodoro' || p.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
        customSound: p.customSound,
        customVolume: p.customVolume ?? null,
      }).catch(() => undefined);
      runningTimersReArmed++;
    }
  }

  let alarmsReconciled = false;
  try {
    await reconcileAlarms();
    alarmsReconciled = true;
  } catch {
    warnings.push('Could not reconcile native alarm schedules immediately; Planaday will retry on next launch.');
  }

  const allAlarms = await db.records.where('type').equals('alarm').toArray().catch(() => [] as LifeRecord[]);
  const enabledAlarmsAfterRestore = allAlarms.filter(
    a => !a.deletedAt && a.status === 'active' && normalizeAlarmPayload((a.payload ?? {}) as Record<string, unknown>).enabled
  ).length;

  const runtime = detectRuntimePlatform();
  const exactAlarms = await checkNativeExactAlarmStatus().catch(() => 'unsupported' as const);
  const diag = getAlarmDiagnostics();
  const notificationsEnabled = typeof Notification !== 'undefined'
    ? Notification.permission === 'granted'
    : null;
  const needsAttention =
    (runtime.platform === 'capacitor-native' && exactAlarms === 'denied') ||
    (diag.inexactAlarms.length > 0) ||
    notificationsEnabled === false;

  if (runtime.platform === 'capacitor-native' && exactAlarms === 'denied') {
    warnings.push('Exact alarm permission is not currently granted on this Android device. Open Android alarm settings to enable exact delivery.');
  }
  if (notificationsEnabled === false) {
    warnings.push('Notification permission is currently denied on this device. Enable notifications in system settings so alarms and timers can alert you.');
  }
  if (options.missingCustomSoundBlobs.length > 0) {
    warnings.push(`${options.missingCustomSoundBlobs.length} imported alarm/timer sound file(s) were not present in the backup.`);
  }

  return {
    stopwatchesRestored: options.stopwatchesRestored,
    primaryStopwatchElapsedMs: persistedTimeState.swBaseMs,
    extraStopwatchesRestored: persistedTimeState.extraStopwatches.length,
    pinnedZonesRestored: persistedTimeState.pinnedZones?.length ?? 0,
    clockSkewClamped: options.clockSkewClamped,
    expiredTimersMarkedDone: options.expiredTimersMarkedDone,
    pausedTimersPreserved: options.pausedTimersPreserved,
    runningTimersReArmed,
    alarmsReconciled,
    enabledAlarmsAfterRestore,
    missingCustomSoundBlobs: options.missingCustomSoundBlobs,
    permissions: {
      platform: runtime.platform,
      exactAlarms,
      notificationsEnabled,
      needsAttention,
    },
    warnings,
  };
}
