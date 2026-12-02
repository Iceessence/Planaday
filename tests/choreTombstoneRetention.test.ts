// Prompt 1.5 independent review: bounded chore completion tombstones (documented limitation).
import { describe, expect, it } from 'vitest';
import {
  MAX_DELETED_COMPLETIONS,
  mergeChoreCompletionListsDetailed,
  mergeChoreDeletedCompletions,
} from '../src/core/choreEngine';
import type { ChoreCompletionEntry, ChoreDeletedCompletionEntry } from '../src/core/types';

const entry = (id: string, completedDate: string): ChoreCompletionEntry => ({
  id,
  completionId: `chore:${completedDate}`,
  completedAt: `${completedDate}T12:00:00.000Z`,
  completedDate,
  scheduledDueDate: completedDate,
  daysDelta: 0,
  wasOnTime: true,
  historical: true,
});
const tomb = (id: string, n: number): ChoreDeletedCompletionEntry => ({ id, deletedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });

describe('chore completion tombstone retention', () => {
  it('a stale offline copy cannot bring back a deleted completion while its tombstone is retained', () => {
    const stale = [entry('cmp_old', '2026-01-02')];
    const tombstones = mergeChoreDeletedCompletions([tomb('cmp_old', 0)], Array.from({ length: MAX_DELETED_COMPLETIONS - 1 }, (_, i) => tomb(`cmp_x${i}`, i + 1)));
    expect(tombstones).toHaveLength(MAX_DELETED_COMPLETIONS);
    const merged = mergeChoreCompletionListsDetailed([], stale, false, tombstones);
    expect(merged.completions.map(c => c.id)).not.toContain('cmp_old');
  });

  it('documents the bound: after more than 500 newer deletions on the same chore, the oldest tombstone is dropped', () => {
    const tombstones = mergeChoreDeletedCompletions([tomb('cmp_old', 0)], Array.from({ length: MAX_DELETED_COMPLETIONS }, (_, i) => tomb(`cmp_x${i}`, i + 1)));
    expect(tombstones).toHaveLength(MAX_DELETED_COMPLETIONS);
    expect(tombstones.some(t => t.id === 'cmp_old')).toBe(false);
    // Known limitation (KNOWN_ISSUES, Prompt 10 owns causal sync): a device that stayed offline across all of
    // those deletions can reintroduce cmp_old. Merging cannot tell "deleted and forgotten" from "never seen".
    const merged = mergeChoreCompletionListsDetailed([], [entry('cmp_old', '2026-01-02')], false, tombstones);
    expect(merged.completions.map(c => c.id)).toContain('cmp_old');
  });
});
