// Settings → Software Updates (Prompt 1.10C).
// Release notes and summaries are shown as plain text only. Nothing here renders HTML from release metadata.
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { computeNextAlarmTrigger } from '../../core/alarmSchedule';
import { musicPlayer } from '../../core/musicPlayer';
import { hasPendingEdits } from '../../core/pendingEdits';
import {
  CHECK_INTERVAL_HOURS, formatBytes, preInstallWarnings, storageShortfall, UPDATE_ERROR_LABELS,
  type PreInstallWarning, type UpdateHistoryEntry, type UpdatePhase,
} from '../../core/softwareUpdate';
import { getSoftwareUpdateManager } from '../../core/softwareUpdatePlatforms';
import { persistedTimeState } from '../../core/stopwatchService';

const PHASE_LABELS: Record<UpdatePhase, string> = {
  idle: 'Not checked yet',
  checking: 'Checking for updates…',
  up_to_date: 'Up to date',
  available: 'Update available',
  incompatible: 'Update not compatible with this device',
  downloading: 'Downloading…',
  verifying: 'Verifying download…',
  downloaded: 'Downloaded and verified — ready to install',
  permission_required: 'Android permission needed',
  installing: 'Installing…',
  restarting: 'Restarting…',
  installed: 'Update installed',
  cancelled: 'Cancelled',
  failed: 'Update failed',
};

const DOCS_URL = 'https://github.com/Iceessence/Planaday/blob/main/docs/deployment/SOFTWARE_UPDATES.md';

function when(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Never';
}

export interface SoftwareUpdatesPanelProps {
  serverVersion: string | null;
  simpleMode: boolean;
  lastBackupAt: string | null;
  backupBusy: boolean;
  onCreateBackup: () => Promise<void>;
  runningTimers: number;
  alarmRinging: boolean;
  alarmPayloads: Array<Record<string, unknown>>;
  pendingSyncCount: number;
}

export function SoftwareUpdatesPanel(props: SoftwareUpdatesPanelProps) {
  const manager = useMemo(() => getSoftwareUpdateManager(), []);
  const snap = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<UpdateHistoryEntry[]>([]);
  const [confirming, setConfirming] = useState<PreInstallWarning[] | null>(null);

  useEffect(() => { void manager.start(); void manager.refreshEnvironment(); }, [manager]);
  useEffect(() => { manager.setServerVersion(props.serverVersion); }, [manager, props.serverVersion]);
  const loadHistory = useCallback(async () => setHistory(await manager.listHistory(100)), [manager]);
  useEffect(() => { if (showHistory) void loadHistory(); }, [showHistory, loadHistory, snap.phase, snap.lastAttemptAt]);

  const { decision, manifest, installed, preferences: prefs } = snap;
  const isApp = snap.platform !== 'web';
  const selfUpdate = decision?.kind === 'available';
  const staged = selfUpdate && snap.staged?.version === decision.version ? snap.staged : null;
  const busy = ['checking', 'downloading', 'verifying', 'installing', 'restarting'].includes(snap.phase);
  const androidLabel = snap.platform === 'android';
  const shortfall = selfUpdate ? storageShortfall(snap.environment, decision.sizeBytes) : 0;
  const percent = snap.progress && snap.progress.totalBytes > 0
    ? Math.min(100, Math.floor((snap.progress.receivedBytes / snap.progress.totalBytes) * 100)) : null;

  const nextAlarmAtMs = useMemo(() => {
    const now = new Date();
    let earliest: number | null = null;
    for (const payload of props.alarmPayloads) {
      const next = computeNextAlarmTrigger(payload, now);
      if (next && (earliest === null || next.nextFireMs < earliest)) earliest = next.nextFireMs;
    }
    return earliest;
  }, [props.alarmPayloads, confirming]); // eslint-disable-line react-hooks/exhaustive-deps

  const beginInstall = () => {
    if (!manifest) return;
    setConfirming(preInstallWarnings({
      platform: snap.platform,
      now: Date.now(),
      lastBackupAt: props.lastBackupAt,
      pendingSyncCount: props.pendingSyncCount,
      unsavedEdits: hasPendingEdits(),
      runningTimers: props.runningTimers,
      stopwatchRunning: persistedTimeState.swRunning || persistedTimeState.extraStopwatches.some((s) => s.running),
      nextAlarmAtMs,
      alarmRinging: props.alarmRinging,
      musicPlaying: musicPlayer.getSnapshot().playing,
      manifest,
    }));
  };
  // A backup made from the confirmation refreshes the warnings with the new backup time.
  useEffect(() => { if (confirming) beginInstall(); }, [props.lastBackupAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = confirming?.some((w) => w.level === 'block') ?? false;
  const confirmInstall = async () => {
    setConfirming(null);
    await manager.downloadAndInstall();
  };

  const installLabel = androidLabel ? (staged ? 'Install Downloaded Update' : 'Download & Install') : 'Update & Restart';

  return (
    <div className="dp-stack" style={{ gap: 12 }} aria-labelledby="software-updates-heading">
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h4 id="software-updates-heading" style={{ margin: 0 }}>Software Updates</h4>
          {snap.testTrust && <span className="dp-pill" style={{ color: 'var(--dp-danger)' }}>Test update trust — not a production build</span>}
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span className="dp-pill">Installed {installed.version}{installed.versionCode ? ` · build ${installed.versionCode}` : ''}</span>
          <span className="dp-pill">
            {snap.platform === 'android' ? 'Android' : snap.platform === 'windows' ? 'Windows' : 'Browser'}
            {installed.arch ? ` · ${installed.arch}` : ''}
            {snap.platform === 'android' && installed.sdkInt ? ` · API ${installed.sdkInt}` : ''}
            {installed.distribution === 'play' ? ' · Google Play edition' : ''}
          </span>
          <span className="dp-pill">Server {props.serverVersion ?? 'not connected'}</span>
          <span className="dp-pill">Channel: Verified</span>
        </div>
        <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
          Last successful check: {when(snap.lastSuccessAt)} · Last attempt: {when(snap.lastAttemptAt)}
          {snap.nextCheckAt ? ` · Next automatic check: ${when(snap.nextCheckAt)}` : ' · Automatic checks are off'}
        </div>
      </div>

      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }} aria-live="polite">
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong role="status">{PHASE_LABELS[snap.phase]}</strong>
          {busy && <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Working…</span>}
        </div>
        {snap.error && (
          <p style={{ margin: 0, color: 'var(--dp-danger)', fontSize: '0.86rem' }}>
            {UPDATE_ERROR_LABELS[snap.error.kind]}: {snap.error.message}
          </p>
        )}
        {snap.notice && <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>{snap.notice}</p>}
        {snap.serverAdvice && (
          <p style={{ margin: 0, fontSize: '0.86rem', color: snap.serverAdvice.level === 'warning' ? 'var(--dp-danger)' : undefined }}>
            {snap.serverAdvice.message}
          </p>
        )}

        {manifest && decision && (
          <div className="dp-stack" style={{ gap: 4, fontSize: '0.86rem' }}>
            <div>
              Latest verified release: <strong>{manifest.release.version}</strong>
              {manifest.android && snap.platform === 'android' ? ` (build ${manifest.android.versionCode})` : ''}
              {' · '}published {when(manifest.release.publishedAt)}
            </div>
            {decision.kind === 'up_to_date' && <div>{decision.newerInstalled ? 'This device runs a newer build than the verified channel.' : 'You have the latest verified version.'}</div>}
            {decision.kind === 'incompatible' && <div style={{ color: 'var(--dp-danger)' }}>{UPDATE_ERROR_LABELS[decision.errorKind]}: {decision.message}</div>}
            {decision.kind === 'self_update_unavailable' && <div>{decision.message} Use the manual download instead.</div>}
            {selfUpdate && (
              <div>
                Download size {formatBytes(decision.sizeBytes)} · Free storage {formatBytes(snap.environment?.freeBytes ?? null)}
                {shortfall > 0 && <span style={{ color: 'var(--dp-danger)' }}> · Free {formatBytes(shortfall)} more first</span>}
              </div>
            )}
            {snap.skipped && <div>You skipped this version. Later versions are still offered.</div>}
            {snap.remindUntil && !snap.skipped && <div>Reminder snoozed until {when(snap.remindUntil)}.</div>}
            {manifest.release.summary.length > 0 && (
              <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                {manifest.release.summary.slice(0, 8).map((line, i) => <li key={i}>{line}</li>)}
              </ul>
            )}
            {!props.simpleMode && manifest.limitations.length > 0 && (
              <div className="dp-muted">Known limitations: {manifest.limitations.join(' ')}</div>
            )}
            {manifest.migration.schemaChanges && <div>Database upgrade: {manifest.migration.notes.join(' ') || 'This release upgrades local data.'}</div>}
            {manifest.backup.recommended && <div className="dp-muted">Backup: {manifest.backup.notes.join(' ') || 'A Full ZIP backup is recommended before updating.'}</div>}
            {!props.simpleMode && (
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Release {manifest.release.tag} · source {manifest.release.sourceCommit.slice(0, 12)} · sequence {manifest.sequence}
                {snap.platform === 'windows' && manifest.windows ? ` · Windows executable ${manifest.windows.authenticodeSigned ? 'Authenticode-signed' : 'not Authenticode-signed (integrity is checked with the signed SHA-256)'}` : ''}
              </div>
            )}
          </div>
        )}

        {snap.platform === 'web' && (
          <div className="dp-stack" style={{ gap: 4, fontSize: '0.86rem' }}>
            <div>The browser app is served by your Planaday server and updates with it.</div>
            {manifest?.docker && (
              <div className="dp-muted">
                In Dockge, open the Planaday stack and press Update to pull <code>{manifest.docker.repository}:{manifest.docker.channelTag ?? manifest.docker.versionTag}</code>.
                {!props.simpleMode && <> Verified digest <code>{manifest.docker.digest.slice(0, 19)}…</code>.</>}
              </div>
            )}
          </div>
        )}

        {percent !== null && (snap.phase === 'downloading' || snap.phase === 'verifying') && snap.progress && (
          <div className="dp-stack" style={{ gap: 4 }}>
            <div className="dp-progress-track" role="progressbar" aria-label="Update download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <div className="dp-progress-fill" style={{ width: `${percent}%`, background: 'var(--dp-accent)' }} />
            </div>
            <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
              {formatBytes(snap.progress.receivedBytes)} of {formatBytes(snap.progress.totalBytes)} ({percent}%)
            </span>
          </div>
        )}
        {staged && (
          <div style={{ fontSize: '0.84rem' }}>
            Verified {when(staged.verifiedAt)}: {formatBytes(staged.size)}, SHA-256 {staged.sha256.slice(0, 16)}…
            {snap.platform === 'android' ? ', package and signing certificate match this app.' : ', matches the signed release information.'}
          </div>
        )}
        {snap.phase === 'permission_required' && (
          <div style={{ fontSize: '0.86rem' }}>
            Android needs your permission for Planaday to install its own updates. Open the setting, allow
            {' '}<em>Install unknown apps</em> for Planaday, then return here. The verified download is kept.
          </div>
        )}
        {snap.phase === 'restarting' && snap.platform === 'windows' && (
          <div style={{ fontSize: '0.86rem' }}>Planaday closes, replaces its program file and reopens with the same profile and data.</div>
        )}
        {snap.lastInstalled && (
          <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
            Last installed update: {snap.lastInstalled.version}{snap.lastInstalled.versionCode ? ` (build ${snap.lastInstalled.versionCode})` : ''} on {when(snap.lastInstalled.at)}
          </div>
        )}

        {confirming && (
          <div className="dp-card dp-stack" role="group" aria-label="Before installing" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
            <strong>Before installing {decision?.version}</strong>
            {confirming.length === 0 && <span style={{ fontSize: '0.86rem' }}>Nothing needs your attention.</span>}
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.86rem' }}>
              {confirming.map((w) => (
                <li key={w.id} style={{ color: w.level === 'block' ? 'var(--dp-danger)' : undefined }}>{w.message}</li>
              ))}
            </ul>
            <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
              {androidLabel
                ? 'Android shows its own confirmation. Planaday closes while Android installs the update and keeps all data.'
                : 'Planaday closes and restarts with the same profile, data and credentials.'}
            </span>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-sm" disabled={props.backupBusy} onClick={() => void props.onCreateBackup()}>
                {props.backupBusy ? 'Creating backup…' : 'Create Full ZIP Backup'}
              </button>
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={blocked} onClick={() => void confirmInstall()}>
                {installLabel} Now
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirming(null)}>Not Now</button>
            </div>
          </div>
        )}

        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="dp-btn dp-btn-sm" disabled={snap.phase === 'checking'} onClick={() => void manager.check({ manual: true })}>
            Check for Updates
          </button>
          {isApp && selfUpdate && !staged && !busy && snap.phase !== 'permission_required' && (
            <button type="button" className="dp-btn dp-btn-sm" disabled={shortfall > 0} onClick={() => void manager.download()}>Download Update</button>
          )}
          {isApp && selfUpdate && !busy && snap.phase !== 'permission_required' && (
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={shortfall > 0 && !staged} onClick={beginInstall}>
              {installLabel}
            </button>
          )}
          {(snap.phase === 'downloading' || snap.phase === 'verifying') && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.cancelDownload()}>Cancel Download</button>
          )}
          {selfUpdate && (snap.phase === 'failed' || snap.phase === 'cancelled') && !staged && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.retry()}>Retry Download</button>
          )}
          {snap.phase === 'permission_required' && (
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void manager.openInstallPermissionSettings()}>
              Open Android Setting
            </button>
          )}
          {manifest && <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.openReleasePage()}>View Release Notes</button>}
          {(selfUpdate || decision?.kind === 'server_update') && !snap.skipped && !busy && (
            <>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.remindLater(24)}>Remind Me Later</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.skipVersion()}>Skip This Version</button>
            </>
          )}
          {snap.skipped && <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.unskip()}>Offer This Version Again</button>}
          {staged && !busy && <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.discardDownload()}>Delete Download</button>}
          {manifest && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.openReleasePage(manifest.release.notesUrl)}>Open Manual Download</button>
          )}
          <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showPrefs} onClick={() => setShowPrefs((v) => !v)}>Manage Update Preferences</button>
          <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>View Update History</button>
        </div>
      </div>

      {showPrefs && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 8, fontSize: '0.88rem' }}>
          <strong>Update preferences</strong>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.automaticChecks} onChange={(e) => void manager.setPreferences({ automaticChecks: e.target.checked })} />
            Check for updates automatically
          </label>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" disabled={!prefs.automaticChecks} checked={prefs.checkOnOpen} onChange={(e) => void manager.setPreferences({ checkOnOpen: e.target.checked })} />
            Check when Planaday opens
          </label>
          <label className="dp-row" style={{ gap: 8 }}>
            Check every
            <select className="dp-input" disabled={!prefs.automaticChecks} value={prefs.checkIntervalHours}
              onChange={(e) => void manager.setPreferences({ checkIntervalHours: Number(e.target.value) as typeof prefs.checkIntervalHours })}>
              {CHECK_INTERVAL_HOURS.map((h) => <option key={h} value={h}>{h < 24 ? `${h} hours` : h === 24 ? 'day' : h === 72 ? '3 days' : 'week'}</option>)}
            </select>
          </label>
          <span className="dp-muted" style={{ fontSize: '0.8rem' }}>{snap.backgroundChecks}</span>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.notifications} onChange={(e) => void manager.setPreferences({ notifications: e.target.checked })} />
            Notify me about new versions (silent, once per version, separate from alarms)
          </label>
          {isApp && (
            <>
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" checked={prefs.automaticDownloads} onChange={(e) => void manager.setPreferences({ automaticDownloads: e.target.checked })} />
                Download new versions automatically (installation still waits for you)
              </label>
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" disabled={!prefs.automaticDownloads} checked={prefs.wifiOnly} onChange={(e) => void manager.setPreferences({ wifiOnly: e.target.checked })} />
                Only on Wi-Fi or Ethernet
              </label>
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" disabled={!prefs.automaticDownloads} checked={prefs.allowMetered} onChange={(e) => void manager.setPreferences({ allowMetered: e.target.checked })} />
                Allow metered connections
              </label>
              <label className="dp-row" style={{ gap: 8 }}>
                Skip automatic downloads below
                <select className="dp-input" disabled={!prefs.automaticDownloads} value={prefs.minBatteryPercent}
                  onChange={(e) => void manager.setPreferences({ minBatteryPercent: Number(e.target.value) })}>
                  {[0, 15, 30, 50].map((p) => <option key={p} value={p}>{p === 0 ? 'any battery level' : `${p}% battery`}</option>)}
                </select>
              </label>
              <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                Automatic downloads also wait when free storage is low. Automatic installation is not offered:
                {androidLabel ? ' Android always asks you to confirm each installation.' : ' Planaday restarts only when you choose Update & Restart.'}
              </span>
            </>
          )}
          <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
            Release channel: Verified. Beta and Experimental channels are not offered yet. <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">How updates work</a>
          </span>
        </div>
      )}

      {showHistory && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 6, fontSize: '0.82rem' }}>
          <div className="dp-between">
            <strong>Update history (last 100 events on this device)</strong>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void manager.clearHistory().then(loadHistory)}>Clear History</button>
          </div>
          {history.length === 0 && <span className="dp-muted">No update events yet.</span>}
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {history.map((h) => (
              <li key={h.id ?? h.at}>
                {when(h.at)} · {h.event} · {h.outcome}
                {h.availableVersion ? ` · ${h.availableVersion}` : ''}
                {` · installed ${h.installedVersion}${h.installedBuild ? ` (${h.installedBuild})` : ''}`}
                {h.errorKind ? ` · ${UPDATE_ERROR_LABELS[h.errorKind]}` : ''}
                {h.message ? ` — ${h.message}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
