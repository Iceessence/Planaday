import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { dueEventReminders } from '../src/core/eventReminders';
import type { RecurrenceRule } from '../src/core/types';

// Prompt 2.4.1A4 (D-A4-006). The interaction audit's notification stage, run with its clock at 23:59 UTC, found that
// event and chore reminders due at 00:00 never came: the per-minute check read the planner's day from state that follows
// the clock only every 15 seconds, and its minute gate then closed 00:00. The check also compared minutes of the day, so
// a reminder reaching back past midnight, a reminder in an hour the clocks skip, and events after midnight with a later
// day start were missed (and the previous day's early events reminded again). Reminders are now found by instant.

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

/** A local wall-clock instant in a zone (Node applies a TZ change at once). */
function local(zone: string, date: string, time: string): number {
  process.env.TZ = zone;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm, ss = 0] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, ss, 0).getTime();
}

const event = (startDate: string, startTime: string, recurrence: RecurrenceRule | null = null) => ({ startDate, startTime, recurrence });

describe('dueEventReminders (D-A4-006)', () => {
  it('reminds in the minute the lead names, and only then', () => {
    const e = event('2026-12-09', '14:15');
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-09', '14:00:05'))).toEqual([{ lead: 15, occurrenceDate: '2026-12-09' }]);
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-09', '14:00:59'))).toHaveLength(1);
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-09', '13:59:59'))).toEqual([]);
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-09', '14:01:00'))).toEqual([]);
  });

  it('reminds at the first minute of a day (the audit\'s midnight case)', () => {
    expect(dueEventReminders(event('2026-12-10', '00:15'), [15], local('UTC', '2026-12-10', '00:00:03')))
      .toEqual([{ lead: 15, occurrenceDate: '2026-12-10' }]);
    expect(dueEventReminders(event('2026-12-10', '00:00'), [0], local('UTC', '2026-12-10', '00:00:00')))
      .toEqual([{ lead: 0, occurrenceDate: '2026-12-10' }]);
  });

  it('reminds of an event after midnight on the evening before, when the lead reaches back', () => {
    const e = event('2026-12-10', '00:05');
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-09', '23:50:30'))).toEqual([{ lead: 15, occurrenceDate: '2026-12-10' }]);
    expect(dueEventReminders(e, [15], local('UTC', '2026-12-10', '00:05:00'))).toEqual([]);
    const daily = event('2026-12-01', '00:05', { freq: 'daily', interval: 1 });
    expect(dueEventReminders(daily, [15], local('UTC', '2026-12-09', '23:50:00'))).toEqual([{ lead: 15, occurrenceDate: '2026-12-10' }]);
  });

  it('reminds of events after midnight and never again of the previous day\'s, whatever time the planner\'s day starts', () => {
    expect(dueEventReminders(event('2026-12-10', '01:00'), [30], local('UTC', '2026-12-10', '00:30:00')))
      .toEqual([{ lead: 30, occurrenceDate: '2026-12-10' }]);
    expect(dueEventReminders(event('2026-12-09', '00:30'), [15], local('UTC', '2026-12-10', '00:15:00'))).toEqual([]);
  });

  it('reminds once in the hour the clocks repeat (America/Los_Angeles, November 1, 2026)', () => {
    process.env.TZ = 'America/Los_Angeles';
    const e = event('2026-11-01', '01:30');
    expect(dueEventReminders(e, [0], Date.UTC(2026, 10, 1, 8, 30, 20))).toEqual([{ lead: 0, occurrenceDate: '2026-11-01' }]);
    expect(dueEventReminders(e, [0], Date.UTC(2026, 10, 1, 9, 30, 20))).toEqual([]);
  });

  it('reminds on the day the clocks skip an hour (Europe/Berlin, March 28, 2027)', () => {
    process.env.TZ = 'Europe/Berlin';
    // 03:15 CEST less 30 minutes is 01:45 CET: 02:45 does not exist that night.
    expect(dueEventReminders(event('2027-03-28', '03:15'), [30], Date.UTC(2027, 2, 28, 0, 45, 10)))
      .toEqual([{ lead: 30, occurrenceDate: '2027-03-28' }]);
    // A start the clocks skip moves forward with them (02:30 becomes 03:30 CEST).
    expect(dueEventReminders(event('2027-03-28', '02:30'), [0], Date.UTC(2027, 2, 28, 1, 30, 0)))
      .toEqual([{ lead: 0, occurrenceDate: '2027-03-28' }]);
  });

  it('handles several leads, leads longer than a day, and ignores unusable ones', () => {
    const e = event('2026-12-11', '09:00');
    expect(dueEventReminders(e, [2 * 1440], local('UTC', '2026-12-09', '09:00:00'))).toEqual([{ lead: 2880, occurrenceDate: '2026-12-11' }]);
    const leads = [60, 15, 15, 0, -5, Number.NaN];
    expect(dueEventReminders(e, leads, local('UTC', '2026-12-11', '08:00:00'))).toEqual([{ lead: 60, occurrenceDate: '2026-12-11' }]);
    expect(dueEventReminders(e, leads, local('UTC', '2026-12-11', '08:45:00'))).toEqual([{ lead: 15, occurrenceDate: '2026-12-11' }]);
    expect(dueEventReminders(e, leads, local('UTC', '2026-12-11', '09:00:00'))).toEqual([{ lead: 0, occurrenceDate: '2026-12-11' }]);
    expect(dueEventReminders(event('2026-12-11', 'later'), [0], local('UTC', '2026-12-11', '09:00:00'))).toEqual([]);
  });

  it('respects recurrence exceptions and ends', () => {
    const rule: RecurrenceRule = { freq: 'daily', interval: 1, exceptions: ['2026-12-10'], until: '2026-12-11' };
    const e = event('2026-12-01', '08:00', rule);
    expect(dueEventReminders(e, [0], local('UTC', '2026-12-10', '08:00:00'))).toEqual([]);
    expect(dueEventReminders(e, [0], local('UTC', '2026-12-11', '08:00:00'))).toEqual([{ lead: 0, occurrenceDate: '2026-12-11' }]);
    expect(dueEventReminders(e, [0], local('UTC', '2026-12-12', '08:00:00'))).toEqual([]);
  });
});

describe('the per-minute check (D-A4-006)', () => {
  const source = readFileSync('src/core/AppContext.tsx', 'utf8');
  const gate = source.indexOf('lastMinuteCheckedRef.current = minuteKey;');
  // The code of the checks after the minute gate, without its comments (which name the old state).
  const checks = source.slice(gate, source.indexOf('tick();', gate)).replace(/\/\/[^\n]*/g, '');

  it('finds event reminders by instant and uses the planner\'s day as of the check, not the lagging state', () => {
    expect(gate).toBeGreaterThan(0);
    expect(checks).toContain('dueEventReminders(');
    expect(checks).toContain('computeLogicalDateIso(nowMs, settings.dayBoundaryHour, settings.defaultTimeZone)');
    expect(checks).not.toMatch(/\blogicalToday\b/);
    expect(checks).not.toMatch(/startMin - lead === nowMin/);
  });
});
