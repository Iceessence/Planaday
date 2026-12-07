// Prompt 2.4.1A1 (OWNER-FIX-04, OWNER-FIX-05): the two independent pin switches of one alarm, with a truthful note on
// whether Android can show the pinned notification. Used by the alarm editor and the Time Suite bar's pinned list.

import React, { useSyncExternalStore } from 'react';
import { ALARM_PIN_ACTION_IDS, ALARM_PIN_LABELS, type AlarmPinSurface, type PinnedAlarmState } from '../../core/alarmPins';
import { getAlarmDiagnostics, hasNativeAlarmLedger, reconcileAlarms, subscribeAlarmDiagnostics } from '../../core/alarmAuthority';
import { openNativeNotificationSettings, requestAlarmNotificationPermission } from '../../core/nativeAlarms';
import { ToggleSwitch } from '../../components/Common/Mobile';
import { useApp } from '../../core/AppContext';

export interface AlarmPinValues {
  notification: boolean;
  topBar: boolean;
}

/** What the pinned notification is doing right now, in words, and whether a permission route should be offered. */
export function describeNotificationPin(opts: {
  pinned: boolean;
  alarmId: string | null;
  state: PinnedAlarmState | null;
  native: boolean;
  /** Planaday's own notification switches (Settings), separate from Android's permission. */
  appNotificationsOn: boolean;
  allowed: boolean | null;
  shownIds: readonly string[];
}): { text: string; offerPermission: boolean } | null {
  if (!opts.pinned) return null;
  if (!opts.native) return { text: 'Pinned notifications appear in the Android app. This device keeps the choice.', offerPermission: false };
  if (!opts.appNotificationsOn) {
    return { text: 'Notifications are turned off in Planaday Settings, so this pinned notification is not shown. The pin is kept.', offerPermission: false };
  }
  if (opts.allowed === false) {
    return { text: 'Android notifications are off for Planaday, so this pinned notification is not shown. The pin is kept.', offerPermission: true };
  }
  if (opts.state && opts.state !== 'active') return { text: 'Not shown until this alarm has an upcoming ring. The pin is kept.', offerPermission: false };
  if (opts.allowed === null || !opts.alarmId) return { text: 'Shown in your notifications once saved.', offerPermission: false };
  if (opts.shownIds.includes(opts.alarmId)) return { text: 'Shown in your notifications.', offerPermission: false };
  return { text: 'Listed in the pinned alarms notification.', offerPermission: false };
}

export const AlarmPinToggles: React.FC<{
  alarmId: string | null;
  title: string;
  values: AlarmPinValues;
  state?: PinnedAlarmState | null;
  onChange: (surface: AlarmPinSurface, pinned: boolean) => void;
  compact?: boolean;
}> = ({ alarmId, title, values, state = null, onChange, compact }) => {
  const { settings } = useApp();
  const diagnostics = useSyncExternalStore(subscribeAlarmDiagnostics, getAlarmDiagnostics, getAlarmDiagnostics);
  const status = describeNotificationPin({
    pinned: values.notification,
    alarmId,
    state,
    native: hasNativeAlarmLedger(),
    appNotificationsOn: Boolean(settings.notificationsEnabled && settings.notificationPrefs?.enabled),
    allowed: diagnostics.pinnedNotificationsAllowed,
    shownIds: diagnostics.pinnedNotificationIds,
  });
  const recover = async () => {
    const granted = await requestAlarmNotificationPermission().catch(() => false);
    if (!granted) await openNativeNotificationSettings();
    void reconcileAlarms();
  };
  return (
    <div className="dp-stack dp-alarm-pins" style={{ gap: compact ? 4 : 8 }} role="group" aria-label={`Pinning for ${title}`}>
      {(['notification', 'topBar'] as const).map((surface) => (
        <div key={surface} className="dp-between dp-switch-row dp-alarm-pin-row" data-pin-surface={surface} data-action-id={ALARM_PIN_ACTION_IDS[surface]}>
          <span className="dp-stack" style={{ gap: 2 }}>
            <span>{ALARM_PIN_LABELS[surface]}</span>
            {!compact && (
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                {surface === 'notification'
                  ? 'A silent notification with the next ring, Skip this one and Unpin.'
                  : 'Shown in the Time Suite bar at the top of the app.'}
              </span>
            )}
          </span>
          <ToggleSwitch
            checked={values[surface]}
            label={`${ALARM_PIN_LABELS[surface]}: ${title}`}
            hideLabel
            onChange={(pinned) => onChange(surface, pinned)}
          />
        </div>
      ))}
      {status && (
        <div className="dp-muted dp-row" style={{ gap: 8, flexWrap: 'wrap', fontSize: '0.78rem' }} role="status" data-testid="alarm-pin-status">
          <span>{status.text}</span>
          {status.offerPermission && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => void recover()}>
              Turn on notifications
            </button>
          )}
        </div>
      )}
    </div>
  );
};
