import type { EntityLink, LifeRecord } from './types';

/** Older projects stored outgoing links in their payload. Keep reading those
 * saved IDs along with canonical links until the user removes them. */
export function projectAssetIds(project: LifeRecord): string[] {
  const legacy = Array.isArray(project.payload?.linkedRecordIds) ? project.payload.linkedRecordIds : [];
  return [...new Set<string>([
    ...legacy.filter((id: unknown): id is string => typeof id === 'string'),
    ...(project.links ?? []).filter(link => link.relation === 'asset' || link.relation === 'attached_note')
      .map(link => link.targetId),
  ])];
}

export function getRelatedRecords(record: LifeRecord, visibleRecords: LifeRecord[]) {
  const result = new Map<string, { record: LifeRecord; relation: EntityLink['relation'] | 'backlink' }>();
  const inScope = visibleRecords.filter(candidate => candidate.workspaceId === record.workspaceId &&
    !candidate.deletedAt && candidate.id !== record.id);
  const byId = new Map(inScope.map(candidate => [candidate.id, candidate]));
  for (const link of record.links ?? []) {
    const target = byId.get(link.targetId);
    if (target) result.set(target.id, { record: target, relation: link.relation });
  }
  if (record.type === 'project') {
    for (const id of projectAssetIds(record)) {
      const target = byId.get(id);
      if (target && !result.has(id)) result.set(id, { record: target, relation: 'asset' });
    }
  }
  for (const candidate of inScope) {
    if (!result.has(candidate.id) && (
      (candidate.links ?? []).some(link => link.targetId === record.id) ||
      (candidate.type === 'project' && Array.isArray(candidate.payload?.linkedRecordIds) &&
        candidate.payload.linkedRecordIds.includes(record.id))
    )) {
      result.set(candidate.id, { record: candidate, relation: 'backlink' });
    }
  }
  return [...result.values()];
}
