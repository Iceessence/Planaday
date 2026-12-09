// Prompt 2.4.1A4 (Checkpoint O): the reconciliation foundation for custom layouts.
//
// Custom Mode (Prompt 2.6) will let people build any number of named layouts: application-wide, per module and per
// display, with responsive variants, nested containers, menus within menus, tabs, toolbars and resizable panels. This
// file is the part every one of those layouts relies on when Planaday changes underneath it, proven now with
// representative fixtures (tests/layoutReconciliation241A4.test.ts); the editor itself is not part of 5.1.12 and the
// application does not load this file yet.
//
// Reconciling a stored layout against the registered components produces two results, kept apart on purpose:
//  - `saved`: only the changes that must persist. A renamed component takes its new ID (the old one is kept on the
//    node); configuration is migrated only when its component's configuration version rose and the migration
//    succeeds; new components are added to discovery (or, with the person's explicit permission, placed where they fit).
//  - `rendered`: what to show now: `saved` plus fallbacks for retired, unknown, unauthorized or incompatible components
//    and the mandatory controls a layout hid or lacks. Rendering a fallback never saves it.
// Positions, sizes, visibility, container structure, nested menus, tabs and responsive variants are never changed. A
// layout can never remove a mandatory control or grant access: components that need an authorization the person does
// not have are not offered, and stored nodes of them render as unavailable. Reconciling twice gives the same result.

import type { NewComponentPolicy } from './layoutPrefs';
import { canPlace, CONTAINER_KINDS, type ContainerKind, type PlacementContract } from './placementContracts';
import { deepEqual, isRecord } from './layoutDocument';
import { sanitizeUntrusted } from './layoutTransfer';
import { resolveStableId, STABLE_ID_TABLES, type StableIdTables } from './stableIds';

export const CUSTOM_LAYOUT_FORMAT = 'planaday-custom-layout' as const;
export const CUSTOM_LAYOUT_VERSION = 1;

/** Well beyond any layout a person builds by hand (a full desktop layout has a few hundred nodes); they stop runaway files. */
export const CUSTOM_LAYOUT_LIMITS = { depth: 12, nodes: 2_000, variants: 12, dimension: 16_384, listed: 500 } as const;

/** How many entries a container of each kind holds before automatic placement stops using it. */
export const CONTAINER_CAPACITY: Readonly<Record<ContainerKind, number>> = {
  row: 8, column: 24, grid: 24, sidebar: 24, toolbar: 6, panel: 16, tabs: 12, dropdown: 16, nested_menu: 16,
  expandable: 16, full_screen: 32, user_container: 16, canvas: 64,
};

export interface LayoutNode {
  id: string;
  type: 'container' | 'component';
  container?: ContainerKind;
  component?: string;
  children?: LayoutNode[];
  size?: { width?: number; height?: number };
  hidden?: boolean;
  config?: Record<string, unknown>;
  configVersion?: number;
  /** A component's earlier ID, kept when it was renamed. */
  previousComponent?: string;
  [extra: string]: unknown;
}

/** Render-only: why a node shows a fallback. Never stored. */
export interface RenderNote { reason: string; fallback: string; replacement?: string }

export interface CustomLayout {
  format: typeof CUSTOM_LAYOUT_FORMAT;
  version: number;
  compat?: number;
  id: string;
  name: string;
  /** The whole app or one module. (Not `scope`: imports drop fields named like access scopes.) */
  appliesTo: { kind: 'app' } | { kind: 'module'; module: string };
  display?: { id?: string; width?: number; height?: number; orientation?: 'portrait' | 'landscape' };
  /** Responsive variants by breakpoint or display ID, each a root container. */
  variants: Record<string, LayoutNode>;
  /** The New Features menu. */
  discovery: string[];
  hiddenUntilEnabled: string[];
  /** Components this layout has seen. */
  known: string[];
  newComponentPolicy?: NewComponentPolicy;
  [extra: string]: unknown;
}

export interface ComponentSpec {
  id: string;
  since: string;
  contract: PlacementContract;
  /** A control no layout may remove (for example cancelling an installation or stopping an alarm). */
  mandatory?: boolean;
  configVersion?: number;
  migrateConfig?: (config: Record<string, unknown>, from: number) => Record<string, unknown> | null;
  /** The container kind Planaday recommends for it. */
  recommended?: ContainerKind;
  /** An authorization the person must already have (a server role); a layout never grants it. */
  requires?: string;
}

export interface ReconcileOptions {
  specs: readonly ComponentSpec[];
  tables?: StableIdTables;
  policy?: NewComponentPolicy;
  /** The person allowed automatic placement; without it, 'recommended' behaves as 'discover'. */
  permitted?: boolean;
  authorized?: (spec: ComponentSpec) => boolean;
  /** Measured width of each variant's root, in CSS px. */
  widths?: Record<string, number>;
}

export interface ReconcileReport {
  renamed: { node: string; from: string; to: string }[];
  retired: { node: string; component: string; fallback: string }[];
  unknown: { node: string; component: string }[];
  unauthorized: { node: string; component: string }[];
  migrated: { node: string; component: string; from: number; to: number }[];
  incompatible: { node: string; component: string; reason: string }[];
  discovered: string[];
  listed: string[];
  hidden: string[];
  placed: { component: string; variant: string; container: string }[];
  mandatory: { component: string; variant: string }[];
}

export interface ReconcileResult {
  saved: CustomLayout;
  rendered: CustomLayout & { notes: Record<string, RenderNote> };
  report: ReconcileReport;
  /** The layout as it was, to undo every saved change at once. */
  undo: CustomLayout;
  changed: boolean;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function* nodesOf(node: LayoutNode, depth = 0): Generator<{ node: LayoutNode; depth: number }> {
  yield { node, depth };
  for (const child of node.children ?? []) yield* nodesOf(child, depth + 1);
}

/** Reconciles a stored custom layout with the registered components. Pure; see the file comment for the rules. */
export function reconcileCustomLayout(layout: CustomLayout, options: ReconcileOptions): ReconcileResult {
  const tables = options.tables ?? STABLE_ID_TABLES;
  const specs = new Map(options.specs.map(spec => [spec.id, spec]));
  const authorized = (spec: ComponentSpec) => !spec.requires || (options.authorized?.(spec) ?? false);
  const isCurrent = (_kind: string, id: string) => specs.has(id);
  const saved = clone(layout);
  const report: ReconcileReport = { renamed: [], retired: [], unknown: [], unauthorized: [], migrated: [], incompatible: [], discovered: [], listed: [], hidden: [], placed: [], mandatory: [] };
  const notes: Record<string, RenderNote> = {};
  const present = new Set<string>();

  for (const root of Object.values(saved.variants)) {
    for (const { node } of nodesOf(root)) {
      if (node.type !== 'component' || typeof node.component !== 'string') continue;
      const resolution = resolveStableId('component', node.component, isCurrent, tables);
      if (resolution.status === 'renamed') {
        report.renamed.push({ node: node.id, from: node.component, to: resolution.id });
        node.previousComponent ??= node.component;
        node.component = resolution.id;
      } else if (resolution.status === 'retired') {
        report.retired.push({ node: node.id, component: node.component, fallback: resolution.retirement.fallback });
        notes[node.id] = { reason: resolution.retirement.reason, fallback: resolution.retirement.fallback, ...(resolution.retirement.replacement ? { replacement: resolution.retirement.replacement } : {}) };
        continue;
      } else if (resolution.status === 'unknown') {
        report.unknown.push({ node: node.id, component: node.component });
        notes[node.id] = { reason: 'This part comes from a newer version of Planaday or one this version does not have.', fallback: 'A placeholder keeps its place; the layout is not changed.' };
        continue;
      }
      present.add(node.component);
      const spec = specs.get(node.component);
      if (!spec) continue;
      if (!authorized(spec)) {
        report.unauthorized.push({ node: node.id, component: spec.id });
        notes[node.id] = { reason: 'Not available to you.', fallback: 'Shown as unavailable; a layout cannot grant access.' };
        continue;
      }
      const target = spec.configVersion ?? 1;
      const stored = node.configVersion ?? 1;
      if (stored < target) {
        const migrated = spec.migrateConfig && isRecord(node.config ?? {}) ? spec.migrateConfig({ ...(node.config ?? {}) }, stored) : null;
        if (migrated) {
          node.config = migrated;
          node.configVersion = target;
          report.migrated.push({ node: node.id, component: spec.id, from: stored, to: target });
        } else {
          report.incompatible.push({ node: node.id, component: spec.id, reason: `Its settings from version ${stored} could not be updated to version ${target}.` });
          notes[node.id] = { reason: 'Its saved settings could not be updated.', fallback: 'It shows with default settings; your saved settings are kept unchanged.' };
        }
      } else if (stored > target) {
        report.incompatible.push({ node: node.id, component: spec.id, reason: `Its settings are from a newer version (${stored}).` });
        notes[node.id] = { reason: 'Its settings come from a newer version of Planaday.', fallback: 'It shows with default settings; your saved settings are kept unchanged.' };
      }
    }
  }

  // Components this layout has not seen: discovery, the palette, hidden, or a recommended place that fits.
  const known = new Set(saved.known.map(id => resolveStableId('component', id, isCurrent, tables).id));
  const policy = options.policy ?? saved.newComponentPolicy ?? 'discover';
  const automatic = policy === 'recommended' && options.permitted === true;
  const fresh = options.specs.filter(spec => authorized(spec) && !known.has(spec.id) && !present.has(spec.id)
    && !saved.discovery.includes(spec.id) && !saved.hiddenUntilEnabled.includes(spec.id));
  for (const spec of fresh) {
    if (policy === 'manual') { report.listed.push(spec.id); continue; }
    if (policy === 'hidden') { saved.hiddenUntilEnabled.push(spec.id); saved.known.push(spec.id); report.hidden.push(spec.id); continue; }
    if (automatic && spec.recommended) {
      const spot = findRoom(saved, spec, options.widths ?? {});
      if (spot) {
        spot.container.children = [...(spot.container.children ?? []), { id: `${spec.id}@auto`, type: 'component', component: spec.id }];
        saved.known.push(spec.id);
        report.placed.push({ component: spec.id, variant: spot.variant, container: spot.container.id });
        continue;
      }
    }
    saved.discovery.push(spec.id);
    saved.known.push(spec.id);
    report.discovered.push(spec.id);
  }

  // Mandatory controls are always rendered: in their place when shown, otherwise in a mandatory area.
  const rendered = clone(saved) as CustomLayout & { notes: Record<string, RenderNote> };
  for (const [variant, root] of Object.entries(rendered.variants)) {
    const shown = new Set([...nodesOf(root)].filter(({ node }) => node.type === 'component' && !node.hidden && !notes[node.id]).map(({ node }) => node.component));
    const missing = options.specs.filter(spec => spec.mandatory && authorized(spec) && !shown.has(spec.id));
    if (!missing.length) continue;
    root.children = [...(root.children ?? []), {
      id: '__mandatory', type: 'container', container: 'row',
      children: missing.map(spec => ({ id: `__mandatory:${spec.id}`, type: 'component', component: spec.id })),
    }];
    for (const spec of missing) report.mandatory.push({ component: spec.id, variant });
  }
  rendered.notes = notes;
  return { saved, rendered, report, undo: clone(layout), changed: !deepEqual(saved, layout) };
}

function findRoom(layout: CustomLayout, spec: ComponentSpec, widths: Record<string, number>): { variant: string; container: LayoutNode } | null {
  for (const [variant, root] of Object.entries(layout.variants)) {
    for (const { node } of nodesOf(root)) {
      if (node.type !== 'container' || !node.container || node.container !== spec.recommended || node.hidden) continue;
      const width = node.size?.width ?? widths[variant];
      if (width === undefined) continue;
      const check = canPlace(spec.contract, { kind: node.container, width, height: node.size?.height, occupied: node.children?.length ?? 0, capacity: CONTAINER_CAPACITY[node.container] });
      if (check.ok) return { variant, container: node };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Validation of untrusted custom layouts (imports, sync from another device, files from a newer version)

export type CustomLayoutValidation =
  | { ok: true; layout: CustomLayout; readOnly: boolean; warnings: string[] }
  | { ok: false; errors: string[] };

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,119}$/;
const KINDS = new Set<string>(CONTAINER_KINDS.map(kind => kind.id));

export function validateCustomLayout(input: unknown): CustomLayoutValidation {
  // Each nesting level is a node and its children list; the structural bounds below give the precise reason.
  const clean = sanitizeUntrusted(input, '', { nodes: 0, dropped: [] }, 0, { depth: CUSTOM_LAYOUT_LIMITS.depth * 2 + 8, nodes: CUSTOM_LAYOUT_LIMITS.nodes * 12, stringLength: 4_000 });
  if (!clean.scan.ok) return { ok: false, errors: [clean.scan.problem ?? 'The layout could not be read.'] };
  const value = clean.value;
  const errors: string[] = [];
  const warnings: string[] = clean.scan.dropped.length ? [`${clean.scan.dropped.length} field(s) a layout cannot hold were left out.`] : [];
  if (!isRecord(value) || value.format !== CUSTOM_LAYOUT_FORMAT) return { ok: false, errors: ['This is not a Planaday custom layout.'] };
  const version = typeof value.version === 'number' && Number.isInteger(value.version) && value.version > 0 ? value.version : 0;
  if (!version) errors.push('The layout has no format version.');
  const compat = typeof value.compat === 'number' ? value.compat : version;
  const readOnly = version > CUSTOM_LAYOUT_VERSION && compat > CUSTOM_LAYOUT_VERSION;
  if (typeof value.id !== 'string' || !ID.test(value.id)) errors.push('The layout ID is not valid.');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 60) errors.push('The layout needs a name of at most 60 characters.');
  const applies = value.appliesTo;
  if (!isRecord(applies) || (applies.kind !== 'app' && !(applies.kind === 'module' && typeof applies.module === 'string' && ID.test(applies.module)))) errors.push('The layout does not say what it applies to.');
  if (!isRecord(value.variants) || !Object.keys(value.variants).length) errors.push('The layout has no variants.');
  else if (Object.keys(value.variants).length > CUSTOM_LAYOUT_LIMITS.variants) errors.push(`A layout has at most ${CUSTOM_LAYOUT_LIMITS.variants} variants.`);
  let nodes = 0;
  if (isRecord(value.variants)) {
    for (const [variant, root] of Object.entries(value.variants)) {
      if (!ID.test(variant)) { errors.push(`Variant “${variant}” has an invalid name.`); continue; }
      const ids = new Set<string>();
      const walk = (node: unknown, depth: number): void => {
        nodes += 1;
        if (nodes > CUSTOM_LAYOUT_LIMITS.nodes) { if (nodes === CUSTOM_LAYOUT_LIMITS.nodes + 1) errors.push(`A layout has at most ${CUSTOM_LAYOUT_LIMITS.nodes} parts.`); return; }
        if (depth > CUSTOM_LAYOUT_LIMITS.depth) { errors.push(`Containers can be nested at most ${CUSTOM_LAYOUT_LIMITS.depth} deep.`); return; }
        if (!isRecord(node) || typeof node.id !== 'string' || !ID.test(node.id)) { errors.push(`A part in “${variant}” has no valid ID.`); return; }
        if (ids.has(node.id)) errors.push(`Part “${node.id}” appears twice in “${variant}”.`);
        ids.add(node.id);
        if (node.type === 'container') {
          if (typeof node.container !== 'string' || !KINDS.has(node.container)) errors.push(`Container “${node.id}” has an unknown kind.`);
          const kind = CONTAINER_KINDS.find(item => item.id === node.container);
          // A toolbar holds buttons and menus, not rows or panels.
          if (Array.isArray(node.children) && kind && !kind.nests && node.children.some(child => isRecord(child) && child.type === 'container' && child.container !== 'dropdown' && child.container !== 'nested_menu')) {
            errors.push(`A ${kind.label.toLowerCase()} cannot hold containers other than menus.`);
          }
        } else if (node.type === 'component') {
          if (typeof node.component !== 'string' || !ID.test(node.component)) errors.push(`Part “${node.id}” names no valid component.`);
          if (node.children !== undefined) errors.push(`Component “${node.id}” cannot hold other parts.`);
        } else errors.push(`Part “${node.id}” is neither a container nor a component.`);
        if (node.size !== undefined) {
          const size = node.size;
          const bad = (n: unknown) => n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > CUSTOM_LAYOUT_LIMITS.dimension);
          if (!isRecord(size) || bad(size.width) || bad(size.height)) errors.push(`Part “${node.id}” has an invalid size.`);
        }
        if (Array.isArray(node.children)) for (const child of node.children) walk(child, depth + 1);
        else if (node.children !== undefined) errors.push(`Part “${node.id}” has invalid contents.`);
      };
      walk(root, 0);
    }
  }
  for (const list of ['discovery', 'hiddenUntilEnabled', 'known'] as const) {
    const items = value[list];
    if (items === undefined) continue;
    if (!Array.isArray(items) || items.length > CUSTOM_LAYOUT_LIMITS.listed || items.some(item => typeof item !== 'string' || !ID.test(item))) errors.push(`The ${list} list is not valid.`);
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  const layout = { discovery: [], hiddenUntilEnabled: [], known: [], ...value } as unknown as CustomLayout;
  return { ok: true, layout, readOnly, warnings };
}
