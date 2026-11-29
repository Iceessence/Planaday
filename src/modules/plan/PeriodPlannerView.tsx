import React, { useMemo, useState } from 'react';
import { Calendar, Check, ExternalLink, Eye, Plus, Sparkles, Target } from 'lucide-react';
import { SafeTextarea } from '../../components/Common/SafeTextEditor';
import { scopeKey, withScopedRecords } from '../../components/Common/viewSafety';
import { PeriodNavToolbar } from '../../components/Common/PeriodNavToolbar';
import { useApp, type PlannerPeriod } from '../../core/AppContext';
import { ListeningStatsSummary } from '../../components/Common/MusicWidget';
import { canonicalPeriodReflectionId, createIndependentDailyNote } from '../../core/dailyNotes';
import {
  computeDaySnapshot,
  computeMonthSummariesForYear,
  computePeriodSummary,
  getMonthCalendarGrid,
  getWeekDateRange,
} from '../../core/periodSpreads';
import { completeActionAtomically, findFreeTimeGaps, minutesToTime, timeToMinutes } from '../../core/planActions';
import { formatCents } from '../../core/receiptMoney';
import { createRecord, updateRecord } from '../../core/repository';
import { addDaysIso, formatDateLocalized } from '../../core/temporal';
import type {
  GoalPayload,
  LifeRecord,
  NotePayload,
  TaskPayload,
} from '../../core/types';

function shiftPlannerDate(dateIso: string, period: PlannerPeriod, dir: -1 | 1): string {
  if (period === 'week' || period === 'agenda') return addDaysIso(dateIso, 7 * dir);
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + (period === 'year' ? 12 : 1) * dir, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

function moodToColor(mood?: string): string {
  if (!mood) return 'transparent';
  if (mood === 'Great') return '#3e7a5d';
  if (mood === 'Good') return '#76a882';
  if (mood === 'Okay') return '#d4b46a';
  if (mood === 'Low') return '#d4845a';
  return '#b5453a';
}

export const PeriodPlannerView: React.FC = () => {
  const {
    settings,
    patchSettings,
    records,
    activeDate,
    setActiveDate,
    logicalToday,
    plannerPeriod,
    setPlannerPeriod,
    openPeriodSpread,
    setActiveView,
    setSelectedNoteId,
    setInspectedRecordId,
    openEventInCalendar,
    pushToast,
  } = useApp();

  const [selectedDayDetailIso, setSelectedDayDetailIso] = useState<string | null>(activeDate);
  const [quickAddDate, setQuickAddDate] = useState(activeDate);
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickPeriodNoteTitle, setQuickPeriodNoteTitle] = useState('');
  const [monthFilter, setMonthFilter] = useState<'all' | 'events' | 'tasks' | 'chores' | 'notes'>('all');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

  const visibleCalendarIds = useMemo(
    () => new Set((settings.calendars ?? []).filter((c) => c.visible).map((c) => c.id)),
    [settings.calendars]
  );

  // Period Boundaries & Canonical Keys
  const weekRange = useMemo(
    () => getWeekDateRange(activeDate, settings.weekStartsOn, settings.showWeekends),
    [activeDate, settings.weekStartsOn, settings.showWeekends]
  );
  const monthGrid = useMemo(
    () => getMonthCalendarGrid(activeDate, settings.weekStartsOn),
    [activeDate, settings.weekStartsOn]
  );
  const yearNum = Number(activeDate.slice(0, 4)) || Number(logicalToday.slice(0, 4)) || 2026;

  const periodKey =
    plannerPeriod === 'week' || plannerPeriod === 'agenda'
      ? weekRange.periodKey
      : plannerPeriod === 'month'
        ? monthGrid.periodKey
        : `year:${String(yearNum).padStart(4, '0')}`;

  // De-duplicated KPI Summaries (Monthly strictly excludes neighboring-month padding cells!)
  const datesInSummaryScope =
    plannerPeriod === 'week' || plannerPeriod === 'agenda'
      ? weekRange.all7Dates
      : plannerPeriod === 'month'
        ? monthGrid.monthDates
        : [];

  const periodSummary = useMemo(
    () => computePeriodSummary(datesInSummaryScope, records, { visibleCalendarIds, logicalToday }),
    [datesInSummaryScope, records, visibleCalendarIds, logicalToday]
  );

  // Lazy Year Summary (O(N) single pass, NEVER mounts 365 Daily Spreads!)
  const yearSummary = useMemo(
    () =>
      plannerPeriod === 'year'
        ? computeMonthSummariesForYear(yearNum, records, { locale: settings.locale, visibleCalendarIds })
        : null,
    [plannerPeriod, yearNum, records, settings.locale, visibleCalendarIds]
  );

  const weeklyLayout = settings.spreadPreferences?.weeklyLayout ?? 'grid';
  const monthlyLayout = settings.spreadPreferences?.monthlyLayout ?? 'grid';
  const yearlyLayout = settings.spreadPreferences?.yearlyLayout ?? 'months';

  // Period Reflection & Period Priorities (canonical single record per workspace/profile/periodKey)
  const reflectionRec = useMemo(() => {
    const canonId = canonicalPeriodReflectionId(
      settings.activeWorkspaceId,
      settings.activeProfileId === 'all' ? null : settings.activeProfileId,
      periodKey
    );
    return (
      records.find((r) => r.id === canonId) ??
      records.find(
        (r) =>
          r.type === 'period_reflection' &&
          !r.deletedAt &&
          (r.payload as { periodKey?: string } | undefined)?.periodKey === periodKey
      )
    );
  }, [records, settings.activeWorkspaceId, settings.activeProfileId, periodKey]);

  const reflectionText = String((reflectionRec?.payload as { notes?: string } | undefined)?.notes ?? '');
  const periodPrioritiesText = String((reflectionRec?.payload as { priorities?: string } | undefined)?.priorities ?? '');

  const savePeriodField = async (field: 'notes' | 'priorities', val: string) => {
    await withScopedRecords(settings, 'period_reflection', async (fresh) => {
      const ownerProfileId = settings.activeProfileId === 'all' ? null : settings.activeProfileId;
      const canonId = canonicalPeriodReflectionId(settings.activeWorkspaceId, ownerProfileId, periodKey);
      const existing =
        fresh.find((r) => r.id === canonId) ??
        fresh.find((r) => (r.payload as { periodKey?: string }).periodKey === periodKey);
      if (existing) {
        await updateRecord(existing.id, (c) => ({ ...c, payload: { ...c.payload, [field]: val } }), { skipUndo: true });
      } else {
        await createRecord(
          'period_reflection',
          `Period Overview ${periodKey}`,
          { periodKey, [field]: val },
          { id: canonId, workspaceId: settings.activeWorkspaceId, ownerProfileId },
          { skipUndo: true }
        );
      }
    });
  };

  // Canonical Period-Scoped Notes (`periodKey === 'week:...' | 'month:...' | 'year:...'`)
  const periodNotes = useMemo(
    () =>
      (records.filter(
        (r): r is LifeRecord<NotePayload> =>
          r.type === 'note' && !r.deletedAt && r.payload.periodKey === periodKey
      ) as Array<LifeRecord<NotePayload>>).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [records, periodKey]
  );

  // Active Goals
  const goals = useMemo(
    () => (records.filter((r) => r.type === 'goal' && !r.deletedAt) as Array<LifeRecord<GoalPayload>>),
    [records]
  );

  // Lazy Day Detail Snapshots for Week / Agenda / Selected Month or Year Day
  const weekSnapshots = useMemo(() => {
    if (plannerPeriod !== 'week') return new Map<string, ReturnType<typeof computeDaySnapshot>>();
    return new Map(
      weekRange.visibleDates.map((d) => [d, computeDaySnapshot(d, records, { visibleCalendarIds, logicalToday })])
    );
  }, [plannerPeriod, weekRange.visibleDates, records, visibleCalendarIds, logicalToday]);

  const monthCellSnapshots = useMemo(() => {
    if (plannerPeriod !== 'month') return new Map<string, ReturnType<typeof computeDaySnapshot>>();
    return new Map(
      monthGrid.cells.map((c) => [c.iso, computeDaySnapshot(c.iso, records, { visibleCalendarIds, logicalToday })])
    );
  }, [plannerPeriod, monthGrid.cells, records, visibleCalendarIds, logicalToday]);

  const selectedDaySnapshot = useMemo(
    () =>
      selectedDayDetailIso
        ? computeDaySnapshot(selectedDayDetailIso, records, { visibleCalendarIds, logicalToday })
        : null,
    [selectedDayDetailIso, records, visibleCalendarIds, logicalToday]
  );

  const handleQuickAddPeriodTask = async (e: React.FormEvent, dateIso: string) => {
    e.preventDefault();
    if (!quickTaskTitle.trim()) return;
    await createRecord<TaskPayload>(
      'task',
      quickTaskTitle.trim(),
      { subtasks: [], boardColumn: 'next' },
      { doDate: dateIso, category: 'Planned' },
      { undoLabel: `Added task "${quickTaskTitle.trim()}" on ${dateIso}` }
    );
    setQuickTaskTitle('');
    pushToast(`Added task for ${dateIso}`, { canUndo: true });
  };

  const handleCreatePeriodNote = async () => {
    const title = quickPeriodNoteTitle.trim() || `${plannerPeriod.toUpperCase()} Note (${periodKey})`;
    const anchorDate = plannerPeriod === 'week' ? weekRange.startIso : plannerPeriod === 'month' ? monthGrid.monthStartIso : `${yearNum}-01-01`;
    const created = await createIndependentDailyNote(
      anchorDate,
      title,
      {
        periodKey,
        workspaceId: settings.activeWorkspaceId,
        ownerProfileId: settings.activeProfileId === 'all' ? null : settings.activeProfileId,
      },
      ''
    );
    setQuickPeriodNoteTitle('');
    pushToast(`Created ${plannerPeriod} note "${title}"`, { canUndo: true });
    setSelectedNoteId(created.id);
    setActiveView('notes');
  };

  const handleMoveTaskToDate = async (taskId: string, targetDate: string) => {
    await updateRecord<TaskPayload>(
      taskId,
      (cur) => ({ ...cur, doDate: targetDate }),
      { undoLabel: `Moved task to ${targetDate}` }
    );
    pushToast(`Moved task to ${targetDate}`, { canUndo: true });
  };

  return (
    <div className="dp-paper-sheet dp-stack dp-spread-container" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)', gap: 14 }}>
      {/* Unified Interconnected Period Toolbar */}
      <PeriodNavToolbar
        activePeriod={plannerPeriod === 'agenda' ? 'week' : plannerPeriod}
        onShift={(dir) => setActiveDate(shiftPlannerDate(activeDate, plannerPeriod, dir))}
        extraRight={
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <ListeningStatsSummary
              days={plannerPeriod === 'year' ? 365 : plannerPeriod === 'month' ? 30 : 7}
              label={plannerPeriod === 'year' ? 'Year Listening' : plannerPeriod === 'month' ? 'Month Listening' : 'Week Listening'}
            />
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${plannerPeriod === 'agenda' ? 'dp-btn-primary' : ''}`}
              onClick={() => setPlannerPeriod(plannerPeriod === 'agenda' ? 'week' : 'agenda')}
            >
              30d Agenda
            </button>
            {plannerPeriod === 'week' && (
              <>
                <select
                  aria-label="Weekly layout"
                  className="dp-select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }}
                  value={weeklyLayout}
                  onChange={(e) =>
                    void patchSettings({
                      spreadPreferences: { ...(settings.spreadPreferences ?? {}), weeklyLayout: e.target.value as 'grid' | 'cards' | 'agenda' },
                    })
                  }
                >
                  <option value="grid">7-Day Columns</option>
                  <option value="cards">Daily Cards</option>
                  <option value="agenda">Weekly Agenda</option>
                </select>
                <label className="dp-row" style={{ fontSize: '0.8rem', gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={settings.showWeekends}
                    onChange={(e) => void patchSettings({ showWeekends: e.target.checked })}
                  />
                  <span>Weekends</span>
                </label>
              </>
            )}
            {plannerPeriod === 'month' && (
              <select
                aria-label="Monthly layout"
                className="dp-select"
                style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }}
                value={monthlyLayout}
                onChange={(e) =>
                  void patchSettings({
                    spreadPreferences: { ...(settings.spreadPreferences ?? {}), monthlyLayout: e.target.value as 'grid' | 'split' | 'agenda' },
                  })
                }
              >
                <option value="grid">Month Grid + Drawer</option>
                <option value="split">Split Grid & Day Panel</option>
                <option value="agenda">Monthly Agenda List</option>
              </select>
            )}
            {plannerPeriod === 'year' && (
              <select
                aria-label="Yearly subview"
                className="dp-select"
                style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }}
                value={yearlyLayout}
                onChange={(e) =>
                  void patchSettings({
                    spreadPreferences: { ...(settings.spreadPreferences ?? {}), yearlyLayout: e.target.value as 'months' | 'pixels' | 'milestones' },
                  })
                }
              >
                <option value="months">12-Month Overview</option>
                <option value="pixels">Year in Pixels (365/366)</option>
                <option value="milestones">Goals & Milestones</option>
              </select>
            )}
          </div>
        }
      />

      {/* Accurate De-Duplicated Period KPI Summary Bar (Week & Month) */}
      {(plannerPeriod === 'week' || plannerPeriod === 'month') && (
        <div className="dp-kpi-grid" style={{ marginBottom: 0 }}>
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
            <span className="dp-muted" style={{ fontSize: '0.75rem' }}>Tasks ({plannerPeriod === 'month' ? 'this month only' : 'this week'})</span>
            <strong style={{ fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>
              {periodSummary.completedTasksCount} / {periodSummary.uniqueTasksCount} done
            </strong>
          </div>
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
            <span className="dp-muted" style={{ fontSize: '0.75rem' }}>Events & Planned</span>
            <strong style={{ fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>
              {periodSummary.uniqueEventsCount} events · {(periodSummary.plannedMinutes / 60).toFixed(1)}h
            </strong>
          </div>
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
            <span className="dp-muted" style={{ fontSize: '0.75rem' }}>Chores & Habits</span>
            <strong style={{ fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>
              {periodSummary.choresCompletedCount} chores · {periodSummary.habitsDoneLogs} habits
            </strong>
          </div>
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 2 }}>
            <span className="dp-muted" style={{ fontSize: '0.75rem' }}>Notes & Spending</span>
            <strong style={{ fontSize: '1.1rem', fontVariantNumeric: 'tabular-nums' }}>
              {periodSummary.notesCount} notes · {formatCents(periodSummary.expenseCents, settings.defaultCurrency)}
            </strong>
          </div>
        </div>
      )}

      {/* Quick Inline Task Creation for Active Period */}
      {plannerPeriod !== 'year' && (
        <form className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }} onSubmit={(e) => void handleQuickAddPeriodTask(e, quickAddDate)}>
          <input
            type="date"
            aria-label="Target date for new task"
            className="dp-input"
            style={{ width: 'auto', padding: '5px 8px', fontSize: '0.82rem' }}
            value={quickAddDate}
            onChange={(e) => e.target.value && setQuickAddDate(e.target.value)}
          />
          <input
            type="text"
            className="dp-input"
            style={{ flex: '1 1 220px', fontSize: '0.84rem' }}
            placeholder={`Quick add task into ${plannerPeriod} (${quickAddDate})…`}
            value={quickTaskTitle}
            onChange={(e) => setQuickTaskTitle(e.target.value)}
          />
          <button type="submit" className="dp-btn dp-btn-sm dp-btn-primary">
            <Plus size={14} /> Add Task
          </button>
        </form>
      )}

      {/* ================= WEEKLY SPREAD ================= */}
      {plannerPeriod === 'week' && (
        <div className="dp-stack" style={{ gap: 12 }}>
          {weeklyLayout === 'agenda' ? (
            <div className="dp-stack" style={{ gap: 8 }}>
              {weekRange.visibleDates.map((d) => {
                const snap = weekSnapshots.get(d)!;
                return (
                  <div key={d} className="dp-card dp-stack" style={{ padding: 12, gap: 6, borderColor: d === logicalToday ? 'var(--dp-accent)' : undefined }}>
                    <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: 0, fontWeight: 700 }} onClick={() => openPeriodSpread('day', d)}>
                        {formatDateLocalized(d, settings.locale, { weekday: 'long', month: 'short', day: 'numeric' })} → Open Day
                      </button>
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                        {snap.events.length} events · {snap.tasksDo.length} tasks · {snap.choresDue.length} chores · {snap.independentNotes.length} notes
                      </span>
                    </div>
                    <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {snap.events.map((ev) => (
                        <button key={ev.id} type="button" className="dp-pill" onClick={() => openEventInCalendar(ev.id, d)}>
                          {ev.payload.emoji || '📌'} {ev.title} ({ev.payload.allDay ? 'All day' : ev.payload.startTime})
                        </button>
                      ))}
                      {snap.tasksDo.map((t) => (
                        <button key={t.id} type="button" className="dp-pill" onClick={() => setInspectedRecordId(t.id)}>
                          {t.status === 'done' ? '✓' : '○'} {t.title}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="dp-week-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: weeklyLayout === 'cards' ? 'repeat(auto-fit, minmax(240px, 1fr))' : `repeat(${weekRange.visibleDates.length}, minmax(150px, 1fr))`,
                gap: 8,
                overflowX: 'auto',
              }}
            >
              {weekRange.visibleDates.map((d) => {
                const snap = weekSnapshots.get(d)!;
                const gaps = findFreeTimeGaps(
                  snap.events
                    .filter((e) => !e.payload.allDay && e.payload.startTime)
                    .map((e) => ({ startMin: timeToMinutes(e.payload.startTime!), endMin: timeToMinutes(e.payload.endTime || '10:00') }))
                );
                const freeHrs = (gaps.reduce((s, g) => s + g.durationMin, 0) / 60).toFixed(1);
                return (
                  <div
                    key={d}
                    className="dp-card dp-stack"
                    style={{
                      padding: 10,
                      gap: 7,
                      borderColor: d === logicalToday ? 'var(--dp-accent)' : d === activeDate ? 'var(--dp-accent-2)' : undefined,
                      background: d === logicalToday ? 'color-mix(in oklch, var(--dp-highlight) 35%, var(--dp-paper))' : undefined,
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragTaskId) {
                        void handleMoveTaskToDate(dragTaskId, d);
                        setDragTaskId(null);
                      }
                    }}
                  >
                    <div className="dp-between" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="dp-btn dp-btn-ghost dp-btn-sm"
                        style={{ padding: 0, fontWeight: 700, textAlign: 'start' }}
                        title={`Open Daily Spread for ${d}`}
                        onClick={() => openPeriodSpread('day', d)}
                      >
                        {formatDateLocalized(d, settings.locale, { weekday: 'short', day: 'numeric' })}
                      </button>
                      <span className="dp-muted" style={{ fontSize: '0.72rem' }}>{freeHrs}h free</span>
                    </div>

                    {snap.diary?.payload.mood && (
                      <span className="dp-pill" style={{ alignSelf: 'flex-start', fontSize: '0.7rem' }}>
                        Mood: {snap.diary.payload.mood}
                      </span>
                    )}

                    {/* Events */}
                    {snap.events.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        className="dp-pill"
                        style={{ justifyContent: 'flex-start', textAlign: 'start', borderInlineStart: `3px solid ${ev.color || 'var(--dp-accent)'}` }}
                        onClick={() => openEventInCalendar(ev.id, d)}
                      >
                        {ev.payload.emoji || ''} {ev.title}
                      </button>
                    ))}

                    {/* Tasks (draggable between week columns + 1-click complete!) */}
                    {snap.tasksDo.map((t) => (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={() => setDragTaskId(t.id)}
                        className="dp-row"
                        style={{
                          gap: 5,
                          fontSize: '0.78rem',
                          padding: '3px 6px',
                          borderRadius: 6,
                          border: '1px solid var(--dp-border)',
                          background: 'var(--dp-surface-2)',
                          cursor: 'grab',
                        }}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Complete task ${t.title}`}
                          checked={t.status === 'done'}
                          onChange={() => void completeActionAtomically(t.id, { completedDateIso: d })}
                        />
                        <button
                          type="button"
                          className="dp-btn dp-btn-ghost dp-btn-sm"
                          style={{ padding: 0, textAlign: 'start', justifyContent: 'flex-start', flex: 1, textDecoration: t.status === 'done' ? 'line-through' : undefined }}
                          onClick={() => setInspectedRecordId(t.id)}
                        >
                          {t.title}
                        </button>
                      </div>
                    ))}

                    {/* Chores due */}
                    {snap.choresDue.map((c) => (
                      <div key={c.id} className="dp-row" style={{ gap: 4, fontSize: '0.74rem', color: 'var(--dp-muted)' }}>
                        <Sparkles size={12} /> <span>{c.title}</span>
                      </div>
                    ))}

                    {/* Meals & Independent Notes summary */}
                    {snap.meals.length > 0 && (
                      <div className="dp-muted" style={{ fontSize: '0.74rem', borderTop: '1px dashed var(--dp-border)', paddingTop: 4 }}>
                        🍽️ {snap.meals.map((m) => m.title).join(', ')}
                      </div>
                    )}
                    {snap.independentNotes.length > 0 && (
                      <button type="button" className="dp-muted dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: 0, fontSize: '0.74rem', justifyContent: 'flex-start' }} onClick={() => openPeriodSpread('day', d)}>
                        📝 {snap.independentNotes.length} daily note{snap.independentNotes.length === 1 ? '' : 's'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================= MONTHLY SPREAD ================= */}
      {plannerPeriod === 'month' && (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['all', 'All Layers'],
                ['events', 'Events Only'],
                ['tasks', 'Tasks Only'],
                ['chores', 'Chores Only'],
                ['notes', 'Notes Only'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`dp-chip ${monthFilter === k ? 'active' : ''}`}
                onClick={() => setMonthFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          {monthlyLayout === 'agenda' ? (
            <div className="dp-stack" style={{ gap: 6 }}>
              {monthGrid.monthDates.map((iso) => {
                const snap = monthCellSnapshots.get(iso);
                if (!snap || (!snap.events.length && !snap.tasksDo.length && !snap.choresDue.length && !snap.independentNotes.length)) return null;
                return (
                  <div key={iso} className="dp-card dp-between" style={{ padding: 10, gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: 0, fontWeight: 700 }} onClick={() => openPeriodSpread('day', iso)}>
                      {formatDateLocalized(iso, settings.locale, { weekday: 'short', month: 'short', day: 'numeric' })} →
                    </button>
                    <div className="dp-row" style={{ gap: 4, flexWrap: 'wrap' }}>
                      {snap.events.map((e) => <span key={e.id} className="dp-pill">{e.payload.emoji || '📌'} {e.title}</span>)}
                      {snap.tasksDo.map((t) => <span key={t.id} className="dp-pill">{t.status === 'done' ? '✓' : '○'} {t.title}</span>)}
                      {snap.choresDue.map((c) => <span key={c.id} className="dp-pill">✨ {c.title}</span>)}
                      {snap.independentNotes.length > 0 && <span className="dp-pill">📝 {snap.independentNotes.length} notes</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: monthlyLayout === 'split' && selectedDaySnapshot ? 'minmax(0, 2fr) minmax(260px, 1fr)' : '1fr', gap: 12 }}>
              <div>
                <div className="dp-month-weekdays">
                  {(settings.weekStartsOn === 1
                    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
                    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                  ).map((wd) => (
                    <div key={wd} className="dp-month-weekday">{wd}</div>
                  ))}
                </div>
                <div className="dp-month-grid" style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0 }}>
                  {monthGrid.cells.map(({ iso, dayNum, inMonth }) => {
                    const snap = monthCellSnapshots.get(iso);
                    const evs = (monthFilter === 'all' || monthFilter === 'events') ? (snap?.events ?? []) : [];
                    const tks = (monthFilter === 'all' || monthFilter === 'tasks') ? (snap?.tasksDo ?? []) : [];
                    const chs = (monthFilter === 'all' || monthFilter === 'chores') ? (snap?.choresDue ?? []) : [];
                    const nts = (monthFilter === 'all' || monthFilter === 'notes') ? (snap?.independentNotes ?? []) : [];
                    const isSelected = selectedDayDetailIso === iso;
                    return (
                      <div
                        key={iso}
                        className={`dp-month-cell ${inMonth ? '' : 'outside'} ${iso === logicalToday ? 'today' : ''}`}
                        aria-label={`${iso}${inMonth ? '' : ' (neighboring month, excluded from monthly stats)'}`}
                        onClick={() => {
                          setActiveDate(iso);
                          setSelectedDayDetailIso(iso);
                          setQuickAddDate(iso);
                        }}
                        style={{
                          cursor: 'pointer',
                          opacity: inMonth ? 1 : 0.36,
                          outline: isSelected ? '2px solid var(--dp-accent)' : undefined,
                        }}
                      >
                        <div className="dp-between" style={{ gap: 4 }}>
                          <strong style={{ fontSize: '0.8rem' }}>{dayNum}</strong>
                          <button
                            type="button"
                            className="dp-icon-btn"
                            style={{ width: 22, height: 22, border: 'none' }}
                            title={`Open Full Daily Spread (${iso})`}
                            aria-label={`Open Daily Spread for ${iso}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openPeriodSpread('day', iso);
                            }}
                          >
                            <ExternalLink size={11} />
                          </button>
                        </div>
                        {evs.slice(0, 2).map((e) => (
                          <div
                            key={e.id}
                            style={{
                              fontSize: '0.7rem',
                              padding: '1px 4px',
                              borderRadius: 4,
                              background: e.color || 'var(--dp-accent)',
                              color: '#fff',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {e.title}
                          </div>
                        ))}
                        {(tks.length > 0 || chs.length > 0 || nts.length > 0) && (
                          <div className="dp-row" style={{ gap: 3, fontSize: '0.66rem', flexWrap: 'wrap' }}>
                            {tks.length > 0 && <span className="dp-pill" style={{ padding: '0 4px' }}>✓{tks.length}</span>}
                            {chs.length > 0 && <span className="dp-pill" style={{ padding: '0 4px' }}>✨{chs.length}</span>}
                            {nts.length > 0 && <span className="dp-pill" style={{ padding: '0 4px' }}>📝{nts.length}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Lazy Expandable Day Detail Drawer (Never mounts 31 full Daily Spreads!) */}
              {selectedDaySnapshot && (
                <aside className="dp-card dp-stack" style={{ padding: 12, gap: 8, background: 'var(--dp-surface-2)' }} aria-label="Selected day details">
                  <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <strong>{formatDateLocalized(selectedDaySnapshot.dateIso, settings.locale, { weekday: 'short', month: 'short', day: 'numeric' })}</strong>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm dp-btn-primary"
                      onClick={() => openPeriodSpread('day', selectedDaySnapshot.dateIso)}
                    >
                      Open Daily Spread →
                    </button>
                  </div>
                  <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap', fontSize: '0.76rem' }}>
                    <span className="dp-pill">Events: {selectedDaySnapshot.events.length}</span>
                    <span className="dp-pill">Tasks: {selectedDaySnapshot.tasksDo.length}</span>
                    <span className="dp-pill">Chores: {selectedDaySnapshot.choresDue.length}</span>
                    <span className="dp-pill">Notes: {selectedDaySnapshot.independentNotes.length}</span>
                  </div>
                  {selectedDaySnapshot.events.map((ev) => (
                    <div key={ev.id} className="dp-between" style={{ fontSize: '0.82rem' }}>
                      <span>{ev.payload.emoji || '📌'} {ev.title}</span>
                      <span className="dp-muted">{ev.payload.allDay ? 'All day' : ev.payload.startTime}</span>
                    </div>
                  ))}
                  {selectedDaySnapshot.tasksDo.map((t) => (
                    <div key={t.id} className="dp-between" style={{ fontSize: '0.82rem' }}>
                      <label className="dp-row" style={{ gap: 5 }}>
                        <input type="checkbox" checked={t.status === 'done'} onChange={() => void completeActionAtomically(t.id, { completedDateIso: selectedDaySnapshot.dateIso })} />
                        <span style={{ textDecoration: t.status === 'done' ? 'line-through' : undefined }}>{t.title}</span>
                      </label>
                      <button type="button" className="dp-icon-btn" aria-label={`Inspect ${t.title}`} onClick={() => setInspectedRecordId(t.id)}><Eye size={12} /></button>
                    </div>
                  ))}
                  {selectedDaySnapshot.independentNotes.map((n) => (
                    <button key={n.id} type="button" className="dp-btn dp-btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => { setSelectedNoteId(n.id); setActiveView('notes'); }}>
                      📝 {n.title}
                    </button>
                  ))}
                </aside>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= YEARLY SPREAD (O(N) 365/366 Leap-Year Safe) ================= */}
      {plannerPeriod === 'year' && yearSummary && (
        <div className="dp-stack" style={{ gap: 12 }}>
          {/* Yearly Pixels Mosaic (365/366 days) */}
          {(yearlyLayout === 'pixels' || yearlyLayout === 'months') && (
            <div className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
              <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong>
                  {yearNum} Mosaic ({yearSummary.structure.totalDays} days{yearSummary.structure.isLeapYear ? ' — Leap Year' : ''})
                </strong>
                <div className="dp-row" style={{ fontSize: '0.72rem', flexWrap: 'wrap' }}>
                  <span>Empty = No entry</span>
                  {(['Great', 'Good', 'Okay', 'Low', 'Rough'] as const).map((m) => (
                    <span key={m} className="dp-row" style={{ gap: 4 }}>
                      <span style={{ width: 10, height: 10, borderRadius: 2, background: moodToColor(m), display: 'inline-block' }} />
                      {m}
                    </span>
                  ))}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(12px, 1fr))', gap: 3 }}>
                {Array.from(yearSummary.daysByIso.values()).map((cell) => {
                  const bg = cell.mood
                    ? moodToColor(cell.mood)
                    : cell.activityCount > 0
                      ? 'color-mix(in oklch, var(--dp-accent) 32%, transparent)'
                      : 'transparent';
                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      title={`${cell.iso}: ${cell.eventsCount} events, ${cell.tasksCount} tasks, ${cell.notesCount} notes${cell.mood ? `, Mood: ${cell.mood}` : ''}`}
                      onClick={() => setSelectedDayDetailIso(cell.iso)}
                      style={{
                        width: 12,
                        height: 12,
                        padding: 0,
                        borderRadius: 2,
                        border: selectedDayDetailIso === cell.iso ? '2px solid var(--dp-ink)' : '1px solid var(--dp-border)',
                        background: bg,
                        cursor: 'pointer',
                      }}
                    />
                  );
                })}
              </div>
              {selectedDaySnapshot && selectedDayDetailIso?.startsWith(`${yearNum}-`) && (
                <div className="dp-between" style={{ paddingTop: 6, borderTop: '1px dashed var(--dp-border)', fontSize: '0.82rem', flexWrap: 'wrap', gap: 8 }}>
                  <span>
                    <strong>{selectedDaySnapshot.dateIso}</strong>: {selectedDaySnapshot.events.length} events · {selectedDaySnapshot.tasksDo.length} tasks · {selectedDaySnapshot.notes.length} notes
                    {selectedDaySnapshot.diary?.payload.mood ? ` · Mood: ${selectedDaySnapshot.diary.payload.mood}` : ''}
                  </span>
                  <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => openPeriodSpread('day', selectedDaySnapshot.dateIso)}>
                    Open Daily Spread →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 12 Lightweight Month Cards (Click to drill into Monthly Spread!) */}
          {(yearlyLayout === 'months' || yearlyLayout === 'pixels') && (
            <div className="dp-grid-3" style={{ gap: 10 }}>
              {yearSummary.months.map((m) => (
                <button
                  key={m.monthKey}
                  type="button"
                  className="dp-card dp-stack"
                  style={{ cursor: 'pointer', padding: 12, gap: 4, textAlign: 'start' }}
                  onClick={() => openPeriodSpread('month', m.startIso)}
                >
                  <div className="dp-between" style={{ width: '100%' }}>
                    <strong>{m.label}</strong>
                    <span className="dp-pill">{m.daysInMonth}d</span>
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.78rem', fontVariantNumeric: 'tabular-nums' }}>
                    {m.eventsCount} events · {m.tasksCompleted}/{m.tasksTotal} tasks · {m.choresCompleted} chores
                  </div>
                  <div className="dp-muted" style={{ fontSize: '0.76rem', fontVariantNumeric: 'tabular-nums' }}>
                    {m.notesCount} notes · {formatCents(m.expenseCents, settings.defaultCurrency)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================= AGENDA (NEXT 30 DAYS) ================= */}
      {plannerPeriod === 'agenda' && (
        <div className="dp-stack" style={{ gap: 8 }}>
          <h3>Next 30 Days Agenda & Free Windows</h3>
          {Array.from({ length: 30 }, (_, i) => addDaysIso(activeDate, i)).map((d) => {
            const snap = computeDaySnapshot(d, records, { visibleCalendarIds, logicalToday });
            if (!snap.events.length && !snap.tasksDo.length && !snap.choresDue.length) return null;
            const gaps = findFreeTimeGaps(
              snap.events
                .filter((e) => !e.payload.allDay && e.payload.startTime)
                .map((e) => ({ startMin: timeToMinutes(e.payload.startTime!), endMin: timeToMinutes(e.payload.endTime || '10:00') }))
            );
            return (
              <div key={d} className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: 0, fontWeight: 700 }} onClick={() => openPeriodSpread('day', d)}>
                    <Calendar size={13} /> {formatDateLocalized(d, settings.locale)} →
                  </button>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                    Next free slot: {gaps[0] ? `${minutesToTime(gaps[0].startMin)} (${gaps[0].durationMin}m)` : 'Full'}
                  </span>
                </div>
                {snap.events.map((e) => (
                  <div key={e.id} className="dp-between" style={{ fontSize: '0.86rem' }}>
                    <span>{e.payload.emoji || '📌'} {e.title}</span>
                    <span className="dp-pill">{e.payload.allDay ? 'All day' : `${e.payload.startTime}–${e.payload.endTime}`}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* ================= PERIOD-SPECIFIC PRIORITIES, GOALS, LINKED NOTES & REFLECTION ================= */}
      <div className="dp-grid-2" style={{ gap: 12 }}>
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
          <strong style={{ fontSize: '0.9rem' }}>Period Priorities & Focus ({periodKey})</strong>
          <SafeTextarea
            recordKey={`priorities:${scopeKey(settings)}:${periodKey}`}
            className="dp-textarea"
            style={{ minHeight: 74 }}
            placeholder={`Key priorities & intentions strictly for ${periodKey}…`}
            externalValue={periodPrioritiesText}
            onCommit={(val) => savePeriodField('priorities', val)}
          />
          <strong style={{ fontSize: '0.9rem', marginTop: 4 }}>Period Reflection</strong>
          <SafeTextarea
            recordKey={`reflection:${scopeKey(settings)}:${periodKey}`}
            className="dp-textarea"
            style={{ minHeight: 74 }}
            placeholder="Wins, blockers, and adjustments for this period…"
            externalValue={reflectionText}
            onCommit={(val) => savePeriodField('notes', val)}
          />
        </div>

        <div className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
          <div className="dp-between">
            <strong style={{ fontSize: '0.9rem' }}>Period Notes ({periodNotes.length})</strong>
            <span className="dp-pill">{periodKey}</span>
          </div>
          <div className="dp-row" style={{ gap: 6 }}>
            <input
              type="text"
              className="dp-input"
              style={{ flex: 1, fontSize: '0.82rem', padding: '5px 8px' }}
              placeholder={`New canonical note scoped to ${periodKey}…`}
              value={quickPeriodNoteTitle}
              onChange={(e) => setQuickPeriodNoteTitle(e.target.value)}
            />
            <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void handleCreatePeriodNote()}>
              <Plus size={13} /> Add Note
            </button>
          </div>
          {periodNotes.length === 0 ? (
            <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
              Period notes created here appear in Notes & here without duplication.
            </span>
          ) : (
            <div className="dp-stack" style={{ gap: 5 }}>
              {periodNotes.map((n) => (
                <div key={n.id} className="dp-between" style={{ padding: '4px 8px', borderRadius: 6, background: 'var(--dp-surface-2)' }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-ghost dp-btn-sm"
                    style={{ padding: 0, justifyContent: 'flex-start', textAlign: 'start' }}
                    onClick={() => {
                      setSelectedNoteId(n.id);
                      setActiveView('notes');
                    }}
                  >
                    📝 {n.title}
                  </button>
                  <button type="button" className="dp-icon-btn" aria-label={`Inspect ${n.title}`} onClick={() => setInspectedRecordId(n.id)}>
                    <Eye size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {goals.length > 0 && (
            <div className="dp-stack" style={{ gap: 4, borderTop: '1px dashed var(--dp-border)', paddingTop: 8 }}>
              <strong style={{ fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: 5 }}>
                <Target size={14} /> Active Goals ({goals.filter((g) => g.status === 'active').length})
              </strong>
              {goals.filter((g) => g.status === 'active').slice(0, 4).map((g) => {
                const ms = g.payload.milestones ?? [];
                const doneMs = ms.filter((m) => m.done).length;
                return (
                  <button
                    key={g.id}
                    type="button"
                    className="dp-between dp-btn dp-btn-ghost dp-btn-sm"
                    style={{ padding: '2px 0' }}
                    onClick={() => setInspectedRecordId(g.id)}
                  >
                    <span><Check size={12} /> {g.title}</span>
                    <span className="dp-muted" style={{ fontSize: '0.75rem' }}>
                      {ms.length ? `${doneMs}/${ms.length} milestones` : g.payload.targetDate || 'Ongoing'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
