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
import type { FeatureArchitecture } from './sharedContracts';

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

/**
 * Prompt 2.4.1A5 (Checkpoint AE §34.2): what kind of thing a feature is. The classification decides where it belongs:
 * persistent configuration sits in the Settings Center by default, essential actions stay inside their workflow.
 */
export const FEATURE_CLASSIFICATIONS = {
  essential_action: 'Essential operational action: stays reachable inside its workflow in every presentation.',
  secondary_action: 'Secondary action: in a menu, an overflow or the record’s own actions, never competing with the primary one.',
  record_editing: 'Record-specific editing: in the record’s editor or sheet, never as global configuration.',
  persistent_configuration: 'Persistent configuration: in the Settings Center by default; on a module screen only where the person places it, or with an owner-approved design disposition.',
  information_display: 'Information display.',
  optional_analytics: 'Optional analytics: a widget or report the person opts into, not permanent statistics.',
  navigation: 'Navigation.',
  widget: 'Widget: placed by the person in a widget region.',
  background_operation: 'Background operation: no control of its own beyond its status and recovery.',
  administrative: 'Administrative capability.',
  security_recovery: 'Security or recovery control: deliberate and confirmed, never one accidental tap away.',
  platform_specific: 'Platform-specific action.',
} as const;
export type FeatureClassification = keyof typeof FEATURE_CLASSIFICATIONS;

/** Where a feature shows by default in one presentation (Checkpoint AE §34.3). */
export type IntegrationVisibility = 'visible' | 'contextual' | 'menu' | 'settings_center' | 'placed_by_person' | 'background' | 'not_applicable';

/** Checkpoint AE §34.3: the integration plan of a new or changed feature in one live presentation. */
export interface PresentationIntegrationPlan {
  location: string;
  reason: string;
  defaultVisibility: IntegrationVisibility;
  /** Whether and how the person can show, hide or move it. */
  configurable: string;
  /** Placement alternatives the person (or a later design) may use. */
  alternatives: string;
  recordContext: string;
  interaction: string;
  responsive: string;
  navigation: string;
  permissions: string;
  effectOnControls: string;
  effectOnWorkflows: string;
  documentation: string;
  verification: string;
}

/**
 * Checkpoint AE: the integration design review a feature needs in the release that introduces or changes it
 * (scripts/features/integration-review.ts enforces it in `npm run features -- check`).
 */
export interface IntegrationReview {
  reviewedIn: string;
  /** §34.1: what was inspected before choosing a placement: never only a component file or free space. */
  inspected: {
    module: string; presentations: string; contracts: readonly string[]; workflows: string; controls: string;
    settings: string; navigation: string; responsive: string; screenshots: string;
    customization: string; permissions: string; platforms: string;
  };
  /** §34.4: at least two viable integrations; exactly one chosen, each with its reason. */
  alternatives: readonly { option: string; chosen: boolean; reason: string }[];
  plans: Readonly<Record<(typeof LIVE_PRESENTATIONS)[number], PresentationIntegrationPlan>>;
  /** A material deviation from the accepted design direction, a major workflow change or reduced accessibility. */
  material: boolean;
  /** Owner review: required for material changes; a required review that is not approved blocks the check. */
  ownerReview: { required: boolean; status: 'not_required' | 'pending' | 'approved'; reference?: string; note?: string };
}

export interface FeatureDependency {
  feature: string;
  /** requires: does not work without it. data: reads its records. enhances: works without it, better with it. */
  kind: 'requires' | 'data' | 'enhances';
  note?: string;
}

/**
 * One thing a person can do or rely on (a sub-capability), or one accessibility guarantee, with a stable key (Prompt
 * 2.4.1A3, Checkpoint H). The text may be reworded; the key is permanent. The capability gate compares keys across
 * releases, so removing a statement fails even when another one takes its place and the count stays the same.
 */
export interface FeatureStatement {
  key: string;
  text: string;
  /**
   * Checkpoint J: a delivered capability is covered by a behavioral contract (behaviorContracts.ts `covers`). One that
   * is not says why here, and the generated registry shows it as an unverified claim; it never counts as verified.
   */
  unverified?: string;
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
  /** Prompt 2.4.1A5 (Checkpoint AE): what kind of feature it is (FEATURE_CLASSIFICATIONS). */
  classification: readonly FeatureClassification[];
  /** Prompt 2.4.1A5 (Checkpoint AE): required in the release that introduces or changes the feature. */
  integrationReview?: IntegrationReview;
  /** What the person can do or rely on, one keyed statement each (sub-capabilities). */
  capabilities: readonly FeatureStatement[];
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
  /** Accessibility guarantees (labels, focus, keyboard, controller, screen reader), one keyed statement each. */
  accessibility: readonly FeatureStatement[];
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
  /** Prompt 2.4.1A11: the shared-architecture declaration, required for every feature new or changed since 5.1.19. */
  architecture?: FeatureArchitecture;
}

const LIVE_EVERYWHERE = 'Opens the module and starts it there; the module runs its own editor, validation and confirmation.';

export const LIVE_PRESENTATIONS = ['simple', 'advanced', 'phone', 'game_menu', 'computer'] as const satisfies readonly PresentationModeId[];

const futurePresentations = {
  minimalist: { kind: 'future_dependency', where: 'Not delivered.', dependsOn: 'Prompt 2.5 (Minimalist)', justification: 'Minimalist is a reserved mode that no selector can activate; its integration is planned with the mode.' },
  custom: { kind: 'future_dependency', where: 'Not delivered.', dependsOn: 'Prompt 2.6 (Custom Layout Editor)', justification: 'Custom is a reserved mode; the Custom Layout Editor will place this feature as a component.' },
} as const satisfies Partial<Record<PresentationModeId, PresentationIntegration>>;

// The four location corrections share the existing Layout Explorer and offline Help readers.
// Only the directions changed. The controls, permission checks and user placements remain owned by their modules.
function discoveryReview(location: string, workflow: string, music = false, reviewedIn = '5.1.18'): IntegrationReview {
  return {
    reviewedIn,
    inspected: {
      module: location, presentations: 'Simple, Advanced, Phone, Game Menu and Computer, including module overrides.',
      workflows: workflow, contracts: ['design.guide', 'design.settings', ...(music ? ['design.music'] : [])],
      controls: music ? 'Shuffle Offline appears with stored downloads.' : 'Settings category, module selector and Layout Explorer search.',
      settings: 'Existing Settings Center categories and visibility controls.',
      navigation: 'Open the owning module or Settings destination, without running a command.',
      responsive: 'Search and article stack on narrow screens. Desktop supports adjacent panes.',
      screenshots: 'Existing Guide, Settings and Music references remain the visual controls.',
      customization: 'Apply actual module visibility and placement. Comparing layouts never changes preferences.',
      permissions: 'Current workspace and device policy still guard navigation.',
      platforms: 'Bundled local reference on Android, Windows and web.',
    },
    alternatives: [
      {option:'Correct the registered location', chosen:true, reason:'Both readers inherit the same instructions.'},
      {option:'Publish a separate instruction on the module screen', chosen:false, reason:'Duplicates Help and adds persistent clutter.'},
    ],
    plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode=>[mode,{
      location, reason:'Point to the existing named control.', defaultVisibility:music?'contextual':'settings_center',
      configurable:'Leave existing personalization unchanged.', alternatives:'Layout Explorer search',
      recordContext:music?'Downloads in the active profile.':'Current device and layout context.',
      interaction:mode==='game_menu'?'Directional focus and confirm.':mode==='phone'?'Tap, read and return.':'Search, read and follow using keyboard or touch.',
      responsive:'Retain wrapping labels and narrow reader support.', navigation:workflow,
      permissions:'Never enable a module, apply a profile or execute an action from content.',
      effectOnControls:'Existing controls and shortcuts stay available.',effectOnWorkflows:'Correct location text only.',
      documentation:'Offline Help and Layout Explorer use the generated feature digest.',
      verification:'tests/helpCenter241A9.test.tsx, layout tests and packaged reader checks.',
    }])) as IntegrationReview['plans'],
    material:false,ownerReview:{required:false,status:'not_required',note:'Location corrections in the existing reader. No public replacement.'},
  };
}

// Prompt 2.4.1A11: the review for a change to a shared contract (one path behind every entry point). The person sees
// no new control; each presentation keeps its controls and placements, and only the shared check changes.
function contractReview(r: {
  module: string; workflow: string; controls: string; navigation: string; permissions: string; effectOnWorkflows: string; verification: string;
  settings?: string; contracts?: readonly string[];
}): IntegrationReview {
  return {
    reviewedIn: '5.1.20',
    inspected: {
      module: r.module, presentations: 'Simple, Advanced, Phone, Game Menu and Computer, including module overrides; Minimalist and Custom stay reserved.',
      contracts: r.contracts ?? ['design.settings'], workflows: r.workflow, controls: r.controls,
      settings: r.settings ?? 'No new preference.', navigation: r.navigation,
      responsive: 'No layout change; refusals are written messages that wrap.', screenshots: 'No pinned reference shows the changed check; the visual gate compares every reference unchanged.',
      customization: 'Every user layout, placement and module override is unchanged.', permissions: r.permissions,
      platforms: 'The same shared code runs on Android, Windows and web.',
    },
    alternatives: [
      { option: 'Enforce once in the shared path every entry point already uses', chosen: true, reason: 'Every presentation and entry point inherits it; no presentation carries its own copy.' },
      { option: 'Add a check to each screen, menu and shortcut', chosen: false, reason: 'Duplicates business logic per presentation and misses entry points added later.' },
    ],
    plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode => [mode, {
      location: 'The shared path behind every entry point; no new control.', reason: 'One check serves every placement.', defaultVisibility: 'background',
      configurable: 'Not configurable; it is a safety rule.', alternatives: 'None needed: the existing controls stay where they are.',
      recordContext: 'The active settings, module switches and request.',
      interaction: mode === 'game_menu' ? 'Directional focus and confirm, as before.' : mode === 'phone' ? 'Tap, as before.' : 'Keyboard, pointer or touch, as before.',
      responsive: 'Unchanged.', navigation: r.navigation, permissions: r.permissions,
      effectOnControls: r.controls, effectOnWorkflows: r.effectOnWorkflows,
      documentation: 'SHARED_ARCHITECTURE_CONTRACTS.md and the Help topics that describe the refusal.', verification: r.verification,
    }])) as IntegrationReview['plans'],
    material: false, ownerReview: { required: false, status: 'not_required', note: 'A shared safety check with a written refusal; no layout, control or placement changes.' },
  };
}

export const FEATURE_REGISTRY: readonly FeatureDefinition[] = [
  {
    id: 'notes.detachAttachment',
    title: 'Remove a file from a note',
    summary: 'Remove one attachment from the open note and use Undo to restore its place.',
    owner: 'notes', introduced: '5.1.17', lastModified: '5.1.17', revision: 1, status: 'implemented',
    classification: ['record_editing', 'secondary_action'],
    capabilities: [
      { key: 'detach', text: 'Remove just the selected file reference, keeping other notes and shared bytes intact.' },
      { key: 'restore', text: 'Undo restores the original order and Redo respects newer edits.' },
    ],
    records: [{ type: 'note', fields: ['attachmentBlobIds'] }], views: ['notes'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'nested_destination', where: 'Notes → open note → Remove attachment.', condition: 'Notes must be enabled.' },
      advanced: { kind: 'nested_destination', where: 'Notes → open note → Remove attachment.' },
      phone: { kind: 'nested_destination', where: 'Notes → open note → Remove attachment.' },
      game_menu: { kind: 'nested_destination', where: 'Notes tile → open note → Remove attachment.' },
      computer: { kind: 'nested_destination', where: 'Notes → open note → Remove attachment.' },
      ...futurePresentations,
    },
    integrationReview: {
      reviewedIn: '5.1.17',
      inspected: {
        module: 'Notes editor', presentations: 'All five presentations use the attachment list in the note editor.',
        contracts: ['design.notes'], workflows: 'Attach, remove a file, Undo and Redo.',
        controls: 'File preview, remove button, feedback and Undo.', settings: 'No additional preferences.',
        navigation: 'The note stays open.', responsive: 'File controls wrap with previews.',
        screenshots: 'Notes design references cover the surrounding editor. File controls depend on content.',
        customization: 'Existing editor placements remain available.', permissions: 'Only writable notes can change.',
        platforms: 'The shared editor and local repository serve Android, Windows and the web.',
      },
      alternatives: [
        { option: 'Action beside each file', chosen: true, reason: 'The affected attachment stays visible.' },
        { option: 'Global remove command', chosen: false, reason: 'A global command needs a separate selection step.' },
      ],
      plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode => [mode, {
        location: 'Notes editor beside each file.', reason: 'The action belongs to one attachment.', defaultVisibility: 'contextual',
        configurable: 'Follows the editor placement.', alternatives: 'Undo also works through the global history control.',
        recordContext: 'Open note and selected file.', interaction: 'Activate the named button, then Undo if needed.',
        responsive: 'The attachment list wraps.', navigation: 'Keep the editor open.', permissions: 'Requires a writable note.',
        effectOnControls: 'File previews and attachment creation remain available.', effectOnWorkflows: 'Sketches and voice memos remain separate.',
        documentation: 'Notes file recovery guidance.', verification: 'Shared file, persistence, stale edit and Undo tests.',
      }])) as IntegrationReview['plans'],
      material: false, ownerReview: { required: false, status: 'not_required', note: 'A contextual action in the existing file list.' },
    },
    offline: 'full', sync: 'synced', visibility: 'optional',
    accessibility: [{ key: 'removeButton', text: 'Each file has a keyboard accessible removal button with an accessible name.' }],
    verification: { tests: ['tests/phase0.test.ts'], audits: ['audit:notes'], physical: 'pending' },
    migration: ['Uses the existing attachment list and history format. Earlier history entries remain readable.'],
    docs: ['docs/development-program/NOTE_ATTACHMENTS.md'],
    sources: ['src/core/repository.ts', 'src/modules/mind/NotesView.tsx'],
  },
  {
    id: 'chores.recurrence.calendarUnits',
    title: 'Chores repeat in calendar units',
    summary: 'A chore repeats every N days, weeks, months or years, counted on the calendar.',
    // Due dates computed by recurrence are read by Today, Calendar, the period planner, Home, Quick Glance and Custom Tabs.
    owner: 'chores', affects: ['today', 'calendar', 'planner', 'home', 'quick_glance', 'custom_tab'],
    introduced: '5.1.6', lastModified: '5.1.6', revision: 1, status: 'implemented_verified',
    classification: ['record_editing'],
    capabilities: [
      { key: 'unitChoice', text: 'Choose days, weeks, months or years for a chore’s repeat interval; 30 days never silently becomes 1 month.' },
      { key: 'dayOfMonth', text: 'Monthly and yearly chores keep their day of the month (31 January → 28 February → 31 March) and leap days.' },
      { key: 'calendarDays', text: 'Dates advance by calendar days, unaffected by daylight-saving transitions.' },
      { key: 'workspaceDefault', text: 'New chores take the workspace default interval and unit.', unverified: 'No behavioral contract test yet; assigned to the Household, Chores and kitchen stage (2.4.3).' },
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
    accessibility: [{ key: 'labelledUnit', text: 'The unit is a labelled select; the number is a numeric field with its own label (INPUT_CONTROLS).' }],
    verification: { tests: ['tests/choresUnitsSnooze24f1.test.tsx', 'tests/timeDeterminism241A2.test.ts', 'tests/behaviorOracles241A3.test.ts'], audits: ['audit:chores'], physical: 'pending' },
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
    classification: ['secondary_action'],
    capabilities: [
      { key: 'globalDefault', text: 'Quick snooze follows the global default unless the chore has its own interval.' },
      { key: 'defaultValueUnit', text: 'The default is a value and a unit; changing it in Settings changes the next quick snooze.' },
      { key: 'individualInterval', text: 'A chore can keep its own snooze interval, which applies to that chore only.' },
      { key: 'dueDateAnchor', text: 'A snooze counts from the chore’s due date, or from today when it is overdue; a repeated request snoozes once and the repeat interval is unchanged.' },
    ],
    settings: ['chores.defaults.snoozeValue', 'chores.defaults.snoozeUnit'],
    records: [{ type: 'chore', fields: ['snoozeMode', 'snoozeValue', 'snoozeUnit', 'snoozedUntil', 'lastSnoozeRequestId'] }],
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
    accessibility: [{ key: 'namedInterval', text: 'The snooze button names the interval it applies.' }],
    verification: { tests: ['tests/choresUnitsSnooze24f1.test.tsx', 'tests/behaviorPreservation241A3.test.ts', 'tests/behaviorOracles241A3.test.ts'], physical: 'pending' },
    migration: ['Chores from before 5.1.6 have no snoozeMode and follow the global default (2 days unless changed); a stored snoozedUntil is kept as it was. A merge with an older client keeps snoozeMode (tests/choresUnitsSnooze24f1.test.tsx).'],
    docs: ['docs/development-program/phases/02.md'],
    sources: ['src/core/recurrence.ts', 'src/core/choreEngine.ts'],
  },
  {
    id: 'alarms.schedule',
    title: 'Alarm schedule',
    summary: 'Alarms ring at their wall-clock time on their days, once or repeating.',
    owner: 'time_suite', affects: ['today'],
    introduced: 'baseline', lastModified: '5.1.10', revision: 4, status: 'implemented_verified',
    classification: ['essential_action', 'record_editing'],
    capabilities: [
      { key: 'weekdaysOrDate', text: 'An alarm rings at its time on the chosen weekdays, or once on a date.' },
      { key: 'countdown', text: 'The next ring is shown with a countdown.' },
      { key: 'timeZone', text: 'A time zone change keeps the alarm on the wall clock of the new zone.' },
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
    accessibility: [{ key: 'labelledTime', text: 'The alarm time field is labelled “Alarm time”; the ringing dialog keeps focus until dismissed.' }],
    verification: { tests: ['tests/alarmAuthority.test.tsx', 'tests/alarmTimingAndPermissions.test.tsx', 'tests/upgrades.test.ts', 'tests/timeDeterminism241A2.test.ts', 'tests/behaviorOracles241A3.test.ts'], audits: ['audit:alarms'], physical: 'pending' },
    migration: ['Alarms keep their stored time, repeat days and date across database versions (tests/upgrades.test.ts); an alarm restored from a backup stays off until the person switches it on (quietRestoredAlarm).'],
    docs: ['docs/development-program/ALARM_PINS_AND_TIME_BAR.md'],
    sources: ['src/core/alarmSchedule.ts', 'src/core/alarmAuthority.ts', 'src/core/AppContext.tsx', 'src/modules/time/AlarmEditorSheet.tsx'],
  },
  {
    id: 'alarms.schedule.daylightSaving',
    title: 'Alarms across daylight-saving changes',
    summary: 'An alarm in the hour a spring-forward change skips rings at the time the clock then shows; a repeated hour rings once.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.10', lastModified: '5.1.10', revision: 1, status: 'implemented',
    classification: ['background_operation'],
    statusNote: 'The planner’s own check (Windows and the browser) now matches the schedule Android already used (D-2.4.1A2-DST-01). After an app restart inside a repeated hour, the planner may ring the second 01:30 once more (KNOWN_ISSUES).',
    capabilities: [
      { key: 'springForward', text: 'A 02:30 alarm rings at 03:30 on a spring-forward day, as planned.' },
      { key: 'fallBack', text: 'A fall-back day plans one occurrence per date.' },
    ],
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
    accessibility: [{ key: 'noInterface', text: 'No interface of its own.' }],
    verification: { tests: ['tests/timeDeterminism241A2.test.ts'], physical: 'pending' },
    migration: ['No stored data changes: the rule applies when the next ring is computed, so alarms saved by any earlier version follow it.'],
    docs: ['docs/development-program/KNOWN_ISSUES.md', 'docs/development-program/DEFECT_INVENTORY.md'],
    sources: ['src/core/alarmSchedule.ts'],
  },
  {
    id: 'alarms.skipOccurrence',
    title: 'Skip one alarm occurrence',
    summary: 'Skip a single upcoming occurrence of a repeating alarm and undo the skip, without turning the alarm off.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.6', lastModified: '5.1.6', revision: 1, status: 'implemented',
    classification: ['secondary_action'],
    statusNote: 'Tests exercise the Upcoming tab and Skip on the Alarms screen, which is the same screen in every mode, and the interaction audit reaches that screen in all five live modes; no automated check opens the Upcoming tab inside Game Menu or Computer yet.',
    capabilities: [
      { key: 'upcomingList', text: 'The rolling Upcoming Alarms list shows the next occurrences inside a window of 1 to 48 hours (12 by default).' },
      { key: 'skipOne', text: '“Skip this one” skips that occurrence only; a later occurrence can be skipped without the nearest one.' },
      { key: 'undo', text: 'Undo restores a skipped occurrence until it has passed; a ringing occurrence cannot be skipped.' },
      { key: 'syncSafe', text: 'Skips sync, and a late sync never brings a skipped occurrence back.' },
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
    accessibility: [{ key: 'namedButtons', text: 'Each occurrence’s Skip and Undo buttons name the alarm and time.' }],
    verification: { tests: ['tests/alarmUpcomingSkip24f1.test.tsx', 'tests/timeDeterminism241A2.test.ts', 'tests/behaviorOracles241A3.test.ts'], physical: 'pending' },
    migration: ['Alarms from before 5.1.6 have no skippedOccurrences and read as none; malformed or excess entries are dropped when read (normalizeAlarmPayload), never written back unasked.'],
    docs: ['docs/development-program/phases/02.md'],
    sources: ['src/core/alarmSchedule.ts', 'src/modules/time/TimeSuiteView.tsx'],
  },
  {
    id: 'alarms.ringingRecovery',
    title: 'Ringing limit and missed alarms',
    summary: 'Choose how long an alarm may ring and review missed occurrences from the Alarms screen.',
    owner: 'time_suite', parent: 'alarms.schedule',
    introduced: '5.1.16', lastModified: '5.1.16', revision: 1, status: 'implemented',
    classification: ['persistent_configuration', 'record_editing', 'background_operation', 'secondary_action'],
    capabilities: [
      { key: 'limit', text: 'The global ringing limit has an optional per-alarm override and defaults to until dismissed.' },
      { key: 'expiry', text: 'One elapsed deadline ends each limited ring.' },
      { key: 'duplicate', text: 'A repeated delivery on the same device cannot ring the same occurrence twice.' },
      { key: 'missed', text: 'A missed occurrence has its own history entry and repeating schedules continue.' },
      { key: 'recovery', text: 'An eligible overdue alarm is recorded when the planner recovers its schedule.' },
      { key: 'legacy', text: 'An edit from an older client preserves the alarm limits and history already known to the current sync server.' },
    ],
    settings: ['time_suite.alarm.ringingLimit', 'time_suite.alarm.autoSnoozeOnExpiry'],
    actions: ['time.missedAlarms'],
    records: [{ type: 'alarm', fields: ['ringingLimitV1', 'missedOccurrencesV1'] }],
    preferences: ['device.alarmDelivery'],
    dependencies: [{ feature: 'alarms.schedule', kind: 'requires' }],
    views: ['alarms', 'settings'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    platformNote: 'Android also records native background outcomes. Browser notification permissions and operating system scheduling remain separate.',
    presentations: {
      simple: { kind: 'nested_destination', where: 'Clock & Alarms → Alarms → Missed, or Settings Center.', condition: 'Clock & Alarms must be enabled.' },
      advanced: { kind: 'nested_destination', where: 'Clock & Alarms → Alarms → Missed, or Settings Center.' },
      phone: { kind: 'nested_destination', where: 'Alarms → Missed, or Settings Center.' },
      game_menu: { kind: 'nested_destination', where: 'Clock & Alarms tile → Alarms → Missed, or Settings Center.' },
      computer: { kind: 'nested_destination', where: 'Clock & Alarms → Alarms → Missed, or Settings Center.' },
      ...futurePresentations,
    },
    integrationReview: {
      reviewedIn: '5.1.16',
      inspected: {
        module: 'Clock & Alarms and Settings Center', presentations: 'Simple, Advanced, Phone, Game Menu and Computer use the shared alarm editor and view.',
        contracts: ['design.alarms', 'design.settings'], workflows: 'Edit one alarm, adjust global defaults, ring, and return to a missed occurrence.',
        controls: 'Existing alarm tabs, editor More options, shared setting rows and protected ringing dialog.',
        settings: 'One installation setting and a record-scoped override.', navigation: 'Alarms action and the existing open-alarm route.',
        responsive: 'The tab row can wrap and each missed item retains its timestamp and action on narrow screens.',
        screenshots: 'Published alarm and settings design references cover the existing default states.',
        customization: 'No stable placement is moved. The missed action can be discovered through the action registry.',
        permissions: 'History is available in app. Native notification delivery follows existing permission and account scope.',
        platforms: 'Android native scheduling and the Windows/web planner alarm renderer.',
      },
      alternatives: [
        { option: 'Existing alarm sub-view, record editor and Time Suite settings panel', chosen: true, reason: 'Keeps history next to scheduled alarms and values in their existing editing context.' },
        { option: 'A separate missed-alarm module with a new settings page', chosen: false, reason: 'Splits a time workflow and creates redundant navigation.' },
      ],
      plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode => [mode, {
        location: `${mode === 'phone' ? 'Alarms' : 'Clock & Alarms → Alarms'} has the missed view and record sheet. Settings Center hosts the global settings.`,
        reason: 'History and editing use the existing alarm context.', defaultVisibility: 'contextual',
        configurable: 'The action can be discovered and placed through the existing registry. The settings remain available in Settings Center.',
        alternatives: 'The command also opens the missed view before any occurrences are present.',
        recordContext: 'The history row leads to its existing alarm record editor.', interaction: 'Use named controls, the existing confirmation flow and the protected ringing dialog.',
        responsive: 'Tabs and rows wrap and the editor continues to use its responsive sheet.', navigation: 'Use the missed action or open a notification to the alarm.',
        permissions: 'Record editing and notifications follow the current alarm scope and platform permission.',
        effectOnControls: 'Create, snooze, skip, pin and dismiss retain their existing controls.',
        effectOnWorkflows: 'Alarm scheduling and other Time Suite workflows retain their current entry points.',
        documentation: 'Alarm reliability and recovery record.', verification: 'Alarm runtime tests and the packaged alarm exercise.',
      }])) as IntegrationReview['plans'],
      material: false,
      ownerReview: { required: false, status: 'not_required', note: 'Uses existing alarm tabs, editor and settings panel within the authorized A8 addition.' },
    },
    offline: 'full', sync: 'synced', visibility: 'optional',
    accessibility: [{ key: 'historyControls', text: 'Missed history has a heading, occurrence times and named actions that open the alarm.' }],
    verification: { tests: ['tests/alarmRuntime241A8.test.ts', 'tests/alarmRingingSettings241A8.test.tsx', 'tests/nativeAlarmLedger.test.ts'], audits: ['audit:alarms'], physical: 'pending' },
    migration: ['Legacy alarms inherit the global default. Additive fields retain format compatibility and unknown fields are preserved.'],
    docs: ['docs/development-program/RUNTIME_RELIABILITY.md'],
    sources: ['src/core/alarmRuntime.ts', 'src/core/alarmDeadline.ts', 'src/modules/time/TimeSuiteView.tsx'],
  },
  {
    id: 'alarms.pins',
    title: 'Pinned alarms and the Time Suite bar',
    summary: 'Pin an alarm to the Android notification shade, to Planaday’s Time Suite bar, to both or to neither.',
    owner: 'time_suite', parent: 'alarms.schedule', affects: ['today'],
    introduced: '5.1.8', lastModified: '5.1.8', revision: 1, status: 'implemented',
    classification: ['information_display', 'navigation'],
    statusNote: 'Tests exercise both pins and the Pinned tab on the Alarms screen, which is the same screen in every mode, and the interaction audit reaches that screen in all five live modes; no automated check pins an alarm inside Game Menu or Computer yet.',
    capabilities: [
      { key: 'independentPins', text: 'Two independent pins per alarm, kept per device.' },
      { key: 'timeSuiteBar', text: 'The Time Suite bar appears only while something is pinned or running, and can be switched off.' },
      { key: 'notificationUnpin', text: 'Unpin from an Android notification while Planaday is closed.' },
    ],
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
    accessibility: [{ key: 'labelledSwitches', text: 'Both pin switches are labelled; the Time Suite bar is a landmark with its own name.' }],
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
    classification: ['platform_specific', 'background_operation'],
    statusNote: 'Prompt 2.4.1A2 adds a deliberately ringing alarm to the interaction audit, in one configuration of each live mode.',
    capabilities: [
      { key: 'backKeepsOpen', text: 'Back, the Android Back gesture and the mouse Back button leave the ringing dialog open.' },
      { key: 'dismissSnooze', text: 'Dismiss closes it and opens Today; Snooze rings again later.', unverified: 'No behavioral contract test yet; assigned to the Music and Time Suite stage (2.4.4).' },
    ],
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
    accessibility: [{ key: 'modalFocus', text: 'The dialog is modal, labelled by the alarm title and keeps focus inside.' }],
    verification: { tests: ['tests/phoneModeBack21.test.tsx', 'tests/interactionAuditCleanup241A2.test.ts'], audits: ['audit:@alarm-ring'], physical: 'pending' },
    docs: ['docs/development-program/INTERACTION_COVERAGE.md', 'docs/development-program/OVERLAY_POLICY.md'],
    sources: ['src/components/Common/GlobalAlarmRingModal.tsx', 'src/components/Common/ModalDialog.tsx'],
  },
  {
    id: 'music.playback.offline',
    title: 'Offline music playback',
    summary: 'Play downloaded songs without a connection to the music server.',
    owner: 'music', affects: ['today'],
    introduced: 'baseline', lastModified: '5.1.18', revision: 4, status: 'platform_specific',
    integrationReview: discoveryReview('Music → Shuffle Offline', 'Find downloaded playback in the current profile.', true),
    classification: ['essential_action', 'platform_specific'],
    statusNote: 'Downloads are kept by the Android and Windows apps; a browser keeps only what its storage allows.',
    capabilities: [
      { key: 'download', text: 'Download songs, albums and playlists for offline use.', unverified: 'Download counts are tested (tests/musicDownloads21.test.ts) but no contract test downloads yet; assigned to the Music and Time Suite stage (2.4.4).' },
      { key: 'offlinePlay', text: 'Offline songs play with the transport controls, the mini player and the queue.' },
      { key: 'artwork', text: 'Artwork pinned for offline use stays available.', unverified: 'No behavioral contract test yet; assigned to the Music and Time Suite stage (2.4.4).' },
    ],
    dependencies: [{ feature: 'music.transport', kind: 'requires' }],
    actions: ['music.playPause', 'music.next', 'music.previous', 'music.shuffle'],
    settings: ['music.audio'],
    widgets: ['now_playing'],
    views: ['music'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    presentations: {
      simple: { kind: 'unavailable', where: 'Music is not shown in Simple unless it is switched on.', condition: 'Shown when Music is switched on.', justification: 'Simple shows the core planner; Music is an advanced feature the person switches on.' },
      advanced: { kind: 'nested_destination', where: 'Music → Shuffle Offline when downloads are available.', evidence: ['audit:music'] },
      phone: { kind: 'nested_destination', where: 'Music → Shuffle Offline when downloads are available.', evidence: ['audit:music'] },
      game_menu: { kind: 'nested_destination', where: 'Music tile → Shuffle Offline when downloads are available.', evidence: ['audit:music'] },
      computer: { kind: 'nested_destination', where: 'Music → Shuffle Offline when downloads are available.', evidence: ['audit:music'] },
      ...futurePresentations,
    },
    context: { signedIn: false, online: false },
    offline: 'full', sync: 'device_only', visibility: 'optional',
    accessibility: [{ key: 'labelledTransport', text: 'Transport buttons are labelled and reachable with the keyboard and a controller.' }],
    verification: { tests: ['tests/musicDownloads21.test.ts', 'tests/musicPlayerAndIntegrations.test.tsx'], audits: ['audit:music'], physical: 'pending' },
    docs: ['docs/music'],
    sources: ['src/core/offlineMusic.ts'],
  },
  {
    id: 'music.transport',
    title: 'Music transport from anywhere',
    summary: 'Play, pause, skip and shuffle from any placement without leaving the current screen.',
    owner: 'music',
    introduced: '5.1.5', lastModified: '5.1.5', revision: 1, status: 'implemented',
    classification: ['essential_action'],
    capabilities: [{ key: 'globalHandlers', text: 'Transport actions run through global handlers, the same services the mini player calls.' }],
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
    accessibility: [{ key: 'textLabels', text: 'Each transport action has a text label and a shortcut where the layout offers one.' }],
    verification: { tests: ['tests/registry24.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
    sources: ['src/core/registry/globalActions.ts'],
  },
  {
    id: 'layouts.moduleOverride',
    title: 'A module in its own layout',
    summary: 'Show one module in another presentation than the rest of the app (for example Tasks in Computer while the app uses Phone).',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.5', lastModified: '5.1.18', revision: 3, status: 'implemented',
    integrationReview: discoveryReview('Settings → Module layouts & customization', 'Choose the module and review its presentation.'),
    classification: ['persistent_configuration'],
    capabilities: [
      { key: 'moduleLevel', text: 'Choose a module-level layout from the delivered modes.' },
      { key: 'crossPresentation', text: 'Moving between modules crosses presentations without losing state.', unverified: 'Reached by the interaction audit (audit:mixed) only; a contract test is assigned to the five-mode acceptance stage (2.4.9).' },
      { key: 'previewSafe', text: 'Previews run no action until the person applies the layout.', unverified: 'Verified for actions by actions.execution.safe (actions.previewRuns); a contract of this feature is assigned to the five-mode acceptance stage (2.4.9).' },
      { key: 'keptOnGlobalChange', text: 'Changing the application-wide layout keeps every module override until the person resets them, and a module override never changes another module.' },
    ],
    preferences: ['device.layout.contexts.default.moduleOverrides'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Module layouts & customization.', evidence: ['tests/layoutPreferences24.test.ts'] },
      advanced: { kind: 'central_setting', where: 'Settings → Module layouts & customization.', evidence: ['tests/layoutPreferences24.test.ts', 'audit:mixed'] },
      phone: { kind: 'central_setting', where: 'Settings → Module layouts & customization.', evidence: ['audit:mixed'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Module layouts & customization.' },
      computer: { kind: 'central_setting', where: 'Settings → Module layouts & customization.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'advanced',
    accessibility: [{ key: 'radioGroups', text: 'Layout choices are radio groups with descriptions.' }],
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
    classification: ['persistent_configuration'],
    capabilities: [
      { key: 'oneValue', text: 'A setting has one owner and one stored value wherever it is shown.' },
      { key: 'containers', text: 'Placements follow the containers each layout supports, with a stated fallback on narrow screens.' },
    ],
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
    accessibility: [{ key: 'sameLabel', text: 'A placed setting keeps the label and description it has in the Settings Center.' }],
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
    classification: ['essential_action'],
    capabilities: [
      { key: 'anyPlacement', text: 'New task opens the Tasks editor wherever the action is placed.' },
      { key: 'quickAdd', text: 'Today’s quick add creates a task without leaving Today.', unverified: 'Reached by the interaction audit (audit:today) only; a contract test is assigned to the Planning and productivity stage (2.4.2).' },
      { key: 'undo', text: 'Undo removes a task just created.' },
    ],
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
    accessibility: [{ key: 'labelledEditor', text: 'The editor’s title field is labelled and receives focus; Save is reachable above the on-screen keyboard.' }],
    verification: { tests: ['tests/registry24.test.ts', 'tests/behaviorPreservation241A3.test.ts'], audits: ['audit:tasks', 'audit:today'], physical: 'pending' },
    migration: ['Tasks from earlier versions keep every stored field; no task field has been renamed or removed, and a malformed task is shown for repair instead of being dropped (tests/malformedRecords20.test.tsx).'],
    docs: ['docs/development-program/INTERACTION_COVERAGE.md'],
  },
  {
    id: 'updates.verificationStatus',
    title: 'AI Verified and Personally Verified in Software Updates',
    summary: 'Software Updates shows whether a release is AI Verified and lets the owner record their own testing as Personally Verified.',
    owner: 'settings',
    introduced: '5.1.9', lastModified: '5.1.9', revision: 1, status: 'implemented',
    classification: ['information_display', 'security_recovery'],
    capabilities: [
      { key: 'aiVerified', text: 'Each release shows its AI Verified state from the signed channel.' },
      { key: 'personallyVerified', text: 'Personally Verified is the owner’s own record, kept on the device, never in a release.' },
      { key: 'scriptedRefused', text: 'A scripted confirmation is refused.' },
    ],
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
    accessibility: [{ key: 'textHistory', text: 'The release history is a list with each release’s version and states as text.' }],
    verification: { tests: ['tests/dualVerification241A1M1.test.tsx'], audits: ['audit:@settings-page:updates'], physical: 'pending' },
    docs: ['docs/development-program/RELEASE_GOVERNANCE.md', 'docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md'],
    sources: ['src/core/softwareUpdate.ts'],
  },
  // Prompt 2.4.1A3 (feature adoption): earlier features registered with their behavioral contracts.
  {
    id: 'updates.automaticInstall',
    title: 'Install verified updates automatically on Windows',
    summary: 'When the person chooses it, Planaday installs a verified, downloaded update at start-up after a 30-second warning, and only when nothing would be interrupted.',
    owner: 'settings',
    introduced: '5.1.9', lastModified: '5.1.11', revision: 2, status: 'platform_specific',
    classification: ['platform_specific', 'background_operation', 'persistent_configuration'],
    statusNote: 'Windows only. Prompt 2.4.1A3 fixed D-A2-003: opening Software Updates soon after start-up no longer suppresses it.',
    capabilities: [
      { key: 'optIn', text: 'Off by default; the person switches it on in Software Updates, and Prefer my own verification stops it.' },
      { key: 'startupOnce', text: 'At start-up it installs a verified download at most once per version, after a 30-second warning that can be cancelled.' },
      { key: 'waitsForActivity', text: 'It waits while an alarm, timer, stopwatch, music, unsaved text, sync, an offline download, a backup restore or an incompatible migration is active, or while readiness is unknown, and checks again when the warning ends.' },
      { key: 'anyOpeningOrder', text: 'It works however soon Software Updates is opened after start-up, and a cancellation holds until the next start.' },
      { key: 'verifiedOnly', text: 'Only a download that matches the signed manifest is installed.' },
    ],
    views: ['settings'],
    platforms: { android: 'none', windows: 'full', web: 'none' },
    platformNote: 'Android always asks the person to confirm in its own installer; the browser build installs nothing.',
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Software Updates → Install automatically on Windows.', evidence: ['tests/autoInstallLifecycle241A3.test.tsx', 'audit:@settings-page:updates'] },
      advanced: { kind: 'central_setting', where: 'Settings → Software Updates → Install automatically on Windows.', evidence: ['tests/autoInstallLifecycle241A3.test.tsx', 'audit:@settings-page:updates'] },
      phone: { kind: 'central_setting', where: 'Settings → Software Updates → Install automatically on Windows.', evidence: ['audit:@settings-page:updates'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Software Updates → Install automatically on Windows.', evidence: ['audit:@settings-page:updates'] },
      computer: { kind: 'central_setting', where: 'Settings → Software Updates → Install automatically on Windows.', evidence: ['audit:@settings-page:updates'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'optional',
    accessibility: [{ key: 'statusWarning', text: 'The warning is a status notification that says how to stop it; Software Updates has a Cancel Automatic Installation button.' }],
    verification: { tests: ['tests/autoInstallLifecycle241A3.test.tsx', 'tests/dualVerification241A1M1.test.tsx'], audits: ['audit:@settings-page:updates'], physical: 'pending' },
    docs: ['docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md', 'docs/development-program/DEFECT_INVENTORY.md'],
    sources: ['src/core/softwareUpdateManager.ts', 'src/components/Settings/SoftwareUpdateBootstrap.tsx', 'src/core/softwareUpdate.ts'],
  },
  {
    id: 'layouts.profiles',
    title: 'Layout profiles and saved customizations',
    summary: 'Save, apply, export and import layout profiles, and keep each module’s saved customization exactly as the person left it.',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.5', lastModified: '5.1.18', revision: 4, status: 'implemented',
    integrationReview: discoveryReview('Settings → Layout profiles', 'Review saved layouts before applying a profile.'),
    classification: ['persistent_configuration'],
    capabilities: [
      { key: 'builtIn', text: 'Seven read-only example profiles; duplicate one to change it.' },
      { key: 'saveExportImport', text: 'Create, export and import profiles that hold presentation preferences only.' },
      { key: 'placementsKept', text: 'A saved module customization (preset, shown and hidden elements, placements and their order) is kept exactly across restarts, exports and imports.' },
      { key: 'restorePrevious', text: 'Applying a profile can be undone by restoring the previous layout, which can itself be undone.' },
      { key: 'unsafeDropped', text: 'Malformed or unsafe stored layout data is left out of what is shown, without failing start-up; since 5.1.12 it stays stored until a change replaces it, and is then kept for recovery (layouts.migrationProtection).' },
    ],
    dependencies: [{ feature: 'layouts.moduleOverride', kind: 'data', note: 'A profile carries module overrides.' }],
    preferences: ['settings.layoutProfiles', 'device.layout.contexts.default.customizations'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Layout profiles.', evidence: ['tests/layoutPreferences24.test.ts', 'tests/behaviorPreservation241A3.test.ts'] },
      advanced: { kind: 'central_setting', where: 'Settings → Layout profiles, and the Layout Explorer.', evidence: ['tests/layoutPreferences24.test.ts', 'tests/behaviorPreservation241A3.test.ts'] },
      phone: { kind: 'central_setting', where: 'Settings → Layout profiles.' },
      game_menu: { kind: 'central_setting', where: 'Settings → Layout profiles.' },
      computer: { kind: 'central_setting', where: 'Settings → Layout profiles.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'advanced',
    accessibility: [{ key: 'namedProfiles', text: 'Each profile is listed with its name and description as text.' }],
    verification: { tests: ['tests/layoutPreferences24.test.ts', 'tests/layoutExplorer24.test.ts', 'tests/behaviorPreservation241A3.test.ts'], physical: 'pending' },
    migration: [
      'Layout state carries LAYOUT_STATE_VERSION 1; anything unreadable is read as an empty, valid state (normalizeDeviceLayout), and profiles are kept in settings and in backups.',
      'From 5.1.12 the stored document is never replaced by what was read: changes are merged into it (layouts.migrationProtection), and format 2 is written at the first change.',
    ],
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
    sources: ['src/core/layout/layoutPrefs.ts'],
  },
  {
    id: 'actions.safeExecution',
    title: 'Actions run one safe path from every placement',
    summary: 'A registered action does the same thing wherever the person places it, and is refused with a reason when it cannot run.',
    owner: 'app',
    introduced: '5.1.5', lastModified: '5.1.20', revision: 4, status: 'implemented',
    integrationReview: contractReview({
      module: 'The shared action path (executeAction) behind every placement.', workflow: 'Run an action whose handler is still running; the second request is refused until the first finishes.',
      controls: 'Every action placement keeps its label and position; only a run that overlaps a running handler is refused.', navigation: 'Unchanged: navigation actions still open their module.',
      permissions: 'Availability, owner role, preview and connection checks run before the in-flight check.',
      effectOnWorkflows: 'None today: the registered global handlers return before their work finishes (music transport starts its operation and returns; quick capture is synchronous), so a repeated tap still reaches them. The guard protects asynchronous handlers as they are added.', verification: 'tests/sharedContracts241A11.test.ts and the actions.execution.singleRun contract.',
    }),
    classification: ['background_operation'],
    capabilities: [
      { key: 'samePath', text: 'Every placement (toolbar, floating button, menu, quick action, dashboard, shortcut or controller) runs the same executeAction path.' },
      { key: 'singleRun', text: 'An action whose handler is still running is refused until it finishes, and a failed run releases it. The registered global handlers return before their work finishes (music transport starts its operation and returns; quick capture is synchronous), so today this changes nothing a person sees; it protects asynchronous handlers as they are added.' },
      { key: 'refusesUnavailable', text: 'An action is refused, with the reason, while its module is off, while a layout preview is tried, or offline when it needs a connection.' },
      { key: 'ownerOnly', text: 'An owner-only action is refused for anyone who is not the server owner.' },
      { key: 'confirmation', text: 'An action marked for confirmation asks first and does nothing when cancelled.', unverified: 'No registered action needs confirmation yet; the check in executeAction gets a contract test with the first one.' },
    ],
    dependencies: [],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'user_configurable', where: 'The placements the layout offers; Settings → Module layouts & customization lets you choose them.', evidence: ['tests/featureArchitecture241A2.test.ts', 'tests/registry24.test.ts'] },
      advanced: { kind: 'user_configurable', where: 'The placements the layout offers; a module’s Layout and settings page chooses them.', evidence: ['tests/featureArchitecture241A2.test.ts', 'tests/registry24.test.ts'] },
      phone: { kind: 'user_configurable', where: 'The floating button, the overflow menu and quick actions.', evidence: ['tests/featureArchitecture241A2.test.ts'] },
      game_menu: { kind: 'user_configurable', where: 'The quick-actions bar and module tiles.', evidence: ['tests/featureArchitecture241A2.test.ts'] },
      computer: { kind: 'user_configurable', where: 'Toolbars, the sidebar and context menus.', evidence: ['tests/featureArchitecture241A2.test.ts'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: [{ key: 'sameLabel', text: 'Every placement shows the action’s registered label.' }],
    verification: { tests: ['tests/registry24.test.ts', 'tests/featureArchitecture241A2.test.ts', 'tests/behaviorPreservation241A3.test.ts', 'tests/sharedContracts241A11.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/FEATURE_ARCHITECTURE.md', 'docs/development-program/SHARED_ARCHITECTURE_CONTRACTS.md'],
    sources: ['src/core/registry/actionRegistry.ts', 'src/core/registry/useActions.ts'],
    architecture: {
      scopes: ['installation', 'account'],
      dimensions: {
        scope: { applies: 'yes', how: 'Availability reads the installation module switch and the signed-in account and its role before anything runs.', evidence: ['src/core/registry/actionRegistry.ts#actionAvailability'] },
        ownership: { applies: 'yes', how: 'An owner-only action runs only for the server owner; every other action acts on records the module already owns.', evidence: ['src/core/registry/actionRegistry.ts#Only the server owner can do this.'] },
        environment: { applies: 'planned', owner: 'MF1', reason: 'Environments are not built; when they are, an action runs only in the active environment.' },
        inheritance: { applies: 'no', reason: 'The action path stores no values, so nothing passes between scopes.' },
        importExport: { applies: 'no', reason: 'The action path stores nothing; placements are layout preferences with their own backup rules.' },
        selectiveSync: { applies: 'no', reason: 'The action path stores nothing to sync.' },
        copyLink: { applies: 'no', reason: 'Actions are not resources that can be copied or linked.' },
        defaultResources: { applies: 'no', reason: 'It creates no content; default placements belong to each presentation layout.' },
        recommendation: { applies: 'no', reason: 'It recommends nothing.' },
        installation: { applies: 'no', reason: 'Nothing is installed.' },
        resourceVersion: { applies: 'no', reason: 'Actions are registry entries shipped with the release, not versioned resources.' },
        comparison: { applies: 'no', reason: 'Nothing is compared.' },
        analytics: { applies: 'no', reason: 'It counts nothing.' },
        snapshotRecovery: { applies: 'yes', how: 'A failed run releases the single-run guard, so the action can run again and nothing stays blocked.', evidence: ['src/core/registry/actionRegistry.ts#running.delete', 'tests/sharedContracts241A11.test.ts'] },
      },
    },
  },
  {
    id: 'backup.restore',
    title: 'Backup and safe restore',
    summary: 'Export a backup and restore it safely: preview first, merge by revision, undo afterwards, and never leave the device half-restored.',
    owner: 'app', affects: ['settings'],
    introduced: 'baseline', lastModified: '5.1.9', revision: 3, status: 'implemented',
    classification: ['security_recovery', 'administrative'],
    capabilities: [
      { key: 'exportArchive', text: 'Export a backup archive and restore it on this or another device.' },
      { key: 'preview', text: 'Preview a backup without writing anything; secret values are never shown.' },
      { key: 'mergeByRevision', text: 'A restore adds missing records, updates older ones and keeps newer local records; replace never deletes records missing from the backup.' },
      { key: 'failSafe', text: 'A restore that fails part-way leaves the device unchanged; corrupted, future-format and unsafe archives are refused.' },
      { key: 'undoRestore', text: 'A restore can be undone without hard-deleting anything.' },
      { key: 'keepsIdentity', text: 'Connections, sign-in and device identity are kept by default, and restored alarms stay off.' },
    ],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Backups & recovery.', evidence: ['tests/restoreRecoveryUi.test.tsx'] },
      advanced: { kind: 'central_setting', where: 'Settings → Backups & recovery.', evidence: ['tests/restoreRecoveryUi.test.tsx'] },
      phone: { kind: 'central_setting', where: 'Settings → Backups & recovery.' },
      game_menu: { kind: 'central_setting', where: 'Settings → Backups & recovery.' },
      computer: { kind: 'central_setting', where: 'Settings → Backups & recovery.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'default',
    accessibility: [{ key: 'textReport', text: 'The preview and the restore report are shown as text, not only as colour or icons.' }],
    verification: { tests: ['tests/safeRestore.test.ts', 'tests/restoreRecoveryUi.test.tsx', 'tests/outboxNativeRecovery112.test.ts', 'tests/sqliteBackup.test.ts'], physical: 'pending' },
    migration: ['Restores 5.0.x JSON backups without the newer metadata, and warns when a backup comes from a newer version (tests/safeRestore.test.ts).'],
    docs: ['docs/development-program/TESTING_AND_VERIFICATION.md'],
    sources: ['src/core/backup.ts', 'src/core/restore.ts', 'src/components/Settings/RestorePanel.tsx'],
  },
  {
    id: 'sync.outbox',
    title: 'Changes wait in the outbox until the server has them',
    summary: 'Every change made on this device, online or offline, is kept in the outbox until the self-hosted server accepts it.',
    owner: 'app',
    introduced: 'baseline', lastModified: '5.1.7', revision: 3, status: 'implemented',
    classification: ['background_operation'],
    capabilities: [
      { key: 'queued', text: 'Every created, changed or deleted record is queued in the outbox with its revision, also offline.' },
      { key: 'portable', text: 'Pending changes move to a replacement device with their original operation IDs, once.' },
      { key: 'noResurrection', text: 'A record deleted on this device is never brought back by a restored or replayed change; a newer offline edit is recorded as a conflict.' },
      { key: 'isolation', text: 'Pending changes stay within their account and workspace, and changes made for another server wait for approval.' },
      { key: 'policy', text: 'The sync policy decides when the outbox is sent: right away, after inactivity, on a schedule, on Wi-Fi only or while charging.', unverified: 'The policy setting has no behavioral contract yet; the Connected modules and integrations stage (2.4.7) adds one.' },
    ],
    settings: ['sync.policy'],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Sync & offline.' },
      advanced: { kind: 'central_setting', where: 'Settings → Sync & offline.' },
      phone: { kind: 'central_setting', where: 'Settings → Sync & offline.' },
      game_menu: { kind: 'central_setting', where: 'Settings → Sync & offline.' },
      computer: { kind: 'central_setting', where: 'Settings → Sync & offline.' },
      ...futurePresentations,
    },
    context: { online: false },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: [{ key: 'textCounts', text: 'Pending and held changes are described in words in Settings, with what each choice does.' }],
    verification: { tests: ['tests/outboxNativeRecovery112.test.ts', 'tests/phase1-reliability.test.ts', 'tests/distributedSyncDedupe.test.ts', 'tests/behaviorPreservation241A3.test.ts'], physical: 'pending' },
    migration: ['Outbox entries keep their operation IDs across database versions and portable restores (tests/outboxNativeRecovery112.test.ts).'],
    docs: ['docs/development-program/TESTING_AND_VERIFICATION.md'],
    sources: ['src/core/repository.ts', 'src/core/sync.ts'],
  },
  {
    id: 'time.timers',
    title: 'Countdown timers',
    summary: 'Start named countdown timers that finish on time, repeat when chosen, and ring once.',
    owner: 'time_suite', affects: ['home', 'quick_glance'],
    introduced: 'baseline', lastModified: '5.1.10', revision: 3, status: 'implemented',
    classification: ['essential_action'],
    capabilities: [
      { key: 'start', text: 'Name and start a countdown timer from the Timers screen or any placement of Start a timer.', unverified: 'Reached by the interaction audit (audit:timers) only; a contract test is assigned to the Music and Time Suite stage (2.4.4).' },
      { key: 'monotonic', text: 'A running timer counts down on the monotonic clock, so a wall-clock change neither ends nor extends it.' },
      { key: 'autoRepeat', text: 'With Repeat timers on, rounds follow each other back to back from the previous deadline.' },
      { key: 'nativeAuthority', text: 'On Android the native timer follows the stored timer: moving it to Trash, deleting it on another device or switching timer notifications off stops it.' },
      { key: 'oneSound', text: 'A finished timer plays its completion sound once, whether Android or the open planner notices first.' },
    ],
    actions: ['time.startTimer'],
    settings: ['time_suite.timer.autoRepeat'],
    widgets: ['active_timer', 'timers'],
    records: [{ type: 'timer' }],
    views: ['timers'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    platformNote: 'Android finishes a timer through its native timer even when Planaday is closed; Windows and the browser while Planaday runs.',
    presentations: {
      simple: { kind: 'primary_action', where: 'Clock & Alarms → Timers → Start a timer.', actions: ['time.startTimer'], placement: 'fab', condition: 'Clock & Alarms is shown in Simple only when it is switched on.', evidence: ['audit:timers'] },
      advanced: { kind: 'primary_action', where: 'Clock & Alarms → Timers → Start a timer.', actions: ['time.startTimer'], placement: 'fab', evidence: ['audit:timers'] },
      phone: { kind: 'primary_action', where: 'Timers → Start a timer.', actions: ['time.startTimer'], placement: 'fab', evidence: ['audit:timers'] },
      game_menu: { kind: 'primary_action', where: 'Clock & Alarms tile → Start a timer quick action.', actions: ['time.startTimer'], placement: 'quickActions', evidence: ['audit:timers'] },
      computer: { kind: 'primary_action', where: 'Clock & Alarms → Timers → Start a timer in the module toolbar.', actions: ['time.startTimer'], placement: 'primaryToolbar', evidence: ['audit:timers'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'synced', visibility: 'default',
    accessibility: [{ key: 'namedControls', text: 'Pause and Resume buttons name the timer they act on.' }],
    verification: { tests: ['tests/timeDeterminism241A2.test.ts', 'tests/timerAuthorityRegression.test.tsx', 'tests/behaviorOracles241A3.test.ts'], audits: ['audit:timers'], physical: 'pending' },
    migration: ['Timer records keep their stored fields across database versions; a timer restored from a backup or another device does not replay a stale completion (tests/outboxNativeRecovery112.test.ts).'],
    docs: ['docs/development-program/ALARM_PINS_AND_TIME_BAR.md'],
    sources: ['src/core/alarmSchedule.ts', 'src/core/alarmAuthority.ts', 'src/modules/time/TimeSuiteView.tsx'],
  },
  // Prompt 2.4.1A4 (Checkpoints N, O, P and AJ, and D-A3-002): layout migration and customization protection, the
  // Layout Explorer feature finder, and Wi-Fi-only rules that know the real connection.
  {
    id: 'layouts.migrationProtection',
    title: 'Layout changes keep what this version cannot read',
    summary: 'A layout change writes only what the person changed and is checked before it is saved; a copy of the layout is kept before every change, and imported layouts are treated as untrusted.',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.12', lastModified: '5.1.12', revision: 1, status: 'implemented',
    classification: ['background_operation', 'security_recovery'],
    capabilities: [
      { key: 'preservingWrites', text: 'A layout change writes only what the person changed; fields, placements, modules and list entries this version cannot read stay exactly as stored, in place.' },
      { key: 'verifiedWrites', text: 'Each write is checked before it is saved: the chosen layout reads back exactly and no other layout changes; when that cannot be done, nothing is written.' },
      { key: 'migrationAtFirstChange', text: 'Stored layouts move to the 5.1.12 format at the first layout change, never at start-up; the migration is recorded, idempotent, and refused when it would change a choice.' },
      { key: 'quarantine', text: 'A value this version could not read that a change replaces is kept, within bounds, for recovery; a malformed stored layout is kept rather than discarded.' },
      { key: 'newerReadOnly', text: 'Layouts saved by a newer version that does not declare this one compatible are shown read-only, never written and never downgraded.' },
      { key: 'profilesKept', text: 'Saved profiles this version cannot read are kept; only what the person deleted is removed, and a profile removed on another device stays removed unless it was changed here.' },
      { key: 'history', text: 'A bounded copy of the layout is stored with every change, in the same transaction; Layout history & recovery restores one after confirmation, and the restore can itself be undone.' },
      { key: 'interruptedSafe', text: 'An interrupted change writes neither the layout nor its copy, and a retry succeeds.' },
      { key: 'recoveryView', text: 'Layout history & recovery lists what this version cannot read, what was kept aside and the format migrations, and downloads the layout data.' },
      { key: 'untrustedImport', text: 'An imported layout profile gets a new ID, keeps fields this version does not use, drops privilege, cross-workspace, prototype and executable fields and says so, and is refused when it is too large, too deep or of an incompatible newer format.' },
      { key: 'stableIds', text: 'Stored layouts follow renamed parts through aliases (no current ID can be shadowed, chains stop at cycles), and a retired part resolves to its stated fallback.' },
    ],
    dependencies: [{ feature: 'layouts.profiles', kind: 'data', note: 'Protects the saved profiles and module customizations.' }],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Every layout change; Settings → Look, layouts & modules → Layout history & recovery.', evidence: ['tests/layoutUi241A4.test.tsx', 'tests/layoutPreservation241A4.test.ts'] },
      advanced: { kind: 'central_setting', where: 'Every layout change; Settings → Look, layouts & modules → Layout history & recovery.', evidence: ['tests/layoutUi241A4.test.tsx', 'tests/layoutPreservation241A4.test.ts'] },
      phone: { kind: 'central_setting', where: 'Every layout change; Settings → Look, layouts & modules → Layout history & recovery.' },
      game_menu: { kind: 'central_setting', where: 'Every layout change; Settings → Look, layouts & modules → Layout history & recovery.' },
      computer: { kind: 'central_setting', where: 'Every layout change; Settings → Look, layouts & modules → Layout history & recovery.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'default',
    accessibility: [{ key: 'textHistory', text: 'Copies are an ordered list, newest first, each with its time and the change it preceded as text; Restore names the change and asks for confirmation.' }],
    verification: { tests: ['tests/layoutPreservation241A4.test.ts', 'tests/layoutUi241A4.test.tsx'], physical: 'pending' },
    migration: [
      'Layout format 1 (5.1.5–5.1.11) becomes format 2 at the first layout change; format 2 adds optional metadata only and declares format 1 compatible, so 5.1.5–5.1.11 can still read and change it.',
      'The copy kept before each change is a settings row (layout-history) with its own format number; profiles stay in the synced settings and in backups.',
    ],
    docs: ['docs/development-program/LAYOUT_MIGRATION_PROTECTION.md', 'docs/development-program/PRESENTATION_ARCHITECTURE.md'],
    sources: ['src/core/layout/layoutDocument.ts', 'src/core/layout/layoutHistory.ts', 'src/core/layout/layoutTransfer.ts', 'src/core/layout/stableIds.ts', 'src/components/Settings/center/LayoutHistoryPanel.tsx'],
  },
  {
    id: 'layouts.newComponentPolicy',
    title: 'New parts never rearrange a customized screen',
    summary: 'A part an update adds goes where the person’s policy says, by default into the screen’s menu, and never moves what they placed.',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.12', lastModified: '5.1.12', revision: 1, status: 'implemented',
    classification: ['persistent_configuration'],
    capabilities: [
      { key: 'uncustomizedFollowsDesign', text: 'A screen nobody customized follows Planaday’s design; nothing there counts as new.' },
      { key: 'discoverByDefault', text: 'On a customized screen a new part goes into the screen’s menu, or is listed in Layout settings when it has no place there; it never takes a primary place.' },
      { key: 'policyChoice', text: 'The person chooses the policy for new parts (menu, add them myself, hidden, or where Planaday recommends); the choice is saved.' },
      { key: 'recommendedFits', text: 'Where Planaday recommends places a new part only where the preset shows it and its container still has room; otherwise it goes to the menu.' },
      { key: 'listedWithOutcome', text: 'Layout settings list the parts added after a screen was customized and where each went; showing one keeps every other choice.' },
      { key: 'seenRecorded', text: 'Saving a customized screen records every outcome and the parts it has seen, so the screen does not change afterwards.' },
      { key: 'frozenBaseline', text: 'Every part of 5.1.12 is in the frozen baseline, and every later part declares the release that added it.' },
      { key: 'customFoundation', text: 'The reconciliation for custom layouts keeps a renamed part in its place, renders retired, unknown and unauthorized parts as fallbacks without saving them, migrates configuration only when its version rose, keeps newer configuration unchanged, and is idempotent.' },
      { key: 'mandatoryShown', text: 'A mandatory control is always rendered, even when a custom layout hid or lacks it, without changing the saved layout.' },
      { key: 'recommendedOnlyPermitted', text: 'In a custom layout a new component is placed automatically only when the person permitted it and it fits; the result says what was added and keeps the layout before it for undo.' },
      { key: 'untrustedCustom', text: 'An untrusted custom layout is validated for structure, IDs, bounds, privilege fields and newer formats before it is used.' },
    ],
    dependencies: [{ feature: 'layouts.profiles', kind: 'data', note: 'Module customizations record the parts they have seen.' }],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Module layouts & customization: the policy for new parts, and each screen’s new parts.', evidence: ['tests/layoutUi241A4.test.tsx'] },
      advanced: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Module layouts & customization: the policy for new parts, and each screen’s new parts.', evidence: ['tests/layoutUi241A4.test.tsx'] },
      phone: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Module layouts & customization; new parts appear in the screen’s overflow menu.', evidence: ['tests/layoutReconciliation241A4.test.ts'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Module layouts & customization; new parts appear in the screen’s menu.' },
      computer: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Module layouts & customization; new parts appear in the screen’s menu.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'advanced',
    accessibility: [{ key: 'textOutcome', text: 'Each new part is listed by name with where it went in words, and the policy is a labelled choice with its description.' }],
    verification: { tests: ['tests/layoutReconciliation241A4.test.ts', 'tests/layoutUi241A4.test.tsx'], physical: 'pending' },
    migration: ['A customization saved before 5.1.12 has no record of the parts it has seen; the frozen 5.1.12 baseline stands in for it, so no existing part counts as new.'],
    docs: ['docs/development-program/LAYOUT_MIGRATION_PROTECTION.md'],
    sources: ['src/core/registry/moduleSurfaces.ts', 'src/core/layout/customLayoutReconciliation.ts', 'src/components/Settings/center/LayoutPanels.tsx'],
  },
  {
    id: 'layouts.responsivePlacement',
    title: 'Parts are placed by the room their container has',
    summary: 'Every action, widget and screen part states where it can go and how much room it needs, and moves to its menu or page while its container is too small.',
    owner: 'app',
    introduced: '5.1.12', lastModified: '5.1.12', revision: 1, status: 'implemented',
    classification: ['background_operation'],
    capabilities: [
      { key: 'contracts', text: 'Every registered action, widget and screen part has a placement contract: the containers it fits, its orientation, minimum size and fallback.' },
      { key: 'containerWidth', text: 'Placement is judged by the container’s measured width, not the window’s; the Computer frame opens its widgets panel only when the frame itself is wide enough.' },
      { key: 'textScale', text: 'At every responsive size and at 150% and 200% text each part fits or falls back to its menu or secondary page with a reason, never to a generic substitute.' },
      { key: 'editorContainers', text: 'Every container kind the custom layout editor needs is defined, with capacities for automatic placement.' },
    ],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'user_configurable', where: 'Wherever the person places a part; it moves to its menu or page while its container is too small.', evidence: ['tests/layoutReconciliation241A4.test.ts'] },
      advanced: { kind: 'user_configurable', where: 'Wherever the person places a part; it moves to its menu or page while its container is too small.', evidence: ['tests/layoutReconciliation241A4.test.ts'] },
      phone: { kind: 'user_configurable', where: 'Wherever the person places a part; it moves to its menu or page while its container is too small.', evidence: ['tests/layoutReconciliation241A4.test.ts'] },
      game_menu: { kind: 'user_configurable', where: 'Wherever the person places a part; it moves to its menu or page while its container is too small.', evidence: ['tests/layoutReconciliation241A4.test.ts'] },
      computer: { kind: 'user_configurable', where: 'The module frame and its widgets panel, which opens only when the frame is wide enough.', evidence: ['tests/layoutUi241A4.test.tsx'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: [{ key: 'textScaling', text: 'Text at 150% and 200% widens what a part needs, so it moves to its menu or page instead of overflowing; touch targets are at least 44 px.' }],
    verification: { tests: ['tests/layoutReconciliation241A4.test.ts', 'tests/layoutUi241A4.test.tsx'], physical: 'pending' },
    docs: ['docs/development-program/LAYOUT_MIGRATION_PROTECTION.md'],
    sources: ['src/core/layout/placementContracts.ts', 'src/components/Common/ModuleFrames.tsx'],
  },
  {
    id: 'layouts.featureFinder',
    title: 'Find a feature in the Layout Explorer',
    summary: 'Search every registered feature and see, for each layout, whether it is there, where, whether it shows by default, whether it can be switched on or moved, and on which platforms.',
    owner: 'settings',
    introduced: '5.1.12', lastModified: '5.1.19', revision: 2, status: 'implemented',
    classification: ['navigation'],
    integrationReview: discoveryReview('Settings → Layout Explorer → Find a feature', 'Find a feature, then read its topic through Guide & Help → Help Center.', false, '5.1.19'),
    capabilities: [
      { key: 'fromRegistries', text: 'Every answer comes from the feature, screen-part and presentation registries, for every feature in every layout, reserved ones included; the application reads a digest generated from the feature registry, which stays build-time only.' },
      { key: 'explainsAbsence', text: 'A feature a layout does not have says why, and claims no default visibility, switching on, moving or secondary workflow there.' },
      { key: 'searchAndSwitch', text: 'The tab loads on demand, searches by name, summary or ID, and switches between layouts.' },
      { key: 'helpPending', text: 'Each feature in this version names its Help Center topic (Guide & Help → Help Center); a feature this version lacks has none. The key keeps its 5.1.12 name.' },
    ],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Layout Explorer → Find a feature.', evidence: ['tests/layoutUi241A4.test.tsx'] },
      advanced: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Layout Explorer → Find a feature.', evidence: ['tests/layoutUi241A4.test.tsx'] },
      phone: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Layout Explorer → Find a feature.' },
      game_menu: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Layout Explorer → Find a feature.' },
      computer: { kind: 'central_setting', where: 'Settings → Look, layouts & modules → Layout Explorer → Find a feature.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'advanced',
    accessibility: [{ key: 'statusCount', text: 'The number of matching features is announced as a status, and every fact on a card is text.' }],
    verification: { tests: ['tests/layoutUi241A4.test.tsx'], physical: 'pending' },
    docs: ['docs/development-program/LAYOUT_MIGRATION_PROTECTION.md', 'docs/development-program/FEATURE_ARCHITECTURE.md'],
    sources: ['src/core/layout/featureAccess.ts', 'src/core/layout/featureDigest.generated.ts', 'scripts/features/feature-digest.ts', 'src/components/Settings/center/LayoutFeatureFinder.tsx'],
  },
  {
    id: 'help.center',
    title: 'Help Center',
    summary: 'Search and read offline instructions for every module, setting and action, then open the place a topic describes.',
    owner: 'guide', affects: ['settings'],
    introduced: '5.1.19', lastModified: '5.1.19', revision: 1, status: 'implemented',
    classification: ['navigation', 'information_display'],
    capabilities: [
      { key: 'guideEntry', text: 'Guide & Help → Help Center opens the reader over the Guide; Back or Close returns to the unchanged Guide, its directory and its changelog.' },
      { key: 'searchFirst', text: 'The reader opens on search and topics; it and its search index load only when opened, on this device, without a network request.' },
      { key: 'liveAvailability', text: 'Each topic states its availability from the current modules, links, presentation, sign-in and role, and names the setting that changes it; Help never changes a setting or grants access.' },
      { key: 'devicePermissions', text: 'On Android a destination that needs a notification or exact-alarm permission the device reports as denied is marked Permission required and does not open; an unknown state never blocks.' },
      { key: 'safeNavigation', text: 'Opening a destination closes the reader and only changes the view or Settings page; it never runs a record operation.' },
    ],
    views: ['guide'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'nested_destination', where: 'Guide & Help → Help Center.', condition: 'Guide & Help is shown in Simple only when it is switched on.', evidence: ['tests/helpActivation241A10.test.tsx'] },
      advanced: { kind: 'nested_destination', where: 'Guide & Help → Help Center.', evidence: ['tests/helpActivation241A10.test.tsx'] },
      phone: { kind: 'nested_destination', where: 'Guide & Help → Help Center.' },
      game_menu: { kind: 'nested_destination', where: 'Guide & Help tile → Help Center.' },
      computer: { kind: 'nested_destination', where: 'Guide & Help → Help Center.' },
      ...futurePresentations,
    },
    integrationReview: {
      reviewedIn: '5.1.19',
      inspected: {
        module: 'Guide & Help header controls and the bundled offline reader.', presentations: 'Simple, Advanced, Phone, Game Menu and Computer, with module overrides and controller input.',
        contracts: ['design.guide', 'design.settings'], workflows: 'Find a topic by search, read it, open its destination, return with Back.',
        controls: 'Feature Directory, changelog, Open Settings and the new Help Center button.', settings: 'No new preference; Help reads existing visibility, module and presentation settings.',
        navigation: 'The reader is a modal over the Guide; destinations use the Settings Center target builder or the module route.',
        responsive: 'Header buttons wrap; the reader stacks on narrow screens and shows adjacent panes in Advanced and Computer.',
        screenshots: 'Guide design references change for the added header button; see the 5.1.19 visual change record.',
        customization: 'Existing Guide placement and every user layout are unchanged.', permissions: 'Live settings and readable Android permissions decide availability; Help never grants access.',
        platforms: 'Bundled offline on Android, Windows and web.',
      },
      alternatives: [
        { option: 'Help Center button in the Guide header', chosen: true, reason: 'The Guide is the established Help entry in every presentation and keeps its directory and changelog.' },
        { option: 'Global Help button in the shell header', chosen: false, reason: 'Adds a persistent control to every screen and every presentation frame.' },
        { option: 'Replace the Guide directory with the reader', chosen: false, reason: 'Would remove the established directory and changelog, which A10 must preserve.' },
      ],
      plans: Object.fromEntries(LIVE_PRESENTATIONS.map(mode => [mode, {
        location: mode === 'game_menu' ? 'Guide & Help tile, header row.' : 'Guide & Help header row, beside the changelog.',
        reason: 'The Guide is where people already look for help.', defaultVisibility: 'visible',
        configurable: 'Follows the Guide module’s visibility; no separate switch.', alternatives: 'Feature Directory and Layout Explorer remain available.',
        recordContext: 'No record context; the reader reads current settings only.',
        interaction: mode === 'game_menu' ? 'Directional focus, confirm and Back with an optional controller.' : mode === 'phone' ? 'Tap, read and Back.' : 'Search, read and open using keyboard or touch.',
        responsive: 'Buttons wrap; the reader stacks on narrow screens.', navigation: 'Modal over the Guide; Back closes it.',
        permissions: 'Never enables a module, grants a permission or runs an action.',
        effectOnControls: 'Existing Guide controls keep their order and behavior.', effectOnWorkflows: 'Adds a search-first path; the directory workflow is unchanged.',
        documentation: 'OFFLINE_HELP.md and the Help Center itself.', verification: 'tests/helpActivation241A10.test.tsx, Help tests and the quality workflows that open it from the Guide.',
      }])) as IntegrationReview['plans'],
      material: false, ownerReview: { required: false, status: 'not_required', note: 'Adds the reader the Guide design contract already describes (search, topics, open topic) as one header button.' },
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: [
      { key: 'modalFocus', text: 'The reader is a labelled modal dialog; focus moves into it, returns to the Help Center button on close, and Back closes it.' },
      { key: 'textStates', text: 'Every availability state and recovery is written in words.' },
    ],
    verification: { tests: ['tests/helpActivation241A10.test.tsx', 'tests/helpCenter241A9.test.tsx', 'tests/helpCoverage241A10.test.ts', 'tests/helpDocumentation241A10.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/OFFLINE_HELP.md'],
    sources: ['src/help/HelpCenter.tsx', 'src/help/library.ts', 'src/modules/life/GuideView.tsx'],
  },
  {
    id: 'navigation.destinationAccess',
    title: 'Module switches decide what navigation offers',
    summary: 'Use <module> in Settings → Navigation decides whether menus, tiles, the Command Palette, search and Help offer a module, through one shared check.',
    owner: 'app', affects: ['settings'],
    introduced: '5.1.20', lastModified: '5.1.20', revision: 1, status: 'partial',
    statusNote: 'A #view address, in-module links (Receipts → Finance, Connection Manager → AI Assistant), automations and Back still open a turned-off module, as Prompt 2.2 (NAV-02) specifies. AL-004 asks every entry point to obey the switch; that changes the pinned references of the nine modules that are off by default, so it waits for the owner’s decision (SHARED_ARCHITECTURE_CONTRACTS.md).',
    classification: ['navigation'],
    integrationReview: contractReview({
      module: 'The Command Palette’s destination list and the shared module-switch check (navigationAccess.ts).', workflow: 'Turn a module off and open the palette; turn it on again.',
      controls: 'No control moves; the palette lists one entry fewer while AI Assistant is turned off.', navigation: 'Unchanged: addresses and links open as before (NAV-02).',
      permissions: 'The module switch decides what is offered; Smart Home stays offered for connection recovery (Phase 01).',
      effectOnWorkflows: 'The palette offers what the sidebar, tiles and Help offer.', verification: 'tests/navigationAccess241A11.test.tsx and the navigation.palette.moduleSwitch contract.',
      settings: 'Uses the existing Settings → Navigation module switches.', contracts: ['design.settings'],
    }),
    capabilities: [
      { key: 'paletteOffers', text: 'The Command Palette does not offer a turned-off module, including AI Assistant, which it offered regardless; Smart Home stays offered for connection recovery.' },
      { key: 'oneResolver', text: 'The palette asks the shared module-switch check (destinationAccess) instead of its own list of module names.' },
      { key: 'addressOpens', text: 'A #view/<id> address still opens any registered destination, including one Simple leaves out of its menus (NAV-02).' },
    ],
    dependencies: [],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'user_configurable', where: 'Settings → Navigation turns modules on or off; the palette follows it.', evidence: ['tests/navigationAccess241A11.test.tsx'] },
      advanced: { kind: 'user_configurable', where: 'Settings → Navigation turns modules on or off; the palette follows it.', evidence: ['tests/navigationAccess241A11.test.tsx'] },
      phone: { kind: 'user_configurable', where: 'Settings → Navigation; the bottom bar, menu and palette follow it.' },
      game_menu: { kind: 'user_configurable', where: 'Settings → Navigation; module tiles and the palette follow it.' },
      computer: { kind: 'user_configurable', where: 'Settings → Navigation; the sidebar and palette follow it.' },
      ...futurePresentations,
    },
    offline: 'full', sync: 'not_stored', visibility: 'default',
    accessibility: [{ key: 'countAnnounced', text: 'The palette announces how many commands it offers.' }],
    verification: { tests: ['tests/navigationAccess241A11.test.tsx', 'tests/sharedContracts241A11.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/SHARED_ARCHITECTURE_CONTRACTS.md'],
    sources: ['src/core/navigationAccess.ts', 'src/components/Common/CommandPalette.tsx'],
    architecture: {
      scopes: ['installation'],
      dimensions: {
        scope: { applies: 'yes', how: 'Reads the installation module switches (settings.enabledModules).', evidence: ['src/core/navigationAccess.ts#enabledModules'] },
        ownership: { applies: 'no', reason: 'Destinations belong to no one; it only reads installation switches.' },
        environment: { applies: 'no', reason: 'A destination does not depend on an environment; environments are not built (MF1).' },
        inheritance: { applies: 'planned', owner: 'MF2', reason: 'Module switches are installation-wide; per-workspace and per-profile module settings arrive with MF2 and follow SCOPE_INHERITANCE_RULE.' },
        importExport: { applies: 'no', reason: 'It stores nothing; the module switches it reads are installation settings and travel with them.' },
        selectiveSync: { applies: 'no', reason: 'It stores nothing; module switches are installation settings that move between devices only in a backup.' },
        copyLink: { applies: 'no', reason: 'Destinations are not copied or linked.' },
        defaultResources: { applies: 'yes', how: 'Nine modules are off by default, so the palette leaves them out until they are switched on.', evidence: ['src/core/db.ts#DEFAULT_ENABLED_MODULES'] },
        recommendation: { applies: 'no', reason: 'It recommends nothing.' },
        installation: { applies: 'no', reason: 'Nothing is installed.' },
        resourceVersion: { applies: 'no', reason: 'Destinations ship with the release; nothing is versioned separately.' },
        comparison: { applies: 'no', reason: 'Nothing is compared.' },
        analytics: { applies: 'no', reason: 'It counts nothing.' },
        snapshotRecovery: { applies: 'yes', how: 'Recovery paths stay open while a module is off: Smart Home stays in the palette so a broken connection can be repaired, and the module still opens by its #view address (NAV-02) until the owner decides AL-004.', evidence: ['src/App.tsx#NAV-02', 'src/components/Common/CommandPalette.tsx#smart_home'] },
      },
    },
  },
  {
    id: 'ai.privacyConsent',
    title: 'AI requests ask the same privacy questions everywhere',
    summary: 'The AI Assistant and All-in-One’s Propose Suggestion send nothing while AI is off, only to an HTTPS or local endpoint, and send personal text to an external API only after the Explicit Privacy Opt-In.',
    owner: 'ai_assistant', affects: ['all_in_one'],
    introduced: '5.1.20', lastModified: '5.1.20', revision: 1, status: 'implemented',
    classification: ['security_recovery', 'background_operation'],
    integrationReview: contractReview({
      module: 'The AI client decision (decideAiSend) used by the AI Assistant, its connection test and All-in-One’s Propose Suggestion.', workflow: 'Propose Suggestion with AI off, an external endpoint without and with the opt-in, and a local endpoint.',
      controls: 'Propose Suggestion keeps its place; a refusal is written below it with “Nothing was sent.”', navigation: 'Unchanged.',
      permissions: 'Enabling AI is not consent: personal text reaches an external API only with the Explicit Privacy Opt-In; endpoints must be HTTPS or local and carry no credentials.',
      effectOnWorkflows: 'A refused suggestion makes no request; an allowed one works as before.', verification: 'tests/aiPrivacy241A11.test.ts and the ai.send.consent contract.',
      settings: 'Uses the existing Enable Local/BYOK AI Helpers switch, AI endpoint and Explicit Privacy Opt-In.', contracts: ['design.settings', 'design.ai_assistant', 'design.all_in_one'],
    }),
    capabilities: [
      { key: 'offSendsNothing', text: 'With AI off, no request carrying a person’s text is made. A connection test the person starts contacts only the configured endpoint and sends no planner data.' },
      { key: 'consentNotEnablement', text: 'Planner context from the AI Assistant and text pasted into Propose Suggestion go to an external (non-local) AI API only with the Explicit Privacy Opt-In; turning AI on is not consent. A question typed to the assistant goes to the provider the person chose.' },
      { key: 'endpointRule', text: 'Requests go only to an HTTPS endpoint or a local address over HTTP; an address with a user name, password, query or fragment is refused.' },
      { key: 'oneBoundary', text: 'Every request that carries a person’s text passes the same decision in the AI client, and connection tests follow its endpoint rule; no screen sends to an AI endpoint on its own.' },
      { key: 'helpersKept', text: 'Changing an AI Assistant setting other than its own switch, such as the Explicit Privacy Opt-In, leaves the All-in-One AI helpers as they are.' },
      { key: 'refusalShown', text: 'A refused request says why and that nothing was sent.' },
    ],
    dependencies: [],
    views: ['ai_assistant', 'all_in_one'],
    platforms: { android: 'full', windows: 'full', web: 'full' },
    presentations: {
      simple: { kind: 'nested_destination', where: 'All-in-One → Automations & AI → Propose Suggestion; AI Assistant when shown.', condition: 'AI Assistant appears in Simple only when AI is on.', evidence: ['tests/aiPrivacy241A11.test.ts'] },
      advanced: { kind: 'nested_destination', where: 'AI Assistant and All-in-One → Automations & AI.', evidence: ['tests/aiPrivacy241A11.test.ts'] },
      phone: { kind: 'nested_destination', where: 'AI Assistant and All-in-One → Automations & AI.' },
      game_menu: { kind: 'nested_destination', where: 'AI Assistant tile and All-in-One tile.' },
      computer: { kind: 'nested_destination', where: 'AI Assistant and All-in-One → Automations & AI.' },
      ...futurePresentations,
    },
    context: { online: true },
    offline: 'none', sync: 'not_stored', visibility: 'optional',
    accessibility: [{ key: 'alertText', text: 'A refusal is announced as an alert in words.' }],
    verification: { tests: ['tests/aiPrivacy241A11.test.ts', 'tests/aiPrivacyRender241A11.test.tsx', 'tests/aiAssistant.test.tsx', 'tests/sharedContracts241A11.test.ts'], physical: 'pending' },
    docs: ['docs/development-program/SHARED_ARCHITECTURE_CONTRACTS.md'],
    sources: ['src/core/aiClient.ts', 'src/modules/life/StudioExtrasView.tsx', 'src/modules/ai/AiAssistantView.tsx'],
    architecture: {
      scopes: ['installation'],
      dimensions: {
        scope: { applies: 'yes', how: 'Reads the installation AI settings: enabled, endpoint and the Explicit Privacy Opt-In.', evidence: ['src/core/aiClient.ts#decideAiSend'] },
        ownership: { applies: 'no', reason: 'It creates no resources: a proposal is shown for review and nothing is saved by it.' },
        environment: { applies: 'no', reason: 'It has no environment-specific behavior; environments are not built (MF1).' },
        inheritance: { applies: 'no', reason: 'The consent is one installation setting; nothing inherits it.' },
        importExport: { applies: 'no', reason: 'It stores nothing; the AI settings it reads are installation settings.' },
        selectiveSync: { applies: 'no', reason: 'AI settings are installation settings that do not sync, and an API key stays in this device’s vault.' },
        copyLink: { applies: 'no', reason: 'Consent is not a resource that can be copied or linked.' },
        defaultResources: { applies: 'yes', how: 'AI is off and the Explicit Privacy Opt-In is off on a new installation.', evidence: ['src/core/db.ts#allowExternalData: false', 'src/core/db.ts#aiEnabled: false'] },
        recommendation: { applies: 'yes', how: 'Propose Suggestion shows the proposal for review and never overwrites anything automatically.', evidence: ['src/modules/life/StudioExtrasView.tsx#Never Auto-Overwrites'] },
        installation: { applies: 'no', reason: 'It installs nothing; a local model is installed by the person outside Planaday.' },
        resourceVersion: { applies: 'no', reason: 'The person chooses the provider and model outside Planaday; Planaday versions none.' },
        comparison: { applies: 'no', reason: 'Nothing is compared.' },
        analytics: { applies: 'no', reason: 'It counts nothing.' },
        snapshotRecovery: { applies: 'yes', how: 'A refused request says why and that nothing was sent, and writes nothing.', evidence: ['src/modules/life/StudioExtrasView.tsx#Nothing was sent.'] },
      },
    },
  },
  {
    id: 'updates.networkRestriction',
    title: 'Wi-Fi-only rules know the real connection',
    summary: '“Only on Wi-Fi or Ethernet” for automatic update downloads, Wi-Fi Only sync and Music’s Wi-Fi-only downloads follow the connection the device reports; on Windows, Windows itself is asked.',
    owner: 'settings', affects: ['music'],
    introduced: '5.1.12', lastModified: '5.1.12', revision: 1, status: 'implemented',
    classification: ['persistent_configuration', 'platform_specific'],
    capabilities: [
      { key: 'windowsAsked', text: 'On Windows the connection type and cost come from Windows itself, on demand: an answer is kept for 15 seconds, asked again after a connection change at most every 2 seconds, and nothing polls.' },
      { key: 'classification', text: 'Wi-Fi, Ethernet, mobile broadband, other connections, offline, unknown and unavailable are told apart; a VPN is judged by the connections under it, mobile data first.' },
      { key: 'unknownNotWifi', text: 'An unknown or unavailable connection never counts as Wi-Fi; the hold says why and the restriction stays on.' },
      { key: 'ethernetDownloads', text: 'With “Only on Wi-Fi or Ethernet” on, a Windows automatic download starts on Wi-Fi or Ethernet instead of waiting forever (D-A3-002).' },
      { key: 'manualFallback', text: 'Downloading an update by hand still works on any connection.' },
      { key: 'redecides', text: 'A waiting automatic download decides again when the connection changes, and when Windows answers after not answering: it is asked again after 1 and after 5 minutes, and no more until the connection changes.' },
      { key: 'meteredHonored', text: '“Allow metered connections” follows the cost Windows reports.' },
      { key: 'androidNative', text: 'On Android the WebView’s report is used, or Android’s connectivity service when the WebView has none.' },
      { key: 'sharedRule', text: 'Wi-Fi Only sync and Music’s Wi-Fi-only downloads use the same rule; sync reads the last answer rather than asking on every cycle, and Sync Now still syncs.' },
      { key: 'statusShown', text: 'Software Updates shows the connection now, for example “Ethernet · not metered · reported by Windows”.' },
      { key: 'failSafe', text: 'A Windows query that fails, or takes longer than 15 seconds and is ended, reports “unavailable” with the reason.' },
    ],
    dependencies: [{ feature: 'updates.automaticInstall', kind: 'enhances', note: 'Automatic installation installs what the automatic download fetched.' }],
    views: ['settings'],
    platforms: { android: 'full', windows: 'full', web: 'partial' },
    platformNote: 'A web browser that does not report the connection type holds Wi-Fi-only downloads and sync and says why.',
    presentations: {
      simple: { kind: 'central_setting', where: 'Settings → Software Updates → Only on Wi-Fi or Ethernet; Settings → Sync & offline; Music settings.', evidence: ['tests/networkDetection241A4.test.ts', 'audit:@settings-page:updates'] },
      advanced: { kind: 'central_setting', where: 'Settings → Software Updates → Only on Wi-Fi or Ethernet; Settings → Sync & offline; Music settings.', evidence: ['tests/networkDetection241A4.test.ts', 'audit:@settings-page:updates'] },
      phone: { kind: 'central_setting', where: 'Settings → Software Updates → Only on Wi-Fi or Ethernet; Settings → Sync & offline; Music settings.', evidence: ['audit:@settings-page:updates'] },
      game_menu: { kind: 'central_setting', where: 'Settings → Software Updates → Only on Wi-Fi or Ethernet; Settings → Sync & offline; Music settings.', evidence: ['audit:@settings-page:updates'] },
      computer: { kind: 'central_setting', where: 'Settings → Software Updates → Only on Wi-Fi or Ethernet; Settings → Sync & offline; Music settings.', evidence: ['audit:@settings-page:updates'] },
      ...futurePresentations,
    },
    offline: 'full', sync: 'device_only', visibility: 'default',
    accessibility: [{ key: 'textReason', text: 'The connection and every hold are stated in words (“Waiting for Wi-Fi: …”), never by an icon alone.' }],
    verification: { tests: ['tests/networkDetection241A4.test.ts'], audits: ['audit:@settings-page:updates'], physical: 'pending' },
    docs: ['docs/development-program/UPDATE_SYSTEM_ARCHITECTURE.md', 'docs/development-program/DEFECT_INVENTORY.md'],
    sources: ['src/core/networkInfo.ts', 'desktop/network.cjs', 'src/core/softwareUpdatePlatforms.ts', 'src/core/softwareUpdate.ts', 'src/core/sync.ts', 'src/core/offlineMusic.ts'],
  },
  {
    id: 'presentations.minimalist',
    title: 'Minimalist presentation',
    summary: 'A reserved presentation mode with a reduced interface.',
    owner: 'app',
    introduced: '5.1.5', lastModified: '5.1.5', revision: 1, status: 'planned',
    classification: ['navigation'],
    capabilities: [{ key: 'reserved', text: 'The ID is reserved; no selector, profile or import can activate it.' }],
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
    accessibility: [{ key: 'notApplicable', text: 'Not applicable until delivered.' }],
    verification: { tests: ['tests/phoneModeBack21.test.tsx'], physical: 'not_applicable' },
    docs: ['docs/development-program/PRESENTATION_ARCHITECTURE.md'],
  },
];

const BY_ID = new Map(FEATURE_REGISTRY.map(feature => [feature.id, feature]));

export function featureDefinition(id: string): FeatureDefinition | undefined {
  return BY_ID.get(id);
}

export const FUTURE_PRESENTATIONS = ['minimalist', 'custom'] as const satisfies readonly PresentationModeId[];
export { LIVE_EVERYWHERE };
