// Prompt 2.4.1A11 (Execute: "validate representative negative tests"): two of the six representative faults had no
// test that would fail for them. A live summary whose labels were swapped passed, because the existing summary test
// used one due and one overdue task. Optional sample data had no test that it loads only when the person chooses it.
// These tests fail for those faults (verified by injecting each fault and restoring it). The other four faults are
// caught by the controls listed in NEGATIVE_CONTROLS (src/core/registry/sharedContracts.ts). Synthetic records only.
import { beforeEach, describe, expect, it } from 'vitest';
import { db, getOrInitSettings } from '../src/core/db';
import { moduleSummary, type SummaryInput } from '../src/core/layout/moduleSummaries';
import { applyOnboardingPreset, ONBOARDING_PRESETS, seedSampleData } from '../src/data/sampleData';
import { createRecord, wipeSampleData } from '../src/core/repository';
import type { LifeRecord } from '../src/core/types';

const TODAY = '2026-12-06';
const record = (type: LifeRecord['type'], extra: Partial<LifeRecord> = {}, payload: unknown = {}): LifeRecord => ({
  id: `${type}_${Math.random().toString(36).slice(2)}`, workspaceId: 'ws_personal', type, title: type, status: 'active',
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', deletedAt: null, tags: [], links: [],
  payload: payload as Record<string, unknown>, rev: 1, deviceId: 'dev', ...extra,
});
const input = (records: LifeRecord[]): SummaryInput => ({
  records, today: TODAY, now: new Date(`${TODAY}T09:00:00`), runningTimers: [], nowPlaying: null, trashCount: 0,
});
const times = <T>(n: number, make: () => T): T[] => Array.from({ length: n }, make);

describe('live summaries name each count correctly (mislabelled statistics)', () => {
  it('keeps due and overdue apart when they differ', () => {
    const records = [
      ...times(3, () => record('task', { doDate: TODAY })),
      record('task', { doDate: '2026-12-01' }),
      record('task', { doDate: '2026-12-09' }),
    ];
    expect(moduleSummary('tasks', input(records))).toEqual({ text: '3 due today · 1 overdue', attention: true });
  });

  it('counts each kind of record under its own name', () => {
    const records = [
      ...times(2, () => record('note')),
      ...times(4, () => record('thought')),
      ...times(3, () => record('grocery_item', {}, { checked: false })),
      record('grocery_item', {}, { checked: true }),
      ...times(2, () => record('habit')),
      ...times(5, () => record('goal')),
    ];
    expect(moduleSummary('notes', input(records))?.text).toBe('2 notes');
    expect(moduleSummary('thoughts', input(records))?.text).toBe('4 thoughts in the inbox');
    expect(moduleSummary('shopping', input(records))?.text).toBe('3 items to buy');
    expect(moduleSummary('habits', input(records))?.text).toBe('2 habits');
    expect(moduleSummary('goals', input(records))?.text).toBe('5 active goals');
  });
});

describe('optional sample data loads only when the person chooses it (unapproved optional seeding)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
  });

  it('a first start and a preset applied without samples create no records', async () => {
    await getOrInitSettings();
    expect(await db.records.count()).toBe(0);
    await applyOnboardingPreset(ONBOARDING_PRESETS[0].id, { loadSamples: false, logicalToday: TODAY });
    expect(await db.records.count()).toBe(0);
  });

  it('chosen samples are marked removable, are added once, and wiping them keeps the person’s own records', async () => {
    await applyOnboardingPreset(ONBOARDING_PRESETS[0].id, { loadSamples: true, logicalToday: TODAY });
    const samples = await db.records.toArray();
    expect(samples.length).toBeGreaterThan(5);
    expect(samples.every(item => item.isSample === true)).toBe(true);
    await seedSampleData(TODAY);
    expect(await db.records.count()).toBe(samples.length);
    await createRecord('task', 'Synthetic own task', {});
    expect(await wipeSampleData()).toBe(samples.length);
    expect((await db.records.toArray()).map(item => item.title)).toEqual(['Synthetic own task']);
  });
});
