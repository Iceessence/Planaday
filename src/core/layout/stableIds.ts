// Prompt 2.4.1A4 (Checkpoint N): stable identities of everything a layout can refer to.
//
// Layouts, profiles and customizations store IDs: modules, views, actions, settings, widgets, screen parts,
// placements, containers and (later) Custom Mode components. An ID never changes meaning and is never reused. When
// something is renamed, its old ID becomes an alias of the new one here, and stored layouts keep working: the
// normalizers read an alias as its current ID, while the stored value stays as written (layoutDocument.ts keeps it).
// When something is retired, its ID is recorded here with what replaces it and the fallback a layout shows instead;
// a stored reference to it is kept and shown as unavailable, never silently dropped.
//
// tests/stableIds241A4.test.ts checks every ID in every archived capability baseline (5.1.7 onward) still resolves
// (current, an alias or a retirement), so a rename or removal without an entry here fails the suite. Feature IDs
// follow the same rule through the capability gate and release/baselines/retirements.json.
//
// This file imports no registry, so the layout normalizers can use it without import cycles; stableIdRegistry.ts
// answers which IDs are current.

export type StableIdKind =
  | 'feature' | 'module' | 'view' | 'action' | 'setting' | 'widget' | 'surface' | 'placement' | 'container' | 'component';

export interface IdAlias {
  kind: StableIdKind;
  /** The old ID, as stored layouts may still hold it. */
  from: string;
  /** The ID it became (itself possibly renamed later; aliases chain). */
  to: string;
  since: string;
  reason: string;
}

export interface IdRetirement {
  kind: StableIdKind;
  id: string;
  since: string;
  /** What takes its place, if anything. */
  replacement?: string;
  reason: string;
  /** What a layout that still holds the ID shows instead. */
  fallback: string;
}

export interface StableIdTables {
  aliases: readonly IdAlias[];
  retirements: readonly IdRetirement[];
}

/** No registered ID has been renamed or retired up to 5.1.12 (checked against the 5.1.7–5.1.11 baselines). */
export const STABLE_ID_TABLES: StableIdTables = { aliases: [], retirements: [] };

let active: StableIdTables = STABLE_ID_TABLES;

/**
 * Test seam: runs `run` with other tables, so tests can prove that stored layouts holding a renamed or retired ID keep
 * working before any real rename exists. Synchronous only; the tables are restored afterwards.
 */
export function withStableIdTables<T>(tables: StableIdTables, run: () => T): T {
  const previous = active;
  active = tables;
  try { return run(); } finally { active = previous; }
}

const MAX_HOPS = 8;

/** The current ID for a stored one: aliases are followed (at most 8 renames, never in a cycle); anything else is itself. */
export function canonicalId(kind: StableIdKind, id: string, tables: StableIdTables = active): string {
  if (!tables.aliases.length) return id;
  let current = id;
  const seen = new Set<string>([id]);
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const alias = tables.aliases.find(entry => entry.kind === kind && entry.from === current);
    if (!alias || seen.has(alias.to)) return current;
    current = alias.to;
    seen.add(current);
  }
  return current;
}

export type IdResolution =
  | { status: 'current'; id: string }
  | { status: 'renamed'; id: string; from: string; chain: string[] }
  | { status: 'retired'; id: string; retirement: IdRetirement }
  | { status: 'unknown'; id: string };

/** What a stored ID refers to now. `isCurrent` says which IDs the registries hold (stableIdRegistry.ts). */
export function resolveStableId(kind: StableIdKind, id: string, isCurrent: (kind: StableIdKind, id: string) => boolean, tables: StableIdTables = active): IdResolution {
  if (isCurrent(kind, id)) return { status: 'current', id };
  const chain = [id];
  let current = id;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const alias = tables.aliases.find(entry => entry.kind === kind && entry.from === current);
    if (!alias || chain.includes(alias.to)) break;
    current = alias.to;
    chain.push(current);
    if (isCurrent(kind, current)) return { status: 'renamed', id: current, from: id, chain };
  }
  const retirement = tables.retirements.find(entry => entry.kind === kind && chain.includes(entry.id));
  if (retirement) return { status: 'retired', id: retirement.id, retirement };
  return { status: 'unknown', id };
}

/** Problems with alias and retirement tables: shadowed current IDs, dangling or cyclic aliases, contradictions. */
export function checkIdTables(tables: StableIdTables, isCurrent: (kind: StableIdKind, id: string) => boolean): string[] {
  const problems: string[] = [];
  for (const alias of tables.aliases) {
    if (isCurrent(alias.kind, alias.from)) problems.push(`${alias.kind} alias ${alias.from} shadows a current ID.`);
    if (alias.from === alias.to) problems.push(`${alias.kind} alias ${alias.from} points to itself.`);
    const resolved = resolveStableId(alias.kind, alias.from, isCurrent, tables);
    if (resolved.status === 'unknown') problems.push(`${alias.kind} alias ${alias.from} → ${alias.to} does not reach a current or retired ID.`);
    if (tables.aliases.filter(other => other.kind === alias.kind && other.from === alias.from).length > 1) problems.push(`${alias.kind} ${alias.from} has more than one alias.`);
  }
  for (const retirement of tables.retirements) {
    if (isCurrent(retirement.kind, retirement.id)) problems.push(`${retirement.kind} ${retirement.id} is retired but still registered.`);
    if (tables.aliases.some(alias => alias.kind === retirement.kind && alias.from === retirement.id)) problems.push(`${retirement.kind} ${retirement.id} is both renamed and retired.`);
    if (!retirement.fallback.trim()) problems.push(`${retirement.kind} ${retirement.id} has no fallback.`);
    if (retirement.replacement && !isCurrent(retirement.kind, retirement.replacement)) problems.push(`${retirement.kind} ${retirement.id} names a replacement that is not registered.`);
  }
  return problems;
}
