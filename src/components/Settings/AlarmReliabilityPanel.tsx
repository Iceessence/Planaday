import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../core/AppContext';
import {
  alarmIneligibility, conflictedAlarmIds, getAlarmDiagnostics, hasNativeAlarmLedger, readNativeAlarmRegistry, reconcileAlarms,
  subscribeAlarmDiagnostics, type AlarmIneligibleReason, type NativeAlarmRegistry,
} from '../../core/alarmAuthority';
import {
  alarmScheduleRevision, computeNextAlarmTrigger, formatFullScreenDelay, formatSignedLatency, formatStageDelay, summarizeTimingSamples,
} from '../../core/alarmSchedule';
import { db } from '../../core/db';
import { audioCoordinator, type NativeAudioDiagnostics } from '../../core/audioCoordinator';
import {
  detectRuntimePlatform,
  openNativeExactAlarmSettings,
  openNativeFullScreenIntentSettings,
} from '../../core/nativeAlarms';

const REASONS: Record<AlarmIneligibleReason, string> = {
  missing: 'Not found', damaged: 'Stored data is damaged. Will not ring until repaired in 3-Mode Sync & Storage.', trashed: 'In Trash. Will not ring.', disabled: 'Off. Will not ring.', archived: 'Archived. Will not ring.',
  other_account: 'Belongs to another account. Will not ring.', conflict: 'Cancelled on another device. Resolve the sync conflict to decide.',
  notifications_off: 'Alarm notifications are off. Will not ring.',
};

const time = (ms?: number | null) => (ms ? new Date(ms).toLocaleString() : 'None');

function formatApiMode(api?: string, exact?: boolean): string {
  if (api === 'setAlarmClock') return 'Exact (AlarmManager.setAlarmClock)';
  if (api === 'setExactAndAllowWhileIdle') return 'Exact (setExactAndAllowWhileIdle)';
  if (api === 'setAndAllowWhileIdle') return 'Inexact fallback (setAndAllowWhileIdle — may be delayed minutes)';
  if (api === 'failed') return 'Failed to register with Android';
  return exact ? 'Exact' : 'Inexact (may be late)';
}

/** Read-only view of which alarms may ring here, OS scheduling evidence, measured timing, and safe repair. */
export function AlarmReliabilityPanel() {
  const { settings, pushToast } = useApp();
  const status = useSyncExternalStore(subscribeAlarmDiagnostics, getAlarmDiagnostics);
  const alarms = useLiveQuery(() => db.records.where('type').equals('alarm').toArray(), []) ?? [];
  const pendingIds = useLiveQuery(async () => new Set((await db.outbox.toArray()).map(op => op.recordId)), []) ?? new Set<string>();
  const conflicts = useLiveQuery(() => conflictedAlarmIds(), []) ?? new Set<string>();
  const [registry, setRegistry] = useState<NativeAlarmRegistry | null>(null);
  const [audio, setAudio] = useState<NativeAudioDiagnostics | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const android = hasNativeAlarmLedger();
  const platform = detectRuntimePlatform().platform;

  const refresh = useCallback(async () => {
    try {
      setRegistry(await readNativeAlarmRegistry());
      setAudio(await audioCoordinator.getNativeAudioDiagnostics());
      setMessage('');
    } catch {
      setMessage('Android did not return its alarm state. The state on this device is unknown.');
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, status.lastSuccessAt]);

  const repair = async () => {
    setBusy(true);
    const before = new Set((registry?.entries ?? []).filter(item => item.active && item.entryType !== 'timer').map(item => item.alarmId));
    await reconcileAlarms();
    const next = await readNativeAlarmRegistry().catch(() => null);
    const after = new Set((next?.entries ?? []).filter(item => item.active && item.entryType !== 'timer').map(item => item.alarmId));
    const removed = [...before].filter(id => !after.has(id)).length;
    const added = [...after].filter(id => !before.has(id)).length;
    setRegistry(next);
    setBusy(false);
    pushToast(getAlarmDiagnostics().lastError ? 'Alarm check failed. Planaday will try again.'
      : `Alarm check finished. ${after.size} ready, ${added} added, ${removed} cancelled.`);
  };

  const timingSamples = registry?.timingSamples ?? [];
  const timingSummary = summarizeTimingSamples(timingSamples);

  const copy = async () => {
    // IDs, timestamps, API modes and latencies only. Titles and notes stay on the device.
    const report = {
      platform,
      status,
      initialized: registry?.initialized ?? null,
      corrupt: registry?.corrupt ?? null,
      androidState: android ? {
        canScheduleExactAlarms: registry?.canScheduleExactAlarms ?? null,
        canUseFullScreenIntent: registry?.canUseFullScreenIntent ?? null,
        notificationsEnabled: registry?.notificationsEnabled ?? null,
        powerSaveMode: registry?.powerSaveMode ?? null,
        deviceIdleMode: registry?.deviceIdleMode ?? null,
        ignoringBatteryOptimizations: registry?.ignoringBatteryOptimizations ?? null,
        osNextAlarmClockMs: registry?.osNextAlarmClockMs ?? 0,
        osNextAlarmIsPlanaday: registry?.osNextAlarmIsPlanaday ?? false,
        timeZoneId: registry?.timeZoneId ?? null,
      } : null,
      alarms: alarms.map(item => ({
        id: item.id,
        state: alarmIneligibility(item, settings, conflicts) ?? 'ready',
        pendingSync: pendingIds.has(item.id),
        revision: alarmScheduleRevision(item.payload as Record<string, unknown>),
        native: registry?.entries.find(entry => entry.alarmId === item.id) ?? null,
      })),
      audio: android ? await audioCoordinator.getNativeAudioDiagnostics() : null,
      timingSummary,
      timingSamples,
      events: registry?.events ?? [],
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      pushToast('Copied alarm diagnostics without titles.');
    } catch {
      setMessage('Copying is unavailable here.');
    }
  };

  if (!alarms.length && !registry?.events.length && !timingSamples.length && !audio?.lastAlert && !audio?.lastPreview) return null;

  const hasInexactEntries = android && (
    registry?.canScheduleExactAlarms === false ||
    status.inexactAlarms.length > 0 ||
    (registry?.entries ?? []).some(entry => entry.active && entry.entryType !== 'timer' && entry.nextAtMs && entry.exact === false)
  );

  return (
    <section className="dp-card dp-stack" aria-label="Alarm reliability">
      <h3>Alarm reliability &amp; timing diagnostics</h3>
      <p className="dp-muted" style={{ margin: 0 }}>
        {android
          ? 'Android keeps its own checked schedule list locally so wake-up alarms ring offline without a running WebView or server. Limits: alarms cannot ring while the phone is powered off, force-stopped by the user, or before first unlock after a reboot.'
          : platform === 'electron-desktop'
            ? 'Windows desktop runs alarms while Planaday stays open in the system tray and the PC is awake. Alarms cannot wake a sleeping, hibernating, or shut-down PC, or ring after you quit Planaday.'
            : 'Web browsers ring alarms only while Planaday stays open in an active tab. Background tab throttling, closed browsers, or device sleep will delay or prevent delivery.'}
      </p>

      {audio?.nativeAvailable && (
        <details className="dp-details">
          <summary>Native playback gain and volume steps</summary>
          <p className="dp-muted">Gain is the software multiplier. Android volume steps reflect the system stream setting. Physical loudness depends on the sound, device and output.</p>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void refresh()}>Refresh audio diagnostics</button>
          {([['Alert', audio.lastAlert], ['Editor preview', audio.lastPreview], ['One-shot alert', audio.lastOneShot]] as const)
            .map(([label, sample]) => sample && (
              <div key={label} className="dp-card" style={{ padding: 8, marginTop: 8 }}>
                <strong>{label}</strong>
                <div>{sample.configuredVolumePercent}% configured · {Number(sample.targetGain.toFixed(4))} target gain · {sample.soundSource} · {sample.usage} stream</div>
                <div>Applied gain {sample.initialGain == null ? '—' : Number(sample.initialGain.toFixed(4))} initial · {sample.maximumAppliedGain == null ? '—' : Number(sample.maximumAppliedGain.toFixed(4))} peak · {sample.lastAppliedGain == null ? '—' : Number(sample.lastAppliedGain.toFixed(4))} latest</div>
                <div>{sample.rampSec}s ramp · {(sample.rampElapsedMs / 1000).toFixed(1)}s at latest gain update · {sample.rampComplete ? 'target reached' : 'target pending'}</div>
                <div>Alarm {sample.alarmVolumeAtStart} → {sample.alarmVolume}/{sample.alarmMaxVolume} · Media {sample.mediaVolumeAtStart} → {sample.mediaVolume}</div>
                <div>{sample.intentionallySilent ? 'Intentionally silent' : sample.playbackStarted ? 'Playback started' : 'Playback unavailable'}
                  {sample.fallbackUsed ? ' · fallback used' : ''}{sample.duplicateSuppressed ? ' · duplicate suppressed' : ''}
                  {sample.systemVolumeChangeObserved ? ' · system adjustment observed' : ' · no system adjustment observed'}</div>
              </div>
            ))}
        </details>
      )}

      {status.lastError && (
        <p role="alert">
          Last alarm update failed: {status.lastError} {status.pendingRetry ? 'Planaday will try again.' : ''} A cancellation may not be confirmed yet.
        </p>
      )}
      {registry?.corrupt && (
        <p role="alert">
          The saved alarm list was damaged. Run the check to rebuild it. Until then alarms stay silent.
        </p>
      )}
      {hasInexactEntries && (
        <div role="alert" className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)' }}>
          <strong>Degraded reliability (inexact scheduling):</strong> Android exact-alarm access is unavailable, so scheduled alarms use <code>setAndAllowWhileIdle</code> and may be delayed by several minutes during Doze or idle.
          <div style={{ marginTop: 6 }}>
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => {
              void openNativeExactAlarmSettings().then(() => {
                void reconcileAlarms();
                return refresh();
              });
            }}>Allow Exact Alarms in Android Settings</button>
          </div>
        </div>
      )}
      {android && registry?.canUseFullScreenIntent === false && (
        <div role="status" className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)' }}>
          <strong>Full-screen alarm display restricted:</strong> Alarms still ring on time with Dismiss and Snooze notification controls, but Android will not open the full-screen alarm screen over the lock screen until allowed.
          <div style={{ marginTop: 6 }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void openNativeFullScreenIntentSettings()}>
              Open Full-Screen Alarm Settings
            </button>
          </div>
        </div>
      )}

      {android && (
        <div className="dp-muted" style={{ fontSize: '0.84rem' }}>
          <div>
            <strong>App ledger last confirmed:</strong> {status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString() : 'not yet'}
            {registry?.timeZoneId ? ` · Time zone: ${registry.timeZoneId}` : ''}
          </div>
          <div>
            <strong>OS AlarmManager next alarm clock:</strong>{' '}
            {registry?.osNextAlarmClockMs
              ? `${time(registry.osNextAlarmClockMs)} (${registry.osNextAlarmIsPlanaday ? 'confirmed owned by Planaday' : 'owned by another app'})`
              : 'None reported by Android AlarmManager'}
          </div>
          <div>
            <strong>Exact alarm access:</strong> {registry?.canScheduleExactAlarms === true ? 'Granted' : registry?.canScheduleExactAlarms === false ? 'Denied (inexact fallback)' : 'Unknown'} ·{' '}
            <strong>Full-screen intent:</strong> {registry?.canUseFullScreenIntent === true ? 'Allowed' : registry?.canUseFullScreenIntent === false ? 'Restricted (notification fallback)' : 'Unknown'} ·{' '}
            <strong>Notifications:</strong> {registry?.notificationsEnabled === true ? 'On' : registry?.notificationsEnabled === false ? 'Off' : 'Unknown'}
          </div>
        </div>
      )}

      <ul className="dp-stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
        {alarms.map(item => {
          const payload = item.payload as Record<string, unknown>;
          const reason = alarmIneligibility(item, settings, conflicts);
          const native = registry?.entries.find(entry => entry.alarmId === item.id);
          const state = !android ? null : !native ? (reason ? 'Nothing registered' : 'Not registered yet')
            : native.active ? (reason ? 'Cancellation pending' : native.error ? `Problem: ${native.error}` : native.nextAtMs ? `Registered · ${formatApiMode(native.scheduleApi, native.exact)}` : 'Nothing upcoming')
              : reason ? 'Cancellation confirmed' : 'Not registered yet';
          return (
            <li key={item.id} style={{ overflowWrap: 'anywhere' }}>
              <strong>{item.title}</strong> <span className="dp-muted">({item.id})</span>
              <div>{reason ? REASONS[reason] : `Next ${time(computeNextAlarmTrigger(payload)?.nextFireMs)} on this device`}</div>
              <div className="dp-muted" style={{ fontSize: '0.84rem' }}>
                Schedule {alarmScheduleRevision(payload)}{state ? ` · Android: ${state}` : ''}
                {native?.active && native.snoozeAtMs ? ` · Snoozed until ${time(native.snoozeAtMs)}` : ''}
                {pendingIds.has(item.id) && (settings.syncServerUrl || settings.signedInServerId) ? ' · Waiting to sync. A device that is offline can still ring until it reconnects.' : ''}
              </div>
            </li>
          );
        })}
      </ul>

      {registry && timingSamples.length === 0 && (
        <p className="dp-muted" style={{ fontSize: '0.84rem', margin: 0 }}>
          Delivery timing: no alarm or timer has rung on this device since this version was installed, so nothing is measured yet.
        </p>
      )}
      {timingSamples.length > 0 && (
        <details className="dp-details" open>
          <summary>Measured delivery timing ({timingSummary.count} {timingSummary.count === 1 ? 'sample' : 'samples'})</summary>
          <p className="dp-muted" style={{ fontSize: '0.82rem', margin: '6px 0' }}>
            Target objective on permissioned Android: audible start within 2s typical (investigate unexplained &gt;5s).
            Audio start is measured separately from gradual volume fade-in.
          </p>
          <div style={{ fontSize: '0.84rem', marginBottom: 6 }}>
            Median receiver: <strong>{formatSignedLatency(timingSummary.medianReceiverLatencyMs)}</strong> ·{' '}
            {timingSummary.p95ReceiverLatencyMs !== null ? <>p95: <strong>{formatSignedLatency(timingSummary.p95ReceiverLatencyMs)}</strong> · </> : null}
            Worst receiver: <strong>{formatSignedLatency(timingSummary.worstReceiverLatencyMs)}</strong> ·{' '}
            Worst audio startup: <strong>{formatStageDelay(timingSummary.worstAudioDelayMs)}</strong> ·{' '}
            Worst full screen: <strong>{timingSummary.fullScreenShownCount ? formatStageDelay(timingSummary.worstFullScreenDelayMs) : 'never shown'}</strong> ·{' '}
            Early deliveries: <strong>{timingSummary.earlyCount}</strong> ·{' '}
            &gt;5s total: <strong>{timingSummary.over5sCount}</strong>
          </div>
          <ul style={{ fontSize: '0.82rem' }}>
            {[...timingSamples].reverse().slice(0, 15).map((sample, idx) => (
              <li key={`${sample.receiverWallMs}-${idx}`}>
                <strong>{sample.kind}</strong> ({sample.alarmId}) · intended {time(sample.scheduledWallMs)} ·{' '}
                receiver {formatSignedLatency(sample.receiverLatencyMs)} · notification {formatStageDelay(sample.notifDelayMs)} ·{' '}
                full screen {formatFullScreenDelay(sample)} · audio start {formatStageDelay(sample.audioDelayMs)} ·{' '}
                total {formatSignedLatency(sample.totalOnsetLatencyMs)} ·{' '}
                API: {sample.scheduleApi || 'unknown'} · exact:{sample.exactPermitted ? 'yes' : 'no'} ·{' '}
                FS:{sample.fullScreenAllowed ? 'allowed' : 'restricted'} ·{' '}
                Doze:{sample.dozeMode ? 'yes' : 'no'} · Saver:{sample.batterySaver ? 'yes' : 'no'} ·{' '}
                locked:{sample.keyguardLocked ? 'yes' : 'no'} · app:{sample.appAttached ? 'open' : 'background/cold'} ·{' '}
                sound:{sample.soundSource || 'synth'}{sample.rampSec > 0 ? ` (ramp ${sample.rampSec}s)` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}

      {Boolean(registry?.events.length) && (
        <details className="dp-details">
          <summary>Recent alarm activity</summary>
          <ul>{[...registry!.events].reverse().slice(0, 30).map((event, index) => (
            <li key={`${event.atMs}-${index}`}>{time(event.atMs)} · {event.kind}{event.detail ? ` (${event.detail})` : ''} · {event.alarmId}</li>
          ))}</ul>
        </details>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {android && <button type="button" className="dp-btn" disabled={busy} onClick={() => void repair()}>{busy ? 'Checking…' : 'Check and repair alarms'}</button>}
        {android && <button type="button" className="dp-btn" onClick={() => void refresh()}>Refresh status</button>}
        <button type="button" className="dp-btn" onClick={() => void copy()}>Copy diagnostics</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
