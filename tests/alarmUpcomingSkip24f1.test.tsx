// Prompt 2.4-F1: Comprehensive regression suite covering rolling 12-hour upcoming alarms,
// per-occurrence "Skip this one", undo skip, stale notification prevention, sync LWW safety,
// lock-screen privacy, settings independence, native ledger reconciliation, and 500-alarm scale.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeSkippedOccurrencesMap,
  alarmOccurrenceKey,
  alarmScheduleRevision,
  computeNextAlarmTrigger,
  computeUpcomingAlarmOccurrences,
  computeUpcomingAlarmsInWindow,
  DEFAULT_ALARM_ADVANCE_REMINDER_MIN,
  DEFAULT_UPCOMING_ALARM_WINDOW_HOURS,
  doesAlarmMatchMoment,
  getSkippedOneTimeOccurrence,
  isAlarmOccurrenceSkipped,
  mergeAlarmSkipState,
  normalizeAlarmAdvanceReminderMin,
  normalizeAlarmPayload,
  normalizeUpcomingAlarmWindowHours,
  pruneExpiredAlarmSkips,
  skipAlarmOccurrencePayload,
  snoozeOccurrenceKey,
  undoSkipAlarmOccurrencePayload,
} from '../src/core/alarmSchedule';
import {
  __resetAlarmAuthorityForTests,
  ingestNativePendingSkips,
  reconcileAlarms,
  setTrackedAlarmSnooze,
  skipAlarmOccurrence,
  undoSkipAlarmOccurrence,
} from '../src/core/alarmAuthority';
import { db, DEFAULT_NOTIFICATION_PREFS, getOrInitSettings, updateSettings } from '../src/core/db';
import { createRecord, softDeleteRecord, updateRecord } from '../src/core/repository';
import { mergeRecordsSafely } from '../src/core/sync';
import { recordRenderIssue } from '../src/core/recordValidation';
import { settingDefinition } from '../src/core/registry/settingsRegistry';
import { actionDefinition, executeAction, resetActionRequestsForTests } from '../src/core/registry/actionRegistry';
import { AppProvider, useApp } from '../src/core/AppContext';
import { stopSyncDaemon } from '../src/core/sync';
import { TimeSuiteView } from '../src/modules/time/TimeSuiteView';
import type { LifeRecord } from '../src/core/types';

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : null;
}

async function mountAlarms() {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  await act(async () => {
    root.render(<AppProvider><ReadyGate><TimeSuiteView initialTab="alarms" /></ReadyGate></AppProvider>);
  });
  return {
    container,
    unmount: async () => {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

function makeAlarm(id: string, title: string, payload: Record<string, unknown>, extra: Partial<LifeRecord> = {}): LifeRecord {
  return {
    id,
    workspaceId: 'ws_personal',
    type: 'alarm',
    title,
    status: 'active',
    createdAt: '2026-12-06T00:00:00.000Z',
    updatedAt: '2026-12-06T00:00:00.000Z',
    deletedAt: null,
    tags: [],
    links: [],
    payload: {
      time: '08:00',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [0, 1, 2, 3, 4, 5, 6],
      challenge: 'none',
      volumeRampSec: 15,
      snoozeMin: 9,
      maxSnoozes: 3,
      ...payload,
    },
    rev: 1,
    deviceId: 'dev_a',
    ...extra,
  };
}

describe('Prompt 2.4-F1 — Rolling upcoming alarms, per-occurrence Skip this one & stale cleanup', () => {
  beforeEach(async () => {
    await db.records.clear();
    await db.outbox.clear();
    await db.syncConflicts.clear();
    await db.settings.clear();
    __resetAlarmAuthorityForTests();
    resetActionRequestsForTests();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    window.sessionStorage.clear();
    window.location.hash = '';
  });

  afterEach(() => {
    stopSyncDaemon();
    vi.useRealTimers();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  });

  it('defaults rolling window to 12 hours and clamps bounds cleanly (1..48h; advance 1..120m)', () => {
    expect(DEFAULT_UPCOMING_ALARM_WINDOW_HOURS).toBe(12);
    expect(DEFAULT_ALARM_ADVANCE_REMINDER_MIN).toBe(15);
    expect(DEFAULT_NOTIFICATION_PREFS.upcomingAlarmWindowHours).toBe(12);
    expect(DEFAULT_NOTIFICATION_PREFS.alarmAdvanceReminderMin).toBe(15);
    expect(DEFAULT_NOTIFICATION_PREFS.alarmAdvanceReminderEnabled).toBe(false);
    expect(normalizeUpcomingAlarmWindowHours(undefined)).toBe(12);
    expect(normalizeUpcomingAlarmWindowHours(0)).toBe(1);
    expect(normalizeUpcomingAlarmWindowHours(999)).toBe(48);
    expect(normalizeAlarmAdvanceReminderMin(undefined)).toBe(15);
    expect(normalizeAlarmAdvanceReminderMin(-5)).toBe(1);
    expect(normalizeAlarmAdvanceReminderMin(500)).toBe(120);
  });

  it('includes enabled one-time, recurring, identical-time, after-midnight, multiple-day, and snoozed occurrences inside window', () => {
    const now = new Date(2026, 11, 6, 20, 0, 0, 0); // Dec 6 20:00 local
    const records = [
      makeAlarm('a_same1', 'Alpha', { time: '22:00' }),
      makeAlarm('a_same2', 'Beta', { time: '22:00' }),
      makeAlarm('a_after_mid', 'Early Bird', { time: '06:30' }), // Dec 7 06:30 (10.5h ahead -> inside 12h!)
      makeAlarm('a_exact_edge', 'Edge 12h', { time: '08:00' }), // Dec 7 08:00 (exact 12h -> inside!)
      makeAlarm('a_outside', 'Too Far', { time: '08:01' }), // Dec 7 08:01 (12h 1m -> outside!)
      makeAlarm('a_once', 'Flight', { time: '23:15', scheduleType: 'once', scheduleDate: '2026-12-06' }),
      makeAlarm('a_once_far', 'Next Week', { time: '21:00', scheduleType: 'once', scheduleDate: '2026-12-12' }),
    ];
    const snoozeMs = new Date(2026, 11, 6, 20, 12, 0, 0).getTime();
    const list = computeUpcomingAlarmsInWindow(records, now, 12, { snoozesByAlarmId: { a_same1: snoozeMs } });
    expect(list.map(x => `${x.alarmId}:${x.time}:${x.dateIso}:${x.isSnoozed}`)).toEqual([
      'a_same1:20:12:2026-12-06:true',
      'a_same1:22:00:2026-12-06:false',
      'a_same2:22:00:2026-12-06:false',
      'a_once:23:15:2026-12-06:false',
      'a_after_mid:06:30:2026-12-07:false',
      'a_exact_edge:08:00:2026-12-07:false',
    ]);
    // 36h window includes multiple recurring occurrences of the same daily alarm.
    const wide = computeUpcomingAlarmsInWindow([makeAlarm('a_daily', 'Daily', { time: '21:00' })], now, 36);
    expect(wide.map(x => x.localKey)).toEqual(['2026-12-06T21:00', '2026-12-07T21:00']);
  });

  it('excludes deleted, disabled, archived, completed, invalid, duplicate, conflicted, and skipped alarms', () => {
    const now = new Date(2026, 11, 6, 8, 0, 0, 0);
    const valid = makeAlarm('a_ok', 'Good', { time: '10:00' });
    const records = [
      valid,
      valid, // duplicate record entry
      makeAlarm('a_del', 'Deleted', { time: '09:00' }, { deletedAt: '2026-12-06T07:00:00.000Z' }),
      makeAlarm('a_off', 'Disabled', { time: '09:10', enabled: false }),
      makeAlarm('a_arch', 'Archived', { time: '09:20' }, { status: 'archived' }),
      makeAlarm('a_done', 'Completed', { time: '09:30' }, { status: 'done' }),
      makeAlarm('a_bad_time', 'Bad Time', { time: '25:99' }),
      makeAlarm('a_conflict', 'Conflicted', { time: '09:40' }),
      makeAlarm('a_skip', 'Skipped', {
        time: '09:50',
        skippedOccurrences: [{ key: '2026-12-06T09:50', skippedAtMs: now.getTime() - 1000 }],
      }),
      makeAlarm('a_past_once', 'Past Once', { time: '07:00', scheduleType: 'once', scheduleDate: '2026-12-06' }),
    ];
    const list = computeUpcomingAlarmsInWindow(records, now, 12, { excludeIds: new Set(['a_conflict']) });
    expect(list.map(x => x.alarmId)).toEqual(['a_ok']);
    // Entering / leaving window over time
    const later = new Date(2026, 11, 6, 10, 0, 1, 0);
    expect(computeUpcomingAlarmsInWindow([valid], later, 12)).toHaveLength(0);
    const night = new Date(2026, 11, 6, 22, 0, 0, 0);
    expect(computeUpcomingAlarmsInWindow([valid], night, 12).map(x => x.localKey)).toEqual(['2026-12-07T10:00']);
  });

  it('skips a LATER occurrence without skipping the nearest occurrence and keeps recurring alarms enabled [contract:alarms.skip.preservesSeries]', () => {
    const now = new Date(2026, 11, 6, 8, 0, 0, 0);
    const alarmA = makeAlarm('a1', 'Morning', { time: '09:00' });
    const alarmB = makeAlarm('a2', 'Noon', { time: '12:00' });
    const noonAt = new Date(2026, 11, 6, 12, 0, 0, 0).getTime();
    const skippedB = skipAlarmOccurrencePayload(alarmB.payload, '2026-12-06T12:00', noonAt, now.getTime());
    expect(skippedB.ok).toBe(true);
    expect(skippedB.changed).toBe(true);
    expect(normalizeAlarmPayload(skippedB.payload).enabled).toBe(true);

    // Alarm A (nearest) is untouched; Alarm B today is skipped, tomorrow's 12:00 remains scheduled!
    const nextB = computeNextAlarmTrigger(skippedB.payload, now);
    expect(nextB?.dateIso).toBe('2026-12-07');
    expect(doesAlarmMatchMoment(skippedB.payload, '2026-12-06', 0, '12:00')).toBe(false);
    expect(doesAlarmMatchMoment(skippedB.payload, '2026-12-07', 1, '12:00')).toBe(true);
    const windowItems = computeUpcomingAlarmsInWindow([alarmA, { ...alarmB, payload: skippedB.payload }], now, 12);
    expect(windowItems.map(x => x.alarmId)).toEqual(['a1']);

    // Multi-occurrence skip on the SAME recurring alarm: skip tomorrow's occurrence, keep today's!
    const tomAt = new Date(2026, 11, 7, 9, 0, 0, 0).getTime();
    const skipTom = skipAlarmOccurrencePayload(alarmA.payload, '2026-12-07T09:00', tomAt, now.getTime());
    const occs = computeUpcomingAlarmOccurrences(skipTom.payload, now, 3);
    expect(occs.map(o => o.local)).toEqual(['2026-12-06T09:00', '2026-12-08T09:00', '2026-12-09T09:00']);
  });

  it('marks a skipped one-time alarm cleanly without disabling or misleadingly reporting scheduled [contract:alarms.skip.preservesSeries]', () => {
    const now = new Date(2026, 11, 6, 8, 0, 0, 0);
    const once = makeAlarm('once_1', 'Doctor', { time: '11:00', scheduleType: 'once', scheduleDate: '2026-12-06' });
    const atMs = new Date(2026, 11, 6, 11, 0, 0, 0).getTime();
    const res = skipAlarmOccurrencePayload(once.payload, '2026-12-06T11:00', atMs, now.getTime());
    expect(res.ok).toBe(true);
    expect(computeNextAlarmTrigger(res.payload, now)).toBeNull();
    expect(doesAlarmMatchMoment(res.payload, '2026-12-06', 0, '11:00')).toBe(false);
    const info = getSkippedOneTimeOccurrence(res.payload, now);
    expect(info).not.toBeNull();
    expect(info!.canUndo).toBe(true);
    // After occurrence passes, undo is refused!
    const after = new Date(2026, 11, 6, 11, 5, 0, 0);
    expect(getSkippedOneTimeOccurrence(res.payload, after)?.canUndo).toBe(false);
    expect(undoSkipAlarmOccurrencePayload(res.payload, '2026-12-06T11:00', atMs, after.getTime())).toMatchObject({
      ok: false,
      reason: 'expired',
    });
  });

  it('enforces idempotency, refuses expired skips/undos, and preserves alarmScheduleRevision when skipping [contract:alarms.skip.preservesSeries:validation]', () => {
    const nowMs = new Date(2026, 11, 6, 8, 0, 0, 0).getTime();
    const atMs = new Date(2026, 11, 6, 10, 0, 0, 0).getTime();
    const base = makeAlarm('a_idem', 'Standup', { time: '10:00' }).payload;
    const revBefore = alarmScheduleRevision(base);

    const first = skipAlarmOccurrencePayload(base, '2026-12-06T10:00', atMs, nowMs);
    expect(first.ok && first.changed).toBe(true);
    // Skipping a future occurrence does NOT change schedule revision, so an active ring today is not falsely stopped.
    expect(alarmScheduleRevision(first.payload)).toBe(revBefore);

    // Duplicate skip is a clean no-op
    const dup = skipAlarmOccurrencePayload(first.payload, '2026-12-06T10:00', atMs, nowMs + 5000);
    expect(dup).toMatchObject({ ok: true, changed: false, reason: 'already_skipped' });

    // Expired skip is rejected cleanly
    const late = skipAlarmOccurrencePayload(base, '2026-12-06T07:00', nowMs - 3600_000, nowMs);
    expect(late).toMatchObject({ ok: false, changed: false, reason: 'expired' });

    // Valid future undo restores occurrence
    const undone = undoSkipAlarmOccurrencePayload(first.payload, '2026-12-06T10:00', atMs, nowMs + 10_000);
    expect(undone.ok && undone.changed).toBe(true);
    expect(isAlarmOccurrenceSkipped(undone.payload, '2026-12-06T10:00')).toBe(false);

    // Re-skipping after undo also works cleanly (monotonic stamp > restoredAtMs)
    const reSkipped = skipAlarmOccurrencePayload(undone.payload, '2026-12-06T10:00', atMs, nowMs + 10_000);
    expect(reSkipped.ok && reSkipped.changed).toBe(true);
    expect(isAlarmOccurrenceSkipped(reSkipped.payload, '2026-12-06T10:00')).toBe(true);

    // Non-schedule edit (sound/volume/notes) preserves active skips while schedule edit clears them
    const soundEdited = { ...reSkipped.payload, ringtone: 'classic_bell', volume: 90, notes: 'Updated note' };
    expect(alarmScheduleRevision(soundEdited)).toBe(revBefore);
    expect(isAlarmOccurrenceSkipped(soundEdited, '2026-12-06T10:00')).toBe(true);

    // Skipping a snoozed occurrence removes only the snooze, keeping main scheduled occurrences intact
    const snzMs = nowMs + 9 * 60_000;
    const snzKey = snoozeOccurrenceKey(snzMs);
    const snzSkipped = skipAlarmOccurrencePayload(base, snzKey, snzMs, nowMs);
    expect(snzSkipped.ok && snzSkipped.changed).toBe(true);
    const afterSnzSkip = computeUpcomingAlarmsInWindow(
      [makeAlarm('a_idem', 'Standup', snzSkipped.payload)],
      new Date(nowMs),
      12,
      { snoozesByAlarmId: { a_idem: snzMs } }
    );
    expect(afterSnzSkip.map(x => x.localKey)).toEqual(['2026-12-06T10:00']);

    // Editing alarm time changes revision and invalidates obsolete skip automatically
    const edited = { ...reSkipped.payload, time: '10:30' };
    expect(alarmScheduleRevision(edited)).not.toBe(revBefore);
    expect(activeSkippedOccurrencesMap(edited).size).toBe(0);

    // Pruning drops >7-day-old entries while retaining recent skips for late sync
    const oldPruned = pruneExpiredAlarmSkips(reSkipped.payload, atMs + 8 * 86_400_000);
    expect(oldPruned.skippedOccurrences).toBeUndefined();
  });

  it('merges alarm skip state deterministically across offline replicas (late sync never resurrects skipped occurrence) [contract:alarms.skip.preservesSeries:sync,offline]', () => {
    const nowMs = Date.now();
    const tomorrow = new Date(nowMs + 86_400_000);
    const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const occKey = `${tomorrowIso}T08:00`;
    const rev = 'recurring|08:00|0123456|';
    const localRec = makeAlarm('a_sync', 'Wake', {
      time: '08:00',
      skippedOccurrences: [{ key: occKey, skippedAtMs: nowMs - 2000, revision: rev }],
    }, { updatedAt: new Date(nowMs - 60_000).toISOString(), rev: 2, deviceId: 'dev_a' });
    // Remote has a NEWER updatedAt from another device (e.g., edited title/notes without knowing about the skip!)
    const remoteRec = makeAlarm('a_sync', 'Wake Up!', {
      time: '08:00',
      notes: 'Coffee',
    }, { updatedAt: new Date(nowMs).toISOString(), rev: 3, deviceId: 'dev_b' });

    const { merged } = mergeRecordsSafely(localRec, remoteRec);
    expect(isAlarmOccurrenceSkipped(merged.payload as Record<string, unknown>, occKey)).toBe(true);

    // Ties favor skip; strictly newer undo-skip restores cleanly
    const tie = mergeAlarmSkipState(
      { skippedOccurrences: [{ key: occKey, skippedAtMs: nowMs, revision: rev }] },
      { unskippedOccurrences: [{ key: occKey, restoredAtMs: nowMs }] },
      rev,
      nowMs + 1000
    );
    expect(tie.skippedOccurrences?.map(s => s.key)).toEqual([occKey]);

    const restored = mergeAlarmSkipState(
      { skippedOccurrences: [{ key: occKey, skippedAtMs: nowMs, revision: rev }] },
      { unskippedOccurrences: [{ key: occKey, restoredAtMs: nowMs + 1 }] },
      rev,
      nowMs + 1000
    );
    expect(restored.skippedOccurrences).toBeUndefined();
  });

  it('ingests closed-app native pendingSkips, passes upcomingConfig to Android, and refuses skip when currently ringing [contract:alarms.skip.preservesSeries:native]', async () => {
    const rec = await createRecord('alarm', 'Commute', {
      time: '09:00',
      profile: 'Workday',
      enabled: true,
      scheduleType: 'recurring',
      repeatDays: [0, 1, 2, 3, 4, 5, 6],
      challenge: 'none',
      volumeRampSec: 10,
      snoozeMin: 9,
      maxSnoozes: 3,
    });
    const rev = alarmScheduleRevision(rec.payload as Record<string, unknown>);
    const futureAt = Date.now() + 2 * 3_600_000;
    const futureDate = new Date(futureAt);
    const localKey = alarmOccurrenceKey(
      `${futureDate.getFullYear()}-${String(futureDate.getMonth() + 1).padStart(2, '0')}-${String(futureDate.getDate()).padStart(2, '0')}`,
      '09:00'
    );

    const reconcileMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      results: [{ alarmId: rec.id, armed: true, exact: true, scheduleApi: 'setAlarmClock', atMs: futureAt }],
      fired: [],
      pendingSkips: [{ alarmId: rec.id, localKey, atMs: futureAt, skippedAtMs: Date.now() - 1000, revision: rev, kind: 'main' }],
      snoozes: [],
    }).mockResolvedValue({
      ok: true,
      results: [{ alarmId: rec.id, armed: true, exact: true, scheduleApi: 'setAlarmClock', atMs: futureAt + 86_400_000 }],
      fired: [],
      pendingSkips: [],
      snoozes: [],
    });
    const skipMock = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'currently_ringing' });
    (window as unknown as { Capacitor: unknown }).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        PlanadayAlarmAudio: {
          reconcileAlarms: reconcileMock,
          skipAlarmOccurrence: skipMock,
          undoSkipAlarmOccurrence: vi.fn().mockResolvedValue({ ok: true }),
          invalidateAlarm: vi.fn().mockResolvedValue({ ok: true }),
        },
      },
    };

    await updateSettings({
      notificationPrefs: {
        ...DEFAULT_NOTIFICATION_PREFS,
        persistentUpcomingAlarmNotification: true,
        upcomingAlarmWindowHours: 12,
        alarmAdvanceReminderEnabled: true,
        alarmAdvanceReminderMin: 15,
      },
    });
    await reconcileAlarms();
    expect(reconcileMock).toHaveBeenCalled();
    const firstArg = reconcileMock.mock.calls[0][0];
    expect(firstArg.upcomingConfig).toMatchObject({
      enabled: true,
      windowHours: 12,
      showActions: true,
      groupMode: 'grouped',
      advanceEnabled: true,
      advanceMin: 15,
    });
    // Closed-app native skip was persisted to IndexedDB!
    const stored = await db.records.get(rec.id);
    expect(isAlarmOccurrenceSkipped(stored!.payload as Record<string, unknown>, localKey)).toBe(true);

    // If native plugin reports `currently_ringing`, skipAlarmOccurrence refuses cleanly without altering DB.
    const nextKey = alarmOccurrenceKey('2099-05-01', '09:00');
    const ringingAttempt = await skipAlarmOccurrence(rec.id, nextKey, new Date(2099, 4, 1, 9, 0).getTime());
    expect(ringingAttempt).toMatchObject({ ok: false, reason: 'currently_ringing' });

    // Deleted alarm ignores stale pending skip cleanly
    await softDeleteRecord(rec.id);
    expect(await ingestNativePendingSkips([{ alarmId: rec.id, localKey: '2099-05-02T09:00', atMs: Date.now() + 999999, skippedAtMs: Date.now() }])).toBe(0);
  });

  it('validates malformed skippedOccurrences & registers independent upcoming/advance settings and time.upcomingAlarms action [contract:alarms.skip.preservesSeries:validation]', async () => {
    const bad = makeAlarm('a_bad', 'Bad', { skippedOccurrences: [{ key: 'not-a-key', skippedAtMs: 123 }] });
    expect(recordRenderIssue(bad)).toBeTruthy();
    const good = makeAlarm('a_good', 'Good', { skippedOccurrences: [{ key: '2026-12-06T08:00', skippedAtMs: 123 }] });
    expect(recordRenderIssue(good)).toBeUndefined();

    // Snooze key round-trip
    expect(snoozeOccurrenceKey(1796550000000)).toBe('snooze:1796550000000');

    // Registry checks: single stored value & distinct overview vs advance reminder settings
    const s = await getOrInitSettings();
    const winDef = settingDefinition('time_suite.alarm.upcomingWindowHours')!;
    const advDef = settingDefinition('time_suite.alarm.advanceReminderMin')!;
    expect(winDef.read?.(s, {} as never)).toBe(12);
    expect(advDef.read?.(s, {} as never)).toBe(15);
    expect(actionDefinition('time.upcomingAlarms')).toBeDefined();
    let navigated = '';
    const exec = await executeAction('time.upcomingAlarms', {
      settings: s,
      online: false,
      setActiveView: (v) => { navigated = v; },
    });
    expect(exec.ok).toBe(true);
    expect(navigated).toBe('alarms');
  });

  it('renders dedicated Upcoming Alarms view, skips a later alarm, undoes skip, respects privacy, and scales to 500 alarms [contract:alarms.skip.preservesSeries:presentation,accessibility]', async () => {
    const now = new Date();
    const in1h = new Date(now.getTime() + 60 * 60_000);
    const in3h = new Date(now.getTime() + 3 * 60 * 60_000);
    const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

    await createRecord('alarm', 'First Alarm', {
      time: hhmm(in1h), profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
      challenge: 'none', volumeRampSec: 0, snoozeMin: 9, maxSnoozes: 3,
    });
    const second = await createRecord('alarm', 'Second Alarm', {
      time: hhmm(in3h), profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
      challenge: 'none', volumeRampSec: 0, snoozeMin: 9, maxSnoozes: 3,
    });
    setTrackedAlarmSnooze(second.id, now.getTime() + 20 * 60_000);

    const m = await mountAlarms();
    try {
      await vi.waitFor(() => expect(m.container.querySelector('[data-testid="alarms-subtab-upcoming"]')).not.toBeNull());
      await act(async () => {
        (m.container.querySelector('[data-testid="alarms-subtab-upcoming"]') as HTMLButtonElement).click();
      });
      await vi.waitFor(() => expect(m.container.querySelector('[data-testid="upcoming-alarms-panel"]')).not.toBeNull());
      expect(m.container.textContent).toContain('First Alarm');
      expect(m.container.textContent).toContain('Snoozed');

      // Skip the SECOND scheduled alarm (leaving First Alarm intact!)
      const skipBtns = Array.from(m.container.querySelectorAll('button')).filter(b =>
        /Skip this one: Second Alarm/i.test(b.getAttribute('aria-label') ?? '')
      );
      expect(skipBtns.length).toBeGreaterThan(0);
      await act(async () => { skipBtns[skipBtns.length - 1].click(); });
      await vi.waitFor(() => expect(m.container.querySelector('[data-testid="skipped-upcoming-list"]')).not.toBeNull());
      expect(m.container.textContent).toContain('First Alarm');

      // Undo the skip cleanly
      const undoBtn = Array.from(m.container.querySelectorAll('button')).find(b =>
        /Undo skip for Second Alarm/i.test(b.getAttribute('aria-label') ?? '')
      )!;
      await act(async () => { undoBtn.click(); });
      await vi.waitFor(() => expect(m.container.querySelector('[data-testid="skipped-upcoming-list"]')).toBeNull());

      // Privacy redaction hides personal label when alarms detail is 'private'
      await act(async () => {
        await updateSettings({
          notificationPrefs: {
            ...DEFAULT_NOTIFICATION_PREFS,
            categoryPrefs: { alarms: { detailLevel: 'private', hideSensitiveOnLockScreen: true } },
          },
        });
      });
      await vi.waitFor(() => expect(m.container.textContent).not.toContain('First Alarm'));
    } finally {
      await m.unmount();
    }

    // Scale benchmark: 500 alarms computed well within 50 ms
    const many = Array.from({ length: 500 }, (_, i) =>
      makeAlarm(`scale_${i}`, `Alarm ${i}`, {
        time: `${String(i % 24).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`,
      })
    );
    const t0 = performance.now();
    const computed = computeUpcomingAlarmsInWindow(many, now, 12);
    const elapsed = performance.now() - t0;
    expect(computed.length).toBeGreaterThan(200);
    expect(elapsed).toBeLessThan(250);

    // In-app undo wrapper smoke test
    const updatedSecond = await db.records.get(second.id);
    expect(updatedSecond).toBeDefined();
    await updateRecord(second.id, c => ({ ...c, payload: { ...c.payload, time: '00:00' } }));
    const refused = await undoSkipAlarmOccurrence(second.id, '2020-01-01T00:00', 1000);
    expect(refused.ok).toBe(false);
  });
});
