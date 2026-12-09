// Prompt 2.4.1A2 (interaction audit reliability supplement): deterministic time tests. Every check gives the schedule an
// explicit instant and an explicit time zone, so the result never depends on when or where the suite runs. They cover
// the 07:00 boundary that broke the interaction audit, midnight, time zone changes, daylight-saving transitions,
// timer expiry and recurring dates. The ringing alarm's protected dialog is tested by
// tests/phoneModeBack21.test.tsx and, in the built application, by the interaction audit's ringing stage.
//
// Vitest runs each test file in its own process (the default "forks" pool), so changing process.env.TZ here cannot
// affect another file; every test restores it.
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeMonotonicCountdownRemainingMs, computeNextAlarmTrigger, computeUpcomingAlarmOccurrences, doesAlarmMatchMoment,
  localAlarmTimeOn, nextAutoRepeatEndMs,
} from '../src/core/alarmSchedule';
import { addCalendarIntervalIso, expandRecurrenceDates } from '../src/core/recurrence';

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const zone = (name: string) => { process.env.TZ = name; };
const daily = (time: string, extra: Record<string, unknown> = {}) => ({ time, enabled: true, scheduleType: 'recurring', repeatDays: [], ...extra });
const local = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

describe('the 07:00 boundary (the alarm editor default) [contract:alarms.schedule.nextRing]', () => {
  it('rings today one second before 07:00 and tomorrow from 07:00 on', () => {
    zone('America/Los_Angeles');
    const before = computeNextAlarmTrigger(daily('07:00'), new Date(2026, 11, 8, 6, 59, 59));
    expect(before && local(before.nextFireMs)).toBe('2026-12-08 07:00');
    expect(before?.countdownText).toBeTruthy();
    const at = computeNextAlarmTrigger(daily('07:00'), new Date(2026, 11, 8, 7, 0, 0));
    expect(at && local(at.nextFireMs)).toBe('2026-12-09 07:00');
    expect(doesAlarmMatchMoment(daily('07:00'), '2026-12-08', 2, '07:00')).toBe(true);
    expect(doesAlarmMatchMoment(daily('07:00'), '2026-12-08', 2, '06:59')).toBe(false);
  });

  it('is the same wall-clock time in every zone, so a run in UTC and one in Los Angeles cross it at different instants', () => {
    const instant = new Date(Date.UTC(2026, 11, 8, 14, 0, 0));
    zone('UTC');
    const utc = computeNextAlarmTrigger(daily('07:00'), instant)!;
    zone('America/Los_Angeles');
    const la = computeNextAlarmTrigger(daily('07:00'), instant)!;
    expect(new Date(utc.nextFireMs).toISOString()).toBe('2026-12-09T07:00:00.000Z');
    expect(new Date(la.nextFireMs).toISOString()).toBe('2026-12-08T15:00:00.000Z');
  });
});

describe('midnight [contract:alarms.schedule.nextRing]', () => {
  it('moves to the next date at midnight and skips to the next allowed weekday', () => {
    zone('Europe/Berlin');
    const midnight = computeNextAlarmTrigger(daily('00:00'), new Date(2026, 11, 8, 23, 59, 30))!;
    expect(local(midnight.nextFireMs)).toBe('2026-12-09 00:00');
    expect(midnight.dateIso).toBe('2026-12-09');
    // Friday 11 December 2026, 23:59:30: a weekday alarm next rings on Monday.
    const weekday = computeNextAlarmTrigger(daily('06:30', { repeatDays: [1, 2, 3, 4, 5] }), new Date(2026, 11, 11, 23, 59, 30))!;
    expect(local(weekday.nextFireMs)).toBe('2026-12-14 06:30');
    // A one-time alarm for a date that has passed never rings again.
    expect(computeNextAlarmTrigger({ time: '23:00', enabled: true, scheduleType: 'once', scheduleDate: '2026-12-08' }, new Date(2026, 11, 9, 0, 0, 1))).toBeNull();
  });
});

describe('time zone changes [contract:alarms.schedule.nextRing]', () => {
  it('keeps the alarm on the wall clock of the current zone and reports the wall-clock form for Android', () => {
    const instant = new Date(Date.UTC(2026, 11, 8, 14, 0, 0));
    zone('America/Los_Angeles');
    const la = computeUpcomingAlarmOccurrences(daily('07:00'), instant, 2);
    zone('Europe/Berlin');
    const berlin = computeUpcomingAlarmOccurrences(daily('07:00'), instant, 2);
    expect(la.map(o => o.local)).toEqual(['2026-12-08T07:00', '2026-12-09T07:00']);
    expect(berlin.map(o => o.local)).toEqual(['2026-12-09T07:00', '2026-12-10T07:00']);
    expect(new Date(la[0].atMs).toISOString()).toBe('2026-12-08T15:00:00.000Z');
    expect(new Date(berlin[0].atMs).toISOString()).toBe('2026-12-09T06:00:00.000Z');
  });
});

describe('daylight-saving transitions [contract:alarms.dst.skippedHour]', () => {
  it('spring forward: an alarm in the skipped hour is planned and rings at the time the clock shows (D-2.4.1A2-DST-01)', () => {
    zone('America/Los_Angeles');
    // Sunday 14 March 2027: 02:00 PST becomes 03:00 PDT, so 02:30 does not exist.
    const next = computeNextAlarmTrigger(daily('02:30'), new Date(2027, 2, 14, 1, 0))!;
    expect(new Date(next.nextFireMs).toISOString()).toBe('2027-03-14T10:30:00.000Z');
    expect(local(next.nextFireMs)).toBe('2027-03-14 03:30');
    expect(localAlarmTimeOn('2027-03-14', '02:30')).toBe('03:30');
    // The in-app tick compares the clock's HH:MM. Before the fix it waited for "02:30", which that day never shows.
    expect(doesAlarmMatchMoment(daily('02:30'), '2027-03-14', 0, '03:30')).toBe(true);
    expect(doesAlarmMatchMoment(daily('02:30'), '2027-03-14', 0, '02:30')).toBe(true);
    // Only on the transition day, and only for a time inside the gap.
    expect(localAlarmTimeOn('2027-03-15', '02:30')).toBe('02:30');
    expect(doesAlarmMatchMoment(daily('02:30'), '2027-03-15', 1, '03:30')).toBe(false);
    expect(doesAlarmMatchMoment(daily('03:30'), '2027-03-14', 0, '03:30')).toBe(true);
    expect(localAlarmTimeOn('2027-03-14', '01:59')).toBe('01:59');
    // A skipped occurrence stays skipped under its own time.
    const skipped = daily('02:30', { skippedOccurrences: [{ key: '2027-03-14T02:30', skippedAtMs: Date.UTC(2027, 2, 13, 12), reason: 'user' }] });
    expect(doesAlarmMatchMoment(skipped, '2027-03-15', 1, '02:30')).toBe(true);
    expect(doesAlarmMatchMoment(skipped, '2027-03-14', 0, '03:30')).toBe(false);
  });

  it('spring forward in Europe: the same rule on 28 March 2027', () => {
    zone('Europe/Berlin');
    expect(localAlarmTimeOn('2027-03-28', '02:15')).toBe('03:15');
    const next = computeNextAlarmTrigger(daily('02:15'), new Date(2027, 2, 28, 0, 0))!;
    expect(local(next.nextFireMs)).toBe('2027-03-28 03:15');
    expect(doesAlarmMatchMoment(daily('02:15'), '2027-03-28', 0, '03:15')).toBe(true);
  });

  it('fall back: an alarm in the repeated hour is planned once per date', () => {
    zone('America/Los_Angeles');
    // Sunday 1 November 2026: 02:00 PDT becomes 01:00 PST, so 01:30 occurs twice.
    const occurrences = computeUpcomingAlarmOccurrences(daily('01:30'), new Date(2026, 10, 1, 0, 0), 3);
    expect(occurrences.map(o => o.local)).toEqual(['2026-11-01T01:30', '2026-11-02T01:30', '2026-11-03T01:30']);
    expect(new Date(occurrences[0].atMs).toISOString()).toBe('2026-11-01T08:30:00.000Z');
    expect(localAlarmTimeOn('2026-11-01', '01:30')).toBe('01:30');
  });
});

describe('timer expiry [contract:time.timers.countdown]', () => {
  it('counts down on the monotonic clock, so a wall-clock jump neither ends nor extends a timer', () => {
    // 25 minutes at the anchor; 24 minutes of monotonic time later, 1 minute is left whatever the wall clock did.
    expect(computeMonotonicCountdownRemainingMs(25 * 60_000, 1_000, 1_000 + 24 * 60_000)).toBe(60_000);
    expect(computeMonotonicCountdownRemainingMs(25 * 60_000, 1_000, 1_000 + 26 * 60_000)).toBe(0);
    // A monotonic reading before the anchor (a restored anchor) never adds time.
    expect(computeMonotonicCountdownRemainingMs(60_000, 5_000, 1_000)).toBe(60_000);
  });

  it('starts the next auto-repeat round from the previous deadline, or afresh when the app noticed too late', () => {
    expect(nextAutoRepeatEndMs(100_000, 60_000, 102_500)).toBe(160_000);
    expect(nextAutoRepeatEndMs(100_000, 60_000, 159_500)).toBe(219_500);
  });
});

describe('recurring dates [contract:chores.recurrence.calendarArithmetic]', () => {
  it('advances by calendar days across both daylight-saving transitions', () => {
    zone('America/Los_Angeles');
    expect(addCalendarIntervalIso('2027-03-13', 1, 'days')).toBe('2027-03-14');
    expect(addCalendarIntervalIso('2027-03-14', 1, 'days')).toBe('2027-03-15');
    expect(addCalendarIntervalIso('2026-10-31', 1, 'days')).toBe('2026-11-01');
    expect(addCalendarIntervalIso('2026-11-01', 1, 'days')).toBe('2026-11-02');
    expect(expandRecurrenceDates('2027-03-12', { freq: 'daily', interval: 1 }, { rangeEnd: '2027-03-16' }))
      .toEqual(['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16']);
    expect(expandRecurrenceDates('2026-10-30', { freq: 'daily', interval: 1 }, { rangeEnd: '2026-11-03' }))
      .toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03']);
  });

  it('gives the same dates in every time zone, across midnight and the year end', () => {
    const rule = { freq: 'weekly' as const, interval: 1, byWeekday: [1, 4] };
    const dates = (name: string) => { zone(name); return expandRecurrenceDates('2026-12-28', rule, { rangeEnd: '2027-01-11' }); };
    const expected = ['2026-12-28', '2026-12-31', '2027-01-04', '2027-01-07', '2027-01-11'];
    for (const name of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) expect(dates(name)).toEqual(expected);
  });
});
