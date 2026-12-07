// Prompt 2.4.1: the core calculation benchmarks recorded for 5.1.6 (PERFORMANCE_BASELINE.md), as a repeatable script.
// 5.1.6 measured these with one-off tsx runs that were not committed; this reproduces the same five workloads so every
// later release compares like with like on the same host:
//
//   computeUpcomingAlarmsInWindow  500 recurring alarms, 12-hour window, includeSkipped
//   skipAlarmOccurrencePayload     one occurrence skip payload
//   computeRoomHealthSummary       1,000 chores, 12 rooms, the four interval units
//   addCalendarIntervalIso         10,000 calendar-month operations from a Jan 31 anchor
//   planChoreSnooze                1,000 chores (global default and per-chore custom snoozes)
//
// Pure functions on synthetic records; nothing touches a database. Prints p50 and p95 in milliseconds as JSON.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/bench-core.ts [--runs 200] [--out <file>]

import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { computeUpcomingAlarmsInWindow, skipAlarmOccurrencePayload } from '../src/core/alarmSchedule';
import { planChoreSnooze } from '../src/core/choreEngine';
import { addCalendarIntervalIso, computeRoomHealthSummary } from '../src/core/recurrence';
import type { ChoreIntervalUnit, ChorePayload, LifeRecord } from '../src/core/types';

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf('--runs') + 1]) > 0 && args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : 200;
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;

const NOW = new Date('2026-12-06T19:30:00');
const TODAY = '2026-12-06';
const UNITS: ChoreIntervalUnit[] = ['days', 'weeks', 'months', 'years'];

function record<T>(id: string, type: string, payload: T): LifeRecord<T> {
  return {
    id, workspaceId: 'ws_personal', type, title: id, status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z', deletedAt: null, tags: [], links: [], payload, rev: 1, deviceId: 'dev_bench',
  } as unknown as LifeRecord<T>;
}

const alarms = Array.from({ length: 500 }, (_, i) => record(`a_${i}`, 'alarm', {
  time: `${String(i % 24).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`,
  profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  challenge: 'none', volumeRampSec: 15, snoozeMin: 9, maxSnoozes: 3,
}));

const chorePayload = (i: number): ChorePayload => ({
  room: `Room ${i % 12}`, choreMode: 'after_completion', intervalDays: 0, intervalValue: 1 + (i % 3), intervalUnit: UNITS[i % 4],
  difficulty: 2, checklist: [], linkedSupplies: [], nextDueDate: i % 5 === 0 ? '2026-12-01' : '2027-01-06',
  completions: i % 2 ? [{ date: '2026-11-20', completedAt: '2026-11-20T10:00:00.000Z' }] : [],
} as unknown as ChorePayload);
const chores = Array.from({ length: 1000 }, (_, i) => record(`c_${i}`, 'chore', chorePayload(i)));

function measure(name: string, workload: string, fn: () => unknown): { name: string; workload: string; p50: number; p95: number; runs: number } {
  for (let i = 0; i < Math.min(20, runs); i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const at = (q: number) => Number(samples[Math.min(samples.length - 1, Math.floor(q * samples.length))].toFixed(3));
  return { name, workload, p50: at(0.5), p95: at(0.95), runs };
}

const results = [
  measure('computeUpcomingAlarmsInWindow', '500 alarms, 12-hour window, includeSkipped', () => computeUpcomingAlarmsInWindow(alarms, NOW, 12, { includeSkipped: true })),
  measure('skipAlarmOccurrencePayload', 'one occurrence skip payload', () => skipAlarmOccurrencePayload(alarms[0].payload as Record<string, unknown>, '2026-12-07T00:00', undefined, NOW.getTime())),
  measure('computeRoomHealthSummary', '1,000 chores, 12 rooms, 4 units', () => computeRoomHealthSummary(chores, TODAY)),
  measure('addCalendarIntervalIso', '10,000 calendar operations, Jan 31 anchor', () => {
    let date = '2027-01-31';
    for (let i = 0; i < 10_000; i += 1) date = addCalendarIntervalIso(i % 2 ? date : '2027-01-31', 1 + (i % 12), 'months', 31);
    return date;
  }),
  measure('planChoreSnooze', '1,000 chores (global and per-chore)', () => {
    for (let i = 0; i < chores.length; i += 1) {
      const chore = chores[i].payload;
      planChoreSnooze(chore, i % 2
        ? { mode: 'default', today: TODAY, globalPrefs: { defaultChoreSnoozeValue: 2, defaultChoreSnoozeUnit: 'days' } }
        : { mode: 'custom', today: TODAY, value: 1 + (i % 4), unit: UNITS[i % 4] });
    }
  }),
];

const report = { measuredAt: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, results };
const text = JSON.stringify(report, null, 2);
if (out) writeFileSync(out, `${text}\n`);
console.log(text);
