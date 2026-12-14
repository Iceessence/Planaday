// Prompt 2.4.1A11 (AL-001, AL-004, Checkpoint AC): the shared architecture contracts every presentation, entry point and
// later batch builds on. Each entry names what exists today, the code that enforces it, and the batch that completes what
// is not built yet. A statement here is a contract, not a claim: tests/sharedContracts241A11.test.ts checks each one
// against the source, so a contract that stops being true fails the suite.
//
// Nothing here implements a future capability. Organizations, environments, scoped settings and the four future
// presentations are recorded as planned with their owner batch, never as implemented.
//
// The application does not import this file (tests/sharedContracts241A11.test.ts keeps it out of the bundle).

import type { PresentationModeId } from '../presentationMode';

export const SHARED_CONTRACT_FORMAT = 1;

export type ContractStatus = 'implemented' | 'partial' | 'planned';

// ── Scope and identity ───────────────────────────────────────────────────────────────────────────────────────────────

export type ScopeId =
  | 'installation' | 'device' | 'server' | 'account' | 'workspace' | 'profile' | 'family_member'
  | 'organization' | 'environment' | 'module_configuration' | 'shared_resource';

export interface ScopeContract {
  id: ScopeId;
  status: ContractStatus;
  /** What identifies one instance of the scope today. */
  identity: string;
  /** Where its data or preferences are stored. */
  storage: string;
  /** `file#symbol` of each resolver that enforces it; the test checks the symbol exists in the file. */
  resolvers: readonly string[];
  /** What may not cross the boundary. */
  isolation: string;
  /** The batch that completes it, when it is partial or planned. */
  owner?: string;
  remaining?: string;
}

/** Values never pass between scopes by inheritance: a value applies only to the scope that stores it. */
export const SCOPE_INHERITANCE_RULE =
  'No implicit inheritance: a value applies only in the scope that stores it. A broader value is a default the narrower scope copies once, never a live link, and nothing is written into another scope without an explicit person action.';

export const SCOPE_CONTRACTS: readonly ScopeContract[] = [
  { id: 'installation', status: 'implemented', identity: 'The application settings record (app-settings).', storage: 'Local database settings table; included in backups by category; not synced.',
    resolvers: ['src/core/db.ts#getOrInitSettings'], isolation: 'Applies to every workspace on this installation; never sent to another device except in a backup the person restores.' },
  { id: 'device', status: 'implemented', identity: 'settings.deviceId and the device preferences record.', storage: 'Device preferences (getDevicePrefs); never synced; restore keeps the target device’s own values.',
    resolvers: ['src/core/db.ts#getDevicePrefs', 'src/core/db.ts#saveDevicePrefs'], isolation: 'Never synced or restored onto another device.' },
  { id: 'server', status: 'partial', identity: 'The configured sync server address and its verified identity.', storage: 'settings sync endpoints; the server keeps its own database.',
    resolvers: ['src/core/sync.ts#runSyncCycle'], isolation: 'Records reach only the verified server of the signed-in account.',
    owner: 'MF1', remaining: 'Several named servers, per-server identity and environment separation.' },
  { id: 'account', status: 'implemented', identity: 'settings.signedInUserId and role, with the server session.', storage: 'The server stores records by owner_user_id.',
    resolvers: ['src/core/recordVisibility.ts#canAccessRecord', 'src/core/AppContext.tsx#historyScope'], isolation: 'Another account’s records are refused; Back history clears when the account changes.' },
  { id: 'workspace', status: 'implemented', identity: 'settings.activeWorkspaceId and settings.workspaces.', storage: 'record.workspaceId on every record.',
    resolvers: ['src/core/recordVisibility.ts#canAccessRecord', 'src/core/AppContext.tsx#historyScope'], isolation: 'A record opens only in its workspace unless explicitly shared; Back history clears when the workspace changes.' },
  { id: 'profile', status: 'implemented', identity: 'settings.activeProfileId (or all for the combined household).', storage: 'record.ownerProfileId, sharedWithProfileIds, sharedWithAll and assigneeId.',
    resolvers: ['src/core/recordVisibility.ts#isRecordVisibleForProfile', 'src/core/AppContext.tsx#historyScope'], isolation: 'Another profile’s private records stay hidden from lists, alarms and search.' },
  { id: 'family_member', status: 'partial', identity: 'settings.familyProfiles (name, role).', storage: 'Installation settings; profiles are not separate accounts.',
    resolvers: ['src/core/recordVisibility.ts#isRecordVisibleForProfile'], isolation: 'Visibility follows the profile rule; roles do not yet restrict actions.',
    owner: 'MF1', remaining: 'Member identity separate from installation settings, role permissions and migration.' },
  { id: 'organization', status: 'planned', identity: 'None yet.', storage: 'None yet.', resolvers: [], isolation: 'Not built.', owner: 'MF1', remaining: 'Organization identity, membership and isolation.' },
  { id: 'environment', status: 'planned', identity: 'None yet.', storage: 'None yet.', resolvers: [], isolation: 'Not built.', owner: 'MF1', remaining: 'Production, test and sandbox environments with isolated data (MF3 adds Sandbox and snapshots).' },
  { id: 'module_configuration', status: 'partial', identity: 'Module id with presentation (device layout contexts).', storage: 'Device layout contexts per presentation and module; module defaults in installation settings.',
    resolvers: ['src/core/db.ts#getDevicePrefs'], isolation: 'Module layout options apply per device and presentation; defaults apply to the installation.',
    owner: 'MF2', remaining: 'Per-workspace and per-profile module settings and selective sync.' },
  { id: 'shared_resource', status: 'implemented', identity: 'record.sharePermission and the share lists.', storage: 'The shared record with its owner’s identity.',
    resolvers: ['src/core/recordVisibility.ts#canAccessRecord', 'src/core/recordVisibility.ts#isRecordReadOnly'], isolation: 'A shared record needs a signed-in account; a read share cannot be edited.' },
];

/**
 * Setting scopes that need scoped storage. No setting may declare one until the storage exists (MF2): declaring a
 * workspace or profile scope for a value stored for the whole installation is the false label 2.4.1A11 corrected.
 */
export const SCOPED_SETTING_STORAGE: Readonly<Record<'workspace' | 'profile', { status: ContractStatus; owner: string }>> = {
  workspace: { status: 'planned', owner: 'MF2' },
  profile: { status: 'planned', owner: 'MF2' },
};

// ── Feature architecture declaration ─────────────────────────────────────────────────────────────────────────────────

/**
 * What every new or changed feature declares beyond its registry entry (OWNER-847–877, SUP-2.4.1A11-20). The feature
 * registry already carries identity (id), navigation (views), actions, settings, permissions, synchronization (sync),
 * dependencies, device availability (platforms), migration, layout compatibility (presentations), documentation (docs)
 * and verification, so those are not repeated here. `npm run features -- check` refuses a feature that is new or changed
 * since the last capability baseline and lacks a declaration, a dimension, evidence for a `yes`, a reason for a `no`, or
 * an owner batch for a `planned` one, and refuses a delivered feature that stores data in a scope that is not built.
 */
export const ARCHITECTURE_DIMENSIONS = {
  scope: 'Which scopes own the data or preferences it reads and writes (SCOPE_CONTRACTS).',
  ownership: 'Who owns the resources it creates and who may change, share or delete them.',
  environment: 'Separation between production, test and sandbox environments.',
  inheritance: 'How its values pass between scopes (SCOPE_INHERITANCE_RULE).',
  importExport: 'Import and export of its data, including backups.',
  selectiveSync: 'Choosing which of its data syncs, per device or per scope.',
  copyLink: 'Copying, cloning and linking its resources.',
  defaultResources: 'Default content it creates or offers.',
  recommendation: 'Recommendations or suggestions it makes.',
  installation: 'Installing optional parts such as packs, templates or models.',
  resourceVersion: 'Versions of the resources it uses or creates, and how an update reaches existing copies.',
  comparison: 'Comparing resources, versions or layouts.',
  analytics: 'Statistics, counts or metrics it reports.',
  snapshotRecovery: 'Snapshots, Undo, Trash and recovery after failure.',
} as const;

export type ArchitectureDimension = keyof typeof ARCHITECTURE_DIMENSIONS;

/** `yes` names how and where (`file` or `file#symbol`, checked to exist); `no` is the explicit not-applicable answer. */
export type ArchitectureDeclaration =
  | { applies: 'yes'; how: string; evidence: readonly string[] }
  | { applies: 'no'; reason: string }
  | { applies: 'planned'; owner: string; reason: string };

export interface FeatureArchitecture {
  /** The scopes named by the scope dimension; empty exactly when that dimension is `no`. */
  scopes: readonly ScopeId[];
  dimensions: Readonly<Record<ArchitectureDimension, ArchitectureDeclaration>>;
}

// ── Canonical identifiers ────────────────────────────────────────────────────────────────────────────────────────────

/** One registry per kind of identifier. A new kind extends one of these; no parallel registry is added. */
export const CANONICAL_ID_REGISTRIES = [
  { kind: 'feature', file: 'src/core/registry/featureRegistry.ts', symbol: 'FEATURE_REGISTRY' },
  { kind: 'module', file: 'src/core/layout/layoutModules.ts', symbol: 'LAYOUT_MODULES' },
  { kind: 'setting', file: 'src/core/registry/settingsRegistry.ts', symbol: 'SETTINGS_REGISTRY' },
  { kind: 'action', file: 'src/core/registry/actionRegistry.ts', symbol: 'ACTION_REGISTRY' },
  { kind: 'widget', file: 'src/core/registry/widgetRegistry.ts', symbol: 'WIDGET_REGISTRY' },
  { kind: 'behavior_contract', file: 'src/core/registry/behaviorContracts.ts', symbol: 'BEHAVIOR_CONTRACTS' },
  { kind: 'destination', file: 'src/core/types.ts', symbol: 'NavView' },
  { kind: 'settings_destination', file: 'src/core/registry/settingsCenterCategories.ts', symbol: 'CENTER_CATEGORIES' },
] as const;

// ── Navigation entry points ──────────────────────────────────────────────────────────────────────────────────────────

/**
 * Every way a person reaches a destination, the check it uses for the module switch (Settings → Navigation → Use
 * <module>), and whether it obeys the switch. `pending` entry points open a turned-off module today, as Prompt 2.2
 * (NAV-02) specifies; AL-004 asks them to obey it, which changes the pinned references of the nine modules that are off
 * by default, so the change waits for the owner's decision. The test checks each file still uses the named check.
 */
export const NAVIGATION_ENTRY_POINTS = [
  { id: 'sidebar', file: 'src/components/Shell/Sidebar.tsx', check: 'isModuleEnabled', obeysModuleSwitch: 'yes' },
  { id: 'mobile_nav', file: 'src/components/Shell/MobileNav.tsx', check: 'isModuleEnabled', obeysModuleSwitch: 'yes' },
  { id: 'shell_modules', file: 'src/components/Shell/useShellModules.ts', check: 'isModuleEnabled', obeysModuleSwitch: 'yes', note: 'Game Menu tiles and Computer lists.' },
  { id: 'command_palette', file: 'src/components/Common/CommandPalette.tsx', check: 'destinationAccess', obeysModuleSwitch: 'yes', note: 'Smart Home stays offered for connection recovery (Phase 01).' },
  { id: 'global_search', file: 'src/components/Common/GlobalSearchDialog.tsx', check: 'enabledModules', obeysModuleSwitch: 'yes', note: 'Records of turned-off modules are not searched.' },
  { id: 'help_links', file: 'src/help/library.ts', check: 'enabledModules', obeysModuleSwitch: 'yes', note: 'Help reports the module Disabled with its setting and does not open it.' },
  { id: 'placed_actions', file: 'src/core/registry/actionRegistry.ts', check: 'enabledModules', obeysModuleSwitch: 'yes', note: 'Placed actions and shortcuts of a turned-off module are refused with the reason.' },
  { id: 'widgets_and_record_links', file: 'src/components/Common/recordNavigation.ts', check: 'setActiveView', obeysModuleSwitch: 'pending', note: 'Shell widgets (for example the Computer inspector agenda) and record links open a record in its module, even one turned off.' },
  { id: 'address', file: 'src/App.tsx', check: 'parseViewHash', obeysModuleSwitch: 'pending', note: 'A #view/<id> address opens any registered destination (NAV-02).' },
  { id: 'in_module_links', file: 'src/modules/kitchen/ReceiptsView.tsx', check: 'setActiveView', obeysModuleSwitch: 'pending', note: 'Buttons such as Receipts → Finance and Connection Manager → AI Assistant.' },
  { id: 'automation', file: 'src/core/AppContext.tsx', check: 'setActiveView', obeysModuleSwitch: 'pending', note: 'Automation rules navigate through the registered runtime callback.' },
  { id: 'back', file: 'src/core/AppContext.tsx', check: 'goBack', obeysModuleSwitch: 'pending', note: 'Back returns to the previous place, even in a module turned off since.' },
] as const;

/** Destinations with no module, so no module switch can turn them off (AL-004 keeps Home, Settings and Help reachable). */
export const PROTECTED_DESTINATIONS = ['home', 'settings', 'trash', 'guide'] as const;

// ── Action safety ────────────────────────────────────────────────────────────────────────────────────────────────────

export const ACTION_SAFETY_RULES = [
  { id: 'single_path', rule: 'Every placement runs executeAction; no presentation calls a module operation directly.', enforcedBy: 'actions.execution.safe' },
  { id: 'availability', rule: 'A turned-off module, a layout preview, a missing connection or a missing owner role refuses the action with a reason.', enforcedBy: 'actions.execution.safe' },
  { id: 'single_run', rule: 'A request is refused while the same action’s handler is still running; today’s global handlers return before their work finishes, so this guards asynchronous handlers.', enforcedBy: 'actions.execution.singleRun' },
  { id: 'confirmation', rule: 'An action marked for confirmation asks in the app’s own dialog and does nothing when cancelled; native browser dialogs are not used.', enforcedBy: 'tests/sharedContracts241A11.test.ts' },
  { id: 'undo', rule: 'Record changes go through the repository with history, so Undo restores them.', enforcedBy: 'tests/behaviorPreservation241A3.test.ts' },
] as const;

// ── Interaction contracts ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * A reference to the check that enforces a rule: `design:<rule>` (a design-audit rule in scripts/design-audit.mjs),
 * `mutant:<id>` (a controlled mutant in behaviorContracts.ts), `control:<id>` (a workflow fault control in
 * release/quality/workflows.json) or `test:<file>` (a test file). The tests resolve every reference.
 */
export type EnforcementReference = string;

export interface InteractionContract {
  id: string;
  rule: string;
  status: ContractStatus;
  enforcedBy: readonly EnforcementReference[];
  /** Required unless the status is implemented: the batch that owns the rest, and what is not done. */
  remaining?: { owner: string; what: string };
}

/**
 * The shared interaction rules every module and presentation follows (Prompt 2.4.1A11: accessible tabs, labels,
 * validation, atomic Undo, delete and Trash, notification feedback, tokenized theme, contrast and typography, persistent
 * control stacking, responsive container rules and route recovery). A partial rule names the batch that completes it.
 */
export const INTERACTION_CONTRACTS: readonly InteractionContract[] = [
  { id: 'labels', rule: 'Every control has an accessible name; a field or select is named by a label, never by placeholder or option text alone.', status: 'partial',
    enforcedBy: ['design:control.unlabeled', 'mutant:skip.buttonUnnamed', 'test:tests/kanbanLabels241A11.test.tsx'],
    remaining: { owner: '2.4.2–2.4.8 per module; accepted at 2.4.9', what: 'The design rule accepts a select’s option text and a field’s placeholder as its name, so selects and fields named only that way, such as Kanban’s Add Card form and board picker, are not caught by it yet.' } },
  { id: 'selected_state', rule: 'A tab list or section switcher says which item is selected (aria-selected, aria-pressed or aria-current).', status: 'planned', enforcedBy: [],
    remaining: { owner: '2.4.2–2.4.8 per module; accepted at 2.4.9', what: 'Most switchers built from buttons expose no selected state; no check enforces it yet.' } },
  { id: 'validation', rule: 'An empty or invalid submission creates nothing and says why; a failed write is reported and never shown as success.', status: 'partial',
    enforcedBy: ['control:task-save-no-write', 'control:task-false-success', 'control:task-write-failure'],
    remaining: { owner: '2.4.2–2.4.8 per module', what: 'Several modules leave an empty submission silent; the audit’s proposed empty-submit checks are their acceptance tests.' } },
  { id: 'undo', rule: 'Undo reverses exactly the last change, as one step, on the right record, and refuses when something newer changed it.', status: 'implemented',
    enforcedBy: ['control:task-undo-wrong-record', 'test:tests/scopedUndo241A1.test.ts', 'test:tests/toastIntegration241A1.test.tsx'] },
  { id: 'trash', rule: 'Deleting moves a record to Trash, where it can be restored with its history; Trash belongs to the active workspace.', status: 'implemented',
    enforcedBy: ['test:tests/choreActions.test.ts', 'test:tests/scopedUndo241A1.test.ts', 'test:tests/human-audit-v5.test.tsx'] },
  { id: 'feedback', rule: 'A save, failure or Undo result is announced in words as a status or alert.', status: 'partial',
    enforcedBy: ['control:task-false-success', 'test:tests/toastIntegration241A1.test.tsx', 'test:tests/toastManager241A1.test.ts'],
    remaining: { owner: '2.4.9', what: 'Many module saves are not yet announced.' } },
  { id: 'tokens', rule: 'Colour and type come from theme tokens; text meets 4.5:1 and field and card boundaries 3:1.', status: 'partial',
    enforcedBy: ['test:tests/designLint241A5.test.ts', 'design:text.contrast'],
    remaining: { owner: '2.4.9, with the owner’s approval of palette changes', what: 'Some accent, warning and border tokens do not yet meet these ratios on the light theme.' } },
  { id: 'stacking', rule: 'Controls keep a stable stacking order: none covers, overlaps or pushes another off screen.', status: 'implemented',
    enforcedBy: ['design:control.overlap', 'design:control.obscured', 'design:layout.offscreen'] },
  { id: 'containers', rule: 'A view responds to the space it is given without clipped text or page-wide horizontal scrolling.', status: 'partial',
    enforcedBy: ['design:text.clipped', 'design:layout.offscreen'],
    remaining: { owner: '2.4.9', what: 'Most views use one page breakpoint rather than rules for their own container, and some script breakpoints differ from the style sheets.' } },
  { id: 'route_recovery', rule: 'A module that fails shows a recovery message in its own stage, and navigation, Settings and the other modules stay available.', status: 'implemented',
    enforcedBy: ['test:tests/moduleErrorIsolation20.test.tsx', 'test:tests/malformedRecords20.test.tsx'] },
];

/**
 * The six representative faults the protection system must catch (Prompt 2.4.1A11), each with the controls that fail
 * when it happens. tests/negativeControls241A11.test.ts adds the two that had no failing check. Each was confirmed by
 * injecting the fault and seeing the named check fail (phase record, 2.4.1A11).
 */
export const NEGATIVE_CONTROLS = [
  { id: 'remove_action', fault: 'A registered action is removed.', caughtBy: ['test:tests/policyGate241A1.test.ts', 'mutant:skip.buttonHidden'] },
  { id: 'break_save', fault: 'A save writes nothing or the wrong value.', caughtBy: ['control:task-save-no-write', 'control:task-save-wrong-value', 'mutant:snooze.notStored'] },
  { id: 'mislabel_stats', fault: 'A count is shown under the wrong label.', caughtBy: ['test:tests/negativeControls241A11.test.ts'] },
  { id: 'bypass_ownership', fault: 'An action or destination ignores who may use it.', caughtBy: ['mutant:actions.ownerBypass', 'control:help-grant-after-denial'] },
  { id: 'missing_help', fault: 'A module, action or feature loses its Help entry.', caughtBy: ['test:tests/helpCoverage241A10.test.ts'] },
  { id: 'optional_seeding', fault: 'Optional sample data is added without the person choosing it.', caughtBy: ['test:tests/negativeControls241A11.test.ts'] },
] as const;

// ── Permissions and outbound personal data ───────────────────────────────────────────────────────────────────────────

/**
 * The one file that sends requests to an AI endpoint. Requests that carry a person's text pass decideAiSend (enabled,
 * endpoint rule, consent); the connection test sends no personal text and uses the same endpoint rule.
 */
export const AI_SEND_BOUNDARY = {
  file: 'src/core/aiClient.ts', decision: 'decideAiSend',
  personalText: ['runAiCompletion', 'runAiSuggestion'], connectionTests: ['testAiConnection'], endpointRule: 'getCandidateAiEndpoints',
} as const;

export const PERMISSION_KINDS = [
  { id: 'module_switch', meaning: 'Use <module> off: menus, tiles, the palette, search, Help and placed actions leave it out; addresses and links still open it (NAV-02) until the owner decides AL-004.' },
  { id: 'presentation_visibility', meaning: 'A presentation hides a destination: discovery only; a direct address still opens it.' },
  { id: 'owner_role', meaning: 'Server administration needs the signed-in owner; the server checks again.' },
  { id: 'record_share', meaning: 'Read or edit share on a record; a read share cannot be edited.' },
  { id: 'device_permission', meaning: 'An Android permission the device reports; an unknown state never blocks.' },
  { id: 'ai_consent', meaning: 'Personal text to an external AI API needs the Explicit Privacy Opt-In; enabling AI is not consent.' },
] as const;

// ── Presentations ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PresentationContract {
  id: string;
  label: string;
  status: 'implemented' | 'reserved' | 'future';
  /** Whether the id exists in PresentationModeId (only implemented and reserved modes do). */
  runtimeId: boolean;
  owner?: string;
  reuses?: string;
}

/**
 * The nine presentations. Five are delivered; Minimalist and Custom are reserved ids no selector can activate; Menu Pages
 * and Zoom Canvas exist only here, with no runtime id, until their batches.
 */
export const PRESENTATION_CONTRACTS: readonly PresentationContract[] = [
  { id: 'phone', label: 'Phone', status: 'implemented', runtimeId: true },
  { id: 'simple', label: 'Simple', status: 'implemented', runtimeId: true },
  { id: 'advanced', label: 'Advanced', status: 'implemented', runtimeId: true },
  { id: 'game_menu', label: 'Game Menu', status: 'implemented', runtimeId: true },
  { id: 'computer', label: 'Computer', status: 'implemented', runtimeId: true },
  { id: 'minimalist', label: 'Minimalist', status: 'reserved', runtimeId: true, owner: '2.5.x' },
  { id: 'custom', label: 'Custom', status: 'reserved', runtimeId: true, owner: '2.6.x' },
  { id: 'menu_pages', label: 'Menu Pages', status: 'future', runtimeId: false, owner: 'MP1–MP3' },
  { id: 'zoom_canvas', label: 'Zoom Canvas', status: 'future', runtimeId: false, owner: 'ZC1–ZC3',
    reuses: 'The Whiteboard camera, minimap and bookmarks (src/modules/studio/WhiteboardView.tsx), not a second canvas engine.' },
];

/** Every presentation renders registered modules through the same registries; none carries its own business logic. */
export const PRESENTATION_RULES = [
  'A presentation arranges registered modules, actions, settings and widgets; it never re-implements their behavior or stores its own copy of records.',
  'Turning a module off applies to every presentation; a presentation may hide a destination only from discovery.',
  'Home, Back, search, Settings, Help and Trash stay reachable, as do active alarms, timers and music controls.',
] as const;

export type LivePresentation = Extract<PresentationModeId, 'phone' | 'simple' | 'advanced' | 'game_menu' | 'computer'>;
