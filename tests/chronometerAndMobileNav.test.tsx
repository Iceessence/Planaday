import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelNativeChronometerNotification,
  emitStopwatchCommand,
  getAllLiveStopwatches,
  hasNativeChronometerPlugin,
  setLiveExtraStopwatches,
  setLiveStopwatchSnapshot,
  subscribeNativeChronometerActions,
  subscribeStopwatchCommands,
  upsertNativeChronometerNotification,
} from '../src/core/nativeAlarms';
import { resolveMobilePinnedTabs } from '../src/components/Shell/MobileNav';

describe('Native Android Chronometer Notifications & Multi-Stopwatch Support', () => {
  beforeEach(() => {
    setLiveStopwatchSnapshot(null);
    setLiveExtraStopwatches([]);
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('detects native PlanadayChronometer plugin, dispatches chronometer payload & actions, and cancels cleanly', async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ ok: true });
    const cancelSpy = vi.fn().mockResolvedValue({ ok: true });
    const listeners: Array<(evt: { id: string; kind: string; action: string }) => void> = [];
    const addListenerSpy = vi.fn((_name: string, cb: (evt: { id: string; kind: string; action: string }) => void) => {
      listeners.push(cb);
      return Promise.resolve({ remove: vi.fn() });
    });
    const drainSpy = vi.fn().mockResolvedValue({
      actions: [{ id: 'tmr_bg', kind: 'timer', action: 'add_1m' }],
    });

    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayChronometer: {
          upsertChronometer: upsertSpy,
          cancelChronometer: cancelSpy,
          addListener: addListenerSpy,
          drainPendingActions: drainSpy,
        },
      },
    };

    expect(hasNativeChronometerPlugin()).toBe(true);

    const ok = await upsertNativeChronometerNotification({
      id: 'tmr_1',
      kind: 'timer',
      title: 'Deep Focus',
      body: 'Running',
      running: true,
      countDown: true,
      ongoing: true,
      baseEpochMs: Date.now() + 600_000,
      actions: ['pause_resume', 'add_1m', 'stop'],
    });
    expect(ok).toBe(true);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(upsertSpy.mock.calls[0][0].countDown).toBe(true);
    expect(upsertSpy.mock.calls[0][0].actions).toEqual(['pause_resume', 'add_1m', 'stop']);

    const received: Array<{ id: string; action: string }> = [];
    const unsub = subscribeNativeChronometerActions((evt) => {
      received.push({ id: evt.id, action: evt.action });
    });

    // Wait for drainPendingActions microtask
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toContainEqual({ id: 'tmr_bg', action: 'add_1m' });

    // Simulate live lock-screen action press
    listeners.forEach((fn) => fn({ id: 'tmr_1', kind: 'timer', action: 'pause_resume' }));
    expect(received).toContainEqual({ id: 'tmr_1', action: 'pause_resume' });

    await cancelNativeChronometerNotification('tmr_1');
    expect(cancelSpy).toHaveBeenCalledWith({ id: 'tmr_1' });
    unsub();
  });

  it('tracks multiple simultaneous stopwatches and routes lock-screen stopwatch commands', () => {
    setLiveStopwatchSnapshot({
      id: 'primary_stopwatch',
      label: 'Primary Stopwatch',
      running: true,
      startedAtMs: Date.now() - 5000,
      elapsedMsWhenPaused: 0,
      lapCount: 1,
    });
    setLiveExtraStopwatches([
      {
        id: 'sw_lab',
        label: 'Lab Reaction',
        running: true,
        startedAtMs: Date.now() - 12_000,
        elapsedMsWhenPaused: 0,
        lapCount: 2,
      },
      {
        id: 'sw_cook',
        label: 'Sourdough Bulk',
        running: false,
        startedAtMs: null,
        elapsedMsWhenPaused: 45_000,
        lapCount: 0,
      },
    ]);

    const all = getAllLiveStopwatches();
    expect(all.length).toBe(3);
    expect(all.map((s) => s.id)).toEqual(['primary_stopwatch', 'sw_lab', 'sw_cook']);

    const commands: Array<{ id: string; action: string }> = [];
    const unsub = subscribeStopwatchCommands((cmd) => commands.push({ id: cmd.id, action: cmd.action }));
    emitStopwatchCommand('sw_lab', 'lap');
    expect(commands).toEqual([{ id: 'sw_lab', action: 'lap' }]);
    unsub();
  });
});

describe('Expanded Customizable 1–2 Row Mobile Navigation', () => {
  it('supports up to 12 pinned tabs across 2 rows while keeping default 5-tab compatibility', () => {
    const allowed = new Set([
      'calendar', 'today', 'notes', 'tasks', 'chores', 'diary',
      'shared', 'timers', 'shopping', 'pantry', 'smart_home', 'ai_assistant',
    ]);
    const customIds = new Set(['ctab_morning']);
    const twelveRequested = [
      'calendar', 'today', 'notes', 'tasks', 'chores', 'diary',
      'shared', 'timers', 'shopping', 'pantry', 'smart_home', 'custom:ctab_morning',
    ];

    // Default cap preserves backward-compatible 5-tab limit
    expect(resolveMobilePinnedTabs(twelveRequested, allowed, customIds)).toHaveLength(5);

    // 2-row expanded layout supports up to 12 tabs including Custom Tabs!
    const expanded = resolveMobilePinnedTabs(twelveRequested, allowed, customIds, 12);
    expect(expanded).toHaveLength(12);
    expect(expanded).toContain('custom:ctab_morning');
    expect(expanded).toContain('smart_home');
    expect(expanded).toContain('shared');
  });

  it('deduplicates and gracefully filters invalid views while preserving minimum 2 tabs', () => {
    const allowed = new Set(['calendar', 'today', 'tasks']);
    const res = resolveMobilePinnedTabs(['nonexistent_tab', 'tasks', 'tasks'], allowed, new Set(), 8);
    expect(res.length).toBeGreaterThanOrEqual(2);
    expect(new Set(res).size).toBe(res.length);
  });
});
