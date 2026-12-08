// Starts automatic update discovery after Planaday has opened, and routes update notifications to
// Settings → Software Updates (Prompt 1.10C). Renders nothing.
import { useEffect, useRef } from 'react';
import { computeNextAlarmTrigger } from '../../core/alarmSchedule';
import { useApp } from '../../core/AppContext';
import { musicPlayer } from '../../core/musicPlayer';
import { hasPendingEdits } from '../../core/pendingEdits';
import { automaticInstallBlocker } from '../../core/softwareUpdate';
import { desktopUpdatesBridge, getSoftwareUpdateManager, OPEN_SOFTWARE_UPDATES_EVENT } from '../../core/softwareUpdatePlatforms';
import { persistedTimeState } from '../../core/stopwatchService';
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
  const { setActiveView, records, ringingAlarm, runningTimers, devicePrefs, pushToast } = useApp();
  // Read when an automatic installation is about to start, never on render.
  const live = useRef({ records, ringingAlarm, runningTimers, lastBackupAt: devicePrefs.lastLocalBackupAt ?? null });
  live.current = { records, ringingAlarm, runningTimers, lastBackupAt: devicePrefs.lastLocalBackupAt ?? null };
  const toast = useRef(pushToast);
  toast.current = pushToast;
  useEffect(() => {
    let manager: ReturnType<typeof getSoftwareUpdateManager> | null = null;
    let unsubscribe = () => {};
    let announced: string | null = null;
    // Windows: Planaday has rendered, so a just-applied update is confirmed and the helper keeps it (no rollback).
    try { void desktopUpdatesBridge()?.confirmStartup?.().catch(() => undefined); } catch { /* ignore */ }
    const timer = window.setTimeout(() => {
      try {
        manager = getSoftwareUpdateManager();
        // Automatic installation (Windows, opt-in) waits for anything a manual installation would ask the person about.
        manager.setAutoInstallGuard((manifest: ReleaseManifest) => {
          const s = live.current;
          const now = Date.now();
          return automaticInstallBlocker({
            platform: 'windows', now, lastBackupAt: s.lastBackupAt, pendingSyncCount: 0, unsavedEdits: hasPendingEdits(),
            runningTimers: s.runningTimers.length,
            stopwatchRunning: persistedTimeState.swRunning || persistedTimeState.extraStopwatches.some((w) => w.running),
            nextAlarmAtMs: nextAlarmAt(s.records, now), alarmRinging: !!s.ringingAlarm,
            musicPlaying: musicPlayer.getSnapshot().playing, manifest,
            ...ongoingActivities(),
          });
        });
        const m = manager;
        unsubscribe = m.subscribe(() => {
          const snap = m.getSnapshot();
          const version = snap.decision?.kind === 'available' ? snap.decision.version : null;
          if (!snap.autoInstallAt || !version || announced === snap.autoInstallAt) return;
          announced = snap.autoInstallAt;
          const seconds = Math.max(1, Math.round((Date.parse(snap.autoInstallAt) - Date.now()) / 1000));
          toast.current(`Planaday ${version} installs automatically in ${seconds} seconds and reopens once. To stop it, choose Cancel Automatic Installation in Settings → Software Updates.`, {
            key: 'software-update-auto-install', priority: 'alert', durationMs: Math.min(seconds * 1000, 30_000),
          });
        });
        void m.start();
      } catch { /* updates must never break Planaday */ }
    }, UPDATE_START_DELAY_MS);
    const open = () => {
      setActiveView('settings');
      // Settings may already be open; tell it to switch tabs as well as leaving the pending marker.
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('planaday:open-settings-tab', { detail: 'updates' })), 0);
    };
    window.addEventListener(OPEN_SOFTWARE_UPDATES_EVENT, open);
    return () => {
      unsubscribe();
      manager?.setAutoInstallGuard(null);
      window.clearTimeout(timer);
      window.removeEventListener(OPEN_SOFTWARE_UPDATES_EVENT, open);
    };
  }, [setActiveView]);
  return null;
}
