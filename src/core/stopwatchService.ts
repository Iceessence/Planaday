import { db } from './db';
import { setLiveExtraStopwatches, setLiveStopwatchSnapshot } from './nativeAlarms';
import type { ChronometerNotificationAction } from './types';

export interface StopwatchLap {
  index: number;
  splitMs: number;
  lapMs: number;
}

export interface ExtraStopwatchItem {
  id: string;
  label: string;
  running: boolean;
  startEpochMs: number | null;
  baseMs: number;
  laps: StopwatchLap[];
}

const DEVICE_STOPWATCH_ID = 'device-stopwatches';
export const persistedTimeState = {
  swRunning: false,
  swStartEpochMs: null as number | null,
  swBaseMs: 0,
  swLaps: [] as StopwatchLap[],
  swLastNotifiedStep: 0,
  extraStopwatches: [] as ExtraStopwatchItem[],
  pinnedZones: null as string[] | null,
};

let durableStopwatchSnapshot: string | null = null;
let writesInProgress = 0;

function restartSnapshot(state: typeof persistedTimeState): string {
  return JSON.stringify([state.swRunning, state.swStartEpochMs, state.swBaseMs, state.swLaps, state.extraStopwatches]);
}

const emptyRestartSnapshot = restartSnapshot(persistedTimeState);

async function readSavedStopwatches() {
  return (await db.settings.get(DEVICE_STOPWATCH_ID)) as unknown as { state?: typeof persistedTimeState } | undefined;
}

export function stopwatchRestartState(): 'running' | 'quiet' | 'unknown' {
  const state = persistedTimeState;
  const savedClock = (base: unknown, laps: unknown) => typeof base === 'number' && Number.isFinite(base) && base >= 0 && Array.isArray(laps);
  if (state.swRunning || state.extraStopwatches.some(item => item.running)) return 'running';
  if (writesInProgress || state.swRunning !== false || state.swStartEpochMs !== null
    || !savedClock(state.swBaseMs, state.swLaps)
    || state.extraStopwatches.some(item => item.running !== false || item.startEpochMs !== null || !savedClock(item.baseMs, item.laps))) return 'unknown';
  return durableStopwatchSnapshot === restartSnapshot(state) ? 'quiet' : 'unknown';
}

/** The automatic restart fence calls this inside its settings transaction, after preceding writes finish. */
export async function committedStopwatchRestartState(): Promise<ReturnType<typeof stopwatchRestartState>> {
  const entry = await readSavedStopwatches();
  const live = stopwatchRestartState();
  if (live !== 'quiet') return live;
  const saved = entry === undefined ? emptyRestartSnapshot : entry.state && restartSnapshot(entry.state);
  return saved === restartSnapshot(persistedTimeState) ? 'quiet' : 'unknown';
}

const listeners = new Set<() => void>();
export function subscribeStopwatchState(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publishStopwatches() {
  const state = persistedTimeState;
  setLiveStopwatchSnapshot(state.swRunning || state.swBaseMs || state.swLaps.length ? {
    running: state.swRunning,
    startedAtMs: state.swStartEpochMs === null ? null : state.swStartEpochMs - state.swBaseMs,
    elapsedMsWhenPaused: state.swBaseMs,
    lapCount: state.swLaps.length,
  } : null);
  setLiveExtraStopwatches(state.extraStopwatches.map(item => ({
    id: item.id, label: item.label, running: item.running,
    startedAtMs: item.startEpochMs === null ? null : item.startEpochMs - item.baseMs,
    elapsedMsWhenPaused: item.baseMs, lapCount: item.laps.length,
  })));
  for (const listener of listeners) listener();
}

export async function loadStopwatches(): Promise<void> {
  const entry = await readSavedStopwatches();
  if (entry?.state) Object.assign(persistedTimeState, entry.state);
  durableStopwatchSnapshot = entry === undefined ? emptyRestartSnapshot : entry.state ? restartSnapshot(entry.state) : null;
  publishStopwatches();
}

export async function saveStopwatches(): Promise<unknown> {
  const state = structuredClone(persistedTimeState);
  writesInProgress++;
  try {
    const result = await db.settings.put({ id: DEVICE_STOPWATCH_ID, state } as never);
    durableStopwatchSnapshot = restartSnapshot(state);
    return result;
  } finally {
    writesInProgress--;
  }
}

export async function applyStopwatchCommand(id: string, action: ChronometerNotificationAction, timestamp: number): Promise<void> {
  const state = persistedTimeState;
  const primary = id === 'primary_stopwatch';
  const item = primary ? { running: state.swRunning, startEpochMs: state.swStartEpochMs, baseMs: state.swBaseMs, laps: state.swLaps }
    : state.extraStopwatches.find(stopwatch => stopwatch.id === id);
  if (!item) return;
  const elapsed = item.baseMs + (item.running && item.startEpochMs !== null ? Math.max(0, timestamp - item.startEpochMs) : 0);
  if (action === 'pause_resume') {
    item.running = !item.running;
    item.startEpochMs = item.running ? timestamp : null;
    item.baseMs = elapsed;
  } else if (action === 'lap') {
    const previous = item.laps.at(-1)?.splitMs ?? 0;
    const splitMs = Math.max(previous, elapsed);
    item.laps = [...item.laps, { index: item.laps.length + 1, splitMs, lapMs: splitMs - previous }];
  } else if (action === 'reset' || action === 'stop' || action === 'restart') {
    item.running = action === 'restart';
    item.startEpochMs = item.running ? timestamp : null;
    item.baseMs = 0;
    item.laps = [];
    if (primary) state.swLastNotifiedStep = 0;
  } else {
    return;
  }
  if (primary) {
    state.swRunning = item.running;
    state.swStartEpochMs = item.startEpochMs;
    state.swBaseMs = item.baseMs;
    state.swLaps = item.laps;
  } else {
    state.extraStopwatches = [...state.extraStopwatches];
  }
  await saveStopwatches();
  publishStopwatches();
}
