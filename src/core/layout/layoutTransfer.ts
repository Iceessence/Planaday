// Prompt 2.4.1A4 (Checkpoint N, expanded safeguards): importing and exporting layout profile files.
//
// An imported file is untrusted input. Before anything is kept it must be small enough and shallow enough to be a
// layout profile (bounds below), be a Planaday layout profile, and be of a format this version may read: a file of a
// newer format is accepted only when it declares itself compatible (`compat`), otherwise it is refused with the reason
// rather than read in part. The known fields pass through the same normalizers as stored profiles, so IDs, modes,
// placements and sizes are validated; a layout can hold no records, scripts, addresses or permissions, so fields that
// look like any of those are dropped and named in the import warnings. Other fields this version does not know are
// kept with the profile, so exporting it again gives them back.
//
// The bounds are well above the largest profile Planaday writes (50 module overrides and 600 customizations of a few
// hundred bytes each stay under 200 KB), so they never limit normal use; they stop pathological files.

import { deepEqual, isRecord, LAYOUT_PROFILE_ENTRY_VERSION, preservingMerge } from './layoutDocument';
import { exportLayoutProfile, importLayoutProfile, LAYOUT_PROFILE_FORMAT, type LayoutProfile, type LayoutProfileExport } from './layoutPrefs';

export const LAYOUT_IMPORT_LIMITS = {
  bytes: 512 * 1024,
  depth: 16,
  nodes: 50_000,
  stringLength: 4_000,
} as const;

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
/** Fields a layout never has: granting access, running code, reaching other workspaces or records. */
const PRIVILEGE_KEYS = /^(permissions?|roles?|grants?|capabilities|privileges?|scopes?|token|tokens|secret|password|credentials?|serverUrl|workspaceId|ownerId|records?)$/i;
const EXECUTABLE = /(?:^\s*(?:javascript|vbscript|data|file):)|<\s*script|\bon[a-z]+\s*=/i;

export interface ImportScan { ok: boolean; problem?: string; dropped: string[] }

/** Walks parsed JSON once, with the bounds above. Returns a sanitized copy and the paths it dropped. */
export function sanitizeUntrusted(
  value: unknown, path = '', state = { nodes: 0, dropped: [] as string[] }, depth = 0,
  limits: { depth: number; nodes: number; stringLength: number } = LAYOUT_IMPORT_LIMITS,
): { value: unknown; scan: ImportScan } {
  const fail = (problem: string) => ({ value: undefined, scan: { ok: false, problem, dropped: state.dropped } });
  state.nodes += 1;
  if (state.nodes > limits.nodes) return fail('The file has more entries than any layout holds.');
  if (depth > limits.depth) return fail('The file is nested more deeply than any layout.');
  if (typeof value === 'string') {
    if (value.length > limits.stringLength) return fail('The file has text longer than any layout holds.');
    if (EXECUTABLE.test(value)) { state.dropped.push(path || '(root)'); return { value: undefined, scan: { ok: true, dropped: state.dropped } }; }
    return { value, scan: { ok: true, dropped: state.dropped } };
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return { value, scan: { ok: true, dropped: state.dropped } };
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const item = sanitizeUntrusted(value[index], `${path}[${index}]`, state, depth + 1, limits);
      if (!item.scan.ok) return item;
      if (item.value !== undefined) out.push(item.value);
    }
    return { value: out, scan: { ok: true, dropped: state.dropped } };
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const where = path ? `${path}.${key}` : key;
      if (UNSAFE_KEYS.has(key) || PRIVILEGE_KEYS.test(key)) { state.dropped.push(where); continue; }
      const clean = sanitizeUntrusted(item, where, state, depth + 1, limits);
      if (!clean.scan.ok) return clean;
      if (clean.value !== undefined) out[key] = clean.value;
    }
    return { value: out, scan: { ok: true, dropped: state.dropped } };
  }
  state.dropped.push(path || '(root)');
  return { value: undefined, scan: { ok: true, dropped: state.dropped } };
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Reads a layout profile file. The profile gets a new ID, so it never replaces an existing one. Throws with a reason
 * when the file is not a profile, is too large or too deep, or is of a newer format that is not declared compatible.
 */
export function importLayoutProfileFile(text: string, newId: string, now = new Date().toISOString()): { profile: LayoutProfile; warnings: string[] } {
  if (new TextEncoder().encode(text).length > LAYOUT_IMPORT_LIMITS.bytes) throw new Error('This file is larger than any layout profile, so it was not imported.');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('This file is not a Planaday layout profile.'); }
  const clean = sanitizeUntrusted(parsed);
  if (!clean.scan.ok) throw new Error(`${clean.scan.problem} It was not imported.`);
  const file = clean.value;
  if (!isRecord(file) || file.format !== LAYOUT_PROFILE_FORMAT) throw new Error('This file is not a Planaday layout profile.');
  const version = positive(file.version);
  if (version === null) throw new Error('This file is not a Planaday layout profile.');
  if (version > LAYOUT_PROFILE_ENTRY_VERSION && (positive(file.compat) ?? version) > LAYOUT_PROFILE_ENTRY_VERSION) {
    throw new Error('This layout profile was made by a newer version of Planaday that this version cannot read safely. Update Planaday to import it.');
  }
  // The known fields are validated by the existing reader (as a format-1 file); everything else is kept as it was.
  const { profile, warnings } = importLayoutProfile(JSON.stringify({ ...file, version: LAYOUT_PROFILE_ENTRY_VERSION }), newId, now);
  const raw = isRecord(file.profile) ? file.profile : {};
  const merged = preservingMerge({ ...raw, id: newId }, {}, profile, 'profile', now);
  const kept = merged.value as LayoutProfile;
  const replaced = merged.quarantined.filter(entry => !['profile.id', 'profile.createdAt', 'profile.updatedAt', 'profile.version'].includes(entry.path));
  if (replaced.length) warnings.push(`${replaced.length} value${replaced.length === 1 ? '' : 's'} could not be used and ${replaced.length === 1 ? 'was' : 'were'} replaced by ${replaced.length === 1 ? 'its default' : 'defaults'}.`);
  if (clean.scan.dropped.length) warnings.push(`${clean.scan.dropped.length} field${clean.scan.dropped.length === 1 ? '' : 's'} that a layout cannot hold (scripts, addresses or permissions) ${clean.scan.dropped.length === 1 ? 'was' : 'were'} left out.`);
  const unknown = Object.keys(raw).filter(key => !(key in profile));
  if (unknown.length) warnings.push(`${unknown.length} field${unknown.length === 1 ? '' : 's'} this version does not use ${unknown.length === 1 ? 'is' : 'are'} kept with the profile.`);
  if (version > LAYOUT_PROFILE_ENTRY_VERSION) {
    kept.version = version as typeof LAYOUT_PROFILE_ENTRY_VERSION;
    (kept as unknown as Record<string, unknown>).compat = positive(file.compat) ?? LAYOUT_PROFILE_ENTRY_VERSION;
  }
  return { profile: kept, warnings };
}

/** Exports a profile with the fields this version does not know, when the stored entry has them. */
export function exportLayoutProfileFile(profile: LayoutProfile, stored?: unknown, now = new Date().toISOString()): LayoutProfileExport {
  const file = exportLayoutProfile(profile, now);
  if (!isRecord(stored) || stored.id !== profile.id) return file;
  const clean = sanitizeUntrusted(stored);
  if (!clean.scan.ok || !isRecord(clean.value)) return file;
  const merged = preservingMerge({ ...clean.value, id: file.profile.id }, {}, file.profile, 'profile', now).value;
  if (!isRecord(merged) || deepEqual(merged, file.profile)) return file;
  const { builtIn: _builtIn, ...rest } = merged as Record<string, unknown>;
  const entryVersion = positive(rest.version) ?? LAYOUT_PROFILE_ENTRY_VERSION;
  return {
    ...file,
    ...(entryVersion > LAYOUT_PROFILE_ENTRY_VERSION ? { version: entryVersion, compat: positive(rest.compat) ?? LAYOUT_PROFILE_ENTRY_VERSION } : {}),
    profile: rest as LayoutProfileExport['profile'],
  } as LayoutProfileExport;
}
