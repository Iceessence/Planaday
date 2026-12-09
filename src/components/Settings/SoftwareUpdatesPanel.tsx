// Settings → Software Updates (Prompt 1.10C; AI Verified and Personally Verified since 2.4.1A1-M1, GOV-2026-12-07).
// Release notes, summaries and verification reports are shown as plain text only. Nothing here renders HTML from release
// metadata. Personally Verified records are created only by the person's own click (see personalVerification.ts).
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { computeNextAlarmTrigger } from '../../core/alarmSchedule';
import { musicPlayer } from '../../core/musicPlayer';
import { hasPendingEdits } from '../../core/pendingEdits';
import { activeRecordFor, latestPersonallyVerified, MAX_PERSONAL_NOTES, type PersonalVerificationRecord } from '../../core/personalVerification';
import {
  evidenceSummary, sectionsByLevel, VERIFICATION_LEVEL_DESCRIPTIONS, VERIFICATION_LEVEL_LABELS, VERIFICATION_RESULT_LABELS,
  type ReleaseNotesGroups, type ReleaseVerificationReport,
} from '../../core/releaseVerification';
import {
  CHECK_INTERVAL_HOURS, formatBytes, preInstallWarnings, storageShortfall, UPDATE_ERROR_LABELS,
  type PreInstallWarning, type UpdateHistoryEntry, type UpdatePhase,
} from '../../core/softwareUpdate';
import { getSoftwareUpdateManager } from '../../core/softwareUpdatePlatforms';
import { describeNetwork } from '../../core/networkInfo';
import type { SoftwareUpdateManager } from '../../core/softwareUpdateManager';
import { persistedTimeState } from '../../core/stopwatchService';
import { ongoingActivities } from '../../core/updateActivities';
import type { ChangelogRelease } from '../../data/changelog';
import { NEWEST_RECORDED_VERIFIED, VERIFIED_CHANNEL_HISTORY, verifiedSequenceOf } from '../../data/verifiedReleases';
import { compareReleaseVersions } from '../../core/updateSecurity';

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

const REPO = 'https://github.com/Iceessence/Planaday/';
const DOCS_URL = `${REPO}blob/main/docs/deployment/SOFTWARE_UPDATES.md`;
const RELEASES_URL = `${REPO}releases`;
const PLATFORM_LABEL = { android: 'Android', windows: 'Windows', web: 'Browser' } as const;

function when(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Never';
}

function day(iso: string | null | undefined): string {
  const date = new Date(iso ?? '');
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : '';
}

const summaryStyle: React.CSSProperties = { cursor: 'pointer', fontWeight: 600 };
const small: React.CSSProperties = { fontSize: '0.8rem' };

/** A GitHub issue form carrying only the version, build, platform and channel. Nothing personal, no notes. */
export function problemReportUrl(input: { version: string; versionCode: number | null; platform: keyof typeof PLATFORM_LABEL; arch: string | null; sdkInt: number | null; sequence: number | null }): string {
  const platform = [PLATFORM_LABEL[input.platform], input.platform === 'android' && input.sdkInt ? `API ${input.sdkInt}` : '', input.arch ?? ''].filter(Boolean).join(' · ');
  const body = [
    `Version: ${input.version}${input.versionCode ? ` (build ${input.versionCode})` : ''}`,
    `Platform: ${platform}`,
    `Update channel: AI Verified${input.sequence ? `, sequence ${input.sequence}` : ''}`,
    '',
    'What happened:',
    '',
    'What I expected:',
    '',
    'Please leave out personal data. Planaday added nothing else to this report.',
  ].join('\n');
  return `${REPO}issues/new?title=${encodeURIComponent(`Problem in Planaday ${input.version}`)}&body=${encodeURIComponent(body)}`;
}

function NotesGroups({ notes, fallback, limit }: { notes: ReleaseNotesGroups | null; fallback: string[]; limit: number }) {
  if (!notes) {
    return fallback.length ? <ul style={{ margin: '4px 0', paddingLeft: 18 }}>{fallback.slice(0, limit).map((line, i) => <li key={i}>{line}</li>)}</ul> : null;
  }
  const groups: Array<[string, string[]]> = [['Added', notes.added], ['Improved', notes.improved], ['Fixed', notes.fixed], ['Known issues', notes.knownIssues]];
  return (
    <div className="dp-stack" style={{ gap: 4 }}>
      {groups.filter(([, items]) => items.length).map(([label, items]) => (
        <div key={label}>
          <strong style={{ fontSize: '0.82rem' }}>{label}</strong>
          <ul style={{ margin: '2px 0', paddingLeft: 18 }}>{items.slice(0, limit).map((line, i) => <li key={i}>{line}</li>)}</ul>
        </div>
      ))}
    </div>
  );
}

function VerificationReport({ report, simpleMode, onOpenRun }: { report: ReleaseVerificationReport; simpleMode: boolean; onOpenRun: (url: string) => void }) {
  const groups = sectionsByLevel(report);
  const m = report.metrics;
  const metricRows: Array<[string, string]> = [];
  if (m.testFiles !== undefined && m.testsPassed !== undefined) metricRows.push(['Automated tests', `${m.testsPassed.toLocaleString()} passed, ${m.testsFailed ?? 0} failed, ${m.testsSkipped ?? 0} skipped in ${m.testFiles} files`]);
  if (m.ciJobs !== undefined) metricRows.push(['CI jobs on the release commit', `${m.ciJobsPassed ?? 0} of ${m.ciJobs} passed`]);
  if (m.interactionChecks !== undefined) metricRows.push(['Interface checks', `${m.interactionChecks.toLocaleString()} checks in ${m.interactionConfigurations ?? 0} configurations, ${m.interactionFindings ?? 0} findings`]);
  if (m.capabilitiesRemoved !== undefined) metricRows.push(['Features compared with earlier releases', `${m.capabilitiesRemoved} removed, ${m.capabilitiesAdded ?? 0} added, ${m.capabilitiesChanged ?? 0} changed`]);
  if (m.dockerAssertionsTotal !== undefined) metricRows.push(['Server upgrade checks', `${(m.dockerAssertionsPassed ?? 0).toLocaleString()} of ${m.dockerAssertionsTotal.toLocaleString()} passed across ${m.dockerBaselines ?? 0} earlier server versions`]);
  return (
    <div className="dp-stack" style={{ gap: 8, fontSize: '0.84rem' }}>
      <span className="dp-muted" style={small}>
        Built from the evidence recorded for {report.version} (source {report.sourceCommit.slice(0, 12)}) on {when(report.verifiedAt)}.
        Each part says how it was tested. Nothing here means every feature was tested on a physical phone or PC.
      </span>
      {groups.map(({ level, sections }) => (
        <div key={level} className="dp-stack" style={{ gap: 4 }} data-level={level}>
          <strong>{VERIFICATION_LEVEL_LABELS[level]}</strong>
          <span className="dp-muted" style={small}>{VERIFICATION_LEVEL_DESCRIPTIONS[level]}</span>
          {sections.map((section) => (
            <details key={section.id} data-section={section.id}>
              <summary style={{ cursor: 'pointer' }}>
                {section.title} — <span style={{ color: section.result === 'failed' ? 'var(--dp-danger)' : undefined }}>{VERIFICATION_RESULT_LABELS[section.result]}</span>
              </summary>
              <ul style={{ margin: '2px 0', paddingLeft: 18 }}>{section.facts.map((fact, i) => <li key={i}>{fact}</li>)}</ul>
            </details>
          ))}
        </div>
      ))}
      {!simpleMode && metricRows.length > 0 && (
        <table style={{ borderCollapse: 'collapse', fontSize: '0.8rem' }}>
          <tbody>
            {metricRows.map(([label, value]) => (
              <tr key={label}><th scope="row" style={{ textAlign: 'left', paddingRight: 8, fontWeight: 500 }}>{label}</th><td>{value}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {!simpleMode && (report.runs.native || report.runs.dockerPublication) && (
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {report.runs.native && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenRun(`${REPO}actions/runs/${report.runs.native}`)}>Open App Build Run</button>}
          {report.runs.dockerPublication && <button type="button" className="dp-btn dp-btn-sm" onClick={() => onOpenRun(`${REPO}actions/runs/${report.runs.dockerPublication}`)}>Open Server Publication Run</button>}
        </div>
      )}
    </div>
  );
}

function PersonalForm(props: {
  manager: SoftwareUpdateManager; version: string; onDone: (message: string) => void; onCancel: () => void;
}) {
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const identity = props.manager.personalIdentity(props.version);
  return (
    <div className="dp-card dp-stack" role="group" aria-label={`Mark ${props.version} as Personally Verified`} style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
      <strong>Mark {props.version} as Personally Verified</strong>
      <span style={{ fontSize: '0.84rem' }}>
        Your own record that you tested this release on this device. It is optional, never blocks updates, and does not mean every feature was tested.
        It stays on this device: it is not synced, not in backups and never published.
      </span>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.8rem' }}>
        <li>Version {identity.version}{identity.versionCode ? ` · build ${identity.versionCode}` : ''}</li>
        <li>Platform {identity.deviceLabel}</li>
        <li>{identity.artifactSha256 ? `Package SHA-256 ${identity.artifactSha256.slice(0, 16)}…` : 'Package identity: not known on this device'}</li>
        {identity.sourceCommit && <li>Source {identity.sourceCommit.slice(0, 12)}</li>}
      </ul>
      <label className="dp-stack" style={{ gap: 4, fontSize: '0.84rem' }}>
        Notes (optional, private to this device)
        <textarea className="dp-input" rows={3} maxLength={MAX_PERSONAL_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="What you tested, for example alarms after a restart" />
      </label>
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" disabled={saving}
          onClick={async (e) => {
            setSaving(true);
            const result = await props.manager.markPersonallyVerified({ version: props.version, notes }, e.nativeEvent);
            setSaving(false);
            props.onDone(result.message);
          }}>
          I Tested This Release Myself
        </button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={props.onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function RevokeForm(props: { manager: SoftwareUpdateManager; record: PersonalVerificationRecord; onDone: (message: string) => void; onCancel: () => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="dp-card dp-stack" role="group" aria-label={`Revoke Personally Verified for ${props.record.version}`} style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
      <span style={{ fontSize: '0.84rem' }}>Revoke Personally Verified for {props.record.version}? The record and its revocation stay in the history.</span>
      <label className="dp-stack" style={{ gap: 4, fontSize: '0.84rem' }}>
        Reason (optional, private)
        <input className="dp-input" maxLength={MAX_PERSONAL_NOTES} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="dp-row" style={{ gap: 6 }}>
        <button type="button" className="dp-btn dp-btn-sm dp-btn-primary"
          onClick={async (e) => props.onDone((await props.manager.revokePersonalVerification(props.record.id, note, e.nativeEvent)).message)}>
          Revoke
        </button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={props.onCancel}>Cancel</button>
      </div>
    </div>
  );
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
  const [showReleases, setShowReleases] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [history, setHistory] = useState<UpdateHistoryEntry[]>([]);
  const [confirming, setConfirming] = useState<PreInstallWarning[] | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [personalMessage, setPersonalMessage] = useState<string | null>(null);
  // The manager reads this list when it starts; refreshing it re-renders only when it changed.
  const [ranHere, setRanHere] = useState<string[]>(() => manager.cachedVersionsRunHere() ?? []);
  const [changelog, setChangelog] = useState<ChangelogRelease[] | null>(null);

  useEffect(() => { void manager.start(); void manager.refreshEnvironment(); }, [manager]);
  useEffect(() => { manager.setServerVersion(props.serverVersion); }, [manager, props.serverVersion]);
  const loadHistory = useCallback(async () => setHistory(await manager.listHistory(100)), [manager]);
  useEffect(() => { if (showHistory) void loadHistory(); }, [showHistory, loadHistory, snap.phase, snap.lastAttemptAt, snap.personal]);
  useEffect(() => {
    void manager.versionsRunHere().then((next) => setRanHere((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next)));
  }, [manager, snap.installed.version, snap.lastInstalled, snap.personal]);
  useEffect(() => {
    if (!showReleases || changelog) return;
    void import('../../data/changelog').then((m) => setChangelog(m.PLANADAY_CHANGELOG)).catch(() => setChangelog([]));
  }, [showReleases, changelog]);

  const { decision, manifest, installed, preferences: prefs } = snap;
  const report = snap.extensions.verification;
  const isApp = snap.platform !== 'web';
  const selfUpdate = decision?.kind === 'available';
  const staged = selfUpdate && snap.staged?.version === decision.version ? snap.staged : null;
  const busy = ['checking', 'downloading', 'verifying', 'installing', 'restarting'].includes(snap.phase);
  const androidLabel = snap.platform === 'android';
  const shortfall = selfUpdate ? storageShortfall(snap.environment, decision.sizeBytes) : 0;
  const percent = snap.progress && snap.progress.totalBytes > 0
    ? Math.min(100, Math.floor((snap.progress.receivedBytes / snap.progress.totalBytes) * 100)) : null;
  const latestPersonal = latestPersonallyVerified(snap.personal, snap.platform);
  const installedPersonal = activeRecordFor(snap.personal, installed.version, snap.platform);
  const physical = report?.sections.find((s) => s.id === 'physical') ?? null;
  const artifact = snap.platform === 'android' ? manifest?.android : snap.platform === 'windows' ? manifest?.windows : null;
  const channelSequence = manifest?.sequence ?? null;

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
      ...ongoingActivities(),
    }));
  };
  // A backup made from the confirmation refreshes the warnings with the new backup time.
  useEffect(() => { if (confirming) beginInstall(); }, [props.lastBackupAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = confirming?.some((w) => w.level === 'block') ?? false;
  const confirmInstall = async () => {
    setConfirming(null);
    await manager.downloadAndInstall();
  };
  const openPage = (url: string) => { void manager.openReleasePage(url); };
  const finishPersonal = (message: string) => { setMarking(null); setRevoking(null); setPersonalMessage(message); };

  const installLabel = androidLabel ? (staged ? 'Install Downloaded Update' : 'Download & Install') : 'Update & Restart';

  const releaseRows = useMemo(() => {
    if (!changelog) return [];
    const onChannel = new Set(VERIFIED_CHANNEL_HISTORY.map((e) => e.version));
    if (manifest) onChannel.add(manifest.release.version);
    return changelog
      .filter((r) => prefs.showPrereleases || onChannel.has(r.version) || r.version === installed.version || ranHere.includes(r.version))
      .slice(0, 60);
  }, [changelog, manifest, prefs.showPrereleases, installed.version, ranHere]);

  const personalButtons = (version: string) => {
    const active = activeRecordFor(snap.personal, version, snap.platform);
    if (active) {
      return (
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setRevoking(active.id); setMarking(null); setPersonalMessage(null); }}>
          Revoke Personally Verified
        </button>
      );
    }
    if (!ranHere.includes(version)) return null;
    return (
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setMarking(version); setRevoking(null); setPersonalMessage(null); }}>
        Mark as Personally Verified
      </button>
    );
  };
  const personalForms = (version: string) => (
    <>
      {marking === version && <PersonalForm manager={manager} version={version} onDone={finishPersonal} onCancel={() => setMarking(null)} />}
      {revoking && snap.personal.find((r) => r.id === revoking)?.version === version && (
        <RevokeForm manager={manager} record={snap.personal.find((r) => r.id === revoking)!} onDone={finishPersonal} onCancel={() => setRevoking(null)} />
      )}
    </>
  );

  return (
    <div className="dp-stack" style={{ gap: 12 }} aria-labelledby="software-updates-heading" aria-busy={busy}>
      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h4 id="software-updates-heading" style={{ margin: 0 }}>Software Updates</h4>
          {snap.testTrust && <span className="dp-pill" style={{ color: 'var(--dp-danger)' }}>Test update trust — not a production build</span>}
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span className="dp-pill">Installed {installed.version}{installed.versionCode ? ` · build ${installed.versionCode}` : ''}</span>
          <span className="dp-pill">
            {PLATFORM_LABEL[snap.platform]}
            {installed.arch ? ` · ${installed.arch}` : ''}
            {snap.platform === 'android' && installed.sdkInt ? ` · API ${installed.sdkInt}` : ''}
            {installed.distribution === 'play' ? ' · Google Play edition' : ''}
          </span>
          <span className="dp-pill">Server {props.serverVersion ?? 'not connected'}</span>
          <span className="dp-pill">Channel: AI Verified</span>
        </div>
        <div className="dp-stack" style={{ gap: 2, fontSize: '0.84rem' }} aria-label="Verification status">
          <div>
            <strong>AI Verified:</strong>{' '}
            {manifest ? `${manifest.release.version}${manifest.android && snap.platform === 'android' ? ` (build ${manifest.android.versionCode})` : ''}, sequence ${manifest.sequence}` : 'not checked yet'}
          </div>
          <div>
            <strong>Personally Verified on this {PLATFORM_LABEL[snap.platform]} device:</strong>{' '}
            {latestPersonal ? `${latestPersonal.version}${latestPersonal.versionCode ? ` (build ${latestPersonal.versionCode})` : ''} on ${day(latestPersonal.verifiedAt)}` : 'none yet'}
          </div>
          <span className="dp-muted" style={small}>
            AI Verified means every automated, packaged and integration check passed before release. Personally Verified is your own optional record, kept on
            each device for its own platform.
          </span>
        </div>
        <div className="dp-muted" style={small}>
          Last successful check: {when(snap.lastSuccessAt)} · Last attempt: {when(snap.lastAttemptAt)}
          {snap.nextCheckAt ? ` · Next automatic check: ${when(snap.nextCheckAt)}` : ' · Automatic checks are off'}
        </div>
      </div>

      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }} aria-live="polite">
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <strong role="status">{PHASE_LABELS[snap.phase]}</strong>
          {busy && <span className="dp-muted" style={small}>Working…</span>}
        </div>
        {snap.error && (
          <p style={{ margin: 0, color: 'var(--dp-danger)', fontSize: '0.86rem' }}>
            {UPDATE_ERROR_LABELS[snap.error.kind]}: {snap.error.message}
          </p>
        )}
        {snap.notice && <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>{snap.notice}</p>}
        {snap.autoInstallAt && (
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.86rem' }}>
            <span>Automatic installation starts at {new Date(snap.autoInstallAt).toLocaleTimeString()}.</span>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => manager.cancelAutoInstall()}>Cancel Automatic Installation</button>
          </div>
        )}
        {snap.serverAdvice && (
          <p style={{ margin: 0, fontSize: '0.86rem', color: snap.serverAdvice.level === 'warning' ? 'var(--dp-danger)' : undefined }}>
            {snap.serverAdvice.message}
          </p>
        )}

        {manifest && decision && (
          <div className="dp-stack" style={{ gap: 4, fontSize: '0.86rem' }}>
            <div>
              Latest AI Verified release: <strong>{manifest.release.version}</strong>
              {manifest.android && snap.platform === 'android' ? ` (build ${manifest.android.versionCode})` : ''}
              {' · '}published {when(manifest.release.publishedAt)}
            </div>
            {decision.kind === 'up_to_date' && <div>{decision.newerInstalled ? 'This device runs a newer build than the AI Verified channel.' : 'You have the latest AI Verified version.'}</div>}
            {decision.kind === 'incompatible' && <div style={{ color: 'var(--dp-danger)' }}>{UPDATE_ERROR_LABELS[decision.errorKind]}: {decision.message}</div>}
            {decision.kind === 'self_update_unavailable' && <div>{decision.message} Use the manual download instead.</div>}
            {selfUpdate && (
              <div>
                Download size {formatBytes(decision.sizeBytes)} · Free storage {formatBytes(snap.environment?.freeBytes ?? null)}
                {shortfall > 0 && <span style={{ color: 'var(--dp-danger)' }}> · Free {formatBytes(shortfall)} more first</span>}
              </div>
            )}
            {selfUpdate && prefs.preferPersonallyVerified && (
              <div>You chose to install updates yourself after your own testing, so nothing is downloaded or installed automatically.</div>
            )}
            {snap.skipped && <div>You skipped this version. Later versions are still offered.</div>}
            {snap.remindUntil && !snap.skipped && <div>Reminder snoozed until {when(snap.remindUntil)}.</div>}
            <div aria-label="Evidence summary">
              {report
                ? <>Evidence: {evidenceSummary(report) ?? 'see the verification report'}.{physical ? ` Physical-device testing: ${VERIFICATION_RESULT_LABELS[physical.result].toLowerCase()}.` : ''}</>
                : <span className="dp-muted">This release's signed information carries no verification report. Releases from 5.1.8 on include one.</span>}
            </div>
            <NotesGroups notes={snap.extensions.releaseNotes} fallback={manifest.release.summary} limit={props.simpleMode ? 4 : 8} />
            {!props.simpleMode && !snap.extensions.releaseNotes && manifest.limitations.length > 0 && (
              <div className="dp-muted">Known limitations: {manifest.limitations.join(' ')}</div>
            )}
            {manifest.migration.schemaChanges && <div>Database upgrade: {manifest.migration.notes.join(' ') || 'This release upgrades local data.'}</div>}
            {manifest.backup.recommended && <div className="dp-muted">Backup: {manifest.backup.notes.join(' ') || 'A Full ZIP backup is recommended before updating.'}</div>}
            {!props.simpleMode && (
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Release {manifest.release.tag} · source {manifest.release.sourceCommit.slice(0, 12)} · sequence {manifest.sequence}
                {artifact ? ` · ${PLATFORM_LABEL[snap.platform]} package SHA-256 ${artifact.sha256.slice(0, 16)}…` : ''}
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
            <span className="dp-muted" style={small}>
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
          <div className="dp-muted" style={small}>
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
            {prefs.showReportBeforeInstall && (
              report
                ? <details open><summary style={summaryStyle}>Verification report</summary><VerificationReport report={report} simpleMode={props.simpleMode} onOpenRun={openPage} /></details>
                : <span className="dp-muted" style={small}>This release carries no verification report.</span>
            )}
            <span className="dp-muted" style={small}>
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
          {report && (
            <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showReport} onClick={() => setShowReport((v) => !v)}>View Verification Report</button>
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
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openPage(problemReportUrl({
            version: installed.version, versionCode: installed.versionCode, platform: snap.platform, arch: installed.arch, sdkInt: installed.sdkInt, sequence: channelSequence,
          }))}>Report a Problem</button>
          <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showReleases} onClick={() => setShowReleases((v) => !v)}>Release History</button>
          <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showPrefs} onClick={() => setShowPrefs((v) => !v)}>Manage Update Preferences</button>
          <button type="button" className="dp-btn dp-btn-sm" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>View Update History</button>
        </div>
      </div>

      {showReport && report && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }} aria-label="Verification report">
          <strong>AI Verified report for {report.version}</strong>
          <VerificationReport report={report} simpleMode={props.simpleMode} onOpenRun={openPage} />
        </div>
      )}

      <div className="dp-card dp-stack" style={{ padding: 14, gap: 8, fontSize: '0.86rem' }} aria-label="Personally Verified">
        <strong>Personally Verified</strong>
        <span className="dp-muted" style={small}>
          Optional. Mark a release after you have tested it yourself on this device. It never blocks updates and is never created for you.
        </span>
        <div>
          {installed.version} on this {PLATFORM_LABEL[snap.platform]} device:{' '}
          {installedPersonal ? `Personally Verified on ${when(installedPersonal.verifiedAt)}` : 'not personally verified'}
        </div>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>{personalButtons(installed.version)}</div>
        {personalForms(installed.version)}
        {personalMessage && <p role="status" style={{ margin: 0 }}>{personalMessage}</p>}
        {snap.personal.length > 0 && (
          <details>
            <summary style={summaryStyle}>Your records on this device ({snap.personal.length})</summary>
            <ul style={{ margin: '4px 0', paddingLeft: 18, fontSize: '0.82rem' }}>
              {snap.personal.map((r) => (
                <li key={r.id}>
                  {r.version}{r.versionCode ? ` (build ${r.versionCode})` : ''} · {r.deviceLabel} · {when(r.verifiedAt)}
                  {r.artifactSha256 ? ` · SHA-256 ${r.artifactSha256.slice(0, 12)}…` : ''}
                  {r.revokedAt ? ` · revoked ${when(r.revokedAt)}${r.revokeNote ? ` (${r.revokeNote})` : ''}` : ''}
                  {r.notes && <div style={{ whiteSpace: 'pre-wrap' }}>{r.notes}</div>}
                </li>
              ))}
            </ul>
            <span className="dp-muted" style={small}>Records stay on this device. Other devices keep their own; syncing them is not available yet.</span>
          </details>
        )}
      </div>

      {showReleases && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 6, fontSize: '0.84rem' }} aria-label="Release history">
          <strong>Release history</strong>
          <span className="dp-muted" style={small}>
            {prefs.showPrereleases ? 'All published releases, including those that never reached the AI Verified channel.' : 'Releases on the AI Verified channel and releases that ran on this device.'}
          </span>
          {!changelog && <span className="dp-muted">Loading…</span>}
          {releaseRows.map((r) => {
            const sequence = verifiedSequenceOf(r.version) ?? (manifest?.release.version === r.version ? manifest.sequence : null);
            const record = activeRecordFor(snap.personal, r.version, snap.platform);
            return (
              <details key={r.version} data-version={r.version}>
                <summary style={{ cursor: 'pointer' }}>
                  <strong>{r.version}</strong> · {r.date} · {r.title}
                  {r.version === installed.version ? ' · installed' : ranHere.includes(r.version) ? ' · ran on this device' : ''}
                  {sequence ? ` · AI Verified channel, sequence ${sequence}`
                    : compareReleaseVersions(r.version, NEWEST_RECORDED_VERIFIED) > 0 ? ' · AI Verified channel status not recorded in this version'
                      : ' · published, not on the AI Verified channel'}
                  {record ? ' · Personally Verified' : ''}
                </summary>
                <div className="dp-stack" style={{ gap: 4, padding: '4px 0 6px 12px' }}>
                  {r.highlights.length > 0 && <div><strong>Added and improved</strong><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.highlights.slice(0, 8).map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
                  {r.bugFixes.length > 0 && <div><strong>Fixed</strong><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.bugFixes.slice(0, 8).map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
                  {!props.simpleMode && r.performanceAndSync.length > 0 && <div><strong>Performance</strong><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.performanceAndSync.slice(0, 4).map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
                  {r.knownLimitations.length > 0 && <div><strong>Known issues</strong><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.knownLimitations.slice(0, 6).map((l, i) => <li key={i}>{l}</li>)}</ul></div>}
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    {personalButtons(r.version)}
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => openPage(sequence ? `${RELEASES_URL}/tag/v${r.version}-rc.1` : RELEASES_URL)}>Open on GitHub</button>
                  </div>
                  {personalForms(r.version)}
                </div>
              </details>
            );
          })}
          <details>
            <summary style={summaryStyle}>Going back to an earlier version safely</summary>
            <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
              {snap.platform === 'android' && <li>Android installs an older build only after uninstalling Planaday, which erases its data. Planaday never does that. Create a Full ZIP backup first if you decide to.</li>}
              {snap.platform === 'windows' && <li>After an in-app update the previous program file is kept beside Planaday with the ending .previous. Your data folder is shared, and an older version may not open data a newer version has upgraded.</li>}
              <li>Every earlier release stays available on GitHub. A defective release is fixed by a newer corrective version, which reaches you through the AI Verified channel.</li>
            </ul>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-sm" disabled={props.backupBusy} onClick={() => void props.onCreateBackup()}>
                {props.backupBusy ? 'Creating backup…' : 'Create Full ZIP Backup'}
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => openPage(RELEASES_URL)}>Open Earlier Releases</button>
            </div>
          </details>
        </div>
      )}

      {showPrefs && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 8, fontSize: '0.88rem' }}>
          <strong>Update preferences</strong>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.automaticChecks} onChange={(e) => void manager.setPreferences({ automaticChecks: e.target.checked })} />
            Receive AI Verified updates automatically (check for new versions)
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
          <span className="dp-muted" style={small}>{snap.backgroundChecks}</span>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.notifications} onChange={(e) => void manager.setPreferences({ notifications: e.target.checked })} />
            Notify me about a new AI Verified release (silent, once per version, separate from alarms)
          </label>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.showReportBeforeInstall} onChange={(e) => void manager.setPreferences({ showReportBeforeInstall: e.target.checked })} />
            Show the verification report before installing
          </label>
          <label className="dp-row" style={{ gap: 8 }}>
            <input type="checkbox" checked={prefs.preferPersonallyVerified} onChange={(e) => void manager.setPreferences({ preferPersonallyVerified: e.target.checked })} />
            Prefer my own verification: never download or install automatically; I install each release myself
          </label>
          {isApp && (
            <>
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" disabled={prefs.preferPersonallyVerified} checked={prefs.automaticDownloads} onChange={(e) => void manager.setPreferences({ automaticDownloads: e.target.checked })} />
                Download new versions automatically
              </label>
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" disabled={!prefs.automaticDownloads} checked={prefs.wifiOnly} onChange={(e) => void manager.setPreferences({ wifiOnly: e.target.checked })} />
                Only on Wi-Fi or Ethernet
              </label>
              {prefs.automaticDownloads && snap.environment && (
                <p className="dp-muted" data-testid="update-connection" style={{ margin: '0 0 0 28px', fontSize: 13 }}>
                  Connection now: {describeNetwork({
                    kind: snap.environment.network, metered: snap.environment.metered, status: snap.environment.networkStatus,
                    reason: snap.environment.networkReason, source: snap.platform === 'windows' ? 'windows' : undefined,
                  })}
                </p>
              )}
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
              <label className="dp-row" style={{ gap: 8 }}>
                <input type="checkbox" disabled={!prefs.automaticDownloads} checked={prefs.notifyDownloadReady} onChange={(e) => void manager.setPreferences({ notifyDownloadReady: e.target.checked })} />
                Notify me when a download is verified and ready to install
              </label>
              {snap.platform === 'windows' && (
                <label className="dp-row" style={{ gap: 8 }}>
                  <input type="checkbox" disabled={!prefs.automaticDownloads || prefs.preferPersonallyVerified} checked={prefs.automaticInstall}
                    onChange={(e) => void manager.setPreferences({ automaticInstall: e.target.checked })} />
                  Install verified downloads automatically the next time Planaday starts (it closes and reopens once)
                </label>
              )}
              <span className="dp-muted" style={small}>
                Automatic downloads also wait when free storage is low.
                {androidLabel
                  ? ' Automatic installation is not offered on Android: Android always asks you to confirm each installation.'
                  : prefs.automaticInstall ? ' Planaday announces it 30 seconds ahead so you can cancel, and waits while an alarm rings or is due within 15 minutes, text is unsaved, a timer, stopwatch or music runs, Planaday is synchronizing, downloading music or applying a backup restore, or the release upgrades stored data. Each version is tried automatically at most once; if that fails, Planaday waits for you.' : ' Otherwise Planaday installs only when you choose Update & Restart.'}
              </span>
            </>
          )}
          {!props.simpleMode && (
            <label className="dp-row" style={{ gap: 8 }}>
              <input type="checkbox" checked={prefs.showPrereleases} onChange={(e) => void manager.setPreferences({ showPrereleases: e.target.checked })} />
              Show releases that never reached the AI Verified channel in the release history (advanced)
            </label>
          )}
          <span className="dp-muted" style={small}>
            Release channel: AI Verified. Beta and Experimental channels are not offered. <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">How updates work</a>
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
          <span className="dp-muted" style={small}>Clearing the history keeps your Personally Verified records.</span>
        </div>
      )}
    </div>
  );
}
