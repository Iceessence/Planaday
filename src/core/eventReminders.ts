import { expandRecurrenceDates } from './recurrence';
import { addDaysIso } from './temporal';
import type { RecurrenceRule } from './types';

/** One reminder of one event occurrence that is due in the current minute. */
export interface DueEventReminder {
  /** Minutes before the start (0 = at the start). */
  lead: number;
  /** The calendar date (YYYY-MM-DD) of the occurrence whose start the reminder is for. */
  occurrenceDate: string;
}

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;

const pad = (value: number) => String(value).padStart(2, '0');
const localDateIso = (ms: number) => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** The instant an occurrence starts, in the device's local time (a start the clocks skip moves forward with them). */
function occurrenceStartMs(dateIso: string, time: string): number | null {
  const [year, month, day] = dateIso.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  if (![year, month, day, hours, minutes].every(Number.isFinite)) return null;
  return new Date(year, month - 1, day, hours, minutes, 0, 0).getTime();
}

/**
 * Prompt 2.4.1A4 (D-A4-006): the event reminders due in the minute that contains `nowMs`.
 *
 * A reminder is due when the occurrence's start, less the lead, falls in this minute. Comparing instants (rather than the
 * minute of the day on the planner's current day, as before) keeps:
 * - a reminder due at the first minute of a day, which the per-minute check used to evaluate with the previous day;
 * - a reminder whose lead reaches back past midnight (an event at 00:05 with a 15-minute reminder reminds at 23:50);
 * - reminders on the days the clocks change (no minute that does not exist, and a repeated hour reminds once);
 * - events after midnight when the planner's day starts later, without reminding again of the previous day's events.
 */
export function dueEventReminders(
  event: { startDate: string; startTime: string; recurrence?: RecurrenceRule | null },
  leads: readonly number[],
  nowMs: number,
): DueEventReminder[] {
  const usable = [...new Set(leads.filter(lead => Number.isFinite(lead) && lead >= 0).map(lead => Math.round(lead)))];
  if (!usable.length || !event.startDate || !event.startTime) return [];
  const minuteStart = Math.floor(nowMs / MINUTE_MS) * MINUTE_MS;
  const today = localDateIso(nowMs);
  // The occurrences that can start between now and the longest lead from now (a day either side for the clock change).
  const rangeStart = addDaysIso(today, -1);
  const rangeEnd = addDaysIso(today, Math.ceil(Math.max(...usable) / DAY_MINUTES) + 1);
  const dates = expandRecurrenceDates(event.startDate, event.recurrence ?? null, { rangeStart, rangeEnd });
  const due: DueEventReminder[] = [];
  for (const occurrenceDate of dates) {
    const startMs = occurrenceStartMs(occurrenceDate, event.startTime);
    if (startMs === null) continue;
    for (const lead of usable) {
      const reminderMs = startMs - lead * MINUTE_MS;
      if (reminderMs >= minuteStart && reminderMs < minuteStart + MINUTE_MS) due.push({ lead, occurrenceDate });
    }
  }
  return due;
}
