import type { LifeRecord } from './types';

export function isRecordVisibleForProfile(record: LifeRecord, profileId: string): boolean {
  return !profileId || profileId === 'all' || !record.ownerProfileId ||
    record.ownerProfileId === profileId || Boolean(record.sharedWithAll) ||
    Boolean(record.sharedWithProfileIds?.includes(profileId)) || record.assigneeId === profileId;
}
