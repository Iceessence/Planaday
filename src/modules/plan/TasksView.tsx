import { requireViewText, useViewFormGuard, useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, CalendarPlus, CalendarRange, Check, ChevronLeft, Columns3, GripVertical, List as ListIcon, Pause, Pencil, Play, Plus,
  Redo2, Search, SlidersHorizontal, Star, Timer, Trash2, X,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { hasAdvancedFeature, isSimpleMode, shouldCarryForwardTasks } from '../../core/interfaceMode';
import { useModuleCapabilitySettings } from '../../core/layout/modulePresentation';
import { batchApplyChanges, createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { completeActionAtomically } from '../../core/planActions';
import { computeDurationAnalytics, computeLearnedTaskDurations, computeTaskAgeMetadata } from '../../core/taskScheduler';
import { createId, db, DEFAULT_MODULE_PREFS, getOrInitSettings } from '../../core/db';
import { isRecordVisibleForProfile } from '../../core/recordVisibility';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { ModuleSettingsAccess, useModuleSettingsEntry } from '../../components/Common/ModuleSettingsAccess';
import { ActionSheet, SegmentedTabs } from '../../components/Common/Mobile';
import {
  menuEntriesFor, PhoneDetailSheet, PhoneEmpty, PhoneItemRow, PhoneSearchButton, PhoneSearchField, PhoneSection, PhoneToolbar,
  PhoneToolbarButton, phoneDayLabel, phoneDayPhrase, SurfaceActionProxy, useModuleSurface,
} from '../../components/Common/PhoneKit';
import { projectAssetIds } from '../../core/relationships';
import { addDaysIso } from '../../core/temporal';
import { SafeInput, SafeTextarea } from '../../components/Common/SafeTextEditor';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import type { DurationCompletionLog, ItemTitleClickAction, LifeRecord, ModuleCustomizationPrefs, SubtaskItem, TaskPayload } from '../../core/types';
import { TaskTimeSlotDialog, type TaskTimeSlotRequest } from '../../components/Common/TaskTimeSlotDialog';
import { IntegerInput, SuggestInput } from '../../components/Common/Fields';
import { PhoneDisclosure, PhoneFab, PhoneFormSheet, usePhoneMode } from '../../components/Common/PhoneLayout';
import { completionToast, newOperationId } from '../../core/completionFeedback';

const TASK_PAGE_SIZE = 30;
const BOARD_PAGE_SIZE = 20;
const BOARD_COLUMNS = [['backlog', 'Backlog'], ['next', 'Up next'], ['in_progress', 'In progress'], ['done', 'Done']] as const;
type BoardColumn = NonNullable<TaskPayload['boardColumn']>;
type Task = LifeRecord<TaskPayload>;
const taskColumn = (task: Task): BoardColumn => task.status === 'done' ? 'done' : task.payload.boardColumn ?? 'next';
const isInboxTask = (task: Task) => task.status === 'active' && !task.deletedAt && !task.doDate;
type TaskSortKey = 'custom' | 'doDate' | 'dueDate' | 'priority' | 'estimate' | 'title' | 'created' | 'updated';
/** Prompt 2.4: the Phone screen's lists (Today, Upcoming, Inbox, Projects, All, Done). */
type PhoneTaskSegment = 'today' | 'upcoming' | 'inbox' | 'projects' | 'all' | 'done';
const PRIORITY_RANK: Record<string, number> = { urgent: 4, high: 3, medium: 2, low: 1, none: 0 };

/** The order chosen in Sort & filter, shared by every layout. */
function compareTasksBy(sortBy: TaskSortKey, sortDir: 'asc' | 'desc') {
  const dir = sortDir === 'asc' ? 1 : -1;
  return (a: Task, b: Task) => {
    if (sortBy === 'custom') return compareCustomOrder(a, b) * dir;
    if (sortBy === 'title') return a.title.localeCompare(b.title) * dir;
    if (sortBy === 'priority') return ((PRIORITY_RANK[b.priority || 'none'] ?? 0) - (PRIORITY_RANK[a.priority || 'none'] ?? 0)) * dir;
    if (sortBy === 'estimate') return ((a.estimateMin ?? 30) - (b.estimateMin ?? 30)) * dir;
    if (sortBy === 'dueDate') return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31') * dir;
    if (sortBy === 'created') return a.createdAt.localeCompare(b.createdAt) * dir;
    if (sortBy === 'updated') return a.updatedAt.localeCompare(b.updatedAt) * dir;
    return (a.doDate || '9999-12-31').localeCompare(b.doDate || '9999-12-31') * dir;
  };
}

function compareCustomOrder(a: Task, b: Task) {
  return (a.payload.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.payload.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function countSubtasks(list: SubtaskItem[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const s of list) {
    total++;
    if (s.done) done++;
    if (s.children?.length) {
      const sub = countSubtasks(s.children);
      done += sub.done;
      total += sub.total;
    }
  }
  return { done, total };
}

function deleteNestedSubtask(list: SubtaskItem[], targetId: string): SubtaskItem[] {
  return list
    .filter((s) => s.id !== targetId)
    .map((s) => ({
      ...s,
      children: s.children ? deleteNestedSubtask(s.children, targetId) : undefined,
    }));
}

function toggleNestedSubtask(list: SubtaskItem[], targetId: string): SubtaskItem[] {
  return list.map((s) => ({
    ...s,
    done: s.id === targetId ? !s.done : s.done,
    children: s.children ? toggleNestedSubtask(s.children, targetId) : undefined,
  }));
}

function addNestedSubtask(list: SubtaskItem[], parentId: string, title: string): SubtaskItem[] {
  return list.map((s) =>
    s.id === parentId
      ? { ...s, children: [...(s.children ?? []), { id: createId('sub'), title, done: false }] }
      : { ...s, children: s.children ? addNestedSubtask(s.children, parentId, title) : undefined }
  );
}

/**
 * Prevents circular Waiting-For / Blocked-By dependency graphs (Section 09.01).
 */
export function wouldCreateCycle(
  taskId: string,
  candidateBlockerId: string,
  allTasks: Array<LifeRecord<TaskPayload>>
): boolean {
  if (taskId === candidateBlockerId) return true;
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const visited = new Set<string>();
  const stack = [candidateBlockerId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === taskId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const deps = byId.get(cur)?.payload.blockedByIds ?? [];
    for (const d of deps) stack.push(d);
  }
  return false;
}

const CHECKLIST_TEMPLATES: Record<string, string[]> = {
  'Trip Prep': ['Check passport/ID', 'Charge power bank', 'Pause deliveries', 'Lock windows'],
  'Deep Work Session': ['Silence phone', 'Open target document', 'Set 25m Pomodoro', 'Write 1-line summary'],
  'Admin Errand': ['Gather confirmation number', 'Draft questions', 'Log outcome in Notes'],
};

export const TasksView: React.FC = () => {
  const {
    settings, patchSettings, records, activeDate, logicalToday, pushToast, setActiveView,
    recordToOpen, setRecordToOpen, runningTimers, startCountdownTimer, toggleTimerPause, dismissTimer,
  } = useApp();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));
  // Prompt 2.4: the module's own presentation decides Simple or full capability here.
  const capabilitySettings = useModuleCapabilitySettings();
  const simpleMode = isSimpleMode(capabilitySettings);
  const showAdvancedTaskTools = hasAdvancedFeature(capabilitySettings, 'advanced_task_filters');
  const allowCarryForward = shouldCarryForwardTasks(capabilitySettings);
  const mp = useMemo<ModuleCustomizationPrefs>(
    () => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }),
    [settings.modulePrefs]
  );
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const [title, setTitle] = useState('');
  const [doDate, setDoDate] = useState(activeDate);
  const [dueDate, setDueDate] = useState('');
  const [energy, setEnergy] = useState<'low' | 'medium' | 'high'>('medium');
  const [estimateMin, setEstimateMin] = useState(mp.defaultTaskEstimateMin);
  const [estimateValid, setEstimateValid] = useState(true);
  const isPhone = usePhoneMode();
  const [addOpen, setAddOpen] = useState(false);
  // Prompt 2.4 (UX-24-G2): the Phone screen's own state and the user's Module customization for it.
  const surface = useModuleSurface('tasks');
  const settingsEntry = useModuleSettingsEntry('tasks');
  const [phoneSegment, setPhoneSegment] = useState<PhoneTaskSegment>('today');
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneGroup, setPhoneGroup] = useState<string | null>(null);
  const [phoneDetailId, setPhoneDetailId] = useState<string | null>(null);
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);
  const [favoriteSheetOpen, setFavoriteSheetOpen] = useState(false);
  const [phoneColumn, setPhoneColumn] = useState<BoardColumn>('next');
  const [phoneLimit, setPhoneLimit] = useState(TASK_PAGE_SIZE);
  const [quickTitle, setQuickTitle] = useState('');
  const [priority, setPriority] = useState<'none' | 'low' | 'medium' | 'high' | 'urgent'>(mp.defaultTaskPriority);
  // Prompt 2.4: defaults are edited in Settings; a new-task form not yet typed in follows them.
  useEffect(() => {
    if (title.trim()) return;
    setPriority(mp.defaultTaskPriority);
    setEstimateMin(mp.defaultTaskEstimateMin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mp.defaultTaskPriority, mp.defaultTaskEstimateMin]);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleDraft, setEditingTitleDraft] = useState('');
  const [taskType, setTaskType] = useState('');
  const [contextId, setContextId] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [shareFamily, setShareFamily] = useState(false);
  const [markImportant, setMarkImportant] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [smartFilter, setSmartFilter] = useState<'all' | 'inbox' | 'today' | 'low_quick' | 'overdue_hard' | 'completed'>('all');
  const [taskSearch, setTaskSearch] = useState('');
  const deferredTaskSearch = useDeferredValue(taskSearch);
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'urgent' | 'high' | 'medium' | 'low' | 'none'>('all');
  const [energyFilter, setEnergyFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');
  const [taskSortBy, setTaskSortBy] = useState<TaskSortKey>('custom');
  const [taskSortDir, setTaskSortDir] = useState<'asc' | 'desc'>('asc');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const expandedCardRef = useRef<HTMLDivElement>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const activeFilterButton = useRef<HTMLButtonElement>(null);
  const [listPage, setListPage] = useState(0);
  const [boardLimits, setBoardLimits] = useState<Partial<Record<BoardColumn, number>>>({});
  const [timeSlotRequest, setTimeSlotRequest] = useState<TaskTimeSlotRequest | null>(null);
  const [newSubText, setNewSubText] = useState('');
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const completingIdsRef = useRef<Set<string>>(new Set());

  // Persisted Live Task Timer backed by IndexedDB runningTimers (survives tab switches & shows live in MiniBar!)
  const [timerTickMs, setTimerTickMs] = useState(() => Date.now());
  const taskTimersByTaskId = useMemo(() => {
    const map = new Map<string, (typeof runningTimers)[number]>();
    for (const rt of runningTimers) {
      if (rt.kind === 'stopwatch' && rt.linkedRecordId) map.set(rt.linkedRecordId, rt);
    }
    return map;
  }, [runningTimers]);
  const hasTickingTaskTimer = useMemo(
    () => Array.from(taskTimersByTaskId.values()).some((rt) => rt.targetEndMs !== null),
    [taskTimersByTaskId]
  );
  useEffect(() => {
    if (!hasTickingTaskTimer) return;
    setTimerTickMs(Date.now());
    const id = window.setInterval(() => setTimerTickMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTickingTaskTimer]);
  const [completingTask, setCompletingTask] = useState<LifeRecord<TaskPayload> | null>(null);
  const [compActualMin, setCompActualMin] = useState(25);
  // Prompt 2.2: which completion fields hold a draft that cannot be saved; Save waits until they are fixed.
  const [compInvalid, setCompInvalid] = useState<Record<string, boolean>>({});
  const [compBreakMin, setCompBreakMin] = useState(0);
  const [compDistracted, setCompDistracted] = useState(false);
  const [compDistractMin, setCompDistractMin] = useState(0);
  const [compNote, setCompNote] = useState('');

  const tasks = useMemo(
    () => records.filter((r) => r.type === 'task') as Array<LifeRecord<TaskPayload>>,
    [records]
  );

  const taskById = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const requestedTaskId = recordToOpen?.type === 'task' ? recordToOpen.id : null;
  useEffect(() => {
    if (!requestedTaskId) return;
    const task = taskById.get(requestedTaskId);
    // A newly captured task may arrive through the live query after navigation.
    if (!task) return;
    setFocusTaskId(task.id);
    setExpandedTaskId(task.id);
    setViewMode('list');
    setSmartFilter(task.status === 'done' ? 'completed' : isInboxTask(task) ? 'inbox' : 'all');
    setTaskSearch('');
    setPriorityFilter('all');
    setEnergyFilter('all');
    setNewSubText('');
    if (isPhone) {
      setPhoneDetailId(task.id);
      setPhoneSegment(task.status === 'done' ? 'done' : isInboxTask(task) ? 'inbox' : 'all');
      setPhoneGroup(null);
    }
    setRecordToOpen(null);
  }, [requestedTaskId, taskById, setRecordToOpen, isPhone]);
  const activePinnedCount = useMemo(() => tasks.filter(x => x.payload.pinnedTop3Date === activeDate && x.status === 'active').length, [tasks, activeDate]);
  const learnedDurations = useMemo(() => computeLearnedTaskDurations(tasks), [tasks]);
  const durationStats = useMemo(() => computeDurationAnalytics(tasks, []), [tasks]);
  const inboxCount = useMemo(() => tasks.filter(isInboxTask).length, [tasks]);

  const filtered = useMemo(() => {
    const q = deferredTaskSearch.trim().toLowerCase();
    const list = tasks.filter((t) => {
      if (smartFilter === 'completed') {
        if (t.status !== 'done') return false;
      } else {
        if (t.status === 'done') return false;
        if (smartFilter === 'inbox' && !isInboxTask(t)) return false;
        if (smartFilter === 'today' && t.doDate !== activeDate) return false;
        if (smartFilter === 'low_quick' && !(t.energy === 'low' && (t.estimateMin ?? 30) <= 15)) return false;
        // Only a missed HARD dueDate triggers overdue (Section 09.01)
        if (smartFilter === 'overdue_hard' && !(t.dueDate && t.dueDate < logicalToday)) return false;
      }
      if (priorityFilter !== 'all' && (t.priority || 'none') !== priorityFilter) return false;
      if (energyFilter !== 'all' && (t.energy || 'medium') !== energyFilter) return false;
      if (q) {
        const hay = `${t.title} ${(t.tags ?? []).join(' ')} ${t.payload.notes ?? ''} ${t.payload.taskType ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return list.sort(compareTasksBy(taskSortBy, taskSortDir));
  }, [tasks, smartFilter, activeDate, logicalToday, deferredTaskSearch, priorityFilter, energyFilter, taskSortBy, taskSortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / TASK_PAGE_SIZE));
  const focusedIndex = focusTaskId ? filtered.findIndex(task => task.id === focusTaskId) : -1;
  const page = focusedIndex < 0 ? Math.min(listPage, totalPages - 1) : Math.floor(focusedIndex / TASK_PAGE_SIZE);
  const pageOffset = page * TASK_PAGE_SIZE;
  const pagedTasks = filtered.slice(pageOffset, pageOffset + TASK_PAGE_SIZE);
  const board = useMemo(() => {
    const columns: Record<BoardColumn, Task[]> = { backlog: [], next: [], in_progress: [], done: [] };
    if (viewMode === 'board') {
      for (const task of filtered) columns[taskColumn(task)].push(task);
    }
    return columns;
  }, [filtered, viewMode]);
  useEffect(() => {
    if (focusTaskId !== expandedTaskId || focusedIndex < 0 || !expandedCardRef.current) return;
    expandedCardRef.current.focus({ preventScroll: true });
    expandedCardRef.current.scrollIntoView?.({ block: 'nearest' });
    setListPage(page);
    setFocusTaskId(null);
  }, [focusTaskId, expandedTaskId, focusedIndex, page]);

  const resetPagination = () => {
    setListPage(0);
    setBoardLimits({});
  };
  const goToPage = (next: number) => {
    setListPage(next);
    requestAnimationFrame(() => {
      pageHeading.current?.focus({ preventScroll: true });
      pageHeading.current?.scrollIntoView?.({ block: 'nearest' });
    });
  };

  const planForToday = async (taskId: string) => {
    let moved = false;
    const planned = await updateRecord<TaskPayload>(taskId, current => {
      if (!isInboxTask(current)) return current;
      moved = true;
      return { ...current, doDate: logicalToday };
    });
    if (!planned || !moved) {
      pushToast('This task is no longer available in the Inbox.', { tone: 'warn' });
      return;
    }
    pushToast(`Planned "${planned.title}" for today`, { canUndo: true });
    activeFilterButton.current?.focus({ preventScroll: true });
  };

  const reorderTasks = async (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const ids = filtered.map((t) => t.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, sourceId);
    await batchApplyChanges('Reordered tasks', async () => {
      const currentSettings = await getOrInitSettings();
      if (currentSettings.activeWorkspaceId !== settings.activeWorkspaceId || currentSettings.activeProfileId !== settings.activeProfileId) {
        throw new Error('Your workspace or profile changed. Retry in the current view.');
      }
      const records = await db.records.where('[workspaceId+type]').equals([settings.activeWorkspaceId, 'task']).toArray() as Task[];
      const done = smartFilter === 'completed';
      const ordered = records.filter(task => !task.deletedAt && (task.status === 'done') === done &&
        isRecordVisibleForProfile(task, settings.activeProfileId)).sort(compareCustomOrder);
      const byId = new Map(ordered.map(task => [task.id, task]));
      if (ids.some(id => !byId.has(id))) throw new Error('The task list changed. Retry the move.');
      const affected = new Set(ids);
      const stamp = new Date().toISOString();
      let cursor = 0;
      return ordered.flatMap((task, index) => {
        const before = affected.has(task.id) ? byId.get(ids[cursor++])! : task;
        if (before.payload.sortOrder === index) return [];
        const after: Task = { ...before, payload: { ...before.payload, sortOrder: index },
          updatedAt: stamp, rev: before.rev + 1, deviceId: currentSettings.deviceId,
          fieldUpdatedAt: { ...before.fieldUpdatedAt, payload: stamp } };
        return [{ recordId: before.id, before, after }];
      });
    });
    setTaskSortBy('custom');
    setTaskSortDir('asc');
    pushToast('Saved task order', { canUndo: true });
  };

  const openCompleteWithDuration = (t: LifeRecord<TaskPayload>) => {
    let defaultMin = t.estimateMin ?? 25;
    const activeTimer = taskTimersByTaskId.get(t.id);
    if (activeTimer) {
      const elapsedSec =
        activeTimer.targetEndMs !== null
          ? Math.max(0, Math.round((Date.now() - activeTimer.targetEndMs) / 1000))
          : activeTimer.remainingSecWhenPaused;
      defaultMin = Math.max(1, Math.round(elapsedSec / 60));
    }
    setCompletingTask(t);
    setCompActualMin(defaultMin);
    setCompBreakMin(0);
    setCompDistracted(false);
    setCompDistractMin(0);
    setCompNote('');
  };

  const confirmCompleteWithDuration = async () => {
    if (!completingTask) return;
    const t = completingTask;
    const nowIso = new Date().toISOString();
    const timerMatch = taskTimersByTaskId.get(t.id) ?? null;
    const logEntry: DurationCompletionLog = {
      id: createId('dlog'),
      startedAt: timerMatch?.startedAtIso ?? new Date(Date.now() - Math.max(1, compActualMin) * 60_000).toISOString(),
      completedAt: nowIso,
      actualMinutes: Math.max(1, compActualMin),
      estimatedMinutes: t.estimateMin ?? undefined,
      breakMinutes: compBreakMin || undefined,
      distracted: compDistracted,
      distractionMinutes: compDistracted ? compDistractMin || undefined : undefined,
      notes: compNote.trim() || undefined,
      isEstimatedStart: !timerMatch,
    };
    await updateRecord<TaskPayload>(t.id, (c) => ({
      ...c,
      payload: {
        ...c.payload,
        actualMinutes: (c.payload.actualMinutes ?? 0) + logEntry.actualMinutes,
        startedAt: logEntry.startedAt,
        completedAt: nowIso,
        completionLogs: [...(c.payload.completionLogs ?? []), logEntry],
      },
    }));
    await completeActionAtomically(t.id, { completedDateIso: activeDate });
    if (timerMatch) await dismissTimer(timerMatch.id);
    setCompletingTask(null);
    pushToast(`Completed "${t.title}" (${logEntry.actualMinutes}m${logEntry.distracted ? ', distracted' : ', focused'})`, { canUndo: true });
  };

  const handleCarryForwardPast = async () => {
    const past = tasks.filter((t) => t.status === 'active' && t.doDate && t.doDate < logicalToday);
    for (const t of past) {
      await updateRecord<TaskPayload>(
        t.id,
        (c) => ({
          ...c,
          doDate: logicalToday,
          payload: {
            ...c.payload,
            originalDueDate: c.payload.originalDueDate ?? c.dueDate ?? c.doDate ?? null,
            rescheduleCount: (c.payload.rescheduleCount ?? 0) + 1,
          },
        }),
        { skipUndo: true }
      );
    }
    pushToast(past.length ? `Carried ${past.length} unfinished task(s) to today (history & age preserved)` : 'No past-date unfinished tasks.');
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    requireViewText(e.currentTarget, 'recordTitle', 'Enter a task title.');
    const tags = tagsText
      .split(/[,\s#]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const maxOrder = tasks.reduce((m, x) => Math.max(m, x.payload.sortOrder ?? 0), 0);
    await createRecord<TaskPayload>(
      'task',
      title.trim(),
      {
        subtasks: [],
        boardColumn: 'next',
        sortOrder: maxOrder + 1,
        taskType: taskType.trim() || undefined,
        contextId: contextId || null,
        originalDueDate: dueDate || null,
        rescheduleCount: 0,
      },
      {
        doDate: doDate || null,
        dueDate: dueDate || null,
        energy,
        estimateMin,
        priority,
        tags,
        sharedWithAll: shareFamily,
        isImportant: markImportant,
      }
    );
    setTitle('');
    setDueDate('');
    setTagsText('');
    setTaskType('');
    setShareFamily(false);
    setMarkImportant(false);
    setAddOpen(false);
    pushToast('Task added', { canUndo: true });
  };
  const resetAddForm = () => {
    setTitle('');
    setDueDate('');
    setTagsText('');
    setTaskType('');
  };
  const addDirty = Boolean(title.trim() || dueDate || tagsText.trim() || taskType.trim());

  const renderSubtasks = (task: LifeRecord<TaskPayload>, items: SubtaskItem[], depth = 0) => (
    <div style={{ marginInlineStart: depth * 16 }} className="dp-stack">
      {items.map((sub) => (
        <div key={sub.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div className="dp-between">
            <label className="dp-row" style={{ cursor: 'pointer', fontSize: '0.86rem' }}>
              <input
                type="checkbox"
                checked={sub.done}
                onChange={() =>
                  void updateRecord<TaskPayload>(task.id, (c) => ({
                    ...c,
                    payload: { ...c.payload, subtasks: toggleNestedSubtask(c.payload.subtasks, sub.id) },
                  }))
                }
              />
              <span style={{ textDecoration: sub.done ? 'line-through' : undefined }}>{sub.title}</span>
            </label>
            <div className="dp-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="dp-btn dp-btn-ghost dp-btn-sm"
                onClick={() => {
                  const subName = newSubText.trim();
                  if (!subName) {
                    pushToast('Type a subtask name in the box above first, then click + Nest.', { tone: 'info' });
                    return;
                  }
                  void updateRecord<TaskPayload>(task.id, (c) => ({
                    ...c,
                    payload: { ...c.payload, subtasks: addNestedSubtask(c.payload.subtasks, sub.id, subName) },
                  }));
                  setNewSubText('');
                }}
              >
                + Nest
              </button>
              <button
                type="button"
                className="dp-icon-btn"
                style={{ width: 24, height: 24 }}
                title={`Delete subtask "${sub.title}"`}
                aria-label={`Delete subtask ${sub.title}`}
                onClick={() =>
                  void updateRecord<TaskPayload>(task.id, (c) => ({
                    ...c,
                    payload: { ...c.payload, subtasks: deleteNestedSubtask(c.payload.subtasks ?? [], sub.id) },
                  }))
                }
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
          {sub.children?.length ? renderSubtasks(task, sub.children, depth + 1) : null}
        </div>
      ))}
    </div>
  );

  const toggleTaskCompletion = async (t: Task) => {
    if (completingIdsRef.current.has(t.id)) return;
    completingIdsRef.current.add(t.id);
    try {
      // Prompt 2.4.1A1 (OWNER-FIX-03): "Task completed — Undo"; rapid completions merge with one exact batch undo.
      const operationId = newOperationId();
      const completing = t.status !== 'done';
      await completeActionAtomically(t.id, { completedDateIso: activeDate, operationId });
      const feedback = completionToast('task', completing, operationId);
      pushToast(feedback.message, feedback.options);
    } finally {
      completingIdsRef.current.delete(t.id);
    }
  };

  const commitInlineTitleEdit = async (t: Task) => {
    const trimmed = editingTitleDraft.trim();
    setEditingTitleId(null);
    if (!trimmed || trimmed === t.title) return;
    await updateRecord<TaskPayload>(t.id, (c) => ({ ...c, title: trimmed }));
    pushToast(`Renamed task to "${trimmed}"`, { canUndo: true });
  };

  const renderTaskCard = (t: Task, order: Task[], index: number) => {
    const subStats = countSubtasks(t.payload.subtasks ?? []);
    const isHardOverdue = Boolean(t.status === 'active' && t.dueDate && t.dueDate < logicalToday);
    const age = computeTaskAgeMetadata(t, logicalToday);
    const activeTaskTimer = taskTimersByTaskId.get(t.id) ?? null;
    const isTimed = Boolean(activeTaskTimer);
    const isTimerRunning = Boolean(activeTaskTimer && activeTaskTimer.targetEndMs !== null);
    const elapsedSec = activeTaskTimer
      ? activeTaskTimer.targetEndMs !== null
        ? Math.max(0, Math.floor((timerTickMs - activeTaskTimer.targetEndMs) / 1000))
        : activeTaskTimer.remainingSecWhenPaused
      : 0;
    const blockers = (t.payload.blockedByIds ?? [])
      .map((id) => taskById.get(id))
      .filter((x): x is LifeRecord<TaskPayload> => Boolean(x && x.status !== 'done'));
    const expanded = expandedTaskId === t.id;
    const isEditingTitle = editingTitleId === t.id;
    const pinnedCount = activePinnedCount;
    const subPct = subStats.total > 0 ? Math.round((subStats.done / subStats.total) * 100) : 0;

    return (
      <div
        key={t.id}
        ref={expanded ? expandedCardRef : undefined}
        tabIndex={expanded ? -1 : undefined}
        role={expanded ? 'group' : undefined}
        aria-label={expanded ? t.title : undefined}
        draggable={!isEditingTitle}
        onDragStart={() => setDragTaskId(t.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (dragTaskId && order.some(task => task.id === dragTaskId)) {
            void guardAction('task-reorder', () => reorderTasks(dragTaskId, t.id))();
          }
          setDragTaskId(null);
        }}
        className="dp-card dp-stack dp-task-card"
        style={{
          padding: mp.compactTaskCards ? 8 : 12,
          gap: mp.compactTaskCards ? 5 : 8,
          borderColor: isHardOverdue ? 'var(--dp-danger)' : dragTaskId === t.id ? 'var(--dp-accent)' : undefined,
        }}
      >
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 6 }}>
          <div className="dp-row" style={{ flex: 1, minWidth: 180, gap: 6 }}>
            <span title="Drag to reorder" style={{ cursor: 'grab', color: 'var(--dp-muted)', display: 'inline-flex' }}>
              <GripVertical size={14} />
            </span>
            <input
              type="checkbox"
              checked={t.status === 'done'}
              aria-label={`Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`}
              onChange={() => void toggleTaskCompletion(t)}
            />
            {isEditingTitle ? (
              <div className="dp-row" style={{ flex: 1, gap: 4 }}>
                <input
                  autoFocus
                  className="dp-input"
                  style={{ flex: 1, padding: '4px 8px', fontSize: '0.9rem' }}
                  aria-label={`Rename task ${t.title}`}
                  value={editingTitleDraft}
                  onChange={(e) => setEditingTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitInlineTitleEdit(t);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingTitleId(null);
                    }
                  }}
                />
                <button
                  type="button"
                  className="dp-icon-btn dp-btn-primary"
                  aria-label="Save task title"
                  title="Save title"
                  onClick={() => void commitInlineTitleEdit(t)}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  aria-label="Cancel renaming task"
                  title="Cancel"
                  onClick={() => setEditingTitleId(null)}
                >
                  <X size={13} />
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
                  padding: '2px 4px',
                  fontWeight: 700,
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
                onClick={() => {
                  if (mp.taskTitleClickAction === 'edit_title') {
                    setEditingTitleId(t.id);
                    setEditingTitleDraft(t.title);
                  } else if (mp.taskTitleClickAction === 'open_details') {
                    setExpandedTaskId(expanded ? null : t.id);
                  } else {
                    void toggleTaskCompletion(t);
                  }
                }}
              >
                {t.isImportant ? '★ ' : ''}
                {t.title}
              </button>
            )}
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {(t.sharedWithAll || (t.sharedWithProfileIds?.length ?? 0) > 0) && (
              <span className="dp-pill highlight">🏡 Shared</span>
            )}
            {t.payload.taskType && <span className="dp-pill">{t.payload.taskType}</span>}
            {t.energy && !mp.compactTaskCards && <span className="dp-pill">{t.energy} energy</span>}
            {mp.showTaskEstimates && t.estimateMin && <span className="dp-pill">⏱ {t.estimateMin}m</span>}
            {age.ageDays > 0 && !mp.compactTaskCards && <span className="dp-pill">Age {age.ageDays}d</span>}
            {age.rescheduleCount > 0 && <span className="dp-pill">Moved {age.rescheduleCount}×</span>}
            {t.doDate && <span className="dp-pill">Do: {t.doDate}</span>}
            {t.dueDate && (
              <span className="dp-pill" style={{ color: isHardOverdue ? 'var(--dp-danger)' : undefined }}>
                Hard Due: {t.dueDate}{age.overdueDays > 0 ? ` (${age.overdueDays}d late)` : ''}
              </span>
            )}
            {mp.showSubtaskProgress && subStats.total > 0 && (
              <span className="dp-pill highlight">
                {subStats.done}/{subStats.total} steps ({subPct}%)
              </span>
            )}
            {showAdvancedTaskTools && (
              <>
                <button
                  type="button"
                  className="dp-icon-btn"
                  aria-label={`Move ${t.title} up`}
                  title="Move up"
                  disabled={index === 0}
                  onClick={guardAction('task-reorder', () => reorderTasks(t.id, order[index - 1].id))}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  aria-label={`Move ${t.title} down`}
                  title="Move down"
                  disabled={index >= order.length - 1}
                  onClick={guardAction('task-reorder', () => reorderTasks(t.id, order[index + 1].id))}
                >
                  <ArrowDown size={12} />
                </button>
              </>
            )}
            {showAdvancedTaskTools && t.status === 'active' && (
              <>
                {isTimed && (
                  <span className="dp-pill highlight" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    ⏱ {String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:{String(elapsedSec % 60).padStart(2, '0')}
                  </span>
                )}
                <button
                  type="button"
                  className={`dp-icon-btn ${isTimed ? 'dp-btn-primary' : ''}`}
                  title={isTimed ? (isTimerRunning ? 'Pause live task timer' : 'Resume live task timer') : 'Start persistent live task timer'}
                  aria-label={isTimed ? (isTimerRunning ? `Pause timer for ${t.title}` : `Resume timer for ${t.title}`) : `Start timer for ${t.title}`}
                  onClick={() => {
                    if (!activeTaskTimer) {
                      void startCountdownTimer(t.title, 0, 'stopwatch', t.id);
                    } else {
                      void toggleTimerPause(activeTaskTimer.id);
                    }
                  }}
                >
                  {isTimerRunning ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  title="Complete & log actual duration + distraction tracking"
                  onClick={() => openCompleteWithDuration(t)}
                >
                  <Timer size={12} /> Log Done
                </button>
              </>
            )}
            {showAdvancedTaskTools && (
            <button
              type="button"
              className="dp-icon-btn"
              title="Pin to Today's Favorites"
              onClick={() => {
                const already = t.payload.pinnedTop3Date === activeDate;
                if (!already && settings.maxFavorites !== null && settings.maxFavorites !== undefined && pinnedCount >= settings.maxFavorites) {
                  pushToast(`Favorite cap (${settings.maxFavorites}) reached — raise or set Unlimited below!`, { tone: 'warn' });
                  return;
                }
                void updateRecord<TaskPayload>(t.id, (c) => ({
                  ...c,
                  payload: { ...c.payload, pinnedTop3Date: already ? null : activeDate },
                }));
              }}
            >
              <Star size={14} fill={t.payload.pinnedTop3Date === activeDate ? 'currentColor' : 'none'} />
            </button>
            )}
            {(smartFilter === 'inbox' || (isPhone && isInboxTask(t))) && <button
              type="button"
              className="dp-btn dp-btn-sm"
              aria-label={`Plan ${t.title} for today`}
              onClick={guardAction('task-plan-today', () => planForToday(t.id))}
            >Plan today</button>}
            {showAdvancedTaskTools && t.status === 'active' && <button
              type="button"
              className="dp-icon-btn"
              title="Find time for this task"
              aria-label={`Find time for ${t.title}`}
              onClick={() => setTimeSlotRequest({ taskId: t.id, date: t.doDate || activeDate })}
            >
              <CalendarPlus size={14} />
            </button>}
            <button
              type="button"
              className="dp-icon-btn"
              title="Edit task title"
              aria-label={`Edit title for ${t.title}`}
              onClick={() => {
                setEditingTitleId(t.id);
                setEditingTitleDraft(t.title);
              }}
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              aria-label={expanded ? `Hide details for ${t.title}` : `Open details for ${t.title}`}
              onClick={() => setExpandedTaskId(expanded ? null : t.id)}
            >
              {expanded ? 'Hide' : 'Details'}
            </button>
          </div>
        </div>

        {mp.showSubtaskProgress && subStats.total > 0 && (
          <div className="dp-progress-track" style={{ height: 5 }} aria-label={`Subtasks ${subStats.done} of ${subStats.total} complete`}>
            <div className="dp-progress-fill" style={{ width: `${subPct}%`, background: 'var(--dp-accent)' }} />
          </div>
        )}

        {blockers.length > 0 && (
          <div style={{ fontSize: '0.8rem', color: 'var(--dp-warn)' }}>
            Waiting on: {blockers.map((b) => b.title).join(', ')}
          </div>
        )}

        {expanded && (
          <div className="dp-stack" style={{ borderTop: '1px dashed var(--dp-border)', paddingTop: 10, gap: 10 }}>
            {/* Universal Inline Task Editor */}
            <div className="dp-stack" style={{ gap: 8, padding: 10, borderRadius: 8, background: 'var(--dp-surface-muted)' }}>
              <strong style={{ fontSize: '0.82rem' }}>✏️ Edit Task Details</strong>
              <SafeInput
                className="dp-input"
                recordKey={`${t.id}:title`}
                externalValue={t.title}
                onCommit={(val) => {
                  const trimmed = val.trim();
                  if (!trimmed || trimmed === t.title) return;
                  void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, title: trimmed }));
                }}
                placeholder="Task title…"
                aria-label="Edit task title"
              />
              <SafeTextarea
                className="dp-textarea"
                recordKey={`${t.id}:notes`}
                externalValue={t.payload.notes ?? ''}
                onCommit={(val) => {
                  void updateRecord<TaskPayload>(t.id, (c) => ({
                    ...c,
                    payload: { ...c.payload, notes: val },
                  }));
                }}
                rows={2}
                placeholder="Notes, instructions, or context for this task…"
                aria-label="Edit task notes"
              />
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem' }}>
                <label className="dp-row" style={{ gap: 4 }}>
                  <span className="dp-muted">Do:</span>
                  <input
                    type="date"
                    className="dp-input"
                    style={{ width: 'auto' }}
                    value={t.doDate ?? ''}
                    onChange={(e) =>
                      void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, doDate: e.target.value || null }))
                    }
                  />
                </label>
                <label className="dp-row" style={{ gap: 4 }}>
                  <span className="dp-muted">Hard Due:</span>
                  <input
                    type="date"
                    className="dp-input"
                    style={{ width: 'auto' }}
                    value={t.dueDate ?? ''}
                    onChange={(e) =>
                      void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, dueDate: e.target.value || null }))
                    }
                  />
                </label>
                <select
                  aria-label="Edit task priority"
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={t.priority ?? 'none'}
                  onChange={(e) =>
                    void updateRecord<TaskPayload>(t.id, (c) => ({
                      ...c,
                      priority: e.target.value as LifeRecord['priority'],
                    }))
                  }
                >
                  <option value="none">No Priority</option>
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="urgent">Urgent</option>
                </select>
                <select
                  aria-label="Edit task energy"
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={t.energy ?? 'medium'}
                  onChange={(e) =>
                    void updateRecord<TaskPayload>(t.id, (c) => ({
                      ...c,
                      energy: e.target.value as LifeRecord['energy'],
                    }))
                  }
                >
                  <option value="low">Low Energy</option>
                  <option value="medium">Medium Energy</option>
                  <option value="high">High Energy</option>
                </select>
                {/* Prompt 2.2 (S25.04): commits on blur or Enter; an empty or out-of-range estimate is refused, never
                    replaced by a default while typing. */}
                <IntegerInput
                  className="dp-field-inline dp-field-xs"
                  label="Est:"
                  min={1}
                  max={480}
                  unit="min"
                  value={t.estimateMin ?? 25}
                  onCommit={(next) => {
                    if (next === null) return;
                    void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, estimateMin: next }));
                  }}
                />
                <SafeInput
                  className="dp-input"
                  recordKey={`${t.id}:tags`}
                  externalValue={(t.tags ?? []).join(', ')}
                  onCommit={(val) => {
                    const parsedTags = val
                      .split(/[,\s#]+/)
                      .map((s) => s.trim().toLowerCase())
                      .filter(Boolean);
                    void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, tags: parsedTags }));
                  }}
                  style={{ flex: 1, minWidth: 130 }}
                  placeholder="Tags (comma separated)…"
                  aria-label="Edit task tags"
                />
                <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(t.sharedWithAll)}
                    onChange={(e) =>
                      void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, sharedWithAll: e.target.checked }))
                    }
                  />
                  <span>🏡 Share</span>
                </label>
                <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(t.isImportant)}
                    onChange={(e) =>
                      void updateRecord<TaskPayload>(t.id, (c) => ({ ...c, isImportant: e.target.checked }))
                    }
                  />
                  <span>★ Important</span>
                </label>
              </div>
            </div>

            <div className="dp-row">
              <input
                className="dp-input"
                style={{ flex: 1 }}
                placeholder="Add subtask (or type before clicking + Nest)…"
                value={newSubText}
                onChange={(e) => setNewSubText(e.target.value)}
              />
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  if (!newSubText.trim()) return;
                  void updateRecord<TaskPayload>(t.id, (c) => ({
                    ...c,
                    payload: {
                      ...c.payload,
                      subtasks: [...(c.payload.subtasks ?? []), { id: createId('sub'), title: newSubText.trim(), done: false }],
                    },
                  }));
                  setNewSubText('');
                }}
              >
                + Subtask
              </button>
              <select
                aria-label="Apply checklist template"
                className="dp-select"
                style={{ width: 'auto' }}
                defaultValue=""
                onChange={(e) => {
                  const steps = CHECKLIST_TEMPLATES[e.target.value];
                  if (!steps) return;
                  void updateRecord<TaskPayload>(t.id, (c) => ({
                    ...c,
                    payload: {
                      ...c.payload,
                      subtasks: [
                        ...(c.payload.subtasks ?? []),
                        ...steps.map((s) => ({ id: createId('sub'), title: s, done: false })),
                      ],
                    },
                  }));
                  e.target.value = '';
                }}
              >
                <option value="">Insert checklist template…</option>
                {Object.keys(CHECKLIST_TEMPLATES).map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </div>

            {renderSubtasks(t, t.payload.subtasks ?? [])}

            {(t.payload.blockedByIds?.length ?? 0) > 0 && (
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
                <span className="dp-muted">Blocked by:</span>
                {(t.payload.blockedByIds ?? []).map((bid) => {
                  const blocker = taskById.get(bid);
                  return (
                    <span key={bid} className="dp-pill">
                      {blocker ? blocker.title : 'Removed task'}
                      <button
                        type="button"
                        className="dp-btn dp-btn-ghost dp-btn-sm"
                        style={{ padding: '0 4px', minHeight: 20, minWidth: 20 }}
                        aria-label={`Remove blocker ${blocker?.title ?? bid}`}
                        onClick={() =>
                          void updateRecord<TaskPayload>(t.id, (c) => ({
                            ...c,
                            payload: {
                              ...c.payload,
                              blockedByIds: (c.payload.blockedByIds ?? []).filter((id) => id !== bid),
                            },
                          }))
                        }
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="dp-row" style={{ fontSize: '0.82rem' }}>
              <select
                aria-label="Add Blocked-By dependency"
                className="dp-select"
                style={{ width: 'auto' }}
                defaultValue=""
                onChange={(e) => {
                  const blockerId = e.target.value;
                  if (!blockerId) return;
                  if (wouldCreateCycle(t.id, blockerId, tasks)) {
                    pushToast('Blocked: that dependency would create a circular cycle.', { tone: 'warn' });
                  } else {
                    void updateRecord<TaskPayload>(t.id, (c) => ({
                      ...c,
                      payload: {
                        ...c.payload,
                        blockedByIds: Array.from(new Set([...(c.payload.blockedByIds ?? []), blockerId])),
                      },
                    }));
                  }
                  e.target.value = '';
                }}
              >
                <option value="">Blocked by another task…</option>
                {tasks
                  .filter((other) => other.id !== t.id && other.status === 'active')
                  .map((other) => (
                    <option key={other.id} value={other.id}>{other.title}</option>
                  ))}
              </select>

              <select
                aria-label="Board column"
                className="dp-select"
                style={{ width: 'auto' }}
                value={taskColumn(t)}
                onChange={(e) => {
                  const nextCol = e.target.value as TaskPayload['boardColumn'];
                  void updateRecord<TaskPayload>(t.id, (c) => ({
                    ...c,
                    status: nextCol === 'done' ? 'done' : 'active',
                    payload: {
                      ...c.payload,
                      boardColumn: nextCol,
                      completedAt: nextCol === 'done' ? (c.payload.completedAt ?? new Date().toISOString()) : null,
                    },
                  }));
                }}
              >
                <option value="backlog">Backlog</option>
                <option value="next">Up Next</option>
                <option value="in_progress">In Progress</option>
                <option value="done">Done</option>
              </select>

              <span className="dp-muted">Actual logged: {t.payload.actualMinutes ?? 0}m</span>

              <button
                type="button"
                className="dp-btn dp-btn-danger dp-btn-sm"
                style={{ marginInlineStart: 'auto' }}
                onClick={async () => {
                  await softDeleteRecord(t.id);
                  pushToast(`Moved "${t.title}" to Trash`, { canUndo: true });
                }}
              >
                <Trash2 size={13} /> Trash
              </button>
            </div>
            <RelatedRecordsPanel record={t} compact defaultNoteDateIso={t.doDate ?? activeDate} />
          </div>
        )}
      </div>
    );
  };

  // Shared by every layout: the New task form, Find time and Log Done dialogs, and the Sort & filter bar.
  const addTaskForm = (
        <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="New task" dirty={addDirty}
          discardTitle="Discard this task?" onDiscard={resetAddForm}
          footer={requestClose => <>
            <button type="button" className="dp-btn" onClick={requestClose}>Cancel</button>
            <button type="submit" form="dp-task-add-form" className="dp-btn dp-btn-primary" disabled={!title.trim() || !estimateValid}>
              <Plus size={15} /> Add Task
            </button>
          </>}>
        <form id="dp-task-add-form" data-action="tasks.create" className="dp-card dp-stack" style={{ padding: 12 }} onSubmit={guardForm('form-1', handleCreate)}>
          <div className="dp-row">
            <input
              className="dp-input"
              style={{ flex: 2 }}
              aria-label="New task title"
              placeholder="New task title…"
              enterKeyHint="done"
              name="recordTitle" aria-required="true" value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <input type="date" aria-label="Do Date" className="dp-input" style={{ width: 'auto' }} value={doDate} onChange={(e) => setDoDate(e.target.value)} title="Planned Do Date" />
            {!isPhone && (
            <button type="submit" className="dp-btn dp-btn-primary" disabled={!estimateValid}>
              <Plus size={15} /> Add Task
            </button>
            )}
          </div>
          {showAdvancedTaskTools && (
          <details className="dp-details">
            <summary>More options (Hard Due Date, Energy, Estimate, Priority, Tags)</summary>
            <div className="dp-row" style={{ marginTop: 10 }}>
              <label className="dp-row">
                <span className="dp-muted">Hard Due:</span>
                <input type="date" className="dp-input" style={{ width: 'auto' }} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </label>
              <select aria-label="Energy level" className="dp-select" style={{ width: 'auto' }} value={energy} onChange={(e) => setEnergy(e.target.value as 'low' | 'medium' | 'high')}>
                <option value="low">Low Energy</option>
                <option value="medium">Medium Energy</option>
                <option value="high">High Energy</option>
              </select>
              <IntegerInput className="dp-field-inline dp-field-xs" label="Est (m):" min={5} max={480} value={estimateMin}
                onCommit={(next) => { if (next !== null) setEstimateMin(next); }} onValidityChange={setEstimateValid} />
              <select aria-label="Priority" className="dp-select" style={{ width: 'auto' }} value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
                <option value="none">No Priority</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <SuggestInput
                suggestions={(settings.reusableTaskTypes ?? []).map((rt) => rt.name)}
                className="dp-input"
                style={{ width: 170 }}
                aria-label="Task type"
                placeholder="Task type (learns avg time)…"
                value={taskType}
                onChange={(e) => {
                  setTaskType(e.target.value);
                  const learned = learnedDurations[e.target.value.trim().toLowerCase()];
                  if (learned) setEstimateMin(learned);
                }}
              />
              <select aria-label="Scheduling context" className="dp-select" style={{ width: 'auto' }} value={contextId} onChange={(e) => setContextId(e.target.value)}>
                <option value="">Any Context</option>
                {(settings.schedulingContexts ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
                ))}
              </select>
              <input className="dp-input" style={{ width: 160 }} aria-label="Tags" placeholder="#tags (comma separated)" value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
              <label className="dp-row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={shareFamily} onChange={(e) => setShareFamily(e.target.checked)} />
                <span>🏡 Share w/ Family</span>
              </label>
              <label className="dp-row" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={markImportant} onChange={(e) => setMarkImportant(e.target.checked)} />
                <span>★ Important</span>
              </label>
            </div>
          </details>
          )}
        </form>
        </PhoneFormSheet>
  );
  const timeSlotDialog = timeSlotRequest ? <TaskTimeSlotDialog request={timeSlotRequest} onClose={() => setTimeSlotRequest(null)} /> : null;
  const completionDialog = (
        <ModalDialog
          open={Boolean(completingTask)}
          title={`Complete & Log Duration: ${completingTask?.title ?? ''}`}
          onClose={() => { setCompletingTask(null); setCompInvalid({}); }}
          footer={completingTask && <>
            <button type="button" className="dp-btn" onClick={() => { setCompletingTask(null); setCompInvalid({}); }}>Cancel</button>
            <button type="button" className="dp-btn dp-btn-primary" disabled={Boolean(compInvalid.actual || compInvalid.breaks || (compDistracted && compInvalid.distract))}
              onClick={guardAction('action-2', () => confirmCompleteWithDuration())}>
              Save &amp; Mark Complete
            </button>
          </>}
        >
          {completingTask && (
            <div className="dp-stack" style={{ gap: 12 }}>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <IntegerInput className="dp-field-inline dp-field-xs" label="Actual Time (min):" min={1} max={720} value={compActualMin}
                  onCommit={(next) => { if (next !== null) setCompActualMin(next); }} onValidityChange={(ok) => setCompInvalid((s) => ({ ...s, actual: !ok }))} />
                <IntegerInput className="dp-field-inline dp-field-xs" label="Breaks (min):" min={0} max={240} value={compBreakMin}
                  onCommit={(next) => { if (next !== null) setCompBreakMin(next); }} onValidityChange={(ok) => setCompInvalid((s) => ({ ...s, breaks: !ok }))} />
              </div>

              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={compDistracted} onChange={(e) => setCompDistracted(e.target.checked)} />
                  <strong>I was distracted during this task</strong>
                </label>
                {compDistracted && (
                  <IntegerInput className="dp-field-inline dp-field-xs" label="Distraction (min):" min={0} max={360} value={compDistractMin}
                    onCommit={(next) => { if (next !== null) setCompDistractMin(next); }} onValidityChange={(ok) => setCompInvalid((s) => ({ ...s, distract: !ok }))} />
                )}
              </div>

              <textarea
                className="dp-textarea"
                rows={2}
                placeholder="Optional completion or distraction notes…"
                value={compNote}
                onChange={(e) => setCompNote(e.target.value)}
              />

              <div className="dp-between">
                <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  Estimated: {completingTask.estimateMin ?? 25}m · Undistracted logs refine future averages!
                </span>
              </div>
            </div>
          )}
        </ModalDialog>
  );
  const renderSortFilterBar = (withChips: boolean) => (
        <SortFilterBar
          search={taskSearch}
          onSearchChange={(value) => { setTaskSearch(value); resetPagination(); }}
          searchPlaceholder={simpleMode ? 'Search tasks…' : 'Search tasks, #tags, notes…'}
          sortBy={taskSortBy}
          onSortByChange={(v) => { setTaskSortBy(v as typeof taskSortBy); resetPagination(); }}
          sortOptions={
            showAdvancedTaskTools
              ? [
                  { value: 'custom', label: 'Custom Drag Order' },
                  { value: 'doDate', label: 'Do Date' },
                  { value: 'dueDate', label: 'Hard Due Date' },
                  { value: 'priority', label: 'Priority' },
                  { value: 'estimate', label: 'Estimate (min)' },
                  { value: 'title', label: 'Title (A–Z)' },
                  { value: 'created', label: 'Date Created' },
                  { value: 'updated', label: 'Last Modified' },
                ]
              : [
                  { value: 'doDate', label: 'Date' },
                  { value: 'title', label: 'Title (A–Z)' },
                ]
          }
          sortDir={taskSortDir}
          onSortDirToggle={() => { setTaskSortDir((d) => (d === 'asc' ? 'desc' : 'asc')); resetPagination(); }}
          chips={
            !withChips ? undefined : showAdvancedTaskTools
              ? [
                  { value: 'all', label: 'All Active' },
                  { value: 'inbox', label: `Inbox (${inboxCount})` },
                  { value: 'today', label: `Do Today (${activeDate})` },
                  { value: 'low_quick', label: 'Low Energy ≤ 15m' },
                  { value: 'overdue_hard', label: 'Missed Hard Due' },
                  { value: 'completed', label: 'Completed' },
                ]
              : [
                  { value: 'all', label: 'Active' },
                  { value: 'today', label: `Today (${activeDate})` },
                  { value: 'completed', label: 'Completed' },
                ]
          }
          activeChip={smartFilter}
          activeChipRef={activeFilterButton}
          onChipChange={(v) => { setSmartFilter(v as typeof smartFilter); resetPagination(); }}
          extraFilters={
            showAdvancedTaskTools
              ? [
                  {
                    label: 'Filter by priority',
                    value: priorityFilter,
                    onChange: (v) => { setPriorityFilter(v as typeof priorityFilter); resetPagination(); },
                    options: [
                      { value: 'all', label: 'All Priorities' },
                      { value: 'urgent', label: 'Urgent' },
                      { value: 'high', label: 'High' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'low', label: 'Low' },
                      { value: 'none', label: 'None' },
                    ],
                  },
                  {
                    label: 'Filter by energy',
                    value: energyFilter,
                    onChange: (v) => { setEnergyFilter(v as typeof energyFilter); resetPagination(); },
                    options: [
                      { value: 'all', label: 'All Energy' },
                      { value: 'low', label: 'Low Energy' },
                      { value: 'medium', label: 'Medium Energy' },
                      { value: 'high', label: 'High Energy' },
                    ],
                  },
                ]
              : []
          }
          totalCount={tasks.length}
          shownCount={filtered.length}
          onReset={() => {
            setTaskSearch('');
            setSmartFilter('all');
            setPriorityFilter('all');
            setEnergyFilter('all');
            resetPagination();
          }}
        />
  );

  // ── Prompt 2.4 (UX-24-G2): the dedicated Phone screen ─────────────────────────────────────────────────────────────
  // Today, Upcoming, Inbox, Projects, All and Done as segments; one row per task with a large check; the task's full
  // card (every control it has in the other layouts) in a focused sheet; secondary tools in the module menu. The
  // user's Module customization decides which optional parts show and where (src/core/registry/moduleSurfaces.ts).
  const phoneQuery = deferredTaskSearch.trim().toLowerCase();
  const phone = useMemo(() => {
    if (!isPhone) return null;
    const sort = compareTasksBy(taskSortBy, taskSortDir);
    const matches = (t: Task) => (priorityFilter === 'all' || (t.priority || 'none') === priorityFilter) &&
      (energyFilter === 'all' || (t.energy || 'medium') === energyFilter);
    const active = tasks.filter(t => t.status !== 'done' && matches(t));
    const overdue = active.filter(t => t.dueDate && t.dueDate < logicalToday).sort(sort);
    const taken = new Set(overdue.map(t => t.id));
    const today = active.filter(t => !taken.has(t.id) && (t.doDate === activeDate || t.dueDate === activeDate)).sort(sort);
    for (const t of today) taken.add(t.id);
    const earlier = active.filter(t => !taken.has(t.id) && t.doDate && t.doDate < activeDate).sort(sort);
    const upcoming = active.filter(t => !taken.has(t.id) && ((t.doDate && t.doDate > activeDate) || (!t.doDate && t.dueDate && t.dueDate > activeDate)))
      .sort((a, b) => (a.doDate ?? a.dueDate ?? '').localeCompare(b.doDate ?? b.dueDate ?? '') || sort(a, b));
    const inbox = active.filter(isInboxTask).sort(sort);
    const all = active.slice().sort(sort);
    const done = tasks.filter(t => t.status === 'done' && matches(t))
      .sort((a, b) => (b.payload.completedAt ?? b.updatedAt).localeCompare(a.payload.completedAt ?? a.updatedAt));
    // Projects that link these tasks, then scheduling contexts, then everything else.
    const groups: Array<{ key: string; label: string; kind: string; tasks: Task[] }> = [];
    const inProject = new Set<string>();
    for (const project of records) {
      if (project.type !== 'project' || project.deletedAt) continue;
      const ids = new Set([...(project.links ?? []).map(link => link.targetId), ...projectAssetIds(project)]);
      const list = all.filter(t => ids.has(t.id));
      if (!list.length) continue;
      groups.push({ key: `project:${project.id}`, label: project.title, kind: 'Project', tasks: list });
      for (const t of list) inProject.add(t.id);
    }
    for (const context of settings.schedulingContexts ?? []) {
      const list = all.filter(t => t.payload.contextId === context.id);
      if (list.length) groups.push({ key: `context:${context.id}`, label: `${context.emoji ?? ''} ${context.name}`.trim(), kind: 'Context', tasks: list });
    }
    const loose = all.filter(t => !inProject.has(t.id) && !t.payload.contextId);
    if (loose.length && groups.length) groups.push({ key: 'none', label: 'No project or context', kind: 'Other tasks', tasks: loose });
    const results = phoneQuery
      ? tasks.filter(t => matches(t) && `${t.title} ${(t.tags ?? []).join(' ')} ${t.payload.notes ?? ''} ${t.payload.taskType ?? ''}`.toLowerCase().includes(phoneQuery))
        .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || sort(a, b))
      : [];
    const columns: Record<BoardColumn, Task[]> = { backlog: [], next: [], in_progress: [], done: [] };
    for (const t of [...all, ...done]) columns[taskColumn(t)].push(t);
    return { overdue, today, earlier, upcoming, inbox, all, done, groups, results, columns };
  }, [isPhone, tasks, records, settings.schedulingContexts, taskSortBy, taskSortDir, priorityFilter, energyFilter, logicalToday, activeDate, phoneQuery]);

  const openPhoneTask = (t: Task) => {
    setPhoneDetailId(t.id);
    setExpandedTaskId(t.id);
  };
  const closePhoneTask = () => {
    setPhoneDetailId(null);
    setExpandedTaskId(null);
    setEditingTitleId(null);
  };
  const choosePhoneSegment = (next: PhoneTaskSegment) => {
    setPhoneSegment(next);
    setPhoneGroup(null);
    setPhoneLimit(TASK_PAGE_SIZE);
    if (viewMode === 'board') setViewMode('list');
  };
  const quickAddTask = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = quickTitle.trim();
    if (!name) return;
    const maxOrder = tasks.reduce((m, x) => Math.max(m, x.payload.sortOrder ?? 0), 0);
    const plannedFor = phoneSegment === 'inbox' ? null : phoneSegment === 'upcoming' ? addDaysIso(activeDate, 1) : activeDate;
    await createRecord<TaskPayload>('task', name,
      { subtasks: [], boardColumn: 'next', sortOrder: maxOrder + 1, originalDueDate: null, rescheduleCount: 0 },
      { doDate: plannedFor, dueDate: null, energy: 'medium', estimateMin: mp.defaultTaskEstimateMin, priority: mp.defaultTaskPriority, tags: [] });
    setQuickTitle('');
    pushToast(plannedFor ? `Added "${name}" for ${phoneDayPhrase(plannedFor, logicalToday)}` : `Added "${name}" to the Inbox`, { canUndo: true });
  };

  const renderPhoneTasks = () => {
    const data = phone!;
    const dayName = activeDate === logicalToday ? 'Today' : phoneDayLabel(activeDate, logicalToday);
    const todayCount = data.overdue.length + data.today.length + data.earlier.length;
    const detailTask = phoneDetailId ? taskById.get(phoneDetailId) ?? null : null;
    const searching = Boolean(phoneQuery);
    const favoriteLimit = settings.maxFavorites === null || settings.maxFavorites === undefined ? 'Unlimited' : String(settings.maxFavorites);

    const row = (t: Task, showDate = false) => {
      const subs = countSubtasks(t.payload.subtasks ?? []);
      const hardOverdue = Boolean(t.status === 'active' && t.dueDate && t.dueDate < logicalToday);
      const timer = taskTimersByTaskId.get(t.id);
      const elapsed = timer ? (timer.targetEndMs !== null ? Math.max(0, Math.floor((timerTickMs - timer.targetEndMs) / 1000)) : timer.remainingSecWhenPaused) : 0;
      const facts: React.ReactNode[] = [
        timer ? <span className="ok">{timer.targetEndMs !== null ? 'Timing' : 'Paused'} {String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}</span> : null,
        t.dueDate ? <span className={hardOverdue ? 'danger' : undefined}>Due {phoneDayPhrase(t.dueDate, logicalToday)}</span> : null,
        showDate && t.doDate ? phoneDayLabel(t.doDate, logicalToday) : null,
        mp.showTaskEstimates && t.estimateMin ? `${t.estimateMin} min` : null,
        mp.showSubtaskProgress && subs.total ? `${subs.done}/${subs.total} steps` : null,
        t.priority === 'urgent' ? 'Urgent' : t.priority === 'high' ? 'High priority' : null,
        t.payload.pinnedTop3Date === activeDate ? 'Favorite' : null,
        t.sharedWithAll || (t.sharedWithProfileIds?.length ?? 0) > 0 ? 'Shared' : null,
        (t.payload.blockedByIds ?? []).some(id => taskById.get(id)?.status === 'active') ? <span className="danger">Waiting</span> : null,
      ];
      const planToday = isInboxTask(t) && phoneSegment === 'inbox' && !searching;
      return (
        <PhoneItemRow key={t.id} testId={`phone-task-${t.id}`} title={t.title} facts={facts} important={t.isImportant}
          done={t.status === 'done'} tone={hardOverdue ? 'danger' : 'default'}
          check={{ done: t.status === 'done', label: `Mark "${t.title}" ${t.status === 'done' ? 'incomplete' : 'complete'}`, onToggle: () => void toggleTaskCompletion(t) }}
          onOpen={() => openPhoneTask(t)} openLabel={`Open ${t.title}`}
          trailing={planToday ? <button type="button" className="dp-btn dp-btn-sm" aria-label={`Plan ${t.title} for today`}
            onClick={guardAction('task-plan-today', () => planForToday(t.id))}>Today</button> : undefined} />
      );
    };
    const limited = (list: Task[]) => list.slice(0, phoneLimit);
    const showMore = (list: Task[]) => list.length > phoneLimit
      ? <button type="button" className="dp-btn" onClick={() => setPhoneLimit(limit => limit + TASK_PAGE_SIZE)}>Show more ({list.length - phoneLimit})</button>
      : null;

    let order: Task[] = [];
    let content: React.ReactNode;
    if (searching) {
      order = data.results;
      content = data.results.length
        ? (
          <>
            <PhoneSection title="Search results" count={data.results.length}>{limited(data.results).map(t => row(t, true))}</PhoneSection>
            {showMore(data.results)}
          </>
        )
        : <PhoneEmpty title={`No tasks match “${taskSearch.trim()}”`} detail="Search looks at titles, tags, notes and task types." />;
    } else if (viewMode === 'board') {
      const column = data.columns[phoneColumn];
      order = column;
      content = (
        <>
          <SegmentedTabs className="dp-pk-segments" label="Board columns" value={phoneColumn} onChange={setPhoneColumn}
            tabs={BOARD_COLUMNS.map(([id, label]) => ({ id, label, badge: data.columns[id].length || undefined }))} />
          {column.length
            ? <PhoneSection title={BOARD_COLUMNS.find(([id]) => id === phoneColumn)?.[1] ?? ''} count={column.length}>{limited(column).map(t => row(t, true))}</PhoneSection>
            : <PhoneEmpty title="Nothing in this column" detail="Open a task and choose its column to move it here." />}
          {showMore(column)}
        </>
      );
    } else if (phoneSegment === 'today') {
      order = [...data.overdue, ...data.earlier, ...data.today];
      // Each section pages like the other segments, so a long backlog of overdue work cannot slow the screen down.
      content = order.length ? (
        <>
          {data.overdue.length > 0 && <PhoneSection title="Overdue" tone="danger" count={data.overdue.length}>{limited(data.overdue).map(t => row(t, true))}</PhoneSection>}
          {showMore(data.overdue)}
          {data.earlier.length > 0 && (
            <PhoneSection title="From earlier days" count={data.earlier.length}
              action={allowCarryForward && activeDate === logicalToday
                ? <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('action-1', () => handleCarryForwardPast())}>Move to today</button>
                : undefined}>
              {limited(data.earlier).map(t => row(t, true))}
            </PhoneSection>
          )}
          {showMore(data.earlier)}
          {data.today.length > 0 && <PhoneSection title={dayName} count={data.today.length}>{limited(data.today).map(t => row(t))}</PhoneSection>}
          {showMore(data.today)}
        </>
      ) : (
        <PhoneEmpty title={`Nothing planned for ${dayName === 'Today' ? 'today' : dayName}`}
          detail={data.inbox.length ? `${data.inbox.length} task${data.inbox.length === 1 ? '' : 's'} in the Inbox can be planned.` : 'Add a task, or plan one from the Inbox.'}
          action={data.inbox.length ? <button type="button" className="dp-btn dp-btn-sm" onClick={() => choosePhoneSegment('inbox')}>Open the Inbox</button> : undefined} />
      );
    } else if (phoneSegment === 'upcoming') {
      order = data.upcoming;
      const byDay = new Map<string, Task[]>();
      for (const t of limited(data.upcoming)) {
        const day = t.doDate ?? t.dueDate ?? '';
        byDay.set(day, [...(byDay.get(day) ?? []), t]);
      }
      content = data.upcoming.length ? (
        <>
          {[...byDay].map(([day, list]) => <PhoneSection key={day} title={phoneDayLabel(day, logicalToday)} count={list.length}>{list.map(t => row(t))}</PhoneSection>)}
          {showMore(data.upcoming)}
        </>
      ) : <PhoneEmpty title="Nothing upcoming" detail="Tasks planned or due after today appear here, by day." />;
    } else if (phoneSegment === 'inbox') {
      order = data.inbox;
      content = data.inbox.length ? (
        <>
          <PhoneSection title="Not planned yet" count={data.inbox.length}>{limited(data.inbox).map(t => row(t))}</PhoneSection>
          {showMore(data.inbox)}
        </>
      ) : <PhoneEmpty title="Inbox is clear" detail="Tasks without a planned date appear here." />;
    } else if (phoneSegment === 'projects') {
      const group = phoneGroup ? data.groups.find(item => item.key === phoneGroup) : undefined;
      if (group) {
        order = group.tasks;
        content = (
          <>
            <button type="button" className="dp-pk-back" onClick={() => setPhoneGroup(null)}><ChevronLeft size={18} aria-hidden="true" /> All projects</button>
            <PhoneSection title={group.label} count={group.tasks.length}>{limited(group.tasks).map(t => row(t, true))}</PhoneSection>
            {showMore(group.tasks)}
          </>
        );
      } else {
        content = data.groups.length ? (
          <PhoneSection title="Projects and contexts" count={data.groups.length}>
            {data.groups.map(item => (
              <PhoneItemRow key={item.key} title={item.label} openLabel={`Open ${item.label}`} onOpen={() => { setPhoneGroup(item.key); setPhoneLimit(TASK_PAGE_SIZE); }}
                facts={[item.kind, `${item.tasks.length} open`, item.tasks.some(t => t.dueDate && t.dueDate < logicalToday) ? <span className="danger">Overdue</span> : null]} />
            ))}
          </PhoneSection>
        ) : <PhoneEmpty title="No projects or contexts with open tasks" detail="Link tasks to a project in Projects, or give a task a context, to browse them here."
          action={<button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('projects')}>Open Projects</button>} />;
      }
    } else if (phoneSegment === 'all') {
      order = data.all;
      content = data.all.length ? (
        <>
          <PhoneSection title="All open tasks" count={data.all.length}>{limited(data.all).map(t => row(t, true))}</PhoneSection>
          {showMore(data.all)}
        </>
      ) : <PhoneEmpty title="No open tasks" detail="Add a task with New task." />;
    } else {
      order = data.done;
      content = data.done.length ? (
        <>
          <PhoneSection title="Completed" count={data.done.length} tone="muted">{limited(data.done).map(t => row(t, true))}</PhoneSection>
          {showMore(data.done)}
        </>
      ) : <PhoneEmpty title="Nothing completed yet" detail="Completed tasks appear here, newest first." />;
    }

    const toggleSearch = () => {
      if (phoneSearchOpen || taskSearch) {
        setPhoneSearchOpen(false);
        setTaskSearch('');
      } else setPhoneSearchOpen(true);
    };
    const handlers: Record<string, { icon: React.ReactNode; label?: string; description?: string; onSelect: () => void } | undefined> = {
      'tasks.action.create': { icon: <Plus size={18} />, onSelect: () => setAddOpen(true) },
      'tasks.action.search': { icon: <Search size={18} />, label: phoneSearchOpen || taskSearch ? 'Close search' : 'Search tasks', onSelect: toggleSearch },
      'tasks.action.board': showAdvancedTaskTools ? {
        icon: viewMode === 'board' ? <ListIcon size={18} /> : <Columns3 size={18} />, label: viewMode === 'board' ? 'List view' : 'Board view',
        description: viewMode === 'board' ? 'Back to Today, Upcoming and the other lists' : 'Backlog, Up next, In progress and Done',
        onSelect: () => setViewMode(mode => mode === 'board' ? 'list' : 'board'),
      } : undefined,
      'tasks.action.taskCalendar': showAdvancedTaskTools ? { icon: <CalendarRange size={18} />, description: 'Plan tasks into time slots', onSelect: () => setActiveView('task_calendar') } : undefined,
      'tasks.action.carryForward': allowCarryForward ? {
        icon: <Redo2 size={18} />, description: 'Unfinished tasks from past days move to today',
        onSelect: guardAction('action-1', () => handleCarryForwardPast()),
      } : undefined,
    };
    const headerParts = surface.partsIn('header').filter(element => handlers[element.id]);
    const menu = [
      ...menuEntriesFor(surface, handlers),
      { id: 'tasks.sortFilter', label: 'Sort & filter', description: `Showing ${searching ? data.results.length : order.length} · sorted by ${taskSortBy === 'custom' ? 'your order' : taskSortBy}`, icon: <SlidersHorizontal size={18} />, onSelect: () => setPhoneFiltersOpen(true) },
      ...(showAdvancedTaskTools ? [{ id: 'tasks.favoriteLimit', label: `Favorite limit: ${favoriteLimit}`, description: 'How many tasks can be favorites for a day', icon: <Star size={18} />, onSelect: () => setFavoriteSheetOpen(true) }] : []),
      ...(simpleMode ? [{ id: 'tasks.carryForwardSimple', label: 'Allow carry-forward', pressed: Boolean(settings.carryForwardTasksInSimpleMode), onSelect: () => void patchSettings({ carryForwardTasksInSimpleMode: !settings.carryForwardTasksInSimpleMode }) }] : []),
      'separator' as const,
      ...settingsEntry.actions,
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];
    const status = surface.visible('tasks.section.summary') ? (
      <span data-testid="tasks-phone-summary">
        {data.overdue.length > 0 && <><span className="danger">{data.overdue.length} overdue</span> · </>}
        <strong>{data.today.length + data.earlier.length}</strong> {dayName === 'Today' ? 'today' : `on ${dayName}`} · {data.upcoming.length} upcoming
      </span>
    ) : null;
    const quickPlaceholder = phoneSegment === 'inbox' ? 'Add to the Inbox' : phoneSegment === 'upcoming' ? 'Add a task for tomorrow' : `Add a task for ${dayName === 'Today' ? 'today' : dayName}`;
    const showQuickAdd = surface.visible('tasks.section.quickAdd') && !searching && viewMode === 'list' && ['today', 'upcoming', 'inbox', 'all'].includes(phoneSegment);
    const createPlacement = surface.placement('tasks.action.create');
    const index = detailTask ? Math.max(0, order.findIndex(t => t.id === detailTask.id)) : 0;

    return (
      <div className="dp-pk-screen" data-testid="tasks-phone" data-density={surface.density}>
        <PhoneToolbar title="Tasks" status={status} menu={menu} menuTitle="Tasks"
          actions={headerParts.map(element => {
            const handler = handlers[element.id]!;
            if (element.id === 'tasks.action.search') return <PhoneSearchButton key={element.id} label="Search tasks" open={phoneSearchOpen || Boolean(taskSearch)} onToggle={toggleSearch} />;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect}
              action={element.id === 'tasks.action.create' ? 'tasks.create' : undefined} pressed={element.id === 'tasks.action.board' ? viewMode === 'board' : undefined} />;
          })}>
          {(phoneSearchOpen || taskSearch) && (
            <PhoneSearchField label="Search tasks" placeholder="Search tasks, #tags, notes…" value={taskSearch}
              onChange={value => { setTaskSearch(value); resetPagination(); }} onClose={() => { setPhoneSearchOpen(false); setTaskSearch(''); }} />
          )}
          {!searching && viewMode === 'list' && (
            <SegmentedTabs className="dp-pk-segments" label="Task lists" value={phoneSegment} onChange={choosePhoneSegment}
              tabs={[
                { id: 'today', label: dayName, badge: todayCount || undefined },
                { id: 'upcoming', label: 'Upcoming', badge: data.upcoming.length || undefined },
                { id: 'inbox', label: 'Inbox', badge: data.inbox.length || undefined },
                { id: 'projects', label: 'Projects' },
                { id: 'all', label: 'All' },
                { id: 'done', label: 'Done' },
              ]} />
          )}
        </PhoneToolbar>
        {surface.visible('tasks.section.filters') && (
          <PhoneDisclosure phone label="Sort & filter" summary={`${priorityFilter === 'all' && energyFilter === 'all' ? 'No filters' : 'Filtered'} · ${taskSortBy === 'custom' ? 'your order' : taskSortBy}`}>
            {renderSortFilterBar(false)}
          </PhoneDisclosure>
        )}
        {showQuickAdd && (
          <form className="dp-pk-quick-add" onSubmit={guardForm('tasks-quick-add', quickAddTask)} data-testid="tasks-quick-add">
            <input aria-label={quickPlaceholder} placeholder={quickPlaceholder} value={quickTitle} enterKeyHint="done" onChange={event => setQuickTitle(event.target.value)} />
            <button type="submit" className="dp-pk-icon" aria-label="Add task" disabled={!quickTitle.trim()}><Plus size={20} aria-hidden="true" /></button>
          </form>
        )}
        {content}

        {createPlacement === 'fab' && <PhoneFab label="New task" showLabel action="tasks.create" onClick={() => setAddOpen(true)} />}
        {createPlacement === 'overflowMenu' && <SurfaceActionProxy action="tasks.create" label="New task" onRun={() => setAddOpen(true)} />}
        {addTaskForm}
        <PhoneDetailSheet open={Boolean(detailTask)} title={detailTask?.title ?? 'Task'} onClose={closePhoneTask}>
          {detailTask && renderTaskCard(detailTask, order.length ? order : [detailTask], index)}
        </PhoneDetailSheet>
        <ModalDialog open={phoneFiltersOpen} sheet title="Sort & filter tasks" onClose={() => setPhoneFiltersOpen(false)}
          footer={<button type="button" className="dp-btn dp-btn-primary" onClick={() => setPhoneFiltersOpen(false)}>Done</button>}>
          {renderSortFilterBar(false)}
        </ModalDialog>
        <ActionSheet open={favoriteSheetOpen} onClose={() => setFavoriteSheetOpen(false)} title="Favorite limit"
          subtitle="How many tasks can be favorites for one day."
          actions={(['unlimited', '3', '5', '10'] as const).map(value => ({
            id: `fav-${value}`, label: value === 'unlimited' ? 'Unlimited' : `At most ${value}`,
            pressed: (value === 'unlimited' ? 'Unlimited' : value) === favoriteLimit,
            onSelect: () => void patchSettings({ maxFavorites: value === 'unlimited' ? null : Number(value) }),
          }))} />
        {timeSlotDialog}
        {completionDialog}
      </div>
    );
  };

  if (isPhone && phone) return renderPhoneTasks();

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2>{simpleMode ? 'Tasks' : 'Tasks & Nested Subtasks'}</h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            {simpleMode
              ? 'Date-specific tasks stay on their planned day unless you enable carry-forward.'
              : (
                <>
                  Drag to reorder · Track actual vs. estimated &amp; distracted times · Favorite limit:{' '}
                  <strong>{settings.maxFavorites === null || settings.maxFavorites === undefined ? 'Unlimited' : settings.maxFavorites}</strong>
                  {durationStats.totalSessions > 0 && (
                    <>
                      {' '}· Logged avg: <strong>{durationStats.avgAllMin}m</strong>
                      {durationStats.avgUndistractedMin !== null && ` (Focused: ${durationStats.avgUndistractedMin}m)`}
                    </>
                  )}
                </>
              )}
          </p>
        </div>
        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {showAdvancedTaskTools && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('task_calendar')}>
              ⚡ Task Calendar
            </button>
          )}
          {allowCarryForward && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('action-1', () => handleCarryForwardPast())}>
              Carry Forward Past
            </button>
          )}
          {simpleMode && (
            <label className="dp-row" style={{ gap: 5, fontSize: '0.8rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(settings.carryForwardTasksInSimpleMode)}
                onChange={(e) => void patchSettings({ carryForwardTasksInSimpleMode: e.target.checked })}
              />
              <span>Allow Carry-Forward</span>
            </label>
          )}
          {showAdvancedTaskTools && (
            <>
              <select
                aria-label="Favorite tasks limit"
                className="dp-select"
                style={{ width: 'auto', padding: '4px 8px', fontSize: '0.78rem' }}
                value={settings.maxFavorites === null || settings.maxFavorites === undefined ? 'unlimited' : String(settings.maxFavorites)}
                onChange={(e) => void patchSettings({ maxFavorites: e.target.value === 'unlimited' ? null : Number(e.target.value) })}
              >
                <option value="unlimited">Favorites: Unlimited</option>
                <option value="3">Favorites: Max 3</option>
                <option value="5">Favorites: Max 5</option>
                <option value="10">Favorites: Max 10</option>
              </select>
              <button type="button" className={`dp-btn dp-btn-sm ${viewMode === 'list' ? 'dp-btn-primary' : ''}`} onClick={() => setViewMode('list')}>
                List View
              </button>
              <button type="button" className={`dp-btn dp-btn-sm ${viewMode === 'board' ? 'dp-btn-primary' : ''}`} onClick={() => setViewMode('board')}>
                Board View
              </button>
            </>
          )}
        </div>
      </div>

      {/* In-Tab Task Display & Click Behavior Settings */}
      <ModuleSettingsAccess module="tasks" />

      {addTaskForm}


      {/* Easy Sort & Filter Bar for Tasks */}
      <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filtered.length} of ${tasks.length}`}>
        {renderSortFilterBar(true)}
      </PhoneDisclosure>

      {filtered.length === 0 ? (
        <div className="dp-empty">
          <strong>{smartFilter === 'inbox' && inboxCount === 0 ? 'Inbox is clear' : 'No matching tasks'}</strong>
          <span className="dp-muted">{smartFilter === 'inbox' && inboxCount === 0
            ? 'Tasks without a planned date appear here.'
            : 'Change the filters or capture a new task above.'}</span>
        </div>
      ) : viewMode === 'list' ? (
        <div className="dp-stack">
          {totalPages > 1 && <nav className="dp-task-pager" aria-label="Task pages">
            <h3 ref={pageHeading} tabIndex={-1}>Tasks {pageOffset + 1}–{pageOffset + pagedTasks.length} of {filtered.length}</h3>
            <div className="dp-row">
              <button type="button" className="dp-btn dp-btn-sm" disabled={page === 0}
                onClick={() => goToPage(page - 1)}>Previous</button>
              <button type="button" className="dp-btn dp-btn-sm" disabled={page + 1 >= totalPages}
                onClick={() => goToPage(page + 1)}>Next</button>
            </div>
          </nav>}
          {pagedTasks.map((task, index) => renderTaskCard(task, filtered, pageOffset + index))}
        </div>
      ) : (
        <div className="dp-task-board">
          {BOARD_COLUMNS.filter(([column]) => smartFilter === 'completed' ? column === 'done' : column !== 'done' || board.done.length > 0)
            .map(([column, label]) => {
              const tasksInColumn = board[column];
              const shown = boardLimits[column] ?? BOARD_PAGE_SIZE;
              return (
                <section
                  key={column}
                  className="dp-card dp-stack dp-task-lane"
                  aria-label={label}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!dragTaskId) return;
                    const dragged = taskById.get(dragTaskId);
                    if (dragged && taskColumn(dragged) !== column) {
                      void updateRecord<TaskPayload>(dragged.id, (c) => ({
                        ...c,
                        status: column === 'done' ? 'done' : 'active',
                        payload: {
                          ...c.payload,
                          boardColumn: column,
                          completedAt: column === 'done' ? (c.payload.completedAt ?? new Date().toISOString()) : null,
                        },
                      }));
                      pushToast(`Moved "${dragged.title}" → ${label}`, { canUndo: true });
                    }
                    setDragTaskId(null);
                  }}
                >
                  <div className="dp-between"><strong>{label}</strong><span className="dp-pill">{tasksInColumn.length}</span></div>
                  {tasksInColumn.slice(0, shown).map((task, index) => renderTaskCard(task, tasksInColumn, index))}
                  {tasksInColumn.length > shown && <button type="button" className="dp-btn dp-btn-sm"
                    aria-label={`Show more ${label.toLowerCase()} tasks`}
                    onClick={() => setBoardLimits(previous => ({ ...previous, [column]: shown + BOARD_PAGE_SIZE }))}>
                    Show more ({tasksInColumn.length - shown})
                  </button>}
                </section>
              );
            })}
        </div>
      )}

      {timeSlotDialog}
      {completionDialog}
    </div>
  );
};
