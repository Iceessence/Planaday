// Prompt 2.4.1A2 (Checkpoints B–F and M): build-time tools for the universal feature registry. Nothing here runs in the
// application; it reads the registries and the source tree.
//
//   npm run features -- check                     validate the registry (exit 1 on any problem)
//   npm run features -- doc [--write]             generate FEATURE_REGISTRY.md and SETTINGS_REFERENCE.md; without --write,
//                                                 fail when the committed copies are stale
//   npm run features -- impact [--base <ref>] [--files a,b]   features a change affects, transitively, with what to
//                                                 check: presentations, tests, audits and documents
//   npm run features -- report                    coverage: registered IDs no feature claims, features by status
//   npm run features -- adoption [--write]        the adoption baseline: older IDs not yet registered as features (it only shrinks)
//   npm run features -- access --audit <report.json>   runtime access per feature and live presentation, from an
//                                                 interaction audit report of the built application
//   npm run features -- new --id <area.name> --owner <module> --title "<title>" [--write]   scaffold a planned feature
//
// Prompt 2.4.1A3 adds behavioral preservation (scripts/features/behavior-tools.ts): `check` also validates the behavioral
// contracts, their tagged tests and mutants, keyed capabilities, layout references and the adoption plan, and these run
// on their own:
//   npm run features -- contracts | preserve [--base <tag>] | classify [--base <tag>] | plan [--write] | mutate [...]
//
// Impact analysis follows what can be found: declared `sources`, files that mention the feature's action, setting,
// widget, surface and control IDs, the registries themselves, and the dependency graph. It cannot see behaviour that
// reaches a feature some other way; declare such files in the feature's `sources`. It never claims complete detection.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURE_REGISTRY, FEATURE_STATUSES, FUTURE_PRESENTATIONS, LIVE_PRESENTATIONS, type DispositionKind, type FeatureDefinition } from '../../src/core/registry/featureRegistry';
import { ACTION_REGISTRY, type ActionDefinition } from '../../src/core/registry/actionRegistry';
import { SETTINGS_REGISTRY, type SettingDefinition } from '../../src/core/registry/settingsRegistry';
import { WIDGET_REGISTRY, type WidgetDefinition } from '../../src/core/registry/widgetRegistry';
import { MODULE_SURFACES, type SurfaceElement } from '../../src/core/registry/moduleSurfaces';
import { comparisonEntry } from '../../src/core/registry/presentationRegistry';
import { CENTER_CATEGORIES } from '../../src/core/registry/settingsCenterCategories';
import { LAYOUT_MODULES } from '../../src/core/layout/layoutModules';
import { PHONE_MODULE_MATRIX } from '../../src/core/phoneModeMatrix';
import { GLOBAL_ACTION_IDS } from '../../src/core/registry/globalActions';
import { boundPaths, NON_SETTING_FIELDS } from '../../src/core/registry/settingsCoverage';
import { createDefaultSettings, type DeviceLocalPrefs } from '../../src/core/db';
import { adoptionPlan, classifyChanges, contractProblems, integrityProblems, renderAdoptionPlanDoc, renderContractsDoc, scanTests, statementProblems, taggedTests } from './behavior-tools';
import { BEHAVIOR_CONTRACTS } from '../../src/core/registry/behaviorContracts';
import { FEATURE_DIGEST_FILE, renderFeatureDigest } from './feature-digest';
import { baselineRevisions, changedFeatures, integrationReviewProblems } from './integration-review';
import { architectureProblems } from './architecture-contract';
import { MODULE_DESIGN_CONTRACTS } from '../../src/core/registry/moduleDesignContracts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SCAFFOLD = 'SCAFFOLD';
const PRESENTATIONS = [...LIVE_PRESENTATIONS, ...FUTURE_PRESENTATIONS] as const;
const DISPOSITIONS: readonly DispositionKind[] = ['primary_action', 'secondary_action', 'contextual_action', 'nested_destination', 'dropdown_item',
  'record_control', 'optional_widget', 'optional_panel', 'central_setting', 'user_configurable', 'layout_editor_component', 'platform_specific', 'unavailable', 'future_dependency'];
const NEEDS_JUSTIFICATION: ReadonlySet<DispositionKind> = new Set(['platform_specific', 'unavailable', 'future_dependency']);
const VERSION = /^\d+\.\d+\.\d+$/;
const ID = /^[a-z][a-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)+$/;
/** Registry definition files: an ID mentioned here is a definition, not a use. */
const DEFINITION_FILES = new Set([
  'src/core/registry/actionRegistry.ts', 'src/core/registry/settingsRegistry.ts', 'src/core/registry/widgetRegistry.ts',
  'src/core/registry/moduleSurfaces.ts', 'src/core/registry/featureRegistry.ts', 'src/core/registry/presentationRegistry.ts',
  'src/core/layout/layoutPrefs.ts',
]);
/** A line that performs an action: the module takes the request, marks the control, or registers a global handler. */
const HANDLER_LINE = /data-action|useActionHandler|takePendingActionRequest|subscribeActionRequests|registerGlobalActionHandler|\b(?:req|request|pendingReq)\??\.id\s*===|\baction=\{/;

export interface Registries {
  features: readonly FeatureDefinition[];
  actions: readonly ActionDefinition[];
  settings: readonly SettingDefinition[];
  widgets: readonly WidgetDefinition[];
  surfaces: readonly SurfaceElement[];
  modules: readonly string[];
  views: readonly string[];
  /** The presentation registry's implementation status of a module in a mode. */
  presentationStatus: (module: string, mode: string) => string;
  /** Stored fields (`settings.x`, `device.x`) and the settings that bind them (settingsCoverage.ts). */
  bindings: ReadonlyMap<string, readonly string[]>;
  /** Stored fields recorded as not being settings (state, content, layout…), with their kind. */
  nonSettings: Readonly<Record<string, { kind: string }>>;
}

export function realRegistries(): Registries {
  return {
    features: FEATURE_REGISTRY, actions: ACTION_REGISTRY, settings: SETTINGS_REGISTRY, widgets: WIDGET_REGISTRY, surfaces: MODULE_SURFACES,
    modules: LAYOUT_MODULES.map(module => module.id),
    views: Object.keys(PHONE_MODULE_MATRIX),
    presentationStatus: (module, mode) => comparisonEntry(module as never, mode as never).status,
    bindings: boundPaths(),
    nonSettings: NON_SETTING_FIELDS,
  };
}

/** The settings that bind a stored field or a field inside it, and whether the field is recorded as not a setting. */
function stateOf(reg: Registries, field: string): { settings: string[]; recorded: boolean } {
  const settings = new Set<string>();
  for (const [path, ids] of reg.bindings) if (path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`)) ids.forEach(id => settings.add(id));
  const recorded = Object.keys(reg.nonSettings).some(path => path === field || path.startsWith(`${field}.`) || field.startsWith(`${path}.`));
  return { settings: [...settings].sort(), recorded };
}

// ── source index ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface SourceIndex {
  files: readonly string[];
  /** Action IDs with a handler line somewhere in src (outside the registry definitions). */
  handlers: ReadonlySet<string>;
  /** Files (outside the registry definitions) that mention an ID as a string literal. */
  mentions: (id: string) => readonly string[];
}

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full, out); } else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export function sourceIndex(root = ROOT, ids: readonly string[] = []): SourceIndex {
  const files = walk(path.join(root, 'src')).map(file => path.relative(root, file).split(path.sep).join('/')).sort();
  const text = new Map(files.map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
  const handlers = new Set<string>(GLOBAL_ACTION_IDS);
  const literal = (id: string) => new RegExp(`['"\`]${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
  for (const action of ACTION_REGISTRY.map(entry => entry.id).concat(ids)) {
    const pattern = literal(action);
    for (const [file, body] of text) {
      if (DEFINITION_FILES.has(file)) continue;
      if (body.split('\n').some(line => pattern.test(line) && HANDLER_LINE.test(line))) { handlers.add(action); break; }
    }
  }
  const cache = new Map<string, string[]>();
  return {
    files,
    handlers,
    mentions(id) {
      if (!cache.has(id)) {
        const pattern = literal(id);
        cache.set(id, [...text].filter(([file, body]) => !DEFINITION_FILES.has(file) && pattern.test(body)).map(([file]) => file));
      }
      return cache.get(id)!;
    },
  };
}

// ── validation (Checkpoints B, C, E and the safeguards) ──────────────────────────────────────────────────────────────

const exists = (root: string, file: string) => fs.existsSync(path.join(root, file));
const versionKey = (v: string) => (v === 'baseline' ? [0, 0, 0] : v.split('.').map(Number));
const before = (a: string, b: string) => { const x = versionKey(a); const y = versionKey(b); for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i]; return false; };

export function validateFeatures(reg: Registries = realRegistries(), { root = ROOT, index = sourceIndex(root) }: { root?: string; index?: SourceIndex } = {}): string[] {
  const problems: string[] = [];
  const say = (feature: { id: string }, text: string) => problems.push(`${feature.id}: ${text}`);
  const ids = new Set<string>();
  const actions = new Map(reg.actions.map(a => [a.id, a]));
  const settings = new Set(reg.settings.map(s => s.id));
  const widgets = new Set(reg.widgets.map(w => w.id));
  const surfaces = new Map(reg.surfaces.map(s => [s.id, s]));
  const modules = new Set(reg.modules);
  const views = new Set(reg.views);
  const featureIds = new Set(reg.features.map(f => f.id));

  for (const feature of reg.features) {
    if (!ID.test(feature.id)) say(feature, 'the ID is not a namespaced, lower-case stable ID (area.name)');
    if (ids.has(feature.id)) say(feature, 'duplicate feature ID');
    ids.add(feature.id);
    if (feature.owner !== 'app' && !modules.has(feature.owner)) say(feature, `unknown owning module ${feature.owner}`);
    for (const module of feature.affects ?? []) if (!modules.has(module)) say(feature, `unknown affected module ${module}`);
    if (feature.parent && !featureIds.has(feature.parent)) say(feature, `unknown parent feature ${feature.parent}`);
    if (feature.parent === feature.id) say(feature, 'is its own parent');
    for (const dep of feature.dependencies ?? []) {
      if (!featureIds.has(dep.feature)) say(feature, `depends on unknown feature ${dep.feature}`);
      if (dep.feature === feature.id) say(feature, 'depends on itself');
    }
    for (const [field, value] of [['introduced', feature.introduced], ['lastModified', feature.lastModified]] as const) {
      if (value !== 'baseline' && !VERSION.test(value)) say(feature, `${field} ${value} is not a release version or "baseline"`);
    }
    if (before(feature.lastModified, feature.introduced)) say(feature, 'lastModified is before introduced');
    if (!Number.isInteger(feature.revision) || feature.revision < 1) say(feature, 'revision must be a positive whole number');

    const status = FEATURE_STATUSES[feature.status];
    if (!status) { say(feature, `unknown status ${feature.status}`); continue; }
    if (status.needsNote && !feature.statusNote?.trim()) say(feature, `status ${feature.status} needs a statusNote saying what is true`);
    const scaffolded = JSON.stringify(feature).includes(SCAFFOLD);
    if (scaffolded && feature.status !== 'planned') say(feature, `still has ${SCAFFOLD} placeholders but claims ${feature.status}; a generated entry stays planned until every placeholder is replaced`);
    if (['deprecated', 'replaced', 'removed'].includes(feature.status) && !feature.deprecation?.authorization) say(feature, `${feature.status} needs the owner authorization in deprecation.authorization`);
    if (feature.status === 'replaced' && !featureIds.has(feature.deprecation?.replacedBy ?? '')) say(feature, 'replaced needs deprecation.replacedBy naming a registered feature');
    if (!feature.capabilities.length && feature.status !== 'planned') say(feature, 'lists no capabilities');

    // References into the other registries: derived, never copied, and they must exist.
    // (A handled action without a handler is checked for every action below, registered as a feature or not.)
    for (const id of feature.actions ?? []) if (!actions.has(id)) say(feature, `unknown action ${id}`);
    for (const id of feature.settings ?? []) if (!settings.has(id)) say(feature, `unknown setting ${id}`);
    for (const id of feature.widgets ?? []) if (!widgets.has(id)) say(feature, `unknown widget ${id}`);
    for (const id of feature.surfaces ?? []) if (!surfaces.has(id)) say(feature, `unknown module surface ${id}`);
    for (const id of feature.controls ?? []) if (status.delivered && !index.mentions(id).length) say(feature, `control ${id} appears in no source file`);
    // State binding: a stored preference is bound by a registered setting the feature lists, or recorded as not a setting.
    for (const field of feature.preferences ?? []) {
      if (!/^(settings|device)\.[A-Za-z]/.test(field)) { say(feature, `preference ${field} is not a stored field (settings.<path> or device.<path>)`); continue; }
      const state = stateOf(reg, field);
      if (!state.settings.length && !state.recorded) say(feature, `preference ${field} is neither bound by a registered setting nor recorded in settingsCoverage.ts (inconsistent state binding)`);
      for (const id of state.settings) if (!(feature.settings ?? []).includes(id)) say(feature, `preference ${field} is bound by ${id}, which the feature does not list (inconsistent state binding)`);
    }
    for (const view of feature.views) if (!views.has(view)) say(feature, `unknown view ${view}`);
    if (!feature.views.length && status.delivered) say(feature, 'names no view (navigation)');
    for (const file of [...feature.verification.tests, ...feature.docs, ...(feature.design ?? []), ...(feature.sources ?? [])]) {
      if (!exists(root, file)) say(feature, `${file} does not exist`);
    }
    if (feature.status === 'implemented_verified' && !feature.verification.tests.length) say(feature, 'implemented_verified needs automated tests');
    if ((feature.verification.physical as string) === 'passed') say(feature, 'physical-device acceptance is the owner’s record; a developer never sets it');

    // The presentation integration plan (Checkpoint C): every presentation, consistent with the presentation registry.
    for (const mode of PRESENTATIONS) {
      const plan = feature.presentations?.[mode];
      if (!plan) { say(feature, `no integration plan for the ${mode} presentation`); continue; }
      if (!DISPOSITIONS.includes(plan.kind)) { say(feature, `${mode}: unknown disposition ${plan.kind}`); continue; }
      if (!plan.where?.trim()) say(feature, `${mode}: says nowhere where a person finds it`);
      if (NEEDS_JUSTIFICATION.has(plan.kind) && !plan.justification?.trim()) say(feature, `${mode}: ${plan.kind} needs a justification`);
      const future = (FUTURE_PRESENTATIONS as readonly string[]).includes(mode);
      if (future && plan.kind !== 'future_dependency') say(feature, `${mode} is not delivered; its plan must be future_dependency (it would activate a reserved mode)`);
      if (future && !plan.dependsOn?.trim()) say(feature, `${mode}: future_dependency must name the batch it depends on`);
      if (!future && plan.kind === 'future_dependency') say(feature, `${mode} is delivered; future_dependency is only for reserved modes`);
      if (!future && status.delivered && modules.has(feature.owner)) {
        const facts = reg.presentationStatus(feature.owner, mode);
        if (facts === 'hidden_in_simple' && plan.kind !== 'unavailable' && !plan.condition?.trim()) {
          say(feature, `${mode}: ${feature.owner} is hidden in Simple unless switched on; say so in condition, or mark it unavailable`);
        }
        if (facts === 'planned') say(feature, `${mode}: the presentation registry says ${feature.owner} is not delivered in ${mode}`);
      }
      for (const id of plan.actions ?? []) {
        if (!(feature.actions ?? []).includes(id)) { say(feature, `${mode}: offers ${id}, which is not one of the feature’s actions`); continue; }
        const action = actions.get(id);
        if (!action) continue;
        if (plan.placement && !action.placements.includes(plan.placement)) say(feature, `${mode}: ${id} cannot be placed in ${plan.placement} (invalid placement; allowed: ${action.placements.join(', ')})`);
        if (action.modes && !action.modes.includes(mode)) say(feature, `${mode}: ${id} is not offered in ${mode}`);
      }
      if (plan.actions?.length && !plan.placement) say(feature, `${mode}: names actions without the placement they are offered in`);
      for (const ref of plan.evidence ?? []) {
        if (ref.startsWith('audit:')) {
          const what = ref.slice(6);
          if (!(views.has(what) || what === 'mixed' || what.startsWith('@'))) say(feature, `${mode}: evidence ${ref} names no audited view or stage`);
        } else if (!exists(root, ref)) say(feature, `${mode}: evidence ${ref} does not exist`);
      }
      if (feature.status === 'implemented_verified' && !future && !NEEDS_JUSTIFICATION.has(plan.kind) && !(plan.evidence ?? []).length) {
        say(feature, `${mode}: implemented_verified needs evidence that a person reaches it in this presentation`);
      }
    }
  }
  for (const action of reg.actions) {
    if (action.handled && !index.handlers.has(action.id)) problems.push(`action ${action.id}: performed by its module (handled), but no source file takes the request (missing handler)`);
  }
  for (const cycle of dependencyCycles(reg.features)) problems.push(`dependency cycle: ${cycle.join(' → ')}`);
  return problems;
}

// ── dependency graph and impact (Checkpoint F) ───────────────────────────────────────────────────────────────────────

export interface GraphEdge { from: string; to: string; kind: 'parent' | 'requires' | 'data' | 'enhances' }

export function dependencyEdges(features: readonly FeatureDefinition[]): GraphEdge[] {
  const edges: GraphEdge[] = [];
  for (const feature of features) {
    if (feature.parent) edges.push({ from: feature.id, to: feature.parent, kind: 'parent' });
    for (const dep of feature.dependencies ?? []) edges.push({ from: feature.id, to: dep.feature, kind: dep.kind });
  }
  return edges.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind));
}

/** Cycles through parent, requires and data edges (enhances may point back). Each cycle once, from its smallest ID. */
export function dependencyCycles(features: readonly FeatureDefinition[]): string[][] {
  const next = new Map<string, string[]>();
  for (const edge of dependencyEdges(features)) if (edge.kind !== 'enhances') next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  const cycles = new Map<string, string[]>();
  const visit = (node: string, trail: string[]) => {
    const at = trail.indexOf(node);
    if (at >= 0) {
      const loop = trail.slice(at);
      const start = loop.indexOf([...loop].sort()[0]);
      const canonical = [...loop.slice(start), ...loop.slice(0, start)];
      cycles.set(canonical.join('>'), [...canonical, canonical[0]]);
      return;
    }
    for (const to of next.get(node) ?? []) visit(to, [...trail, node]);
  };
  for (const feature of features) visit(feature.id, []);
  return [...cycles.values()];
}

/** Files linked to each feature: declared sources, files that use its IDs, and the registries that define them. */
export function featureFiles(feature: FeatureDefinition, index: SourceIndex): Map<string, string> {
  const files = new Map<string, string>();
  const add = (file: string, why: string) => { if (!files.has(file)) files.set(file, why); };
  for (const file of feature.sources ?? []) add(file, 'declared source');
  add('src/core/registry/featureRegistry.ts', 'feature registry');
  if (feature.actions?.length) add('src/core/registry/actionRegistry.ts', 'action definitions');
  if (feature.settings?.length) add('src/core/registry/settingsRegistry.ts', 'setting definitions');
  if (feature.widgets?.length) add('src/core/registry/widgetRegistry.ts', 'widget definitions');
  if (feature.surfaces?.length) add('src/core/registry/moduleSurfaces.ts', 'surface definitions');
  for (const id of [...(feature.actions ?? []), ...(feature.settings ?? []), ...(feature.widgets ?? []), ...(feature.surfaces ?? []), ...(feature.controls ?? [])]) {
    for (const file of index.mentions(id)) add(file, `uses ${id}`);
  }
  for (const test of feature.verification.tests) add(test, 'verification test');
  return files;
}

export interface Impact {
  feature: string;
  reasons: string[];
  /** The owning module and every module the feature affects. */
  modules: string[];
  views: string[];
  presentations: string[];
  actions: string[];
  settings: string[];
  widgets: string[];
  records: string[];
  permissions: string[];
  sync: string;
  migration: string[];
  design: string[];
  tests: string[];
  audits: string[];
  docs: string[];
}

/**
 * Features a change affects. Direct: a changed file is linked to the feature (the registry file itself only when the
 * feature's own entry changed, if `changedFeatureIds` is given). Transitive: features that require, read or are part of
 * an affected feature. Returns the impacts and the changed files no feature is linked to.
 */
export function impactOf(changed: readonly string[], { features = FEATURE_REGISTRY, index = sourceIndex(), changedFeatureIds }: { features?: readonly FeatureDefinition[]; index?: SourceIndex; changedFeatureIds?: ReadonlySet<string> } = {}): { impacts: Impact[]; unmapped: string[] } {
  const byId = new Map(features.map(f => [f.id, f]));
  const reasons = new Map<string, string[]>();
  const note = (id: string, why: string) => reasons.set(id, [...(reasons.get(id) ?? []), why]);
  const mapped = new Set<string>();
  for (const feature of features) {
    const files = featureFiles(feature, index);
    for (const file of changed) {
      const why = files.get(file);
      if (!why) continue;
      if (file === 'src/core/registry/featureRegistry.ts' && changedFeatureIds && !changedFeatureIds.has(feature.id)) { mapped.add(file); continue; }
      mapped.add(file);
      note(feature.id, `${file} (${why})`);
    }
  }
  // Dependents: whoever requires, reads or is a part of an affected feature is affected too.
  const dependents = new Map<string, { id: string; kind: string }[]>();
  for (const edge of dependencyEdges(features)) dependents.set(edge.to, [...(dependents.get(edge.to) ?? []), { id: edge.from, kind: edge.kind }]);
  const queue = [...reasons.keys()];
  for (let id = queue.shift(); id; id = queue.shift()) {
    for (const dep of dependents.get(id) ?? []) {
      const first = !reasons.has(dep.id);
      note(dep.id, `${({ parent: 'part of', requires: 'requires', data: 'reads the records of', enhances: 'is enhanced by' } as const)[dep.kind as 'parent']} ${id}`);
      if (first) queue.push(dep.id);
    }
  }
  const impacts = [...reasons].map(([id, why]) => {
    const f = byId.get(id)!;
    const evidence = Object.values(f.presentations).flatMap(plan => plan.evidence ?? []);
    return {
      feature: id,
      reasons: [...new Set(why)],
      modules: [f.owner, ...(f.affects ?? [])],
      views: [...f.views],
      presentations: LIVE_PRESENTATIONS.filter(mode => !['unavailable', 'future_dependency'].includes(f.presentations[mode].kind)),
      actions: [...(f.actions ?? [])],
      settings: [...(f.settings ?? [])],
      widgets: [...(f.widgets ?? [])],
      records: (f.records ?? []).map(r => (r.fields?.length ? `${r.type} (${r.fields.join(', ')})` : r.type)),
      permissions: [...(f.permissions ?? [])],
      sync: f.sync,
      migration: [...(f.migration ?? [])],
      design: [...(f.design ?? [])],
      tests: [...new Set([...f.verification.tests, ...evidence.filter(e => !e.startsWith('audit:'))])].sort(),
      audits: [...new Set([...(f.verification.audits ?? []), ...evidence.filter(e => e.startsWith('audit:'))])].sort(),
      docs: [...f.docs],
    };
  }).sort((a, b) => a.feature.localeCompare(b.feature));
  return { impacts, unmapped: changed.filter(file => !mapped.has(file)).sort() };
}

/** Feature IDs whose registry entry differs between two revisions of featureRegistry.ts (by entry text). */
export function changedFeatureEntries(oldSource: string | null, newSource: string): Set<string> {
  const entries = (text: string | null) => {
    const out = new Map<string, string>();
    if (!text) return out;
    const parts = text.replace(/\r\n/g, '\n').split(/\n  \{\n/).slice(1);
    for (const part of parts) {
      const id = /^\s+id: '([^']+)'/.exec(part)?.[1];
      if (id) out.set(id, part.split(/\n  \},?\n/)[0]);
    }
    return out;
  };
  const a = entries(oldSource);
  const b = entries(newSource);
  return new Set([...b.keys()].filter(id => a.get(id) !== b.get(id)).concat([...a.keys()].filter(id => !b.has(id))));
}

// ── coverage, runtime access and documentation ───────────────────────────────────────────────────────────────────────

export function coverage(reg: Registries = realRegistries()) {
  const claimed = (pick: (f: FeatureDefinition) => readonly string[] | undefined) => new Set(reg.features.flatMap(f => pick(f) ?? []));
  const unclaimed = (all: readonly { id: string }[], set: Set<string>) => all.map(x => x.id).filter(id => !set.has(id)).sort();
  const byStatus: Record<string, number> = {};
  for (const f of reg.features) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
  const owners = new Set(reg.features.map(f => f.owner));
  return {
    features: reg.features.length,
    byStatus,
    actions: { total: reg.actions.length, unclaimed: unclaimed(reg.actions, claimed(f => f.actions)) },
    settings: { total: reg.settings.length, unclaimed: unclaimed(reg.settings, claimed(f => f.settings)) },
    widgets: { total: reg.widgets.length, unclaimed: unclaimed(reg.widgets, claimed(f => f.widgets)) },
    modulesWithoutFeatures: reg.modules.filter(m => !owners.has(m as FeatureDefinition['owner'])).sort(),
  };
}

/**
 * Adoption ratchet. The registry started (5.1.10) with the features Prompt 2.4.1A2 names; everything older stays listed
 * in this baseline until a batch that touches it registers it. An action, setting or widget that is not in the baseline
 * and that no feature claims is new work without an integration plan, and `check` refuses it. Registering an old one
 * shrinks the baseline (`npm run features -- adoption --write`); the baseline never grows by hand.
 */
export const ADOPTION_BASELINE = 'scripts/features/unregistered-baseline.json';
type Adoption = { actions: string[]; settings: string[]; widgets: string[] };

export function adoptionProblems(reg: Registries = realRegistries(), baseline: Adoption | null = readAdoption()): string[] {
  const c = coverage(reg);
  const problems: string[] = [];
  if (!baseline) return [`${ADOPTION_BASELINE} is missing: run npm run features -- adoption --write`];
  for (const kind of ['actions', 'settings', 'widgets'] as const) {
    const allowed = new Set(baseline[kind]);
    for (const id of c[kind].unclaimed) if (!allowed.has(id)) problems.push(`${kind.slice(0, -1)} ${id} is new and no registered feature claims it: add it to a feature with an integration plan (npm run features -- new)`);
    const now = new Set(c[kind].unclaimed);
    for (const id of baseline[kind]) if (!now.has(id)) problems.push(`${ADOPTION_BASELINE} still lists ${id}, which is now claimed or gone: run npm run features -- adoption --write`);
  }
  return problems;
}

export function currentAdoption(reg: Registries = realRegistries()): Adoption {
  const c = coverage(reg);
  return { actions: c.actions.unclaimed, settings: c.settings.unclaimed, widgets: c.widgets.unclaimed };
}

function readAdoption(root = ROOT): Adoption | null {
  const file = path.join(root, ADOPTION_BASELINE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Adoption : null;
}

type AuditResult ={ view: string; stage?: string | null; findings: unknown[]; workflow?: { create?: { found?: boolean }; save?: { submitted?: string } }; ring?: { seen?: { rang?: boolean }; back?: { stillRinging?: boolean } } };
type AuditReport = { configs: { label: string; mode: string; results: AuditResult[] }[] };

/** Whether the audit reached each feature's audited views in each live presentation (Checkpoint C: actual runtime access). */
export function runtimeAccess(report: AuditReport, features: readonly FeatureDefinition[] = FEATURE_REGISTRY) {
  const rows: { feature: string; mode: string; evidence: string; reached: boolean; configs: string[]; detail: string }[] = [];
  for (const feature of features) {
    for (const mode of LIVE_PRESENTATIONS) {
      for (const ref of feature.presentations[mode].evidence ?? []) {
        if (!ref.startsWith('audit:')) continue;
        const what = ref.slice(6);
        const configs = report.configs.filter(c => c.mode === mode && (what !== 'mixed' || c.label.includes(':mixed')));
        const hits = configs.flatMap(c => c.results.filter(r => r.view === `@workflow:${what}` || r.view === what || (what === 'mixed' && r.stage)).map(r => ({ c, r })));
        const reached = hits.some(({ r }) => r.findings.length === 0 && (
          r.view === '@alarm-ring' ? Boolean(r.ring?.seen?.rang && r.ring?.back?.stillRinging)
            : r.view.startsWith('@workflow:') ? Boolean(r.workflow?.create?.found || r.workflow?.save?.submitted) || r.view !== `@workflow:${what}`
              : true));
        rows.push({ feature: feature.id, mode, evidence: ref, reached, configs: [...new Set(hits.map(h => h.c.label))], detail: hits.length ? `${hits.length} result(s)` : 'not run in this report' });
      }
    }
  }
  return rows;
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderRegistryDoc(features: readonly FeatureDefinition[] = FEATURE_REGISTRY, actions: readonly ActionDefinition[] = ACTION_REGISTRY, widgets: readonly WidgetDefinition[] = WIDGET_REGISTRY): string {
  const lines = [
    '# Feature Registry',
    '',
    '<!-- Generated by `npm run features -- doc --write` from src/core/registry/featureRegistry.ts. Do not edit by hand; CI fails when it is stale. -->',
    '',
    'Each feature has a stable ID, an owner, an honest status and an integration plan for all seven presentations. A registered identity does not establish functional completion: the status and the evidence do, and physical-device acceptance stays pending until the owner has tested. See [Feature architecture](FEATURE_ARCHITECTURE.md).',
    '',
    '| Feature | Owner | Status | Introduced | Last changed | Simple | Advanced | Phone | Game Menu | Computer | Minimalist | Custom |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const f of [...features].sort((a, b) => a.id.localeCompare(b.id))) {
    const p = (mode: (typeof PRESENTATIONS)[number]) => f.presentations[mode]?.kind.replace(/_/g, ' ') ?? '—';
    lines.push(`| \`${f.id}\` | ${f.owner} | ${FEATURE_STATUSES[f.status]?.label ?? f.status} | ${f.introduced} | ${f.lastModified} (r${f.revision}) | ${PRESENTATIONS.map(p).join(' | ')} |`);
  }
  lines.push('', '## Features', '');
  for (const f of [...features].sort((a, b) => a.id.localeCompare(b.id))) {
    lines.push(`### \`${f.id}\` — ${f.title}`, '', f.summary, '');
    lines.push(`- **Owner:** ${f.owner}${f.affects?.length ? `; affects ${f.affects.join(', ')}` : ''}${f.parent ? `; part of \`${f.parent}\`` : ''}`);
    lines.push(`- **Status:** ${FEATURE_STATUSES[f.status]?.label ?? f.status}${f.statusNote ? `. ${f.statusNote}` : ''}`);
    lines.push(`- **Classification:** ${f.classification.map(c => c.replace(/_/g, ' ')).join(', ')}${f.integrationReview ? `; integration review ${f.integrationReview.reviewedIn} (owner review ${f.integrationReview.ownerReview.status.replace('_', ' ')})` : ''}`);
    lines.push(`- **Platforms:** Android ${f.platforms.android}, Windows ${f.platforms.windows}, browser ${f.platforms.web}${f.platformNote ? `. ${f.platformNote}` : ''}`);
    if (f.dependencies?.length) lines.push(`- **Depends on:** ${f.dependencies.map(d => `\`${d.feature}\` (${d.kind}${d.note ? `: ${d.note}` : ''})`).join('; ')}`);
    const refs = [['Actions', f.actions], ['Settings', f.settings], ['Widgets', f.widgets], ['Surfaces', f.surfaces], ['Controls', f.controls], ['Preferences', f.preferences]] as const;
    for (const [label, list] of refs) if (list?.length) lines.push(`- **${label}:** ${list.map(id => `\`${id}\``).join(', ')}`);
    const children = features.filter(c => c.parent === f.id).map(c => `\`${c.id}\``).sort();
    if (children.length) lines.push(`- **Sub-features:** ${children.join(', ')}`);
    lines.push(`- **Navigation:** ${f.views.map(v => `\`${v}\``).join(', ') || '—'}`);
    if (f.architecture) {
      const answers = Object.entries(f.architecture.dimensions);
      const named = (kind: string) => answers.filter(([, a]) => a.applies === kind).map(([d, a]) => (a.applies === 'planned' ? `${d} (${a.owner})` : d));
      lines.push(`- **Architecture:** scopes ${f.architecture.scopes.join(', ') || 'none'}; applies: ${named('yes').join(', ') || 'none'}; planned: ${named('planned').join(', ') || 'none'}; not applicable: ${named('no').join(', ') || 'none'}`);
    }
    if (f.records?.length) lines.push(`- **Records:** ${f.records.map(r => `${r.type}${r.fields?.length ? ` (${r.fields.join(', ')})` : ''}`).join('; ')}`);
    if (f.permissions?.length) lines.push(`- **Permissions:** ${f.permissions.join(', ')}`);
    const needs = Object.entries(f.context ?? {}).filter(([, v]) => v).map(([k]) => ({ signedIn: 'a signed-in account', online: 'a connection', record: 'a selected record' } as Record<string, string>)[k] ?? k);
    const where = [f.records?.length ? 'records belong to the current workspace' : '', (f.preferences ?? []).some(p => p.startsWith('device.')) ? 'preferences stay on this device' : '', needs.length ? `needs ${needs.join(', ')}` : ''].filter(Boolean);
    if (where.length) lines.push(`- **Context:** ${where.join('; ')}`);
    lines.push(`- **Offline:** ${f.offline.replace('_', ' ')}; **sync:** ${f.sync.replace('_', ' ')}; **visibility:** ${f.visibility}`);
    const statement = (c: FeatureDefinition['capabilities'][number]) => `\`${c.key}\` ${c.text}${c.unverified ? ` *(Unverified: ${c.unverified})*` : ''}`;
    if (f.capabilities.length) lines.push(`- **Capabilities:** ${f.capabilities.map(statement).join(' ')}`);
    if (f.accessibility.length) lines.push(`- **Accessibility:** ${f.accessibility.map(statement).join(' ')}`);
    const contracts = BEHAVIOR_CONTRACTS.filter(c => c.feature === f.id).map(c => `\`${c.id}\``);
    if (contracts.length) lines.push(`- **Behavioral contracts:** ${contracts.join(', ')} ([details](BEHAVIOR_CONTRACTS.md))`);
    if (f.migration?.length) lines.push(`- **Migration:** ${f.migration.join(' ')}`);
    if (f.design?.length) lines.push(`- **Design contracts:** ${f.design.map(d => `\`${d}\``).join(', ')}`);
    if (f.docs.length) lines.push(`- **Documentation:** ${f.docs.map(d => `\`${d}\``).join(', ')}`);
    if (f.deprecation) lines.push(`- **Deprecation:** since ${f.deprecation.since}${f.deprecation.replacedBy ? `, replaced by \`${f.deprecation.replacedBy}\`` : ''}; authorization: ${f.deprecation.authorization}`);
    lines.push(`- **Verification:** ${f.verification.tests.map(t => `\`${t}\``).join(', ') || 'none'}${f.verification.audits?.length ? `; audit ${f.verification.audits.join(', ')}` : ''}; physical-device acceptance ${f.verification.physical.replace('_', ' ')}`);
    lines.push('', '| Presentation | Disposition | Where | Evidence |', '| --- | --- | --- | --- |');
    for (const mode of PRESENTATIONS) {
      const plan = f.presentations[mode];
      const extra = [plan.condition, plan.justification, plan.dependsOn ? `Depends on ${plan.dependsOn}.` : ''].filter(Boolean).join(' ');
      lines.push(`| ${mode} | ${plan.kind.replace(/_/g, ' ')} | ${cell(`${plan.where}${extra ? ` ${extra}` : ''}`)} | ${(plan.evidence ?? []).map(e => `\`${e}\``).join(', ') || '—'} |`);
    }
    lines.push('');
  }
  // Checkpoint E: every action and widget with its owning feature, derived from the registries (nothing copied).
  const owners = (pick: (f: FeatureDefinition) => readonly string[] | undefined) => {
    const map = new Map<string, string[]>();
    for (const f of features) for (const id of pick(f) ?? []) map.set(id, [...(map.get(id) ?? []), f.id]);
    return (id: string) => (map.get(id)?.sort().map(x => `\`${x}\``).join(', ') ?? 'not yet registered');
  };
  const actionOwner = owners(f => f.actions);
  lines.push('## Actions', '', 'Every registered action, with the feature that owns it. Every placement runs the same `executeAction` path, so moving an action never changes its permission, validation or confirmation.', '',
    '| Action | Module | Feature | Performed by | Confirmation | Safety | Permission and context | Offline | Placements | Modes |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const a of [...actions].sort((x, y) => x.id.localeCompare(y.id))) {
    const context = [a.permission ? `${a.permission} role` : '', a.requires?.signedIn ? 'signed in' : '', a.requires?.online ? 'online' : '', a.requires?.record ? 'a record' : ''].filter(Boolean).join(', ') || '—';
    lines.push(`| \`${a.id}\` — ${cell(a.label)} | ${a.module} | ${actionOwner(a.id)} | ${a.handled ? 'its module' : 'opening the view'} | ${a.confirmation} | ${a.safety} | ${context} | ${a.offline ? 'yes' : 'no'} | ${a.placements.join(', ')} | ${a.modes?.join(', ') ?? 'all'} |`);
  }
  const widgetOwner = owners(f => f.widgets);
  lines.push('', '## Widgets', '', 'Every registered widget, with the feature that owns it and its size limits in grid cells (columns × rows).', '',
    '| Widget | Module | Feature | Hosts | Minimum | Maximum | Resizable | Refresh | Offline | Reads |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const w of [...widgets].sort((x, y) => x.id.localeCompare(y.id))) {
    lines.push(`| \`${w.id}\` — ${cell(w.label)} | ${w.module} | ${widgetOwner(w.id)} | ${w.hosts.join(', ')} | ${w.size.min.join('×')} | ${w.size.max.join('×')} | ${w.resizable ? 'yes' : 'no'} | ${w.refresh} | ${w.offline ? 'yes' : 'no'}${w.needs ? ` (needs ${w.needs.replace(/_/g, ' ')})` : ''} | ${cell(w.data.join(', '))} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

const SCOPE_TEXT: Record<string, string> = {
  installation: 'whole app on this installation', device: 'this device only', workspace: 'current workspace', profile: 'current profile',
  presentation: 'this device, per layout', module: 'this device, per module layout',
};

export function controlText(s: SettingDefinition): string {
  const c = s.control;
  switch (c.kind) {
    case 'toggle': return 'switch (on or off)';
    case 'select': return `choice of ${c.options.map(o => o.label).join(', ')}`;
    case 'number': return `number ${c.min}–${c.max}${c.step && c.step !== 1 ? ` in steps of ${c.step}` : ''}${c.unit ? ` ${c.unit}` : ''}`;
    case 'text': return `text, at most ${c.maxLength} characters`;
    case 'time': return 'time of day (HH:MM)';
    case 'panel': return 'its own panel';
    default: return 'control';
  }
}

/** Checkpoint D: the reference of every centralized setting, generated from the settings registry. */
export function renderSettingsDoc(settings: readonly SettingDefinition[] = SETTINGS_REGISTRY): string {
  const categories = new Map<string, string>(CENTER_CATEGORIES.map(c => [c.id, c.title]));
  const order = (id: string) => { const i = CENTER_CATEGORIES.findIndex(c => c.id === id); return i < 0 ? CENTER_CATEGORIES.length : i; };
  const lines = [
    '# Settings Reference',
    '',
    '<!-- Generated by `npm run features -- doc --write` from src/core/registry/settingsRegistry.ts. Do not edit by hand; CI fails when it is stale. -->',
    '',
    `Every registered setting (${settings.length}) with its owner, Settings Center category, control and validation (valid values and units), default, scope, stored binding, permission, placements, default visibility and dependencies. A setting has one owner and one stored value wherever it is shown: the Settings Center and a module's page change the same field. Search in the Settings Center matches the label, the description and the search terms listed here.`,
    '',
    'Scope says which devices a value affects: "this device" values are never synchronized or restored onto another device. The default is the value a new installation reads; a reset returns a setting to it. Platforms and modes are listed with the owner where a setting is limited to them. Effects on existing and future records and per-setting limitations are documented with each module; complete per-setting user documentation and direct links from Settings to it belong to Prompts 2.4.1A9 (Help Center) and 2.4.1A10 (documentation).',
    '',
  ];
  const defaults = createDefaultSettings();
  const device = { id: 'device-prefs' } as DeviceLocalPrefs;
  const defaultText = (s: SettingDefinition): string => {
    if (!s.read) return '—';
    let value: unknown;
    try { value = s.read(defaults, device); } catch { return '—'; }
    if (value === undefined || value === null || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'on' : 'off';
    if (s.control.kind === 'select') return s.control.options.find(o => o.value === value)?.label ?? String(value);
    if (typeof value === 'number') return `${value}${s.control.kind === 'number' && s.control.unit ? ` ${s.control.unit}` : ''}`;
    if (typeof value === 'string') return value;
    return '—';
  };
  const groups = new Map<string, SettingDefinition[]>();
  for (const s of settings) groups.set(s.category, [...(groups.get(s.category) ?? []), s]);
  for (const [category, list] of [...groups].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))) {
    lines.push(`## ${categories.get(category) ?? category} (\`${category}\`)`, '', '| Setting | Owner | Control and validation | Default | Scope | Binding | Default visibility | Placements | Depends on | Search terms |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const s of [...list].sort((a, b) => a.id.localeCompare(b.id))) {
      const visibility = s.localExposure ? 'Settings Center; may be shown in its module' : 'Settings Center only';
      lines.push(`| \`${s.id}\` — ${cell(s.label)}: ${cell(s.description)} | ${s.module}${s.permission ? ' (owner only)' : ''}${s.platforms ? `; ${s.platforms.join(', ')}` : ''}${s.modes ? `; ${s.modes.join(', ')}` : ''} | ${cell(controlText(s))} | ${cell(defaultText(s))} | ${SCOPE_TEXT[s.scope] ?? s.scope} | ${(s.binding ?? []).map(b => `\`${b}\``).join(', ') || (s.inPanel ? `panel \`${s.inPanel}\`` : '—')} | ${visibility} | ${s.placements.join(', ') || '—'} | ${(s.dependsOn ?? []).map(d => `\`${d}\``).join(', ') || '—'} | ${cell(s.keywords.join(', '))} |`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export const GENERATED_DOCS = {
  'docs/development-program/FEATURE_REGISTRY.md': () => renderRegistryDoc(),
  'docs/development-program/SETTINGS_REFERENCE.md': () => renderSettingsDoc(),
  // Prompt 2.4.1A3
  'docs/development-program/BEHAVIOR_CONTRACTS.md': () => renderContractsDoc(ROOT),
  'docs/development-program/FEATURE_ADOPTION_PLAN.md': () => renderAdoptionPlanDoc(readAdoption() ?? { actions: [], settings: [], widgets: [] }),
  // Prompt 2.4.1A4: the registry digest the Layout Explorer reads (the application never imports the registry).
  [FEATURE_DIGEST_FILE]: () => renderFeatureDigest(),
} as const;

/** Generated documents whose committed copy differs from what the registries produce now. */
export function staleDocs(root = ROOT): string[] {
  return Object.entries(GENERATED_DOCS).filter(([file, render]) => {
    const full = path.join(root, file);
    return !fs.existsSync(full) || fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n') !== render();
  }).map(([file]) => file);
}

// ── scaffolding (Checkpoint M) ───────────────────────────────────────────────────────────────────────────────────────

export function scaffold({ id, owner, title }: { id: string; owner: string; title: string }) {
  if (!ID.test(id)) throw new Error(`${id} is not a namespaced stable ID (area.name).`);
  if (FEATURE_REGISTRY.some(f => f.id === id)) throw new Error(`${id} is already registered.`);
  const todo = (what: string) => `${SCAFFOLD}: ${what}`;
  const plan = (mode: string) => `      ${mode}: { kind: 'unavailable', where: '${todo(`where a person finds it in ${mode}`)}', justification: '${todo('replace with the real disposition and evidence')}' },`;
  const entry = [
    '  {',
    `    id: '${id}',`,
    `    title: '${title.replace(/'/g, '’')}',`,
    `    summary: '${todo('one sentence a person would understand')}',`,
    `    owner: '${owner}',`,
    "    introduced: '0.0.0', lastModified: '0.0.0', revision: 1, status: 'planned',",
    `    capabilities: [{ key: 'todo', text: '${todo('what a person can do or rely on')}', unverified: '${todo('the contract that verifies it')}' }],`,
    `    views: [${'/* SCAFFOLD: the views it lives in */'}],`,
    "    platforms: { android: 'none', windows: 'none', web: 'none' },",
    '    presentations: {',
    ...LIVE_PRESENTATIONS.map(plan),
    '      ...futurePresentations,',
    '    },',
    "    offline: 'full', sync: 'synced', visibility: 'default',",
    `    accessibility: [{ key: 'todo', text: '${todo('labels, focus order, keyboard and controller access')}' }],`,
    "    verification: { tests: [], physical: 'pending' },",
    '    docs: [],',
    '  },',
  ].join('\n');
  const checklist = [
    `# ${title} (\`${id}\`) — new-feature checklist`,
    '',
    `<!-- ${SCAFFOLD}: generated by npm run features -- new. Every box stays open until it is true. -->`,
    '',
    '## Permanent workflow',
    '',
    ...[
      'Update its authoritative definition: the entry in `src/core/registry/featureRegistry.ts` (status `planned` until it works, honest status after).',
      'Identify affected modules (`owner`, `affects`) and declare the source files analysis cannot find (`sources`).',
      'Identify applicable presentations: a plan for all seven; Minimalist and Custom stay `future_dependency`.',
      'Register associated actions, settings, controls and widgets in their own registries before rendering them (templates below).',
      'Select appropriate integration locations per presentation (design plan below); never force identical controls on every mode.',
      'Implement actual functionality once, in the owning module; every placement calls `executeAction` or the setting’s writer.',
      'Preserve existing features: run `npm run features -- impact`, the affected tests, and `npm run policy:gate -- --mode report`.',
      'Verify design integrity: the layout’s design contract, the interaction audit for new or changed views, accessibility (labels, focus order, keyboard, controller, screen reader).',
      'Update Layout Explorer: the presentation registry’s comparison entries if the module’s availability changes.',
      'Update user-facing documentation, then regenerate `npm run features -- doc --write`.',
      'Pass mandatory release gates; set `implemented_verified` only with tests and runtime access in each live presentation, and leave physical-device acceptance pending for the owner.',
    ].map((step, i) => `- [ ] ${i + 1}. ${step}`),
    '',
    '## Design integration plan',
    '',
    '| Presentation | Disposition | Where a person finds it | Evidence |',
    '| --- | --- | --- | --- |',
    ...LIVE_PRESENTATIONS.map(mode => `| ${mode} | ${todo('disposition')} | ${todo('location')} | ${todo('test or audit:<view>')} |`),
    '| minimalist | future dependency | Prompt 2.5 | — |',
    '| custom | future dependency | Prompt 2.6 | — |',
    '',
    '## Migration requirements',
    '',
    `${todo('records and preferences it reads or writes, how data from earlier versions keeps working, and the migration test')}`,
    '',
    '## User documentation',
    '',
    `${todo('what it does, where to find it in each mode, its settings and limits')}`,
    '',
    '## Registration templates',
    '',
    '```ts',
    `// actionRegistry.ts — ${SCAFFOLD}`,
    `command('${owner}', '${id}', '${title.replace(/'/g, '’')}', /* view */ '${SCAFFOLD}', /* icon */ '${SCAFFOLD}', '${todo('description')}'),`,
    `// settingsRegistry.ts — ${SCAFFOLD}: use the helper that matches the stored field (mp, app, cal or panelSetting)`,
    `// widgetRegistry.ts — ${SCAFFOLD}: w('<id>', '${owner}', '<label>', '<description>', [<data>], [<hosts>], '<refresh>', '<empty state>')`,
    '```',
    '',
  ].join('\n');
  const test = [
    `// ${SCAFFOLD}: generated for ${id}. Replace every todo with a real test before the feature leaves \`planned\`.`,
    "import { describe, it } from 'vitest';",
    '',
    `describe('${id}', () => {`,
    "  it.todo('performs the business operation once, in the owning module');",
    ...LIVE_PRESENTATIONS.map(mode => `  it.todo('is reached in the ${mode} presentation');`),
    "  it.todo('negative control: refuses what it must refuse');",
    "  it.todo('keeps earlier data working (migration)');",
    '});',
    '',
  ].join('\n');
  return { entry, checklist, test };
}

// ── command line ─────────────────────────────────────────────────────────────────────────────────────────────────────

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command = 'check', ...rest] = process.argv.slice(2);
  const opt = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
  const flag = (name: string) => rest.includes(`--${name}`);
  let exit = 0;
  if (command === 'check') {
    const problems = validateFeatures();
    for (const p of problems) console.log(`FAIL ${p}`);
    const stale = staleDocs();
    for (const file of stale) console.log(`FAIL ${file} is stale: run npm run features -- doc --write`);
    const adoption = adoptionProblems();
    for (const p of adoption) console.log(`FAIL ${p}`);
    // Prompt 2.4.1A3 (Checkpoints H, J and K)
    const files = scanTests(ROOT);
    const behavior = [
      ...statementProblems(FEATURE_REGISTRY),
      ...contractProblems({ root: ROOT, files }),
      ...integrityProblems(FEATURE_REGISTRY, ROOT),
      ...adoptionPlan(readAdoption() ?? { actions: [], settings: [], widgets: [] }).problems,
    ];
    // Prompt 2.4.1A5 (Checkpoint AE): classification for every feature, an integration review for new or changed ones.
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
    const baseline = baselineRevisions(ROOT);
    const changed = baseline ? changedFeatures(FEATURE_REGISTRY, baseline) : new Set<string>();
    behavior.push(...integrationReviewProblems(FEATURE_REGISTRY, { changed, version, designContracts: new Set(MODULE_DESIGN_CONTRACTS.map(c => c.id)) }));
    // Prompt 2.4.1A11 (OWNER-847–877): every new or changed feature declares its shared-architecture dimensions.
    behavior.push(...architectureProblems(FEATURE_REGISTRY, { changed, root: ROOT }));
    console.log(`Integration review: ${changed.size} feature(s) new or changed since the ${baseline?.version ?? 'no'} baseline${changed.size ? ` (${[...changed].join(', ')})` : ''}.`);
    for (const p of behavior) console.log(`FAIL ${p}`);
    const c = coverage();
    const total = problems.length + stale.length + adoption.length + behavior.length;
    const tagged = BEHAVIOR_CONTRACTS.reduce((sum, contract) => sum + taggedTests(files, contract.id).length, 0);
    console.log(`${BEHAVIOR_CONTRACTS.length} behavioral contracts, ${tagged} tagged tests, ${BEHAVIOR_CONTRACTS.reduce((s, x) => s + x.mutants.length, 0)} controlled mutants.`);
    console.log(`${c.features} features (${Object.entries(c.byStatus).map(([s, n]) => `${n} ${s}`).join(', ')}); not yet registered: ${c.actions.unclaimed.length} actions, ${c.settings.unclaimed.length} settings, ${c.widgets.unclaimed.length} widgets; ${total} problem(s).`);
    exit = total ? 1 : 0;
  } else if (command === 'adoption') {
    const next = currentAdoption();
    if (flag('write')) {
      const old = readAdoption();
      const grew = old ? (['actions', 'settings', 'widgets'] as const).flatMap(k => next[k].filter(id => !old[k].includes(id))) : [];
      if (grew.length) throw new Error(`Refusing to add ${grew.join(', ')} to the baseline: register them as features instead.`);
      fs.writeFileSync(path.join(ROOT, ADOPTION_BASELINE), `${JSON.stringify(next, null, 1)}\n`);
      console.log(`Wrote ${ADOPTION_BASELINE}`);
    } else console.log(JSON.stringify(next, null, 1));
  } else if (command === 'doc') {
    for (const [file, render] of Object.entries(GENERATED_DOCS)) {
      const full = path.join(ROOT, file);
      if (flag('write')) { fs.writeFileSync(full, render()); console.log(`Wrote ${file}`); }
    }
    if (!flag('write')) { const stale = staleDocs(); for (const f of stale) console.log(`STALE ${f}`); exit = stale.length ? 1 : 0; if (!stale.length) console.log('Generated documents are current.'); }
  } else if (command === 'impact') {
    const base = opt('base') ?? 'HEAD';
    const files = opt('files')?.split(',').filter(Boolean)
      ?? [...new Set([...git('diff', '--name-only', base).split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')].filter(Boolean))];
    let previous: string | null = null;
    try { previous = git('show', `${base}:src/core/registry/featureRegistry.ts`); } catch { previous = null; }
    const changedFeatureIds = changedFeatureEntries(previous, fs.readFileSync(path.join(ROOT, 'src/core/registry/featureRegistry.ts'), 'utf8'));
    const { impacts, unmapped } = impactOf(files, { changedFeatureIds });
    if (flag('json')) console.log(JSON.stringify({ base, files, impacts, unmapped }, null, 1));
    else {
      console.log(`${files.length} changed file(s) against ${base}; ${impacts.length} feature(s) affected.`);
      for (const i of impacts) {
        const list = (label: string, items: readonly string[]) => (items.length ? `\n  ${label}: ${items.join(', ')}` : '');
        console.log(`\n${i.feature}\n  because: ${i.reasons.join('; ')}${list('modules', i.modules)}${list('views', i.views)}\n  check in: ${i.presentations.join(', ')}`
          + `${list('actions', i.actions)}${list('settings', i.settings)}${list('widgets', i.widgets)}${list('records', i.records)}${list('permissions', i.permissions)}\n  sync: ${i.sync}`
          + `${list('migration', i.migration)}${list('design contracts', i.design)}\n  tests: ${i.tests.join(', ') || '—'}\n  audits: ${i.audits.join(', ') || '—'}\n  documents: ${i.docs.join(', ') || '—'}`);
      }
      if (unmapped.length) console.log(`\nNot linked to any registered feature (${unmapped.length}); declare a feature's sources where a change matters:\n  ${unmapped.join('\n  ')}`);
    }
  } else if (command === 'report') {
    console.log(JSON.stringify(coverage(), null, 1));
  } else if (command === 'access') {
    const file = opt('audit');
    if (!file) throw new Error('Pass --audit <interaction-audit-report.json>.');
    const rows = runtimeAccess(JSON.parse(fs.readFileSync(file, 'utf8')));
    for (const r of rows) console.log(`${r.reached ? 'reached ' : r.detail === 'not run in this report' ? 'not run ' : 'MISSING '} ${r.feature} ${r.mode} ${r.evidence} ${r.configs.join(',')}`);
    exit = rows.some(r => !r.reached && r.detail !== 'not run in this report') ? 1 : 0;
  } else if (command === 'new') {
    const id = opt('id'); const owner = opt('owner'); const title = opt('title');
    if (!id || !owner || !title) throw new Error('Pass --id <area.name> --owner <module> --title "<title>".');
    const out = scaffold({ id, owner, title });
    if (flag('write')) {
      const doc = path.join(ROOT, 'docs/development-program/features', `${id}.md`);
      const test = path.join(ROOT, 'tests', `feature.${id}.test.ts`);
      fs.mkdirSync(path.dirname(doc), { recursive: true });
      for (const [file, text] of [[doc, out.checklist], [test, out.test]] as const) {
        if (fs.existsSync(file)) throw new Error(`${path.relative(ROOT, file)} exists; nothing was overwritten.`);
        fs.writeFileSync(file, text);
        console.log(`Wrote ${path.relative(ROOT, file)}`);
      }
    }
    console.log(`\nAdd to FEATURE_REGISTRY (status stays planned until every ${SCAFFOLD} placeholder is replaced):\n\n${out.entry}`);
  } else if (command === 'contracts') {
    // Prompt 2.4.1A3: every contract with its tagged tests, assertions and mutants.
    const files = scanTests(ROOT);
    for (const contract of BEHAVIOR_CONTRACTS) {
      const tests = taggedTests(files, contract.id);
      console.log(`${contract.id} (${contract.feature}): ${tests.length} tagged tests, ${tests.reduce((s, t) => s + t.assertions, 0)} assertions, ${contract.mutants.length} mutants; categories ${contract.categories.join(', ')}`);
    }
  } else if (command === 'plan') {
    const baseline = readAdoption() ?? { actions: [], settings: [], widgets: [] };
    const { problems } = adoptionPlan(baseline);
    const file = 'docs/development-program/FEATURE_ADOPTION_PLAN.md';
    if (flag('write')) { fs.writeFileSync(path.join(ROOT, file), renderAdoptionPlanDoc(baseline)); console.log(`Wrote ${file}`); } else console.log(renderAdoptionPlanDoc(baseline));
    for (const p of problems) console.log(`FAIL ${p}`);
    exit = problems.length ? 1 : 0;
  } else if (command === 'mutate') {
    const { runMutations } = await import('../policy/mutation-run');
    const { clean, results } = await runMutations({ contract: opt('contract'), mutant: opt('mutant'), jobs: opt('jobs') ? Number(opt('jobs')) : undefined });
    console.log(`Clean baseline: ${clean.problems.length ? 'FAILED' : 'every tagged test passes'} (${clean.seconds} s)`);
    for (const p of clean.problems) console.log(`FAIL ${p}`);
    for (const r of results) console.log(`${r.outcome === 'killed' ? 'killed     ' : r.outcome === 'survived' ? 'SURVIVED   ' : 'NOT APPLIED'} ${r.contract} ${r.mutant} (${r.kind}, ${r.seconds} s): ${r.detail}`);
    if (opt('json')) fs.writeFileSync(opt('json')!, `${JSON.stringify({ clean, results }, null, 1)}\n`);
    const bad = clean.problems.length + results.filter(r => r.outcome !== 'killed').length;
    console.log(`${results.filter(r => r.outcome === 'killed').length} of ${results.length} mutants killed; ${bad} problem(s).`);
    exit = bad ? 1 : 0;
  } else if (command === 'preserve' || command === 'classify') {
    // Compare this tree with a recorded baseline using the gate's rules (the candidate's copy: the policy gate itself
    // always uses the trusted copy of the last Verified release).
    // @ts-expect-error plain ESM module without types
    const gate = await import('../policy/capability-gate.mjs') as { compareCapabilities: (a: unknown, b: unknown, o: unknown) => ReturnType<Parameters<typeof classifyChanges>[2]> & { failures: string[] } };
    const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/baselines/index.json'), 'utf8')) as { baselines: { version: string; tag: string; manifest: string }[] };
    const base = opt('base');
    const entry = base ? index.baselines.find(e => e.tag === base || e.version === base) : index.baselines.at(-1);
    if (!entry) throw new Error(`No recorded baseline ${base}.`);
    const out = path.join(ROOT, 'node_modules', '.cache', 'planaday-policy', 'working-tree-manifest.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(ROOT, 'scripts/policy/capability-manifest.ts'), '--out', out], { cwd: ROOT, stdio: 'ignore' });
    const baselineManifest = JSON.parse(fs.readFileSync(path.join(ROOT, entry.manifest), 'utf8'));
    const current = JSON.parse(fs.readFileSync(out, 'utf8'));
    const behavioral = ['featureDetail', 'contracts', 'testProtection', 'safeguards'].filter(c => baselineManifest[c] !== undefined);
    console.log(`Against the ${entry.version} baseline (${entry.tag}); behavioral categories compared: ${behavioral.join(', ') || 'none (the baseline predates 5.1.11, so only IDs are compared)'}.`);
    if (command === 'classify') {
      for (const row of classifyChanges(baselineManifest, current, gate.compareCapabilities)) console.log(`${row.kind.padEnd(11)} ${row.what}`);
    } else {
      const result = gate.compareCapabilities(baselineManifest, current, { label: `against ${entry.version}` });
      for (const f of result.failures) console.log(`FAIL ${f}`);
      console.log(`${result.failures.length} failure(s); ${result.changed.length} changed and ${result.added.length} added for review.`);
      exit = result.failures.length ? 1 : 0;
    }
  } else {
    console.error('Usage: feature-tools.ts check | doc [--write] | impact [--base <ref>] [--files a,b] [--json] | report | adoption [--write] | access --audit <file> | new --id <id> --owner <module> --title <title> [--write] | contracts | plan [--write] | mutate [--contract <id>] [--mutant <id>] [--jobs <n>] [--json <file>] | preserve [--base <tag>] | classify [--base <tag>]');
    exit = 2;
  }
  process.exit(exit);
}
