// Prompt 2.4.1A4 (D-A4-001, owner authorization of December 9, 2026): the interaction audit's time-sensitive sample
// records, scheduled relative to the audit's controlled clock.
//
// While the application runs, its minute tick (src/core/AppContext.tsx) shows an in-app notification when a calendar
// event reminder, a chore reminder (the daily digest or a chore's own time), an alarm, a medication reminder or a running
// timer comes due. The audit's sample events used to keep fixed times of day, so a run that crossed 08:15, 09:00, 09:45,
// 10:30, 11:15 or 12:00 in the pages' time zone saw a reminder over whatever view it was probing, and the chore digest
// came due at 09:00. Whether that failed the audit depended on the time the audit happened to run.
//
// fixtureNotificationsBetween simulates that tick minute by minute with the application's own matching rules (the same
// functions the tick calls). quietFixture moves the sample records that can be moved (the block of timed events, the
// chore digest time, a chore's own reminder time) by whole quarter hours, nearest placement first, until nothing is due
// in the run's quiet window: from shortly before the audit's clock starts until three hours after. Anything still due
// (an alarm, a medication, a running timer, an automation, or an event block that does not fit in its day) is an
// error, so a future sample record cannot bring the defect back unnoticed. Notifications are not turned off: the
// sample records keep their reminders, and the audit's notification stage creates every kind of notification on purpose.
//
// Runs in Node (the fixture generator, under the pages' time zone in TZ) and in the unit tests. Never reads a real
// database.

import { doesAlarmMatchMoment } from '../../src/core/alarmSchedule';
import { isChoreDueForReminder } from '../../src/core/choreEngine';
import { expandRecurrenceDates } from '../../src/core/recurrence';
import { computeLogicalDateIso } from '../../src/core/temporal';
import type { ChorePayload, RecurrenceRule } from '../../src/core/types';

/** The quiet window starts this long before the clock does (the fixture is written a moment before the pages start). */
export const QUIET_BEFORE_MS = 2 * 60_000;
/** ...and ends this long after: a full local run at concurrency 3 takes about 30 minutes, a CI shard about 20. */
export const QUIET_AFTER_MS = 3 * 3600_000;
const QUARTER_HOUR = 15;
const MINUTE_MS = 60_000;

export type NotificationSource = 'event-reminder' | 'chore-digest' | 'chore-reminder' | 'alarm' | 'medication-reminder' | 'timer' | 'automation';

export interface DueNotification {
  /** Epoch milliseconds when the tick shows it (a minute boundary, or a timer's end). */
  atMs: number;
  /** The wall-clock time in the current time zone, for people: 2026-12-09 11:15. */
  at: string;
  source: NotificationSource;
  title: string;
  recordIds: string[];
}

export interface ScheduleRecord {
  id: string;
  type: string;
  title: string;
  status?: string;
  deletedAt?: string | null;
  recurrence?: RecurrenceRule | null;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ScheduleSettings {
  notificationsEnabled?: boolean;
  dayBoundaryHour?: number;
  notificationPrefs?: {
    enabled?: boolean;
    notifyEvents?: boolean;
    eventLeadMinutes?: number;
    notifyChores?: boolean;
    choreReminderTime?: string;
    notifyAlarms?: boolean;
    notifyTimers?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface QuietMove { what: string; from: string; to: string; shiftMinutes: number }

export interface QuietFixture<R extends ScheduleRecord, S extends ScheduleSettings> {
  records: R[];
  settings: S;
  window: { fromMs: number; untilMs: number; from: string; until: string };
  moves: QuietMove[];
  /** The fixture's notifications nearest the window, for the report: the last before it and the first after it. */
  lastBefore: DueNotification | null;
  firstAfter: DueNotification | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localStamp = (ms: number) => { const d = new Date(ms); return `${localDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0); };
const hhmmOf = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const isTime = (value: unknown): value is string => typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
const live = (record: ScheduleRecord, type: string) => record.type === type && (record.status ?? 'active') === 'active' && !record.deletedAt;

/** Whether an event's reminders are scheduled at all (the tick's own conditions). */
function timedEvent(record: ScheduleRecord): boolean {
  const p = record.payload ?? {};
  return live(record, 'event') && !p.allDay && isTime(p.startTime);
}

/**
 * Every in-app notification the sample records produce between `fromMs` and `untilMs` (inclusive), in time order. The
 * minute tick is replayed once per minute boundary in the current time zone (process.env.TZ), with the application's
 * own matching functions; running timers are due at their end.
 */
export function fixtureNotificationsBetween(records: ScheduleRecord[], settings: ScheduleSettings, fromMs: number, untilMs: number): DueNotification[] {
  const prefs = settings.notificationPrefs ?? {};
  if (settings.notificationsEnabled === false || prefs.enabled === false) return [];
  const out: DueNotification[] = [];
  const due = (atMs: number, source: NotificationSource, title: string, recordIds: string[]) => out.push({ atMs, at: localStamp(atMs), source, title, recordIds });
  const events = records.filter(timedEvent);
  const chores = records.filter(record => live(record, 'chore'));
  const alarms = records.filter(record => live(record, 'alarm'));
  const medications = records.filter(record => live(record, 'medication'));
  // Automations can show a notification at a scheduled time or when an event starts; the audit's sample data has none.
  for (const record of records.filter(item => live(item, 'automation'))) due(fromMs, 'automation', record.title, [record.id]);
  for (let atMs = Math.ceil(fromMs / MINUTE_MS) * MINUTE_MS; atMs <= untilMs; atMs += MINUTE_MS) {
    const d = new Date(atMs);
    const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const nowMin = d.getHours() * 60 + d.getMinutes();
    const calDate = localDate(d);
    const logicalToday = computeLogicalDateIso(atMs, settings.dayBoundaryHour ?? 0, Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (prefs.notifyEvents !== false) {
      for (const event of events) {
        const p = event.payload ?? {};
        if (p.notifyEnabled === false) continue;
        const today = event.recurrence
          ? expandRecurrenceDates(String(p.startDate), event.recurrence, { rangeStart: logicalToday, rangeEnd: logicalToday, maxCount: 1 }).length > 0
          : p.startDate === logicalToday;
        if (!today) continue;
        const startMin = minutesOf(String(p.startTime));
        const leads = Array.isArray(p.remindersMin) && p.remindersMin.length ? (p.remindersMin as number[]) : [prefs.eventLeadMinutes ?? 15];
        for (const lead of leads) if (startMin - lead === nowMin) due(atMs, 'event-reminder', `Upcoming Event: ${event.title}`, [event.id]);
      }
    }
    if (prefs.notifyChores !== false) {
      if (hhmm === prefs.choreReminderTime) {
        const dueChores = chores.filter(chore => !(chore.payload as ChorePayload | undefined)?.customReminderTime && isChoreDueForReminder(chore.payload as unknown as ChorePayload, logicalToday));
        if (dueChores.length) due(atMs, 'chore-digest', `${dueChores.length} Chore${dueChores.length === 1 ? '' : 's'} Due Today`, dueChores.map(chore => chore.id));
      }
      for (const chore of chores) {
        const p = chore.payload as unknown as ChorePayload;
        if (p.paused || p.notifyEnabled === false) continue;
        if (p.customReminderTime && p.customReminderTime === hhmm && isChoreDueForReminder(p, logicalToday)) due(atMs, 'chore-reminder', `Chore Reminder: ${chore.title}`, [chore.id]);
      }
    }
    if (prefs.notifyAlarms !== false) {
      for (const alarm of alarms) {
        if (doesAlarmMatchMoment(alarm.payload ?? {}, calDate, d.getDay(), hhmm)) due(atMs, 'alarm', alarm.title, [alarm.id]);
      }
      for (const medication of medications) {
        const p = medication.payload ?? {};
        if (p.reminderEnabled === false) continue;
        if (((p.skippedLog as Array<{ date: string }> | undefined) ?? []).some(entry => entry.date === logicalToday)) continue;
        for (const time of [p.timeOfDay, p.secondTimeOfDay]) if (isTime(time) && time === hhmm) due(atMs, 'medication-reminder', `Medication Reminder: ${medication.title}`, [medication.id]);
      }
    }
  }
  if (prefs.notifyTimers !== false) {
    for (const timer of records.filter(item => live(item, 'timer'))) {
      const p = timer.payload ?? {};
      if (p.kind === 'stopwatch' || typeof p.targetEndMs !== 'number') continue;
      if (p.targetEndMs >= fromMs && p.targetEndMs <= untilMs) due(p.targetEndMs, 'timer', `Timer Finished: ${timer.title}`, [timer.id]);
    }
  }
  return out.sort((a, b) => a.atMs - b.atMs || a.source.localeCompare(b.source));
}

/** Quarter-hour shifts, nearest first: 0, -15, +15, -30, +30, ... up to a whole day either way. */
function* quarterHourShifts(): Generator<number> {
  yield 0;
  for (let k = 1; k * QUARTER_HOUR < 24 * 60; k += 1) { yield -k * QUARTER_HOUR; yield k * QUARTER_HOUR; }
}

/** The events with their times moved by `shift` minutes, or null when one of them would leave its day. */
function shiftEvents<R extends ScheduleRecord>(records: R[], shift: number): R[] | null {
  const out: R[] = [];
  for (const record of records) {
    if (!timedEvent(record) || shift === 0) { out.push(record); continue; }
    const p = record.payload ?? {};
    const start = minutesOf(String(p.startTime)) + shift;
    const end = isTime(p.endTime) ? minutesOf(p.endTime) + shift : start;
    if (start < 0 || end < 0 || start > 23 * 60 + 59 || end > 23 * 60 + 59) return null;
    out.push({ ...record, payload: { ...p, startTime: hhmmOf(start), ...(isTime(p.endTime) ? { endTime: hhmmOf(end) } : {}) } });
  }
  return out;
}

const wrapMinutes = (minutes: number) => ((minutes % 1440) + 1440) % 1440;

/**
 * Places the sample records so that none of their notifications is due from `startMs - before` to `startMs + after`
 * (the run's quiet window), moving as little as possible: the block of timed events keeps its spacing and moves as a
 * whole, by the nearest quarter-hour shift that keeps every event in its day; the chore digest time and each chore's
 * own reminder time move the same way. Throws when anything is still due, naming it.
 */
export function quietFixture<R extends ScheduleRecord, S extends ScheduleSettings>(records: R[], settings: S, startMs: number,
  { before = QUIET_BEFORE_MS, after = QUIET_AFTER_MS }: { before?: number; after?: number } = {}): QuietFixture<R, S> {
  const fromMs = startMs - before;
  const untilMs = startMs + after;
  const dueIn = (rs: ScheduleRecord[], st: ScheduleSettings, source?: NotificationSource) =>
    fixtureNotificationsBetween(rs, st, fromMs, untilMs).filter(item => !source || item.source === source);
  const moves: QuietMove[] = [];
  let placed = records;
  let placedSettings = settings;
  // Calendar events: the whole timed block moves together, so the agenda keeps its shape.
  if (dueIn(placed, placedSettings, 'event-reminder').length) {
    let found = false;
    for (const shift of quarterHourShifts()) {
      const candidate = shiftEvents(placed, shift);
      if (!candidate || dueIn(candidate, placedSettings, 'event-reminder').length) continue;
      const first = placed.filter(timedEvent).map(event => String(event.payload?.startTime)).sort()[0];
      moves.push({ what: 'timed sample events', from: first, to: hhmmOf(minutesOf(first) + shift), shiftMinutes: shift });
      placed = candidate;
      found = true;
      break;
    }
    if (!found) throw new Error('No quarter-hour placement keeps the sample events in their day with no reminder due in the quiet window.');
  }
  // The daily chore digest time.
  const prefs = placedSettings.notificationPrefs ?? {};
  if (isTime(prefs.choreReminderTime) && dueIn(placed, placedSettings, 'chore-digest').length) {
    const original = prefs.choreReminderTime;
    for (const shift of quarterHourShifts()) {
      const time = hhmmOf(wrapMinutes(minutesOf(original) + shift));
      const candidate = { ...placedSettings, notificationPrefs: { ...prefs, choreReminderTime: time } } as S;
      if (dueIn(placed, candidate, 'chore-digest').length) continue;
      moves.push({ what: 'chore digest time', from: original, to: time, shiftMinutes: shift });
      placedSettings = candidate;
      break;
    }
  }
  // A chore's own reminder time.
  for (const due of dueIn(placed, placedSettings, 'chore-reminder')) {
    const index = placed.findIndex(record => record.id === due.recordIds[0]);
    const chore = placed[index];
    const original = String((chore.payload as ChorePayload | undefined)?.customReminderTime);
    for (const shift of quarterHourShifts()) {
      const time = hhmmOf(wrapMinutes(minutesOf(original) + shift));
      const moved = { ...chore, payload: { ...chore.payload, customReminderTime: time } } as R;
      const candidate = placed.map((record, i) => (i === index ? moved : record));
      if (dueIn(candidate, placedSettings, 'chore-reminder').some(item => item.recordIds[0] === chore.id)) continue;
      moves.push({ what: `reminder time of ${chore.title}`, from: original, to: time, shiftMinutes: shift });
      placed = candidate;
      break;
    }
  }
  const left = dueIn(placed, placedSettings);
  if (left.length) {
    throw new Error(`Sample records would show a notification during the audit run (${localStamp(fromMs)} to ${localStamp(untilMs)}): `
      + `${left.map(item => `${item.source} "${item.title}" at ${item.at}`).join('; ')}. Schedule time-sensitive sample records relative to the audit clock (scripts/lib/auditSchedule.ts).`);
  }
  const before12h = fixtureNotificationsBetween(placed, placedSettings, fromMs - 12 * 3600_000, fromMs - 1);
  const after12h = fixtureNotificationsBetween(placed, placedSettings, untilMs + 1, untilMs + 12 * 3600_000);
  return {
    records: placed, settings: placedSettings, moves,
    window: { fromMs, untilMs, from: localStamp(fromMs), until: localStamp(untilMs) },
    lastBefore: before12h[before12h.length - 1] ?? null,
    firstAfter: after12h[0] ?? null,
  };
}
