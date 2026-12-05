// Prompt 2.1 (Checkpoint F): Shared per-category notification information, lock-screen privacy
// and supported quick-action configuration, keeping OS channels authoritative and linking directly
// to Android system notification settings.

import React from 'react';
import { Bell, ExternalLink, Lock, ShieldCheck } from 'lucide-react';
import {
  NOTIFICATION_CATEGORIES,
  resolveCategoryPrefs,
  toggleCategoryAction,
} from '../../core/notificationCategories';
import { detectRuntimePlatform, openNativeNotificationSettings } from '../../core/nativeAlarms';
import { DEFAULT_MUSIC_CONFIG } from '../../core/db';
import type {
  AppSettings,
  ChronometerNotificationAction,
  MusicConfig,
  NotificationCategoryId,
  NotificationCategoryPrefs,
  NotificationDetailLevel,
  NotificationPreferences,
} from '../../core/types';

export interface NotificationCategoriesPanelProps {
  settings: AppSettings;
  onPatchSettings: (patch: Partial<AppSettings>) => Promise<void>;
  pushToast: (msg: string, opts?: { tone?: 'info' | 'ok' | 'warn' | 'danger' }) => void;
}

const MUSIC_TAP_DESTINATIONS: ReadonlyArray<{ id: NonNullable<MusicConfig['mediaNotificationDestination']>; label: string }> = [
  { id: 'player', label: 'Now Playing (default)' },
  { id: 'music', label: 'Music Library' },
  { id: 'track', label: 'Music Library + Now Playing' },
  { id: 'details', label: 'Song Details' },
  { id: 'rating', label: 'Quick-Rate Song' },
  { id: 'previous', label: 'Previous Page' },
];

export const NotificationCategoriesPanel: React.FC<NotificationCategoriesPanelProps> = ({
  settings,
  onPatchSettings,
  pushToast,
}) => {
  const np = settings.notificationPrefs;
  const musicCfg = { ...DEFAULT_MUSIC_CONFIG, ...(settings.musicConfig ?? {}) };
  const runtime = detectRuntimePlatform();

  const patchCategory = (id: NotificationCategoryId, patch: Partial<NotificationCategoryPrefs>) => {
    const current = resolveCategoryPrefs(id, np, musicCfg);
    const nextCat: Required<NotificationCategoryPrefs> = { ...current, ...patch };

    const nextNotif: Partial<NotificationPreferences> = {
      categoryPrefs: {
        ...(np.categoryPrefs ?? {}),
        [id]: nextCat,
      },
    };
    const settingsPatch: Partial<AppSettings> = {};

    // Keep existing native Chronometer and Media3 fields cleanly synchronized with the shared category preferences.
    if (id === 'timers' && patch.enabledActions) {
      nextNotif.timerNotificationActions = nextCat.enabledActions as ChronometerNotificationAction[];
    }
    if (id === 'stopwatch' && patch.enabledActions) {
      nextNotif.stopwatchNotificationActions = nextCat.enabledActions as ChronometerNotificationAction[];
    }
    if ((id === 'timers' || id === 'stopwatch' || id === 'focus') && patch.hideSensitiveOnLockScreen !== undefined) {
      nextNotif.timerLockScreenVisible = !patch.hideSensitiveOnLockScreen;
    }
    if (id === 'music' && patch.enabledActions) {
      settingsPatch.musicConfig = {
        ...musicCfg,
        mediaNotificationActions: nextCat.enabledActions as NonNullable<MusicConfig['mediaNotificationActions']>,
      };
    }

    settingsPatch.notificationPrefs = { ...np, ...nextNotif };
    void onPatchSettings(settingsPatch);
  };

  return (
    <div className="dp-card dp-stack" style={{ padding: 14, gap: 12 }} data-testid="notification-category-controls">
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h4 style={{ margin: 0 }}>
            <Bell size={16} style={{ verticalAlign: '-2px' }} /> Per-Category Notification Details &amp; Actions
          </h4>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.82rem' }}>
            Choose how much detail appears and which supported quick actions are shown. Android system channels remain authoritative for sound, importance and Do Not Disturb.
          </p>
        </div>
        {runtime.platform === 'capacitor-native' ? (
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            data-testid="open-system-notification-settings"
            onClick={async () => {
              const opened = await openNativeNotificationSettings();
              pushToast(
                opened
                  ? 'Opened Android App Notification Settings.'
                  : 'Open Android Settings → Apps → Planaday → Notifications to adjust channels.',
              );
            }}
          >
            <ExternalLink size={14} aria-hidden="true" /> System Notification Settings
          </button>
        ) : (
          <span className="dp-pill" title="Manage OS banner permissions in Windows or browser site settings">
            <ShieldCheck size={13} aria-hidden="true" /> OS channel controls on Android
          </span>
        )}
      </div>

      <div className="dp-stack" style={{ gap: 10 }}>
        {NOTIFICATION_CATEGORIES.map((def) => {
          const resolved = resolveCategoryPrefs(def.id, np, musicCfg);
          return (
            <div
              key={def.id}
              className="dp-card dp-stack"
              style={{ padding: 12, gap: 8, background: 'var(--dp-surface-2)' }}
              data-testid={`notif-category-${def.id}`}
            >
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div>
                  <strong>{def.title}</strong>
                  <div className="dp-muted" style={{ fontSize: '0.78rem' }}>{def.summary}</div>
                </div>
                <span className="dp-pill" style={{ fontSize: '0.72rem' }}>{def.androidChannelId}</span>
              </div>

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center', fontSize: '0.82rem' }}>
                <label className="dp-row" style={{ gap: 6 }}>
                  <span className="dp-muted">Information detail:</span>
                  <select
                    aria-label={`${def.title} detail level`}
                    className="dp-select"
                    style={{ width: 'auto' }}
                    value={resolved.detailLevel}
                    onChange={(e) => patchCategory(def.id, { detailLevel: e.target.value as NotificationDetailLevel })}
                  >
                    <option value="full">Full details</option>
                    <option value="compact">Compact</option>
                    <option value="private">Private (hide content)</option>
                  </select>
                </label>

                <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    aria-label={`Hide sensitive lock-screen details for ${def.title}`}
                    checked={resolved.hideSensitiveOnLockScreen}
                    onChange={(e) => patchCategory(def.id, { hideSensitiveOnLockScreen: e.target.checked })}
                  />
                  <span><Lock size={13} style={{ verticalAlign: '-2px' }} /> Hide sensitive details on lock screen</span>
                </label>

                {def.id === 'music' && (
                  <label className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-muted">Tap opens:</span>
                    <select
                      aria-label="Music notification tap destination"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={musicCfg.mediaNotificationDestination ?? 'player'}
                      onChange={(e) =>
                        void onPatchSettings({
                          musicConfig: {
                            ...musicCfg,
                            mediaNotificationDestination: e.target.value as NonNullable<MusicConfig['mediaNotificationDestination']>,
                          },
                        })
                      }
                    >
                      {MUSIC_TAP_DESTINATIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {def.supportedActions.length > 0 && (
                <div className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
                    Quick actions ({resolved.enabledActions.length}/{def.maxActions} selected):
                  </span>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {def.supportedActions.map((act) => {
                      const active = resolved.enabledActions.includes(act.id);
                      const atLimit = !active && resolved.enabledActions.length >= def.maxActions;
                      return (
                        <button
                          key={act.id}
                          type="button"
                          className={`dp-btn dp-btn-sm ${active ? 'dp-btn-primary' : ''}`}
                          aria-pressed={active}
                          disabled={Boolean(act.required) || atLimit}
                          title={act.required ? 'Required for safety' : atLimit ? `Maximum ${def.maxActions} actions on Android` : undefined}
                          onClick={() =>
                            patchCategory(def.id, {
                              enabledActions: toggleCategoryAction(def.id, resolved.enabledActions, act.id),
                            })
                          }
                        >
                          {active ? '✓ ' : '+ '}{act.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{def.notes}</div>
            </div>
          );
        })}
      </div>

      <p className="dp-muted" style={{ margin: 0, fontSize: '0.78rem' }}>
        Note: Tasks, Routines, Sync, Backup and Smart Home currently report status in-app only; unified background notification routing and reminder quick actions for those categories are scheduled for Consolidated Prompt 12.
      </p>
    </div>
  );
};
