import { findCanonicalDailyNote, notePlannerDates } from './dailyNotes';
import { toCents } from './receiptMoney';
import { computeChoreFreshnessAtDate, expandRecurrenceDates } from './recurrence';
import { timeToMinutes } from './planActions';
import { addDaysIso, diffDaysIso, formatDateLocalized, getWeekdayIso } from './temporal';
import type {
  CalendarEventPayload,
  ChorePayload,
  DiaryPayload,
  ExpensePayload,
  GoalPayload,
  HabitPayload,
  LifeRecord,
  MealPlanPayload,
  NotePayload,
  TaskPayload,
} from './types';

export interface WeekDateRange {
  periodKey: string;
  startIso: string;
  endIso: string;
  all7Dates: string[];
  visibleDates: string[];
}

export interface MonthCell {
  iso: string;
  dayNum: number;
  inMonth: boolean;
}

export interface MonthCalendarGrid {
  periodKey: string;
  year: number;
  month: number; // 1..12
  daysInMonth: number;
  monthStartIso: string;
  monthEndIso: string;
  monthDates: string[];
  cells: MonthCell[]; // 42 cells (6 rows x 7 cols)
}

export interface YearMonthDescriptor {
  monthIndex: number; // 1..12
  monthKey: string; // YYYY-MM
  label: string;
  daysInMonth: number;
  startIso: string;
  endIso: string;
}

export interface YearStructure {
  periodKey: string;
  year: number;
  isLeapYear: boolean;
  totalDays: 365 | 366;
  months: YearMonthDescriptor[];
}

export interface DaySnapshot {
  dateIso: string;
  events: Array<LifeRecord<CalendarEventPayload>>;
  tasksDo: Array<LifeRecord<TaskPayload>>;
  tasksDue: Array<LifeRecord<TaskPayload>>;
  tasksCompleted: Array<LifeRecord<TaskPayload>>;
  choresDue: Array<LifeRecord<ChorePayload>>;
  choresCompleted: Array<LifeRecord<ChorePayload>>;
  habitsDue: Array<LifeRecord<HabitPayload>>;
  habitsDone: Array<LifeRecord<HabitPayload>>;
  notes: Array<LifeRecord<NotePayload>>;
  independentNotes: Array<LifeRecord<NotePayload>>;
  journal: LifeRecord<NotePayload> | null;
  meals: Array<LifeRecord<MealPlanPayload>>;
  diary: LifeRecord<DiaryPayload> | null;
  expenses: Array<LifeRecord<ExpensePayload>>;
  expensesByCurrency: Record<string, number>;
  billsDue: Array<LifeRecord<{ nextDueDate?: string; amount?: number }>>;
  activeGoals: Array<LifeRecord<GoalPayload>>;
  timedIntervals: Array<{ startMin: number; endMin: number }>;
  plannedMinutes: number;
}

export interface PeriodSummaryStats {
  datesInScope: string[];
  uniqueTasksCount: number;
  completedTasksCount: number;
  overdueTasksCount: number;
  uniqueEventsCount: number;
  scheduledEventOccurrences: number;
  plannedMinutes: number;
  choresDueCount: number;
  choresCompletedCount: number;
  habitsDoneLogs: number;
  notesCount: number;
  mealsPlannedCount: number;
  expensesByCurrency: Record<string, number>;
  billsDueCount: number;
  diaryEntriesCount: number;
}

export interface YearMonthSummary {
  monthIndex: number;
  monthKey: string;
  label: string;
  daysInMonth: number;
  startIso: string;
  endIso: string;
  eventsCount: number;
  tasksCompleted: number;
  tasksTotal: number;
  choresCompleted: number;
  notesCount: number;
  expensesByCurrency: Record<string, number>;
  diaryCount: number;
  moodDistribution: Record<string, number>;
}

export interface YearDayCell {
  iso: string;
  monthIndex: number;
  dayNum: number;
  mood?: string;
  activityCount: number;
  eventsCount: number;
  tasksCount: number;
  notesCount: number;
}

export function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

export function getWeekDateRange(
  anchorDateIso: string,
  weekStartsOn: 0 | 1 = 1,
  showWeekends = true
): WeekDateRange {
  const dow = getWeekdayIso(anchorDateIso);
  const offset = weekStartsOn === 1 ? (dow === 0 ? -6 : 1 - dow) : -dow;
  const startIso = addDaysIso(anchorDateIso, offset);
  const all7Dates = Array.from({ length: 7 }, (_, i) => addDaysIso(startIso, i));
  const visibleDates = showWeekends ? all7Dates : all7Dates.filter((d) => ![0, 6].includes(getWeekdayIso(d)));
  return {
    periodKey: `week:${startIso}`,
    startIso,
    endIso: all7Dates[6],
    all7Dates,
    visibleDates,
  };
}

export function getMonthCalendarGrid(anchorDateIso: string, weekStartsOn: 0 | 1 = 1): MonthCalendarGrid {
  const [yRaw, mRaw] = anchorDateIso.split('-').map(Number);
  const year = Number.isFinite(yRaw) ? yRaw : 2026;
  const month = Number.isFinite(mRaw) ? Math.max(1, Math.min(12, mRaw)) : 1;
  const totalDays = daysInMonth(year, month);
  const monthKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const monthStartIso = `${monthKey}-01`;
  const monthEndIso = `${monthKey}-${String(totalDays).padStart(2, '0')}`;
  const monthDates = Array.from({ length: totalDays }, (_, i) => `${monthKey}-${String(i + 1).padStart(2, '0')}`);

  const firstDow = getWeekdayIso(monthStartIso);
  const lead = weekStartsOn === 1 ? (firstDow === 0 ? 6 : firstDow - 1) : firstDow;
  const gridStart = addDaysIso(monthStartIso, -lead);
  const cells: MonthCell[] = Array.from({ length: 42 }, (_, i) => {
    const iso = addDaysIso(gridStart, i);
    const inMonth = iso.slice(0, 7) === monthKey;
    return {
      iso,
      dayNum: Number(iso.slice(8, 10)),
      inMonth,
    };
  });

  return {
    periodKey: `month:${monthKey}`,
    year,
    month,
    daysInMonth: totalDays,
    monthStartIso,
    monthEndIso,
    monthDates,
    cells,
  };
}

export function getYearStructure(year: number, locale = 'en-US'): YearStructure {
  const leap = isLeapYear(year);
  const months: YearMonthDescriptor[] = [];
  for (let m = 1; m <= 12; m++) {
    const total = daysInMonth(year, m);
    const monthKey = `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    const startIso = `${monthKey}-01`;
    const endIso = `${monthKey}-${String(total).padStart(2, '0')}`;
    months.push({
      monthIndex: m,
      monthKey,
      label: formatDateLocalized(startIso, locale, { month: 'long' }),
      daysInMonth: total,
      startIso,
      endIso,
    });
  }
  return {
    periodKey: `year:${String(year).padStart(4, '0')}`,
    year,
    isLeapYear: leap,
    totalDays: leap ? 366 : 365,
    months,
  };
}

function isHabitScheduledOnDate(habit: LifeRecord<HabitPayload>, dateIso: string): boolean {
  if (habit.status !== 'active') return false;
  const p = habit.payload;
  const paused = (p.pausedRanges ?? []).some((rng) => dateIso >= rng.start && dateIso <= rng.end);
  if (paused) return false;
  if (p.scheduleType === 'selected_days' && p.selectedDays?.length) {
    return p.selectedDays.includes(getWeekdayIso(dateIso));
  }
  return true;
}

type DayEvent = { event: LifeRecord<CalendarEventPayload>; occurrenceDate: string; minutes: number; startMin: number; endMin: number };

function eventClockBounds(event: CalendarEventPayload) {
  const dateSpan = event.endDate && event.endDate !== event.startDate
    ? Math.max(0, diffDaysIso(event.startDate, event.endDate)) : 0;
  const startMin = timeToMinutes(event.startTime || '09:00');
  const clockEnd = event.endTime ? timeToMinutes(event.endTime) : startMin + 30;
  const endMin = dateSpan * 1440 + clockEnd + (dateSpan === 0 && clockEnd < startMin ? 1440 : 0);
  return { startMin, endMin, dateSpan };
}

export function eventDurationMinutes(event: CalendarEventPayload) {
  const { startMin, endMin, dateSpan } = eventClockBounds(event);
  return event.allDay ? (dateSpan + 1) * 1440 : Math.max(0, endMin - startMin);
}

export function expandEventDatesInRange(
  events: Array<LifeRecord<CalendarEventPayload>>,
  rangeStart: string,
  rangeEnd: string
): Map<string, DayEvent[]> {
  const byDay = new Map<string, DayEvent[]>();
  const exceptions = new Set(events.filter(event => !event.deletedAt && event.payload.seriesMasterId)
    .map(event => `${event.payload.seriesMasterId}:${event.payload.recurrenceExceptionDate}`));
  for (const ev of events) {
    if (ev.deletedAt || ev.status === 'canceled' || ev.status === 'archived' || ev.payload?.eventStatus === 'canceled') continue;
    const startDate = ev.payload?.startDate;
    if (!startDate) continue;
    const { dateSpan, startMin: startMinute, endMin: endOffset } = eventClockBounds(ev.payload);
    const span = ev.payload.allDay ? dateSpan : Math.floor((Math.max(endOffset, startMinute + 1) - 1) / 1440);
    const starts = ev.recurrence
      ? expandRecurrenceDates(startDate, ev.recurrence, {
          rangeStart: span === 0 ? rangeStart : addDaysIso(rangeStart, -span),
          rangeEnd,
        })
      : startDate <= rangeEnd && (span === 0 ? startDate : addDaysIso(startDate, span)) >= rangeStart
        ? [startDate]
        : [];
    for (const occStart of starts) {
      if (ev.recurrence && exceptions.has(`${ev.id}:${occStart}`)) continue;
      const first = occStart >= rangeStart ? 0 : diffDaysIso(occStart, rangeStart);
      const last = span === 0 ? 0 : Math.min(span, diffDaysIso(occStart, rangeEnd));
      for (let offset = first; offset <= last; offset++) {
        const day = offset === 0 ? occStart : addDaysIso(occStart, offset);
        const list = byDay.get(day) ?? [];
        const startMin = Math.max(0, startMinute - offset * 1440);
        const endMin = Math.min(1440, endOffset - offset * 1440);
        const minutes = ev.payload.allDay || ev.payload.isActualLog ? 0 : Math.max(0, endMin - startMin);
        list.push({ event: ev, occurrenceDate: occStart, minutes, startMin, endMin });
        byDay.set(day, list);
      }
    }
  }
  return byDay;
}

export function getDayEvents(date: string, events: Array<LifeRecord<CalendarEventPayload>>) {
  return expandEventDatesInRange(events, date, date).get(date) ?? [];
}

function taskCompletionDate(task: LifeRecord<TaskPayload>): string | null {
  return task.status === 'done' ? task.payload.completedAt?.slice(0, 10) || task.doDate || task.dueDate || null : null;
}

function taskDates(task: LifeRecord<TaskPayload>): string[] {
  return [...new Set([task.doDate, task.dueDate, taskCompletionDate(task)].filter((date): date is string => Boolean(date)))];
}

function choreCompletionDates(chore: ChorePayload): string[] {
  return [...new Set([chore.lastCompletedDate, ...(chore.completions ?? []).map(entry => entry.completedDate)]
    .filter((date): date is string => Boolean(date)))];
}

function choreDueOn(chore: LifeRecord<ChorePayload>, date: string, today: string): boolean {
  if (chore.payload.completions?.some(entry => entry.scheduledDueDate === date)) return true;
  if (chore.status !== 'active' || chore.payload.paused) return false;
  const freshness = computeChoreFreshnessAtDate(chore.payload, date);
  return freshness.status === 'due_today' || (date === today && freshness.status === 'overdue');
}

function addExpense(totals: Record<string, number>, expense: ExpensePayload) {
  const currency = expense.currency?.trim().toUpperCase();
  const key = currency && /^[A-Z]{3}$/.test(currency) ? currency : 'unknown';
  totals[key] = (totals[key] ?? 0) + (expense.amountCents ?? toCents(expense.amount ?? 0));
}

export function computeDaySnapshot(
  dateIso: string,
  records: LifeRecord[],
  opts?: { visibleCalendarIds?: Set<string> | null; logicalToday?: string }
): DaySnapshot {
  const allEvents = records.filter((r) => {
    if (r.type !== 'event' || r.deletedAt) return false;
    if (opts?.visibleCalendarIds) {
      const calId = (r.payload as CalendarEventPayload).calendarId || 'cal_personal';
      if (!opts.visibleCalendarIds.has(calId)) return false;
    }
    return true;
  }) as Array<LifeRecord<CalendarEventPayload>>;

  const scheduled = getDayEvents(dateIso, allEvents);
  const events = [...new Map(scheduled.map(entry => [entry.event.id, entry.event])).values()].sort((a, b) =>
    (a.payload.allDay ? '' : a.payload.startTime || '09:00').localeCompare(
      b.payload.allDay ? '' : b.payload.startTime || '09:00'
    )
  );

  const tasks = records.filter((r) => r.type === 'task' && !r.deletedAt) as Array<LifeRecord<TaskPayload>>;
  const tasksDo = tasks.filter((t) => t.doDate === dateIso);
  const tasksDue = tasks.filter((t) => t.dueDate === dateIso);
  const tasksCompleted = tasks.filter(task => taskCompletionDate(task) === dateIso);

  const chores = records.filter((r) => r.type === 'chore' && !r.deletedAt) as Array<
    LifeRecord<ChorePayload>
  >;
  const choresDue = chores.filter(chore => choreDueOn(chore, dateIso, opts?.logicalToday ?? dateIso));
  const choresCompleted = chores.filter(chore => choreCompletionDates(chore.payload).includes(dateIso));

  const habits = records.filter((r) => r.type === 'habit' && !r.deletedAt) as Array<LifeRecord<HabitPayload>>;
  const habitsDue = habits.filter((h) => isHabitScheduledOnDate(h, dateIso));
  const habitsDone = habitsDue.filter((h) => Number(h.payload.logs?.[dateIso]?.value ?? 0) > 0);

  const notes = records.filter(
    (r): r is LifeRecord<NotePayload> =>
      r.type === 'note' && !r.deletedAt && notePlannerDates(r.payload).includes(dateIso)
  );
  const journal = findCanonicalDailyNote(records, dateIso) ?? null;
  const independentNotes = notes.filter((n) => n.id !== journal?.id && !n.payload.archived);

  const meals = records.filter(
    (r): r is LifeRecord<MealPlanPayload> => r.type === 'meal_plan' && !r.deletedAt && r.payload.date === dateIso
  );
  const diary =
    (records.find(
      (r) => r.type === 'diary' && !r.deletedAt && (r.payload as DiaryPayload).date === dateIso
    ) as LifeRecord<DiaryPayload> | undefined) ?? null;
  const expenses = records.filter(
    (r): r is LifeRecord<ExpensePayload> => r.type === 'expense' && !r.deletedAt && r.payload.date === dateIso
  );
  const billsDue = records.filter(
    (r): r is LifeRecord<{ nextDueDate?: string; amount?: number }> =>
      r.type === 'bill' && !r.deletedAt && (r.payload as { nextDueDate?: string })?.nextDueDate === dateIso
  );
  const activeGoals = records.filter(
    (r): r is LifeRecord<GoalPayload> => r.type === 'goal' && !r.deletedAt && r.status === 'active'
  );

  const plannedMinutes = scheduled.reduce((sum, entry) => sum + entry.minutes, 0);
  const expensesByCurrency: Record<string, number> = {};
  for (const expense of expenses) addExpense(expensesByCurrency, expense.payload);

  return {
    dateIso,
    events,
    tasksDo,
    tasksDue,
    tasksCompleted,
    choresDue,
    choresCompleted,
    habitsDue,
    habitsDone,
    notes,
    independentNotes,
    journal,
    meals,
    diary,
    expenses,
    expensesByCurrency,
    billsDue,
    activeGoals,
    timedIntervals: scheduled.filter(entry => entry.minutes > 0).map(({ startMin, endMin }) => ({ startMin, endMin })),
    plannedMinutes,
  };
}

/**
 * Computes strictly de-duplicated metrics over `datesInScope`.
 * - Multi-day bookings count once per occurrence. Their minutes are apportioned to the days they occupy.
 * - Monthly callers MUST pass `monthDates` (excluding neighboring-month padding cells) so outside days do not pollute Monthly stats.
 */
export function computePeriodSummary(
  datesInScope: string[],
  records: LifeRecord[],
  opts?: { visibleCalendarIds?: Set<string> | null; logicalToday?: string }
): PeriodSummaryStats {
  if (!datesInScope.length) {
    return {
      datesInScope: [],
      uniqueTasksCount: 0,
      completedTasksCount: 0,
      overdueTasksCount: 0,
      uniqueEventsCount: 0,
      scheduledEventOccurrences: 0,
      plannedMinutes: 0,
      choresDueCount: 0,
      choresCompletedCount: 0,
      habitsDoneLogs: 0,
      notesCount: 0,
      mealsPlannedCount: 0,
      expensesByCurrency: {},
      billsDueCount: 0,
      diaryEntriesCount: 0,
    };
  }
  const dateSet = new Set(datesInScope);
  const sorted = [...dateSet].sort();
  const startIso = sorted[0];
  const endIso = sorted[sorted.length - 1];
  const refToday = opts?.logicalToday ?? endIso;

  const events = records.filter((r) => {
    if (r.type !== 'event' || r.deletedAt) return false;
    if (opts?.visibleCalendarIds) {
      const calId = (r.payload as CalendarEventPayload).calendarId || 'cal_personal';
      if (!opts.visibleCalendarIds.has(calId)) return false;
    }
    return true;
  }) as Array<LifeRecord<CalendarEventPayload>>;

  const eventsByDay = expandEventDatesInRange(events, startIso, endIso);
  const uniqueEventIds = new Set<string>();
  const occurrenceKeys = new Set<string>();
  let plannedMinutes = 0;
  for (const d of sorted) {
    for (const entry of eventsByDay.get(d) ?? []) {
      uniqueEventIds.add(entry.event.id);
      occurrenceKeys.add(`${entry.event.id}:${entry.occurrenceDate}`);
      plannedMinutes += entry.minutes;
    }
  }

  const seenTaskIds = new Set<string>();
  const completedTaskIds = new Set<string>();
  const overdueTaskIds = new Set<string>();
  let habitsDoneLogs = 0;
  let mealsPlannedCount = 0;
  const expensesByCurrency: Record<string, number> = {};
  let billsDueCount = 0;
  let diaryEntriesCount = 0;
  const noteIds = new Set<string>();
  const choreDueIds = new Set<string>();
  let choresCompletedCount = 0;

  for (const rec of records) {
    if (rec.deletedAt) continue;
    if (rec.type === 'task') {
      const t = rec as LifeRecord<TaskPayload>;
      const completedDate = taskCompletionDate(t);
      if (!taskDates(t).some(date => dateSet.has(date))) continue;
      seenTaskIds.add(t.id);
      if (completedDate && dateSet.has(completedDate)) completedTaskIds.add(t.id);
      if (t.status === 'active' && t.dueDate && t.dueDate < refToday && dateSet.has(t.dueDate)) overdueTaskIds.add(t.id);
    } else if (rec.type === 'chore') {
      const c = rec as LifeRecord<ChorePayload>;
      if (sorted.some(date => choreDueOn(c, date, refToday))) choreDueIds.add(c.id);
      choresCompletedCount += choreCompletionDates(c.payload).filter(date => dateSet.has(date)).length;
    } else if (rec.type === 'habit') {
      const h = rec as LifeRecord<HabitPayload>;
      for (const [date, log] of Object.entries(h.payload.logs ?? {})) {
        if (dateSet.has(date) && isHabitScheduledOnDate(h, date) && Number(log.value ?? 0) > 0) habitsDoneLogs++;
      }
    } else if (rec.type === 'note') {
      const n = rec as LifeRecord<NotePayload>;
      if (notePlannerDates(n.payload).some((d) => dateSet.has(d))) {
        noteIds.add(n.id);
      }
    } else if (rec.type === 'meal_plan') {
      const mp = rec.payload as MealPlanPayload;
      if (dateSet.has(mp.date)) mealsPlannedCount++;
    } else if (rec.type === 'expense') {
      const ex = rec.payload as ExpensePayload;
      if (dateSet.has(ex.date)) {
        addExpense(expensesByCurrency, ex);
      }
    } else if (rec.type === 'bill') {
      const b = rec.payload as { nextDueDate?: string };
      if (b.nextDueDate && dateSet.has(b.nextDueDate)) billsDueCount++;
    } else if (rec.type === 'diary') {
      const dy = rec.payload as DiaryPayload;
      if (dateSet.has(dy.date) && (dy.mood || dy.summary || dy.narrative || dy.dailyNotes)) {
        diaryEntriesCount++;
      }
    }
  }

  return {
    datesInScope: sorted,
    uniqueTasksCount: seenTaskIds.size,
    completedTasksCount: completedTaskIds.size,
    overdueTasksCount: overdueTaskIds.size,
    uniqueEventsCount: uniqueEventIds.size,
    scheduledEventOccurrences: occurrenceKeys.size,
    plannedMinutes,
    choresDueCount: choreDueIds.size,
    choresCompletedCount,
    habitsDoneLogs,
    notesCount: noteIds.size,
    mealsPlannedCount,
    expensesByCurrency,
    billsDueCount,
    diaryEntriesCount,
  };
}

/**
 * Computes all 12 Month Summary Cards AND all 365/366 daily activity/mood cells
 * in a SINGLE O(N) pass without ever mounting 365 Daily Spread components.
 */
export function computeMonthSummariesForYear(
  year: number,
  records: LifeRecord[],
  opts?: { locale?: string; visibleCalendarIds?: Set<string> | null }
): {
  structure: YearStructure;
  months: YearMonthSummary[];
  daysByIso: Map<string, YearDayCell>;
} {
  const structure = getYearStructure(year, opts?.locale ?? 'en-US');
  const yearPrefix = `${String(year).padStart(4, '0')}-`;
  const rangeStart = `${yearPrefix}01-01`;
  const rangeEnd = `${yearPrefix}12-31`;

  const daysByIso = new Map<string, YearDayCell>();
  for (const m of structure.months) {
    for (let dayNum = 1; dayNum <= m.daysInMonth; dayNum++) {
      const iso = `${m.monthKey}-${String(dayNum).padStart(2, '0')}`;
      daysByIso.set(iso, {
        iso,
        monthIndex: m.monthIndex,
        dayNum,
        activityCount: 0,
        eventsCount: 0,
        tasksCount: 0,
        notesCount: 0,
      });
    }
  }

  const months: YearMonthSummary[] = structure.months.map((m) => ({
    ...m,
    eventsCount: 0,
    tasksCompleted: 0,
    tasksTotal: 0,
    choresCompleted: 0,
    notesCount: 0,
    expensesByCurrency: {},
    diaryCount: 0,
    moodDistribution: {},
  }));

  const events = records.filter((r) => {
    if (r.type !== 'event' || r.deletedAt) return false;
    if (opts?.visibleCalendarIds) {
      const calId = (r.payload as CalendarEventPayload).calendarId || 'cal_personal';
      if (!opts.visibleCalendarIds.has(calId)) return false;
    }
    return true;
  }) as Array<LifeRecord<CalendarEventPayload>>;

  const eventsByDay = expandEventDatesInRange(events, rangeStart, rangeEnd);
  const monthEventIds = structure.months.map(() => new Set<string>());
  for (const [iso, list] of eventsByDay.entries()) {
    const cell = daysByIso.get(iso);
    if (!cell) continue;
    const ids = new Set(list.map(entry => entry.event.id));
    const count = ids.size;
    cell.eventsCount += count;
    cell.activityCount += count;
    for (const id of ids) monthEventIds[cell.monthIndex - 1].add(id);
  }
  months.forEach((month, index) => { month.eventsCount = monthEventIds[index].size; });

  for (const rec of records) {
    if (rec.deletedAt) continue;
    if (rec.type === 'task') {
      const t = rec as LifeRecord<TaskPayload>;
      const completedDate = taskCompletionDate(t);
      const touched = new Set<number>();
      for (const date of taskDates(t)) {
        const cell = daysByIso.get(date);
        if (cell) {
          cell.tasksCount++;
          cell.activityCount++;
          const ms = months[cell.monthIndex - 1];
          if (!touched.has(cell.monthIndex)) ms.tasksTotal++;
          touched.add(cell.monthIndex);
          if (date === completedDate) ms.tasksCompleted++;
        }
      }
    } else if (rec.type === 'chore') {
      const c = rec as LifeRecord<ChorePayload>;
      for (const date of choreCompletionDates(c.payload)) {
        const cell = daysByIso.get(date);
        if (cell) {
          cell.activityCount++;
          months[cell.monthIndex - 1].choresCompleted++;
        }
      }
    } else if (rec.type === 'note') {
      const n = rec as LifeRecord<NotePayload>;
      const touchedMonths = new Set<number>();
      for (const d of notePlannerDates(n.payload)) {
        if (!d.startsWith(yearPrefix)) continue;
        const cell = daysByIso.get(d);
        if (cell) {
          cell.notesCount++;
          cell.activityCount++;
          touchedMonths.add(cell.monthIndex);
        }
      }
      for (const mIdx of touchedMonths) {
        months[mIdx - 1].notesCount++;
      }
    } else if (rec.type === 'expense') {
      const ex = rec.payload as ExpensePayload;
      if (ex.date && ex.date.startsWith(yearPrefix)) {
        const cell = daysByIso.get(ex.date);
        if (cell) {
          addExpense(months[cell.monthIndex - 1].expensesByCurrency, ex);
        }
      }
    } else if (rec.type === 'diary') {
      const dy = rec.payload as DiaryPayload;
      if (dy.date && dy.date.startsWith(yearPrefix)) {
        const cell = daysByIso.get(dy.date);
        if (cell) {
          if (dy.mood) {
            cell.mood = dy.mood;
            months[cell.monthIndex - 1].moodDistribution[dy.mood] =
              (months[cell.monthIndex - 1].moodDistribution[dy.mood] ?? 0) + 1;
          }
          if (dy.mood || dy.summary || dy.narrative || dy.dailyNotes) {
            cell.activityCount++;
            months[cell.monthIndex - 1].diaryCount++;
          }
        }
      }
    }
  }

  return { structure, months, daysByIso };
}
