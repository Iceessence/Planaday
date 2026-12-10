// Prompt 2.4.1A5 (Checkpoint AD): the complete design contract of a module in a presentation.
//
// moduleDesignContracts.ts holds what only the module can say (purpose, workflows, hierarchy, primary action…). This
// file adds what other registries already own, so each fact keeps one source: the presentation contract
// (designContract.ts), the composition primitive's arrangement, the redesign ledger, the Settings Center, the widget
// and surface registries, and the layout preferences. `resolveModuleDesign` returns every field Checkpoint AD §33.1
// names, for every one of the seven presentations; tests/designContracts241A5.test.ts requires each to be filled.
//
// Development data only: the application never imports this file (see DESIGN_CONTRACT_SENTINEL).

import type { NavView } from '../types';
import { COMPOSITIONS, MODE_CONTRACTS, compositionArrangement, type DetailPlacement, type EditorPlacement } from '../layout/designContract';
import { layoutModuleForView } from '../layout/layoutModules';
import { MODULE_SURFACES } from './moduleSurfaces';
import { CONDITIONAL_VIEWS, LIVE_MODES, REDESIGN_STATUSES, batchForView, redesignEntry, type LiveMode, type RedesignStatus } from './redesignCoverage';
import { WIDGET_REGISTRY } from './widgetRegistry';
import { MODULE_DESIGN_CONTRACTS, moduleDesignContract, type ModuleDesignContract } from './moduleDesignContracts';

export const DESIGN_PRESENTATIONS = ['simple', 'advanced', 'phone', 'game_menu', 'computer', 'minimalist', 'custom'] as const;
export type DesignPresentation = (typeof DESIGN_PRESENTATIONS)[number];

/**
 * Checkpoint AD §33.2: what each presentation optimises. The five live ones are enforced through their contracts
 * (MODE_CONTRACTS); Minimalist and Custom are obligations for their own prompts and are never reported as delivered.
 */
export const PRESENTATION_INTENT: Readonly<Record<DesignPresentation, { intent: string; mustNot: string; delivered: boolean }>> = {
  simple: { intent: 'Essential workflows, minimal complexity, clear actions and reduced default density.', mustNot: 'Remove required functionality to look simpler; advanced tools stay reachable through a labelled secondary path.', delivered: true },
  advanced: { intent: 'Detailed management, advanced workflows, efficient tools and meaningful information density.', mustNot: 'Expose persistent configuration automatically.', delivered: true },
  phone: { intent: 'Touch, one-handed use, focused editors, reachable controls, a mobile hierarchy and predictable Back.', mustNot: 'Merely resize a desktop screen.', delivered: true },
  game_menu: { intent: 'Selectable categories, directional focus, logical navigation, meaningful previews, contextual actions and controller input.', mustNot: 'Rely only on a different application shell.', delivered: true },
  computer: { intent: 'Keyboard and mouse productivity, meaningful panels, master and detail, tabs, contextual tools and large displays.', mustNot: 'Simply rename Advanced.', delivered: true },
  minimalist: { intent: 'When delivered (Prompt 2.5): clean hierarchical menus, predictable navigation and user-defined menu organisation.', mustNot: 'Be presented as available before Prompt 2.5.', delivered: false },
  custom: { intent: 'When delivered (Prompt 2.6): independently designed interfaces, flexible containers, exact placement, responsive variants and user control.', mustNot: 'Be presented as available before Prompt 2.6, or replace the person’s choices with developer-defined organisation.', delivered: false },
};

/** Where secondary actions go in each live presentation (the toolbar overflow, a row menu, a context menu…). */
const SECONDARY_ACTIONS: Readonly<Record<LiveMode, string>> = {
  simple: 'Behind one labelled More entry or the record’s own menu; never several small icon buttons.',
  advanced: 'In the module toolbar or its overflow menu, and in each row’s menu.',
  phone: 'In the toolbar’s module menu and each row’s menu (no swipe-only actions); the primary action floats above the navigation.',
  game_menu: 'As focusable buttons in the focused item’s action row; X opens the item, A runs its main action.',
  computer: 'In the toolbar, the inspector and context menus, each with a keyboard shortcut where one exists.',
};

export interface PresentationDesign {
  presentation: DesignPresentation;
  /** `planned` for presentations not delivered yet; otherwise the redesign ledger's status. */
  status: RedesignStatus | 'planned';
  /** True only when the ledger records a finished, evidenced redesign for this presentation. */
  redesigned: boolean;
  intent: string;
  mustNot: string;
  primaryActionLocation: string;
  secondaryActionLocations: string;
  detail: DetailPlacement | 'planned';
  editor: EditorPlacement | 'planned';
  interaction: string;
  responsive: string;
  accessibility: string;
  loading: string; empty: string; error: string; recovery: string;
  settingsHiddenByDefault: string;
  evidence: string;
  outstanding: string;
}

export interface ResolvedModuleDesign {
  contract: ModuleDesignContract;
  module: string;
  storyboard: string;
  persistentConfiguration: string;
  allowedWidgetRegions: readonly string[];
  supportedCustomization: readonly string[];
  platformRestrictions: string;
  batch: string;
  presentations: Readonly<Record<DesignPresentation, PresentationDesign>>;
}

export function resolveModuleDesign(view: NavView): ResolvedModuleDesign {
  const contract = moduleDesignContract(view);
  if (!contract) throw new Error(`No design contract for ${view}`);
  const module = layoutModuleForView(view);
  const composition = COMPOSITIONS.find(entry => entry.id === contract.composition);
  if (!composition) throw new Error(`${contract.id}: unknown composition ${contract.composition}`);
  const widgets = WIDGET_REGISTRY.filter(widget => widget.module === module.id);
  const surfaces = MODULE_SURFACES.filter(element => element.module === module.id);
  const batch = batchForView(view);
  const presentations = {} as Record<DesignPresentation, PresentationDesign>;
  for (const presentation of DESIGN_PRESENTATIONS) {
    const intent = PRESENTATION_INTENT[presentation];
    if (!(LIVE_MODES as readonly string[]).includes(presentation)) {
      const planned = `Planned for ${presentation === 'minimalist' ? 'Prompt 2.5' : 'Prompt 2.6'}; nothing is delivered or claimed.`;
      presentations[presentation] = {
        presentation, status: 'planned', redesigned: false, intent: intent.intent, mustNot: intent.mustNot,
        primaryActionLocation: planned, secondaryActionLocations: planned, detail: 'planned', editor: 'planned',
        interaction: planned, responsive: planned, accessibility: planned, loading: planned, empty: planned, error: planned,
        recovery: planned, settingsHiddenByDefault: planned, evidence: 'None: not delivered.',
        outstanding: `The ${presentation === 'minimalist' ? 'Minimalist' : 'Custom'} integration of ${contract.id}, after the ${presentation === 'minimalist' ? 'five' : 'six'}-mode gate.`,
      };
      continue;
    }
    const mode = presentation as LiveMode;
    const modeContract = MODE_CONTRACTS[mode];
    const entry = redesignEntry(view, mode);
    const narrow = compositionArrangement(contract.composition, mode, 390);
    const wide = compositionArrangement(contract.composition, mode, 1440);
    presentations[presentation] = {
      presentation, status: entry.status, redesigned: REDESIGN_STATUSES[entry.status].complete,
      intent: intent.intent, mustNot: intent.mustNot,
      primaryActionLocation: contract.primaryAction.action ? `${contract.primaryAction.label}: ${modeContract.primaryAction}` : `${contract.primaryAction.label} (${contract.primaryAction.reason})`,
      secondaryActionLocations: SECONDARY_ACTIONS[mode],
      detail: modeContract.detail, editor: modeContract.editor,
      interaction: `${modeContract.input} input; ${modeContract.focus}`,
      responsive: `Narrow: ${narrow.arrangement}. Wide: ${wide.arrangement}. ${modeContract.responsive}`,
      accessibility: `Primary controls at least ${modeContract.touchTarget} px (44 px on coarse pointers); visible focus; labelled icon buttons; text at 150 % and 200 % without loss. ${modeContract.focus}`,
      loading: contract.states?.loading ?? modeContract.states,
      empty: contract.states?.empty ?? modeContract.states,
      error: contract.states?.error ?? modeContract.states,
      recovery: [contract.states?.recovery, modeContract.recovery].filter(Boolean).join(' '),
      settingsHiddenByDefault: modeContract.settings,
      evidence: entry.evidence,
      outstanding: REDESIGN_STATUSES[entry.status].complete ? 'None recorded.' : `Redesign in batch ${batch} (${REDESIGN_STATUSES[entry.status].label}).`,
    };
  }
  return {
    contract, module: module.id,
    storyboard: `docs/development-program/REDESIGN_DIRECTIONS.md, section "${view}"`,
    persistentConfiguration: `Settings Center → Module settings → ${module.label}; hidden on the module screen unless the person places chosen settings there.`,
    allowedWidgetRegions: widgets.length ? [...new Set(widgets.flatMap(widget => widget.hosts))] : ['none (the module offers no widgets)'],
    supportedCustomization: [
      'Its own presentation (module override) and layout profile',
      'Chosen module settings placed on the screen (settings placement)',
      ...(surfaces.length ? [`Show, hide or move ${surfaces.length} registered screen part(s)`] : []),
      'The new-parts policy for parts added later',
    ],
    platformRestrictions: contract.platform ?? CONDITIONAL_VIEWS[view] ?? 'The same on Android, Windows and the web.',
    batch,
    presentations,
  };
}

export function resolveAllModuleDesigns(): ResolvedModuleDesign[] {
  return MODULE_DESIGN_CONTRACTS.map(entry => resolveModuleDesign(entry.view));
}

// ── Validation (rule contract.complete, contract.versioned and presentation.status-honest) ──────────────────────────

const RESOLVED_FIELDS: readonly (keyof PresentationDesign)[] = [
  'intent', 'mustNot', 'primaryActionLocation', 'secondaryActionLocations', 'interaction', 'responsive', 'accessibility',
  'loading', 'empty', 'error', 'recovery', 'settingsHiddenByDefault', 'evidence', 'outstanding',
];

/**
 * Problems with a set of module design contracts, checked against the routed views and the action registry. The real
 * contracts must produce none; the tests feed deliberately broken contracts to prove each check fires.
 */
export function designContractProblems(
  contracts: readonly ModuleDesignContract[],
  context: { views: readonly string[]; actions: readonly { id: string; view: string }[]; compositions: readonly string[] },
): string[] {
  const problems: string[] = [];
  const seen = new Map<string, number>();
  for (const contract of contracts) seen.set(contract.view, (seen.get(contract.view) ?? 0) + 1);
  for (const view of context.views) if (!seen.has(view)) problems.push(`${view}: no design contract`);
  for (const [view, count] of seen) {
    if (count > 1) problems.push(`${view}: ${count} design contracts`);
    if (!context.views.includes(view)) problems.push(`${view}: a design contract for a view that is not routed`);
  }
  for (const contract of contracts) {
    const where = contract.id || contract.view;
    if (contract.id !== `design.${contract.view}`) problems.push(`${where}: the ID must be design.${contract.view}`);
    if (!Number.isInteger(contract.version) || contract.version < 1) problems.push(`${where}: invalid version ${contract.version}`);
    const history = contract.history ?? [];
    if (!history.length || history.at(-1)!.version !== contract.version) problems.push(`${where}: the history does not end at version ${contract.version}`);
    for (let i = 1; i < history.length; i += 1) if (history[i].version <= history[i - 1].version) problems.push(`${where}: the history versions do not increase`);
    for (const entry of history) if (!/^\d+\.\d+\.\d+$/.test(entry.release) || !entry.change.trim()) problems.push(`${where}: a history entry needs a release and a change`);
    for (const field of ['purpose', 'users', 'navigation'] as const) if (!String(contract[field] ?? '').trim()) problems.push(`${where}: no ${field}`);
    if (!contract.primaryWorkflows?.length) problems.push(`${where}: no primary workflows`);
    if (!contract.hierarchy?.length) problems.push(`${where}: no hierarchy`);
    if (!context.compositions.includes(contract.composition)) problems.push(`${where}: unknown composition ${contract.composition}`);
    const primary = contract.primaryAction;
    if (!primary?.label?.trim()) problems.push(`${where}: the primary action has no label`);
    if (primary?.action) {
      const action = context.actions.find(entry => entry.id === primary.action);
      if (!action) problems.push(`${where}: the primary action ${primary.action} is not registered`);
      else if (action.view !== contract.view) problems.push(`${where}: the primary action ${primary.action} acts in ${action.view}, not ${contract.view}`);
    } else if (!primary?.reason?.trim()) problems.push(`${where}: a module without a primary action must say why`);
    if (contract.specialized && (!contract.specialized.scope.trim() || !contract.specialized.reason.trim())) problems.push(`${where}: a specialised surface needs its scope and reason`);
    if ('status' in (contract as object) || 'redesigned' in (contract as object)) problems.push(`${where}: a contract may not claim a redesign status (the redesign ledger owns it)`);
  }
  return problems;
}

/** Problems with the resolved designs: an unfilled field, or a presentation claimed beyond the evidence. */
export function presentationClaimProblems(designs: readonly ResolvedModuleDesign[]): string[] {
  const problems: string[] = [];
  for (const design of designs) {
    for (const presentation of DESIGN_PRESENTATIONS) {
      const entry = design.presentations[presentation];
      const where = `${design.contract.id} in ${presentation}`;
      if (!entry) { problems.push(`${where}: missing`); continue; }
      for (const field of RESOLVED_FIELDS) if (!String(entry[field] ?? '').trim()) problems.push(`${where}: no ${field}`);
      const live = (LIVE_MODES as readonly string[]).includes(presentation);
      if (!live && (entry.status !== 'planned' || entry.redesigned)) problems.push(`${where}: claimed before its presentation is delivered`);
      if (live) {
        const ledger = redesignEntry(design.contract.view, presentation as LiveMode);
        if (entry.status !== ledger.status) problems.push(`${where}: status ${entry.status} differs from the redesign ledger (${ledger.status})`);
        if (entry.redesigned && !REDESIGN_STATUSES[ledger.status].complete) problems.push(`${where}: called redesigned without a complete ledger entry`);
        if (entry.redesigned && !ledger.evidence.trim()) problems.push(`${where}: called redesigned without evidence`);
      }
    }
    if (!design.persistentConfiguration.trim() || !design.allowedWidgetRegions.length || !design.supportedCustomization.length || !design.platformRestrictions.trim()) {
      problems.push(`${design.contract.id}: a module-level field is empty`);
    }
  }
  return problems;
}
