// Prompt 2.4.1A1 (OWNER-FIX-08, OWNER-FIX-11): dense, synthetic data for the interaction audit.
//
// Starts from the application's own built-in sample records (the same ones "Load sample data" writes) and adds
// deterministic copies, so every list, board and agenda is long enough to scroll. A view that cannot scroll cannot show
// a sticky-header, bleed-through or bottom-clearance defect, so the audit needs more than the dozen sample records.
// Contains only built-in sample content; never reads a real database.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/interaction-audit-fixture.ts <out.json> [YYYY-MM-DD] [copies]

import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';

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
  const today = day ?? new Date().toISOString().slice(0, 10);
  const settings = await getOrInitSettings();
  await db.settings.put({ ...settings, onboardingCompleted: true, weatherEnabled: false });
  await seedSampleData(today);
  const records = densify((await db.records.toArray()) as unknown as SampleRecord[], today, copies);
  const storedSettings = await db.settings.get('app-settings');
  writeFileSync(out, JSON.stringify({ today, views: Object.keys(PHONE_MODULE_MATRIX), settings: storedSettings, records }, null, 1));
  console.log(`Wrote ${records.length} synthetic records for ${today} to ${out}`);
}

const invokedDirectly = Boolean(process.argv[1]) && /interaction-audit-fixture\.ts$/.test(process.argv[1].replace(/\\/g, '/'));
if (invokedDirectly) void main().catch(error => { console.error(error); process.exit(1); });
