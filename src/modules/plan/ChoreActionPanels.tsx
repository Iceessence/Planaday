// Prompt 1.3A: the chore actions people asked for, each previewed before it is saved:
//   - Complete on another date (past or today, never the future), with optional time, minutes, notes and supplies
//   - Reschedule the current occurrence or the whole schedule, or skip the occurrence
//   - History of completions, skips and date changes, with date corrections and deletion
// All saving goes through src/core/choreActions.ts, so each change is one atomic, undoable, synced write.
import React, { useMemo, useState } from 'react';
import { IntegerInput } from '../../components/Common/Fields';
import {
  completeChore,
  correctChoreCompletion,
  removeChoreCompletion,
  rescheduleChore,
  skipChoreOccurrence,
  snoozeChore,
  type ChoreActionResult,
} from '../../core/choreActions';
import {
  describeChoreRefusal,
  describeCompletionTiming,
  effectiveChoreDueDate,
  isValidIsoDate,
  planChoreCompletion,
  planChoreReschedule,
  planChoreSnooze,
  previewSkipDueDate,
  sortCompletions,
  type ChoreRescheduleScope,
} from '../../core/choreEngine';
import {
  CHORE_INTERVAL_MAX,
  formatChoreCadence,
  formatChoreDuration,
  resolveEffectiveChoreSnooze,
  resolveGlobalChoreSnooze,
} from '../../core/recurrence';
import { addDaysIso } from '../../core/temporal';
import type { ChoreIntervalUnit, ChorePayload, LifeRecord, ModuleCustomizationPrefs } from '../../core/types';

const CALENDAR_MODES: ReadonlySet<ChorePayload['choreMode']> = new Set(['fixed', 'weekdays', 'monthly_nth']);

/** "Tue, Dec 1, 2026" for a YYYY-MM-DD date, read as a calendar date (no time zone shift). */
export function friendlyChoreDate(iso: string | null | undefined): string {
  if (!iso || !isValidIsoDate(iso)) return iso || '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function localDateOf(instant: string | undefined): string | null {
  if (!instant) return null;
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function describeActionFailure(result: ChoreActionResult): string {
  if (result.ok) return '';
  return result.reason === 'unavailable' ? 'This chore is no longer available. It may have been moved to Trash on another device.' : describeChoreRefusal(result.reason);
}

const panelStyle: React.CSSProperties = { gap: 10, padding: 12, borderRadius: 8, background: 'var(--dp-surface-muted)' };

// ---------------------------------------------------------------------------------------------------------------
// Complete on another date

export interface ChoreCompletePanelProps {
  chore: LifeRecord<ChorePayload>;
  today: string;
  initialDate?: string;
  defaultMinutes: number;
  defaultDeductSupplies: boolean;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

export const ChoreCompletePanel: React.FC<ChoreCompletePanelProps> = ({ chore, today, initialDate, defaultMinutes, defaultDeductSupplies, onSaved, onCancel }) => {
  const [date, setDate] = useState(initialDate && initialDate <= today ? initialDate : addDaysIso(today, -1));
  const [time, setTime] = useState('');
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [notes, setNotes] = useState('');
  const [deductChoice, setDeductChoice] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const hasSupplies = (chore.payload.linkedSupplies ?? []).length > 0;
  // Supplies are used up by work done now; for history the person opts in explicitly.
  const deduct = deductChoice ?? (date === today ? defaultDeductSupplies : false);

  const preview = useMemo(
    () => planChoreCompletion(chore.payload, { choreId: chore.id, entryId: 'preview', completedDate: date, completedTime: time || null, today, nowIso: new Date().toISOString() }),
    [chore.payload, chore.id, date, time, today]
  );

  const save = async () => {
    if (!preview.ok || saving) return;
    setSaving(true);
    const result = await completeChore(chore.id, {
      completedDate: date,
      completedTime: time || null,
      minutesSpent: minutes,
      notes: notes.trim() || undefined,
      deductSupplies: hasSupplies && deduct,
    });
    setSaving(false);
    if (!result.ok) {
      setError(describeActionFailure(result));
      return;
    }
    const supplies = result.suppliesDeducted ? ` · ${result.suppliesDeducted} supply used` : '';
    onSaved(
      result.movedSchedule
        ? `Recorded "${chore.title}" as done on ${friendlyChoreDate(date)}. Next due ${friendlyChoreDate(result.nextDueDate)}${supplies}.`
        : `Added ${friendlyChoreDate(date)} to the history of "${chore.title}". The next due date stays ${friendlyChoreDate(result.nextDueDate)}${supplies}.`
    );
  };

  const shortcut = (days: number) => {
    setDate(addDaysIso(today, -days));
    setError('');
  };

  return (
    <div className="dp-stack" style={panelStyle} role="group" aria-label={`Complete ${chore.title} on another date`}>
      <strong style={{ fontSize: '0.86rem' }}>Complete on another date</strong>
      <div className="dp-chore-form-grid">
        <label className="dp-chore-field">
          <span>Date done</span>
          <input
            type="date"
            className="dp-input"
            max={today}
            value={date}
            onChange={e => {
              setDate(e.target.value);
              setError('');
            }}
          />
        </label>
        <label className="dp-chore-field">
          <span>Time (optional)</span>
          <input type="time" className="dp-input" value={time} onChange={e => setTime(e.target.value)} />
        </label>
        <IntegerInput
          className="dp-chore-field"
          label="Minutes spent"
          min={1}
          max={600}
          value={minutes}
          onCommit={(v) => { if (v !== null) setMinutes(v); }}
        />
      </div>
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className={`dp-btn dp-btn-sm ${date === today ? 'dp-btn-primary' : ''}`} onClick={() => shortcut(0)}>Today</button>
        <button type="button" className={`dp-btn dp-btn-sm ${date === addDaysIso(today, -1) ? 'dp-btn-primary' : ''}`} onClick={() => shortcut(1)}>Yesterday</button>
        <button type="button" className={`dp-btn dp-btn-sm ${date === addDaysIso(today, -2) ? 'dp-btn-primary' : ''}`} onClick={() => shortcut(2)}>2 days ago</button>
        {chore.payload.nextDueDate && chore.payload.nextDueDate < today && (
          <button type="button" className={`dp-btn dp-btn-sm ${date === chore.payload.nextDueDate ? 'dp-btn-primary' : ''}`} onClick={() => { setDate(chore.payload.nextDueDate); setError(''); }}>
            On its due date
          </button>
        )}
      </div>
      <label className="dp-chore-field">
        <span>Notes (optional)</span>
        <input className="dp-input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Anything worth remembering" />
      </label>
      {hasSupplies && (
        <label className="dp-row" style={{ gap: 6, fontSize: '0.82rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={deduct} onChange={e => setDeductChoice(e.target.checked)} />
          <span>Deduct linked supplies from Pantry ({chore.payload.linkedSupplies.join(', ')})</span>
        </label>
      )}
      <p className="dp-muted" role="status" style={{ margin: 0, fontSize: '0.8rem' }}>
        {!preview.ok
          ? describeChoreRefusal(preview.reason)
          : preview.movedSchedule
            ? `It was due ${friendlyChoreDate(preview.entry.scheduledDueDate)} · ${describeCompletionTiming(preview.entry)}. The next due date becomes ${friendlyChoreDate(preview.payload.nextDueDate)}.`
            : `Your latest completion is ${friendlyChoreDate(chore.payload.lastCompletedDate)}, so this is added to history and the next due date stays ${friendlyChoreDate(chore.payload.nextDueDate)}.`}
      </p>
      {error && <p role="alert" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--dp-danger)' }}>{error}</p>}
      <div className="dp-row" style={{ gap: 6 }}>
        <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" disabled={!preview.ok || saving} onClick={() => void save()}>
          Save completion
        </button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Reschedule or skip

export interface ChoreReschedulePanelProps {
  chore: LifeRecord<ChorePayload>;
  today: string;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

export const ChoreReschedulePanel: React.FC<ChoreReschedulePanelProps> = ({ chore, today, onSaved, onCancel }) => {
  const calendarMode = CALENDAR_MODES.has(chore.payload.choreMode);
  const current = chore.payload.nextDueDate || today;
  const regular = chore.payload.rescheduledFrom ?? current;
  const [date, setDate] = useState(current);
  const [scope, setScope] = useState<ChoreRescheduleScope>(calendarMode ? 'occurrence' : 'series');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmSkip, setConfirmSkip] = useState(false);
  const snoozed = chore.payload.snoozedUntil && chore.payload.snoozedUntil > current ? chore.payload.snoozedUntil : null;

  const planned = useMemo(
    () => planChoreReschedule(chore.payload, { newDueDate: date, scope, nowIso: new Date().toISOString(), entryId: 'preview' }),
    [chore.payload, date, scope]
  );
  // What happens after the new date, assuming the chore is done on it.
  const following = useMemo(() => {
    if (!planned.ok) return null;
    const done = planChoreCompletion(planned.payload, { choreId: chore.id, entryId: 'preview', completedDate: date, today: date > today ? date : today, nowIso: new Date().toISOString() });
    return done.ok ? done.payload.nextDueDate : null;
  }, [planned, chore.id, date, today]);
  const skipTo = useMemo(() => previewSkipDueDate(chore.payload, today), [chore.payload, today]);

  const save = async () => {
    if (!planned.ok || saving) return;
    setSaving(true);
    const result = await rescheduleChore(chore.id, date, scope);
    setSaving(false);
    if (!result.ok) {
      setError(describeActionFailure(result));
      return;
    }
    onSaved(`"${chore.title}" is now due ${friendlyChoreDate(result.nextDueDate)}.`);
  };

  const skip = async () => {
    if (saving) return;
    setSaving(true);
    const result = await skipChoreOccurrence(chore.id);
    setSaving(false);
    if (!result.ok) {
      setError(describeActionFailure(result));
      return;
    }
    onSaved(`Skipped "${chore.title}" (due ${friendlyChoreDate(current)}). Next due ${friendlyChoreDate(result.nextDueDate)}.`);
  };

  const pick = (iso: string) => {
    setDate(iso);
    setError('');
  };

  return (
    <div className="dp-stack" style={panelStyle} role="group" aria-label={`Change due date for ${chore.title}`}>
      <strong style={{ fontSize: '0.86rem' }}>Change due date</strong>
      <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
        Currently due {friendlyChoreDate(current)}
        {chore.payload.rescheduledFrom ? ` (moved from ${friendlyChoreDate(chore.payload.rescheduledFrom)})` : ''}
        {snoozed ? ` · snoozed to ${friendlyChoreDate(snoozed)}; saving a new date replaces the snooze` : ''}
      </span>
      <div className="dp-chore-form-grid">
        <label className="dp-chore-field">
          <span>New due date</span>
          <input type="date" className="dp-input" value={date} onChange={e => pick(e.target.value)} />
        </label>
      </div>
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => pick(today)}>Today</button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => pick(addDaysIso(today, 1))}>Tomorrow</button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => pick(addDaysIso(today, 7))}>In a week</button>
        {chore.payload.rescheduledFrom && (
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => pick(chore.payload.rescheduledFrom!)}>Back to regular date</button>
        )}
      </div>
      {calendarMode ? (
        <fieldset className="dp-stack" style={{ gap: 6, border: 'none', padding: 0, margin: 0, fontSize: '0.82rem' }}>
          <legend className="dp-muted" style={{ fontSize: '0.8rem', padding: 0 }}>Apply to</legend>
          <label className="dp-row" style={{ gap: 6, cursor: 'pointer', alignItems: 'flex-start' }}>
            <input type="radio" name={`scope-${chore.id}`} checked={scope === 'occurrence'} onChange={() => setScope('occurrence')} />
            <span>Only this occurrence. Later ones stay on the regular schedule ({friendlyChoreDate(regular)} cadence).</span>
          </label>
          <label className="dp-row" style={{ gap: 6, cursor: 'pointer', alignItems: 'flex-start' }}>
            <input type="radio" name={`scope-${chore.id}`} checked={scope === 'series'} onChange={() => setScope('series')} />
            <span>This and all future occurrences. The whole schedule continues from the new date. Past completions are kept as they are.</span>
          </label>
        </fieldset>
      ) : (
        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
          This chore repeats from the day it is actually done, so the next one is always counted from your completion date.
        </span>
      )}
      <p className="dp-muted" role="status" style={{ margin: 0, fontSize: '0.8rem' }}>
        {!planned.ok
          ? describeChoreRefusal(planned.reason)
          : `Due ${friendlyChoreDate(date)}${date < today ? ' (in the past, so it shows as overdue)' : ''}.${following ? ` If done that day, the next one is due ${friendlyChoreDate(following)}.` : ''}`}
      </p>
      {error && <p role="alert" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--dp-danger)' }}>{error}</p>}
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" disabled={!planned.ok || saving} onClick={() => void save()}>
          Save due date
        </button>
        <button type="button" className="dp-btn dp-btn-sm" onClick={onCancel}>Cancel</button>
        {!confirmSkip ? (
          <button type="button" className="dp-btn dp-btn-sm dp-btn-ghost" onClick={() => setConfirmSkip(true)}>
            Skip this occurrence…
          </button>
        ) : (
          <span className="dp-row" style={{ gap: 6, fontSize: '0.8rem', flexWrap: 'wrap' }}>
            <span>Skip without recording it as done? Next due becomes {friendlyChoreDate(skipTo)}.</span>
            <button type="button" className="dp-btn dp-btn-sm dp-btn-danger" disabled={saving} onClick={() => void skip()}>Skip</button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirmSkip(false)}>Keep</button>
          </span>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// History

type HistoryRow =
  | { kind: 'completion'; sortKey: string; entry: ChorePayload['completions'][number] }
  | { kind: 'skip'; sortKey: string; entry: NonNullable<ChorePayload['skippedOccurrences']>[number] }
  | { kind: 'reschedule'; sortKey: string; entry: NonNullable<ChorePayload['rescheduleLog']>[number] };

export interface ChoreHistoryPanelProps {
  chore: LifeRecord<ChorePayload>;
  today: string;
  onSaved: (message: string) => void;
}

const HISTORY_PAGE = 20;

export const ChoreHistoryPanel: React.FC<ChoreHistoryPanelProps> = ({ chore, today, onSaved }) => {
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const rows = useMemo<HistoryRow[]>(() => {
    const list: HistoryRow[] = [
      ...sortCompletions(chore.payload.completions ?? []).map(entry => ({ kind: 'completion' as const, sortKey: `${entry.completedDate}T${entry.completedTime || '12:00'}`, entry })),
      ...(chore.payload.skippedOccurrences ?? []).map(entry => ({ kind: 'skip' as const, sortKey: `${localDateOf(entry.skippedAt) ?? entry.scheduledDueDate}T${entry.skippedAt.slice(11, 16)}`, entry })),
      ...(chore.payload.rescheduleLog ?? []).map(entry => ({ kind: 'reschedule' as const, sortKey: `${localDateOf(entry.at) ?? ''}T${entry.at.slice(11, 16)}`, entry })),
    ];
    return list.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  }, [chore.payload.completions, chore.payload.skippedOccurrences, chore.payload.rescheduleLog]);

  const run = async (action: () => Promise<ChoreActionResult>, message: (r: Extract<ChoreActionResult, { ok: true }>) => string) => {
    if (busy) return;
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(describeActionFailure(result));
      return;
    }
    setError('');
    setEditingId(null);
    setConfirmDeleteId(null);
    onSaved(message(result));
  };

  if (rows.length === 0) {
    return (
      <div className="dp-stack" style={panelStyle}>
        <strong style={{ fontSize: '0.86rem' }}>History</strong>
        <span className="dp-muted" style={{ fontSize: '0.8rem' }}>No completions yet. Use “Done on another date” to record past work.</span>
      </div>
    );
  }

  return (
    <div className="dp-stack" style={panelStyle} role="group" aria-label={`History for ${chore.title}`}>
      <strong style={{ fontSize: '0.86rem' }}>History ({(chore.payload.completions ?? []).length} completions)</strong>
      {error && <p role="alert" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--dp-danger)' }}>{error}</p>}
      <ul className="dp-stack" style={{ gap: 6, listStyle: 'none', margin: 0, padding: 0 }}>
        {rows.slice(0, limit).map(row => {
          if (row.kind === 'skip') {
            return (
              <li key={`s-${row.entry.id}`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
                Skipped the occurrence due {friendlyChoreDate(row.entry.scheduledDueDate)} → next due {friendlyChoreDate(row.entry.nextDueDate)}
              </li>
            );
          }
          if (row.kind === 'reschedule') {
            return (
              <li key={`r-${row.entry.id}`} className="dp-muted" style={{ fontSize: '0.8rem' }}>
                Due date changed {friendlyChoreDate(row.entry.from)} → {friendlyChoreDate(row.entry.to)} ({row.entry.scope === 'occurrence' ? 'this occurrence' : 'schedule'}) on {friendlyChoreDate(localDateOf(row.entry.at))}
              </li>
            );
          }
          const e = row.entry;
          const enteredOn = localDateOf(e.recordedAt);
          const enteredLater = enteredOn && enteredOn !== e.completedDate;
          return (
            <li key={`c-${e.id}`} className="dp-stack" style={{ gap: 4, fontSize: '0.82rem', borderTop: '1px dotted var(--dp-border)', paddingTop: 6 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span>
                  <strong>Done {friendlyChoreDate(e.completedDate)}{e.completedTime ? ` at ${e.completedTime}` : ''}</strong>
                  {e.scheduledDueDate ? ` · due ${friendlyChoreDate(e.scheduledDueDate)}` : ''} · {describeCompletionTiming(e)}
                  {e.minutesSpent ? ` · ${e.minutesSpent} min` : ''}
                  {e.distracted ? ' · distracted' : ''}
                </span>
                <span className="dp-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    aria-label={`Correct the date of the completion on ${e.completedDate}`}
                    onClick={() => {
                      setEditingId(editingId === e.id ? null : e.id);
                      setEditDate(e.completedDate);
                      setEditTime(e.completedTime ?? '');
                      setConfirmDeleteId(null);
                      setError('');
                    }}
                  >
                    Correct date
                  </button>
                  {confirmDeleteId === e.id ? (
                    <>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm dp-btn-danger"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => removeChoreCompletion(chore.id, e.id),
                            r => `Removed the completion on ${friendlyChoreDate(e.completedDate)}${r.suppliesRestored ? ` and returned ${r.suppliesRestored} supply to Pantry` : ''}. Next due ${friendlyChoreDate(r.nextDueDate)}.`
                          )
                        }
                      >
                        Delete
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm" onClick={() => setConfirmDeleteId(null)}>Keep</button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm dp-btn-ghost"
                      aria-label={`Delete the completion on ${e.completedDate}`}
                      onClick={() => {
                        setConfirmDeleteId(e.id);
                        setEditingId(null);
                      }}
                    >
                      Delete…
                    </button>
                  )}
                </span>
              </div>
              {(enteredLater || e.notes || (e.supplyUsage ?? []).length > 0) && (
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  {enteredLater ? `Entered on ${friendlyChoreDate(enteredOn)}` : ''}
                  {enteredLater && (e.notes || e.supplyUsage?.length) ? ' · ' : ''}
                  {e.supplyUsage?.length ? `Used ${e.supplyUsage.map(u => `${u.title} ×${u.quantity}`).join(', ')}` : ''}
                  {e.supplyUsage?.length && e.notes ? ' · ' : ''}
                  {e.notes ?? ''}
                </span>
              )}
              {confirmDeleteId === e.id && (
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Deleting removes this completion{e.supplyUsage?.length ? ' and returns the supplies it used' : ''}. You can undo it from the notice that follows.
                </span>
              )}
              {editingId === e.id && (
                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <label className="dp-chore-field">
                    <span>Actual date</span>
                    <input type="date" className="dp-input" max={today} value={editDate} onChange={ev => setEditDate(ev.target.value)} />
                  </label>
                  <label className="dp-chore-field">
                    <span>Time (optional)</span>
                    <input type="time" className="dp-input" value={editTime} onChange={ev => setEditTime(ev.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    style={{ alignSelf: 'flex-end' }}
                    disabled={busy || !isValidIsoDate(editDate)}
                    onClick={() =>
                      void run(
                        () => correctChoreCompletion(chore.id, e.id, editDate, editTime || null),
                        r => `Corrected the completion to ${friendlyChoreDate(editDate)}. Next due ${friendlyChoreDate(r.nextDueDate)}.`
                      )
                    }
                  >
                    Save correction
                  </button>
                  <button type="button" className="dp-btn dp-btn-sm" style={{ alignSelf: 'flex-end' }} onClick={() => setEditingId(null)}>Cancel</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > limit && (
        <button type="button" className="dp-btn dp-btn-sm" onClick={() => setLimit(l => l + HISTORY_PAGE * 5)}>
          Show older entries ({rows.length - limit} more)
        </button>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------------------------------------
// Prompt 2.4-F1: Custom one-time snooze & "Snooze until..." exact date selector

export interface ChoreSnoozePanelProps {
  chore: LifeRecord<ChorePayload>;
  today: string;
  globalPrefs?: Partial<Pick<ModuleCustomizationPrefs, 'defaultChoreSnoozeValue' | 'defaultChoreSnoozeUnit'>>;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

export const ChoreSnoozePanel: React.FC<ChoreSnoozePanelProps> = ({ chore, today, globalPrefs, onSaved, onCancel }) => {
  const effective = useMemo(() => resolveEffectiveChoreSnooze(chore.payload, globalPrefs), [chore.payload, globalPrefs]);
  const globalDefault = useMemo(() => resolveGlobalChoreSnooze(globalPrefs), [globalPrefs]);
  const currentDue = effectiveChoreDueDate(chore.payload);
  const activeSnooze = chore.payload.snoozedUntil && chore.payload.snoozedUntil > chore.payload.nextDueDate
    ? chore.payload.snoozedUntil
    : null;

  const [tab, setTab] = useState<'duration' | 'until'>('duration');
  const [value, setValue] = useState<number>(effective.value);
  const [unit, setUnit] = useState<ChoreIntervalUnit>(effective.unit);
  const [valueValid, setValueValid] = useState(true);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [untilDate, setUntilDate] = useState<string>(() => addDaysIso(currentDue > today ? currentDue : today, 1));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => {
    if (tab === 'until') {
      return planChoreSnooze(chore.payload, { mode: 'until', today, untilDate });
    }
    if (!valueValid) return { ok: false as const, reason: 'invalid_interval' as const };
    return planChoreSnooze(chore.payload, { mode: 'custom', today, value, unit, saveAsDefault });
  }, [tab, chore.payload, today, untilDate, value, unit, valueValid, saveAsDefault]);

  const apply = async () => {
    if (!preview.ok || saving) return;
    setSaving(true);
    setError('');
    const res = tab === 'until'
      ? await snoozeChore(chore.id, { mode: 'until', untilDate })
      : await snoozeChore(chore.id, { mode: 'custom', value, unit, saveAsDefault });
    setSaving(false);
    if (!res.ok) {
      setError(describeActionFailure(res));
      return;
    }
    const savedNote = tab === 'duration' && saveAsDefault
      ? ` (saved ${formatChoreDuration(value, unit)} as this chore's default snooze)`
      : '';
    onSaved(`Snoozed "${chore.title}" until ${friendlyChoreDate(res.snoozedUntil)}${savedNote}. Permanent schedule unchanged (${formatChoreCadence(chore.payload)}).`);
  };

  const clear = async () => {
    if (saving) return;
    setSaving(true);
    const res = await snoozeChore(chore.id, { mode: 'clear' });
    setSaving(false);
    if (!res.ok) {
      setError(describeActionFailure(res));
      return;
    }
    onSaved(`Cleared snooze for "${chore.title}". Due ${friendlyChoreDate(res.nextDueDate)}.`);
  };

  return (
    <div className="dp-stack" style={panelStyle} role="group" aria-label={`Snooze ${chore.title}`} data-testid={`chore-snooze-panel-${chore.id}`}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
        <strong style={{ fontSize: '0.86rem' }}>Snooze &ldquo;{chore.title}&rdquo;</strong>
        <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
          {effective.source === 'custom'
            ? `Custom default: ${formatChoreDuration(effective.value, effective.unit)}`
            : `Following global default (${formatChoreDuration(globalDefault.value, globalDefault.unit)})`}
        </span>
      </div>
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="Snooze options">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'duration'}
          className={`dp-btn dp-btn-sm ${tab === 'duration' ? 'dp-btn-primary' : ''}`}
          onClick={() => { setTab('duration'); setError(''); }}
        >
          Custom duration
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'until'}
          className={`dp-btn dp-btn-sm ${tab === 'until' ? 'dp-btn-primary' : ''}`}
          onClick={() => { setTab('until'); setError(''); }}
        >
          Snooze until…
        </button>
      </div>

      {tab === 'duration' ? (
        <div className="dp-stack" style={{ gap: 8 }}>
          <div className="dp-chore-form-grid">
            <IntegerInput
              className="dp-chore-field"
              label="Snooze for"
              min={1}
              max={CHORE_INTERVAL_MAX[unit]}
              value={value}
              onCommit={(v) => { if (v !== null) { setValue(v); setError(''); } }}
              onValidityChange={setValueValid}
            />
            <label className="dp-chore-field">
              <span>Snooze unit</span>
              <select
                aria-label="Custom snooze unit"
                className="dp-select"
                value={unit}
                onChange={(e) => {
                  const nextUnit = e.target.value as ChoreIntervalUnit;
                  setUnit(nextUnit);
                  const max = CHORE_INTERVAL_MAX[nextUnit];
                  if (value > max) setValue(max);
                  setError('');
                }}
              >
                <option value="days">{value === 1 ? 'Day' : 'Days'}</option>
                <option value="weeks">{value === 1 ? 'Week' : 'Weeks'}</option>
                <option value="months">{value === 1 ? 'Month' : 'Months'}</option>
                <option value="years">{value === 1 ? 'Year' : 'Years'}</option>
              </select>
            </label>
          </div>
          <label className="dp-row" style={{ gap: 6, fontSize: '0.82rem', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={saveAsDefault}
              onChange={(e) => setSaveAsDefault(e.target.checked)}
            />
            <span>Save {formatChoreDuration(value, unit)} as this chore&rsquo;s default snooze</span>
          </label>
        </div>
      ) : (
        <div className="dp-chore-form-grid">
          <label className="dp-chore-field">
            <span>Snooze until date</span>
            <input
              type="date"
              className="dp-input"
              min={today}
              value={untilDate}
              onChange={(e) => { setUntilDate(e.target.value); setError(''); }}
            />
          </label>
        </div>
      )}

      <p className="dp-muted" role="status" style={{ margin: 0, fontSize: '0.8rem' }}>
        {preview.ok
          ? `Temporary due date becomes ${friendlyChoreDate(preview.snoozedUntil)}. Regular repeat (${formatChoreCadence(chore.payload)}) stays unchanged.`
          : describeChoreRefusal(preview.reason)}
      </p>
      {activeSnooze && (
        <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
          Currently snoozed until {friendlyChoreDate(activeSnooze)} (regular due {friendlyChoreDate(chore.payload.nextDueDate)}).
        </span>
      )}
      {error && <p role="alert" style={{ margin: 0, fontSize: '0.8rem', color: 'var(--dp-danger)' }}>{error}</p>}
      <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" disabled={!preview.ok || saving} onClick={() => void apply()}>
          {tab === 'until' ? 'Snooze until date' : `Snooze ${formatChoreDuration(value, unit)}`}
        </button>
        {activeSnooze && (
          <button type="button" className="dp-btn dp-btn-sm" disabled={saving} onClick={() => void clear()}>
            Clear snooze
          </button>
        )}
        <button type="button" className="dp-btn dp-btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
};
