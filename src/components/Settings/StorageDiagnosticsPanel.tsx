import React, { useCallback, useEffect, useState } from 'react';
import { useApp, useSyncState } from '../../core/AppContext';
import {
  collectStorageDiagnostics,
  formatByteSize,
  formatSanitizedDiagnosticsReport,
  type StorageDiagnosticsSnapshot,
} from '../../core/storageDiagnostics';
import { openNativeExactAlarmSettings, requestAlarmNotificationPermission } from '../../core/nativeAlarms';
import type { ServerStorageInfo } from '../../core/sync';

export interface StorageDiagnosticsPanelProps {
  serverStorage?: ServerStorageInfo | null;
}

export const StorageDiagnosticsPanel: React.FC<StorageDiagnosticsPanelProps> = ({ serverStorage = null }) => {
  const { settings, devicePrefs, storageHealth, pushToast } = useApp();
  const syncState = useSyncState();
  const [snapshot, setSnapshot] = useState<StorageDiagnosticsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setStatusMessage('');
    try {
      const next = await collectStorageDiagnostics({
        settings,
        devicePrefs,
        syncState,
        serverStorage,
        fallbackStorageHealth: storageHealth,
      });
      setSnapshot(next);
    } catch {
      setStatusMessage('Unable to read storage diagnostics right now. Local data was not modified.');
    } finally {
      setLoading(false);
    }
  }, [settings, devicePrefs, syncState, serverStorage, storageHealth]);

  // Load read-only diagnostics on demand when the panel mounts (and when serverStorage updates).
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const copySanitizedReport = async () => {
    if (!snapshot) return;
    const text = formatSanitizedDiagnosticsReport(snapshot);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setStatusMessage('Copied sanitized diagnostics (local paths, server addresses, account names and secrets omitted).');
        pushToast('Copied sanitized storage diagnostics.');
      } else {
        setStatusMessage('Clipboard unavailable on this device.');
      }
    } catch {
      setStatusMessage('Could not copy diagnostics to clipboard.');
    }
  };

  return (
    <section className="dp-card dp-stack" aria-label="Storage Diagnostics" style={{ padding: 14, gap: 10 }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h4 style={{ margin: 0 }}>Storage Diagnostics (Read-Only)</h4>
          <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
            Inspect local storage identity, schema version, record counts, pending sync operations, backups, and configured remote sync server without modifying any settings or data.
          </p>
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {snapshot && (
            <span
              className="dp-pill"
              style={{
                borderColor: snapshot.originMatches ? 'var(--dp-ok)' : 'var(--dp-danger)',
                color: snapshot.originMatches ? undefined : 'var(--dp-danger)',
              }}
            >
              {snapshot.originMatches ? 'Local Origin Verified ✓' : 'Local Origin Mismatch!'}
            </span>
          )}
          <button type="button" className="dp-btn dp-btn-sm" disabled={loading} onClick={() => void refresh()}>
            {loading ? 'Refreshing…' : 'Refresh Diagnostics'}
          </button>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            disabled={!snapshot || loading}
            onClick={() => void copySanitizedReport()}
          >
            Copy Sanitized Diagnostics
          </button>
        </div>
      </div>

      {snapshot && !snapshot.originMatches && (
        <div className="dp-banner danger" role="alert">
          <span>
            <strong>Storage origin mismatch detected:</strong> Planaday expected{' '}
            <code>{snapshot.expectedOrigin}</code> but opened on <code>{snapshot.actualOrigin}</code>. Existing
            IndexedDB records stored under the expected origin will not appear on a different origin. Keep existing
            app data intact and relaunch on the expected local origin.
          </span>
        </div>
      )}

      {snapshot && (
        <>
          <section className="dp-card dp-stack" aria-label="Technology information" style={{ padding: 10, gap: 4 }}>
            <strong>Technology information</strong>
            {snapshot.technology?.map(([label, value]) => <div key={label}>
              <span className="dp-muted">{label} </span><code>{value}</code>
            </div>)}
          </section>
          <div className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.8rem' }}>
            <strong>Local Storage Origin vs. Remote Docker Sync Server:</strong>{' '}
            <span className="dp-muted">{snapshot.originRoleExplanation}</span>
          </div>

          <div className="dp-grid-2" style={{ gap: 10, fontSize: '0.82rem' }}>
            <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
              <strong>Local Storage Identity</strong>
              <div>
                <span className="dp-muted">Runtime platform: </span>
                <code>{snapshot.platform}</code>
              </div>
              <div>
                <span className="dp-muted">Expected local origin: </span>
                <code style={{ overflowWrap: 'anywhere' }}>{snapshot.expectedOrigin}</code>
              </div>
              <div>
                <span className="dp-muted">Actual local origin: </span>
                <code style={{ overflowWrap: 'anywhere' }}>{snapshot.actualOrigin}</code>
              </div>
              <div>
                <span className="dp-muted">Application profile / data directory: </span>
                {snapshot.localProfileDir ? (
                  <>
                    <code style={{ overflowWrap: 'anywhere' }}>{snapshot.localProfileDir}</code>{' '}
                    <span className="dp-muted">(local-only; omitted when copied)</span>
                  </>
                ) : (
                  <span className="dp-muted">{snapshot.localProfileDirUnavailableReason ?? 'Unavailable'}</span>
                )}
              </div>
              {snapshot.desktopSingleInstanceLockHeld !== null && (
                <div>
                  <span className="dp-muted">Desktop single-instance lock: </span>
                  <strong>{snapshot.desktopSingleInstanceLockHeld ? 'Active ✓' : 'Inactive'}</strong>
                </div>
              )}
              {snapshot.desktopProfilePinned !== null && (
                <div>
                  <span className="dp-muted">Desktop profile folder: </span>
                  <strong>{snapshot.desktopProfilePinned ? 'Pinned ✓' : 'Command-line override (isolated profile)'}</strong>
                </div>
              )}
              {snapshot.legacyDesktopProfiles.length > 0 && (
                <div role="note">
                  <span className="dp-muted">Older desktop profile kept: </span>
                  <strong>{snapshot.legacyDesktopProfiles.map(p => p.name).join(', ')}</strong>
                  <div className="dp-muted">
                    {snapshot.legacyDesktopProfiles.some(p => p.hasLocalDatabase)
                      ? 'A build from before the Planaday rename stored data in this folder. Planaday does not use, move or delete it. If records you expect are missing, keep that folder and ask for a guided import rather than deleting it.'
                      : 'Left by a build from before the Planaday rename. Planaday does not use, move or delete it.'}
                  </div>
                </div>
              )}
              {snapshot.otherLocalDatabases && snapshot.otherLocalDatabases.length > 0 && (
                <div>
                  <span className="dp-muted">Other Planaday databases on this device: </span>
                  <strong>{snapshot.otherLocalDatabases.map(d => d.label).join(', ')}</strong>
                  <div className="dp-muted">Each account and the signed-out guest keep separate local data. Signing in to the matching account opens it.</div>
                </div>
              )}
              {snapshot.androidIdentity && (
                <>
                  <div>
                    <span className="dp-muted">Android package: </span>
                    <code>{snapshot.androidIdentity.packageName}</code> · v
                    {snapshot.androidIdentity.versionName ?? 'unknown'} (code{' '}
                    {snapshot.androidIdentity.versionCode ?? 'unknown'}, API{' '}
                    {snapshot.androidIdentity.androidApi ?? 'unknown'})
                  </div>
                  {snapshot.androidIdentity.signingCertificates.length > 0 && (
                    <div style={{ overflowWrap: 'anywhere' }}>
                      <span className="dp-muted">APK signer SHA-256: </span>
                      <code>{snapshot.androidIdentity.signingCertificates[0]}</code>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
              <strong>Database, Schema &amp; Health</strong>
              <div>
                <span className="dp-muted">Database name: </span>
                <code>{snapshot.databaseName}</code> ({snapshot.accountNamespaceLabel})
              </div>
              <div>
                <span className="dp-muted">Schema version: </span>
                Dexie v{snapshot.declaredSchemaVersion}
                {snapshot.liveSchemaVersion !== null ? ` (live v${snapshot.liveSchemaVersion})` : ' (live version unavailable)'}{' '}
                · Sync protocol v{snapshot.syncProtocolVersion} · App v{snapshot.releaseVersion}
              </div>
              <div>
                <span className="dp-muted">Estimated local database / origin size: </span>
                {snapshot.storageHealth.available ? (
                  <>
                    <strong>{formatByteSize(snapshot.storageHealth.usageBytes)}</strong>
                    {snapshot.storageHealth.quotaBytes ? ` / ${formatByteSize(snapshot.storageHealth.quotaBytes)}` : ''}
                    {typeof snapshot.storageHealth.percentUsed === 'number'
                      ? ` (${snapshot.storageHealth.percentUsed.toFixed(2)}%)`
                      : ''}
                  </>
                ) : (
                  <span className="dp-muted">Unavailable</span>
                )}
              </div>
              <div>
                <span className="dp-muted">Storage health: </span>
                <strong>{snapshot.storageHealth.statusLabel}</strong>
              </div>
              <div>
                <span className="dp-muted">Account scope: </span>
                {snapshot.remoteServer.signedInLabel}
              </div>
            </div>

            <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
              <strong>Local Counts &amp; Pending Sync Queue</strong>
              <div>
                <span className="dp-muted">Stored records: </span>
                <strong>{snapshot.counts.totalRecords}</strong> total ({snapshot.counts.activeRecords} active,{' '}
                {snapshot.counts.trashedRecords} in Trash)
              </div>
              <div>
                <span className="dp-muted">Attachments &amp; history: </span>
                {snapshot.counts.blobs} blobs ({snapshot.counts.unsyncedBlobs} unsynced
                {snapshot.counts.missingAttachmentRefs > 0 ? `, ${snapshot.counts.missingAttachmentRefs} missing ref(s)` : ''}) · {snapshot.counts.revisions}{' '}
                revisions · {snapshot.counts.timeLedger} time entries · {snapshot.counts.drafts} drafts
              </div>
              <div>
                <span className="dp-muted">Pending unsynchronized operations: </span>
                <strong>{snapshot.counts.pendingOutboxOps}</strong> queued outbox op(s)
                {snapshot.counts.outboxAwaitingConfirmation > 0 ? ` (${snapshot.counts.outboxAwaitingConfirmation} awaiting server confirmation)` : ''}
                {snapshot.counts.outboxBlockedOtherAccount > 0 ? ` (${snapshot.counts.outboxBlockedOtherAccount} blocked — other account)` : ''} ·{' '}
                <strong>{snapshot.counts.unresolvedConflicts}</strong> unresolved conflict(s)
              </div>
              <div>
                <span className="dp-muted">Timers &amp; stopwatches: </span>
                {snapshot.counts.activeTimers} active timer(s) · {snapshot.counts.pausedTimers} paused · {snapshot.counts.stopwatches} stopwatch(es)
              </div>
              <div>
                <span className="dp-muted">Offline music store: </span>
                {snapshot.counts.offlineMusicDownloads !== null ? (
                  <>
                    {snapshot.counts.offlineMusicDownloads} downloaded track(s) ·{' '}
                    {snapshot.counts.offlineMusicRatings ?? 0} rating(s) · {snapshot.counts.offlineMusicEvents ?? 0}{' '}
                    listening session(s)
                  </>
                ) : (
                  <span className="dp-muted">Unavailable</span>
                )}
              </div>
            </div>

            <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
              <strong>Backups, Verification &amp; Active Remote Server</strong>
              <div>
                <span className="dp-muted">Backup format: </span>
                <code>{snapshot.backups.backupFormatVersion}</code>
              </div>
              <div>
                <span className="dp-muted">Last local backup created: </span>
                {snapshot.backups.lastLocalBackupAt ? (
                  <>
                    {new Date(snapshot.backups.lastLocalBackupAt).toLocaleString()}
                    {snapshot.backups.lastLocalBackupFormat
                      ? ` (${snapshot.backups.lastLocalBackupFormat.toUpperCase()})`
                      : ''}
                  </>
                ) : (
                  <span className="dp-muted">None recorded on this device</span>
                )}
              </div>
              <div>
                <span className="dp-muted">Last verified backup: </span>
                {snapshot.backups.lastVerifiedBackupAt ? (
                  <>
                    {new Date(snapshot.backups.lastVerifiedBackupAt).toLocaleString()}
                    {snapshot.backups.lastVerifiedBackupSummary ? ` · ${snapshot.backups.lastVerifiedBackupSummary}` : ''}
                  </>
                ) : (
                  <span className="dp-muted">Not yet verified (use Verify Backup File in Backup &amp; Export)</span>
                )}
              </div>
              <div>
                <span className="dp-muted">Last restore: </span>
                {snapshot.backups.lastRestoreAt ? (
                  <>
                    {new Date(snapshot.backups.lastRestoreAt).toLocaleString()} (
                    {snapshot.backups.lastRestoreVerified ? 'verified ✓' : 'review report'})
                    {snapshot.backups.lastRestoreSummary ? ` · ${snapshot.backups.lastRestoreSummary}` : ''}
                  </>
                ) : (
                  <span className="dp-muted">None recorded on this device</span>
                )}
              </div>
              {snapshot.backups.pendingRestoreJournal && (
                <div role="alert" style={{ color: 'var(--dp-danger, #b3261e)' }}>
                  <strong>Interrupted restore detected:</strong> phase <code>{snapshot.backups.pendingRestoreJournal.phase}</code> (started {new Date(snapshot.backups.pendingRestoreJournal.startedAt).toLocaleString()}). Open Backup &amp; Export to recover or undo without resetting data.
                </div>
              )}
              <div>
                <span className="dp-muted">Last successful server SQLite backup: </span>
                {snapshot.backups.lastServerBackupAt ? (
                  <>
                    {new Date(snapshot.backups.lastServerBackupAt).toLocaleString()} (
                    {snapshot.backups.lastServerBackupCount ?? 0} stored)
                  </>
                ) : (
                  <span className="dp-muted">Unavailable (server offline or not connected)</span>
                )}
              </div>
              <div>
                <span className="dp-muted">Configured remote sync server: </span>
                {snapshot.remoteServer.primaryUrl ? (
                  <code style={{ overflowWrap: 'anywhere' }}>{snapshot.remoteServer.primaryUrl}</code>
                ) : (
                  <span className="dp-muted">None configured ({snapshot.remoteServer.operatingMode})</span>
                )}
              </div>
              {snapshot.remoteServer.fallbackUrls.length > 0 && (
                <div>
                  <span className="dp-muted">Configured alternate addresses: </span>
                  <code style={{ overflowWrap: 'anywhere' }}>{snapshot.remoteServer.fallbackUrls.join(', ')}</code>
                </div>
              )}
              <div>
                <span className="dp-muted">Active remote endpoint: </span>
                {snapshot.remoteServer.activeConnectedUrl ? (
                  <code style={{ overflowWrap: 'anywhere' }}>{snapshot.remoteServer.activeConnectedUrl}</code>
                ) : (
                  <span className="dp-muted">Not currently connected</span>
                )}
                {snapshot.remoteServer.lastSyncAt
                  ? ` · Last sync ${new Date(snapshot.remoteServer.lastSyncAt).toLocaleString()} (seq ${snapshot.remoteServer.lastSyncSeq})`
                  : ''}
              </div>
            </div>
          </div>
          {snapshot.migration && (
            <div className="dp-stack" style={{ gap: 4, fontSize: '0.84rem' }} aria-label="Upgrade and recovery">
              <strong>Upgrade, credentials and recovery</strong>
              <div>
                <span className="dp-muted">Previous release on this device: </span>
                {snapshot.migration.previousReleaseVersion
                  ? `v${snapshot.migration.previousReleaseVersion} (schema v${snapshot.migration.previousSchemaVersion ?? '?'})`
                  : 'Unknown (first run or not recorded)'}
              </div>
              <div>
                <span className="dp-muted">Credential storage: </span>
                {snapshot.migration.credentialStorage.status} ({snapshot.migration.credentialStorage.backend}) · Sync sign-in:{' '}
                {snapshot.migration.credentialStorage.syncToken} · Push topic: {snapshot.migration.credentialStorage.pushTopic}
                {snapshot.migration.credentialStorage.lastError ? ` · Last error: ${snapshot.migration.credentialStorage.lastError}` : ''}
                {snapshot.migration.credentialStorage.rotatedAt && <span> · This device’s sign-in has been replaced</span>}
                {snapshot.migration.credentialStorage.legacySignInMayBeExposed && <p role="status">An older system backup may contain this sign-in. Replace it in Sync settings.</p>}
                {snapshot.migration.credentialStorage.legacyNotificationMayBeExposed && <p>Review your previous notification relay address in Notifications &amp; Sound.</p>}
              </div>
              <div>
                <span className="dp-muted">Bound sync server: </span>
                {snapshot.migration.boundServer ?? 'None'}
                {snapshot.migration.syncEpoch !== null ? ` (epoch ${snapshot.migration.syncEpoch})` : ''}
              </div>
              <div>
                <span className="dp-muted">Alarm scheduling &amp; permissions: </span>
                {snapshot.migration.alarmScheduling.enabledAlarms} enabled ·{' '}
                {snapshot.migration.alarmScheduling.lastReconciledAt
                  ? `reconciled ${new Date(snapshot.migration.alarmScheduling.lastReconciledAt).toLocaleTimeString()}`
                  : 'not yet reconciled'} ·{' '}
                {snapshot.migration.alarmScheduling.nativeAvailable ? 'native scheduler available' : 'native scheduler not available here'}
                {snapshot.migration.alarmScheduling.notificationsEnabled === false ? ' · notifications blocked' : ''}
                {snapshot.migration.alarmScheduling.exactAlarmsAllowed === false ? ' · exact alarms not allowed' : ''}
                {snapshot.migration.alarmScheduling.inexactAlarmCount > 0 ? ` · ${snapshot.migration.alarmScheduling.inexactAlarmCount} inexact alarm warning(s)` : ''}
              </div>
              {(snapshot.migration.alarmScheduling.exactAlarmsAllowed === false || snapshot.migration.alarmScheduling.notificationsEnabled === false) && (
                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {snapshot.migration.alarmScheduling.exactAlarmsAllowed === false && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void openNativeExactAlarmSettings()}>
                      Open Exact Alarm Settings
                    </button>
                  )}
                  {snapshot.migration.alarmScheduling.notificationsEnabled === false && (
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void requestAlarmNotificationPermission()}>
                      Request Notification Permission
                    </button>
                  )}
                </div>
              )}
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {snapshot.migration.recoveryOptions.map(option => <li key={option}>{option}</li>)}
              </ul>
            </div>
          )}
          <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
            Snapshot taken {new Date(snapshot.collectedAt).toLocaleTimeString()} · Read-only on-demand check (no background scanning, no settings modified).
          </div>
        </>
      )}

      {statusMessage && (
        <p role="status" className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
          {statusMessage}
        </p>
      )}
    </section>
  );
};
