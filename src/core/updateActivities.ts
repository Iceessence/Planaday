// 2.4.1A1-M1: ongoing work an update would interrupt, read at the moment an installation is about to start.
// Shared by the manual confirmation (Settings → Software Updates) and the automatic installation guard.
import { getMusicSyncStatus } from './musicSync';
import { offlineMusicManager } from './offlineMusic';
import { backupRestoreInProgress } from './restoreActivity';
import { getSyncState } from './sync';

export function ongoingActivities(): { syncInProgress: boolean; offlineDownloadsActive: number; restoreInProgress: boolean } {
  return {
    syncInProgress: getSyncState().status === 'syncing' || getMusicSyncStatus().phase === 'syncing',
    offlineDownloadsActive: offlineMusicManager.getJobsSnapshot().filter((j) => j.status === 'queued' || j.status === 'downloading').length,
    restoreInProgress: backupRestoreInProgress(),
  };
}
