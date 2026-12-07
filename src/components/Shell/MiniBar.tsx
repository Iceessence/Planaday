// Prompt 2.4.1A1 (OWNER-FIX-06): the application-wide Time Suite bar, shown only while it holds something: a ringing
// alarm, a running or paused timer or stopwatch, an alarm pinned to the top bar, or the automatic next alarm. With
// nothing eligible it renders nothing at all, so no space, divider or lone button is left behind. What it shows is set
// per device (Settings › Clock & Alarms › Time Suite bar); a ringing alarm is always shown and never overflows.
// Timers and stopwatches keep their own engines: this bar only reads them and sends the same commands their screens do.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlarmClock, BellRing, List, Pause, Pin, Play, Timer, Watch, X } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { computeNextAlarmTrigger, formatCountdownMs, normalizeAlarmPayload } from '../../core/alarmSchedule';
import {
  composeTimeBar,
  describePinnedAlarms,
  PINNED_ALARM_STATE_LABELS,
  requestAlarmOpen,
  type PinnedAlarm,
  type TimeBarItem,
  type TimeBarStopwatch,
} from '../../core/alarmPins';
import { patchTimeBarPrefs, setAlarmPinned, useAlarmPins } from '../../core/alarmPinStore';
import { getNativeAlarmSnoozes, subscribeAlarmSnoozes } from '../../core/alarmAuthority';
import { getAllLiveStopwatches, subscribeLiveStopwatch } from '../../core/nativeAlarms';
import { applyStopwatchCommand } from '../../core/stopwatchService';
import { shellTopPartRef } from '../../core/shellInsets';
import { ModalDialog } from '../Common/ModalDialog';
import { AlarmPinToggles } from '../../modules/time/AlarmPinControls';
import { openSettingsTarget } from '../Settings/center/settingsNavigation';

function formatCountdown(sec: number): string {
  const neg = sec < 0;
  const abs = Math.abs(Math.round(sec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const core =
    h > 0
      ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
      : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return neg ? `+${core}` : core;
}

function useLiveStopwatches(): TimeBarStopwatch[] {
  const read = () => getAllLiveStopwatches().map((s) => ({
    id: s.id ?? 'primary_stopwatch',
    label: s.label ?? 'Stopwatch',
    running: s.running,
    startedAtMs: s.startedAtMs,
    elapsedMsWhenPaused: s.elapsedMsWhenPaused,
  }));
  const [list, setList] = useState<TimeBarStopwatch[]>(read);
  useEffect(() => subscribeLiveStopwatch(() => setList(read())), []);
  return list;
}

function useAlarmSnoozes(): Map<string, number> {
  const [snoozes, setSnoozes] = useState(() => getNativeAlarmSnoozes());
  useEffect(() => subscribeAlarmSnoozes(() => setSnoozes(getNativeAlarmSnoozes())), []);
  return snoozes;
}

function stopwatchElapsedMs(stopwatch: TimeBarStopwatch, nowMs: number): number {
  return stopwatch.running && stopwatch.startedAtMs !== null ? Math.max(0, nowMs - stopwatch.startedAtMs) : stopwatch.elapsedMsWhenPaused;
}

export const MiniBar: React.FC = React.memo(() => {
  const {
    runningTimers, toggleTimerPause, extendTimer, dismissTimer, records, settings, setActiveView, pushToast,
    ringingAlarm, dismissRingingAlarm, snoozeRingingAlarm, presentationMode,
  } = useApp();
  const { pins, timeBar } = useAlarmPins();
  const stopwatches = useLiveStopwatches();
  const snoozes = useAlarmSnoozes();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sheetOpen, setSheetOpen] = useState(false);
  const busyRef = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());

  const alarmRecords = useMemo(() => records.filter((r) => r.type === 'alarm'), [records]);
  const activeAlarms = useMemo(() => alarmRecords.filter(
    (r) => r.status === 'active' && !r.deletedAt && (r.payload as { enabled?: boolean }).enabled !== false
  ), [alarmRecords]);
  const ticking = runningTimers.some((timer) => timer.targetEndMs !== null) || stopwatches.some((s) => s.running);
  const hasAlarmItems = activeAlarms.length > 0 || Object.keys(pins).length > 0;
  useEffect(() => {
    setNowMs(Date.now());
    if (!ticking && !hasAlarmItems) return;
    let timer: number | undefined;
    const tick = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      setNowMs(now);
      const period = ticking ? 1000 : 60_000;
      timer = window.setTimeout(tick, period - now % period);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [ticking, hasAlarmItems]);

  const minute = Math.floor(nowMs / 60_000);
  const pinned = useMemo(
    () => describePinnedAlarms(alarmRecords, pins, new Date(Math.max(nowMs, minute * 60_000)), snoozes),
    // Recomputed each minute, and whenever an alarm, a pin or a snooze changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [alarmRecords, pins, snoozes, minute],
  );
  const nextAlarm = useMemo(() => {
    const now = new Date(minute * 60_000);
    let earliest: { alarmId: string; title: string; nextFireMs: number } | null = null;
    for (const record of activeAlarms) {
      const next = computeNextAlarmTrigger(record.payload as Record<string, unknown>, now);
      if (next && (!earliest || next.nextFireMs < earliest.nextFireMs)) earliest = { alarmId: record.id, title: record.title, nextFireMs: next.nextFireMs };
    }
    return earliest;
  }, [activeAlarms, minute]);

  const model = useMemo(() => composeTimeBar({
    prefs: timeBar,
    ringing: ringingAlarm ? { alarmId: ringingAlarm.id, title: ringingAlarm.title } : null,
    timers: runningTimers,
    stopwatches,
    pinned,
    nextAlarm,
  }), [timeBar, ringingAlarm, runningTimers, stopwatches, pinned, nextAlarm]);

  useEffect(() => {
    // Nothing left to show: the bar is gone, and so is its sheet.
    if (!model.visible) setSheetOpen(false);
  }, [model.visible]);

  if (!model.visible) return null;

  const compact = timeBar.density === 'compact' || (timeBar.density === 'auto' && presentationMode === 'phone');
  const details = timeBar.showDetails;
  const hour12 = settings.timeFormat !== '24h';
  const formatWhen = (ms: number) => {
    const at = new Date(ms);
    const sameDay = new Date(nowMs).toDateString() === at.toDateString();
    return at.toLocaleString(settings.locale || undefined, {
      ...(sameDay ? {} : { weekday: 'short' as const }), hour: 'numeric', minute: '2-digit', hour12,
    });
  };

  const run = async (id: string, action: () => Promise<void>) => {
    if (busyRef.current.has(id)) return;
    busyRef.current.add(id); setBusyIds(new Set(busyRef.current));
    try { await action(); }
    catch { pushToast('That action did not go through. Please try again.', { tone: 'warn' }); }
    finally { busyRef.current.delete(id); setBusyIds(new Set(busyRef.current)); }
  };
  const openAlarm = (alarmId: string) => {
    setSheetOpen(false);
    requestAlarmOpen({ kind: 'alarm', alarmId });
    setActiveView('alarms');
  };
  const hideFromBar = (id: string, label: string) => run(`hide:${id}`, async () => {
    await patchTimeBarPrefs({ hiddenItemIds: [...timeBar.hiddenItemIds, id] });
    pushToast(`"${label}" is hidden from the bar. It keeps running.`);
  });
  const hideButton = (id: string, label: string) => (
    <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" aria-label={`Hide ${label} from the bar`} onClick={() => void hideFromBar(id, label)}>
      Hide from bar
    </button>
  );
  const unpinTopBar = (alarm: Pick<PinnedAlarm, 'alarmId' | 'title'>) => run(`pin:${alarm.alarmId}`, async () => {
    await setAlarmPinned(alarm.alarmId, 'topBar', false);
    pushToast(`Unpinned "${alarm.title}" from the top bar. The alarm is unchanged.`);
  });

  const renderItem = (item: TimeBarItem, expanded: boolean) => {
    if (item.kind === 'ringing') {
      const ringing = ringingAlarm && ringingAlarm.id === item.alarmId ? ringingAlarm : null;
      const challenge = ringing ? normalizeAlarmPayload(ringing.payload as Record<string, unknown>).challenge : 'none';
      return (
        <div key={item.key} className="dp-minibar-chip ringing" data-kind="ringing">
          <BellRing size={14} aria-hidden="true" />
          <strong>Ringing: {item.title}</strong>
          <button type="button" className="dp-icon-btn dp-minibar-action" onClick={() => snoozeRingingAlarm()}>
            Snooze
          </button>
          {challenge === 'none' && (
            <button type="button" className="dp-icon-btn dp-minibar-action" onClick={() => dismissRingingAlarm(false)}>
              Dismiss
            </button>
          )}
        </div>
      );
    }
    if (item.kind === 'timer') {
      const t = item.timer;
      const isStopwatch = t.kind === 'stopwatch';
      const remSec = isStopwatch
        ? t.targetEndMs !== null ? (nowMs - t.targetEndMs) / 1000 : t.remainingSecWhenPaused
        : t.targetEndMs !== null ? (t.targetEndMs - nowMs) / 1000 : t.remainingSecWhenPaused;
      const overdue = !isStopwatch && remSec < 0;
      return (
        <div key={item.key} className={`dp-minibar-chip ${overdue ? 'overdue' : ''}`} data-kind="timer">
          <Timer size={14} aria-hidden="true" />
          {(details || expanded) && <strong className="dp-minibar-label">{t.label}</strong>}
          <span style={{ fontVariantNumeric: 'tabular-nums' }} aria-label={`${t.label} ${formatCountdown(remSec)}`}>{formatCountdown(remSec)}</span>
          <button
            type="button"
            className="dp-icon-btn dp-minibar-action"
            aria-label={t.targetEndMs !== null ? `Pause ${t.label}` : `Resume ${t.label}`}
            disabled={busyIds.has(t.id)}
            onClick={() => void run(t.id, () => toggleTimerPause(t.id))}
          >
            {t.targetEndMs !== null ? <Pause size={13} /> : <Play size={13} />}
          </button>
          {!isStopwatch && (expanded || !compact) && (
            <>
              <button type="button" className="dp-icon-btn dp-minibar-action" aria-label={`Add 10 seconds to ${t.label}`}
                disabled={busyIds.has(t.id)} onClick={() => void run(t.id, () => extendTimer(t.id, 10))}>
                +10s
              </button>
              <button type="button" className="dp-icon-btn dp-minibar-action" aria-label={`Add 1 minute to ${t.label}`}
                disabled={busyIds.has(t.id)} onClick={() => void run(t.id, () => extendTimer(t.id, 60))}>
                +1m
              </button>
            </>
          )}
          <button
            type="button"
            className="dp-icon-btn dp-minibar-action"
            aria-label={`Finish and log ${t.label}`}
            disabled={busyIds.has(t.id)}
            onClick={() => void run(t.id, () => dismissTimer(t.id))}
          >
            <X size={13} />
          </button>
          {expanded && hideButton(t.id, t.label)}
        </div>
      );
    }
    if (item.kind === 'stopwatch') {
      const s = item.stopwatch;
      const elapsed = formatCountdown(stopwatchElapsedMs(s, nowMs) / 1000);
      return (
        <div key={item.key} className="dp-minibar-chip" data-kind="stopwatch">
          <Watch size={14} aria-hidden="true" />
          {(details || expanded) && <strong className="dp-minibar-label">{s.label}</strong>}
          <span style={{ fontVariantNumeric: 'tabular-nums' }} aria-label={`${s.label} ${elapsed}`}>{elapsed}</span>
          <button
            type="button"
            className="dp-icon-btn dp-minibar-action"
            aria-label={s.running ? `Pause ${s.label}` : `Resume ${s.label}`}
            disabled={busyIds.has(s.id)}
            onClick={() => void run(s.id, () => applyStopwatchCommand(s.id, 'pause_resume', Date.now()))}
          >
            {s.running ? <Pause size={13} /> : <Play size={13} />}
          </button>
          {s.running && (expanded || !compact) && (
            <button type="button" className="dp-icon-btn dp-minibar-action" aria-label={`Record a lap on ${s.label}`}
              disabled={busyIds.has(s.id)} onClick={() => void run(s.id, () => applyStopwatchCommand(s.id, 'lap', Date.now()))}>
              Lap
            </button>
          )}
          {expanded && hideButton(s.id, s.label)}
        </div>
      );
    }
    if (item.kind === 'pinned-alarm') {
      const a = item.alarm;
      const when = a.nextFireMs !== null ? formatWhen(a.nextFireMs) : '';
      const left = a.nextFireMs !== null ? formatCountdownMs(a.nextFireMs - nowMs) : '';
      return (
        <div key={item.key} className="dp-minibar-chip" data-kind="pinned-alarm">
          <button
            type="button"
            className="dp-minibar-open"
            aria-label={`Open pinned alarm ${a.title}, ${a.snoozed ? 'snoozed until ' : ''}${when}`}
            onClick={() => openAlarm(a.alarmId)}
          >
            <Pin size={13} aria-hidden="true" />
            {(details || expanded) && <span className="dp-minibar-label">{a.title}</span>}
            <span>{a.snoozed ? `Snoozed · ${when}` : when}</span>
            {(expanded || (details && !compact)) && left && <span className="dp-muted">{left}</span>}
          </button>
          <button
            type="button"
            className="dp-icon-btn dp-minibar-action"
            aria-label={`Unpin ${a.title} from the app top bar`}
            disabled={busyIds.has(`pin:${a.alarmId}`)}
            onClick={() => void unpinTopBar(a)}
          >
            <X size={13} />
          </button>
        </div>
      );
    }
    return (
      <button
        key={item.key}
        type="button"
        className="dp-minibar-chip dp-minibar-open"
        data-kind="next-alarm"
        aria-label={`Next alarm: ${item.title}, ${formatWhen(item.nextFireMs)}. Open alarm`}
        onClick={() => openAlarm(item.alarmId)}
      >
        <AlarmClock size={14} aria-hidden="true" />
        <span>{details || expanded ? `Next alarm: ${item.title} · ${formatWhen(item.nextFireMs)}` : formatWhen(item.nextFireMs)}</span>
      </button>
    );
  };

  const overflowCount = model.overflow.length;
  return (
    <div
      ref={shellTopPartRef('timebar')}
      className="dp-minibar"
      data-density={compact ? 'compact' : 'expanded'}
      role="region"
      aria-label="Time Suite bar"
    >
      <div className="dp-minibar-items">
        {model.shown.map((item) => renderItem(item, false))}
      </div>
      <button
        type="button"
        className="dp-btn dp-btn-ghost dp-btn-sm dp-minibar-more"
        aria-haspopup="dialog"
        aria-label={overflowCount > 0
          ? `Show ${overflowCount} more Time Suite item${overflowCount === 1 ? '' : 's'} and all pinned alarms`
          : 'Show all Time Suite items and pinned alarms'}
        onClick={() => setSheetOpen(true)}
      >
        {overflowCount > 0 ? `+${overflowCount}` : <List size={14} aria-hidden="true" />}
      </button>

      <ModalDialog
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        sheet
        title="Time Suite"
        footer={
          <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap', width: '100%' }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setSheetOpen(false); setActiveView('timers'); }}>
              Timers
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setSheetOpen(false); requestAlarmOpen({ kind: 'pinned' }); setActiveView('alarms'); }}>
              Alarms
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => { setSheetOpen(false); openSettingsTarget({ category: 'module_settings', module: 'time_suite', settingId: 'time_suite.bar' }); setActiveView('settings'); }}
            >
              Bar settings
            </button>
          </div>
        }
      >
        <div className="dp-stack" style={{ gap: 14 }} data-testid="time-bar-sheet">
          <section className="dp-stack" style={{ gap: 8 }} aria-label="In the Time Suite bar">
            <h4 style={{ margin: 0 }}>In the bar</h4>
            <div className="dp-stack dp-minibar-sheet-items" style={{ gap: 6 }}>
              {[...model.shown, ...model.overflow].map((item) => renderItem(item, true))}
            </div>
          </section>
          <section className="dp-stack" style={{ gap: 8 }} aria-label="Pinned alarms">
            <h4 style={{ margin: 0 }}>Pinned alarms</h4>
            {pinned.length === 0 ? (
              <p className="dp-muted" style={{ margin: 0 }}>
                No pinned alarms. Pin one from its menu or its editor in Alarms.
              </p>
            ) : (
              <ul className="dp-stack dp-pinned-alarm-list" style={{ gap: 10, listStyle: 'none', margin: 0, padding: 0 }}>
                {pinned.map((alarm) => (
                  <li key={alarm.alarmId} className="dp-card dp-stack" style={{ gap: 6, padding: 10 }} data-testid={`pinned-alarm-${alarm.alarmId}`}>
                    <div className="dp-between" style={{ gap: 8 }}>
                      <span className="dp-stack" style={{ gap: 2 }}>
                        <strong>{alarm.title}</strong>
                        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                          {alarm.nextFireMs !== null
                            ? `${alarm.snoozed ? 'Snoozed until ' : ''}${formatWhen(alarm.nextFireMs)} · ${alarm.recurrence}`
                            : `${PINNED_ALARM_STATE_LABELS[alarm.state]} · ${alarm.recurrence}`}
                        </span>
                      </span>
                      {alarm.state !== 'trashed' && (
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => openAlarm(alarm.alarmId)}>
                          Open
                        </button>
                      )}
                    </div>
                    <AlarmPinToggles
                      compact
                      alarmId={alarm.alarmId}
                      title={alarm.title}
                      state={alarm.state}
                      values={{ notification: alarm.notification, topBar: alarm.topBar }}
                      onChange={(surface, value) => void run(`pin:${alarm.alarmId}:${surface}`, () => setAlarmPinned(alarm.alarmId, surface, value))}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </ModalDialog>
    </div>
  );
});
