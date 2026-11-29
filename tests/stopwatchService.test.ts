import { expect, it } from 'vitest';
import { db } from '../src/core/db';
import { applyStopwatchCommand, loadStopwatches, persistedTimeState } from '../src/core/stopwatchService';

it('persists stopwatch commands and lap times independently of Time Suite', async () => {
  await db.settings.clear();
  await applyStopwatchCommand('primary_stopwatch', 'restart', 1000);
  await applyStopwatchCommand('primary_stopwatch', 'lap', 3300);
  await applyStopwatchCommand('primary_stopwatch', 'pause_resume', 4400);
  Object.assign(persistedTimeState, { swBaseMs: 0, swLaps: [] });
  await loadStopwatches();
  expect(persistedTimeState).toMatchObject({
    swBaseMs: 3400, swRunning: false, swStartEpochMs: null,
    swLaps: [{ index: 1, splitMs: 2300, lapMs: 2300 }],
  });
  await applyStopwatchCommand('primary_stopwatch', 'pause_resume', 8000);
  await applyStopwatchCommand('primary_stopwatch', 'lap', 9000);
  expect(persistedTimeState.swLaps.at(-1)).toEqual({ index: 2, splitMs: 4400, lapMs: 2100 });
});
