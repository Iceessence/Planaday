import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../core/AppContext';
import {
  alarmIneligibility, conflictedAlarmIds, getAlarmDiagnostics, hasNativeAlarmLedger, readNativeAlarmRegistry, reconcileAlarms,
  subscribeAlarmDiagnostics, type AlarmIneligibleReason, type NativeAlarmRegistry,
} from '../../core/alarmAuthority';
import { alarmScheduleRevision, computeNextAlarmTrigger } from '../../core/alarmSchedule';
import { db } from '../../core/db';
import { detectRuntimePlatform } from '../../core/nativeAlarms';

const REASONS: Record<AlarmIneligibleReason, string> = {
  missing: 'Not found', trashed: 'In Trash. Will not ring.', disabled: 'Off. Will not ring.', archived: 'Archived. Will not ring.',
  other_account: 'Belongs to another account. Will not ring.', conflict: 'Cancelled on another device. Resolve the sync conflict to decide.',
  notifications_off: 'Alarm notifications are off. Will not ring.',
};

const time = (ms?: number | null) => (ms ? new Date(ms).toLocaleString() : 'None');

/** Read-only view of which alarms may ring here, with a repair that never clears data or cancels valid alarms. */
export function AlarmReliabilityPanel() {
  const { settings, pushToast } = useApp();
  const status = useSyncExternalStore(subscribeAlarmDiagnostics, getAlarmDiagnostics);
  const alarms = useLiveQuery(() => db.records.where('type').equals('alarm').toArray(), []) ?? [];
  const pendingIds = useLiveQuery(async () => new Set((await db.outbox.toArray()).map(op => op.recordId)), []) ?? new Set<string>();
  const conflicts = useLiveQuery(() => conflictedAlarmIds(), []) ?? new Set<string>();
  const [registry, setRegistry] = useState<NativeAlarmRegistry | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const android = hasNativeAlarmLedger();

  const refresh = useCallback(async () => {
    try {
      setRegistry(await readNativeAlarmRegistry());
      setMessage('');
    } catch {
      setMessage('Android did not return its alarm state. The state on this device is unknown.');
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh, status.lastSuccessAt]);

  const repair = async () => {
    setBusy(true);
    const before = new Set((registry?.entries ?? []).filter(item => item.active).map(item => item.alarmId));
    await reconcileAlarms();
    const next = await readNativeAlarmRegistry().catch(() => null);
    const after = new Set((next?.entries ?? []).filter(item => item.active).map(item => item.alarmId));
    const removed = [...before].filter(id => !after.has(id)).length;
    const added = [...after].filter(id => !before.has(id)).length;
    setRegistry(next);
    setBusy(false);
    pushToast(getAlarmDiagnostics().lastError ? 'Alarm check failed. Planaday will try again.'
      : `Alarm check finished. ${after.size} ready, ${added} added, ${removed} cancelled.`);
  };

  const copy = async () => {
    // IDs and times only. Titles and notes stay on the device.
    const report = {
      platform: detectRuntimePlatform().platform, status, initialized: registry?.initialized ?? null, corrupt: registry?.corrupt ?? null,
      alarms: alarms.map(item => ({ id: item.id, state: alarmIneligibility(item, settings, conflicts) ?? 'ready',
        pendingSync: pendingIds.has(item.id), revision: alarmScheduleRevision(item.payload as Record<string, unknown>),
        native: registry?.entries.find(entry => entry.alarmId === item.id) ?? null })),
      events: registry?.events ?? [],
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      pushToast('Copied alarm diagnostics without titles.');
    } catch {
      setMessage('Copying is unavailable here.');
    }
  };

  if (!alarms.length && !registry?.events.length) return null;
  return (
    <section className="dp-card dp-stack" aria-label="Alarm reliability">
      <h3>Alarm reliability</h3>
      <p className="dp-muted" style={{ margin: 0 }}>
        {android ? 'Android keeps its own checked list, so a deleted alarm stays silent while Planaday is closed.'
          : 'Alarms ring here while Planaday is open. This platform does not register alarms with the system.'}
      </p>
      {status.lastError && <p role="alert">Last alarm update failed: {status.lastError} {status.pendingRetry ? 'Planaday will try again.' : ''} A cancellation may not be confirmed yet.</p>}
      {registry?.corrupt && <p role="alert">The saved alarm list was damaged. Run the check to rebuild it. Until then alarms stay silent.</p>}
      {android && <p style={{ margin: 0 }}>Last confirmed {status.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleString() : 'not yet'}.</p>}
      <ul className="dp-stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
        {alarms.map(item => {
          const payload = item.payload as Record<string, unknown>;
          const reason = alarmIneligibility(item, settings, conflicts);
          const native = registry?.entries.find(entry => entry.alarmId === item.id);
          const state = !android ? null : !native ? (reason ? 'Nothing registered' : 'Not registered yet')
            : native.active ? (reason ? 'Cancellation pending' : native.error ? `Problem: ${native.error}` : native.nextAtMs ? `Registered${native.exact ? '' : ', may be late'}` : 'Nothing upcoming')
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
      {Boolean(registry?.events.length) && (
        <details className="dp-details">
          <summary>Recent alarm activity</summary>
          <ul>{[...registry!.events].reverse().slice(0, 30).map((event, index) => (
            <li key={`${event.atMs}-${index}`}>{time(event.atMs)} · {event.kind}{event.detail ? ` (${event.detail})` : ''} · {event.alarmId}</li>
          ))}</ul>
        </details>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap' }}>
        {android && <button type="button" className="dp-btn" disabled={busy} onClick={() => void repair()}>{busy ? 'Checking…' : 'Check and repair alarms'}</button>}
        <button type="button" className="dp-btn" onClick={() => void copy()}>Copy diagnostics</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
