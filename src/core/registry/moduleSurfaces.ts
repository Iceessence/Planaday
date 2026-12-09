// Prompt 2.4 (UX-24-C1, UX-24-F1–F8): the parts of each module's screen a user can show, hide, move and reorder.
//
// An element is a section, panel, filter, statistic or action button of one module, with a stable ID. Presets decide
// what shows by default (Clean shows the primary workflow only); a user's choices are stored as differences from the
// preset (ModuleCustomization.show/hide/placement/order) per module and presentation, on this device. Essential
// elements can be moved but never hidden, so no customization can remove a module's primary workflow.
//
// Only elements a module actually renders through `useModuleSurface` belong here, and `modes` names the presentations
// whose screens render them (tests/registry24 and tests/phoneScreens24 check it). Module customization lists an
// element only for those presentations, so it never offers a choice the screen ignores.

import type { LayoutModuleId } from '../layout/layoutModules';
import type { PresentationModeId } from '../presentationMode';
import type { ModuleCustomization, NewComponentPolicy, PlacementId, PresetId } from '../layout/layoutPrefs';
import { PLACEMENT_CONTAINERS } from '../layout/placementContracts';

export type SurfaceElementKind = 'section' | 'panel' | 'filter' | 'stat' | 'action';

/** The least detailed preset that shows the element by default. */
export type SurfaceTier = 'primary' | 'recommended' | 'detailed' | 'power';

export interface SurfaceElement {
  id: string;
  module: LayoutModuleId;
  kind: SurfaceElementKind;
  label: string;
  description: string;
  tier: SurfaceTier;
  essential?: boolean;
  /** Where it may be placed; the first is its default. Elements with one placement can only be shown or hidden. */
  placements: readonly PlacementId[];
  /** The registered action it runs, for action elements. */
  action?: string;
  /** The presentations whose screens render it. */
  modes: readonly PresentationModeId[];
  /** Prompt 2.4.1A4: the release that added it. Required for every part not in SURFACE_BASELINE. */
  since?: string;
}

const PRESET_TIERS: Record<PresetId, ReadonlySet<SurfaceTier>> = {
  clean: new Set(['primary']),
  recommended: new Set(['primary', 'recommended']),
  compact: new Set(['primary', 'recommended']),
  detailed: new Set(['primary', 'recommended', 'detailed']),
  power: new Set(['primary', 'recommended', 'detailed', 'power']),
};

const PHONE: readonly PresentationModeId[] = ['phone'];
const s = (module: LayoutModuleId, id: string, label: string, description: string, tier: SurfaceTier, extra: Partial<SurfaceElement> = {}): SurfaceElement =>
  ({ id, module, kind: 'section', label, description, tier, placements: ['inline'], modes: PHONE, ...extra });
const a = (module: LayoutModuleId, id: string, action: string, label: string, tier: SurfaceTier, placements: PlacementId[], extra: Partial<SurfaceElement> = {}): SurfaceElement =>
  ({ id, module, kind: 'action', label, description: `${label} button.`, tier, placements, action, modes: PHONE, ...extra });
/** A module tool without a registered action of its own (a view switch, an export). */
const tool = (module: LayoutModuleId, id: string, label: string, description: string, tier: SurfaceTier, placements: PlacementId[] = MENU): SurfaceElement =>
  ({ id, module, kind: 'action', label, description, tier, placements, modes: PHONE });

const MENU: PlacementId[] = ['overflowMenu', 'header'];
const FAB: PlacementId[] = ['fab', 'header', 'overflowMenu'];
const SEARCH: PlacementId[] = ['header', 'overflowMenu'];

export const MODULE_SURFACES: readonly SurfaceElement[] = [
  // Tasks (Phone screen: src/modules/plan/TasksView.tsx)
  a('tasks', 'tasks.action.create', 'tasks.create', 'New task', 'primary', FAB, { essential: true }),
  tool('tasks', 'tasks.action.search', 'Search', 'Search tasks, tags and notes.', 'primary', SEARCH),
  s('tasks', 'tasks.section.summary', 'Summary', 'Counts for overdue, today and upcoming.', 'recommended', { kind: 'stat' }),
  s('tasks', 'tasks.section.quickAdd', 'Quick add', 'A one-line field to add a task to the list you are looking at.', 'recommended'),
  s('tasks', 'tasks.section.filters', 'Sort and filter bar', 'Sort, priority and energy filters above the list (always in the menu).', 'detailed', { kind: 'filter' }),
  tool('tasks', 'tasks.action.board', 'Board view', 'Switch between the list and board columns.', 'recommended'),
  tool('tasks', 'tasks.action.taskCalendar', 'Task Calendar', 'Open the Task Calendar.', 'recommended'),
  tool('tasks', 'tasks.action.carryForward', 'Carry forward past tasks', 'Move unfinished tasks from past days to today.', 'recommended'),

  // Today (Phone screen: src/modules/plan/TodaySpread.tsx)
  a('today', 'today.action.create', 'today.quickAdd', 'Add to Today', 'primary', FAB, { essential: true }),
  tool('today', 'today.action.pickDate', 'Go to a date', 'Pick a day to plan or look back on.', 'primary', SEARCH),
  s('today', 'today.section.summary', 'Summary', 'Events still to come, open tasks, chores due and the calendar load.', 'recommended', { kind: 'stat' }),
  s('today', 'today.section.priorities', 'Priorities', 'The tasks chosen as the day’s priorities.', 'recommended'),
  s('today', 'today.section.freeTime', 'Free time', 'Open gaps of 30 minutes or more, with a task that fits.', 'detailed'),
  s('today', 'today.section.chores', 'Chores due', 'Overdue chores and chores due on the day, each with Done.', 'recommended'),
  s('today', 'today.section.notes', 'Notes tab', 'The daily journal, notes for the day and custom note sections.', 'recommended', { kind: 'panel' }),
  s('today', 'today.section.glance', 'At a glance tab', 'Upcoming important items, meals and photos, trackers, weather, music and facts.', 'recommended', { kind: 'panel' }),
  tool('today', 'today.action.calendar', 'Open Calendar', 'Open this day in the Calendar.', 'recommended'),
  tool('today', 'today.action.plannedActual', 'Planned vs. actual', 'Log when events really started and ended.', 'detailed'),

  // Goals (Phone screen: src/modules/plan/GoalsHabitsView.tsx)
  a('goals', 'goals.action.create', 'goals.create', 'New goal', 'primary', FAB, { essential: true }),
  tool('goals', 'goals.action.search', 'Search', 'Search goals by title.', 'primary', SEARCH),
  s('goals', 'goals.section.summary', 'Summary', 'Goals in progress, reached, and the average progress.', 'recommended', { kind: 'stat' }),
  s('goals', 'goals.section.nextMilestone', 'Next milestone', 'The next open milestone under each goal.', 'recommended'),
  s('goals', 'goals.section.reached', 'Reached goals', 'Goals at 100%, in their own section below the ones in progress.', 'recommended'),

  // Habits and routines (Phone screen: src/modules/plan/GoalsHabitsView.tsx)
  a('habits', 'habits.action.create', 'habits.create', 'New habit', 'primary', FAB, { essential: true }),
  tool('habits', 'habits.action.search', 'Search', 'Search habits by name.', 'primary', SEARCH),
  s('habits', 'habits.section.summary', 'Summary', 'Check-ins done today and the best current streak.', 'recommended', { kind: 'stat' }),
  s('habits', 'habits.section.streaks', 'Streaks', 'Each habit’s streak and its last 28 days.', 'recommended', { kind: 'stat' }),
  s('habits', 'habits.section.week', 'Week tab', 'The last seven days of every habit, one tap per day.', 'recommended', { kind: 'panel' }),
  s('habits', 'habits.section.routines', 'Routines tab', 'Routines to run step by step.', 'recommended', { kind: 'panel' }),
  tool('habits', 'habits.action.excuse', 'Mark rest or travel days', 'Tapping a day marks it as a rest or travel day, which keeps the streak.', 'recommended'),

  // Shopping (Phone screen: src/modules/kitchen/GroceryView.tsx)
  a('shopping', 'shopping.action.create', 'shopping.add', 'Add item', 'primary', FAB, { essential: true }),
  tool('shopping', 'shopping.action.search', 'Search', 'Search items, aisles and stores.', 'primary', SEARCH),
  s('shopping', 'shopping.section.summary', 'Summary', 'Items still to buy, items in the cart and the cart total.', 'recommended', { kind: 'stat' }),
  s('shopping', 'shopping.section.stores', 'Stores', 'Store shortcuts above the list, each with what is left to buy there.', 'recommended', { kind: 'filter' }),
  s('shopping', 'shopping.section.quickAdd', 'Quick add', 'A one-line field that adds an item to its aisle.', 'recommended'),
  tool('shopping', 'shopping.action.scan', 'Scan a receipt', 'Read a receipt with the camera.', 'recommended'),
  tool('shopping', 'shopping.action.parDrops', 'Add par drops and chore supplies', 'Add pantry items below their par level and supplies chores need.', 'recommended'),

  // Chores (Phone screen: src/modules/plan/ChoresView.tsx)
  a('chores', 'chores.action.create', 'chores.create', 'New chore', 'primary', FAB, { essential: true }),
  tool('chores', 'chores.action.search', 'Search', 'Search chores by name, room or notes.', 'primary', SEARCH),
  s('chores', 'chores.section.roomHealth', 'Room health', 'How fresh each room is, as room shortcuts above the list.', 'recommended', { kind: 'panel' }),
  s('chores', 'chores.section.filters', 'Sort and filter bar', 'Sort, room and status filters above the list (always in the menu).', 'detailed', { kind: 'filter' }),
  s('chores', 'chores.section.analytics', 'Statistics', 'On-time rate and completion statistics.', 'power', { kind: 'stat' }),
  tool('chores', 'chores.action.replayDate', 'Replay another date', 'See how fresh every chore and room was on another date.', 'recommended'),
  tool('chores', 'chores.action.export', 'Export CSV', 'Download chore history as CSV.', 'recommended'),
];

const BY_ID = new Map(MODULE_SURFACES.map(element => [element.id, element]));

// ---------------------------------------------------------------------------------------------------------------
// Prompt 2.4.1A4 (Checkpoint O, Checkpoint AJ 39.3): parts added after someone customized a screen.

/** The release whose parts every customization saved before it is treated as having seen. */
export const SURFACE_BASELINE_RELEASE = '5.1.12';

/**
 * Every part as of 5.1.12, frozen: never add to it. A part added later carries `since` and is new to every
 * customization that has not recorded it in `known` (tests/layoutReconciliation241A4.test.ts checks both).
 */
export const SURFACE_BASELINE: ReadonlySet<string> = new Set([
  'tasks.action.create', 'tasks.action.search', 'tasks.section.summary', 'tasks.section.quickAdd',
  'tasks.section.filters', 'tasks.action.board', 'tasks.action.taskCalendar', 'tasks.action.carryForward',
  'today.action.create', 'today.action.pickDate', 'today.section.summary', 'today.section.priorities',
  'today.section.freeTime', 'today.section.chores', 'today.section.notes', 'today.section.glance',
  'today.action.calendar', 'today.action.plannedActual', 'goals.action.create', 'goals.action.search',
  'goals.section.summary', 'goals.section.nextMilestone', 'goals.section.reached', 'habits.action.create',
  'habits.action.search', 'habits.section.summary', 'habits.section.streaks', 'habits.section.week',
  'habits.section.routines', 'habits.action.excuse', 'shopping.action.create', 'shopping.action.search',
  'shopping.section.summary', 'shopping.section.stores', 'shopping.section.quickAdd', 'shopping.action.scan',
  'shopping.action.parDrops', 'chores.action.create', 'chores.action.search', 'chores.section.roomHealth',
  'chores.section.filters', 'chores.section.analytics', 'chores.action.replayDate', 'chores.action.export',
]);

/** Whether a person customized this screen (anything beyond the record of the parts it has seen). */
export function isCustomized(customization: ModuleCustomization): boolean {
  return Object.entries(customization).some(([key, value]) => key !== 'known' && value !== undefined);
}

function knownParts(customization: ModuleCustomization): ReadonlySet<string> {
  return customization.known ? new Set(customization.known) : SURFACE_BASELINE;
}

/** A part this customized screen has not seen and the person has not decided about. */
export function isNewToCustomization(element: SurfaceElement, customization: ModuleCustomization): boolean {
  if (element.essential || !isCustomized(customization)) return false;
  if (customization.show?.includes(element.id) || customization.hide?.includes(element.id) || customization.placement?.[element.id]) return false;
  return !knownParts(customization).has(element.id);
}

export type NewPartOutcome = 'menu' | 'listed' | 'hidden' | 'placed';

export interface NewPart {
  element: SurfaceElement;
  visible: boolean;
  placement: PlacementId;
  outcome: NewPartOutcome;
  /** What happened, for Layout settings. */
  note: string;
}

const NEW_PART_PLANS = new WeakMap<ModuleCustomization, Map<string, Map<string, NewPart>>>();

/**
 * Where each part new to this customization goes under a policy. Parts the person already placed keep their places;
 * a new part never takes a primary position (header, toolbar, floating button) unless the policy is 'recommended', it
 * is designed to show at this preset and its container still has room; otherwise it goes to discovery.
 */
export function planNewParts(module: LayoutModuleId, customization: ModuleCustomization, policy: NewComponentPolicy = 'discover', elements: readonly SurfaceElement[] = MODULE_SURFACES): NewPart[] {
  const own = elements.filter(element => element.module === module);
  const fresh = own.filter(element => isNewToCustomization(element, customization));
  if (!fresh.length) return [];
  const tiers = PRESET_TIERS[effectivePreset(customization)];
  const settled = own.filter(element => !fresh.includes(element));
  const occupied = (placement: PlacementId) => settled.filter(element => settledVisible(element, customization) && settledPlacement(element, customization) === placement).length;
  const added = new Map<PlacementId, number>();
  return fresh.map(element => {
    const inMenu = element.placements.includes('overflowMenu');
    const discover = (prefix: string): NewPart => inMenu
      ? { element, visible: true, placement: 'overflowMenu', outcome: 'menu', note: `${prefix}It is in the screen’s menu; nothing on the screen moved.` }
      : { element, visible: false, placement: element.placements[0], outcome: 'listed', note: `${prefix}It has no place in the menu, so it is listed here until you show it.` };
    if (policy === 'hidden') return { element, visible: false, placement: element.placements[0], outcome: 'hidden', note: 'Hidden until you show it.' };
    if (policy === 'manual') return { element, visible: false, placement: element.placements[0], outcome: 'listed', note: 'New: hidden until you show it.' };
    if (policy === 'recommended') {
      if (!tiers.has(element.tier)) return { element, visible: false, placement: element.placements[0], outcome: 'listed', note: 'The preset you use does not show it; it is listed here until you show it.' };
      const target = element.placements[0];
      const container = PLACEMENT_CONTAINERS[target];
      const used = occupied(target) + (added.get(target) ?? 0);
      if (used < container.capacity) {
        added.set(target, (added.get(target) ?? 0) + 1);
        return { element, visible: true, placement: target, outcome: 'placed', note: 'Placed where Planaday recommends, beside what you placed. You can undo it.' };
      }
      return discover('There was no room where Planaday recommends it. ');
    }
    return discover('');
  });
}

function newPartFor(element: SurfaceElement, customization: ModuleCustomization, policy: NewComponentPolicy): NewPart | undefined {
  let byPolicy = NEW_PART_PLANS.get(customization);
  if (!byPolicy) { byPolicy = new Map(); NEW_PART_PLANS.set(customization, byPolicy); }
  const key = `${element.module}|${policy}`;
  let plan = byPolicy.get(key);
  if (!plan) {
    plan = new Map(planNewParts(element.module, customization, policy).map(part => [part.element.id, part]));
    byPolicy.set(key, plan);
  }
  return plan.get(element.id);
}

/**
 * The customization to save with every part's current state written out, so saving never changes what the screen
 * shows: parts new to it keep where the policy put them, as explicit choices, and every part is then recorded as known.
 */
export function settleNewParts(module: LayoutModuleId, customization: ModuleCustomization, policy: NewComponentPolicy, previous: ModuleCustomization = customization): ModuleCustomization {
  if (!isCustomized(customization)) return customization;
  let next: ModuleCustomization = { ...customization };
  for (const part of planNewParts(module, previous, policy)) {
    if (!isNewToCustomization(part.element, next)) continue;
    const show = (next.show ?? []).filter(id => id !== part.element.id);
    const hide = (next.hide ?? []).filter(id => id !== part.element.id);
    if (part.visible) show.push(part.element.id); else hide.push(part.element.id);
    next = { ...next, show, hide };
    if (!show.length) delete next.show;
    if (!hide.length) delete next.hide;
    if (part.visible && part.placement !== part.element.placements[0]) next = { ...next, placement: { ...next.placement, [part.element.id]: part.placement } };
  }
  const known = [...new Set([...(customization.known ?? [...SURFACE_BASELINE].filter(id => surfaceElement(id)?.module === module)), ...surfaceForModule(module).map(element => element.id)])];
  return { ...next, known };
}

function settledVisible(element: SurfaceElement, customization: ModuleCustomization): boolean {
  if (element.essential) return true;
  if (customization.hide?.includes(element.id)) return false;
  if (customization.show?.includes(element.id)) return true;
  return PRESET_TIERS[effectivePreset(customization)].has(element.tier);
}

function settledPlacement(element: SurfaceElement, customization: ModuleCustomization): PlacementId {
  const chosen = customization.placement?.[element.id];
  return chosen && element.placements.includes(chosen) ? chosen : element.placements[0];
}

export function surfaceElement(id: string): SurfaceElement | undefined {
  return BY_ID.get(id);
}

/** The module's elements; with a presentation, only those its screen renders there. */
export function surfaceForModule(module: LayoutModuleId, mode?: PresentationModeId): SurfaceElement[] {
  return MODULE_SURFACES.filter(element => element.module === module && (!mode || element.modes.includes(mode)));
}

export function effectivePreset(customization: ModuleCustomization): PresetId {
  return customization.preset ?? 'recommended';
}

/**
 * Whether the element shows, after the preset and the user's own choices. Essential elements always show. A part new
 * to a customized screen shows as the new-component policy decides (Prompt 2.4.1A4).
 */
export function isElementVisible(element: SurfaceElement, customization: ModuleCustomization, policy: NewComponentPolicy = 'discover'): boolean {
  if (isNewToCustomization(element, customization)) return newPartFor(element, customization, policy)?.visible ?? false;
  return settledVisible(element, customization);
}

export function elementPlacement(element: SurfaceElement, customization: ModuleCustomization, policy: NewComponentPolicy = 'discover'): PlacementId {
  if (isNewToCustomization(element, customization)) return newPartFor(element, customization, policy)?.placement ?? element.placements[0];
  return settledPlacement(element, customization);
}

/** The visible elements in one placement, in the user's order, then registry order. */
export function elementsIn(module: LayoutModuleId, placement: PlacementId, customization: ModuleCustomization, policy: NewComponentPolicy = 'discover'): SurfaceElement[] {
  const elements = surfaceForModule(module).filter(element => isElementVisible(element, customization, policy) && elementPlacement(element, customization, policy) === placement);
  const order = customization.order?.[placement] ?? [];
  return elements.sort((x, y) => {
    const ix = order.indexOf(x.id);
    const iy = order.indexOf(y.id);
    return (ix === -1 ? Number.MAX_SAFE_INTEGER : ix) - (iy === -1 ? Number.MAX_SAFE_INTEGER : iy);
  });
}

/** A change to one element's visibility, kept minimal: no entry when it matches the preset. */
export function withElementVisibility(customization: ModuleCustomization, element: SurfaceElement, visible: boolean): ModuleCustomization {
  if (element.essential && !visible) return customization;
  // A part new to the screen gets an explicit choice either way, so the policy no longer decides it.
  const fresh = isNewToCustomization(element, customization);
  const show = (customization.show ?? []).filter(id => id !== element.id);
  const hide = (customization.hide ?? []).filter(id => id !== element.id);
  const byPreset = PRESET_TIERS[effectivePreset(customization)].has(element.tier);
  if (visible && (!byPreset || fresh)) show.push(element.id);
  if (!visible && (byPreset || fresh)) hide.push(element.id);
  const next: ModuleCustomization = { ...customization };
  if (show.length) next.show = show; else delete next.show;
  if (hide.length) next.hide = hide; else delete next.hide;
  return next;
}

export function withElementPlacement(customization: ModuleCustomization, element: SurfaceElement, placement: PlacementId): ModuleCustomization {
  if (!element.placements.includes(placement)) return customization;
  const map = { ...customization.placement };
  if (placement === element.placements[0] && !isNewToCustomization(element, customization)) delete map[element.id]; else map[element.id] = placement;
  const next: ModuleCustomization = { ...customization };
  if (Object.keys(map).length) next.placement = map; else delete next.placement;
  return next;
}

export function withElementMoved(customization: ModuleCustomization, module: LayoutModuleId, placement: PlacementId, id: string, delta: -1 | 1, policy: NewComponentPolicy = 'discover'): ModuleCustomization {
  const ids = elementsIn(module, placement, customization, policy).map(element => element.id);
  const index = ids.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= ids.length) return customization;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return { ...customization, order: { ...customization.order, [placement]: ids } };
}
