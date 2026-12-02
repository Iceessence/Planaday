// Prompt 1.3A baseline reproduction against the 5.0.8 chore engine. Run before the repair to confirm the owner's
// reports; kept as regression tests after the repair (each expectation states the correct behaviour).
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { completeActionAtomically } from '../src/core/planActions';
import { computeChoreFreshnessAtDate } from '../src/core/recurrence';
import { logicalTodayFor, rescheduleChore } from '../src/core/choreActions';
import { getOrInitSettings } from '../src/core/db';
import { addDaysIso } from '../src/core/temporal';
import { createRecord } from '../src/core/repository';
import type { ChorePayload } from '../src/core/types';

function chore(extra: Partial<ChorePayload> = {}): ChorePayload {
  return { room: 'Kitchen', choreMode: 'after_completion', intervalDays: 7, difficulty: 2, checklist: [], linkedSupplies: [],
    nextDueDate: '2026-12-01', completions: [], ...extra };
}

beforeEach(async () => { await Promise.all(db.tables.map(t => t.clear())); });

describe('Prompt 1.3A baseline: reported chore defects', () => {
  it('an older completion entered later does not replace the newer completion as the schedule anchor', async () => {
    const today = logicalTodayFor(await getOrInitSettings());
    const recent = addDaysIso(today, -1);
    const older = addDaysIso(today, -14);
    const rec = await createRecord<ChorePayload>('chore', 'Clean kitchen', chore({ nextDueDate: addDaysIso(today, -3) }));
    await completeActionAtomically(rec.id, { completedDateIso: recent });
    await completeActionAtomically(rec.id, { completedDateIso: older });
    const p = (await db.records.get(rec.id))!.payload as unknown as ChorePayload;
    expect(p.completions.map(c => c.completedDate)).toEqual([older, recent]);
    expect(p.lastCompletedDate).toBe(recent);
    expect(p.nextDueDate).toBe(addDaysIso(recent, 7));
  });

  it('a due date moved earlier than an old snooze is the date every view shows', async () => {
    const rec = await createRecord<ChorePayload>('chore', 'Vacuum', chore({ nextDueDate: '2026-12-08', snoozedUntil: '2026-12-10' }));
    // 5.0.8 wrote only nextDueDate, so the old snooze still won. Rescheduling now clears it.
    await rescheduleChore(rec.id, '2026-12-05', 'series');
    const p = (await db.records.get(rec.id))!.payload as unknown as ChorePayload;
    expect(computeChoreFreshnessAtDate(p, '2026-12-02').effectiveDueDate).toBe('2026-12-05');
  });
});
