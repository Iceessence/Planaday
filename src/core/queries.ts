import { useLiveQuery } from 'dexie-react-hooks';
import { db, getOrInitSettings } from './db';
import { canAccessRecord, isRecordVisibleForProfile } from './recordVisibility';
import type { LifeRecord, RecordType } from './types';

const EMPTY: LifeRecord[] = [];

/**
 * Selective Dexie subscription querying ONLY `[workspaceId+type]` instead of scanning
 * the entire database across all workspaces and Trash on unrelated writes.
 */
export function useRecordsByType<P = Record<string, unknown>>(
  workspaceId: string,
  profileId: string,
  type: RecordType
): Array<LifeRecord<P>> {
  const rows =
    useLiveQuery(
      async () => {
        const list = await db.records
          .where('[workspaceId+type]')
          .equals([workspaceId, type])
          .toArray();
        return list.filter((r) => !r.deletedAt);
      },
      [workspaceId, type]
    ) ?? EMPTY;

  return rows.filter((r) => isRecordVisibleForProfile(r, profileId)) as Array<LifeRecord<P>>;
}

export function useRecordById<P = Record<string, unknown>>(
  recordId: string | null | undefined
): LifeRecord<P> | null {
  const row = useLiveQuery<LifeRecord | undefined>(
    async () => {
      if (!recordId) return undefined;
      const [record, settings] = await Promise.all([db.records.get(recordId), getOrInitSettings()]);
      return record && canAccessRecord(record, settings) ? record : undefined;
    },
    [recordId]
  );
  if (!row || row.deletedAt) return null;
  return row as LifeRecord<P>;
}

export async function getRecordsForDateWindow(
  workspaceId: string,
  startIso: string,
  endIso: string
): Promise<LifeRecord[]> {
  const rows = (
    await db.records
      .where('workspaceId')
      .equals(workspaceId)
      .toArray()
  ).filter((r) => !r.deletedAt);
  return rows.filter((r) => {
    const d = r.doDate || r.dueDate || (r.payload as { startDate?: string; date?: string; writtenForDate?: string } | undefined)?.startDate || (r.payload as { date?: string } | undefined)?.date || (r.payload as { writtenForDate?: string } | undefined)?.writtenForDate;
    if (!d) return r.type === 'event' && Boolean(r.recurrence);
    return d >= startIso && d <= endIso;
  });
}

export async function loadAllRecordsAcrossWorkspaces(): Promise<LifeRecord[]> {
  return db.records.toArray();
}
