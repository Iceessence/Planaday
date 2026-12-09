// Prompt 2.4.1A3 (Checkpoint K, expanded safeguards): seeded property and boundary tests with independent oracles.
//
// Every expected value here is computed by code written for the test from the requirement, never by the implementation
// under test: calendar dates by walking a month-length table and the Gregorian leap-year rule, weekdays by counting days
// from Thursday 1 January 1970, and alarm instants by plain UTC arithmetic. The inputs come from a fixed-seed generator,
// so a failure reproduces exactly; the seed and the case are in the failure message.
//
// The controlled mutants of the contracts these tests carry (src/core/registry/behaviorContracts.ts) must make them
// fail: `npm run features -- mutate`.
import { afterEach, describe, expect, it } from 'vitest';
import { addCalendarIntervalIso, resolveGlobalChoreSnooze } from '../src/core/recurrence';
import { planChoreSnooze } from '../src/core/choreEngine';
import {
  alarmOccurrenceKey, alarmScheduleRevision, computeMonotonicCountdownRemainingMs, computeNextAlarmTrigger,
  computeUpcomingAlarmOccurrences, mergeAlarmSkipState, nextAutoRepeatEndMs, skipAlarmOccurrencePayload,
} from '../src/core/alarmSchedule';
import { planSettingWrite, settingDefinition } from '../src/core/registry/settingsRegistry';
import { createDefaultSettings, type DeviceLocalPrefs } from '../src/core/db';
import type { ChorePayload, ChoreIntervalUnit } from '../src/core/types';

// ── independent oracles ──────────────────────────────────────────────────────────────────────────────────────────────

/** mulberry32: a small, well-known seeded generator. */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] };
}

const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthLength = (y: number, m: number) => (m === 2 && leap(y) ? 29 : LENGTHS[m - 1]);
type Ymd = { y: number; m: number; d: number };
const iso = ({ y, m, d }: Ymd) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const parse = (s: string): Ymd => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };

/** Adds calendar days by walking the month table one day at a time. */
function oracleAddDays(date: Ymd, n: number): Ymd {
  let { y, m, d } = date;
  for (let i = 0; i < n; i += 1) {
    d += 1;
    if (d > monthLength(y, m)) { d = 1; m += 1; if (m > 12) { m = 1; y += 1; } }
  }
  for (let i = 0; i > n; i -= 1) {
    d -= 1;
    if (d < 1) { m -= 1; if (m < 1) { m = 12; y -= 1; } d = monthLength(y, m); }
  }
  return { y, m, d };
}

/** The requirement: months keep the day of the month (or the anchor day), clamped to the month's length; years keep the date. */
function oracleAdd(dateIso: string, n: number, unit: ChoreIntervalUnit, anchorDay?: number): string {
  const date = parse(dateIso);
  if (unit === 'days') return iso(oracleAddDays(date, n));
  if (unit === 'weeks') return iso(oracleAddDays(date, 7 * n));
  const day = anchorDay ?? date.d;
  if (unit === 'months') {
    let { y, m } = date;
    for (let i = 0; i < n; i += 1) { m += 1; if (m > 12) { m = 1; y += 1; } }
    return iso({ y, m, d: Math.min(day, monthLength(y, m)) });
  }
  const y = date.y + n;
  return iso({ y, m: date.m, d: Math.min(day, monthLength(y, date.m)) });
}

function randomDate(r: ReturnType<typeof random>, from = 1901, to = 2399): string {
  const y = r.int(from, to);
  const m = r.int(1, 12);
  return iso({ y, m, d: r.int(1, monthLength(y, m)) });
}

const DAY = 86_400_000;
/** Weekday (0 = Sunday) of a UTC instant, counted from Thursday 1 January 1970. */
const weekdayOf = (ms: number) => (((Math.floor(ms / DAY) + 4) % 7) + 7) % 7;

/** Every ring of a recurring alarm in a zone with a fixed UTC offset, strictly after `now`, by plain arithmetic. */
function oracleRings(now: number, hh: number, mm: number, days: readonly number[], offsetMs: number, count: number): number[] {
  const out: number[] = [];
  const localNow = now + offsetMs;
  const startDay = Math.floor(localNow / DAY) * DAY;
  for (let k = 0; out.length < count && k < 400; k += 1) {
    const localRing = startDay + k * DAY + hh * 3_600_000 + mm * 60_000;
    if (localRing <= localNow) continue;
    if (!days.includes(weekdayOf(startDay + k * DAY))) continue;
    out.push(localRing - offsetMs);
  }
  return out;
}

const originalZone = process.env.TZ;
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const UNITS: readonly ChoreIntervalUnit[] = ['days', 'weeks', 'months', 'years'];
const chore = (over: Partial<ChorePayload>): ChorePayload => ({
  title: 'Water the plants', area: 'home', choreMode: 'after_completion', intervalDays: 7, nextDueDate: '2027-03-10',
  ...over,
} as ChorePayload);

// ── chores ───────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('calendar arithmetic against an independent calendar [contract:chores.recurrence.calendarArithmetic]', () => {
  it('agrees with a day-by-day calendar walk for 4,000 seeded dates, amounts and units, including month ends and 29 February', () => {
    const seed = 0x2411a3;
    const r = random(seed);
    for (let i = 0; i < 4000; i += 1) {
      const unit = UNITS[i % 4];
      const date = i % 10 === 0 ? `${r.pick(['2024', '2100', '2000', '2023'])}-${r.pick(['01-31', '02-29', '03-31', '08-31', '12-31'])}` : randomDate(r);
      if (date.endsWith('02-29') && !leap(Number(date.slice(0, 4)))) continue;
      const n = unit === 'days' ? r.int(1, 800) : unit === 'weeks' ? r.int(1, 120) : unit === 'months' ? r.int(1, 40) : r.int(1, 12);
      const got = addCalendarIntervalIso(date, n, unit);
      const want = oracleAdd(date, n, unit);
      if (got !== want) expect.fail(`seed ${seed} case ${i}: ${date} + ${n} ${unit} gave ${got}, the calendar says ${want}`);
    }
    expect(addCalendarIntervalIso('2027-01-31', 1, 'months')).toBe('2027-02-28');
  });

  it('keeps a fixed anchor day across short months (31 January → 28 February → 31 March), for seeded anchors', () => {
    const r = random(31);
    for (let i = 0; i < 500; i += 1) {
      const anchor = r.int(28, 31);
      const y = r.int(1950, 2350);
      const start = iso({ y, m: 1, d: Math.min(anchor, 31) });
      let date = start;
      for (let step = 1; step <= 14; step += 1) {
        date = addCalendarIntervalIso(date, 1, 'months', anchor);
        const want = oracleAdd(start, step, 'months', anchor);
        if (date !== want) expect.fail(`anchor ${anchor} from ${start}, step ${step}: ${date}, the calendar says ${want}`);
      }
    }
    expect(addCalendarIntervalIso('2027-02-28', 1, 'months', 31)).toBe('2027-03-31');
  });
});

describe('snoozing a chore moves the right date by the right amount, once [contract:chores.snooze.dueDate]', () => {
  it('counts a quick snooze from the later of the effective due date and today, and changes nothing else (seeded)', () => {
    const seed = 7;
    const r = random(seed);
    for (let i = 0; i < 1500; i += 1) {
      const today = randomDate(r, 2026, 2030);
      const nextDueDate = oracleAdd(today, r.int(0, 40), 'days');
      const due = r.next() < 0.5 ? oracleAddDays(parse(today), -r.int(0, 30)) : parse(nextDueDate);
      const snoozedUntil = r.next() < 0.4 ? oracleAdd(iso(due), r.int(1, 20), 'days') : undefined;
      // Within every unit's documented limit (at most 10 years; the setting refuses more).
      const value = r.int(1, 10);
      const unit = r.pick(UNITS);
      const item = chore({ nextDueDate: iso(due), snoozedUntil, intervalValue: 3, intervalUnit: 'weeks' });
      const result = planChoreSnooze(item, { mode: 'default', today, globalPrefs: { defaultChoreSnoozeValue: value, defaultChoreSnoozeUnit: unit } });
      const effective = snoozedUntil && snoozedUntil > iso(due) ? snoozedUntil : iso(due);
      const want = oracleAdd(effective > today ? effective : today, value, unit);
      if (!result.ok || result.snoozedUntil !== want || result.payload.snoozedUntil !== want) {
        expect.fail(`seed ${seed} case ${i}: due ${iso(due)}, snoozed ${snoozedUntil ?? '—'}, today ${today}, ${value} ${unit}: got ${result.ok ? result.payload.snoozedUntil : 'refused'}, want ${want}`);
      }
      // The repeat interval and the due date stay as they were.
      expect(result.payload.nextDueDate).toBe(iso(due));
      expect(result.payload.intervalUnit).toBe('weeks');
      expect(result.payload.intervalValue).toBe(3);
    }
  });

  it('applies a repeated request once, and a new request from the active snooze', () => {
    const item = chore({ nextDueDate: '2027-03-10' });
    const prefs = { defaultChoreSnoozeValue: 2, defaultChoreSnoozeUnit: 'days' as const };
    const first = planChoreSnooze(item, { mode: 'default', today: '2027-03-12', globalPrefs: prefs, requestId: 'req-1' });
    expect(first.ok && first.payload.snoozedUntil).toBe('2027-03-14');
    const again = planChoreSnooze(first.ok ? first.payload : item, { mode: 'default', today: '2027-03-12', globalPrefs: prefs, requestId: 'req-1' });
    expect(again.ok && again.payload.snoozedUntil).toBe('2027-03-14');
    expect(again.ok && again.deduplicated).toBe(true);
    const next = planChoreSnooze(first.ok ? first.payload : item, { mode: 'default', today: '2027-03-12', globalPrefs: prefs, requestId: 'req-2' });
    expect(next.ok && next.payload.snoozedUntil).toBe('2027-03-16');
  });

  it('uses the chore’s own interval when it has one, and the global default otherwise', () => {
    const r = random(99);
    for (let i = 0; i < 300; i += 1) {
      const ownValue = r.int(1, 9);
      const ownUnit = r.pick(UNITS);
      const item = chore({ nextDueDate: '2027-05-31', snoozeMode: 'custom', snoozeValue: ownValue, snoozeUnit: ownUnit });
      const result = planChoreSnooze(item, { mode: 'default', today: '2027-05-01', globalPrefs: { defaultChoreSnoozeValue: 2, defaultChoreSnoozeUnit: 'days' } });
      const want = oracleAdd('2027-05-31', ownValue, ownUnit);
      if (!result.ok || result.payload.snoozedUntil !== want) expect.fail(`own ${ownValue} ${ownUnit}: got ${result.ok ? result.payload.snoozedUntil : 'refused'}, want ${want}`);
    }
    const inherits = planChoreSnooze(chore({ nextDueDate: '2027-05-31', snoozeMode: 'global' }), { mode: 'default', today: '2027-05-01', globalPrefs: { defaultChoreSnoozeValue: 2, defaultChoreSnoozeUnit: 'days' } });
    expect(inherits.ok && inherits.payload.snoozedUntil).toBe('2027-06-02');
  });
});

describe('the default snooze setting changes the next quick snooze [contract:chores.snooze.defaultSetting]', () => {
  const device = { id: 'device-prefs' } as DeviceLocalPrefs;

  it('a value written through the settings registry is the amount the next quick snooze uses', () => {
    const amount = settingDefinition('chores.defaults.snoozeValue')!;
    const unit = settingDefinition('chores.defaults.snoozeUnit')!;
    let settings = createDefaultSettings();
    for (const [value, unitValue, want] of [[5, 'days', '2027-03-15'], [3, 'weeks', '2027-03-31'], [1, 'months', '2027-04-10']] as const) {
      const unitWrite = planSettingWrite(unit, unitValue, settings, device);
      settings = { ...settings, ...unitWrite.settings };
      const valueWrite = planSettingWrite(amount, value, settings, device);
      settings = { ...settings, ...valueWrite.settings };
      const result = planChoreSnooze(chore({ nextDueDate: '2027-03-10' }), { mode: 'default', today: '2027-03-01', globalPrefs: settings.modulePrefs });
      expect(result.ok && result.payload.snoozedUntil).toBe(want);
    }
  });

  it('an installation that never stored a value keeps the historical 2-day default [contract:chores.snooze.defaultSetting:migration]', () => {
    // Requirement (Prompt 2.4-F1): existing installations keep the 2-day default; the expected date is the due date plus two calendar days.
    expect(resolveGlobalChoreSnooze({})).toEqual({ value: 2, unit: 'days' });
    const result = planChoreSnooze(chore({ nextDueDate: '2027-12-31' }), { mode: 'default', today: '2027-12-01', globalPrefs: {} });
    expect(result.ok && result.payload.snoozedUntil).toBe('2028-01-02');
  });
});

// ── alarms ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
const DAY_SETS: readonly (readonly number[])[] = [[0, 1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5], [0, 6], [3], [1, 4], [2, 5, 6]];

describe('the next ring against plain UTC arithmetic [contract:alarms.schedule.nextRing]', () => {
  it('rings first at the alarm time on an allowed weekday strictly after now, in UTC and Tokyo (seeded, with exact boundaries)', () => {
    const seed = 1207;
    const r = random(seed);
    for (const [zone, offset] of [['UTC', 0], ['Asia/Tokyo', 9 * 3_600_000]] as const) {
      process.env.TZ = zone;
      for (let i = 0; i < 600; i += 1) {
        const hh = r.int(0, 23);
        const mm = r.int(0, 59);
        const days = r.pick(DAY_SETS);
        let now = Date.UTC(2027, 0, 1) + r.int(0, 3 * 365) * DAY + r.int(0, DAY / 1000 - 1) * 1000;
        // Every fourth case starts exactly at a ring: the next ring is the following allowed day, not now.
        if (i % 4 === 0) now = oracleRings(now - DAY * 8, hh, mm, days, offset, 1)[0];
        const alarm = { time: `${pad(hh)}:${pad(mm)}`, enabled: true, scheduleType: 'recurring', repeatDays: days.length === 7 ? [] : [...days] };
        const got = computeNextAlarmTrigger(alarm, new Date(now))?.nextFireMs ?? null;
        const want = oracleRings(now, hh, mm, days, offset, 1)[0];
        if (got !== want) expect.fail(`seed ${seed} ${zone} case ${i}: ${alarm.time} on [${days}] after ${new Date(now).toISOString()} gave ${got && new Date(got).toISOString()}, want ${new Date(want).toISOString()}`);
      }
    }
  });
});

describe('skipping one occurrence keeps the rest of the series [contract:alarms.skip.preservesSeries]', () => {
  it('leaves out exactly the skipped ring and keeps every other one (seeded)', () => {
    process.env.TZ = 'UTC';
    const seed = 42;
    const r = random(seed);
    for (let i = 0; i < 200; i += 1) {
      const hh = r.int(0, 23);
      const mm = r.int(0, 59);
      const days = r.pick(DAY_SETS);
      const now = Date.UTC(2027, 2, 1) + r.int(0, 300) * DAY + r.int(0, 86_399) * 1000;
      const raw = { time: `${pad(hh)}:${pad(mm)}`, enabled: true, scheduleType: 'recurring', repeatDays: days.length === 7 ? [] : [...days] };
      const rings = oracleRings(now, hh, mm, days, 0, 8);
      const k = i % 4 === 0 ? 0 : r.int(0, 5);
      const at = new Date(rings[k]);
      const key = alarmOccurrenceKey(at.toISOString().slice(0, 10), raw.time);
      const skipped = skipAlarmOccurrencePayload(raw, key, rings[k], now);
      expect(skipped.ok && skipped.changed).toBe(true);
      const want = rings.filter((_, j) => j !== k).slice(0, 6);
      const got = computeUpcomingAlarmOccurrences(skipped.payload, new Date(now), 6).map(o => o.atMs);
      if (JSON.stringify(got) !== JSON.stringify(want)) expect.fail(`seed ${seed} case ${i}: skipping ring ${k} of ${raw.time} on [${days}] left ${got.map(ms => new Date(ms).toISOString())}`);
      expect(computeNextAlarmTrigger(skipped.payload, new Date(now))?.nextFireMs).toBe(want[0]);
      expect(skipped.payload.enabled).toBe(true);
    }
  });

  it('a late sync with an older restore never brings a skipped ring back; a newer restore does [contract:alarms.skip.preservesSeries:sync,offline]', () => {
    process.env.TZ = 'UTC';
    const raw = { time: '06:30', enabled: true, scheduleType: 'recurring', repeatDays: [1, 2, 3, 4, 5] };
    const now = Date.UTC(2027, 0, 4, 5, 0); // Monday 4 January 2027, 05:00
    const key = alarmOccurrenceKey('2027-01-05', '06:30');
    const skipped = skipAlarmOccurrencePayload(raw, key, Date.UTC(2027, 0, 5, 6, 30), now + 2000).payload;
    const revision = alarmScheduleRevision(raw);
    const older = { ...raw, unskippedOccurrences: [{ key, restoredAtMs: now + 1000 }] };
    const newer = { ...raw, unskippedOccurrences: [{ key, restoredAtMs: now + 3000 }] };
    for (const [a, b] of [[skipped, older], [older, skipped]]) {
      const merged = mergeAlarmSkipState(a, b, revision, now + 4000);
      expect((merged.skippedOccurrences ?? []).map(s => s.key)).toContain(key);
    }
    const restored = mergeAlarmSkipState(skipped, newer, revision, now + 4000);
    expect((restored.skippedOccurrences ?? []).map(s => s.key)).not.toContain(key);
  });
});

// ── timers ───────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('timer arithmetic at its boundaries [contract:time.timers.countdown]', () => {
  it('never adds time when the monotonic reading is before the anchor, and counts down otherwise (seeded)', () => {
    const r = random(5);
    for (let i = 0; i < 1000; i += 1) {
      const remaining = r.int(0, 3_600_000);
      const anchor = r.int(1_000, 10_000_000);
      const now = anchor + r.int(-500_000, 4_000_000);
      const want = now <= anchor ? remaining : Math.max(0, remaining - (now - anchor));
      expect(computeMonotonicCountdownRemainingMs(remaining, anchor, now)).toBe(want);
    }
  });

  it('starts the next round from the previous deadline unless it would end within a second (seeded)', () => {
    const r = random(6);
    for (let i = 0; i < 1000; i += 1) {
      const duration = r.int(1_000, 3_600_000);
      const previousEnd = r.int(1_000_000, 2_000_000_000);
      const now = previousEnd + r.int(-3_000, duration + 5_000);
      const backToBack = previousEnd + duration;
      const want = backToBack - now >= 1000 ? backToBack : now + duration;
      expect(nextAutoRepeatEndMs(previousEnd, duration, now)).toBe(want);
    }
  });
});
