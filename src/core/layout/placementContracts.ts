// Prompt 2.4.1A4 (Checkpoint AJ): placement contracts. Every placeable action, widget and screen part states what it
// needs from the container that holds it (container kinds, usable and preferred dimensions, orientation, resizing,
// dependencies, required context, accessibility and its fallback), and every placement decision checks it against the
// container as actually measured, never against the window: a module can be shown in a narrow pane of a wide window.
//
// A control is never put into a container that cannot render it meaningfully: canPlace says why not, and
// resolvePlacement chooses the documented fallback of the control instead of squeezing it or substituting a generic
// screen. Containers marked primary (headers, toolbars, the floating button, quick actions) are never filled
// automatically: new parts go to discovery unless a person chose automatic placement (moduleSurfaces.ts).
//
// The contracts are derived from the registries, so a newly registered control has one at once, and
// tests/placementContracts241A4.test.ts checks every derived contract at the responsive sizes listed below.

import type { PlacementId } from './layoutPrefs';
import type { ActionDefinition } from '../registry/actionRegistry';
import type { WidgetDefinition } from '../registry/widgetRegistry';
import type { SurfaceElement } from '../registry/moduleSurfaces';

export type ContainerKind =
  | 'row' | 'column' | 'grid' | 'sidebar' | 'toolbar' | 'panel' | 'tabs' | 'dropdown' | 'nested_menu' | 'expandable'
  | 'full_screen' | 'user_container' | 'canvas';

export interface ContainerKindDefinition {
  id: ContainerKind;
  label: string;
  /** The direction entries flow in. */
  orientation: 'horizontal' | 'vertical' | 'both';
  /** Whether it can hold other containers (menus within menus, tabs within panels). */
  nests: boolean;
}

export const CONTAINER_KINDS: readonly ContainerKindDefinition[] = [
  { id: 'row', label: 'Row', orientation: 'horizontal', nests: true },
  { id: 'column', label: 'Column', orientation: 'vertical', nests: true },
  { id: 'grid', label: 'Grid', orientation: 'both', nests: true },
  { id: 'sidebar', label: 'Sidebar', orientation: 'vertical', nests: true },
  { id: 'toolbar', label: 'Toolbar', orientation: 'horizontal', nests: false },
  { id: 'panel', label: 'Panel', orientation: 'vertical', nests: true },
  { id: 'tabs', label: 'Tabs', orientation: 'both', nests: true },
  { id: 'dropdown', label: 'Dropdown menu', orientation: 'vertical', nests: true },
  { id: 'nested_menu', label: 'Menu within a menu', orientation: 'vertical', nests: true },
  { id: 'expandable', label: 'Expandable section', orientation: 'vertical', nests: true },
  { id: 'full_screen', label: 'Full-screen editor or page', orientation: 'vertical', nests: true },
  { id: 'user_container', label: 'Container a person made', orientation: 'both', nests: true },
  { id: 'canvas', label: 'Custom display canvas', orientation: 'both', nests: true },
];

export interface PlacementContainer {
  kind: ContainerKind;
  /** Entries it holds before it stops being usable; Infinity for scrolling regions. */
  capacity: number;
  /** A primary position: never filled automatically. */
  primary: boolean;
}

/** Each placement of today's layouts as a container. Capacities follow the narrowest supported phone (320 px). */
export const PLACEMENT_CONTAINERS: Readonly<Record<PlacementId, PlacementContainer>> = {
  header: { kind: 'toolbar', capacity: 3, primary: true },
  primaryToolbar: { kind: 'toolbar', capacity: 6, primary: true },
  secondaryToolbar: { kind: 'toolbar', capacity: 8, primary: false },
  fab: { kind: 'row', capacity: 1, primary: true },
  bottomNav: { kind: 'row', capacity: 5, primary: true },
  contextMenu: { kind: 'dropdown', capacity: 12, primary: false },
  overflowMenu: { kind: 'dropdown', capacity: 16, primary: false },
  sidebar: { kind: 'sidebar', capacity: Number.POSITIVE_INFINITY, primary: false },
  dashboard: { kind: 'grid', capacity: Number.POSITIVE_INFINITY, primary: false },
  detailPanel: { kind: 'panel', capacity: Number.POSITIVE_INFINITY, primary: false },
  inline: { kind: 'column', capacity: Number.POSITIVE_INFINITY, primary: false },
  quickActions: { kind: 'grid', capacity: 8, primary: true },
  secondaryPage: { kind: 'full_screen', capacity: Number.POSITIVE_INFINITY, primary: false },
};

export type PlacementFallback = 'overflow_menu' | 'sheet' | 'secondary_page' | 'discovery';

export interface PlacementContract {
  id: string;
  kind: 'action' | 'widget' | 'section';
  containers: readonly ContainerKind[];
  /** CSS px at 100% text size. */
  minWidth: number;
  minHeight: number;
  preferred: { width: number; height: number };
  max?: { width: number; height: number };
  orientation: 'any' | 'horizontal' | 'vertical';
  resizable: boolean;
  /** Registered IDs it needs (the action a button runs). */
  dependsOn: readonly string[];
  /** What must be true where it is shown. */
  context: { record?: boolean; signedIn?: boolean; online?: boolean };
  accessibility: { name: true; focusable: boolean; minTarget: number };
  fallback: PlacementFallback;
}

/** Touch targets: 44 px (WCAG 2.5.5 enhanced) on touch screens; the 24 px minimum (2.5.8) applies to pointers only. */
export const TOUCH_TARGET = 44;
export const POINTER_TARGET = 24;
/** One widget grid unit at 100% text size, the size Home and Quick Glance lay widgets out in. */
export const WIDGET_UNIT = { width: 160, height: 96 } as const;

const MENU_KINDS: readonly ContainerKind[] = ['dropdown', 'nested_menu'];
const BUTTON_KINDS: readonly ContainerKind[] = ['toolbar', 'row', 'grid', 'user_container', 'canvas'];

function containerKindsFor(placements: readonly PlacementId[]): ContainerKind[] {
  return [...new Set(placements.map(placement => PLACEMENT_CONTAINERS[placement].kind))];
}

/** An action button or menu entry. Menus need room for the label; buttons a touch target. */
export function actionContract(action: Pick<ActionDefinition, 'id' | 'placements' | 'requires'>): PlacementContract {
  const containers = containerKindsFor(action.placements);
  const onlyMenus = containers.every(kind => MENU_KINDS.includes(kind));
  return {
    id: action.id, kind: 'action', containers,
    minWidth: onlyMenus ? 160 : TOUCH_TARGET, minHeight: TOUCH_TARGET,
    preferred: onlyMenus ? { width: 220, height: 44 } : { width: 96, height: 44 },
    orientation: 'any', resizable: false, dependsOn: [action.id],
    context: { ...(action.requires ?? {}) },
    accessibility: { name: true, focusable: true, minTarget: TOUCH_TARGET },
    fallback: containers.some(kind => MENU_KINDS.includes(kind)) ? 'overflow_menu' : 'sheet',
  };
}

export function widgetContract(widget: Pick<WidgetDefinition, 'id' | 'size' | 'resizable' | 'needs'>): PlacementContract {
  const [minCols, minRows] = widget.size.min;
  const [maxCols, maxRows] = widget.size.max;
  const [cols, rows] = widget.size.default;
  return {
    id: widget.id, kind: 'widget', containers: ['grid', 'panel', 'sidebar', 'column', 'user_container', 'canvas'],
    minWidth: minCols * WIDGET_UNIT.width, minHeight: minRows * WIDGET_UNIT.height,
    preferred: { width: cols * WIDGET_UNIT.width, height: rows * WIDGET_UNIT.height },
    max: { width: maxCols * WIDGET_UNIT.width, height: maxRows * WIDGET_UNIT.height },
    orientation: 'any', resizable: widget.resizable, dependsOn: [],
    context: widget.needs?.length ? { signedIn: widget.needs.includes('server') || undefined } : {},
    accessibility: { name: true, focusable: true, minTarget: TOUCH_TARGET },
    fallback: 'discovery',
  };
}

/** A section, panel, filter or statistic of a module screen, or one of its buttons. */
export function surfaceContract(element: Pick<SurfaceElement, 'id' | 'kind' | 'placements' | 'action'>): PlacementContract {
  if (element.kind === 'action') {
    return { ...actionContract({ id: element.id, placements: element.placements }), dependsOn: element.action ? [element.action] : [] };
  }
  const width = element.kind === 'stat' ? 240 : 280;
  return {
    id: element.id, kind: 'section', containers: [...new Set<ContainerKind>([...containerKindsFor(element.placements), 'column', 'panel', 'expandable', 'user_container', 'canvas'])],
    minWidth: width, minHeight: 48, preferred: { width: 360, height: element.kind === 'panel' ? 320 : 120 },
    orientation: element.kind === 'filter' ? 'horizontal' : 'any', resizable: element.kind === 'panel', dependsOn: [],
    context: {}, accessibility: { name: true, focusable: element.kind === 'filter', minTarget: TOUCH_TARGET },
    fallback: 'secondary_page',
  };
}

export interface MeasuredContainer {
  kind: ContainerKind;
  /** The container's own width as rendered, not the window's. */
  width: number;
  height?: number;
  /** Entries already in it. */
  occupied?: number;
  capacity?: number;
  /** Text size as a multiple of 100% (1.5 for 150%). */
  textScale?: number;
}

export type PlacementCheck = { ok: true } | { ok: false; reason: string; fallback: PlacementFallback };

/** Whether a control fits a container as measured; text scaling widens what it needs. */
export function canPlace(contract: PlacementContract, container: MeasuredContainer): PlacementCheck {
  const scale = Math.max(1, container.textScale ?? 1);
  if (!contract.containers.includes(container.kind)) {
    return { ok: false, reason: `It cannot be shown in a ${CONTAINER_KINDS.find(kind => kind.id === container.kind)?.label.toLowerCase() ?? container.kind}.`, fallback: contract.fallback };
  }
  const orientation = CONTAINER_KINDS.find(kind => kind.id === container.kind)?.orientation ?? 'both';
  if (contract.orientation !== 'any' && orientation !== 'both' && orientation !== contract.orientation) {
    return { ok: false, reason: `It needs a ${contract.orientation} container.`, fallback: contract.fallback };
  }
  const needsWidth = Math.ceil(contract.minWidth * (contract.kind === 'widget' ? 1 : scale));
  if (container.width < needsWidth) {
    return { ok: false, reason: `It needs ${needsWidth} px and the container is ${Math.floor(container.width)} px wide.`, fallback: contract.fallback };
  }
  if (container.height !== undefined && container.height < contract.minHeight * scale) {
    return { ok: false, reason: `It needs ${Math.ceil(contract.minHeight * scale)} px of height.`, fallback: contract.fallback };
  }
  if ((container.occupied ?? 0) >= (container.capacity ?? Number.POSITIVE_INFINITY)) {
    return { ok: false, reason: 'The container is full.', fallback: contract.fallback };
  }
  return { ok: true };
}

/**
 * Where a control goes: the requested placement when it fits as measured, otherwise its fallback, with the reason.
 * The person's choice is never changed; the fallback applies only while the container cannot hold the control.
 */
export function resolvePlacement(
  contract: PlacementContract, requested: PlacementId, measured: { width: number; height?: number; occupied?: number; textScale?: number },
): { placement: PlacementId; fallback?: PlacementFallback; reason?: string } {
  const container = PLACEMENT_CONTAINERS[requested];
  const check = canPlace(contract, { kind: container.kind, capacity: container.capacity, ...measured });
  if (check.ok) return { placement: requested };
  const fallbackPlacement: PlacementId = check.fallback === 'overflow_menu' ? 'overflowMenu' : check.fallback === 'secondary_page' ? 'secondaryPage' : requested;
  return { placement: fallbackPlacement, fallback: check.fallback, reason: check.reason };
}

/** Responsive sizes every derived contract is checked at (39.5), in CSS px, with the text sizes 100%, 150% and 200%. */
export const RESPONSIVE_SIZES: readonly { id: string; label: string; width: number; height: number }[] = [
  { id: 'small_phone', label: 'Small phone', width: 320, height: 568 },
  { id: 'phone', label: 'Standard phone', width: 360, height: 780 },
  { id: 'large_phone', label: 'Large phone', width: 430, height: 932 },
  { id: 'landscape_phone', label: 'Landscape phone', width: 780, height: 360 },
  { id: 'phone_keyboard', label: 'Phone with the keyboard shown', width: 360, height: 420 },
  { id: 'tablet', label: 'Tablet', width: 820, height: 1180 },
  { id: 'narrow_desktop', label: 'Narrow desktop window', width: 900, height: 700 },
  { id: 'split_pane', label: 'Module in a split pane', width: 480, height: 900 },
  { id: 'large_desktop', label: 'Large desktop window', width: 1920, height: 1080 },
  { id: 'ultrawide', label: 'Ultrawide display', width: 3440, height: 1440 },
  { id: 'display_4k', label: '4K display at 150% scaling', width: 2560, height: 1440 },
];

export const TEXT_SCALES: readonly number[] = [1, 1.5, 2];
