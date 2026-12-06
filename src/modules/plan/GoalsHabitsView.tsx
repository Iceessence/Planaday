import { useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Edit3, Flame, Info, ListOrdered, Music2, Plane, Play, Plus, Search, SlidersHorizontal, Target, Trash2 } from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { evaluateMusicDiscoveryGoal, type EvaluatedMusicGoal } from '../../core/musicPlaylistStats';
import { loadArtistAttribution, type ArtistAttribution } from '../../core/musicArtistAttribution';
import { getOfflineProfileScope, offlineMusicDb, type ListeningSessionEvent } from '../../core/offlineMusic';
import { musicRatings } from '../../core/musicRatings';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { scheduleActionOnCalendar } from '../../core/planActions';
import { addDaysIso, diffDaysIso, formatDateLocalized } from '../../core/temporal';
import { createId } from '../../core/db';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import type { GoalPayload, HabitPayload, LifeRecord } from '../../core/types';
import { IntegerInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { SegmentedTabs } from '../../components/Common/Mobile';
import { useModuleSettingsEntry } from '../../components/Common/ModuleSettingsAccess';
import {
  menuEntriesFor, PhoneDetailSheet, PhoneEmpty, PhoneItemRow, PhoneSearchButton, PhoneSearchField, PhoneSection, PhoneToolbar,
  PhoneToolbarButton, phoneDayLabel, phoneDayPhrase, SurfaceActionProxy, useModuleSurface, type SurfaceHandler,
} from '../../components/Common/PhoneKit';

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function computeHabitStats(habit: HabitPayload, todayIso: string) {
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = addDaysIso(todayIso, -i);
    const entry = habit.logs?.[d];
    if (entry && (entry.value > 0 || entry.excused)) {
      streak++;
    } else if (i === 0) {
      continue; // Today isn't over yet — gentle non-punitive streak!
    } else {
      break;
    }
  }
  let done28 = 0;
  let counted28 = 0;
  for (let i = 0; i < 28; i++) {
    const d = addDaysIso(todayIso, -i);
    const entry = habit.logs?.[d];
    if (entry?.excused) continue;
    counted28++;
    if (entry && entry.value > 0) done28++;
  }
  const consistency28 = counted28 > 0 ? Math.round((done28 / counted28) * 100) : 100;
  return { streak, consistency28 };
}

export const GoalsHabitsView: React.FC<{ mode: 'goals' | 'habits' }> = ({ mode }) => {
  const { settings, records, logicalToday, activeDate, pushToast, startCountdownTimer, setInspectedRecordId } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));

  // Goal creator
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState(addDaysIso(logicalToday, 30));
  const [newMilestoneText, setNewMilestoneText] = useState<Record<string, string>>({});

  // Habit creator
  const [habitTitle, setHabitTitle] = useState('');
  const [habitSchedule, setHabitSchedule] = useState<HabitPayload['scheduleType']>('daily');
  const [habitWeeklyTarget, setHabitWeeklyTarget] = useState(5);
  const [habitSelectedDays, setHabitSelectedDays] = useState<number[]>([1, 3, 5]);
  const [habitUnit, setHabitUnit] = useState('min');
  const [habitTargetQty, setHabitTargetQty] = useState(15);
  const [excuseTapMode, setExcuseTapMode] = useState(false);

  // Edit modals (Goal / Habit / Routine)
  const [editingGoal, setEditingGoal] = useState<{ id: string; title: string; targetDate: string } | null>(null);
  const [editingHabit, setEditingHabit] = useState<{
    id: string;
    title: string;
    scheduleType: HabitPayload['scheduleType'];
    weeklyTarget: number;
    selectedDays: number[];
    unit: string;
    targetQuantity: number;
  } | null>(null);
  const [editingRoutine, setEditingRoutine] = useState<{ id: string; title: string; stepsText: string } | null>(null);

  // Prompt 2.2 (PHONE-02, S25.04): create forms open as sheets on a phone; edit dialogs keep their draft until it is
  // saved or the discard is confirmed; number fields hold Save while their draft cannot be saved.
  const isPhone = usePhoneMode();
  // Prompt 2.4 (UX-24-G2): the Phone screens' own state and the user's Module customization for them.
  const surface = useModuleSurface(mode);
  const settingsEntry = useModuleSettingsEntry(mode);
  const [phoneSegment, setPhoneSegment] = useState<'today' | 'week' | 'routines'>('today');
  const [phoneItemId, setPhoneItemId] = useState<string | null>(null);
  const [phoneRoutineId, setPhoneRoutineId] = useState<string | null>(null);
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);
  const [routineAddOpen, setRoutineAddOpen] = useState(false);
  const [goalAddOpen, setGoalAddOpen] = useState(false);
  const [habitAddOpen, setHabitAddOpen] = useState(false);
  const [habitInvalid, setHabitInvalid] = useState<Record<string, boolean>>({});
  const [editInvalid, setEditInvalid] = useState<Record<string, boolean>>({});
  const editOriginal = useRef('');
  const openEditor = <T,>(set: (value: T) => void, value: T) => {
    editOriginal.current = JSON.stringify(value);
    setEditInvalid({});
    set(value);
  };
  const isEdited = (value: unknown) => value !== null && JSON.stringify(value) !== editOriginal.current;
  const habitAddBlocked = Object.values(habitInvalid).some(Boolean);
  const editBlocked = Object.values(editInvalid).some(Boolean);

  // Routine creator
  const [routineTitle, setRoutineTitle] = useState('');
  const [routineSteps, setRoutineSteps] = useState('Drink water (2m), Stretch (5m), Review Today (3m)');

  // Sort & Filter state for Goals & Habits
  const [ghSearch, setGhSearch] = useState('');
  const [ghSortBy, setGhSortBy] = useState<'progress' | 'target' | 'title'>('target');
  const [ghSortDir, setGhSortDir] = useState<'asc' | 'desc'>('asc');
  const [habitSortBy, setHabitSortBy] = useState<'streak' | 'consistency' | 'title'>('streak');
  const [habitSortDir, setHabitSortDir] = useState<'asc' | 'desc'>('desc');
  const [habitFilter, setHabitFilter] = useState<'all' | 'done_today' | 'not_done_today'>('all');

  const goals = useMemo(
    () => records.filter((r) => r.type === 'goal') as Array<LifeRecord<GoalPayload>>,
    [records]
  );

  // Lazy-load Planaday Music events ONLY when the user has created optional Music Discovery Goals
  const [musicEvents, setMusicEvents] = useState<ListeningSessionEvent[]>([]);
  const [musicArtistAttribution, setMusicArtistAttribution] = useState<ArtistAttribution>();
  const hasMusicGoals = useMemo(() => goals.some((g) => Boolean(g.payload?.musicGoal)), [goals]);
  const musicProfileScope = getOfflineProfileScope(settings);
  useEffect(() => {
    if (!hasMusicGoals) return;
    void musicRatings.ensureScopeLoaded(musicProfileScope);
    let active = true;
    void offlineMusicDb.listeningEvents.where('profileScope').equals(musicProfileScope).toArray().then(async (events) => {
      const attribution = await loadArtistAttribution(musicProfileScope, { events });
      if (active) {
        setMusicEvents(events);
        setMusicArtistAttribution(attribution);
      }
    });
    return () => { active = false; };
  }, [hasMusicGoals, musicProfileScope]);

  const musicGoalProgressById = useMemo(() => {
    const map = new Map<string, EvaluatedMusicGoal>();
    if (!hasMusicGoals) return map;
    for (const g of goals) {
      if (!g.payload?.musicGoal) continue;
      const evaluated = evaluateMusicDiscoveryGoal(g, {
        profileScope: musicProfileScope,
        allEvents: musicEvents,
        enrichedTracks: [],
        todayIso: logicalToday,
        artistAttribution: musicArtistAttribution,
      });
      if (evaluated) map.set(g.id, evaluated);
    }
    return map;
  }, [goals, hasMusicGoals, musicProfileScope, musicEvents, logicalToday, musicArtistAttribution]);
  const filteredGoals = useMemo(() => {
    const q = ghSearch.trim().toLowerCase();
    const list = goals.filter((g) => !q || g.title.toLowerCase().includes(q));
    const dir = ghSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (ghSortBy === 'title') return a.title.localeCompare(b.title) * dir;
      if (ghSortBy === 'progress') {
        const pa = a.payload.milestones?.length ? a.payload.milestones.filter((m) => m.done).length / a.payload.milestones.length : 0;
        const pb = b.payload.milestones?.length ? b.payload.milestones.filter((m) => m.done).length / b.payload.milestones.length : 0;
        return (pa - pb) * dir;
      }
      return (a.payload.targetDate || '9999').localeCompare(b.payload.targetDate || '9999') * dir;
    });
  }, [goals, ghSearch, ghSortBy, ghSortDir]);

  const habits = useMemo(
    () => records.filter((r) => r.type === 'habit') as Array<LifeRecord<HabitPayload>>,
    [records]
  );
  const habitStatsById = useMemo(() => mode === 'habits' ? new Map(habits.map(h => [h.id, computeHabitStats(h.payload, logicalToday)])) : new Map<string, ReturnType<typeof computeHabitStats>>(), [habits, logicalToday, mode]);
  const filteredHabits = useMemo(() => {
    const q = ghSearch.trim().toLowerCase();
    const list = habits.filter((h) => {
      const doneToday = Boolean(h.payload.logs?.[logicalToday]?.value);
      if (habitFilter === 'done_today' && !doneToday) return false;
      if (habitFilter === 'not_done_today' && doneToday) return false;
      if (q && !h.title.toLowerCase().includes(q)) return false;
      return true;
    });
    const dir = habitSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (habitSortBy === 'title') return a.title.localeCompare(b.title) * dir;
      const sa = habitStatsById.get(a.id) ?? { streak: 0, consistency28: 0 };
      const sb = habitStatsById.get(b.id) ?? { streak: 0, consistency28: 0 };
      if (habitSortBy === 'consistency') return (sa.consistency28 - sb.consistency28) * dir;
      return (sa.streak - sb.streak) * dir;
    });
  }, [habits, ghSearch, habitFilter, habitSortBy, habitSortDir, logicalToday, habitStatsById]);
  const routines = useMemo(() => records.filter((r) => r.type === 'routine'), [records]);

  const last7Days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysIso(logicalToday, i - 6)),
    [logicalToday]
  );

  // Shared by every layout: the add forms, the Sort & filter bars and the edit dialogs.
  const goalAddSheet = (
    <PhoneFormSheet phone={isPhone} open={goalAddOpen} onClose={() => setGoalAddOpen(false)} title="New goal"
      dirty={Boolean(goalTitle.trim())} discardTitle="Discard this goal?" onDiscard={() => setGoalTitle('')}
      footer={(close) => <DialogActions formId="dp-goal-add-form" onCancel={close} saveLabel="Add goal" saveDisabled={!goalTitle.trim()} />}>
    <form
      id="dp-goal-add-form" data-action="goals.create"
      className="dp-row"
      onSubmit={guardForm('form-1', async (e) => {
        e.preventDefault();
        if (!goalTitle.trim()) return;
        await createRecord<GoalPayload>('goal', goalTitle.trim(), {
          targetDate: goalTarget,
          milestones: [],
        });
        setGoalTitle('');
        setGoalAddOpen(false);
        pushToast('Goal created', { canUndo: true });
      })}
    >
      <input aria-label="Goal title" enterKeyHint="done" className="dp-input" style={{ flex: 2 }} placeholder="New outcome goal…" value={goalTitle} onChange={(e) => setGoalTitle(e.target.value)} />
      <input aria-label="Target date" type="date" className="dp-input" style={{ width: 'auto' }} value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)} />
      {!isPhone && (
      <button type="submit" className="dp-btn dp-btn-primary">
        <Plus size={15} /> Add Goal
      </button>
      )}
    </form>
    </PhoneFormSheet>
  );
  const goalSortBar = (
    <SortFilterBar
      search={ghSearch}
      onSearchChange={setGhSearch}
      searchPlaceholder="Search goals…"
      sortBy={ghSortBy}
      onSortByChange={(v) => setGhSortBy(v as typeof ghSortBy)}
      sortOptions={[
        { value: 'target', label: 'Target Date' },
        { value: 'progress', label: 'Completion %' },
        { value: 'title', label: 'Title (A–Z)' },
      ]}
      sortDir={ghSortDir}
      onSortDirToggle={() => setGhSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
      totalCount={goals.length}
      shownCount={filteredGoals.length}
      onReset={() => setGhSearch('')}
    />
  );
  const goalEditDialog = (
    <ProtectedDialog open={Boolean(editingGoal)} onClose={() => setEditingGoal(null)} title="Edit Goal"
      dirty={isEdited(editingGoal)} discardTitle="Discard changes to this goal?"
      footer={(close) => <DialogActions formId="dp-goal-edit-form" onCancel={close} saveLabel="Save Goal" saveDisabled={!editingGoal?.title.trim()} />}>
      {editingGoal && (
        <form
          id="dp-goal-edit-form"
          className="dp-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!editingGoal.title.trim()) return;
            await updateRecord<GoalPayload>(editingGoal.id, (c) => ({
              ...c,
              title: editingGoal.title.trim(),
              payload: { ...c.payload, targetDate: editingGoal.targetDate || undefined },
            }));
            setEditingGoal(null);
            pushToast('Updated goal', { canUndo: true });
          }}
        >
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">Goal Title</span>
            <input className="dp-input" value={editingGoal.title} onChange={(e) => setEditingGoal({ ...editingGoal, title: e.target.value })} />
          </label>
          <label className="dp-stack" style={{ gap: 4 }}>
            <span className="dp-muted">Target Date</span>
            <input type="date" className="dp-input" value={editingGoal.targetDate} onChange={(e) => setEditingGoal({ ...editingGoal, targetDate: e.target.value })} />
          </label>
        </form>
      )}
    </ProtectedDialog>
  );
  const habitAddSheet = (
    <PhoneFormSheet phone={isPhone} open={habitAddOpen} onClose={() => setHabitAddOpen(false)} title="New habit"
      dirty={Boolean(habitTitle.trim())} discardTitle="Discard this habit?" onDiscard={() => setHabitTitle('')}
      footer={(close) => <DialogActions formId="dp-habit-add-form" onCancel={close} saveLabel="Add habit" saveDisabled={!habitTitle.trim() || habitAddBlocked} />}>
    <form
      id="dp-habit-add-form" data-action="habits.create"
      className="dp-stack"
      onSubmit={guardForm('form-2', async (e) => {
        e.preventDefault();
        if (!habitTitle.trim() || habitAddBlocked) return;
        await createRecord<HabitPayload>('habit', habitTitle.trim(), {
          scheduleType: habitSchedule,
          weeklyTarget: habitSchedule === 'weekly_target' ? Math.max(1, Math.min(7, habitWeeklyTarget)) : 5,
          selectedDays: habitSchedule === 'selected_days' ? habitSelectedDays : undefined,
          unit: habitUnit,
          targetQuantity: habitTargetQty,
          logs: {},
        });
        setHabitTitle('');
        setHabitAddOpen(false);
        pushToast('Habit added', { canUndo: true });
      })}
    >
      <div className="dp-row">
        <input aria-label="Habit name" enterKeyHint="done" className="dp-input" style={{ flex: 2 }} placeholder="New gentle habit…" value={habitTitle} onChange={(e) => setHabitTitle(e.target.value)} />
        <select aria-label="Schedule" className="dp-select" style={{ width: 'auto' }} value={habitSchedule} onChange={(e) => setHabitSchedule(e.target.value as HabitPayload['scheduleType'])}>
          <option value="daily">Daily</option>
          <option value="weekly_target">Weekly Target (1–7)</option>
          <option value="selected_days">Selected Days</option>
        </select>
        {habitSchedule === 'weekly_target' && (
          <IntegerInput className="dp-field-xs" label="Times per week" hideLabel unit="/wk" min={1} max={7} value={habitWeeklyTarget}
            onCommit={(next) => { if (next !== null) setHabitWeeklyTarget(next); }}
            onValidityChange={(ok) => setHabitInvalid((s) => ({ ...s, weekly: !ok }))} />
        )}
        <IntegerInput className="dp-field-inline dp-field-xs" label="Goal" min={1} max={100000} value={habitTargetQty}
          onCommit={(next) => { if (next !== null) setHabitTargetQty(next); }}
          onValidityChange={(ok) => setHabitInvalid((s) => ({ ...s, quantity: !ok }))} />
        <input list="dp-habit-units" className="dp-input" style={{ width: 96 }} value={habitUnit} onChange={(e) => setHabitUnit(e.target.value)} placeholder="unit…" aria-label="Habit unit" />
        <datalist id="dp-habit-units">
          <option value="min" />
          <option value="hrs" />
          <option value="pages" />
          <option value="cups" />
          <option value="steps" />
          <option value="reps" />
          <option value="miles" />
          <option value="times" />
        </datalist>
        {!isPhone && (
        <button type="submit" className="dp-btn dp-btn-primary" disabled={habitAddBlocked}>
          <Plus size={15} /> Add Habit
        </button>
        )}
      </div>
      {habitSchedule === 'selected_days' && (
        <div className="dp-row" style={{ gap: 5 }}>
          <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Days:</span>
          {WEEKDAY_NAMES.map((name, idx) => {
            const on = habitSelectedDays.includes(idx);
            return (
              <button
                key={name}
                type="button"
                className={`dp-chip ${on ? 'active' : ''}`}
                onClick={() =>
                  setHabitSelectedDays((prev) => (prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort()))
                }
              >
                {name}
              </button>
            );
          })}
        </div>
      )}
    </form>
    </PhoneFormSheet>
  );
  const habitSortBar = (
    <SortFilterBar
      search={ghSearch}
      onSearchChange={setGhSearch}
      searchPlaceholder="Search habits…"
      sortBy={habitSortBy}
      onSortByChange={(v) => setHabitSortBy(v as typeof habitSortBy)}
      sortOptions={[
        { value: 'streak', label: 'Streak Length' },
        { value: 'consistency', label: '28d Consistency %' },
        { value: 'title', label: 'Title (A–Z)' },
      ]}
      sortDir={habitSortDir}
      onSortDirToggle={() => setHabitSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
      chips={[
        { value: 'all', label: 'All Habits' },
        { value: 'not_done_today', label: 'Remaining Today' },
        { value: 'done_today', label: 'Done Today ✓' },
      ]}
      activeChip={habitFilter}
      onChipChange={(v) => setHabitFilter(v as typeof habitFilter)}
      totalCount={habits.length}
      shownCount={filteredHabits.length}
      onReset={() => {
        setGhSearch('');
        setHabitFilter('all');
      }}
    />
  );
  const routineAddForm = (
    <form
      className="dp-row"
      onSubmit={guardForm('form-3', async (e) => {
        e.preventDefault();
        if (!routineTitle.trim()) return;
        const steps = routineSteps
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => {
            const m = s.match(/\((\d+)m\)/i);
            return { name: s.replace(/\(\d+m\)/i, '').trim(), minutes: m ? Number(m[1]) : 5 };
          });
        await createRecord('routine', routineTitle.trim(), { steps });
        setRoutineTitle('');
        setRoutineAddOpen(false);
        pushToast('Routine saved');
      })}
    >
      <input aria-label="Routine name" className="dp-input" style={{ flex: 1 }} placeholder="Routine name (e.g., Morning Reset)" value={routineTitle} onChange={(e) => setRoutineTitle(e.target.value)} />
      <input aria-label="Routine steps, each with minutes like (5m)" className="dp-input" style={{ flex: 2 }} value={routineSteps} onChange={(e) => setRoutineSteps(e.target.value)} />
      <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Save Routine</button>
    </form>
  );
  const habitDialogs = (
    <>
      <ProtectedDialog open={Boolean(editingHabit)} onClose={() => setEditingHabit(null)} title="Edit Habit"
        dirty={isEdited(editingHabit)} discardTitle="Discard changes to this habit?"
        footer={(close) => <DialogActions formId="dp-habit-edit-form" onCancel={close} saveLabel="Save Habit" saveDisabled={!editingHabit?.title.trim() || editBlocked} />}>
        {editingHabit && (
          <form
            id="dp-habit-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingHabit.title.trim() || editBlocked) return;
              await updateRecord<HabitPayload>(editingHabit.id, (c) => ({
                ...c,
                title: editingHabit.title.trim(),
                payload: {
                  ...c.payload,
                  scheduleType: editingHabit.scheduleType,
                  weeklyTarget: editingHabit.weeklyTarget,
                  selectedDays: editingHabit.scheduleType === 'selected_days' ? editingHabit.selectedDays : undefined,
                  unit: editingHabit.unit.trim() || 'times',
                  targetQuantity: Math.max(1, editingHabit.targetQuantity),
                },
              }));
              setEditingHabit(null);
              pushToast('Updated habit', { canUndo: true });
            }}
          >
            <input aria-label="Habit name" className="dp-input" value={editingHabit.title} onChange={(e) => setEditingHabit({ ...editingHabit, title: e.target.value })} placeholder="Habit name" />
            <div className="dp-row">
              <select aria-label="Schedule" className="dp-select" style={{ width: 'auto' }} value={editingHabit.scheduleType} onChange={(e) => setEditingHabit({ ...editingHabit, scheduleType: e.target.value as HabitPayload['scheduleType'] })}>
                <option value="daily">Daily</option>
                <option value="weekly_target">Weekly Target (1–7)</option>
                <option value="selected_days">Selected Days</option>
              </select>
              {editingHabit.scheduleType === 'weekly_target' && (
                <IntegerInput className="dp-field-xs" label="Times per week" hideLabel unit="/wk" min={1} max={7} value={editingHabit.weeklyTarget}
                  onCommit={(next) => { if (next !== null) setEditingHabit((cur) => (cur ? { ...cur, weeklyTarget: next } : cur)); }}
                  onValidityChange={(ok) => setEditInvalid((s) => ({ ...s, weekly: !ok }))} />
              )}
              <IntegerInput className="dp-field-inline dp-field-xs" label="Goal" min={1} max={100000} value={editingHabit.targetQuantity}
                onCommit={(next) => { if (next !== null) setEditingHabit((cur) => (cur ? { ...cur, targetQuantity: next } : cur)); }}
                onValidityChange={(ok) => setEditInvalid((s) => ({ ...s, quantity: !ok }))} />
              <input aria-label="Unit" className="dp-input" style={{ width: 96 }} value={editingHabit.unit} onChange={(e) => setEditingHabit({ ...editingHabit, unit: e.target.value })} placeholder="unit" />
            </div>
            {editingHabit.scheduleType === 'selected_days' && (
              <div className="dp-row" style={{ gap: 5 }}>
                {WEEKDAY_NAMES.map((name, idx) => {
                  const on = editingHabit.selectedDays.includes(idx);
                  return (
                    <button
                      key={name}
                      type="button"
                      className={`dp-chip ${on ? 'active' : ''}`}
                      onClick={() =>
                        setEditingHabit({
                          ...editingHabit,
                          selectedDays: on ? editingHabit.selectedDays.filter((x) => x !== idx) : [...editingHabit.selectedDays, idx].sort(),
                        })
                      }
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            )}
          </form>
        )}
      </ProtectedDialog>

      <ProtectedDialog open={Boolean(editingRoutine)} onClose={() => setEditingRoutine(null)} title="Edit Routine"
        dirty={isEdited(editingRoutine)} discardTitle="Discard changes to this routine?"
        footer={(close) => <DialogActions formId="dp-routine-edit-form" onCancel={close} saveLabel="Save Routine" saveDisabled={!editingRoutine?.title.trim()} />}>
        {editingRoutine && (
          <form
            id="dp-routine-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingRoutine.title.trim()) return;
              const parsedSteps = editingRoutine.stepsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => {
                  const m = s.match(/\((\d+)m\)/i);
                  return { name: s.replace(/\(\d+m\)/i, '').trim(), minutes: m ? Number(m[1]) : 5 };
                });
              await updateRecord(editingRoutine.id, (c) => ({
                ...c,
                title: editingRoutine.title.trim(),
                payload: { ...c.payload, steps: parsedSteps },
              }));
              setEditingRoutine(null);
              pushToast('Updated routine', { canUndo: true });
            }}
          >
            <input aria-label="Routine name" className="dp-input" value={editingRoutine.title} onChange={(e) => setEditingRoutine({ ...editingRoutine, title: e.target.value })} placeholder="Routine name" />
            <textarea aria-label="Routine steps" className="dp-textarea" value={editingRoutine.stepsText} onChange={(e) => setEditingRoutine({ ...editingRoutine, stepsText: e.target.value })} placeholder="Step 1 (5m), Step 2 (10m)…" />
          </form>
        )}
      </ProtectedDialog>
    </>
  );

  // Prompt 2.4 (UX-24-G2): Goals and Habits on a phone. Goals lead with progress toward each target and open a focused
  // goal with its milestones; Habits lead with today's check-ins, a week of days to tap, and routines to run in order.
  const toggleMilestone = (goalId: string, milestoneId: string) => void updateRecord<GoalPayload>(goalId, (c) => ({
    ...c, payload: { ...c.payload, milestones: c.payload.milestones.map((x) => (x.id === milestoneId ? { ...x, done: !x.done } : x)) },
  }));
  const deleteMilestone = (goalId: string, milestoneId: string) => void updateRecord<GoalPayload>(goalId, (c) => ({
    ...c, payload: { ...c.payload, milestones: c.payload.milestones.filter((x) => x.id !== milestoneId) },
  }));
  const addMilestone = (goalId: string) => {
    const txt = (newMilestoneText[goalId] ?? '').trim();
    if (!txt) return;
    void updateRecord<GoalPayload>(goalId, (c) => ({
      ...c, payload: { ...c.payload, milestones: [...c.payload.milestones, { id: createId('ms'), title: txt, done: false }] },
    }));
    setNewMilestoneText((prev) => ({ ...prev, [goalId]: '' }));
  };
  const toggleHabitDay = (habitId: string, day: string, excuse: boolean) => void updateRecord<HabitPayload>(habitId, (c) => {
    const nextLogs = { ...(c.payload.logs ?? {}) };
    const log = nextLogs[day];
    if (excuse) {
      if (log?.excused) delete nextLogs[day];
      else nextLogs[day] = { value: 0, excused: true };
    } else if ((log?.value ?? 0) > 0) {
      delete nextLogs[day];
    } else {
      nextLogs[day] = { value: c.payload.targetQuantity ?? 1 };
    }
    return { ...c, payload: { ...c.payload, logs: nextLogs } };
  });
  const addHabitUnit = (habitId: string) => void updateRecord<HabitPayload>(habitId, (c) => {
    const nextLogs = { ...(c.payload.logs ?? {}) };
    nextLogs[logicalToday] = { value: (nextLogs[logicalToday]?.value ?? 0) + 1 };
    return { ...c, payload: { ...c.payload, logs: nextLogs } };
  });
  const weekdayOf = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  };
  const phoneSearch = (label: string, placeholder: string) => (phoneSearchOpen || ghSearch) ? (
    <PhoneSearchField label={label} placeholder={placeholder} value={ghSearch} onChange={setGhSearch}
      onClose={() => { setPhoneSearchOpen(false); setGhSearch(''); }} />
  ) : null;
  const toggleSearch = () => {
    if (phoneSearchOpen || ghSearch) { setPhoneSearchOpen(false); setGhSearch(''); } else setPhoneSearchOpen(true);
  };

  const renderPhoneGoals = () => {
    const progressOf = (g: LifeRecord<GoalPayload>) => {
      const ms = g.payload.milestones ?? [];
      const done = ms.filter((m) => m.done).length;
      const music = musicGoalProgressById.get(g.id);
      const pct = music ? Math.round(music.percent) : ms.length > 0 ? Math.round((done / ms.length) * 100) : 0;
      return { ms, done, music, pct };
    };
    const searching = Boolean(ghSearch.trim());
    const reached = filteredGoals.filter((g) => progressOf(g).pct >= 100);
    const active = filteredGoals.filter((g) => progressOf(g).pct < 100);
    const average = goals.length ? Math.round(goals.reduce((sum, g) => sum + progressOf(g).pct, 0) / goals.length) : 0;
    const detail = phoneItemId ? goals.find((g) => g.id === phoneItemId) ?? null : null;
    const createPlacement = surface.placement('goals.action.create');
    const targetFact = (date?: string | null) => {
      if (!date) return null;
      const days = diffDaysIso(logicalToday, date);
      if (days < 0) return <span className="danger">Target was {phoneDayPhrase(date, logicalToday)}</span>;
      if (days === 0) return <span className="danger">Target today</span>;
      return days <= 60 ? `${days} ${days === 1 ? 'day' : 'days'} left` : `Target ${formatDateLocalized(date, settings.locale, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    };
    const row = (g: LifeRecord<GoalPayload>) => {
      const p = progressOf(g);
      const next = p.ms.find((m) => !m.done);
      return (
        <PhoneItemRow key={g.id} testId={`phone-goal-${g.id}`} title={g.title} done={p.pct >= 100}
          leading={<span className="dp-pk-pct" aria-label={`${p.pct}% complete`}><strong>{p.pct}%</strong><span className="dp-pk-meter"><span style={{ width: `${p.pct}%` }} /></span></span>}
          facts={[
            p.pct >= 100 ? 'Reached' : targetFact(g.payload.targetDate),
            p.music ? `${p.music.currentValue}/${p.music.targetValue} music goal` : p.ms.length ? `${p.done}/${p.ms.length} milestones` : 'No milestones yet',
            surface.visible('goals.section.nextMilestone') && next ? `Next: ${next.title}` : null,
          ]}
          onOpen={() => setPhoneItemId(g.id)} openLabel={`Open ${g.title}`} />
      );
    };
    const handlers: Record<string, SurfaceHandler | undefined> = {
      'goals.action.create': { icon: <Plus size={18} />, onSelect: () => setGoalAddOpen(true) },
      'goals.action.search': { icon: <Search size={18} />, label: phoneSearchOpen || ghSearch ? 'Close search' : 'Search goals', onSelect: toggleSearch },
    };
    const menu = [
      ...menuEntriesFor(surface, handlers),
      { id: 'goals.sortFilter', label: 'Sort', description: `By ${ghSortBy === 'target' ? 'target date' : ghSortBy === 'progress' ? 'completion' : 'title'}`, icon: <SlidersHorizontal size={18} />, onSelect: () => setPhoneFiltersOpen(true) },
      'separator' as const,
      ...(settingsEntry.action ? [settingsEntry.action] : []),
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];
    let content: React.ReactNode;
    if (goals.length === 0) content = <PhoneEmpty title="No goals yet" detail="Add a goal with a target date, then break it into milestones." />;
    else if (searching) {
      content = filteredGoals.length
        ? <PhoneSection title="Search results" count={filteredGoals.length}>{filteredGoals.map(row)}</PhoneSection>
        : <PhoneEmpty title={`No goals match “${ghSearch.trim()}”`} />;
    } else {
      content = (
        <>
          <PhoneSection title="In progress" count={active.length}>
            {active.length ? active.map(row) : <li className="dp-pk-note">Every goal is reached. Add the next one.</li>}
          </PhoneSection>
          {surface.visible('goals.section.reached') && reached.length > 0 && <PhoneSection title="Reached" count={reached.length} tone="muted">{reached.map(row)}</PhoneSection>}
        </>
      );
    }
    return (
      <div className="dp-pk-screen" data-testid="goals-phone" data-density={surface.density}>
        <PhoneToolbar title="Goals" menu={menu}
          status={surface.visible('goals.section.summary') ? <span data-testid="goals-phone-summary"><strong>{active.length}</strong> in progress · {reached.length} reached · {average}% average</span> : null}
          actions={surface.partsIn('header').filter((element) => handlers[element.id]).map((element) => {
            const handler = handlers[element.id]!;
            if (element.id === 'goals.action.search') return <PhoneSearchButton key={element.id} label="Search goals" open={phoneSearchOpen || Boolean(ghSearch)} onToggle={toggleSearch} />;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect} action="goals.create" />;
          })}>
          {phoneSearch('Search goals', 'Search goals…')}
        </PhoneToolbar>
        {settingsEntry.inline}
        {content}
        {createPlacement === 'fab' && <PhoneFab label="New goal" showLabel action="goals.create" onClick={() => setGoalAddOpen(true)} />}
        {createPlacement === 'overflowMenu' && <SurfaceActionProxy action="goals.create" label="New goal" onRun={() => setGoalAddOpen(true)} />}
        {goalAddSheet}
        {settingsEntry.dialog}
        <PhoneDetailSheet open={Boolean(detail)} title={detail?.title ?? 'Goal'} onClose={() => setPhoneItemId(null)}>
          {detail && (() => {
            const p = progressOf(detail);
            return (
              <>
                <div className="dp-pk-load">
                  <span>
                    <strong>{p.pct}%</strong> · {p.music ? `${p.music.currentValue} of ${p.music.targetValue} (${p.music.windowLabel})` : `${p.done} of ${p.ms.length} milestones`}
                    {detail.payload.targetDate ? ` · target ${phoneDayPhrase(detail.payload.targetDate, logicalToday)}` : ''}
                  </span>
                  <div className="dp-pk-meter" role="img" aria-label={`${p.pct}% complete`}><span style={{ width: `${p.pct}%` }} /></div>
                </div>
                <PhoneSection title="Milestones" count={p.ms.length}>
                  {p.ms.map((m) => (
                    <PhoneItemRow key={m.id} title={m.title} done={m.done}
                      check={{ done: m.done, label: `Mark milestone "${m.title}" ${m.done ? 'not done' : 'done'}`, onToggle: () => toggleMilestone(detail.id, m.id) }}
                      trailing={<>
                        <button type="button" className="dp-pk-icon small" aria-label={`Block time for ${m.title} on ${phoneDayPhrase(activeDate, logicalToday)}`}
                          onClick={async () => {
                            await scheduleActionOnCalendar(detail.id, activeDate, '14:00', 45, m.id);
                            pushToast(`Time-blocked milestone "${m.title}" on ${activeDate}`, { canUndo: true });
                          }}><CalendarPlus size={16} aria-hidden="true" /></button>
                        <button type="button" className="dp-pk-icon small" aria-label={`Delete milestone ${m.title}`} onClick={() => deleteMilestone(detail.id, m.id)}>
                          <Trash2 size={16} aria-hidden="true" /></button>
                      </>} />
                  ))}
                  <li className="dp-pk-list-form">
                    <form className="dp-pk-quick-add" onSubmit={(event) => { event.preventDefault(); addMilestone(detail.id); }}>
                      <input aria-label={`New milestone for ${detail.title}`} placeholder="Add a milestone" enterKeyHint="done" value={newMilestoneText[detail.id] ?? ''}
                        onChange={(e) => setNewMilestoneText((prev) => ({ ...prev, [detail.id]: e.target.value }))} />
                      <button type="submit" className="dp-pk-icon" aria-label="Add milestone" disabled={!(newMilestoneText[detail.id] ?? '').trim()}><Plus size={20} aria-hidden="true" /></button>
                    </form>
                  </li>
                </PhoneSection>
                <RelatedRecordsPanel record={detail} compact />
                <div className="dp-pk-sheet-actions">
                  <button type="button" className="dp-btn" onClick={() => { setPhoneItemId(null); openEditor(setEditingGoal, { id: detail.id, title: detail.title, targetDate: detail.payload.targetDate || logicalToday }); }}>
                    <Edit3 size={16} aria-hidden="true" /> Edit goal
                  </button>
                  <button type="button" className="dp-btn" onClick={() => { setPhoneItemId(null); setInspectedRecordId(detail.id); }}>
                    <Info size={16} aria-hidden="true" /> Links and calendar
                  </button>
                  <button type="button" className="dp-btn dp-btn-danger" onClick={async () => {
                    const g = detail;
                    setPhoneItemId(null);
                    await softDeleteRecord(g.id);
                    pushToast(`Moved goal "${g.title}" to Trash`, { canUndo: true });
                  }}><Trash2 size={16} aria-hidden="true" /> Move to Trash</button>
                </div>
              </>
            );
          })()}
        </PhoneDetailSheet>
        <ModalDialog open={phoneFiltersOpen} sheet title="Sort goals" onClose={() => setPhoneFiltersOpen(false)}>{goalSortBar}</ModalDialog>
        {goalEditDialog}
      </div>
    );
  };

  const renderPhoneHabits = () => {
    const todayWeekday = weekdayOf(logicalToday);
    const searching = Boolean(ghSearch.trim());
    const valueToday = (h: LifeRecord<HabitPayload>) => h.payload.logs?.[logicalToday]?.value ?? 0;
    const excusedToday = (h: LifeRecord<HabitPayload>) => Boolean(h.payload.logs?.[logicalToday]?.excused);
    const scheduledToday = (h: LifeRecord<HabitPayload>) => h.payload.scheduleType !== 'selected_days' || (h.payload.selectedDays ?? []).includes(todayWeekday);
    const doneInWeek = (h: LifeRecord<HabitPayload>) => last7Days.filter((d) => (h.payload.logs?.[d]?.value ?? 0) > 0).length;
    const scheduleText = (h: LifeRecord<HabitPayload>) => h.payload.scheduleType === 'weekly_target'
      ? `${doneInWeek(h)} of ${h.payload.weeklyTarget ?? 5} this week`
      : h.payload.scheduleType === 'selected_days' ? (h.payload.selectedDays ?? []).map((d) => WEEKDAY_NAMES[d]).join(' ') : 'Every day';
    const done = filteredHabits.filter((h) => valueToday(h) > 0 || excusedToday(h));
    const todo = filteredHabits.filter((h) => !done.includes(h) && scheduledToday(h));
    const notToday = filteredHabits.filter((h) => !done.includes(h) && !scheduledToday(h));
    const dueCount = habits.filter(scheduledToday).length;
    const doneCount = habits.filter((h) => scheduledToday(h) && valueToday(h) > 0).length;
    const bestStreak = habits.reduce((best, h) => Math.max(best, habitStatsById.get(h.id)?.streak ?? 0), 0);
    const detail = phoneItemId ? habits.find((h) => h.id === phoneItemId) ?? null : null;
    const routineDetail = phoneRoutineId ? routines.find((r) => r.id === phoneRoutineId) ?? null : null;
    const createPlacement = surface.placement('habits.action.create');
    const showWeek = surface.visible('habits.section.week');
    const showRoutines = surface.visible('habits.section.routines');
    const segment = (phoneSegment === 'week' && !showWeek) || (phoneSegment === 'routines' && !showRoutines) ? 'today' : phoneSegment;
    const stepsOf = (rt: (typeof routines)[number]) => ((rt.payload as { steps?: Array<{ name: string; minutes: number }> }).steps ?? []);

    const row = (h: LifeRecord<HabitPayload>) => {
      const stats = habitStatsById.get(h.id)!;
      const value = valueToday(h);
      const target = h.payload.targetQuantity ?? 1;
      return (
        <PhoneItemRow key={h.id} testId={`phone-habit-${h.id}`} title={h.title} done={value >= target}
          check={{ done: value > 0, label: `Check in ${h.title} today`, onToggle: () => toggleHabitDay(h.id, logicalToday, false) }}
          facts={[
            excusedToday(h) ? 'Rest day' : null,
            target > 1 ? `${value}/${target} ${h.payload.unit || 'times'}` : null,
            surface.visible('habits.section.streaks') && stats.streak > 0 ? `${stats.streak}-day streak` : null,
            surface.visible('habits.section.streaks') ? `${stats.consistency28}% in 28 days` : null,
            scheduleText(h),
          ]}
          trailing={target > 1 && value < target ? <button type="button" className="dp-btn dp-btn-sm" aria-label={`Add 1 ${h.payload.unit || ''} to ${h.title}`.replace('  ', ' ')}
            onClick={() => addHabitUnit(h.id)}>+1</button> : undefined}
          onOpen={() => setPhoneItemId(h.id)} openLabel={`Open ${h.title}`} />
      );
    };
    const days = (h: LifeRecord<HabitPayload>) => (
      <div className="dp-pk-days" role="group" aria-label={`${h.title}, last 7 days`}>
        {last7Days.map((d) => {
          const log = h.payload.logs?.[d];
          const isDone = (log?.value ?? 0) > 0;
          const excused = Boolean(log?.excused);
          return (
            <button key={d} type="button" className={`dp-pk-day${isDone ? ' on' : ''}${excused ? ' excused' : ''}`} aria-pressed={isDone}
              aria-label={`${h.title}, ${phoneDayLabel(d, logicalToday)}: ${isDone ? 'done' : excused ? 'rest day' : 'not done'}`}
              onClick={(event) => toggleHabitDay(h.id, d, event.shiftKey || excuseTapMode)}>
              <small>{d === logicalToday ? 'Today' : WEEKDAY_NAMES[weekdayOf(d)]}</small>
              <span aria-hidden="true">{isDone ? '✓' : excused ? '✈' : '·'}</span>
            </button>
          );
        })}
      </div>
    );
    const handlers: Record<string, SurfaceHandler | undefined> = {
      'habits.action.create': { icon: <Plus size={18} />, onSelect: () => setHabitAddOpen(true) },
      'habits.action.search': { icon: <Search size={18} />, label: phoneSearchOpen || ghSearch ? 'Close search' : 'Search habits', onSelect: toggleSearch },
      'habits.action.excuse': {
        icon: <Plane size={18} />, label: excuseTapMode ? 'Stop marking rest days' : 'Mark rest or travel days',
        description: 'Tapping a day in Week marks it as a rest or travel day', pressed: excuseTapMode,
        onSelect: () => { setExcuseTapMode((v) => !v); if (showWeek) setPhoneSegment('week'); },
      },
    };
    const menu = [
      ...menuEntriesFor(surface, handlers),
      { id: 'habits.sortFilter', label: 'Sort & filter', description: `Showing ${filteredHabits.length} of ${habits.length}`, icon: <SlidersHorizontal size={18} />, onSelect: () => setPhoneFiltersOpen(true) },
      ...(showRoutines ? [{ id: 'habits.newRoutine', label: 'New routine', icon: <ListOrdered size={18} />, onSelect: () => setRoutineAddOpen(true) }] : []),
      'separator' as const,
      ...(settingsEntry.action ? [settingsEntry.action] : []),
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];

    let content: React.ReactNode;
    if (segment === 'routines') {
      content = (
        <PhoneSection title="Routines" count={routines.length}
          action={<button type="button" className="dp-btn dp-btn-sm" onClick={() => setRoutineAddOpen(true)}><Plus size={14} aria-hidden="true" /> New</button>}>
          {routines.length === 0
            ? <li className="dp-pk-note">A routine is a set of steps you run in order, each with its own minutes.</li>
            : routines.map((rt) => {
              const steps = stepsOf(rt);
              const totalMin = steps.reduce((s, x) => s + (x.minutes || 5), 0);
              return (
                <PhoneItemRow key={rt.id} title={rt.title} facts={[`${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`, `${totalMin} min`, steps[0] ? `Starts with ${steps[0].name}` : null]}
                  trailing={<button type="button" className="dp-btn dp-btn-primary dp-btn-sm" aria-label={`Run ${rt.title}`}
                    onClick={() => void startCountdownTimer(rt.title, totalMin * 60, 'interval', rt.id)}><Play size={14} aria-hidden="true" /> Run</button>}
                  onOpen={() => setPhoneRoutineId(rt.id)} openLabel={`Open ${rt.title}`} />
              );
            })}
        </PhoneSection>
      );
    } else if (segment === 'week') {
      content = (
        <>
          {excuseTapMode && (
            <div className="dp-pk-notice" role="status">
              <span>Tapping a day marks it as a rest or travel day.</span>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setExcuseTapMode(false)}>Done</button>
            </div>
          )}
          <PhoneSection title="Last 7 days" count={filteredHabits.length}>
            {filteredHabits.map((h) => (
              <li key={h.id} className="dp-pk-week" data-testid={`phone-habit-week-${h.id}`}>
                <button type="button" className="dp-pk-week-title" onClick={() => setPhoneItemId(h.id)} aria-label={`Open ${h.title}`}>
                  <strong>{h.title}</strong><small>{scheduleText(h)}</small>
                </button>
                {days(h)}
              </li>
            ))}
          </PhoneSection>
        </>
      );
    } else if (habits.length === 0) {
      content = <PhoneEmpty title="No habits yet" detail="Add a habit, check in each day, and watch the streak grow. Missing a day is fine." />;
    } else if (searching && filteredHabits.length === 0) {
      content = <PhoneEmpty title={`No habits match “${ghSearch.trim()}”`} />;
    } else {
      content = (
        <>
          <PhoneSection title="To do today" count={todo.length}>
            {todo.length ? todo.map(row) : <li className="dp-pk-note">All of today’s check-ins are done.</li>}
          </PhoneSection>
          {done.length > 0 && <PhoneSection title="Done today" count={done.length}>{done.map(row)}</PhoneSection>}
          {notToday.length > 0 && <PhoneSection title="Not scheduled today" count={notToday.length} tone="muted">{notToday.map(row)}</PhoneSection>}
        </>
      );
    }

    return (
      <div className="dp-pk-screen" data-testid="habits-phone" data-density={surface.density}>
        <PhoneToolbar title="Habits" menu={menu}
          status={surface.visible('habits.section.summary')
            ? <span data-testid="habits-phone-summary"><strong>{doneCount}</strong> of {dueCount} done today{bestStreak > 0 ? ` · best streak ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}` : ''}</span> : null}
          actions={surface.partsIn('header').filter((element) => handlers[element.id]).map((element) => {
            const handler = handlers[element.id]!;
            if (element.id === 'habits.action.search') return <PhoneSearchButton key={element.id} label="Search habits" open={phoneSearchOpen || Boolean(ghSearch)} onToggle={toggleSearch} />;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect}
              action={element.id === 'habits.action.create' ? 'habits.create' : undefined} pressed={element.id === 'habits.action.excuse' ? excuseTapMode : undefined} />;
          })}>
          {phoneSearch('Search habits', 'Search habits…')}
          {(showWeek || showRoutines) && (
            <SegmentedTabs className="dp-pk-segments" label="Habit views" value={segment} onChange={setPhoneSegment}
              tabs={[
                { id: 'today', label: 'Today', badge: todo.length || undefined },
                ...(showWeek ? [{ id: 'week' as const, label: 'Week' }] : []),
                ...(showRoutines ? [{ id: 'routines' as const, label: 'Routines', badge: routines.length || undefined }] : []),
              ]} />
          )}
        </PhoneToolbar>
        {settingsEntry.inline}
        {content}
        {createPlacement === 'fab' && <PhoneFab label="New habit" showLabel action="habits.create" onClick={() => setHabitAddOpen(true)} />}
        {createPlacement === 'overflowMenu' && <SurfaceActionProxy action="habits.create" label="New habit" onRun={() => setHabitAddOpen(true)} />}
        {habitAddSheet}
        {settingsEntry.dialog}
        <PhoneDetailSheet open={Boolean(detail)} title={detail?.title ?? 'Habit'} onClose={() => setPhoneItemId(null)}>
          {detail && (() => {
            const stats = habitStatsById.get(detail.id)!;
            const target = detail.payload.targetQuantity ?? 1;
            return (
              <>
                <dl className="dp-pk-facts">
                  <dt>Streak</dt><dd>{stats.streak} {stats.streak === 1 ? 'day' : 'days'}</dd>
                  <dt>Last 28 days</dt><dd>{stats.consistency28}% (rest days not counted)</dd>
                  <dt>Schedule</dt><dd>{scheduleText(detail)}</dd>
                  <dt>Goal</dt><dd>{target} {detail.payload.unit || 'times'} a day</dd>
                </dl>
                {days(detail)}
                {target > 1 && (
                  <button type="button" className="dp-btn" onClick={() => addHabitUnit(detail.id)}>
                    <Plus size={16} aria-hidden="true" /> Add 1 {detail.payload.unit || ''} ({valueToday(detail)}/{target} today)
                  </button>
                )}
                <div className="dp-pk-sheet-actions">
                  <button type="button" className="dp-btn" onClick={() => {
                    setPhoneItemId(null);
                    openEditor(setEditingHabit, {
                      id: detail.id, title: detail.title, scheduleType: detail.payload.scheduleType || 'daily', weeklyTarget: detail.payload.weeklyTarget ?? 5,
                      selectedDays: detail.payload.selectedDays ?? [1, 3, 5], unit: detail.payload.unit || 'times', targetQuantity: detail.payload.targetQuantity ?? 1,
                    });
                  }}><Edit3 size={16} aria-hidden="true" /> Edit habit</button>
                  <button type="button" className="dp-btn" onClick={() => { setPhoneItemId(null); setInspectedRecordId(detail.id); }}>
                    <Info size={16} aria-hidden="true" /> Links and notes
                  </button>
                  <button type="button" className="dp-btn dp-btn-danger" onClick={async () => {
                    const h = detail;
                    setPhoneItemId(null);
                    await softDeleteRecord(h.id);
                    pushToast(`Moved habit "${h.title}" to Trash`, { canUndo: true });
                  }}><Trash2 size={16} aria-hidden="true" /> Move to Trash</button>
                </div>
              </>
            );
          })()}
        </PhoneDetailSheet>
        <PhoneDetailSheet open={Boolean(routineDetail)} title={routineDetail?.title ?? 'Routine'} onClose={() => setPhoneRoutineId(null)}>
          {routineDetail && (() => {
            const steps = stepsOf(routineDetail);
            const totalMin = steps.reduce((s, x) => s + (x.minutes || 5), 0);
            return (
              <>
                <ol className="dp-pk-steps">
                  {steps.map((step, index) => <li key={index}><span>{step.name}</span><small>{step.minutes || 5} min</small></li>)}
                </ol>
                <div className="dp-pk-sheet-actions">
                  <button type="button" className="dp-btn dp-btn-primary" onClick={() => { setPhoneRoutineId(null); void startCountdownTimer(routineDetail.title, totalMin * 60, 'interval', routineDetail.id); }}>
                    <Play size={16} aria-hidden="true" /> Run all {steps.length} steps ({totalMin} min)
                  </button>
                  <button type="button" className="dp-btn" onClick={() => {
                    setPhoneRoutineId(null);
                    openEditor(setEditingRoutine, { id: routineDetail.id, title: routineDetail.title, stepsText: steps.map((s) => `${s.name} (${s.minutes}m)`).join(', ') });
                  }}><Edit3 size={16} aria-hidden="true" /> Edit routine</button>
                  <button type="button" className="dp-btn dp-btn-danger" onClick={async () => {
                    const rt = routineDetail;
                    setPhoneRoutineId(null);
                    await softDeleteRecord(rt.id);
                    pushToast(`Moved routine "${rt.title}" to Trash`, { canUndo: true });
                  }}><Trash2 size={16} aria-hidden="true" /> Move to Trash</button>
                </div>
              </>
            );
          })()}
        </PhoneDetailSheet>
        <ModalDialog open={routineAddOpen} sheet title="New routine" onClose={() => setRoutineAddOpen(false)}>{routineAddForm}</ModalDialog>
        <ModalDialog open={phoneFiltersOpen} sheet title="Sort & filter habits" onClose={() => setPhoneFiltersOpen(false)}>{habitSortBar}</ModalDialog>
        {habitDialogs}
      </div>
    );
  };

  if (isPhone && mode === 'goals') return renderPhoneGoals();
  if (isPhone) return renderPhoneHabits();

  if (mode === 'goals') {
    return (
      <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
        <h2>
          <Target size={20} style={{ verticalAlign: '-3px' }} /> Goals & Milestones
        </h2>
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
          Schedule individual milestones onto Calendar without prematurely completing the overall goal.
        </p>

        {isPhone && <PhoneFab label="New goal" showLabel action="goals.create" onClick={() => setGoalAddOpen(true)} />}
        {goalAddSheet}

        <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filteredGoals.length} of ${goals.length}`}>
        {goalSortBar}
        </PhoneDisclosure>

        <div className="dp-stack">
          {filteredGoals.map((g) => {
            const ms = g.payload.milestones ?? [];
            const doneCount = ms.filter((m) => m.done).length;
            const musicEval = musicGoalProgressById.get(g.id);
            const pct = musicEval ? Math.round(musicEval.percent) : ms.length > 0 ? Math.round((doneCount / ms.length) * 100) : 0;
            return (
              <div key={g.id} className="dp-card dp-stack" style={{ padding: 14 }}>
                <div className="dp-between">
                  <div>
                    <strong>{g.title}</strong>
                    {musicEval && (
                      <span className="dp-pill" style={{ marginInlineStart: 8 }}>
                        <Music2 size={11} style={{ verticalAlign: '-1px' }} /> Auto Music Goal ({musicEval.windowLabel})
                      </span>
                    )}
                    {g.payload.targetDate && <span className="dp-pill" style={{ marginInlineStart: 8 }}>Target: {g.payload.targetDate}</span>}
                  </div>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-pill highlight">
                      {musicEval ? `${pct}% (${musicEval.currentValue}/${musicEval.targetValue})` : `${pct}% (${doneCount}/${ms.length})`}
                    </span>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Inspect goal links & calendar"
                      aria-label={`Inspect ${g.title}`}
                      onClick={() => setInspectedRecordId(g.id)}
                    >
                      <Info size={14} />
                    </button>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Edit goal"
                      aria-label={`Edit ${g.title}`}
                      onClick={() => openEditor(setEditingGoal, { id: g.id, title: g.title, targetDate: g.payload.targetDate || logicalToday })}
                    >
                      <Edit3 size={14} />
                    </button>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      title="Move goal to Trash"
                      aria-label={`Delete ${g.title}`}
                      onClick={async () => {
                        await softDeleteRecord(g.id);
                        pushToast(`Moved goal "${g.title}" to Trash`, { canUndo: true });
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <div className="dp-progress-track">
                  <div className="dp-progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <div className="dp-stack" style={{ gap: 6 }}>
                  {ms.map((m) => (
                    <div key={m.id} className="dp-between" style={{ fontSize: '0.9rem' }}>
                      <label className="dp-row" style={{ cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={m.done}
                          onChange={() =>
                            void updateRecord<GoalPayload>(g.id, (c) => ({
                              ...c,
                              payload: {
                                ...c.payload,
                                milestones: c.payload.milestones.map((x) => (x.id === m.id ? { ...x, done: !x.done } : x)),
                              },
                            }))
                          }
                        />
                        <span style={{ textDecoration: m.done ? 'line-through' : undefined }}>{m.title}</span>
                      </label>
                      <div className="dp-row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          onClick={async () => {
                            await scheduleActionOnCalendar(g.id, activeDate, '14:00', 45, m.id);
                            pushToast(`Time-blocked milestone "${m.title}" on ${activeDate}`, { canUndo: true });
                          }}
                        >
                          <CalendarPlus size={13} /> Block Time
                        </button>
                        <button
                          type="button"
                          className="dp-icon-btn"
                          style={{ width: 24, height: 24 }}
                          title="Delete milestone"
                          onClick={() =>
                            void updateRecord<GoalPayload>(g.id, (c) => ({
                              ...c,
                              payload: { ...c.payload, milestones: c.payload.milestones.filter((x) => x.id !== m.id) },
                            }))
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="dp-row">
                    <input
                      aria-label={`New milestone for ${g.title}`}
                      enterKeyHint="done"
                      className="dp-input"
                      style={{ flex: 1 }}
                      placeholder="Add checkable milestone…"
                      value={newMilestoneText[g.id] ?? ''}
                      onChange={(e) => setNewMilestoneText((prev) => ({ ...prev, [g.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        const txt = (newMilestoneText[g.id] ?? '').trim();
                        if (!txt) return;
                        void updateRecord<GoalPayload>(g.id, (c) => ({
                          ...c,
                          payload: {
                            ...c.payload,
                            milestones: [...c.payload.milestones, { id: createId('ms'), title: txt, done: false }],
                          },
                        }));
                        setNewMilestoneText((prev) => ({ ...prev, [g.id]: '' }));
                      }}
                    >
                      + Milestone
                    </button>
                  </div>
                  <RelatedRecordsPanel record={g} compact />
                </div>
              </div>
            );
          })}
        </div>

        {goalEditDialog}
      </div>
    );
  }

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <h2>
        <Flame size={20} style={{ verticalAlign: '-3px' }} /> Gentle Habits & Step Routines
      </h2>
      <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
        Track consistency with zero punitive overdue language. Excuse travel/rest days anytime.
      </p>

      {isPhone && <PhoneFab label="New habit" showLabel action="habits.create" onClick={() => setHabitAddOpen(true)} />}
      {habitAddSheet}

      <div className="dp-between" style={{ fontSize: '0.82rem', flexWrap: 'wrap', gap: 6 }}>
        <span className="dp-muted">Tap any day chip to mark Done (or toggle Rest/Travel Excuse mode for touchscreens).</span>
        <button
          type="button"
          className={`dp-btn dp-btn-sm ${excuseTapMode ? 'dp-btn-primary' : ''}`}
          aria-pressed={excuseTapMode}
          onClick={() => setExcuseTapMode((v) => !v)}
        >
          <Plane size={13} /> {excuseTapMode ? 'Excuse Day Mode: ON (Tap Days to Excuse)' : 'Excuse Travel / Rest Days'}
        </button>
      </div>

      <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filteredHabits.length} of ${habits.length}`}>
      {habitSortBar}
      </PhoneDisclosure>

      <div className="dp-stack">
        {filteredHabits.map((h) => {
          const stats = habitStatsById.get(h.id)!;
          return (
            <div key={h.id} className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
              <div className="dp-between">
                <strong>
                  {h.title}{' '}
                  <span className="dp-muted" style={{ fontSize: '0.8rem', fontWeight: 400 }}>
                    ({h.payload.targetQuantity ?? 1} {h.payload.unit || 'times'})
                  </span>
                </strong>
                <div className="dp-row" style={{ gap: 6 }}>
                  <span className="dp-pill highlight">🔥 {stats.streak}d streak</span>
                  <span className="dp-pill">28d consistency: {stats.consistency28}%</span>
                  {h.payload.scheduleType === 'weekly_target' && (
                    <span className="dp-pill">{h.payload.weeklyTarget ?? 5}×/wk</span>
                  )}
                  {h.payload.scheduleType === 'selected_days' && h.payload.selectedDays?.length ? (
                    <span className="dp-pill">{h.payload.selectedDays.map((d) => WEEKDAY_NAMES[d]).join('/')}</span>
                  ) : null}
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Inspect habit links & notes"
                    aria-label={`Inspect ${h.title}`}
                    onClick={() => setInspectedRecordId(h.id)}
                  >
                    <Info size={14} />
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Edit habit"
                    aria-label={`Edit ${h.title}`}
                    onClick={() =>
                      openEditor(setEditingHabit, {
                        id: h.id,
                        title: h.title,
                        scheduleType: h.payload.scheduleType || 'daily',
                        weeklyTarget: h.payload.weeklyTarget ?? 5,
                        selectedDays: h.payload.selectedDays ?? [1, 3, 5],
                        unit: h.payload.unit || 'times',
                        targetQuantity: h.payload.targetQuantity ?? 1,
                      })
                    }
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Move habit to Trash"
                    onClick={async () => {
                      await softDeleteRecord(h.id);
                      pushToast(`Moved habit "${h.title}" to Trash`, { canUndo: true });
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
              <div className="dp-row" style={{ gap: 6 }}>
                {last7Days.map((d) => {
                  const log = h.payload.logs?.[d];
                  const val = log?.value ?? 0;
                  const targetQty = h.payload.targetQuantity ?? 1;
                  const done = val > 0;
                  const excused = Boolean(log?.excused);
                  return (
                    <button
                      key={d}
                      type="button"
                      className={`dp-btn dp-btn-sm ${done ? 'dp-btn-primary' : ''}`}
                      title={`${d}: ${excuseTapMode ? 'tap to toggle rest/travel excuse' : 'tap to toggle done (or Shift+click / turn on Excuse Mode to excuse)'}`}
                      onClick={(e) => {
                        void updateRecord<HabitPayload>(h.id, (c) => {
                          const nextLogs = { ...(c.payload.logs ?? {}) };
                          if (e.shiftKey || excuseTapMode) {
                            if (excused) delete nextLogs[d];
                            else nextLogs[d] = { value: 0, excused: true };
                          } else if (done) {
                            delete nextLogs[d];
                          } else {
                            nextLogs[d] = { value: c.payload.targetQuantity ?? 1 };
                          }
                          return { ...c, payload: { ...c.payload, logs: nextLogs } };
                        });
                      }}
                    >
                      {d.slice(5)} {done ? (targetQty > 1 && val < targetQty ? `${val}/${targetQty}` : '✓') : excused ? '✈' : '·'}
                    </button>
                  );
                })}
                {(h.payload.targetQuantity ?? 1) > 1 && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    title="Log partial +1 progress for today"
                    onClick={() =>
                      void updateRecord<HabitPayload>(h.id, (c) => {
                        const nextLogs = { ...(c.payload.logs ?? {}) };
                        const curVal = nextLogs[logicalToday]?.value ?? 0;
                        nextLogs[logicalToday] = { value: curVal + 1 };
                        return { ...c, payload: { ...c.payload, logs: nextLogs } };
                      })
                    }
                  >
                    +1 {h.payload.unit || ''} ({h.payload.logs?.[logicalToday]?.value ?? 0}/{h.payload.targetQuantity})
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Reusable Routines with Step Timers */}
      <div className="dp-section-title" style={{ marginTop: 12 }}>
        <span>Reusable Morning / Evening / Fitness Routines</span>
      </div>
      <PhoneDisclosure phone={isPhone} label="New routine" summary={`${routines.length} saved`}>
      {routineAddForm}
      </PhoneDisclosure>
      <div className="dp-grid-2">
        {routines.map((rt) => {
          const steps = ((rt.payload as { steps?: Array<{ name: string; minutes: number }> }).steps ?? []);
          const totalMin = steps.reduce((s, x) => s + (x.minutes || 5), 0);
          return (
            <div key={rt.id} className="dp-card dp-between" style={{ padding: 12 }}>
              <div>
                <strong>{rt.title}</strong>
                <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  {steps.map((s) => `${s.name} (${s.minutes}m)`).join(' → ')}
                </div>
              </div>
                <div className="dp-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    onClick={() => void startCountdownTimer(rt.title, totalMin * 60, 'interval', rt.id)}
                  >
                    <Play size={13} /> Run ({totalMin}m)
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Edit routine"
                    aria-label={`Edit ${rt.title}`}
                    onClick={() =>
                      openEditor(setEditingRoutine, {
                        id: rt.id,
                        title: rt.title,
                        stepsText: steps.map((s) => `${s.name} (${s.minutes}m)`).join(', '),
                      })
                    }
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Move routine to Trash"
                    onClick={async () => {
                      await softDeleteRecord(rt.id);
                      pushToast(`Moved routine "${rt.title}" to Trash`, { canUndo: true });
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {habitDialogs}
      </div>
    );
  };
