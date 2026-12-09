import { scopeKey, withScopedRecords, useMinuteClock, useViewActionGuard, useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Droplets,
  ExternalLink,
  Eye,
  MessageSquareHeart,
  Pencil,
  Plus,
  Redo2,
  Sparkles,
  Star,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { isRecordVisibleForProfile, useApp } from '../../core/AppContext';
import { hasAdvancedFeature, isSimpleMode, shouldCarryForwardTasks } from '../../core/interfaceMode';
import { useModuleCapabilitySettings } from '../../core/layout/modulePresentation';
import { useLiveQuery } from 'dexie-react-hooks';
import { addDaysIso, formatDateLocalized, formatTimeDisplay } from '../../core/temporal';
import { computeChoreFreshnessAtDate } from '../../core/recurrence';
import { completeChore } from '../../core/choreActions';
import { choreCompletionDateForView, effectiveChoreDueDate } from '../../core/choreEngine';
import { describeActionFailure, friendlyChoreDate } from './ChoreActionPanels';
import { getDayEvents } from '../../core/periodSpreads';
import { availableTaskGaps, calendarDayAvailability, plannerClock, planningWindow } from '../../core/dayPlanning';
import {
  calendarBlockDuration,
  completeActionAtomically,
  completeWithFeedback,
  minutesToTime,
  timeToMinutes,
} from '../../core/planActions';
import { scheduleMealWithPrepReminder } from '../../core/kitchenActions';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import {
  createIndependentDailyNote,
  DAILY_NOTES_MODES,
  findCanonicalDailyNote,
  getNotesForPlannerDate,
  getOrCreateDailyJournal,
  reorderDailyNotesForDate,
} from '../../core/dailyNotes';
import { PeriodNavToolbar } from '../../components/Common/PeriodNavToolbar';
import { createId, db, DEFAULT_MODULE_PREFS, storeBlob } from '../../core/db';
import { getDailyFact, getFactTopics } from '../../data/facts';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { WeatherCard } from '../../components/Common/WeatherCard';
import { SmartHomeWidget } from '../../components/Common/SmartHomeWidget';
import { ListeningStatsSummary, MusicWidget } from '../../components/Common/MusicWidget';
import { ModuleSettingsAccess, useModuleSettingsEntry } from '../../components/Common/ModuleSettingsAccess';
import { SegmentedTabs } from '../../components/Common/Mobile';
import {
  menuEntriesFor, PhoneDetailSheet, PhoneItemRow, PhoneSection, PhoneToolbar, PhoneToolbarButton, phoneDayLabel, phoneDayPhrase, SurfaceActionProxy,
  useModuleSurface, type SurfaceHandler,
} from '../../components/Common/PhoneKit';
import { SafeInput, SafeTextarea, type LocalSaveState } from '../../components/Common/SafeTextEditor';
import { TaskTimeSlotDialog, type TaskTimeSlotRequest } from '../../components/Common/TaskTimeSlotDialog';
import { DecimalInput, IntegerInput, SuggestInput } from '../../components/Common/Fields';
import { PhoneDisclosure, PhoneFab, PhoneFormSheet, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import type {
  CalendarEventPayload,
  ChorePayload,
  DailyNotesMode,
  DiaryPayload,
  EventRetrospective,
  FoodLogPayload,
  LifeRecord,
  ModuleCustomizationPrefs,
  NotePayload,
  TaskPayload,
  ThoughtPayload,
} from '../../core/types';
import { completionKindOf, completionToast, newOperationId } from '../../core/completionFeedback';

const MOODS = ['Great', 'Good', 'Okay', 'Low', 'Rough'] as const;
const OUTCOMES: Array<EventRetrospective['outcome']> = ['Great', 'Good', 'Okay', 'Tough'];
const DAILY_NOTE_SAVE_LABELS: Record<LocalSaveState, string> = {
  clean: '', unsaved: 'Unsaved changes', saving: 'Saving locally…', saved: 'Saved locally',
};

type QuickAddKind = 'event' | 'task' | 'chore' | 'meal' | 'timer' | 'note' | 'thought';

export const TodaySpread: React.FC<{ renderDecorOverlay?: (spreadKey: string) => React.ReactNode }> = ({
  renderDecorOverlay,
}) => {
  const {
    settings,
    patchSettings,
    records,
    logicalToday,
    activeDate,
    setActiveDate,
    setActiveView,
    setSelectedNoteId,
    openDailyNotesArchive,
    openEventInCalendar,
    pushToast,
    startCountdownTimer,
    setInspectedRecordId,
    openPeriodSpread,
  } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));
  const [expandedDailyNote, setExpandedDailyNote] = useState<string | null>(null);
  const [dailyNotesQuery, setDailyNotesQuery] = useState('');
  const [dailyNotesLimit, setDailyNotesLimit] = useState(25);
  const [journalSaveState, setJournalSaveState] = useState<LocalSaveState>('clean');
  const [dailyNoteSaveState, setDailyNoteSaveState] = useState<LocalSaveState>('clean');
  const [timeSlotRequest, setTimeSlotRequest] = useState<TaskTimeSlotRequest | null>(null);
  const mp = useMemo<ModuleCustomizationPrefs>(
    () => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }),
    [settings.modulePrefs]
  );
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskDraft, setEditingTaskDraft] = useState('');

  const commitTodayTaskTitle = async (t: LifeRecord<TaskPayload>) => {
    const trimmed = editingTaskDraft.trim();
    setEditingTaskId(null);
    if (!trimmed || trimmed === t.title) return;
    await updateRecord<TaskPayload>(t.id, (c) => ({ ...c, title: trimmed }));
    pushToast(`Renamed task to "${trimmed}"`, { canUndo: true });
  };

  const nowDate = useMinuteClock(activeDate === logicalToday);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [factOffset, setFactOffset] = useState(0);
  const [addingFactOpen, setAddingFactOpen] = useState(false);
  const [customFactTopic, setCustomFactTopic] = useState('Personal Quote');
  const [customFactText, setCustomFactText] = useState('');
  const [showActualRail, setShowActualRail] = useState(false);
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const [rolloverDismissed, setRolloverDismissed] = useState(false);
  const [pickDateTarget, setPickDateTarget] = useState<string | null>(null);
  const [pickedDateVal, setPickedDateVal] = useState(activeDate);

  // Inline Quick Add Anything to Today without leaving Today Spread!
  const [quickKind, setQuickKind] = useState<QuickAddKind>('event');
  const [quickTitle, setQuickTitle] = useState('');
  const isPhone = usePhoneMode();
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  // Prompt 2.4 (UX-24-G2): the Phone screen's own state and the user's Module customization for it.
  const surface = useModuleSurface('today');
  const settingsEntry = useModuleSettingsEntry('today');
  const [phoneSegment, setPhoneSegment] = useState<'plan' | 'notes' | 'glance'>('plan');
  const [phoneEventId, setPhoneEventId] = useState<string | null>(null);
  const [phoneEventPast, setPhoneEventPast] = useState(false);
  const [phoneTaskId, setPhoneTaskId] = useState<string | null>(null);
  const [phoneShowEarlier, setPhoneShowEarlier] = useState(false);
  const [phoneDateOpen, setPhoneDateOpen] = useState(false);
  const [phoneDateDraft, setPhoneDateDraft] = useState(activeDate);
  const [quickStartTime, setQuickStartTime] = useState(() => {
    const n = plannerClock(new Date(), settings.defaultTimeZone);
    const rounded = Math.ceil((n.minute + 15) / 15) * 15;
    return minutesToTime(Math.min(23 * 60, rounded));
  });
  const [quickDurationMin, setQuickDurationMin] = useState(45);
  const [quickTimerSec, setQuickTimerSec] = useState(0);
  // Prompt 2.2: quick-add number fields that hold a draft which cannot be saved; Add waits until they are fixed.
  const [quickInvalid, setQuickInvalid] = useState<Record<string, boolean>>({});
  const [quickChoreRoom, setQuickChoreRoom] = useState('Home');
  const [quickMealSlot, setQuickMealSlot] = useState<'breakfast' | 'lunch' | 'dinner' | 'snack'>('dinner');
  const [quickPinTop3, setQuickPinTop3] = useState(false);
  const [quickEventCategoryId, setQuickEventCategoryId] = useState(settings.eventCategories[1]?.id ?? settings.eventCategories[0]?.id ?? 'cat_personal');
  const [quickShareFamily, setQuickShareFamily] = useState(false);
  const [quickImportant, setQuickImportant] = useState(false);

  // Real "Log Actual Time" Modal state (compare when an event ACTUALLY happened vs Planned)
  const [actualEvent, setActualEvent] = useState<LifeRecord<CalendarEventPayload> | null>(null);
  const [actualStartVal, setActualStartVal] = useState('09:00');
  const [actualEndVal, setActualEndVal] = useState('10:00');
  const [actualNoteVal, setActualNoteVal] = useState('');
  // Prompt 2.2 (S25.08): the time log is a protected draft; closing it with changes asks first.
  const actualOriginal = useRef('');
  const retroOriginal = useRef('');

  // Event Retrospective ("How did it go?") Modal state
  const [retroEvent, setRetroEvent] = useState<LifeRecord<CalendarEventPayload> | null>(null);
  const [retroOutcome, setRetroOutcome] = useState<EventRetrospective['outcome']>('Good');
  const [retroRating, setRetroRating] = useState<1 | 2 | 3 | 4 | 5>(4);
  const [retroNote, setRetroNote] = useState('');
  const todayPhotoInputRef = React.useRef<HTMLInputElement | null>(null);


  const clock = useMemo(() => plannerClock(nowDate, settings.defaultTimeZone), [nowDate, settings.defaultTimeZone]);
  const nowMin = clock.minute;
  const isViewingToday = activeDate === logicalToday;
  const isPastDay = activeDate < logicalToday;
  const yesterday = addDaysIso(activeDate, -1);

  // Collections are kept stable during local form edits.
  const allTasks = useMemo(() => records.filter((r) => r.type === 'task') as Array<LifeRecord<TaskPayload>>, [records]);
  const allChores = useMemo(() => records.filter((r) => r.type === 'chore' && r.status === 'active') as Array<
    LifeRecord<ChorePayload>
  >, [records]);
  const allEvents = useMemo(() => records.filter((r) => r.type === 'event') as Array<LifeRecord<CalendarEventPayload>>, [records]);

  const todayTasks = useMemo(
    () => allTasks.filter((t) => t.doDate === activeDate),
    [allTasks, activeDate]
  );

  const maxFavs = settings.maxFavorites; // null/undefined = unlimited!
  const topThree = useMemo(() => {
    const pinned = allTasks.filter((t) => t.payload.pinnedTop3Date === activeDate);
    return typeof maxFavs === 'number' && maxFavs > 0 ? pinned.slice(0, maxFavs) : pinned;
  }, [allTasks, activeDate, maxFavs]);

  // Upcoming Important Items across configurable future window (Section 11)
  const upcomingHorizonDays = settings.todayUpcomingDays ?? 14;
  const upcomingImportantItems = useMemo(() => {
    const endCutoff = addDaysIso(activeDate, Math.max(1, upcomingHorizonDays));
    const items: Array<{ id: string; date: string; title: string; badge: string; view: 'calendar' | 'tasks' | 'events' }> = [];
    for (const ev of allEvents) {
      if (ev.payload.startDate > activeDate && ev.payload.startDate <= endCutoff && (ev.isImportant || ev.payload.importance === 'must_do')) {
        items.push({ id: ev.id, date: ev.payload.startDate, title: `${ev.payload.emoji || '📅'} ${ev.title}`, badge: 'Event', view: 'calendar' });
      }
    }
    for (const t of allTasks) {
      if (t.status !== 'active') continue;
      const targetD = t.dueDate || t.doDate;
      if (targetD && targetD > activeDate && targetD <= endCutoff && (t.isImportant || t.priority === 'urgent' || t.priority === 'high')) {
        items.push({ id: t.id, date: targetD, title: `✅ ${t.title}`, badge: t.dueDate ? 'Hard Due' : t.priority || 'Task', view: 'tasks' });
      }
    }
    return items.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10);
  }, [allEvents, allTasks, activeDate, upcomingHorizonDays]);

  const activeWeekday = useMemo(() => {
    const [y, m, d] = activeDate.split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1).getDay();
  }, [activeDate]);

  const customDailySections = useMemo(() => {
    const list = settings.customDailyNoteSections ?? [];
    const isWeekend = activeWeekday === 0 || activeWeekday === 6;
    return list.filter((s) => {
      if (!s.visible) return false;
      if (s.id === 'sec_tonight' && !mp.todayShowTonight) return false;
      if (s.id === 'sec_gratitude' && !mp.todayShowGratitude) return false;
      if (s.schedule === 'weekdays' && isWeekend) return false;
      if (s.schedule === 'weekends' && !isWeekend) return false;
      return true;
    });
  }, [settings.customDailyNoteSections, activeWeekday, mp.todayShowTonight, mp.todayShowGratitude]);

  const todayFoodLogs = useMemo(
    () => (records.filter((r) => r.type === 'food_log') as Array<LifeRecord<FoodLogPayload>>).filter((f) => f.payload.date === activeDate),
    [records, activeDate]
  );

  const yesterdayLeftovers = useMemo(
    () =>
      allTasks.filter(
        (t) =>
          t.status === 'active' &&
          (t.doDate === yesterday || t.payload.pinnedTop3Date === yesterday)
      ),
    [allTasks, yesterday]
  );

  const daySchedule = useMemo(() => getDayEvents(activeDate, allEvents), [activeDate, allEvents]);
  const dayEvents = useMemo(() => [...new Map(daySchedule.map(entry => [entry.event.id, entry.event])).values()]
    .sort((a, b) => (a.payload.startTime || '00:00').localeCompare(b.payload.startTime || '00:00')), [daySchedule]);

  // Split into Still Upcoming Today vs Earlier Today!
  const { upcomingEvents, pastEvents } = useMemo(() => {
    if (!isViewingToday) {
      return isPastDay
        ? { upcomingEvents: [] as Array<LifeRecord<CalendarEventPayload>>, pastEvents: dayEvents }
        : { upcomingEvents: dayEvents, pastEvents: [] as Array<LifeRecord<CalendarEventPayload>> };
    }
    const up: Array<LifeRecord<CalendarEventPayload>> = [];
    const past: Array<LifeRecord<CalendarEventPayload>> = [];
    for (const ev of dayEvents) {
      if (ev.payload.allDay || !ev.payload.startTime) {
        up.push(ev);
      } else {
        if (daySchedule.some(entry => entry.event.id === ev.id && entry.endMin > nowMin)) up.push(ev);
        else past.push(ev);
      }
    }
    return { upcomingEvents: up, pastEvents: past };
  }, [dayEvents, daySchedule, isViewingToday, isPastDay, nowMin]);

  const availability = useMemo(() => calendarDayAvailability(allEvents, activeDate, settings.defaultTimeZone),
    [allEvents, activeDate, settings.defaultTimeZone]);
  const plannedMinutes = useMemo(() => daySchedule.reduce((sum, entry) => sum + entry.minutes, 0), [daySchedule]);
  const capacityMinutes = settings.dailyCapacityHours * 60;
  const overScheduled = plannedMinutes > capacityMinutes;

  const window = useMemo(() => planningWindow(settings), [settings.preferredDailyEndTime, settings.allowSchedulePastEndTime]);
  const freeGaps = useMemo(() => availableTaskGaps(availability.busy, activeDate, clock, window, 30),
    [availability, activeDate, clock, window]);
  const unscheduledTasks = useMemo(() => todayTasks.filter(task =>
    task.status === 'active' && !availability.linkedTaskIds.has(task.id)), [todayTasks, availability]);

  const { overdueChores, dueChores } = useMemo(() => {
    const overdueChores: typeof allChores = [], dueChores: typeof allChores = [];
    for (const c of allChores) { const status = computeChoreFreshnessAtDate(c.payload, activeDate).status; if (status === 'overdue') overdueChores.push(c); else if (status === 'due_today') dueChores.push(c); }
    return { overdueChores, dueChores };
  }, [allChores, activeDate]);
  // Chores ticked while viewing a past day are recorded on that day; a future day records today.
  const choreDoneDate = choreCompletionDateForView(activeDate, logicalToday);
  const openTaskCount = allTasks.filter((t) => t.status === 'active').length;

  const diaryRecord = records.find(
    (r) => r.type === 'diary' && (r.payload as unknown as DiaryPayload).date === activeDate
  ) as LifeRecord<DiaryPayload> | undefined;

  const diary: DiaryPayload = diaryRecord?.payload ?? { date: activeDate };

  const dailyNotesMode = settings.dailyNotesMode ?? 'both';
  // Prompt 2.4: the module's own presentation decides Simple or full capability here.
  const capabilitySettings = useModuleCapabilitySettings();
  const simpleMode = isSimpleMode(capabilitySettings);
  const allowIndependentDailyNotes = hasAdvancedFeature(capabilitySettings, 'independent_daily_notes');
  const allowCarryForward = shouldCarryForwardTasks(capabilitySettings);
  const effectiveDailyNotesMode: DailyNotesMode =
    simpleMode && !allowIndependentDailyNotes ? 'journal' : dailyNotesMode;
  const canonicalDailyNote = useMemo(
    () => findCanonicalDailyNote(records, activeDate),
    [records, activeDate]
  );
  const dateLinkedNotes = useMemo(
    () => getNotesForPlannerDate(records, activeDate),
    [records, activeDate]
  );
  const dailyNotesText = canonicalDailyNote?.payload.content ?? diary.dailyNotes ?? '';
  const initialJournalKey = `today:${scopeKey(settings)}:${activeDate}:dailyNotes`;
  const journalDraft = useLiveQuery(async () => {
    const draft = await db.drafts.get(initialJournalKey);
    return draft?.reason === 'error' || draft?.reason === 'interrupted' ? draft : undefined;
  }, [initialJournalKey]);
  const dailyNoteOptions = {
    diaryRecordId: diaryRecord?.id ?? null,
    workspaceId: settings.activeWorkspaceId,
    ownerProfileId: settings.activeProfileId === 'all' ? null : settings.activeProfileId,
  };
  const journalScope = {
    workspaceId: settings.activeWorkspaceId,
    profileId: diary.dailyNotes ? diaryRecord?.ownerProfileId ?? settings.activeProfileId : settings.activeProfileId,
  };
  const journalSource = { diaryRecordId: diary.dailyNotes ? diaryRecord?.id : undefined };
  const openNote = (id: string) => {
    setSelectedNoteId(id);
    setActiveView('notes');
  };

  const saveNoteBody = async (id: string, value: string, previousValue: string) => {
    const result = await updateRecord<NotePayload>(id, (current) => {
      if (current.type !== 'note' || current.workspaceId !== dailyNoteOptions.workspaceId || current.deletedAt ||
        !isRecordVisibleForProfile(current, settings.activeProfileId)) {
        throw new Error('The note is unavailable. Your edit is kept in draft recovery.');
      }
      if ((current.payload.content ?? '') !== previousValue && current.payload.content !== value) {
        pushToast('This note has a newer edit. Your draft is kept locally.', { tone: 'warn' });
        throw new Error('The note has a newer edit');
      }
      return { ...current, payload: { ...current.payload, content: value } };
    }, { skipUndo: true, skipRevision: true });
    if (!result) throw new Error('The note is unavailable. Your edit is kept in draft recovery.');
  };
  const saveCanonicalDailyNotes = async (value: string, { previousValue }: { previousValue: string }) => {
    if (canonicalDailyNote) return saveNoteBody(canonicalDailyNote.id, value, previousValue);
    const { note, created } = await getOrCreateDailyJournal(activeDate, journalScope, value, journalSource);
    if (!created && note.payload.content !== value) await saveNoteBody(note.id, value, previousValue);
  };

  const saveDiaryField = async (patch: Partial<DiaryPayload>) => {
    await withScopedRecords(settings, 'diary', async (fresh) => {
      const current = fresh.find(r => (r.payload as DiaryPayload).date === activeDate);
      if (current) {
        await updateRecord<DiaryPayload>(current.id, c => ({ ...c, payload: { ...c.payload, ...patch } }), { skipUndo: true });
      } else {
        await createRecord<DiaryPayload>('diary', `Daily Reflection — ${activeDate}`, { ...patch, date: activeDate }, { category: 'Diary', tags: ['reflection'], workspaceId: settings.activeWorkspaceId, ownerProfileId: settings.activeProfileId === 'all' ? null : settings.activeProfileId }, { skipUndo: true });
      }
    });
  };

  // Unified Inline Quick Add for Today Spread
  const handleInlineQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickTitle.trim();
    if (!text && quickKind !== 'timer') return;

    if (quickKind === 'event') {
      const cat = settings.eventCategories.find((c) => c.id === quickEventCategoryId) ?? settings.eventCategories[0];
      if (!quickStartTime || !Number.isFinite(quickDurationMin)) { pushToast('Enter a valid start time and duration.', { tone: 'warn' }); return; }
      const endMinute = timeToMinutes(quickStartTime) + Math.max(15, quickDurationMin);
      const endTime = minutesToTime(endMinute % 1440);
      await createRecord<CalendarEventPayload>(
        'event',
        text,
        {
          startDate: activeDate,
          endDate: addDaysIso(activeDate, Math.floor(endMinute / 1440)),
          startTime: quickStartTime,
          endTime,
          allDay: false,
          floating: false,
          timeZone: settings.defaultTimeZone,
          style: 'soft',
          emoji: cat?.emoji || '📌',
          eventStatus: 'confirmed',
          remindersMin: [settings.notificationPrefs.eventLeadMinutes],
        },
        {
          category: cat?.name || 'Personal',
          color: cat?.color || '#a97434',
          sharedWithAll: quickShareFamily,
          isImportant: quickImportant,
        }
      );
      pushToast(`Added event "${text}" at ${formatTimeDisplay(quickStartTime, settings.timeFormat)}`, { canUndo: true });
    } else if (quickKind === 'task') {
      const canPin = maxFavs === null || maxFavs === undefined || topThree.length < maxFavs;
      await createRecord<TaskPayload>(
        'task',
        text,
        {
          subtasks: [],
          boardColumn: 'next',
          pinnedTop3Date: quickPinTop3 && canPin ? activeDate : null,
        },
        {
          doDate: activeDate,
          estimateMin: quickDurationMin || 25,
          sharedWithAll: quickShareFamily,
          isImportant: quickImportant,
        }
      );
      pushToast(`Added task "${text}" to Today`, { canUndo: true });
    } else if (quickKind === 'chore') {
      await createRecord<ChorePayload>(
        'chore',
        text,
        {
          room: quickChoreRoom.trim() || 'Home',
          choreMode: 'after_completion',
          intervalDays: 3,
          difficulty: 2,
          checklist: [],
          linkedSupplies: [],
          nextDueDate: activeDate,
          completions: [],
        },
        {
          estimateMin: 15,
          category: quickChoreRoom.trim() || 'Home',
          sharedWithAll: quickShareFamily,
          isImportant: quickImportant,
        }
      );
      pushToast(`Added chore "${text}" due ${activeDate}`, { canUndo: true });
    } else if (quickKind === 'meal') {
      await scheduleMealWithPrepReminder({
        date: activeDate,
        slot: quickMealSlot,
        entryType: 'text',
        title: text,
        addPrepReminder: false,
      });
      await createRecord<FoodLogPayload>(
        'food_log',
        text,
        {
          date: activeDate,
          time: minutesToTime(nowMin),
          mealCategory: quickMealSlot,
          foodName: text,
        },
        {},
        { skipUndo: true }
      );
      pushToast(`Logged ${quickMealSlot}: "${text}" (synced to Meal Planner & Food History!)`, { canUndo: true });
    } else if (quickKind === 'timer') {
      const totalSec = Math.max(1, (quickDurationMin || 0) * 60 + (quickTimerSec || 0));
      await startCountdownTimer(text || 'Today Timer', totalSec, 'countdown');
    } else if (quickKind === 'note') {
      if (dailyNotesMode === 'journal') {
        const journal = canonicalDailyNote ? { note: canonicalDailyNote, created: false }
          : await getOrCreateDailyJournal(activeDate, journalScope, [dailyNotesText, text].filter(Boolean).join('\n\n'), journalSource);
        if (!journal.created) {
          const updated = await updateRecord<NotePayload>(journal.note.id, (current) => {
            if (current.deletedAt || !isRecordVisibleForProfile(current, settings.activeProfileId)) {
              throw new Error('The daily journal is no longer available.');
            }
            return {
              ...current,
              payload: { ...current.payload, content: [current.payload.content, text].filter(Boolean).join('\n\n') },
            };
          });
          if (!updated) throw new Error('The daily journal is no longer available.');
        }
        pushToast('Added to the daily journal', { canUndo: !journal.created });
      } else {
        const note = await createIndependentDailyNote(activeDate, text, dailyNoteOptions, `# ${text}\n`);
        setExpandedDailyNote(note.id);
        pushToast('Daily note created', { canUndo: true });
      }
    } else if (quickKind === 'thought') {
      await createRecord<ThoughtPayload>('thought', text.slice(0, 64), {
        content: text,
        source: 'keyboard',
      });
      pushToast('Captured thought to Thought Inbox', { canUndo: true });
    }

    setQuickTitle('');
    setQuickPinTop3(false);
    setQuickShareFamily(false);
    setQuickImportant(false);
    setQuickAddOpen(false);
  };

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;
    await createRecord<TaskPayload>(
      'task',
      title,
      { subtasks: [], boardColumn: 'next' },
      { doDate: activeDate, estimateMin: 30 }
    );
    setNewTaskTitle('');
    pushToast(`Added "${title}" to Today`, { canUndo: true });
  };

  const toggleTop3 = async (task: LifeRecord<TaskPayload>) => {
    const pinned = task.payload.pinnedTop3Date === activeDate;
    if (!pinned && typeof maxFavs === 'number' && maxFavs > 0 && topThree.length >= maxFavs) {
      pushToast(`Favorites cap (${maxFavs}) reached — raise or set Unlimited in Today Settings.`);
      return;
    }
    await updateRecord<TaskPayload>(
      task.id,
      (cur) => ({ ...cur, payload: { ...cur.payload, pinnedTop3Date: pinned ? null : activeDate } }),
      { undoLabel: pinned ? 'Unpinned from Favorites' : 'Pinned to Favorites' }
    );
  };

  const openRetroModal = (ev: LifeRecord<CalendarEventPayload>) => {
    setRetroEvent(ev);
    setRetroOutcome(ev.payload.retrospective?.outcome ?? 'Good');
    setRetroRating(ev.payload.retrospective?.rating ?? 4);
    setRetroNote(ev.payload.retrospective?.note ?? '');
    retroOriginal.current = JSON.stringify([ev.payload.retrospective?.outcome ?? 'Good', ev.payload.retrospective?.rating ?? 4, ev.payload.retrospective?.note ?? '']);
  };

  const openActualModal = (ev: LifeRecord<CalendarEventPayload>) => {
    const start = ev.payload.actualStartTime || ev.payload.startTime || '09:00';
    const end = ev.payload.actualEndTime || ev.payload.endTime || minutesToTime(nowMin);
    const note = ev.payload.actualNote || '';
    actualOriginal.current = JSON.stringify([start, end, note]);
    setActualEvent(ev);
    setActualStartVal(start);
    setActualEndVal(end);
    setActualNoteVal(note);
  };

  const sharedImportantToday = useMemo(
    () =>
      dayEvents.filter((ev) => ev.isImportant && (ev.sharedWithAll || (ev.sharedWithProfileIds?.length ?? 0) > 0)),
    [dayEvents]
  );

  const renderEventRow = (ev: LifeRecord<CalendarEventPayload>, isPast: boolean) => {
    const startM = ev.payload.startTime ? timeToMinutes(ev.payload.startTime) : null;
    const endM = ev.payload.endTime ? timeToMinutes(ev.payload.endTime) : null;
    const happeningNow = isViewingToday && startM !== null && endM !== null && nowMin >= startM && nowMin < endM;
    const minsUntil = isViewingToday && startM !== null && startM > nowMin ? startM - nowMin : null;

    let actualVarianceLabel = '';
    if (ev.payload.actualStartTime && ev.payload.actualEndTime && startM !== null && endM !== null) {
      const plannedDur = Math.max(1, endM - startM);
      const actualDur = Math.max(1, timeToMinutes(ev.payload.actualEndTime) - timeToMinutes(ev.payload.actualStartTime));
      const delta = actualDur - plannedDur;
      actualVarianceLabel = delta === 0 ? 'on plan' : delta > 0 ? `+${delta}m over` : `${Math.abs(delta)}m shorter`;
    }

    const ownerProf = ev.ownerProfileId
      ? settings.familyProfiles.find((p) => p.id === ev.ownerProfileId)
      : null;

    return (
      <div
        key={ev.id}
        className="dp-card dp-between"
        style={{
          padding: '8px 12px',
          borderInlineStart: `4px solid ${ev.color || 'var(--dp-accent)'}`,
          opacity: ev.status === 'done' || isPast ? 0.8 : 1,
          cursor: 'pointer',
        }}
        onClick={() => openEventInCalendar(ev.id, activeDate)}
        title="Click to open this event in Flow Calendar"
      >
        <div className="dp-row" style={{ flex: 1 }}>
          {ev.payload.linkedActionId && (
            <input
              type="checkbox"
              aria-label={`Complete ${ev.title}`}
              checked={ev.status === 'done'}
              onClick={(e) => e.stopPropagation()}
              onChange={async () => {
                const result = await completeActionAtomically(ev.id, { completedDateIso: activeDate });
                if (result && !result.ok) {
                  pushToast(describeActionFailure(result), { tone: 'warn' });
                  return;
                }
                pushToast(`Synced "${ev.title}" across Today, Tasks & Calendar`, { canUndo: true });
              }}
            />
          )}
          <div>
            <div className="dp-row" style={{ gap: 6 }}>
              <strong style={{ textDecoration: ev.status === 'done' ? 'line-through' : undefined }}>
                {ev.isImportant ? '★ ' : ''}
                {ev.payload.emoji ? `${ev.payload.emoji} ` : ''}
                {ev.title}
              </strong>
              {ev.category && <span className="dp-pill">{ev.category}</span>}
              {(ev.sharedWithAll || (ev.sharedWithProfileIds?.length ?? 0) > 0) && (
                <span className="dp-pill highlight">
                  🏡 {ownerProf ? `Shared by ${ownerProf.name}` : 'Shared Family'}
                </span>
              )}
              {happeningNow && (
                <span className="dp-pill" style={{ borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)' }}>
                  ● Now
                </span>
              )}
              {minsUntil !== null && (
                <span className="dp-pill highlight">
                  in {minsUntil >= 60 ? `${Math.floor(minsUntil / 60)}h ${minsUntil % 60}m` : `${minsUntil}m`}
                </span>
              )}
              {ev.payload.retrospective && (
                <span className="dp-pill">
                  {ev.payload.retrospective.outcome} ({'★'.repeat(ev.payload.retrospective.rating)})
                </span>
              )}
            </div>
            <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
              {ev.payload.allDay
                ? 'All day'
                : `Planned: ${formatTimeDisplay(ev.payload.startTime || '09:00', settings.timeFormat)} – ${formatTimeDisplay(ev.payload.endTime || '10:00', settings.timeFormat)}`}
              {ev.payload.location ? ` · 📍 ${ev.payload.location}` : ''}
              {ev.payload.actualStartTime && (
                <span style={{ color: 'var(--dp-accent-2)', fontWeight: 600 }}>
                  {' '}· Actual: {formatTimeDisplay(ev.payload.actualStartTime, settings.timeFormat)}–
                  {formatTimeDisplay(ev.payload.actualEndTime || ev.payload.actualStartTime, settings.timeFormat)}
                  {actualVarianceLabel ? ` (${actualVarianceLabel})` : ''}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="dp-row" onClick={(e) => e.stopPropagation()}>
          {(showActualRail || isPast || happeningNow) && !ev.payload.allDay && (
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              title="Record when this event ACTUALLY started and ended to compare against your plan"
              onClick={() => openActualModal(ev)}
            >
              {ev.payload.actualStartTime ? 'Edit Actual' : 'Log Actual'}
            </button>
          )}
          {(isPast || ev.status === 'done') && (
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              title="Log how this event went"
              onClick={() => openRetroModal(ev)}
            >
              <MessageSquareHeart size={13} /> {ev.payload.retrospective ? 'Edit Review' : 'How did it go?'}
            </button>
          )}
          <button
            type="button"
            className="dp-icon-btn"
            title="Jump to this event in Flow Calendar"
            aria-label={`Open ${ev.title} in Flow Calendar`}
            onClick={() => openEventInCalendar(ev.id, activeDate)}
          >
            <ExternalLink size={14} />
          </button>
        </div>
      </div>
    );
  };

  const factResult = getDailyFact(activeDate, factOffset, settings.customFactsDeck, settings.factTopicFilter);
  const dailyFact = factResult.fact;
  const factTopics = useMemo(() => getFactTopics(settings.customFactsDeck), [settings.customFactsDeck]);
  const spreadPaper =
    settings.spreadPaperOverrides[`today:${activeDate}`] ??
    settings.spreadPaperOverrides.today ??
    settings.paperMaterial;

  // Low-Energy / Overwhelmed Mode
  if (settings.lowEnergyMode) {
    const mustDoEvents = upcomingEvents.filter((e) => e.payload.importance === 'must_do');
    return (
      <div className="dp-paper-sheet dp-stack" data-paper={spreadPaper} style={{ padding: 'var(--dp-space-5)', maxWidth: 720, margin: '0 auto' }}>
        <div className="dp-between">
          <div>
            <h2>Calm / Low-Energy Mode</h2>
            <p className="dp-muted" style={{ margin: '4px 0 0' }}>
              Just the essentials still ahead for {formatDateLocalized(activeDate, settings.locale)}.
            </p>
          </div>
          <button type="button" className="dp-btn" onClick={() => void patchSettings({ lowEnergyMode: false })}>
            Return to Full Spread
          </button>
        </div>

        <div className="dp-card dp-between">
          <div>
            <strong>Gentle 10-Minute Start</strong>
            <div className="dp-muted" style={{ fontSize: '0.84rem' }}>
              Pick one tiny step and let a quiet 10m timer carry you.
            </div>
          </div>
          <button
            type="button"
            className="dp-btn dp-btn-primary"
            onClick={() => void startCountdownTimer('Gentle 10m Focus', 10 * 60, 'countdown')}
          >
            <Timer size={16} /> Start 10m Timer
          </button>
        </div>

        <div className="dp-card dp-stack">
          <h4>Top 1–3 Priorities</h4>
          {topThree.length === 0 ? (
            <p className="dp-muted" style={{ margin: 0 }}>No Top Three pinned yet.</p>
          ) : (
            topThree.map((t) => (
              <label key={t.id} className="dp-row" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={t.status === 'done'}
                  onChange={() => void completeWithFeedback(t, activeDate, pushToast, describeActionFailure)}
                />
                <span style={{ textDecoration: t.status === 'done' ? 'line-through' : undefined }}>{t.title}</span>
              </label>
            ))
          )}
        </div>

        <div className="dp-card dp-stack">
          <h4>Upcoming Must-Do Commitments ({mustDoEvents.length})</h4>
          {mustDoEvents.length === 0 ? (
            <p className="dp-muted" style={{ margin: 0 }}>No upcoming Must-Do events remaining today.</p>
          ) : (
            mustDoEvents.map((ev) => renderEventRow(ev, false))
          )}
        </div>
      </div>
    );
  }

  // Shared by every layout: the Add to Today form, the right-hand page's notes and widgets, and the day's dialogs.
  const quickAddSheet = (
    <PhoneFormSheet phone={isPhone} open={quickAddOpen} onClose={() => setQuickAddOpen(false)} title="Add to Today"
      dirty={Boolean(quickTitle.trim())} discardTitle="Discard this entry?" onDiscard={() => setQuickTitle('')}>
    <form className="dp-card dp-stack dp-no-print" style={{ padding: 12, gap: 10 }} onSubmit={guardForm('form-1', handleInlineQuickAdd)}>
      <div className="dp-row" style={{ gap: 5 }}>
        <strong style={{ fontSize: '0.82rem', marginInlineEnd: 4 }}>Add to Today:</strong>
        {(
          [
            ['event', '+ Event'],
            ['task', '+ Task'],
            ['chore', '+ Chore'],
            ['meal', '+ Meal'],
            ['timer', '+ Timer'],
            ['note', dailyNotesMode === 'journal' ? 'Add to journal' : '+ Note'],
            ['thought', '+ Thought'],
          ] as Array<[QuickAddKind, string]>
        ).map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            className={`dp-btn dp-btn-sm ${quickKind === k ? 'dp-btn-primary' : ''}`}
            onClick={() => setQuickKind(k)}
          >
            {lbl}
          </button>
        ))}
      </div>

      <div className="dp-row">
        <input
          className="dp-input"
          style={{ flex: 2, minWidth: 180 }}
          placeholder={
            quickKind === 'event'
              ? 'Event title (added straight to Today & Calendar)…'
              : quickKind === 'task'
                ? 'Task for Today…'
                : quickKind === 'chore'
                  ? 'Chore due today…'
                  : quickKind === 'meal'
                    ? 'Meal idea (e.g., Roasted Salmon)…'
                    : quickKind === 'timer'
                      ? 'Timer label (e.g., Steep tea, Plank)…'
                      : quickKind === 'note'
                        ? 'New note title for Today…'
                        : 'Quick thought brain dump…'
          }
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
        />

        {quickKind === 'event' && (
          <>
            <select
              aria-label="Event category"
              className="dp-select"
              style={{ width: 'auto' }}
              value={quickEventCategoryId}
              onChange={(e) => setQuickEventCategoryId(e.target.value)}
            >
              {settings.eventCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name}
                </option>
              ))}
            </select>
            <input type="time" aria-label="Event start time" className="dp-input" style={{ width: 122 }} value={quickStartTime} onChange={(e) => setQuickStartTime(e.target.value)} />
            <IntegerInput className="dp-field-xs" label="Duration minutes" hideLabel unit="min" min={5} max={480} value={quickDurationMin}
              onCommit={(next) => { if (next !== null) setQuickDurationMin(next); }} onValidityChange={(ok) => setQuickInvalid((s) => ({ ...s, duration: !ok }))} />
          </>
        )}

        {quickKind === 'task' && (
          <label className="dp-row" style={{ fontSize: '0.82rem' }}>
            <input type="checkbox" checked={quickPinTop3} onChange={(e) => setQuickPinTop3(e.target.checked)} />
            <span>Pin Top 3</span>
          </label>
        )}

        {quickKind === 'chore' && (
          <>
            <SuggestInput suggestions={['Kitchen', 'Bathroom', 'Bedroom', 'Living Room', 'Laundry', 'Garage', 'Yard', 'Office', 'Home']} className="dp-input" style={{ width: 130 }} value={quickChoreRoom} onChange={(e) => setQuickChoreRoom(e.target.value)} placeholder="Room…" />
          </>
        )}

        {quickKind === 'meal' && (
          <select aria-label="Meal slot" className="dp-select" style={{ width: 'auto' }} value={quickMealSlot} onChange={(e) => setQuickMealSlot(e.target.value as typeof quickMealSlot)}>
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="dinner">Dinner</option>
            <option value="snack">Snack</option>
          </select>
        )}

        {quickKind === 'timer' && (
          <>
            <IntegerInput className="dp-field-xs" label="Timer minutes" hideLabel unit="m" min={0} max={720} value={quickDurationMin}
              onCommit={(next) => { if (next !== null) setQuickDurationMin(next); }} onValidityChange={(ok) => setQuickInvalid((s) => ({ ...s, timerMin: !ok }))} />
            <IntegerInput className="dp-field-xs" label="Timer seconds" hideLabel unit="s" min={0} max={59} value={quickTimerSec}
              onCommit={(next) => { if (next !== null) setQuickTimerSec(next); }} onValidityChange={(ok) => setQuickInvalid((s) => ({ ...s, timerSec: !ok }))} />
          </>
        )}

        {(quickKind === 'event' || quickKind === 'task' || quickKind === 'chore') && (
          <>
            <label className="dp-row" style={{ fontSize: '0.78rem', cursor: 'pointer' }} title="Share with all family profiles">
              <input type="checkbox" checked={quickShareFamily} onChange={(e) => setQuickShareFamily(e.target.checked)} />
              <span>🏡 Family</span>
            </label>
            <label className="dp-row" style={{ fontSize: '0.78rem', cursor: 'pointer' }} title="Highlight as an important notice">
              <input type="checkbox" checked={quickImportant} onChange={(e) => setQuickImportant(e.target.checked)} />
              <span>★ Important</span>
            </label>
          </>
        )}

        <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"
          disabled={quickKind === 'timer' ? Boolean(quickInvalid.timerMin || quickInvalid.timerSec) : quickKind === 'event' ? Boolean(quickInvalid.duration) : false}>
          <Plus size={14} /> {quickKind === 'timer' ? 'Start' : 'Add'}
        </button>
      </div>
    </form>
    </PhoneFormSheet>
  );
  const notesContent = (
    <>
      {mp.todayShowNotes && (
      <section className="dp-today-notes dp-stack" aria-labelledby="today-notes-heading">
        <div className="dp-today-notes-toolbar">
          <h2 id="today-notes-heading" className="dp-section-title">
            {simpleMode && !allowIndependentDailyNotes ? 'Daily Journal' : 'Daily Notes'}
          </h2>
          {(!simpleMode || allowIndependentDailyNotes) && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => openDailyNotesArchive(activeDate)}>
              <CalendarPlus size={14} aria-hidden="true" /> Open archive
            </button>
          )}
        </div>
        {(!simpleMode || allowIndependentDailyNotes) && (
        <label className="dp-today-notes-mode">
          <span>Daily Notes mode</span>
          <select className="dp-select" value={dailyNotesMode} onChange={(event) => {
            void patchSettings({ dailyNotesMode: event.target.value as DailyNotesMode })
              .catch(() => pushToast('Could not save the Daily Notes mode.', { tone: 'warn' }));
          }}>
            {DAILY_NOTES_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        )}
        {effectiveDailyNotesMode !== 'independent' && (
          <div className="dp-today-note dp-stack">
            <div className="dp-today-notes-toolbar">
              <h3>Daily journal</h3>
              {canonicalDailyNote && (
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => openNote(canonicalDailyNote.id)}>
                  Open journal in Notes
                </button>
              )}
            </div>
            <SafeTextarea
              recordKey={canonicalDailyNote ? `${canonicalDailyNote.id}:body` : initialJournalKey}
              titleHint={`Daily journal · ${activeDate}`}
              externalValue={dailyNotesText}
              onCommit={saveCanonicalDailyNotes}
              onSaveStateChange={setJournalSaveState}
              aria-label="Daily journal"
              className="dp-textarea"
              style={{ minHeight: 130, background: 'transparent' }}
              placeholder="Write in your daily journal…"
            />
            <span role="status" className="dp-muted">{DAILY_NOTE_SAVE_LABELS[journalSaveState]}</span>
            {journalDraft?.key === initialJournalKey && (
              <div className="dp-stack">
                <p role="status">There is a recoverable journal draft for this day.</p>
                <div className="dp-row" style={{ flexWrap: 'wrap' }}>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('restore-journal', async () => {
                    await saveCanonicalDailyNotes(journalDraft.content, { previousValue: dailyNotesText });
                    await db.drafts.where(':id').equals(journalDraft.key)
                      .filter(current => current.updatedAt === journalDraft.updatedAt && current.content === journalDraft.content).delete();
                  })}>Apply recovered draft</button>
                </div>
              </div>
            )}
          </div>
        )}
        {effectiveDailyNotesMode !== 'journal' && (() => {
          const allIndependent = dateLinkedNotes.filter(
            (note) => !note.payload.archived && note.status !== 'archived' && (dailyNotesMode !== 'both' || note.id !== canonicalDailyNote?.id)
          );
          const qLow = dailyNotesQuery.trim().toLowerCase();
          const filteredIndependent = qLow
            ? allIndependent.filter((n) => n.title.toLowerCase().includes(qLow) || (n.payload.content ?? '').toLowerCase().includes(qLow))
            : allIndependent;
          const shownIndependent = filteredIndependent.slice(0, dailyNotesLimit);

          const moveIndependentNote = async (idx: number, dir: -1 | 1) => {
            const targetIdx = idx + dir;
            if (targetIdx < 0 || targetIdx >= allIndependent.length) return;
            const nextIds = allIndependent.map((n) => n.id);
            const [moved] = nextIds.splice(idx, 1);
            nextIds.splice(targetIdx, 0, moved);
            await reorderDailyNotesForDate(activeDate, nextIds);
          };

          return (
          <div className="dp-stack">
            <div className="dp-today-notes-toolbar">
              <h3>{dailyNotesMode === 'both' ? `Other notes (${allIndependent.length})` : `Notes for this day (${allIndependent.length})`}</h3>
              <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('daily-note-create', async () => {
                const note = await createIndependentDailyNote(activeDate, 'Untitled note', dailyNoteOptions);
                setExpandedDailyNote(note.id);
              })}>
                <Plus size={14} aria-hidden="true" /> New daily note
              </button>
            </div>
            {allIndependent.length > 5 && (
              <input
                type="search"
                className="dp-input"
                aria-label="Filter daily notes"
                style={{ fontSize: '0.82rem', padding: '5px 8px' }}
                placeholder={`Search ${allIndependent.length} notes on ${activeDate}…`}
                value={dailyNotesQuery}
                onChange={(e) => setDailyNotesQuery(e.target.value)}
              />
            )}
            {shownIndependent.map((note, idx) => (
                <div className="dp-today-note dp-stack" key={note.id}>
                  <div className="dp-today-notes-toolbar">
                    <button type="button" className="dp-btn dp-btn-ghost dp-today-note-title"
                      aria-expanded={expandedDailyNote === note.id} onClick={() =>
                        setExpandedDailyNote((current) => current === note.id ? null : note.id)
                      }>{note.title}</button>
                    <div className="dp-row" style={{ gap: 4 }}>
                      {!qLow && allIndependent.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="dp-icon-btn"
                            disabled={idx === 0}
                            aria-label={`Move ${note.title} up`}
                            title="Move up"
                            onClick={() => void moveIndependentNote(idx, -1)}
                          >
                            <ArrowUp size={13} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="dp-icon-btn"
                            disabled={idx === allIndependent.length - 1}
                            aria-label={`Move ${note.title} down`}
                            title="Move down"
                            onClick={() => void moveIndependentNote(idx, 1)}
                          >
                            <ArrowDown size={13} aria-hidden="true" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="dp-icon-btn"
                        aria-label={`Inspect ${note.title}`}
                        title="Quick inspect & link records"
                        onClick={() => setInspectedRecordId(note.id)}
                      >
                        <Eye size={13} aria-hidden="true" />
                      </button>
                      <button type="button" className="dp-btn dp-btn-sm"
                        aria-label={`Open ${note.title} in Notes`} onClick={() => openNote(note.id)}>Open in Notes</button>
                    </div>
                  </div>
                  {expandedDailyNote === note.id && (
                    <>
                      <SafeInput
                        recordKey={`${note.id}:title`} externalValue={note.title} aria-label="Daily note title"
                        className="dp-input" onCommit={async (title) => {
                          const result = await updateRecord<NotePayload>(note.id, current => {
                            if (current.deletedAt || current.workspaceId !== settings.activeWorkspaceId ||
                              !isRecordVisibleForProfile(current, settings.activeProfileId)) throw new Error('The note is unavailable.');
                            return { ...current, title: title.trim() || 'Untitled note' };
                          });
                          if (!result) throw new Error('The note is unavailable.');
                        }}
                      />
                      <SafeTextarea
                        recordKey={`${note.id}:body`} titleHint={note.title} externalValue={note.payload.content ?? ''}
                        onCommit={(value, { previousValue }) => saveNoteBody(note.id, value, previousValue)} className="dp-textarea"
                        onSaveStateChange={setDailyNoteSaveState}
                        aria-label="Daily note content" placeholder="Write a note…"
                      />
                      <span role="status" className="dp-muted">{DAILY_NOTE_SAVE_LABELS[dailyNoteSaveState]}</span>
                    </>
                  )}
                </div>
              ))}
            {filteredIndependent.length > shownIndependent.length && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setDailyNotesLimit((n) => n + 50)}
              >
                Show more notes ({filteredIndependent.length - shownIndependent.length} remaining)
              </button>
            )}
          </div>
          );
        })()}
      </section>
      )}

      {/* Unlimited Custom Daily Note Sections (Advanced Mode) */}
      {!simpleMode && customDailySections.length > 0 && (
        <div className="dp-grid-2" style={{ gap: 10 }}>
          {customDailySections.map((sec) => {
            const legacyKey = sec.id === 'sec_tonight' ? 'tonight' : sec.id === 'sec_gratitude' ? 'gratitude' : null;
            const curVal =
              diary.dailyNoteSections?.[sec.id] ??
              (legacyKey === 'tonight' ? diary.tonight : legacyKey === 'gratitude' ? diary.gratitude : '') ??
              '';
            return (
              <label key={sec.id} className="dp-stack" style={{ gap: 4 }}>
                <strong style={{ fontSize: '0.86rem' }}>{sec.emoji} {sec.title}</strong>
                <SafeTextarea
                  recordKey={`today:${scopeKey(settings)}:${activeDate}:sec:${sec.id}`}
                  externalValue={curVal}
                  onCommit={(val) => {
                    const patch: Partial<DiaryPayload> = {
                      dailyNoteSections: { ...(diary.dailyNoteSections ?? {}), [sec.id]: val },
                    };
                    if (legacyKey === 'tonight') patch.tonight = val;
                    if (legacyKey === 'gratitude') patch.gratitude = val;
                    return saveDiaryField(patch);
                  }}
                  className="dp-textarea"
                  style={{ minHeight: settings.todayCompactMode ? 48 : 68, background: 'transparent' }}
                  placeholder={`Write ${sec.title.toLowerCase()}…`}
                />
              </label>
            );
          })}
        </div>
      )}
    </>
  );
  const glanceContent = (
    <>
      {/* Upcoming Important Items (Advanced Mode) */}
      {!simpleMode && upcomingImportantItems.length > 0 && (
        <div className="dp-card dp-stack" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
          <div className="dp-between">
            <strong style={{ fontSize: '0.86rem' }}>
              🗓️ Upcoming Important Items (Next {upcomingHorizonDays} Days)
            </strong>
            <span className="dp-pill">{upcomingImportantItems.length}</span>
          </div>
          {upcomingImportantItems.map((it) => (
            <div key={it.id} className="dp-between" style={{ fontSize: '0.82rem', gap: 6 }}>
              <button
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                style={{ padding: 0, textAlign: 'start', justifyContent: 'flex-start' }}
                onClick={() => setActiveView(it.view)}
              >
                {it.title}
              </button>
              <span className="dp-pill">{it.date} · {it.badge}</span>
            </div>
          ))}
        </div>
      )}

      {/* Today's Logged Meals & Daily Photos Quick Strip, Tracker Strip, Weather & Facts (Advanced Mode) */}
      {!simpleMode && (
      <>
      <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
          <strong style={{ fontSize: '0.86rem' }}>🍽️ Meals Logged Today ({todayFoodLogs.length}) &amp; 📷 Photos ({diary.photos?.length ?? 0})</strong>
          <div className="dp-row" style={{ gap: 5 }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('meals')}>
              Food History →
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => todayPhotoInputRef.current?.click()}>
              + Daily Photo
            </button>
            <input
              ref={todayPhotoInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const stored = await storeBlob(f, f.name);
                await saveDiaryField({
                  mediaBlobIds: [...(diary.mediaBlobIds ?? []), stored.hash],
                  photos: [
                    ...(diary.photos ?? []),
                    { id: createId('ph'), blobHash: stored.hash, caption: f.name.replace(/\.[^.]+$/, ''), timestamp: new Date().toISOString(), album: 'Daily' },
                  ],
                });
                pushToast('Saved daily photo (synced to Diary!)');
                e.target.value = '';
              }}
            />
          </div>
        </div>
        {todayFoodLogs.length > 0 && (
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 5, fontSize: '0.78rem' }}>
            {todayFoodLogs.map((f) => (
              <span key={f.id} className="dp-pill">
                {f.payload.mealCategory}: <strong>{f.payload.foodName}</strong>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="dp-card dp-stack" style={{ padding: 12, gap: 10 }}>
        <div className="dp-between">
          <strong style={{ fontSize: '0.9rem' }}>Daily Tracker Strip</strong>
          <div className="dp-row" style={{ gap: 6 }}>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('history')}>
              History →
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('diary')}>
              Full Diary →
            </button>
          </div>
        </div>
        <div className="dp-row">
          <span className="dp-muted" style={{ fontSize: '0.8rem' }}>Mood:</span>
          {MOODS.map((m) => (
            <button
              key={m}
              type="button"
              className={`dp-btn dp-btn-sm ${diary.mood === m ? 'dp-btn-primary' : ''}`}
              onClick={() => void saveDiaryField({ mood: m })}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="dp-grid-2" style={{ gap: 8, fontSize: '0.83rem' }}>
          <label className="dp-between">
            <span>
              <Droplets size={13} /> Water: {diary.waterCups ?? 0} cups
            </span>
            <div className="dp-row" style={{ gap: 4 }}>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void saveDiaryField({ waterCups: Math.max(0, (diary.waterCups ?? 0) - 1) })}>−</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void saveDiaryField({ waterCups: (diary.waterCups ?? 0) + 1 })}>+</button>
            </div>
          </label>
          {/* Prompt 2.2 (S25.04): commits on blur or Enter; clearing it removes the entry instead of writing 0. */}
          <DecimalInput className="dp-field-inline dp-field-xs dp-between" label="Sleep (hrs)" min={0} max={24} allowEmpty
            value={diary.sleepHours ?? null}
            onCommit={(next) => void saveDiaryField({ sleepHours: next ?? undefined })} />
          <label className="dp-between">
            <span>Energy ({diary.energy ?? 3}/5)</span>
            <input type="range" min={1} max={5} value={diary.energy ?? 3} onChange={(e) => void saveDiaryField({ energy: Number(e.target.value) })} />
          </label>
          <label className="dp-between">
            <span>Stress ({diary.stress ?? 2}/5)</span>
            <input type="range" min={1} max={5} value={diary.stress ?? 2} onChange={(e) => void saveDiaryField({ stress: Number(e.target.value) })} />
          </label>
        </div>
        <div className="dp-grid-2" style={{ gap: 8 }}>
          <SafeInput
            recordKey={`today:${scopeKey(settings)}:${activeDate}:mealsNote`}
            externalValue={diary.mealsNote ?? ''}
            onCommit={(val) => saveDiaryField({ mealsNote: val })}
            className="dp-input"
            placeholder="Meals quick note…"
          />
          <SafeInput
            recordKey={`today:${scopeKey(settings)}:${activeDate}:weatherNote`}
            externalValue={diary.weatherNote ?? ''}
            onCommit={(val) => saveDiaryField({ weatherNote: val })}
            className="dp-input"
            placeholder="Weather note…"
          />
        </div>
      </div>

      {/* Compact Live Weather Card (1-click log to Diary) */}
      <WeatherCard compact onInsertWeatherNote={(summary) => void saveDiaryField({ weatherNote: summary })} />

      {/* Optional Pinned Smart Home Widget on Today */}
      {settings.homeAssistantConfig?.enabled && settings.homeAssistantConfig?.showOnToday && (
        <SmartHomeWidget compact title="Pinned Smart Home" />
      )}

      {/* Optional Music Widget & Daily Listening Stats on Today */}
      {settings.musicConfig?.showOnToday && <MusicWidget compact title="Music Player" />}
      {settings.musicConfig?.showStatsInSpreads !== false && <ListeningStatsSummary dateIso={activeDate} days={1} label="Day Listening" />}

      {settings.showFactsWidget && mp.todayShowFacts ? (
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 8, background: 'var(--dp-surface-2)' }}>
          <div className="dp-between">
            <div className="dp-row" style={{ gap: 6 }}>
              <span className="dp-pill">
                <Sparkles size={12} /> {dailyFact.topic} · Fact #{dailyFact.id}/{factResult.totalInDeck}
              </span>
              <select
                aria-label="Filter daily fact topic"
                className="dp-select"
                style={{ width: 'auto', padding: '2px 6px', fontSize: '0.74rem' }}
                value={settings.factTopicFilter || 'All'}
                onChange={(e) => {
                  setFactOffset(0);
                  void patchSettings({ factTopicFilter: e.target.value });
                }}
              >
                {factTopics.map((tp) => (
                  <option key={tp} value={tp}>{tp}</option>
                ))}
              </select>
            </div>
            <div className="dp-row" style={{ gap: 4 }}>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setFactOffset((n) => n + 1)}>
                Next <ArrowRight size={12} />
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setAddingFactOpen((v) => !v)}>
                + Add Own
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                onClick={() => {
                  void patchSettings({ showFactsWidget: false });
                  patchModulePrefs({ todayShowFacts: false });
                }}
              >
                Hide
              </button>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: '0.86rem' }}>{dailyFact.text}</p>
          {addingFactOpen && (
            <div className="dp-row" style={{ gap: 6, marginTop: 4 }}>
              <input
                className="dp-input"
                style={{ width: 130 }}
                value={customFactTopic}
                onChange={(e) => setCustomFactTopic(e.target.value)}
                placeholder="Topic"
              />
              <input
                className="dp-input"
                style={{ flex: 1 }}
                value={customFactText}
                onChange={(e) => setCustomFactText(e.target.value)}
                placeholder="Add your own favorite fact, mantra, or quote…"
              />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  const txt = customFactText.trim();
                  if (!txt) return;
                  const nextId = 121 + (settings.customFactsDeck?.length ?? 0);
                  void patchSettings({
                    customFactsDeck: [...(settings.customFactsDeck ?? []), { id: nextId, topic: customFactTopic.trim() || 'Custom', text: txt }],
                  });
                  setCustomFactText('');
                  setAddingFactOpen(false);
                  pushToast('Added to your Daily Facts deck!');
                }}
              >
                Save
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          className="dp-btn dp-btn-ghost dp-btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            void patchSettings({ showFactsWidget: true });
            patchModulePrefs({ todayShowFacts: true });
          }}
        >
          Show Daily Learning Fact Widget (120+ Facts)
        </button>
      )}
      </>
      )}
    </>
  );
  const todayDialogs = (
    <>
      {/* Log Actual Time Modal (Compare Planned Schedule vs Reality) */}
      <ProtectedDialog open={Boolean(actualEvent)} onClose={() => setActualEvent(null)} title={`Log Actual Time — ${actualEvent?.title || ''}`}
        dirty={Boolean(actualEvent) && JSON.stringify([actualStartVal, actualEndVal, actualNoteVal]) !== actualOriginal.current}
        discardTitle="Discard this time log?"
        footer={(close) => actualEvent && (
          <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
            {actualEvent.payload.actualStartTime ? (
              <button
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                onClick={async () => {
                  await updateRecord<CalendarEventPayload>(actualEvent.id, (c) => ({
                    ...c,
                    payload: { ...c.payload, actualStartTime: undefined, actualEndTime: undefined, actualNote: undefined },
                  }));
                  setActualEvent(null);
                  pushToast('Cleared actual time log');
                }}
              >
                Clear Actual
              </button>
            ) : (
              <span />
            )}
            <div className="dp-row" style={{ gap: 8 }}>
              <button type="button" className="dp-btn" onClick={close}>Cancel</button>
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                disabled={!actualStartVal || !actualEndVal}
                onClick={async () => {
                  await updateRecord<CalendarEventPayload>(
                    actualEvent.id,
                    (c) => ({
                      ...c,
                      payload: {
                        ...c.payload,
                        actualStartTime: actualStartVal,
                        actualEndTime: actualEndVal,
                        actualNote: actualNoteVal.trim() || undefined,
                      },
                    }),
                    { undoLabel: `Logged actual time for "${actualEvent.title}"` }
                  );
                  setActualEvent(null);
                  setShowActualRail(true);
                  pushToast(`Logged actual time (${actualStartVal}–${actualEndVal})`, { canUndo: true });
                }}
              >
                Save Actual Time
              </button>
            </div>
          </div>
        )}>
        {actualEvent && (
          <div className="dp-stack">
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Planned time:{' '}
              <strong>
                {formatTimeDisplay(actualEvent.payload.startTime || '09:00', settings.timeFormat)} –{' '}
                {formatTimeDisplay(actualEvent.payload.endTime || '10:00', settings.timeFormat)}
              </strong>
              . Adjust below to log when it <em>actually</em> started and ended.
            </p>
            <div className="dp-grid-2" style={{ gap: 10 }}>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Actual Start</span>
                <input type="time" required className="dp-input" value={actualStartVal} onChange={(e) => setActualStartVal(e.target.value)} />
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Actual End</span>
                <input type="time" required className="dp-input" value={actualEndVal} onChange={(e) => setActualEndVal(e.target.value)} />
              </label>
            </div>
            <div className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Quick adjust:</span>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setActualEndVal(minutesToTime(nowMin))}
              >
                Ended Just Now
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setActualStartVal(minutesToTime(timeToMinutes(actualEvent.payload.startTime || '09:00') + 10))}
              >
                Started +10m Late
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setActualEndVal(minutesToTime(timeToMinutes(actualEvent.payload.endTime || '10:00') + 15))}
              >
                Ran +15m Long
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => setActualEndVal(minutesToTime(timeToMinutes(actualEvent.payload.endTime || '10:00') + 30))}
              >
                Ran +30m Long
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  setActualStartVal(actualEvent.payload.startTime || '09:00');
                  setActualEndVal(actualEvent.payload.endTime || '10:00');
                }}
              >
                Matched Plan
              </button>
            </div>
            <input
              aria-label="Actual time note"
              className="dp-input"
              placeholder="Optional note (e.g., Traffic delay, finished early, deep flow)…"
              value={actualNoteVal}
              onChange={(e) => setActualNoteVal(e.target.value)}
            />
          </div>
        )}
      </ProtectedDialog>

      {/* Event Retrospective ("How did it go?") Modal */}
      <ProtectedDialog open={Boolean(retroEvent)} onClose={() => setRetroEvent(null)} title={`How did "${retroEvent?.title || ''}" go?`}
        dirty={Boolean(retroEvent) && JSON.stringify([retroOutcome, retroRating, retroNote]) !== retroOriginal.current}
        discardTitle="Discard this review?"
        footer={(close) => retroEvent && (
        <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => {
              const id = retroEvent.id;
              setRetroEvent(null);
              openEventInCalendar(id, activeDate);
            }}
          >
            Open in Flow Calendar
          </button>
          <div className="dp-row" style={{ gap: 8 }}>
          <button type="button" className="dp-btn" onClick={close}>Cancel</button>
          <button
            type="button"
            className="dp-btn dp-btn-primary"
            onClick={async () => {
              await updateRecord<CalendarEventPayload>(
                retroEvent.id,
                (c) => ({
                  ...c,
                  payload: {
                    ...c.payload,
                    retrospective: {
                      outcome: retroOutcome,
                      rating: retroRating,
                      note: retroNote.trim() || undefined,
                      loggedAt: new Date().toISOString(),
                    },
                  },
                }),
                { undoLabel: `Reviewed "${retroEvent.title}"` }
              );
              setRetroEvent(null);
              pushToast(`Saved reflection for "${retroEvent.title}"`, { canUndo: true });
            }}
          >
            Save Review
          </button>
          </div>
        </div>
        )}>
        {retroEvent && (
          <div className="dp-stack">
            <div className="dp-row">
              <span className="dp-muted">Outcome:</span>
              {OUTCOMES.map((o) => (
                <button key={o} type="button" className={`dp-btn dp-btn-sm ${retroOutcome === o ? 'dp-btn-primary' : ''}`} onClick={() => setRetroOutcome(o)}>
                  {o}
                </button>
              ))}
            </div>
            <div className="dp-row">
              <span className="dp-muted">Rating:</span>
              {([1, 2, 3, 4, 5] as const).map((n) => (
                <button key={n} type="button" className={`dp-btn dp-btn-sm ${retroRating === n ? 'dp-btn-primary' : ''}`} onClick={() => setRetroRating(n)}>
                  {'★'.repeat(n)}
                </button>
              ))}
            </div>
            <textarea
              aria-label="Review note"
              className="dp-textarea"
              placeholder="Takeaways, follow-ups, or notes about how it went…"
              value={retroNote}
              onChange={(e) => setRetroNote(e.target.value)}
            />
          </div>
        )}
      </ProtectedDialog>

      {/* Daily Rollover Migration Drawer */}
      <ModalDialog open={rolloverOpen} onClose={() => setRolloverOpen(false)} title={`Morning Rollover — Unfinished from ${yesterday}`} sheet>
        <p className="dp-muted" style={{ margin: 0, fontSize: '0.88rem' }}>
          Choose what happens to yesterday's remaining items. Yesterday's history stays cleanly preserved.
        </p>
        {yesterdayLeftovers.length === 0 ? (
          <div className="dp-empty">
            <Check size={22} />
            <strong>All caught up!</strong>
          </div>
        ) : (
          <div className="dp-stack">
            {yesterdayLeftovers.map((item) => (
              <div key={item.id} className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
                <strong>{item.title}</strong>
                <div className="dp-row">
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    onClick={async () => {
                      await updateRecord<TaskPayload>(
                        item.id,
                        (c) => ({
                          ...c,
                          doDate: activeDate,
                          payload: {
                            ...c.payload,
                            pinnedTop3Date: c.payload.pinnedTop3Date === yesterday ? activeDate : c.payload.pinnedTop3Date,
                          },
                        }),
                        { undoLabel: `Moved "${item.title}" to Today` }
                      );
                      pushToast(`Moved "${item.title}" to Today`, { canUndo: true });
                    }}
                  >
                    Move to Today
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => {
                      setPickDateTarget(item.id);
                      setPickedDateVal(addDaysIso(activeDate, 1));
                    }}
                  >
                    Pick Date
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      await updateRecord<TaskPayload>(
                        item.id,
                        (c) => ({
                          ...c,
                          doDate: null,
                          payload: { ...c.payload, pinnedTop3Date: null, boardColumn: 'backlog' },
                        }),
                        { undoLabel: `Returned "${item.title}" to Backlog` }
                      );
                      pushToast(`Returned "${item.title}" to Backlog`, { canUndo: true });
                    }}
                  >
                    Return to Backlog
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-danger dp-btn-sm"
                    onClick={async () => {
                      await updateRecord(item.id, { status: 'canceled' }, { undoLabel: `Dropped "${item.title}"` });
                      pushToast(`Dropped "${item.title}"`, { canUndo: true });
                    }}
                  >
                    Drop
                  </button>
                </div>
                {pickDateTarget === item.id && (
                  <div className="dp-row">
                    <input type="date" className="dp-input" style={{ width: 'auto' }} value={pickedDateVal} onChange={(e) => setPickedDateVal(e.target.value)} />
                    <button
                      type="button"
                      className="dp-btn dp-btn-primary dp-btn-sm"
                      onClick={async () => {
                        await updateRecord<TaskPayload>(item.id, (c) => ({
                          ...c,
                          doDate: pickedDateVal,
                          payload: {
                            ...c.payload,
                            pinnedTop3Date: c.payload.pinnedTop3Date === yesterday ? null : c.payload.pinnedTop3Date,
                          },
                        }));
                        setPickDateTarget(null);
                        pushToast(`Rescheduled to ${pickedDateVal}`, { canUndo: true });
                      }}
                    >
                      Confirm Date
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </ModalDialog>
    </>
  );

  // Prompt 2.4 (UX-24-G2): Today on a phone. The day's schedule, priorities, tasks and chores lead as lists; the
  // notes, journal and widgets of the right-hand page have their own tabs; each item opens a focused sheet.
  const renderPhoneToday = () => {
    const dayName = phoneDayLabel(activeDate, logicalToday);
    const longDate = formatDateLocalized(activeDate, settings.locale, { weekday: 'long', month: 'long', day: 'numeric' });
    const openTasks = todayTasks.filter(t => t.status !== 'done');
    const doneCount = todayTasks.length - openTasks.length;
    const checklist = [...openTasks, ...todayTasks.filter(t => t.status === 'done')];
    const choresDue = [...overdueChores, ...dueChores];
    const leftovers = allowCarryForward && (isPastDay || isViewingToday) ? yesterdayLeftovers : [];
    const showNotesTab = surface.visible('today.section.notes') && (mp.todayShowNotes || (!simpleMode && customDailySections.length > 0));
    const showGlanceTab = surface.visible('today.section.glance') && !simpleMode;
    const segment = (phoneSegment === 'notes' && !showNotesTab) || (phoneSegment === 'glance' && !showGlanceTab) ? 'plan' : phoneSegment;
    const createPlacement = surface.placement('today.action.create');
    const loadShare = Math.min(100, (plannedMinutes / Math.max(60, capacityMinutes)) * 100);
    const detailEvent = phoneEventId ? allEvents.find(ev => ev.id === phoneEventId) ?? null : null;
    const detailTask = phoneTaskId ? allTasks.find(t => t.id === phoneTaskId) ?? null : null;
    const timeLabel = (hhmm?: string | null) => (hhmm ? formatTimeDisplay(hhmm, settings.timeFormat) : '');

    const completeTask = async (t: LifeRecord<TaskPayload>) => {
      const operationId = newOperationId();
      const completing = t.status !== 'done';
      const result = await completeActionAtomically(t.id, { completedDateIso: activeDate, operationId });
      if (result && !result.ok) { pushToast(describeActionFailure(result), { tone: 'warn' }); return; }
      const feedback = completionToast(completionKindOf(t.type), completing, operationId);
      pushToast(feedback.message, feedback.options);
    };
    const openTask = (t: LifeRecord<TaskPayload>) => {
      if (mp.taskTitleClickAction === 'open_details') setInspectedRecordId(t.id);
      else { setPhoneTaskId(t.id); setEditingTaskId(null); }
    };
    const completeChoreRow = async (ch: LifeRecord<ChorePayload>) => {
      const operationId = newOperationId();
      const result = await completeChore(ch.id, { completedDate: choreDoneDate, operationId });
      if (!result.ok) { pushToast(describeActionFailure(result), { tone: 'warn' }); return; }
      const feedback = completionToast('chore', true, operationId, `Completed chore "${ch.title}" on ${friendlyChoreDate(choreDoneDate)}. Next due ${friendlyChoreDate(result.nextDueDate)}.`);
      pushToast(feedback.message, feedback.options);
    };

    const eventRow = (ev: LifeRecord<CalendarEventPayload>, isPast: boolean) => {
      const startM = ev.payload.startTime ? timeToMinutes(ev.payload.startTime) : null;
      const endM = ev.payload.endTime ? timeToMinutes(ev.payload.endTime) : null;
      const now = isViewingToday && startM !== null && endM !== null && nowMin >= startM && nowMin < endM;
      const minsUntil = isViewingToday && startM !== null && startM > nowMin ? startM - nowMin : null;
      const shared = ev.sharedWithAll || (ev.sharedWithProfileIds?.length ?? 0) > 0;
      const facts: React.ReactNode[] = [
        ev.payload.allDay || !ev.payload.endTime ? null : `until ${timeLabel(ev.payload.endTime)}`,
        now ? <span className="danger">Now</span> : null,
        minsUntil !== null ? `in ${minsUntil >= 60 ? `${Math.floor(minsUntil / 60)}h ${minsUntil % 60}m` : `${minsUntil}m`}` : null,
        ev.payload.location || null,
        shared ? 'Shared' : null,
        ev.payload.actualStartTime ? <span className="ok">Actual {timeLabel(ev.payload.actualStartTime)}</span> : null,
        ev.payload.retrospective ? `${ev.payload.retrospective.outcome} ${'★'.repeat(ev.payload.retrospective.rating)}` : null,
      ];
      return (
        <PhoneItemRow key={ev.id} testId={`today-event-${ev.id}`} important={ev.isImportant} done={ev.status === 'done'}
          title={<>{ev.payload.emoji ? `${ev.payload.emoji} ` : ''}{ev.title}</>} facts={facts} tone={now ? 'warn' : 'default'}
          leading={<span className="dp-pk-time" style={{ borderColor: ev.color || 'var(--dp-accent)' }} aria-hidden="true">
            {ev.payload.allDay ? 'All day' : timeLabel(ev.payload.startTime || '09:00')}</span>}
          check={ev.payload.linkedActionId ? {
            done: ev.status === 'done', label: `Complete ${ev.title}`,
            onToggle: async () => {
              const result = await completeActionAtomically(ev.id, { completedDateIso: activeDate });
              if (result && !result.ok) { pushToast(describeActionFailure(result), { tone: 'warn' }); return; }
              pushToast(`Synced "${ev.title}" across Today, Tasks & Calendar`, { canUndo: true });
            },
          } : undefined}
          onOpen={() => { setPhoneEventId(ev.id); setPhoneEventPast(isPast); }} openLabel={`Open ${ev.title}`} />
      );
    };

    const handlers: Record<string, SurfaceHandler | undefined> = {
      'today.action.create': simpleMode ? undefined : { icon: <Plus size={18} />, onSelect: () => setQuickAddOpen(true) },
      'today.action.pickDate': { icon: <CalendarDays size={18} />, description: longDate, onSelect: () => { setPhoneDateDraft(activeDate); setPhoneDateOpen(true); } },
      'today.action.calendar': { icon: <CalendarRange size={18} />, description: 'This day in the Calendar', onSelect: () => openPeriodSpread('calendar', activeDate) },
      'today.action.plannedActual': simpleMode ? undefined : {
        icon: <Clock size={18} />, label: showActualRail ? 'Hide actual times' : 'Planned vs. actual',
        description: 'Log when events really started and ended', pressed: showActualRail, onSelect: () => setShowActualRail(value => !value),
      },
    };
    const headerParts = surface.partsIn('header').filter(element => handlers[element.id]);
    const menu = [
      ...menuEntriesFor(surface, handlers),
      { id: 'today.week', label: 'Week spread', icon: <CalendarRange size={18} />, onSelect: () => openPeriodSpread('week', activeDate) },
      { id: 'today.month', label: 'Month spread', icon: <CalendarRange size={18} />, onSelect: () => openPeriodSpread('month', activeDate) },
      { id: 'today.year', label: 'Year spread', icon: <CalendarRange size={18} />, onSelect: () => openPeriodSpread('year', activeDate) },
      ...(leftovers.length ? [{ id: 'today.rollover', label: `Rollover (${leftovers.length})`, description: `Unfinished from ${phoneDayLabel(yesterday, logicalToday)}`, icon: <Redo2 size={18} />, onSelect: () => setRolloverOpen(true) }] : []),
      { id: 'today.lowEnergy', label: 'Calm mode', description: 'Only the essentials still ahead', icon: <Timer size={18} />, onSelect: () => void patchSettings({ lowEnergyMode: true }) },
      'separator' as const,
      ...settingsEntry.actions,
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];
    const status = surface.visible('today.section.summary') ? (
      <span data-testid="today-phone-summary">
        <strong>{isViewingToday ? upcomingEvents.length : dayEvents.length}</strong> {isViewingToday ? 'still to come' : dayEvents.length === 1 ? 'event' : 'events'}
        {' · '}{openTasks.length} {openTasks.length === 1 ? 'task' : 'tasks'} open
        {choresDue.length > 0 && <> · <span className={overdueChores.length ? 'danger' : undefined}>{choresDue.length} {choresDue.length === 1 ? 'chore' : 'chores'} due</span></>}
      </span>
    ) : <span>{longDate}</span>;

    let content: React.ReactNode;
    if (segment === 'notes') {
      content = (
        <section className="dp-paper-sheet dp-pk-page dp-stack" data-paper={spreadPaper} aria-label="Notes for the day" data-testid="today-phone-notes">
          {renderDecorOverlay?.(`today:${activeDate}:right`)}
          {notesContent}
        </section>
      );
    } else if (segment === 'glance') {
      content = (
        <section className="dp-paper-sheet dp-pk-page dp-stack" data-paper={spreadPaper} aria-label="At a glance" data-testid="today-phone-glance">
          {glanceContent}
        </section>
      );
    } else {
      content = (
        <div className="dp-paper-sheet dp-pk-page dp-stack" data-paper={spreadPaper} data-testid="today-phone-plan">
          {renderDecorOverlay?.(`today:${activeDate}:left`)}
          {leftovers.length > 0 && !rolloverDismissed && (
            <div className="dp-pk-notice" role="status">
              <span>{leftovers.length} unfinished from {phoneDayLabel(yesterday, logicalToday).toLowerCase()}</span>
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => setRolloverOpen(true)}>Review</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setRolloverDismissed(true)}>Dismiss</button>
            </div>
          )}
          <PhoneSection title={isViewingToday ? 'Still to come' : 'Schedule'} count={isViewingToday ? upcomingEvents.length : dayEvents.length}>
            {upcomingEvents.length === 0
              ? <li className="dp-pk-note">{isViewingToday ? 'Nothing else scheduled today.' : isPastDay ? 'Past day: open the earlier events below to review them.' : 'No events yet. Add one with Add to Today.'}</li>
              : upcomingEvents.map(ev => eventRow(ev, false))}
          </PhoneSection>
          {surface.visible('today.section.summary') && !simpleMode && (
            <div className="dp-pk-load" title={`Calendar load: ${(plannedMinutes / 60).toFixed(1)} of ${settings.dailyCapacityHours} hours`}>
              <span>{(plannedMinutes / 60).toFixed(1)} h of {settings.dailyCapacityHours} h planned{overScheduled ? ' · over capacity' : ''}</span>
              <div className={`dp-pk-meter${overScheduled ? ' warn' : ''}`} role="img" aria-label={`Calendar load ${(plannedMinutes / 60).toFixed(1)} of ${settings.dailyCapacityHours} hours`}>
                <span style={{ width: `${loadShare}%` }} />
              </div>
            </div>
          )}
          {pastEvents.length > 0 && (
            phoneShowEarlier
              ? <PhoneSection title={isViewingToday ? 'Earlier today' : 'Past events'} count={pastEvents.length} tone="muted"
                  action={<button type="button" className="dp-btn dp-btn-sm" onClick={() => setPhoneShowEarlier(false)}>Hide</button>}>
                  {pastEvents.map(ev => eventRow(ev, true))}
                </PhoneSection>
              : <button type="button" className="dp-pk-more" onClick={() => setPhoneShowEarlier(true)}>
                  {isViewingToday ? 'Earlier today' : 'Past events'} ({pastEvents.length}) · How did they go?
                </button>
          )}
          {surface.visible('today.section.freeTime') && !simpleMode && mp.todayShowFreeTime && activeDate >= clock.date && freeGaps.length > 0 && (
            <PhoneSection title="Free time" count={freeGaps.length}>
              {freeGaps.map(gap => {
                const candidate = unscheduledTasks.find(t => calendarBlockDuration(t.estimateMin ?? 30) <= gap.durationMin);
                return (
                  <PhoneItemRow key={gap.startMin} title={`${timeLabel(minutesToTime(gap.startMin))} – ${timeLabel(minutesToTime(gap.endMin))}`}
                    facts={[`${gap.durationMin} min free`, candidate ? `Fits ${candidate.title}` : null]}
                    trailing={candidate ? <button type="button" className="dp-btn dp-btn-sm" aria-label={`Plan ${candidate.title} at ${timeLabel(minutesToTime(gap.startMin))}`}
                      onClick={() => setTimeSlotRequest({ taskId: candidate.id, date: activeDate, start: gap.startMin })}>Plan</button> : undefined} />
                );
              })}
            </PhoneSection>
          )}
          {surface.visible('today.section.priorities') && !simpleMode && mp.todayShowTop3 && (
            <PhoneSection title="Priorities" count={topThree.length}>
              {topThree.length === 0
                ? <li className="dp-pk-note">Open a task and choose Make a priority{typeof maxFavs === 'number' && maxFavs > 0 ? ` (up to ${maxFavs} a day)` : ''}.</li>
                : topThree.map(t => (
                  <PhoneItemRow key={t.id} testId={`today-priority-${t.id}`} title={t.title} done={t.status === 'done'} important
                    facts={[t.estimateMin ? `${t.estimateMin} min` : null, availability.linkedTaskIds.has(t.id) ? 'Scheduled' : null]}
                    check={{ done: t.status === 'done', label: `Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`, onToggle: () => void completeTask(t) }}
                    onOpen={() => openTask(t)} openLabel={`Open ${t.title}`} />
                ))}
            </PhoneSection>
          )}
          {mp.todayShowChecklist && (
            <PhoneSection title="Tasks" count={openTasks.length}
              action={todayTasks.length > 0 ? <span className="dp-pk-section-meta">{doneCount}/{todayTasks.length} done</span> : undefined}>
              <li className="dp-pk-list-form">
                <form className="dp-pk-quick-add" onSubmit={guardForm('form-2', handleQuickAddTask)} data-testid="today-quick-task">
                  <input aria-label={`Add a task for ${dayName === 'Today' ? 'today' : dayName}`} placeholder={`Add a task for ${dayName === 'Today' ? 'today' : dayName}`}
                    value={newTaskTitle} enterKeyHint="done" onChange={event => setNewTaskTitle(event.target.value)} />
                  <button type="submit" className="dp-pk-icon" aria-label="Add task" disabled={!newTaskTitle.trim()}><Plus size={20} aria-hidden="true" /></button>
                </form>
              </li>
              {checklist.map(t => (
                <PhoneItemRow key={t.id} testId={`today-task-${t.id}`} title={t.title} done={t.status === 'done'} important={t.isImportant}
                  facts={[
                    t.payload.pinnedTop3Date === activeDate ? 'Priority' : null,
                    t.estimateMin ? `${t.estimateMin} min` : null,
                    availability.linkedTaskIds.has(t.id) ? 'Scheduled' : null,
                  ]}
                  check={{ done: t.status === 'done', label: `Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`, onToggle: () => void completeTask(t) }}
                  onOpen={() => openTask(t)} openLabel={`Open ${t.title}`} />
              ))}
            </PhoneSection>
          )}
          {surface.visible('today.section.chores') && (
            <PhoneSection title="Chores" count={choresDue.length} tone={overdueChores.length ? 'danger' : 'default'}
              action={<button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('chores')}>All chores</button>}>
              {choresDue.length === 0
                ? <li className="dp-pk-note">No chores due {dayName === 'Today' ? 'today' : `on ${dayName}`}.</li>
                : choresDue.map(ch => {
                  const overdue = overdueChores.includes(ch);
                  return (
                    <PhoneItemRow key={ch.id} testId={`today-chore-${ch.id}`} title={ch.title} tone={overdue ? 'danger' : 'default'}
                      facts={[ch.payload.room || null, <span className={overdue ? 'danger' : undefined}>Due {phoneDayPhrase(effectiveChoreDueDate(ch.payload), logicalToday)}</span>]}
                      check={{ done: false, variant: 'done', label: choreDoneDate < logicalToday ? `Record "${ch.title}" as done on ${friendlyChoreDate(choreDoneDate)}` : `Mark "${ch.title}" done today`, onToggle: () => void completeChoreRow(ch) }}
                      onOpen={() => setInspectedRecordId(ch.id)} openLabel={`Open ${ch.title} details`} />
                  );
                })}
            </PhoneSection>
          )}
        </div>
      );
    }

    return (
      <div className="dp-pk-screen" data-testid="today-phone" data-density={surface.density}>
        <PhoneToolbar title="Today" status={status} menu={menu} menuTitle={`${dayName} · ${longDate}`}
          actions={headerParts.map(element => {
            const handler = handlers[element.id]!;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect}
              action={element.id === 'today.action.create' ? 'today.quickAdd' : undefined} pressed={element.id === 'today.action.plannedActual' ? showActualRail : undefined} />;
          })}>
          <div className="dp-pk-daynav" role="group" aria-label="Day">
            <button type="button" className="dp-pk-icon" aria-label="Previous day" onClick={() => setActiveDate(addDaysIso(activeDate, -1))}><ChevronLeft size={20} aria-hidden="true" /></button>
            <button type="button" className="dp-pk-daynav-label" aria-label={`${longDate}. Go to a date`} onClick={() => { setPhoneDateDraft(activeDate); setPhoneDateOpen(true); }}>
              <strong>{dayName}</strong>{dayName !== longDate && <span>{longDate}</span>}
            </button>
            <button type="button" className="dp-pk-icon" aria-label="Next day" onClick={() => setActiveDate(addDaysIso(activeDate, 1))}><ChevronRight size={20} aria-hidden="true" /></button>
            {!isViewingToday && <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveDate(logicalToday)}>Today</button>}
          </div>
          {(showNotesTab || showGlanceTab) && (
            <SegmentedTabs className="dp-pk-segments" label="Today sections" value={segment} onChange={setPhoneSegment}
              tabs={[
                { id: 'plan', label: 'Plan', badge: (openTasks.length + choresDue.length) || undefined },
                ...(showNotesTab ? [{ id: 'notes' as const, label: 'Notes' }] : []),
                ...(showGlanceTab ? [{ id: 'glance' as const, label: 'At a glance' }] : []),
              ]} />
          )}
        </PhoneToolbar>
        {content}

        {!simpleMode && createPlacement === 'fab' && <PhoneFab label="Add to Today" showLabel action="today.quickAdd" onClick={() => setQuickAddOpen(true)} />}
        {!simpleMode && createPlacement === 'overflowMenu' && <SurfaceActionProxy action="today.quickAdd" label="Add to Today" onRun={() => setQuickAddOpen(true)} />}
        {!simpleMode && quickAddSheet}
        {timeSlotRequest && <TaskTimeSlotDialog request={timeSlotRequest} onClose={() => setTimeSlotRequest(null)} />}

        <PhoneDetailSheet open={Boolean(detailEvent)} title={detailEvent?.title ?? 'Event'} onClose={() => setPhoneEventId(null)}>
          {detailEvent && (() => {
            const ev = detailEvent;
            const owner = ev.ownerProfileId ? settings.familyProfiles.find(p => p.id === ev.ownerProfileId) : null;
            const shared = ev.sharedWithAll || (ev.sharedWithProfileIds?.length ?? 0) > 0;
            return (
              <>
                <dl className="dp-pk-facts">
                  <dt>When</dt><dd>{ev.payload.allDay ? 'All day' : `${timeLabel(ev.payload.startTime || '09:00')} – ${timeLabel(ev.payload.endTime || '10:00')}`}, {longDate}</dd>
                  {ev.payload.location && <><dt>Where</dt><dd>{ev.payload.location}</dd></>}
                  {ev.category && <><dt>Category</dt><dd>{ev.category}</dd></>}
                  {shared && <><dt>Shared</dt><dd>{owner ? `Shared by ${owner.name}` : 'Shared with the family'}</dd></>}
                  {ev.payload.actualStartTime && <><dt>Actual</dt><dd>{timeLabel(ev.payload.actualStartTime)} – {timeLabel(ev.payload.actualEndTime || ev.payload.actualStartTime)}</dd></>}
                  {ev.payload.retrospective && <><dt>How it went</dt><dd>{ev.payload.retrospective.outcome} {'★'.repeat(ev.payload.retrospective.rating)}{ev.payload.retrospective.note ? ` · ${ev.payload.retrospective.note}` : ''}</dd></>}
                </dl>
                <div className="dp-pk-sheet-actions">
                  <button type="button" className="dp-btn dp-btn-primary" onClick={() => { setPhoneEventId(null); openEventInCalendar(ev.id, activeDate); }}>
                    <ExternalLink size={16} aria-hidden="true" /> Open in Calendar
                  </button>
                  {!ev.payload.allDay && (
                    <button type="button" className="dp-btn" onClick={() => { setPhoneEventId(null); openActualModal(ev); }}>
                      <Clock size={16} aria-hidden="true" /> {ev.payload.actualStartTime ? 'Edit actual time' : 'Log actual time'}
                    </button>
                  )}
                  {(phoneEventPast || ev.status === 'done') && (
                    <button type="button" className="dp-btn" onClick={() => { setPhoneEventId(null); openRetroModal(ev); }}>
                      <MessageSquareHeart size={16} aria-hidden="true" /> {ev.payload.retrospective ? 'Edit review' : 'How did it go?'}
                    </button>
                  )}
                </div>
              </>
            );
          })()}
        </PhoneDetailSheet>

        <PhoneDetailSheet open={Boolean(detailTask)} title={detailTask?.title ?? 'Task'} onClose={() => { setPhoneTaskId(null); setEditingTaskId(null); }}>
          {detailTask && (
            <>
              {editingTaskId === detailTask.id ? (
                <form className="dp-row" onSubmit={event => { event.preventDefault(); void commitTodayTaskTitle(detailTask); }}>
                  <input autoFocus className="dp-input" style={{ flex: 1 }} aria-label={`Rename ${detailTask.title}`} value={editingTaskDraft}
                    onChange={event => setEditingTaskDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setEditingTaskId(null); } }} />
                  <button type="submit" className="dp-btn dp-btn-primary">Save</button>
                </form>
              ) : (
                <dl className="dp-pk-facts">
                  <dt>Status</dt><dd>{detailTask.status === 'done' ? 'Done' : 'Open'}{detailTask.payload.pinnedTop3Date === activeDate ? ' · priority today' : ''}</dd>
                  {detailTask.estimateMin ? <><dt>Estimate</dt><dd>{detailTask.estimateMin} min</dd></> : null}
                  {detailTask.dueDate ? <><dt>Due</dt><dd>{phoneDayLabel(detailTask.dueDate, logicalToday)}</dd></> : null}
                </dl>
              )}
              <div className="dp-pk-sheet-actions">
                <button type="button" className="dp-btn dp-btn-primary" onClick={() => void completeTask(detailTask)}>
                  <Check size={16} aria-hidden="true" /> {detailTask.status === 'done' ? 'Mark incomplete' : 'Mark complete'}
                </button>
                {!simpleMode && (
                  <button type="button" className="dp-btn" aria-pressed={detailTask.payload.pinnedTop3Date === activeDate} onClick={() => void toggleTop3(detailTask)}>
                    <Star size={16} aria-hidden="true" fill={detailTask.payload.pinnedTop3Date === activeDate ? 'currentColor' : 'none'} />
                    {detailTask.payload.pinnedTop3Date === activeDate ? ' Remove from priorities' : ' Make a priority'}
                  </button>
                )}
                {detailTask.status === 'active' && !availability.linkedTaskIds.has(detailTask.id) && (
                  <button type="button" className="dp-btn" onClick={() => { const id = detailTask.id; setPhoneTaskId(null); setTimeSlotRequest({ taskId: id, date: activeDate }); }}>
                    <CalendarPlus size={16} aria-hidden="true" /> Find time
                  </button>
                )}
                <button type="button" className="dp-btn" onClick={() => { setEditingTaskId(detailTask.id); setEditingTaskDraft(detailTask.title); }}>
                  <Pencil size={16} aria-hidden="true" /> Rename
                </button>
                <button type="button" className="dp-btn" onClick={() => { const id = detailTask.id; setPhoneTaskId(null); setInspectedRecordId(id); }}>
                  <Eye size={16} aria-hidden="true" /> All details
                </button>
                <button type="button" className="dp-btn dp-btn-danger" onClick={async () => {
                  const t = detailTask;
                  setPhoneTaskId(null);
                  await softDeleteRecord(t.id);
                  pushToast(`Moved "${t.title}" to Trash`, { canUndo: true });
                }}>
                  <Trash2 size={16} aria-hidden="true" /> Move to Trash
                </button>
              </div>
            </>
          )}
        </PhoneDetailSheet>

        <ModalDialog open={phoneDateOpen} sheet title="Go to a date" onClose={() => setPhoneDateOpen(false)}
          footer={<div className="dp-row" style={{ justifyContent: 'flex-end', width: '100%' }}>
            <button type="button" className="dp-btn" onClick={() => setPhoneDateOpen(false)}>Cancel</button>
            <button type="button" className="dp-btn dp-btn-primary" disabled={!phoneDateDraft} onClick={() => { setActiveDate(phoneDateDraft); setPhoneDateOpen(false); }}>Go</button>
          </div>}>
          <div className="dp-stack">
            <label className="dp-field-label" htmlFor="today-phone-date">Date</label>
            <input id="today-phone-date" type="date" className="dp-input" value={phoneDateDraft} onChange={event => setPhoneDateDraft(event.target.value)} />
            <div className="dp-row" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setActiveDate(logicalToday); setPhoneDateOpen(false); }}>Today</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setActiveDate(addDaysIso(logicalToday, 1)); setPhoneDateOpen(false); }}>Tomorrow</button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setActiveDate(addDaysIso(logicalToday, -1)); setPhoneDateOpen(false); }}>Yesterday</button>
            </div>
          </div>
        </ModalDialog>
        {todayDialogs}
      </div>
    );
  };

  if (isPhone) return renderPhoneToday();

  return (
    <div className="dp-stack">
      {/* In-Tab Today Spread Settings Drawer */}
      <ModuleSettingsAccess module="today" />

      {/* Unified Daily Spread Toolbar + Past/Today/Future Framing + Layout Presets */}
      <PeriodNavToolbar
        activePeriod="day"
        extraRight={
          <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="dp-pill" style={{ fontSize: '0.74rem' }}>
              {isViewingToday ? 'Today Spread' : isPastDay ? 'Historical Date' : 'Future Plan'}
            </span>
            {!simpleMode && (
            <select
              aria-label="Daily spread layout preset"
              className="dp-select"
              style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }}
              value={settings.spreadPreferences?.dailyLayout ?? (settings.openBookLayout ? 'open_book' : 'focused')}
              onChange={(e) => {
                const mode = e.target.value as 'open_book' | 'focused' | 'compact';
                void patchSettings({
                  openBookLayout: mode === 'open_book',
                  todayCompactMode: mode === 'compact',
                  spreadPreferences: { ...(settings.spreadPreferences ?? {}), dailyLayout: mode },
                });
              }}
            >
              <option value="open_book">Open-Book (2-Page)</option>
              <option value="focused">Single Column Focus</option>
              <option value="compact">Compact Desk</option>
            </select>
            )}
            {allowCarryForward && (isPastDay || isViewingToday) ? (
              yesterdayLeftovers.length > 0 && (
                <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => setRolloverOpen(true)}>
                  Rollover ({yesterdayLeftovers.length})
                </button>
              )
            ) : null}
          </div>
        }
      />
      <div className="dp-card dp-between" style={{ padding: '10px 16px' }}>
        <div>
          <h2 style={{ fontSize: '1.22rem', margin: 0 }}>{formatDateLocalized(activeDate, settings.locale, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}</h2>
          <div className="dp-row" style={{ fontSize: '0.78rem', marginTop: 2 }}>
            <span className="dp-muted">
              Logical Today: <strong>{logicalToday}</strong>
              {settings.dayBoundaryHour > 0 ? ` (rolls over at ${settings.dayBoundaryHour}:00 AM)` : ''}
            </span>
          </div>
        </div>
        {/* A phone always shows one page at a time, so the open-book switch is offered on wider presentations. */}
        {!isPhone && (
        <button
          type="button"
          className="dp-btn dp-btn-sm"
          onClick={() => void patchSettings({ openBookLayout: !settings.openBookLayout })}
        >
          <BookOpen size={14} /> {settings.openBookLayout ? 'Open-Book' : 'Single Page'}
        </button>
        )}
      </div>

      {/* Inline Add-Anything-To-Today Bar (Advanced Mode — hidden in Simple Mode for an uncluttered spread).
          Prompt 2.2 (PHONE-02): on a phone the same form opens from the Add button as a sheet. */}
      {/* Today's primary action on a phone, whatever the inline quick-add bar preference says for wider layouts. */}
      {!simpleMode && isPhone && <PhoneFab label="Add to Today" onClick={() => setQuickAddOpen(true)} />}
      {!simpleMode && (mp.todayShowQuickAdd || isPhone) && (
      quickAddSheet
      )}

      {/* Important Shared Family Notice Strip */}
      {sharedImportantToday.length > 0 && (
        <div className="dp-banner" style={{ margin: 0, borderColor: 'var(--dp-accent)' }}>
          <span className="dp-row">
            <strong>🏡 Important Shared Today:</strong>{' '}
            {sharedImportantToday.map((ev) => `${ev.title} (${ev.payload.startTime ? formatTimeDisplay(ev.payload.startTime, settings.timeFormat) : 'All day'})`).join(' · ')}
          </span>
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => openEventInCalendar(sharedImportantToday[0].id, activeDate)}
          >
            View Event
          </button>
        </div>
      )}

      {/* Overdue Alert Banner + 4 Clickable KPI Counters */}
      {!rolloverDismissed && (overdueChores.length > 0 || (allowCarryForward && yesterdayLeftovers.length > 0)) && (
        <div className="dp-banner" style={{ margin: 0 }}>
          <span className="dp-row">
            <AlertTriangle size={16} />
            {overdueChores.length > 0 && `${overdueChores.length} overdue chore(s). `}
            {allowCarryForward && yesterdayLeftovers.length > 0 && `${yesterdayLeftovers.length} unfinished item(s) from ${yesterday}.`}
          </span>
          <div className="dp-row">
            {allowCarryForward && yesterdayLeftovers.length > 0 && (
              <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => setRolloverOpen(true)}>
                Open Rollover Drawer
              </button>
            )}
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setRolloverDismissed(true)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {!simpleMode && mp.todayShowKpis && (
      <div className="dp-kpi-grid" style={{ marginBottom: 0 }}>
        <button type="button" className="dp-kpi-card" onClick={() => setActiveView('calendar')}>
          <span className="dp-kpi-value">{isViewingToday ? upcomingEvents.length : dayEvents.length}</span>
          <span className="dp-kpi-label">{isViewingToday ? 'Still Upcoming Today' : `Events on ${activeDate}`}</span>
        </button>
        <button type="button" className="dp-kpi-card" onClick={() => setActiveView('chores')}>
          <span className="dp-kpi-value" style={{ color: overdueChores.length ? 'var(--dp-danger)' : undefined }}>
            {overdueChores.length}
          </span>
          <span className="dp-kpi-label">Overdue Chores</span>
        </button>
        <button type="button" className="dp-kpi-card" onClick={() => setActiveView('chores')}>
          <span className="dp-kpi-value">{dueChores.length}</span>
          <span className="dp-kpi-label">Due Chores</span>
        </button>
        <button type="button" className="dp-kpi-card" onClick={() => setActiveView('tasks')}>
          <span className="dp-kpi-value">{openTaskCount}</span>
          <span className="dp-kpi-label">Open Tasks</span>
        </button>
      </div>
      )}

      {/* Open-Book Two-Page Paper Spread */}
      <div className={`dp-open-book ${settings.openBookLayout ? '' : 'single-page'}`}>
        {/* LEFT PAGE */}
        <section className="dp-paper-sheet dp-book-page dp-book-page-left dp-stack" data-paper={spreadPaper}>
          {renderDecorOverlay?.(`today:${activeDate}:left`)}

          <div className="dp-section-title">
            <span className="dp-row">
              <Clock size={16} /> {simpleMode ? 'Today’s Events' : isViewingToday ? 'Still Upcoming Today' : 'Time-Block Schedule'}
            </span>
            <div className="dp-row">
              {!simpleMode && (
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${showActualRail ? 'dp-btn-primary' : ''}`}
                  title="Planned View shows your intended schedule. Planned vs. Actual lets you record when events really started & finished so you can see schedule drift."
                  onClick={() => setShowActualRail((v) => !v)}
                >
                  {showActualRail ? 'Planned vs. Actual' : 'Planned View'}
                </button>
              )}
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('calendar')}>
                {simpleMode ? 'Calendar →' : 'Flow Calendar →'}
              </button>
            </div>
          </div>

          {!simpleMode && (
          <div style={{ fontSize: '0.82rem' }}>
            <div className="dp-between" style={{ marginBottom: 4 }}>
              <span className="dp-muted">
                Calendar load: {(plannedMinutes / 60).toFixed(1)}h / {settings.dailyCapacityHours}h capacity
              </span>
              {overScheduled && (
                <span style={{ color: 'var(--dp-warn)', fontWeight: 600 }}>
                  Gently over daily capacity
                </span>
              )}
            </div>
            <div className="dp-progress-track">
              <div
                className="dp-progress-fill"
                style={{
                  width: `${Math.min(100, (plannedMinutes / Math.max(60, capacityMinutes)) * 100)}%`,
                  background: overScheduled ? 'var(--dp-warn)' : 'var(--dp-accent-2)',
                }}
              />
            </div>
          </div>
          )}

          {/* Upcoming Schedule (clickable to jump straight into Flow Calendar & open event!) */}
          <div className="dp-stack" style={{ gap: 6 }}>
            {isViewingToday && (
              <div className="dp-pill" style={{ alignSelf: 'flex-start', borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)' }}>
                ● Now: {formatTimeDisplay(minutesToTime(nowMin), settings.timeFormat)}
              </div>
            )}
            {upcomingEvents.length === 0 ? (
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.88rem' }}>
                {isViewingToday
                  ? 'No more scheduled events remaining today — enjoy your open evening!'
                  : isPastDay
                    ? 'Past date — expand Earlier Events below to review or log how they went.'
                    : 'No events scheduled yet. Use "+ Event" above or click Flow Calendar.'}
              </p>
            ) : (
              upcomingEvents.map((ev) => renderEventRow(ev, false))
            )}
          </div>

          {/* Earlier Today / Past Events with "How did it go?" prompts */}
          {pastEvents.length > 0 && (
            <details className="dp-details">
              <summary>
                {isViewingToday ? `Earlier Today (${pastEvents.length})` : `Completed / Past Events (${pastEvents.length})`} — click "How did it go?" to reflect
              </summary>
              <div className="dp-stack" style={{ gap: 6, marginTop: 8 }}>
                {pastEvents.map((ev) => renderEventRow(ev, true))}
              </div>
            </details>
          )}

          {/* Free Time Finder — ONLY shows remaining gaps AFTER current time on Today! */}
          {!simpleMode && mp.todayShowFreeTime && activeDate >= clock.date && (
            <details className="dp-details" open={freeGaps.length > 0}>
              <summary>
                Free Time Remaining ({freeGaps.length} open gap{freeGaps.length === 1 ? '' : 's'} ≥ 30m
                {activeDate === clock.date ? ` after ${formatTimeDisplay(minutesToTime(nowMin), settings.timeFormat)}` : ''})
              </summary>
              {freeGaps.length === 0 ? (
                <p className="dp-muted" style={{ margin: '8px 0 0', fontSize: '0.82rem' }}>
                  No 30+ minute opening before {window.end === 1440 ? 'midnight' : formatTimeDisplay(minutesToTime(window.end), settings.timeFormat)}.
                </p>
              ) : (
                <div className="dp-stack" style={{ gap: 6, marginTop: 8 }}>
                  {freeGaps.map((g) => {
                    const candidate = unscheduledTasks.find(t => calendarBlockDuration(t.estimateMin ?? 30) <= g.durationMin);
                    return (
                      <div key={g.startMin} className="dp-between dp-availability-row">
                        <span>
                          {formatTimeDisplay(minutesToTime(g.startMin), settings.timeFormat)} –{' '}
                          {formatTimeDisplay(minutesToTime(g.endMin), settings.timeFormat)} ({g.durationMin}m free)
                        </span>
                        {candidate && (
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            onClick={() => setTimeSlotRequest({ taskId: candidate.id, date: activeDate, start: g.startMin })}
                          >
                            Plan {candidate.title}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </details>
          )}

          {/* Top Three Priorities */}
          {!simpleMode && mp.todayShowTop3 && (
            <>
              <div className="dp-section-title" style={{ marginTop: 8 }}>
                <span className="dp-row">
                  <Star size={16} /> Top Three Priorities ({topThree.length}/{maxFavs ?? '∞'})
                </span>
              </div>
              <div className="dp-stack" style={{ gap: 6 }}>
                {topThree.length === 0 ? (
                  <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                    Star up to {maxFavs ?? 3} tasks below to pin your Top Priorities for {activeDate}.
                  </p>
                ) : (
                  topThree.map((t, idx) => (
                    <div key={t.id} className="dp-between" style={{ padding: '6px 10px', borderRadius: 8, background: 'var(--dp-highlight)', color: 'var(--dp-on-highlight)', gap: 6 }}>
                      <div className="dp-row" style={{ flex: 1, minWidth: 0, gap: 6 }}>
                        <input
                          type="checkbox"
                          aria-label={`Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`}
                          checked={t.status === 'done'}
                          onChange={() => void completeWithFeedback(t, activeDate, pushToast, describeActionFailure)}
                        />
                        {editingTaskId === `top:${t.id}` ? (
                          <div className="dp-row" style={{ flex: 1, gap: 4 }}>
                            <input
                              autoFocus
                              className="dp-input"
                              style={{ flex: 1, padding: '2px 6px' }}
                              aria-label={`Rename priority task ${t.title}`}
                              value={editingTaskDraft}
                              onChange={(e) => setEditingTaskDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void commitTodayTaskTitle(t);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingTaskId(null);
                                }
                              }}
                            />
                            <button type="button" className="dp-icon-btn dp-btn-primary" aria-label="Save title" onClick={() => void commitTodayTaskTitle(t)}>
                              <Check size={12} />
                            </button>
                            <button type="button" className="dp-icon-btn" aria-label="Cancel rename" onClick={() => setEditingTaskId(null)}>
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="dp-btn dp-btn-ghost"
                            style={{
                              flex: 1,
                              justifyContent: 'flex-start',
                              textAlign: 'start',
                              padding: '1px 4px',
                              border: 'none',
                              color: 'inherit',
                              fontWeight: 700,
                              textDecoration: t.status === 'done' ? 'line-through' : undefined,
                            }}
                            onClick={() => {
                              if (mp.taskTitleClickAction === 'edit_title') {
                                setEditingTaskId(`top:${t.id}`);
                                setEditingTaskDraft(t.title);
                              } else if (mp.taskTitleClickAction === 'open_details') {
                                setInspectedRecordId(t.id);
                              } else {
                                void completeWithFeedback(t, activeDate, pushToast, describeActionFailure);
                              }
                            }}
                          >
                            {idx + 1}. {t.title}
                          </button>
                        )}
                      </div>
                      <div className="dp-row" style={{ gap: 4 }}>
                        <button
                          type="button"
                          className="dp-icon-btn"
                          title="Edit task title"
                          aria-label={`Edit title for ${t.title}`}
                          onClick={() => {
                            setEditingTaskId(`top:${t.id}`);
                            setEditingTaskDraft(t.title);
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        <button type="button" className="dp-btn dp-btn-sm" onClick={() => void toggleTop3(t)}>
                          Unpin
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* Daily Checklist */}
          {mp.todayShowChecklist && (
            <>
              <div className="dp-section-title" style={{ marginTop: 8 }}>
                <span>Daily Checklist</span>
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  {todayTasks.filter((t) => t.status === 'done').length}/{todayTasks.length} done
                </span>
              </div>
              <form className="dp-row" onSubmit={guardForm('form-2', handleQuickAddTask)}>
                <input
                  className="dp-input"
                  style={{ flex: 1 }}
                  placeholder="Add a daily to-do (Enter to add)…"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                />
                <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">
                  Add
                </button>
              </form>
              <div className="dp-stack" style={{ gap: 6 }}>
                {todayTasks.map((t) => (
                  <div key={t.id} className="dp-between" style={{ padding: '5px 8px', borderBottom: '1px dotted var(--dp-border)', gap: 6 }}>
                    <div className="dp-row" style={{ flex: 1, minWidth: 0, gap: 6 }}>
                      <input
                        type="checkbox"
                        aria-label={`Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`}
                        checked={t.status === 'done'}
                        onChange={async () => {
                          const operationId = newOperationId();
                          const completing = t.status !== 'done';
                          await completeActionAtomically(t.id, { completedDateIso: activeDate, operationId });
                          const feedback = completionToast('task', completing, operationId);
                          pushToast(feedback.message, feedback.options);
                        }}
                      />
                      {editingTaskId === t.id ? (
                        <div className="dp-row" style={{ flex: 1, gap: 4 }}>
                          <input
                            autoFocus
                            className="dp-input"
                            style={{ flex: 1, padding: '2px 6px' }}
                            aria-label={`Rename checklist task ${t.title}`}
                            value={editingTaskDraft}
                            onChange={(e) => setEditingTaskDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitTodayTaskTitle(t);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingTaskId(null);
                              }
                            }}
                          />
                          <button type="button" className="dp-icon-btn dp-btn-primary" aria-label="Save title" onClick={() => void commitTodayTaskTitle(t)}>
                            <Check size={12} />
                          </button>
                          <button type="button" className="dp-icon-btn" aria-label="Cancel rename" onClick={() => setEditingTaskId(null)}>
                            <X size={12} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="dp-btn dp-btn-ghost"
                          style={{
                            flex: 1,
                            justifyContent: 'flex-start',
                            textAlign: 'start',
                            padding: '1px 4px',
                            border: 'none',
                            textDecoration: t.status === 'done' ? 'line-through' : undefined,
                          }}
                          title={
                            mp.taskTitleClickAction === 'edit_title'
                              ? 'Click to edit title'
                              : mp.taskTitleClickAction === 'open_details'
                                ? 'Click to open details'
                                : 'Click to check off'
                          }
                          onClick={async () => {
                            if (mp.taskTitleClickAction === 'edit_title') {
                              setEditingTaskId(t.id);
                              setEditingTaskDraft(t.title);
                            } else if (mp.taskTitleClickAction === 'open_details') {
                              setInspectedRecordId(t.id);
                            } else {
                              const operationId = newOperationId();
                              const completing = t.status !== 'done';
                              await completeActionAtomically(t.id, { completedDateIso: activeDate, operationId });
                              const feedback = completionToast('task', completing, operationId);
                              pushToast(feedback.message, feedback.options);
                            }
                          }}
                        >
                          {t.title}
                        </button>
                      )}
                    </div>
                    <div className="dp-row" style={{ gap: 3 }}>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        title="Edit task title"
                        aria-label={`Edit title for ${t.title}`}
                        onClick={() => {
                          setEditingTaskId(t.id);
                          setEditingTaskDraft(t.title);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        title="Inspect task details"
                        aria-label={`Open details for ${t.title}`}
                        onClick={() => setInspectedRecordId(t.id)}
                      >
                        <Eye size={13} />
                      </button>
                      <button
                        type="button"
                        className="dp-icon-btn"
                        title="Pin to Top Three"
                        aria-label="Pin to Top Three"
                        onClick={() => void toggleTop3(t)}
                      >
                        <Star size={14} fill={t.payload.pinnedTop3Date === activeDate ? 'currentColor' : 'none'} />
                      </button>
                      {availability.linkedTaskIds.has(t.id) ? <span className="dp-pill">Scheduled</span> :
                        t.status === 'active' && <button type="button" className="dp-icon-btn"
                          title="Find time for this task" aria-label={`Find time for ${t.title}`}
                          onClick={() => setTimeSlotRequest({ taskId: t.id, date: activeDate })}>
                          <CalendarPlus size={14} />
                        </button>}
                      <button
                        type="button"
                        className="dp-icon-btn"
                        title="Move task to Trash"
                        aria-label={`Delete ${t.title}`}
                        onClick={async () => {
                          await softDeleteRecord(t.id);
                          pushToast(`Moved "${t.title}" to Trash`, { canUndo: true });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Simple Mode: Compact Chores Due Today Block */}
          {simpleMode && (
            <div className="dp-stack" style={{ gap: 6, marginTop: 8 }}>
              <div className="dp-section-title">
                <span>Chores Due ({overdueChores.length + dueChores.length})</span>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('chores')}>
                  All Chores →
                </button>
              </div>
              {[...overdueChores, ...dueChores].length === 0 ? (
                <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                  No chores due on {activeDate}.
                </p>
              ) : (
                [...overdueChores, ...dueChores].map((ch) => (
                  <div key={ch.id} className="dp-between" style={{ padding: '6px 8px', borderBottom: '1px dotted var(--dp-border)', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '0.9rem' }}>{ch.title}</strong>
                      <div className="dp-muted" style={{ fontSize: '0.75rem' }}>
                        Due {friendlyChoreDate(effectiveChoreDueDate(ch.payload))}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="dp-btn dp-btn-primary dp-btn-sm"
                      title={choreDoneDate < logicalToday ? `Record it as done on ${friendlyChoreDate(choreDoneDate)}` : 'Record it as done today'}
                      onClick={async () => {
                        const operationId = newOperationId();
                        const result = await completeChore(ch.id, { completedDate: choreDoneDate, operationId });
                        if (!result.ok) {
                          pushToast(describeActionFailure(result), { tone: 'warn' });
                          return;
                        }
                        const feedback = completionToast('chore', true, operationId, `Completed chore "${ch.title}" on ${friendlyChoreDate(choreDoneDate)}. Next due ${friendlyChoreDate(result.nextDueDate)}.`);
                        pushToast(feedback.message, feedback.options);
                      }}
                    >
                      <Check size={13} /> {choreDoneDate < logicalToday ? `Done ${friendlyChoreDate(choreDoneDate)}` : 'Done'}
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {timeSlotRequest && <TaskTimeSlotDialog request={timeSlotRequest} onClose={() => setTimeSlotRequest(null)} />}

        {/* RIGHT PAGE. Prompt 2.2: on a phone the notes page is an expandable section below the schedule. */}
        <PhoneDisclosure phone={isPhone} label="Notes, journal & widgets" defaultOpen>
        <section className="dp-paper-sheet dp-book-page dp-book-page-right dp-stack" data-paper={spreadPaper}>
          {renderDecorOverlay?.(`today:${activeDate}:right`)}

          {notesContent}

          {glanceContent}
        </section>
        </PhoneDisclosure>
      </div>

      {todayDialogs}
    </div>
  );
};
