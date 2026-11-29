import { describe, expect, it } from 'vitest';
import {
  computeDaySnapshot,
  computeMonthSummariesForYear,
  computePeriodSummary,
  daysInMonth,
  getMonthCalendarGrid,
  getWeekDateRange,
  getYearStructure,
  isLeapYear,
} from '../src/core/periodSpreads';
import type { CalendarEventPayload, ExpensePayload, LifeRecord, TaskPayload } from '../src/core/types';

function makeRec<T>(
  id: string,
  type: LifeRecord['type'],
  title: string,
  payload: T,
  extra: Partial<LifeRecord> = {},
): LifeRecord<T> {
  return {
    id,
    workspaceId: 'ws_personal',
    ownerProfileId: null,
    sharedWithAll: true,
    sharedWithProfileIds: [],
    tags: [],
    links: [],
    type,
    title,
    status: 'active',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    deletedAt: null,
    rev: 1,
    deviceId: 'test_dev',
    payload,
    ...extra,
  };
}

describe('Period Spreads Canonical Aggregation (§PeriodSpreads)', () => {
  it('computes 7-day and 5-day work-week ranges for both Monday and Sunday week starts', () => {
    // 2026-03-11 is Wednesday
    const monAll = getWeekDateRange('2026-03-11', 1, true);
    expect(monAll.startIso).toBe('2026-03-09');
    expect(monAll.endIso).toBe('2026-03-15');
    expect(monAll.visibleDates).toHaveLength(7);

    const monWork = getWeekDateRange('2026-03-11', 1, false);
    expect(monWork.visibleDates).toEqual([
      '2026-03-09',
      '2026-03-10',
      '2026-03-11',
      '2026-03-12',
      '2026-03-13',
    ]);

    const sunAll = getWeekDateRange('2026-03-11', 0, true);
    expect(sunAll.startIso).toBe('2026-03-08');
    expect(sunAll.endIso).toBe('2026-03-14');
  });

  it('builds 42-cell month grids and excludes neighboring-month padding cells from computePeriodSummary', () => {
    const grid = getMonthCalendarGrid('2026-03-15', 1);
    expect(grid.periodKey).toBe('month:2026-03');
    expect(grid.daysInMonth).toBe(31);
    expect(grid.cells).toHaveLength(42);
    expect(grid.cells.filter((c) => c.inMonth)).toHaveLength(31);

    // Put one task inside March 2026 and one in Feb 2026 padding cell (2026-02-23..2026-02-28)
    const paddingTask = makeRec<TaskPayload>(
      't_pad',
      'task',
      'Feb Padding Task',
      { subtasks: [] },
      { doDate: '2026-02-25', estimateMin: 30 }
    );
    const marchTask = makeRec<TaskPayload>(
      't_mar',
      'task',
      'March Task',
      { subtasks: [] },
      { doDate: '2026-03-10', estimateMin: 45 }
    );
    const marchEvent = makeRec<CalendarEventPayload>(
      'e_mar',
      'event',
      'Team Sync',
      {
        startDate: '2026-03-10',
        endDate: '2026-03-10',
        startTime: '09:00',
        endTime: '10:30',
        allDay: false,
        floating: true,
        timeZone: 'UTC',
        style: 'soft',
        eventStatus: 'confirmed',
      },
      { recurrence: { freq: 'weekly', interval: 1 } }
    );
    const marchExp = makeRec<ExpensePayload>('ex_mar', 'expense', 'Groceries', {
      amount: 12.5,
      currency: 'USD',
      date: '2026-03-10',
    });

    const summary = computePeriodSummary(grid.monthDates, [paddingTask, marchTask, marchEvent, marchExp], {
      logicalToday: '2026-03-15',
    });
    expect(summary.uniqueTasksCount).toBe(1);
    expect(summary.uniqueEventsCount).toBe(1);
    expect(summary.scheduledEventOccurrences).toBeGreaterThanOrEqual(3);
    expect(summary.expenseCents).toBe(1250);
  });

  it('handles leap vs non-leap years accurately across all 12 months', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(2100)).toBe(false);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);

    const leap = getYearStructure(2024);
    expect(leap.isLeapYear).toBe(true);
    expect(leap.totalDays).toBe(366);
    expect(leap.months).toHaveLength(12);
    expect(leap.months[1].daysInMonth).toBe(29);

    const nonLeap = getYearStructure(2026);
    expect(nonLeap.isLeapYear).toBe(false);
    expect(nonLeap.totalDays).toBe(365);
    expect(nonLeap.months[1].daysInMonth).toBe(28);
  });

  it('computes identical counts between DaySnapshot and single-pass computeMonthSummariesForYear', () => {
    const task = makeRec<TaskPayload>(
      't1',
      'task',
      'Write report',
      { subtasks: [] },
      { doDate: '2026-04-08', estimateMin: 60 }
    );
    const ev = makeRec<CalendarEventPayload>('e1', 'event', 'Dentist', {
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      startTime: '14:00',
      endTime: '15:00',
      allDay: false,
      floating: true,
      timeZone: 'UTC',
      style: 'soft',
      eventStatus: 'confirmed',
    });
    const snap = computeDaySnapshot('2026-04-08', [task, ev], { logicalToday: '2026-04-08' });
    expect(snap.tasksDo).toHaveLength(1);
    expect(snap.events).toHaveLength(1);
    expect(snap.plannedMinutes).toBe(60);

    const yearResult = computeMonthSummariesForYear(2026, [task, ev]);
    const april = yearResult.months.find((m) => m.monthKey === '2026-04');
    expect(april?.tasksTotal).toBe(1);
    expect(april?.eventsCount).toBe(1);
  });
});
