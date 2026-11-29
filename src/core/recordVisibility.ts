import type { AppSettings, LifeRecord, ViewDataScope } from './types';

export function isRecordVisibleForProfile(record: LifeRecord, profileId: string): boolean {
  return (
    !profileId ||
    profileId === 'all' ||
    !record.ownerProfileId ||
    record.ownerProfileId === profileId ||
    Boolean(record.sharedWithAll) ||
    Boolean(record.sharedWithProfileIds?.includes(profileId)) ||
    record.assigneeId === profileId
  );
}

export function isRecordShared(record: LifeRecord): boolean {
  if (record.sharePermission === 'read' || record.sharePermission === 'edit') return true;
  if (record.sharedWithAll) return true;
  if (Array.isArray(record.sharedWithProfileIds) && record.sharedWithProfileIds.length > 0) return true;
  if (Array.isArray(record.sharedWithUserIds) && record.sharedWithUserIds.length > 0) return true;
  return false;
}

export function isRecordReadOnly(record: LifeRecord): boolean {
  return record.sharePermission === 'read';
}

export function canAccessRecord(record: LifeRecord, settings: Pick<AppSettings,
  'activeWorkspaceId' | 'activeProfileId' | 'signedInUserId'>): boolean {
  if (!isRecordVisibleForProfile(record, settings.activeProfileId)) return false;
  if (record.sharePermission === 'read' || record.sharePermission === 'edit') return Boolean(settings.signedInUserId);
  if (record.ownerUserId && record.ownerUserId !== (settings.signedInUserId ?? 'usr_owner')) return false;
  return record.workspaceId === settings.activeWorkspaceId;
}

export function filterRecordsByViewScope<T extends LifeRecord>(
  records: T[],
  scope: ViewDataScope | undefined
): T[] {
  if (!scope || scope === 'combined') return records;
  if (scope === 'shared') {
    return records.filter((r) => isRecordShared(r));
  }
  // 'personal': records owned by the user (exclude records owned by others shared with me)
  return records.filter((r) => r.sharePermission !== 'read' && r.sharePermission !== 'edit');
}
