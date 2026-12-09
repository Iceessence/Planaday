// Prompt 2.4.1A3 (Checkpoints H and K): behavioral contracts. A registered feature ID proves that something is listed; a
// contract states what it must keep doing, and names the tests that show it and the controlled mutations those tests
// must catch.
//
// Each contract belongs to one feature (featureRegistry.ts) and records the behavior in the terms the original
// requirements use: purpose, preconditions, actions, expected results, persisted state, integrity rules, side effects,
// failures, undo, restart, offline, sync, platforms, presentations, permissions and dependencies. `oracle` names the
// independent evidence for the expected results (an original requirement, an approved business rule or an archived
// release), never the implementation under test.
//
// Tests join a contract by carrying `[contract:<id>]` in their own or an enclosing describe title, optionally with the
// categories they cover: `[contract:<id>:sync,persistence]`. Every tag counts as behavior coverage. The capability
// manifest (scripts/policy/capability-manifest.ts) counts tagged tests and their assertions per contract and category,
// and the trusted capability gate fails a candidate that drops a contract, a category, tagged tests or assertions, or a
// mutant, unless `history` records an equivalent or stronger replacement (Checkpoint K).
//
// Mutants are controlled negative mutations (scripts/policy/mutation-run.ts): each changes the real source in memory,
// only while Vitest runs, and at least one test tagged with the contract must then fail. They never reach a build: the
// transform runs only under Vitest with PLANADAY_MUTANT set, and the release bundle check refuses the marker.
//
// The application does not import this file.

import type { PresentationModeId } from '../presentationMode';

export const BEHAVIOR_CONTRACT_FORMAT = 1;

export type ContractCategory =
  | 'behavior' | 'persistence' | 'permission' | 'migration' | 'offline' | 'sync' | 'presentation' | 'native'
  | 'workflow' | 'accessibility' | 'validation' | 'recovery' | 'import_export' | 'restart';

export const CONTRACT_CATEGORIES: readonly ContractCategory[] = [
  'behavior', 'persistence', 'permission', 'migration', 'offline', 'sync', 'presentation', 'native', 'workflow',
  'accessibility', 'validation', 'recovery', 'import_export', 'restart',
];

/** What a controlled mutation simulates (the Expanded stage requirements list each of these). */
export type MutantKind =
  | 'remove-branch' | 'change-units' | 'skip-persistence' | 'bypass-authorization' | 'swallow-failure'
  | 'duplicate-side-effect' | 'hide-control' | 'placeholder-control' | 'remove-accessible-name' | 'boundary' | 'skip-sync';

export interface ContractMutant {
  /** Stable, unique across all contracts. */
  id: string;
  kind: MutantKind;
  /** The source file the mutation changes in memory. */
  file: string;
  /** Exact replacements; each `find` must occur exactly once in the file (line endings normalized). */
  edits: readonly { find: string; replace: string }[];
  simulates: string;
}

/** A recorded change to a contract: a regression it guards, or a test replaced by an equivalent or stronger one. */
export interface ContractHistory {
  release: string;
  change: string;
  reason: string;
  /** Checkpoint K test replacement: tagged tests removed, the tests that replace them, and why they are equivalent or stronger. */
  replaced?: readonly string[];
  by?: readonly string[];
  /** An expected value that changed: what it was, what it is, and the evidence that the new value is correct. */
  expectation?: { before: string; after: string; evidence: string };
}

export interface BehaviorContract {
  id: string;
  feature: string;
  title: string;
  purpose: string;
  preconditions: readonly string[];
  actions: readonly string[];
  expected: readonly string[];
  persisted?: readonly string[];
  integrity?: readonly string[];
  sideEffects?: readonly string[];
  failures?: readonly string[];
  undo?: string;
  restart?: string;
  offline?: string;
  sync?: string;
  platforms: readonly ('android' | 'windows' | 'web')[];
  presentations: readonly PresentationModeId[] | 'all';
  permissions?: readonly string[];
  dependencies?: readonly string[];
  categories: readonly ContractCategory[];
  /** The feature's capability keys this contract verifies. */
  covers: readonly string[];
  /** Independent evidence for the expected results. */
  oracle: string;
  history: readonly ContractHistory[];
  /** Implementation files; a test of this contract may not replace them with a mock. */
  subjects: readonly string[];
  /** Test files holding `[contract:<id>]` tests. */
  tests: readonly string[];
  mutants: readonly ContractMutant[];
}

const LIVE = 'all' as const;

export const BEHAVIOR_CONTRACTS: readonly BehaviorContract[] = [
  {
    id: 'chores.recurrence.calendarArithmetic',
    feature: 'chores.recurrence.calendarUnits',
    title: 'A chore repeats on calendar dates in the unit the person chose',
    purpose: 'A monthly chore is due on the same day each month, not every 30 days; a yearly one on the same date each year.',
    preconditions: ['A chore with an interval value and a unit (days, weeks, months or years), or a chore from before 5.1.6 with only intervalDays.'],
    actions: ['Complete the chore, or compute its next due dates.'],
    expected: [
      'Days and weeks add whole calendar days (7 per week), the same in every time zone and across daylight-saving changes.',
      'Months add calendar months and keep the day of the month, clamped to the month’s length (31 January → 28 or 29 February → 31 March with the anchor day).',
      'Years keep the date; 29 February becomes 28 February in a common year and returns in a leap year.',
      'A chore with only intervalDays keeps counting days: 30 days never becomes one month.',
    ],
    persisted: ['chore.nextDueDate', 'chore.intervalValue', 'chore.intervalUnit', 'chore.recurrenceAnchorDay'],
    integrity: ['A malformed unit or value is refused by record and server validation and repaired to a safe value.'],
    failures: ['An unknown unit is refused; nothing is rescheduled from it.'],
    sync: 'Merging with an older client keeps intervalUnit and snoozeMode.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'migration', 'sync', 'validation'],
    covers: ['unitChoice', 'dayOfMonth', 'calendarDays'],
    oracle: 'Prompt 2.4-F1 (chores in calendar units, 31 January → 28 February → 31 March); the Gregorian calendar, computed in tests/behaviorOracles241A3.test.ts by counting days through an independent day-by-day calendar walk.',
    history: [{ release: '5.1.6', change: 'Calendar units replaced day-only intervals.', reason: 'A 30-day interval drifted away from a monthly date.' }],
    subjects: ['src/core/recurrence.ts', 'src/core/choreEngine.ts'],
    tests: ['tests/choresUnitsSnooze24f1.test.tsx', 'tests/timeDeterminism241A2.test.ts', 'tests/behaviorOracles241A3.test.ts'],
    mutants: [
      { id: 'recurrence.monthsAsThirtyDays', kind: 'change-units', file: 'src/core/recurrence.ts', simulates: 'A month counted as 30 days.',
        edits: [{ find: "  if (unit === 'months') {\n    const totalMonths", replace: "  if (unit === 'months') {\n    return addDaysIso(dateIso, n * 30);\n    const totalMonths" }] },
      { id: 'recurrence.noMonthEndClamp', kind: 'remove-branch', file: 'src/core/recurrence.ts', simulates: 'The month-end clamp removed (31 January + 1 month = 31 February).',
        edits: [{ find: '    const td = Math.min(desiredDay, daysInMonth(ty, tm));', replace: '    const td = desiredDay;' }] },
      { id: 'recurrence.yearsAsDays', kind: 'change-units', file: 'src/core/recurrence.ts', simulates: 'A year counted as 365 days.',
        edits: [{ find: '  const ty = y + n;\n  const td = Math.min(desiredDay, daysInMonth(ty, m));', replace: '  return addDaysIso(dateIso, n * 365);\n  const ty = y + n;\n  const td = Math.min(desiredDay, daysInMonth(ty, m));' }] },
    ],
  },
  {
    id: 'chores.snooze.dueDate',
    feature: 'chores.snooze',
    title: 'Snoozing a chore moves the right date by the right amount, once',
    purpose: 'Snooze pushes a chore back without changing how often it repeats.',
    preconditions: ['A chore that is due, overdue or already snoozed; the global default or the chore’s own interval.'],
    actions: ['Quick snooze, a one-time custom snooze, or Snooze until a date.'],
    expected: [
      'Quick snooze counts from the later of the effective due date and today.',
      'A chore with its own interval uses it; every other chore uses the global default.',
      'A second delivery of the same request changes nothing; a new request counts from the active snooze.',
      'The repeat interval and nextDueDate stay unchanged; completing the chore clears the snooze.',
    ],
    persisted: ['chore.snoozedUntil', 'chore.snoozeReason', 'chore.lastSnoozeRequestId', 'chore.snoozeMode (when saved as the chore’s own interval)'],
    failures: ['A date in the past or an invalid date is refused.'],
    sync: 'A merge with an older client keeps snoozeMode.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'persistence', 'presentation', 'sync'],
    covers: ['globalDefault', 'individualInterval', 'dueDateAnchor'],
    oracle: 'Prompt 2.4-F1 (global 2-day default, per-chore override, idempotent request IDs); expected dates computed by adding calendar days in tests/behaviorOracles241A3.test.ts.',
    history: [],
    subjects: ['src/core/choreEngine.ts', 'src/core/recurrence.ts'],
    tests: ['tests/choresUnitsSnooze24f1.test.tsx', 'tests/behaviorOracles241A3.test.ts'],
    mutants: [
      { id: 'snooze.anchorToday', kind: 'remove-branch', file: 'src/core/choreEngine.ts', simulates: 'Snooze always counts from today, ignoring a later due date or an active snooze.',
        edits: [{ find: '  const anchor = eff && isValidIsoDate(eff) && eff > input.today ? eff : input.today;', replace: '  const anchor = input.today;' }] },
      { id: 'snooze.notStored', kind: 'skip-persistence', file: 'src/core/choreEngine.ts', simulates: 'The snoozed date is not written to the chore.',
        edits: [{ find: '      snoozedUntil: targetDate,\n      snoozeReason: label,', replace: '      snoozeReason: label,' }] },
      { id: 'snooze.duplicated', kind: 'duplicate-side-effect', file: 'src/core/choreEngine.ts', simulates: 'A repeated request snoozes again.',
        edits: [{ find: '  if (input.requestId && chore.lastSnoozeRequestId === input.requestId) {', replace: '  if (false && input.requestId && chore.lastSnoozeRequestId === input.requestId) {' }] },
      { id: 'snooze.ownIntervalIgnored', kind: 'remove-branch', file: 'src/core/recurrence.ts', simulates: 'The chore’s own snooze interval is ignored (an individual preference removed).',
        edits: [{ find: "    chore.snoozeMode === 'custom' &&", replace: "    false && chore.snoozeMode === 'custom' &&" }] },
    ],
  },
  {
    id: 'chores.snooze.defaultSetting',
    feature: 'chores.snooze',
    title: 'The default snooze setting changes the next quick snooze',
    purpose: 'A setting changes the behavior it names, wherever it is changed.',
    preconditions: ['A chore that follows the global default.'],
    actions: ['Change Default snooze amount or unit through the settings registry (the Settings Center and module placements use the same writer).'],
    expected: ['The next quick snooze uses the new value and unit.', 'Without a stored value the historical 2-day default applies.'],
    persisted: ['settings.modulePrefs.defaultChoreSnoozeValue', 'settings.modulePrefs.defaultChoreSnoozeUnit'],
    failures: ['A value its control refuses is not written.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    dependencies: ['settings.individualPlacement'],
    categories: ['behavior', 'migration', 'presentation'],
    covers: ['defaultValueUnit', 'globalDefault'],
    oracle: 'Settings reference: Default snooze amount, existing default 2 days (Prompt 2.4-F1); the expected date is the due date plus the chosen number of calendar days.',
    history: [],
    subjects: ['src/core/registry/settingsRegistry.ts', 'src/core/recurrence.ts'],
    tests: ['tests/behaviorOracles241A3.test.ts', 'tests/choresUnitsSnooze24f1.test.tsx'],
    mutants: [
      { id: 'snoozeSetting.writesNothing', kind: 'skip-persistence', file: 'src/core/registry/settingsRegistry.ts', simulates: 'The setting’s writer drops the value, so changing it changes nothing.',
        edits: [{ find: 'defaultChoreSnoozeValue: n, defaultChoreSnoozeUnit: unit', replace: 'defaultChoreSnoozeUnit: unit' }] },
      { id: 'snoozeSetting.defaultChanged', kind: 'change-units', file: 'src/core/recurrence.ts', simulates: 'The historical 2-day default silently becomes 1 day.',
        edits: [{ find: '    ? prefs.defaultChoreSnoozeValue\n    : 2;', replace: '    ? prefs.defaultChoreSnoozeValue\n    : 1;' }] },
    ],
  },
  {
    id: 'alarms.schedule.nextRing',
    feature: 'alarms.schedule',
    title: 'An alarm rings next at its time on an allowed day',
    purpose: 'The next ring and its countdown are what the person set.',
    preconditions: ['An enabled alarm with a time and repeat days, or a one-time alarm.'],
    actions: ['Compute the next ring at any moment.'],
    expected: [
      'The next ring is the first allowed weekday at the alarm’s wall-clock time strictly after now.',
      'At exactly the alarm time the next ring is the following allowed day.',
      'A time zone change keeps the wall-clock time of the new zone.',
    ],
    restart: 'Computed from the stored alarm after any restart.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior'],
    covers: ['weekdaysOrDate', 'countdown', 'timeZone'],
    oracle: 'The alarm rule as specified for alarms since the baseline (time plus repeat weekdays); tests/behaviorOracles241A3.test.ts checks it against a brute-force scan of every minute.',
    history: [{ release: '5.1.10', change: 'Time determinism tests (Prompt 2.4.1A2).', reason: 'Tests depended on the runner’s clock and zone.' }],
    subjects: ['src/core/alarmSchedule.ts'],
    tests: ['tests/timeDeterminism241A2.test.ts', 'tests/behaviorOracles241A3.test.ts'],
    mutants: [
      { id: 'alarm.everyDay', kind: 'remove-branch', file: 'src/core/alarmSchedule.ts', simulates: 'Repeat days ignored: the alarm rings every day.',
        edits: [{ find: '    if (cand.getTime() <= now.getTime()) continue;\n    if (!allowedDays.includes(cand.getDay())) continue;\n', replace: '    if (cand.getTime() <= now.getTime()) continue;\n' }] },
      { id: 'alarm.ringsAtNow', kind: 'boundary', file: 'src/core/alarmSchedule.ts', simulates: 'Off by one at the boundary: an alarm due now is planned for now.',
        edits: [{ find: '    if (cand.getTime() <= now.getTime()) continue;', replace: '    if (cand.getTime() < now.getTime()) continue;' }] },
    ],
  },
  {
    id: 'alarms.dst.skippedHour',
    feature: 'alarms.schedule.daylightSaving',
    title: 'An alarm in a skipped hour rings once, at the time the clock shows',
    purpose: 'Daylight-saving changes never drop or duplicate an alarm.',
    preconditions: ['An alarm at 02:30 on a spring-forward day, or at 01:30 on a fall-back day.'],
    actions: ['Plan the next ring and check each minute of the day.'],
    expected: ['Spring forward: the alarm rings at 03:30, where it is planned.', 'Fall back: one occurrence per date.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior'],
    covers: ['springForward', 'fallBack'],
    oracle: 'D-2.4.1A2-DST-01 and the IANA time-zone rules for America/New_York and Europe/Berlin.',
    history: [{ release: '5.1.10', change: 'The planner’s own check matches the schedule (D-2.4.1A2-DST-01).', reason: 'A 02:30 alarm never rang on Windows on a spring-forward day.' }],
    subjects: ['src/core/alarmSchedule.ts'],
    tests: ['tests/timeDeterminism241A2.test.ts'],
    mutants: [
      { id: 'alarm.gapIgnored', kind: 'remove-branch', file: 'src/core/alarmSchedule.ts', simulates: 'The D-2.4.1A2-DST-01 correction reverted.',
        edits: [{ find: '  if (alarm.time !== hhmm && localAlarmTimeOn(dateIso, alarm.time) !== hhmm) return false;', replace: '  if (alarm.time !== hhmm) return false;' }] },
    ],
  },
  {
    id: 'alarms.skip.preservesSeries',
    feature: 'alarms.skipOccurrence',
    title: 'Skipping one occurrence keeps the rest of the series',
    purpose: 'Skip this one skips exactly one ring and nothing else.',
    preconditions: ['An enabled repeating alarm with upcoming occurrences.'],
    actions: ['Skip an occurrence (the nearest or a later one), undo it, sync with another device.'],
    expected: [
      'Only the skipped occurrence is left out; the alarm stays enabled and every other occurrence rings.',
      'Undo restores it while it is still in the future.',
      'A late sync never brings a skipped occurrence back.',
    ],
    persisted: ['alarm.skippedOccurrences', 'alarm.unskippedOccurrences'],
    failures: ['A ringing or past occurrence cannot be skipped; a repeated skip changes nothing.'],
    undo: 'Undo of a skip while the occurrence is still ahead.',
    offline: 'Skips made offline merge deterministically.',
    sync: 'Skip wins a tie; an older restore never resurrects a skip.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    permissions: ['android.permission.POST_NOTIFICATIONS (the Android skip from a notification)'],
    categories: ['behavior', 'validation', 'sync', 'offline', 'native', 'presentation', 'accessibility'],
    covers: ['skipOne', 'undo', 'syncSafe', 'upcomingList'],
    oracle: 'Prompt 2.4-F1 (Skip this one, later occurrences, late sync never resurrects); tests/behaviorOracles241A3.test.ts compares the series with a brute-force list of occurrences minus the skipped one.',
    history: [],
    subjects: ['src/core/alarmSchedule.ts', 'src/modules/time/TimeSuiteView.tsx'],
    tests: ['tests/alarmUpcomingSkip24f1.test.tsx', 'tests/behaviorOracles241A3.test.ts'],
    mutants: [
      { id: 'skip.endsSeries', kind: 'remove-branch', file: 'src/core/alarmSchedule.ts', simulates: 'Skipping one occurrence ends the series.',
        edits: [{ find: '    if (skippedMap.has(alarmOccurrenceKey(iso, alarm.time))) continue;', replace: '    if (skippedMap.has(alarmOccurrenceKey(iso, alarm.time))) return null;' }] },
      { id: 'skip.olderRestoreWins', kind: 'skip-sync', file: 'src/core/alarmSchedule.ts', simulates: 'Any restore, even an older one from a late sync, brings a skipped occurrence back.',
        edits: [{ find: '    if (restoredAt !== undefined && restoredAt > item.skippedAtMs) continue;', replace: '    if (restoredAt !== undefined) continue;' }] },
      { id: 'skip.buttonDoesNothing', kind: 'placeholder-control', file: 'src/modules/time/TimeSuiteView.tsx', simulates: 'The Skip this one button is shown but does nothing.',
        edits: [{ find: '                            onClick={() => void handleSkipOccurrence(occ.alarmId, occ.title, occ.localKey, occ.atMs, formattedTime)}', replace: '                            onClick={() => undefined}' }] },
      { id: 'skip.buttonUnnamed', kind: 'remove-accessible-name', file: 'src/modules/time/TimeSuiteView.tsx', simulates: 'The button no longer names the alarm and time it skips.',
        edits: [{ find: 'aria-label={`Skip this one: ${displayTitle} at ${formattedTime} (${dayTag})`}', replace: 'aria-label={`Skip`}' }] },
      { id: 'skip.buttonHidden', kind: 'hide-control', file: 'src/modules/time/TimeSuiteView.tsx', simulates: 'The Skip this one button is no longer rendered.',
        edits: [
          { find: "                        <div className=\"dp-row\" style={{ gap: 6, flexWrap: 'wrap' }}>\n                          <button\n                            type=\"button\"\n                            className=\"dp-btn dp-btn-sm\"\n                            disabled={busy}\n                            aria-label={`Skip this one:",
            replace: "                        <div className=\"dp-row\" style={{ gap: 6, flexWrap: 'wrap' }}>\n                          {false && <button\n                            type=\"button\"\n                            className=\"dp-btn dp-btn-sm\"\n                            disabled={busy}\n                            aria-label={`Skip this one:" },
          { find: '                            <SkipForward size={14} aria-hidden="true" /> Skip this one\n                          </button>',
            replace: '                            <SkipForward size={14} aria-hidden="true" /> Skip this one\n                          </button>}' },
        ] },
    ],
  },
  {
    id: 'alarms.pins.independent',
    feature: 'alarms.pins',
    title: 'The two alarm pins are independent, and the later change wins',
    purpose: 'Pinning to the notification shade and to the Time Suite bar are two separate choices.',
    preconditions: ['An existing alarm.'],
    actions: ['Switch either pin, unpin from an Android notification, edit the alarm.'],
    expected: ['Each surface follows only its own switch.', 'An older Unpin from a notification never undoes a pin switched on again later.', 'The editor saves both switches.'],
    persisted: ['device.alarmPins'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    permissions: ['android.permission.POST_NOTIFICATIONS'],
    categories: ['behavior', 'native', 'presentation', 'persistence'],
    covers: ['independentPins', 'notificationUnpin', 'timeSuiteBar'],
    oracle: 'OWNER-FIX-04 and OWNER-FIX-05 (two independent pins; the later change wins).',
    history: [],
    subjects: ['src/core/alarmPins.ts'],
    tests: ['tests/alarmPins241A1.test.tsx'],
    mutants: [
      { id: 'pins.coupled', kind: 'remove-branch', file: 'src/core/alarmPins.ts', simulates: 'The notification pin also switches the bar pin.',
        edits: [{ find: '    ? { ...current, notification: pinned, notificationAtMs: nowMs }', replace: '    ? { ...current, notification: pinned, topBar: pinned, notificationAtMs: nowMs }' }] },
      { id: 'pins.olderUnpinWins', kind: 'skip-sync', file: 'src/core/alarmPins.ts', simulates: 'An older Unpin from a notification undoes a newer pin.',
        edits: [{ find: '    if (!current.notification || current.notificationAtMs > unpin.atMs) continue;', replace: '    if (!current.notification) continue;' }] },
    ],
  },
  {
    id: 'alarms.ringing.back',
    feature: 'alarms.ringing.backProtection',
    title: 'Back never dismisses a ringing alarm',
    purpose: 'A ringing alarm is stopped only by Dismiss or Snooze.',
    preconditions: ['The ringing dialog is open, possibly under other layers.'],
    actions: ['Press Back, the Android Back gesture or the mouse Back button.'],
    expected: ['Layers above it close one per press; the ringing dialog stays open.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'presentation'],
    covers: ['backKeepsOpen'],
    oracle: 'Prompt 2.1 Back precedence (a protected layer is never dismissed by Back).',
    history: [],
    subjects: ['src/core/backNavigation.ts', 'src/components/Common/ModalDialog.tsx'],
    tests: ['tests/phoneModeBack21.test.tsx'],
    mutants: [
      { id: 'back.dismissesRinging', kind: 'remove-branch', file: 'src/core/backNavigation.ts', simulates: 'Back closes a protected layer.',
        edits: [{ find: "  if (element.getAttribute('data-back') === 'protect') return;\n", replace: '' }] },
    ],
  },
  {
    id: 'music.offline.plays',
    feature: 'music.playback.offline',
    title: 'A downloaded song plays from the device without the server',
    purpose: 'Offline music actually plays.',
    preconditions: ['A verified download of the track on this device; no connection to the music server.'],
    actions: ['Play the track or a queue that contains it.'],
    expected: ['The player receives the local file, reports Offline Local File and plays.', 'Skipping away from a failed source opens a freshly prepared offline source.'],
    offline: 'Works with no connection.',
    platforms: ['android', 'windows'],
    presentations: ['advanced', 'phone', 'game_menu', 'computer'],
    categories: ['behavior', 'native', 'offline', 'recovery'],
    covers: ['offlinePlay'],
    oracle: 'Prompt 2.1 offline downloads (a queue from Offline Downloads never streams in place of a missing file).',
    history: [],
    subjects: ['src/core/musicPlayer.ts', 'src/core/offlineMusic.ts'],
    tests: ['tests/musicPlayerAndIntegrations.test.tsx'],
    mutants: [
      { id: 'music.offlineIgnored', kind: 'remove-branch', file: 'src/core/musicPlayer.ts', simulates: 'Downloads are never used for playback.',
        edits: [{ find: "    const offlineUri = skipOffline ? '' : await offlineMusicManager.resolveOfflinePlayableUrl(profileScope, track.serverId, track.id);", replace: "    const offlineUri = '' as string;" }] },
    ],
  },
  {
    id: 'music.transport.global',
    feature: 'music.transport',
    title: 'Transport actions run from any placement without navigating',
    purpose: 'Play and pause from a toolbar or quick action control the player, not just open Music.',
    preconditions: ['A global handler registered by the player.'],
    actions: ['Run music.playPause from any placement.'],
    expected: ['The player handler runs once and the view does not change.', 'Nothing runs while a layout preview is tried.'],
    platforms: ['android', 'windows', 'web'],
    presentations: ['advanced', 'phone', 'game_menu', 'computer'],
    categories: ['behavior'],
    covers: ['globalHandlers'],
    oracle: 'Prompt 2.4 safe action execution (UX-24-L9: previews run no action).',
    history: [],
    subjects: ['src/core/registry/actionRegistry.ts'],
    tests: ['tests/registry24.test.ts'],
    mutants: [
      { id: 'transport.handlerSwallowed', kind: 'swallow-failure', file: 'src/core/registry/actionRegistry.ts', simulates: 'The action reports success without running the player.',
        edits: [{ find: '  if (global) {\n    await global(payload);\n    return { ok: true };\n  }', replace: '  if (global) {\n    return { ok: true };\n  }' }] },
    ],
  },
  {
    id: 'actions.execution.safe',
    feature: 'actions.safeExecution',
    title: 'Every placement runs the same checked action path',
    purpose: 'Moving an action never changes what it does or what it is allowed to do.',
    preconditions: ['A registered action and a context (module switched on or off, preview, connection, signed-in role).'],
    actions: ['Run the action from any placement.'],
    expected: [
      'One request reaches the module that performs it, now or when it mounts.',
      'It is refused, with the reason, while the module is off, while previewing, offline when it needs a connection, and for a non-owner when owner-only.',
    ],
    failures: ['An unknown action is refused.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    permissions: ['Server owner role for owner-only actions'],
    categories: ['behavior', 'permission', 'offline', 'presentation', 'workflow'],
    covers: ['samePath', 'refusesUnavailable', 'ownerOnly'],
    oracle: 'Prompt 2.4 registry rules (UX-24-L9 and the owner role) and Prompt 2.4.1A2 Checkpoint E (one business path).',
    history: [],
    subjects: ['src/core/registry/actionRegistry.ts'],
    tests: ['tests/registry24.test.ts', 'tests/behaviorPreservation241A3.test.ts'],
    mutants: [
      { id: 'actions.ownerBypass', kind: 'bypass-authorization', file: 'src/core/registry/actionRegistry.ts', simulates: 'Owner-only actions run for anyone.',
        edits: [{ find: "  if (action.permission === 'owner' && context.settings.signedInRole !== 'owner') return { available: false, reason: 'Only the server owner can do this.' };\n", replace: '' }] },
      { id: 'actions.previewRuns', kind: 'remove-branch', file: 'src/core/registry/actionRegistry.ts', simulates: 'Actions run while a layout is only being previewed.',
        edits: [{ find: "  if (context.previewing) return { available: false, reason: 'Actions are paused while you try a layout.' };\n", replace: '' }] },
      { id: 'actions.offlineRuns', kind: 'remove-branch', file: 'src/core/registry/actionRegistry.ts', simulates: 'An action that needs a connection runs offline.',
        edits: [{ find: "  if ((action.requires?.online || !action.offline) && !context.online) return { available: false, reason: 'Needs a connection.' };\n", replace: '' }] },
    ],
  },
  {
    id: 'layouts.override.independent',
    feature: 'layouts.moduleOverride',
    title: 'A module’s own layout is independent of the application layout and of other modules',
    purpose: 'Module layout overrides remain independent.',
    preconditions: ['Module overrides on this device, a profile, an application-wide default.'],
    actions: ['Change the application layout keeping overrides, set one module, reset, restart.'],
    expected: [
      'A module override wins over every default; changing the application layout changes only inheriting modules.',
      'Overrides are removed only by an explicit reset that says how many and asks first.',
      'Customizations are kept separately for each module and mode.',
    ],
    persisted: ['device.layout.contexts.<context>.moduleOverrides'],
    restart: 'The 17-step workflow includes a restart.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'workflow', 'restart'],
    covers: ['moduleLevel', 'keptOnGlobalChange'],
    oracle: 'UX-24-J4 and UX-24-Q5 (the 17-step global, override, bulk, profile, restart, device and reset workflow).',
    history: [],
    subjects: ['src/core/layout/layoutPrefs.ts'],
    tests: ['tests/layoutPreferences24.test.ts'],
    mutants: [
      { id: 'layouts.globalClearsOverrides', kind: 'remove-branch', file: 'src/core/layout/layoutPrefs.ts', simulates: 'Changing the application layout silently drops module overrides.',
        edits: [{ find: "    case 'global-preserve':\n      deviceDefault = change.mode;", replace: "    case 'global-preserve':\n      for (const key of Object.keys(overrides)) delete overrides[key];\n      deviceDefault = change.mode;" }] },
      { id: 'layouts.overrideIgnored', kind: 'remove-branch', file: 'src/core/layout/layoutPrefs.ts', simulates: 'A device override no longer decides the module’s layout.',
        edits: [{ find: "    { source: 'device-override', mode: input.context.moduleOverrides[module] },\n", replace: '' }] },
    ],
  },
  {
    id: 'layouts.profiles.placements',
    feature: 'layouts.profiles',
    title: 'A saved custom layout keeps its placements',
    purpose: 'A custom layout retains its saved placements across restarts, exports and imports.',
    preconditions: ['A module customization with a preset, shown and hidden elements, placements and their order.'],
    actions: ['Save it, read it back after a restart, export and import a profile, apply and restore a profile.'],
    expected: [
      'Every valid placement, order, shown and hidden element comes back exactly.',
      'Unsafe or malformed parts are dropped without failing start-up.',
      'Applying a profile can be undone exactly.',
    ],
    persisted: ['device.layout', 'settings.layoutProfiles'],
    restart: 'Stored layout state is read through normalizeDeviceLayout at start-up.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'persistence', 'restart', 'import_export', 'recovery', 'validation'],
    covers: ['placementsKept', 'saveExportImport', 'restorePrevious', 'unsafeDropped', 'builtIn'],
    oracle: 'UX-24-K4, UX-24-K6 and UX-24-N1; the expected customization is the one the test saved, compared field by field.',
    history: [],
    subjects: ['src/core/layout/layoutPrefs.ts'],
    tests: ['tests/layoutPreferences24.test.ts', 'tests/behaviorPreservation241A3.test.ts'],
    mutants: [
      { id: 'layouts.orderDropped', kind: 'skip-persistence', file: 'src/core/layout/layoutPrefs.ts', simulates: 'The saved order of placed elements is lost when read back.',
        edits: [{ find: '    if (Object.keys(order).length) out.order = order;\n', replace: '' }] },
      { id: 'layouts.placementDropped', kind: 'skip-persistence', file: 'src/core/layout/layoutPrefs.ts', simulates: 'Saved placements are lost when read back (layout placements removed).',
        edits: [{ find: '    if (Object.keys(placement).length) out.placement = placement;\n', replace: '' }] },
    ],
  },
  {
    id: 'settings.placement.ownContainer',
    feature: 'settings.individualPlacement',
    title: 'A setting placed in its own container stays there and writes the one stored value',
    purpose: 'Settings shown inside a module keep the person’s chosen container and order, and change the same value as the Settings Center.',
    preconditions: ['A module that exposes settings in containers, with a per-setting container.'],
    actions: ['Resolve the placement; change a value from the placed control.'],
    expected: ['Each setting appears in its own container or the module’s, in the person’s order.', 'A placed control writes the registry value.'],
    persisted: ['device.layout.contexts.<context>.customizations.<module>::<mode>.settingPlacement'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'presentation', 'persistence'],
    covers: ['oneValue', 'containers'],
    oracle: 'Prompt 2.4.1 settings placement requirements (one owner, one stored value; per-setting containers).',
    history: [],
    subjects: ['src/core/layout/settingsPlacement.ts'],
    tests: ['tests/settingsPlacement241.test.tsx'],
    mutants: [
      { id: 'settingsPlacement.ownIgnored', kind: 'remove-branch', file: 'src/core/layout/settingsPlacement.ts', simulates: 'A setting’s own container is ignored.',
        edits: [{ find: '    const requested: SettingsContainer = isSettingsContainer(own) ? own : exposure;', replace: '    const requested: SettingsContainer = exposure;' }] },
    ],
  },
  {
    id: 'tasks.create.persists',
    feature: 'tasks.create',
    title: 'A created task is stored, queued for sync and can be undone',
    purpose: 'Creating a task keeps it; Undo removes only that task.',
    preconditions: ['A workspace on this device.'],
    actions: ['Create a task, read it back, undo.'],
    expected: ['The task is stored with its title, status and workspace.', 'Undo moves it out of view (soft delete) and queues that change.'],
    persisted: ['records (type task)', 'outbox'],
    undo: 'Undo soft-deletes the created task.',
    offline: 'Creation needs no connection.',
    sync: 'Both the creation and the undo are queued in the outbox.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'persistence', 'offline', 'sync', 'workflow'],
    covers: ['undo', 'anyPlacement'],
    oracle: 'The baseline task model (a created record persists; Undo of a creation soft-deletes it, Prompt 2.4.1A1 scoped undo).',
    history: [],
    subjects: ['src/core/repository.ts'],
    tests: ['tests/behaviorPreservation241A3.test.ts'],
    mutants: [
      { id: 'tasks.notStored', kind: 'skip-persistence', file: 'src/core/repository.ts', simulates: 'A created record is never written.',
        edits: [{ find: '      await db.records.put(record as LifeRecord);\n      if (!options.skipOutbox) await enqueueOutbox(record as LifeRecord, 0);', replace: '      if (!options.skipOutbox) await enqueueOutbox(record as LifeRecord, 0);' }] },
      { id: 'tasks.undoKeepsTask', kind: 'remove-branch', file: 'src/core/repository.ts', simulates: 'Undo of a creation leaves the task in place.',
        edits: [{ find: '      // Undo creation by soft-deleting cleanly\n      const softRemoved: LifeRecord = {\n        ...ch.after,\n        deletedAt: now,', replace: '      // Undo creation by soft-deleting cleanly\n      const softRemoved: LifeRecord = {\n        ...ch.after,\n        deletedAt: null,' }] },
    ],
  },
  {
    id: 'sync.outbox.queued',
    feature: 'sync.outbox',
    title: 'Every change waits in the outbox until the server has it',
    purpose: 'Nothing made on this device is lost because it was offline.',
    preconditions: ['No connection, or a pending outbox moved to a replacement device.'],
    actions: ['Create or change a record; restore a portable outbox.'],
    expected: ['Each change is in the outbox with its revision.', 'A restored outbox keeps its operation IDs, once, and never resurrects a deleted record.'],
    persisted: ['outbox'],
    offline: 'All of it works offline.',
    sync: 'The server applies a replayed operation once.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'offline', 'sync', 'recovery'],
    covers: ['queued', 'portable', 'noResurrection', 'isolation'],
    oracle: 'Prompt 1.12 portable outbox requirements; the offline-records-outbox critical workflow.',
    history: [],
    subjects: ['src/core/repository.ts'],
    tests: ['tests/behaviorPreservation241A3.test.ts', 'tests/outboxNativeRecovery112.test.ts'],
    mutants: [
      { id: 'outbox.createNotQueued', kind: 'skip-sync', file: 'src/core/repository.ts', simulates: 'A new record is never queued for sync.',
        edits: [{ find: '      await db.records.put(record as LifeRecord);\n      if (!options.skipOutbox) await enqueueOutbox(record as LifeRecord, 0);', replace: '      await db.records.put(record as LifeRecord);' }] },
    ],
  },
  {
    id: 'updates.report.honest',
    feature: 'updates.verificationStatus',
    title: 'A verification report never claims the owner’s own testing',
    purpose: 'AI Verified is shown only as the signed report states it, and never as Personally Verified or physical-device acceptance.',
    preconditions: ['A signed channel document with an optional verification report.'],
    actions: ['Read the report and show it in Software Updates.'],
    expected: ['A report that claims physical-device acceptance, another version or commit, or invalid content is dropped.', 'A valid report is shown by how each part was tested.'],
    failures: ['A malformed report never makes a valid update unavailable.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'validation', 'presentation'],
    covers: ['aiVerified', 'personallyVerified', 'scriptedRefused'],
    oracle: 'Owner policy (Prompt 1.12, GOV-2026-12-07): physical-device testing is the owner’s and is never claimed by a release.',
    history: [],
    subjects: ['src/core/releaseVerification.ts'],
    tests: ['tests/dualVerification241A1M1.test.tsx'],
    mutants: [
      { id: 'report.physicalClaimAccepted', kind: 'bypass-authorization', file: 'src/core/releaseVerification.ts', simulates: 'A report claiming the owner’s physical-device testing is accepted.',
        edits: [{ find: "    if (id === 'physical' ? level !== 'physical' || result === 'passed' || result === 'failed' : level === 'physical') return null;\n", replace: '' }] },
    ],
  },
  {
    id: 'updates.autoInstall.lifecycle',
    feature: 'updates.automaticInstall',
    title: 'Automatic installation decides once per start, whatever the order of start-up events',
    purpose: 'Opening Software Updates early never suppresses automatic installation (D-A2-003), and nothing happens twice.',
    preconditions: ['Install automatically on Windows is on; a verified download matches the signed manifest; no earlier attempt for the version.'],
    actions: ['Start the manager (from start-up or Software Updates), restore its state, register the readiness guard, in any order and any number of times.'],
    expected: [
      'Whichever of restoration and guard registration comes last decides; one countdown and one installation at most.',
      'A version is attempted once.',
      'The app registers its guard when it is ready, and the countdown is announced once.',
    ],
    persisted: ['update state: autoInstallAttempt'],
    restart: 'A download completed after the decision installs at the next start.',
    platforms: ['windows'],
    presentations: LIVE,
    categories: ['behavior', 'workflow', 'restart'],
    covers: ['anyOpeningOrder', 'startupOnce', 'verifiedOnly'],
    oracle: 'D-A2-003 / A2-FIX-1 (Prompt 2.4.1A3) and the 5.1.9 automatic installation requirements (Prompt 2.4.1A1-M1).',
    history: [{ release: '5.1.11', change: 'Lifecycle-based decision (A2-FIX-1).', reason: 'D-A2-003: the decision was made once at the end of start(), before the guard registered at 8 s.' }],
    subjects: ['src/core/softwareUpdateManager.ts', 'src/components/Settings/SoftwareUpdateBootstrap.tsx'],
    tests: ['tests/autoInstallLifecycle241A3.test.tsx', 'tests/dualVerification241A1M1.test.tsx'],
    mutants: [
      { id: 'autoInstall.guardNotReevaluated', kind: 'remove-branch', file: 'src/core/softwareUpdateManager.ts', simulates: 'The D-A2-003 defect: registering the guard does not decide.',
        edits: [{ find: '      return;\n    }\n    this.decideAutoInstall();\n  }\n\n  /** True when automatic installation may proceed now', replace: '      return;\n    }\n  }\n\n  /** True when automatic installation may proceed now' }] },
      { id: 'autoInstall.secondCountdown', kind: 'duplicate-side-effect', file: 'src/core/softwareUpdateManager.ts', simulates: 'Each re-evaluation starts another decision.',
        edits: [{ find: ' || this.autoInstallDecided ||', replace: ' ||' }] },
      { id: 'autoInstall.everyStart', kind: 'remove-branch', file: 'src/core/softwareUpdateManager.ts', simulates: 'A version is attempted again at every start.',
        edits: [{ find: '    return this.state.autoInstallAttempt?.version !== version;', replace: '    return true;' }] },
    ],
  },
  {
    id: 'updates.autoInstall.safety',
    feature: 'updates.automaticInstall',
    title: 'Automatic installation fails closed and respects the person',
    purpose: 'Nothing the person is doing is interrupted, and a cancellation or a changed preference is final.',
    preconditions: ['A countdown, or a decision about to start one.'],
    actions: ['Remove or break the guard, start an activity during the countdown, cancel, change the preferences, close Planaday.'],
    expected: [
      'A missing, failing or not-ready guard never installs and records no attempt.',
      'An activity that starts during the countdown stops it at the final check.',
      'Cancel holds until the next start; turning the preference off or preferring own verification stops it at once.',
    ],
    failures: ['A guard that throws waits and says why.'],
    platforms: ['windows'],
    presentations: LIVE,
    categories: ['behavior', 'validation'],
    covers: ['waitsForActivity', 'optIn'],
    oracle: 'Prompt 2.4.1A1-M1 safety rules and the A3 supplement (fail closed, cancellation final, no forced restart).',
    history: [],
    subjects: ['src/core/softwareUpdateManager.ts'],
    tests: ['tests/autoInstallLifecycle241A3.test.tsx', 'tests/dualVerification241A1M1.test.tsx'],
    mutants: [
      // The first version of this mutant only removed `autoInstallCancelled = true`. It survived because it was
      // equivalent: the decision flag alone already keeps a cancelled countdown from returning in that start. This one
      // undoes the cancellation the way a regression would, by letting the next registration decide again.
      { id: 'autoInstall.cancelNotFinal', kind: 'remove-branch', file: 'src/core/softwareUpdateManager.ts', simulates: 'A cancellation is undone by the next guard registration.',
        edits: [{ find: '    this.autoInstallCancelled = true;\n', replace: '    this.autoInstallDecided = false;\n' }] },
      { id: 'autoInstall.noFinalCheck', kind: 'bypass-authorization', file: 'src/core/softwareUpdateManager.ts', simulates: 'The final readiness check is skipped when the countdown ends.',
        edits: [{ find: '    // Checked again: an alarm may have started, or text been typed, during the countdown.\n    if (!this.autoInstallWaits(version)) return;\n', replace: '' }] },
      { id: 'autoInstall.guardErrorIgnored', kind: 'swallow-failure', file: 'src/core/softwareUpdateManager.ts', simulates: 'A failing readiness check counts as ready.',
        edits: [{ find: "    try { reason = this.autoInstallGuard(manifest); } catch { reason = 'Planaday could not check alarms and unsaved work'; }", replace: '    try { reason = this.autoInstallGuard(manifest); } catch { reason = null; }' }] },
    ],
  },
  {
    id: 'backup.restore.safe',
    feature: 'backup.restore',
    title: 'A restore merges by revision and never leaves the device half-restored',
    purpose: 'Restoring a backup never loses newer work on this device.',
    preconditions: ['Local records and a backup with older, newer and missing records.'],
    actions: ['Preview and restore in merge, skip or replace mode; a restore that fails part-way; undo.'],
    expected: [
      'Merge adds missing records, updates older ones and keeps newer local ones.',
      'A failure part-way leaves the device unchanged.',
      'An export round-trips and the restore can be undone without hard deletion; restored alarms stay off.',
    ],
    persisted: ['records', 'settings (selected categories)'],
    undo: 'Restore undo leaves records that changed afterwards alone.',
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'recovery', 'import_export', 'migration'],
    covers: ['mergeByRevision', 'failSafe', 'undoRestore', 'exportArchive', 'keepsIdentity', 'preview'],
    oracle: 'AUDIT-019 safe restore requirements and the backup-restore critical workflow.',
    history: [],
    subjects: ['src/core/restore.ts', 'src/core/backup.ts'],
    tests: ['tests/safeRestore.test.ts'],
    mutants: [
      { id: 'restore.backupAlwaysWins', kind: 'remove-branch', file: 'src/core/restore.ts', simulates: 'A backup overwrites newer local records.',
        edits: [{ find: '  if (a.rev !== b.rev) return a.rev > b.rev ? 1 : -1;', replace: '  if (a.rev !== b.rev) return 1;' }] },
    ],
  },
  {
    id: 'time.timers.countdown',
    feature: 'time.timers',
    title: 'A timer finishes on time, repeats back to back, and rings once',
    purpose: 'A wall-clock change neither ends nor extends a timer, and repeats never drift.',
    preconditions: ['A running timer with a monotonic anchor; optional auto-repeat.'],
    actions: ['Let it run across a wall-clock change, finish a round, deliver the finish from Android and from the planner.'],
    expected: ['Remaining time follows the monotonic clock; a restored anchor never adds time.', 'The next round starts from the previous deadline unless it would end within a second.', 'One completion sound.'],
    platforms: ['android', 'windows', 'web'],
    presentations: LIVE,
    categories: ['behavior', 'native'],
    covers: ['monotonic', 'autoRepeat', 'oneSound', 'nativeAuthority'],
    oracle: 'Prompt 1.2 timer audit (Android follows the stored timer; one completion sound) and the monotonic countdown requirement.',
    history: [],
    subjects: ['src/core/alarmSchedule.ts', 'src/core/alarmAuthority.ts'],
    tests: ['tests/timeDeterminism241A2.test.ts', 'tests/timerAuthorityRegression.test.tsx', 'tests/behaviorOracles241A3.test.ts'],
    mutants: [
      { id: 'timers.restoredAnchorAddsTime', kind: 'boundary', file: 'src/core/alarmSchedule.ts', simulates: 'A monotonic reading before the anchor adds time.',
        edits: [{ find: '  const elapsed = Math.max(0, nowPerfMs - anchorPerfMs);', replace: '  const elapsed = nowPerfMs - anchorPerfMs;' }] },
      { id: 'timers.roundsDrift', kind: 'change-units', file: 'src/core/alarmSchedule.ts', simulates: 'Every repeat starts when the planner noticed, so rounds drift.',
        edits: [{ find: '  return Number.isFinite(backToBack) && backToBack - nowMs >= 1000 ? backToBack : nowMs + durationMs;', replace: '  return nowMs + durationMs;' }] },
    ],
  },
];

const BY_ID = new Map(BEHAVIOR_CONTRACTS.map(contract => [contract.id, contract]));

export function behaviorContract(id: string): BehaviorContract | undefined {
  return BY_ID.get(id);
}

/** `[contract:<id>]` or `[contract:<id>:cat,cat]` in a test or describe title. */
export const CONTRACT_TAG = /\[contract:([a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)+)(?::([a-z_,]+))?\]/g;
