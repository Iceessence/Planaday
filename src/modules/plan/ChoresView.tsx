import { useViewFormGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CalendarPlus, Check, ChevronLeft, Copy, Download, History, Pause, Pencil, Play, Plus, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import { IsolatedItem } from '../../components/Common/ErrorBoundaries';
import { CreatableCombobox, IntegerInput, TextInput, type ComboboxOption } from '../../components/Common/Fields';
import { useApp } from '../../core/AppContext';
import { hasAdvancedFeature, isSimpleMode } from '../../core/interfaceMode';
import { useModuleCapabilitySettings } from '../../core/layout/modulePresentation';
import { DEFAULT_MODULE_PREFS } from '../../core/db';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { buildRoomOptions, cleanRoomName, ensureRoom, findRoomByName, normalizeRoomName, renameRoom } from '../../core/choreRooms';
import {
  addCalendarIntervalIso,
  CHORE_INTERVAL_MAX,
  computeChoreFreshnessAtDate,
  computeRoomHealthSummary,
  formatChoreCadence,
  formatChoreDuration,
  formatChoreQuickSnoozeLabel,
  legacyIntervalDaysFor,
  normalizeChoreInterval,
  resolveEffectiveChoreSnooze,
  resolveGlobalChoreDefaultInterval,
  resolveGlobalChoreSnooze,
} from '../../core/recurrence';
import { computeChorePunctualityStats, scheduleActionOnCalendar } from '../../core/planActions';
import { completeChore, snoozeChore } from '../../core/choreActions';
import { isValidIsoDate, latestCompletion } from '../../core/choreEngine';
import { recordsToCsv, triggerBrowserDownload } from '../../core/backup';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { ModuleSettingsAccess, useModuleSettingsEntry } from '../../components/Common/ModuleSettingsAccess';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { SegmentedTabs } from '../../components/Common/Mobile';
import {
  menuEntriesFor, PhoneDetailSheet, PhoneEmpty, PhoneItemRow, PhoneSearchButton, PhoneSearchField, PhoneSection, PhoneToolbar,
  PhoneToolbarButton, phoneDayLabel, phoneDayPhrase, SurfaceActionProxy, useModuleSurface, type SurfaceHandler,
} from '../../components/Common/PhoneKit';
import { SafeInput } from '../../components/Common/SafeTextEditor';
import { PhoneDisclosure, PhoneFab, PhoneFormSheet, usePhoneMode } from '../../components/Common/PhoneLayout';
import { ChoreCompletePanel, ChoreHistoryPanel, ChoreReschedulePanel, ChoreSnoozePanel, describeActionFailure, friendlyChoreDate } from './ChoreActionPanels';
import type { ChoreIntervalUnit, ChorePayload, ItemTitleClickAction, LifeRecord, ModuleCustomizationPrefs } from '../../core/types';
import '../../styles/fields.css';
import { completionToast, newOperationId } from '../../core/completionFeedback';

type ChorePanelKind = 'complete' | 'reschedule' | 'history' | 'snooze';
const CHORE_PAGE_SIZE = 100;
/** Prompt 2.4: the Phone screen's lists. */
type PhoneChoreSegment = 'due' | 'upcoming' | 'rooms' | 'all';

export const ChoresView: React.FC = () => {
  const { settings, patchSettings, records, logicalToday, activeDate, pushToast } = useApp();
  const isPhone = usePhoneMode();
  const [addOpen, setAddOpen] = useState(false);
  // Prompt 2.4 (UX-24-G2): the Phone screen's own state and the user's Module customization for it.
  const surface = useModuleSurface('chores');
  const settingsEntry = useModuleSettingsEntry('chores');
  const [phoneSegment, setPhoneSegment] = useState<PhoneChoreSegment>('due');
  const [phoneRoom, setPhoneRoom] = useState<string | null>(null);
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const [phoneDetailId, setPhoneDetailId] = useState<string | null>(null);
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);
  const [replaySheetOpen, setReplaySheetOpen] = useState(false);
  const [phoneLimit, setPhoneLimit] = useState(CHORE_PAGE_SIZE);
  // Prompt 2.4: the module's own presentation decides Simple or full capability here.
  const capabilitySettings = useModuleCapabilitySettings();
  const simpleMode = isSimpleMode(capabilitySettings);
  const showChoreAnalytics = hasAdvancedFeature(capabilitySettings, 'chore_analytics');
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  const mp = useMemo<ModuleCustomizationPrefs>(
    () => ({ ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) }),
    [settings.modulePrefs]
  );
  const patchModulePrefs = (patch: Partial<ModuleCustomizationPrefs>) => {
    void patchSettings({ modulePrefs: { ...mp, ...patch } });
  };
  const globalDefaultInterval = useMemo(() => resolveGlobalChoreDefaultInterval(mp), [mp]);
  const globalDefaultSnooze = useMemo(() => resolveGlobalChoreSnooze(mp), [mp]);
  const [title, setTitle] = useState('');
  const [room, setRoom] = useState(mp.defaultChoreRoom || 'Kitchen');
  const [defaultRoomDraft, setDefaultRoomDraft] = useState(mp.defaultChoreRoom || 'Kitchen');
  const [intervalValue, setIntervalValue] = useState(globalDefaultInterval.value);
  const [intervalUnit, setIntervalUnit] = useState<ChoreIntervalUnit>(globalDefaultInterval.unit);
  const [addSnoozeMode, setAddSnoozeMode] = useState<'global' | 'custom'>('global');
  const [addSnoozeValue, setAddSnoozeValue] = useState(globalDefaultSnooze.value);
  const [addSnoozeUnit, setAddSnoozeUnit] = useState<ChoreIntervalUnit>(globalDefaultSnooze.unit);
  const [addSnoozeValid, setAddSnoozeValid] = useState(true);
  // Prompt 2.4 / 2.4-F1: defaults are edited in Settings; a new-chore form not yet typed in follows them.
  useEffect(() => {
    if (title.trim()) return;
    setRoom(mp.defaultChoreRoom || 'Kitchen');
    setDefaultRoomDraft(mp.defaultChoreRoom || 'Kitchen');
    setIntervalValue(globalDefaultInterval.value);
    setIntervalUnit(globalDefaultInterval.unit);
    if (addSnoozeMode === 'global') {
      setAddSnoozeValue(globalDefaultSnooze.value);
      setAddSnoozeUnit(globalDefaultSnooze.unit);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mp.defaultChoreRoom, globalDefaultInterval.value, globalDefaultInterval.unit, globalDefaultSnooze.value, globalDefaultSnooze.unit]);
  const [intervalValid, setIntervalValid] = useState(true);
  const [renamingRoomName, setRenamingRoomName] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleDraft, setEditingTitleDraft] = useState('');
  const [choreMode, setChoreMode] = useState<ChorePayload['choreMode']>('after_completion');
  const [difficulty, setDifficulty] = useState<1 | 2 | 3 | 4 | 5>(2);
  const [estimateMin, setEstimateMin] = useState(15);
  const [energy, setEnergy] = useState<'low' | 'medium' | 'high'>('low');
  const [supplies, setSupplies] = useState('');
  const [choreNotify, setChoreNotify] = useState(true);
  const [choreReminderTime, setChoreReminderTime] = useState('');
  const [shareFamily, setShareFamily] = useState(true);
  const [markImportant, setMarkImportant] = useState(false);
  const [energyFilter, setEnergyFilter] = useState<'all' | 'low' | 'medium' | 'high'>('all');
  const [maxMinFilter, setMaxMinFilter] = useState(120);
  const [choreSearch, setChoreSearch] = useState('');
  const [roomFilter, setRoomFilter] = useState('all');
  const [dueFilter, setDueFilter] = useState<'all' | 'overdue' | 'due_today' | 'fresh'>('all');
  const [sortBy, setSortBy] = useState<'custom' | 'due' | 'freshness' | 'room' | 'difficulty' | 'title'>('due');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [firstDueDate, setFirstDueDate] = useState('');
  // The replay date follows the app's viewed date unless the person picks one here.
  const [replayOverride, setReplayOverride] = useState<string | null>(null);
  const replayDate = replayOverride ?? activeDate;
  const [openPanel, setOpenPanel] = useState<{ id: string; kind: ChorePanelKind } | null>(null);
  const togglePanel = (id: string, kind: ChorePanelKind) =>
    setOpenPanel(cur => (cur && cur.id === id && cur.kind === kind ? null : { id, kind }));
  const [editingChoreId, setEditingChoreId] = useState<string | null>(null);
  const [dragChoreId, setDragChoreId] = useState<string | null>(null);
  // Large households: render the list in pages so 1,000+ chores stay responsive.
  const [visibleCount, setVisibleCount] = useState(CHORE_PAGE_SIZE);
  const [logChoreMin, setLogChoreMin] = useState<Record<string, number>>({});
  const [logChoreDistracted, setLogChoreDistracted] = useState<Record<string, boolean>>({});
  const [supplyDeductOverrides, setSupplyDeductOverrides] = useState<Record<string, boolean>>({});

  const shouldDeductSupplies = (choreId: string) =>
    supplyDeductOverrides[choreId] !== undefined ? supplyDeductOverrides[choreId] : Boolean(mp.autoDeductSuppliesDefault);

  const commitInlineTitleEdit = async (c: LifeRecord<ChorePayload>) => {
    const trimmed = editingTitleDraft.trim();
    setEditingTitleId(null);
    if (!trimmed || trimmed === c.title) return;
    await updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, title: trimmed }));
    pushToast(`Renamed chore to "${trimmed}"`, { canUndo: true });
  };

  // One atomic save: the completion, minutes, supplies and any linked calendar block, undone together.
  const completeChoreToday = async (c: LifeRecord<ChorePayload>) => {
    const mins = logChoreMin[c.id] ?? c.estimateMin ?? 15;
    const dist = Boolean(logChoreDistracted[c.id]);
    const operationId = newOperationId();
    const result = await completeChore(c.id, {
      completedDate: logicalToday,
      minutesSpent: mins,
      distracted: dist,
      deductSupplies: shouldDeductSupplies(c.id),
      operationId,
    });
    if (!result.ok) {
      pushToast(describeActionFailure(result), { tone: 'warn' });
      return;
    }
    const supplySummary = result.suppliesDeducted ? ` · ${result.suppliesDeducted} pantry supply deducted` : '';
    const feedback = completionToast('chore', true, operationId, `Completed "${c.title}" (${mins}m${dist ? ', distracted' : ''})${supplySummary}. Next due ${friendlyChoreDate(result.nextDueDate)}.`);
    pushToast(feedback.message, feedback.options);
  };

  const onPanelSaved = (message: string) => {
    setOpenPanel(null);
    pushToast(message, { canUndo: true });
  };

  const chores = useMemo(
    () => records.filter((r) => r.type === 'chore') as Array<LifeRecord<ChorePayload>>,
    [records]
  );

  const roomOptions = useMemo(() => buildRoomOptions(records), [records]);
  const roomComboboxOptions = useMemo<ComboboxOption[]>(
    () =>
      roomOptions.map((opt) => ({
        id: opt.id ?? `name:${normalizeRoomName(opt.name)}`,
        label: opt.name,
        detail: opt.choreCount > 0 ? `${opt.choreCount} ${opt.choreCount === 1 ? 'chore' : 'chores'}` : opt.source === 'default' ? 'Suggested' : undefined,
      })),
    [roomOptions]
  );
  const selectedAddRoomValue = useMemo(() => {
    const key = normalizeRoomName(room);
    if (!key) return null;
    const match = roomOptions.find((opt) => normalizeRoomName(opt.name) === key);
    return match ? (match.id ?? `name:${normalizeRoomName(match.name)}`) : null;
  }, [room, roomOptions]);
  const roomHealth = useMemo(() => computeRoomHealthSummary(chores, replayDate), [chores, replayDate]);
  const punctuality = useMemo(() => computeChorePunctualityStats(chores), [chores]);
  const punctualityById = useMemo(() => new Map(punctuality.perChore.map((x) => [x.choreId, x])), [punctuality]);

  // A chore whose schedule cannot be computed is left out of this map; its card shows a notice instead of failing the view.
  const freshnessById = useMemo(() => new Map(chores.flatMap(c => {
    try {
      return [[c.id, computeChoreFreshnessAtDate(c.payload, replayDate)] as const];
    } catch (error) {
      console.error('Planaday: a chore schedule could not be computed', error);
      return [];
    }
  })), [chores, replayDate]);
  const filtered = useMemo(() => {
    const q = choreSearch.trim().toLowerCase();
    const list = chores.filter((c) => {
      if (energyFilter !== 'all' && c.energy !== energyFilter) return false;
      if ((c.estimateMin ?? 15) > maxMinFilter) return false;
      if (roomFilter !== 'all' && c.payload.room !== roomFilter) return false;
      // A chore whose schedule could not be computed is kept in the list, where its card explains the problem.
      const st = freshnessById.get(c.id);
      if (!st) return dueFilter === 'all';
      if (dueFilter === 'overdue' && st.status !== 'overdue') return false;
      if (dueFilter === 'due_today' && st.status !== 'due_today' && st.status !== 'overdue') return false;
      if (dueFilter === 'fresh' && st.status !== 'fresh') return false;
      if (q) {
        const hay = `${c.title} ${c.payload.room} ${(c.payload.linkedSupplies ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === 'custom') {
        const oa = a.payload.sortOrder ?? Number.MAX_SAFE_INTEGER;
        const ob = b.payload.sortOrder ?? Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return (oa - ob) * dir;
        return a.title.localeCompare(b.title) * dir;
      }
      if (sortBy === 'title') return a.title.localeCompare(b.title) * dir;
      if (sortBy === 'room') return (a.payload.room ?? '').localeCompare(b.payload.room ?? '') * dir;
      if (sortBy === 'difficulty') return ((a.payload.difficulty || 1) - (b.payload.difficulty || 1)) * dir;
      if (sortBy === 'freshness') {
        const fa = freshnessById.get(a.id)?.freshnessPct ?? 0;
        const fb = freshnessById.get(b.id)?.freshnessPct ?? 0;
        return (fa - fb) * dir;
      }
      return (a.payload.nextDueDate || '9999').localeCompare(b.payload.nextDueDate || '9999') * dir;
    });
  }, [chores, energyFilter, maxMinFilter, choreSearch, roomFilter, dueFilter, freshnessById, sortBy, sortDir]);

  const handleCreateRoomOption = async (label: string) => {
    const created = await ensureRoom(label);
    setRoom(created.name);
    pushToast(created.created ? `Created room “${created.name}”` : `Selected room “${created.name}”`, { canUndo: created.created });
  };

  const handleRenameRoomCard = async (currentRoomName: string) => {
    const next = cleanRoomName(renameDraft);
    if (!next) {
      setRenameError('Enter a room name.');
      return;
    }
    const existing = findRoomByName(records, currentRoomName);
    const ensured = existing ? { id: existing.id } : await ensureRoom(currentRoomName);
    const res = await renameRoom(ensured.id, next);
    if (!res.ok) {
      setRenameError(res.reason);
      return;
    }
    if (normalizeRoomName(roomFilter) === normalizeRoomName(currentRoomName)) setRoomFilter(next);
    if (normalizeRoomName(room) === normalizeRoomName(currentRoomName)) setRoom(next);
    setRenamingRoomName(null);
    setRenameDraft('');
    setRenameError(null);
    pushToast(`Renamed room to “${next}” (${res.changed} chore${res.changed === 1 ? '' : 's'} updated)`, { canUndo: true });
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !intervalValid || (addSnoozeMode === 'custom' && !addSnoozeValid)) return;
    const cleanedRoom = cleanRoomName(room) || 'General';
    // D-A1-022: the room this may create and the chore are one action, so Undo reverts both.
    const operationId = newOperationId();
    const canonicalRoom = await ensureRoom(cleanedRoom, { operationId });
    const chosenDue = isValidIsoDate(firstDueDate) ? firstDueDate : logicalToday;
    const anchorDay = choreMode === 'fixed' && (intervalUnit === 'months' || intervalUnit === 'years')
      ? Number(chosenDue.slice(8, 10))
      : undefined;
    await createRecord<ChorePayload>(
      'chore',
      title.trim(),
      {
        room: canonicalRoom.name,
        roomId: canonicalRoom.id,
        choreMode,
        intervalDays: legacyIntervalDaysFor(intervalValue, intervalUnit),
        intervalValue,
        intervalUnit,
        ...(anchorDay ? { recurrenceAnchorDay: anchorDay } : {}),
        snoozeMode: addSnoozeMode,
        ...(addSnoozeMode === 'custom' ? { snoozeValue: addSnoozeValue, snoozeUnit: addSnoozeUnit } : {}),
        usageTarget: choreMode === 'usage_counter' ? 5 : undefined,
        usageCount: 0,
        elapsedHoursTarget: choreMode === 'elapsed_hours' ? 48 : undefined,
        difficulty,
        checklist: [],
        linkedSupplies: supplies
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        nextDueDate: chosenDue,
        notifyEnabled: choreNotify,
        customReminderTime: choreReminderTime || null,
        completions: [],
      },
      {
        estimateMin,
        energy,
        category: canonicalRoom.name,
        sharedWithAll: shareFamily,
        isImportant: markImportant,
      },
      { operationId }
    );
    setTitle('');
    setRoom(canonicalRoom.name);
    setSupplies('');
    setFirstDueDate('');
    setChoreReminderTime('');
    setChoreNotify(true);
    setMarkImportant(false);
    setAddSnoozeMode('global');
    setAddSnoozeValue(globalDefaultSnooze.value);
    setAddSnoozeUnit(globalDefaultSnooze.unit);
    setAddOpen(false);
    pushToast('Chore created', { canUndo: true, operationId });
  };
  const resetAddForm = () => {
    setTitle('');
    setSupplies('');
    setFirstDueDate('');
    setChoreReminderTime('');
    setAddSnoozeMode('global');
  };
  // Prompt 2.2: what closing the phone's New chore sheet would lose.
  const addDirty = Boolean(title.trim() || supplies.trim() || firstDueDate || choreReminderTime || addSnoozeMode === 'custom');

  const handleExportCsv = () => {
    const csv = recordsToCsv(
      ['Title', 'Room', 'Mode', 'IntervalValue', 'IntervalUnit', 'IntervalDays', 'SnoozePreference', 'LastCompleted', 'NextDue', 'TotalCompletions'],
      chores.map((c) => {
        const iv = normalizeChoreInterval(c.payload);
        const sn = resolveEffectiveChoreSnooze(c.payload, mp);
        return [
          c.title,
          c.payload.room,
          c.payload.choreMode,
          iv.value,
          iv.unit,
          c.payload.intervalDays,
          sn.source === 'custom' ? `custom:${formatChoreDuration(sn.value, sn.unit)}` : `global:${formatChoreDuration(sn.value, sn.unit)}`,
          c.payload.lastCompletedDate ?? '',
          c.payload.nextDueDate,
          c.payload.completions?.length ?? 0,
        ];
      })
    );
    triggerBrowserDownload(csv, `planaday-chores-${logicalToday}.csv`, 'text/csv');
    pushToast('Exported chores CSV');
  };

  // Shared by every layout: the chore card, the New chore form and Sort & filter.
  const renderChoreCard = (c: LifeRecord<ChorePayload>) => (
    <IsolatedItem key={c.id} area="Chore" label={c.title ? `“${c.title}”` : 'This chore'} render={() => {
    const state = freshnessById.get(c.id);
    if (!state) throw new Error('The chore schedule could not be computed.');
    return (
      <div
        key={c.id}
        draggable={editingTitleId !== c.id}
        onDragStart={() => setDragChoreId(c.id)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={async (e) => {
          e.preventDefault();
          if (!dragChoreId || dragChoreId === c.id) return;
          const ids = filtered.map((x) => x.id);
          const from = ids.indexOf(dragChoreId);
          const to = ids.indexOf(c.id);
          if (from >= 0 && to >= 0) {
            ids.splice(from, 1);
            ids.splice(to, 0, dragChoreId);
            // Write only chores whose position actually changed.
            const orderById = new Map(filtered.map((x) => [x.id, x.payload.sortOrder]));
            for (let i = 0; i < ids.length; i++) {
              if (orderById.get(ids[i]) === i) continue;
              await updateRecord<ChorePayload>(ids[i], (cur) => ({ ...cur, payload: { ...cur.payload, sortOrder: i } }), { skipUndo: true });
            }
            setSortBy('custom');
            pushToast('Saved custom chore order!');
          }
          setDragChoreId(null);
        }}
        className="dp-card dp-stack"
        style={{ padding: 12, gap: 8 }}
      >
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            {editingTitleId === c.id ? (
              <div className="dp-row" style={{ gap: 4 }}>
                <input
                  autoFocus
                  className="dp-input"
                  style={{ flex: 1, padding: '4px 8px', fontSize: '0.9rem' }}
                  aria-label={`Rename chore ${c.title}`}
                  value={editingTitleDraft}
                  onChange={(e) => setEditingTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitInlineTitleEdit(c);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingTitleId(null);
                    }
                  }}
                />
                <button
                  type="button"
                  className="dp-icon-btn dp-btn-primary"
                  aria-label="Save chore title"
                  title="Save title"
                  onClick={() => void commitInlineTitleEdit(c)}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  aria-label="Cancel renaming chore"
                  title="Cancel"
                  onClick={() => setEditingTitleId(null)}
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <div className="dp-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-ghost"
                  style={{
                    padding: '2px 4px',
                    fontWeight: 700,
                    border: 'none',
                    textAlign: 'start',
                    justifyContent: 'flex-start',
                  }}
                  title={
                    mp.choreTitleClickAction === 'edit_title'
                      ? 'Click to edit chore title'
                      : mp.choreTitleClickAction === 'open_details'
                        ? 'Click to open chore details'
                        : 'Click to mark done today'
                  }
                  onClick={() => {
                    if (mp.choreTitleClickAction === 'edit_title') {
                      setEditingTitleId(c.id);
                      setEditingTitleDraft(c.title);
                    } else if (mp.choreTitleClickAction === 'open_details') {
                      setEditingChoreId(editingChoreId === c.id ? null : c.id);
                    } else {
                      void completeChoreToday(c);
                    }
                  }}
                >
                  {c.isImportant ? '★ ' : ''}
                  {c.title}
                </button>
                <button
                  type="button"
                  className="dp-icon-btn"
                  title="Edit chore title"
                  aria-label={`Edit title for ${c.title}`}
                  onClick={() => {
                    setEditingTitleId(c.id);
                    setEditingTitleDraft(c.title);
                  }}
                >
                  <Pencil size={12} />
                </button>
              </div>
            )}
            <div className="dp-row" style={{ marginTop: 4 }}>
              {showChoreAnalytics && <span className="dp-pill">{c.payload.room}</span>}
              {(c.sharedWithAll || (c.sharedWithProfileIds?.length ?? 0) > 0) && (
                <span className="dp-pill highlight">🏡 Family</span>
              )}
              {showChoreAnalytics && <span className="dp-pill">{state.freshnessPct}% fresh</span>}
              <span
                className="dp-pill"
                style={{ color: state.status === 'overdue' ? 'var(--dp-danger)' : undefined }}
                title={c.payload.rescheduledFrom ? `Moved from ${c.payload.rescheduledFrom}` : undefined}
              >
                {state.status === 'overdue' ? 'Overdue since' : 'Due'} {friendlyChoreDate(state.effectiveDueDate)}
                {state.effectiveDueDate !== c.payload.nextDueDate && c.payload.snoozedUntil === state.effectiveDueDate ? ' (snoozed)' : ''}
                {c.payload.rescheduledFrom ? ' (moved)' : ''}
              </span>
              {(latestCompletion(c.payload.completions)?.completedDate ?? c.payload.lastCompletedDate) && (
                <span className="dp-muted" style={{ fontSize: '0.76rem' }}>
                  Last done {friendlyChoreDate(latestCompletion(c.payload.completions)?.completedDate ?? c.payload.lastCompletedDate)}
                </span>
              )}
              <span className="dp-pill" data-testid={`chore-cadence-${c.id}`}>
                {formatChoreCadence(c.payload)}
              </span>
              {showChoreAnalytics && <span className="dp-pill">{(c.payload.choreMode ?? 'after_completion').replace('_', ' ')}</span>}
              {c.payload.snoozeMode === 'custom' && c.payload.snoozeValue && c.payload.snoozeUnit && (
                <span className="dp-pill highlight" title="Custom per-chore snooze duration">
                  Snooze: {formatChoreDuration(c.payload.snoozeValue, c.payload.snoozeUnit)}
                </span>
              )}
              {showChoreAnalytics && punctualityById.get(c.id)?.onTimePct !== null && punctualityById.get(c.id)?.onTimePct !== undefined && (
                <span className="dp-pill highlight">
                  On-time: {punctualityById.get(c.id)!.onTimePct}% ({punctualityById.get(c.id)!.onTime}/{punctualityById.get(c.id)!.total})
                </span>
              )}
              {showChoreAnalytics && c.payload.linkedSupplies?.length > 0 && (
                <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                  Supplies: {c.payload.linkedSupplies.join(', ')}
                </span>
              )}
            </div>
            {showChoreAnalytics && mp.showChoreFreshnessBar && (
              <div className="dp-progress-track" style={{ height: 4, marginTop: 6, maxWidth: 260 }}>
                <div
                  className="dp-progress-fill"
                  style={{
                    width: `${state.freshnessPct}%`,
                    background: state.freshnessPct < 40 ? 'var(--dp-danger)' : state.freshnessPct < 70 ? 'var(--dp-warn)' : 'var(--dp-ok)',
                  }}
                />
              </div>
            )}
            {showChoreAnalytics && mp.showChoreExplanation && (
              <div className="dp-muted" style={{ fontSize: '0.76rem', marginTop: 3 }}>
                {state.explanation}
              </div>
            )}
          </div>
          <div className="dp-row">
            {showChoreAnalytics && c.payload.choreMode === 'usage_counter' && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() =>
                  void updateRecord<ChorePayload>(c.id, (cur) => ({
                    ...cur,
                    payload: { ...cur.payload, usageCount: (cur.payload.usageCount ?? 0) + 1 },
                  }))
                }
              >
                Log use ({c.payload.usageCount ?? 0}/{c.payload.usageTarget ?? 5})
              </button>
            )}
            {showChoreAnalytics && (
            <>
            <div style={{ width: 84 }} title="Optional actual minutes taken">
              <IntegerInput
                label={`Minutes spent on ${c.title}`}
                hideLabel
                min={1}
                max={600}
                unit="m"
                value={logChoreMin[c.id] ?? c.estimateMin ?? 15}
                onCommit={(v) => { if (v !== null) setLogChoreMin((p) => ({ ...p, [c.id]: v })); }}
              />
            </div>
            <label className="dp-row" style={{ gap: 3, fontSize: '0.75rem', cursor: 'pointer' }} title="Mark if distracted while doing this chore">
              <input
                type="checkbox"
                checked={Boolean(logChoreDistracted[c.id])}
                onChange={(e) => setLogChoreDistracted((p) => ({ ...p, [c.id]: e.target.checked }))}
              />
              <span className="dp-muted">Distracted</span>
            </label>
            {c.payload.linkedSupplies?.length > 0 && (
              <label className="dp-row" style={{ gap: 3, fontSize: '0.74rem', cursor: 'pointer' }} title="Deduct 1 unit of linked supplies from Pantry on completion">
                <input
                  type="checkbox"
                  checked={shouldDeductSupplies(c.id)}
                  onChange={(e) => {
                    setSupplyDeductOverrides((prev) => ({ ...prev, [c.id]: e.target.checked }));
                  }}
                />
                <span className="dp-muted">Deduct supply</span>
              </label>
            )}
            </>
            )}
            <button
              type="button"
              className="dp-btn dp-btn-primary dp-btn-sm"
              onClick={() => void completeChoreToday(c)}
            >
              <Check size={14} /> {simpleMode ? 'Done' : 'Done Today'}
            </button>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${openPanel?.id === c.id && openPanel.kind === 'complete' ? 'dp-btn-primary' : ''}`}
              aria-expanded={openPanel?.id === c.id && openPanel.kind === 'complete'}
              onClick={() => togglePanel(c.id, 'complete')}
            >
              <Check size={13} /> Done on another date…
            </button>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${openPanel?.id === c.id && openPanel.kind === 'reschedule' ? 'dp-btn-primary' : ''}`}
              aria-expanded={openPanel?.id === c.id && openPanel.kind === 'reschedule'}
              onClick={() => togglePanel(c.id, 'reschedule')}
            >
              <CalendarClock size={13} /> Change due date…
            </button>
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${openPanel?.id === c.id && openPanel.kind === 'history' ? 'dp-btn-primary' : ''}`}
              aria-expanded={openPanel?.id === c.id && openPanel.kind === 'history'}
              onClick={() => togglePanel(c.id, 'history')}
            >
              <History size={13} /> History
            </button>
            {(() => {
              const effSnooze = resolveEffectiveChoreSnooze(c.payload, mp);
              const quickLabel = formatChoreQuickSnoozeLabel(effSnooze.value, effSnooze.unit);
              return (
                <>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    data-testid={`chore-quick-snooze-${c.id}`}
                    title={effSnooze.source === 'custom'
                      ? `Custom snooze for this chore (${formatChoreDuration(effSnooze.value, effSnooze.unit)})`
                      : `Global default snooze (${formatChoreDuration(effSnooze.value, effSnooze.unit)})`}
                    onClick={async () => {
                      const res = await snoozeChore(c.id, { mode: 'default' });
                      if (!res.ok) {
                        pushToast(describeActionFailure(res), { tone: 'danger' });
                        return;
                      }
                      pushToast(`Snoozed "${c.title}" until ${friendlyChoreDate(res.snoozedUntil)}`, { canUndo: true });
                    }}
                  >
                    {quickLabel}
                  </button>
                  <button
                    type="button"
                    className={`dp-btn dp-btn-sm ${openPanel?.id === c.id && openPanel.kind === 'snooze' ? 'dp-btn-primary' : ''}`}
                    data-testid={`chore-custom-snooze-${c.id}`}
                    aria-expanded={openPanel?.id === c.id && openPanel.kind === 'snooze'}
                    onClick={() => togglePanel(c.id, 'snooze')}
                  >
                    Custom snooze…
                  </button>
                </>
              );
            })()}
            {showChoreAnalytics && (
            <>
            <button
              type="button"
              className="dp-icon-btn"
              title={c.payload.paused ? 'Resume chore' : 'Pause chore'}
              onClick={() =>
                void updateRecord<ChorePayload>(c.id, (cur) => ({
                  ...cur,
                  payload: { ...cur.payload, paused: !cur.payload.paused },
                }))
              }
            >
              {c.payload.paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="dp-icon-btn"
              title="Schedule on Calendar"
              onClick={async () => {
                await scheduleActionOnCalendar(c.id, logicalToday, '16:00', c.estimateMin ?? 15);
                pushToast(`Scheduled "${c.title}" on Calendar`, { canUndo: true });
              }}
            >
              <CalendarPlus size={14} />
            </button>
            </>
            )}
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${editingChoreId === c.id ? 'dp-btn-primary' : ''}`}
              title="Open chore details"
              aria-label={editingChoreId === c.id ? `Hide details for ${c.title}` : `Open details for ${c.title}`}
              onClick={() => setEditingChoreId(editingChoreId === c.id ? null : c.id)}
            >
              {editingChoreId === c.id ? 'Hide Details' : 'Details'}
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              title="Duplicate chore"
              onClick={async () => {
                await createRecord<ChorePayload>(
                  'chore',
                  `${c.title} (Copy)`,
                  { ...c.payload, completions: [], lastCompletedDate: null, snoozedUntil: null },
                  { estimateMin: c.estimateMin, energy: c.energy, category: c.category, sharedWithAll: c.sharedWithAll, isImportant: c.isImportant }
                );
                pushToast(`Duplicated "${c.title}"`, { canUndo: true });
              }}
            >
              <Copy size={13} /> Duplicate
            </button>
            <button
              type="button"
              className="dp-btn dp-btn-danger dp-btn-sm"
              onClick={async () => {
                await softDeleteRecord(c.id);
                pushToast(`Moved "${c.title}" to Trash`, { canUndo: true });
              }}
            >
              Trash
            </button>
          </div>
        </div>
        {/* Prompt 2.2 (PHONE-02): on a phone each action panel opens in a sheet; the panels and their Save and
            Cancel are unchanged, and inline everywhere else. */}
        {openPanel?.id === c.id && openPanel.kind === 'complete' && (
          <PhoneFormSheet phone={isPhone} open onClose={() => setOpenPanel(null)} title={`Complete “${c.title}”`}>
          <ChoreCompletePanel
            key={`complete-${c.id}`}
            chore={c}
            today={logicalToday}
            initialDate={activeDate < logicalToday ? activeDate : undefined}
            defaultMinutes={logChoreMin[c.id] ?? c.estimateMin ?? 15}
            defaultDeductSupplies={shouldDeductSupplies(c.id)}
            onSaved={onPanelSaved}
            onCancel={() => setOpenPanel(null)}
          />
          </PhoneFormSheet>
        )}
        {openPanel?.id === c.id && openPanel.kind === 'reschedule' && (
          <PhoneFormSheet phone={isPhone} open onClose={() => setOpenPanel(null)} title={`Reschedule “${c.title}”`}>
          <ChoreReschedulePanel key={`reschedule-${c.id}`} chore={c} today={logicalToday} onSaved={onPanelSaved} onCancel={() => setOpenPanel(null)} />
          </PhoneFormSheet>
        )}
        {openPanel?.id === c.id && openPanel.kind === 'history' && (
          <PhoneFormSheet phone={isPhone} open onClose={() => setOpenPanel(null)} title={`History of “${c.title}”`}
            footer={<button type="button" className="dp-btn" onClick={() => setOpenPanel(null)}>Close</button>}>
          <ChoreHistoryPanel key={`history-${c.id}`} chore={c} today={logicalToday} onSaved={(m) => pushToast(m, { canUndo: true })} />
          </PhoneFormSheet>
        )}
        {openPanel?.id === c.id && openPanel.kind === 'snooze' && (
          <PhoneFormSheet phone={isPhone} open onClose={() => setOpenPanel(null)} title={`Snooze “${c.title}”`}>
          <ChoreSnoozePanel key={`snooze-${c.id}`} chore={c} today={logicalToday} globalPrefs={mp} onSaved={onPanelSaved} onCancel={() => setOpenPanel(null)} />
          </PhoneFormSheet>
        )}
        {editingChoreId === c.id && (
          // Prompt 2.2 (PHONE-02): on a phone the chore's settings open in a sheet. Each field still saves on its
          // own commit exactly as inline, so Done only closes the sheet.
          <PhoneFormSheet phone={isPhone} open onClose={() => setEditingChoreId(null)} title={`Edit “${c.title}”`}
            footer={<button type="button" className="dp-btn dp-btn-primary" onClick={() => setEditingChoreId(null)}>Done</button>}>
          <div className="dp-stack" style={{ gap: 8, padding: 10, borderRadius: 8, background: 'var(--dp-surface-muted)' }}>
            <strong style={{ fontSize: '0.82rem' }}>✏️ Edit Chore Settings</strong>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <SafeInput
                className="dp-input"
                recordKey={`${c.id}:title`}
                externalValue={c.title}
                onCommit={(val) => {
                  const trimmed = val.trim();
                  if (trimmed && trimmed !== c.title) {
                    void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, title: trimmed }));
                  }
                }}
                style={{ flex: 2, minWidth: 160 }}
                placeholder="Chore name…"
                aria-label="Edit chore title"
              />
              <div style={{ flex: 1, minWidth: 180 }}>
                <CreatableCombobox
                  label="Edit chore room"
                  hideLabel
                  placeholder="Room / Zone…"
                  options={roomComboboxOptions}
                  value={
                    c.payload.roomId ??
                    roomOptions.find((opt) => normalizeRoomName(opt.name) === normalizeRoomName(c.payload.room))?.id ??
                    (cleanRoomName(c.payload.room) ? `name:${normalizeRoomName(c.payload.room)}` : null)
                  }
                  createLabel={(name) => `Create room “${name}”`}
                  onSelect={async (opt) => {
                    if (!opt) return;
                    const ensured = await ensureRoom(opt.label);
                    await updateRecord<ChorePayload>(c.id, (cur) => ({
                      ...cur,
                      category: ensured.name,
                      payload: { ...cur.payload, room: ensured.name, roomId: ensured.id },
                    }));
                  }}
                  onCreate={async (name) => {
                    const operationId = newOperationId();
                    const ensured = await ensureRoom(name, { operationId });
                    await updateRecord<ChorePayload>(c.id, (cur) => ({
                      ...cur,
                      category: ensured.name,
                      payload: { ...cur.payload, room: ensured.name, roomId: ensured.id },
                    }), { operationId });
                    pushToast(ensured.created ? `Created room “${ensured.name}”` : `Moved to “${ensured.name}”`, { canUndo: true, operationId });
                  }}
                />
              </div>
              {(() => {
                const curIv = normalizeChoreInterval(c.payload);
                const previewDate = addCalendarIntervalIso(
                  c.payload.nextDueDate || logicalToday,
                  curIv.value,
                  curIv.unit,
                  c.payload.choreMode === 'fixed' ? (c.payload.recurrenceAnchorDay ?? Number((c.payload.nextDueDate || logicalToday).slice(8, 10))) : undefined
                );
                return (
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div style={{ width: 108 }}>
                      <IntegerInput
                        label="Edit repeat value"
                        hideLabel
                        min={1}
                        max={CHORE_INTERVAL_MAX[curIv.unit]}
                        value={curIv.value}
                        onCommit={(v) => {
                          if (v !== null) {
                            void updateRecord<ChorePayload>(c.id, (cur) => {
                              const u = normalizeChoreInterval(cur.payload).unit;
                              return {
                                ...cur,
                                payload: {
                                  ...cur.payload,
                                  intervalValue: v,
                                  intervalUnit: u,
                                  intervalDays: legacyIntervalDaysFor(v, u, cur.payload.intervalDays),
                                },
                              };
                            });
                          }
                        }}
                      />
                    </div>
                    <select
                      aria-label="Edit repeat unit"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={curIv.unit}
                      onChange={(e) => {
                        const nextUnit = e.target.value as ChoreIntervalUnit;
                        void updateRecord<ChorePayload>(c.id, (cur) => {
                          const prevIv = normalizeChoreInterval(cur.payload);
                          // Preserve the entered number directly — never silently approximate days <-> months.
                          const clamped = Math.max(1, Math.min(CHORE_INTERVAL_MAX[nextUnit], prevIv.value));
                          const anchor = cur.payload.choreMode === 'fixed' && (nextUnit === 'months' || nextUnit === 'years')
                            ? (cur.payload.recurrenceAnchorDay ?? Number((cur.payload.nextDueDate || logicalToday).slice(8, 10)))
                            : undefined;
                          return {
                            ...cur,
                            payload: {
                              ...cur.payload,
                              intervalValue: clamped,
                              intervalUnit: nextUnit,
                              intervalDays: legacyIntervalDaysFor(clamped, nextUnit, cur.payload.intervalDays),
                              ...(anchor ? { recurrenceAnchorDay: anchor } : {}),
                            },
                          };
                        });
                      }}
                    >
                      <option value="days">{curIv.value === 1 ? 'day' : 'days'}</option>
                      <option value="weeks">{curIv.value === 1 ? 'week' : 'weeks'}</option>
                      <option value="months">{curIv.value === 1 ? 'month' : 'months'}</option>
                      <option value="years">{curIv.value === 1 ? 'year' : 'years'}</option>
                    </select>
                    <span className="dp-muted" style={{ fontSize: '0.75rem' }}>
                      Repeats {formatChoreCadence(c.payload)} · following cycle {friendlyChoreDate(previewDate)}
                    </span>
                  </div>
                );
              })()}
            </div>
            {/* Prompt 2.4-F1: Per-chore quick-snooze preference (global inheritance vs independent override) */}
            {(() => {
              const isCustomSnooze = c.payload.snoozeMode === 'custom';
              const effSnooze = resolveEffectiveChoreSnooze(c.payload, mp);
              return (
                <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem', alignItems: 'center' }}>
                  <label className="dp-row" style={{ gap: 6 }}>
                    <span className="dp-muted">Quick snooze:</span>
                    <select
                      aria-label={`Snooze preference for ${c.title}`}
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={isCustomSnooze ? 'custom' : 'global'}
                      onChange={(e) => {
                        const mode = e.target.value === 'custom' ? 'custom' : 'global';
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: mode === 'custom'
                            ? {
                                ...cur.payload,
                                snoozeMode: 'custom',
                                snoozeValue: cur.payload.snoozeValue ?? globalDefaultSnooze.value,
                                snoozeUnit: cur.payload.snoozeUnit ?? globalDefaultSnooze.unit,
                              }
                            : {
                                ...cur.payload,
                                snoozeMode: 'global',
                                snoozeValue: null,
                                snoozeUnit: null,
                              },
                        }));
                      }}
                    >
                      <option value="global">Follow global default ({formatChoreDuration(globalDefaultSnooze.value, globalDefaultSnooze.unit)})</option>
                      <option value="custom">Custom snooze duration</option>
                    </select>
                  </label>
                  {isCustomSnooze ? (
                    <>
                      <div style={{ width: 98 }}>
                        <IntegerInput
                          label={`Custom snooze value for ${c.title}`}
                          hideLabel
                          min={1}
                          max={CHORE_INTERVAL_MAX[effSnooze.unit]}
                          value={effSnooze.value}
                          onCommit={(v) => {
                            if (v !== null) {
                              void updateRecord<ChorePayload>(c.id, (cur) => ({
                                ...cur,
                                payload: { ...cur.payload, snoozeMode: 'custom', snoozeValue: v, snoozeUnit: effSnooze.unit },
                              }));
                            }
                          }}
                        />
                      </div>
                      <select
                        aria-label={`Custom snooze unit for ${c.title}`}
                        className="dp-select"
                        style={{ width: 'auto' }}
                        value={effSnooze.unit}
                        onChange={(e) => {
                          const nextUnit = e.target.value as ChoreIntervalUnit;
                          const clamped = Math.max(1, Math.min(CHORE_INTERVAL_MAX[nextUnit], effSnooze.value));
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: { ...cur.payload, snoozeMode: 'custom', snoozeValue: clamped, snoozeUnit: nextUnit },
                          }));
                        }}
                      >
                        <option value="days">{effSnooze.value === 1 ? 'day' : 'days'}</option>
                        <option value="weeks">{effSnooze.value === 1 ? 'week' : 'weeks'}</option>
                        <option value="months">{effSnooze.value === 1 ? 'month' : 'months'}</option>
                        <option value="years">{effSnooze.value === 1 ? 'year' : 'years'}</option>
                      </select>
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={() =>
                          void updateRecord<ChorePayload>(c.id, (cur) => ({
                            ...cur,
                            payload: { ...cur.payload, snoozeMode: 'global', snoozeValue: null, snoozeUnit: null },
                          }))
                        }
                      >
                        Restore global default
                      </button>
                    </>
                  ) : (
                    <span className="dp-pill">Inherited</span>
                  )}
                </div>
              );
            })()}
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem' }}>
              <select
                aria-label="Edit chore recurrence mode"
                className="dp-select"
                style={{ width: 'auto' }}
                value={c.payload.choreMode}
                onChange={(e) =>
                  void updateRecord<ChorePayload>(c.id, (cur) => ({
                    ...cur,
                    payload: { ...cur.payload, choreMode: e.target.value as ChorePayload['choreMode'] },
                  }))
                }
              >
                <option value="after_completion">After Completion</option>
                <option value="fixed">Fixed Schedule</option>
                <option value="weekdays">Weekdays Only</option>
                <option value="monthly_nth">Monthly / Last Weekend</option>
                <option value="usage_counter">Usage Counter</option>
                <option value="elapsed_hours">Elapsed Hours</option>
                <option value="seasonal">Active Seasons</option>
              </select>
              {c.payload.choreMode === 'usage_counter' && (
                <div style={{ width: 112 }}>
                  <IntegerInput
                    label="Target uses"
                    min={1}
                    max={500}
                    value={c.payload.usageTarget ?? 5}
                    onCommit={(v) => {
                      if (v !== null) {
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: { ...cur.payload, usageTarget: v },
                        }));
                      }
                    }}
                  />
                </div>
              )}
              {c.payload.choreMode === 'elapsed_hours' && (
                <div style={{ width: 118 }}>
                  <IntegerInput
                    label="Repeat every how many hours"
                    min={1}
                    max={720}
                    unit="hrs"
                    value={c.payload.elapsedHoursTarget ?? 48}
                    onCommit={(v) => {
                      if (v !== null) {
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: { ...cur.payload, elapsedHoursTarget: v },
                        }));
                      }
                    }}
                  />
                </div>
              )}
              {c.payload.choreMode === 'seasonal' && (
                <div className="dp-row" style={{ gap: 4 }}>
                  {(['spring', 'summer', 'fall', 'winter'] as const).map((season) => {
                    const active = (c.payload.activeSeasons ?? []).includes(season);
                    return (
                      <button
                        key={season}
                        type="button"
                        className={`dp-chip ${active ? 'active' : ''}`}
                        style={{ textTransform: 'capitalize' }}
                        onClick={() =>
                          void updateRecord<ChorePayload>(c.id, (cur) => {
                            const prev = cur.payload.activeSeasons ?? [];
                            const next = prev.includes(season) ? prev.filter((s) => s !== season) : [...prev, season];
                            return { ...cur, payload: { ...cur.payload, activeSeasons: next } };
                          })
                        }
                      >
                        {season}
                      </button>
                    );
                  })}
                </div>
              )}
              <select
                aria-label="Edit chore energy"
                className="dp-select"
                style={{ width: 'auto' }}
                value={c.energy ?? 'low'}
                onChange={(e) =>
                  void updateRecord<ChorePayload>(c.id, (cur) => ({
                    ...cur,
                    energy: e.target.value as LifeRecord['energy'],
                  }))
                }
              >
                <option value="low">Low Energy</option>
                <option value="medium">Medium Energy</option>
                <option value="high">High Energy</option>
              </select>
              <div style={{ width: 112 }}>
                <IntegerInput
                  label="Estimated minutes"
                  min={2}
                  max={240}
                  unit="min"
                  value={c.estimateMin ?? 15}
                  onCommit={(v) => {
                    if (v !== null) {
                      void updateRecord<ChorePayload>(c.id, (cur) => ({
                        ...cur,
                        estimateMin: v,
                      }));
                    }
                  }}
                />
              </div>
              <div style={{ width: 96 }}>
                <IntegerInput
                  label="Difficulty from 1 to 5"
                  min={1}
                  max={5}
                  value={c.payload.difficulty}
                  onCommit={(v) => {
                    if (v !== null) {
                      void updateRecord<ChorePayload>(c.id, (cur) => ({
                        ...cur,
                        payload: {
                          ...cur.payload,
                          difficulty: v as 1 | 2 | 3 | 4 | 5,
                        },
                      }));
                    }
                  }}
                />
              </div>
              <span className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Next due: {friendlyChoreDate(c.payload.nextDueDate)}</span>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => setOpenPanel({ id: c.id, kind: 'reschedule' })}>
                  <CalendarClock size={13} /> Change…
                </button>
              </span>
              <SafeInput
                className="dp-input"
                recordKey={`${c.id}:supplies`}
                externalValue={(c.payload.linkedSupplies ?? []).join(', ')}
                onCommit={(val) =>
                  void updateRecord<ChorePayload>(c.id, (cur) => ({
                    ...cur,
                    payload: {
                      ...cur.payload,
                      linkedSupplies: val
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    },
                  }))
                }
                style={{ flex: 1, minWidth: 140 }}
                placeholder="Supplies (comma separated)…"
                aria-label="Edit linked supplies"
              />
              <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={c.payload.notifyEnabled !== false}
                  onChange={(e) =>
                    void updateRecord<ChorePayload>(c.id, (cur) => ({
                      ...cur,
                      payload: { ...cur.payload, notifyEnabled: e.target.checked },
                    }))
                  }
                />
                <span>🔔 Notify</span>
              </label>
              <input
                type="time"
                aria-label="Edit per-chore reminder time"
                className="dp-input"
                style={{ width: 118 }}
                value={c.payload.customReminderTime ?? ''}
                onChange={(e) =>
                  void updateRecord<ChorePayload>(c.id, (cur) => ({
                    ...cur,
                    payload: { ...cur.payload, customReminderTime: e.target.value || null },
                  }))
                }
              />
              <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(c.sharedWithAll)}
                  onChange={(e) =>
                    void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, sharedWithAll: e.target.checked }))
                  }
                />
                <span>🏡 Family</span>
              </label>
              <label className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(c.isImportant)}
                  onChange={(e) =>
                    void updateRecord<ChorePayload>(c.id, (cur) => ({ ...cur, isImportant: e.target.checked }))
                  }
                />
                <span>★ Important</span>
              </label>
            </div>
            {/* Interactive Chore Checklist Steps */}
            <div className="dp-stack" style={{ gap: 5, borderTop: '1px dotted var(--dp-border)', paddingTop: 8 }}>
              <strong style={{ fontSize: '0.8rem' }}>Checklist Steps ({(c.payload.checklist ?? []).filter((s) => s.done).length}/{(c.payload.checklist ?? []).length})</strong>
              {(c.payload.checklist ?? []).map((step) => (
                <div key={step.id} className="dp-between" style={{ fontSize: '0.84rem' }}>
                  <label className="dp-row" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={step.done}
                      onChange={() =>
                        void updateRecord<ChorePayload>(c.id, (cur) => ({
                          ...cur,
                          payload: {
                            ...cur.payload,
                            checklist: (cur.payload.checklist ?? []).map((x) => (x.id === step.id ? { ...x, done: !x.done } : x)),
                          },
                        }))
                      }
                    />
                    <span style={{ textDecoration: step.done ? 'line-through' : undefined }}>{step.text}</span>
                  </label>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    style={{ width: 22, height: 22 }}
                    aria-label={`Remove step ${step.text}`}
                    onClick={() =>
                      void updateRecord<ChorePayload>(c.id, (cur) => ({
                        ...cur,
                        payload: {
                          ...cur.payload,
                          checklist: (cur.payload.checklist ?? []).filter((x) => x.id !== step.id),
                        },
                      }))
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
              <div className="dp-row" style={{ gap: 6 }}>
                <input
                  className="dp-input"
                  style={{ flex: 1, fontSize: '0.82rem', padding: '4px 8px' }}
                  aria-label="Add checklist step"
                  enterKeyHint="enter"
                  placeholder="Add checklist step and press Enter…"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const val = e.currentTarget.value.trim();
                    if (!val) return;
                    e.currentTarget.value = '';
                    void updateRecord<ChorePayload>(c.id, (cur) => ({
                      ...cur,
                      payload: {
                        ...cur.payload,
                        checklist: [...(cur.payload.checklist ?? []), { id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, text: val, done: false }],
                      },
                    }));
                  }}
                />
              </div>
            </div>
            <RelatedRecordsPanel record={c} compact />
          </div>
          </PhoneFormSheet>
        )}
        <div className="dp-progress-track">
          <div
            className="dp-progress-fill"
            style={{
              width: `${state.freshnessPct}%`,
              background: state.status === 'paused' ? 'var(--dp-muted)' : state.status === 'overdue' ? 'var(--dp-danger)' : state.status === 'due_today' ? 'var(--dp-warn)' : 'var(--dp-ok)',
            }}
          />
        </div>
      </div>
    );
        }} />
  );
  const addChoreForm = (
        <PhoneFormSheet phone={isPhone} open={addOpen} onClose={() => setAddOpen(false)} title="New chore" dirty={addDirty}
          discardTitle="Discard this chore?" onDiscard={resetAddForm}
          footer={requestClose => <>
            <button type="button" className="dp-btn" onClick={requestClose}>Cancel</button>
            <button type="submit" form="dp-chore-add-form" className="dp-btn dp-btn-primary" disabled={!title.trim() || !intervalValid || (addSnoozeMode === 'custom' && !addSnoozeValid)}>
              <Plus size={15} /> Add chore
            </button>
          </>}>
        <form id="dp-chore-add-form" data-action="chores.create" className="dp-card dp-stack" style={{ padding: 12 }} onSubmit={guardForm('form-1', handleAdd)}>
          <TextInput
            className="dp-chore-field dp-chore-field-wide"
            label="Chore name"
            placeholder="e.g. Wash bedsheets"
            value={title}
            onChange={setTitle}
          />
          <CreatableCombobox
            className="dp-chore-field dp-chore-field-wide"
            label="Room or area"
            placeholder="Search or create a room"
            options={roomComboboxOptions}
            value={selectedAddRoomValue}
            clearable
            createLabel={(name) => `Create room “${name}”`}
            onSelect={(opt) => setRoom(opt ? opt.label : '')}
            onTextChange={setRoom}
            onCreate={handleCreateRoomOption}
          />
          <div className="dp-chore-form-grid">
            <IntegerInput
              className="dp-chore-field"
              label="Repeat every"
              min={1}
              max={CHORE_INTERVAL_MAX[intervalUnit]}
              value={intervalValue}
              onCommit={(v) => { if (v !== null) setIntervalValue(v); }}
              onValidityChange={setIntervalValid}
            />
            <label className="dp-chore-field">
              <span>Repeat unit</span>
              <select
                aria-label="Repeat unit"
                className="dp-select"
                value={intervalUnit}
                onChange={(e) => {
                  const nextUnit = e.target.value as ChoreIntervalUnit;
                  setIntervalUnit(nextUnit);
                  // Keep the typed number directly (no silent days <-> months approximation); clamp only to valid upper bound.
                  const max = CHORE_INTERVAL_MAX[nextUnit];
                  if (intervalValue > max) setIntervalValue(max);
                }}
              >
                <option value="days">{intervalValue === 1 ? 'Day' : 'Days'}</option>
                <option value="weeks">{intervalValue === 1 ? 'Week' : 'Weeks'}</option>
                <option value="months">{intervalValue === 1 ? 'Month' : 'Months'}</option>
                <option value="years">{intervalValue === 1 ? 'Year' : 'Years'}</option>
              </select>
            </label>
            <label className="dp-chore-field">
              <span>First due date</span>
              <input type="date" className="dp-input" value={firstDueDate || logicalToday} onChange={(e) => setFirstDueDate(e.target.value)} />
            </label>
          </div>
          {intervalValid && (
            <span className="dp-muted" style={{ fontSize: '0.76rem' }} data-testid="chore-add-preview">
              Repeats every {formatChoreDuration(intervalValue, intervalUnit)} · Next after first due:{' '}
              {friendlyChoreDate(addCalendarIntervalIso(isValidIsoDate(firstDueDate) ? firstDueDate : logicalToday, intervalValue, intervalUnit))}
            </span>
          )}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem', alignItems: 'flex-end' }}>
            <label className="dp-chore-field" style={{ minWidth: 210 }}>
              <span>Quick snooze</span>
              <select
                aria-label="New chore snooze preference"
                className="dp-select"
                value={addSnoozeMode}
                onChange={(e) => setAddSnoozeMode(e.target.value === 'custom' ? 'custom' : 'global')}
              >
                <option value="global">Follow global default ({formatChoreDuration(globalDefaultSnooze.value, globalDefaultSnooze.unit)})</option>
                <option value="custom">Custom snooze duration</option>
              </select>
            </label>
            {addSnoozeMode === 'custom' && (
              <>
                <div style={{ width: 112 }}>
                  <IntegerInput
                    label="Custom snooze amount"
                    min={1}
                    max={CHORE_INTERVAL_MAX[addSnoozeUnit]}
                    value={addSnoozeValue}
                    onCommit={(v) => { if (v !== null) setAddSnoozeValue(v); }}
                    onValidityChange={setAddSnoozeValid}
                  />
                </div>
                <label className="dp-chore-field">
                  <span>Snooze unit</span>
                  <select
                    aria-label="New chore snooze unit"
                    className="dp-select"
                    value={addSnoozeUnit}
                    onChange={(e) => {
                      const nextUnit = e.target.value as ChoreIntervalUnit;
                      setAddSnoozeUnit(nextUnit);
                      if (addSnoozeValue > CHORE_INTERVAL_MAX[nextUnit]) setAddSnoozeValue(CHORE_INTERVAL_MAX[nextUnit]);
                    }}
                  >
                    <option value="days">{addSnoozeValue === 1 ? 'Day' : 'Days'}</option>
                    <option value="weeks">{addSnoozeValue === 1 ? 'Week' : 'Weeks'}</option>
                    <option value="months">{addSnoozeValue === 1 ? 'Month' : 'Months'}</option>
                    <option value="years">{addSnoozeValue === 1 ? 'Year' : 'Years'}</option>
                  </select>
                </label>
              </>
            )}
          </div>
          {!isPhone && (
          <div className="dp-row">
            <button type="submit" className="dp-btn dp-btn-primary" disabled={!title.trim() || !intervalValid || (addSnoozeMode === 'custom' && !addSnoozeValid)}>
              <Plus size={15} /> Add chore
            </button>
          </div>
          )}
          {showChoreAnalytics && (
          <details className="dp-details">
            <summary>More options (7 Recurrence Modes, Difficulty, Energy, Time, Linked Supplies)</summary>
            <div className="dp-row" style={{ marginTop: 10 }}>
              <select aria-label="Chore recurrence mode" className="dp-select" style={{ width: 'auto' }} value={choreMode} onChange={(e) => setChoreMode(e.target.value as ChorePayload['choreMode'])}>
                <option value="after_completion">After Completion</option>
                <option value="fixed">Fixed Schedule</option>
                <option value="weekdays">Weekdays Only</option>
                <option value="monthly_nth">Monthly / Last Weekend</option>
                <option value="usage_counter">Usage Counter (Log use)</option>
                <option value="elapsed_hours">Elapsed Hours</option>
                <option value="seasonal">Active Seasons</option>
              </select>
              <select aria-label="Energy" className="dp-select" style={{ width: 'auto' }} value={energy} onChange={(e) => setEnergy(e.target.value as typeof energy)}>
                <option value="low">Low Energy</option>
                <option value="medium">Medium Energy</option>
                <option value="high">High Energy</option>
              </select>
              <div style={{ width: 112 }}>
                <IntegerInput label="Estimated minutes" min={2} max={240} unit="min" value={estimateMin} onCommit={(v) => { if (v !== null) setEstimateMin(v); }} />
              </div>
              <div style={{ width: 110 }}>
                <IntegerInput label="Difficulty (1-5)" min={1} max={5} value={difficulty} onCommit={(v) => { if (v !== null) setDifficulty(v as 1 | 2 | 3 | 4 | 5); }} />
              </div>
              <label className="dp-chore-field" style={{ flex: 1, minWidth: 180 }}>
                <span>Linked supplies (comma separated)</span>
                <input className="dp-input" placeholder="e.g. dish soap, sponge" value={supplies} autoComplete="off" onChange={(e) => setSupplies(e.target.value)} />
              </label>
              <label className="dp-row" style={{ fontSize: '0.82rem', gap: 5 }}>
                <input type="checkbox" checked={choreNotify} onChange={(e) => setChoreNotify(e.target.checked)} />
                <span>🔔 Notify</span>
              </label>
              <label className="dp-row" style={{ fontSize: '0.82rem', gap: 4 }}>
                <span className="dp-muted">Specific Time (opt):</span>
                <input
                  type="time"
                  aria-label="Per-chore reminder time"
                  className="dp-input"
                  style={{ width: 118 }}
                  value={choreReminderTime}
                  onChange={(e) => setChoreReminderTime(e.target.value)}
                />
              </label>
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

        {/* 1-Click Starter Chore Templates (Advanced Mode) */}
        {showChoreAnalytics && (
        <div className="dp-row" style={{ fontSize: '0.8rem', gap: 5 }}>
          <span className="dp-muted">Quick Templates:</span>
          {[
            { t: 'Wash Bedsheets', r: 'Bedroom', v: 1, u: 'weeks' as ChoreIntervalUnit, m: 15 },
            { t: 'Bathroom Reset', r: 'Bathroom', v: 1, u: 'weeks' as ChoreIntervalUnit, m: 20 },
            { t: 'Kitchen Counters & Sink', r: 'Kitchen', v: 1, u: 'days' as ChoreIntervalUnit, m: 10 },
            { t: 'Vacuum / Sweep Floors', r: 'Living Room', v: 4, u: 'days' as ChoreIntervalUnit, m: 20 },
            { t: 'Change Air Filter', r: 'Home', v: 3, u: 'months' as ChoreIntervalUnit, m: 10 },
          ].map((tpl) => (
            <button
              key={tpl.t}
              type="button"
              className="dp-btn dp-btn-sm"
              onClick={() => {
                setTitle(tpl.t);
                setRoom(tpl.r);
                setIntervalValue(tpl.v);
                setIntervalUnit(tpl.u);
                setEstimateMin(tpl.m);
              }}
            >
              + {tpl.t} ({formatChoreDuration(tpl.v, tpl.u)})
            </button>
          ))}
        </div>
        )}
        </PhoneFormSheet>
  );
  const renderChoreFilters = (withChips: boolean) => (
    <>
      <SortFilterBar
        search={choreSearch}
        onSearchChange={setChoreSearch}
        searchPlaceholder="Search chores, rooms, supplies…"
        sortBy={sortBy}
        onSortByChange={(v) => setSortBy(v as typeof sortBy)}
        sortOptions={[
          { value: 'custom', label: 'Custom Drag Order' },
          { value: 'due', label: 'Next Due Date' },
          { value: 'freshness', label: 'Room Freshness %' },
          { value: 'room', label: 'Room' },
          { value: 'difficulty', label: 'Difficulty' },
          { value: 'title', label: 'Title (A–Z)' },
        ]}
        sortDir={sortDir}
        onSortDirToggle={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
        chips={!withChips ? undefined : [
          { value: 'all', label: 'All' },
          { value: 'overdue', label: 'Overdue' },
          { value: 'due_today', label: 'Due Today & Overdue' },
          { value: 'fresh', label: 'Fresh' },
        ]}
        activeChip={dueFilter}
        onChipChange={(v) => setDueFilter(v as typeof dueFilter)}
        extraFilters={[
          {
            label: 'Filter by room',
            value: roomFilter,
            onChange: setRoomFilter,
            options: [
              { value: 'all', label: 'All Rooms' },
              ...Array.from(new Set(chores.map((c) => c.payload.room))).sort().map((r) => ({ value: r, label: r })),
            ],
          },
          {
            label: 'Filter by energy',
            value: energyFilter,
            onChange: (v) => setEnergyFilter(v as typeof energyFilter),
            options: [
              { value: 'all', label: 'All Energy' },
              { value: 'low', label: 'Low Energy' },
              { value: 'medium', label: 'Medium Energy' },
              { value: 'high', label: 'High Energy' },
            ],
          },
        ]}
        totalCount={chores.length}
        shownCount={filtered.length}
        onReset={() => {
          setChoreSearch('');
          setRoomFilter('all');
          setDueFilter('all');
          setEnergyFilter('all');
          setMaxMinFilter(120);
        }}
      />
      <div className="dp-row" style={{ fontSize: '0.8rem' }}>
        <label className="dp-row">
          <span className="dp-muted">Max time: ≤ {maxMinFilter} min</span>
          <input type="range" min={5} max={120} step={5} value={maxMinFilter} onChange={(e) => setMaxMinFilter(Number(e.target.value))} />
        </label>
      </div>
    </>
  );

  // ── Prompt 2.4 (UX-24-G2): the dedicated Phone screen ─────────────────────────────────────────────────────────────
  // What is due first (overdue, then today), then upcoming chores and rooms; one Done button per chore; the chore's
  // full card (completion on another date, reschedule, history, details, checklist) in a focused sheet; room health
  // as room shortcuts; export, replay and filters in the module menu. Module customization decides the optional parts.
  const phone = useMemo(() => {
    if (!isPhone) return null;
    const byDue = (a: LifeRecord<ChorePayload>, b: LifeRecord<ChorePayload>) =>
      (freshnessById.get(a.id)?.effectiveDueDate ?? a.payload.nextDueDate ?? '9999').localeCompare(freshnessById.get(b.id)?.effectiveDueDate ?? b.payload.nextDueDate ?? '9999') || a.title.localeCompare(b.title);
    const status = (c: LifeRecord<ChorePayload>) => freshnessById.get(c.id)?.status;
    const overdue = filtered.filter(c => status(c) === 'overdue').sort(byDue);
    const dueToday = filtered.filter(c => status(c) === 'due_today').sort(byDue);
    const upcoming = filtered.filter(c => status(c) === 'due_soon' || status(c) === 'fresh').sort(byDue);
    const paused = filtered.filter(c => status(c) === 'paused');
    const broken = filtered.filter(c => !status(c));
    const rooms = new Map<string, Array<LifeRecord<ChorePayload>>>();
    for (const c of filtered) {
      const name = c.payload.room || 'General';
      rooms.set(name, [...(rooms.get(name) ?? []), c]);
    }
    return { overdue, dueToday, upcoming, paused, broken, rooms: [...rooms].sort(([a], [b]) => a.localeCompare(b)), byDue };
  }, [isPhone, filtered, freshnessById]);

  const renderPhoneChores = () => {
    const data = phone!;
    const detailChore = phoneDetailId ? chores.find(c => c.id === phoneDetailId) ?? null : null;
    const replaying = replayDate !== logicalToday;
    const dueCount = data.overdue.length + data.dueToday.length;
    const healthByRoom = new Map(roomHealth.map(rh => [rh.room, rh]));

    const row = (c: LifeRecord<ChorePayload>, showRoom = true) => {
      const state = freshnessById.get(c.id);
      const due = state?.effectiveDueDate ?? c.payload.nextDueDate;
      const dueText = !state ? <span className="danger">Schedule needs attention</span>
        : state.status === 'paused' ? 'Paused'
          : state.status === 'overdue' ? <span className="danger">Overdue since {phoneDayPhrase(due, replayDate)}</span>
            : state.status === 'due_today' ? <span className="danger">Due today</span>
              : `Due ${phoneDayPhrase(due, replayDate)}`;
      const facts: React.ReactNode[] = [
        dueText,
        formatChoreCadence(c.payload),
        showRoom ? c.payload.room : null,
        c.payload.snoozedUntil && c.payload.snoozedUntil > c.payload.nextDueDate ? 'Snoozed' : null,
        c.estimateMin ? `${c.estimateMin} min` : null,
        showChoreAnalytics && state ? `${state.freshnessPct}% fresh` : null,
        c.sharedWithAll ? 'Family' : null,
      ];
      return (
        <PhoneItemRow key={c.id} testId={`phone-chore-${c.id}`} title={c.title} facts={facts} important={c.isImportant}
          tone={state?.status === 'overdue' ? 'danger' : state?.status === 'due_today' ? 'warn' : 'default'}
          check={state && state.status !== 'paused' ? { done: false, variant: 'done', label: `Mark "${c.title}" done today`, onToggle: () => void completeChoreToday(c) } : undefined}
          onOpen={() => setPhoneDetailId(c.id)} openLabel={`Open ${c.title}`} />
      );
    };
    const roomChips = showChoreAnalytics && roomHealth.length > 0 && surface.visible('chores.section.roomHealth') ? (
      <div className="dp-pk-chips" role="group" aria-label="Room health" data-testid="chores-room-health">
        {roomHealth.map(rh => (
          <button key={rh.room} type="button" className="dp-pk-chip" aria-pressed={phoneSegment === 'rooms' && phoneRoom === rh.room}
            aria-label={`${rh.room}: ${rh.healthPct}% fresh, ${rh.overdueCount} overdue`}
            onClick={() => { setPhoneSegment('rooms'); setPhoneRoom(rh.room); setPhoneLimit(CHORE_PAGE_SIZE); }}>
            <strong>{rh.room}</strong>
            <span className={`dp-pk-meter${rh.healthPct < 40 ? ' danger' : rh.healthPct < 70 ? ' warn' : ''}`} aria-hidden="true"><span style={{ width: `${rh.healthPct}%` }} /></span>
            <small className={rh.overdueCount ? 'danger' : undefined}>{rh.overdueCount ? `${rh.overdueCount} overdue` : `${rh.healthPct}% fresh`}</small>
          </button>
        ))}
      </div>
    ) : null;

    let order: Array<LifeRecord<ChorePayload>> = [];
    let content: React.ReactNode;
    if (phoneSegment === 'due') {
      order = [...data.overdue, ...data.dueToday];
      content = order.length ? (
        <>
          {data.overdue.length > 0 && <PhoneSection title="Overdue" tone="danger" count={data.overdue.length}>{data.overdue.slice(0, phoneLimit).map(c => row(c))}</PhoneSection>}
          {data.overdue.length > phoneLimit && <button type="button" className="dp-btn" onClick={() => setPhoneLimit(n => n + CHORE_PAGE_SIZE)}>Show more ({data.overdue.length - phoneLimit})</button>}
          {data.dueToday.length > 0 && <PhoneSection title={replaying ? `Due ${phoneDayPhrase(replayDate, logicalToday)}` : 'Due today'} count={data.dueToday.length}>{data.dueToday.slice(0, phoneLimit).map(c => row(c))}</PhoneSection>}
          {data.dueToday.length > phoneLimit && <button type="button" className="dp-btn" onClick={() => setPhoneLimit(n => n + CHORE_PAGE_SIZE)}>Show more ({data.dueToday.length - phoneLimit})</button>}
        </>
      ) : (
        <PhoneEmpty title="Nothing due" detail={data.upcoming[0] ? `Next: ${data.upcoming[0].title}, ${phoneDayPhrase(freshnessById.get(data.upcoming[0].id)?.effectiveDueDate ?? data.upcoming[0].payload.nextDueDate, replayDate)}.` : 'Add a recurring chore with New chore.'}
          action={data.upcoming.length ? <button type="button" className="dp-btn dp-btn-sm" onClick={() => setPhoneSegment('upcoming')}>See upcoming</button> : undefined} />
      );
    } else if (phoneSegment === 'upcoming') {
      order = data.upcoming;
      const byDay = new Map<string, Array<LifeRecord<ChorePayload>>>();
      for (const c of data.upcoming.slice(0, phoneLimit)) {
        const day = freshnessById.get(c.id)?.effectiveDueDate ?? c.payload.nextDueDate;
        byDay.set(day, [...(byDay.get(day) ?? []), c]);
      }
      content = data.upcoming.length ? (
        <>
          {[...byDay].map(([day, list]) => <PhoneSection key={day} title={phoneDayLabel(day, replayDate)} count={list.length}>{list.map(c => row(c))}</PhoneSection>)}
          {data.upcoming.length > phoneLimit && <button type="button" className="dp-btn" onClick={() => setPhoneLimit(n => n + CHORE_PAGE_SIZE)}>Show more ({data.upcoming.length - phoneLimit})</button>}
        </>
      ) : <PhoneEmpty title="Nothing upcoming" detail="Chores that are not due yet appear here by day." />;
    } else if (phoneSegment === 'rooms') {
      const room = phoneRoom ? data.rooms.find(([name]) => name === phoneRoom) : undefined;
      if (room) {
        const [name, list] = room;
        const sorted = [...list].sort(data.byDue);
        const health = healthByRoom.get(name);
        order = sorted;
        content = (
          <>
            <div className="dp-pk-toolbar-row">
              <button type="button" className="dp-pk-back" onClick={() => setPhoneRoom(null)}><ChevronLeft size={18} aria-hidden="true" /> All rooms</button>
              {showChoreAnalytics && (
                <button type="button" className="dp-btn dp-btn-sm" style={{ marginInlineStart: 'auto' }} aria-label={`Rename room ${name}`}
                  onClick={() => { setRenamingRoomName(name); setRenameDraft(name); setRenameError(null); }}>
                  <Pencil size={14} aria-hidden="true" /> Rename
                </button>
              )}
            </div>
            {renamingRoomName === name && (
              <form className="dp-card dp-stack" style={{ padding: 12, gap: 8 }} onSubmit={event => { event.preventDefault(); void handleRenameRoomCard(name); }}>
                <TextInput label={`New name for ${name}`} value={renameDraft} error={renameError} placeholder="New room name"
                  onChange={v => { setRenameDraft(v); setRenameError(null); }} onCommit={() => undefined} />
                <div className="dp-row" style={{ gap: 6 }}>
                  <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm">Save name</button>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setRenamingRoomName(null); setRenameError(null); }}>Cancel</button>
                </div>
              </form>
            )}
            <PhoneSection title={name} count={sorted.length}
              action={health && showChoreAnalytics ? <span className="dp-muted" style={{ fontSize: '0.8rem' }}>{health.healthPct}% fresh</span> : undefined}>
              {sorted.slice(0, phoneLimit).map(c => row(c, false))}
            </PhoneSection>
            {sorted.length > phoneLimit && <button type="button" className="dp-btn" onClick={() => setPhoneLimit(n => n + CHORE_PAGE_SIZE)}>Show more ({sorted.length - phoneLimit})</button>}
          </>
        );
      } else {
        content = data.rooms.length ? (
          <PhoneSection title="Rooms" count={data.rooms.length}>
            {data.rooms.map(([name, list]) => {
              const health = healthByRoom.get(name);
              const overdue = list.filter(c => freshnessById.get(c.id)?.status === 'overdue').length;
              const today = list.filter(c => freshnessById.get(c.id)?.status === 'due_today').length;
              return (
                <PhoneItemRow key={name} title={name} openLabel={`Open ${name}`} onOpen={() => { setPhoneRoom(name); setPhoneLimit(CHORE_PAGE_SIZE); }}
                  tone={overdue ? 'danger' : today ? 'warn' : 'default'}
                  facts={[
                    overdue ? <span className="danger">{overdue} overdue</span> : null,
                    today ? `${today} due today` : null,
                    `${list.length} chore${list.length === 1 ? '' : 's'}`,
                    health && showChoreAnalytics ? `${health.healthPct}% fresh` : null,
                  ]} />
              );
            })}
          </PhoneSection>
        ) : <PhoneEmpty title="No rooms yet" detail="Rooms appear when a chore is added to one." />;
      }
    } else {
      order = filtered;
      content = filtered.length ? (
        <>
          <PhoneSection title="All chores" count={filtered.length}>{filtered.slice(0, phoneLimit).map(c => row(c))}</PhoneSection>
          {filtered.length > phoneLimit && <button type="button" className="dp-btn" onClick={() => setPhoneLimit(n => n + CHORE_PAGE_SIZE)}>Show more ({filtered.length - phoneLimit})</button>}
        </>
      ) : <PhoneEmpty title={chores.length ? 'No chores match these filters' : 'No chores yet'} detail={chores.length ? 'Change Sort & filter in the menu.' : 'Add a recurring chore with New chore.'} />;
    }
    if (data.broken.length && phoneSegment === 'due') {
      content = <>{content}<PhoneSection title="Needs attention" tone="danger" count={data.broken.length}>{data.broken.map(c => row(c))}</PhoneSection></>;
    }

    const toggleSearch = () => {
      if (phoneSearchOpen || choreSearch) {
        setPhoneSearchOpen(false);
        setChoreSearch('');
      } else setPhoneSearchOpen(true);
    };
    const handlers: Record<string, SurfaceHandler | undefined> = {
      'chores.action.create': { icon: <Plus size={18} />, onSelect: () => setAddOpen(true) },
      'chores.action.search': { icon: <Search size={18} />, label: phoneSearchOpen || choreSearch ? 'Close search' : 'Search chores', onSelect: toggleSearch },
      'chores.action.replayDate': showChoreAnalytics ? {
        icon: <History size={18} />, label: replayOverride ? `Replaying ${phoneDayLabel(replayDate, logicalToday)}` : 'Replay another date',
        description: 'See how fresh every chore and room was on another date', onSelect: () => setReplaySheetOpen(true),
      } : undefined,
      'chores.action.export': showChoreAnalytics ? { icon: <Download size={18} />, description: 'Download every chore and its schedule', onSelect: handleExportCsv } : undefined,
    };
    const headerParts = surface.partsIn('header').filter(element => handlers[element.id]);
    const menu = [
      ...menuEntriesFor(surface, handlers),
      ...(showChoreAnalytics ? [{ id: 'chores.sortFilter', label: 'Sort & filter', description: `Showing ${filtered.length} of ${chores.length}`, icon: <SlidersHorizontal size={18} />, onSelect: () => setPhoneFiltersOpen(true) }] : []),
      'separator' as const,
      ...settingsEntry.actions,
      ...(settingsEntry.layoutAction ? [settingsEntry.layoutAction] : []),
    ];
    const status = (
      <span data-testid="chores-phone-summary">
        {replaying && <><strong>{phoneDayLabel(replayDate, logicalToday)}</strong> · </>}
        {data.overdue.length > 0 && <><span className="danger">{data.overdue.length} overdue</span> · </>}
        <strong>{data.dueToday.length}</strong> due {replaying ? 'that day' : 'today'}
        {showChoreAnalytics && surface.visible('chores.section.analytics') && punctuality.onTimePct !== null && <> · {punctuality.onTimePct}% on time</>}
      </span>
    );
    const createPlacement = surface.placement('chores.action.create');

    return (
      <div className="dp-pk-screen" data-testid="chores-phone" data-density={surface.density}>
        <PhoneToolbar title="Chores" status={status} menu={menu} menuTitle="Chores"
          actions={headerParts.map(element => {
            const handler = handlers[element.id]!;
            if (element.id === 'chores.action.search') return <PhoneSearchButton key={element.id} label="Search chores" open={phoneSearchOpen || Boolean(choreSearch)} onToggle={toggleSearch} />;
            return <PhoneToolbarButton key={element.id} label={handler.label ?? element.label} icon={handler.icon} onClick={handler.onSelect}
              action={element.id === 'chores.action.create' ? 'chores.create' : undefined} />;
          })}>
          {(phoneSearchOpen || choreSearch) && (
            <PhoneSearchField label="Search chores" placeholder="Search chores, rooms, supplies…" value={choreSearch}
              onChange={setChoreSearch} onClose={() => { setPhoneSearchOpen(false); setChoreSearch(''); }} />
          )}
          <SegmentedTabs className="dp-pk-segments" label="Chore lists" value={phoneSegment}
            onChange={next => { setPhoneSegment(next); setPhoneRoom(null); setPhoneLimit(CHORE_PAGE_SIZE); }}
            tabs={[
              { id: 'due', label: 'Due', badge: dueCount || undefined },
              { id: 'upcoming', label: 'Upcoming', badge: data.upcoming.length || undefined },
              { id: 'rooms', label: 'Rooms', badge: data.rooms.length || undefined },
              { id: 'all', label: 'All' },
            ]} />
        </PhoneToolbar>
        {phoneSegment !== 'rooms' && roomChips}
        {showChoreAnalytics && surface.visible('chores.section.filters') && (
          <PhoneDisclosure phone label="Sort & filter" summary={`Showing ${filtered.length} of ${chores.length}`}>{renderChoreFilters(false)}</PhoneDisclosure>
        )}
        {content}

        {createPlacement === 'fab' && <PhoneFab label="New chore" showLabel action="chores.create" onClick={() => setAddOpen(true)} />}
        {createPlacement === 'overflowMenu' && <SurfaceActionProxy action="chores.create" label="New chore" onRun={() => setAddOpen(true)} />}
        {addChoreForm}
        <PhoneDetailSheet open={Boolean(detailChore)} title={detailChore?.title ?? 'Chore'} onClose={() => { setPhoneDetailId(null); setEditingTitleId(null); }}>
          {detailChore && renderChoreCard(detailChore)}
        </PhoneDetailSheet>
        <ModalDialog open={phoneFiltersOpen} sheet title="Sort & filter chores" onClose={() => setPhoneFiltersOpen(false)}
          footer={<button type="button" className="dp-btn dp-btn-primary" onClick={() => setPhoneFiltersOpen(false)}>Done</button>}>
          {renderChoreFilters(false)}
        </ModalDialog>
        <ModalDialog open={replaySheetOpen} sheet title="Replay another date" onClose={() => setReplaySheetOpen(false)}
          footer={<>
            {replayOverride && <button type="button" className="dp-btn" onClick={() => { setReplayOverride(null); setReplaySheetOpen(false); }}>Back to {activeDate === logicalToday ? 'today' : 'the viewed date'}</button>}
            <button type="button" className="dp-btn dp-btn-primary" onClick={() => setReplaySheetOpen(false)}>Done</button>
          </>}>
          <p className="dp-muted" style={{ margin: 0 }}>Chores, rooms and freshness are shown as they were on this date. Nothing is changed.</p>
          <label className="dp-chore-field">
            <span>Date</span>
            <input type="date" className="dp-input" value={replayDate} onChange={event => setReplayOverride(isValidIsoDate(event.target.value) ? event.target.value : null)} />
          </label>
        </ModalDialog>
      </div>
    );
  };

  if (isPhone && phone) return renderPhoneChores();

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>{simpleMode ? 'Chores' : 'Completion-Based Chores & Room Health'}</h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            {simpleMode
              ? 'Compact checklist with chore name, due date, and one-tap completion.'
              : (
                <>
                  Completing a chore late recalculates the next due date from your actual completion date.
                  {punctuality.onTimePct !== null && (
                    <>
                      {' '}· Overall On-Time Rate: <strong>{punctuality.onTimePct}%</strong> ({punctuality.onTimeCount}/{punctuality.totalTracked} completed on time)
                    </>
                  )}
                </>
              )}
          </p>
        </div>
        {showChoreAnalytics && (
        <div className="dp-row">
          <label className="dp-row" style={{ fontSize: '0.82rem' }}>
            <span className="dp-muted">Historical Replay Date:</span>
            <input
              type="date"
              className="dp-input"
              style={{ width: 'auto', padding: '4px 8px' }}
              value={replayDate}
              onChange={(e) => setReplayOverride(isValidIsoDate(e.target.value) ? e.target.value : null)}
            />
          </label>
          {replayOverride && (
            <button type="button" className="dp-btn dp-btn-sm" onClick={() => setReplayOverride(null)}>
              Back to {activeDate === logicalToday ? 'today' : 'viewed date'}
            </button>
          )}
          <button type="button" className="dp-btn dp-btn-sm" onClick={handleExportCsv}>
            <Download size={14} /> CSV
          </button>
        </div>
        )}
      </div>

      {/* In-Tab Chore Reminder & Display Settings Drawer */}
      <ModuleSettingsAccess module="chores" />

      {/* Room Health & Freshness Decay Bars (Advanced Mode) */}
      {showChoreAnalytics && roomHealth.length > 0 && (
        <PhoneDisclosure phone={isPhone} label="Room Health"
          summary={`${roomHealth.length} room${roomHealth.length === 1 ? '' : 's'} · ${roomHealth.reduce((n, rh) => n + rh.overdueCount, 0)} overdue`}>
        <div className="dp-grid-3">
          {roomHealth.map((rh) => (
            <div key={rh.room} className="dp-card dp-stack" style={{ padding: 12, gap: 6 }}>
              <div className="dp-between" style={{ gap: 6 }}>
                <strong>{rh.room}</strong>
                <div className="dp-row" style={{ gap: 6 }}>
                  <span className="dp-pill">{rh.healthPct}% fresh</span>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    aria-label={`Rename room ${rh.room}`}
                    onClick={() => {
                      setRenamingRoomName(renamingRoomName === rh.room ? null : rh.room);
                      setRenameDraft(rh.room);
                      setRenameError(null);
                    }}
                  >
                    <Pencil size={12} aria-hidden="true" /> Rename
                  </button>
                </div>
              </div>
              {renamingRoomName === rh.room && (
                <div className="dp-stack" style={{ gap: 6 }}>
                  <TextInput
                    label={`New name for ${rh.room}`}
                    hideLabel
                    value={renameDraft}
                    error={renameError}
                    placeholder="New room name"
                    onChange={(v) => { setRenameDraft(v); setRenameError(null); }}
                    onCommit={() => undefined}
                  />
                  <div className="dp-row" style={{ gap: 6 }}>
                    <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void handleRenameRoomCard(rh.room)}>
                      Save name
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setRenamingRoomName(null); setRenameError(null); }}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <div className="dp-progress-track">
                <div
                  className="dp-progress-fill"
                  style={{
                    width: `${rh.healthPct}%`,
                    background: rh.healthPct < 40 ? 'var(--dp-danger)' : rh.healthPct < 70 ? 'var(--dp-warn)' : 'var(--dp-ok)',
                  }}
                />
              </div>
              <span className="dp-muted" style={{ fontSize: '0.78rem' }}>
                {rh.overdueCount} overdue · {rh.dueTodayCount} due today · {rh.total} total
              </span>
            </div>
          ))}
        </div>
        </PhoneDisclosure>
      )}

      {/* Add Chore Form. Prompt 2.2 (PHONE-02): on a phone it opens from the New chore button as a sheet with Cancel and
          Add always in reach; the form, its validation and handleAdd are the same in every mode. */}
      {addChoreForm}

      {/* Easy Sort & Filter Bar */}
      {showChoreAnalytics ? (
      <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filtered.length} of ${chores.length}`}>
        {renderChoreFilters(true)}
      </PhoneDisclosure>
      ) : (
        <div className="dp-row" style={{ gap: 6 }}>
          <input
            type="search"
            className="dp-input"
            style={{ flex: 1 }}
            placeholder="Search chores…"
            value={choreSearch}
            onChange={(e) => setChoreSearch(e.target.value)}
          />
          <button type="button" className={`dp-btn dp-btn-sm ${dueFilter === 'all' ? 'dp-btn-primary' : ''}`} onClick={() => setDueFilter('all')}>All</button>
          <button type="button" className={`dp-btn dp-btn-sm ${dueFilter === 'due_today' ? 'dp-btn-primary' : ''}`} onClick={() => setDueFilter('due_today')}>Due</button>
        </div>
      )}

      {/* Chores List */}
      <div className="dp-stack">
        {/* Prompt 2.0 (KI-114-2): one chore that fails to render is replaced by a notice; the list stays usable. */}
        {filtered.slice(0, visibleCount).map((c) => renderChoreCard(c))}
        {filtered.length > visibleCount && (
          <button type="button" className="dp-btn" onClick={() => setVisibleCount((n) => n + CHORE_PAGE_SIZE * 2)}>
            Show more chores ({(filtered.length - visibleCount).toLocaleString()} not shown)
          </button>
        )}
        {filtered.length === 0 && (
          <div className="dp-empty">
            <strong>No chores match these filters</strong>
            <span className="dp-muted">Add a recurring chore above or reset filters to view all rooms.</span>
          </div>
        )}
      </div>
    </div>
  );
};
