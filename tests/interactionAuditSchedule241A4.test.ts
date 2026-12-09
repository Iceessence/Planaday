// Prompt 2.4.1A4 (D-A4-001, owner authorization of December 9, 2026): the interaction audit's sample data is placed
// relative to the audit clock, so no sample reminder, digest, alarm, medication or timer comes due while the audit runs,
// whatever the time of day, time zone or daylight-saving day.
//
// The records here are the ones the fixture generator writes: the application's built-in sample data, the fixture's
// alarms and the same deterministic copies (scripts/interaction-audit-fixture.ts), made in an in-memory database in the
// time zone of each case (process.env.TZ, which Node applies at once).
import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { createRecord } from '../src/core/repository';
import { seedSampleData } from '../src/data/sampleData';
import { densify, fixtureAlarms } from '../scripts/interaction-audit-fixture';
import {
  QUIET_AFTER_MS, QUIET_BEFORE_MS, fixtureNotificationsBetween, quietFixture, type ScheduleRecord, type ScheduleSettings,
} from '../scripts/lib/auditSchedule';
import {
  ALARM_RING_CONFIGS, AUDIT_TEST_TIME, DEFAULT_CONFIGS, NOTIFICATION_CONFIGS, checkFixtureClock, clockInstant, parseConfig, shardConfigs,
// @ts-expect-error JavaScript module without type declarations.
} from '../scripts/interaction-audit.mjs';

const ORIGINAL_TZ = process.env.TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const localTime = (ms: number) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** The fixture as the generator makes it for a run starting at `instant`, before placement. */
async function sampleFixture(timeZone: string, instant: string) {
  process.env.TZ = timeZone;
  const startMs = Date.parse(instant);
  const today = localDay(startMs);
  await db.records.clear();
  await db.settings.clear();
  await seedSampleData(today);
  for (const [title, payload] of fixtureAlarms(startMs, today)) await createRecord('alarm', title, payload);
  const records = densify((await db.records.toArray()) as unknown as Parameters<typeof densify>[0], today, 12) as unknown as ScheduleRecord[];
  const settings = (await db.settings.get('app-settings')) as unknown as ScheduleSettings;
  return { startMs, today, records, settings };
}

const eventDays = (records: ScheduleRecord[]) =>
  new Map(records.filter(record => record.type === 'event').map(record => [record.id, record.payload?.startDate]));

describe('D-A4-001: the sample data the audit runs on', () => {
  it('reproduces the defect: placed at fixed times, its reminders fall at the times the audit failed in CI', async () => {
    const { records, settings } = await sampleFixture('UTC', '2026-12-09T08:14:40Z');
    const due = fixtureNotificationsBetween(records, settings, Date.parse('2026-12-09T08:00:00Z'), Date.parse('2026-12-09T12:30:00Z'));
    const reminders = new Set(due.filter(item => item.source === 'event-reminder').map(item => item.at.slice(11)));
    for (const time of ['08:15', '09:00', '09:45', '10:30', '11:15', '12:00']) expect(reminders).toContain(time);
    expect(due.some(item => item.source === 'chore-digest' && item.at.endsWith('09:00'))).toBe(true);
    // The old audit ran from the real time, so a run starting at 08:14:40 met the 08:15 reminders within seconds.
    expect(due.filter(item => item.atMs <= Date.parse('2026-12-09T08:15:00Z')).length).toBeGreaterThan(0);
  }, 30_000);

  const CASES: Array<[zone: string, instant: string, what: string]> = [
    ['UTC', '2026-12-09T08:14:40Z', 'just before the 08:15 reminders'],
    ['UTC', '2026-12-09T08:15:00Z', 'at the 08:15 reminders'],
    ['UTC', '2026-12-09T08:15:20Z', 'just after the 08:15 reminders'],
    ['UTC', '2026-12-09T09:00:00Z', 'at the chore digest and the 09:00 reminders'],
    ['UTC', '2026-12-09T09:44:40Z', 'before the 09:45 reminders'],
    ['UTC', '2026-12-09T10:29:40Z', 'before the 10:30 reminders'],
    ['UTC', '2026-12-09T11:14:50Z', 'before the 11:15 reminders'],
    ['UTC', '2026-12-09T11:15:10Z', 'after the 11:15 reminders'],
    ['UTC', '2026-12-09T11:59:40Z', 'before the 12:00 reminders (the failing CI run)'],
    ['UTC', '2026-12-09T06:59:30Z', 'the 07:00 boundary'],
    ['UTC', '2026-12-09T23:59:00Z', 'a minute before midnight'],
    ['UTC', '2026-12-10T00:00:30Z', 'just after midnight'],
    ['America/Los_Angeles', '2026-12-09T16:14:40Z', '08:14:40 Pacific'],
    ['America/Los_Angeles', '2027-03-14T09:59:30Z', 'just before the spring-forward gap in Los Angeles'],
    ['America/Los_Angeles', '2026-11-01T08:30:00Z', 'the repeated hour when Los Angeles falls back'],
    ['Europe/Berlin', '2027-03-28T00:59:30Z', 'just before the spring-forward gap in Berlin'],
    ['Europe/Berlin', '2027-03-28T07:14:40Z', '09:14:40 on the Berlin spring-forward day'],
    ['Europe/Berlin', '2026-10-25T00:30:00Z', 'the repeated hour when Berlin falls back'],
  ];

  it.each(CASES)('in %s at %s (%s), nothing comes due during the run, and nothing else changes', async (zone, instant) => {
    const { startMs, records, settings } = await sampleFixture(zone, instant);
    const quiet = quietFixture(records, settings, startMs);
    expect(quiet.window.fromMs).toBe(startMs - QUIET_BEFORE_MS);
    expect(quiet.window.untilMs).toBe(startMs + QUIET_AFTER_MS);
    expect(fixtureNotificationsBetween(quiet.records, quiet.settings, quiet.window.fromMs, quiet.window.untilMs)).toEqual([]);
    // Every record stays, with its identity and type; events stay on their day; only times move.
    expect(quiet.records.map(record => [record.id, record.type, record.title])).toEqual(records.map(record => [record.id, record.type, record.title]));
    expect(eventDays(quiet.records)).toEqual(eventDays(records));
    // The sample data still produces its notifications, outside the run.
    expect(quiet.lastBefore ?? quiet.firstAfter).not.toBeNull();
    // The audit accepts the fixture for this run, and refuses it for a run outside its window.
    const clock = { quietFromMs: quiet.window.fromMs, quietUntilMs: quiet.window.untilMs, quietFrom: quiet.window.from, quietUntil: quiet.window.until };
    expect(checkFixtureClock({ clock }, startMs)).toBe(clock);
    expect(() => checkFixtureClock({ clock }, startMs + QUIET_AFTER_MS)).toThrow(/Generate it for this clock/);
  }, 30_000);

  it('moves nothing at the default test time', async () => {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Europe/Berlin']) {
      process.env.TZ = zone;
      const day = '2026-12-09';
      const startMs = clockInstant(`${day}T${AUDIT_TEST_TIME}`, zone) as number;
      expect(localTime(startMs)).toBe('14:00');
      const { records, settings } = await sampleFixture(zone, new Date(startMs).toISOString());
      const quiet = quietFixture(records, settings, startMs);
      expect(quiet.moves).toEqual([]);
      expect(quiet.records).toEqual(records);
    }
  }, 60_000);

  it('refuses to generate sample data with a notification it cannot move out of the run', async () => {
    const { startMs, records, settings } = await sampleFixture('UTC', '2026-12-09T14:00:00Z');
    const soon = localTime(startMs + 30 * 60_000);
    const medication = { id: 'medication_audit', type: 'medication', title: 'Audit medication', status: 'active', payload: { timeOfDay: soon } };
    expect(() => quietFixture([...records, medication], settings, startMs)).toThrow(/medication-reminder "Medication Reminder: Audit medication" at 2026-12-09 14:30.*scripts\/lib\/auditSchedule\.ts/);
    const timer = { id: 'timer_audit', type: 'timer', title: 'Audit timer', status: 'active', payload: { kind: 'countdown', targetEndMs: startMs + 10 * 60_000 } };
    expect(() => quietFixture([...records, timer], settings, startMs)).toThrow(/timer "Timer Finished: Audit timer"/);
    const automation = { id: 'automation_audit', type: 'automation', title: 'Audit automation', status: 'active', payload: {} };
    expect(() => quietFixture([...records, automation], settings, startMs)).toThrow(/automation "Audit automation"/);
    // Switched off, they produce nothing, and the fixture is accepted.
    expect(() => quietFixture([...records, { ...medication, payload: { ...medication.payload, reminderEnabled: false } }], settings, startMs)).not.toThrow();
  }, 30_000);

  it('refuses a fixture without a quiet window (one written before 5.1.12)', () => {
    expect(() => checkFixtureClock({}, Date.now())).toThrow(/no quiet window/);
    expect(() => checkFixtureClock({ clock: { timeZone: 'UTC' } }, Date.now())).toThrow(/no quiet window/);
  });
});

describe('the notification stage runs where it is needed', () => {
  it('covers every presentation at phone, tablet and desktop widths, Advanced 1024×768 included, in the default run', () => {
    const configs = (NOTIFICATION_CONFIGS as string[]).map(label => ({ label, ...parseConfig(label) }));
    expect(new Set(configs.map(config => config.mode))).toEqual(new Set(['phone', 'simple', 'advanced', 'game_menu', 'computer']));
    expect(NOTIFICATION_CONFIGS).toContain('advanced@1024x768:topbar');
    expect(configs.some(config => config.width < 600)).toBe(true);
    expect(configs.some(config => config.width >= 600 && config.width < 1024)).toBe(true);
    expect(configs.some(config => config.width >= 1024)).toBe(true);
    for (const label of NOTIFICATION_CONFIGS as string[]) expect(DEFAULT_CONFIGS).toContain(label);
    // Every CI shard together runs each of them exactly once.
    const shards = [1, 2, 3].flatMap(k => shardConfigs(DEFAULT_CONFIGS, k, 3) as string[]);
    for (const label of NOTIFICATION_CONFIGS as string[]) expect(shards.filter(item => item === label)).toHaveLength(1);
    // The alarm ringing stage keeps its own configurations.
    for (const label of ALARM_RING_CONFIGS as string[]) expect(DEFAULT_CONFIGS).toContain(label);
  });

  it('starts the pages at 14:00 on the run day unless a clock is given', () => {
    expect(AUDIT_TEST_TIME).toBe('14:00:00');
    expect(new Date(clockInstant(`2026-12-09T${AUDIT_TEST_TIME}`, 'UTC')).toISOString()).toBe('2026-12-09T14:00:00.000Z');
    expect(new Date(clockInstant(`2026-12-09T${AUDIT_TEST_TIME}`, 'America/Los_Angeles')).toISOString()).toBe('2026-12-09T22:00:00.000Z');
  });
});
