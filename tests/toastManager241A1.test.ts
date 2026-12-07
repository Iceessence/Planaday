// Prompt 2.4.1A1 (OWNER-FIX-03): the one in-app notification manager.
//
// Identity, semantic deduplication, grouping with exact batch undo, priority and bounded display (Phone one routine
// notification, elsewhere two), a bounded expiring queue, bounded memory, and the stress counts the owner set
// (1, 5, 20 and 100 events). The clock and timers are simulated, so every expiry is exact.
import { describe, expect, it, vi } from 'vitest';
import type { ScopedUndoResult, UndoStackEvent } from '../src/core/repository';
import {
  DEFAULT_TOAST_LIMITS,
  PHONE_TOAST_LIMITS,
  RECENT_ENTRY_LIMIT,
  TOAST_DURATION_MS,
  TOAST_MIN_VISIBLE_MS,
  TOAST_QUEUE_MAX,
  TOAST_QUEUE_WAIT_MS,
  ToastManager,
  UNDO_CLAIM_WINDOW_MS,
  type ToastLimits,
} from '../src/core/toastManager';
import { completionToast } from '../src/core/completionFeedback';

function harness(limits: ToastLimits = PHONE_TOAST_LIMITS, undo?: (ids: string[], label: string) => Promise<ScopedUndoResult>) {
  let now = 1_000_000;
  let timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextTimer = 1;
  const undoCalls: string[][] = [];
  const undoEntries = vi.fn(undo ?? (async (ids: string[]) => {
    undoCalls.push(ids);
    return { ok: true, label: 'x', entries: ids.length, records: ids.length } as ScopedUndoResult;
  }));
  let n = 0;
  const manager = new ToastManager({
    getLimits: () => limits,
    undoEntries,
    maxUndoEntries: 20,
    now: () => now,
    setTimer: (fn, ms) => { const id = nextTimer++; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: (id) => { timers = timers.filter(t => t.id !== id); },
    createId: () => `t${n++}`,
  });
  let entry = 0;
  const pushEntry = (operationId: string | null = null): string => {
    const entryId = `undo_${entry++}`;
    const event: UndoStackEvent = { kind: 'push', entryId, operationId, label: 'x', top: { entryId, operationId } };
    manager.handleUndoStackEvent(event);
    return entryId;
  };
  const advance = (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = timers.filter(t => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter(t => t !== due);
      now = Math.max(now, due.at);
      due.fn();
    }
    now = target;
  };
  /** Moves the clock without running timers, like a backgrounded WebView that holds them back. */
  const skip = (ms: number) => { now += ms; };
  const shown = () => manager.getSnapshot();
  return { manager, pushEntry, advance, skip, shown, undoEntries, undoCalls, timers: () => timers };
}

/** Completes one task the way the app does: its write commits (one undo entry), then the notification. */
function completeTask(h: ReturnType<typeof harness>, index: number) {
  const op = `op_task_${index}`;
  h.pushEntry(op);
  const feedback = completionToast('task', true, op);
  h.manager.push(feedback.message, feedback.options);
  return op;
}

describe('Prompt 2.4.1A1 notification manager: coalescing and exact undo', () => {
  it('one task completed: "Task completed" with its own Undo', () => {
    const h = harness();
    completeTask(h, 0);
    expect(h.shown()).toHaveLength(1);
    expect(h.shown()[0]).toMatchObject({ message: 'Task completed', canUndo: true, count: 1, priority: 'action' });
  });

  it('five tasks completed rapidly: one notification "5 tasks completed" whose Undo reverts exactly those five', async () => {
    const h = harness();
    const before = h.pushEntry(null); // an earlier, unrelated change stays out of the batch
    for (let i = 0; i < 5; i++) { completeTask(h, i); h.advance(150); }
    expect(h.shown()).toHaveLength(1);
    expect(h.shown()[0]).toMatchObject({ message: '5 tasks completed', canUndo: true, count: 5 });
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls).toEqual([['undo_1', 'undo_2', 'undo_3', 'undo_4', 'undo_5']]);
    expect(h.undoCalls[0]).not.toContain(before);
    expect(h.shown().map(t => t.message)).toEqual(['Undone: 5 tasks completed']);
  });

  it('twenty completions stay one undoable batch; the twenty-first starts a new one (the undo stack keeps 20)', async () => {
    const h = harness();
    for (let i = 0; i < 20; i++) completeTask(h, i);
    expect(h.shown()).toHaveLength(1);
    expect(h.shown()[0]).toMatchObject({ message: '20 tasks completed', canUndo: true, count: 20 });
    completeTask(h, 20);
    expect(h.shown()).toHaveLength(1);
    expect(h.shown()[0]).toMatchObject({ message: 'Task completed', canUndo: true, count: 1 });
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls).toEqual([['undo_20']]);
  });

  it('one hundred synthetic success events: never more than the limit shown, bounded queue and memory', () => {
    for (const limits of [PHONE_TOAST_LIMITS, DEFAULT_TOAST_LIMITS]) {
      const h = harness(limits);
      let maxShown = 0;
      for (let i = 0; i < 100; i++) {
        h.pushEntry(null);
        h.manager.push(`Saved item ${i}`, { canUndo: i % 2 === 0, tone: 'ok' });
        maxShown = Math.max(maxShown, h.shown().length);
        expect(h.manager.queuedCount).toBeLessThanOrEqual(TOAST_QUEUE_MAX);
        h.advance(20);
      }
      expect(maxShown).toBeLessThanOrEqual(limits.standard);
      expect(h.manager.rememberedEntries).toBeLessThanOrEqual(RECENT_ENTRY_LIMIT);
      // Everything drains: nothing stays on screen or waiting.
      h.advance(TOAST_QUEUE_WAIT_MS + TOAST_DURATION_MS.critical + 10_000);
      expect(h.shown()).toHaveLength(0);
      expect(h.manager.queuedCount).toBe(0);
      expect(h.timers()).toHaveLength(0);
    }
  });

  it('one hundred rapid completions coalesce, and the newest batch is the one Undo reverts', async () => {
    const h = harness();
    for (let i = 0; i < 100; i++) completeTask(h, i);
    expect(h.shown()).toHaveLength(1);
    // 100 = 5 batches of 20: the visible notification is the last batch.
    expect(h.shown()[0]).toMatchObject({ message: '20 tasks completed', canUndo: true });
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls[0]).toHaveLength(20);
    expect(h.undoCalls[0][0]).toBe('undo_80');
    expect(h.undoCalls[0][19]).toBe('undo_99');
  });

  it('the same record updated repeatedly shows one notification, whose Undo reverts the newest change', async () => {
    const h = harness();
    for (let i = 0; i < 6; i++) { h.pushEntry(null); h.manager.push('Task updated', { canUndo: true }); h.advance(100); }
    expect(h.shown()).toHaveLength(1);
    expect(h.shown()[0]).toMatchObject({ message: 'Task updated', count: 6, canUndo: true });
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls).toEqual([['undo_5']]);
  });

  it('multiple independent records: Phone shows one, other presentations two', () => {
    const phone = harness(PHONE_TOAST_LIMITS);
    const desk = harness(DEFAULT_TOAST_LIMITS);
    for (const h of [phone, desk]) {
      for (const name of ['Rent', 'Gym', 'Library']) { h.pushEntry(null); h.manager.push(`Moved "${name}" to Trash`, { canUndo: true }); }
    }
    expect(phone.shown().map(t => t.message)).toEqual(['Moved "Library" to Trash']);
    expect(desk.shown().map(t => t.message)).toEqual(['Moved "Gym" to Trash', 'Moved "Library" to Trash']);
    // Only the newest action's entries are on top, so only its notification offers Undo.
    expect(desk.shown().map(t => t.canUndo)).toEqual([false, true]);
  });

  it('errors are never merged with successes and get their own place', () => {
    const h = harness(PHONE_TOAST_LIMITS);
    completeTask(h, 0);
    h.manager.push('Could not complete "Gym". Try again.', { tone: 'danger' });
    completeTask(h, 1);
    expect(h.shown().map(t => [t.message, t.priority])).toEqual([
      ['2 tasks completed', 'action'],
      ['Could not complete "Gym". Try again.', 'critical'],
    ]);
    // A failure of the same group is its own notification, not part of the success count.
    h.manager.push('Task completed', { group: 'task.complete', tone: 'warn', summary: n => `${n} tasks failed` });
    expect(h.shown().some(t => t.message === '2 tasks completed')).toBe(true);
  });

  it('Undo hides once a newer unrelated change is on top, and never undoes that change', async () => {
    const h = harness();
    completeTask(h, 0);
    expect(h.shown()[0].canUndo).toBe(true);
    h.pushEntry(null); // a change made without a notification
    expect(h.shown()[0].canUndo).toBe(false);
    expect(await h.manager.undo(h.shown()[0].id)).toBeNull();
    expect(h.undoEntries).not.toHaveBeenCalled();
    // Global undo of that change brings the task's entry back on top: Undo returns.
    h.manager.handleUndoStackEvent({ kind: 'undo', top: { entryId: 'undo_0', operationId: 'op_task_0' } });
    expect(h.shown()[0].canUndo).toBe(true);
  });

  it('rapid completion then Undo, then more completions start a fresh batch', async () => {
    const h = harness();
    for (let i = 0; i < 3; i++) completeTask(h, i);
    await h.manager.undo(h.shown()[0].id);
    h.manager.handleUndoStackEvent({ kind: 'undo', top: null });
    for (let i = 3; i < 5; i++) completeTask(h, i);
    expect(h.shown().map(t => t.message)).toEqual(['2 tasks completed']);
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls).toEqual([['undo_0', 'undo_1', 'undo_2'], ['undo_3', 'undo_4']]);
  });

  it('duplicate undo execution is impossible: a second press while the first runs does nothing', async () => {
    let release!: () => void;
    const h = harness(PHONE_TOAST_LIMITS, (ids) => new Promise(resolve => {
      release = () => resolve({ ok: true, label: 'x', entries: ids.length, records: ids.length });
    }));
    completeTask(h, 0);
    const id = h.shown()[0].id;
    const first = h.manager.undo(id);
    expect(h.shown()[0]).toMatchObject({ undoPending: true });
    expect(await h.manager.undo(id)).toBeNull();
    release();
    await first;
    expect(h.undoEntries).toHaveBeenCalledTimes(1);
  });

  it('a refused undo explains why and removes the Undo button', async () => {
    const h = harness(DEFAULT_TOAST_LIMITS, async () => ({ ok: false, reason: 'changed' }));
    completeTask(h, 0);
    await h.manager.undo(h.shown()[0].id);
    expect(h.shown().map(t => [t.message, t.canUndo])).toEqual([
      ['Task completed', false],
      ['Can’t undo: these items changed since (on this device or from sync).', false],
    ]);
  });

  it('follow-up writes of the same operation (an automation) join its undo', async () => {
    const h = harness();
    const op = completeTask(h, 0);
    h.pushEntry(op); // the automation the completion triggered, committed after the notification
    expect(h.shown()[0].canUndo).toBe(true);
    await h.manager.undo(h.shown()[0].id);
    expect(h.undoCalls).toEqual([['undo_0', 'undo_1']]);
  });

  it('a notification without an operation claims only a fresh, unclaimed entry', () => {
    const h = harness(DEFAULT_TOAST_LIMITS);
    h.pushEntry(null);
    h.advance(UNDO_CLAIM_WINDOW_MS + 1);
    h.manager.push('Saved', { canUndo: true });
    expect(h.shown()[0].canUndo).toBe(false); // the entry is too old to be this action's
    h.pushEntry(null);
    h.manager.push('Renamed', { canUndo: true });
    h.manager.push('Nothing changed', { canUndo: true }); // no new entry: no Undo, never the previous action's
    expect(h.shown().map(t => [t.message, t.canUndo])).toEqual([['Renamed', true], ['Nothing changed', false]]);
  });
});

describe('Prompt 2.4.1A1 notification manager: presentation policy', () => {
  it('a routine message waits until an undo notification has been readable, then replaces it', () => {
    const h = harness(PHONE_TOAST_LIMITS);
    completeTask(h, 0);
    h.advance(200);
    h.manager.push('Link copied');
    expect(h.shown().map(t => t.message)).toEqual(['Task completed']);
    expect(h.manager.queuedCount).toBe(1);
    h.advance(TOAST_MIN_VISIBLE_MS);
    expect(h.shown().map(t => t.message)).toEqual(['Link copied']);
    expect(h.manager.queuedCount).toBe(0);
  });

  it('two reminders are both seen: the second waits for a place instead of replacing the first', () => {
    const h = harness(PHONE_TOAST_LIMITS);
    h.manager.push('Reminder: stand up', { priority: 'alert' });
    h.manager.push('Could not save', { tone: 'danger' });
    h.manager.push('Reminder: drink water', { priority: 'alert' });
    expect(h.shown().map(t => t.message)).toEqual(['Reminder: stand up', 'Could not save']);
    expect(h.manager.queuedCount).toBe(1);
    h.advance(TOAST_DURATION_MS.alert + 10);
    expect(h.shown().map(t => t.message)).toEqual(['Could not save', 'Reminder: drink water']);
  });

  it('waiting notifications expire instead of piling up', () => {
    const h = harness(DEFAULT_TOAST_LIMITS);
    h.manager.push('🔔 Pick up the kids', { priority: 'alert' });
    h.manager.push('Could not save', { tone: 'danger' });
    h.manager.push('Saved');
    expect(h.manager.queuedCount).toBe(1);
    h.advance(TOAST_QUEUE_WAIT_MS + 50);
    expect(h.manager.queuedCount).toBe(0);
    expect(h.manager.stats.expiredInQueue).toBe(1);
    expect(h.shown().map(t => t.message)).not.toContain('Saved');
  });

  it('an alert is not displaced by routine messages', () => {
    const h = harness(DEFAULT_TOAST_LIMITS);
    h.manager.push('🔔 Pick up the kids', { priority: 'alert' });
    for (let i = 0; i < 5; i++) h.manager.push(`Saved ${i}`);
    expect(h.shown()[0].message).toBe('🔔 Pick up the kids');
    expect(h.shown()).toHaveLength(2);
  });

  it('dismissal, pause while pointed at or focused, and resume', () => {
    const h = harness(DEFAULT_TOAST_LIMITS);
    h.manager.push('First');
    h.manager.push('Second');
    h.manager.dismiss(h.shown()[0].id);
    expect(h.shown().map(t => t.message)).toEqual(['Second']);
    const id = h.shown()[0].id;
    h.manager.pause(id);
    h.advance(TOAST_DURATION_MS.routine * 3);
    expect(h.shown().map(t => t.message)).toEqual(['Second']);
    h.manager.resume(id);
    h.advance(TOAST_DURATION_MS.routine + 1);
    expect(h.shown()).toHaveLength(0);
  });

  it('backgrounding and reopening: overdue notifications are cleared on return, current ones stay', () => {
    const h = harness(DEFAULT_TOAST_LIMITS);
    h.manager.push('Saved');
    completeTask(h, 0);
    h.skip(TOAST_DURATION_MS.routine + 500); // timers held back while in the background
    expect(h.shown()).toHaveLength(2);
    h.manager.sweep(); // visibilitychange → visible
    expect(h.shown().map(t => t.message)).toEqual(['Task completed']);
    expect(h.shown()[0].canUndo).toBe(true);
  });

  it('lifecycle cleanup: dispose clears timers and ignores later events', () => {
    const h = harness();
    completeTask(h, 0);
    h.manager.dispose();
    expect(h.shown()).toHaveLength(0);
    h.manager.push('After dispose');
    expect(h.shown()).toHaveLength(0);
  });
});
