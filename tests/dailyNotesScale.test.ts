import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import {
  canonicalDailyJournalId,
  canonicalPeriodReflectionId,
  createIndependentDailyNote,
  findCanonicalDailyNote,
  getNotesForPlannerDate,
  getOrCreateDailyJournal,
  reorderDailyNotesForDate,
} from '../src/core/dailyNotes';
import { createRecord } from '../src/core/repository';
import type { NotePayload } from '../src/core/types';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Daily Notes Unlimited Capacity, Ordering & Canonical Singletons', () => {
  it('supports 100 and 1,000 independent daily notes on one single date cleanly', async () => {
    const targetDate = '2026-05-12';
    const createdIds: string[] = [];
    for (let i = 0; i < 100; i++) {
      const rec = await createIndependentDailyNote(
        targetDate,
        `Note #${i + 1}`,
        { dailyCategory: i % 2 === 0 ? 'ideas' : 'research' },
        `Body ${i + 1}`
      );
      createdIds.push(rec.id);
    }

    const all = await db.records.toArray();
    const forDate = getNotesForPlannerDate(all, targetDate);
    expect(forDate).toHaveLength(100);
    expect(findCanonicalDailyNote(all, targetDate)).toBeUndefined();

    // Scale check: 1,000 in-memory notes attached to 1 day sort and filter deterministically
    const synthetic1k = Array.from({ length: 1000 }, (_, i) => ({
      ...all[0],
      id: `n_1k_${i}`,
      title: `Dense Note ${i}`,
      payload: {
        ...all[0].payload,
        sourcePlannerDate: targetDate,
        writtenForDate: targetDate,
        touchedDates: [targetDate],
        dailySortOrderByDate: { [targetDate]: 999 - i },
      } as NotePayload,
    }));
    const sorted1k = getNotesForPlannerDate(synthetic1k, targetDate);
    expect(sorted1k).toHaveLength(1000);
    expect(sorted1k[0].id).toBe('n_1k_999');
    expect(sorted1k[999].id).toBe('n_1k_0');
  });

  it('persists deterministic manual sort order per date via reorderDailyNotesForDate', async () => {
    const dateA = '2026-06-01';
    const n1 = await createIndependentDailyNote(dateA, 'Alpha');
    const n2 = await createIndependentDailyNote(dateA, 'Beta');
    const n3 = await createIndependentDailyNote(dateA, 'Gamma');

    await reorderDailyNotesForDate(dateA, [n3.id, n1.id, n2.id]);
    const loaded = getNotesForPlannerDate(await db.records.toArray(), dateA);
    expect(loaded.map((n) => n.id)).toEqual([n3.id, n1.id, n2.id]);
  });

  it('generates deterministic canonical journal & period reflection IDs idempotently', async () => {
    expect(canonicalDailyJournalId('ws_personal', 'all', '2026-06-15')).toBe('journal_ws_personal_shared_2026-06-15');
    expect(canonicalPeriodReflectionId('ws_work', 'prof_1', '2026-W24')).toBe('prefl_ws_work_prof_1_2026-W24');

    const [a, b] = await Promise.all([
      getOrCreateDailyJournal('2026-06-15', { workspaceId: 'ws_personal', profileId: 'all' }, 'First write'),
      getOrCreateDailyJournal('2026-06-15', { workspaceId: 'ws_personal', profileId: 'all' }, 'Second write'),
    ]);
    expect(a.note.id).toBe('journal_ws_personal_shared_2026-06-15');
    expect(b.note.id).toBe(a.note.id);

    await createRecord(
      'period_reflection',
      'Week 24',
      { periodKey: '2026-W24', periodKind: 'week', reflection: 'Solid' },
      { id: canonicalPeriodReflectionId('ws_personal', 'all', '2026-W24') }
    );
    const pr = await db.records.get('prefl_ws_personal_shared_2026-W24');
    expect(pr?.title).toBe('Week 24');
  });
});
