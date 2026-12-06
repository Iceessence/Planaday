// Prompt 2.4 (UX-24-H4, UX-24-I6): live summaries for the Game Menu tiles and the Computer inspector.
//
// A summary is shown only when there is something to say: an empty planner gets no "0 tasks" lines and nothing is
// invented. Summaries read the records already loaded for the workspace; they never write.

import { computeNextAlarmTrigger } from '../alarmSchedule';
import { computeChoreFreshnessAtDate } from '../recurrence';
import type { CalendarEventPayload, ChorePayload, DiaryPayload, GroceryItemPayload, LifeRecord } from '../types';
import type { LayoutModuleId } from './layoutModules';

export interface SummaryInput {
  records: readonly LifeRecord[];
  today: string;
  now: Date;
  runningTimers: ReadonlyArray<{ label: string; targetEndMs: number | null }>;
  nowPlaying: { title: string; artist?: string; playing: boolean } | null;
  trashCount: number;
}

export interface ModuleSummary {
  /** One short line, for example "3 due today". */
  text: string;
  /** Something needs attention (overdue, ringing soon). */
  attention?: boolean;
}

const active = (record: LifeRecord) => record.status === 'active' && !record.deletedAt;

export function openTasksDue(records: readonly LifeRecord[], today: string): { due: number; overdue: number } {
  let due = 0;
  let overdue = 0;
  for (const record of records) {
    if (record.type !== 'task' || !active(record)) continue;
    const date = record.doDate ?? record.dueDate ?? null;
    if (!date) continue;
    if (date < today) overdue += 1;
    else if (date === today) due += 1;
  }
  return { due, overdue };
}

export function dueChores(records: readonly LifeRecord[], today: string): LifeRecord[] {
  return records.filter(record => {
    if (record.type !== 'chore' || !active(record)) return false;
    const status = computeChoreFreshnessAtDate(record.payload as ChorePayload, today).status;
    return status === 'overdue' || status === 'due_today';
  });
}

export function eventsOn(records: readonly LifeRecord[], day: string): LifeRecord[] {
  return records
    .filter(record => {
      if (record.type !== 'event' || record.deletedAt || record.status === 'canceled') return false;
      const payload = record.payload as Partial<CalendarEventPayload>;
      if (payload.eventStatus === 'canceled' || !payload.startDate) return false;
      return payload.startDate <= day && (payload.endDate ?? payload.startDate) >= day;
    })
    .sort((a, b) => {
      const pa = a.payload as Partial<CalendarEventPayload>;
      const pb = b.payload as Partial<CalendarEventPayload>;
      const ta = pa.allDay ? '' : pa.startTime ?? '';
      const tb = pb.allDay ? '' : pb.startTime ?? '';
      return ta.localeCompare(tb) || a.title.localeCompare(b.title);
    });
}

export function nextAlarm(records: readonly LifeRecord[], now: Date): { record: LifeRecord; nextFireMs: number } | null {
  let best: { record: LifeRecord; nextFireMs: number } | null = null;
  for (const record of records) {
    if (record.type !== 'alarm' || record.deletedAt) continue;
    const next = computeNextAlarmTrigger(record.payload as Record<string, unknown>, now);
    if (next && (!best || next.nextFireMs < best.nextFireMs)) best = { record, nextFireMs: next.nextFireMs };
  }
  return best;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function timeLabel(ms: number, now: Date): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay ? time : `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

/** The live summary of a module, or null when there is nothing to report. */
/** Modules whose Game Menu tile can show a live summary (the cases below; tests keep the two in step). */
export const MODULES_WITH_SUMMARIES: ReadonlySet<LayoutModuleId> = new Set<LayoutModuleId>([
  'today', 'calendar', 'tasks', 'chores', 'thoughts', 'notes', 'diary', 'shopping', 'goals', 'habits', 'time_suite', 'countdown', 'music', 'trash',
]);

export function moduleSummary(module: LayoutModuleId, input: SummaryInput): ModuleSummary | null {
  const { records, today, now } = input;
  switch (module) {
    case 'today':
    case 'calendar': {
      const events = eventsOn(records, today);
      if (module === 'calendar') return events.length ? { text: `${plural(events.length, 'event')} today` } : null;
      const tasks = openTasksDue(records, today);
      const parts = [
        events.length ? plural(events.length, 'event') : '',
        tasks.due ? `${plural(tasks.due, 'task')} due` : '',
      ].filter(Boolean);
      return parts.length ? { text: parts.join(' · ') } : null;
    }
    case 'tasks': {
      const { due, overdue } = openTasksDue(records, today);
      if (!due && !overdue) return null;
      const parts = [due ? `${due} due today` : '', overdue ? `${overdue} overdue` : ''].filter(Boolean);
      return { text: parts.join(' · '), attention: overdue > 0 };
    }
    case 'chores': {
      const due = dueChores(records, today).length;
      return due ? { text: `${plural(due, 'chore')} due`, attention: true } : null;
    }
    case 'thoughts': {
      const count = records.filter(record => record.type === 'thought' && active(record)).length;
      return count ? { text: `${plural(count, 'thought')} in the inbox` } : null;
    }
    case 'notes': {
      const count = records.filter(record => record.type === 'note' && !record.deletedAt && record.status !== 'archived').length;
      return count ? { text: plural(count, 'note') } : null;
    }
    case 'diary': {
      const written = records.some(record => record.type === 'diary' && !record.deletedAt && (record.payload as Partial<DiaryPayload>)?.date === today);
      return written ? { text: 'Today’s entry written' } : null;
    }
    case 'shopping': {
      const open = records.filter(record => record.type === 'grocery_item' && active(record) && !(record.payload as Partial<GroceryItemPayload>)?.checked).length;
      return open ? { text: `${plural(open, 'item')} to buy` } : null;
    }
    case 'goals': {
      const count = records.filter(record => record.type === 'goal' && active(record)).length;
      return count ? { text: `${plural(count, 'active goal')}` } : null;
    }
    case 'habits': {
      const count = records.filter(record => record.type === 'habit' && active(record)).length;
      return count ? { text: plural(count, 'habit') } : null;
    }
    case 'time_suite': {
      const running = input.runningTimers.filter(timer => timer.targetEndMs !== null).length;
      if (running) return { text: `${plural(running, 'timer')} running`, attention: true };
      const alarm = nextAlarm(records, now);
      return alarm ? { text: `Next alarm ${timeLabel(alarm.nextFireMs, now)}` } : null;
    }
    case 'countdown': {
      const upcoming = records
        .filter(record => record.type === 'countdown' && !record.deletedAt)
        .map(record => String((record.payload as { targetDate?: string })?.targetDate ?? ''))
        .filter(date => date >= today)
        .sort();
      if (!upcoming.length) return null;
      const days = Math.round((Date.parse(`${upcoming[0]}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
      return { text: days === 0 ? 'A countdown ends today' : `Next in ${plural(days, 'day')}` };
    }
    case 'music': {
      if (!input.nowPlaying) return null;
      const label = input.nowPlaying.artist ? `${input.nowPlaying.title} — ${input.nowPlaying.artist}` : input.nowPlaying.title;
      return { text: `${input.nowPlaying.playing ? 'Playing' : 'Paused'}: ${label}` };
    }
    case 'trash':
      return input.trashCount ? { text: `${plural(input.trashCount, 'item')} kept for 30 days` } : null;
    default:
      return null;
  }
}
