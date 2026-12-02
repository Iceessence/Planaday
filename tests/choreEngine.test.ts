// Prompt 1.3A: deterministic checks of the canonical chore engine. Expected dates are worked out by hand from the
// calendar (2026-12-01 is a Tuesday; 2027-01-30 is the last Saturday of January 2027), not from the engine.
import { describe, expect, it } from 'vitest';
import {
  choreCompletionDateForView,
  describeCompletionTiming,
  effectiveChoreDueDate,
  isChoreDueForReminder,
  isValidIsoDate,
  latestCompletion,
  planChoreCompletion,
  planChoreReschedule,
  planChoreSkip,
  planCompletionCorrection,
  planCompletionRemoval,
  previewSkipDueDate,
} from '../src/core/choreEngine';
import { computeChorePunctualityStats } from '../src/core/planActions';
import { computeChoreFreshnessAtDate, computeRoomHealthSummary } from '../src/core/recurrence';
import { addDaysIso, computeLogicalDateIso } from '../src/core/temporal';
import type { ChorePayload, LifeRecord } from '../src/core/types';

const NOW = '2026-12-05T18:00:00.000Z';
const TODAY = '2026-12-05';
let seq = 0;
const nextId = () => `cmp_${++seq}`;

function chore(extra: Partial<ChorePayload> = {}): ChorePayload {
  return { room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [],
    nextDueDate: '2026-12-01', completions: [], ...extra };
}

function complete(p: ChorePayload, completedDate: string, extra: { completedTime?: string | null; today?: string } = {}) {
  const r = planChoreCompletion(p, { choreId: 'ch1', entryId: nextId(), completedDate, today: extra.today ?? TODAY, nowIso: NOW, completedTime: extra.completedTime });
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
}

describe('Prompt 1.3A: recording when a chore was actually done', () => {
  it('records a completion three days ago with its real date, lateness and next due date', () => {
    const r = complete(chore(), '2026-12-02');
    expect(r.entry.completedDate).toBe('2026-12-02');
    expect(r.entry.scheduledDueDate).toBe('2026-12-01');
    expect(r.entry.daysDelta).toBe(1);
    expect(r.entry.wasOnTime).toBe(false);
    expect(r.entry.recordedAt).toBe(NOW);
    expect(r.payload.lastCompletedDate).toBe('2026-12-02');
    expect(r.payload.nextDueDate).toBe('2026-12-09');
    expect(describeCompletionTiming(r.entry)).toBe('1 day late');
  });

  it('keeps the scheduled date and the actual date apart (scheduled Dec 1, done Dec 3)', () => {
    const afterCompletion = complete(chore({ choreMode: 'after_completion' }), '2026-12-03');
    expect(afterCompletion.entry.scheduledDueDate).toBe('2026-12-01');
    expect(afterCompletion.payload.nextDueDate).toBe('2026-12-10');
    const fixed = complete(chore({ choreMode: 'fixed' }), '2026-12-03');
    expect(fixed.entry.scheduledDueDate).toBe('2026-12-01');
    expect(fixed.payload.nextDueDate).toBe('2026-12-08');
  });

  it('accepts early, on-time, late, last-week and last-month dates and refuses future, duplicate and malformed ones', () => {
    expect(complete(chore({ nextDueDate: '2026-12-08' }), '2026-12-05').entry.daysDelta).toBe(-3);
    expect(complete(chore({ nextDueDate: '2026-12-05' }), '2026-12-05').entry.daysDelta).toBe(0);
    expect(complete(chore({ nextDueDate: '2026-11-01' }), '2026-11-28').payload.nextDueDate).toBe('2026-12-05');
    expect(complete(chore({ nextDueDate: '2026-10-20' }), '2026-11-03').payload.nextDueDate).toBe('2026-11-10');
    const base = complete(chore(), '2026-12-03').payload;
    for (const [date, reason] of [['2026-12-06', 'future_date'], ['2026-12-03', 'duplicate_date'], ['0002-12-05', 'invalid_date'], ['2026-02-30', 'invalid_date'], ['', 'invalid_date']] as const) {
      const r = planChoreCompletion(base, { choreId: 'ch1', entryId: nextId(), completedDate: date, today: TODAY, nowIso: NOW });
      expect(r.ok ? 'accepted' : r.reason, date).toBe(reason);
    }
  });

  it('never lets an older completion entered later replace the newest one as the anchor', () => {
    const newest = complete(chore(), '2026-12-03').payload;
    const withOld = complete(newest, '2026-11-20');
    expect(withOld.movedSchedule).toBe(false);
    expect(withOld.entry.historical).toBe(true);
    expect(withOld.entry.scheduledDueDate).toBeUndefined();
    expect(withOld.payload.lastCompletedDate).toBe('2026-12-03');
    expect(withOld.payload.nextDueDate).toBe('2026-12-10');
    expect(withOld.payload.completions.map(c => c.completedDate)).toEqual(['2026-11-20', '2026-12-03']);
  });

  it('reaches the same state whatever order history is entered in', () => {
    const dates = ['2026-11-12', '2026-11-26', '2026-12-03'];
    const orders = [dates, [...dates].reverse(), [dates[1], dates[2], dates[0]]];
    const finals = orders.map(order => order.reduce((p, d) => complete(p, d).payload, chore({ nextDueDate: '2026-11-10' })));
    for (const f of finals) {
      expect(f.lastCompletedDate).toBe('2026-12-03');
      expect(f.nextDueDate).toBe('2026-12-10');
      expect(f.completions.map(c => c.completedDate)).toEqual(dates);
    }
  });

  it('uses a given time for ordering and keeps the time it was entered separately', () => {
    const r = complete(chore(), '2026-12-03', { completedTime: '07:45' });
    expect(r.entry.completedTime).toBe('07:45');
    const local = new Date(r.entry.completedAt);
    expect([local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes()]).toEqual([2026, 12, 3, 7, 45]);
    expect(planChoreCompletion(chore(), { choreId: 'c', entryId: nextId(), completedDate: '2026-12-03', completedTime: '25:00', today: TODAY, nowIso: NOW }))
      .toEqual({ ok: false, reason: 'invalid_time' });
  });

  it('offers the viewed day when completing from a past planning view, and today otherwise', () => {
    expect(choreCompletionDateForView('2026-12-01', TODAY)).toBe('2026-12-01');
    expect(choreCompletionDateForView('2026-12-09', TODAY)).toBe(TODAY);
    expect(choreCompletionDateForView(TODAY, TODAY)).toBe(TODAY);
  });
});

describe('Prompt 1.3A: correcting and undoing completions', () => {
  it('correcting the newest completion re-derives the next due date and lateness', () => {
    const done = complete(chore(), '2026-12-05');
    const fixedDate = planCompletionCorrection(done.payload, done.entry.id, { completedDate: '2026-12-02', today: TODAY, nowIso: NOW });
    if (!fixedDate.ok) throw new Error(fixedDate.reason);
    expect(fixedDate.payload.nextDueDate).toBe('2026-12-09');
    expect(fixedDate.payload.lastCompletedDate).toBe('2026-12-02');
    expect(fixedDate.entry.daysDelta).toBe(1);
    expect(fixedDate.entry.recordedAt).toBe(NOW);
  });

  it('correcting an older completion leaves the schedule alone unless it becomes the newest', () => {
    const p1 = complete(chore({ nextDueDate: '2026-11-10' }), '2026-11-12');
    const p2 = complete(p1.payload, '2026-12-01');
    const older = planCompletionCorrection(p2.payload, p1.entry.id, { completedDate: '2026-11-14', today: TODAY, nowIso: NOW });
    if (!older.ok) throw new Error(older.reason);
    expect(older.payload.nextDueDate).toBe(p2.payload.nextDueDate);
    const leapfrog = planCompletionCorrection(p2.payload, p1.entry.id, { completedDate: '2026-12-04', today: TODAY, nowIso: NOW });
    if (!leapfrog.ok) throw new Error(leapfrog.reason);
    expect(leapfrog.payload.lastCompletedDate).toBe('2026-12-04');
    expect(leapfrog.payload.nextDueDate).toBe('2026-12-11');
    expect(planCompletionCorrection(p2.payload, p1.entry.id, { completedDate: '2026-12-01', today: TODAY, nowIso: NOW }))
      .toEqual({ ok: false, reason: 'duplicate_date' });
    expect(planCompletionCorrection(p2.payload, p1.entry.id, { completedDate: '2026-12-09', today: TODAY, nowIso: NOW }))
      .toEqual({ ok: false, reason: 'future_date' });
  });

  it('undoing the newest completion makes its occurrence due again; deleting older history does not', () => {
    const first = complete(chore({ nextDueDate: '2026-11-10' }), '2026-11-11');
    const second = complete(first.payload, '2026-11-20');
    const undone = planCompletionRemoval(second.payload, second.entry.id);
    if (!undone.ok) throw new Error(undone.reason);
    expect(undone.payload.nextDueDate).toBe('2026-11-18');
    expect(undone.payload.lastCompletedDate).toBe('2026-11-11');
    const pruned = planCompletionRemoval(second.payload, first.entry.id);
    if (!pruned.ok) throw new Error(pruned.reason);
    expect(pruned.payload.nextDueDate).toBe('2026-11-27');
    expect(pruned.payload.lastCompletedDate).toBe('2026-11-20');
    const all = planCompletionRemoval(first.payload, first.entry.id);
    if (!all.ok) throw new Error(all.reason);
    expect(all.payload).toMatchObject({ nextDueDate: '2026-11-10', lastCompletedDate: null, completions: [] });
  });
});

describe('Prompt 1.3A: due-date changes and rescheduling scopes', () => {
  it('moves a due date earlier or later, clears a stale snooze, and every reader agrees', () => {
    const snoozed = chore({ nextDueDate: '2026-12-08', snoozedUntil: '2026-12-10' });
    for (const target of ['2026-12-05', '2026-12-06', '2026-12-20', '2026-11-30']) {
      const r = planChoreReschedule(snoozed, { newDueDate: target, scope: 'series', nowIso: NOW, entryId: nextId() });
      if (!r.ok) throw new Error(r.reason);
      expect(r.payload.nextDueDate).toBe(target);
      expect(r.payload.snoozedUntil).toBeNull();
      expect(effectiveChoreDueDate(r.payload)).toBe(target);
      expect(computeChoreFreshnessAtDate(r.payload, TODAY).effectiveDueDate).toBe(target);
      expect(r.payload.rescheduleLog?.at(-1)).toMatchObject({ from: '2026-12-08', to: target, scope: 'series' });
    }
    expect(planChoreReschedule(snoozed, { newDueDate: '2026-13-01', scope: 'series', nowIso: NOW, entryId: 'x' })).toEqual({ ok: false, reason: 'invalid_date' });
  });

  it('moving only one occurrence of a fixed schedule keeps the regular cadence', () => {
    const fixed = chore({ choreMode: 'fixed', nextDueDate: '2026-12-08' });
    const moved = planChoreReschedule(fixed, { newDueDate: '2026-12-10', scope: 'occurrence', nowIso: NOW, entryId: 'r1' });
    if (!moved.ok) throw new Error(moved.reason);
    expect(moved.payload.rescheduledFrom).toBe('2026-12-08');
    const done = complete(moved.payload, '2026-12-10', { today: '2026-12-10' });
    expect(done.entry.scheduledDueDate).toBe('2026-12-10');
    expect(done.entry.daysDelta).toBe(0);
    expect(done.payload.nextDueDate).toBe('2026-12-15');
    expect(done.payload.rescheduledFrom).toBeNull();
  });

  it('moving this and future occurrences shifts the cadence from the new date', () => {
    const fixed = chore({ choreMode: 'fixed', nextDueDate: '2026-12-08' });
    const moved = planChoreReschedule(fixed, { newDueDate: '2026-12-10', scope: 'series', nowIso: NOW, entryId: 'r1' });
    if (!moved.ok) throw new Error(moved.reason);
    expect(complete(moved.payload, '2026-12-10', { today: '2026-12-10' }).payload.nextDueDate).toBe('2026-12-17');
  });

  it('moving an occurrence back to its regular date clears the marker', () => {
    const fixed = chore({ choreMode: 'fixed', nextDueDate: '2026-12-10', rescheduledFrom: '2026-12-08' });
    const back = planChoreReschedule(fixed, { newDueDate: '2026-12-08', scope: 'occurrence', nowIso: NOW, entryId: 'r2' });
    if (!back.ok) throw new Error(back.reason);
    expect(back.payload.rescheduledFrom).toBeNull();
  });
});

describe('Prompt 1.3A: skipping is not completing', () => {
  it('skips a fixed occurrence to the next regular date without a completion', () => {
    const fixed = chore({ choreMode: 'fixed', nextDueDate: '2026-12-01' });
    expect(previewSkipDueDate(fixed, TODAY)).toBe('2026-12-08');
    const r = planChoreSkip(fixed, { today: TODAY, nowIso: NOW, entryId: 's1' });
    if (!r.ok) throw new Error('refused');
    expect(r.payload.nextDueDate).toBe('2026-12-08');
    expect(r.payload.completions).toEqual([]);
    expect(r.payload.lastCompletedDate).toBeUndefined();
    expect(r.payload.skippedOccurrences).toEqual([{ id: 's1', skippedAt: NOW, scheduledDueDate: '2026-12-01', nextDueDate: '2026-12-08' }]);
    expect(computeChorePunctualityStats([{ id: 'c', title: 'c', payload: r.payload } as LifeRecord<ChorePayload>]).totalTracked).toBe(0);
  });

  it('restarts an overdue completion-based cycle from the day it is skipped', () => {
    expect(previewSkipDueDate(chore({ nextDueDate: '2026-11-20' }), TODAY)).toBe('2026-12-12');
    expect(previewSkipDueDate(chore({ nextDueDate: '2026-12-08' }), TODAY)).toBe('2026-12-15');
  });
});

describe('Prompt 1.3A: all seven recurrence modes', () => {
  const cases: Array<[ChorePayload['choreMode'], Partial<ChorePayload>, string, string]> = [
    ['after_completion', { intervalDays: 7 }, '2026-12-03', '2026-12-10'],
    ['fixed', { intervalDays: 7 }, '2026-12-03', '2026-12-08'],
    ['weekdays', {}, '2026-12-04', '2026-12-07'], // Friday -> Monday
    ['weekdays', {}, '2026-12-01', '2026-12-02'], // Tuesday -> Wednesday
    ['monthly_nth', {}, '2026-12-03', '2027-01-30'], // last Saturday of next month
    ['usage_counter', { intervalDays: 10, usageCount: 6, usageTarget: 5 }, '2026-12-03', '2026-12-13'],
    ['elapsed_hours', { elapsedHoursTarget: 36 }, '2026-12-03', '2026-12-05'],
    ['seasonal', { intervalDays: 7, activeSeasons: ['summer'] }, '2026-12-03', '2027-06-01'],
  ];
  for (const [mode, extra, doneOn, expected] of cases) {
    it(`${mode}: done ${doneOn} -> next ${expected}`, () => {
      const r = complete(chore({ choreMode: mode, ...extra }), doneOn);
      expect(r.payload.nextDueDate).toBe(expected);
      if (mode === 'usage_counter') expect(r.payload.usageCount).toBe(0);
    });
  }

  it('fixed: several missed occurrences catch up to the next future slot, early work moves one slot', () => {
    expect(complete(chore({ choreMode: 'fixed', nextDueDate: '2026-11-03' }), '2026-12-05').payload.nextDueDate).toBe('2026-12-08');
    expect(complete(chore({ choreMode: 'fixed', nextDueDate: '2026-12-08' }), '2026-12-05').payload.nextDueDate).toBe('2026-12-15');
  });
});

describe('Prompt 1.3A: freshness, Room Health and statistics follow real completion dates', () => {
  it('a completion recorded for three days ago does not look freshly done today', () => {
    const today = complete(chore(), TODAY).payload;
    const back = complete(chore(), '2026-12-02').payload;
    expect(computeChoreFreshnessAtDate(today, TODAY).freshnessPct).toBe(100);
    expect(computeChoreFreshnessAtDate(back, TODAY).freshnessPct).toBeLessThan(100);
    expect(computeChoreFreshnessAtDate(back, TODAY).effectiveDueDate).toBe('2026-12-09');
  });

  it('historical Room Health ignores completions made after the evaluated date', () => {
    const p = complete(chore({ nextDueDate: '2026-11-20' }), '2026-12-04').payload;
    const rec = { id: 'c1', type: 'chore', title: 'Mop', payload: p } as LifeRecord<ChorePayload>;
    expect(computeRoomHealthSummary([rec], '2026-11-25')[0]).toMatchObject({ overdueCount: 1 });
    expect(computeRoomHealthSummary([rec], '2026-12-05')[0]).toMatchObject({ overdueCount: 0 });
  });

  it('paused chores no longer inflate a room, and an all-paused room reports no active chores', () => {
    const overdue = { id: 'a', type: 'chore', title: 'A', payload: chore({ nextDueDate: '2026-11-01', room: 'Bath' }) } as LifeRecord<ChorePayload>;
    const paused = { id: 'b', type: 'chore', title: 'B', payload: chore({ paused: true, room: 'Bath' }) } as LifeRecord<ChorePayload>;
    const onlyPaused = { id: 'c', type: 'chore', title: 'C', payload: chore({ paused: true, room: 'Attic' }) } as LifeRecord<ChorePayload>;
    const rows = computeRoomHealthSummary([overdue, paused, onlyPaused], TODAY);
    expect(rows.find(r => r.room === 'Bath')).toMatchObject({ total: 1, healthPct: 0, overdueCount: 1 });
    expect(rows.find(r => r.room === 'Attic')).toMatchObject({ total: 0, healthPct: 100 });
    for (const row of rows) expect(Number.isFinite(row.healthPct)).toBe(true);
  });

  it('on-time statistics use scheduled occurrences only and count each completion once', () => {
    let p = complete(chore({ nextDueDate: '2026-11-10' }), '2026-11-09').payload; // early
    p = complete(p, '2026-11-20').payload; // due 11-16 -> late
    p = complete(p, '2026-11-01').payload; // history only
    const stats = computeChorePunctualityStats([{ id: 'c', title: 'c', payload: p } as LifeRecord<ChorePayload>]);
    expect(stats).toMatchObject({ totalTracked: 2, onTimeCount: 1, lateCount: 1, onTimePct: 50 });
    expect(p.completions).toHaveLength(3);
  });
});

describe('Prompt 1.3A: reminders follow the due date people see', () => {
  it('a snooze, a pause or a per-chore opt-out suppresses the reminder', () => {
    expect(isChoreDueForReminder(chore({ nextDueDate: '2026-12-05' }), TODAY)).toBe(true);
    expect(isChoreDueForReminder(chore({ nextDueDate: '2026-12-05', snoozedUntil: '2026-12-07' }), TODAY)).toBe(false);
    expect(isChoreDueForReminder(chore({ nextDueDate: '2026-12-01', paused: true }), TODAY)).toBe(false);
    expect(isChoreDueForReminder(chore({ nextDueDate: '2026-12-01', notifyEnabled: false }), TODAY)).toBe(false);
    expect(isChoreDueForReminder(chore({ nextDueDate: '2026-12-06' }), TODAY)).toBe(false);
  });
});

describe('Prompt 1.3A: calendar dates, time zones and boundaries', () => {
  it('rejects impossible dates and accepts leap days', () => {
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2027-02-29')).toBe(false);
    expect(isValidIsoDate('2026-12-31')).toBe(true);
  });

  it('adds days across month ends, leap years and the year boundary', () => {
    expect(addDaysIso('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDaysIso('2028-02-27', 2)).toBe('2028-02-29');
    expect(addDaysIso('2027-02-27', 2)).toBe('2027-03-01');
    expect(complete(chore({ nextDueDate: '2026-12-29' }), '2026-12-31', { today: '2026-12-31' }).payload.nextDueDate).toBe('2027-01-07');
    expect(complete(chore({ choreMode: 'monthly_nth', nextDueDate: '2028-01-29' }), '2028-01-29', { today: '2028-01-29' }).payload.nextDueDate).toBe('2028-02-26');
  });

  it('derives "today" per time zone, so a date that is still the future in Los Angeles is refused there', () => {
    const instant = Date.parse('2026-12-02T07:30:00Z');
    expect(computeLogicalDateIso(instant, 0, 'America/Los_Angeles')).toBe('2026-12-01');
    expect(computeLogicalDateIso(instant, 0, 'UTC')).toBe('2026-12-02');
    expect(computeLogicalDateIso(instant, 0, 'Asia/Kolkata')).toBe('2026-12-02');
    const la = computeLogicalDateIso(instant, 0, 'America/Los_Angeles');
    expect(planChoreCompletion(chore(), { choreId: 'c', entryId: 'x', completedDate: '2026-12-02', today: la, nowIso: NOW }))
      .toEqual({ ok: false, reason: 'future_date' });
    // Just before and after local midnight.
    expect(computeLogicalDateIso(Date.parse('2026-12-02T07:59:00Z'), 0, 'America/Los_Angeles')).toBe('2026-12-01');
    expect(computeLogicalDateIso(Date.parse('2026-12-02T08:00:00Z'), 0, 'America/Los_Angeles')).toBe('2026-12-02');
  });

  it('keeps calendar dates stable across daylight saving changes', () => {
    // US spring forward 2027-03-14 and fall back 2026-11-01 in Los Angeles.
    expect(computeLogicalDateIso(Date.parse('2027-03-14T09:59:00Z'), 0, 'America/Los_Angeles')).toBe('2027-03-14');
    expect(computeLogicalDateIso(Date.parse('2026-11-01T08:30:00Z'), 0, 'America/Los_Angeles')).toBe('2026-11-01');
    expect(complete(chore({ nextDueDate: '2027-03-10' }), '2027-03-13', { today: '2027-03-14' }).payload.nextDueDate).toBe('2027-03-20');
    expect(complete(chore({ nextDueDate: '2026-10-28' }), '2026-10-31', { today: '2026-11-01' }).payload.nextDueDate).toBe('2026-11-07');
  });

  it('finds the newest completion by actual date and time, not by entry order', () => {
    let p = complete(chore(), '2026-12-03', { completedTime: '09:00' }).payload;
    p = complete(p, '2026-12-01').payload;
    expect(latestCompletion(p.completions)?.completedDate).toBe('2026-12-03');
  });
});
