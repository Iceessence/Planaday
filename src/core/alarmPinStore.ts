// Prompt 2.4.1A1 (OWNER-FIX-04, OWNER-FIX-06): reading and changing this device's alarm pins and Time Suite bar
// preferences. Every change is one transaction on the device preferences row, so a tap in the app and an Unpin made in
// an Android notification cannot overwrite each other. The alarm authority sends notification pins to Android.

import { useMemo } from 'react';
import { useApp } from './AppContext';
import {
  normalizeAlarmPins,
  normalizeTimeBarPrefs,
  withAlarmPin,
  type AlarmPinSurface,
  type AlarmPins,
  type TimeBarPrefs,
} from './alarmPins';
import { updateDevicePrefs } from './db';

/** Switches one pin of one alarm. The other pin, the alarm and its schedule are not touched. */
export async function setAlarmPinned(alarmId: string, surface: AlarmPinSurface, pinned: boolean, nowMs = Date.now()): Promise<void> {
  await updateDevicePrefs(current => {
    const before = normalizeAlarmPins(current.alarmPins);
    const after = withAlarmPin(before, alarmId, surface, pinned, nowMs);
    return after === before ? current : { ...current, alarmPins: { ...after } };
  });
}

/** Sets both pins of one alarm at once (the alarm editor saves them together). */
export async function setAlarmPins(alarmId: string, pins: { notification: boolean; topBar: boolean }, nowMs = Date.now()): Promise<void> {
  await updateDevicePrefs(current => {
    const before = normalizeAlarmPins(current.alarmPins);
    let after = withAlarmPin(before, alarmId, 'notification', pins.notification, nowMs);
    after = withAlarmPin(after, alarmId, 'topBar', pins.topBar, nowMs);
    return after === before ? current : { ...current, alarmPins: { ...after } };
  });
}

export async function patchTimeBarPrefs(patch: Partial<TimeBarPrefs>): Promise<void> {
  await updateDevicePrefs(current => ({ ...current, timeBar: { ...normalizeTimeBarPrefs({ ...normalizeTimeBarPrefs(current.timeBar), ...patch }) } }));
}

/** This device's pins and Time Suite bar preferences, kept current by the app context. */
export function useAlarmPins(): { pins: AlarmPins; timeBar: TimeBarPrefs } {
  const { devicePrefs } = useApp();
  const pins = useMemo(() => normalizeAlarmPins(devicePrefs.alarmPins), [devicePrefs.alarmPins]);
  const timeBar = useMemo(() => normalizeTimeBarPrefs(devicePrefs.timeBar), [devicePrefs.timeBar]);
  return { pins, timeBar };
}
