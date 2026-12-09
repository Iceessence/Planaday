// Prompt 2.4.1A1 (OWNER-FIX-08, OWNER-FIX-11): dense, synthetic data for the interaction audit.
//
// Starts from the application's own built-in sample records (the same ones "Load sample data" writes) and adds
// deterministic copies, so every list, board and agenda is long enough to scroll. A view that cannot scroll cannot show
// a sticky-header, bleed-through or bottom-clearance defect, so the audit needs more than the dozen sample records.
// Contains only built-in sample content; never reads a real database.
//
// Prompt 2.4.1A4 (D-A4-001): the time-sensitive records (calendar events, the chore digest, chore reminders, alarms,
// medications, running timers) are placed relative to the audit's controlled clock (scripts/lib/auditSchedule.ts), so
// none of their notifications comes due while the audit runs, whatever time it runs at. The fixture records the quiet
// window it was made for; the audit refuses a fixture whose window does not cover its run.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/interaction-audit-fixture.ts <out.json> [YYYY-MM-DD] [copies]

import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';

// Prompt 2.4.1A2: the audit's --clock. The record timestamps and the alarm times follow the controlled clock the pages
// run at (scripts/lib/workflowProbe.mjs, auditClockScript), so a run at a chosen instant sees consistent data.
const clockOffsetMs = Number(process.env.PLANADAY_AUDIT_CLOCK_OFFSET_MS) || 0;
if (clockOffsetMs) {
  const RealDate = Date;
  const AuditDate = function AuditDate(this: unknown, ...args: unknown[]) {
    if (!new.target) return new RealDate(RealDate.now() + clockOffsetMs).toString();
    return args.length ? new (RealDate as unknown as new (...a: unknown[]) => Date)(...args) : new RealDate(RealDate.now() + clockOffsetMs);
  } as unknown as DateConstructor;
  Object.assign(AuditDate, { now: () => RealDate.now() + clockOffsetMs, parse: RealDate.parse, UTC: RealDate.UTC });
  (AuditDate as unknown as { prototype: Date }).prototype = RealDate.prototype;
  globalThis.Date = AuditDate;
}

type SampleRecord = {
  id: string;
  type: string;
  title: string;
  dueDate?: string | null;
  doDate?: string | null;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
};

/** Record types that are per-day or per-slot in the sample set and would collide if copied verbatim. */
const PER_DAY_TYPES = new Set(['diary', 'meal_plan']);

function shiftDate(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function clock(minutes: number): string {
  const bounded = Math.max(0, Math.min(23 * 60 + 45, minutes));
  return `${String(Math.floor(bounded / 60)).padStart(2, '0')}:${String(bounded % 60).padStart(2, '0')}`;
}

/**
 * The sample set has no alarms, so without these the Alarms list would be empty and the Time Suite bar (which shows the
 * next alarm by default) would never appear. Their times are hours after `nowMs` (the audit clock), in the current time
 * zone, so none rings during an audit run; auditSchedule.ts verifies that for the whole run.
 */
export function fixtureAlarms(nowMs: number, today: string): Array<[string, Record<string, unknown>]> {
  const at = (hours: number) => {
    const date = new Date(nowMs + hours * 3600_000);
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  };
  const alarm = (time: string, extra: Record<string, unknown> = {}) => ({
    time, profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6], scheduleDate: null,
    ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0, snoozeMin: 9, maxSnoozes: 3,
    skipNext: false, ...extra,
  });
  return [
    ['Wake up', alarm(at(4))],
    ['Weekday start', alarm(at(5), { repeatDays: [1, 2, 3, 4, 5], notes: 'Leave by eight for the train' })],
    ['Weekend lie-in', alarm(at(7), { repeatDays: [0, 6], profile: 'Weekend' })],
    ['Medication', alarm(at(9), { challenge: 'math' })],
    ['Pick up the children from school', alarm(at(11), { repeatDays: [1, 2, 3, 4, 5] })],
    ['Evening walk', alarm(at(13))],
    ['Bin day', alarm(at(15), { repeatDays: [2] })],
    ['Old shift alarm', alarm(at(17), { enabled: false })],
    ['Night shift', alarm(at(19), { enabled: false, repeatDays: [0, 3, 4] })],
    ['Dentist', alarm(at(20), { scheduleType: 'once', repeatDays: [], scheduleDate: shiftDate(today, 1) })],
  ];
}

export function densify(records: SampleRecord[], today: string, copies: number): SampleRecord[] {
  const out: SampleRecord[] = [...records];
  let serial = 0;
  for (const record of records) {
    if (PER_DAY_TYPES.has(record.type)) continue;
    const prefix = record.id.split('_')[0];
    for (let copy = 1; copy <= copies; copy += 1) {
      serial += 1;
      const id = `${prefix}_00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`;
      const dayOffset = copy % 7;
      const payload = { ...(record.payload ?? {}) };
      if (record.type === 'event' && typeof payload.startTime === 'string') {
        const [h, m] = (payload.startTime as string).split(':').map(Number);
        const start = h * 60 + m + (copy % 4) * 45;
        payload.startTime = clock(start);
        payload.endTime = clock(start + 30);
        payload.startDate = shiftDate(today, copy % 3 === 0 ? dayOffset : 0);
        payload.endDate = payload.startDate;
      }
      if (record.type === 'task') delete payload.pinnedTop3Date;
      if (record.type === 'note') payload.pinned = false;
      out.push({
        ...record,
        id,
        title: `${record.title} (${copy + 1})`,
        dueDate: record.dueDate ? shiftDate(today, dayOffset) : record.dueDate,
        doDate: record.doDate ? shiftDate(today, dayOffset) : record.doDate,
        payload,
      });
    }
  }
  return out;
}

async function main() {
  const [out, day, copiesArg] = process.argv.slice(2);
  if (!out) throw new Error('Usage: interaction-audit-fixture.ts <out.json> [YYYY-MM-DD] [copies]');
  const copies = Math.max(0, Math.min(40, Number(copiesArg ?? 12) || 0));
  const { db, getOrInitSettings } = await import('../src/core/db');
  const { seedSampleData } = await import('../src/data/sampleData');
  const { PHONE_MODULE_MATRIX } = await import('../src/core/phoneModeMatrix');
  const { LAYOUT_MODULES } = await import('../src/core/layout/layoutModules');
  const { ACTION_REGISTRY } = await import('../src/core/registry/actionRegistry');
  const today = day ?? new Date().toISOString().slice(0, 10);
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, onboardingCompleted: true, weatherEnabled: false });
  await seedSampleData(today);
  const { createRecord } = await import('../src/core/repository');
  for (const [title, payload] of fixtureAlarms(Date.now(), today)) await createRecord('alarm', title, payload);
  const dense = densify((await db.records.toArray()) as unknown as SampleRecord[], today, copies);
  // The audit's clock starts now (this process runs on the same controlled clock as the pages).
  const { quietFixture } = await import('./lib/auditSchedule');
  const quiet = quietFixture(dense, (await db.settings.get('app-settings')) as unknown as Record<string, unknown>, Date.now());
  const records = quiet.records;
  const storedSettings = quiet.settings;
  writeFileSync(out, JSON.stringify({
    today, views: Object.keys(PHONE_MODULE_MATRIX), settingsModules: LAYOUT_MODULES.map(module => module.id),
    // The run's quiet window: no sample record's notification is due in it (verified by the generator, checked by the audit).
    clock: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, startedAt: new Date().toISOString(), quietFromMs: quiet.window.fromMs,
      quietUntilMs: quiet.window.untilMs, quietFrom: quiet.window.from, quietUntil: quiet.window.until, moves: quiet.moves,
      lastDueBefore: quiet.lastBefore, firstDueAfter: quiet.firstAfter },
    // Create actions (their default placement is the floating button), for the audit's create workflow.
    createActions: ACTION_REGISTRY.filter(action => action.defaultPlacement === 'fab').map(action => action.id),
    settings: storedSettings, records,
  }, null, 1));
  console.log(`Wrote ${records.length} synthetic records for ${today} to ${out}; quiet from ${quiet.window.from} to ${quiet.window.until}${quiet.moves.length ? ` (moved: ${quiet.moves.map(move => `${move.what} ${move.from} → ${move.to}`).join(', ')})` : ''}`);
}

const invokedDirectly = Boolean(process.argv[1]) && /interaction-audit-fixture\.ts$/.test(process.argv[1].replace(/\\/g, '/'));
if (invokedDirectly) void main().catch(error => { console.error(error); process.exit(1); });
