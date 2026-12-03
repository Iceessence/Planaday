import { useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlarmClock,
  Clock,
  Download,
  Edit3,
  Flag,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Timer,
  Upload,
  Volume2,
  Watch,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { persistedTimeState, saveStopwatches, subscribeStopwatchState, type ExtraStopwatchItem, type StopwatchLap } from '../../core/stopwatchService';
import { COMMON_TIMEZONES, convertEventTimeZone, formatTimeDisplay } from '../../core/temporal';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { createId, db, DEFAULT_MODULE_PREFS, storeBlob } from '../../core/db';
import { ALARM_RINGTONES, ALARM_SOUND_CATEGORIES, audioEngine, getRingtoneLabel, type SoundscapeChannel } from '../../core/audio';
import { audioCoordinator } from '../../core/audioCoordinator';
import { alarmRampSeconds, alarmVolumePercent, DEFAULT_ALARM_VOLUME, MAX_ALARM_RAMP_SECONDS } from '../../core/alarmVolume';
import { AndroidAlarmVolume } from '../../components/Common/AndroidAlarmVolume';
import { musicPlayer } from '../../core/musicPlayer';
import { fetchPlaylistDetail, getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope } from '../../core/offlineMusic';
import {
  computeNextAlarmTrigger,
  DAY_SHORT_LABELS,
  formatRepeatDaysSummary,
  normalizeAlarmPayload,
} from '../../core/alarmSchedule';
import {
  checkNativeExactAlarmStatus,
  detectRuntimePlatform,
  openNativeExactAlarmSettings,
  requestAlarmNotificationPermission,
  setLiveExtraStopwatches,
  setLiveStopwatchSnapshot,
  syncPushConfigToServer,
} from '../../core/nativeAlarms';
import { getAlarmDiagnostics, reconcileAlarms, subscribeAlarmDiagnostics } from '../../core/alarmAuthority';
import { recordsToCsv, triggerBrowserDownload } from '../../core/backup';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { TabSettingsDrawer } from '../../components/Common/TabSettingsDrawer';
import { ClockWidget, CLOCK_DESIGN_OPTIONS } from '../../components/Common/ClockWidget';
import type { CalendarEventPayload, ChimeStyle, ChronometerNotificationAction, ClockVisualConfig, LifeRecord, ModuleCustomizationPrefs } from '../../core/types';

export type { StopwatchLap, ExtraStopwatchItem } from '../../core/stopwatchService';

const ALARM_VOLUME_PRESETS = [
  [0, 'Silent'], [1, 'Extremely quiet'], [2, 'Very quiet'], [5, 'Quiet'], [10, 'Soft'],
  [25, 'Moderate'], [50, 'Medium'], [75, 'Loud'], [100, 'Maximum'],
] as const;
const ALARM_RAMP_PRESETS = [0, 5, 10, 15, 30, 60, 90, 120, 180, 300];

function alarmSoundOptions(describe = false) {
  return ALARM_SOUND_CATEGORIES.map(category => (
    <optgroup key={category} label={category}>
      {ALARM_RINGTONES.filter(sound => sound.category === category).map(sound => (
        <option key={sound.id} value={sound.id}>
          {sound.emoji} {sound.name}{describe ? ` — ${sound.description}` : ''}
        </option>
      ))}
    </optgroup>
  ));
}

export function formatStopwatchMs(ms: number, precision: 'milliseconds' | 'centiseconds' | 'seconds' = 'centiseconds'): string {
  const safe = Math.max(0, Math.floor(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  if (precision === 'seconds') {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  if (precision === 'milliseconds') {
    const remMs = safe % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(remMs).padStart(3, '0')}`;
  }
  const cs = Math.floor((safe % 1000) / 10);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

const CHRONO_ACTION_OPTIONS: Array<{ id: ChronometerNotificationAction; label: string }> = [
  { id: 'pause_resume', label: 'Pause / Resume' },
  { id: 'stop', label: 'Stop' },
  { id: 'reset', label: 'Reset' },
  { id: 'lap', label: 'Record Lap' },
  { id: 'add_1m', label: '+1 min' },
  { id: 'sub_1m', label: '-1 min' },
  { id: 'restart', label: 'Restart' },
  { id: 'open', label: 'Open Timer/Task' },
];

export function exportStopwatchLapsToCsv(laps: StopwatchLap[]): string {
  const avg = laps.length ? laps.reduce((s, l) => s + l.lapMs, 0) / laps.length : 0;
  return recordsToCsv(
    ['Lap', 'LapTime', 'SplitTime', 'DeltaVsPrevMs', 'DeltaVsAvgMs'],
    laps.map((l, idx) => {
      const prev = idx > 0 ? laps[idx - 1].lapMs : l.lapMs;
      return [
        l.index,
        formatStopwatchMs(l.lapMs),
        formatStopwatchMs(l.splitMs),
        Math.round(l.lapMs - prev),
        Math.round(l.lapMs - avg),
      ];
    })
  );
}

const ALARM_PROFILES = ['Workday', 'Weekend', 'Travel', 'Early Flight', 'Power Nap'] as const;

/** Resolve elapsed interval steps from a deadline without accumulating timer drift. */
export function advanceIntervalClock(steps: Array<{ sec: number }>, index: number, deadlineMs: number, nowMs: number) {
  let idx = index, endMs = deadlineMs;
  while (nowMs >= endMs && idx < steps.length) {
    idx++;
    if (idx < steps.length) endMs += steps[idx].sec * 1000;
  }
  return { idx, endMs, complete: idx >= steps.length, remSec: idx >= steps.length ? 0 : Math.max(0, Math.ceil((endMs - nowMs) / 1000)) };
}

export const TimeSuiteView: React.FC<{ initialTab: 'clock' | 'alarms' | 'timers' | 'stopwatch' }> = ({
  initialTab,
}) => {
  const {
    settings,
    patchSettings,
    records,
    logicalToday,
    pushToast,
    runningTimers,
    startCountdownTimer,
    toggleTimerPause,
    extendTimer,
    adjustTimer,
    restartTimer,
    dismissTimer,
    triggerAlarmRing,
    notifyUser,
  } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'danger' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'danger' }));

  const runtimeInfo = useMemo(() => detectRuntimePlatform(), []);
  const [nativeExactStatus, setNativeExactStatus] = useState<'granted' | 'denied' | 'unsupported'>('unsupported');
  const [inexactCount, setInexactCount] = useState(() => getAlarmDiagnostics().inexactAlarms.length);
  useEffect(() => {
    const unsub = subscribeAlarmDiagnostics(() => {
      setInexactCount(getAlarmDiagnostics().inexactAlarms.length);
    });
    if (runtimeInfo.platform !== 'capacitor-native') return unsub;
    const refreshExact = () => { void checkNativeExactAlarmStatus().then(setNativeExactStatus); };
    refreshExact();
    const onVis = () => { if (!document.hidden) refreshExact(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [runtimeInfo.platform]);
  const mp = useMemo<ModuleCustomizationPrefs>(
    () => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }),
    [settings.modulePrefs]
  );
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const defaultRingtoneForStyle = (style: ModuleCustomizationPrefs['defaultAlarmProfile']): string =>
    style === 'urgent' ? 'urgent_siren' : style === 'persistent' ? 'classic_bell' : 'sunrise_harp';

  const [tab, setTab] = useState<'clock' | 'alarms' | 'timers' | 'stopwatch'>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);

  // Clock & World Clock Slider state
  const [clockStyle, setClockStyle] = useState<'analog' | 'digital' | 'flip'>('analog');
  const [now, setNow] = useState(() => new Date());
  const [nightstandOpen, setNightstandOpen] = useState(false);
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  const [burnInShift, setBurnInShift] = useState({ x: 0, y: 0 });
  const [pinnedZones, setPinnedZones] = useState<string[]>(() =>
    persistedTimeState.pinnedZones ?? [
      settings.defaultTimeZone,
      'America/New_York',
      'Europe/London',
      'Asia/Tokyo',
    ]
  );
  useEffect(() => {
    persistedTimeState.pinnedZones = pinnedZones;
  }, [pinnedZones]);
  const [addZoneVal, setAddZoneVal] = useState('Europe/Berlin');
  const [sliderMinutes, setSliderMinutes] = useState(14 * 60); // 14:00 local

  // Smart Alarms state (schedulable by weekday or specific date + customizable ringtones!)
  const [editingAlarmId, setEditingAlarmId] = useState<string | null>(null);
  const [alarmTitle, setAlarmTitle] = useState('Morning Wake-Up');
  const [alarmTime, setAlarmTime] = useState('07:00');
  const [alarmProfile, setAlarmProfile] = useState<string>('Workday');
  const [alarmScheduleType, setAlarmScheduleType] = useState<'recurring' | 'once'>('recurring');
  const [alarmRepeatDays, setAlarmRepeatDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [alarmScheduleDate, setAlarmScheduleDate] = useState<string>(logicalToday);
  const [alarmRingtone, setAlarmRingtone] = useState<string>(() => defaultRingtoneForStyle(mp.defaultAlarmProfile));
  const [alarmRingtoneName, setAlarmRingtoneName] = useState<string>('');
  const [alarmVolumeInput, setAlarmVolumeInput] = useState(String(DEFAULT_ALARM_VOLUME));
  const [alarmVolume, setAlarmVolume] = useState(DEFAULT_ALARM_VOLUME);
  const [alarmVibrate, setAlarmVibrate] = useState(true);
  const [alarmNotes, setAlarmNotes] = useState<string>('');
  const [alarmChallenge, setAlarmChallenge] = useState<'none' | 'math' | 'affirmation' | 'memory'>('none');
  const [alarmRampSec, setAlarmRampSec] = useState(() => mp.defaultAlarmRampSec);
  const [customAlarmRamp, setCustomAlarmRamp] = useState(() => !ALARM_RAMP_PRESETS.includes(mp.defaultAlarmRampSec));
  const [alarmRampInput, setAlarmRampInput] = useState(() => String(mp.defaultAlarmRampSec));
  const [alarmSnoozeMin, setAlarmSnoozeMin] = useState(() => mp.defaultAlarmSnoozeMin);
  const [alarmMaxSnooze, setAlarmMaxSnooze] = useState(3);
  const [previewStatus, setPreviewStatus] = useState('');
  const previewAttempt = useRef(0);

  function changeAlarmVolume(value: number) {
    setAlarmVolume(value);
    setAlarmVolumeInput(String(value));
  }

  function changeAlarmRamp(value: number, custom = !ALARM_RAMP_PRESETS.includes(value)) {
    setAlarmRampSec(value);
    setCustomAlarmRamp(custom);
    setAlarmRampInput(String(value));
  }

  function stopPreview() {
    previewAttempt.current++;
    audioCoordinator.stopAlarmPreview();
    setPreviewStatus('');
  }

  async function previewAlarm(ramp: number) {
    const attempt = ++previewAttempt.current;
    const volume = settings.notificationPrefs.soundEnabled === false ? 0 : alarmVolume / 100;
    setPreviewStatus('Starting preview…');
    const started = await audioCoordinator.startAlarmPreview(alarmRingtone, volume, ramp);
    if (attempt !== previewAttempt.current) return;
    setPreviewStatus(started
      ? volume === 0 ? 'Silent preview' : ramp ? `Preview includes the full ${ramp}-second ramp.` : 'Preview at the selected volume for up to 15 seconds.'
      : 'Preview unavailable while an alarm is active or audio cannot start.');
  }

  useEffect(() => {
    if (tab !== 'alarms') return;
    return () => {
      previewAttempt.current++;
      audioCoordinator.stopAlarmPreview();
      setPreviewStatus('');
    };
  }, [tab]);

  // Alarm Sort & Filter state
  const [alarmSearch, setAlarmSearch] = useState('');
  const [alarmFilterChip, setAlarmFilterChip] = useState<'all' | 'enabled' | 'disabled' | 'once' | 'recurring'>('all');
  const [alarmProfileFilter, setAlarmProfileFilter] = useState('all');
  const [alarmSortBy, setAlarmSortBy] = useState<'time' | 'next' | 'title' | 'profile'>('time');
  const [alarmSortDir, setAlarmSortDir] = useState<'asc' | 'desc'>('asc');

  // Timers, Pomodoro, Soundscapes & Interval Builder state (supports Hours + Minutes + Seconds!)
  const [timerLabel, setTimerLabel] = useState('Deep Work');
  const [timerHours, setTimerHours] = useState(0);
  const [timerMin, setTimerMin] = useState(25);
  const [timerSec, setTimerSec] = useState(0);
  const [timerSound, setTimerSound] = useState('default');
  const [timerVolOverride, setTimerVolOverride] = useState('');
  const [pomoFocus, setPomoFocus] = useState(25);
  const [pomoShort, setPomoShort] = useState(5);
  const [pomoLong, setPomoLong] = useState(15);
  const [pomoInterrupt, setPomoInterrupt] = useState('');
  const [soundVols, setSoundVols] = useState<Record<SoundscapeChannel, number>>(() => audioEngine.getChannelVolumes());
  const [intervalName, setIntervalName] = useState('HIIT / Study Circuit');
  const [intervalStepsText, setIntervalStepsText] = useState('Warmup:3, Focus:20, Stretch:5');
  const [activeIntervalRun, setActiveIntervalRun] = useState<{
    name: string;
    steps: Array<{ label: string; sec: number }>;
    idx: number;
    remSec: number;
    endMs: number;
  } | null>(null);

  // Precision Stopwatch state (HH:MM:SS.cc) — backed by epoch timestamp so tab switches never wipe running time or laps!
  const [swRunning, setSwRunning] = useState<boolean>(() => persistedTimeState.swRunning);
  const [swElapsedMs, setSwElapsedMs] = useState<number>(() =>
    persistedTimeState.swRunning && persistedTimeState.swStartEpochMs !== null
      ? persistedTimeState.swBaseMs + (Date.now() - persistedTimeState.swStartEpochMs)
      : persistedTimeState.swBaseMs
  );
  const [swLaps, setSwLaps] = useState<StopwatchLap[]>(() => persistedTimeState.swLaps);
  const [extraStopwatches, setExtraStopwatches] = useState<ExtraStopwatchItem[]>(() => persistedTimeState.extraStopwatches);
  const [newExtraSwLabel, setNewExtraSwLabel] = useState('');
  const [extraSwTickMs, setExtraSwTickMs] = useState(() => Date.now());
  const swStartRef = useRef<number | null>(persistedTimeState.swStartEpochMs);
  const swBaseRef = useRef<number>(persistedTimeState.swBaseMs);
  const swLastNotifiedStepRef = useRef<number>(persistedTimeState.swLastNotifiedStep);
  useEffect(() => {
    persistedTimeState.swLaps = swLaps;
    void saveStopwatches().catch(() => undefined);
  }, [swLaps, swRunning]);
  useEffect(() => {
    persistedTimeState.extraStopwatches = extraStopwatches;
    void saveStopwatches().catch(() => undefined);
    setLiveExtraStopwatches(
      extraStopwatches.map((es) => ({
        id: es.id,
        label: es.label,
        running: es.running,
        startedAtMs: es.running && es.startEpochMs !== null ? es.startEpochMs - es.baseMs : null,
        elapsedMsWhenPaused: es.baseMs,
        lapCount: es.laps.length,
      }))
    );
  }, [extraStopwatches]);
  useEffect(() => {
    if (!extraStopwatches.some((e) => e.running)) return;
    const id = window.setInterval(() => setExtraSwTickMs(Date.now()), mp.stopwatchPrecision === 'seconds' ? 500 : 100);
    return () => window.clearInterval(id);
  }, [extraStopwatches, mp.stopwatchPrecision]);

  useEffect(() => subscribeStopwatchState(() => {
    const state = persistedTimeState;
    swStartRef.current = state.swStartEpochMs;
    swBaseRef.current = state.swBaseMs;
    swLastNotifiedStepRef.current = state.swLastNotifiedStep;
    setSwRunning(state.swRunning);
    setSwElapsedMs(state.swBaseMs + (state.swRunning && state.swStartEpochMs !== null
      ? Math.max(0, Date.now() - state.swStartEpochMs) : 0));
    setSwLaps(state.swLaps);
    setExtraStopwatches(state.extraStopwatches);
  }), []);

  const timeLedger = useLiveQuery(() => db.timeLedger.orderBy('startedAt').reverse().filter(entry => entry.workspaceId === settings.activeWorkspaceId).limit(40).toArray(), [settings.activeWorkspaceId]) ?? [];
  const alarms = useMemo(() => records.filter((r) => r.type === 'alarm'), [records]);

  const filteredSortedAlarms = useMemo(() => {
    const q = alarmSearch.trim().toLowerCase();
    const list = alarms.filter((a) => {
      const p = normalizeAlarmPayload(a.payload as Record<string, unknown>);
      if (alarmFilterChip === 'enabled' && !p.enabled) return false;
      if (alarmFilterChip === 'disabled' && p.enabled) return false;
      if (alarmFilterChip === 'once' && p.scheduleType !== 'once') return false;
      if (alarmFilterChip === 'recurring' && p.scheduleType !== 'recurring') return false;
      if (alarmProfileFilter !== 'all' && p.profile !== alarmProfileFilter) return false;
      if (q) {
        const hay = `${a.title} ${p.time} ${p.profile} ${p.notes ?? ''} ${getRingtoneLabel(p.ringtone, p.ringtoneName)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = alarmSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const pa = normalizeAlarmPayload(a.payload as Record<string, unknown>);
      const pb = normalizeAlarmPayload(b.payload as Record<string, unknown>);
      if (alarmSortBy === 'title') return a.title.localeCompare(b.title) * dir;
      if (alarmSortBy === 'profile') return pa.profile.localeCompare(pb.profile) * dir;
      if (alarmSortBy === 'next') {
        const na = computeNextAlarmTrigger(a.payload as Record<string, unknown>, now)?.nextFireMs ?? Number.MAX_SAFE_INTEGER;
        const nb = computeNextAlarmTrigger(b.payload as Record<string, unknown>, now)?.nextFireMs ?? Number.MAX_SAFE_INTEGER;
        return (na - nb) * dir;
      }
      return pa.time.localeCompare(pb.time) * dir;
    });
  }, [alarms, alarmSearch, alarmFilterChip, alarmProfileFilter, alarmSortBy, alarmSortDir, now]);

  const nextUpcomingAlarm = useMemo(() => {
    let best: { alarm: LifeRecord; time: string; trigger: NonNullable<ReturnType<typeof computeNextAlarmTrigger>> } | null = null;
    for (const a of alarms) {
      const trigger = computeNextAlarmTrigger(a.payload as Record<string, unknown>, now);
      if (!trigger) continue;
      if (!best || trigger.nextFireMs < best.trigger.nextFireMs) {
        best = { alarm: a, time: normalizeAlarmPayload(a.payload as Record<string, unknown>).time, trigger };
      }
    }
    return best;
  }, [alarms, now]);

  const resetAlarmForm = () => {
    stopPreview();
    setEditingAlarmId(null);
    setAlarmTitle('Morning Wake-Up');
    setAlarmTime('07:00');
    setAlarmProfile('Workday');
    setAlarmScheduleType('recurring');
    setAlarmRepeatDays([1, 2, 3, 4, 5]);
    setAlarmScheduleDate(logicalToday);
    setAlarmRingtone(defaultRingtoneForStyle(mp.defaultAlarmProfile));
    setAlarmRingtoneName('');
    changeAlarmVolume(DEFAULT_ALARM_VOLUME);
    setAlarmVibrate(true);
    setAlarmNotes('');
    setAlarmChallenge('none');
    changeAlarmRamp(mp.defaultAlarmRampSec);
    setAlarmSnoozeMin(mp.defaultAlarmSnoozeMin);
    setAlarmMaxSnooze(3);
  };

  const loadAlarmForEdit = (a: LifeRecord) => {
    stopPreview();
    const p = normalizeAlarmPayload(a.payload as Record<string, unknown>);
    setEditingAlarmId(a.id);
    setAlarmTitle(a.title);
    setAlarmTime(p.time);
    setAlarmProfile(p.profile);
    setAlarmScheduleType(p.scheduleType ?? 'recurring');
    setAlarmRepeatDays(p.repeatDays?.length ? p.repeatDays : [1, 2, 3, 4, 5]);
    setAlarmScheduleDate(p.scheduleDate || logicalToday);
    setAlarmRingtone(p.ringtone || 'sunrise_harp');
    setAlarmRingtoneName(p.ringtoneName || '');
    changeAlarmVolume(p.volume ?? DEFAULT_ALARM_VOLUME);
    setAlarmVibrate(p.vibrate !== false);
    setAlarmNotes(p.notes || '');
    setAlarmChallenge(p.challenge);
    changeAlarmRamp(p.volumeRampSec);
    setAlarmSnoozeMin(p.snoozeMin);
    setAlarmMaxSnooze(p.maxSnoozes);
  };

  useEffect(() => {
    let id: number | undefined;
    const refresh = () => {
      if (id !== undefined) window.clearTimeout(id);
      if (document.hidden) return;
      setNow(new Date());
      const step = tab === 'clock' || tab === 'timers' || nightstandOpen ? 1000 : 60000;
      id = window.setTimeout(refresh, step - Date.now() % step + 10);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => { if (id !== undefined) window.clearTimeout(id); document.removeEventListener('visibilitychange', refresh); };
  }, [tab, nightstandOpen]);

  // Nightstand Wake Lock & OLED burn-in shift
  useEffect(() => {
    if (!nightstandOpen) return;
    let cancelled = false;
    let wakeLock: { release?: () => Promise<void> } | null = null;
    const nav = navigator as unknown as { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((wl) => { if (cancelled) void wl.release().catch(() => {}); else wakeLock = wl; }).catch(() => { /* optional */ });
    const shiftId = window.setInterval(() => {
      setBurnInShift({ x: Math.round((Math.random() - 0.5) * 28), y: Math.round((Math.random() - 0.5) * 28) });
    }, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(shiftId);
      void wakeLock?.release?.();
    };
  }, [nightstandOpen]);

  // Precision Stopwatch RAF tick + milestone chime/notification
  useEffect(() => {
    if (!swRunning) return;
    let raf = 0;
    const intervalMin = settings.notificationPrefs.stopwatchIntervalMin;
    const tick = () => {
      if (swStartRef.current !== null) {
        const curMs = swBaseRef.current + (Date.now() - swStartRef.current);
        setSwElapsedMs(curMs);
        if (settings.notificationPrefs.notifyStopwatch && intervalMin > 0) {
          const step = Math.floor(curMs / (intervalMin * 60_000));
          if (step > 0 && step > swLastNotifiedStepRef.current) {
            swLastNotifiedStepRef.current = step;
            persistedTimeState.swLastNotifiedStep = step;
            notifyUser(
              'stopwatch',
              `Stopwatch Milestone: ${step * intervalMin}m`,
              `Your stopwatch just crossed ${step * intervalMin} minutes (${formatStopwatchMs(curMs)}).`
            );
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [swRunning, settings.notificationPrefs.notifyStopwatch, settings.notificationPrefs.stopwatchIntervalMin, notifyUser]);

  // Timestamp-based intervals: no timer drift or duplicate chimes under StrictMode.
  const intervalRef = useRef(activeIntervalRun);
  intervalRef.current = activeIntervalRun;
  const intervalRunning = Boolean(activeIntervalRun);
  useEffect(() => {
    if (!intervalRunning) return;
    const tick = () => {
      const prev = intervalRef.current;
      if (!prev) return;
      const nowMs = Date.now();
      const { idx, endMs, complete, remSec } = advanceIntervalClock(prev.steps, prev.idx, prev.endMs, nowMs);
      if (complete) {
        intervalRef.current = null;
        setActiveIntervalRun(null);
        const totalSec = prev.steps.reduce((s, st) => s + st.sec, 0);
        void db.timeLedger.put({
          id: createId('tlog'),
          workspaceId: settings.activeWorkspaceId,
          sourceType: 'interval',
          label: prev.name,
          startedAt: new Date(nowMs - totalSec * 1000).toISOString(),
          endedAt: new Date(nowMs).toISOString(),
          activeSeconds: totalSec,
          date: logicalToday,
        });
        audioEngine.playChime('complete');
        audioEngine.speakStep(`${prev.name} complete`);
        return;
      }
      if (idx !== prev.idx) { audioEngine.playChime('bell'); audioEngine.speakStep(`Next: ${prev.steps[idx].label}`); }
      if (idx !== prev.idx || remSec !== prev.remSec) {
        const next = { ...prev, idx, endMs, remSec }; intervalRef.current = next; setActiveIntervalRun(next);
      }
    };
    const id = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [intervalRunning]);

  const fastestLapMs = swLaps.length ? Math.min(...swLaps.map((l) => l.lapMs)) : null;
  const slowestLapMs = swLaps.length ? Math.max(...swLaps.map((l) => l.lapMs)) : null;

  const sliderHHMM = `${String(Math.floor(sliderMinutes / 60) % 24).padStart(2, '0')}:${String(sliderMinutes % 60).padStart(2, '0')}`;

  // Analog hand angles
  const secDeg = now.getSeconds() * 6;
  const minDeg = now.getMinutes() * 6 + now.getSeconds() * 0.1;
  const hourDeg = (now.getHours() % 12) * 30 + now.getMinutes() * 0.5;

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <h2>Complete Time Suite</h2>
        <div className="dp-row">
          {(
            [
              ['clock', 'Clock & World', <Clock size={14} key="c" />],
              ['alarms', 'Smart Alarms', <AlarmClock size={14} key="a" />],
              ['timers', 'Timers, Pomodoro & Audio', <Timer size={14} key="t" />],
              ['stopwatch', 'Stopwatch & Ledger', <Watch size={14} key="s" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button key={id} type="button" className={`dp-btn dp-btn-sm ${tab === id ? 'dp-btn-primary' : ''}`} onClick={() => setTab(id)}>
              {icon} {label}
            </button>
          ))}
        </div>
      </div>

      {/* In-Tab Time, Alarm, Timer & Sound Settings Drawer */}
      <TabSettingsDrawer
        title="Time, Alarm & Sound Settings"
        subtitle="Global defaults for Clock, Smart Alarms, Timers & Stopwatch — individual alarms and timers can override their own sound & volume."
      >
        <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.83rem' }}>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">Default Alert Chime</span>
            <select
              className="dp-select"
              value={settings.notificationPrefs.chimeStyle}
              onChange={(e) =>
                void patchSettings({
                  notificationPrefs: { ...settings.notificationPrefs, chimeStyle: e.target.value as ChimeStyle },
                })
              }
            >
              <option value="bell">🔔 Classic Bell</option>
              <option value="soft">🌿 Soft Chime</option>
              <option value="marimba">🎵 Warm Marimba</option>
              <option value="classic_alarm">⏰ Classic Alarm</option>
              <option value="woodblock">🪵 Woodblock</option>
              <option value="bright">✨ Bright Triple</option>
            </select>
          </label>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">Default Alert Volume ({settings.notificationPrefs.volume}%)</span>
            <div className="dp-row" style={{ gap: 6 }}>
              <input
                type="range"
                min={0}
                max={100}
                style={{ flex: 1 }}
                value={settings.notificationPrefs.volume}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, volume: Number(e.target.value) },
                  })
                }
              />
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() =>
                  audioEngine.playChime(settings.notificationPrefs.chimeStyle, alarmVolumePercent(settings.notificationPrefs.volume, 75) / 100)
                }
              >
                ▶ Test
              </button>
            </div>
          </label>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">Clock Format &amp; Stopwatch Chime</span>
            <div className="dp-row" style={{ gap: 6 }}>
              <select
                className="dp-select"
                style={{ width: 'auto' }}
                value={settings.timeFormat}
                onChange={(e) => void patchSettings({ timeFormat: e.target.value as '12h' | '24h' })}
              >
                <option value="12h">12h</option>
                <option value="24h">24h</option>
              </select>
              <input
                type="number"
                min={0}
                max={120}
                aria-label="Stopwatch milestone interval minutes"
                className="dp-input"
                style={{ width: 64 }}
                value={settings.notificationPrefs.stopwatchIntervalMin}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, stopwatchIntervalMin: Math.max(0, Number(e.target.value) || 0) },
                  })
                }
              />
              <span className="dp-muted" style={{ fontSize: '0.76rem' }}>min/lap chime</span>
            </div>
          </label>
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.82rem' }}>
          <label className="dp-row" style={{ gap: 5 }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.notifyAlarms}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyAlarms: e.target.checked } })}
            />
            <span>Notify Alarms</span>
          </label>
          <label className="dp-row" style={{ gap: 5 }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.notifyTimers}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyTimers: e.target.checked } })}
            />
            <span>Notify Timers</span>
          </label>
          <label className="dp-row" style={{ gap: 5 }}>
            <input
              type="checkbox"
              checked={settings.notificationPrefs.notifyStopwatch}
              onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, notifyStopwatch: e.target.checked } })}
            />
            <span>Stopwatch Milestones</span>
          </label>
        </div>
        {/* Live Silent Lock-Screen / Ongoing Status Notification Toggles */}
        <div className="dp-stack" style={{ gap: 6, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
          <strong>Live Silent Lock-Screen Status Notifications</strong>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(settings.notificationPrefs.persistentClockNotification)}
                onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentClockNotification: e.target.checked } })}
              />
              <span>🕒 Pin Current Time</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.notificationPrefs.persistentStopwatchNotification !== false}
                onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentStopwatchNotification: e.target.checked } })}
              />
              <span>⏱️ Pin Active Stopwatch</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.notificationPrefs.persistentTimerNotification !== false}
                onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentTimerNotification: e.target.checked } })}
              />
              <span>⏲️ Pin Running Timers</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(settings.notificationPrefs.persistentUpcomingAlarmNotification)}
                onChange={(e) => void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, persistentUpcomingAlarmNotification: e.target.checked } })}
              />
              <span>⏰ Pin Next Upcoming Alarm</span>
            </label>
          </div>
        </div>
        {/* Timer, Stopwatch & Alarm Behavior Customizations */}
        <div className="dp-stack" style={{ gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem' }}>
          <strong>Timer, Stopwatch &amp; Alarm Customizations</strong>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Stopwatch Precision:</span>
              <select
                aria-label="Stopwatch display precision"
                className="dp-select"
                style={{ width: 'auto' }}
                value={mp.stopwatchPrecision}
                onChange={(e) => patchModulePrefs({ stopwatchPrecision: e.target.value as ModuleCustomizationPrefs['stopwatchPrecision'] })}
              >
                <option value="milliseconds">0.001s (Milliseconds)</option>
                <option value="centiseconds">0.01s (Centiseconds)</option>
                <option value="seconds">1s (Whole Seconds)</option>
              </select>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={mp.stopwatchHighlightExtremes}
                onChange={(e) => patchModulePrefs({ stopwatchHighlightExtremes: e.target.checked })}
              />
              <span>Highlight Fastest &amp; Slowest Laps</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={mp.defaultTimerAutoRepeat}
                onChange={(e) => patchModulePrefs({ defaultTimerAutoRepeat: e.target.checked })}
              />
              <span>Auto-Repeat Finished Countdowns</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={mp.showNextAlarmCountdown}
                onChange={(e) => patchModulePrefs({ showNextAlarmCountdown: e.target.checked })}
              />
              <span>Show Next Alarm Countdown Banner</span>
            </label>
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Default Alarm Style:</span>
              <select
                aria-label="Default alarm style"
                className="dp-select"
                style={{ width: 'auto' }}
                value={mp.defaultAlarmProfile}
                onChange={(e) => {
                  const next = e.target.value as ModuleCustomizationPrefs['defaultAlarmProfile'];
                  patchModulePrefs({ defaultAlarmProfile: next });
                  if (!editingAlarmId) setAlarmRingtone(defaultRingtoneForStyle(next));
                }}
              >
                <option value="gentle">Gentle (Sunrise Harp)</option>
                <option value="persistent">Persistent (Classic Bell)</option>
                <option value="urgent">Urgent (Urgent Siren)</option>
              </select>
            </label>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Default Snooze:</span>
              <input
                type="number"
                aria-label="Default alarm snooze minutes"
                min={1}
                max={30}
                className="dp-input"
                style={{ width: 64 }}
                value={mp.defaultAlarmSnoozeMin}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(30, Number(e.target.value) || 9));
                  patchModulePrefs({ defaultAlarmSnoozeMin: v });
                  if (!editingAlarmId) setAlarmSnoozeMin(v);
                }}
              />
              <span className="dp-muted">min</span>
            </label>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Default Ramp:</span>
              <input
                type="number"
                aria-label="Default alarm ramp seconds"
                min={0}
                max={MAX_ALARM_RAMP_SECONDS}
                className="dp-input"
                style={{ width: 64 }}
                value={mp.defaultAlarmRampSec}
                onChange={(e) => {
                  const v = alarmRampSeconds(Number(e.target.value), 0);
                  patchModulePrefs({ defaultAlarmRampSec: v });
                  if (!editingAlarmId) changeAlarmRamp(v);
                }}
              />
              <span className="dp-muted">sec</span>
            </label>
          </div>
          <div className="dp-stack" style={{ gap: 6, marginTop: 4 }}>
            <span className="dp-muted">Lock-Screen Notification Buttons (up to 3 per Android notification):</span>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>Timers:</strong>
              {CHRONO_ACTION_OPTIONS.filter((a) => a.id !== 'lap').map((opt) => {
                const cur = settings.notificationPrefs.timerNotificationActions ?? ['pause_resume', 'add_1m', 'stop'];
                const active = cur.includes(opt.id);
                return (
                  <button
                    key={`ta-${opt.id}`}
                    type="button"
                    className={`dp-chip ${active ? 'active' : ''}`}
                    onClick={() => {
                      const next = active ? cur.filter((x) => x !== opt.id) : [...cur, opt.id].slice(-3);
                      void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, timerNotificationActions: next.length ? next : ['pause_resume'] } });
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>Stopwatches:</strong>
              {CHRONO_ACTION_OPTIONS.filter((a) => a.id !== 'add_1m' && a.id !== 'sub_1m').map((opt) => {
                const cur = settings.notificationPrefs.stopwatchNotificationActions ?? ['pause_resume', 'lap', 'reset'];
                const active = cur.includes(opt.id);
                return (
                  <button
                    key={`sa-${opt.id}`}
                    type="button"
                    className={`dp-chip ${active ? 'active' : ''}`}
                    onClick={() => {
                      const next = active ? cur.filter((x) => x !== opt.id) : [...cur, opt.id].slice(-3);
                      void patchSettings({ notificationPrefs: { ...settings.notificationPrefs, stopwatchNotificationActions: next.length ? next : ['pause_resume'] } });
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </TabSettingsDrawer>

      {/* --- TAB 1: LOCAL CLOCK (6+ CUSTOM DESIGNS), WORLD CLOCK SLIDER & NIGHTSTAND MODE --- */}
      {tab === 'clock' && (() => {
        const clkCfg: ClockVisualConfig = settings.clockConfig ?? {
          design: 'analog_traditional',
          showSeconds: true,
          sizePx: 168,
          accentColor: '#a97434',
          bgColor: '#fcf9f2',
          borderStyle: 'solid',
          numberStyle: 'arabic',
        };
        const patchClock = (p: Partial<ClockVisualConfig>) => void patchSettings({ clockConfig: { ...clkCfg, ...p } });
        return (
        <div className="dp-stack">
          <div className="dp-grid-2">
            <div className="dp-card dp-stack" style={{ alignItems: 'center', textAlign: 'center', padding: 20, gap: 12 }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 5 }}>
                {CLOCK_DESIGN_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`dp-btn dp-btn-sm ${clockStyle !== 'flip' && clkCfg.design === opt.id ? 'dp-btn-primary' : ''}`}
                    onClick={() => {
                      setClockStyle('analog');
                      patchClock({ design: opt.id });
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
                <button type="button" className={`dp-btn dp-btn-sm ${clockStyle === 'flip' ? 'dp-btn-primary' : ''}`} onClick={() => setClockStyle('flip')}>
                  Retro Flip
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setNightstandOpen(true)}>
                  <Moon size={14} /> Nightstand
                </button>
              </div>

              {clockStyle === 'flip' ? (
                <div className="dp-row" style={{ gap: 10 }}>
                  {[
                    String(settings.timeFormat === '12h' ? now.getHours() % 12 || 12 : now.getHours()).padStart(2, '0'),
                    String(now.getMinutes()).padStart(2, '0'),
                    ...(clkCfg.showSeconds ? [String(now.getSeconds()).padStart(2, '0')] : []),
                  ].map((part, idx) => (
                    <div
                      key={idx}
                      style={{
                        background: '#1a1816',
                        color: '#faf3e4',
                        padding: '14px 18px',
                        borderRadius: 10,
                        fontSize: '2.4rem',
                        fontFamily: 'var(--dp-font-mono)',
                        fontWeight: 700,
                        boxShadow: 'inset 0 -2px 0 rgb(255 255 255 / 0.15)',
                      }}
                    >
                      {part}
                    </div>
                  ))}
                </div>
              ) : (
                <ClockWidget config={clkCfg} timeFormat={settings.timeFormat} timeZone={settings.defaultTimeZone} />
              )}

              {/* Clock Visual Customizer (Size, Seconds, 12h/24h, Colors, Border, Numerals — Section 17) */}
              <div className="dp-row" style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 8, fontSize: '0.78rem' }}>
                <label className="dp-row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={clkCfg.showSeconds} onChange={(e) => patchClock({ showSeconds: e.target.checked })} />
                  <span>Seconds</span>
                </label>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void patchSettings({ timeFormat: settings.timeFormat === '12h' ? '24h' : '12h' })}
                >
                  {settings.timeFormat.toUpperCase()}
                </button>
                <label className="dp-row" style={{ gap: 3 }}>
                  <span className="dp-muted">Size:</span>
                  <input type="range" min={100} max={240} value={clkCfg.sizePx} onChange={(e) => patchClock({ sizePx: Number(e.target.value) })} style={{ width: 64 }} />
                </label>
                <select aria-label="Clock numerals" className="dp-select" style={{ width: 'auto', padding: '2px 5px' }} value={clkCfg.numberStyle} onChange={(e) => patchClock({ numberStyle: e.target.value as ClockVisualConfig['numberStyle'] })}>
                  <option value="arabic">123 Arabic</option>
                  <option value="roman">XII Roman</option>
                  <option value="dots">Dots</option>
                  <option value="none">Minimal Ticks</option>
                </select>
                <select aria-label="Clock border" className="dp-select" style={{ width: 'auto', padding: '2px 5px' }} value={clkCfg.borderStyle} onChange={(e) => patchClock({ borderStyle: e.target.value as ClockVisualConfig['borderStyle'] })}>
                  <option value="solid">Solid Ring</option>
                  <option value="double">Double Ring</option>
                  <option value="none">Borderless</option>
                </select>
                <input type="color" aria-label="Clock accent color" value={clkCfg.accentColor} onChange={(e) => patchClock({ accentColor: e.target.value })} style={{ width: 22, height: 22, border: 'none', padding: 0 }} />
                <input type="color" aria-label="Clock background color" value={clkCfg.bgColor} onChange={(e) => patchClock({ bgColor: e.target.value })} style={{ width: 22, height: 22, border: 'none', padding: 0 }} />
              </div>

              <span className="dp-muted">{settings.defaultTimeZone}</span>
            </div>

            {/* World Clock Meeting Slider (Section 10.01) */}
            <div className="dp-card dp-stack">
              <div className="dp-between">
                <strong>World Clock Meeting Slider</strong>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={guardAction('action-1', async () => {
                    const endM = sliderMinutes + 60;
                    const endHHMM = `${String(Math.floor(endM / 60) % 24).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
                    await createRecord<CalendarEventPayload>('event', `Global Meeting (${sliderHHMM})`, {
                      startDate: logicalToday,
                      endDate: logicalToday,
                      startTime: sliderHHMM,
                      endTime: endHHMM,
                      allDay: false,
                      floating: false,
                      timeZone: settings.defaultTimeZone,
                      style: 'soft',
                      emoji: '🌍',
                      eventStatus: 'confirmed',
                    });
                    pushToast(`Created meeting at ${sliderHHMM} ${settings.defaultTimeZone}`, { canUndo: true });
                  })}
                >
                  1-Click Create Event
                </button>
              </div>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted" style={{ fontSize: '0.84rem' }}>
                  Drag slider to convert meeting time ({sliderHHMM} in {settings.defaultTimeZone}):
                </span>
                <input
                  type="range"
                  min={0}
                  max={23 * 60 + 45}
                  step={15}
                  value={sliderMinutes}
                  onChange={(e) => setSliderMinutes(Number(e.target.value))}
                />
              </label>

              <div className="dp-stack" style={{ gap: 6 }}>
                {pinnedZones.map((tz) => {
                  const conv = convertEventTimeZone(logicalToday, sliderHHMM, settings.defaultTimeZone, tz);
                  const hr = Number(conv.timeHHMM.slice(0, 2));
                  const isWorking = hr >= 9 && hr < 18;
                  const isDay = hr >= 6 && hr < 20;
                  return (
                    <div key={tz} className="dp-between" style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--dp-surface-2)' }}>
                      <div>
                        <strong>{tz}</strong> <span className="dp-muted" style={{ fontSize: '0.78rem' }}>({conv.offsetLabel})</span>
                      </div>
                      <div className="dp-row">
                        <span className="dp-pill">{isDay ? '☀️' : '🌙'} {conv.timeHHMM}</span>
                        {isWorking && <span className="dp-pill highlight">Work hrs</span>}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="dp-row">
                <select aria-label="Pin timezone" className="dp-select" style={{ flex: 1 }} value={addZoneVal} onChange={(e) => setAddZoneVal(e.target.value)}>
                  {COMMON_TIMEZONES.map((z) => <option key={z} value={z}>{z}</option>)}
                </select>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => setPinnedZones((p) => (p.includes(addZoneVal) ? p : [...p, addZoneVal]))}
                >
                  Pin City
                </button>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* --- TAB 2: SMART ALARMS & WAKE-UP ROUTINES --- */}
      {tab === 'alarms' && (
        <div className="dp-stack">
          {mp.showNextAlarmCountdown && (
            <div className="dp-card dp-between" style={{ padding: '10px 14px', background: 'var(--dp-highlight)', color: 'var(--dp-on-highlight)', flexWrap: 'wrap', gap: 8 }}>
              <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <AlarmClock size={16} />
                {nextUpcomingAlarm ? (
                  <span>
                    <strong>Next Alarm: {nextUpcomingAlarm.alarm.title}</strong> at{' '}
                    <strong>{formatTimeDisplay(nextUpcomingAlarm.time, settings.timeFormat)}</strong> ({nextUpcomingAlarm.trigger.dateIso === logicalToday ? 'Today' : nextUpcomingAlarm.trigger.dateIso}) · Rings{' '}
                    <strong>{nextUpcomingAlarm.trigger.countdownText}</strong>
                  </span>
                ) : (
                  <span>No enabled upcoming alarms scheduled.</span>
                )}
              </div>
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${settings.notificationPrefs.persistentUpcomingAlarmNotification ? 'dp-btn-primary' : ''}`}
                onClick={() =>
                  void patchSettings({
                    notificationPrefs: {
                      ...settings.notificationPrefs,
                      persistentUpcomingAlarmNotification: !settings.notificationPrefs.persistentUpcomingAlarmNotification,
                    },
                  })
                }
              >
                {settings.notificationPrefs.persistentUpcomingAlarmNotification ? '📌 Pinned to Lock Screen ✓' : '📌 Pin Next Alarm Notification'}
              </button>
            </div>
          )}
          <div className="dp-card dp-stack" style={{ padding: 14, background: 'var(--dp-surface-2)' }}>
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>
                Background Alarm Delivery (
                {runtimeInfo.platform === 'capacitor-native'
                  ? (nativeExactStatus === 'denied' || inexactCount > 0
                    ? 'Degraded — Inexact Android Fallback'
                    : 'Native Android Exact Alarms Active ✓')
                  : runtimeInfo.platform === 'electron-desktop'
                    ? 'Desktop Tray App (while running & PC awake)'
                    : 'Browser Tab + Optional Server Push'}
                )
              </strong>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {runtimeInfo.platform === 'capacitor-native' && (nativeExactStatus === 'denied' || inexactCount > 0) && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    onClick={async () => {
                      const next = await openNativeExactAlarmSettings();
                      setNativeExactStatus(next);
                      void reconcileAlarms();
                      pushToast(
                        next === 'granted'
                          ? 'Exact alarms allowed — schedules updated.'
                          : 'Opened Alarms & reminders settings — allow Planaday for on-time alarms.'
                      );
                    }}
                  >
                    Allow Exact Alarms
                  </button>
                )}
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const ok = await requestAlarmNotificationPermission();
                    pushToast(ok ? 'Notification permission granted!' : 'Permission denied — check app notification settings.');
                  }}
                >
                  Enable OS Notifications
                </button>
              </div>
            </div>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {runtimeInfo.platform === 'capacitor-native'
                ? (nativeExactStatus === 'denied' || inexactCount > 0
                  ? 'Exact alarm permission is off. Android falls back to inexact delivery and may delay alarms by several minutes during idle or Doze. Allow Alarms & reminders above or inspect Settings → Notifications → Alarm reliability.'
                  : 'Android schedules wake-up alarms directly via AlarmManager.setAlarmClock so they ring offline even when closed or locked. See Settings → Notifications → Alarm reliability for measured timing and full-screen settings.')
                : runtimeInfo.platform === 'electron-desktop'
                  ? 'Windows desktop rings alarms while Planaday stays open in the system tray and the PC is awake. Sleep, hibernation, shutdown, or quitting Planaday stops local desktop delivery.'
                  : 'Web browsers ring alarms only while an active Planaday tab stays open (background tab throttling and closed browsers delay or skip alerts). Install the Android or Windows app, or configure an optional server push relay below.'}
            </p>
            <div className="dp-row">
              <input
                className="dp-input"
                style={{ flex: 2 }}
                type="password"
                aria-label="Notification relay address"
                autoComplete="off"
                placeholder="Optional ntfy push URL (e.g., https://ntfy.sh/my-private-planaday-alarms)"
                value={relayDraft ?? settings.ntfyPushUrl ?? ''}
                onChange={(e) => setRelayDraft(e.target.value)}
              />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={async () => {
                  const destination = (relayDraft ?? settings.ntfyPushUrl ?? '').trim();
                  try {
                    if (relayDraft !== null) await patchSettings({ ntfyPushUrl: destination });
                    const result = await syncPushConfigToServer(settings.syncServerUrl, destination,
                      settings.defaultTimeZone, settings.notificationPrefs);
                    setRelayDraft(null);
                    pushToast(result === 'saved' ? 'Notification preferences saved on the relay.' : result === 'temporary'
                      ? 'The relay will use this address until it restarts. Configure its server key to keep it.'
                      : 'Saved on this device. Check the relay’s HTTPS connection and server key.');
                  } catch { pushToast('Protected storage could not save the notification address.', { tone: 'warn' }); }
                }}
              >
                Save Push Relay
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={async () => {
                  try {
                    const { resolveSyncAuthenticationBase } = await import('../../core/sync');
                    const base = await resolveSyncAuthenticationBase(settings);
                    const r = await fetch(`${base}/api/push-config/test`, { method: 'POST',
                      credentials: 'omit', cache: 'no-store', redirect: 'error',
                      headers: settings.syncAuthToken ? { Authorization: 'Bearer ' + settings.syncAuthToken } : {} });
                    const j = (await r.json()) as { ok?: boolean; error?: string };
                    pushToast(j.ok ? 'Test push sent to your phone!' : j.error || 'Push test failed');
                  } catch {
                    pushToast('Could not reach Docker push test endpoint.', { tone: 'warn' });
                  }
                }}
              >
                Send Test Push
              </button>
            </div>
          </div>

          <form
            className="dp-card dp-stack"
            style={{ padding: 14, gap: 10 }}
            onSubmit={guardForm('form-1', async (e) => {
              e.preventDefault();
              stopPreview();
              const payload = {
                time: alarmTime,
                profile: alarmProfile.trim() || 'Workday',
                enabled: true,
                scheduleType: alarmScheduleType,
                repeatDays: alarmScheduleType === 'recurring' ? alarmRepeatDays : [],
                scheduleDate: alarmScheduleType === 'once' ? alarmScheduleDate || logicalToday : null,
                ringtone: alarmRingtone,
                ringtoneName: alarmRingtoneName || undefined,
                volume: alarmVolume,
                vibrate: alarmVibrate,
                challenge: alarmChallenge,
                volumeRampSec: alarmRampSec,
                snoozeMin: alarmSnoozeMin,
                maxSnoozes: alarmMaxSnooze,
                skipNext: false,
                notes: alarmNotes.trim() || undefined,
              };

              if (editingAlarmId) {
                await updateRecord(editingAlarmId, (c) => ({
                  ...c,
                  title: alarmTitle.trim() || 'Alarm',
                  payload: { ...c.payload, ...payload },
                }));
                pushToast(`Updated alarm "${alarmTitle.trim() || 'Alarm'}" (${alarmTime})`);
              } else {
                const created = await createRecord('alarm', alarmTitle.trim() || 'Alarm', payload);
                pushToast(`Scheduled alarm "${created.title}" for ${alarmTime}`);
              }
              resetAlarmForm();
            })}
          >
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>{editingAlarmId ? '✏️ Edit Scheduled Alarm' : '⏰ Schedule New Smart Alarm'}</strong>
              {editingAlarmId && (
                <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" onClick={resetAlarmForm}>
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <input
                className="dp-input"
                style={{ flex: '2 1 170px' }}
                value={alarmTitle}
                onChange={(e) => setAlarmTitle(e.target.value)}
                placeholder="Alarm label (e.g., Morning Wake-Up, Early Flight, Meds)"
              />
              <input
                type="time"
                aria-label="Alarm time"
                className="dp-input"
                style={{ width: 132, fontWeight: 700, fontSize: '1.05rem' }}
                value={alarmTime}
                onChange={(e) => setAlarmTime(e.target.value)}
              />
              <input
                aria-label="Alarm profile"
                className="dp-input"
                list="alarm-profile-list"
                style={{ width: 140 }}
                value={alarmProfile}
                onChange={(e) => setAlarmProfile(e.target.value)}
                placeholder="Profile..."
              />
              <datalist id="alarm-profile-list">
                {ALARM_PROFILES.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>

            {/* Schedule Selector: Repeat Days vs Specific Calendar Date */}
            <div className="dp-card dp-stack" style={{ padding: 10, gap: 8, background: 'var(--dp-surface-2)' }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontSize: '0.84rem' }}>Schedule:</strong>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${alarmScheduleType === 'recurring' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setAlarmScheduleType('recurring')}
                >
                  🔁 Repeating Days
                </button>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${alarmScheduleType === 'once' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setAlarmScheduleType('once')}
                >
                  📅 Specific Date (One-Time)
                </button>
              </div>

              {alarmScheduleType === 'recurring' ? (
                <div className="dp-stack" style={{ gap: 6 }}>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 5 }}>
                    {DAY_SHORT_LABELS.map((lbl, idx) => {
                      const on = alarmRepeatDays.includes(idx);
                      return (
                        <button
                          key={lbl}
                          type="button"
                          className={`dp-btn dp-btn-sm ${on ? 'dp-btn-primary' : ''}`}
                          style={{ minWidth: 44 }}
                          onClick={() =>
                            setAlarmRepeatDays((prev) =>
                              prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort()
                            )
                          }
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Quick presets:</span>
                    <button type="button" className="dp-chip" onClick={() => setAlarmRepeatDays([0, 1, 2, 3, 4, 5, 6])}>
                      Every Day
                    </button>
                    <button type="button" className="dp-chip" onClick={() => setAlarmRepeatDays([1, 2, 3, 4, 5])}>
                      Weekdays (Mon–Fri)
                    </button>
                    <button type="button" className="dp-chip" onClick={() => setAlarmRepeatDays([0, 6])}>
                      Weekends (Sat–Sun)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <label className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-muted" style={{ fontSize: '0.84rem' }}>Date to ring:</span>
                    <input
                      type="date"
                      className="dp-input"
                      style={{ width: 'auto' }}
                      value={alarmScheduleDate}
                      onChange={(e) => setAlarmScheduleDate(e.target.value)}
                    />
                  </label>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                    Auto-disables after ringing on {alarmScheduleDate || logicalToday}.
                  </span>
                </div>
              )}
            </div>

            {/* Ringtone Chooser + Preview + Custom Audio Upload + Volume */}
            <div className="dp-card dp-stack" style={{ padding: 10, gap: 8, background: 'var(--dp-surface-2)' }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <strong style={{ fontSize: '0.84rem' }}>🎵 Ringtone:</strong>
                <select
                  aria-label="Alarm ringtone"
                  className="dp-select"
                  style={{ flex: '1 1 200px', width: 'auto' }}
                  value={alarmRingtone}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAlarmRingtone(val);
                    const custom = (settings.customRingtones ?? []).find((c) => `blob:${c.hash}` === val);
                    setAlarmRingtoneName(custom?.name ?? '');
                    stopPreview();
                  }}
                >
                  {alarmSoundOptions(true)}
                  {(settings.customRingtones ?? []).length > 0 && (
                    <optgroup label="Imported audio">
                      {(settings.customRingtones ?? []).map((cr) => (
                        <option key={cr.hash} value={`blob:${cr.hash}`}>
                          🎶 {cr.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>

                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void previewAlarm(0)}>
                  <Play size={13} /> Preview selected volume
                </button>
                <button type="button" className="dp-btn dp-btn-sm" disabled={alarmRampSec === 0}
                  onClick={() => void previewAlarm(alarmRampSec)}>
                  <Play size={13} /> Preview gradual ramp
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={stopPreview}>
                  <Square size={13} /> Stop preview
                </button>

                <label className="dp-btn dp-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} /> Upload MP3/WAV
                  <input
                    type="file"
                    accept="audio/*"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const stored = await storeBlob(f, f.name);
                        const existing = settings.customRingtones ?? [];
                        if (!existing.some((x) => x.hash === stored.hash)) {
                          await patchSettings({
                            customRingtones: [...existing, { hash: stored.hash, name: f.name }],
                          });
                        }
                        stopPreview();
                        setAlarmRingtone(`blob:${stored.hash}`);
                        setAlarmRingtoneName(f.name);
                        pushToast(`Uploaded & selected custom ringtone "${f.name}"`);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {previewStatus && <span className="dp-muted" role="status">{previewStatus}</span>}

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.82rem' }}>
                <label className="dp-row" style={{ gap: 6 }}>
                  <Volume2 size={14} />
                  <span>Individual alarm volume <strong>{alarmVolume}%</strong></span>
                  <input
                    aria-label="Individual alarm volume slider"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={alarmVolume}
                    onChange={(e) => changeAlarmVolume(Number(e.target.value))}
                  />
                </label>
                <label className="dp-row">
                  <input aria-label="Individual alarm volume percent" className="dp-input" style={{ width: 74 }}
                    type="number" inputMode="numeric" min={0} max={100} step="any" value={alarmVolumeInput}
                    onChange={e => {
                      const value = e.target.value;
                      setAlarmVolumeInput(value);
                      if (value !== '') setAlarmVolume(alarmVolumePercent(Number(value), alarmVolume));
                    }}
                    onBlur={() => setAlarmVolumeInput(String(alarmVolume))}
                  /> %
                </label>
                <select aria-label="Alarm volume preset" className="dp-select" style={{ width: 'auto' }}
                  value={ALARM_VOLUME_PRESETS.some(([value]) => value === alarmVolume) ? alarmVolume : ''}
                  onChange={e => changeAlarmVolume(Number(e.target.value))}>
                  <option value="" disabled>Volume presets</option>
                  {ALARM_VOLUME_PRESETS.map(([value, label]) => <option key={value} value={value}>{label} ({value}%)</option>)}
                </select>
                <label className="dp-row">
                  <input type="checkbox" checked={alarmVibrate} onChange={e => setAlarmVibrate(e.target.checked)} />
                  Vibrate
                </label>
                {settings.notificationPrefs.vibrateEnabled === false && <span className="dp-muted">Vibration is off in Settings.</span>}
                {(alarmVolume === 0 || settings.notificationPrefs.soundEnabled === false) && (
                  <span role="status">This alarm is silent and may not wake you.</span>
                )}
              </div>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                <label className="dp-row">
                  Gradual volume
                  <select aria-label="Gradual volume duration" className="dp-select" style={{ width: 'auto' }}
                    value={customAlarmRamp ? 'custom' : alarmRampSec}
                    onChange={e => {
                      if (e.target.value === 'custom') changeAlarmRamp(alarmRampSec, true);
                      else changeAlarmRamp(Number(e.target.value));
                    }}>
                    {ALARM_RAMP_PRESETS.map(duration => <option key={duration} value={duration}>{duration ? `${duration} sec` : 'Off'}</option>)}
                    <option value="custom">Custom</option>
                  </select>
                </label>
                {customAlarmRamp && (
                  <label className="dp-row">
                    Seconds
                    <input aria-label="Custom alarm ramp seconds" type="number" min={0} max={MAX_ALARM_RAMP_SECONDS}
                      className="dp-input" style={{ width: 96 }} value={alarmRampInput}
                      onChange={e => {
                        setAlarmRampInput(e.target.value);
                        setAlarmRampSec(alarmRampSeconds(e.target.valueAsNumber, alarmRampSec));
                      }}
                      onBlur={() => setAlarmRampInput(String(alarmRampSec))} />
                  </label>
                )}
                {alarmRampSec > 0 && <span className="dp-muted">Starts at 0% and reaches {alarmVolume}% in {alarmRampSec} seconds.</span>}
              </div>
              <AndroidAlarmVolume />
              <div className="dp-row">
                <input
                  className="dp-input"
                  style={{ flex: '1 1 180px', padding: '4px 8px', fontSize: '0.82rem' }}
                  placeholder="Optional wake-up note shown when ringing…"
                  value={alarmNotes}
                  onChange={(e) => setAlarmNotes(e.target.value)}
                />
              </div>
            </div>

            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <details className="dp-details" style={{ flex: 1 }}>
                <summary>Wake-Up Challenge &amp; Snooze Options</summary>
                <div className="dp-row" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
                  <select aria-label="Dismiss challenge" className="dp-select" style={{ width: 'auto' }} value={alarmChallenge} onChange={(e) => setAlarmChallenge(e.target.value as typeof alarmChallenge)}>
                    <option value="none">No dismiss challenge</option>
                    <option value="math">Math Puzzle Challenge</option>
                    <option value="affirmation">Affirmation Typing Challenge</option>
                    <option value="memory">Memory Code Challenge</option>
                  </select>
                  <label className="dp-row">
                    <span className="dp-muted">Snooze (min):</span>
                    <input type="number" min={1} max={30} className="dp-input" style={{ width: 64 }} value={alarmSnoozeMin} onChange={(e) => setAlarmSnoozeMin(Number(e.target.value) || 9)} />
                  </label>
                  <label className="dp-row">
                    <span className="dp-muted">Max Snoozes:</span>
                    <input type="number" min={1} max={10} className="dp-input" style={{ width: 64 }} value={alarmMaxSnooze} onChange={(e) => setAlarmMaxSnooze(Number(e.target.value) || 3)} />
                  </label>
                </div>
              </details>
              <button type="submit" className="dp-btn dp-btn-primary">
                <Plus size={14} /> {editingAlarmId ? 'Save Alarm Changes' : 'Schedule Alarm'}
              </button>
            </div>
          </form>

          {/* Bulk Profile Toggles */}
          <div className="dp-row" style={{ flexWrap: 'wrap' }}>
            <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Bulk Toggle Profile:</span>
            {ALARM_PROFILES.map((prof) => (
              <button
                key={prof}
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={async () => {
                  const list = alarms.filter((a) => (a.payload as { profile?: string }).profile === prof);
                  const anyOn = list.some((a) => (a.payload as { enabled?: boolean }).enabled);
                  for (const a of list) {
                    await updateRecord(a.id, (c) => ({ ...c, payload: { ...c.payload, enabled: !anyOn } }));
                  }
                  pushToast(`Toggled ${prof} profile alarms`);
                }}
              >
                {prof}
              </button>
            ))}
          </div>

          {/* Easy Sort & Filter Bar for Alarms */}
          <SortFilterBar
            search={alarmSearch}
            onSearchChange={setAlarmSearch}
            searchPlaceholder="Search alarms, ringtones, notes…"
            sortBy={alarmSortBy}
            onSortByChange={(v) => setAlarmSortBy(v as typeof alarmSortBy)}
            sortOptions={[
              { value: 'time', label: 'Clock Time' },
              { value: 'next', label: 'Next to Ring' },
              { value: 'title', label: 'Title (A–Z)' },
              { value: 'profile', label: 'Profile' },
            ]}
            sortDir={alarmSortDir}
            onSortDirToggle={() => setAlarmSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            chips={[
              { value: 'all', label: 'All' },
              { value: 'enabled', label: 'Enabled' },
              { value: 'disabled', label: 'Paused' },
              { value: 'recurring', label: 'Repeating' },
              { value: 'once', label: 'Scheduled Date' },
            ]}
            activeChip={alarmFilterChip}
            onChipChange={(v) => setAlarmFilterChip(v as typeof alarmFilterChip)}
            extraFilters={[
              {
                label: 'Filter by profile',
                value: alarmProfileFilter,
                onChange: setAlarmProfileFilter,
                options: [
                  { value: 'all', label: 'All Profiles' },
                  ...Array.from(new Set([...ALARM_PROFILES, ...alarms.map((a) => normalizeAlarmPayload(a.payload as Record<string, unknown>).profile)])).map(
                    (pr) => ({ value: pr, label: pr })
                  ),
                ],
              },
            ]}
            totalCount={alarms.length}
            shownCount={filteredSortedAlarms.length}
            onReset={() => {
              setAlarmSearch('');
              setAlarmFilterChip('all');
              setAlarmProfileFilter('all');
            }}
          />

          <div className="dp-stack">
            {filteredSortedAlarms.length === 0 ? (
              <p className="dp-muted">No alarms match your filter.</p>
            ) : (
              filteredSortedAlarms.map((a) => {
                const p = normalizeAlarmPayload(a.payload as Record<string, unknown>);
                const nextTrigger = computeNextAlarmTrigger(a.payload as Record<string, unknown>, now);
                return (
                  <div
                    key={a.id}
                    className="dp-card dp-between"
                    style={{
                      padding: 12,
                      flexWrap: 'wrap',
                      gap: 10,
                      opacity: p.enabled ? 1 : 0.65,
                    }}
                  >
                    <div className="dp-stack" style={{ gap: 4 }}>
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <strong style={{ fontSize: '1.2rem', fontFamily: 'var(--dp-font-mono)' }}>{p.time}</strong>
                        <strong>{a.title}</strong>
                        <span className="dp-pill">{p.profile}</span>
                        <span className="dp-pill highlight">
                          {formatRepeatDaysSummary(p.repeatDays, p.scheduleType, p.scheduleDate)}
                        </span>
                        {nextTrigger && (
                          <span className="dp-pill" style={{ background: 'color-mix(in oklch, var(--dp-ok) 15%, var(--dp-surface))' }}>
                            Rings {nextTrigger.countdownText}
                          </span>
                        )}
                      </div>
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: '0.78rem' }}>
                        <span className="dp-muted">{getRingtoneLabel(p.ringtone, p.ringtoneName)} · {p.volume ?? 85}% vol</span>
                        {p.challenge !== 'none' && <span className="dp-pill">Challenge: {p.challenge}</span>}
                        {p.skipNext && <span className="dp-pill highlight">Skipping next</span>}
                        {p.notes && <span className="dp-muted">· {p.notes}</span>}
                      </div>
                    </div>
                    <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => triggerAlarmRing(a)}
                      >
                        ▶ Test Ring
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => loadAlarmForEdit(a)}
                      >
                        <Edit3 size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => void updateRecord(a.id, (c) => ({ ...c, payload: { ...c.payload, skipNext: !p.skipNext } }))}
                      >
                        {p.skipNext ? 'Unskip' : 'Skip Next'}
                      </button>
                      <input
                        type="checkbox"
                        aria-label={`Enable ${a.title}`}
                        checked={p.enabled}
                        onChange={(e) => {
                          // Read it now. The box is reset to its stored state before the update runs.
                          const enabled = e.target.checked;
                          void updateRecord(a.id, (c) => ({ ...c, payload: { ...c.payload, enabled } }));
                        }}
                      />
                      <button type="button" className="dp-btn dp-btn-danger dp-btn-sm" onClick={() => void softDeleteRecord(a.id)}>
                        Trash
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* --- TAB 3: SIMULTANEOUS TIMERS, POMODORO, INTERVAL BUILDER & SOUNDSCAPES --- */}
      {tab === 'timers' && (
        <div className="dp-stack">
          <div className="dp-grid-2">
            {/* Simultaneous Timers (Hours, Minutes & Seconds!) */}
            <div className="dp-card dp-stack">
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <h4 style={{ margin: 0 }}>Simultaneous Countdowns (Hours, Minutes &amp; Seconds)</h4>
                <label className="dp-row" style={{ gap: 5, fontSize: '0.78rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={mp.defaultTimerAutoRepeat}
                    onChange={(e) => patchModulePrefs({ defaultTimerAutoRepeat: e.target.checked })}
                  />
                  <span>↻ Auto-repeat</span>
                </label>
              </div>
              <div className="dp-row">
                <input className="dp-input" style={{ flex: 2, minWidth: 140 }} value={timerLabel} onChange={(e) => setTimerLabel(e.target.value)} placeholder="Label (e.g., Oven, Plank, Tea)" />
                <input type="number" aria-label="Hours" min={0} max={23} className="dp-input" style={{ width: 58 }} value={timerHours} onChange={(e) => setTimerHours(Math.max(0, Number(e.target.value) || 0))} />
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>h</span>
                <input type="number" aria-label="Minutes" min={0} max={599} className="dp-input" style={{ width: 62 }} value={timerMin} onChange={(e) => setTimerMin(Math.max(0, Number(e.target.value) || 0))} />
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>m</span>
                <input type="number" aria-label="Seconds" min={0} max={59} className="dp-input" style={{ width: 62 }} value={timerSec} onChange={(e) => setTimerSec(Math.max(0, Math.min(59, Number(e.target.value) || 0)))} />
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>s</span>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary"
                  onClick={() => {
                    const total = timerHours * 3600 + timerMin * 60 + timerSec;
                    if (total <= 0) return;
                    void startCountdownTimer(timerLabel || 'Timer', total, 'countdown', null, {
                      customSound: timerSound !== 'default' ? timerSound : undefined,
                      customVolume: timerVolOverride !== '' ? Number(timerVolOverride) : null,
                    });
                  }}
                >
                  Start
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Save this label + time as a permanent 1-tap custom preset"
                  onClick={() => {
                    const total = timerHours * 3600 + timerMin * 60 + timerSec;
                    if (total <= 0) return;
                    const nm = timerLabel.trim() || `${timerMin}m ${timerSec}s`;
                    void patchSettings({
                      customTimerPresets: [
                        ...(settings.customTimerPresets ?? []),
                        { id: createId('tpre'), label: nm, seconds: total },
                      ],
                    });
                    pushToast(`Saved custom timer preset "${nm}"`);
                  }}
                >
                  ★ Save Preset
                </button>
              </div>
              {/* Per-Timer Specific Sound & Volume Override */}
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: '0.8rem' }}>
                <span className="dp-muted">This Timer&apos;s Sound:</span>
                <select
                  aria-label="Per-timer sound override"
                  className="dp-select"
                  style={{ width: 'auto', padding: '3px 8px', fontSize: '0.8rem' }}
                  value={timerSound}
                  onChange={(e) => setTimerSound(e.target.value)}
                >
                  <option value="default">Default ({settings.notificationPrefs.chimeStyle})</option>
                  <option value="bell">🔔 Bell</option>
                  <option value="soft">🌿 Soft</option>
                  <option value="marimba">🎵 Marimba</option>
                  <option value="classic_alarm">⏰ Classic Alarm</option>
                  {alarmSoundOptions()}
                  {(settings.customRingtones ?? []).map((cr) => (
                    <option key={cr.hash} value={`blob:${cr.hash}`}>🎶 {cr.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  max={100}
                  aria-label="Per-timer volume percent"
                  placeholder={`Vol ${settings.notificationPrefs.volume}%`}
                  className="dp-input"
                  style={{ width: 86, padding: '3px 6px', fontSize: '0.8rem' }}
                  value={timerVolOverride}
                  onChange={(e) => setTimerVolOverride(e.target.value)}
                />
              </div>
              {settings.customTimerPresets?.length > 0 && (
                <div className="dp-row" style={{ gap: 5 }}>
                  <span className="dp-muted" style={{ fontSize: '0.76rem' }}>My Presets:</span>
                  {settings.customTimerPresets.map((cp) => {
                    const pm = Math.floor(cp.seconds / 60);
                    const ps = cp.seconds % 60;
                    const fmt = pm > 0 ? `${pm}m${ps ? ` ${ps}s` : ''}` : `${ps}s`;
                    return (
                      <span key={cp.id} className="dp-pill highlight">
                        <button
                          type="button"
                          className="dp-btn dp-btn-ghost dp-btn-sm"
                          style={{ padding: 0, minHeight: 'auto' }}
                          onClick={() => void startCountdownTimer(cp.label, cp.seconds)}
                        >
                          ▶ {cp.label} ({fmt})
                        </button>
                        <button
                          type="button"
                          className="dp-btn dp-btn-ghost dp-btn-sm"
                          style={{ padding: '0 3px', minHeight: 'auto' }}
                          onClick={() =>
                            void patchSettings({
                              customTimerPresets: settings.customTimerPresets.filter((x) => x.id !== cp.id),
                            })
                          }
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              <div className="dp-row" style={{ gap: 5 }}>
                {(
                  [
                    [15, '15s'],
                    [30, '30s'],
                    [45, '45s'],
                    [60, '1m'],
                    [180, '3m'],
                    [300, '5m'],
                    [600, '10m'],
                    [900, '15m'],
                    [1500, '25m'],
                    [3600, '60m'],
                  ] as const
                ).map(([sec, lbl]) => (
                  <button key={lbl} type="button" className="dp-btn dp-btn-sm" onClick={() => void startCountdownTimer(`${lbl} Timer`, sec)}>
                    {lbl}
                  </button>
                ))}
              </div>
              {runningTimers.map((t) => {
                const remSec = t.targetEndMs !== null ? Math.round((t.targetEndMs - now.getTime()) / 1000) : t.remainingSecWhenPaused;
                const abs = Math.abs(remSec);
                const hh = Math.floor(abs / 3600);
                const mm = Math.floor((abs % 3600) / 60);
                const ss = abs % 60;
                const formatted =
                  hh > 0
                    ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
                    : `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
                return (
                  <div key={t.id} className="dp-between" style={{ padding: 10, borderRadius: 8, background: 'var(--dp-surface-2)' }}>
                    <div>
                      <strong>{t.label}</strong>
                      <div style={{ fontFamily: 'var(--dp-font-mono)', fontSize: '1.05rem', color: remSec < 0 ? 'var(--dp-danger)' : undefined }}>
                        {remSec < 0 ? `Overdue +${formatted}` : formatted}
                      </div>
                    </div>
                    <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
                      <button type="button" className="dp-btn dp-btn-sm" aria-label={t.targetEndMs ? `Pause ${t.label}` : `Resume ${t.label}`} onClick={() => void toggleTimerPause(t.id)}>
                        {t.targetEndMs ? <Pause size={13} /> : <Play size={13} />}
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void adjustTimer(t.id, -60)}>−1m</button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void extendTimer(t.id, 10)}>+10s</button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void extendTimer(t.id, 30)}>+30s</button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void extendTimer(t.id, 60)}>+1m</button>
                      <button type="button" className="dp-btn dp-btn-sm" title="Restart countdown from full duration" onClick={() => void restartTimer(t.id, false)}>
                        <RotateCcw size={12} /> Restart
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => void dismissTimer(t.id)}>Log & Stop</button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pomodoro Studio */}
            <div className="dp-card dp-stack">
              <h4>Pomodoro Studio</h4>
              <div className="dp-grid-3" style={{ gap: 8 }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Focus (m)</span>
                  <input type="number" className="dp-input" value={pomoFocus} onChange={(e) => setPomoFocus(Number(e.target.value) || 25)} />
                </label>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Short Break</span>
                  <input type="number" className="dp-input" value={pomoShort} onChange={(e) => setPomoShort(Number(e.target.value) || 5)} />
                </label>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Long Break</span>
                  <input type="number" className="dp-input" value={pomoLong} onChange={(e) => setPomoLong(Number(e.target.value) || 15)} />
                </label>
              </div>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary"
                  onClick={async () => {
                    await startCountdownTimer('Pomodoro Focus', pomoFocus * 60, 'pomodoro');
                    const plId = settings.musicConfig?.pomodoroPlaylistId;
                    if (plId) {
                      const srvs = getServersForActiveProfile(settings.musicConfig?.servers ?? [], settings.activeProfileId);
                      const srv = srvs.find((s) => s.id === settings.musicConfig?.activeServerId) ?? srvs[0];
                      if (srv) {
                        const detail = await fetchPlaylistDetail(srv, plId, { settings }).catch(() => null);
                        if (detail?.entries?.length) {
                          musicPlayer.setContext(srv, settings, getOfflineProfileScope(settings));
                          void musicPlayer.playQueue(detail.entries, 0, true);
                          pushToast(`Started Focus playlist "${detail.name}" with Pomodoro`);
                        }
                      }
                    }
                  }}
                >
                  Start Focus ({pomoFocus}m){settings.musicConfig?.pomodoroPlaylistId ? ' + 🎵' : ''}
                </button>
                <button type="button" className="dp-btn" onClick={() => void startCountdownTimer('Short Break', pomoShort * 60, 'pomodoro')}>
                  Short Break ({pomoShort}m)
                </button>
                <button type="button" className="dp-btn" onClick={() => void startCountdownTimer('Long Break', pomoLong * 60, 'pomodoro')}>
                  Long Break ({pomoLong}m)
                </button>
              </div>
              <form
                className="dp-row"
                style={{ gap: 6 }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const note = pomoInterrupt.trim();
                  if (!note) return;
                  await createRecord(
                    'thought',
                    note.slice(0, 64),
                    { content: `[Pomodoro Interruption] ${note}`, source: 'keyboard' },
                    { tags: ['pomodoro', 'interruption'] }
                  );
                  setPomoInterrupt('');
                  pushToast('Parked interruption into Thought Inbox — stay in flow!', { canUndo: true });
                }}
              >
                <input
                  className="dp-input"
                  style={{ flex: 1 }}
                  placeholder="Interruption note (press Enter to park in Thought Inbox)…"
                  value={pomoInterrupt}
                  onChange={(e) => setPomoInterrupt(e.target.value)}
                />
                <button type="submit" className="dp-btn dp-btn-sm" disabled={!pomoInterrupt.trim()}>
                  Park Note
                </button>
              </form>
            </div>
          </div>

          <div className="dp-grid-2">
            {/* Offline Synthesized Ambient Soundscapes Mixer (Section 10.03) */}
            <div className="dp-card dp-stack">
              <div className="dp-between">
                <h4>
                  <Volume2 size={16} style={{ verticalAlign: '-3px' }} /> Offline Ambient Soundscapes Mixer
                </h4>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    audioEngine.stopAll();
                    setSoundVols({ brown: 0, pink: 0, white: 0, rain: 0, cafe: 0, lofi: 0 });
                  }}
                >
                  Mute All
                </button>
              </div>
              {(
                [
                  ['brown', 'Brown Noise (Warm Deep)'],
                  ['pink', 'Pink Noise (Balanced)'],
                  ['white', 'White Noise (Crisp)'],
                  ['rain', 'Gentle Rain'],
                  ['cafe', 'Cozy Cafe Murmur'],
                  ['lofi', 'Warm Lo-Fi Drone'],
                ] as Array<[SoundscapeChannel, string]>
              ).map(([ch, label]) => (
                <label key={ch} className="dp-between" style={{ fontSize: '0.86rem' }}>
                  <span>{label}</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={soundVols[ch]}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setSoundVols((prev) => ({ ...prev, [ch]: v }));
                      audioEngine.setChannelVolume(ch, v);
                    }}
                  />
                </label>
              ))}
            </div>

            {/* Interval Sequence Builder (Section 10.04) */}
            <div className="dp-card dp-stack">
              <h4>Multi-Step Interval Builder</h4>
              <input className="dp-input" value={intervalName} onChange={(e) => setIntervalName(e.target.value)} placeholder="Sequence name" />
              <input
                className="dp-input"
                value={intervalStepsText}
                onChange={(e) => setIntervalStepsText(e.target.value)}
                placeholder="Format: StepName:Minutes, Step2:Minutes"
              />
              <div className="dp-row">
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={() => {
                    const steps = intervalStepsText
                      .split(',')
                      .map((part) => {
                        const [lbl, mStr] = part.split(':');
                        return { label: (lbl || 'Step').trim(), sec: Math.max(5, Math.round((Number(mStr) || 1) * 60)) };
                      })
                      .filter((s) => s.label);
                    if (steps.length === 0) return;
                    audioEngine.playChime('bell');
                    audioEngine.speakStep(`Starting ${steps[0].label}`);
                    setActiveIntervalRun({ name: intervalName, steps, idx: 0, remSec: steps[0].sec, endMs: Date.now() + steps[0].sec * 1000 });
                  }}
                >
                  Start Sequence
                </button>
                {activeIntervalRun && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveIntervalRun(null)}>
                    Stop
                  </button>
                )}
              </div>
              {activeIntervalRun && (
                <div className="dp-card" style={{ padding: 10, background: 'var(--dp-highlight)', color: 'var(--dp-on-highlight)' }}>
                  <strong>
                    Step {activeIntervalRun.idx + 1}/{activeIntervalRun.steps.length}: {activeIntervalRun.steps[activeIntervalRun.idx].label}
                  </strong>
                  <div style={{ fontFamily: 'var(--dp-font-mono)', fontSize: '1.4rem' }}>
                    {Math.floor(activeIntervalRun.remSec / 60)}:{String(activeIntervalRun.remSec % 60).padStart(2, '0')}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* --- TAB 4: PRECISION STOPWATCH & SHARED TIME LEDGER --- */}
      {tab === 'stopwatch' && (
        <div className="dp-grid-2">
          <div className="dp-card dp-stack" style={{ alignItems: 'center' }}>
            <h4>Precision Stopwatch ({mp.stopwatchPrecision === 'seconds' ? 'HH:MM:SS' : mp.stopwatchPrecision === 'milliseconds' ? 'HH:MM:SS.mmm' : 'HH:MM:SS.cc'})</h4>
            <div data-testid="stopwatch-readout" style={{ fontSize: '2.6rem', fontWeight: 700, fontFamily: 'var(--dp-font-mono)', fontVariantNumeric: 'tabular-nums' }}>
              {formatStopwatchMs(swElapsedMs, mp.stopwatchPrecision)}
            </div>
            <div className="dp-row" style={{ fontSize: '0.82rem', flexWrap: 'wrap', justifyContent: 'center' }}>
              <span className="dp-muted">Milestone alert every:</span>
              <select
                aria-label="Stopwatch milestone interval"
                className="dp-select"
                style={{ width: 'auto', padding: '3px 8px' }}
                value={settings.notificationPrefs.notifyStopwatch ? settings.notificationPrefs.stopwatchIntervalMin : 0}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  void patchSettings({
                    notificationPrefs: {
                      ...settings.notificationPrefs,
                      notifyStopwatch: val > 0,
                      stopwatchIntervalMin: val > 0 ? val : settings.notificationPrefs.stopwatchIntervalMin,
                    },
                  });
                }}
              >
                <option value={0}>Off</option>
                <option value={1}>Every 1 min</option>
                <option value={5}>Every 5 min</option>
                <option value={10}>Every 10 min</option>
                <option value={15}>Every 15 min</option>
                <option value={30}>Every 30 min</option>
                <option value={60}>Every 60 min</option>
              </select>
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${mp.stopwatchPrecision !== 'centiseconds' ? 'dp-btn-primary' : ''}`}
                onClick={() =>
                  patchModulePrefs({
                    stopwatchPrecision:
                      mp.stopwatchPrecision === 'centiseconds'
                        ? 'milliseconds'
                        : mp.stopwatchPrecision === 'milliseconds'
                          ? 'seconds'
                          : 'centiseconds',
                  })
                }
              >
                {mp.stopwatchPrecision === 'seconds' ? '1s Mode' : mp.stopwatchPrecision === 'milliseconds' ? '0.001s ms' : '0.01s Mode'}
              </button>
            </div>
            <div className="dp-row">
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                onClick={() => {
                  if (swRunning) {
                    const cur = swStartRef.current !== null ? swBaseRef.current + (Date.now() - swStartRef.current) : swElapsedMs;
                    swBaseRef.current = cur;
                    swStartRef.current = null;
                    persistedTimeState.swBaseMs = cur;
                    persistedTimeState.swStartEpochMs = null;
                    persistedTimeState.swRunning = false;
                    setSwElapsedMs(cur);
                    setSwRunning(false);
                    setLiveStopwatchSnapshot({ running: false, startedAtMs: null, elapsedMsWhenPaused: cur, lapCount: swLaps.length });
                  } else {
                    const started = Date.now();
                    swStartRef.current = started;
                    persistedTimeState.swStartEpochMs = started;
                    persistedTimeState.swRunning = true;
                    setSwRunning(true);
                    setLiveStopwatchSnapshot({ running: true, startedAtMs: started - swBaseRef.current, elapsedMsWhenPaused: swBaseRef.current, lapCount: swLaps.length });
                  }
                }}
              >
                {swRunning ? <Pause size={15} /> : <Play size={15} />} {swRunning ? 'Pause' : 'Start'}
              </button>
              <button
                type="button"
                className="dp-btn"
                disabled={!swRunning && swElapsedMs === 0}
                onClick={() => {
                  const prevSplit = swLaps.length > 0 ? swLaps[swLaps.length - 1].splitMs : 0;
                  const lapDurationMs = Math.max(0, swElapsedMs - prevSplit);
                  const nextLapCount = swLaps.length + 1;
                  setSwLaps((prev) => [
                    ...prev,
                    { index: prev.length + 1, splitMs: swElapsedMs, lapMs: lapDurationMs },
                  ]);
                  setLiveStopwatchSnapshot({
                    running: swRunning,
                    startedAtMs: swRunning && swStartRef.current !== null ? swStartRef.current - swBaseRef.current : null,
                    elapsedMsWhenPaused: swElapsedMs,
                    lapCount: nextLapCount,
                    lastLapMs: lapDurationMs,
                  });
                  if (settings.notificationPrefs.soundEnabled !== false) {
                    void audioCoordinator.playCategoryBurst({
                      category: 'stopwatch_lap',
                      soundId: 'woodblock',
                      volume01: alarmVolumePercent(settings.notificationPrefs.volume, 75) / 100,
                      prefs: settings.notificationPrefs,
                      coordinateMusic: false,
                    });
                  }
                }}
              >
                <Flag size={14} /> Lap
              </button>
              <button
                type="button"
                className="dp-btn"
                onClick={async () => {
                  if (swElapsedMs >= 1000) {
                    await db.timeLedger.put({
                      id: createId('tlog'),
                      workspaceId: settings.activeWorkspaceId,
                      sourceType: 'stopwatch',
                      label: `Stopwatch Session (${swLaps.length} laps)`,
                      startedAt: new Date(Date.now() - swElapsedMs).toISOString(),
                      endedAt: new Date().toISOString(),
                      activeSeconds: Math.round(swElapsedMs / 1000),
                      date: logicalToday,
                      laps: swLaps.map((l) => Math.round(l.lapMs)),
                    });
                    pushToast('Logged stopwatch session to Time Ledger');
                  }
                  setSwRunning(false);
                  swStartRef.current = null;
                  swBaseRef.current = 0;
                  swLastNotifiedStepRef.current = 0;
                  persistedTimeState.swRunning = false;
                  persistedTimeState.swStartEpochMs = null;
                  persistedTimeState.swBaseMs = 0;
                  persistedTimeState.swLastNotifiedStep = 0;
                  persistedTimeState.swLaps = [];
                  setSwElapsedMs(0);
                  setSwLaps([]);
                  setLiveStopwatchSnapshot(null);
                }}
              >
                <RotateCcw size={14} /> Log & Reset
              </button>
              {swLaps.length > 0 && (
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const csv = exportStopwatchLapsToCsv(swLaps);
                    triggerBrowserDownload(csv, `planaday-stopwatch-laps-${logicalToday}.csv`, 'text/csv');
                    pushToast('Exported stopwatch laps CSV');
                  }}
                >
                  <Download size={14} /> CSV
                </button>
              )}
            </div>

            {swLaps.length > 0 && (
              <div className="dp-stack" style={{ width: '100%', maxHeight: 260, overflowY: 'auto', gap: 4 }}>
                {[...swLaps].reverse().map((l) => (
                  <div
                    key={l.index}
                    className="dp-between"
                    style={{
                      padding: '5px 10px',
                      borderRadius: 6,
                      background: 'var(--dp-surface-2)',
                      fontFamily: 'var(--dp-font-mono)',
                      fontSize: '0.84rem',
                    }}
                  >
                    <span>Lap #{l.index}</span>
                    <span>
                      {formatStopwatchMs(l.lapMs, mp.stopwatchPrecision)}
                      {mp.stopwatchHighlightExtremes && l.lapMs === fastestLapMs && swLaps.length > 1 ? ' 🟢 Fast' : ''}
                      {mp.stopwatchHighlightExtremes && l.lapMs === slowestLapMs && swLaps.length > 1 ? ' 🔴 Slow' : ''}
                    </span>
                    <span className="dp-muted">{formatStopwatchMs(l.splitMs, mp.stopwatchPrecision)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Additional Simultaneous Stopwatches */}
            <div className="dp-stack" style={{ width: '100%', borderTop: '1px dashed var(--dp-border)', paddingTop: 10, gap: 6 }}>
              <div className="dp-row" style={{ gap: 6 }}>
                <input
                  className="dp-input"
                  style={{ flex: 1 }}
                  aria-label="Additional stopwatch label"
                  placeholder="Add simultaneous stopwatch (e.g., Roast, Lab Run, Workout)…"
                  value={newExtraSwLabel}
                  onChange={(e) => setNewExtraSwLabel(e.target.value)}
                />
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const nowMs = Date.now();
                    const lbl = newExtraSwLabel.trim() || `Stopwatch #${extraStopwatches.length + 2}`;
                    setExtraStopwatches((prev) => [
                      ...prev,
                      { id: `extra_sw_${createId('sw')}`, label: lbl, running: true, startEpochMs: nowMs, baseMs: 0, laps: [] },
                    ]);
                    setNewExtraSwLabel('');
                  }}
                >
                  <Plus size={13} /> Add Stopwatch
                </button>
              </div>
              {extraStopwatches.map((es) => {
                const elapsed = es.running && es.startEpochMs !== null ? es.baseMs + Math.max(0, extraSwTickMs - es.startEpochMs) : es.baseMs;
                return (
                  <div key={es.id} className="dp-between" style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--dp-surface-2)', flexWrap: 'wrap', gap: 6 }}>
                    <div>
                      <strong>{es.label}</strong>
                      <div style={{ fontFamily: 'var(--dp-font-mono)', fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>
                        {formatStopwatchMs(elapsed, mp.stopwatchPrecision)}
                        {es.laps.length > 0 && <span className="dp-muted" style={{ fontSize: '0.76rem', marginInlineStart: 6 }}>({es.laps.length} laps)</span>}
                      </div>
                    </div>
                    <div className="dp-row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => {
                          const nowMs = Date.now();
                          setExtraStopwatches((prev) =>
                            prev.map((item) =>
                              item.id !== es.id
                                ? item
                                : item.running
                                  ? { ...item, running: false, baseMs: item.startEpochMs !== null ? item.baseMs + (nowMs - item.startEpochMs) : item.baseMs, startEpochMs: null }
                                  : { ...item, running: true, startEpochMs: nowMs }
                            )
                          );
                        }}
                      >
                        {es.running ? <Pause size={12} /> : <Play size={12} />} {es.running ? 'Pause' : 'Start'}
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() => {
                          const nowMs = Date.now();
                          setExtraStopwatches((prev) =>
                            prev.map((item) => {
                              if (item.id !== es.id) return item;
                              const cur = item.running && item.startEpochMs !== null ? item.baseMs + (nowMs - item.startEpochMs) : item.baseMs;
                              const prevSplit = item.laps.length > 0 ? item.laps[item.laps.length - 1].splitMs : 0;
                              return { ...item, laps: [...item.laps, { index: item.laps.length + 1, splitMs: cur, lapMs: cur - prevSplit }] };
                            })
                          );
                        }}
                      >
                        Lap
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() =>
                          setExtraStopwatches((prev) =>
                            prev.map((item) => (item.id === es.id ? { ...item, running: false, baseMs: 0, startEpochMs: null, laps: [] } : item))
                          )
                        }
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        className="dp-btn dp-btn-danger dp-btn-sm"
                        onClick={() => setExtraStopwatches((prev) => prev.filter((item) => item.id !== es.id))}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Shared Time Ledger */}
          <div className="dp-card dp-stack">
            <div className="dp-between">
              <h4>Shared Time Ledger ({timeLedger.length})</h4>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  const csv = recordsToCsv(
                    ['Date', 'Source', 'Label', 'ActiveSeconds'],
                    timeLedger.map((e) => [e.date, e.sourceType, e.label, e.activeSeconds])
                  );
                  triggerBrowserDownload(csv, `planaday-time-ledger-${logicalToday}.csv`, 'text/csv');
                }}
              >
                <Download size={13} /> Export CSV
              </button>
            </div>
            {timeLedger.length === 0 ? (
              <p className="dp-muted">Completed timers, Pomodoros, intervals, and stopwatch runs log here automatically.</p>
            ) : (
              <div className="dp-stack" style={{ gap: 6, maxHeight: 340, overflowY: 'auto' }}>
                {timeLedger.map((entry) => (
                  <div key={entry.id} className="dp-between" style={{ padding: '6px 10px', background: 'var(--dp-surface-2)', borderRadius: 6, fontSize: '0.85rem' }}>
                    <div>
                      <strong>{entry.label}</strong>
                      <div className="dp-muted" style={{ fontSize: '0.76rem' }}>
                        {entry.date} · {entry.sourceType}
                      </div>
                    </div>
                    <span className="dp-pill">{Math.max(1, Math.round(entry.activeSeconds / 60))}m ({entry.activeSeconds}s)</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fullscreen AMOLED Nightstand / Standby Mode (Section 10.01) */}
      {nightstandOpen && (
        <div className="dp-fullscreen-overlay dp-nightstand" role="dialog" aria-label="Nightstand Standby Clock">
          <div style={{ transform: `translate(${burnInShift.x}px, ${burnInShift.y}px)`, transition: 'transform 1s ease' }}>
            <div style={{ fontSize: 'clamp(3.4rem, 12vw, 7.5rem)', fontFamily: 'var(--dp-font-mono)', fontWeight: 700, letterSpacing: '0.04em' }}>
              {now.toLocaleTimeString(settings.locale, { timeZone: settings.defaultTimeZone, hour: '2-digit', minute: '2-digit', hour12: settings.timeFormat === '12h' })}
            </div>
            <div style={{ opacity: 0.7, fontSize: '1.1rem', marginBottom: 20 }}>
              {logicalToday} · {(() => {
                const next = alarms
                  .map((a) => ({ a, tr: computeNextAlarmTrigger(a.payload as Record<string, unknown>, now) }))
                  .filter((x) => x.tr !== null)
                  .sort((x, y) => x.tr!.nextFireMs - y.tr!.nextFireMs)[0];
                return next ? `Next: ${next.a.title}` : 'No active alarm';
              })()}
            </div>
            <button type="button" className="dp-btn" onClick={() => setNightstandOpen(false)}>
              Exit Nightstand
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
