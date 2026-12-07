// Prompt 2.4.1A1 (Section 12): repeatable measurements of the paths A1 added or changed, next to bench-core.ts.
//
//   notification bursts       ToastManager.push of 1, 5, 20 and 100 completions in one group, then dismissing them
//   rapid completion + undo   completing 1, 5, 20 and 100 tasks as one action against IndexedDB (fake-indexeddb), then
//                             undoing them with performUndoEntries (one transaction, 5.1.8) and, for comparison, with one
//                             performUndo per entry (the only way 5.1.7 could revert them). The entry IDs come from the
//                             undo stack's push events, as the notification manager collects them. Above MAX_UNDO_STEPS
//                             (20) the stack keeps only the newest entries and no notification offers Undo, so 100 tasks
//                             measure completion only and check that bound.
//   alarm pins                withAlarmPin toggling on 100 alarms; describePinnedAlarms for 500 alarms with 100 pins
//   Time Suite bar            composeTimeBar with 100 pinned alarms, 20 timers and 5 stopwatches
//   suggestion placement      placeListbox for 10,000 field positions above a keyboard
//
// IndexedDB is fake-indexeddb in Node, so absolute write times are not device times; compare the two undo paths with
// each other, not with a phone. Prints p50 and p95 in milliseconds as JSON.
// Usage: node node_modules/tsx/dist/cli.mjs scripts/bench-a1.ts [--runs 50] [--out <file>]

import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { composeTimeBar, describePinnedAlarms, normalizeTimeBarPrefs, withAlarmPin, type AlarmPins } from '../src/core/alarmPins';
import { db, getOrInitSettings } from '../src/core/db';
import { placeListbox } from '../src/core/listboxPlacement';
import { MAX_UNDO_STEPS, createRecord, performUndo, performUndoEntries, subscribeUndoStack, updateRecord } from '../src/core/repository';
import { ToastManager } from '../src/core/toastManager';
import type { LifeRecord, TaskPayload } from '../src/core/types';

const args = process.argv.slice(2);
const runs = args.includes('--runs') && Number(args[args.indexOf('--runs') + 1]) > 0 ? Number(args[args.indexOf('--runs') + 1]) : 50;
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const NOW = new Date('2026-12-07T07:30:00');

type Result = { name: string; workload: string; p50: number; p95: number; runs: number; note?: string };

function summarize(name: string, workload: string, samples: number[], note?: string): Result {
  samples.sort((a, b) => a - b);
  const at = (q: number) => Number(samples[Math.min(samples.length - 1, Math.floor(q * samples.length))].toFixed(3));
  return { name, workload, p50: at(0.5), p95: at(0.95), runs: samples.length, ...(note ? { note } : {}) };
}

function measure(name: string, workload: string, fn: () => unknown, count = runs * 4): Result {
  for (let i = 0; i < Math.min(20, count); i += 1) fn();
  const samples: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return summarize(name, workload, samples);
}

const results: Result[] = [];

// --- Notification bursts ---
for (const burst of [1, 5, 20, 100]) {
  let bounded = '';
  results.push(measure('toast burst', `${burst} completions in one group, then dismiss all`, () => {
    const manager = new ToastManager({ setTimer: () => 0, clearTimer: () => undefined });
    for (let i = 0; i < burst; i += 1) {
      manager.push('Task completed', { group: 'task-complete', summary: count => `${count} tasks completed`, canUndo: true, operationId: `op_${i}` });
    }
    const shown = manager.getSnapshot();
    bounded = `${shown.length} shown, ${manager.queuedCount} queued, count ${shown[0]?.count ?? 0}`;
    for (const item of shown) manager.dismiss(item.id);
    manager.dispose();
  }));
  results[results.length - 1].note = bounded;
}

// --- Rapid completion and undo (IndexedDB) ---
async function resetDb() {
  await db.records.clear();
  await db.undoStack.clear();
  await db.redoStack.clear();
  await db.outbox.clear();
  await db.settings.clear();
  await db.settings.put({ ...(await getOrInitSettings()), onboardingCompleted: true, operatingMode: 'offline-computer' });
}

async function completeBatch(count: number): Promise<{ ids: string[]; entryIds: string[]; ms: number }> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) ids.push((await createRecord<TaskPayload>('task', `Task ${i}`, { subtasks: [] }, {}, { skipUndo: true })).id);
  const operationId = `op_batch_${count}`;
  const entryIds: string[] = [];
  const unsubscribe = subscribeUndoStack(event => { if (event.kind === 'push' && event.operationId === operationId) entryIds.push(event.entryId); });
  const start = performance.now();
  for (const id of ids) await updateRecord(id, { status: 'done' } as Partial<LifeRecord>, { operationId });
  const ms = performance.now() - start;
  unsubscribe();
  if (entryIds.length !== count) throw new Error(`expected ${count} pushed entries, saw ${entryIds.length}`);
  return { ids, entryIds, ms };
}

for (const count of [1, 5, 20, 100]) {
  const completeMs: number[] = [];
  const batchUndoMs: number[] = [];
  const stepUndoMs: number[] = [];
  const iterations = Math.max(5, Math.round(runs / (count >= 100 ? 10 : count >= 20 ? 4 : 1)));
  const undoable = count <= MAX_UNDO_STEPS;
  for (let i = 0; i < iterations; i += 1) {
    await resetDb();
    const batch = await completeBatch(count);
    completeMs.push(batch.ms);
    if (!undoable) {
      const kept = await db.undoStack.count();
      if (kept !== MAX_UNDO_STEPS) throw new Error(`undo stack kept ${kept} entries, expected ${MAX_UNDO_STEPS}`);
      continue;
    }
    let start = performance.now();
    const result = await performUndoEntries(batch.entryIds, 'bench');
    batchUndoMs.push(performance.now() - start);
    if (!result.ok) throw new Error(`batch undo refused: ${JSON.stringify(result)}`);
    const reverted = await db.records.where('status').equals('done').count();
    if (reverted !== 0) throw new Error(`batch undo left ${reverted} completed`);

    await resetDb();
    const again = await completeBatch(count);
    start = performance.now();
    for (let n = 0; n < count; n += 1) await performUndo();
    stepUndoMs.push(performance.now() - start);
  }
  results.push(summarize('complete tasks', `${count} task(s), one operation`, completeMs,
    undoable ? undefined : `undo stack bounded at ${MAX_UNDO_STEPS} entries; the notification offers no Undo above that`));
  if (!undoable) continue;
  results.push(summarize('batch undo (5.1.8)', `${count} entries, performUndoEntries`, batchUndoMs));
  results.push(summarize('step-by-step undo (5.1.7 path)', `${count} entries, performUndo each`, stepUndoMs));
}

// --- Alarm pins and the Time Suite bar ---
const alarms = Array.from({ length: 500 }, (_, i) => ({
  id: `a_${i}`, type: 'alarm', title: `Alarm ${i}`, status: 'active', deletedAt: null,
  payload: {
    time: `${String(i % 24).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`, profile: 'Workday', enabled: i % 9 !== 0,
    scheduleType: i % 4 ? 'recurring' : 'once', repeatDays: [1, 2, 3, 4, 5], challenge: 'none', volumeRampSec: 15, snoozeMin: 9, maxSnoozes: 3,
  },
})) as unknown as LifeRecord[];
let pins: AlarmPins = {};
for (let i = 0; i < 100; i += 1) pins = withAlarmPin(pins, `a_${i * 5}`, i % 2 ? 'notification' : 'topBar', true, NOW.getTime());

results.push(measure('withAlarmPin', 'toggle each of 100 pinned alarms off and on', () => {
  let next = pins;
  for (let i = 0; i < 100; i += 1) {
    next = withAlarmPin(next, `a_${i * 5}`, 'topBar', false, NOW.getTime() + i);
    next = withAlarmPin(next, `a_${i * 5}`, 'topBar', true, NOW.getTime() + i + 1);
  }
  return next;
}));
results.push(measure('describePinnedAlarms', '500 alarms, 100 pinned', () => describePinnedAlarms(alarms, pins, NOW)));
const pinned = describePinnedAlarms(alarms, pins, NOW);
const prefs = normalizeTimeBarPrefs({});
const timers = Array.from({ length: 20 }, (_, i) => ({ id: `t_${i}`, label: `Timer ${i}`, kind: 'timer', targetEndMs: i % 2 ? NOW.getTime() + i * 60_000 : null, remainingSecWhenPaused: i % 2 ? 0 : 120 }));
const stopwatches = Array.from({ length: 5 }, (_, i) => ({ id: `s_${i}`, label: `Stopwatch ${i}`, running: i % 2 === 0, startedAtMs: NOW.getTime() - 60_000, elapsedMsWhenPaused: 5000 }));
results.push(measure('composeTimeBar', '100 pinned alarms, 20 timers, 5 stopwatches, next alarm', () => composeTimeBar({
  prefs, ringing: null, timers, stopwatches, pinned, nextAlarm: { alarmId: 'a_1', title: 'Alarm 1', nextFireMs: NOW.getTime() + 3_600_000 },
})));
results.push(measure('composeTimeBar (empty)', 'nothing eligible: the bar is removed', () => composeTimeBar({
  prefs: normalizeTimeBarPrefs({ nextAlarm: false }), ringing: null, timers: [], stopwatches: [], pinned: [], nextAlarm: null,
})));

// --- Suggestion list placement ---
results.push(measure('placeListbox', '10,000 field positions, keyboard covering 42 %', () => {
  let total = 0;
  for (let i = 0; i < 10_000; i += 1) {
    const top = (i * 37) % 500;
    total += placeListbox({ top, bottom: top + 44 }, { top: 0, bottom: 531 }).maxHeight;
  }
  return total;
}));

const report = { measuredAt: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, results };
const text = JSON.stringify(report, null, 2);
if (out) writeFileSync(out, `${text}\n`);
console.log(text);
