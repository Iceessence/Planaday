// Prompt 2.4.1A1 (OWNER-FIX-04 to OWNER-FIX-07): independent alarm pins, native pinned notifications and the
// conditional Time Suite bar.
//
// The pure rules come first (the four-combination matrix, the later change wins, state of each pinned alarm, what the
// bar holds), then the round trip through Android (the test double follows PlanadayAlarmLedger, whose own rules are in
// tests/native/AlarmLedgerTest.java), then the screens: the bar appears only with something in it, and the editor and
// the alarm menu switch each pin on its own.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { ToastStack } from '../src/components/Common/ToastStack';
import { MiniBar } from '../src/components/Shell/MiniBar';
import { AppProvider } from '../src/core/AppContext';
import { __resetAlarmAuthorityForTests, getAlarmDiagnostics, pruneDeletedAlarmPins, reconcileAlarms, startAlarmAuthority } from '../src/core/alarmAuthority';
import { setAlarmPinned, setAlarmPins, patchTimeBarPrefs } from '../src/core/alarmPinStore';
import {
  ALARM_PIN_ACTION_IDS,
  ALARM_PIN_LABELS,
  alarmPinOf,
  applyNativeUnpins,
  composeTimeBar,
  DEFAULT_TIME_BAR_PREFS,
  describePinnedAlarms,
  isAlarmPinned,
  MAX_ALARM_PINS,
  normalizeAlarmPins,
  normalizeTimeBarPrefs,
  parseAlarmRoute,
  pruneAlarmPins,
  requestAlarmOpen,
  takeAlarmOpenRequest,
  withAlarmPin,
  type AlarmPins,
  type PinnedAlarm,
  type TimeBarInput,
} from '../src/core/alarmPins';
import { audioCoordinator } from '../src/core/audioCoordinator';
import { __resetBackNavigationForTests } from '../src/core/backNavigation';
import { db, getDevicePrefs, getOrInitSettings, saveDevicePrefs } from '../src/core/db';
import { createRecord, permanentlyDeleteRecord, restoreFromTrash, softDeleteRecord, updateRecord } from '../src/core/repository';
import { actionDefinition, executeAction } from '../src/core/registry/actionRegistry';
import type { LifeRecord } from '../src/core/types';
import { TimeSuiteView } from '../src/modules/time/TimeSuiteView';
import { FakeAndroidAlarms } from './helpers/fakeAndroidAlarms';

const DAY = 24 * 3600_000;
const clock = (offsetMs: number) => {
  const date = new Date(Date.now() + offsetMs);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const daily = (extra: Record<string, unknown> = {}) => ({
  time: clock(2 * 3600_000), profile: 'Workday', enabled: true, scheduleType: 'recurring', repeatDays: [0, 1, 2, 3, 4, 5, 6],
  scheduleDate: null, ringtone: 'sunrise_harp', volume: 80, vibrate: true, challenge: 'none', volumeRampSec: 0,
  snoozeMin: 9, maxSnoozes: 3, skipNext: false, ...extra,
});
const settle = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
const pinsNow = async () => normalizeAlarmPins((await getDevicePrefs()).alarmPins);

function alarmRecord(id: string, title: string, payload: Record<string, unknown>, extra: Partial<LifeRecord> = {}) {
  return { id, type: 'alarm', title, status: 'active', deletedAt: null, payload, ...extra } as unknown as LifeRecord;
}

// --- Pure rules ---------------------------------------------------------------------------------------------------

describe('two independent pins (OWNER-FIX-04) [contract:alarms.pins.independent]', () => {
  const combos = [
    { notification: false, topBar: false },
    { notification: true, topBar: false },
    { notification: false, topBar: true },
    { notification: true, topBar: true },
  ];

  it.each(combos)('notification %s with top bar: each surface follows only its own switch', (combo) => {
    let pins: AlarmPins = {};
    pins = withAlarmPin(pins, 'a1', 'notification', combo.notification, 1000);
    pins = withAlarmPin(pins, 'a1', 'topBar', combo.topBar, 2000);
    expect(isAlarmPinned(pins, 'a1', 'notification')).toBe(combo.notification);
    expect(isAlarmPinned(pins, 'a1', 'topBar')).toBe(combo.topBar);
    // Neither switch stores nothing at all.
    expect(Object.keys(pins)).toEqual(combo.notification || combo.topBar ? ['a1'] : []);

    const now = new Date();
    const described = describePinnedAlarms([alarmRecord('a1', 'Morning', daily())], pins, now);
    expect(described).toHaveLength(combo.notification || combo.topBar ? 1 : 0);
    if (described[0]) expect(described[0]).toMatchObject({ notification: combo.notification, topBar: combo.topBar, state: 'active' });

    const bar = composeTimeBar({
      prefs: { ...DEFAULT_TIME_BAR_PREFS, nextAlarm: false }, ringing: null, timers: [], stopwatches: [], pinned: described, nextAlarm: null,
    });
    // The bar holds the alarm only when it is pinned to the top bar, whatever the notification switch says.
    expect(bar.visible).toBe(combo.topBar);
    expect(bar.shown.map(item => item.kind)).toEqual(combo.topBar ? ['pinned-alarm'] : []);
  });

  it('switching one surface never changes the other or its time stamp', () => {
    let pins: AlarmPins = {};
    pins = withAlarmPin(pins, 'a1', 'notification', true, 1000);
    pins = withAlarmPin(pins, 'a1', 'topBar', true, 2000);
    const off = withAlarmPin(pins, 'a1', 'notification', false, 3000);
    expect(alarmPinOf(off, 'a1')).toEqual({ notification: false, topBar: true, notificationAtMs: 3000, topBarAtMs: 2000 });
    const both = withAlarmPin(withAlarmPin(off, 'a1', 'notification', true, 4000), 'a1', 'topBar', false, 5000);
    expect(alarmPinOf(both, 'a1')).toEqual({ notification: true, topBar: false, notificationAtMs: 4000, topBarAtMs: 5000 });
    // Setting a switch to the value it already has is not a change.
    expect(withAlarmPin(both, 'a1', 'notification', true, 9000)).toBe(both);
  });

  it('keeps stable action IDs and labels for the registries', () => {
    expect(ALARM_PIN_ACTION_IDS).toEqual({ notification: 'time_suite.alarm.pin.notification', topBar: 'time_suite.alarm.pin.top_bar' });
    expect(ALARM_PIN_LABELS).toEqual({ notification: 'Pin to notifications', topBar: 'Pin to app top bar' });
  });

  it('drops malformed stored pins and caps how many are read', () => {
    const raw: Record<string, unknown> = {
      good: { notification: true, topBar: false, notificationAtMs: 5, topBarAtMs: -3 },
      off: { notification: false, topBar: false },
      junk: 'yes',
      '': { notification: true },
      'bad\u0001id': { topBar: true },
    };
    expect(normalizeAlarmPins(raw)).toEqual({ good: { notification: true, topBar: false, notificationAtMs: 5, topBarAtMs: 0 } });
    expect(normalizeAlarmPins(null)).toEqual({});
    expect(normalizeAlarmPins([1, 2])).toEqual({});
    const many: Record<string, unknown> = {};
    for (let i = 0; i < MAX_ALARM_PINS + 20; i++) many[`a${i}`] = { topBar: true };
    expect(Object.keys(normalizeAlarmPins(many))).toHaveLength(MAX_ALARM_PINS);
  });

  it('an Unpin tapped in a notification changes only the notification switch, and the later change wins', () => {
    let pins: AlarmPins = {};
    pins = withAlarmPin(pins, 'a1', 'notification', true, 1000);
    pins = withAlarmPin(pins, 'a1', 'topBar', true, 1000);
    pins = withAlarmPin(pins, 'a2', 'notification', true, 3000);
    const after = applyNativeUnpins(pins, [{ alarmId: 'a1', atMs: 2000 }, { alarmId: 'a2', atMs: 2000 }, { alarmId: 'gone', atMs: 2000 }]);
    // a1 was pinned before the tap: unpinned from notifications, still in the top bar.
    expect(alarmPinOf(after, 'a1')).toMatchObject({ notification: false, topBar: true });
    // a2 was pinned again after the tap: the later pin stays.
    expect(alarmPinOf(after, 'a2')).toMatchObject({ notification: true });
    expect(after.gone).toBeUndefined();
    expect(applyNativeUnpins(after, [{ alarmId: 'a1', atMs: 9000 }])).toBe(after);
  });

  it('forgets pins of alarms that no longer exist, and keeps the rest untouched', () => {
    let pins: AlarmPins = {};
    pins = withAlarmPin(pins, 'kept', 'topBar', true, 1);
    pins = withAlarmPin(pins, 'deleted', 'notification', true, 1);
    expect(Object.keys(pruneAlarmPins(pins, new Set(['kept'])))).toEqual(['kept']);
    expect(pruneAlarmPins(pins, new Set(['kept', 'deleted']))).toBe(pins);
  });
});

describe('what a pinned alarm shows (OWNER-FIX-04)', () => {
  const both: AlarmPins = {
    rep: { notification: true, topBar: true, notificationAtMs: 1, topBarAtMs: 1 },
    off: { notification: true, topBar: true, notificationAtMs: 1, topBarAtMs: 1 },
    once: { notification: true, topBar: true, notificationAtMs: 1, topBarAtMs: 1 },
    bin: { notification: true, topBar: true, notificationAtMs: 1, topBarAtMs: 1 },
    gone: { notification: true, topBar: true, notificationAtMs: 1, topBarAtMs: 1 },
  };
  const records = () => [
    alarmRecord('rep', 'Repeating', daily()),
    alarmRecord('off', 'Switched off', daily({ enabled: false })),
    alarmRecord('once', 'Finished once', daily({ scheduleType: 'once', enabled: false, completedAtMs: Date.now() - 60_000 })),
    alarmRecord('bin', 'Binned', daily(), { deletedAt: new Date().toISOString() } as Partial<LifeRecord>),
  ];

  it('shows only active alarms, keeps every saved pin, and never shows a deleted one', () => {
    const described = describePinnedAlarms(records(), both, new Date());
    const byId = Object.fromEntries(described.map(item => [item.alarmId, item]));
    expect(byId.rep.state).toBe('active');
    expect(byId.rep.nextFireMs).toBeGreaterThan(Date.now());
    // A switched-off repeating alarm keeps its pins but has nothing to show.
    expect(byId.off).toMatchObject({ state: 'paused', nextFireMs: null, notification: true, topBar: true });
    expect(byId.once).toMatchObject({ state: 'completed', nextFireMs: null });
    expect(byId.bin).toMatchObject({ state: 'trashed', nextFireMs: null });
    expect(byId.gone).toBeUndefined();
    // Active first, then the rest by title.
    expect(described.map(item => item.alarmId)).toEqual(['rep', 'bin', 'once', 'off']);
    const bar = composeTimeBar({ prefs: { ...DEFAULT_TIME_BAR_PREFS, nextAlarm: false }, ringing: null, timers: [], stopwatches: [], pinned: described, nextAlarm: null });
    expect(bar.shown.map(item => item.key)).toEqual(['pin:rep']);
  });

  it('follows the next occurrence after a skip and back after undoing it', () => {
    const now = new Date();
    const pins: AlarmPins = { rep: both.rep };
    const plain = describePinnedAlarms([alarmRecord('rep', 'Repeating', daily())], pins, now)[0];
    const skipped = describePinnedAlarms([alarmRecord('rep', 'Repeating', daily({ skipNext: true }))], pins, now)[0];
    expect(skipped.state).toBe('active');
    expect((skipped.nextFireMs as number) - (plain.nextFireMs as number)).toBe(DAY);
    const undone = describePinnedAlarms([alarmRecord('rep', 'Repeating', daily({ skipNext: false }))], pins, now)[0];
    expect(undone.nextFireMs).toBe(plain.nextFireMs);
  });

  it('a snooze that rings first is what the pin shows', () => {
    const now = new Date();
    const snoozeAt = Date.now() + 9 * 60_000;
    const [item] = describePinnedAlarms([alarmRecord('rep', 'Repeating', daily())], { rep: both.rep }, now, new Map([['rep', snoozeAt]]));
    expect(item).toMatchObject({ state: 'active', snoozed: true, nextFireMs: snoozeAt, dateIso: null });
    // A snooze already past is ignored. "Past" is relative to the `now` given to the function, not to a later clock
    // reading, which on a loaded runner can be more than 1 ms after it (D-A3-003).
    const [later] = describePinnedAlarms([alarmRecord('rep', 'Repeating', daily())], { rep: both.rep }, now, new Map([['rep', now.getTime() - 1]]));
    expect(later.snoozed).toBe(false);
  });

  it('sorts several pinned alarms by their next ring', () => {
    const pins: AlarmPins = {
      late: both.rep, soon: both.rep, mid: both.rep,
    };
    const described = describePinnedAlarms([
      alarmRecord('late', 'Late', daily({ time: clock(5 * 3600_000) })),
      alarmRecord('soon', 'Soon', daily({ time: clock(3600_000) })),
      alarmRecord('mid', 'Mid', daily({ time: clock(3 * 3600_000) })),
    ], pins, new Date());
    expect(described.map(item => item.alarmId)).toEqual(['soon', 'mid', 'late']);
  });
});

describe('what the Time Suite bar holds (OWNER-FIX-06)', () => {
  const pinned = (id: string, nextFireMs: number, extra: Partial<PinnedAlarm> = {}): PinnedAlarm => ({
    alarmId: id, title: id, state: 'active', nextFireMs, dateIso: null, snoozed: false, time: '07:00', recurrence: 'Every day',
    profile: 'Workday', scheduleType: 'recurring', notification: false, topBar: true, ...extra,
  });
  const input = (over: Partial<TimeBarInput> = {}): TimeBarInput => ({
    prefs: { ...DEFAULT_TIME_BAR_PREFS }, ringing: null, timers: [], stopwatches: [], pinned: [], nextAlarm: null, ...over,
  });

  it('is removed entirely when nothing is eligible', () => {
    expect(composeTimeBar(input())).toEqual({ visible: false, shown: [], overflow: [] });
    // A finished timer, a reset stopwatch, an inactive pin and a switched-off next alarm are not eligible.
    const model = composeTimeBar(input({
      prefs: { ...DEFAULT_TIME_BAR_PREFS, nextAlarm: false },
      timers: [{ id: 't', label: 'Tea', kind: 'countdown', targetEndMs: null, remainingSecWhenPaused: 0 }],
      stopwatches: [{ id: 's', label: 'Run', running: false, startedAtMs: null, elapsedMsWhenPaused: 0 }],
      pinned: [pinned('p', 0, { state: 'paused', nextFireMs: null })],
      nextAlarm: { alarmId: 'n', title: 'Next', nextFireMs: Date.now() + 1000 },
    }));
    expect(model.visible).toBe(false);
  });

  it('keeps the automatic next alarm by default, with a switch to turn it off', () => {
    const next = { alarmId: 'n', title: 'Next', nextFireMs: Date.now() + 1000 };
    expect(composeTimeBar(input({ nextAlarm: next })).shown.map(item => item.kind)).toEqual(['next-alarm']);
    expect(DEFAULT_TIME_BAR_PREFS.nextAlarm).toBe(true);
    expect(composeTimeBar(input({ nextAlarm: next, prefs: { ...DEFAULT_TIME_BAR_PREFS, nextAlarm: false } })).visible).toBe(false);
  });

  it('shows the next alarm once when it is also pinned to the top bar', () => {
    const at = Date.now() + 1000;
    const model = composeTimeBar(input({ pinned: [pinned('n', at)], nextAlarm: { alarmId: 'n', title: 'n', nextFireMs: at } }));
    expect(model.shown.map(item => item.key)).toEqual(['pin:n']);
    // Pinned to notifications only, it is still the automatic next alarm in the bar.
    const notificationOnly = composeTimeBar(input({ pinned: [pinned('n', at, { topBar: false, notification: true })], nextAlarm: { alarmId: 'n', title: 'n', nextFireMs: at } }));
    expect(notificationOnly.shown.map(item => item.key)).toEqual(['next:n']);
  });

  it('always shows a ringing alarm first, even with room for one item, and never in the overflow', () => {
    const model = composeTimeBar(input({
      prefs: { ...DEFAULT_TIME_BAR_PREFS, maxVisible: 1, timers: false, stopwatches: false, pinnedAlarms: false, nextAlarm: false },
      ringing: { alarmId: 'r', title: 'Wake' },
    }));
    expect(model.shown.map(item => item.kind)).toEqual(['ringing']);
    const crowded = composeTimeBar(input({
      prefs: { ...DEFAULT_TIME_BAR_PREFS, maxVisible: 1 },
      ringing: { alarmId: 'r', title: 'Wake' },
      pinned: [pinned('r', Date.now() + 1000), pinned('b', Date.now() + 2000), pinned('c', Date.now() + 3000)],
    }));
    expect(crowded.shown.map(item => item.key)).toEqual(['ringing:r', 'pin:b']);
    expect(crowded.overflow.map(item => item.key)).toEqual(['pin:c']);
  });

  it('respects the category switches and the items hidden on this device', () => {
    const timers = [
      { id: 't1', label: 'Tea', kind: 'countdown', targetEndMs: Date.now() + 60_000, remainingSecWhenPaused: 0 },
      { id: 't2', label: 'Paused', kind: 'countdown', targetEndMs: null, remainingSecWhenPaused: 30 },
    ];
    const stopwatches = [{ id: 's1', label: 'Run', running: true, startedAtMs: Date.now() - 5000, elapsedMsWhenPaused: 0 }];
    expect(composeTimeBar(input({ timers, stopwatches })).shown.map(item => item.key)).toEqual(['timer:t1', 'timer:t2', 'stopwatch:s1']);
    expect(composeTimeBar(input({ timers, stopwatches, prefs: { ...DEFAULT_TIME_BAR_PREFS, timers: false } })).shown.map(item => item.key)).toEqual(['stopwatch:s1']);
    expect(composeTimeBar(input({ timers, stopwatches, prefs: { ...DEFAULT_TIME_BAR_PREFS, hiddenItemIds: ['t1', 's1'] } })).shown.map(item => item.key)).toEqual(['timer:t2']);
  });

  it('reads stored bar preferences safely', () => {
    expect(normalizeTimeBarPrefs(undefined)).toEqual(DEFAULT_TIME_BAR_PREFS);
    expect(normalizeTimeBarPrefs({ maxVisible: 99, density: 'huge', nextAlarm: 'no', hiddenItemIds: ['a', 'a', 7] }))
      .toMatchObject({ maxVisible: 8, density: 'auto', nextAlarm: true, hiddenItemIds: ['a'] });
    expect(normalizeTimeBarPrefs({ maxVisible: 0, density: 'compact', nextAlarm: false })).toMatchObject({ maxVisible: 1, density: 'compact', nextAlarm: false });
  });

  it('reads notification routes and hands an open request to the Alarms screen once', () => {
    expect(parseAlarmRoute('alarms:open:abc-1')).toEqual({ kind: 'alarm', alarmId: 'abc-1' });
    expect(parseAlarmRoute('alarms:pinned')).toEqual({ kind: 'pinned' });
    expect(parseAlarmRoute('alarms:open:')).toBeNull();
    expect(parseAlarmRoute('upcoming')).toBeNull();
    requestAlarmOpen({ kind: 'alarm', alarmId: 'x1' });
    expect(takeAlarmOpenRequest()).toEqual({ kind: 'alarm', alarmId: 'x1' });
    expect(takeAlarmOpenRequest()).toBeNull();
  });
});

// --- Through Android ----------------------------------------------------------------------------------------------

describe('pinned notifications on Android (OWNER-FIX-05, OWNER-FIX-07) [contract:alarms.pins.independent:native]', () => {
  let android: FakeAndroidAlarms;

  beforeEach(async () => {
    await Promise.all(db.tables.map(table => table.clear()));
    __resetAlarmAuthorityForTests();
    startAlarmAuthority();
    audioCoordinator.__resetForTests();
    android = new FakeAndroidAlarms();
    android.install();
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true } });
  });

  afterEach(() => {
    android.uninstall();
    __resetAlarmAuthorityForTests();
  });

  it('sends only notification pins of existing alarms, and the shade shows them', async () => {
    const both = await createRecord('alarm', 'Both', daily());
    const barOnly = await createRecord('alarm', 'Bar only', daily());
    await setAlarmPins(both.id, { notification: true, topBar: true });
    await setAlarmPins(barOnly.id, { notification: false, topBar: true });
    // A pin left behind for an alarm this workspace does not have is never sent.
    const prefs = await getDevicePrefs();
    await saveDevicePrefs({ ...prefs, alarmPins: { ...prefs.alarmPins, ghost: { notification: true, topBar: false, notificationAtMs: 1, topBarAtMs: 0 } } });
    await reconcileAlarms();
    expect(android.pinRequests.at(-1)?.map(pin => pin.alarmId)).toEqual([both.id]);
    expect(android.shownPins()).toEqual([both.id]);
    expect(getAlarmDiagnostics()).toMatchObject({ pinnedNotificationsAllowed: true, pinnedNotificationIds: [both.id] });
    expect(await pruneDeletedAlarmPins()).toBe(1);
    expect(Object.keys(await pinsNow()).sort()).toEqual([both.id, barOnly.id].sort());
  });

  it('switching a notification pin reaches Android without touching the alarm', async () => {
    const alarm = await createRecord('alarm', 'Quick', daily());
    await reconcileAlarms();
    const revision = android.registry.get(alarm.id)?.revision;
    await setAlarmPinned(alarm.id, 'notification', true);
    await act(async () => { await settle(80); });
    expect(android.pinned.has(alarm.id)).toBe(true);
    expect(android.shownPins()).toEqual([alarm.id]);
    expect(android.registry.get(alarm.id)?.revision).toBe(revision);
    await setAlarmPinned(alarm.id, 'notification', false);
    await act(async () => { await settle(80); });
    expect(android.pinned.has(alarm.id)).toBe(false);
    expect(android.isArmed(alarm.id)).toBe(true);
  });

  it('unpin, switch off, skip, swipe away and dismiss ringing are five different things', async () => {
    const alarm = await createRecord('alarm', 'Five ways', daily());
    await setAlarmPins(alarm.id, { notification: true, topBar: true });
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([alarm.id]);
    const firstRing = android.nextRingMs(alarm.id);
    const pinsUnchanged = async () => expect(alarmPinOf(await pinsNow(), alarm.id)).toMatchObject({ notification: true, topBar: true });

    // Skip this one: the alarm stays on and pinned, and the pin moves to the following ring; undo brings it back.
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, skipNext: true } }));
    await reconcileAlarms();
    expect(android.nextRingMs(alarm.id) - firstRing).toBe(DAY);
    expect(android.shownPins()).toEqual([alarm.id]);
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: true });
    await pinsUnchanged();
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, skipNext: false } }));
    await reconcileAlarms();
    expect(android.nextRingMs(alarm.id)).toBe(firstRing);
    expect(android.shownPins()).toEqual([alarm.id]);

    // Switch off: the pins are kept, nothing is shown, and switching on again shows it again.
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: false } }));
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([]);
    await pinsUnchanged();
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: true } }));
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([alarm.id]);

    // Dismiss ringing: stopping the sound changes no pin and leaves the notification for the next ring.
    android.activeAlertId = alarm.id;
    await audioCoordinator.stopAlertLoop(alarm.id);
    await pinsUnchanged();
    expect(android.shownPins()).toEqual([alarm.id]);

    // Swipe away: only that ring's notification goes, and it stays away for that ring. The pin and alarm stay.
    expect(android.swipePin(alarm.id)).toBe(true);
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([]);
    await pinsUnchanged();
    expect(android.isArmed(alarm.id)).toBe(true);
    // The following ring shows it again.
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, skipNext: true } }));
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([alarm.id]);
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, skipNext: false } }));
    await reconcileAlarms();

    // Unpin: only the notification pin goes. The alarm, its schedule and the top bar pin are untouched.
    const revision = android.registry.get(alarm.id)?.revision;
    expect(android.tapUnpin(alarm.id)).toBe(true);
    expect(android.shownPins()).toEqual([]);
    await reconcileAlarms();
    await act(async () => { await settle(80); });
    expect(alarmPinOf(await pinsNow(), alarm.id)).toMatchObject({ notification: false, topBar: true });
    expect(android.pinned.has(alarm.id)).toBe(false);
    expect(android.pendingUnpins.size).toBe(0);
    expect(android.isArmed(alarm.id)).toBe(true);
    expect(android.registry.get(alarm.id)?.revision).toBe(revision);
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: true, skipNext: false });
  });

  it('an older Unpin cannot undo a pin switched on again afterwards', async () => {
    const alarm = await createRecord('alarm', 'Again', daily());
    await setAlarmPinned(alarm.id, 'notification', true, 1000);
    await reconcileAlarms();
    android.tapUnpin(alarm.id, 2000);
    // The planner pins it again (later than the tap) before it hears about the tap.
    await setAlarmPinned(alarm.id, 'notification', false, 2500);
    await setAlarmPinned(alarm.id, 'notification', true, 3000);
    await reconcileAlarms();
    await act(async () => { await settle(80); });
    expect(isAlarmPinned(await pinsNow(), alarm.id, 'notification')).toBe(true);
    expect(android.pendingUnpins.size).toBe(0);
    expect(android.shownPins()).toEqual([alarm.id]);
  });

  it('keeps the preference while notifications are blocked and shows it again once allowed', async () => {
    const alarm = await createRecord('alarm', 'Blocked', daily());
    await setAlarmPinned(alarm.id, 'notification', true);
    android.pinNotificationsAllowed = false;
    await reconcileAlarms();
    expect(getAlarmDiagnostics()).toMatchObject({ pinnedNotificationsAllowed: false, pinnedNotificationIds: [] });
    expect(isAlarmPinned(await pinsNow(), alarm.id, 'notification')).toBe(true);
    android.pinNotificationsAllowed = true;
    await reconcileAlarms();
    expect(getAlarmDiagnostics()).toMatchObject({ pinnedNotificationsAllowed: true, pinnedNotificationIds: [alarm.id] });
  });

  it('a binned alarm keeps its pin hidden, a restore brings it back, and a permanent delete forgets it', async () => {
    const alarm = await createRecord('alarm', 'Bin me', daily());
    await setAlarmPins(alarm.id, { notification: true, topBar: true });
    await reconcileAlarms();
    await softDeleteRecord(alarm.id);
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([]);
    expect(isAlarmPinned(await pinsNow(), alarm.id, 'topBar')).toBe(true);
    // A restore from Trash brings the alarm back switched off (an existing safety rule). The pin waits for it.
    await restoreFromTrash(alarm.id);
    await reconcileAlarms();
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: false });
    expect(android.shownPins()).toEqual([]);
    expect(alarmPinOf(await pinsNow(), alarm.id)).toMatchObject({ notification: true, topBar: true });
    await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: true } }));
    await reconcileAlarms();
    expect(android.shownPins()).toEqual([alarm.id]);
    await softDeleteRecord(alarm.id);
    await permanentlyDeleteRecord(alarm.id);
    await act(async () => { await settle(120); });
    expect(await pinsNow()).toEqual({});
    await reconcileAlarms();
    expect(android.pinRequests.at(-1)).toEqual([]);
    expect(android.shownPins()).toEqual([]);
  });

  it('an alarm rewritten by sync or an older client keeps its pins, because pins are not in the record', async () => {
    const alarm = await createRecord('alarm', 'Synced', daily());
    await setAlarmPins(alarm.id, { notification: true, topBar: true });
    const before = (await db.records.get(alarm.id))!;
    expect(JSON.stringify(before)).not.toContain('pin');
    // An older client writes the whole record back without knowing about pins.
    await db.records.put({ ...before, title: 'Synced (renamed elsewhere)', rev: before.rev + 5 });
    await reconcileAlarms();
    expect(alarmPinOf(await pinsNow(), alarm.id)).toMatchObject({ notification: true, topBar: true });
    expect(android.shownPins()).toEqual([alarm.id]);
  });
});

// --- Screens ------------------------------------------------------------------------------------------------------

describe('the Time Suite bar and the pin switches on screen [contract:alarms.pins.independent:presentation,persistence]', () => {
  let android: FakeAndroidAlarms;
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  const dialogProto = HTMLDialogElement.prototype;
  const original = { showModal: dialogProto.showModal, close: dialogProto.close };

  beforeEach(async () => {
    dialogProto.showModal = function () { this.open = true; };
    dialogProto.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
    await Promise.all(db.tables.map(table => table.clear()));
    __resetAlarmAuthorityForTests();
    startAlarmAuthority();
    android = new FakeAndroidAlarms();
    android.install();
    const settings = await getOrInitSettings();
    await db.settings.put({ ...settings, onboardingCompleted: true, notificationsEnabled: true,
      notificationPrefs: { ...settings.notificationPrefs, enabled: true, notifyAlarms: true } });
  });

  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    root = null;
    host?.remove();
    host = null;
    android.uninstall();
    __resetAlarmAuthorityForTests();
    dialogProto.showModal = original.showModal;
    dialogProto.close = original.close;
  });

  const mount = async (node: React.ReactNode) => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    await act(async () => { root!.render(<AppProvider>{node}</AppProvider>); });
    await act(async () => { await settle(300); });
    return host;
  };
  const bar = () => document.querySelector<HTMLElement>('.dp-minibar');

  it('renders nothing with nothing eligible, and appears and goes with its items', async () => {
    await mount(<MiniBar />);
    expect(bar()).toBeNull();
    expect(document.querySelector('[aria-label="Time Suite bar"]')).toBeNull();

    // The automatic next alarm (on by default) brings the bar.
    const alarm = await createRecord('alarm', 'Morning run', daily());
    await act(async () => { await settle(200); });
    expect(bar()?.querySelector(`[aria-label^="Next alarm: Morning run"]`)).not.toBeNull();

    // Switching the next alarm off with nothing pinned removes the bar completely.
    await act(async () => { await patchTimeBarPrefs({ nextAlarm: false }); await settle(120); });
    expect(bar()).toBeNull();

    // Pinning it to the app top bar brings it back as a pinned chip; pinning to notifications alone does not.
    await act(async () => { await setAlarmPinned(alarm.id, 'notification', true); await settle(120); });
    expect(bar()).toBeNull();
    await act(async () => { await setAlarmPinned(alarm.id, 'topBar', true); await settle(120); });
    expect(bar()?.querySelector('[aria-label^="Open pinned alarm Morning run"]')).not.toBeNull();

    // Unpinning from the bar leaves the notification pin and the alarm alone, and the empty bar goes.
    const unpin = bar()!.querySelector<HTMLButtonElement>('[aria-label="Unpin Morning run from the app top bar"]')!;
    await act(async () => { unpin.click(); await settle(150); });
    expect(bar()).toBeNull();
    expect(alarmPinOf(await pinsNow(), alarm.id)).toMatchObject({ notification: true, topBar: false });
    expect((await db.records.get(alarm.id))?.payload).toMatchObject({ enabled: true });

    // A switched-off alarm keeps its pin but leaves the bar.
    await act(async () => { await setAlarmPinned(alarm.id, 'topBar', true); await settle(120); });
    expect(bar()).not.toBeNull();
    await act(async () => {
      await updateRecord(alarm.id, current => ({ ...current, payload: { ...current.payload, enabled: false } }));
      await settle(150);
    });
    expect(bar()).toBeNull();
    expect(isAlarmPinned(await pinsNow(), alarm.id, 'topBar')).toBe(true);
  });

  it('moves extra items to a full list and keeps the pinned list one tap away', async () => {
    await patchTimeBarPrefs({ maxVisible: 1, nextAlarm: false });
    const a = await createRecord('alarm', 'Alpha', daily({ time: clock(3600_000) }));
    const b = await createRecord('alarm', 'Bravo', daily({ time: clock(2 * 3600_000) }));
    const c = await createRecord('alarm', 'Charlie', daily({ time: clock(3 * 3600_000) }));
    for (const alarm of [a, b, c]) await setAlarmPinned(alarm.id, 'topBar', true);
    await mount(<MiniBar />);
    const chips = bar()!.querySelectorAll('[aria-label^="Open pinned alarm"]');
    expect(chips).toHaveLength(1);
    expect(chips[0].getAttribute('aria-label')).toContain('Alpha');
    const more = bar()!.querySelector<HTMLButtonElement>('.dp-minibar-more')!;
    expect(more.textContent).toContain('2');
    await act(async () => { more.click(); await settle(100); });
    const sheet = document.querySelector('[data-testid="time-bar-sheet"]')!;
    expect(sheet).not.toBeNull();
    for (const alarm of [a, b, c]) expect(sheet.querySelector(`[data-testid="pinned-alarm-${alarm.id}"]`)).not.toBeNull();
    // Each listed alarm has both switches, and they act independently.
    const notificationSwitch = sheet.querySelector<HTMLButtonElement>(`[data-testid="pinned-alarm-${b.id}"] button[role="switch"][aria-label="Pin to notifications: Bravo"]`)!;
    await act(async () => { notificationSwitch.click(); await settle(120); });
    expect(alarmPinOf(await pinsNow(), b.id)).toMatchObject({ notification: true, topBar: true });
  });

  it('the editor saves both switches with a new alarm and changes them on edit', async () => {
    const view = await mount(<TimeSuiteView initialTab="alarms" />);
    await act(async () => { view.querySelector<HTMLButtonElement>('[data-testid="add-alarm-btn"]')!.click(); await settle(100); });
    const form = view.querySelector<HTMLFormElement>('#dp-alarm-editor-form')!;
    const pinGroup = form.querySelector('[role="group"][aria-label^="Pinning for"]')!;
    expect([...pinGroup.querySelectorAll('[data-action-id]')].map(row => row.getAttribute('data-action-id')))
      .toEqual(['time_suite.alarm.pin.notification', 'time_suite.alarm.pin.top_bar']);
    const switches = () => [...form.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label^="Pinning for"] button[role="switch"]')];
    expect(switches().map(el => el.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    await act(async () => { switches()[1].click(); });
    expect(switches().map(el => el.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    await act(async () => { view.querySelector<HTMLButtonElement>('[data-testid="alarm-editor-save"]')!.click(); await settle(250); });
    const [created] = await db.records.where('type').equals('alarm').toArray();
    expect(alarmPinOf(await pinsNow(), created.id)).toMatchObject({ notification: false, topBar: true });
    expect(view.querySelector(`[data-testid="alarm-pin-topbar-${created.id}"]`)).not.toBeNull();
    expect(view.querySelector(`[data-testid="alarm-pin-notification-${created.id}"]`)).toBeNull();

    // The alarm menu switches the notification pin on its own.
    const menuButton = view.querySelector<HTMLButtonElement>(`[aria-label="More actions for ${created.title}"]`)!;
    await act(async () => { menuButton.click(); await settle(80); });
    const item = [...document.querySelectorAll<HTMLButtonElement>('.dp-action-sheet-item')]
      .find(el => el.textContent?.startsWith('Pin to notifications'))!;
    expect(item.getAttribute('role')).toBe('menuitemcheckbox');
    expect(item.getAttribute('aria-checked')).toBe('false');
    await act(async () => { item.click(); await settle(200); });
    expect(alarmPinOf(await pinsNow(), created.id)).toMatchObject({ notification: true, topBar: true });
    expect(view.querySelector(`[data-testid="alarm-pin-notification-${created.id}"]`)).not.toBeNull();
    expect((await db.records.get(created.id))?.payload).toMatchObject({ enabled: true });
  });
  it('the registered Pinned alarms action opens the Pinned filter with every pinned alarm', async () => {
    const pinned = await createRecord('alarm', 'Pinned one', daily());
    await createRecord('alarm', 'Not pinned', daily());
    await setAlarmPinned(pinned.id, 'notification', true);
    const view = await mount(<TimeSuiteView initialTab="timers" />);
    expect(actionDefinition('time.pinnedAlarms')).toMatchObject({ module: 'time_suite', view: 'alarms', handled: true, safety: 'safe' });
    const settings = await getOrInitSettings();
    let navigated = '';
    await act(async () => {
      const result = await executeAction('time.pinnedAlarms', { settings, online: false, setActiveView: (v) => { navigated = v; } });
      expect(result.ok).toBe(true);
      await settle(200);
    });
    expect(navigated).toBe('alarms');
    const titles = [...view.querySelectorAll('button[aria-label^="Edit "]')].map(el => el.getAttribute('aria-label'));
    expect(titles.some(t => t?.startsWith('Edit Pinned one'))).toBe(true);
    expect(titles.some(t => t?.startsWith('Edit Not pinned'))).toBe(false);
    // The Pinned view button is pressed, and All alarms returns to the full list.
    const pinnedButton = view.querySelector<HTMLButtonElement>('[data-testid="alarms-subtab-pinned"]')!;
    expect(pinnedButton.getAttribute('data-action')).toBe('time.pinnedAlarms');
    expect(pinnedButton.getAttribute('aria-pressed')).toBe('true');
    await act(async () => { view.querySelector<HTMLButtonElement>('[data-testid="alarms-subtab-all"]')!.click(); await settle(100); });
    const allTitles = [...view.querySelectorAll('button[aria-label^="Edit "]')].map(el => el.getAttribute('aria-label'));
    expect(allTitles.some(t => t?.startsWith('Edit Not pinned'))).toBe(true);
  });

  it('View alarm from a notification opens an alarm the list has not loaded yet, and reports a missing one', async () => {
    const view = await mount(<><TimeSuiteView initialTab="alarms" /><ToastStack /></>);
    // Written straight to the database, as at a cold start before the live list catches up.
    const created = await createRecord('alarm', 'Cold start', daily());
    await act(async () => { requestAlarmOpen({ kind: 'alarm', alarmId: created.id }); await settle(150); });
    expect(view.querySelector('#dp-alarm-editor-form')).not.toBeNull();
    expect(document.body.textContent).not.toContain('That alarm is no longer available.');
    await act(async () => { requestAlarmOpen({ kind: 'alarm', alarmId: 'alar_missing' }); await settle(150); });
    expect(document.body.textContent).toContain('That alarm is no longer available.');
  });

  it('"Bar settings" opens the Time Suite bar section, even though its panel loads on demand', async () => {
    const proto = Element.prototype as unknown as { scrollIntoView?: (arg?: unknown) => void };
    const original = proto.scrollIntoView;
    const landed: Element[] = [];
    proto.scrollIntoView = function (this: Element) { landed.push(this); };
    try {
      __resetBackNavigationForTests();
      window.history.replaceState(null, '', '#settings/module/time_suite/time_suite.bar');
      host = document.body.appendChild(document.createElement('div'));
      root = createRoot(host);
      await act(async () => { root!.render(<App />); });
      for (let i = 0; i < 200 && !landed.some(el => el.getAttribute('data-setting-id') === 'time_suite.bar'); i++) {
        await act(async () => { await settle(10); });
      }
      expect(landed.some(el => el.getAttribute('data-setting-id') === 'time_suite.bar')).toBe(true);
    } finally {
      proto.scrollIntoView = original;
      window.history.replaceState(null, '', '#');
      __resetBackNavigationForTests();
    }
  });
});
