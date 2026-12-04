// Prompt 1.3A: chore calculations stay fast at 100, 1,000 and 10,000 chores, and with long completion histories.
// Limits are generous (a slow CI machine passes), but an accidental quadratic pass over chores or history fails.
import { describe, expect, it } from 'vitest';
import { planChoreCompletion, mergeChoreCompletionLists, latestCompletion } from '../src/core/choreEngine';
import { computeChorePunctualityStats } from '../src/core/planActions';
import { computeChoreFreshnessAtDate, computeRoomHealthSummary } from '../src/core/recurrence';
import { addDaysIso } from '../src/core/temporal';
import type { ChoreCompletionEntry, ChorePayload, LifeRecord } from '../src/core/types';

const TODAY = '2026-12-02';
const ROOMS = ['Kitchen', 'Bathroom', 'Bedroom', 'Living Room', 'Laundry', 'Garage', 'Yard', 'Office'];
const MODES: ChorePayload['choreMode'][] = ['after_completion', 'fixed', 'weekdays', 'monthly_nth', 'usage_counter', 'elapsed_hours', 'seasonal'];

function history(count: number, interval: number): ChoreCompletionEntry[] {
  const list: ChoreCompletionEntry[] = [];
  for (let i = count; i >= 1; i--) {
    const date = addDaysIso(TODAY, -i * interval);
    list.push({ id: `h${i}`, completionId: `x:${date}`, completedAt: `${date}T12:00:00.000Z`, completedDate: date, scheduledDueDate: date, daysDelta: 0, wasOnTime: true });
  }
  return list;
}

function makeChores(n: number, historyLength = 12): Array<LifeRecord<ChorePayload>> {
  return Array.from({ length: n }, (_, i) => {
    const interval = 1 + (i % 14);
    const completions = history(historyLength, interval);
    return {
      id: `chore_${i}`, workspaceId: 'ws', ownerProfileId: null, sharedWithAll: true, sharedWithProfileIds: [], tags: [], links: [],
      type: 'chore', title: `Chore ${i}`, status: 'active', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null, rev: 1, deviceId: 'd',
      payload: {
        room: ROOMS[i % ROOMS.length], choreMode: MODES[i % MODES.length], intervalDays: interval, difficulty: 2, checklist: [], linkedSupplies: [],
        paused: i % 17 === 0, activeSeasons: ['winter'], usageTarget: 5, usageCount: i % 6, elapsedHoursTarget: 48,
        lastCompletedDate: completions.at(-1)!.completedDate, nextDueDate: addDaysIso(TODAY, (i % 9) - 4), completions,
      },
    } as LifeRecord<ChorePayload>;
  });
}

function timed(fn: () => void): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

describe('Prompt 1.3A: chore scale', () => {
  for (const [count, limitMs] of [[100, 250], [1_000, 1_000], [10_000, 6_000]] as const) {
    it(`computes freshness, Room Health and statistics for ${count.toLocaleString('en-US')} chores`, () => {
      const chores = makeChores(count);
      let overdue = 0;
      const ms = timed(() => {
        for (const c of chores) if (computeChoreFreshnessAtDate(c.payload, TODAY).status === 'overdue') overdue++;
        const rooms = computeRoomHealthSummary(chores, TODAY);
        expect(rooms.length).toBe(ROOMS.length);
        const stats = computeChorePunctualityStats(chores);
        expect(stats.perChore.length).toBeGreaterThan(0);
      });
      expect(overdue).toBeGreaterThan(0);
      expect(ms).toBeLessThan(limitMs);
      // Prompt 1.10G: the measured budget above is the gate. Vitest's default 5 s timeout was shorter than the 6 s budget
      // for 10,000 chores, so a loaded Windows runner failed on the timeout before the budget could decide. The timeout
      // now covers the budget plus fixture generation; the timed assertion itself is unchanged.
    }, limitMs + 10_000);
  }

  it('adds a completion to a chore with ten years of daily history quickly', () => {
    const [chore] = makeChores(1, 3650);
    const ms = timed(() => {
      for (let i = 0; i < 50; i++) {
        const r = planChoreCompletion(chore.payload, { choreId: chore.id, entryId: `n${i}`, completedDate: TODAY, today: TODAY, nowIso: `${TODAY}T15:00:00.000Z` });
        expect(r.ok).toBe(true);
      }
    });
    expect(ms).toBeLessThan(2_000);
  });

  it('merges two long histories from different devices quickly and without duplicates', () => {
    const a = history(3650, 1);
    const b = [...history(3650, 1).slice(0, 3000), ...history(400, 2).map(e => ({ ...e, id: `b${e.id}` }))];
    let merged: ChoreCompletionEntry[] = [];
    const ms = timed(() => {
      merged = mergeChoreCompletionLists(a, b, true);
    });
    expect(new Set(merged.map(e => e.completedDate)).size).toBe(merged.length);
    expect(latestCompletion(merged)!.completedDate).toBe(addDaysIso(TODAY, -1));
    expect(ms).toBeLessThan(1_000);
  });
});
