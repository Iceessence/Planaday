// Prompt 2.4.1A2 (Checkpoints B and C): the universal feature registry and its presentation integration contract.
//
// A feature is something a person can do or rely on, with a stable, permanent ID (`alarms.skipOccurrence`). This file
// records what only a person can state about it: its purpose, owner, status, dependencies, platforms, the plan for each
// presentation and the evidence. Everything another registry already holds (an action's handler, placements and
// confirmation; a setting's binding, scope and validation; a widget's hosts and size; a module's availability in each
// mode) is referenced by ID and derived from that registry, never copied: there is one authoritative store for each fact
// (scripts/features/feature-tools.ts derives, validates and reports; tests/featureArchitecture241A2.test.ts guards).
//
// A registered identity does not establish functional completion. The status says what is true, the evidence says how
// it was shown, and physical-device acceptance stays pending until the owner has tested it. Generated placeholders
// (`npm run features -- new`) are status `planned` and carry SCAFFOLD markers that the validator refuses in any
// delivered status.
//
// The application does not import this file at start-up; the Help Center (Prompt 2.4.1A9) may read it later.

import type { NavView } from '../types';
import type { LayoutModuleId } from '../layout/layoutModules';
import type { PlacementId } from '../layout/layoutPrefs';
import type { PresentationModeId } from '../presentationMode';

export const FEATURE_REGISTRY_FORMAT = 1;

/** Honest statuses. Only an owner authorization moves a feature to deprecated, replaced or removed. */
export type FeatureStatus =
  | 'implemented'               // works; automated evidence may be partial
  | 'implemented_verified'      // works, with automated evidence for every live presentation it claims
  | 'partial'                   // some of what the feature promises works; `statusNote` says what does not
  | 'platform_specific'         // works on some platforms only; `platforms` says which
  | 'permission_restricted'     // needs a permission or role the person may not have; `permissions` says which
  | 'temporarily_unavailable'   // switched off or broken for a stated reason; `statusNote` says why and until when
  | 'planned'                   // not built; an ID is reserved
  | 'deprecated'                // still works, scheduled for retirement (owner authorization)
  | 'replaced'                  // superseded by `deprecation.replacedBy` (owner authorization)
  | 'removed'                   // retired (owner authorization recorded in release/baselines/retirements.json)
  | 'regression_under_investigation'; // a historical regression is open; `statusNote` names the defect

export const FEATURE_STATUSES: Readonly<Record<FeatureStatus, { label: string; delivered: boolean; needsNote: boolean }>> = {
  implemented: { label: 'Implemented', delivered: true, needsNote: false },
  implemented_verified: { label: 'Implemented and verified', delivered: true, needsNote: false },
  partial: { label: 'Partial', delivered: true, needsNote: true },
  platform_specific: { label: 'Platform-specific', delivered: true, needsNote: true },
  permission_restricted: { label: 'Permission-restricted', delivered: true, needsNote: true },
  temporarily_unavailable: { label: 'Temporarily unavailable', delivered: false, needsNote: true },
  planned: { label: 'Planned', delivered: false, needsNote: false },
  deprecated: { label: 'Deprecated', delivered: true, needsNote: true },
  replaced: { label: 'Replaced', delivered: false, needsNote: true },
  removed: { label: 'Removed', delivered: false, needsNote: true },
  regression_under_investigation: { label: 'Historical regression under investigation', delivered: true, needsNote: true },
};

/** How a feature appears in one presentation (Checkpoint C). */
export type DispositionKind =
  | 'primary_action'            // a visible primary action (floating button, primary toolbar, quick action)
  | 'secondary_action'          // a visible secondary action (overflow menu, secondary toolbar)
  | 'contextual_action'         // on a selected record or in its context menu
  | 'nested_destination'        // a screen, tab or sheet reached from the module
  | 'dropdown_item'             // an item of a dropdown or menu control
  | 'record_control'            // a field or switch in a record's editor
  | 'optional_widget'           // a widget the person may add
  | 'optional_panel'            // an information panel the person may show
  | 'central_setting'           // only in the Settings Center
  | 'user_configurable'         // the person chooses where it appears (module settings placement, surfaces)
  | 'layout_editor_component'   // a component of the Custom Layout Editor (Prompt 2.6)
  | 'platform_specific'         // present on some platforms only; `justification` says which
  | 'unavailable'               // intentionally absent; `justification` says why
  | 'future_dependency';        // the presentation is not delivered yet; `dependsOn` names the batch

export interface PresentationIntegration {
  kind: DispositionKind;
  /** Where a person finds it, in their words. */
  where: string;
  /** The feature's actions offered here, and the placement they are offered in. */
  actions?: readonly string[];
  placement?: PlacementId;
  /** When it is shown only under a condition (Simple shows a module only when it is switched on). */
  condition?: string;
  /** Required for platform_specific, unavailable and future_dependency. */
  justification?: string;
  /** The batch a future presentation depends on (future_dependency). */
  dependsOn?: string;
  /** Test files, or `audit:<view>` for the interaction audit's workflow in that view, that reach it in this mode. */
  evidence?: readonly string[];
}

export type PlatformSupport = 'full' | 'partial' | 'none';

export interface FeatureDependency {
  feature: string;
  /** requires: does not work without it. data: reads its records. enhances: works without it, better with it. */
  kind: 'requires' | 'data' | 'enhances';
  note?: string;
}

export interface FeatureDefinition {
  id: string;
  title: string;
  summary: string;
  /** The module that owns the feature's behaviour and records. */
  owner: LayoutModuleId | 'app';
  /** Other modules whose screens show or use it. */
  affects?: readonly LayoutModuleId[];
  parent?: string;
  /** The first release that had it (`baseline` for the application before the development program), the last that changed it, and how often it changed. */
  introduced: string;
  lastModified: string;
  revision: number;
  status: FeatureStatus;
  statusNote?: string;
  /** What the person can do or rely on, one statement each. */
  capabilities: readonly string[];
  dependencies?: readonly FeatureDependency[];
  /** Registered IDs this feature consists of (validated against their registries). */
  actions?: readonly string[];
  settings?: readonly string[];
  widgets?: readonly string[];
  surfaces?: readonly string[];
  /** Stable IDs of controls that are not placeable actions (a switch in one record's editor). */
  controls?: readonly string[];
  /** Record types and fields it reads or writes. */
  records?: readonly { type: string; fields?: readonly string[] }[];
  /** Device or application preferences it stores, as `device.<path>` or `settings.<path>`. */
  preferences?: readonly string[];
  views: readonly NavView[];
  platforms: Readonly<Record<'android' | 'windows' | 'web', PlatformSupport>>;
  platformNote?: string;
  presentations: Readonly<Record<PresentationModeId, PresentationIntegration>>;
  /** Android permissions or server roles it needs. */
  permissions?: readonly string[];
  /** Needs a signed-in account, a connection or a selected record. */
  context?: { signedIn?: boolean; online?: boolean; record?: boolean };
  offline: 'full' | 'read_only' | 'none';
  sync: 'synced' | 'device_only' | 'not_stored';
  visibility: 'default' | 'optional' | 'advanced' | 'hidden';
  accessibility: readonly string[];
  verification: {
    tests: readonly string[];
    /** Interaction audit workflows (`audit:<view>`) and stages (`audit:@alarm-ring`). */
    audits?: readonly string[];
    /** Physical-device acceptance by the owner. Never claimed by a developer. */
    physical: 'pending' | 'not_applicable';
  };
  /** Database versions or migration notes that keep earlier data working. */
  migration?: readonly string[];
  docs: readonly string[];
  design?: readonly string[];
  /** Source files whose change affects the feature and that analysis cannot find from the IDs above. */
  sources?: readonly string[];
  deprecation?: { since: string; replacedBy?: string; authorization: string };
}

const LIVE_EVERYWHERE = 'Opens the module and starts it there; the module runs its own editor, validation and confirmation.';

const futurePresentations = {
  minimalist: { kind: 'future_dependency', where: 'Not delivered.', dependsOn: 'Prompt 2.5 (Minimalist)', justification: 'Minimalist is a reserved mode that no selector can activate; its integration is planned with the mode.' },
  custom: { kind: 'future_dependency', where: 'Not delivered.', dependsOn: 'Prompt 2.6 (Custom Layout Editor)', justification: 'Custom is a reserved mode; the Custom Layout Editor will place this feature as a component.' },
} as const satisfies Partial<Record<PresentationModeId, PresentationIntegration>>;

export const FEATURE_REGISTRY: readonly FeatureDefinition[] = [
  {
    id: 'chores.recurrence.calendarUnits',
    title: 'Chores repeat in calendar units',
    summary: 'A chore repeats every N days, weeks, months or years, counted on the calendar.',
    // Due dates computed by recurrence are read by Today, Calendar, the period planner, Home, Quick Glance and Custom Tabs.
    owner: 'chores', affects: ['today', 'calendar', 'planner', 'home', 'quick_glance', 'custom_tab'],
    introduced: '5.1.6', lastModified: '5.1.6', revision: 1, status: 'implemented_verified',
    capabilities: [
      'Choose days, weeks, months or years for a chore’s repeat interval; 30 days never silently becomes 1 month.',
      'Monthly and yearly chores keep their day of the month (31 January → 28 February → 31 March) and leap days.',
      'Dates advance by calendar days, unaffected by daylight-saving transitions.',
      'New chores take the workspace default interval and unit.',
    ],
    dependencies: [{ feature: 'chores.snooze', kind: 'enhances', note: 'Quick snooze uses the same unit choice.' }],
    actions: ['chores.create'],
    settings: ['chores.defaults.recurrence', 'chores.defaults.recurrenceUnit'],
    surfaces: ['chores.action.create'],
    records: [{ type: 'chore', fields: ['intervalDays', 'intervalValue', 'intervalUnit', 'recurrenceAnchorDay', 'nextDueDate'] }],
    views: ['chores'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'record_control', where: 'Chores → New chore → Repeats every (number and unit).', actions: ['chores.create'], placement: 'fab', evidence: ['tests/choresUnitsSnooze24f1.test.tsx', 'audit:chores'] },
      advanced: { kind: 'record_control', where: 'Chores → New chore or edit → Repeats every.', actions: ['chores.create'], placement: 'fab', evidence: ['tests/choresUnitsSnooze24f1.test.tsx', 'audit:chores'] },
      phone: { kind: 'record_control', where: 'Chores (phone screen) → New chore → Repeats every.', actions: ['chores.create'], placement: 'fab', evidence: ['audit:chores'] },
      game_menu: { kind: 'record_control', where: 'Chores tile → New chore quick action → Repeats every.', actions: ['chores.create'], placement: 'quickActions', evidence: ['audit:chores'] },
      computer: { kind: 'record_control', where: 'Chores in the Computer frame → New chore → Repeats every.', actions: ['chores.create'], placement: 'primaryToolbar', evidence: ['audit:chores'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: ['The unit is a labelled select; the number is a numeric field with its own label (INPUT_CONTROLS).'],
    verification: { tests: ['tests/choresUnitsSnooze24f1.test.tsx', 'tests/timeDeterminism241A2.test.ts'], audits: ['audit:chores'], physical: 'pending' },
    migration: ['Chores from before 5.1.6 have only intervalDays and read as that many days; nothing is rewritten.'],
    docs: ['docs/development-program/phases/02.md'],
    sources: ['src/core/recurrence.ts', 'src/core/choreEngine.ts'],
  },
  {
    id: 'chores.snooze',
    title: 'Chore snooze',
    summary: 'Push a due chore back by the global default or by the chore’s own snooze interval.',
    owner: 'chores',
    introduced: '5.1.6', lastModified: '5.1.6', revision: 1, status: 'implemented',
    capabilities: ['Quick snooze follows the global default unless the chore has its own interval.', 'The default is a value and a unit.'],
    settings: ['chores.defaults.snoozeValue', 'chores.defaults.snoozeUnit'],
    records: [{ type: 'chore', fields: ['snoozeMode', 'snoozeValue', 'snoozeUnit'] }],
    views: ['chores'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'contextual_action', where: 'A due chore’s Snooze button.', evidence: ['tests/choresUnitsSnooze24f1.test.tsx'] },
      advanced: { kind: 'contextual_action', where: 'A due chore’s Snooze button.', evidence: ['tests/choresUnitsSnooze24f1.test.tsx'] },
      phone: { kind: 'contextual_action', where: 'A due chore’s Snooze button on the phone screen.' },
      game_menu: { kind: 'contextual_action', where: 'Inside Chores, a due chore’s Snooze button.' },
      computer: { kind: 'contextual_action', where: 'Inside Chores, a due chore’s Snooze button.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: ['The snooze button names the interval it applies.'],
    verification: { tests: ['tests/choresUnitsSnooze24f1.test.tsx'], physical: 'pending' },
    docs: ['docs/development-program/phases/02.md'],
    sources: ['src/core/recurrence.ts'],
  },
  {
    id: 'alarms.schedule',
    title: 'Alarm schedule',
    summary: 'Alarms ring at their wall-clock time on their days, once or repeating.',
    owner: 'time_suite', affects: ['today'],
    introduced: 'baseline', lastModified: '5.1.10', revision: 4, status: 'implemented_verified',
    capabilities: [
      'An alarm rings at its time on the chosen weekdays, or once on a date.',
      'The next ring is shown with a countdown.',
      'A time zone change keeps the alarm on the wall clock of the new zone.',
    ],
    actions: ['time.createAlarm'],
    settings: ['time_suite.alarm.snooze', 'time_suite.alarm.profile', 'time_suite.alarm.ramp', 'time_suite.alarm.countdown', 'time_suite.notifications'],
    widgets: ['next_alarm'],
    records: [{ type: 'alarm', fields: ['time', 'enabled', 'scheduleType', 'repeatDays', 'scheduleDate', 'skipNext'] }],
    views: ['alarms'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    platformNote: 'Android rings through its exact native alarm even when Planaday is closed; Windows and the browser ring while Planaday runs.',
    presentations: {
      simple: { kind: 'primary_action', where: 'Clock & Alarms → New alarm.', actions: ['time.createAlarm'], placement: 'fab', condition: 'Clock & Alarms is shown in Simple only when it is switched on.', evidence: ['tests/alarmAuthority.test.tsx'] },
      advanced: { kind: 'primary_action', where: 'Clock & Alarms → New alarm.', actions: ['time.createAlarm'], placement: 'fab', evidence: ['tests/alarmAuthority.test.tsx', 'audit:alarms'] },
      phone: { kind: 'primary_action', where: 'Alarms → New alarm.', actions: ['time.createAlarm'], placement: 'fab', evidence: ['audit:alarms'] },
      game_menu: { kind: 'primary_action', where: 'Clock & Alarms tile → New alarm quick action.', actions: ['time.createAlarm'], placement: 'quickActions', evidence: ['audit:alarms'] },
      computer: { kind: 'primary_action', where: 'Clock & Alarms → New alarm in the module toolbar.', actions: ['time.createAlarm'], placement: 'primaryToolbar', evidence: ['audit:alarms'] },
      ...futurePresentations,
    },
    permissions: ['android.permission.SCHEDULE_EXACT_ALARM', 'android.permission.USE_FULL_SCREEN_INTENT', 'android.permission.POST_NOTIFICATIONS'],
    offline: 'full', sync: 'synced', visibility: 'optional',
    accessibility: ['The alarm time field is labelled “Alarm time”; the ringing dialog keeps focus until dismissed.'],
    verification: { tests: ['tests/alarmAuthority.test.tsx', 'tests/alarmTimingAndPermissions.test.tsx', 'tests/upgrades.test.ts', 'tests/timeDeterminism241A2.test.ts'], audits: ['audit:alarms'], physical: 'pending' },
    docs: ['docs/development-program/ALARM_PINS_AND_TIME_BAR.md'],
    sources: ['src/core/alarmSchedule.ts', 'src/core/alarmAuthority.ts', 'src/core/AppContext.tsx', 'src/modules/time/AlarmEditorSheet.tsx'],
  },
  {
    id: 'alarms.schedule.daylightSaving',
    title: 'Alarms across daylight-saving changes',
    summary: 'An alarm in the hour a spring-forward change skips rings at the time the clock then shows; a repeated hour rings once.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.10', lastModified: '5.1.10', revision: 1, status: 'implemented',
    statusNote: 'The planner’s own check (Windows and the browser) now matches the schedule Android already used (D-2.4.1A2-DST-01). After an app restart inside a repeated hour, the planner may ring the second 01:30 once more (KNOWN_ISSUES).',
    capabilities: ['A 02:30 alarm rings at 03:30 on a spring-forward day, as planned.', 'A fall-back day plans one occurrence per date.'],
    dependencies: [{ feature: 'alarms.schedule', kind: 'requires' }],
    records: [{ type: 'alarm', fields: ['time', 'repeatDays', 'skippedOccurrences'] }],
    views: ['alarms'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'nested_destination', where: 'No control: alarms in Clock & Alarms follow it.', condition: 'Clock & Alarms is shown in Simple only when it is switched on.' },
      advanced: { kind: 'nested_destination', where: 'No control: every alarm follows it.' },
      phone: { kind: 'nested_destination', where: 'No control: every alarm follows it.' },
      game_menu: { kind: 'nested_destination', where: 'No control: every alarm follows it.' },
      computer: { kind: 'nested_destination', where: 'No control: every alarm follows it.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'hidden',
    accessibility: ['No interface of its own.'],
    verification: { tests: ['tests/timeDeterminism241A2.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/KNOWN_ISSUES.md', 'docs/development-program/DEFECT_INVENTORY.md'],
    sources: ['src/core/alarmSchedule.ts'],
  },
  {
    id: 'alarms.skipOccurrence',
    title: 'Skip one alarm occurrence',
    summary: 'Skip a single upcoming occurrence of a repeating alarm and undo the skip, without turning the alarm off.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.6', lastModified: '5.1.6', revision: 1, status: 'implemented',
    statusNote: 'Tests exercise the Upcoming tab and Skip on the Alarms screen, which is the same screen in every mode, and the interaction audit reaches that screen in all five live modes; no automated check opens the Upcoming tab inside Game Menu or Computer yet.',
    capabilities: [
      'The rolling Upcoming Alarms list shows the next occurrences inside a window of 1 to 48 hours (12 by default).',
      '“Skip this one” skips that occurrence only; a later occurrence can be skipped without the nearest one.',
      'Undo restores a skipped occurrence until it has passed; a ringing occurrence cannot be skipped.',
      'Skips sync, and a late sync never brings a skipped occurrence back.',
    ],
    dependencies: [{ feature: 'alarms.schedule', kind: 'requires' }],
    actions: ['time.upcomingAlarms'],
    settings: ['time_suite.alarm.upcomingOverview', 'time_suite.alarm.upcomingWindowHours', 'time_suite.alarm.upcomingShowActions', 'time_suite.alarm.upcomingGroupMode', 'time_suite.alarm.advanceReminderEnabled', 'time_suite.alarm.advanceReminderMin'],
    records: [{ type: 'alarm', fields: ['skippedOccurrences', 'unskippedOccurrences'] }],
    views: ['alarms'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    platformNote: 'Android also accepts a skip from its notification while Planaday is closed (pendingSkips).',
    presentations: {
      simple: { kind: 'nested_destination', where: 'Alarms → Upcoming (next 12 h) tab → Skip this one.', condition: 'Clock & Alarms is shown in Simple only when it is switched on.', evidence: ['tests/alarmUpcomingSkip24f1.test.tsx', 'audit:alarms'] },
      advanced: { kind: 'nested_destination', where: 'Alarms → Upcoming (next 12 h) tab → Skip this one; the Upcoming alarms action can also be placed in a toolbar or menu.', evidence: ['tests/alarmUpcomingSkip24f1.test.tsx', 'audit:alarms'] },
      phone: { kind: 'nested_destination', where: 'Alarms → Upcoming (next 12 h) tab → Skip this one.', evidence: ['tests/alarmUpcomingSkip24f1.test.tsx', 'audit:alarms'] },
      game_menu: { kind: 'nested_destination', where: 'Clock & Alarms → Alarms → Upcoming (next 12 h) tab → Skip this one.', evidence: ['audit:alarms'] },
      computer: { kind: 'nested_destination', where: 'Clock & Alarms → Alarms → Upcoming (next 12 h) tab → Skip this one.', evidence: ['audit:alarms'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: ['Each occurrence’s Skip and Undo buttons name the alarm and time.'],
    verification: { tests: ['tests/alarmUpcomingSkip24f1.test.tsx', 'tests/timeDeterminism241A2.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/phases/02.md'],
    sources: ['src/core/alarmSchedule.ts', 'src/modules/time/TimeSuiteView.tsx'],
  },
  {
    id: 'alarms.pins',
    title: 'Pinned alarms and the Time Suite bar',
    summary: 'Pin an alarm to the Android notification shade, to Planaday’s Time Suite bar, to both or to neither.',
    owner: 'time_suite', parent: 'alarms.schedule', affects: ['today'],
    introduced: '5.1.8', lastModified: '5.1.8', revision: 1, status: 'implemented',
    statusNote: 'Tests exercise both pins and the Pinned tab on the Alarms screen, which is the same screen in every mode, and the interaction audit reaches that screen in all five live modes; no automated check pins an alarm inside Game Menu or Computer yet.',
    capabilities: ['Two independent pins per alarm, kept per device.', 'The Time Suite bar appears only while something is pinned or running, and can be switched off.', 'Unpin from an Android notification while Planaday is closed.'],
    dependencies: [{ feature: 'alarms.schedule', kind: 'data' }],
    actions: ['time.pinnedAlarms'],
    settings: ['time_suite.bar'],
    controls: ['time_suite.alarm.pin.notification', 'time_suite.alarm.pin.top_bar'],
    preferences: ['device.alarmPins', 'device.timeBar'],
    views: ['alarms'],
    platforms: { android: 'full', windows: 'partial', web: 'partial' },
    platformNote: 'The notification-shade pin needs Android; Windows and the browser have the Time Suite bar pin only.',
    presentations: {
      simple: { kind: 'record_control', where: 'An alarm’s editor or menu → Pin to the notification shade / Pin to the Time Suite bar; Alarms → Pinned tab while something is pinned.', condition: 'Clock & Alarms is shown in Simple only when it is switched on.', evidence: ['tests/alarmPins241A1.test.tsx', 'audit:alarms'] },
      advanced: { kind: 'record_control', where: 'An alarm’s editor or menu; Alarms → Pinned tab while something is pinned.', evidence: ['tests/alarmPins241A1.test.tsx', 'audit:alarms'] },
      phone: { kind: 'record_control', where: 'An alarm’s editor or menu; Alarms → Pinned tab while something is pinned.', evidence: ['tests/alarmPins241A1.test.tsx', 'audit:alarms'] },
      game_menu: { kind: 'record_control', where: 'Clock & Alarms → an alarm’s editor or menu; Alarms → Pinned tab while something is pinned.', evidence: ['audit:alarms'] },
      computer: { kind: 'record_control', where: 'Clock & Alarms → an alarm’s editor or menu; Alarms → Pinned tab while something is pinned.', evidence: ['audit:alarms'] },
      ...futurePresentations,
    },
    permissions: ['android.permission.POST_NOTIFICATIONS'],
    offline: 'full', sync: 'device_only', visibility: 'optional',
    accessibility: ['Both pin switches are labelled; the Time Suite bar is a landmark with its own name.'],
    verification: { tests: ['tests/alarmPins241A1.test.tsx', 'tests/alarmColdStart241A1.test.tsx'], physical: 'pending' },
    docs: ['docs/development-program/ALARM_PINS_AND_TIME_BAR.md'],
    sources: ['src/core/alarmPins.ts'],
  },
  {
    id: 'alarms.ringing.backProtection',
    title: 'A ringing alarm survives Back',
    summary: 'The ringing alarm dialog stays open on Back until the person dismisses or snoozes it.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.2', lastModified: '5.1.10', revision: 2, status: 'implemented_verified',
    statusNote: 'Prompt 2.4.1A2 adds a deliberately ringing alarm to the interaction audit, in one configuration of each live mode.',
    capabilities: ['Back, the Android Back gesture and the mouse Back button leave the ringing dialog open.', 'Dismiss closes it and opens Today; Snooze rings again later.'],
    dependencies: [{ feature: 'alarms.schedule', kind: 'requires' }],
    views: ['alarms', 'today'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    platformNote: 'With Planaday closed, Android shows its own full-screen alarm instead of the in-app dialog.',
    presentations: {
      simple: { kind: 'nested_destination', where: 'The ringing dialog over any screen.', condition: 'Clock & Alarms is shown in Simple only when it is switched on; an enabled alarm rings either way.', evidence: ['audit:@alarm-ring'] },
      advanced: { kind: 'nested_destination', where: 'The ringing dialog over any screen.', evidence: ['audit:@alarm-ring', 'tests/phoneModeBack21.test.tsx'] },
      phone: { kind: 'nested_destination', where: 'The ringing dialog over any screen.', evidence: ['audit:@alarm-ring', 'tests/phoneModeBack21.test.tsx'] },
      game_menu: { kind: 'nested_destination', where: 'The ringing dialog over the menu or a module.', evidence: ['audit:@alarm-ring'] },
      computer: { kind: 'nested_destination', where: 'The ringing dialog over any screen.', evidence: ['audit:@alarm-ring'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: ['The dialog is modal, labelled by the alarm title and keeps focus inside.'],
    verification: { tests: ['tests/phoneModeBack21.test.tsx', 'tests/interactionAuditCleanup241A2.test.ts'], audits: ['audit:@alarm-ring'], physical: 'pending' },
    docs: ['docs/development-program/INTERACTION_COVERAGE.md', 'docs/development-program/OVERLAY_POLICY.md'],
    sources: ['src/components/Common/GlobalAlarmRingModal.tsx', 'src/components/Common/ModalDialog.tsx'],
  },
  {
    id: 'music.playback.offline',
    title: 'Offline music playback',
    summary: 'Play downloaded songs without a connection to the music server.',
    owner: 'music', affects: ['today'],
    introduced: 'baseline', lastModified: '5.1.2', revision: 3, status: 'platform_specific',
    statusNote: 'Downloads are kept by the Android and Windows apps; a browser keeps only what its storage allows.',
    capabilities: ['Download songs, albums and playlists for offline use.', 'Offline songs play with the transport controls, the mini player and the queue.', 'Artwork pinned for offline use stays available.'],
    dependencies: [{ feature: 'music.transport', kind: 'requires' }],
    actions: ['music.playPause', 'music.next', 'music.previous', 'music.shuffle'],
    settings: ['music.audio'],
    widgets: ['now_playing'],
    views: ['music'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    presentations: {
      simple: { kind: 'unavailable', where: 'Music is not shown in Simple unless it is switched on.', condition: 'Shown when Music is switched on.', justification: 'Simple shows the core planner; Music is an advanced feature the person switches on.' },
      advanced: { kind: 'nested_destination', where: 'Music → Library → Downloaded; the mini player.', evidence: ['audit:music'] },
      phone: { kind: 'nested_destination', where: 'Music → Library → Downloaded; the mini player.', evidence: ['audit:music'] },
      game_menu: { kind: 'nested_destination', where: 'Music tile → open → Downloaded.', evidence: ['audit:music'] },
      computer: { kind: 'nested_destination', where: 'Music → Downloaded in the library pane.', evidence: ['audit:music'] },
      ...futurePresentations,
    },
    context: { signedIn: false, online: false },
    offline: 'full', sync: 'device_only', visibility: 'optional',
    accessibility: ['Transport buttons are labelled and reachable with the keyboard and a controller.'],
    verification: { tests: ['tests/musicDownloads21.test.ts'], audits: ['audit:music'], physical: 'pending' },
    docs: ['docs/music'],
    sources: ['src/core/offlineMusic.ts'],
  },
  {
    id: 'music.transport',
    title: 'Music transport from anywhere',
    summary: 'Play, pause, skip and shuffle from any placement without leaving the current screen.',
    owner: 'music',
    introduced: '5.1.5', lastModified: '5.1.5', revision: 1, status: 'implemented',
    capabilities: ['Transport actions run through global handlers, the same services the mini player calls.'],
    actions: ['music.playPause', 'music.next', 'music.previous', 'music.shuffle'],
    views: ['music'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'unavailable', where: 'Music is not shown in Simple unless it is switched on.', condition: 'Shown when Music is switched on.', justification: 'Simple shows the core planner; Music is an advanced feature the person switches on.' },
      advanced: { kind: 'user_configurable', where: 'Quick actions and the mini player.', actions: ['music.playPause', 'music.next'], placement: 'quickActions', evidence: ['tests/registry24.test.ts'] },
      phone: { kind: 'user_configurable', where: 'The mini player and quick actions.', actions: ['music.playPause'], placement: 'quickActions' },
      game_menu: { kind: 'primary_action', where: 'Quick-actions bar.', actions: ['music.playPause', 'music.next', 'music.previous'], placement: 'quickActions' },
      computer: { kind: 'secondary_action', where: 'The music toolbar and quick actions.', actions: ['music.playPause', 'music.next', 'music.previous', 'music.shuffle'], placement: 'primaryToolbar' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: ['Each transport action has a text label and a shortcut where the layout offers one.'],
    verification: { tests: ['tests/registry24.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
    sources: ['src/core/registry/globalActions.ts'],
  },
  {
    id: 'layouts.moduleOverride',
    title: 'A module in its own layout',
    summary: 'Show one module in another presentation than the rest of the app (for example Tasks in Computer while the app uses Phone).',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.5', lastModified: '5.1.7', revision: 2, status: 'implemented',
    capabilities: ['Choose a module-level layout from the delivered modes.', 'Moving between modules crosses presentations without losing state.', 'Previews run no action until the person applies the layout.'],
    preferences: ['device.layout.contexts.default.moduleOverrides'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Layouts → Module layouts.', evidence: ['tests/layoutPreferences24.test.ts'] },
      advanced: { kind: 'central_setting', where: 'Settings → Layouts → Module layouts, and a module’s Layout and settings page.', evidence: ['tests/layoutPreferences24.test.ts', 'audit:mixed'] },
      phone: { kind: 'central_setting', where: 'Settings → Layouts → Module layouts.', evidence: ['audit:mixed'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Layouts → Module layouts.' },
      computer: { kind: 'central_setting', where: 'Settings → Layouts → Module layouts.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'advanced',
    accessibility: ['Layout choices are radio groups with descriptions.'],
    verification: { tests: ['tests/layoutPreferences24.test.ts', 'tests/interactionAuditMatrix241A1.test.ts'], audits: ['audit:mixed'], physical: 'pending' },
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
    sources: ['src/core/layout/layoutPrefs.ts', 'src/core/layout/modulePresentation.tsx'],
  },
  {
    id: 'settings.individualPlacement',
    title: 'Settings shown inside their module',
    summary: 'Show a chosen setting inside its module’s sheet, section or header, with the same value as in the Settings Center.',
    owner: 'app', affects: ['tasks', 'chores', 'calendar', 'time_suite', 'today', 'notes'],
    introduced: '5.1.5', lastModified: '5.1.7', revision: 2, status: 'implemented',
    capabilities: ['A setting has one owner and one stored value wherever it is shown.', 'Placements follow the containers each layout supports, with a stated fallback on narrow screens.'],
    settings: ['tasks.defaults.priority', 'chores.defaults.recurrence', 'calendar.grid.interval'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'user_configurable', where: 'A module’s Layout and settings page → Show in module.', evidence: ['tests/settingsPlacement241.test.tsx'] },
      advanced: { kind: 'user_configurable', where: 'A module’s Layout and settings page → Show in module.', evidence: ['tests/settingsPlacement241.test.tsx'] },
      phone: { kind: 'user_configurable', where: 'A module’s Layout and settings page; shown in a sheet on narrow screens.', evidence: ['tests/settingsPlacement241.test.tsx'] },
      game_menu: { kind: 'user_configurable', where: 'A module’s Layout and settings page.' },
      computer: { kind: 'user_configurable', where: 'A module’s Layout and settings page; shown in the inspector or toolbar.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'advanced',
    accessibility: ['A placed setting keeps the label and description it has in the Settings Center.'],
    verification: { tests: ['tests/settingsPlacement241.test.tsx', 'tests/settingsCoverage241.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/REGISTRY_INVENTORY.md'],
    sources: ['src/core/layout/settingsPlacement.ts'],
  },
  {
    id: 'tasks.create',
    title: 'Create a task',
    summary: 'Add a task from the Tasks screen, Today’s quick add or any placement of the New task action.',
    owner: 'tasks', affects: ['today'],
    introduced: 'baseline', lastModified: '5.1.5', revision: 2, status: 'implemented_verified',
    capabilities: ['New task opens the Tasks editor wherever the action is placed.', 'Today’s quick add creates a task without leaving Today.', 'Undo removes a task just created.'],
    actions: ['tasks.create', 'today.quickAdd'],
    settings: ['tasks.defaults.priority', 'tasks.defaults.estimate'],
    surfaces: ['tasks.action.create', 'today.action.create'],
    records: [{ type: 'task', fields: ['title', 'status', 'priority', 'dueDate', 'doDate'] }],
    views: ['tasks', 'today'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'primary_action', where: 'Tasks → New task; Today → quick add.', actions: ['tasks.create', 'today.quickAdd'], placement: 'fab', evidence: ['audit:tasks', 'audit:today'] },
      advanced: { kind: 'primary_action', where: 'Tasks → New task; Today → quick add.', actions: ['tasks.create', 'today.quickAdd'], placement: 'fab', evidence: ['audit:tasks', 'audit:today'] },
      phone: { kind: 'primary_action', where: 'Tasks → New task button.', actions: ['tasks.create'], placement: 'fab', evidence: ['audit:tasks'] },
      game_menu: { kind: 'primary_action', where: 'Tasks tile → New task quick action.', actions: ['tasks.create'], placement: 'quickActions', evidence: ['audit:tasks'] },
      computer: { kind: 'primary_action', where: 'Tasks → New task in the module toolbar.', actions: ['tasks.create'], placement: 'primaryToolbar', evidence: ['audit:tasks'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: ['The editor’s title field is labelled and receives focus; Save is reachable above the on-screen keyboard.'],
    verification: { tests: ['tests/registry24.test.ts'], audits: ['audit:tasks', 'audit:today'], physical: 'pending' },
    docs: ['docs/development-program/INTERACTION_COVERAGE.md'],
  },
  {
    id: 'updates.verificationStatus',
    title: 'AI Verified and Personally Verified in Software Updates',
    summary: 'Software Updates shows whether a release is AI Verified and lets the owner record their own testing as Personally Verified.',
    owner: 'settings',
    introduced: '5.1.9', lastModified: '5.1.9', revision: 1, status: 'implemented',
    capabilities: ['Each release shows its AI Verified state from the signed channel.', 'Personally Verified is the owner’s own record, kept on the device, never in a release.', 'A scripted confirmation is refused.'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    platformNote: 'The browser build shows the channel but installs nothing.',
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Software Updates.', evidence: ['audit:@settings-page:updates'] },
      advanced: { kind: 'central_setting', where: 'Settings → Software Updates.', evidence: ['audit:@settings-page:updates'] },
      phone: { kind: 'central_setting', where: 'Settings → Software Updates.', evidence: ['audit:@settings-page:updates'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Software Updates.', evidence: ['audit:@settings-page:updates'] },
      computer: { kind: 'central_setting', where: 'Settings → Software Updates.', evidence: ['audit:@settings-page:updates'] },
      ...futurePresentations,
    },
    offline: 'read_only', sync: 'device_only', visibility: 'default',
    accessibility: ['The release history is a list with each release’s version and states as text.'],
    verification: { tests: ['tests/dualVerification241A1M1.test.tsx'], audits: ['audit:@settings-page:updates'], physical: 'pending' },
    docs: ['docs/development-program/RELEASE_GOVERNANCE.md', 'docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md'],
    sources: ['src/core/softwareUpdate.ts'],
  },
  {
    id: 'presentations.minimalist',
    title: 'Minimalist presentation',
    summary: 'A reserved presentation mode with a reduced interface.',
    owner: 'app',
    introduced: '5.1.5', lastModified: '5.1.5', revision: 1, status: 'planned',
    capabilities: ['The ID is reserved; no selector, profile or import can activate it.'],
    views: ['settings'],
    platforms: { android: 'none', windows: 'none', web: 'none' },
    presentations: {
      simple: { kind: 'unavailable', where: 'Not selectable.', justification: 'Planned mode; activation is refused until it is delivered.' },
      advanced: { kind: 'unavailable', where: 'Not selectable.', justification: 'Planned mode; activation is refused until it is delivered.' },
      phone: { kind: 'unavailable', where: 'Not selectable.', justification: 'Planned mode; activation is refused until it is delivered.' },
      game_menu: { kind: 'unavailable', where: 'Not selectable.', justification: 'Planned mode; activation is refused until it is delivered.' },
      computer: { kind: 'unavailable', where: 'Not selectable.', justification: 'Planned mode; activation is refused until it is delivered.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'hidden',
    accessibility: ['Not applicable until delivered.'],
    verification: { tests: ['tests/phoneModeBack21.test.tsx'], physical: 'not_applicable' },
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
  },
];

const BY_ID = new Map(FEATURE_REGISTRY.map(feature => [feature.id, feature]));

export function featureDefinition(id: string): FeatureDefinition | undefined {
  return BY_ID.get(id);
}

export const LIVE_PRESENTATIONS = ['simple', 'advanced', 'phone', 'game_menu', 'computer'] as const satisfies readonly PresentationModeId[];
export const FUTURE_PRESENTATIONS = ['minimalist', 'custom'] as const satisfies readonly PresentationModeId[];
export { LIVE_EVERYWHERE };
