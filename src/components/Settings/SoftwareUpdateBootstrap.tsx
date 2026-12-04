// Starts automatic update discovery after Planaday has opened, and routes update notifications to
// Settings → Software Updates (Prompt 1.10C). Renders nothing.
import { useEffect } from 'react';
import { useApp } from '../../core/AppContext';
import { desktopUpdatesBridge, getSoftwareUpdateManager, OPEN_SOFTWARE_UPDATES_EVENT } from '../../core/softwareUpdatePlatforms';

/** Delay so the first check never competes with start-up, sync or alarm scheduling. */
export const UPDATE_START_DELAY_MS = 8000;

export default function SoftwareUpdateBootstrap() {
  const { setActiveView } = useApp();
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
  return null;
}
