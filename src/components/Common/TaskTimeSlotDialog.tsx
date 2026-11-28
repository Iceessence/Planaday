import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../core/AppContext';
import { availableTaskGaps, calendarDayAvailability, plannerClock, planningWindow, reserveTaskTime } from '../../core/dayPlanning';
import { calendarBlockDuration, minutesToTime } from '../../core/planActions';
import { formatTimeDisplay } from '../../core/temporal';
import type { CalendarEventPayload, LifeRecord } from '../../core/types';
import { ModalDialog } from './ModalDialog';
import { useMinuteClock } from './viewSafety';

export type TaskTimeSlotRequest = { taskId: string; date: string; start?: number };

export function TaskTimeSlotDialog({ request, onClose }: { request: TaskTimeSlotRequest; onClose: () => void }) {
  const { records, settings, pushToast } = useApp();
  const task = records.find(record => record.type === 'task' && record.id === request.taskId);
  const events = useMemo(() => records.filter(record => record.type === 'event') as LifeRecord<CalendarEventPayload>[], [records]);
  const now = useMinuteClock();
  const clock = useMemo(() => plannerClock(now, settings.defaultTimeZone), [now, settings.defaultTimeZone]);
  const [date, setDate] = useState(request.date < clock.date ? clock.date : request.date);
  const [length, setLength] = useState(String(calendarBlockDuration(task?.estimateMin ?? 30)));
  const [picked, setPicked] = useState(request.start);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const dateInput = useRef<HTMLInputElement>(null);
  const duration = Number(length);
  const validDuration = Number.isInteger(duration) && duration >= 15 && duration <= 1440;
  const availability = useMemo(() => date ? calendarDayAvailability(events, date, settings.defaultTimeZone) : null,
    [events, date, settings.defaultTimeZone]);
  const booked = Boolean(availability?.linkedTaskIds.has(request.taskId));
  const windows = planningWindow(settings);
  const gaps = availability && validDuration && !booked
    ? availableTaskGaps(availability.busy, date, clock, windows, duration) : [];
  const firstAvailable = gaps[0]?.startMin;
  useEffect(() => {
    if (picked === undefined && firstAvailable !== undefined) setPicked(firstAvailable);
  }, [picked, firstAvailable]);
  const start = gaps.some(gap => gap.startMin === picked) ? picked : undefined;
  const ready = task?.status === 'active' && start !== undefined;
  const format = (minute: number) => minute === 1440 ? 'midnight' : formatTimeDisplay(minutesToTime(minute), settings.timeFormat);

  return (
    <ModalDialog open title="Find time for a task" onClose={onClose} dismissible={!saving} initialFocusRef={dateInput}>
      <form className="dp-stack dp-time-picker" onSubmit={async (event) => {
        event.preventDefault();
        if (!ready || start === undefined || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        setError('');
        try {
          await reserveTaskTime(request.taskId, date, start, duration, {
            workspaceId: settings.activeWorkspaceId, profileId: settings.activeProfileId,
          });
          pushToast(`Scheduled "${task.title}" at ${format(start)}`, { canUndo: true });
          onClose();
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : 'Could not save this time block.');
        } finally {
          savingRef.current = false;
          setSaving(false);
        }
      }}>
        <strong className="dp-time-picker-title">{task?.title ?? 'Task unavailable'}</strong>
        <div className="dp-grid-2">
          <label className="dp-stack">Date
            <input ref={dateInput} type="date" className="dp-input" required min={clock.date} value={date} disabled={saving}
              onChange={event => { setDate(event.target.value); setPicked(undefined); setError(''); }} />
          </label>
          <label className="dp-stack">Minutes to block
            <input type="number" className="dp-input" required min={15} max={1440} step={1} value={length} disabled={saving}
              onChange={event => { setLength(event.target.value); setPicked(undefined); setError(''); }} />
          </label>
        </div>
        {gaps.length > 0 && (
          <label className="dp-stack">Available times
            <select className="dp-select" value={start ?? ''} disabled={saving}
              onChange={event => { setPicked(Number(event.target.value)); setError(''); }}>
              {start === undefined && <option value="" disabled>Choose an available time</option>}
              {gaps.map(gap => (
                <option key={gap.startMin} value={gap.startMin}>{format(gap.startMin)} – {format(gap.startMin + duration)}</option>
              ))}
            </select>
          </label>
        )}
        <p className="dp-muted" role="status">
          {task?.status !== 'active' ? 'This task is no longer active.' :
            booked ? 'This task already has a calendar block that day. Choose another date or edit the existing block in Calendar.' :
            !validDuration ? 'Enter a duration between 15 and 1,440 minutes.' :
            start === undefined && gaps.length > 0 ? 'The previous time is no longer available. Choose another opening.' :
            start === undefined ? `No opening fits ${duration} minutes before ${format(windows.end)}. Try another date or a shorter block.` :
            `${duration} minutes in ${settings.defaultTimeZone.replace(/_/g, ' ')}. Checks timed bookings and their buffers.`}
        </p>
        {error && <p role="alert" className="dp-muted">{error}</p>}
        <div className="dp-row dp-time-picker-actions">
          <button type="button" className="dp-btn" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className="dp-btn dp-btn-primary" disabled={!ready || saving}>
            {saving ? 'Saving…' : 'Add to calendar'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
