// Starts automatic update discovery after Planaday has opened, and routes update notifications to
// Settings → Software Updates (Prompt 1.10C). Renders nothing.
//
// 2.4.1A3 (A2-FIX-1, D-A2-003): the automatic-installation readiness guard is registered as soon as Planaday is ready
// (its records are loaded), not after the start-up delay, and the manager decides as soon as both its restored state
// and this guard exist. Opening Software Updates early therefore no longer skips automatic installation.
import { useEffect, useRef } from 'react';
import Dexie from 'dexie';
import { computeNextAlarmTrigger } from '../../core/alarmSchedule';
import { nextPendingAlarmAt, type AlarmDeliveryState } from '../../core/alarmRuntime';
import { useApp } from '../../core/AppContext';
import { db, getDevicePrefs } from '../../core/db';
import { musicPlayer } from '../../core/musicPlayer';
import { hasPendingEdits } from '../../core/pendingEdits';
import { automaticInstallBlocker } from '../../core/softwareUpdate';
import { desktopUpdatesBridge, getSoftwareUpdateManager, OPEN_SOFTWARE_UPDATES_EVENT } from '../../core/softwareUpdatePlatforms';
import { committedStopwatchRestartState, stopwatchRestartState } from '../../core/stopwatchService';
import { timerRestartState, type TimerRestartState } from '../../core/timerRestartState';
import { ongoingActivities } from '../../core/updateActivities';
import type { ReleaseManifest } from '../../core/updateSecurity';
import type { LifeRecord } from '../../core/types';

/** Delay so the first check never competes with start-up, sync or alarm scheduling. */
export const UPDATE_START_DELAY_MS = 8000;

/** The earliest next ring of the active, enabled alarms, as Settings → Software Updates computes it. */
function nextAlarmAt(records: readonly LifeRecord[], now: number): number | null {
  let earliest: number | null = null;
  for (const r of records) {
    if (r.type !== 'alarm' || r.status !== 'active' || (r.payload as { enabled?: boolean }).enabled === false) continue;
    const next = computeNextAlarmTrigger(r.payload as Record<string, unknown>, new Date(now));
    if (next && (earliest === null || next.nextFireMs < earliest)) earliest = next.nextFireMs;
  }
  return earliest;
}

export default function SoftwareUpdateBootstrap() {
  const { ready, setActiveView, records, ringingAlarm, updateTimerState, devicePrefs, pushToast } = useApp();
  const timingReady = updateTimerState !== null;
  // Read when an automatic installation is about to start, never on render.
  const live = useRef({ ready, records, ringingAlarm, updateTimerState, alarmDelivery: devicePrefs.alarmDelivery, lastBackupAt: devicePrefs.lastLocalBackupAt ?? null });
  live.current = { ready, records, ringingAlarm, updateTimerState, alarmDelivery: devicePrefs.alarmDelivery, lastBackupAt: devicePrefs.lastLocalBackupAt ?? null };
  const toast = useRef(pushToast);
  toast.current = pushToast;

  useEffect(() => {
    // Windows: Planaday has rendered, so a just-applied update is confirmed and the helper keeps it (no rollback).
    try { void desktopUpdatesBridge()?.confirmStartup?.().catch(() => undefined); } catch { /* ignore */ }
    const timer = window.setTimeout(() => {
      try { void getSoftwareUpdateManager().start(); } catch { /* updates must never break Planaday */ }
    }, UPDATE_START_DELAY_MS);
    const open = () => {
      setActiveView('settings');
      // Settings may already be open; tell it to switch tabs as well as leaving the pending marker.
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('planaday:open-settings-tab', { detail: 'updates' })), 0);
    };
    window.addEventListener(OPEN_SOFTWARE_UPDATES_EVENT, open);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(OPEN_SOFTWARE_UPDATES_EVENT, open);
    };
  }, [setActiveView]);

  useEffect(() => {
    if (!ready || !timingReady) return undefined;
    let manager: ReturnType<typeof getSoftwareUpdateManager>;
    try { manager = getSoftwareUpdateManager(); } catch { return undefined; }
    let announced: string | null = null;
    // Subscribed before the guard is registered: registering may start the countdown at once, and it is announced once.
    const unsubscribe = manager.subscribe(() => {
      const snap = manager.getSnapshot();
      const version = snap.decision?.kind === 'available' ? snap.decision.version : null;
      if (!snap.autoInstallAt || !version || announced === snap.autoInstallAt) return;
      announced = snap.autoInstallAt;
      const seconds = Math.max(1, Math.round((Date.parse(snap.autoInstallAt) - Date.now()) / 1000));
      toast.current(`Planaday ${version} installs automatically in ${seconds} seconds and reopens once. To stop it, choose Cancel Automatic Installation in Settings → Software Updates.`, {
        key: 'software-update-auto-install', priority: 'alert', durationMs: Math.min(seconds * 1000, 30_000),
      });
    });
    // Automatic installation (Windows, opt-in) waits for anything a manual installation would ask the person about.
    const installationHold = (manifest: ReleaseManifest, committed?: {
      timers: TimerRestartState;
      alarms: LifeRecord[];
      alarmDelivery?: AlarmDeliveryState;
      stopwatch: ReturnType<typeof stopwatchRestartState>;
    }) => {
      const s = live.current;
      if (!s.ready || !s.updateTimerState) return 'Planaday is still opening'; // unknown readiness never installs
      const now = Date.now();
      const stopwatch = committed?.stopwatch ?? stopwatchRestartState();
      const timers = committed?.timers ?? s.updateTimerState;
      const alarms = committed?.alarms ?? s.records;
      const plannedAt = nextAlarmAt(alarms, now);
      const pendingAt = nextPendingAlarmAt(committed ? committed.alarmDelivery : s.alarmDelivery, alarms, now);
      return automaticInstallBlocker({
        platform: 'windows', now, lastBackupAt: s.lastBackupAt, pendingSyncCount: 0, unsavedEdits: hasPendingEdits(),
        runningTimers: timers.running,
        stopwatchRunning: stopwatch === 'running',
        timingStateUnknown: timers.unknown || s.updateTimerState.unknown || stopwatch === 'unknown',
        nextAlarmAtMs: plannedAt === null ? pendingAt : pendingAt === null ? plannedAt : Math.min(plannedAt, pendingAt), alarmRinging: !!s.ringingAlarm,
        musicPlaying: musicPlayer.getSnapshot().playing, manifest,
        ...ongoingActivities(),
      });
    };
    manager.setAutoInstallGuard(installationHold, manifest => new Promise(resolve => {
      let releaseFence!: () => void;
      const fence = new Promise<void>(release => { releaseFence = release; });
      // Invoked by the native updater after it hashes the staged binary and locks the only window. Hold the stores
      // from the fresh read until failure or exit, so another queued timer or stopwatch write cannot slip past it.
      void db.transaction('rw', db.records, db.settings, async () => {
        const rows = await db.records.where('type').anyOf('timer', 'alarm').toArray();
        const hold = installationHold(manifest, {
          timers: timerRestartState(rows.filter(row => row.type === 'timer')),
          alarms: rows.filter(row => row.type === 'alarm'),
          alarmDelivery: (await getDevicePrefs()).alarmDelivery,
          stopwatch: await committedStopwatchRestartState(),
        });
        if (hold) { resolve({ hold }); return; }
        resolve({ hold: null, release: releaseFence });
        // Native helper startup is bounded at 30 s. The fence also releases if the native response is lost.
        await Dexie.waitFor(fence, 35_000);
      }).catch(() => resolve({ hold: 'Planaday could not verify saved timing activity' }));
    }));
    return () => {
      unsubscribe();
      manager.setAutoInstallGuard(null);
    };
  }, [ready, timingReady]);
  return null;
}
