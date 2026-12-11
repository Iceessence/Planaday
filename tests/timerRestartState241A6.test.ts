import { describe, expect, it } from 'vitest';
import { db } from '../src/core/db';
import { applyStopwatchCommand, committedStopwatchRestartState, loadStopwatches, persistedTimeState, saveStopwatches, stopwatchRestartState } from '../src/core/stopwatchService';
import { timerRestartState } from '../src/core/timerRestartState';
import type { LifeRecord } from '../src/core/types';

const timer = (targetEndMs: unknown, remainingSecWhenPaused: unknown, status = 'active', kind = 'countdown') => ({
  type: 'timer', status, payload: { targetEndMs, remainingSecWhenPaused, kind },
} as LifeRecord);

describe('D-A5-012 activity classification', () => {
  it('distinguishes a saved pause from ticking or completed records', () => {
    expect(timerRestartState([timer(null, 3600), timer(9000, 0, 'done'), timer(9000, 0), timer(1000, 0, 'active', 'stopwatch')]))
      .toEqual({ running: 2, unknown: false });
  });

  it('fails closed for unread or incomplete timing activity', () => {
    expect(timerRestartState(undefined)).toEqual({ running: 0, unknown: true });
    expect(timerRestartState([timer(undefined, 3600), timer(null, NaN), timer(Infinity, 0)])).toEqual({ running: 0, unknown: true });
  });

  it('keeps an unsaved lap or pause protected and allows only the durable paused snapshot', async () => {
    await db.settings.clear();
    await loadStopwatches();
    expect(await committedStopwatchRestartState()).toBe('quiet');
    await applyStopwatchCommand('primary_stopwatch', 'restart', 1_000);
    expect(stopwatchRestartState()).toBe('running');
    await applyStopwatchCommand('primary_stopwatch', 'lap', 2_000);
    await applyStopwatchCommand('primary_stopwatch', 'pause_resume', 3_000);
    expect(stopwatchRestartState()).toBe('quiet');
    expect(await committedStopwatchRestartState()).toBe('quiet');
    persistedTimeState.swLaps = [...persistedTimeState.swLaps, { index: 2, splitMs: 2_000, lapMs: 1_000 }];
    expect(stopwatchRestartState()).toBe('unknown');
    const write = saveStopwatches();
    expect(stopwatchRestartState()).toBe('unknown');
    await write;
    expect(stopwatchRestartState()).toBe('quiet');
    persistedTimeState.swLaps = [];
    await loadStopwatches();
    expect(persistedTimeState.swRunning).toBe(false);
    expect(persistedTimeState.swBaseMs).toBe(2_000);
    expect(persistedTimeState.swLaps).toEqual([{ index: 1, splitMs: 1_000, lapMs: 1_000 }, { index: 2, splitMs: 2_000, lapMs: 1_000 }]);
  });

  it('checks the physical stopwatch row and holds a live paused lap when that row is deleted', async () => {
    await applyStopwatchCommand('primary_stopwatch', 'restart', 1_000);
    await applyStopwatchCommand('primary_stopwatch', 'lap', 2_000);
    await applyStopwatchCommand('primary_stopwatch', 'pause_resume', 3_000);
    expect(await db.transaction('rw', db.settings, committedStopwatchRestartState)).toBe('quiet');
    await db.settings.delete('device-stopwatches');
    expect(stopwatchRestartState()).toBe('quiet');
    expect(await db.transaction('rw', db.settings, committedStopwatchRestartState)).toBe('unknown');
    await loadStopwatches();
    expect(stopwatchRestartState()).toBe('unknown');
    expect(persistedTimeState.swLaps).toHaveLength(1);
  });
});
