// Prompt 2.4.1A1 (Checkpoint G): the capability manifest of one source tree.
//
//   npx tsx scripts/policy/capability-manifest.ts [--root <dir>] [--commit <sha>] [--tag <tag>] [--out <file>]
//
// The manifest lists, by stable ID, everything the application registers: presentations, modules, routed views, actions,
// settings, widgets, module surfaces, Settings Center categories and containers, nested workflows, record types,
// database versions, platform identities and permissions, test files, CI workflows, critical workflows and authorized
// retirements. Each entry carries a short revision hash of its registry definition, so a comparison can tell a removed
// capability (a failure unless an authorized retirement covers it) from a changed one (reported for review).
//
// The output is deterministic (sorted, no timestamps): generating it again from the same source gives the same bytes,
// which is how a recorded baseline is checked against its tagged source (scripts/policy/baseline.mjs). It reads the
// registries by importing them, so `--root` must be a complete source tree with node_modules resolvable from it.
//
// Prompt 2.4.1A3 (Checkpoints H and K): when the source has the behavioral contract registry, the manifest also records
// each feature's keyed sub-capabilities and accessibility guarantees, its platform, presentation, offline and sync
// availability, the safeguards of every action, setting and widget, the contracts with their tagged tests, assertions
// and mutants, and the protection state of the test suite (skipped, focused and conditional tests, the test
// configuration, mocks). The test scanner lives in this file on purpose: the policy gate runs the trusted copy of it.
import 'fake-indexeddb/auto';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const root = path.resolve(option('root') ?? path.join(here, '..', '..'));

const sha256 = (text: string | Buffer) => crypto.createHash('sha256').update(text).digest('hex');
const normalized = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
/** Canonical JSON (sorted keys, functions dropped) so a revision depends only on the definition. */
function canonical(value: unknown): Json {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object') {
    const out: { [key: string]: Json } = {};
    for (const key of Object.keys(value as object).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (typeof item !== 'function' && item !== undefined) out[key] = canonical(item);
    }
    return out;
  }
  if (typeof value === 'function') return null;
  return value as Json;
}
const revision = (value: unknown) => sha256(JSON.stringify(canonical(value))).slice(0, 16);
const byId = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));

async function load(relative: string): Promise<Record<string, unknown> | null> {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) return null;
  return import(pathToFileURL(file).href) as Promise<Record<string, unknown>>;
}

function listFiles(dir: string, test: (name: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (current: string) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'private' || entry.name === 'node_modules') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full); else if (test(entry.name)) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(path.join(root, dir));
  return out.sort();
}

/** The string members of `export type <name> = | 'a' | 'b'` in a source file. */
function unionMembers(file: string, name: string): string[] {
  const source = normalized(path.join(root, file));
  const match = source.match(new RegExp(String.raw`export type ${name}\s*=([^;]+);`));
  return match ? [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort() : [];
}

// ── test scanner (Checkpoint K) ─────────────────────────────────────────────────────────────────────────────────────

export type TestStatus = 'run' | 'skip' | 'only' | 'todo' | 'conditional';
export interface ScannedTest {
  /** `describe › describe › test` titles. A title that is not a plain string is kept as its source text. */
  title: string;
  status: TestStatus;
  tags: { contract: string; categories: string[] }[];
  /** expect(…) and assert(…) calls written in the test body. */
  assertions: number;
  /** Assertions that compare literals only (`expect(true).toBe(true)`): they can never fail. */
  literalAssertions: number;
}
export interface ScannedTestFile { file: string; tests: ScannedTest[]; mocks: string[] }

const TAG = /\[contract:([a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)+)(?::([a-z_,]+))?\]/g;
const SUITES = new Set(['describe', 'suite']);
const TESTS = new Set(['it', 'test']);

/** The base name (`it`) and modifiers (`skip`, `only`, `todo`, `skipIf`, `runIf`, `each`…) of a test call's callee. */
function calleeParts(node: ts.Expression): { base: string; modifiers: string[] } | null {
  const modifiers: string[] = [];
  let current: ts.Expression = node;
  for (;;) {
    if (ts.isCallExpression(current)) current = current.expression;
    else if (ts.isPropertyAccessExpression(current)) { modifiers.unshift(current.name.text); current = current.expression; }
    else if (ts.isIdentifier(current)) return { base: current.text, modifiers };
    else return null;
  }
}

function titleText(node: ts.Node | undefined, source: ts.SourceFile): string {
  if (!node) return '';
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return node.getText(source);
}

function statusOf(modifiers: string[], inherited: TestStatus): TestStatus {
  if (inherited === 'skip' || modifiers.includes('skip')) return 'skip';
  if (modifiers.includes('todo')) return 'todo';
  if (inherited === 'only' || modifiers.includes('only')) return 'only';
  if (inherited === 'conditional' || modifiers.includes('skipIf') || modifiers.includes('runIf')) return 'conditional';
  return 'run';
}

const isLiteral = (node: ts.Node | undefined) => Boolean(node) && (ts.isStringLiteral(node!) || ts.isNumericLiteral(node!) || ts.isNoSubstitutionTemplateLiteral(node!)
  || node!.kind === ts.SyntaxKind.TrueKeyword || node!.kind === ts.SyntaxKind.FalseKeyword || node!.kind === ts.SyntaxKind.NullKeyword);

/** Counts assertions in a test body: calls of `expect`, `expect.*`, `assert` and `assert.*`. */
function countAssertions(body: ts.Node): { assertions: number; literalAssertions: number } {
  let assertions = 0;
  let literalAssertions = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) ? callee.expression.text : '';
      if ((name === 'expect' || name === 'assert') && !(ts.isPropertyAccessExpression(callee) && ['assertions', 'hasAssertions', 'extend', 'addSnapshotSerializer'].includes(callee.name.text))) {
        assertions += 1;
        // expect(<literal>).matcher(<literal>?) where the matcher call is the parent chain
        if (name === 'expect' && ts.isIdentifier(callee) && isLiteral(node.arguments[0])) {
          const matcher = node.parent && ts.isPropertyAccessExpression(node.parent) && node.parent.parent && ts.isCallExpression(node.parent.parent) ? node.parent.parent : null;
          if (!matcher || matcher.arguments.every(arg => isLiteral(arg))) literalAssertions += 1;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return { assertions, literalAssertions };
}

/** Scans one test file's source: every test with its title path, status, contract tags and assertion counts. */
export function scanTestSource(file: string, text: string): ScannedTestFile {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const tests: ScannedTest[] = [];
  const mocks = new Set<string>();
  const visit = (node: ts.Node, suites: string[], inherited: TestStatus) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      // vi.mock('…') / vi.doMock('…'): the module a test file replaces
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'vi'
        && (callee.name.text === 'mock' || callee.name.text === 'doMock') && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        const spec = node.arguments[0].text;
        mocks.add(spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)).replace(/\.(tsx?|mjs|js)$/, '') : spec);
      }
      const parts = calleeParts(callee);
      if (parts && (SUITES.has(parts.base) || TESTS.has(parts.base)) && !['mock', 'fn'].includes(parts.modifiers[0] ?? '')) {
        const status = statusOf(parts.modifiers, inherited);
        const title = titleText(node.arguments[0], source);
        const body = node.arguments.find(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg));
        if (SUITES.has(parts.base)) {
          if (body) ts.forEachChild(body, child => visit(child, [...suites, title], status));
          return;
        }
        const path_ = [...suites, title].join(' › ');
        const tags = [...path_.matchAll(TAG)].map(m => ({ contract: m[1], categories: (m[2] ?? '').split(',').filter(Boolean) }));
        tests.push({ title: path_, status, tags, ...(body ? countAssertions(body) : { assertions: 0, literalAssertions: 0 }) });
        return;
      }
    }
    ts.forEachChild(node, child => visit(child, suites, inherited));
  };
  visit(source, [], 'run');
  return { file, tests, mocks: [...mocks].sort() };
}

/** The Vitest configuration that decides which tests run: include, exclude, retry, timeouts and setup files. */
export function testConfiguration(rootDir: string): Record<string, Json> {
  const out: Record<string, Json> = {};
  const configFile = ['vite.config.ts', 'vite.config.mts', 'vite.config.js'].find(name => fs.existsSync(path.join(rootDir, name)));
  if (configFile) {
    const source = ts.createSourceFile(configFile, normalizedAt(rootDir, configFile), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'test' && ts.isObjectLiteralExpression(node.initializer)) {
        for (const prop of node.initializer.properties) {
          if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
          const value = prop.initializer;
          if (ts.isArrayLiteralExpression(value)) out[prop.name.text] = value.elements.map(e => (ts.isStringLiteral(e) ? e.text : e.getText(source)));
          else if (ts.isStringLiteral(value)) out[prop.name.text] = value.text;
          else if (ts.isNumericLiteral(value)) out[prop.name.text] = Number(value.text);
          else if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) out[prop.name.text] = value.kind === ts.SyntaxKind.TrueKeyword;
          else out[prop.name.text] = value.getText(source);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  return {
    file: configFile ?? null,
    ...out,
    script: pkg.scripts?.test ?? null,
    // A separate Vitest configuration or workspace would take precedence over vite.config.ts.
    overrides: fs.readdirSync(rootDir).filter(name => /^vitest\.(config|workspace)\./.test(name)).sort(),
  };
}

function normalizedAt(rootDir: string, file: string) {
  return fs.readFileSync(path.join(rootDir, file), 'utf8').replace(/\r\n/g, '\n');
}

const RANK = {
  platform: { full: 2, partial: 1, none: 0 } as Record<string, number>,
  offline: { full: 2, read_only: 1, none: 0 } as Record<string, number>,
  sync: { synced: 2, device_only: 1, not_stored: 0 } as Record<string, number>,
};
export { RANK as AVAILABILITY_RANK };

export async function capabilityManifest(): Promise<Record<string, Json>> {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(root, 'release/release-config.json'), 'utf8'));

  const presentation = await load('src/core/presentationMode.ts');
  const modulesSource = await load('src/core/layout/layoutModules.ts');
  const phone = await load('src/core/phoneModeMatrix.ts');
  const actions = await load('src/core/registry/actionRegistry.ts');
  const settings = await load('src/core/registry/settingsRegistry.ts');
  const widgets = await load('src/core/registry/widgetRegistry.ts');
  const surfaces = await load('src/core/registry/moduleSurfaces.ts');
  const center = await load('src/core/registry/settingsCenterCategories.ts');
  const placement = await load('src/core/layout/settingsPlacement.ts');
  // Prompt 2.4.1A2: the feature registry (absent before 5.1.10, so earlier baselines have no features).
  const featureSource = await load('src/core/registry/featureRegistry.ts');
  // Prompt 2.4.1A3: the behavioral contract registry (absent before 5.1.11, so earlier baselines have none of the
  // behavioral categories and regenerate byte-identically).
  const contractSource = await load('src/core/registry/behaviorContracts.ts');
  // Prompt 2.4.1A5: module design contracts and design-integrity rules (absent before 5.1.13, so earlier baselines have
  // neither category and regenerate byte-identically).
  const designSource = await load('src/core/registry/moduleDesignContracts.ts');
  const rulesSource = await load('src/core/registry/designRules.ts');
  const nested = await import(pathToFileURL(path.join(root, 'scripts/lib/nestedInventory.mjs')).href).catch(() => null);

  type Entry = { id: string; [key: string]: unknown };
  const list = (value: unknown) => (Array.isArray(value) ? (value as Entry[]) : []);

  const presentations = byId(list(presentation?.PRESENTATION_MODES).map(mode => ({ id: mode.id, status: String(mode.status), revision: revision(mode) })));
  const moduleEntries = list(modulesSource?.LAYOUT_MODULES);
  const actionEntries = list(actions?.ACTION_REGISTRY);
  const settingEntries = list(settings?.SETTINGS_REGISTRY);
  const widgetEntries = list(widgets?.WIDGET_REGISTRY);
  const surfaceEntries = list(surfaces?.MODULE_SURFACES);
  const matrix = (phone?.PHONE_MODULE_MATRIX ?? {}) as Record<string, Record<string, unknown>>;
  const nestedViews: { view: string; pieces: { id: string; kind: string }[] }[] = nested ? nested.nestedInventory(root) : [];
  const nestedByView = new Map(nestedViews.map(entry => [entry.view, entry.pieces.map(piece => piece.id).sort()]));

  const ofModule = (entries: Entry[], module: string) => entries.filter(entry => entry.module === module).map(entry => entry.id).sort();
  const modules = byId(moduleEntries.map(module => {
    const views = ((module.views as string[] | undefined) ?? []).slice().sort();
    return {
      id: module.id,
      revision: revision(module),
      views,
      actions: ofModule(actionEntries, module.id),
      settings: ofModule(settingEntries, module.id),
      widgets: ofModule(widgetEntries, module.id),
      surfaces: ofModule(surfaceEntries, module.id),
      nested: views.flatMap(view => nestedByView.get(view) ?? []).sort(),
    };
  }));

  const views = Object.keys(matrix).sort().map(id => ({ id, phone: String(matrix[id].presentation ?? ''), revision: revision(matrix[id]) }));

  const androidPermissions = new Set<string>(config.android?.requiredPermissions ?? []);
  const configureAndroid = path.join(root, 'scripts/configure-android.mjs');
  if (fs.existsSync(configureAndroid)) {
    // The `const permissions = [ 'INTERNET', … ]` list the manifest is configured from.
    const block = normalized(configureAndroid).match(/const permissions = \[([\s\S]*?)\]\.map\(/);
    for (const m of block?.[1].matchAll(/'([A-Z][A-Z0-9_]+)'/g) ?? []) androidPermissions.add(`android.permission.${m[1]}`);
  }
  for (const forbidden of config.android?.forbiddenPermissions ?? []) androidPermissions.delete(forbidden);

  const dbSource = fs.existsSync(path.join(root, 'src/core/db.ts')) ? normalized(path.join(root, 'src/core/db.ts')) : '';
  const databaseVersions = [...new Set([...dbSource.matchAll(/this\.version\((\d+)\)/g)].map(m => Number(m[1])))].sort((a, b) => a - b);

  const tests = listFiles('tests', name => /\.test\.tsx?$/.test(name)).map(file => ({ id: file, sha256: sha256(normalized(path.join(root, file))) }));
  const workflows = listFiles('.github/workflows', name => /\.ya?ml$/.test(name)).map(file => ({ id: file, sha256: sha256(normalized(path.join(root, file))) }));
  const readJson = (file: string) => (fs.existsSync(path.join(root, file)) ? JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) : null);
  const critical = readJson('release/policy/critical-workflows.json');
  const retirements = readJson('release/baselines/retirements.json');
  const quality = readJson('release/quality/workflows.json');

  return {
    format: 'planaday-capability-manifest',
    formatVersion: 1,
    release: { version: pkg.version, tag: option('tag') ?? null, sourceCommit: option('commit') ?? null },
    platforms: {
      android: {
        applicationId: config.android?.applicationId ?? null,
        minSdk: config.android?.minSdk ?? null,
        targetSdk: config.android?.targetSdk ?? null,
        permissions: [...androidPermissions].sort(),
        forbiddenPermissions: [...(config.android?.forbiddenPermissions ?? [])].sort(),
      },
      windows: { architecture: config.windows?.architecture ?? null, storageOrigin: config.windows?.storageOrigin ?? null },
      server: { image: config.server?.image ?? null, syncProtocolVersion: config.server?.syncProtocolVersion ?? null },
    },
    presentations,
    modules,
    views,
    actions: byId(actionEntries.map(entry => ({ id: entry.id, module: String(entry.module), revision: revision(entry) }))),
    settings: byId(settingEntries.map(entry => ({ id: entry.id, module: String(entry.module), scope: String(entry.scope ?? ''), revision: revision(entry) }))),
    widgets: byId(widgetEntries.map(entry => ({ id: entry.id, module: String(entry.module), revision: revision(entry) }))),
    surfaces: byId(surfaceEntries.map(entry => ({ id: entry.id, module: String(entry.module), revision: revision(entry) }))),
    // Emitted only when the source has a feature registry, so regenerating a pre-5.1.10 baseline from its tag stays
    // byte-identical (baseline.mjs verify --regenerate) and a candidate that drops the registry fails the gate.
    ...(featureSource ? { features: byId(list(featureSource.FEATURE_REGISTRY).map(entry => ({ id: entry.id, owner: String(entry.owner), status: String(entry.status), revision: revision(entry) }))) } : {}),
    ...(featureSource && contractSource ? behavioralCategories({
      features: list(featureSource.FEATURE_REGISTRY), contracts: list(contractSource.BEHAVIOR_CONTRACTS),
      actions: actionEntries, settings: settingEntries, widgets: widgetEntries,
    }) : {}),
    ...(designSource ? { designContracts: byId(list(designSource.MODULE_DESIGN_CONTRACTS).map(entry => ({
      id: entry.id, view: String(entry.view), version: Number(entry.version), composition: String(entry.composition),
      digest: revision(entry), history: list(entry.history).map(revision),
    }))) } : {}),
    ...(rulesSource ? { designRules: byId(list(rulesSource.DESIGN_RULES).map(entry => ({ id: entry.id, method: String(entry.method), enforcement: String(entry.enforcement), digest: revision(entry) }))) } : {}),
    ...(quality ? { workflowQuality: { version: quality.format, digest: revision(quality), configurations: quality.configurations, scenarios: byId(quality.workflows), negativeControls: byId(quality.negativeControls), serviceEvidence: quality.serviceEvidence } } : {}),
    settingsCenterCategories: byId(list(center?.CENTER_CATEGORIES).map(entry => ({ id: entry.id, revision: revision(entry) }))),
    settingsContainers: byId(list(placement?.SETTINGS_CONTAINERS).map(entry => ({ id: entry.id, revision: revision(entry) }))),
    nested: nestedViews.flatMap(entry => entry.pieces.map(piece => ({ id: piece.id, kind: piece.kind }))).sort((a, b) => a.id.localeCompare(b.id)),
    recordTypes: unionMembers('src/core/types.ts', 'RecordType'),
    databaseVersions,
    criticalWorkflows: critical ? byId((critical.workflows ?? []).map((entry: Entry) => ({ id: entry.id, tests: [...((entry.tests as string[]) ?? [])].sort() }))) : [],
    tests,
    workflows,
    documentation: listFiles('docs', name => name.endsWith('.md')),
    retirements: retirements ? byId((retirements.retirements ?? []).map((entry: Entry) => ({ id: String(entry.id), category: String(entry.category), approval: String(entry.approval ?? '') }))) : [],
  };
}

// ── behavioral categories (Prompt 2.4.1A3) ─────────────────────────────────────────────────────────────────────────

/** A literal-only fingerprint of an assertion: its matcher and literal arguments, e.g. `toBe('2026-02-28')`. */
function expectationsOf(body: ts.Node, source: ts.SourceFile): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      // walk down expect(x).not.toBe(...) to the expect call
      let inner: ts.Expression = node.expression.expression;
      const chain: string[] = [node.expression.name.text];
      while (ts.isPropertyAccessExpression(inner)) { chain.unshift(inner.name.text); inner = inner.expression; }
      if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === 'expect' && node.arguments.length
        && node.arguments.every(arg => isLiteral(arg) || ts.isArrayLiteralExpression(arg) || ts.isObjectLiteralExpression(arg))) {
        out.push(`${chain.join('.')}(${node.arguments.map(arg => arg.getText(source).replace(/\s+/g, ' ')).join(', ')})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return out;
}

/** Every test of a file with its literal expectations (only the tagged ones are recorded). */
function scanWithExpectations(file: string, text: string) {
  const scanned = scanTestSource(file, text);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  // Re-walk to attach expectations in the same order scanTestSource found the tests.
  const expectations: string[][] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const parts = calleeParts(node.expression);
      if (parts && (SUITES.has(parts.base) || TESTS.has(parts.base)) && !['mock', 'fn'].includes(parts.modifiers[0] ?? '')) {
        const body = node.arguments.find(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg));
        if (SUITES.has(parts.base)) { if (body) ts.forEachChild(body, visit); return; }
        expectations.push(body ? expectationsOf(body, source) : []);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { ...scanned, tests: scanned.tests.map((test, i) => ({ ...test, expectations: expectations[i] ?? [] })) };
}

type Rec = Record<string, unknown>;
const sortedStrings = (value: unknown) => (Array.isArray(value) ? value.map(String).sort() : []);

function behavioralCategories(input: { features: Rec[]; contracts: Rec[]; actions: Rec[]; settings: Rec[]; widgets: Rec[] }): Record<string, Json> {
  const files = listFiles('tests', name => /\.test\.tsx?$/.test(name)).map(file => scanWithExpectations(file, normalized(path.join(root, file))));
  const covering = (feature: string, key: string) => input.contracts.filter(c => c.feature === feature && sortedStrings(c.covers).includes(key)).map(c => String(c.id)).sort();
  const statements = (kind: 'capabilities' | 'accessibility') => input.features.flatMap(feature => ((feature[kind] as Rec[] | undefined) ?? []).map(statement => ({
    id: `${feature.id}#${statement.key}`,
    feature: String(feature.id),
    contracts: kind === 'capabilities' ? covering(String(feature.id), String(statement.key)) : [],
    unverified: typeof statement.unverified === 'string',
    revision: revision(statement),
  }))).sort((a, b) => a.id.localeCompare(b.id));

  const featureDetail = byId(input.features.map(feature => {
    const presentations = (feature.presentations ?? {}) as Record<string, Rec>;
    return {
      id: String(feature.id),
      status: String(feature.status),
      owner: String(feature.owner),
      platforms: canonical(feature.platforms),
      presentations: Object.fromEntries(Object.keys(presentations).sort().map(mode => [mode, String(presentations[mode].kind)])),
      offline: String(feature.offline),
      sync: String(feature.sync),
      visibility: String(feature.visibility),
      permissions: sortedStrings(feature.permissions),
      dependencies: ((feature.dependencies as Rec[] | undefined) ?? []).map(d => `${d.feature}:${d.kind}`).sort(),
      records: ((feature.records as Rec[] | undefined) ?? []).flatMap(r => [String(r.type), ...sortedStrings(r.fields).map(field => `${r.type}.${field}`)]).sort(),
      views: sortedStrings(feature.views),
      actions: sortedStrings(feature.actions),
      settings: sortedStrings(feature.settings),
      widgets: sortedStrings(feature.widgets),
      surfaces: sortedStrings(feature.surfaces),
      preferences: sortedStrings(feature.preferences),
    };
  }));

  const contracts = byId(input.contracts.map(contract => {
    const tagged = files.flatMap(file => file.tests.filter(test => test.tags.some(tag => tag.contract === contract.id)).map(test => ({ file: file.file, test, tag: test.tags.filter(tag => tag.contract === contract.id) })));
    const live = tagged.filter(t => t.test.status === 'run' || t.test.status === 'conditional');
    const categories: Record<string, number> = {};
    for (const t of live) for (const category of new Set(['behavior', ...t.tag.flatMap(tag => tag.categories)])) categories[category] = (categories[category] ?? 0) + 1;
    return {
      id: String(contract.id),
      feature: String(contract.feature),
      categories: sortedStrings(contract.categories),
      covers: sortedStrings(contract.covers),
      subjects: sortedStrings(contract.subjects),
      testFiles: sortedStrings(contract.tests),
      platforms: sortedStrings(contract.platforms),
      presentations: Array.isArray(contract.presentations) ? sortedStrings(contract.presentations) : String(contract.presentations),
      mutants: ((contract.mutants as Rec[] | undefined) ?? []).map(m => String(m.id)).sort(),
      history: canonical(contract.history),
      tagged: {
        tests: live.length,
        conditional: live.filter(t => t.test.status === 'conditional').length,
        notRunning: tagged.length - live.length,
        assertions: live.reduce((sum, t) => sum + t.test.assertions, 0),
        literalOnly: live.filter(t => t.test.assertions === t.test.literalAssertions).length,
        categories: Object.fromEntries(Object.keys(categories).sort().map(key => [key, categories[key]])),
      },
      taggedTests: live.map(t => `${t.file} › ${t.test.title}`).sort(),
      expectations: live.flatMap(t => t.test.expectations.map(e => `${t.file} › ${t.test.title} › ${e}`)).sort().map(e => sha256(e).slice(0, 16)),
      revision: revision(contract),
    };
  }));

  const testProtection = {
    config: testConfiguration(root),
    files: files.map(file => ({
      id: file.file,
      tests: file.tests.filter(t => t.status === 'run' || t.status === 'conditional').length,
      assertions: file.tests.reduce((sum, t) => sum + t.assertions, 0),
      literalAssertions: file.tests.reduce((sum, t) => sum + t.literalAssertions, 0),
      skipped: file.tests.filter(t => t.status === 'skip').map(t => t.title).sort(),
      only: file.tests.filter(t => t.status === 'only').map(t => t.title).sort(),
      todo: file.tests.filter(t => t.status === 'todo').map(t => t.title).sort(),
      conditional: file.tests.filter(t => t.status === 'conditional').map(t => t.title).sort(),
      mocks: file.mocks,
    })),
  };

  const control = (c: Rec | undefined) => {
    if (!c) return null;
    if (c.kind === 'number') return { kind: 'number', min: c.min as number, max: c.max as number };
    if (c.kind === 'select') return { kind: 'select', options: ((c.options as Rec[]) ?? []).map(o => String(o.value)).sort() };
    if (c.kind === 'text') return { kind: 'text', maxLength: c.maxLength as number };
    return { kind: String(c.kind) };
  };
  const safeguards = {
    actions: byId(input.actions.map(a => ({
      id: String(a.id), confirmation: String(a.confirmation), safety: String(a.safety), permission: (a.permission as string | undefined) ?? null,
      requires: canonical(a.requires ?? {}), offline: Boolean(a.offline), placements: sortedStrings(a.placements),
      modes: a.modes ? sortedStrings(a.modes) : null, handled: Boolean(a.handled),
    }))),
    settings: byId(input.settings.map(s => ({
      id: String(s.id), control: control(s.control as Rec) as Json, permission: (s.permission as string | undefined) ?? null,
      platforms: s.platforms ? sortedStrings(s.platforms) : null, modes: s.modes ? sortedStrings(s.modes) : null,
      localExposure: Boolean(s.localExposure), placements: sortedStrings(s.placements),
    }))),
    widgets: byId(input.widgets.map(w => ({
      id: String(w.id), hosts: sortedStrings(w.hosts), offline: Boolean(w.offline), resizable: Boolean(w.resizable),
      size: canonical(w.size), needs: (w.needs as string | undefined) ?? null,
    }))),
    // Checkpoint H 11.4: the file types each file picker accepts (`accept="…"` in the application's sources) and the
    // actions each Android notification offers (`addAction(` call sites and their literal labels). Pickers whose types
    // are computed at runtime and notification actions built elsewhere are not seen: a documented limitation.
    fileTypes: listFiles('src', name => /\.tsx?$/.test(name)).flatMap(file => {
      const types = [...normalized(path.join(root, file)).matchAll(/\baccept="([^"]*)"/g)].flatMap(m => m[1].split(',').map(t => t.trim().toLowerCase()).filter(Boolean));
      return types.length ? [{ id: file, types: [...new Set(types)].sort() }] : [];
    }),
    notificationActions: listFiles('android-native', name => name.endsWith('.java')).flatMap(file => {
      const text = normalized(path.join(root, file));
      const count = text.split('.addAction(').length - 1;
      const labels = [...text.matchAll(/\.addAction\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*"([^"]+)"/g)].map(m => m[1]).sort();
      return count ? [{ id: file, count, labels }] : [];
    }),
  };

  return {
    featureCapabilities: statements('capabilities'),
    featureAccessibility: statements('accessibility'),
    featureDetail,
    contracts,
    testProtection: testProtection as unknown as Json,
    safeguards: safeguards as unknown as Json,
  };
}

export function renderManifest(manifest: Record<string, Json>): string {
  return `${JSON.stringify(manifest, null, 1)}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await capabilityManifest();
  const text = renderManifest(manifest);
  const out = option('out');
  if (out) {
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, text);
    console.log(`Wrote ${out} (${(manifest.modules as Json[]).length} modules, ${(manifest.actions as Json[]).length} actions, ${(manifest.settings as Json[]).length} settings, sha256 ${sha256(text)})`);
  } else {
    process.stdout.write(text);
  }
}
