import { db, type DraftRecoveryEntry } from './db';
import { canonicalDailyJournalId, canonicalPeriodReflectionId } from './dailyNotes';
import type { LifeRecord } from './types';

/**
 * Legacy label-prefixed recovery draft keys where the record ID sits in segment 1
 * (`<prefix>:<recordId>` or `<prefix>:<recordId>:<subId>`).
 */
export const LEGACY_RECORD_PREFIXES = new Set<string>([
  'book-chap',
  'gdd',
  'project-title',
  'project-desc',
  'lab_res',
  'lab_email',
  'lab_mt',
  'space-notes',
  'thought',
  'slide-notes',
]);

/**
 * Legacy scope-prefixed keys (`<prefix>:<workspaceId>:<profileId>:...`) where either
 * a real record ID sits in segment 3 (`digipg`) or the draft is bound to a scoped
 * date/period/book record (`diary`, `today`, `priorities`, `reflection`, `digibook`).
 */
export const LEGACY_SCOPE_PREFIXES = new Set<string>([
  'digipg',
  'digibook',
  'diary',
  'today',
  'priorities',
  'reflection',
]);

export interface ParsedDraftKey {
  rawKey: string;
  /** True for non-record keys (`settings:*`, `none:*`, or empty). Never purged as a revoked record. */
  isNonRecord: boolean;
  /** Canonical LifeRecord ID if the key directly names one; empty string for date/period/book scope keys or non-record keys. */
  recordId: string;
  /** Field path within the record (or legacy prefix descriptor). */
  field: string;
  /** Legacy prefix if this key did not start with the record ID. */
  legacyPrefix?: string;
  /** Scoped workspace ID for legacy scope-prefixed keys. */
  scopeWorkspaceId?: string;
  /** Scoped profile ID for legacy scope-prefixed keys. */
  scopeProfileId?: string;
  /** Date (`YYYY-MM-DD`) or period key (`2026-W49`, `2026-12`, etc.) for scope-prefixed keys. */
  scopeDateOrPeriod?: string;
}

/**
 * Parse any canonical (`${recordId}:${field}` / bare `${recordId}`) or legacy prefixed
 * recovery-draft key into structured ownership metadata.
 */
export function parseDraftKey(rawKey: string): ParsedDraftKey {
  const key = (rawKey ?? '').trim();
  if (!key || key.startsWith('none:') || key === 'none' || key.startsWith('settings:')) {
    return { rawKey: key, isNonRecord: true, recordId: '', field: key };
  }

  const parts = key.split(':');
  const first = parts[0] ?? '';

  if (LEGACY_RECORD_PREFIXES.has(first) && parts.length >= 2 && parts[1]) {
    const recordId = parts[1];
    const sub = parts.slice(2).join(':');
    const field = sub ? `${first}:${sub}` : first;
    return {
      rawKey: key,
      isNonRecord: false,
      recordId,
      field,
      legacyPrefix: first,
    };
  }

  if (LEGACY_SCOPE_PREFIXES.has(first) && parts.length >= 4) {
    const scopeWorkspaceId = parts[1] ?? '';
    const scopeProfileId = parts[2] ?? '';
    if (first === 'digipg') {
      // digipg:<workspaceId>:<profileId>:<pageId>:<title|body>
      const pageId = parts[3] ?? '';
      const field = parts.slice(4).join(':') || 'body';
      return {
        rawKey: key,
        isNonRecord: false,
        recordId: pageId,
        field: `digipg:${field}`,
        legacyPrefix: first,
        scopeWorkspaceId,
        scopeProfileId,
      };
    }
    if (first === 'digibook') {
      // digibook:<workspaceId>:<profileId>:subtitle
      return {
        rawKey: key,
        isNonRecord: false,
        recordId: '',
        field: parts.slice(3).join(':') || 'subtitle',
        legacyPrefix: first,
        scopeWorkspaceId,
        scopeProfileId,
      };
    }
    if (first === 'priorities' || first === 'reflection') {
      // priorities / reflection: <prefix>:<ws>:<profile>:<periodKey> (periodKey may contain ':', e.g. week:2026-W49)
      const scopeDateOrPeriod = parts.slice(3).join(':');
      return {
        rawKey: key,
        isNonRecord: false,
        recordId: '',
        field: first,
        legacyPrefix: first,
        scopeWorkspaceId,
        scopeProfileId,
        scopeDateOrPeriod,
      };
    }
    // diary / today: <prefix>:<ws>:<profile>:<date>[:<field...>]
    const scopeDateOrPeriod = parts[3] ?? '';
    const field = parts.slice(4).join(':') || first;
    return {
      rawKey: key,
      isNonRecord: false,
      recordId: '',
      field: `${first}:${field}`,
      legacyPrefix: first,
      scopeWorkspaceId,
      scopeProfileId,
      scopeDateOrPeriod,
    };
  }

  // Canonical `${recordId}:${field}` or bare `${recordId}`
  const recordId = first;
  const field = parts.slice(1).join(':') || 'body';
  return {
    rawKey: key,
    isNonRecord: false,
    recordId,
    field,
  };
}

function recordDateOrPeriod(record: LifeRecord): string | null {
  const payload = (record.payload ?? {}) as Record<string, unknown>;
  if (typeof payload.date === 'string' && payload.date) return payload.date;
  if (typeof payload.periodKey === 'string' && payload.periodKey) return payload.periodKey;
  if (typeof payload.sourcePlannerDate === 'string' && payload.sourcePlannerDate) return payload.sourcePlannerDate;
  if (typeof payload.writtenForDate === 'string' && payload.writtenForDate) return payload.writtenForDate;
  if (typeof record.doDate === 'string' && record.doDate) return record.doDate;
  if (typeof record.dueDate === 'string' && record.dueDate) return record.dueDate;
  return null;
}

function plannerBookContainsPage(record: LifeRecord, pageId: string): boolean {
  const pages = (record.payload as { pages?: Array<{ id?: string }> } | undefined)?.pages;
  if (!Array.isArray(pages) || pages.length === 0) return true;
  return pages.some((page) => page?.id === pageId);
}

function matchesScopeProfile(scopeProfileId: string | undefined, record: LifeRecord): boolean {
  if (!scopeProfileId || scopeProfileId === 'all') return true;
  if (!record.ownerProfileId) return true;
  return record.ownerProfileId === scopeProfileId;
}

/**
 * Determine whether a stored recovery draft entry belongs to any revoked shared record.
 * Never matches `settings:*`, `none:*`, or unrelated records with similar prefixes (e.g. `rec-10` vs `rec-1`).
 */
export function draftBelongsToRevokedRecords(
  entry: Pick<DraftRecoveryEntry, 'key' | 'recordId'>,
  revokedIds: ReadonlySet<string>,
  revokedRecords: readonly LifeRecord[] = [],
): boolean {
  if (revokedIds.size === 0 && revokedRecords.length === 0) return false;
  const parsed = parseDraftKey(entry.key);
  if (parsed.isNonRecord) return false;

  // Direct exact match against stored recordId or parsed recordId (canonical + legacy label-prefixed + digipg)
  if (entry.recordId && revokedIds.has(entry.recordId)) return true;
  if (parsed.recordId && revokedIds.has(parsed.recordId)) return true;

  // Deterministic canonical record IDs for orphaned scoped drafts even if the local record was already evicted
  if (parsed.legacyPrefix && parsed.scopeWorkspaceId && parsed.scopeDateOrPeriod) {
    const prof = parsed.scopeProfileId === 'all' ? null : parsed.scopeProfileId;
    if (parsed.legacyPrefix === 'today') {
      const canonJournal = canonicalDailyJournalId(parsed.scopeWorkspaceId, prof, parsed.scopeDateOrPeriod);
      if (revokedIds.has(canonJournal)) return true;
      if (prof) {
        const sharedJournal = canonicalDailyJournalId(parsed.scopeWorkspaceId, null, parsed.scopeDateOrPeriod);
        if (revokedIds.has(sharedJournal)) return true;
      }
    }
    if (parsed.legacyPrefix === 'priorities' || parsed.legacyPrefix === 'reflection') {
      const canonReflection = canonicalPeriodReflectionId(parsed.scopeWorkspaceId, prof, parsed.scopeDateOrPeriod);
      if (revokedIds.has(canonReflection)) return true;
      if (prof) {
        const sharedReflection = canonicalPeriodReflectionId(parsed.scopeWorkspaceId, null, parsed.scopeDateOrPeriod);
        if (revokedIds.has(sharedReflection)) return true;
      }
    }
  }

  // Scope-keyed legacy drafts matched against revoked shared record metadata (workspace + type + date/period)
  if (parsed.legacyPrefix && parsed.scopeWorkspaceId && revokedRecords.length > 0) {
    for (const rec of revokedRecords) {
      if (rec.workspaceId !== parsed.scopeWorkspaceId) continue;
      if (!matchesScopeProfile(parsed.scopeProfileId, rec)) continue;
      if (parsed.legacyPrefix === 'digibook' && rec.type === 'planner_book') return true;
      if (parsed.legacyPrefix === 'digipg' && rec.type === 'planner_book' && parsed.recordId && plannerBookContainsPage(rec, parsed.recordId)) {
        return true;
      }
      const recDate = recordDateOrPeriod(rec);
      if (!recDate || !parsed.scopeDateOrPeriod || recDate !== parsed.scopeDateOrPeriod) continue;
      if ((parsed.legacyPrefix === 'diary' || parsed.legacyPrefix === 'today') && (rec.type === 'diary' || rec.type === 'note')) {
        return true;
      }
      if ((parsed.legacyPrefix === 'priorities' || parsed.legacyPrefix === 'reflection') && rec.type === 'period_reflection') {
        return true;
      }
    }
  }
  return false;
}

/**
 * Purge all canonical and legacy recovery drafts belonging to revoked shared records
 * from `db.drafts` inside or outside an active Dexie transaction.
 */
export async function purgeRevokedDraftsFromDb(
  revokedIds: readonly string[],
  revokedRecords: readonly LifeRecord[] = [],
): Promise<string[]> {
  const idSet = new Set(revokedIds.filter(Boolean));
  for (const r of revokedRecords) {
    if (r?.id) idSet.add(r.id);
  }
  if (idSet.size === 0) return [];
  const allDrafts = await db.drafts.toArray();
  const doomedKeys = allDrafts
    .filter((entry) => draftBelongsToRevokedRecords(entry, idSet, revokedRecords))
    .map((entry) => entry.key);
  if (doomedKeys.length > 0) {
    await db.drafts.bulkDelete(doomedKeys);
  }
  return doomedKeys;
}

export type RevocationListener = (revokedIds: ReadonlySet<string>, revokedRecords: readonly LifeRecord[]) => void;

const revocationListeners = new Set<RevocationListener>();

/** Subscribe live buffered editors so a background revocation immediately drops their active draft without resurrection. */
export function subscribeRecordRevocation(listener: RevocationListener): () => void {
  revocationListeners.add(listener);
  return () => { revocationListeners.delete(listener); };
}

/** Broadcast revoked shared record IDs to mounted buffered editors after local eviction. */
export function notifyRevokedRecords(
  revokedIds: readonly string[],
  revokedRecords: readonly LifeRecord[] = [],
): void {
  const idSet = new Set(revokedIds.filter(Boolean));
  for (const r of revokedRecords) {
    if (r?.id) idSet.add(r.id);
  }
  if (idSet.size === 0) return;
  for (const listener of [...revocationListeners]) {
    try {
      listener(idSet, revokedRecords);
    } catch {
      // Never block sync cleanup on a listener error
    }
  }
}
