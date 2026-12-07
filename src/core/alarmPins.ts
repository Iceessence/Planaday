// Prompt 2.4.1A1 (OWNER-FIX-04 to OWNER-FIX-07): two independent alarm pins and the conditional Time Suite bar.
//
// Every alarm can be pinned to the Android notification shade, to the app's Time Suite bar, to both or to neither. The
// two switches never affect each other, the alarm itself, its schedule, its advance reminders or the automatic upcoming
// alarm overview.
//
// Scope (OWNER-FIX-07, recorded in docs/development-program/ALARM_PINS_AND_TIME_BAR.md):
//  - A pin belongs to the alarm definition (its record ID), never to one occurrence, so a repeating alarm stays pinned
//    while its next occurrence moves on after a ring, a skip or an undo of a skip.
//  - Pins and the bar preferences are device scoped: they live in this workspace's device-local preferences row, which
//    record sync never reads or writes and backups do not carry. Another device, another workspace (its own database)
//    and another user keep their own. Nothing here is stored in the alarm record, so an older client that rewrites an
//    alarm while syncing cannot erase a pin.
//  - An Unpin tapped in an Android notification while the planner is closed reaches this device's preferences through
//    the native ledger. Each switch keeps the time it last changed, and the later change wins.

import type { LifeRecord } from './types';
import {
  computeNextAlarmTrigger,
  formatRepeatDaysSummary,
  isCompletedOnce,
  normalizeAlarmPayload,
} from './alarmSchedule';

export type AlarmPinSurface = 'notification' | 'topBar';

export const ALARM_PIN_SURFACES: readonly AlarmPinSurface[] = ['notification', 'topBar'];

/** Stable IDs for the shared action and settings registries. */
export const ALARM_PIN_ACTION_IDS: Readonly<Record<AlarmPinSurface, string>> = {
  notification: 'time_suite.alarm.pin.notification',
  topBar: 'time_suite.alarm.pin.top_bar',
};

export const ALARM_PIN_LABELS: Readonly<Record<AlarmPinSurface, string>> = {
  notification: 'Pin to notifications',
  topBar: 'Pin to app top bar',
};

export interface AlarmPinPref {
  notification: boolean;
  topBar: boolean;
  /** When the notification switch last changed on this device (wall clock ms). */
  notificationAtMs: number;
  /** When the top-bar switch last changed on this device (wall clock ms). */
  topBarAtMs: number;
}

export type AlarmPins = Readonly<Record<string, AlarmPinPref>>;

/** More pins than this are ignored, so a damaged preference row cannot flood the bar or the shade. */
export const MAX_ALARM_PINS = 100;

const NO_PIN: AlarmPinPref = Object.freeze({ notification: false, topBar: false, notificationAtMs: 0, topBarAtMs: 0 });

function stamp(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function validId(id: string): boolean {
  return id.length > 0 && id.length <= 200 && !/[\u0000-\u001f]/.test(id);
}

/** Reads the stored pins. Anything malformed is dropped. An alarm with both switches off is not stored. */
export function normalizeAlarmPins(raw: unknown): AlarmPins {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, AlarmPinPref> = {};
  let count = 0;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_ALARM_PINS) break;
    if (!validId(id) || !value || typeof value !== 'object') continue;
    const v = value as Record<string, unknown>;
    const pref: AlarmPinPref = {
      notification: v.notification === true,
      topBar: v.topBar === true,
      notificationAtMs: stamp(v.notificationAtMs),
      topBarAtMs: stamp(v.topBarAtMs),
    };
    if (!pref.notification && !pref.topBar) continue;
    out[id] = pref;
    count++;
  }
  return out;
}

export function alarmPinOf(pins: AlarmPins, alarmId: string): AlarmPinPref {
  return pins[alarmId] ?? NO_PIN;
}

export function isAlarmPinned(pins: AlarmPins, alarmId: string, surface: AlarmPinSurface): boolean {
  return alarmPinOf(pins, alarmId)[surface];
}

/** Turns one switch on or off. The other switch is left exactly as it was. */
export function withAlarmPin(pins: AlarmPins, alarmId: string, surface: AlarmPinSurface, pinned: boolean, nowMs: number): AlarmPins {
  if (!validId(alarmId)) return pins;
  const current = alarmPinOf(pins, alarmId);
  if (current[surface] === pinned) return pins;
  const next: AlarmPinPref = surface === 'notification'
    ? { ...current, notification: pinned, notificationAtMs: nowMs }
    : { ...current, topBar: pinned, topBarAtMs: nowMs };
  const out: Record<string, AlarmPinPref> = { ...pins };
  if (!next.notification && !next.topBar) delete out[alarmId];
  else {
    if (!pins[alarmId] && Object.keys(out).length >= MAX_ALARM_PINS) return pins;
    out[alarmId] = next;
  }
  return out;
}

export interface NativeUnpin {
  alarmId: string;
  /** When the Unpin action was tapped (wall clock ms). */
  atMs: number;
}

/**
 * Applies Unpin actions tapped in Android notifications. A notification pin switched on again in the app after the
 * tap stays on: the later change wins. Only the notification switch is ever changed.
 */
export function applyNativeUnpins(pins: AlarmPins, unpins: readonly NativeUnpin[]): AlarmPins {
  let out = pins;
  for (const unpin of unpins) {
    if (!unpin || typeof unpin.alarmId !== 'string' || !Number.isFinite(unpin.atMs)) continue;
    const current = alarmPinOf(out, unpin.alarmId);
    if (!current.notification || current.notificationAtMs > unpin.atMs) continue;
    out = withAlarmPin(out, unpin.alarmId, 'notification', false, Math.max(unpin.atMs, current.notificationAtMs));
  }
  return out;
}

/**
 * Removes pins whose alarm no longer exists in this workspace (deleted permanently, or purged from Trash). An alarm in
 * Trash keeps its pin, so restoring it from Trash restores the pin too, but it is never shown while in Trash.
 */
export function pruneAlarmPins(pins: AlarmPins, existingAlarmIds: ReadonlySet<string>): AlarmPins {
  let changed = false;
  const out: Record<string, AlarmPinPref> = {};
  for (const [id, pref] of Object.entries(pins)) {
    if (existingAlarmIds.has(id)) out[id] = pref;
    else changed = true;
  }
  return changed ? out : pins;
}

/** Why a pinned alarm is not shown right now. The saved pin is kept in every case. */
export type PinnedAlarmState = 'active' | 'paused' | 'completed' | 'no_upcoming' | 'trashed';

export const PINNED_ALARM_STATE_LABELS: Readonly<Record<PinnedAlarmState, string>> = {
  active: 'Upcoming',
  paused: 'Alarm is off',
  completed: 'One-time alarm finished',
  no_upcoming: 'No upcoming ring',
  trashed: 'In Trash',
};

export interface PinnedAlarm {
  alarmId: string;
  title: string;
  state: PinnedAlarmState;
  /** The next ring: the snooze when it comes first, otherwise the next scheduled occurrence. Null unless active. */
  nextFireMs: number | null;
  /** Local date of the next scheduled occurrence (YYYY-MM-DD), null for a snooze or when none. */
  dateIso: string | null;
  snoozed: boolean;
  time: string;
  recurrence: string;
  profile: string;
  scheduleType: 'recurring' | 'once';
  notification: boolean;
  topBar: boolean;
}

type AlarmLike = Pick<LifeRecord, 'id' | 'type' | 'title' | 'status' | 'deletedAt' | 'payload'>;

/**
 * Describes every pinned alarm on this device. Active ones come first, in the order they ring; the rest follow by
 * title. `snoozes` holds pending snoozes (alarm ID to ring time) known to the planner.
 */
export function describePinnedAlarms(
  records: readonly AlarmLike[],
  pins: AlarmPins,
  now: Date,
  snoozes?: ReadonlyMap<string, number>,
): PinnedAlarm[] {
  const nowMs = now.getTime();
  const byId = new Map<string, AlarmLike>();
  for (const record of records) if (record.type === 'alarm') byId.set(record.id, record);
  const out: PinnedAlarm[] = [];
  for (const [alarmId, pref] of Object.entries(pins)) {
    const record = byId.get(alarmId);
    if (!record) continue; // A missing alarm is never shown, and pruneAlarmPins() forgets it.
    const raw = (record.payload ?? {}) as Record<string, unknown>;
    const p = normalizeAlarmPayload(raw);
    const snoozeAt = snoozes?.get(alarmId);
    const pendingSnooze = typeof snoozeAt === 'number' && snoozeAt > nowMs ? snoozeAt : null;
    let state: PinnedAlarmState;
    let nextFireMs: number | null = null;
    let dateIso: string | null = null;
    let snoozed = false;
    if (record.deletedAt || record.status !== 'active') state = 'trashed';
    else {
      const next = p.enabled ? computeNextAlarmTrigger(raw, now) : null;
      if (pendingSnooze !== null && (p.enabled || isCompletedOnce(raw, nowMs)) && (!next || pendingSnooze < next.nextFireMs)) {
        state = 'active';
        nextFireMs = pendingSnooze;
        snoozed = true;
      } else if (next) {
        state = 'active';
        nextFireMs = next.nextFireMs;
        dateIso = next.dateIso;
      } else if (!p.enabled) state = p.scheduleType === 'once' ? 'completed' : 'paused';
      else state = 'no_upcoming';
    }
    out.push({
      alarmId,
      title: record.title || 'Alarm',
      state,
      nextFireMs,
      dateIso,
      snoozed,
      time: p.time,
      recurrence: formatRepeatDaysSummary(p.repeatDays, p.scheduleType, p.scheduleDate),
      profile: p.profile,
      scheduleType: p.scheduleType === 'once' ? 'once' : 'recurring',
      notification: pref.notification,
      topBar: pref.topBar,
    });
  }
  return out.sort((a, b) => {
    const aActive = a.nextFireMs !== null;
    const bActive = b.nextFireMs !== null;
    if (aActive !== bActive) return aActive ? -1 : 1;
    if (aActive && bActive && a.nextFireMs !== b.nextFireMs) return (a.nextFireMs as number) - (b.nextFireMs as number);
    const byTitle = a.title.localeCompare(b.title);
    return byTitle !== 0 ? byTitle : a.alarmId.localeCompare(b.alarmId);
  });
}

// --- Time Suite bar -------------------------------------------------------------------------------------------------

export type TimeBarDensity = 'auto' | 'compact' | 'expanded';

export interface TimeBarPrefs {
  /** Show countdown timers that are running or paused with time left. */
  timers: boolean;
  /** Show stopwatches that are running or paused with elapsed time. */
  stopwatches: boolean;
  /** Show alarms pinned to the app top bar. */
  pinnedAlarms: boolean;
  /** Show the next alarm automatically, pinned or not. On by default, as before 5.1.8. */
  nextAlarm: boolean;
  /** Compact on a phone and expanded elsewhere when 'auto'. */
  density: TimeBarDensity;
  /** Items shown before the rest move to the "more" list. A ringing alarm is always shown. */
  maxVisible: number;
  /** Show labels, dates and the time left beside each item. Off keeps only the essentials. */
  showDetails: boolean;
  /** Individual timers and stopwatches hidden from the bar on this device. */
  hiddenItemIds: string[];
}

export const MIN_TIME_BAR_ITEMS = 1;
export const MAX_TIME_BAR_ITEMS = 8;

export const DEFAULT_TIME_BAR_PREFS: Readonly<TimeBarPrefs> = Object.freeze({
  timers: true,
  stopwatches: true,
  pinnedAlarms: true,
  nextAlarm: true,
  density: 'auto',
  maxVisible: 3,
  showDetails: true,
  hiddenItemIds: [] as string[],
});

export function normalizeTimeBarPrefs(raw: unknown): TimeBarPrefs {
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const flag = (key: keyof TimeBarPrefs) => (typeof v[key] === 'boolean' ? v[key] as boolean : DEFAULT_TIME_BAR_PREFS[key] as boolean);
  const max = typeof v.maxVisible === 'number' && Number.isFinite(v.maxVisible)
    ? Math.max(MIN_TIME_BAR_ITEMS, Math.min(MAX_TIME_BAR_ITEMS, Math.round(v.maxVisible)))
    : DEFAULT_TIME_BAR_PREFS.maxVisible;
  const hidden = Array.isArray(v.hiddenItemIds)
    ? Array.from(new Set(v.hiddenItemIds.filter((id): id is string => typeof id === 'string' && validId(id)))).slice(0, 200)
    : [];
  return {
    timers: flag('timers'),
    stopwatches: flag('stopwatches'),
    pinnedAlarms: flag('pinnedAlarms'),
    nextAlarm: flag('nextAlarm'),
    density: v.density === 'compact' || v.density === 'expanded' ? v.density : 'auto',
    maxVisible: max,
    showDetails: flag('showDetails'),
    hiddenItemIds: hidden,
  };
}

export interface TimeBarTimer {
  id: string;
  label: string;
  kind: string;
  targetEndMs: number | null;
  remainingSecWhenPaused: number;
}

export interface TimeBarStopwatch {
  id: string;
  label: string;
  running: boolean;
  startedAtMs: number | null;
  elapsedMsWhenPaused: number;
}

export type TimeBarItem =
  | { kind: 'ringing'; key: string; alarmId: string; title: string }
  | { kind: 'timer'; key: string; timer: TimeBarTimer }
  | { kind: 'stopwatch'; key: string; stopwatch: TimeBarStopwatch }
  | { kind: 'pinned-alarm'; key: string; alarm: PinnedAlarm }
  | { kind: 'next-alarm'; key: string; alarmId: string; title: string; nextFireMs: number };

export interface TimeBarInput {
  prefs: TimeBarPrefs;
  ringing: { alarmId: string; title: string } | null;
  timers: readonly TimeBarTimer[];
  stopwatches: readonly TimeBarStopwatch[];
  pinned: readonly PinnedAlarm[];
  nextAlarm: { alarmId: string; title: string; nextFireMs: number } | null;
}

export interface TimeBarModel {
  /** False when nothing is eligible: the bar is removed from the layout entirely. */
  visible: boolean;
  shown: TimeBarItem[];
  overflow: TimeBarItem[];
}

/** A timer counts while it runs, or while paused with time left. A stopwatch kind record counts while it has time. */
function timerEligible(timer: TimeBarTimer): boolean {
  if (timer.targetEndMs !== null) return true;
  return Number.isFinite(timer.remainingSecWhenPaused) && timer.remainingSecWhenPaused > 0;
}

function stopwatchEligible(stopwatch: TimeBarStopwatch): boolean {
  return stopwatch.running || stopwatch.elapsedMsWhenPaused > 0;
}

/**
 * Decides what the Time Suite bar holds. A ringing alarm always comes first and never moves to the overflow, whatever
 * the cosmetic preferences say. The automatic next alarm is left out when the same alarm is already pinned.
 */
export function composeTimeBar(input: TimeBarInput): TimeBarModel {
  const { prefs } = input;
  const hidden = new Set(prefs.hiddenItemIds);
  const mandatory: TimeBarItem[] = [];
  const optional: TimeBarItem[] = [];
  if (input.ringing) {
    mandatory.push({ kind: 'ringing', key: `ringing:${input.ringing.alarmId}`, alarmId: input.ringing.alarmId, title: input.ringing.title });
  }
  for (const timer of input.timers) {
    const isStopwatch = timer.kind === 'stopwatch';
    if (isStopwatch ? !prefs.stopwatches : !prefs.timers) continue;
    if (hidden.has(timer.id) || !timerEligible(timer)) continue;
    optional.push({ kind: 'timer', key: `timer:${timer.id}`, timer });
  }
  if (prefs.stopwatches) {
    for (const stopwatch of input.stopwatches) {
      if (hidden.has(stopwatch.id) || !stopwatchEligible(stopwatch)) continue;
      optional.push({ kind: 'stopwatch', key: `stopwatch:${stopwatch.id}`, stopwatch });
    }
  }
  const pinnedShown = new Set<string>();
  if (prefs.pinnedAlarms) {
    for (const alarm of input.pinned) {
      if (!alarm.topBar || alarm.state !== 'active') continue;
      if (input.ringing?.alarmId === alarm.alarmId) continue;
      pinnedShown.add(alarm.alarmId);
      optional.push({ kind: 'pinned-alarm', key: `pin:${alarm.alarmId}`, alarm });
    }
  }
  const next = input.nextAlarm;
  if (prefs.nextAlarm && next && !pinnedShown.has(next.alarmId) && input.ringing?.alarmId !== next.alarmId) {
    optional.push({ kind: 'next-alarm', key: `next:${next.alarmId}`, alarmId: next.alarmId, title: next.title, nextFireMs: next.nextFireMs });
  }
  const room = Math.max(MIN_TIME_BAR_ITEMS, prefs.maxVisible);
  return {
    visible: mandatory.length + optional.length > 0,
    shown: [...mandatory, ...optional.slice(0, room)],
    overflow: optional.slice(room),
  };
}

// --- Opening an alarm from the bar or a notification ----------------------------------------------------------------

export type AlarmOpenRequest = { kind: 'alarm'; alarmId: string } | { kind: 'pinned' };

let pendingOpen: AlarmOpenRequest | null = null;
const openListeners = new Set<() => void>();

/**
 * Asks the Alarms screen to open one alarm (or the pinned list). The request waits until the screen takes it, so it
 * works whether the screen is already open or opens later.
 */
export function requestAlarmOpen(request: AlarmOpenRequest): void {
  if (request.kind === 'alarm' && !validId(request.alarmId)) return;
  pendingOpen = request;
  for (const listener of openListeners) listener();
}

export function takeAlarmOpenRequest(): AlarmOpenRequest | null {
  const request = pendingOpen;
  pendingOpen = null;
  return request;
}

export function subscribeAlarmOpenRequests(listener: () => void): () => void {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}

/** Native routes: `alarms:open:<alarmId>` from a pinned notification, `alarms:pinned` from the overflow notification. */
export function parseAlarmRoute(route: string | null | undefined): AlarmOpenRequest | null {
  if (!route) return null;
  if (route === 'alarms:pinned') return { kind: 'pinned' };
  if (route.startsWith('alarms:open:')) {
    const alarmId = route.slice('alarms:open:'.length);
    return validId(alarmId) ? { kind: 'alarm', alarmId } : null;
  }
  return null;
}
