// Prompt 2.4.1A4 (Checkpoint N, expanded safeguards): the stored layout documents and how they are changed.
//
// The device layout state (DeviceLocalPrefs.layout) and the saved layout profiles (AppSettings.layoutProfiles) belong to
// the person. Reading them goes through the normalizers in layoutPrefs.ts, which never fail. Writing them goes through
// this file, which never writes the normalized copy back: it applies only what the person changed, as a three-way merge
// of the stored document, the state the change was planned from and the planned state. Values this version cannot read
// therefore stay exactly as stored: fields and placements of a newer version, modules this version does not have,
// values outside today's ranges, entries a newer version wrote in a shape this one does not know.
//
// A stored value that a change has to replace, and that this version could not read, is first copied to the document's
// quarantine with its path, so nothing is replaced silently. Every write is verified before it is committed: reading
// the new document back must give exactly the state the person chose, and every other context must read as before.
// When that cannot be done while keeping the unreadable values in place (a list already at its limit), the whole stored
// context is quarantined and the chosen state written; when even that fails, nothing is written.
//
// Format versions. 1 is the format of 5.1.5–5.1.11. 2 (5.1.12) adds optional metadata only: `compat`, `migrations`,
// `quarantine`, a new-component policy per context and, per customization, `known` (layoutPrefs.ts). Migration from 1 to
// 2 runs at the first layout change a person makes, never at start-up, and is verified to change no choice. `compat` is
// the oldest format whose readers may change the document with these preserving writes: a document of a newer format
// whose `compat` is above this version's format is shown with the fallback reading and never saved ("read-only"), so
// an older version cannot damage a newer layout. Showing the fallback never saves it.
//
// Everything here is pure. layoutHistory.ts commits the result together with a recovery snapshot.

import {
  LAYOUT_STATE_VERSION, normalizeDeviceLayout, normalizeLayoutContext, normalizeLayoutProfiles,
  type LayoutContextState, type LayoutProfile,
} from './layoutPrefs';
import { isLayoutModuleId } from './layoutModules';

/** The device layout format this version writes. */
export const LAYOUT_DOCUMENT_VERSION = 2;
/** The oldest format whose readers may change a document of this format (format 2 only adds optional fields). */
export const LAYOUT_DOCUMENT_COMPAT = 1;

/**
 * Bounds of the metadata a document carries. Each value in quarantine is a value a person's change replaced; 20 is more
 * than any change replaces at once, and the recovery snapshot taken before every change keeps the whole document
 * (layoutHistory.ts). A value larger than 16 KB is recorded by path only, as the snapshot holds it.
 */
export const LAYOUT_DOCUMENT_LIMITS = {
  quarantineEntries: 20,
  quarantineEntryBytes: 16 * 1024,
  migrationRecords: 10,
  unreadableListed: 50,
} as const;

export type LayoutDocumentState = 'absent' | 'legacy' | 'current' | 'newer_editable' | 'newer_read_only' | 'malformed';

export interface QuarantineEntry {
  /** Where the value was, as dotted keys from the document root ('' for the whole document). */
  path: string;
  /** The stored value, unchanged; omitted when larger than the entry limit. */
  value?: unknown;
  bytes: number;
  at: string;
  reason: string;
}

export interface MigrationRecord { from: number; to: number; at: string; summary: string }

export interface UnreadableEntry { path: string; reason: string }

export interface LayoutDocumentAccess {
  state: LayoutDocumentState;
  version: number | null;
  compat: number | null;
  editable: boolean;
  readOnlyReason?: string;
}

export interface LayoutDocumentInfo extends LayoutDocumentAccess {
  /** Entries this version cannot use; they are kept unchanged. At most `unreadableListed` are listed. */
  unreadable: UnreadableEntry[];
  unreadableCount: number;
  quarantine: QuarantineEntry[];
  migrations: MigrationRecord[];
}

export class LayoutDocumentError extends Error {
  constructor(message: string, readonly kind: 'read_only' | 'verification' | 'migration') {
    super(message);
    this.name = 'LayoutDocumentError';
  }
}

export const READ_ONLY_REASON = 'These layouts were saved by a newer version of Planaday. This version shows them as well as it can but does not save layout changes, so the newer layouts stay intact. Update Planaday to change them.';

// ---------------------------------------------------------------------------------------------------------------
// Values

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Structural equality of JSON-like values; a key whose value is undefined counts as absent, as in stored JSON. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a).filter(key => a[key] !== undefined);
    const keysB = Object.keys(b).filter(key => b[key] !== undefined);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(key => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
  }
  return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
}

export function jsonBytes(value: unknown): number {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? 0 : new TextEncoder().encode(text).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Access and inspection

/** Cheap: what the format allows. Used before every write; reads nothing beyond the root fields. */
export function layoutDocumentAccess(raw: unknown): LayoutDocumentAccess {
  if (raw === undefined || raw === null) return { state: 'absent', version: null, compat: null, editable: true };
  if (!isRecord(raw)) return { state: 'malformed', version: null, compat: null, editable: true };
  const version = positiveInteger(raw.version);
  const compat = positiveInteger(raw.compat);
  if (version === null || version <= LAYOUT_STATE_VERSION) return { state: 'legacy', version, compat, editable: true };
  if (version === LAYOUT_DOCUMENT_VERSION) return { state: 'current', version, compat, editable: true };
  if (version < LAYOUT_DOCUMENT_VERSION) return { state: 'legacy', version, compat, editable: true };
  // A newer format without `compat` is assumed to need its own version to change it.
  const required = compat ?? version;
  return required <= LAYOUT_DOCUMENT_VERSION
    ? { state: 'newer_editable', version, compat, editable: true }
    : { state: 'newer_read_only', version, compat, editable: false, readOnlyReason: READ_ONLY_REASON };
}

const UNUSED_FIELD = 'A field this version does not use; it is kept unchanged.';
const UNUSED_VALUE = 'A value this version cannot use; it is kept unchanged and the default applies.';
const UNKNOWN_MODULE = 'For a module this version does not have; it is kept unchanged and applies once the module exists.';
const METADATA_KEYS = new Set(['version', 'compat', 'migrations', 'quarantine']);

function walkUnreadable(raw: unknown, read: unknown, path: string, out: UnreadableEntry[]): void {
  if (raw === undefined || deepEqual(raw, read)) return;
  if (isRecord(raw) && isRecord(read)) {
    for (const [key, value] of Object.entries(raw)) {
      if (!(key in read) || read[key] === undefined) {
        if (value !== undefined) out.push({ path: `${path}.${key}`, reason: UNUSED_FIELD });
      } else walkUnreadable(value, read[key], `${path}.${key}`, out);
    }
    return;
  }
  if (Array.isArray(raw) && Array.isArray(read)) {
    const extras = raw.filter(item => !read.some(known => deepEqual(known, item)));
    if (extras.length) out.push({ path, reason: `${extras.length} entr${extras.length === 1 ? 'y' : 'ies'} this version does not recognize; kept unchanged.` });
    return;
  }
  out.push({ path, reason: UNUSED_VALUE });
}

/** Everything the recovery view shows: format, what cannot be read, the quarantine and the migrations. */
export function inspectLayoutDocument(raw: unknown): LayoutDocumentInfo {
  const access = layoutDocumentAccess(raw);
  const unreadable: UnreadableEntry[] = [];
  let quarantine: QuarantineEntry[] = [];
  let migrations: MigrationRecord[] = [];
  if (access.state === 'malformed') unreadable.push({ path: '', reason: 'The stored layout is not a layout document; the default layout applies and the stored value is kept until you change a layout.' });
  if (isRecord(raw)) {
    const read = normalizeDeviceLayout(raw);
    if (raw.contexts !== undefined && !isRecord(raw.contexts)) unreadable.push({ path: 'contexts', reason: UNUSED_VALUE });
    if (isRecord(raw.contexts)) {
      for (const [key, context] of Object.entries(raw.contexts)) {
        const known = read.contexts[key];
        if (!known) { unreadable.push({ path: `contexts.${key}`, reason: 'Layout choices this version cannot match to a person on this device; they are kept unchanged.' }); continue; }
        walkUnreadable(context, known, `contexts.${key}`, unreadable);
        for (const module of Object.keys(known.moduleOverrides)) {
          if (!isLayoutModuleId(module)) unreadable.push({ path: `contexts.${key}.moduleOverrides.${module}`, reason: UNKNOWN_MODULE });
        }
        for (const pair of Object.keys(known.customizations)) {
          if (!isLayoutModuleId(pair.split('::')[0])) unreadable.push({ path: `contexts.${key}.customizations.${pair}`, reason: UNKNOWN_MODULE });
        }
      }
    }
    for (const key of Object.keys(raw)) {
      if (key !== 'contexts' && !METADATA_KEYS.has(key) && raw[key] !== undefined) unreadable.push({ path: key, reason: UNUSED_FIELD });
    }
    quarantine = readQuarantine(raw.quarantine);
    migrations = readMigrations(raw.migrations);
  }
  return {
    ...access, unreadable: unreadable.slice(0, LAYOUT_DOCUMENT_LIMITS.unreadableListed), unreadableCount: unreadable.length,
    quarantine, migrations,
  };
}

function readQuarantine(value: unknown): QuarantineEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is QuarantineEntry => isRecord(entry) && typeof entry.path === 'string' && typeof entry.at === 'string')
    .map(entry => ({ ...entry, reason: typeof entry.reason === 'string' ? entry.reason : '', bytes: typeof entry.bytes === 'number' ? entry.bytes : jsonBytes(entry.value) }));
}

function readMigrations(value: unknown): MigrationRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is MigrationRecord => isRecord(entry) && positiveInteger(entry.from) !== null && positiveInteger(entry.to) !== null && typeof entry.at === 'string')
    .map(entry => ({ from: entry.from, to: entry.to, at: entry.at, summary: typeof entry.summary === 'string' ? entry.summary : '' }));
}

export function quarantineEntry(path: string, value: unknown, at: string, reason: string): QuarantineEntry {
  const bytes = jsonBytes(value);
  return bytes <= LAYOUT_DOCUMENT_LIMITS.quarantineEntryBytes
    ? { path, value: clone(value), bytes, at, reason }
    : { path, bytes, at, reason: `${reason} The value (${bytes} bytes) is kept in the layout history snapshot taken before this change.` };
}

/** Appends to a stored quarantine list, keeping entries it does not recognize and the most recent `quarantineEntries`. */
export function appendQuarantine(stored: unknown, added: readonly QuarantineEntry[]): unknown[] {
  const list = Array.isArray(stored) ? [...stored] : [];
  list.push(...added);
  return list.slice(-LAYOUT_DOCUMENT_LIMITS.quarantineEntries);
}

// ---------------------------------------------------------------------------------------------------------------
// Migrations (additive): each step changes the format and is verified to change no choice a person made.

export interface LayoutMigrationStep {
  from: number;
  to: number;
  summary: string;
  apply: (document: Record<string, unknown>) => Record<string, unknown>;
}

export const LAYOUT_MIGRATIONS: readonly LayoutMigrationStep[] = [
  {
    from: 1, to: 2,
    summary: 'Layout format 2: changes keep values this version cannot read, replaced unreadable values are kept in a quarantine, and customizations record which parts of a screen they have seen.',
    apply: document => ({ ...document, version: 2, compat: LAYOUT_DOCUMENT_COMPAT }),
  },
];

export interface MigrationResult {
  document: Record<string, unknown>;
  applied: MigrationRecord[];
  quarantined: QuarantineEntry[];
}

/**
 * Brings a stored document to this version's format. Pure and idempotent: migrating a migrated document changes
 * nothing. A newer format is returned unchanged (never downgraded); writing it is decided by layoutDocumentAccess.
 */
export function migrateLayoutDocument(raw: unknown, now: string, steps: readonly LayoutMigrationStep[] = LAYOUT_MIGRATIONS): MigrationResult {
  const quarantined: QuarantineEntry[] = [];
  let document: Record<string, unknown>;
  if (raw === undefined || raw === null) {
    return { document: { version: LAYOUT_DOCUMENT_VERSION, compat: LAYOUT_DOCUMENT_COMPAT, contexts: {} }, applied: [], quarantined };
  }
  if (!isRecord(raw)) {
    quarantined.push(quarantineEntry('', raw, now, 'The stored layout was not a layout document.'));
    return { document: { version: LAYOUT_DOCUMENT_VERSION, compat: LAYOUT_DOCUMENT_COMPAT, contexts: {} }, applied: [], quarantined };
  }
  document = { ...raw };
  let version = positiveInteger(document.version) ?? LAYOUT_STATE_VERSION;
  const applied: MigrationRecord[] = [];
  while (version < LAYOUT_DOCUMENT_VERSION) {
    const step = steps.find(candidate => candidate.from === version);
    if (!step || step.to <= version) throw new LayoutDocumentError(`Planaday cannot update layout format ${version}; the layout was not changed.`, 'migration');
    const before = normalizeDeviceLayout(document);
    const next = step.apply({ ...document });
    if (!deepEqual(normalizeDeviceLayout(next), before)) {
      throw new LayoutDocumentError('Updating the layout format would have changed your layout, so it was not changed.', 'migration');
    }
    applied.push({ from: step.from, to: step.to, at: now, summary: step.summary });
    document = next;
    version = step.to;
  }
  if (applied.length) {
    const kept = Array.isArray(document.migrations) ? document.migrations : [];
    document = { ...document, migrations: [...kept, ...applied].slice(-LAYOUT_DOCUMENT_LIMITS.migrationRecords) };
  }
  return { document, applied, quarantined };
}

// ---------------------------------------------------------------------------------------------------------------
// Preserving merge

const REMOVE = Symbol('remove');
type Merged = unknown | typeof REMOVE;

interface MergeContext { now: string; quarantined: QuarantineEntry[] }

const REPLACED = 'A value this version could not read was replaced by your change.';

/**
 * Lists keep entries this version dropped when reading (unknown IDs, malformed items) in place: after the known entry
 * they followed, at the start when none came before, and at the end when that entry is gone.
 */
function mergeList(raw: readonly unknown[], base: readonly unknown[], next: readonly unknown[]): unknown[] {
  const known = (item: unknown) => base.some(entry => deepEqual(entry, item));
  const after = new Map<unknown, unknown[]>();
  const leading: unknown[] = [];
  let anchor: unknown = undefined;
  let anchored = false;
  for (const item of raw) {
    if (known(item)) { anchor = item; anchored = true; continue; }
    if (!anchored) leading.push(item);
    else {
      const key = [...after.keys()].find(candidate => deepEqual(candidate, anchor)) ?? anchor;
      after.set(key, [...(after.get(key) ?? []), item]);
    }
  }
  const out: unknown[] = [...leading];
  const used = new Set<unknown>();
  for (const item of next) {
    out.push(item);
    for (const [key, extras] of after) {
      if (!used.has(key) && deepEqual(key, item)) { out.push(...extras); used.add(key); }
    }
  }
  for (const [key, extras] of after) if (!used.has(key)) out.push(...extras);
  // An entry the person added that was kept as unreadable before appears once.
  return out.filter((item, index) => out.findIndex(other => deepEqual(other, item)) === index);
}

function merge3(raw: unknown, base: unknown, next: unknown, path: string, context: MergeContext): Merged {
  if (deepEqual(base, next)) return raw;
  if (next === undefined) return REMOVE;
  if (isRecord(next) && (isRecord(base) || base === undefined)) {
    if (raw !== undefined && !isRecord(raw)) context.quarantined.push(quarantineEntry(path, raw, context.now, REPLACED));
    const out: Record<string, unknown> = isRecord(raw) ? { ...raw } : {};
    const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(next)]);
    for (const key of keys) {
      const before = (base as Record<string, unknown> | undefined)?.[key];
      const after = next[key];
      if (deepEqual(before, after)) continue;
      const merged = merge3(out[key], before, after, `${path}.${key}`, context);
      if (merged === REMOVE || merged === undefined) delete out[key];
      else out[key] = merged;
    }
    return out;
  }
  if (Array.isArray(next)) {
    if (raw !== undefined && !Array.isArray(raw)) context.quarantined.push(quarantineEntry(path, raw, context.now, REPLACED));
    return mergeList(Array.isArray(raw) ? raw : [], Array.isArray(base) ? base : [], next);
  }
  if (raw !== undefined && !deepEqual(raw, base) && !deepEqual(raw, next)) context.quarantined.push(quarantineEntry(path, raw, context.now, REPLACED));
  return next;
}

/** The three-way merge on its own, for tests and for documents other than the device layout. */
export function preservingMerge(raw: unknown, base: unknown, next: unknown, path = '', now = new Date().toISOString()): { value: unknown; quarantined: QuarantineEntry[] } {
  const context: MergeContext = { now, quarantined: [] };
  const merged = merge3(raw, base, next, path, context);
  return { value: merged === REMOVE ? undefined : merged, quarantined: context.quarantined };
}

// ---------------------------------------------------------------------------------------------------------------
// Device layout writes

export interface LayoutWriteResult {
  /** The document to store. */
  document: Record<string, unknown>;
  /** False when the stored document already says exactly this (nothing to write). */
  changed: boolean;
  quarantined: QuarantineEntry[];
  migrations: MigrationRecord[];
  /** The whole stored context was quarantined because its unreadable values could not be kept in place. */
  strict: boolean;
}

function readBack(document: unknown, key: string): LayoutContextState {
  return normalizeDeviceLayout(document).contexts[key] ?? normalizeLayoutContext(undefined);
}

/**
 * Plans the write of one context's change. `base` is the state the change was planned from and `next` the planned
 * state; only what differs between them is written, onto the document as it is stored now. Throws LayoutDocumentError
 * when the document may not be changed by this version or the result does not verify; nothing is written then.
 */
export function planLayoutWrite(raw: unknown, key: string, base: LayoutContextState, next: LayoutContextState, now = new Date().toISOString()): LayoutWriteResult {
  const access = layoutDocumentAccess(raw);
  if (!access.editable) throw new LayoutDocumentError(access.readOnlyReason ?? READ_ONLY_REASON, 'read_only');
  const from = normalizeLayoutContext(base);
  const chosen = normalizeLayoutContext(next);
  const migrated = migrateLayoutDocument(raw, now);
  const before = normalizeDeviceLayout(raw);

  const attempt = (strict: boolean): LayoutWriteResult | null => {
    const quarantined = [...migrated.quarantined];
    const contexts: Record<string, unknown> = isRecord(migrated.document.contexts) ? { ...migrated.document.contexts } : {};
    if (migrated.document.contexts !== undefined && !isRecord(migrated.document.contexts)) {
      quarantined.push(quarantineEntry('contexts', migrated.document.contexts, now, 'The stored layout contexts could not be read.'));
    }
    let context: unknown;
    if (strict) {
      if (contexts[key] !== undefined) quarantined.push(quarantineEntry(`contexts.${key}`, contexts[key], now, 'Values this version could not read could not be kept beside your change; the stored layout is kept here.'));
      context = clone(chosen);
    } else {
      const merge: MergeContext = { now, quarantined };
      const merged = merge3(contexts[key], from, chosen, `contexts.${key}`, merge);
      context = merged === REMOVE ? undefined : merged;
    }
    if (context === undefined) delete contexts[key]; else contexts[key] = context;
    const document: Record<string, unknown> = { ...migrated.document, contexts };
    if (quarantined.length) document.quarantine = appendQuarantine(migrated.document.quarantine, quarantined);
    // Verify before anything is committed: the chosen state reads back exactly, and no other context changes.
    if (!deepEqual(readBack(document, key), chosen)) return null;
    const after = normalizeDeviceLayout(document);
    for (const [other, state] of Object.entries(before.contexts)) {
      if (other !== key && !deepEqual(after.contexts[other], state)) return null;
    }
    return { document, changed: !deepEqual(document, raw), quarantined, migrations: migrated.applied, strict };
  };

  const result = attempt(false) ?? attempt(true);
  if (!result) throw new LayoutDocumentError('This layout change could not be saved without changing other layout choices, so nothing was changed.', 'verification');
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Layout profile writes (AppSettings.layoutProfiles, synced)

export interface ProfilesWriteResult {
  list: unknown[];
  changed: boolean;
  quarantined: QuarantineEntry[];
}

function entryId(entry: unknown): string | null {
  return isRecord(entry) && typeof entry.id === 'string' ? entry.id : null;
}

const PROFILE_FIELDS = ['id', 'name', 'description', 'defaultMode', 'moduleOverrides', 'customizations', 'deviceClass'] as const;
const profileChoices = (profile: LayoutProfile | undefined) => profile ? Object.fromEntries(PROFILE_FIELDS.map(field => [field, profile[field]])) : undefined;

/**
 * Plans a change to the saved profiles. Stored entries this version cannot read (malformed, duplicates, beyond the
 * limit, a newer shape) are kept in place; a profile the person changed keeps its unknown fields; a deleted profile is
 * removed (the layout history snapshot keeps it); a new profile is added at the end. A profile someone else removed
 * meanwhile (through sync) is not brought back unless the person changed it here.
 */
export function planProfilesWrite(raw: unknown, base: readonly LayoutProfile[], next: readonly LayoutProfile[], now = new Date().toISOString()): ProfilesWriteResult {
  const stored = Array.isArray(raw) ? raw : [];
  const quarantined: QuarantineEntry[] = [];
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) quarantined.push(quarantineEntry('settings.layoutProfiles', raw, now, 'The saved layout profiles could not be read.'));
  const baseById = new Map(base.filter(profile => !profile.builtIn).map(profile => [profile.id, profile]));
  const nextById = new Map(next.filter(profile => !profile.builtIn).map(profile => [profile.id, profile]));
  const readable = new Set(normalizeLayoutProfiles(stored).map(profile => profile.id));
  const out: unknown[] = [];
  const placed = new Set<string>();
  for (const entry of stored) {
    const id = entryId(entry);
    if (!id || placed.has(id) || !readable.has(id) || !baseById.has(id)) { out.push(entry); continue; }
    placed.add(id);
    const target = nextById.get(id);
    if (!target) continue;
    const merge: MergeContext = { now, quarantined };
    const merged = merge3(entry, baseById.get(id), target, `settings.layoutProfiles.${id}`, merge);
    out.push(merged === REMOVE ? target : merged);
  }
  for (const profile of next) {
    if (profile.builtIn || placed.has(profile.id)) continue;
    const earlier = baseById.get(profile.id);
    // Removed elsewhere meanwhile and unchanged here: stays removed.
    if (earlier && deepEqual(profileChoices(earlier), profileChoices(profile))) continue;
    out.push(clone(profile));
    placed.add(profile.id);
  }
  return { list: out, changed: !deepEqual(out, stored) || (raw !== undefined && !Array.isArray(raw)), quarantined };
}

/** What the profiles read back as, compared by the choices they hold (timestamps a reader fills in are not choices). */
export function profilesReadBackAs(list: unknown, expected: readonly LayoutProfile[]): boolean {
  const read = normalizeLayoutProfiles(list);
  const wanted = expected.filter(profile => !profile.builtIn);
  return wanted.every(profile => deepEqual(profileChoices(read.find(item => item.id === profile.id)), profileChoices(profile)));
}


/** The profile entry format this version writes (Prompt 2.4.1A4 adds only the optional `known` lists). */
export const LAYOUT_PROFILE_ENTRY_VERSION = 1;

/** Whether this version may change a stored profile entry: a newer entry format must declare it compatible. */
export function profileEntryEditable(entry: unknown): boolean {
  if (!isRecord(entry)) return true;
  const version = positiveInteger(entry.version) ?? LAYOUT_PROFILE_ENTRY_VERSION;
  if (version <= LAYOUT_PROFILE_ENTRY_VERSION) return true;
  return (positiveInteger(entry.compat) ?? version) <= LAYOUT_PROFILE_ENTRY_VERSION;
}
