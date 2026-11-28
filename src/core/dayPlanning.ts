import { db, getOrInitSettings } from './db';
import { calendarBlockDuration, findFreeTimeGaps, minutesToTime, scheduleActionOnCalendar, timeToMinutes } from './planActions';
import { expandRecurrenceDates } from './recurrence';
import { isRecordVisibleForProfile } from './recordVisibility';
import { addDaysIso, diffDaysIso } from './temporal';
import type { AppSettings, CalendarEventPayload, LifeRecord } from './types';

const DAY_MINUTES = 1440;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clockFormatters = new Map<string, Intl.DateTimeFormat>();

export function plannerClock(now: Date, zone: string) {
  let formatter = clockFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    if (clockFormatters.size >= 32) clockFormatters.clear();
    clockFormatters.set(zone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(now).map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

type CalendarEvent = LifeRecord<CalendarEventPayload>;
type Range = { startMin: number; endMin: number };

function plannerMinute(day: string, date: string, time: string, eventZone: string, zone: string) {
  if (time === '24:00') {
    date = addDaysIso(date, 1);
    time = '00:00';
  }
  const T = globalThis.Temporal;
  if (!T || eventZone === zone) return diffDaysIso(day, date) * DAY_MINUTES + timeToMinutes(time);
  const local = T.ZonedDateTime.from(`${date}T${time}[${eventZone}]`).withTimeZone(zone);
  return diffDaysIso(day, local.toPlainDate().toString()) * DAY_MINUTES + local.hour * 60 + local.minute;
}

const bufferMinutes = (value?: number) => Number.isFinite(value) ? Math.max(0, value!) : 0;

/** Project visible bookings onto a single planner day, including intervals that cross midnight. */
export function calendarDayAvailability(events: CalendarEvent[], day: string, zone: string) {
  const busy: Range[] = [];
  const linkedTaskIds = new Set<string>();
  const exceptions = new Set(events.filter(event => !event.deletedAt && event.payload.seriesMasterId)
    .map(event => `${event.payload.seriesMasterId}:${event.payload.recurrenceExceptionDate}`));

  for (const event of events) {
    const payload = event.payload;
    if (event.deletedAt || event.status === 'canceled' || event.status === 'archived' ||
      payload.eventStatus === 'canceled' || payload.isActualLog || !payload.startDate) continue;
    if (payload.allDay || !payload.startTime || !TIME.test(payload.startTime)) continue;
    const eventZone = payload.floating ? zone : payload.timeZone || zone;
    const endDate = payload.endDate || payload.startDate;
    const endTime = payload.endTime === '24:00' || (payload.endTime && TIME.test(payload.endTime))
      ? payload.endTime : minutesToTime(timeToMinutes(payload.startTime) + 30);
    let occurrenceEndDate = endDate;
    if (endDate === payload.startDate && endTime < payload.startTime) occurrenceEndDate = addDaysIso(endDate, 1);
    const before = bufferMinutes(payload.buffers?.prepMin) + bufferMinutes(payload.buffers?.travelMin);
    const after = bufferMinutes(payload.buffers?.decompressMin);
    const zoneDays = eventZone === zone ? 0 : 2;
    const lookAhead = zoneDays + Math.ceil(before / DAY_MINUTES);
    const lookBehind = zoneDays + Math.ceil(after / DAY_MINUTES);
    const latest = lookAhead ? addDaysIso(day, lookAhead) : day;
    if (payload.startDate > latest) continue;
    let occurrences: string[];
    let span = 0;
    if (event.recurrence) {
      span = Math.max(0, diffDaysIso(payload.startDate, occurrenceEndDate));
      occurrences = expandRecurrenceDates(payload.startDate, event.recurrence, {
        rangeStart: addDaysIso(day, -span - lookBehind), rangeEnd: latest,
      });
    } else {
      const earliest = lookBehind ? addDaysIso(day, -lookBehind) : day;
      if (occurrenceEndDate < earliest) continue;
      occurrences = [payload.startDate];
    }
    for (const date of occurrences) {
      if (event.recurrence && exceptions.has(`${event.id}:${date}`)) continue;
      const end = event.recurrence ? addDaysIso(date, span) : occurrenceEndDate;
      let startMin: number;
      let endMin: number;
      try {
        startMin = plannerMinute(day, date, payload.startTime, eventZone, zone);
        endMin = plannerMinute(day, end, endTime, eventZone, zone);
      } catch {
        // Legacy zone metadata can be invalid. Reserve the stored clock interval in that case.
        startMin = plannerMinute(day, date, payload.startTime, zone, zone);
        endMin = plannerMinute(day, end, endTime, zone, zone);
      }
      if (endMin <= startMin) continue;
      if (payload.linkedActionId && startMin < DAY_MINUTES && endMin > 0) linkedTaskIds.add(payload.linkedActionId);
      const start = Math.max(0, startMin - before);
      const finish = Math.min(DAY_MINUTES, endMin + after);
      if (start < finish) busy.push({ startMin: start, endMin: finish });
    }
  }
  return { busy, linkedTaskIds };
}

export function planningWindow(settings: Pick<AppSettings, 'preferredDailyEndTime' | 'allowSchedulePastEndTime'>) {
  const end = settings.preferredDailyEndTime;
  return { start: 8 * 60, end: settings.allowSchedulePastEndTime ? DAY_MINUTES : end && TIME.test(end) ? timeToMinutes(end) : 21 * 60 };
}

export function availableTaskGaps(busy: Range[], day: string, clock: ReturnType<typeof plannerClock>,
  window: ReturnType<typeof planningWindow>, minimum: number) {
  if (day < clock.date) return [];
  return findFreeTimeGaps(busy, window.start, window.end, minimum, day === clock.date ? clock.minute : undefined);
}

/** Confirm the chosen interval against fresh records while holding the local write transaction. */
export async function reserveTaskTime(taskId: string, date: string, start: number, minutes: number,
  scope: { workspaceId: string; profileId: string }, now?: Date) {
  return db.transaction('rw', [db.settings, db.records, db.outbox, db.undoStack, db.redoStack, db.revisions], async () => {
    const settings = await getOrInitSettings();
    if (settings.activeWorkspaceId !== scope.workspaceId || settings.activeProfileId !== scope.profileId) {
      throw new Error('Your workspace or profile changed. Reopen the time picker.');
    }
    const task = await db.records.get(taskId);
    if (!task || task.deletedAt || task.type !== 'task' || task.status !== 'active' ||
      task.workspaceId !== scope.workspaceId || !isRecordVisibleForProfile(task, scope.profileId)) {
      throw new Error('This task is no longer available to schedule.');
    }
    const events = await db.records.where('[workspaceId+type]').equals([scope.workspaceId, 'event']).toArray() as CalendarEvent[];
    const visible = events.filter(event => isRecordVisibleForProfile(event, scope.profileId));
    const { busy, linkedTaskIds } = calendarDayAvailability(visible, date, settings.defaultTimeZone);
    if (linkedTaskIds.has(taskId)) throw new Error('This task already has a calendar block on that day.');
    const duration = calendarBlockDuration(minutes);
    const firstClock = plannerClock(now ?? new Date(), settings.defaultTimeZone);
    const gaps = availableTaskGaps(busy, date, firstClock, planningWindow(settings), duration);
    if (!gaps.some(gap => Number.isInteger(start) && start >= gap.startMin && start + duration <= gap.endMin)) {
      throw new Error('That time is no longer available. Choose another slot.');
    }
    const event = await scheduleActionOnCalendar(taskId, date, minutesToTime(start), duration);
    if (!event) throw new Error('Could not create a calendar block for this task.');
    return event;
  });
}
