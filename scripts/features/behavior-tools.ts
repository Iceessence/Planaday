// Prompt 2.4.1A3 (Checkpoints H, J and K): behavioral preservation checks over the feature registry, the behavioral
// contract registry and the test suite. Build-time only; `npm run features -- check` runs them, and the commands below
// expose them on their own.
//
//   npm run features -- contracts                 every contract with its tagged tests, assertions and mutants
//   npm run features -- preserve [--base <ref>]   compare this tree's capability manifest with a recorded baseline
//                                                 (default: the newest) using the gate's behavioral rules
//   npm run features -- classify [--base <ref>]   classify the changes against that baseline (Checkpoint I)
//   npm run features -- plan [--write]            the feature adoption plan (FEATURE_ADOPTION_PLAN.md)
//   npm run features -- mutate [--contract <id>] [--mutant <id>] [--jobs <n>]   run the controlled mutations
//
// What these checks can and cannot see is documented in docs/development-program/BEHAVIOR_PRESERVATION.md. They find a
// contract whose tests no longer run, assert or catch their mutants; they do not prove that behavior nothing tests is
// still present.
import fs from 'node:fs';
import path from 'node:path';
import { BEHAVIOR_CONTRACTS, CONTRACT_CATEGORIES, type BehaviorContract, type ContractCategory } from '../../src/core/registry/behaviorContracts';
import { FEATURE_REGISTRY, FEATURE_STATUSES, type FeatureDefinition } from '../../src/core/registry/featureRegistry';
import { ACTION_REGISTRY } from '../../src/core/registry/actionRegistry';
import { SETTINGS_REGISTRY } from '../../src/core/registry/settingsRegistry';
import { WIDGET_REGISTRY } from '../../src/core/registry/widgetRegistry';
import { MODULE_SURFACES } from '../../src/core/registry/moduleSurfaces';
import { LAYOUT_MODULES } from '../../src/core/layout/layoutModules';
import { BUILTIN_LAYOUT_PROFILES, DEFAULT_COMPUTER_STATE, DEFAULT_GAME_MENU_STATE, PRESETS } from '../../src/core/layout/layoutPrefs';
import { PRESENTATION_MODES } from '../../src/core/presentationMode';
import { PHONE_MODULE_MATRIX } from '../../src/core/phoneModeMatrix';
import { hasModuleFacts } from '../../src/core/registry/presentationRegistry';
import { scanTestSource, type ScannedTestFile } from '../policy/capability-manifest';

const KEY = /^[a-z][A-Za-z0-9]*$/;
const CONTRACT_ID = /^[a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)+$/;
const normalizedFile = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const occurrences = (text: string, find: string) => text.split(find).length - 1;

/** Every test file, scanned (the same scanner the capability manifest uses). */
export function scanTests(root: string): ScannedTestFile[] {
  const dir = path.join(root, 'tests');
  const out: ScannedTestFile[] = [];
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.test\.tsx?$/.test(entry.name)) {
        const file = path.relative(root, full).split(path.sep).join('/');
        out.push(scanTestSource(file, normalizedFile(root, file)));
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

export interface TaggedTest { file: string; title: string; status: string; assertions: number; literalAssertions: number; categories: string[] }

/** The tests that carry a contract's tag, with the categories each tag names (behavior always). */
export function taggedTests(files: readonly ScannedTestFile[], contract: string): TaggedTest[] {
  return files.flatMap(file => file.tests.filter(test => test.tags.some(tag => tag.contract === contract)).map(test => ({
    file: file.file, title: test.title, status: test.status, assertions: test.assertions, literalAssertions: test.literalAssertions,
    categories: [...new Set(['behavior', ...test.tags.filter(tag => tag.contract === contract).flatMap(tag => tag.categories)])].sort(),
  })));
}

// ── Checkpoint H and K: contracts, statements and tagged tests ───────────────────────────────────────────────────────

export function statementProblems(features: readonly FeatureDefinition[]): string[] {
  const problems: string[] = [];
  for (const feature of features) {
    for (const kind of ['capabilities', 'accessibility'] as const) {
      const keys = new Set<string>();
      for (const statement of feature[kind]) {
        if (!KEY.test(statement.key)) problems.push(`${feature.id}: ${kind} key ${statement.key} is not a lower-camel-case key`);
        if (keys.has(statement.key)) problems.push(`${feature.id}: duplicate ${kind} key ${statement.key}`);
        keys.add(statement.key);
        if (!statement.text.trim()) problems.push(`${feature.id}#${statement.key}: says nothing`);
        if (statement.unverified !== undefined && !statement.unverified.trim()) problems.push(`${feature.id}#${statement.key}: an unverified claim must say why and where it will be verified`);
      }
    }
    if (!feature.accessibility.length && FEATURE_STATUSES[feature.status]?.delivered) problems.push(`${feature.id}: a delivered feature states no accessibility guarantee`);
  }
  return problems;
}

export function contractProblems({ root, features = FEATURE_REGISTRY, contracts = BEHAVIOR_CONTRACTS, files = scanTests(root) }: {
  root: string; features?: readonly FeatureDefinition[]; contracts?: readonly BehaviorContract[]; files?: readonly ScannedTestFile[];
}): string[] {
  const problems: string[] = [];
  const featureById = new Map(features.map(f => [f.id, f]));
  const contractIds = new Set<string>();
  const mutantIds = new Set<string>();
  const categories = new Set<string>(CONTRACT_CATEGORIES);
  const exists = (file: string) => fs.existsSync(path.join(root, file));

  for (const contract of contracts) {
    const say = (text: string) => problems.push(`contract ${contract.id}: ${text}`);
    if (!CONTRACT_ID.test(contract.id)) say('the ID is not a namespaced stable ID');
    if (contractIds.has(contract.id)) say('duplicate contract ID');
    contractIds.add(contract.id);
    const feature = featureById.get(contract.feature);
    if (!feature) { say(`unknown feature ${contract.feature}`); continue; }
    for (const field of ['title', 'purpose', 'oracle'] as const) if (!contract[field]?.trim()) say(`has no ${field}`);
    for (const field of ['preconditions', 'actions', 'expected'] as const) if (!contract[field].length) say(`lists no ${field}`);
    if (!contract.platforms.length) say('names no platform');
    for (const category of contract.categories) if (!categories.has(category)) say(`unknown category ${category}`);
    if (!contract.categories.includes('behavior')) say('every contract verifies behavior');
    const keys = new Set(feature.capabilities.map(c => c.key));
    if (!contract.covers.length) say('covers no capability of its feature');
    for (const key of contract.covers) if (!keys.has(key)) say(`covers ${key}, which ${feature.id} does not state`);
    for (const file of [...contract.subjects, ...contract.tests]) if (!exists(file)) say(`${file} does not exist`);
    for (const file of contract.tests) if (!feature.verification.tests.includes(file)) say(`${file} verifies it but is not among ${feature.id}'s verification tests`);
    if (/\b(approximately|should probably|TODO|SCAFFOLD)\b/.test(contract.oracle)) say('the oracle must name independent evidence, not an intention');
    // A contract's own implementation is never the oracle: its expected values come from requirements or independent computation.
    if (contract.subjects.some(subject => contract.oracle.includes(subject))) say('the oracle names a subject file; expected results must come from evidence independent of the implementation');

    // Tagged tests: they exist, run, assert, cover each category and live in the listed files.
    const tagged = taggedTests(files, contract.id);
    const live = tagged.filter(t => t.status === 'run' || t.status === 'conditional');
    if (!live.length) say('no running test carries its tag');
    for (const t of tagged) {
      if (t.status === 'skip' || t.status === 'todo') say(`${t.file} › ${t.title} is tagged but does not run (${t.status})`);
      if (t.status === 'only') say(`${t.file} › ${t.title} is focused (.only), which skips every other test`);
      if (t.assertions === 0) say(`${t.file} › ${t.title} asserts nothing`);
      else if (t.assertions === t.literalAssertions) say(`${t.file} › ${t.title} asserts only literals, so it can never fail`);
      if (!contract.tests.includes(t.file)) say(`${t.file} holds a tagged test but is not listed in the contract's tests`);
    }
    for (const file of contract.tests) if (!tagged.some(t => t.file === file)) say(`${file} is listed but holds no test tagged [contract:${contract.id}]`);
    for (const category of contract.categories) if (!live.some(t => t.categories.includes(category))) say(`no running tagged test covers the ${category} category`);
    for (const t of live) for (const category of t.categories) if (!contract.categories.includes(category as ContractCategory)) say(`${t.file} › ${t.title} claims ${category}, which the contract does not declare`);
    // Mocks that replace the behavior under test (Checkpoint K, mocks bypassing behavior).
    for (const file of new Set(tagged.map(t => t.file))) {
      const mocks = files.find(f => f.file === file)?.mocks ?? [];
      for (const subject of contract.subjects) {
        const module = subject.replace(/\.(tsx?|mjs|js)$/, '');
        if (mocks.includes(module)) say(`${file} mocks ${subject}, the implementation the contract verifies`);
      }
    }
    // Mutants: unique, applicable exactly once, and each simulates a stated degradation.
    if (!contract.mutants.length) say('has no controlled mutant (negative control)');
    for (const mutant of contract.mutants) {
      if (mutantIds.has(mutant.id)) say(`duplicate mutant ID ${mutant.id}`);
      mutantIds.add(mutant.id);
      if (!mutant.simulates.trim()) say(`mutant ${mutant.id} does not say what it simulates`);
      if (!contract.subjects.includes(mutant.file)) say(`mutant ${mutant.id} changes ${mutant.file}, which is not one of the contract's subjects`);
      if (!exists(mutant.file)) { say(`mutant ${mutant.id}: ${mutant.file} does not exist`); continue; }
      const text = normalizedFile(root, mutant.file);
      for (const edit of mutant.edits) {
        const n = occurrences(text, edit.find);
        if (n !== 1) say(`mutant ${mutant.id}: the text it replaces occurs ${n} times in ${mutant.file} (must be exactly once; the source changed)`);
        if (edit.find === edit.replace) say(`mutant ${mutant.id}: an edit changes nothing`);
      }
    }
  }

  // Tags naming unknown contracts or categories.
  for (const file of files) {
    for (const test of file.tests) {
      for (const tag of test.tags) {
        if (!contractIds.has(tag.contract)) problems.push(`${file.file} › ${test.title}: [contract:${tag.contract}] names no registered contract`);
        for (const category of tag.categories) if (!categories.has(category)) problems.push(`${file.file} › ${test.title}: unknown contract category ${category}`);
      }
    }
  }

  // Checkpoint J: every delivered feature has a contract, and every capability is verified or says why not.
  for (const feature of features) {
    const delivered = FEATURE_STATUSES[feature.status]?.delivered;
    const own = contracts.filter(c => c.feature === feature.id);
    if (delivered && !own.length) problems.push(`${feature.id}: a delivered feature has no behavioral contract (a registry entry alone is not evidence)`);
    for (const statement of feature.capabilities) {
      const covered = own.some(c => c.covers.includes(statement.key));
      if (delivered && !covered && statement.unverified === undefined) problems.push(`${feature.id}#${statement.key}: no contract verifies it; add one or state why it is unverified`);
      if (covered && statement.unverified !== undefined) problems.push(`${feature.id}#${statement.key}: a contract verifies it, so it is no longer unverified`);
    }
  }
  return problems;
}

// ── Checkpoint J: integrity across registries, layouts and Layout Explorer ────────────────────────────────────────────

export function integrityProblems(features: readonly FeatureDefinition[] = FEATURE_REGISTRY, root?: string): string[] {
  const problems: string[] = [];
  const modules = new Set(LAYOUT_MODULES.map(m => m.id as string));
  const views = new Set(Object.keys(PHONE_MODULE_MATRIX));
  const actions = new Set(ACTION_REGISTRY.map(a => a.id));
  const widgets = new Set(WIDGET_REGISTRY.map(w => w.id));
  const modes = new Map(PRESENTATION_MODES.map(m => [m.id as string, m.status as string]));
  const presets = new Set(PRESETS.map(p => p.id as string));

  // One ID names one thing across the registries. A feature may carry the ID of the one action it is built around and
  // claims (tasks.create, registered in 5.1.10 before this rule): renaming a published feature ID would be a removal.
  const claimsOwnAction = new Set(features.filter(f => (f.actions ?? []).includes(f.id)).map(f => f.id));
  const seen = new Map<string, string>();
  for (const [kind, ids] of [['feature', features.map(f => f.id)], ['action', [...actions]], ['setting', SETTINGS_REGISTRY.map(s => s.id)],
    ['widget', [...widgets]], ['surface', MODULE_SURFACES.map(s => s.id)], ['contract', BEHAVIOR_CONTRACTS.map(c => c.id)]] as const) {
    for (const id of ids) {
      const other = seen.get(id);
      if (other && other !== kind && !(claimsOwnAction.has(id) && new Set([other, kind]).has('feature') && new Set([other, kind]).has('action'))) problems.push(`${id} is both a ${other} and a ${kind}; one ID names one thing`);
      else if (other === kind) problems.push(`${id} is registered twice as a ${kind}`);
      seen.set(id, kind);
    }
  }

  // Layout Explorer knows every owning module of a delivered feature.
  for (const feature of features) {
    if (feature.owner !== 'app' && FEATURE_STATUSES[feature.status]?.delivered && !hasModuleFacts(feature.owner)) {
      problems.push(`${feature.id}: Layout Explorer has no facts for ${feature.owner} (update presentationRegistry.ts)`);
    }
    // Stored records need a migration statement: how data from earlier versions keeps working.
    if (feature.records?.length && FEATURE_STATUSES[feature.status]?.delivered && !feature.migration?.length) {
      problems.push(`${feature.id}: stores records but states no migration`);
    }
    for (const file of feature.sources ?? []) {
      if (!root || !FEATURE_STATUSES[feature.status]?.delivered) continue;
      const full = path.join(root, file);
      if (!fs.existsSync(full)) continue;
      // Placeholder features: a delivered feature's own sources never ship placeholder text to people.
      const text = fs.readFileSync(full, 'utf8');
      for (const m of text.matchAll(/['"`>]\s*(Coming soon|Not (?:yet )?implemented|Lorem ipsum|TODO: implement)\b/gi)) {
        problems.push(`${feature.id}: ${file} shows "${m[1]}" to people, but the feature claims ${feature.status}`);
      }
    }
  }

  // Saved layouts and defaults reference real modules, modes, presets, views, actions and widgets.
  const delivered = (mode: string | undefined) => !mode || modes.get(mode) === 'delivered';
  for (const profile of BUILTIN_LAYOUT_PROFILES) {
    if (!delivered(profile.defaultMode)) problems.push(`layout profile ${profile.id}: default mode ${profile.defaultMode} is not delivered`);
    for (const [module, mode] of Object.entries(profile.moduleOverrides)) {
      if (!modules.has(module)) problems.push(`layout profile ${profile.id}: unknown module ${module}`);
      if (!delivered(mode)) problems.push(`layout profile ${profile.id}: ${module} uses ${mode}, which is not delivered`);
    }
    for (const [key, customization] of Object.entries(profile.customizations)) {
      const [module, mode] = key.split('::');
      if (!modules.has(module)) problems.push(`layout profile ${profile.id}: customization for unknown module ${module}`);
      if (!delivered(mode)) problems.push(`layout profile ${profile.id}: customization for ${mode}, which is not delivered`);
      if (customization.preset && !presets.has(customization.preset)) problems.push(`layout profile ${profile.id}: unknown preset ${customization.preset}`);
    }
  }
  for (const view of DEFAULT_COMPUTER_STATE.pinned) if (!views.has(view)) problems.push(`Computer default: pinned view ${view} does not exist`);
  if (DEFAULT_COMPUTER_STATE.inspectorWidget && !widgets.has(DEFAULT_COMPUTER_STATE.inspectorWidget) && !views.has(DEFAULT_COMPUTER_STATE.inspectorWidget)) {
    problems.push(`Computer default: inspector ${DEFAULT_COMPUTER_STATE.inspectorWidget} is neither a widget nor a view`);
  }
  for (const id of DEFAULT_GAME_MENU_STATE.favorites) if (!views.has(id) && !modules.has(id)) problems.push(`Game Menu default: favorite ${id} is neither a view nor a module`);
  for (const id of DEFAULT_GAME_MENU_STATE.quickActions) if (!actions.has(id)) problems.push(`Game Menu default: quick action ${id} is not a registered action`);
  return problems;
}

// ── generated documentation ──────────────────────────────────────────────────────────────────────────────────────────

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderContractsDoc(root: string, contracts: readonly BehaviorContract[] = BEHAVIOR_CONTRACTS, files: readonly ScannedTestFile[] = scanTests(root)): string {
  const lines = [
    '# Behavioral Contracts',
    '',
    '<!-- Generated by `npm run features -- doc --write` from src/core/registry/behaviorContracts.ts and the tagged tests. Do not edit by hand; CI fails when it is stale. -->',
    '',
    'What each registered feature must keep doing, the tests that show it, and the controlled mutations those tests must catch. A contract verifies the behavior it states; it does not establish that untested behavior is present. Tests are counted from their source (a test inside a loop counts once). See [Behavior preservation](BEHAVIOR_PRESERVATION.md).',
    '',
    '| Contract | Feature | Categories | Tagged tests | Assertions | Mutants | Platforms |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];
  const sorted = [...contracts].sort((a, b) => a.id.localeCompare(b.id));
  for (const c of sorted) {
    const tagged = taggedTests(files, c.id).filter(t => t.status === 'run' || t.status === 'conditional');
    lines.push(`| \`${c.id}\` | \`${c.feature}\` | ${c.categories.join(', ')} | ${tagged.length} | ${tagged.reduce((s, t) => s + t.assertions, 0)} | ${c.mutants.length} | ${c.platforms.join(', ')} |`);
  }
  lines.push('');
  for (const c of sorted) {
    lines.push(`## \`${c.id}\` — ${c.title}`, '', c.purpose, '');
    lines.push(`- **Feature:** \`${c.feature}\`; verifies ${c.covers.map(k => `\`${c.feature}#${k}\``).join(', ')}`);
    lines.push(`- **Preconditions:** ${c.preconditions.join(' ')}`);
    lines.push(`- **Actions:** ${c.actions.join(' ')}`);
    lines.push(`- **Expected:** ${c.expected.join(' ')}`);
    const optional = [['Persisted', c.persisted?.join(', ')], ['Integrity', c.integrity?.join(' ')], ['Side effects', c.sideEffects?.join(' ')], ['Failures', c.failures?.join(' ')],
      ['Undo', c.undo], ['Restart', c.restart], ['Offline', c.offline], ['Sync', c.sync], ['Permissions', c.permissions?.join(', ')], ['Depends on', c.dependencies?.map(d => `\`${d}\``).join(', ')]] as const;
    for (const [label, value] of optional) if (value) lines.push(`- **${label}:** ${value}`);
    lines.push(`- **Platforms:** ${c.platforms.join(', ')}; **presentations:** ${c.presentations === 'all' ? 'all live presentations' : c.presentations.join(', ')}`);
    lines.push(`- **Oracle:** ${c.oracle}`);
    lines.push(`- **Implementation (never mocked by its tests):** ${c.subjects.map(s => `\`${s}\``).join(', ')}`);
    for (const h of c.history) lines.push(`- **History ${h.release}:** ${h.change} ${h.reason}${h.replaced?.length ? ` Replaced ${h.replaced.join('; ')} by ${(h.by ?? []).join('; ')}.` : ''}${h.expectation ? ` Expected value changed from ${h.expectation.before} to ${h.expectation.after} (${h.expectation.evidence}).` : ''}`);
    lines.push('', '| Tagged test | Categories | Assertions |', '| --- | --- | --- |');
    for (const t of taggedTests(files, c.id)) lines.push(`| ${cell(`${t.file} › ${t.title}`)}${t.status === 'run' ? '' : ` (${t.status})`} | ${t.categories.join(', ')} | ${t.assertions} |`);
    lines.push('', '| Mutant | Kind | Simulates | File |', '| --- | --- | --- | --- |');
    for (const m of c.mutants) lines.push(`| \`${m.id}\` | ${m.kind} | ${cell(m.simulates)} | \`${m.file}\` |`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

// ── feature adoption plan (A3 section 8) ─────────────────────────────────────────────────────────────────────────────

export interface AdoptionStage { stage: string; version: string; title: string; modules: readonly string[] }

/**
 * The stage that registers each module's remaining actions, settings and widgets as features with contracts. Stages
 * follow the revised schedule (00_README_and_Updated_Schedule); modules are assigned by the stage's title and the
 * module's category. `app` holds the application-wide settings and actions, which the Settings stage adopts.
 */
export const ADOPTION_STAGES: readonly AdoptionStage[] = [
  { stage: '2.4.2', version: '5.1.20', title: 'Planning and productivity', modules: ['today', 'calendar', 'planner', 'task_calendar', 'tasks', 'projects', 'goals', 'habits', 'kanban', 'digital_planner'] },
  { stage: '2.4.3', version: '5.1.21', title: 'Household, Chores and kitchen', modules: ['chores', 'household', 'people', 'home_assets', 'pantry', 'shopping', 'meals', 'recipes'] },
  { stage: '2.4.4', version: '5.1.22', title: 'Music and Time Suite', modules: ['music', 'time_suite', 'countdown', 'events'] },
  { stage: '2.4.5', version: '5.1.23', title: 'Writing, notes and learning', modules: ['notes', 'thoughts', 'diary', 'book_writing', 'learning'] },
  { stage: '2.4.6', version: '5.1.24', title: 'Finance, Lab, Health and specialized modules', modules: ['finance', 'receipts', 'lab', 'health', 'reports', 'insights', 'history', 'travel'] },
  { stage: '2.4.7', version: '5.1.25', title: 'Connected modules, integrations, Files and Media', modules: ['shared', 'smart_home', 'automations', 'ai_assistant', 'files', 'media'] },
  { stage: '2.4.8', version: '5.1.26', title: 'Studios, utilities, dashboards, Settings and remaining modules', modules: ['spreadsheets', 'presentations', 'whiteboard', 'game_dev', 'code_studio', 'photo_studio', 'scanner', 'pdf_studio', 'calculator', 'home', 'quick_glance', 'all_in_one', 'spaces', 'rituals', 'custom_tab', 'settings', 'guide', 'trash', 'app'] },
];

export const ADOPTION_CRITERIA = [
  'Each remaining action, setting and widget of the module is claimed by a registered feature with an honest status and an integration plan for all seven presentations.',
  'Each delivered feature has at least one behavioral contract whose tagged tests run, assert, cover its declared categories and catch its controlled mutants (`npm run features -- mutate`).',
  'Each capability of those features is covered by a contract, or states why it is unverified and which later stage verifies it.',
  'The unregistered baseline shrinks accordingly (`npm run features -- adoption --write`) and never grows.',
];

export function adoptionPlan(baseline: { actions: string[]; settings: string[]; widgets: string[] }) {
  const owner = new Map<string, string>([...ACTION_REGISTRY, ...SETTINGS_REGISTRY, ...WIDGET_REGISTRY].map(x => [x.id, x.module as string]));
  const stageOf = new Map(ADOPTION_STAGES.flatMap(s => s.modules.map(m => [m, s] as const)));
  const rows: { module: string; stage: AdoptionStage | null; actions: string[]; settings: string[]; widgets: string[]; features: string[]; contracts: string[] }[] = [];
  const modules = new Set<string>();
  for (const kind of ['actions', 'settings', 'widgets'] as const) for (const id of baseline[kind]) modules.add(owner.get(id) ?? 'unknown');
  for (const module of [...modules].sort()) {
    const ownFeatures = FEATURE_REGISTRY.filter(f => f.owner === module).map(f => f.id);
    rows.push({
      module,
      stage: stageOf.get(module) ?? null,
      actions: baseline.actions.filter(id => owner.get(id) === module),
      settings: baseline.settings.filter(id => owner.get(id) === module),
      widgets: baseline.widgets.filter(id => owner.get(id) === module),
      features: ownFeatures,
      contracts: BEHAVIOR_CONTRACTS.filter(c => ownFeatures.includes(c.feature)).map(c => c.id),
    });
  }
  const problems = rows.filter(r => !r.stage).map(r => `adoption plan: ${r.module} has unregistered IDs but no assigned stage (no unowned indefinite deferral)`);
  const everyModule = new Set(ADOPTION_STAGES.flatMap(s => s.modules));
  for (const module of LAYOUT_MODULES.map(m => m.id as string)) if (!everyModule.has(module)) problems.push(`adoption plan: module ${module} is not assigned to an adoption stage`);
  return { rows, problems };
}

export function renderAdoptionPlanDoc(baseline: { actions: string[]; settings: string[]; widgets: string[] }): string {
  const { rows } = adoptionPlan(baseline);
  const total = baseline.actions.length + baseline.settings.length + baseline.widgets.length;
  const lines = [
    '# Feature Adoption Plan',
    '',
    '<!-- Generated by `npm run features -- plan --write` from scripts/features/unregistered-baseline.json and scripts/features/behavior-tools.ts. Do not edit by hand; CI fails when it is stale. -->',
    '',
    `Registered actions, settings and widgets that no feature claims yet: ${baseline.actions.length} actions, ${baseline.settings.length} settings and ${baseline.widgets.length} widgets (${total} in all), listed in \`scripts/features/unregistered-baseline.json\`. That baseline only shrinks: a new ID must belong to a feature, and an adopted one leaves it. Every module with remaining IDs is assigned to the stage of the revised schedule that redesigns it, so nothing is deferred without an owner. Stages are assigned by the stage title and the module category; the stage itself confirms its module list.`,
    '',
    '## Completion criteria for every stage',
    '',
    ...ADOPTION_CRITERIA.map((c, i) => `${i + 1}. ${c}`),
    '',
    '## Stages',
    '',
    '| Stage | Release | Area | Modules with remaining IDs | Remaining IDs |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const stage of ADOPTION_STAGES) {
    const own = rows.filter(r => r.stage?.stage === stage.stage);
    lines.push(`| ${stage.stage} | ${stage.version} | ${stage.title} | ${own.map(r => r.module).join(', ') || '—'} | ${own.reduce((s, r) => s + r.actions.length + r.settings.length + r.widgets.length, 0)} |`);
  }
  lines.push('', '## Modules', '', '| Module | Stage | Registered features | Contracts | Missing evidence: actions | settings | widgets |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const r of rows) {
    const list = (ids: string[]) => (ids.length ? ids.map(id => `\`${id}\``).join(', ') : '—');
    lines.push(`| ${r.module} | ${r.stage ? `${r.stage.stage} (${r.stage.version})` : '**unassigned**'} | ${list(r.features)} | ${list(r.contracts)} | ${list(r.actions)} | ${list(r.settings)} | ${list(r.widgets)} |`);
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

// ── Checkpoint I: change classification ──────────────────────────────────────────────────────────────────────────────

export type ChangeClass = 'addition' | 'expansion' | 'relocation' | 'degradation' | 'removal' | 'review';

/**
 * Classifies what changed between a baseline manifest and this tree's manifest. Additions, expansions, relocations,
 * degradations and removals are detected; every other changed definition is listed for review, where the developer
 * records it in the phase record as a bug fix, performance change, visual redesign, rename or behavior-preserving
 * replacement. A degradation or removal needs an authorized, classified retirement record (capability-gate.mjs
 * verifyRemovalRecord); a less capable replacement is never an equivalent one.
 */
export function classifyChanges(
  baseline: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  candidate: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  compare: (a: unknown, b: unknown, options: unknown) => { removed: { category: string; id: string }[]; changed: { category: string; id: string }[]; added: { category: string; id: string }[]; reductions?: { key: string; text: string }[] },
): { kind: ChangeClass; what: string }[] {
  const result = compare(baseline, candidate, { label: 'classify' });
  const rows: { kind: ChangeClass; what: string }[] = [];
  for (const r of result.removed) rows.push({ kind: 'removal', what: `${r.category} ${r.id}` });
  for (const r of result.reductions ?? []) rows.push({ kind: 'degradation', what: `${r.text} (${r.key})` });
  for (const a of result.added) rows.push({ kind: 'addition', what: `${a.category} ${a.id}` });
  // Expansions: more availability than before.
  const rank: Record<string, Record<string, number>> = { platform: { full: 2, partial: 1, none: 0 }, offline: { full: 2, read_only: 1, none: 0 }, sync: { synced: 2, device_only: 1, not_stored: 0 } };
  const before = new Map<string, Record<string, any>>((baseline.featureDetail ?? []).map((f: Record<string, any>) => [f.id, f])); // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const f of candidate.featureDetail ?? []) {
    const was = before.get(f.id);
    if (!was) continue;
    for (const p of Object.keys(f.platforms ?? {})) if ((rank.platform[f.platforms[p]] ?? 0) > (rank.platform[was.platforms?.[p]] ?? 0)) rows.push({ kind: 'expansion', what: `${f.id} on ${p}: ${was.platforms?.[p]} → ${f.platforms[p]}` });
    for (const [mode, kind] of Object.entries(f.presentations ?? {})) if (['unavailable', 'future_dependency'].includes(was.presentations?.[mode]) && !['unavailable', 'future_dependency'].includes(kind as string)) rows.push({ kind: 'expansion', what: `${f.id} reachable in ${mode} (${kind})` });
    if ((rank.offline[f.offline] ?? 0) > (rank.offline[was.offline] ?? 0)) rows.push({ kind: 'expansion', what: `${f.id} offline: ${was.offline} → ${f.offline}` });
    // Relocations: a claim that moved to another feature.
    for (const kind of ['actions', 'settings', 'widgets']) {
      for (const id of (was[kind] ?? []).filter((x: string) => !(f[kind] ?? []).includes(x))) {
        const owner = (candidate.featureDetail ?? []).find((g: Record<string, any>) => (g[kind] ?? []).includes(id)); // eslint-disable-line @typescript-eslint/no-explicit-any
        if (owner) rows.push({ kind: 'relocation', what: `${kind.slice(0, -1)} ${id}: ${f.id} → ${owner.id}` });
      }
    }
  }
  const seen = new Set(rows.map(r => r.what));
  for (const c of result.changed) {
    const what = `${c.category} ${c.id}`;
    if (!seen.has(what)) rows.push({ kind: 'review', what });
  }
  return rows;
}
