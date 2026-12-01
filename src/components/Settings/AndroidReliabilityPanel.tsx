import React, { useCallback, useEffect, useState } from 'react';
import { checkNativeExactAlarmStatus, detectRuntimePlatform, openNativeExactAlarmSettings } from '../../core/nativeAlarms';

interface DeviceDiagnostics {
  packageName: string;
  androidApi: number;
  versionName?: string;
  versionCode?: number;
  signingCertificates?: string[];
  camera: boolean;
  approximateLocation: boolean;
  preciseLocation: boolean;
  notifications: boolean;
  exactAlarms: boolean;
  fullScreenAlarms: boolean;
}

function diagnosticsBridge() {
  return (globalThis as typeof globalThis & {
    Capacitor?: { Plugins?: { PlanadayAlarmAudio?: {
      getDeviceDiagnostics?: () => Promise<DeviceDiagnostics>;
      openAppPermissionSettings?: () => Promise<void>;
    } } };
  }).Capacitor?.Plugins?.PlanadayAlarmAudio;
}

export function AndroidReliabilityPanel() {
  const [data, setData] = useState<DeviceDiagnostics | null>(null);
  const [message, setMessage] = useState('');
  const platform = detectRuntimePlatform().platform;
  const refresh = useCallback(async () => {
    try {
      const result = await diagnosticsBridge()?.getDeviceDiagnostics?.();
      setData(result ?? null);
      setMessage(result ? '' : 'Run a current Android package for device diagnostics.');
    } catch {
      setMessage('Android did not return permission information.');
    }
  }, []);

  useEffect(() => {
    if (platform !== 'capacitor-native') return;
    void refresh();
    const onVisibilityChange = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [platform, refresh]);
  if (platform !== 'capacitor-native') return null;

  const permissions: Array<[keyof Pick<DeviceDiagnostics, 'camera' | 'approximateLocation' | 'preciseLocation' |
    'notifications' | 'exactAlarms' | 'fullScreenAlarms'>, string, string]> = [
    ['camera', 'Camera', 'Used for capture and scanning.'],
    ['approximateLocation', 'Approximate location', 'Used when you choose location-based weather.'],
    ['preciseLocation', 'Precise location', 'Only needed for features that require exact coordinates.'],
    ['notifications', 'Notifications', 'Used for reminders, timers, and alarms.'],
    ['exactAlarms', 'Exact alarms', 'Android may delay an alarm without this access.'],
    ['fullScreenAlarms', 'Fullscreen intent capability', 'Android controls this capability separately from exact scheduling.'],
  ];

  return (
    <section className="dp-card dp-stack" aria-label="Android permissions and reliability">
      <h3>Android permissions and reliability</h3>
      {data && (
        <>
          <p>{data.packageName} · v{data.versionName ?? 'unknown'} ({data.versionCode ?? 'unknown'}) · Android API {data.androidApi}</p>
          {data.signingCertificates?.map(fingerprint => (
            <p key={fingerprint} style={{ overflowWrap: 'anywhere' }}>APK certificate SHA-256 <code>{fingerprint}</code></p>
          ))}
          <dl>
            {permissions.map(([key, title, description]) => (
              <React.Fragment key={key}>
                <dt><strong>{title}</strong> — {data[key] ? 'Available' : 'Unavailable'}</dt>
                <dd>{description}</dd>
              </React.Fragment>
            ))}
          </dl>
        </>
      )}
      <div className="dp-row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn" onClick={() => void refresh()}>Refresh permissions</button>
        <button type="button" className="dp-btn" onClick={() => {
          const bridge = diagnosticsBridge();
          if (!bridge?.openAppPermissionSettings) setMessage('Open Planaday’s App info in Android settings.');
          else void bridge.openAppPermissionSettings().catch(() => setMessage('Open Planaday’s App info in Android settings.'));
        }}>Open Android app settings</button>
        <button type="button" className="dp-btn" onClick={() => {
          void checkNativeExactAlarmStatus().then(status => status === 'granted' ? status : openNativeExactAlarmSettings())
            .then(status => {
              if (status === 'unsupported') setMessage('Open Alarms & reminders in Android settings.');
              else return refresh();
            });
        }}>Manage exact alarms</button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
