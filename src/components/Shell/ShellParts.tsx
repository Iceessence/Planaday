// Prompt 2.4: pieces every shell shares (classic, Game Menu and Computer), so a presentation never drops a warning,
// a recovery route or a global service.

import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../../core/AppContext';
import { needsReauthentication } from '../../core/credentialStore';
import { db } from '../../core/db';
import { layoutModule } from '../../core/layout/layoutModules';
import type { LayoutChangePlan } from '../../core/layout/layoutPrefs';
import { useLayout } from '../../core/layout/useLayout';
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

/** The plan that keeps a layout being tried, or null when it cannot be kept as it is. */
function planForTrial(layout: ReturnType<typeof useLayout>): LayoutChangePlan | null {
  const preview = layout.preview;
  if (!preview) return null;
  if (preview.profileId) return layout.planProfile(preview.profileId);
  if (preview.deviceDefault) return layout.plan({ scope: 'global-preserve', mode: preview.deviceDefault });
  const entries = Object.entries(preview.moduleOverrides ?? {}) as Array<[Parameters<typeof layoutModule>[0], NonNullable<typeof preview.deviceDefault>]>;
  if (entries.length === 1) return layout.plan({ scope: 'module', module: entries[0][0], mode: entries[0][1] });
  if (entries.length > 1 && entries.every(([, mode]) => mode === entries[0][1])) {
    return layout.plan({ scope: 'modules', modules: entries.map(([module]) => module), mode: entries[0][1] });
  }
  return null;
}

/** Prompt 2.4 (UX-24-L9): shown in every presentation while a layout is being tried. Nothing is saved until the user
 *  keeps it; a change that affects several modules shows exactly what changes first. */
export const LayoutTrialBanner: React.FC = () => {
  const layout = useLayout();
  const [confirming, setConfirming] = useState<{ plan: LayoutChangePlan; title: string } | null>(null);
  const [error, setError] = useState('');
  const preview = layout.preview;
  if (!preview) return null;

  const commit = async (plan: LayoutChangePlan) => {
    try {
      await layout.commit(plan);
      setConfirming(null);
      layout.exitPreview();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The layout could not be saved.');
    }
  };
  const keep = () => {
    const plan = planForTrial(layout);
    if (!plan) { setError('This preview cannot be kept as it is. Choose the layout in Settings instead.'); return; }
    if (plan.requiresConfirmation || plan.removedOverrides.length) setConfirming({ plan, title: `Keep ${preview.label}` });
    else void commit(plan);
  };
  const restore = () => {
    const plan = layout.planRestore();
    if (plan) setConfirming({ plan, title: 'Restore the previous layout' });
  };
  const names = (ids: readonly string[]) => ids.map(id => layoutModule(id as Parameters<typeof layoutModule>[0]).label);

  return (
    <div className="dp-banner dp-layout-trial" role="status" data-testid="layout-trial-banner">
      {confirming ? (
        <>
          <span data-testid="layout-trial-summary">
            <strong>{confirming.title}?</strong> {confirming.plan.summary}{' '}
            {confirming.plan.affected.length > 0 && confirming.plan.affected.length <= 8 && `Changes: ${names(confirming.plan.affected).join(', ')}. `}
            {confirming.plan.removedOverrides.length > 0 && `${names(confirming.plan.removedOverrides).join(', ')} stop using their own layout. `}
            Records and settings stay as they are.
          </span>
          <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void commit(confirming.plan)}>Apply</button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirming(null)}>Back</button>
        </>
      ) : (
        <>
          <span>
            <strong>Trying {preview.label}.</strong> This layout is not saved until you keep it, and quick actions are paused while you try it.
            {error && <span role="alert"> {error}</span>}
          </span>
          <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={keep}>Keep this layout</button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => layout.exitPreview()}>Exit preview</button>
          {layout.context.restorePoint && <button type="button" className="dp-btn dp-btn-sm" onClick={restore}>Restore previous layout</button>}
        </>
      )}
    </div>
  );
};

/** Data-safety and connection warnings, shown above the content in every presentation. */
export const ShellBanners: React.FC = () => {
  const { storageHealth, openConflicts, setActiveView, activeView, settings, recordsNeedingRepair } = useApp();
  const heldAlarmChanges = useLiveQuery(() => db.outbox.filter(op => Boolean(op.alarmRecovery)).count(), [], 0);
  return (
    <>
      <LayoutTrialBanner />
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
