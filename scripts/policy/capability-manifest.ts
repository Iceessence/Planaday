#!/usr/bin/env tsx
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
import 'fake-indexeddb/auto';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
