import React, { useCallback, useEffect, useState } from 'react';
import { reconcileAlarms } from '../../core/alarmAuthority';
import { connectionManager } from '../../core/connectionManager';
import {
  checkNativeExactAlarmStatus,
  detectRuntimePlatform,
  openNativeBatteryOptimizationSettings,
  openNativeExactAlarmSettings,
  openNativeFullScreenIntentSettings,
  openNativeNotificationSettings,
  requestNativeRuntimePermission,
} from '../../core/nativeAlarms';

interface PermissionStates {
  camera?: string;
  approximateLocation?: string;
  preciseLocation?: string;
  notifications?: string;
  localNetwork?: string;
  exactAlarms?: string;
  fullScreenAlarms?: string;
}

interface DeviceDiagnostics {
  packageName: string;
  androidApi: number;
  targetSdk?: number;
  versionName?: string;
  versionCode?: number;
  signingCertificates?: string[];
  camera: boolean;
  approximateLocation: boolean;
  preciseLocation: boolean;
  notifications: boolean;
  localNetwork?: boolean;
  localNetworkPermissionRequired?: boolean;
  exactAlarms: boolean;
  fullScreenAlarms: boolean;
  permissionStates?: PermissionStates;
  alarmChannelBlocked?: boolean;
  alarmChannelImportance?: number;
  /** Android 13+: the POST_NOTIFICATIONS runtime permission alone. The App info switch can still turn delivery off. */
  notificationRuntimePermission?: string;
  reminderChannelBlocked?: boolean;
  /** Android has suspended or paused this app's notifications. */
  notificationsPaused?: boolean;
  alarmVolume?: number;
  alarmMaxVolume?: number;
  ringerMode?: number;
  dndFilter?: number;
  powerSaveMode?: boolean;
  deviceIdleMode?: boolean;
  ignoringBatteryOptimizations?: boolean;
  osNextAlarmClockMs?: number;
  osNextAlarmIsPlanaday?: boolean;
  timeZoneId?: string;
}

function diagnosticsBridge() {
  return (globalThis as typeof globalThis & {
    Capacitor?: { Plugins?: { PlanadayAlarmAudio?: {
      getDeviceDiagnostics?: () => Promise<DeviceDiagnostics>;
      openAppPermissionSettings?: () => Promise<void>;
    } } };
  }).Capacitor?.Plugins?.PlanadayAlarmAudio;
}

function formatStateLabel(granted: boolean, state?: string): string {
  if (state === 'not_applicable') return 'Not required on this Android version';
  // The delivery check wins. A granted permission with delivery switched off is not "Granted".
  if (granted) return 'Granted';
  if (state === 'blocked' || state === 'granted') return 'Off in Android settings';
  if (state === 'permanently_denied') return 'Blocked (permanently denied — open Android settings)';
  if (state === 'restricted') return 'Restricted by Android';
  if (state === 'prompt') return 'Not requested yet';
  if (state === 'denied') return 'Denied';
  return 'Unknown (Android did not report it)';
}

export function AndroidReliabilityPanel() {
  const [data, setData] = useState<DeviceDiagnostics | null>(null);
  const [message, setMessage] = useState('');
  const platform = detectRuntimePlatform().platform;

  const refresh = useCallback(async () => {
    try {
      const result = await diagnosticsBridge()?.getDeviceDiagnostics?.();
      setData(result ?? null);
      if (result) {
        const required = Boolean(
          result.localNetworkPermissionRequired ??
          (result.androidApi >= 37 && (result.targetSdk ?? 0) >= 37)
        );
        const rawState = result.permissionStates?.localNetwork;
        const state = !required
          ? 'not_applicable'
          : rawState === 'granted' || rawState === 'prompt' || rawState === 'denied' || rawState === 'permanently_denied' || rawState === 'not_applicable'
            ? rawState
            : result.localNetwork
              ? 'granted'
              : 'unknown';
        connectionManager.setAndroidLocalNetworkStatus({
          required,
          granted: !required || Boolean(result.localNetwork) || state === 'granted',
          state,
          androidApi: result.androidApi,
          targetSdk: result.targetSdk,
        });
      }
      setMessage(result ? '' : 'Run a current Android package for device diagnostics.');
    } catch {
      setMessage('Android did not return permission information.');
    }
  }, []);

  useEffect(() => {
    if (platform !== 'capacitor-native') return;
    void refresh();
    const onVisibilityChange = () => {
      if (!document.hidden) {
        void refresh();
        void reconcileAlarms();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [platform, refresh]);

  if (platform !== 'capacitor-native') return null;

  const openAppInfo = () => {
    const bridge = diagnosticsBridge();
    if (!bridge?.openAppPermissionSettings) setMessage('Open Planaday’s App info in Android settings.');
    else void bridge.openAppPermissionSettings().catch(() => setMessage('Open Planaday’s App info in Android settings.'));
  };

  const requestRuntime = async (
    key: 'camera' | 'location_coarse' | 'location_fine' | 'notifications' | 'local_network',
    label: string
  ) => {
    const status = await requestNativeRuntimePermission(key);
    if (status === 'granted') {
      setMessage(`${label} granted.`);
    } else if (status === 'not_applicable') {
      setMessage(`${label} is not required on this Android version.`);
    } else if (status === 'permanently_denied') {
      setMessage(`${label} is blocked by Android. Open Android app settings to enable it.`);
    } else if (status === 'denied') {
      setMessage(`${label} was denied. Features that need it will stay limited until allowed.`);
    } else if (status === 'unsupported') {
      setMessage(`Open Android app settings to manage ${label.toLowerCase()}.`);
    }
    await refresh();
    if (key === 'notifications') void reconcileAlarms();
  };

  const permissions: Array<{
    key: keyof Pick<DeviceDiagnostics, 'camera' | 'approximateLocation' | 'preciseLocation' | 'notifications' | 'localNetwork' | 'exactAlarms' | 'fullScreenAlarms'>;
    title: string;
    description: string;
    deniedGuidance: string;
    runtimeKey?: 'camera' | 'location_coarse' | 'location_fine' | 'notifications' | 'local_network';
  }> = [
    {
      key: 'localNetwork',
      title: 'Local network access (Android 17+)',
      description: 'Allows Planaday to connect to local LAN services: Planaday Sync Server, Navidrome music, Home Assistant, local AI/GPU services, and local discovery.',
      deniedGuidance: 'Local LAN connections are blocked by Android until allowed. Offline data and downloaded music continue working, and remote Tailscale or HTTPS endpoints remain available.',
      runtimeKey: 'local_network',
    },
    {
      key: 'notifications',
      title: 'Notifications',
      description: 'Required for alarm controls, live timers, and reminders.',
      deniedGuidance: 'Alarms cannot show lock-screen controls or alerts while notifications are off.',
      runtimeKey: 'notifications',
    },
    {
      key: 'exactAlarms',
      title: 'Exact alarms (Alarms & reminders)',
      description: 'Lets Android deliver wake-up alarms and timers on time using AlarmManager.setAlarmClock.',
      deniedGuidance: 'Degraded reliability: Android falls back to inexact delivery and may delay alarms by several minutes during idle or Doze. Planaday cannot grant this itself — allow it in Alarms & reminders.',
    },
    {
      key: 'fullScreenAlarms',
      title: 'Full-screen alarm notifications',
      description: 'Lets Android wake the locked screen and show full-screen Dismiss and Snooze controls when an alarm rings.',
      deniedGuidance: 'Restricted: Android will show a heads-up or lock-screen notification with Dismiss and Snooze buttons instead of launching full screen. Allow Full-screen notifications in Android settings if desired.',
    },
    {
      key: 'camera',
      title: 'Camera',
      description: 'Requested only when you use document scanning or photo capture.',
      deniedGuidance: 'Camera scanning stays unavailable until allowed. You can still pick files from storage.',
      runtimeKey: 'camera',
    },
    {
      key: 'approximateLocation',
      title: 'Approximate location (foreground)',
      description: 'Requested only when you choose current-location weather. Background location is never requested.',
      deniedGuidance: 'You can search and set any city manually without location access.',
      runtimeKey: 'location_coarse',
    },
    {
      key: 'preciseLocation',
      title: 'Precise location (foreground)',
      description: 'Only needed when a feature explicitly requires exact coordinates.',
      deniedGuidance: 'Optional; approximate location or manual city search works without it.',
      runtimeKey: 'location_fine',
    },
  ];

  return (
    <section className="dp-card dp-stack" aria-label="Android permissions and reliability">
      <h3>Android permissions and reliability</h3>
      <p className="dp-muted" style={{ margin: 0 }}>
        Permissions are requested only when you use a feature. Planaday does not request background location or broad
        storage access, and cannot grant protected Android permissions itself.
      </p>
      {data && (
        <>
          <p style={{ margin: 0 }}>
            {data.packageName} · v{data.versionName ?? 'unknown'} ({data.versionCode ?? 'unknown'}) · Android API {data.androidApi}
            {data.timeZoneId ? ` · ${data.timeZoneId}` : ''}
          </p>
          {data.signingCertificates?.map(fingerprint => (
            <p key={fingerprint} style={{ overflowWrap: 'anywhere', margin: 0 }}>
              APK certificate SHA-256 <code>{fingerprint}</code>
            </p>
          ))}
          {data.localNetworkPermissionRequired && !data.localNetwork && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>Local LAN access blocked by Android 17:</strong> Local Planaday Sync, Navidrome, Home Assistant, and local GPU/AI routes cannot connect until Local network access is allowed. Offline data, downloaded music, and remote Tailscale/HTTPS routes still work.
            </p>
          )}
          {!data.exactAlarms && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>Degraded alarm timing:</strong> Exact alarm access is off. Android may defer alarms into inexact idle windows (minutes late). Open <strong>Alarms &amp; reminders</strong> to allow exact alarms.
            </p>
          )}
          {!data.fullScreenAlarms && (
            <p role="status" style={{ margin: 0 }}>
              <strong>Full-screen alarm restricted:</strong> Android will show a notification with Dismiss and Snooze actions instead of opening the full-screen alarm over the lock screen.
            </p>
          )}
          {data.reminderChannelBlocked && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>Reminder channel muted:</strong> Reminder and event notifications will not appear. Enable &ldquo;Planaday Reminders&rdquo; in Android notification settings.
            </p>
          )}
          {data.notificationsPaused && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>Notifications paused by Android:</strong> Android has suspended Planaday&rsquo;s notifications, so alarms cannot show their controls. Check Digital Wellbeing or the app&rsquo;s App info.
            </p>
          )}
          {data.alarmChannelBlocked && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>Alarm channel muted/blocked:</strong> Enable &ldquo;Planaday Alarms &amp; Timer Completions&rdquo; in Android notification settings.
            </p>
          )}
          {typeof data.alarmVolume === 'number' && data.alarmVolume === 0 && (
            <p role="alert" style={{ margin: 0 }}>
              <strong>System Alarm volume is 0.</strong> Raise your phone&rsquo;s Alarm volume slider so scheduled alarms are audible.
            </p>
          )}
          <dl>
            {permissions.map(({ key, title, description, deniedGuidance, runtimeKey }) => {
              const granted = Boolean(data[key]);
              const state = data.permissionStates?.[key];
              // Off in App info: asking for the runtime permission again cannot turn it back on.
              const permanentlyDenied = state === 'permanently_denied' || state === 'blocked' || (state === 'granted' && !granted);
              return (
                <React.Fragment key={key}>
                  <dt>
                    <strong>{title}</strong> — {formatStateLabel(granted, state)}
                  </dt>
                  <dd>
                    <div>{description}</div>
                    {key === 'notifications' && data.notificationRuntimePermission && data.notificationRuntimePermission !== 'not_applicable' && (
                      <div className="dp-muted" style={{ fontSize: '0.84rem', marginTop: 2 }}>
                        Runtime permission: {data.notificationRuntimePermission} · App notifications: {granted ? 'on' : 'off'}
                      </div>
                    )}
                    {!granted && state !== 'not_applicable' && (
                      <div className="dp-muted" style={{ fontSize: '0.84rem', marginTop: 2 }}>{deniedGuidance}</div>
                    )}
                    {runtimeKey && !granted && state !== 'not_applicable' && (
                      <div style={{ marginTop: 4 }}>
                        {permanentlyDenied ? (
                          <button type="button" className="dp-btn dp-btn-sm" onClick={openAppInfo}>
                            Open App info for {title}
                          </button>
                        ) : (
                          <button type="button" className="dp-btn dp-btn-sm" onClick={() => void requestRuntime(runtimeKey, title)}>
                            Request {title}
                          </button>
                        )}
                      </div>
                    )}
                  </dd>
                </React.Fragment>
              );
            })}
          </dl>
          <div className="dp-muted" style={{ fontSize: '0.84rem' }}>
            <strong>Power &amp; OS state:</strong>{' '}
            Battery Saver: {data.powerSaveMode ? 'On' : 'Off'} ·{' '}
            Doze idle: {data.deviceIdleMode ? 'Active' : 'Inactive'} ·{' '}
            Battery restriction exemption: {data.ignoringBatteryOptimizations ? 'Unrestricted' : 'Standard Android management (exact alarms work without blanket exemption)'}
            {typeof data.alarmVolume === 'number' && typeof data.alarmMaxVolume === 'number'
              ? ` · Alarm volume: ${data.alarmVolume}/${data.alarmMaxVolume}` : ''}
          </div>
        </>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <button type="button" className="dp-btn" onClick={() => void refresh()}>Refresh permissions</button>
        <button type="button" className="dp-btn" onClick={() => {
          void checkNativeExactAlarmStatus()
            .then(() => openNativeExactAlarmSettings())
            .then(status => {
              if (status === 'unsupported') setMessage('Open Alarms & reminders in Android settings.');
              else {
                void reconcileAlarms();
                return refresh();
              }
            });
        }}>Alarms &amp; reminders settings</button>
        <button type="button" className="dp-btn" onClick={() => {
          void openNativeFullScreenIntentSettings().then(ok => {
            if (!ok) setMessage('Open Android App info → Notifications → Full-screen notifications.');
          });
        }}>Full-screen alarm settings</button>
        <button type="button" className="dp-btn" onClick={() => {
          void openNativeNotificationSettings().then(ok => {
            if (!ok) setMessage('Open Android App info → Notifications.');
          });
        }}>Notification settings</button>
        <button type="button" className="dp-btn" onClick={openAppInfo}>Open Android app settings</button>
        <button type="button" className="dp-btn" onClick={() => {
          void openNativeBatteryOptimizationSettings().then(ok => {
            if (!ok) setMessage('Open Android App info → Battery if your device manufacturer restricts alarms.');
          });
        }}>Battery settings (optional)</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
