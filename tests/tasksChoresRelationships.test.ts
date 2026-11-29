import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { completeActionAtomically, scheduleActionOnCalendar } from '../src/core/planActions';
import { computeChoreFreshnessAtDate } from '../src/core/recurrence';
import { getRelatedRecords } from '../src/core/relationships';
import { createRecord } from '../src/core/repository';
import type { ChorePayload, NotePayload, TaskPayload } from '../src/core/types';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('Tasks, Chores Freshness Explanations, Idempotency & Cross-Module Relationships', () => {
  it('computes honest plain-English freshness explanations for due, overdue, and interval chores', () => {
    const basePayload: ChorePayload = {
      room: 'Kitchen',
      choreMode: 'after_completion',
      intervalDays: 7,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      lastCompletedDate: '2026-05-01',
      nextDueDate: '2026-05-08',
      completions: [],
    };

    const dueState = computeChoreFreshnessAtDate(basePayload, '2026-05-08');
    expect(dueState.status).toBe('due_today');
    expect(dueState.explanation).toMatch(/Due today/i);

    const overdueState = computeChoreFreshnessAtDate(basePayload, '2026-05-11');
    expect(overdueState.status).toBe('overdue');
    expect(overdueState.explanation).toMatch(/3d past due.*last done 2026-05-01/i);

    const usageChore: ChorePayload = {
      room: 'Workshop',
      choreMode: 'usage_counter',
      intervalDays: 0,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      nextDueDate: '2026-05-08',
      completions: [],
      usageTarget: 5,
      usageCount: 3,
    };
    const usageState = computeChoreFreshnessAtDate(usageChore, '2026-05-08');
    expect(usageState.explanation).toMatch(/3\/5/i);
  });

  it('guards against duplicate rapid double-click chore completions on the same day', async () => {
    const chore = await createRecord<ChorePayload>('chore', 'Clean Kitchen', {
      room: 'Kitchen',
      choreMode: 'after_completion',
      intervalDays: 7,
      difficulty: 2,
      checklist: [],
      linkedSupplies: [],
      lastCompletedDate: '2026-05-01',
      nextDueDate: '2026-05-08',
      completions: [],
    });

    await completeActionAtomically(chore.id, { completedDateIso: '2026-05-08' });
    await completeActionAtomically(chore.id, { completedDateIso: '2026-05-08' });

    const reloaded = (await db.records.get(chore.id))!;
    const cp = reloaded.payload as ChorePayload;
    expect(cp.completions).toHaveLength(1);
    expect(cp.completions[0].completionId).toBe(`${chore.id}:2026-05-08`);
    expect(cp.nextDueDate).toBe('2026-05-15');
  });

  it('discovers bidirectional links across tasks, events, and notes via getRelatedRecords', async () => {
    const task = await createRecord<TaskPayload>('task', 'Prepare Q3 Deck', { subtasks: [] }, {
      doDate: '2026-05-10',
      estimateMin: 90,
    });
    const ev = await scheduleActionOnCalendar(task.id, '2026-05-10', '10:00', 60);
    expect(ev).toBeTruthy();

    const note = await createRecord<NotePayload>(
      'note',
      'Deck Outline',
      { notebookId: 'nb_personal', content: 'Key metrics', sourcePlannerDate: '2026-05-10', writtenForDate: '2026-05-10' },
      { links: [{ targetId: task.id, relation: 'attached_note', label: task.title }] }
    );

    const all = await db.records.toArray();
    const taskRel = getRelatedRecords(task, all);
    expect(taskRel.map((r) => r.record.id)).toContain(ev!.id);
    expect(taskRel.map((r) => r.record.id)).toContain(note.id);
  });
});
