import { useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlarmClock,
  Clock,
  Download,
  Edit3,
  Flag,
  Moon,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Sparkles,
  Square,
  Timer,
  Trash2,
  Volume2,
  Watch,
  Pin,
  PinOff,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { usePhoneMode } from '../../components/Common/PhoneLayout';
import { persistedTimeState, saveStopwatches, subscribeStopwatchState, type ExtraStopwatchItem, type StopwatchLap } from '../../core/stopwatchService';
import { COMMON_TIMEZONES, convertEventTimeZone, formatTimeDisplay } from '../../core/temporal';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { createId, db, DEFAULT_MODULE_PREFS } from '../../core/db';
import { ALARM_RINGTONES, ALARM_SOUND_CATEGORIES, audioEngine, getRingtoneLabel, type SoundscapeChannel } from '../../core/audio';
import { audioCoordinator } from '../../core/audioCoordinator';
import { alarmVolumePercent, MAX_ALARM_RAMP_SECONDS } from '../../core/alarmVolume';
import { musicPlayer } from '../../core/musicPlayer';
import { fetchPlaylistDetail, getServersForActiveProfile } from '../../core/navidrome';
import { getOfflineProfileScope } from '../../core/offlineMusic';
import {
  activeSkippedOccurrencesMap,
  alarmOccurrenceKey,
  alarmScheduleRevision,
  computeNextAlarmTrigger,
  computeUpcomingAlarmsInWindow,
  formatRepeatDaysSummary,
  getSkippedOneTimeOccurrence,
  normalizeAlarmPayload,
  normalizeUpcomingAlarmWindowHours,
} from '../../core/alarmSchedule';
import { mergeMissedAlarmOccurrences, readAlarmRingingLimit } from '../../../server/alarmOccurrenceState.js';
import {
  checkNativeExactAlarmStatus,
  detectRuntimePlatform,
  openNativeExactAlarmSettings,
  requestAlarmNotificationPermission,
  setLiveExtraStopwatches,
  setLiveStopwatchSnapshot,
  syncPushConfigToServer,
} from '../../core/nativeAlarms';
import {
  getAlarmDiagnostics,
  getNativeAlarmSnoozes,
  reconcileAlarms,
  skipAlarmOccurrence,
  subscribeAlarmDiagnostics,
  subscribeAlarmSnoozes,
  undoSkipAlarmOccurrence,
} from '../../core/alarmAuthority';
import { subscribeActionRequests, takePendingActionRequest } from '../../core/registry/actionRegistry';
import {
  ALARM_PIN_ACTION_IDS,
  ALARM_PIN_LABELS,
  alarmPinOf,
  requestAlarmOpen,
  subscribeAlarmOpenRequests,
  takeAlarmOpenRequest,
} from '../../core/alarmPins';
import { setAlarmPinned, setAlarmPins, useAlarmPins } from '../../core/alarmPinStore';
import { recordsToCsv, triggerBrowserDownload } from '../../core/backup';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { ModuleSettingsAccess } from '../../components/Common/ModuleSettingsAccess';
import { ClockWidget, CLOCK_DESIGN_OPTIONS } from '../../components/Common/ClockWidget';
import { ActionSheet, SegmentedTabs, StateMessage, ToggleSwitch } from '../../components/Common/Mobile';
import { IntegerInput, PercentageInput } from '../../components/Common/Fields';
import {
  ALARM_PROFILES,
  AlarmEditorSheet,
  alarmRecordToDraft,
  createDefaultAlarmDraft,
  type AlarmDraft,
} from './AlarmEditorSheet';
import type { CalendarEventPayload, ChimeStyle, ChronometerNotificationAction, ClockVisualConfig, LifeRecord, ModuleCustomizationPrefs } from '../../core/types';

export type { StopwatchLap, ExtraStopwatchItem } from '../../core/stopwatchService';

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

/** Resolve elapsed interval steps from a deadline without accumulating timer drift. */
export function advanceIntervalClock(steps: Array<{ sec: number }>, index: number, deadlineMs: number, nowMs: number) {
  let idx = index, endMs = deadlineMs;
  while (nowMs >= endMs && idx < steps.length) {
    idx++;
    if (idx < steps.length) endMs += steps[idx].sec * 1000;
  }
  return { idx, endMs, complete: idx >= steps.length, remSec: idx >= steps.length ? 0 : Math.max(0, Math.ceil((endMs - nowMs) / 1000)) };
}

export const TimeSuiteView: React.FC<{ initialTab: 'clock' | 'alarms' | 'timers' | 'stopwatch' | 'focus' }> = ({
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
  const isPhone = usePhoneMode();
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

  const [tab, setTab] = useState<'clock' | 'alarms' | 'timers' | 'stopwatch' | 'focus'>(initialTab);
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

  // Smart Alarms sheet & action-sheet state (Prompt 2.1 Checkpoint E)
  const [alarmSheet, setAlarmSheet] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    editingAlarmId: string | null;
    initialDraft: AlarmDraft;
    openedFingerprint: string | null;
  }>(() => ({
    open: false,
    mode: 'create',
    editingAlarmId: null,
    initialDraft: createDefaultAlarmDraft({
      logicalToday,
      defaultRingtone: defaultRingtoneForStyle(mp.defaultAlarmProfile),
      defaultRampSec: mp.defaultAlarmRampSec,
      defaultSnoozeMin: mp.defaultAlarmSnoozeMin,
    }),
    openedFingerprint: null,
  }));
  const [menuAlarmId, setMenuAlarmId] = useState<string | null>(null);
  const [alarmSubView, setAlarmSubView] = useState<'all' | 'upcoming' | 'missed'>(() => {
    if (typeof window === 'undefined') return 'all';
    if (window.location.hash.includes('section=upcoming')) return 'upcoming';
    try {
      if (window.sessionStorage.getItem('planaday:alarms-open-upcoming') === '1') {
        window.sessionStorage.removeItem('planaday:alarms-open-upcoming');
        return 'upcoming';
      }
    } catch { /* ignore */ }
    return 'all';
  });
  const [alarmSnoozes, setAlarmSnoozes] = useState<Map<string, number>>(() => getNativeAlarmSnoozes());
  const [busyOccurrenceKey, setBusyOccurrenceKey] = useState<string | null>(null);
  useEffect(() => subscribeAlarmSnoozes(() => setAlarmSnoozes(getNativeAlarmSnoozes())), []);
  useEffect(() => {
    const consumeUpcoming = () => {
      try { window.sessionStorage.removeItem('planaday:alarms-open-upcoming'); } catch { /* ignore */ }
      setTab('alarms');
      setAlarmSubView('upcoming');
    };
    const pendingReq = takePendingActionRequest((id) => id === 'time.upcomingAlarms' || id === 'time.pinnedAlarms' || id === 'time.missedAlarms');
    if (pendingReq?.id === 'time.missedAlarms') {
      setTab('alarms');
      setAlarmSubView('missed');
    } else if (pendingReq?.id === 'time.pinnedAlarms') requestAlarmOpen({ kind: 'pinned' });
    else if (pendingReq) consumeUpcoming();
    const unsubAction = subscribeActionRequests((req) => {
      if (req.id === 'time.upcomingAlarms') {
        consumeUpcoming();
        return true;
      }
      if (req.id === 'time.missedAlarms') {
        setTab('alarms');
        setAlarmSubView('missed');
        return true;
      }
      if (req.id === 'time.pinnedAlarms') {
        requestAlarmOpen({ kind: 'pinned' });
        return true;
      }
      return false;
    });
    const onShowUpcoming = () => consumeUpcoming();
    const onHash = () => {
      if (window.location.hash.includes('section=upcoming')) consumeUpcoming();
    };
    window.addEventListener('planaday:alarms-show-upcoming', onShowUpcoming);
    window.addEventListener('hashchange', onHash);
    return () => {
      unsubAction();
      window.removeEventListener('planaday:alarms-show-upcoming', onShowUpcoming);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  // Alarm Sort & Filter state
  const [alarmSearch, setAlarmSearch] = useState('');
  const [alarmFilterChip, setAlarmFilterChip] = useState<'all' | 'enabled' | 'disabled' | 'once' | 'recurring' | 'pinned'>('all');
  // Prompt 2.4.1A1 (OWNER-FIX-04): this device's alarm pins.
  const { pins: alarmPins } = useAlarmPins();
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
  const missedAlarms = useMemo(() => alarms.flatMap(alarm =>
    mergeMissedAlarmOccurrences(alarm.payload.missedOccurrencesV1).map(occurrence => ({ alarm, occurrence })))
    .sort((a, b) => b.occurrence.atMs - a.occurrence.atMs), [alarms]);

  const filteredSortedAlarms = useMemo(() => {
    const q = alarmSearch.trim().toLowerCase();
    const list = alarms.filter((a) => {
      const p = normalizeAlarmPayload(a.payload as Record<string, unknown>);
      if (alarmFilterChip === 'enabled' && !p.enabled) return false;
      if (alarmFilterChip === 'disabled' && p.enabled) return false;
      if (alarmFilterChip === 'once' && p.scheduleType !== 'once') return false;
      if (alarmFilterChip === 'recurring' && p.scheduleType !== 'recurring') return false;
      if (alarmFilterChip === 'pinned' && !alarmPins[a.id]) return false;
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
  }, [alarms, alarmSearch, alarmFilterChip, alarmProfileFilter, alarmSortBy, alarmSortDir, now, alarmPins]);

  const upcomingWindowHours = normalizeUpcomingAlarmWindowHours(settings.notificationPrefs.upcomingAlarmWindowHours);
  const alarmPrivacyPrivate = settings.notificationPrefs.categoryPrefs?.alarms?.detailLevel === 'private';
  const upcomingOccurrencesAll = useMemo(
    () => computeUpcomingAlarmsInWindow(alarms, now, upcomingWindowHours, { snoozesByAlarmId: alarmSnoozes, includeSkipped: true }),
    [alarms, now, upcomingWindowHours, alarmSnoozes],
  );
  const activeUpcomingOccurrences = useMemo(
    () => upcomingOccurrencesAll.filter((item) => !item.isSkipped),
    [upcomingOccurrencesAll],
  );
  const skippedUpcomingOccurrences = useMemo(
    () => upcomingOccurrencesAll.filter((item) => item.isSkipped),
    [upcomingOccurrencesAll],
  );

  const handleSkipOccurrence = async (alarmId: string, title: string, localKey: string, atMs: number, timeLabel: string) => {
    const opKey = `${alarmId}|${localKey}`;
    if (busyOccurrenceKey === opKey) return;
    setBusyOccurrenceKey(opKey);
    try {
      const res = await skipAlarmOccurrence(alarmId, localKey, atMs);
      if (!res.ok) {
        if (res.reason === 'currently_ringing') {
          pushToast('This alarm is ringing right now — use Dismiss or Snooze instead.', { tone: 'warn' });
        } else if (res.reason === 'expired') {
          pushToast('That occurrence has already passed.', { tone: 'warn' });
        } else {
          pushToast('Could not skip that occurrence.', { tone: 'warn' });
        }
        return;
      }
      if (!res.changed) {
        pushToast(`Already skipped "${title}" (${timeLabel}).`);
        return;
      }
      pushToast(`Skipped "${title}" at ${timeLabel}. Future occurrences stay scheduled.`, { canUndo: true });
    } finally {
      setBusyOccurrenceKey((cur) => (cur === opKey ? null : cur));
    }
  };

  const handleUndoSkipOccurrence = async (alarmId: string, title: string, localKey: string, atMs: number, timeLabel: string) => {
    const opKey = `${alarmId}|${localKey}`;
    if (busyOccurrenceKey === opKey) return;
    setBusyOccurrenceKey(opKey);
    try {
      const res = await undoSkipAlarmOccurrence(alarmId, localKey, atMs);
      if (!res.ok) {
        pushToast(
          res.reason === 'expired'
            ? `Cannot undo skip — "${title}" (${timeLabel}) has already passed.`
            : 'That occurrence is no longer skipped.',
          { tone: 'warn' },
        );
        return;
      }
      pushToast(`Restored "${title}" at ${timeLabel}.`, { canUndo: true });
    } finally {
      setBusyOccurrenceKey((cur) => (cur === opKey ? null : cur));
    }
  };

  const nextUpcomingAlarm = useMemo(() => {
    let best: { alarm: LifeRecord; time: string; trigger: NonNullable<ReturnType<typeof computeNextAlarmTrigger>>; isSnoozed?: boolean } | null = null;
    for (const a of alarms) {
      const trigger = computeNextAlarmTrigger(a.payload as Record<string, unknown>, now);
      if (trigger && (!best || trigger.nextFireMs < best.trigger.nextFireMs)) {
        best = { alarm: a, time: normalizeAlarmPayload(a.payload as Record<string, unknown>).time, trigger };
      }
      const snz = alarmSnoozes.get(a.id);
      if (snz && snz > now.getTime() && (!best || snz < best.trigger.nextFireMs)) {
        const sd = new Date(snz);
        const sTime = `${String(sd.getHours()).padStart(2, '0')}:${String(sd.getMinutes()).padStart(2, '0')}`;
        const sIso = `${sd.getFullYear()}-${String(sd.getMonth() + 1).padStart(2, '0')}-${String(sd.getDate()).padStart(2, '0')}`;
        const diffMin = Math.max(1, Math.ceil((snz - now.getTime()) / 60000));
        best = {
          alarm: a,
          time: sTime,
          trigger: { nextFireMs: snz, dateIso: sIso, countdownText: diffMin >= 60 ? `in ${Math.floor(diffMin / 60)}h ${diffMin % 60}m` : `in ${diffMin}m` },
          isSnoozed: true,
        };
      }
    }
    return best;
  }, [alarms, now, alarmSnoozes]);

  const openCreateAlarm = () => {
    setAlarmSheet({
      open: true,
      mode: 'create',
      editingAlarmId: null,
      initialDraft: createDefaultAlarmDraft({
        logicalToday,
        defaultRingtone: defaultRingtoneForStyle(mp.defaultAlarmProfile),
        defaultRampSec: mp.defaultAlarmRampSec,
        defaultSnoozeMin: mp.defaultAlarmSnoozeMin,
      }),
      openedFingerprint: null,
    });
  };

  const openEditAlarm = (a: LifeRecord) => {
    setAlarmSheet({
      open: true,
      mode: 'edit',
      editingAlarmId: a.id,
      initialDraft: alarmRecordToDraft(a, logicalToday, alarmPinOf(alarmPins, a.id)),
      openedFingerprint: JSON.stringify([a.updatedAt, a.status, a.title, a.payload]),
    });
  };

  const handleSaveAlarm = async (draft: AlarmDraft, editingId: string | null) => {
    const title = draft.title.trim() || 'Alarm';
    const maxRingMinutes = draft.maxRingMinutes ?? null;
    const payload = {
      time: draft.time,
      profile: draft.profile.trim() || 'Workday',
      enabled: editingId ? draft.enabled : true,
      scheduleType: draft.scheduleType,
      repeatDays: draft.scheduleType === 'recurring' ? [...draft.repeatDays].sort((a, b) => a - b) : [],
      scheduleDate: draft.scheduleType === 'once' ? draft.scheduleDate || logicalToday : null,
      ringtone: draft.ringtone,
      ringtoneName: draft.ringtoneName || undefined,
      volume: draft.volume,
      vibrate: draft.vibrate,
      challenge: draft.challenge,
      volumeRampSec: draft.volumeRampSec,
      snoozeMin: draft.snoozeMin,
      maxSnoozes: draft.maxSnoozes,
      skipNext: false,
      notes: draft.notes.trim() || undefined,
    };

    if (editingId) {
      await updateRecord(editingId, (c) => {
        const prevRaw = (c.payload ?? {}) as Record<string, unknown>;
        const nextRaw: Record<string, unknown> = { ...prevRaw, ...payload };
        const previousLimit = readAlarmRingingLimit(prevRaw.ringingLimitV1);
        if ((previousLimit?.minutes ?? null) !== maxRingMinutes) {
          nextRaw.ringingLimitV1 = { minutes: maxRingMinutes, changedAtMs: Math.max(Date.now(), (previousLimit?.changedAtMs ?? 0) + 1) };
        }
        if (alarmScheduleRevision(prevRaw) !== alarmScheduleRevision(nextRaw)) {
          delete nextRaw.skippedOccurrences;
          delete nextRaw.unskippedOccurrences;
        }
        return { ...c, title, payload: nextRaw };
      });
      await setAlarmPins(editingId, { notification: draft.pinNotification, topBar: draft.pinTopBar });
      pushToast(`Updated alarm "${title}" (${draft.time})`);
    } else {
      const created = await createRecord('alarm', title, {
        ...payload,
        ...(maxRingMinutes !== null && { ringingLimitV1: { minutes: maxRingMinutes, changedAtMs: Date.now() } }),
      });
      if (draft.pinNotification || draft.pinTopBar) {
        await setAlarmPins(created.id, { notification: draft.pinNotification, topBar: draft.pinTopBar });
      }
      pushToast(`Scheduled alarm "${created.title}" for ${draft.time}`);
    }
  };

  // Prompt 2.4.1A1: View alarm from the Time Suite bar or a pinned notification, and the full pinned list.
  const openRequestRef = useRef<() => void>(() => undefined);
  openRequestRef.current = () => {
    const request = takeAlarmOpenRequest();
    if (!request) return;
    setTab('alarms');
    setAlarmSubView('all');
    if (request.kind === 'pinned') {
      setAlarmSearch('');
      setAlarmProfileFilter('all');
      setAlarmFilterChip('pinned');
      return;
    }
    const usable = (record: LifeRecord | undefined): record is LifeRecord =>
      Boolean(record && record.type === 'alarm' && !record.deletedAt && record.status === 'active');
    const listed = alarms.find((a) => a.id === request.alarmId);
    if (usable(listed)) {
      openEditAlarm(listed);
      return;
    }
    // Opened from a notification while the planner starts: the list may not be loaded yet, so ask the database before
    // saying the alarm is gone.
    void db.records.get(request.alarmId).then((stored) => {
      if (usable(stored)) openEditAlarm(stored);
      else pushToast('That alarm is no longer available.', { tone: 'warn' });
    }).catch(() => pushToast('That alarm is no longer available.', { tone: 'warn' }));
  };
  useEffect(() => {
    openRequestRef.current();
    return subscribeAlarmOpenRequests(() => openRequestRef.current());
  }, []);

  const editingAlarmRecord = useMemo(
    () => (alarmSheet.editingAlarmId ? alarms.find((a) => a.id === alarmSheet.editingAlarmId) ?? null : null),
    [alarms, alarmSheet.editingAlarmId],
  );
  const menuAlarm = useMemo(
    () => (menuAlarmId ? alarms.find((a) => a.id === menuAlarmId) ?? null : null),
    [alarms, menuAlarmId],
  );
  const pinnedAlarmCount = useMemo(() => alarms.filter((a) => Boolean(alarmPins[a.id])).length, [alarms, alarmPins]);
  const enabledAlarmCount = useMemo(
    () => alarms.filter((a) => normalizeAlarmPayload(a.payload as Record<string, unknown>).enabled).length,
    [alarms],
  );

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
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: isPhone ? 'var(--dp-space-3)' : 'var(--dp-space-5)' }}>
      <div className="dp-stack" style={{ gap: 10 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0 }}>Clock &amp; Time Suite</h2>
          {tab === 'alarms' && !isPhone && (
            <button data-action="time.createAlarm" type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={openCreateAlarm} data-testid="add-alarm-btn">
              <Plus size={15} aria-hidden="true" /> Add Alarm
            </button>
          )}
        </div>
        <SegmentedTabs<'alarms' | 'clock' | 'timers' | 'stopwatch' | 'focus'>
          label="Clock sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'alarms', label: 'Alarms', icon: <AlarmClock size={15} aria-hidden="true" />, badge: enabledAlarmCount > 0 ? enabledAlarmCount : undefined },
            { id: 'clock', label: 'Clock', icon: <Clock size={15} aria-hidden="true" /> },
            { id: 'timers', label: 'Timers', icon: <Timer size={15} aria-hidden="true" />, badge: runningTimers.length > 0 ? runningTimers.length : undefined },
            { id: 'stopwatch', label: 'Stopwatch', icon: <Watch size={15} aria-hidden="true" /> },
            { id: 'focus', label: 'Focus', icon: <Sparkles size={15} aria-hidden="true" /> },
          ]}
        />
      </div>

      {/* In-Tab Time, Alarm, Timer & Sound Settings Drawer */}
      <ModuleSettingsAccess module="time_suite" />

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
        <div className="dp-stack dp-alarms-stage" data-testid="alarms-tab-panel">
          {/* Sub-view switch: All Alarms vs dedicated Upcoming Alarms (rolling 12h default) */}
          <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Alarm views">
              <button
                type="button"
                aria-pressed={alarmSubView === 'all' && alarmFilterChip !== 'pinned'}
                data-testid="alarms-subtab-all"
                className={`dp-btn dp-btn-sm ${alarmSubView === 'all' && alarmFilterChip !== 'pinned' ? 'dp-btn-primary' : ''}`}
                onClick={() => {
                  setAlarmSubView('all');
                  if (alarmFilterChip === 'pinned') setAlarmFilterChip('all');
                }}
              >
                All alarms ({alarms.length})
              </button>
              {/* Prompt 2.4.1A1 (OWNER-FIX-04): the complete pinned list, one tap from the alarm views. */}
              {pinnedAlarmCount > 0 && (
                <button
                  type="button"
                  aria-pressed={alarmSubView === 'all' && alarmFilterChip === 'pinned'}
                  data-testid="alarms-subtab-pinned"
                  data-action="time.pinnedAlarms"
                  className={`dp-btn dp-btn-sm ${alarmSubView === 'all' && alarmFilterChip === 'pinned' ? 'dp-btn-primary' : ''}`}
                  onClick={() => requestAlarmOpen({ kind: 'pinned' })}
                >
                  <Pin size={14} aria-hidden="true" /> Pinned ({pinnedAlarmCount})
                </button>
              )}
              <button
                type="button"
                aria-pressed={alarmSubView === 'upcoming'}
                data-testid="alarms-subtab-upcoming"
                data-action="time.upcomingAlarms"
                className={`dp-btn dp-btn-sm ${alarmSubView === 'upcoming' ? 'dp-btn-primary' : ''}`}
                onClick={() => setAlarmSubView('upcoming')}
              >
                <Clock size={14} aria-hidden="true" /> Upcoming (next {upcomingWindowHours}h)
                {activeUpcomingOccurrences.length > 0 ? ` · ${activeUpcomingOccurrences.length}` : ''}
              </button>
              {(missedAlarms.length > 0 || alarmSubView === 'missed') && (
                <button type="button" aria-pressed={alarmSubView === 'missed'} data-action="time.missedAlarms"
                  className={`dp-btn dp-btn-sm ${alarmSubView === 'missed' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setAlarmSubView('missed')}>
                  Missed ({missedAlarms.length})
                </button>
              )}
            </div>
            {alarmSubView === 'upcoming' && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setAlarmSubView('all')}
              >
                Back to all alarms
              </button>
            )}
          </div>

          {mp.showNextAlarmCountdown && alarmSubView === 'all' && (
            <div className="dp-card dp-between" style={{ padding: '10px 14px', background: 'var(--dp-highlight)', color: 'var(--dp-on-highlight)', flexWrap: 'wrap', gap: 8 }}>
              <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <AlarmClock size={16} />
                {nextUpcomingAlarm ? (
                  <span>
                    <strong>{nextUpcomingAlarm.isSnoozed ? 'Snoozed Alarm' : 'Next Alarm'}: {alarmPrivacyPrivate ? 'Upcoming alarm' : nextUpcomingAlarm.alarm.title}</strong> at{' '}
                    <strong>{formatTimeDisplay(nextUpcomingAlarm.time, settings.timeFormat)}</strong> ({nextUpcomingAlarm.trigger.dateIso === logicalToday ? 'Today' : nextUpcomingAlarm.trigger.dateIso}) · Rings{' '}
                    <strong>{nextUpcomingAlarm.trigger.countdownText}</strong>
                    {activeUpcomingOccurrences.length > 1 && (
                      <> · <span>{activeUpcomingOccurrences.length} in next {upcomingWindowHours}h</span></>
                    )}
                  </span>
                ) : (
                  <span>No enabled upcoming alarms scheduled.</span>
                )}
              </div>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => setAlarmSubView('upcoming')}
                >
                  Manage upcoming ({activeUpcomingOccurrences.length})
                </button>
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
                  {settings.notificationPrefs.persistentUpcomingAlarmNotification
                    ? `📌 ${upcomingWindowHours}h Notification On ✓`
                    : `📌 Notify Upcoming (${upcomingWindowHours}h)`}
                </button>
              </div>
            </div>
          )}

          {/* Dedicated Upcoming Alarms management interface (deep-linked from Android notification tap) */}
          {alarmSubView === 'missed' ? (
            <section className="dp-stack" aria-labelledby="dp-missed-alarms-heading">
              <h3 id="dp-missed-alarms-heading">Missed alarms</h3>
              {missedAlarms.length === 0 && <p className="dp-muted">No missed occurrences in this view.</p>}
              {missedAlarms.map(({ alarm, occurrence }) => (
                <div className="dp-card dp-between" key={JSON.stringify([alarm.id, occurrence.key, occurrence.atMs])} style={{ padding: 12, flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong>{alarm.title}</strong>
                    <div className="dp-muted">
                      <time dateTime={new Date(occurrence.atMs).toISOString()}>{new Date(occurrence.atMs).toLocaleString()}</time>
                      {' · '}{occurrence.reason === 'duration_expired' ? 'Ringing limit reached'
                        : occurrence.reason === 'interrupted' ? 'Ringing interrupted' : 'Could not ring on time'}
                    </div>
                  </div>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label={`View alarm: ${alarm.title}`} onClick={() => openEditAlarm(alarm)}>
                    View alarm
                  </button>
                </div>
              ))}
            </section>
          ) : alarmSubView === 'upcoming' ? (
            <div className="dp-stack" style={{ gap: 10 }} data-testid="upcoming-alarms-panel" role="region" aria-label={`Upcoming alarms in the next ${upcomingWindowHours} hours`}>
              <div className="dp-card dp-stack" style={{ padding: '12px 14px', gap: 6 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.05rem' }}>
                      Upcoming Alarms — Next {upcomingWindowHours} {upcomingWindowHours === 1 ? 'hour' : 'hours'}
                    </h3>
                    <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.82rem' }}>
                      {activeUpcomingOccurrences.length === 0
                        ? `No unskipped alarm occurrences scheduled in the next ${upcomingWindowHours} hours.`
                        : `${activeUpcomingOccurrences.length} scheduled occurrence${activeUpcomingOccurrences.length === 1 ? '' : 's'}. “Skip this one” skips only that single ring and keeps repeating alarms enabled.`}
                    </p>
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
                    {settings.notificationPrefs.persistentUpcomingAlarmNotification
                      ? 'Overview Notification: On'
                      : 'Overview Notification: Off'}
                  </button>
                </div>
                {runtimeInfo.platform !== 'capacitor-native' && (
                  <p className="dp-muted" style={{ margin: 0, fontSize: '0.76rem' }}>
                    Platform note: On Android, grouped notifications include native per-occurrence &ldquo;Skip this one&rdquo; action buttons even while the app is closed. On Windows and web browsers, OS notifications are informational while running; use the buttons below to skip or restore occurrences.
                  </p>
                )}
              </div>

              {activeUpcomingOccurrences.length === 0 ? (
                <StateMessage
                  kind="empty"
                  title={`All clear for the next ${upcomingWindowHours} hours`}
                  detail="Enabled alarms whose next ring falls within this window appear here in chronological order."
                  action={
                    <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={openCreateAlarm}>
                        <Plus size={14} aria-hidden="true" /> Add Alarm
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setAlarmSubView('all')}>
                        View all alarms
                      </button>
                    </div>
                  }
                />
              ) : (
                <div className="dp-stack" style={{ gap: 8 }} data-testid="upcoming-alarm-list">
                  {activeUpcomingOccurrences.map((occ) => {
                    const sourceAlarm = alarms.find((a) => a.id === occ.alarmId);
                    const formattedTime = formatTimeDisplay(occ.time, settings.timeFormat);
                    const displayTitle = alarmPrivacyPrivate ? 'Upcoming alarm' : occ.title;
                    const dayTag = occ.dateIso === logicalToday ? 'Today' : occ.dateIso;
                    const busy = busyOccurrenceKey === occ.occurrenceId;
                    return (
                      <div
                        key={occ.occurrenceId}
                        data-testid={`upcoming-occ-${occ.alarmId}-${occ.localKey}`}
                        className="dp-card dp-between"
                        style={{ padding: '12px 14px', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}
                      >
                        <div className="dp-stack" style={{ gap: 4, minWidth: 0, flex: '1 1 200px' }}>
                          <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                            <span className="dp-alarm-time" style={{ fontSize: '1.35rem' }}>{formattedTime}</span>
                            <strong style={{ fontSize: '0.96rem', overflowWrap: 'anywhere' }}>{displayTitle}</strong>
                            {occ.isSnoozed && <span className="dp-pill highlight">Snoozed</span>}
                          </div>
                          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
                            <span className="dp-pill" style={{ background: 'color-mix(in oklch, var(--dp-ok) 15%, var(--dp-surface))' }}>
                              Rings {occ.countdownText}
                            </span>
                            <span className="dp-pill">{dayTag}</span>
                            <span className="dp-pill highlight">{occ.repeatSummary}</span>
                            {occ.scheduleType === 'once' && <span className="dp-muted">One-time</span>}
                          </div>
                        </div>
                        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            disabled={busy}
                            aria-label={`Skip this one: ${displayTitle} at ${formattedTime} (${dayTag})`}
                            onClick={() => void handleSkipOccurrence(occ.alarmId, occ.title, occ.localKey, occ.atMs, formattedTime)}
                          >
                            <SkipForward size={14} aria-hidden="true" /> Skip this one
                          </button>
                          {sourceAlarm && (
                            <button
                              type="button"
                              className="dp-btn dp-btn-sm"
                              aria-label={`Edit alarm ${displayTitle}`}
                              onClick={() => openEditAlarm(sourceAlarm)}
                            >
                              <Edit3 size={14} aria-hidden="true" /> Edit
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {skippedUpcomingOccurrences.length > 0 && (
                <div className="dp-stack" style={{ gap: 6, marginTop: 4 }} data-testid="skipped-upcoming-list">
                  <h4 style={{ margin: 0, fontSize: '0.9rem' }} className="dp-muted">
                    Skipped in this window ({skippedUpcomingOccurrences.length})
                  </h4>
                  {skippedUpcomingOccurrences.map((occ) => {
                    const formattedTime = formatTimeDisplay(occ.time, settings.timeFormat);
                    const displayTitle = alarmPrivacyPrivate ? 'Upcoming alarm' : occ.title;
                    const dayTag = occ.dateIso === logicalToday ? 'Today' : occ.dateIso;
                    const busy = busyOccurrenceKey === occ.occurrenceId;
                    const canUndo = occ.canUndoSkip && occ.atMs > Date.now();
                    return (
                      <div
                        key={`sk-${occ.occurrenceId}`}
                        data-testid={`skipped-occ-${occ.alarmId}-${occ.localKey}`}
                        className="dp-card dp-between"
                        style={{ padding: '10px 14px', gap: 10, flexWrap: 'wrap', opacity: 0.82 }}
                      >
                        <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ textDecoration: 'line-through', fontFamily: 'var(--dp-font-mono)', fontWeight: 600 }}>{formattedTime}</span>
                          <strong>{displayTitle}</strong>
                          <span className="dp-pill">Skipped ({dayTag})</span>
                          <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                            {occ.scheduleType === 'once' ? 'One-time occurrence skipped' : 'Repeating alarm stays enabled'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          disabled={busy || !canUndo}
                          aria-label={`Undo skip for ${displayTitle} at ${formattedTime}`}
                          onClick={() => void handleUndoSkipOccurrence(occ.alarmId, occ.title, occ.localKey, occ.atMs, formattedTime)}
                        >
                          <RotateCcw size={13} aria-hidden="true" /> {canUndo ? 'Undo skip' : 'Passed'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
          <>
          {/* Alarm list — Google-Clock-style cards right at the top */}
          <div className="dp-stack" style={{ gap: 8 }} data-testid="alarm-card-list">
            {filteredSortedAlarms.length === 0 ? (
              <StateMessage
                kind="empty"
                title={alarms.length === 0 ? 'No alarms yet' : 'No alarms match your filter'}
                detail={alarms.length === 0 ? 'Add an alarm for wake-ups, routines, travel or reminders.' : 'Clear or adjust your search and profile filters.'}
                action={
                  alarms.length === 0 ? (
                    <button type="button" className="dp-btn dp-btn-primary" onClick={openCreateAlarm}>
                      <Plus size={15} aria-hidden="true" /> Add Alarm
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        setAlarmSearch('');
                        setAlarmFilterChip('all');
                        setAlarmProfileFilter('all');
                      }}
                    >
                      Reset Filters
                    </button>
                  )
                }
              />
            ) : (
              filteredSortedAlarms.map((a) => {
                const rawPayload = a.payload as Record<string, unknown>;
                const p = normalizeAlarmPayload(rawPayload);
                const nextTrigger = computeNextAlarmTrigger(rawPayload, now);
                const skippedOnce = getSkippedOneTimeOccurrence(rawPayload, now);
                const activeSkipCount = activeSkippedOccurrencesMap(rawPayload).size;
                return (
                  <div
                    key={a.id}
                    data-testid={`alarm-card-${a.id}`}
                    className={`dp-alarm-card${p.enabled ? '' : ' paused'}`}
                  >
                    <button
                      type="button"
                      className="dp-alarm-card-main"
                      aria-label={`Edit ${a.title}, ${formatTimeDisplay(p.time, settings.timeFormat)}`}
                      onClick={() => openEditAlarm(a)}
                    >
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'baseline' }}>
                        <span className="dp-alarm-time">{formatTimeDisplay(p.time, settings.timeFormat)}</span>
                        <strong style={{ fontSize: '0.96rem' }}>{a.title}</strong>
                        <span className="dp-pill">{p.profile}</span>
                      </div>
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: '0.8rem' }}>
                        <span className="dp-pill highlight">
                          {formatRepeatDaysSummary(p.repeatDays, p.scheduleType, p.scheduleDate)}
                        </span>
                        {!p.enabled && <span className="dp-pill">Paused</span>}
                        {alarmPins[a.id]?.notification && (
                          <span className="dp-pill" data-testid={`alarm-pin-notification-${a.id}`}>
                            <Pin size={11} aria-hidden="true" /> Notifications
                          </span>
                        )}
                        {alarmPins[a.id]?.topBar && (
                          <span className="dp-pill" data-testid={`alarm-pin-topbar-${a.id}`}>
                            <Pin size={11} aria-hidden="true" /> Top bar
                          </span>
                        )}
                        {p.skipNext && <span className="dp-pill highlight">Skipping next</span>}
                        {skippedOnce && (
                          <span className="dp-pill" data-testid={`alarm-skipped-badge-${a.id}`}>
                            Skipped (one-time)
                          </span>
                        )}
                        {!skippedOnce && activeSkipCount > 0 && p.enabled && (
                          <span className="dp-pill highlight">
                            {activeSkipCount} skipped occurrence{activeSkipCount === 1 ? '' : 's'}
                          </span>
                        )}
                        {nextTrigger && (
                          <span className="dp-pill" style={{ background: 'color-mix(in oklch, var(--dp-ok) 15%, var(--dp-surface))' }}>
                            Rings {nextTrigger.countdownText}
                          </span>
                        )}
                      </div>
                      <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: '0.76rem' }}>
                        <span className="dp-muted">
                          {getRingtoneLabel(p.ringtone, p.ringtoneName)} · {p.volume ?? 85}%
                          {p.volumeRampSec > 0 ? ` · ${p.volumeRampSec}s ramp` : ''}
                        </span>
                        {p.challenge !== 'none' && <span className="dp-pill">Challenge: {p.challenge}</span>}
                        {p.notes && <span className="dp-muted">· {p.notes}</span>}
                      </div>
                    </button>

                    <div className="dp-alarm-card-controls">
                      <ToggleSwitch
                        checked={p.enabled}
                        label={`Enable ${a.title}`}
                        hideLabel
                        onChange={(enabled) => {
                          void updateRecord(a.id, (c) => ({ ...c, payload: { ...c.payload, enabled } }));
                        }}
                      />
                      <button
                        type="button"
                        className="dp-icon-btn"
                        aria-label={`More actions for ${a.title}`}
                        onClick={() => setMenuAlarmId(a.id)}
                      >
                        <MoreVertical size={18} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Bulk Profile Toggles + Sort/Filter (compact strip below primary alarm list) */}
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
              { value: 'pinned', label: 'Pinned' },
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

          {/* Collapsible Delivery Status & Optional Server Push Relay */}
          <details
            className="dp-details dp-card"
            style={{ padding: 12, background: 'var(--dp-surface-2)' }}
            open={runtimeInfo.platform === 'capacitor-native' && (nativeExactStatus === 'denied' || inexactCount > 0)}
            data-testid="alarm-delivery-collapsible"
          >
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
              Background Alarm Delivery &amp; Push Relay (
              {runtimeInfo.platform === 'capacitor-native'
                ? (nativeExactStatus === 'denied' || inexactCount > 0
                  ? 'Degraded — Inexact Android Fallback'
                  : 'Native Android Exact Alarms Active ✓')
                : runtimeInfo.platform === 'electron-desktop'
                  ? 'Desktop Tray App (while running & PC awake)'
                  : 'Browser Tab + Optional Server Push'}
              )
            </summary>
            <div className="dp-stack" style={{ marginTop: 10, gap: 10 }}>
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
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                {runtimeInfo.platform === 'capacitor-native'
                  ? (nativeExactStatus === 'denied' || inexactCount > 0
                    ? 'Exact alarm permission is off. Android falls back to inexact delivery and may delay alarms by several minutes during idle or Doze. Allow Alarms & reminders above or inspect Settings → Notifications → Alarm reliability.'
                    : 'Android schedules wake-up alarms directly via AlarmManager.setAlarmClock so they ring offline even when closed or locked. See Settings → Notifications → Alarm reliability for measured timing and full-screen settings.')
                  : runtimeInfo.platform === 'electron-desktop'
                    ? 'Windows desktop rings alarms while Planaday stays open in the system tray and the PC is awake. Sleep, hibernation, shutdown, or quitting Planaday stops local desktop delivery.'
                    : 'Web browsers ring alarms only while an active Planaday tab stays open (background tab throttling and closed browsers delay or skip alerts). Install the Android or Windows app, or configure an optional server push relay below.'}
              </p>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <input
                  className="dp-input"
                  style={{ flex: '2 1 220px' }}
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
          </details>
          </>
          )}

          {isPhone && (
            <button data-action="time.createAlarm"
              type="button"
              className="dp-phone-fab"
              aria-label="Add Alarm"
              data-testid="add-alarm-fab"
              onClick={openCreateAlarm}
            >
              <Plus size={20} aria-hidden="true" /> Alarm
            </button>
          )}

          <ActionSheet
            open={Boolean(menuAlarm)}
            onClose={() => setMenuAlarmId(null)}
            title={menuAlarm ? `${menuAlarm.title} · ${formatTimeDisplay(normalizeAlarmPayload(menuAlarm.payload as Record<string, unknown>).time, settings.timeFormat)}` : 'Alarm actions'}
            actions={
              menuAlarm
                ? (() => {
                    const mpRaw = menuAlarm.payload as Record<string, unknown>;
                    const mpPayload = normalizeAlarmPayload(mpRaw);
                    const mpNext = computeNextAlarmTrigger(mpRaw, now);
                    const mpSkippedOnce = getSkippedOneTimeOccurrence(mpRaw, now);
                    const mpActiveSkips = Array.from(activeSkippedOccurrencesMap(mpRaw).values());
                    const mpUndoCandidate = mpSkippedOnce
                      ? (mpSkippedOnce.canUndo ? { key: mpSkippedOnce.entry.key, atMs: mpSkippedOnce.atMs } : null)
                      : mpActiveSkips.map(s => ({ key: s.key, atMs: s.atMs ?? 0 })).find(s => s.atMs > now.getTime()) ?? null;
                    return [
                      {
                        id: 'test-ring',
                        label: 'Test Ring',
                        description: 'Preview the ringing screen and audio now',
                        icon: <Play size={18} />,
                        onSelect: () => triggerAlarmRing(menuAlarm),
                      },
                      ...(mpPayload.skipNext
                        ? [{
                            id: 'unskip-legacy',
                            label: 'Unskip next occurrence',
                            description: 'Resume the next scheduled ring',
                            icon: <RotateCcw size={18} />,
                            onSelect: () => {
                              void updateRecord(menuAlarm.id, (c) => ({ ...c, payload: { ...c.payload, skipNext: false } }));
                            },
                          }]
                        : mpNext
                          ? [{
                              id: 'skip-this-one',
                              label: 'Skip this one',
                              description: mpPayload.scheduleType === 'once'
                                ? `Skip ${mpNext.dateIso} ${formatTimeDisplay(mpPayload.time, settings.timeFormat)} (one-time)`
                                : `Skip ${mpNext.dateIso} only; repeating alarm stays enabled`,
                              icon: <SkipForward size={18} />,
                              onSelect: () => {
                                const key = alarmOccurrenceKey(mpNext.dateIso, mpPayload.time);
                                void handleSkipOccurrence(menuAlarm.id, menuAlarm.title, key, mpNext.nextFireMs, formatTimeDisplay(mpPayload.time, settings.timeFormat));
                              },
                            }]
                          : []),
                      ...(mpUndoCandidate
                        ? [{
                            id: 'undo-skip',
                            label: 'Undo skip',
                            description: `Restore skipped occurrence (${mpUndoCandidate.key.replace('T', ' ')})`,
                            icon: <RotateCcw size={18} />,
                            onSelect: () => {
                              void handleUndoSkipOccurrence(menuAlarm.id, menuAlarm.title, mpUndoCandidate.key, mpUndoCandidate.atMs, formatTimeDisplay(mpPayload.time, settings.timeFormat));
                            },
                          }]
                        : []),
                      ...(['notification', 'topBar'] as const).map((surface) => {
                        const on = alarmPinOf(alarmPins, menuAlarm.id)[surface];
                        return {
                          id: ALARM_PIN_ACTION_IDS[surface],
                          label: ALARM_PIN_LABELS[surface],
                          description: on
                            ? (surface === 'notification' ? 'On: shown as a silent notification on this device' : 'On: shown in the Time Suite bar on this device')
                            : 'Off',
                          icon: on ? <PinOff size={18} /> : <Pin size={18} />,
                          pressed: on,
                          onSelect: () => {
                            void setAlarmPinned(menuAlarm.id, surface, !on).then(() => {
                              const where = surface === 'notification' ? 'notifications' : 'the app top bar';
                              pushToast(on ? `Unpinned "${menuAlarm.title}" from ${where}` : `Pinned "${menuAlarm.title}" to ${where}`);
                            });
                          },
                        };
                      }),
                      {
                        id: 'edit',
                        label: 'Edit alarm',
                        description: 'Change time, schedule, sound, ramp or snooze',
                        icon: <Edit3 size={18} />,
                        onSelect: () => openEditAlarm(menuAlarm),
                      },
                      'separator' as const,
                      {
                        id: 'trash',
                        label: 'Move to Trash',
                        description: 'Cancel native schedule and move to Trash',
                        icon: <Trash2 size={18} />,
                        tone: 'danger' as const,
                        onSelect: () => {
                          void softDeleteRecord(menuAlarm.id);
                          pushToast(`Moved "${menuAlarm.title}" to Trash`, { canUndo: true });
                        },
                      },
                    ];
                  })()
                : []
            }
          />

          <AlarmEditorSheet
            open={alarmSheet.open}
            mode={alarmSheet.mode}
            editingAlarmId={alarmSheet.editingAlarmId}
            initialDraft={alarmSheet.initialDraft}
            currentRecord={editingAlarmRecord}
            openedFingerprint={alarmSheet.openedFingerprint}
            settings={settings}
            logicalToday={logicalToday}
            onPatchSettings={patchSettings}
            onSave={handleSaveAlarm}
            onClose={() => setAlarmSheet((prev) => ({ ...prev, open: false }))}
            pushToast={pushToast}
          />
        </div>
      )}

      {/* --- TAB 3: SIMULTANEOUS COUNTDOWN TIMERS --- */}
      {tab === 'timers' && (
        <div className="dp-stack">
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
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
              <input data-action="time.startTimer" className="dp-input" style={{ flex: '2 1 150px' }} value={timerLabel} onChange={(e) => setTimerLabel(e.target.value)} placeholder="Label (e.g., Oven, Plank, Tea)" />
              <div style={{ width: 78 }}>
                <IntegerInput label="Hours" min={0} max={23} unit="h" value={timerHours} onCommit={(v) => { if (v !== null) setTimerHours(v); }} />
              </div>
              <div style={{ width: 84 }}>
                <IntegerInput label="Minutes" min={0} max={599} unit="m" value={timerMin} onCommit={(v) => { if (v !== null) setTimerMin(v); }} />
              </div>
              <div style={{ width: 80 }}>
                <IntegerInput label="Seconds" min={0} max={59} unit="s" value={timerSec} onCommit={(v) => { if (v !== null) setTimerSec(v); }} />
              </div>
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
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.8rem', alignItems: 'flex-end' }}>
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
              <div style={{ width: 120 }}>
                <PercentageInput
                  label="Per-timer volume percent"
                  hideLabel
                  min={0}
                  max={100}
                  allowEmpty
                  placeholder={`Vol ${settings.notificationPrefs.volume}%`}
                  value={timerVolOverride.trim() === '' ? null : Number(timerVolOverride)}
                  onCommit={(v) => setTimerVolOverride(v === null ? '' : String(v))}
                />
              </div>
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
        </div>
      )}

      {/* --- TAB 5: FOCUS (POMODORO, SOUNDSCAPES & INTERVAL BUILDER) --- */}
      {tab === 'focus' && (
        <div className="dp-stack" data-testid="focus-tab-panel">
          <div className="dp-card dp-stack">
            <h4>Pomodoro Studio</h4>
            <div className="dp-grid-3" style={{ gap: 8 }}>
              <IntegerInput label="Focus (m)" min={1} max={180} unit="m" value={pomoFocus} onCommit={(v) => { if (v !== null) setPomoFocus(v); }} />
              <IntegerInput label="Short Break" min={1} max={60} unit="m" value={pomoShort} onCommit={(v) => { if (v !== null) setPomoShort(v); }} />
              <IntegerInput label="Long Break" min={1} max={90} unit="m" value={pomoLong} onCommit={(v) => { if (v !== null) setPomoLong(v); }} />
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
