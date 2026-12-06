// Prompt 2.4 (UX-24-C3, UX-24-I6): the registered widgets the Computer inspector and the Game Menu details show.
//
// Widgets read loaded records and running services and open records in their own module; they never edit, so no
// widget is a second editor for a record (UX-24-I9).

import React, { useEffect, useMemo, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { dueChores, eventsOn, nextAlarm, openTasksDue } from '../../core/layout/moduleSummaries';
import { musicPlayer } from '../../core/musicPlayer';
import { widgetDefinition } from '../../core/registry/widgetRegistry';
import type { CalendarEventPayload, LifeRecord } from '../../core/types';
import { useOpenRecord } from '../Common/recordNavigation';
import { useNowPlaying } from './useShellModules';

function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function useSecondClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

const formatRemaining = (sec: number) => {
  const safe = Math.max(0, Math.round(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

const eventTime = (record: LifeRecord) => {
  const payload = record.payload as Partial<CalendarEventPayload>;
  return payload.allDay || !payload.startTime ? 'All day' : payload.startTime;
};

const RecordList: React.FC<{ records: LifeRecord[]; empty: string; meta?: (record: LifeRecord) => string; limit?: number }> = ({ records, empty, meta, limit = 8 }) => {
  const openRecord = useOpenRecord();
  if (!records.length) return <p className="dp-muted dp-shell-widget-empty">{empty}</p>;
  return (
    <ul className="dp-shell-widget-list">
      {records.slice(0, limit).map(record => (
        <li key={record.id}>
          <button type="button" className="dp-shell-widget-item" onClick={() => openRecord(record)}>
            {meta && <span className="dp-shell-widget-meta">{meta(record)}</span>}
            <span className="dp-shell-widget-title">{record.title || 'Untitled'}</span>
          </button>
        </li>
      ))}
      {records.length > limit && <li className="dp-muted dp-shell-widget-more">and {records.length - limit} more</li>}
    </ul>
  );
};

const Agenda: React.FC = () => {
  const { records, logicalToday } = useApp();
  const events = eventsOn(records, logicalToday);
  const tasks = records.filter(record => record.type === 'task' && record.status === 'active' && !record.deletedAt && (record.doDate ?? record.dueDate) === logicalToday);
  const items = [...events, ...tasks];
  return <RecordList records={items} empty={widgetDefinition('agenda')?.emptyState ?? ''} meta={record => (record.type === 'event' ? eventTime(record) : 'Task')} />;
};

const NextEvent: React.FC = () => {
  const { records, logicalToday } = useApp();
  const now = useMinuteClock();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const upcoming = eventsOn(records, logicalToday).filter(record => {
    const payload = record.payload as Partial<CalendarEventPayload>;
    return payload.allDay || !payload.startTime || (payload.endTime ?? payload.startTime) >= hhmm;
  });
  return <RecordList records={upcoming.slice(0, 1)} empty={widgetDefinition('next_event')?.emptyState ?? ''} meta={eventTime} />;
};

const NextTask: React.FC = () => {
  const { records, logicalToday } = useApp();
  const rank = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 } as const;
  const open = records
    .filter(record => record.type === 'task' && record.status === 'active' && !record.deletedAt)
    .sort((a, b) => {
      const da = a.doDate ?? a.dueDate ?? '9999';
      const dbb = b.doDate ?? b.dueDate ?? '9999';
      return (da <= logicalToday ? 0 : 1) - (dbb <= logicalToday ? 0 : 1) || rank[a.priority ?? 'none'] - rank[b.priority ?? 'none'] || da.localeCompare(dbb);
    });
  return <RecordList records={open.slice(0, 1)} empty={widgetDefinition('next_task')?.emptyState ?? ''} meta={record => record.doDate ?? record.dueDate ?? 'No date'} />;
};

const DueChores: React.FC = () => {
  const { records, logicalToday } = useApp();
  return <RecordList records={dueChores(records, logicalToday)} empty={widgetDefinition('due_chores')?.emptyState ?? ''} />;
};

const ActiveTimers: React.FC = () => {
  const { runningTimers, setActiveView } = useApp();
  const now = useSecondClock(runningTimers.length > 0);
  if (!runningTimers.length) return <p className="dp-muted dp-shell-widget-empty">{widgetDefinition('active_timer')?.emptyState}</p>;
  return (
    <ul className="dp-shell-widget-list">
      {runningTimers.map(timer => {
        const remaining = timer.targetEndMs === null ? timer.remainingSecWhenPaused : (timer.targetEndMs - now) / 1000;
        return (
          <li key={timer.id}>
            <button type="button" className="dp-shell-widget-item" onClick={() => setActiveView('timers')}>
              <span className="dp-shell-widget-meta" aria-label={timer.targetEndMs === null ? 'Paused' : 'Remaining'}>
                {timer.targetEndMs === null ? 'Paused · ' : ''}{formatRemaining(remaining)}
              </span>
              <span className="dp-shell-widget-title">{timer.label || 'Timer'}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

const NextAlarm: React.FC = () => {
  const { records, setActiveView } = useApp();
  const now = useMinuteClock();
  const next = nextAlarm(records, now);
  if (!next) return <p className="dp-muted dp-shell-widget-empty">{widgetDefinition('next_alarm')?.emptyState}</p>;
  const when = new Date(next.nextFireMs);
  return (
    <button type="button" className="dp-shell-widget-item" onClick={() => setActiveView('alarms')}>
      <span className="dp-shell-widget-meta">{when.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
      <span className="dp-shell-widget-title">{next.record.title || 'Alarm'}</span>
    </button>
  );
};

const NowPlaying: React.FC = () => {
  const playing = useNowPlaying();
  const { settings } = useApp();
  const servers = settings.musicConfig?.servers ?? [];
  if (!playing) {
    return <p className="dp-muted dp-shell-widget-empty">{servers.length ? widgetDefinition('now_playing')?.emptyState : widgetDefinition('now_playing')?.unavailableState}</p>;
  }
  return (
    <div className="dp-row dp-shell-widget-player">
      <button type="button" className="dp-icon-btn" aria-label={playing.playing ? 'Pause music' : 'Play music'} onClick={() => void musicPlayer.togglePlayPause()}>
        {playing.playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
      </button>
      <span className="dp-shell-widget-title">{playing.title}{playing.artist ? <span className="dp-muted"> — {playing.artist}</span> : null}</span>
    </div>
  );
};

const RENDERERS: Record<string, React.FC> = {
  agenda: Agenda,
  next_event: NextEvent,
  next_task: NextTask,
  due_chores: DueChores,
  active_timer: ActiveTimers,
  next_alarm: NextAlarm,
  now_playing: NowPlaying,
};

/** Widgets these shells can render; registry entries without a renderer here are not offered in the shells. */
export const SHELL_WIDGET_IDS = Object.keys(RENDERERS);

export const ShellWidget: React.FC<{ id: string; showTitle?: boolean }> = ({ id, showTitle = true }) => {
  const definition = widgetDefinition(id);
  const Renderer = RENDERERS[id];
  if (!definition || !Renderer) return null;
  return (
    <section className="dp-shell-widget" data-widget={id} aria-label={definition.label}>
      {showTitle && <h3 className="dp-shell-widget-heading">{definition.label}</h3>}
      <Renderer />
    </section>
  );
};

/** Counts used by status bars: open tasks due or overdue today. */
export function useDueCounts(): { tasks: number; chores: number } {
  const { records, logicalToday } = useApp();
  return useMemo(() => {
    const tasks = openTasksDue(records, logicalToday);
    return { tasks: tasks.due + tasks.overdue, chores: dueChores(records, logicalToday).length };
  }, [logicalToday, records]);
}
