// Prompt 2.4.1A4 (Checkpoint N 17.1, expanded safeguards): layout history and transaction-like commits.
//
// Every layout change a person makes is committed in one IndexedDB transaction that (1) reads the stored layout,
// (2) plans the change on it (layoutDocument.ts: validate, migrate, merge, verify) and (3) stores a recovery snapshot
// of the layout as it was, then the new layout. If any step fails, nothing is written: an interrupted commit leaves
// either the old layout and history or the new ones, never a mix, and retrying plans the change again from what is
// stored (migrations are idempotent).
//
// History (the `layout-history` row of the settings table, device-only, never synced or backed up) keeps the previous
// valid revisions: the device layout document, this device's app-wide layout and, for changes to profiles, the saved
// profiles, with the change's summary and any format migration it applied. Retention is bounded: at most 12 snapshots
// and 1 MB, oldest first; a snapshot equal to the newest is not repeated; frequent workspace adjustments (panel sizes,
// open tabs) are snapshotted at most every 30 minutes. Restoring a snapshot is itself a change with its own snapshot,
// so it can be undone. Restoring never deletes or overwrites a saved profile; it only brings back profiles that are
// gone.

import { db, getDevicePrefs, updateDevicePrefs, type DeviceLocalPrefs } from '../db';
import type { AppSettings } from '../types';
import { PLANADAY_RELEASE } from '../releaseInfo';
import { deepEqual, isRecord, jsonBytes, layoutDocumentAccess, type MigrationRecord } from './layoutDocument';
import { normalizeLayoutProfiles, type LayoutProfile } from './layoutPrefs';

export const LAYOUT_HISTORY_ID = 'layout-history';
export const LAYOUT_HISTORY_FORMAT = 1;
export const LAYOUT_HISTORY_LIMITS = { entries: 12, totalBytes: 1_000_000, workspaceSpacingMs: 30 * 60_000 } as const;

export type LayoutChangeKind = 'layout' | 'customization' | 'workspace' | 'profiles' | 'restore' | 'recovery';

export interface LayoutHistoryEntry {
  id: string;
  at: string;
  kind: LayoutChangeKind;
  /** What the change after this snapshot did. */
  summary: string;
  appVersion: string;
  /** The layout format of the snapshot (null when there was no layout document yet). */
  formatVersion: number | null;
  /** Before the change: the device layout document, this device's app-wide layout and, for profile changes, the profiles. */
  layout: unknown;
  presentationMode: unknown;
  profiles?: unknown;
  /** Format migrations the change applied. */
  migrations?: MigrationRecord[];
  bytes: number;
}

interface LayoutHistoryRow { id: typeof LAYOUT_HISTORY_ID; format: number; entries: unknown[] }

function readEntries(row: unknown): LayoutHistoryEntry[] {
  if (!isRecord(row) || !Array.isArray(row.entries)) return [];
  return row.entries.filter((entry): entry is LayoutHistoryEntry =>
    isRecord(entry) && typeof entry.id === 'string' && typeof entry.at === 'string' && typeof entry.kind === 'string' && typeof entry.summary === 'string');
}

/** The history with `entry` added under the retention limits, or null when there is nothing new to keep. */
export function appendLayoutHistory(
  entries: readonly LayoutHistoryEntry[], entry: LayoutHistoryEntry, limits: { entries: number; totalBytes: number; workspaceSpacingMs: number } = LAYOUT_HISTORY_LIMITS,
): LayoutHistoryEntry[] | null {
  const last = entries[entries.length - 1];
  if (last && !entry.migrations?.length && deepEqual(last.layout, entry.layout) && deepEqual(last.presentationMode, entry.presentationMode) && deepEqual(last.profiles, entry.profiles)) return null;
  if (entry.kind === 'workspace') {
    const lastWorkspace = [...entries].reverse().find(item => item.kind === 'workspace');
    if (lastWorkspace && Date.parse(entry.at) - Date.parse(lastWorkspace.at) < limits.workspaceSpacingMs) return null;
  }
  const out = [...entries, entry];
  let total = out.reduce((sum, item) => sum + (Number.isFinite(item.bytes) ? item.bytes : 0), 0);
  while (out.length > 1 && (out.length > limits.entries || total > limits.totalBytes)) {
    total -= out[0].bytes;
    out.shift();
  }
  return out;
}

export async function readLayoutHistory(): Promise<LayoutHistoryEntry[]> {
  return readEntries(await db.settings.get(LAYOUT_HISTORY_ID));
}

function snapshotEntry(previous: DeviceLocalPrefs, commit: LayoutCommit, at: string, migrations: MigrationRecord[]): LayoutHistoryEntry {
  const access = layoutDocumentAccess(previous.layout);
  const base = {
    id: `lh_${at}_${Math.random().toString(36).slice(2, 8)}`,
    at, kind: commit.kind, summary: commit.summary.slice(0, 240), appVersion: PLANADAY_RELEASE.version,
    formatVersion: access.version ?? (previous.layout === undefined ? null : 1),
    layout: previous.layout ?? null,
    presentationMode: previous.presentationMode ?? null,
    ...(commit.profilesBefore !== undefined ? { profiles: commit.profilesBefore } : {}),
    ...(migrations.length ? { migrations } : {}),
  };
  return { ...base, bytes: jsonBytes(base) };
}

export interface LayoutCommitPlan {
  /** Device preference fields to change, planned from what is stored now. */
  patch: Partial<Omit<DeviceLocalPrefs, 'id'>>;
  migrations?: MigrationRecord[];
}

export interface LayoutCommit {
  kind: LayoutChangeKind;
  summary: string;
  /** Plans the change on the preferences as stored when the transaction runs; null writes nothing. May throw. */
  plan: (current: DeviceLocalPrefs) => LayoutCommitPlan | null;
  /** The saved profiles before a profile change, for the snapshot. */
  profilesBefore?: unknown;
  now?: string;
}

/** Commits a layout change and its recovery snapshot together. Throws (and writes nothing) when planning fails. */
export async function commitLayoutChange(commit: LayoutCommit): Promise<DeviceLocalPrefs> {
  const at = commit.now ?? new Date().toISOString();
  let migrations: MigrationRecord[] = [];
  return updateDevicePrefs(current => {
    const planned = commit.plan(current);
    if (!planned) return current;
    migrations = planned.migrations ?? [];
    const next: DeviceLocalPrefs = { ...current, ...planned.patch, id: 'device-prefs' };
    for (const [key, value] of Object.entries(planned.patch)) if (value === undefined) delete (next as unknown as Record<string, unknown>)[key];
    return deepEqual(next, current) ? current : next;
  }, async previous => {
    const row = await db.settings.get(LAYOUT_HISTORY_ID);
    const entries = appendLayoutHistory(readEntries(row), snapshotEntry(previous, commit, at, migrations));
    if (entries) {
      const stored: LayoutHistoryRow = { id: LAYOUT_HISTORY_ID, format: LAYOUT_HISTORY_FORMAT, entries };
      await db.settings.put(stored as unknown as AppSettings);
    }
  });
}

export interface HistoryRestorePlan {
  layout: unknown;
  presentationMode: unknown;
  /** Profiles in the snapshot that no longer exist; restoring adds them back and changes no other profile. */
  profilesToAdd: LayoutProfile[];
  summary: string;
}

export function planHistoryRestore(entry: LayoutHistoryEntry, currentProfiles: readonly LayoutProfile[]): HistoryRestorePlan {
  const existing = new Set(currentProfiles.map(profile => profile.id));
  const profilesToAdd = entry.profiles === undefined ? [] : normalizeLayoutProfiles(entry.profiles).filter(profile => !existing.has(profile.id));
  const when = entry.at.slice(0, 16).replace('T', ' ');
  return {
    layout: entry.layout === null ? undefined : entry.layout,
    presentationMode: entry.presentationMode === null ? undefined : entry.presentationMode,
    profilesToAdd,
    summary: `Restored the layout from before “${entry.summary}” (${when})${profilesToAdd.length ? ` and ${profilesToAdd.length} deleted profile${profilesToAdd.length === 1 ? '' : 's'}` : ''}.`,
  };
}

/** Stores a snapshot on its own, for profile changes, which are saved with the settings rather than the device layout. */
export async function recordLayoutSnapshot(kind: LayoutChangeKind, summary: string, profilesBefore: unknown, now?: string): Promise<void> {
  const at = now ?? new Date().toISOString();
  await db.transaction('rw', db.settings, async () => {
    const prefs = await getDevicePrefs();
    const row = await db.settings.get(LAYOUT_HISTORY_ID);
    const entries = appendLayoutHistory(readEntries(row), snapshotEntry(prefs, { kind, summary, plan: () => null, profilesBefore }, at, []));
    if (entries) {
      const stored: LayoutHistoryRow = { id: LAYOUT_HISTORY_ID, format: LAYOUT_HISTORY_FORMAT, entries };
      await db.settings.put(stored as unknown as AppSettings);
    }
  });
}
