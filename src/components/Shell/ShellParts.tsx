// Prompt 2.4: pieces every shell shares (classic, Game Menu and Computer), so a presentation never drops a warning,
// a recovery route or a global service.

import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../core/AppContext';
import { needsReauthentication } from '../../core/credentialStore';
import { db } from '../../core/db';
import type { NavView } from '../../core/types';
import { ShellPartBoundary } from '../Common/ErrorBoundaries';

// Prompt 2.0 (KI-114-2): Settings tabs reachable from recovery notices, even when the failing view is Settings itself.
export type RecoverySettingsTab = 'sync' | 'export' | 'updates';
export function openSettingsTab(activeView: NavView, setActiveView: (view: NavView) => void, tab: RecoverySettingsTab) {
  if (activeView === 'settings') {
    window.dispatchEvent(new CustomEvent('planaday:open-settings-tab', { detail: tab }));
    return;
  }
  try { window.sessionStorage?.setItem('planaday.pending-settings-tab', tab); } catch { /* session storage is optional */ }
  setActiveView('settings');
}

/** Shown in place of the sidebar or mobile navigation if either fails, so moving around is still possible. */
export const RecoveryNav: React.FC = () => {
  const { activeView, setActiveView } = useApp();
  return (
    <nav className="dp-card dp-row" aria-label="Recovery navigation" data-testid="recovery-nav" style={{ gap: 6, flexWrap: 'wrap', margin: 8, alignSelf: 'start' }}>
      <span className="dp-muted">The menu could not be shown.</span>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('home')}>Home</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('today')}>Today</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>Settings</button>
      <button type="button" className="dp-btn dp-btn-sm" onClick={() => window.location.reload()}>Reload app</button>
    </nav>
  );
};

export const Part: React.FC<React.PropsWithChildren<{ area: string; fallback?: React.ReactNode }>> = ({ area, fallback = null, children }) => (
  <ShellPartBoundary area={area} fallback={fallback}>{children}</ShellPartBoundary>
);

/** Data-safety and connection warnings, shown above the content in every presentation. */
export const ShellBanners: React.FC = () => {
  const { storageHealth, openConflicts, setActiveView, activeView, settings, recordsNeedingRepair } = useApp();
  const heldAlarmChanges = useLiveQuery(() => db.outbox.filter(op => Boolean(op.alarmRecovery)).count(), [], 0);
  return (
    <>
      {recordsNeedingRepair.length > 0 && (
        <div className="dp-banner" role="alert" data-testid="damaged-items-banner">
          <span>
            {recordsNeedingRepair.length} item(s) could not be shown because their stored data is damaged. They are kept safely apart and were not deleted.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
            Review
          </button>
        </div>
      )}

      {heldAlarmChanges > 0 && (
        <div className="dp-banner" role="alert" data-testid="held-alarms-banner">
          <span>
            {heldAlarmChanges} restored alarm change(s) are held for your decision. Nothing was switched on or sent.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
            Review
          </button>
        </div>
      )}

      {storageHealth?.isNearFull && (
        <div className="dp-banner danger" role="alert">
          <span>
            Storage space is nearly full ({storageHealth.percentUsed.toFixed(1)}% used). Export a ZIP backup or empty Trash to free space.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('settings')}>
            Manage Storage
          </button>
        </div>
      )}

      {settings?.signedInUserId && needsReauthentication(db.name) && !settings.syncAuthToken && (
        <div className="dp-banner" role="alert">
          <span>
            Sign in again to resume sync. This device could not read its saved sign-in (for example after moving to a new phone). Your planner data and settings are safe here.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('settings')}>
            Sign in
          </button>
        </div>
      )}

      {openConflicts.length > 0 && (
        <div className="dp-banner" role="alert">
          <span>
            {openConflicts.length} offline sync conflict(s) preserved safely — review side-by-side merge.
          </span>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => openSettingsTab(activeView, setActiveView, 'sync')}>
            Resolve Conflicts
          </button>
        </div>
      )}
    </>
  );
};
