import { useViewFormGuard, useViewActionGuard, useMinuteClock } from '../../components/Common/viewSafety';
import { diffDaysIso, getZonedClockParts, shiftCalendarMonth } from '../../core/temporal';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Copy,
  Download,
  List,
  Plus,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { hasAdvancedFeature, isSimpleMode } from '../../core/interfaceMode';
import { useModuleCapabilitySettings } from '../../core/layout/modulePresentation';
import { usePhoneMode } from '../../components/Common/PhoneLayout';
import {
  addDaysIso,
  COMMON_TIMEZONES,
  convertEventTimeZone,
  formatDateLocalized,
  formatTimeDisplay,
  shiftZonedEventByMinutes,
  validateZonedEventTime,
} from '../../core/temporal';
import { expandRecurrenceDates, previewNextOccurrences } from '../../core/recurrence';
import {
  applyRecurringEventDelete,
  applyRecurringEventEdit,
  completeActionAtomically,
  layoutDayEvents,
  minutesToTime,
  scheduleActionOnCalendar,
  timeToMinutes,
  type OverlapMode,
  type RecurringEditScope,
  type RecurringEventPatch,
} from '../../core/planActions';
import { exportEventsToIcs, parseIcsCalendar } from '../../core/ics';
import { triggerBrowserDownload } from '../../core/backup';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { ConfirmSheet, SegmentedTabs } from '../../components/Common/Mobile';
import { IntegerInput, PercentageInput } from '../../components/Common/Fields';
import { PeriodNavToolbar } from '../../components/Common/PeriodNavToolbar';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import { TabSettingsDrawer } from '../../components/Common/TabSettingsDrawer';
import { DecorCanvasOverlay } from '../../components/Decor/DecorCanvas';
import { ListeningStatsSummary } from '../../components/Common/MusicWidget';
import { computeDaySnapshot, eventDurationMinutes, expandEventDatesInRange, getMonthCalendarGrid } from '../../core/periodSpreads';
import { createIndependentDailyNote } from '../../core/dailyNotes';
import { ALARM_RINGTONES, audioEngine } from '../../core/audio';
import { createId, DEFAULT_MUSIC_CONFIG } from '../../core/db';
import type { CalendarEventPayload, CalendarLayerDef, CalendarViewPrefs, LifeRecord, RecurrenceRule } from '../../core/types';

const EVENT_TEMPLATES = [
  { name: 'Work Meeting', emoji: '💼', category: 'Work', duration: 45, color: '#3b6ea5', style: 'soft' as const },
  { name: 'Focus Block', emoji: '🧠', category: 'Focus', duration: 90, color: '#4f7a65', style: 'filled' as const },
  { name: 'Appointment', emoji: '🏥', category: 'Health & Medical', duration: 60, color: '#a84f48', style: 'soft' as const },
  { name: 'Family Visit', emoji: '🏡', category: 'Family', duration: 120, color: '#c96f53', style: 'soft' as const },
  { name: 'Workout', emoji: '🏋️', category: 'Health & Medical', duration: 45, color: '#6b5ca5', style: 'filled' as const },
  { name: 'Birthday', emoji: '🎂', category: 'Social & Fun', duration: 60, color: '#b47438', style: 'outline' as const },
];

const ZOOM_STEPS = [1, 2, 5, 10, 15, 20, 30, 45, 60, 120, 180, 240] as const;

function isoWeekNumber(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function computePxPerHour(intervalMin: number): number {
  if (intervalMin <= 1) return 720;
  if (intervalMin <= 2) return 420;
  if (intervalMin <= 5) return 216;
  if (intervalMin <= 10) return 144;
  if (intervalMin <= 15) return 96;
  if (intervalMin <= 20) return 78;
  if (intervalMin <= 30) return 60;
  if (intervalMin <= 45) return 48;
  if (intervalMin <= 60) return 40;
  if (intervalMin <= 120) return 26;
  if (intervalMin <= 180) return 20;
  return 16; // 4-hour macro view!
}

export const FlowCalendarView: React.FC = () => {
  const {
    settings,
    patchSettings,
    records,
    activeDate,
    setActiveDate,
    logicalToday,
    pushToast,
    selectedEventId,
    setSelectedEventId,
    openPeriodSpread,
    setActiveView,
    calendarUiState,
    setCalendarUiState,
    setSelectedNoteId,
  } = useApp();
  const isPhone = usePhoneMode();
  const guardForm = useViewFormGuard(message => pushToast(message, { tone: 'warn' }));
  // Prompt 2.4: the module's own presentation decides Simple or full capability here.
  const capabilitySettings = useModuleCapabilitySettings();
  const simpleMode = isSimpleMode(capabilitySettings);
  const showAdvancedCalendar = hasAdvancedFeature(capabilitySettings, 'advanced_calendar_tools');
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));

  const calPrefs: CalendarViewPrefs = settings.calendarPrefs ?? {
    intervalMin: 15,
    majorGridIntervalMin: 60,
    showMajorGrid: true,
    showMinorGrid: true,
    gridThicknessPx: 1,
    majorLineColor: '#b7a995',
    minorLineColor: '#dfd5c6',
    gridOpacity: 0.75,
    gridLineStyle: 'solid',
    timeLabelEveryMin: 60,
    adaptiveText: true,
    minFontPx: 10,
    maxFontPx: 14,
    visibleStartHour: 0,
    visibleEndHour: 24,
    overlapPolicy: 'side_by_side',
    dayMinWidthPx: 145,
    verticalScrollMode: 'full_page',
    horizontalScrollMode: 'scroll',
    compactHeader: false,
    defaultEventDurationMin: 60,
    showWeekNumbers: false,
    showTaskPills: true,
    showChorePills: true,
  };
  const verticalScrollMode = calPrefs.verticalScrollMode ?? 'full_page';
  const horizontalScrollMode = calPrefs.horizontalScrollMode ?? 'scroll';
  const [smallScreen, setSmallScreen] = useState(() => window.matchMedia?.('(max-width: 640px)').matches ?? false);
  const [mobileControls, setMobileControls] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 640px)');
    const update = () => setSmallScreen(Boolean(query?.matches));
    query?.addEventListener?.('change', update);
    return () => query?.removeEventListener?.('change', update);
  }, []);
  const compactHeader = smallScreen || isPhone ? !mobileControls : Boolean(calPrefs.compactHeader);
  const defaultEventDurationMin = calPrefs.defaultEventDurationMin ?? 60;
  const showWeekNumbers = Boolean(calPrefs.showWeekNumbers);
  const showTaskPills = calPrefs.showTaskPills !== false;
  const showChorePills = calPrefs.showChorePills !== false;
  const calendars: CalendarLayerDef[] = settings.calendars ?? [
    { id: 'cal_personal', name: 'Personal', emoji: '🌿', color: '#4f7a65', visible: true },
    { id: 'cal_work', name: 'Work', emoji: '💼', color: '#3b6ea5', visible: true },
    { id: 'cal_lab', name: 'Laboratory', emoji: '🧪', color: '#2f7a78', visible: true },
    { id: 'cal_family', name: 'Family', emoji: '🏡', color: '#c96f53', visible: true },
    { id: 'cal_tasks', name: 'Tasks & Chores', emoji: '✅', color: '#a97434', visible: true },
  ];

  const updateCalPrefs = (patch: Partial<CalendarViewPrefs>) => {
    void patchSettings({ calendarPrefs: { ...calPrefs, ...patch } });
  };
  const setCompactHeader = (compact: boolean) => {
    if (smallScreen || isPhone) setMobileControls(!compact);
    else updateCalPrefs({ compactHeader: compact });
  };

  // Preserved Range, view mode (Timeline / Agenda / Month), positioning, zoom & filter/sort state
  const calendarMode = calendarUiState.mode;
  const setCalendarMode = (next: 'timeline' | 'agenda' | 'month') =>
    setCalendarUiState((prev) => ({ ...prev, mode: next }));
  const rangeDays = calendarUiState.rangeDays;
  const setRangeDays = (next: number) =>
    setCalendarUiState((prev) => ({ ...prev, rangeDays: next }));
  const positionMode = calendarUiState.positionMode;
  const setPositionMode = (next: 'ahead' | 'around' | 'before') =>
    setCalendarUiState((prev) => ({ ...prev, positionMode: next }));
  const gridStepMin = Math.max(1, Math.min(240, calPrefs.intervalMin || 15));
  const setGridStepMin = (next: number) => updateCalPrefs({ intervalMin: Math.max(1, Math.min(240, next)) });
  const [overlapMode, setOverlapMode] = useState<OverlapMode>('equal_split');
  const [showDualTz, setShowDualTz] = useState(false);
  const [showCalDecor, setShowCalDecor] = useState(false);
  const [previewDateIso, setPreviewDateIso] = useState<string | null>(null);
  const [dateContextMenu, setDateContextMenu] = useState<{ dateIso: string; x: number; y: number } | null>(null);
  const dateLongPressRef = useRef<number | null>(null);
  const [newCalName, setNewCalName] = useState('');
  const [newCalEmoji, setNewCalEmoji] = useState('📆');
  const [newCalColor, setNewCalColor] = useState('#6b5ca5');
  const [selectedCalId, setSelectedCalId] = useState('cal_personal');
  const [conflictOpen, setConflictOpen] = useState(false);
  const [icsFeedUrl, setIcsFeedUrl] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Calendar Search, Category/Chip Filter & Sort (persisted in AppContext across tab switches)
  const calSearch = calendarUiState.search;
  const setCalSearch = (next: string) => setCalendarUiState((prev) => ({ ...prev, search: next }));
  const calCategoryFilter = calendarUiState.categoryFilter;
  const setCalCategoryFilter = (next: string) => setCalendarUiState((prev) => ({ ...prev, categoryFilter: next }));
  const calChipFilter = calendarUiState.chipFilter;
  const setCalChipFilter = (next: 'all' | 'upcoming' | 'shared' | 'important' | 'recurring') =>
    setCalendarUiState((prev) => ({ ...prev, chipFilter: next }));
  const [calSortBy, setCalSortBy] = useState<'date' | 'title' | 'category' | 'duration'>('date');
  const [calSortDir, setCalSortDir] = useState<'asc' | 'desc'>('asc');

  const handleDateSelect = (dateIso: string) => {
    setActiveDate(dateIso);
    if (settings.calendarDateClickAction === 'preview') {
      setPreviewDateIso(dateIso);
    } else {
      openPeriodSpread('day', dateIso);
    }
  };

  // Focused Event Detail sheet in Phone Mode (Prompt 2.1 Checkpoint G)
  const [focusedEvent, setFocusedEvent] = useState<{ ev: LifeRecord<CalendarEventPayload>; occDate: string } | null>(null);

  // Event Editor state (Progressive Disclosure — Section 08.01)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOccDate, setEditingOccDate] = useState<string>(activeDate);
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(activeDate);
  const [endDate, setEndDate] = useState(activeDate);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [color, setColor] = useState('#a97434');
  const [category, setCategory] = useState('Personal');
  const [allDay, setAllDay] = useState(false);
  const [floating, setFloating] = useState(false);
  const [timeZone, setTimeZone] = useState(settings.defaultTimeZone);
  const [style, setStyle] = useState<'soft' | 'filled' | 'outline'>('soft');
  const [emoji, setEmoji] = useState('📌');
  const [eventStatus, setEventStatus] = useState<'confirmed' | 'tentative' | 'canceled'>('confirmed');
  const [importance, setImportance] = useState<'normal' | 'must_do' | 'optional'>('normal');
  const [location, setLocation] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [prepMin, setPrepMin] = useState(0);
  const [travelMin, setTravelMin] = useState(0);
  const [decompressMin, setDecompressMin] = useState(0);
  const [recurFreq, setRecurFreq] = useState<'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'>('none');
  const [recurInterval, setRecurInterval] = useState(1);
  const [recurWeekdays, setRecurWeekdays] = useState<number[]>([1, 3, 5]);
  const [recurSkipWeekends, setRecurSkipWeekends] = useState(false);
  const [recurUntil, setRecurUntil] = useState('');
  const [reminderLeadMin, setReminderLeadMin] = useState<number>(settings.notificationPrefs.eventLeadMinutes);
  const [evNotifyEnabled, setEvNotifyEnabled] = useState<boolean>(true);
  const [evCustomSound, setEvCustomSound] = useState<string>('default');
  const [evCustomVolume, setEvCustomVolume] = useState<string>(''); // '' = default global volume
  const [sharedWithAll, setSharedWithAll] = useState(false);
  const [sharedWithProfileIds, setSharedWithProfileIds] = useState<string[]>([]);
  const [isImportant, setIsImportant] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState('🏷️');
  const [showAddCat, setShowAddCat] = useState(false);

  // Recurring Scope Prompt Modal (Section 08.03)
  const [pendingScopeEdit, setPendingScopeEdit] = useState<{
    masterId: string;
    occDate: string;
    mode: 'edit' | 'delete';
    patch?: RecurringEventPatch;
  } | null>(null);

  // Live drag-to-resize state for timed events (R-0007)
  const [resizingPreview, setResizingPreview] = useState<{ eventId: string; occDate: string; endMin: number } | null>(null);
  const nowClock = useMinuteClock();
  const longPressFiredRef = useRef(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const icsInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const resizeCleanup = useRef<(() => void) | null>(null);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && calendarUiState.scrollTop > 0) {
      scroller.scrollTop = calendarUiState.scrollTop;
    }
    return () => {
      resizeCleanup.current?.();
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (dateLongPressRef.current !== null) window.clearTimeout(dateLongPressRef.current);
    };
  }, []);

  const events = useMemo(
    () => records.filter((r) => r.type === 'event') as Array<LifeRecord<CalendarEventPayload>>,
    [records]
  );

  const visibleCalendarIds = useMemo(
    () => new Set(calendars.filter((c) => c.visible).map((c) => c.id)),
    [calendars]
  );

  const filteredEvents = useMemo(() => {
    const q = calSearch.trim().toLowerCase();
    return events.filter((ev) => {
      if (ev.payload.calendarId && calendars.some(c => c.id === ev.payload.calendarId) && !visibleCalendarIds.has(ev.payload.calendarId)) {
        return false;
      }
      if (calCategoryFilter !== 'all' && (ev.category || 'Personal') !== calCategoryFilter) return false;
      if (calChipFilter === 'upcoming' && ev.payload.startDate < logicalToday && !ev.recurrence) return false;
      if (calChipFilter === 'shared' && !ev.sharedWithAll && !(ev.sharedWithProfileIds?.length)) return false;
      if (calChipFilter === 'important' && !ev.isImportant && ev.payload.importance !== 'must_do') return false;
      if (calChipFilter === 'recurring' && !ev.recurrence) return false;
      if (q) {
        const hay = `${ev.title} ${ev.category ?? ''} ${ev.payload.location ?? ''} ${ev.payload.notes ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, calSearch, calCategoryFilter, calChipFilter, logicalToday, visibleCalendarIds, calendars]);

  const unscheduledActions = useMemo(
    () => records.filter((r) => (r.type === 'task' || r.type === 'chore') && r.status === 'active').slice(0, 10),
    [records]
  );

  // Compute day columns (up to 62 days)
  const dayColumns = useMemo(() => {
    const clamped = Math.max(1, Math.min(62, rangeDays));
    const offsetStart =
      positionMode === 'ahead' ? 0 : positionMode === 'before' ? -(clamped - 1) : -Math.floor(clamped / 2);
    return Array.from({ length: clamped }, (_, i) => addDaysIso(activeDate, offsetStart + i));
  }, [activeDate, rangeDays, positionMode]);

  const rangeStart = dayColumns[0];
  const rangeEnd = dayColumns[dayColumns.length - 1];

  // Expand recurring & multi-day filtered events across visible range
  const eventsByDay = useMemo<ReturnType<typeof expandEventDatesInRange>>(() => calendarMode === 'timeline'
    ? expandEventDatesInRange(filteredEvents, rangeStart, rangeEnd) : new Map(),
  [calendarMode, filteredEvents, rangeStart, rangeEnd]);

  // Month Grid cells for Month view (42-day 6x7 grid centered on activeDate's month)
  const monthGridDays = useMemo(() => calendarMode === 'month'
    ? getMonthCalendarGrid(activeDate, settings.weekStartsOn).cells : [], [calendarMode, activeDate, settings.weekStartsOn]);

  const monthEventsByDay = useMemo(() => {
    const map = new Map<string, Array<LifeRecord<CalendarEventPayload>>>();
    if (calendarMode !== 'month') return map;
    const mStart = monthGridDays[0].iso;
    const mEnd = monthGridDays[monthGridDays.length - 1].iso;
    for (const [day, entries] of expandEventDatesInRange(filteredEvents, mStart, mEnd)) {
      map.set(day, [...new Map(entries.map(entry => [entry.event.id, entry.event])).values()]);
    }
    return map;
  }, [calendarMode, monthGridDays, filteredEvents]);

  // Sorted Agenda occurrences across a 90-day lookahead window (or all filtered events)
  const agendaOccurrences = useMemo(() => {
    const list: Array<{ event: LifeRecord<CalendarEventPayload>; occurrenceDate: string; durationMin: number }> = [];
    if (calendarMode !== 'agenda') return list;
    const aStart = addDaysIso(activeDate, -14);
    const aEnd = addDaysIso(activeDate, 90);
    for (const ev of filteredEvents) {
      const dur = eventDurationMinutes(ev.payload);
      if (ev.recurrence) {
        const occ = expandRecurrenceDates(ev.payload.startDate, ev.recurrence, { rangeStart: aStart, rangeEnd: aEnd });
        for (const d of occ) list.push({ event: ev, occurrenceDate: d, durationMin: dur });
      } else {
        list.push({ event: ev, occurrenceDate: ev.payload.startDate, durationMin: dur });
      }
    }
    const dir = calSortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      if (calSortBy === 'title') return a.event.title.localeCompare(b.event.title) * dir;
      if (calSortBy === 'category') return (a.event.category || 'Personal').localeCompare(b.event.category || 'Personal') * dir;
      if (calSortBy === 'duration') return (a.durationMin - b.durationMin) * dir;
      const cmpD = a.occurrenceDate.localeCompare(b.occurrenceDate);
      if (cmpD !== 0) return cmpD * dir;
      return (a.event.payload.startTime || '00:00').localeCompare(b.event.payload.startTime || '00:00') * dir;
    });
  }, [calendarMode, filteredEvents, activeDate, calSortBy, calSortDir]);

  const dayLayouts = useMemo(() => {
    const out = new Map<string, ReturnType<typeof layoutDayEvents>>();
    for (const d of dayColumns) {
      out.set(d, layoutDayEvents(eventsByDay.get(d) ?? [], overlapMode, d));
    }
    return out;
  }, [dayColumns, eventsByDay, overlapMode]);

  const allConflicts = useMemo(
    () => Array.from(dayLayouts.values()).flatMap((l) => l.conflicts),
    [dayLayouts]
  );

  // Visible hours window & pixels-per-hour zoom scaling (1m to 4h + custom intervals!)
  const visibleStartHour = Math.max(0, Math.min(23, calPrefs.visibleStartHour ?? 0));
  const visibleEndHour = Math.max(visibleStartHour + 1, Math.min(24, calPrefs.visibleEndHour ?? 24));
  const visibleHours = visibleEndHour - visibleStartHour;
  const visibleStartMin = visibleStartHour * 60;
  const visibleTotalMin = visibleHours * 60;
  const pxPerHour = computePxPerHour(gridStepMin);
  const totalGridHeight = visibleHours * pxPerHour;
  const adaptiveFontPx = calPrefs.adaptiveText
    ? Math.max(
        calPrefs.minFontPx ?? 10,
        Math.min(calPrefs.maxFontPx ?? 14, Math.round(9 + Math.min(5, pxPerHour / 26)))
      )
    : 12;

  const changeZoom = (dir: -1 | 1) => {
    const nearestIdx = ZOOM_STEPS.reduce(
      (best, val, i) => (Math.abs(val - gridStepMin) < Math.abs(ZOOM_STEPS[best] - gridStepMin) ? i : best),
      0
    );
    const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, nearestIdx + dir));
    if (nextIdx === nearestIdx && ZOOM_STEPS[nearestIdx] === gridStepMin) return;
    const scroller = scrollRef.current;
    const anchorRatio = scroller ? scroller.scrollTop / Math.max(1, totalGridHeight) : 0;
    const nextStep = ZOOM_STEPS[nextIdx];
    setGridStepMin(nextStep);
    requestAnimationFrame(() => {
      if (scroller) {
        const nextPx = computePxPerHour(nextStep);
        scroller.scrollTop = anchorRatio * visibleHours * nextPx;
      }
    });
  };

  const openNewEvent = (dateIso: string, timeStr = '09:00') => {
    const startMin = timeToMinutes(timeStr);
    const endTotal = startMin + Math.max(15, Math.min(480, defaultEventDurationMin));
    const endIso = endTotal >= 1440 ? addDaysIso(dateIso, 1) : dateIso;
    const endClock = minutesToTime(endTotal % 1440);
    setEditingId(null);
    setEditingOccDate(dateIso);
    setTitle('');
    setStartDate(dateIso);
    setEndDate(endIso);
    setStartTime(timeStr);
    setEndTime(endClock);
    setSelectedCalId(calendars.find((c) => c.visible)?.id || 'cal_personal');
    setColor('#a97434');
    setCategory('Personal');
    setAllDay(false);
    setFloating(false);
    setTimeZone(settings.defaultTimeZone);
    setStyle('soft');
    setEmoji('📌');
    setEventStatus('confirmed');
    setImportance('normal');
    setLocation('');
    setUrl('');
    setNotes('');
    setPrepMin(0);
    setTravelMin(0);
    setDecompressMin(0);
    setRecurFreq('none');
    setRecurInterval(1);
    setRecurSkipWeekends(false);
    setRecurUntil('');
    setReminderLeadMin(settings.notificationPrefs.eventLeadMinutes);
    setEvNotifyEnabled(true);
    setEvCustomSound('default');
    setEvCustomVolume('');
    setSharedWithAll(false);
    setSharedWithProfileIds([]);
    setIsImportant(false);
    setShowAddCat(false);
    setEditorOpen(true);
  };

  const openEventFocus = (ev: LifeRecord<CalendarEventPayload>, occDate: string) => {
    if (isPhone) {
      setFocusedEvent({ ev, occDate });
      return;
    }
    openEditEvent(ev, occDate);
  };

  const openEditEvent = (ev: LifeRecord<CalendarEventPayload>, occDate: string) => {
    const spanDays = Math.max(0, diffDaysIso(ev.payload.startDate, ev.payload.endDate || ev.payload.startDate));
    const effectiveStart = ev.recurrence ? occDate : ev.payload.startDate;
    const effectiveEnd = addDaysIso(effectiveStart, spanDays);
    setEditingId(ev.id);
    setEditingOccDate(occDate);
    setTitle(ev.title);
    setStartDate(effectiveStart);
    setEndDate(effectiveEnd);
    setStartTime(ev.payload.startTime || '09:00');
    setEndTime(ev.payload.endTime || '10:00');
    setSelectedCalId(ev.payload.calendarId || 'cal_personal');
    setColor(ev.color || '#a97434');
    setCategory(ev.category || 'Personal');
    setAllDay(ev.payload.allDay);
    setFloating(ev.payload.floating);
    setTimeZone(ev.payload.timeZone || settings.defaultTimeZone);
    setStyle(ev.payload.style || 'soft');
    setEmoji(ev.payload.emoji || '📌');
    setEventStatus(ev.payload.eventStatus || 'confirmed');
    setImportance(ev.payload.importance || 'normal');
    setLocation(ev.payload.location || '');
    setUrl(ev.payload.url || '');
    setNotes(ev.payload.notes || '');
    setPrepMin(ev.payload.buffers?.prepMin ?? 0);
    setTravelMin(ev.payload.buffers?.travelMin ?? 0);
    setDecompressMin(ev.payload.buffers?.decompressMin ?? 0);
    setRecurFreq(ev.recurrence?.freq ?? 'none');
    setRecurInterval(ev.recurrence?.interval ?? 1);
    setRecurWeekdays(ev.recurrence?.byWeekday ?? [1, 3, 5]);
    setRecurSkipWeekends(Boolean(ev.recurrence?.skipWeekends));
    setRecurUntil(ev.recurrence?.until ?? '');
    setReminderLeadMin(ev.payload.remindersMin?.[0] ?? settings.notificationPrefs.eventLeadMinutes);
    setEvNotifyEnabled(ev.payload.notifyEnabled !== false);
    setEvCustomSound(ev.payload.customSound || 'default');
    setEvCustomVolume(typeof ev.payload.customVolume === 'number' ? String(ev.payload.customVolume) : '');
    setSharedWithAll(Boolean(ev.sharedWithAll));
    setSharedWithProfileIds(ev.sharedWithProfileIds ?? []);
    setIsImportant(Boolean(ev.isImportant));
    setShowAddCat(false);
    setEditorOpen(true);
  };

  // Auto-open specific event when clicked from Today Spread, Home, or History!
  useEffect(() => {
    if (!selectedEventId) return;
    const found = events.find((ev) => ev.id === selectedEventId);
    if (found) {
      openEditEvent(found, activeDate || found.payload.startDate);
      setSelectedEventId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEventId, events]);

  const dstCheck = useMemo(() => {
    if (allDay || floating) return null;
    try {
      return validateZonedEventTime(startDate, startTime, timeZone);
    } catch {
      return null;
    }
  }, [allDay, floating, startDate, startTime, timeZone]);

  const builtRecurrence: RecurrenceRule | null =
    recurFreq === 'none'
      ? null
      : {
          freq: recurFreq,
          interval: Math.max(1, recurInterval),
          byWeekday: recurFreq === 'weekly' ? recurWeekdays : undefined,
          skipWeekends: recurSkipWeekends,
          until: recurUntil || null,
        };

  const recurPreview = useMemo(
    () => (builtRecurrence ? previewNextOccurrences(startDate, builtRecurrence, 5) : []),
    [builtRecurrence, startDate]
  );

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (!startDate || !endDate || endDate < startDate || (!allDay && (!startTime || !endTime))) { pushToast('Choose valid event dates and times.', { tone: 'warn' }); return; }
    if (!allDay && endDate === startDate && endTime <= startTime) { pushToast('End must follow start. Choose the next date for an overnight event.', { tone: 'warn' }); return; }

    const payload: CalendarEventPayload = {
      startDate,
      endDate: endDate >= startDate ? endDate : startDate,
      startTime: allDay ? undefined : startTime,
      endTime: allDay ? undefined : endTime,
      allDay,
      floating,
      timeZone,
      style,
      emoji,
      eventStatus,
      importance,
      location: location.trim() || undefined,
      url: url.trim() || undefined,
      notes: notes.trim() || undefined,
      remindersMin: reminderLeadMin >= 0 ? [reminderLeadMin] : [],
      notifyEnabled: evNotifyEnabled,
      customSound: evCustomSound !== 'default' ? evCustomSound : undefined,
      customVolume: evCustomVolume !== '' ? Math.max(0, Math.min(100, Number(evCustomVolume) || 0)) : null,
      buffers:
        prepMin || travelMin || decompressMin
          ? { prepMin: prepMin || undefined, travelMin: travelMin || undefined, decompressMin: decompressMin || undefined }
          : undefined,
      calendarId: selectedCalId || 'cal_personal',
    };

    // Enforce optional Overlap Prevention / Conflict Warning policy (Section 8.4)
    if (!allDay && (calPrefs.overlapPolicy === 'prevent' || calPrefs.overlapPolicy === 'warn')) {
      const sMin = timeToMinutes(startTime);
      const eMin = timeToMinutes(endTime);
      const conflictEv = events.find(
        (ev) =>
          ev.id !== editingId &&
          !ev.payload.allDay &&
          ev.payload.startDate === startDate &&
          timeToMinutes(ev.payload.startTime || '09:00') < eMin &&
          timeToMinutes(ev.payload.endTime || '10:00') > sMin
      );
      if (conflictEv) {
        if (calPrefs.overlapPolicy === 'prevent') {
          pushToast(
            `Overlap blocked: conflicts with "${conflictEv.title}" (${conflictEv.payload.startTime}–${conflictEv.payload.endTime}). Switch Overlap Policy to Allow/Warn in Calendar Settings if intended.`,
            { tone: 'warn' }
          );
          return;
        }
        pushToast(`Warning: overlaps "${conflictEv.title}" (${conflictEv.payload.startTime}–${conflictEv.payload.endTime})`, { tone: 'warn' });
      }
    }

    if (editingId) {
      const existing = events.find((ev) => ev.id === editingId);
      if (existing?.recurrence) {
        setEditorOpen(false);
        setPendingScopeEdit({
          masterId: editingId,
          occDate: editingOccDate,
          mode: 'edit',
          patch: {
            ...payload,
            title: title.trim(),
            color,
            category,
            recurrence: builtRecurrence,
            sharedWithAll,
            sharedWithProfileIds,
            isImportant,
          },
        });
        return;
      }
      await updateRecord<CalendarEventPayload>(
        editingId,
        (current) => ({
          ...current, title: title.trim(), color, category, recurrence: builtRecurrence, sharedWithAll, sharedWithProfileIds, isImportant,
          payload: { ...current.payload, ...payload },
        }),
        { undoLabel: `Updated event "${title.trim()}"` }
      );
      pushToast(`Saved "${title.trim()}"`, { canUndo: true });
    } else {
      await createRecord<CalendarEventPayload>('event', title.trim(), payload, {
        color,
        category,
        recurrence: builtRecurrence,
        sharedWithAll,
        sharedWithProfileIds,
        isImportant,
      });
      pushToast(`Created event "${title.trim()}"`, { canUndo: true });
    }
    setEditorOpen(false);
  };

  // Power-user nudge / drag drop handler (supports Alt+Drag copy & recurring scope prompt)
  const moveEventToSlot = async (
    ev: LifeRecord<CalendarEventPayload>,
    occDate: string,
    targetDate: string,
    targetStartTime: string,
    copyMode = false
  ) => {
    const oldStartMin = timeToMinutes(ev.payload.startTime || '09:00');
    const oldEndMin = timeToMinutes(ev.payload.endTime || '10:00');
    const daySpan = Math.max(0, diffDaysIso(ev.payload.startDate, ev.payload.endDate || ev.payload.startDate));
    const durMin = Math.max(15, daySpan * 1440 + oldEndMin - oldStartMin);
    const endMinute = timeToMinutes(targetStartTime) + durMin;
    const newEndTime = minutesToTime(endMinute % 1440);
    const targetEndDate = addDaysIso(targetDate, Math.floor(endMinute / 1440));

    if (copyMode) {
      await createRecord<CalendarEventPayload>(
        'event',
        `${ev.title} (Copy)`,
        { ...ev.payload, startDate: targetDate, endDate: targetEndDate, startTime: targetStartTime, endTime: newEndTime },
        { color: ev.color, category: ev.category, tags: [...ev.tags] }
      );
      pushToast(`Copied "${ev.title}" to ${targetDate} ${targetStartTime}`, { canUndo: true });
      return;
    }

    const patch: Partial<CalendarEventPayload> = {
      startDate: targetDate,
      endDate: targetEndDate,
      startTime: targetStartTime,
      endTime: newEndTime,
    };

    if (ev.recurrence) {
      setPendingScopeEdit({ masterId: ev.id, occDate, mode: 'edit', patch });
      return;
    }

    await updateRecord<CalendarEventPayload>(
      ev.id,
      (c) => ({ ...c, payload: { ...c.payload, ...patch } }),
      { undoLabel: `Moved "${ev.title}"` }
    );
    pushToast(`Moved "${ev.title}" to ${targetDate} ${targetStartTime}`, { canUndo: true });
  };

  const handleBatchShift = async (deltaDays: number) => {
    for (const id of selectedIds) {
      const ev = events.find((x) => x.id === id);
      if (!ev) continue;
      await updateRecord<CalendarEventPayload>(id, (c) => ({
        ...c,
        payload: {
          ...c.payload,
          startDate: addDaysIso(c.payload.startDate, deltaDays),
          endDate: addDaysIso(c.payload.endDate || c.payload.startDate, deltaDays),
        },
      }));
    }
    pushToast(`Shifted ${selectedIds.size} events by ${deltaDays}d`, { canUndo: true });
    setSelectedIds(new Set());
  };

  const handleBatchDelete = async () => {
    for (const id of selectedIds) {
      await softDeleteRecord(id);
    }
    pushToast(`Moved ${selectedIds.size} events to Trash`, { canUndo: true });
    setSelectedIds(new Set());
  };

  const handleImportIcs = async (icsText: string) => {
    const parsed = parseIcsCalendar(icsText, settings.defaultTimeZone);
    const existingUids = new Set(events.map((e) => e.payload.icsUid).filter(Boolean));
    let imported = 0;
    for (const item of parsed) {
      if (existingUids.has(item.uid)) continue;
      await createRecord<CalendarEventPayload>('event', item.title, item.payload, {
        recurrence: item.recurrence,
        category: 'Imported',
        color: '#3b6ea5',
      });
      imported++;
    }
    pushToast(`Imported ${imported} event(s) from .ics (${parsed.length - imported} deduplicated by UID).`);
  };

  // Prompt 2.2 (S25.08): the event editor is a protected draft. Cancel, the close button, a swipe and system Back ask
  // before discarding changes; Save waits while a number field holds a value it cannot save.
  const editorSnapshot = JSON.stringify([
    title, startDate, endDate, startTime, endTime, selectedCalId, color, category, allDay, floating, timeZone, style, emoji,
    eventStatus, importance, location, url, notes, prepMin, travelMin, decompressMin, recurFreq, recurInterval, recurWeekdays,
    recurSkipWeekends, recurUntil, reminderLeadMin, evNotifyEnabled, evCustomSound, evCustomVolume, sharedWithAll,
    sharedWithProfileIds, isImportant,
  ]);
  const editorSnapshotRef = useRef(editorSnapshot);
  editorSnapshotRef.current = editorSnapshot;
  const editorBaselineRef = useRef<string | null>(null);
  const [editorInvalid, setEditorInvalid] = useState<Record<string, boolean>>({});
  const [editorDiscardOpen, setEditorDiscardOpen] = useState(false);
  useEffect(() => {
    editorBaselineRef.current = editorOpen ? editorSnapshotRef.current : null;
    if (!editorOpen) setEditorInvalid({});
  }, [editorOpen]);
  const editorDirty = editorOpen && editorBaselineRef.current !== null && editorBaselineRef.current !== editorSnapshot;
  const editorHasInvalidField = Object.values(editorInvalid).some(Boolean);
  const markEditorField = (field: string, ok: boolean) => setEditorInvalid((prev) => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const requestEditorClose = () => {
    if (editorDirty || editorHasInvalidField) setEditorDiscardOpen(true);
    else setEditorOpen(false);
  };

  return (
    <div className="dp-stack dp-calendar-shell" data-testid="flow-calendar-shell">
      <PeriodNavToolbar
        activePeriod="calendar"
        onShift={(dir) => setActiveDate(calendarMode === 'month' ? shiftCalendarMonth(activeDate, dir) : addDaysIso(activeDate, rangeDays * dir))}
      />
      {/* Flow Calendar Control Strip */}
      <div className="dp-card dp-stack" style={{ padding: isPhone ? 10 : 12, gap: isPhone ? 8 : 10 }}>
        <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <h2 style={{ fontSize: isPhone ? '1.05rem' : '1.2rem', margin: 0 }}>Flow Calendar</h2>
            <span className="dp-muted" style={{ fontSize: '0.82rem' }}>
              {calendarMode === 'month'
                ? formatDateLocalized(activeDate, settings.locale, { month: 'long', year: 'numeric' })
                : `${rangeStart} → ${rangeEnd}`}
            </span>
          </div>

          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {isPhone ? (
              <SegmentedTabs<'timeline' | 'month' | 'agenda'>
                label="Calendar view"
                value={calendarMode}
                onChange={setCalendarMode}
                tabs={[
                  { id: 'timeline', label: 'Timeline' },
                  { id: 'month', label: 'Month', icon: <CalendarIcon size={14} aria-hidden="true" /> },
                  { id: 'agenda', label: 'Agenda', icon: <List size={14} aria-hidden="true" />, badge: calendarMode === 'agenda' ? agendaOccurrences.length : undefined },
                ]}
              />
            ) : (
              <div className="dp-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${calendarMode === 'timeline' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setCalendarMode('timeline')}
                >
                  Timeline
                </button>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${calendarMode === 'month' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setCalendarMode('month')}
                >
                  <CalendarIcon size={13} /> Month
                </button>
                <button
                  type="button"
                  className={`dp-btn dp-btn-sm ${calendarMode === 'agenda' ? 'dp-btn-primary' : ''}`}
                  onClick={() => setCalendarMode('agenda')}
                >
                  <List size={13} /> Agenda{calendarMode === 'agenda' ? ` (${agendaOccurrences.length})` : ''}
                </button>
              </div>
            )}
            {!isPhone && (
              <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => openNewEvent(activeDate)}>
                <Plus size={14} /> New Event
              </button>
            )}
            {(!smallScreen && !isPhone || !compactHeader) && <button
              type="button"
              className={`dp-btn dp-btn-sm ${verticalScrollMode === 'full_page' ? 'dp-btn-primary' : ''}`}
              title="Toggle between showing the entire calendar seamlessly on the page vs. scrolling vertically inside a fixed box"
              onClick={() => updateCalPrefs({ verticalScrollMode: verticalScrollMode === 'full_page' ? 'inner_scroll' : 'full_page' })}
            >
              {verticalScrollMode === 'full_page' ? '↕ Full Page' : '↕ Inner Scroll'}
            </button>}
            {calendarMode === 'timeline' && ((!smallScreen && !isPhone) || !compactHeader) && (
              <button
                type="button"
                className={`dp-btn dp-btn-sm ${horizontalScrollMode === 'fit' ? 'dp-btn-primary' : ''}`}
                title="Keep horizontal scrolling for wide day columns, or fit all visible day columns to screen width"
                onClick={() => updateCalPrefs({ horizontalScrollMode: horizontalScrollMode === 'scroll' ? 'fit' : 'scroll' })}
              >
                {horizontalScrollMode === 'scroll' ? '↔ H-Scroll' : '↔ Fit Width'}
              </button>
            )}
            <button
              type="button"
              className={`dp-btn dp-btn-sm ${compactHeader ? 'dp-btn-primary' : ''}`}
              title="Collapse filters, templates & calendar layers so the calendar grid starts right at the top"
              aria-expanded={!compactHeader}
              onClick={() => setCompactHeader(!compactHeader)}
            >
              {compactHeader ? 'Show Controls' : 'Compact Header'}
            </button>
            {allConflicts.length > 0 && (
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                style={{ borderColor: 'var(--dp-warn)', color: 'var(--dp-warn)' }}
                onClick={() => setConflictOpen(true)}
              >
                <AlertCircle size={14} /> Conflicts ({allConflicts.length})
              </button>
            )}
          </div>
        </div>

        {/* In-Tab Calendar Settings Drawer (syncs with Global Settings defaults!) */}
        <TabSettingsDrawer
          title="Calendar Settings"
          subtitle="Defaults for all events — you can still override sound, volume, lead time & timezone on any individual event."
        >
          <div className="dp-grid-3" style={{ gap: 8, fontSize: '0.83rem' }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Week Starts On</span>
              <select
                className="dp-select"
                value={settings.weekStartsOn}
                onChange={(e) => void patchSettings({ weekStartsOn: Number(e.target.value) as 0 | 1 })}
              >
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Time Format</span>
              <select
                className="dp-select"
                value={settings.timeFormat}
                onChange={(e) => void patchSettings({ timeFormat: e.target.value as '12h' | '24h' })}
              >
                <option value="12h">12-Hour (AM/PM)</option>
                <option value="24h">24-Hour</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Default Event Lead Time</span>
              <select
                className="dp-select"
                value={settings.notificationPrefs.eventLeadMinutes}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, eventLeadMinutes: Number(e.target.value) },
                  })
                }
              >
                <option value={0}>At start time</option>
                <option value={5}>5 min before</option>
                <option value={10}>10 min before</option>
                <option value={15}>15 min before</option>
                <option value={30}>30 min before</option>
                <option value={60}>1 hour before</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Default Event Duration</span>
              <select
                aria-label="Default new event duration"
                className="dp-select"
                value={defaultEventDurationMin}
                onChange={(e) => updateCalPrefs({ defaultEventDurationMin: Number(e.target.value) || 60 })}
              >
                {[15, 30, 45, 60, 90, 120].map((m) => (
                  <option key={m} value={m}>{m} min</option>
                ))}
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Vertical Scrolling</span>
              <select
                aria-label="Calendar vertical scroll mode"
                className="dp-select"
                value={verticalScrollMode}
                onChange={(e) => updateCalPrefs({ verticalScrollMode: e.target.value as 'full_page' | 'inner_scroll' })}
              >
                <option value="full_page">Full Calendar on Page (No Inner Vertical Scroll)</option>
                <option value="inner_scroll">Compact Inner Scroll Box (68vh)</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Horizontal Columns</span>
              <select
                aria-label="Calendar horizontal scroll mode"
                className="dp-select"
                value={horizontalScrollMode}
                onChange={(e) => updateCalPrefs({ horizontalScrollMode: e.target.value as 'scroll' | 'fit' })}
              >
                <option value="scroll">Horizontal Scroll (Wide Columns)</option>
                <option value="fit">Fit All Columns to Screen Width</option>
              </select>
            </label>
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={compactHeader}
                onChange={(e) => setCompactHeader(e.target.checked)}
              />
              <span>Compact Header (hide templates/filters above calendar)</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showWeekNumbers}
                onChange={(e) => updateCalPrefs({ showWeekNumbers: e.target.checked })}
              />
              <span>Show ISO Week Numbers (Month)</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showTaskPills}
                onChange={(e) => updateCalPrefs({ showTaskPills: e.target.checked })}
              />
              <span>Show Task Badges on Days</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showChorePills}
                onChange={(e) => updateCalPrefs({ showChorePills: e.target.checked })}
              />
              <span>Show Chore Badges on Days</span>
            </label>
            <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(settings.musicConfig?.showListeningInCalendar)}
                onChange={(e) =>
                  void patchSettings({
                    musicConfig: {
                      ...DEFAULT_MUSIC_CONFIG,
                      ...(settings.musicConfig ?? {}),
                      showListeningInCalendar: e.target.checked,
                    },
                  })
                }
              />
              <span>Show Music Listening History Layer (separate from scheduled events)</span>
            </label>
          </div>
          {settings.musicConfig?.showListeningInCalendar && (
            <div style={{ marginTop: 4 }}>
              <ListeningStatsSummary dateIso={activeDate} days={1} label={`Listening (${activeDate})`} />
            </div>
          )}
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8, fontSize: '0.82rem' }}>
            <span className="dp-muted">Visible Hours Preset:</span>
            <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 0 && visibleEndHour === 24 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 0, visibleEndHour: 24 })}>
              Full 24h
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 6 && visibleEndHour === 22 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 6, visibleEndHour: 22 })}>
              6 AM – 10 PM
            </button>
            <button type="button" className={`dp-btn dp-btn-sm ${visibleStartHour === 8 && visibleEndHour === 18 ? 'dp-btn-primary' : ''}`} onClick={() => updateCalPrefs({ visibleStartHour: 8, visibleEndHour: 18 })}>
              Workday (8 AM – 6 PM)
            </button>
          </div>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12, fontSize: '0.83rem' }}>
            <label className="dp-row" style={{ gap: 5 }}>
              <input
                type="checkbox"
                checked={settings.notificationPrefs.notifyEvents}
                onChange={(e) =>
                  void patchSettings({
                    notificationPrefs: { ...settings.notificationPrefs, notifyEvents: e.target.checked },
                  })
                }
              />
              <span>Notify for Upcoming Events (Global Default)</span>
            </label>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Primary TZ:</span>
              <select
                className="dp-select"
                style={{ width: 'auto' }}
                value={settings.defaultTimeZone}
                onChange={(e) => void patchSettings({ defaultTimeZone: e.target.value })}
              >
                {COMMON_TIMEZONES.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </label>
            <label className="dp-row" style={{ gap: 5 }}>
              <span className="dp-muted">Secondary TZ:</span>
              <select
                className="dp-select"
                style={{ width: 'auto' }}
                value={settings.secondaryTimeZone}
                onChange={(e) => void patchSettings({ secondaryTimeZone: e.target.value })}
              >
                {COMMON_TIMEZONES.map((z) => (
                  <option key={z} value={z}>{z}</option>
                ))}
              </select>
            </label>
          </div>
        </TabSettingsDrawer>

        {/* Quick 1-Tap Event Templates, Filters & Multi-Calendar Layers (hidden in Compact Header or Simple Mode) */}
        {!compactHeader && showAdvancedCalendar && (
        <>
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span className="dp-muted">Quick Template:</span>
          {EVENT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.name}
              type="button"
              className="dp-chip"
              onClick={() => {
                openNewEvent(activeDate, '10:00');
                setTitle(tpl.name);
                setEmoji(tpl.emoji);
                setCategory(tpl.category);
                setColor(tpl.color);
                setStyle(tpl.style);
                setEndTime(minutesToTime(timeToMinutes('10:00') + tpl.duration));
              }}
            >
              {tpl.emoji} {tpl.name} ({tpl.duration}m)
            </button>
          ))}
        </div>

        {/* Easy Search, Category Filter, Status Filter & Sort Bar */}
        <SortFilterBar
          search={calSearch}
          onSearchChange={setCalSearch}
          searchPlaceholder="Search events, locations, notes…"
          sortBy={calSortBy}
          onSortByChange={(v) => setCalSortBy(v as typeof calSortBy)}
          sortOptions={[
            { value: 'date', label: 'Date & Time' },
            { value: 'title', label: 'Title (A–Z)' },
            { value: 'category', label: 'Category' },
            { value: 'duration', label: 'Duration' },
          ]}
          sortDir={calSortDir}
          onSortDirToggle={() => setCalSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
          chips={[
            { value: 'all', label: 'All' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'important', label: '★ Important' },
            { value: 'shared', label: '🏡 Shared' },
            { value: 'recurring', label: '🔁 Recurring' },
          ]}
          activeChip={calChipFilter}
          onChipChange={(v) => setCalChipFilter(v as typeof calChipFilter)}
          extraFilters={[
            {
              label: 'Filter by category',
              value: calCategoryFilter,
              onChange: setCalCategoryFilter,
              options: [
                { value: 'all', label: 'All Categories' },
                ...Array.from(
                  new Set([
                    ...settings.eventCategories.map((c) => c.name),
                    ...events.map((e) => e.category || 'Personal'),
                  ])
                ).map((cat) => ({ value: cat, label: cat })),
              ],
            },
          ]}
          totalCount={events.length}
          shownCount={filteredEvents.length}
          onReset={() => {
            setCalSearch('');
            setCalCategoryFilter('all');
            setCalChipFilter('all');
          }}
        />

        {/* Multi-Calendar Layer Chips (Toggle Independent or Combined Calendars — Section 8.5) */}
        <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.8rem' }}>
          <span className="dp-muted">Calendars:</span>
          {calendars.map((cal) => (
            <button
              key={cal.id}
              type="button"
              className={`dp-chip ${cal.visible ? 'active' : ''}`}
              style={{
                borderColor: cal.visible ? cal.color : undefined,
                opacity: cal.visible ? 1 : 0.45,
              }}
              onClick={() =>
                void patchSettings({
                  calendars: calendars.map((c) => (c.id === cal.id ? { ...c, visible: !c.visible } : c)),
                })
              }
            >
              {cal.emoji} {cal.name}
            </button>
          ))}
          <button
            type="button"
            className={`dp-btn dp-btn-sm ${showCalDecor ? 'dp-btn-primary' : ''}`}
            style={{ marginInlineStart: 'auto' }}
            onClick={() => setShowCalDecor((v) => !v)}
            title="Toggle optional Ink & Stickers overlay on the Calendar"
          >
            ✨ {showCalDecor ? 'Hide Ink/Stickers' : 'Calendar Ink/Stickers'}
          </button>
        </div>

        {/* Advanced Gridlines, Adaptive Text, Overlap Policy, Visible Hours & Custom Calendars Drawer */}
        <TabSettingsDrawer
          title="Calendar Zoom, Gridlines, Text Scaling, Overlap Rules & Multi-Calendars"
          subtitle="Customize 1m–4h intervals, major/minor horizontal gridlines, text sizing, overlap prevention, visible hours, and custom calendars."
        >
          <div className="dp-stack" style={{ gap: 10, fontSize: '0.82rem' }}>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Interval:</span>
                <select
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={gridStepMin}
                  onChange={(e) => setGridStepMin(Number(e.target.value) || 15)}
                >
                  {ZOOM_STEPS.map((step) => (
                    <option key={step} value={step}>
                      {step < 60 ? `${step} min` : `${step / 60} hr`}
                    </option>
                  ))}
                </select>
              </label>
              <div style={{ width: 112 }}>
                <IntegerInput label="Custom (m)" min={1} max={240} value={gridStepMin} onCommit={(v) => { if (v !== null) setGridStepMin(v); }} />
              </div>
              <div className="dp-row" style={{ gap: 4, alignItems: 'flex-end' }}>
                <div style={{ width: 88 }}>
                  <IntegerInput label="Start hour" min={0} max={23} value={visibleStartHour} onCommit={(v) => { if (v !== null) updateCalPrefs({ visibleStartHour: v }); }} />
                </div>
                <span style={{ paddingBottom: 10 }}>–</span>
                <div style={{ width: 88 }}>
                  <IntegerInput label="End hour" min={1} max={24} value={visibleEndHour} onCommit={(v) => { if (v !== null) updateCalPrefs({ visibleEndHour: v }); }} />
                </div>
              </div>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Overlap Policy:</span>
                <select
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={calPrefs.overlapPolicy}
                  onChange={(e) => {
                    const pol = e.target.value as CalendarViewPrefs['overlapPolicy'];
                    updateCalPrefs({ overlapPolicy: pol });
                    if (pol === 'side_by_side' || pol === 'auto_resize') setOverlapMode('equal_split');
                    else if (pol === 'stack') setOverlapMode('layered_stagger');
                    else if (pol === 'condensed') setOverlapMode('offset_columns');
                  }}
                >
                  <option value="side_by_side">Side-by-Side</option>
                  <option value="auto_resize">Auto-Resize</option>
                  <option value="allow">Allow Overlap</option>
                  <option value="warn">Warn on Conflict</option>
                  <option value="prevent">Prevent Overlapping Events</option>
                  <option value="stack">Stack Conflicting Items</option>
                  <option value="condensed">Condensed Summaries</option>
                </select>
              </label>
            </div>

            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
              <label className="dp-row" style={{ gap: 4 }}>
                <input type="checkbox" checked={calPrefs.showMajorGrid} onChange={(e) => updateCalPrefs({ showMajorGrid: e.target.checked })} />
                <span>Major Grid</span>
              </label>
              <label className="dp-row" style={{ gap: 4 }}>
                <input type="checkbox" checked={calPrefs.showMinorGrid} onChange={(e) => updateCalPrefs({ showMinorGrid: e.target.checked })} />
                <span>Minor Grid ({gridStepMin}m)</span>
              </label>
              <select
                aria-label="Gridline style"
                className="dp-select"
                style={{ width: 'auto' }}
                value={calPrefs.gridLineStyle}
                onChange={(e) => updateCalPrefs({ gridLineStyle: e.target.value as 'solid' | 'dashed' })}
              >
                <option value="solid">Solid Lines</option>
                <option value="dashed">Dashed Lines</option>
              </select>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Thickness:</span>
                <input type="range" min={1} max={3} value={calPrefs.gridThicknessPx} onChange={(e) => updateCalPrefs({ gridThicknessPx: Number(e.target.value) })} />
                <span>{calPrefs.gridThicknessPx}px</span>
              </label>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Opacity:</span>
                <input type="range" min={20} max={100} value={Math.round(calPrefs.gridOpacity * 100)} onChange={(e) => updateCalPrefs({ gridOpacity: Number(e.target.value) / 100 })} />
              </label>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Major Color:</span>
                <input type="color" value={calPrefs.majorLineColor} onChange={(e) => updateCalPrefs({ majorLineColor: e.target.value })} />
              </label>
              <label className="dp-row" style={{ gap: 4 }}>
                <input type="checkbox" checked={calPrefs.adaptiveText} onChange={(e) => updateCalPrefs({ adaptiveText: e.target.checked })} />
                <span>Adaptive Text ({calPrefs.minFontPx}–{calPrefs.maxFontPx}px)</span>
              </label>
              <label className="dp-row" style={{ gap: 4 }}>
                <span className="dp-muted">Day Width:</span>
                <input type="range" min={90} max={260} value={calPrefs.dayMinWidthPx} onChange={(e) => updateCalPrefs({ dayMinWidthPx: Number(e.target.value) })} />
                <span>{calPrefs.dayMinWidthPx}px</span>
              </label>
            </div>

            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>Add Custom Calendar:</strong>
              <input className="dp-input" style={{ width: 44 }} value={newCalEmoji} onChange={(e) => setNewCalEmoji(e.target.value)} aria-label="Calendar emoji" />
              <input className="dp-input" style={{ flex: 1, minWidth: 140 }} placeholder="Calendar name (e.g., Lab QA, Spouse, Workouts)…" value={newCalName} onChange={(e) => setNewCalName(e.target.value)} />
              <input type="color" value={newCalColor} onChange={(e) => setNewCalColor(e.target.value)} aria-label="Calendar color" />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  if (!newCalName.trim()) return;
                  void patchSettings({
                    calendars: [...calendars, { id: createId('cal'), name: newCalName.trim(), emoji: newCalEmoji || '📆', color: newCalColor, visible: true }],
                  });
                  setNewCalName('');
                  pushToast('Added new calendar layer!');
                }}
              >
                + Add Calendar
              </button>
            </div>
          </div>
        </TabSettingsDrawer>
        </>
        )}

        {/* Range presets (1..62d), positioning, 4-mode overlap, zoom, dual TZ */}
        {showAdvancedCalendar && !compactHeader ? (
        <div className="dp-row" style={{ fontSize: '0.82rem' }}>
          <div className="dp-row" style={{ gap: 4 }}>
            {[1, 3, 5, 7, 14, 30].map((n) => (
              <button
                key={n}
                type="button"
                className={`dp-btn dp-btn-sm ${rangeDays === n ? 'dp-btn-primary' : ''}`}
                onClick={() => setRangeDays(n)}
              >
                {n}d
              </button>
            ))}
            <div style={{ width: 84 }}>
              <IntegerInput
                label="Custom range days (1 to 62)"
                hideLabel
                min={1}
                max={62}
                value={rangeDays}
                onCommit={(v) => { if (v !== null) setRangeDays(v); }}
              />
            </div>
          </div>

          <select
            aria-label="Timeline positioning"
            className="dp-select"
            style={{ width: 'auto', padding: '4px 8px' }}
            value={positionMode}
            onChange={(e) => setPositionMode(e.target.value as 'ahead' | 'around' | 'before')}
          >
            <option value="ahead">Ahead</option>
            <option value="around">Before & After</option>
            <option value="before">Before</option>
          </select>

          <select
            aria-label="Overlap layout mode"
            className="dp-select"
            style={{ width: 'auto', padding: '4px 8px' }}
            value={overlapMode}
            onChange={(e) => setOverlapMode(e.target.value as OverlapMode)}
          >
            <option value="equal_split">Overlap: Equal Split</option>
            <option value="layered_stagger">Overlap: Layered Stagger</option>
            <option value="expand_columns">Overlap: Expand Columns</option>
            <option value="offset_columns">Overlap: Offset Columns</option>
          </select>

          <div className="dp-row" style={{ gap: 4 }}>
            <button type="button" className="dp-btn dp-btn-sm" aria-label="Zoom out (up to 4h)" onClick={() => changeZoom(1)} title="Zoom out (up to 4h)">
              <ZoomOut size={13} />
            </button>
            <select
              aria-label="Timeline interval zoom"
              className="dp-select"
              style={{ width: 'auto', padding: '3px 6px', fontSize: '0.78rem' }}
              value={ZOOM_STEPS.includes(gridStepMin as (typeof ZOOM_STEPS)[number]) ? gridStepMin : ''}
              onChange={(e) => e.target.value && setGridStepMin(Number(e.target.value))}
            >
              {ZOOM_STEPS.map((s) => (
                <option key={s} value={s}>{s < 60 ? `${s}m` : `${s / 60}h`} grid</option>
              ))}
              {!ZOOM_STEPS.includes(gridStepMin as (typeof ZOOM_STEPS)[number]) && (
                <option value="">{gridStepMin}m custom</option>
              )}
            </select>
            <button type="button" className="dp-btn dp-btn-sm" aria-label="Zoom in (down to 1m)" onClick={() => changeZoom(-1)} title="Zoom in (down to 1m)">
              <ZoomIn size={13} />
            </button>
          </div>

          <label className="dp-row" style={{ gap: 4 }}>
            <input type="checkbox" checked={showDualTz} onChange={(e) => setShowDualTz(e.target.checked)} />
            <span>Dual TZ ({settings.secondaryTimeZone})</span>
          </label>
        </div>
        ) : (
          <div className="dp-row" style={{ gap: 6, fontSize: '0.82rem' }}>
            <span className="dp-muted">Days:</span>
            {[1, 3, 7].map((n) => (
              <button
                key={n}
                type="button"
                className={`dp-btn dp-btn-sm ${rangeDays === n ? 'dp-btn-primary' : ''}`}
                onClick={() => setRangeDays(n)}
              >
                {n === 1 ? '1 Day' : `${n} Days`}
              </button>
            ))}
          </div>
        )}

        {/* Batch selection toolbar (Shift+Click) */}
        {selectedIds.size > 0 && (
          <div className="dp-row" style={{ padding: 8, background: 'var(--dp-surface-2)', borderRadius: 8 }}>
            <strong>{selectedIds.size} selected</strong>
            <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('calendar-batch', () => handleBatchShift(1))}>
              Shift +1d
            </button>
            <button type="button" className="dp-btn dp-btn-sm" onClick={guardAction('calendar-batch', () => handleBatchShift(-1))}>
              Shift −1d
            </button>
            <button type="button" className="dp-btn dp-btn-danger dp-btn-sm" onClick={guardAction('calendar-batch', () => handleBatchDelete())}>
              Trash Selected
            </button>
            <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" onClick={() => setSelectedIds(new Set())}>
              Clear
            </button>
          </div>
        )}

        {/* Drag-Anything-to-Timeline Task/Chore Tray (Advanced Calendar only) */}
        {!compactHeader && showAdvancedCalendar && !simpleMode && unscheduledActions.length > 0 && (
          <div className="dp-row" style={{ gap: 6, fontSize: '0.8rem' }}>
            <span className="dp-muted">Drag onto timeline:</span>
            {unscheduledActions.map((act) => (
              <span
                key={act.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-dayplana-action', act.id);
                }}
                className="dp-pill"
                style={{ cursor: 'grab' }}
                title="Drag onto any day column slot to create a linked time block"
              >
                {act.type === 'chore' ? '🧹' : '✅'} {act.title.slice(0, 26)}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* View 1: Month Grid View */}
      {calendarMode === 'month' && (
        <div className="dp-card dp-stack" style={{ padding: 12, gap: 8 }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: showWeekNumbers ? '36px repeat(7, minmax(0, 1fr))' : 'repeat(7, minmax(0, 1fr))',
              gap: 4,
              textAlign: 'center',
              fontSize: '0.78rem',
              fontWeight: 700,
              color: 'var(--dp-muted)',
            }}
          >
            {showWeekNumbers && <div>Wk</div>}
            {(settings.weekStartsOn === 1 ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']).map((wd) => (
              <div key={wd}>{wd}</div>
            ))}
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: showWeekNumbers ? '36px repeat(7, minmax(0, 1fr))' : 'repeat(7, minmax(0, 1fr))',
              gap: 4,
            }}
          >
            {monthGridDays.map((cell, cellIdx) => {
              const dayEvs = monthEventsByDay.get(cell.iso) ?? [];
              const isToday = cell.iso === logicalToday;
              const isActive = cell.iso === activeDate;
              const daySnap = computeDaySnapshot(cell.iso, records, { visibleCalendarIds, logicalToday });
              const showTasksBadge = showTaskPills && daySnap.tasksDo.length > 0;
              const showChoresBadge = showChorePills && daySnap.choresDue.length > 0;
              return (
                <React.Fragment key={cell.iso}>
                  {showWeekNumbers && cellIdx % 7 === 0 && (
                    <div
                      className="dp-muted"
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'center',
                        paddingTop: 8,
                        fontSize: '0.72rem',
                        fontWeight: 700,
                      }}
                      title={`ISO Week ${isoWeekNumber(cell.iso)}`}
                    >
                      W{isoWeekNumber(cell.iso)}
                    </div>
                  )}
                <div
                  onClick={() => handleDateSelect(cell.iso)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setDateContextMenu({ dateIso: cell.iso, x: e.clientX, y: e.clientY });
                  }}
                  onTouchStart={(e) => {
                    const touch = e.touches[0];
                    if (dateLongPressRef.current) window.clearTimeout(dateLongPressRef.current);
                    dateLongPressRef.current = window.setTimeout(() => {
                      setDateContextMenu({ dateIso: cell.iso, x: touch?.clientX ?? 120, y: touch?.clientY ?? 200 });
                    }, 450);
                  }}
                  onTouchMove={() => {
                    if (dateLongPressRef.current) { window.clearTimeout(dateLongPressRef.current); dateLongPressRef.current = null; }
                  }}
                  onTouchEnd={() => {
                    if (dateLongPressRef.current) { window.clearTimeout(dateLongPressRef.current); dateLongPressRef.current = null; }
                  }}
                  style={{
                    minHeight: 88,
                    padding: 6,
                    borderRadius: 8,
                    cursor: 'pointer',
                    opacity: cell.inMonth ? 1 : 0.42,
                    border: isActive ? '2px solid var(--dp-accent)' : '1px solid var(--dp-border)',
                    background: isToday ? 'color-mix(in oklch, var(--dp-highlight) 45%, var(--dp-surface))' : 'var(--dp-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                  }}
                >
                  <div className="dp-between" style={{ fontSize: '0.78rem' }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-ghost dp-btn-sm"
                      style={{ padding: '0 4px', minHeight: 24, fontWeight: 700, color: isToday ? 'var(--dp-accent)' : undefined }}
                      title={`Open Daily Spread for ${cell.iso}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDateSelect(cell.iso);
                      }}
                    >
                      {cell.dayNum}
                    </button>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      style={{ width: 24, height: 24, border: 'none' }}
                      aria-label={`Add on ${cell.iso}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openNewEvent(cell.iso);
                      }}
                    >
                      <Plus size={11} />
                    </button>
                  </div>
                  {(showTasksBadge || showChoresBadge || daySnap.independentNotes.length > 0) && (
                    <div className="dp-row" style={{ gap: 4, fontSize: '0.66rem', flexWrap: 'wrap' }}>
                      {showTasksBadge && <span className="dp-pill" style={{ padding: '0 4px' }}>✓{daySnap.tasksDo.length}</span>}
                      {showChoresBadge && <span className="dp-pill" style={{ padding: '0 4px' }}>✨{daySnap.choresDue.length}</span>}
                      {daySnap.independentNotes.length > 0 && <span className="dp-pill" style={{ padding: '0 4px' }}>📝{daySnap.independentNotes.length}</span>}
                    </div>
                  )}
                  {dayEvs.slice(0, 3).map((ev) => (
                    <div
                      key={ev.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        openEventFocus(ev, cell.iso);
                      }}
                      style={{
                        fontSize: '0.7rem',
                        padding: '1px 4px',
                        borderRadius: 4,
                        background: `color-mix(in oklch, ${ev.color || 'var(--dp-accent)'} 22%, var(--dp-surface))`,
                        borderInlineStart: `3px solid ${ev.color || 'var(--dp-accent)'}`,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ev.payload.emoji ? `${ev.payload.emoji} ` : ''}{ev.title}
                    </div>
                  ))}
                  {dayEvs.length > 3 && (
                    <span className="dp-muted" style={{ fontSize: '0.68rem' }}>+{dayEvs.length - 3} more</span>
                  )}
                </div>
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      {/* View 2: Clean Sortable Agenda List View (Super Friendly on Phones & Desktops!) */}
      {calendarMode === 'agenda' && (
        <div className="dp-card dp-stack" style={{ padding: 14, gap: 8 }}>
          {agendaOccurrences.length === 0 ? (
            <p className="dp-muted" style={{ margin: 0 }}>No events match your current search or filters.</p>
          ) : (
            agendaOccurrences.map((item, idx) => {
              const ev = item.event;
              return (
                <div
                  key={`${ev.id}-${item.occurrenceDate}-${idx}`}
                  data-testid={`calendar-agenda-item-${ev.id}`}
                  className="dp-card dp-between"
                  style={{
                    padding: '10px 12px',
                    borderInlineStart: `4px solid ${ev.color || 'var(--dp-accent)'}`,
                    flexWrap: 'wrap',
                    gap: 8,
                    cursor: 'pointer',
                  }}
                  onClick={() => openEventFocus(ev, item.occurrenceDate)}
                >
                  <div className="dp-stack" style={{ gap: 2 }}>
                    <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <strong>
                        {ev.isImportant ? '★ ' : ''}
                        {ev.payload.emoji ? `${ev.payload.emoji} ` : ''}
                        {ev.title}
                      </strong>
                      <span className="dp-pill">{ev.category || 'Personal'}</span>
                      {ev.recurrence && <span className="dp-pill">🔁 {ev.recurrence.freq}</span>}
                      {(ev.sharedWithAll || (ev.sharedWithProfileIds?.length ?? 0) > 0) && <span className="dp-pill">🏡 Shared</span>}
                    </div>
                    <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                      {formatDateLocalized(item.occurrenceDate, settings.locale, { weekday: 'short', month: 'short', day: 'numeric' })} ·{' '}
                      {ev.payload.allDay
                        ? 'All Day'
                        : `${formatTimeDisplay(ev.payload.startTime || '09:00', settings.timeFormat)} – ${formatTimeDisplay(ev.payload.endTime || '10:00', settings.timeFormat)} (${item.durationMin}m)`}
                      {ev.payload.location ? ` · 📍 ${ev.payload.location}` : ''}
                    </div>
                  </div>
                  <div className="dp-row" style={{ gap: 6 }} onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={async () => {
                        await createRecord<CalendarEventPayload>(
                          'event',
                          `${ev.title} (Copy)`,
                          { ...ev.payload, startDate: item.occurrenceDate, endDate: item.occurrenceDate },
                          { color: ev.color, category: ev.category, sharedWithAll: ev.sharedWithAll, isImportant: ev.isImportant }
                        );
                        pushToast(`Duplicated "${ev.title}"`, { canUndo: true });
                      }}
                    >
                      <Copy size={13} /> Duplicate
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => openEditEvent(ev, item.occurrenceDate)}>
                      Edit
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* View 3: Main Multi-Day Virtualized Flow Grid */}
      {calendarMode === 'timeline' && (
      <div className="dp-flow-shell" style={{ position: 'relative' }}>
        {showCalDecor && <DecorCanvasOverlay spreadKey={`calendar:${activeDate}`} />}
        <div
          className={`dp-flow-scroll ${verticalScrollMode === 'full_page' ? 'dp-flow-scroll-full' : ''} ${horizontalScrollMode === 'fit' ? 'dp-flow-scroll-fit' : ''}`}
          data-vertical-scroll={verticalScrollMode}
          data-horizontal-scroll={horizontalScrollMode}
          style={{
            maxHeight: verticalScrollMode === 'full_page' ? 'none' : undefined,
            overflowY: verticalScrollMode === 'full_page' ? 'hidden' : 'auto',
            overflowX: horizontalScrollMode === 'fit' ? 'hidden' : 'auto',
          }}
          ref={scrollRef}
          onScroll={(e) => {
            const top = e.currentTarget.scrollTop;
            setCalendarUiState((prev) => (Math.abs(prev.scrollTop - top) > 12 ? { ...prev, scrollTop: top } : prev));
          }}
        >
          <div
            className="dp-flow-grid"
            style={{
              gridTemplateColumns:
                horizontalScrollMode === 'fit'
                  ? `${showDualTz ? 112 : 64}px repeat(${dayColumns.length}, minmax(0, 1fr))`
                  : `${showDualTz ? 112 : 64}px repeat(${dayColumns.length}, minmax(${calPrefs.dayMinWidthPx || 145}px, 1fr))`,
              minWidth:
                horizontalScrollMode === 'fit'
                  ? 0
                  : `${(showDualTz ? 112 : 64) + dayColumns.length * (calPrefs.dayMinWidthPx || 145)}px`,
              width: horizontalScrollMode === 'fit' ? '100%' : undefined,
              paddingBottom: verticalScrollMode === 'full_page' ? 8 : undefined,
            }}
          >
            {/* Corner */}
            <div className="dp-flow-day-header dp-flow-ruler" style={{ zIndex: 8 }}>
              Time
            </div>

            {/* Day Headers + Daily Planned Hours Badge + All-Day strip */}
            {dayColumns.map((d) => {
              const dayList = eventsByDay.get(d) ?? [];
              const allDayEvs = dayList.filter((x) => x.event.payload.allDay);
              const totalPlannedMin = dayList.reduce((total, entry) => total + entry.minutes, 0);
              const plannedHrsLabel = totalPlannedMin > 0 ? `${(totalPlannedMin / 60).toFixed(1).replace(/\.0$/, '')}h` : '';
              return (
                <div
                  key={d}
                  className="dp-flow-day-header"
                  style={{
                    background: d === logicalToday ? 'color-mix(in oklch, var(--dp-highlight) 50%, var(--dp-surface-2))' : undefined,
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setDateContextMenu({ dateIso: d, x: e.clientX, y: e.clientY });
                  }}
                >
                  <div className="dp-between">
                    <button
                      type="button"
                      className="dp-btn dp-btn-ghost dp-btn-sm"
                      style={{ padding: '2px 4px', textAlign: 'start', justifyContent: 'flex-start', fontWeight: 600 }}
                      title={`Open Daily Spread for ${d}`}
                      onClick={() => handleDateSelect(d)}
                    >
                      <span>
                        {formatDateLocalized(d, settings.locale, { weekday: 'short', month: 'short', day: 'numeric' })}
                        {plannedHrsLabel && (
                          <span className="dp-muted" style={{ fontSize: '0.7rem', marginInlineStart: 5 }}>({plannedHrsLabel})</span>
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="dp-icon-btn"
                      style={{ width: 26, height: 26 }}
                      aria-label={`Add event on ${d}`}
                      onClick={() => openNewEvent(d)}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                  {(showTaskPills || showChorePills) && (() => {
                    const snap = computeDaySnapshot(d, records, { visibleCalendarIds, logicalToday });
                    const showT = showTaskPills && snap.tasksDo.length > 0;
                    const showC = showChorePills && snap.choresDue.length > 0;
                    if (!showT && !showC) return null;
                    return (
                      <div className="dp-row" style={{ gap: 4, marginTop: 2, fontSize: '0.68rem', flexWrap: 'wrap' }}>
                        {showT && <span className="dp-pill" style={{ padding: '0 4px' }}>✓ {snap.tasksDo.length}</span>}
                        {showC && <span className="dp-pill" style={{ padding: '0 4px' }}>✨ {snap.choresDue.length}</span>}
                      </div>
                    );
                  })()}
                  {allDayEvs.map(({ event }) => (
                    <div
                      key={event.id}
                      onClick={() => openEventFocus(event, d)}
                      style={{
                        marginTop: 3,
                        padding: '2px 6px',
                        borderRadius: 4,
                        background: event.color || 'var(--dp-accent)',
                        color: 'var(--dp-on-accent)',
                        fontSize: '0.73rem',
                        cursor: 'pointer',
                      }}
                    >
                      {event.payload.emoji || ''} {event.title}
                    </div>
                  ))}
                </div>
              );
            })}

            {/* Sticky Time Ruler (honors visibleStartHour..visibleEndHour & sub-hour labels when zoomed in!) */}
            <div className="dp-flow-ruler" style={{ height: totalGridHeight, position: 'sticky' }}>
              {Array.from({ length: visibleHours }, (_, idx) => {
                const h = visibleStartHour + idx;
                const hhmm = `${String(h).padStart(2, '0')}:00`;
                const secondary = showDualTz
                  ? convertEventTimeZone(activeDate, hhmm, settings.defaultTimeZone, settings.secondaryTimeZone).timeHHMM
                  : null;
                return (
                  <div
                    key={h}
                    style={{
                      position: 'absolute',
                      top: idx * pxPerHour,
                      insetInline: 4,
                      fontSize: '0.72rem',
                      color: 'var(--dp-muted)',
                      borderTop: '1px solid var(--dp-border)',
                      paddingTop: 2,
                    }}
                  >
                    <div>{formatTimeDisplay(hhmm, settings.timeFormat)}</div>
                    {secondary && <div style={{ opacity: 0.7 }}>{secondary}</div>}
                  </div>
                );
              })}
            </div>

            {/* Day Columns with Customizable Major + Minor Interval Gridlines */}
            {dayColumns.map((d) => {
              const layout = dayLayouts.get(d);
              const positioned = layout?.positioned ?? [];
              const minorStepPx = Math.max(6, (gridStepMin / 60) * pxPerHour);
              const majorStepPx = Math.max(12, ((calPrefs.majorGridIntervalMin || 60) / 60) * pxPerHour);
              const thick = calPrefs.gridThicknessPx || 1;
              const bgLayers: string[] = [];
              if (calPrefs.showMajorGrid) {
                bgLayers.push(
                  `repeating-linear-gradient(to bottom, ${calPrefs.majorLineColor} 0 ${thick}px, transparent ${thick}px ${majorStepPx}px)`
                );
              }
              if (calPrefs.showMinorGrid && gridStepMin < (calPrefs.majorGridIntervalMin || 60)) {
                bgLayers.push(
                  `repeating-linear-gradient(to bottom, ${calPrefs.minorLineColor} 0 1px, transparent 1px ${minorStepPx}px)`
                );
              }
              return (
                <div
                  key={`col-${d}`}
                  style={{
                    position: 'relative',
                    height: totalGridHeight,
                    borderInlineEnd: `1px ${calPrefs.gridLineStyle || 'solid'} var(--dp-border)`,
                    backgroundImage: bgLayers.join(', ') || undefined,
                  }}
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const y = e.clientY - rect.top;
                    const rawMin = visibleStartMin + Math.floor(((y / totalGridHeight) * visibleTotalMin) / gridStepMin) * gridStepMin;
                    openNewEvent(d, minutesToTime(rawMin));
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={async (e) => {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const y = Math.max(0, e.clientY - rect.top);
                    const snappedMin = visibleStartMin + Math.floor(((y / totalGridHeight) * visibleTotalMin) / gridStepMin) * gridStepMin;
                    const slotTime = minutesToTime(snappedMin);

                    const actionId = e.dataTransfer.getData('application/x-dayplana-action');
                    if (actionId) {
                      await scheduleActionOnCalendar(actionId, d, slotTime);
                      pushToast(`Scheduled onto ${d} at ${slotTime}`, { canUndo: true });
                      return;
                    }

                    const rawEv = e.dataTransfer.getData('application/x-dayplana-event');
                    if (rawEv) {
                      const { id, occDate } = JSON.parse(rawEv) as { id: string; occDate: string };
                      const found = events.find((x) => x.id === id);
                      if (found) {
                        await moveEventToSlot(found, occDate, d, slotTime, e.altKey);
                      }
                    }
                  }}
                >
                  {/* Live Now line on today's column (timezone-aware, ticks every minute) */}
                  {d === logicalToday && (() => {
                    const curM = getZonedClockParts(nowClock, settings.defaultTimeZone).minutesOfDay;
                    if (curM < visibleStartMin || curM > visibleStartMin + visibleTotalMin) return null;
                    return (
                      <div
                        className="dp-now-line"
                        style={{ top: ((curM - visibleStartMin) / visibleTotalMin) * totalGridHeight }}
                      />
                    );
                  })()}

                  {positioned.map((pos) => {
                    const effectiveEndMin =
                      resizingPreview && resizingPreview.eventId === pos.event.id && resizingPreview.occDate === pos.occurrenceDate
                        ? resizingPreview.endMin
                        : pos.endMin;
                    if (effectiveEndMin <= visibleStartMin || pos.startMin >= visibleStartMin + visibleTotalMin) return null;
                    const topPx = ((pos.startMin - visibleStartMin) / visibleTotalMin) * totalGridHeight + pos.topOffsetPx;
                    const heightPx = Math.max(
                      gridStepMin >= 120 ? 22 : 34,
                      ((effectiveEndMin - pos.startMin) / visibleTotalMin) * totalGridHeight
                    );
                    const evColor = pos.event.color || 'var(--dp-accent)';
                    const isFilled = pos.event.payload.style === 'filled';
                    const isOutline = pos.event.payload.style === 'outline';
                    const prepPx = ((pos.event.payload.buffers?.prepMin ?? 0) / 60) * pxPerHour;
                    const decompPx = ((pos.event.payload.buffers?.decompressMin ?? 0) / 60) * pxPerHour;

                    return (
                      <React.Fragment key={pos.id}>
                        {prepPx > 0 && (
                          <div
                            style={{
                              position: 'absolute',
                              top: Math.max(0, topPx - prepPx),
                              height: prepPx,
                              left: `${pos.leftPct}%`,
                              width: `${pos.widthPct}%`,
                              background: `color-mix(in oklch, ${evColor} 22%, transparent)`,
                              borderInlineStart: `2px dashed ${evColor}`,
                              fontSize: '0.66rem',
                              paddingInline: 4,
                              pointerEvents: 'none',
                            }}
                          >
                            Prep {pos.event.payload.buffers?.prepMin}m
                          </div>
                        )}

                        <div
                          draggable
                          tabIndex={0}
                          className={`dp-flow-event ${selectedIds.has(pos.event.id) ? 'selected' : ''}`}
                          style={{
                            top: topPx,
                            height: heightPx,
                            left: `${pos.leftPct}%`,
                            width: `calc(${pos.widthPct}% - 3px)`,
                            zIndex: pos.zIndex,
                            background: isFilled
                              ? evColor
                              : isOutline
                                ? 'var(--dp-paper)'
                                : `color-mix(in oklch, ${evColor} 22%, var(--dp-paper))`,
                            color: isFilled ? '#ffffff' : 'var(--dp-ink)',
                            borderColor: evColor,
                            borderWidth: isOutline ? 2 : 1,
                            opacity: pos.event.status === 'done' ? 0.65 : 1,
                            fontSize: `${adaptiveFontPx}px`,
                          }}
                          onDragStart={(e) => {
                            e.dataTransfer.setData(
                              'application/x-dayplana-event',
                              JSON.stringify({ id: pos.event.id, occDate: pos.occurrenceDate })
                            );
                          }}
                          onTouchStart={() => {
                            // Touch-safe 350ms long-press activation; movement cancels so scrolling stays fluid
                            longPressFiredRef.current = false;
                            longPressTimerRef.current = window.setTimeout(() => {
                              longPressFiredRef.current = true;
                              setSelectedIds((prev) => new Set(prev).add(pos.event.id));
                            }, 350);
                          }}
                          onTouchMove={() => {
                            if (longPressTimerRef.current) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                          }}
                          onTouchEnd={() => {
                            if (longPressTimerRef.current) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                          }}
                          onKeyDown={(e) => {
                            // Alt+Arrow keyboard nudge by grid step (Section 04.05)
                            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                              e.preventDefault();
                              const delta = e.key === 'ArrowUp' ? -gridStepMin : gridStepMin;
                              const shifted = shiftZonedEventByMinutes(
                                pos.occurrenceDate,
                                pos.event.payload.startTime || '09:00',
                                pos.event.payload.timeZone || settings.defaultTimeZone,
                                delta
                              );
                              void moveEventToSlot(pos.event, pos.occurrenceDate, shifted.dateIso, shifted.timeHHMM);
                            }
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (longPressFiredRef.current) {
                              longPressFiredRef.current = false;
                              return;
                            }
                            if (e.shiftKey) {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(pos.event.id)) next.delete(pos.event.id);
                                else next.add(pos.event.id);
                                return next;
                              });
                              return;
                            }
                            openEventFocus(pos.event, pos.occurrenceDate);
                          }}
                        >
                          <div className="dp-between" style={{ gap: 4 }}>
                            <strong style={{ textDecoration: pos.event.status === 'done' ? 'line-through' : undefined }}>
                              {pos.event.isImportant ? '★ ' : ''}
                              {pos.event.payload.emoji ? `${pos.event.payload.emoji} ` : ''}
                              {pos.event.title}
                              {(pos.event.sharedWithAll || (pos.event.sharedWithProfileIds?.length ?? 0) > 0) ? ' 🏡' : ''}
                            </strong>
                            {pos.event.payload.linkedActionId && (
                              <input
                                type="checkbox"
                                checked={pos.event.status === 'done'}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => void completeActionAtomically(pos.event.id, { completedDateIso: d })}
                              />
                            )}
                          </div>
                          <div style={{ fontSize: '0.7rem', opacity: 0.9 }}>
                            {pos.labelShifted ? '↪ ' : ''}
                            {formatTimeDisplay(pos.event.payload.startTime || '09:00', settings.timeFormat)} –{' '}
                            {formatTimeDisplay(minutesToTime(effectiveEndMin), settings.timeFormat)}
                          </div>
                          <div
                            className="dp-flow-resize-handle"
                            role="separator"
                            aria-orientation="horizontal"
                            aria-label={`Resize duration of ${pos.event.title}`}
                            title={`Drag vertically to resize duration, or click to extend +${gridStepMin}m`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              resizeCleanup.current?.();
                              const pointerId = e.pointerId;
                              let frame = 0;
                              const startY = e.clientY;
                              const origEndMin = pos.endMin;
                              const minDur = Math.max(5, Math.min(15, gridStepMin));
                              let dragged = false;
                              let latestEndMin = origEndMin;

                              const commitEnd = (targetEndMin: number) => {
                                const clamped = Math.max(pos.startMin + minDur, Math.min(24 * 60 - 1, targetEndMin));
                                const nextEnd = minutesToTime(clamped);
                                if (pos.event.recurrence) {
                                  setPendingScopeEdit({
                                    masterId: pos.event.id,
                                    occDate: pos.occurrenceDate,
                                    mode: 'edit',
                                    patch: { endTime: nextEnd },
                                  });
                                } else {
                                  void updateRecord<CalendarEventPayload>(
                                    pos.event.id,
                                    (c) => ({
                                      ...c,
                                      payload: { ...c.payload, endTime: nextEnd },
                                    }),
                                    { undoLabel: `Resized "${pos.event.title}"` }
                                  );
                                }
                              };

                              const onMove = (evMove: PointerEvent) => {
                                if (evMove.pointerId !== pointerId) return;
                                const dy = evMove.clientY - startY;
                                if (Math.abs(dy) >= 4) dragged = true;
                                if (!dragged) return;
                                const deltaMin = Math.round(((dy / Math.max(1, totalGridHeight)) * visibleTotalMin) / gridStepMin) * gridStepMin;
                                latestEndMin = Math.max(pos.startMin + minDur, Math.min(24 * 60, origEndMin + deltaMin));
                                if (!frame) frame = requestAnimationFrame(() => { frame = 0; setResizingPreview({ eventId: pos.event.id, occDate: pos.occurrenceDate, endMin: latestEndMin }); });
                              };

                              const cleanup = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                                window.removeEventListener('pointercancel', onCancel);
                                if (frame) cancelAnimationFrame(frame);
                                resizeCleanup.current = null;
                              };
                              const onCancel = (event: PointerEvent) => { if (event.pointerId !== pointerId) return; cleanup(); setResizingPreview(null); };
                              const onUp = (event: PointerEvent) => {
                                if (event.pointerId !== pointerId) return;
                                cleanup();
                                setResizingPreview(null);
                                if (dragged) {
                                  if (latestEndMin !== origEndMin) commitEnd(latestEndMin);
                                } else {
                                  commitEnd(origEndMin + gridStepMin);
                                }
                              };

                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                              window.addEventListener('pointercancel', onCancel);
                              resizeCleanup.current = cleanup;
                            }}
                            onClick={(e) => {
                              // Click extension is handled cleanly on pointerUp when not dragged
                              e.stopPropagation();
                            }}
                          />
                        </div>

                        {decompPx > 0 && (
                          <div
                            style={{
                              position: 'absolute',
                              top: topPx + heightPx,
                              height: decompPx,
                              left: `${pos.leftPct}%`,
                              width: `${pos.widthPct}%`,
                              background: `color-mix(in oklch, ${evColor} 16%, transparent)`,
                              borderInlineStart: `2px dashed ${evColor}`,
                              fontSize: '0.66rem',
                              paddingInline: 4,
                              pointerEvents: 'none',
                            }}
                          >
                            Decompress {pos.event.payload.buffers?.decompressMin}m
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      )}

      {/* ICS Interoperability Bar (Section 08.04) */}
      <div className="dp-card dp-between" style={{ padding: 10 }}>
        <div className="dp-row">
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={() => {
              const ics = exportEventsToIcs(events);
              triggerBrowserDownload(ics, `planaday-calendar-${logicalToday}.ics`, 'text/calendar');
              pushToast(`Exported ${events.length} events to .ics`);
            }}
          >
            <Download size={14} /> Export .ics
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => icsInputRef.current?.click()}>
            <Upload size={14} /> Import .ics
          </button>
          <input
            ref={icsInputRef}
            type="file"
            accept=".ics,text/calendar"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await handleImportIcs(await f.text());
              e.target.value = '';
            }}
          />
        </div>
        <div className="dp-row">
          <input
            className="dp-input"
            style={{ width: 240, padding: '4px 8px', fontSize: '0.82rem' }}
            placeholder="Subscribe read-only ICS feed URL…"
            value={icsFeedUrl}
            onChange={(e) => setIcsFeedUrl(e.target.value)}
          />
          <button
            type="button"
            className="dp-btn dp-btn-sm"
            onClick={async () => {
              if (!icsFeedUrl.trim()) return;
              try {
                const res = await fetch(`${settings.syncServerUrl.replace(/\/+$/, '')}/api/proxy/ics`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ url: icsFeedUrl.trim() }),
                });
                const json = (await res.json()) as { ok?: boolean; icsText?: string; error?: string };
                if (json.ok && json.icsText) await handleImportIcs(json.icsText);
                else pushToast(json.error || 'Connect Docker Sync mode to proxy external ICS feeds', { tone: 'warn' });
              } catch {
                pushToast('External ICS proxy requires Docker Sync server; you can still import local .ics files offline.', { tone: 'warn' });
              }
            }}
          >
            Fetch ICS Feed
          </button>
        </div>
      </div>

      {/* Phone Mode Floating Action Button — positioned strictly above measured shell bottom insets */}
      {isPhone && (
        <button
          type="button"
          className="dp-phone-fab"
          aria-label="New calendar event"
          data-testid="calendar-phone-fab"
          onClick={() => openNewEvent(activeDate)}
        >
          <Plus size={20} aria-hidden="true" /> New
        </button>
      )}

      {/* Focused Event Details Sheet (Phone Mode — Prompt 2.1 Checkpoint G) */}
      <ModalDialog
        open={Boolean(focusedEvent)}
        onClose={() => setFocusedEvent(null)}
        sheet
        title={focusedEvent ? `${focusedEvent.ev.payload.emoji ? `${focusedEvent.ev.payload.emoji} ` : ''}${focusedEvent.ev.title}` : 'Event Details'}
        footer={
          focusedEvent ? (
            <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="dp-btn dp-btn-danger dp-btn-sm"
                onClick={async () => {
                  const target = focusedEvent;
                  setFocusedEvent(null);
                  if (target.ev.recurrence) {
                    setPendingScopeEdit({ masterId: target.ev.id, occDate: target.occDate, mode: 'delete' });
                    return;
                  }
                  await softDeleteRecord(target.ev.id);
                  pushToast('Moved event to Trash', { canUndo: true });
                }}
              >
                Move to Trash
              </button>
              <div className="dp-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    const target = focusedEvent;
                    setFocusedEvent(null);
                    await createRecord<CalendarEventPayload>(
                      'event',
                      `${target.ev.title} (Copy)`,
                      { ...target.ev.payload, startDate: target.occDate, endDate: target.occDate },
                      { color: target.ev.color, category: target.ev.category, sharedWithAll: target.ev.sharedWithAll, isImportant: target.ev.isImportant }
                    );
                    pushToast(`Duplicated "${target.ev.title}"`, { canUndo: true });
                  }}
                >
                  <Copy size={13} /> Duplicate
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={() => {
                    const target = focusedEvent;
                    setFocusedEvent(null);
                    openEditEvent(target.ev, target.occDate);
                  }}
                >
                  Edit Event
                </button>
              </div>
            </div>
          ) : undefined
        }
      >
        {focusedEvent && (
          <div className="dp-stack" style={{ gap: 10 }} data-testid="calendar-event-detail-sheet">
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="dp-pill">{focusedEvent.ev.category || 'Personal'}</span>
              {focusedEvent.ev.payload.eventStatus && <span className="dp-pill">{focusedEvent.ev.payload.eventStatus}</span>}
              {focusedEvent.ev.recurrence && <span className="dp-pill">🔁 Repeats {focusedEvent.ev.recurrence.freq}</span>}
              {focusedEvent.ev.isImportant && <span className="dp-pill">★ Important</span>}
            </div>
            <div className="dp-card dp-stack" style={{ padding: 10, gap: 4 }}>
              <strong>
                {formatDateLocalized(focusedEvent.occDate, settings.locale, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
              </strong>
              <span className="dp-muted" style={{ fontSize: '0.88rem' }}>
                {focusedEvent.ev.payload.allDay
                  ? 'All day'
                  : `${formatTimeDisplay(focusedEvent.ev.payload.startTime || '09:00', settings.timeFormat)} – ${formatTimeDisplay(focusedEvent.ev.payload.endTime || '10:00', settings.timeFormat)}`}
                {focusedEvent.ev.payload.timeZone && !focusedEvent.ev.payload.floating ? ` · ${focusedEvent.ev.payload.timeZone}` : ''}
              </span>
              {focusedEvent.ev.payload.location && <span style={{ fontSize: '0.86rem' }}>📍 {focusedEvent.ev.payload.location}</span>}
              {focusedEvent.ev.payload.notes && <p style={{ margin: '4px 0 0', fontSize: '0.86rem', whiteSpace: 'pre-wrap' }}>{focusedEvent.ev.payload.notes}</p>}
            </div>
            <RelatedRecordsPanel
              record={focusedEvent.ev}
              compact
              defaultNoteDateIso={focusedEvent.occDate}
              onNavigate={() => setFocusedEvent(null)}
            />
          </div>
        )}
      </ModalDialog>

      {/* Event Editor Modal — Progressive Disclosure (Section 08.01) */}
      <ModalDialog
        open={editorOpen}
        onClose={requestEditorClose}
        sheet={isPhone}
        title={editingId ? 'Edit Calendar Event' : 'New Calendar Event'}
        footer={
          <div className="dp-between" style={{ width: '100%', flexWrap: 'wrap', gap: 8 }}>
            {editingId ? (
              <div className="dp-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-danger dp-btn-sm"
                  onClick={async () => {
                    const existing = events.find((ev) => ev.id === editingId);
                    if (existing?.recurrence) {
                      setEditorOpen(false);
                      setPendingScopeEdit({ masterId: editingId, occDate: editingOccDate, mode: 'delete' });
                      return;
                    }
                    await softDeleteRecord(editingId);
                    setEditorOpen(false);
                    pushToast('Moved event to Trash', { canUndo: true });
                  }}
                >
                  Move to Trash
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    await createRecord<CalendarEventPayload>(
                      'event',
                      `${title.trim() || 'Event'} (Copy)`,
                      {
                        startDate,
                        endDate: endDate >= startDate ? endDate : startDate,
                        startTime: allDay ? undefined : startTime,
                        endTime: allDay ? undefined : endTime,
                        allDay,
                        floating,
                        timeZone,
                        style,
                        emoji,
                        eventStatus,
                        importance,
                        location: location.trim() || undefined,
                        url: url.trim() || undefined,
                        notes: notes.trim() || undefined,
                        remindersMin: reminderLeadMin >= 0 ? [reminderLeadMin] : [],
                      },
                      { color, category, sharedWithAll, sharedWithProfileIds, isImportant }
                    );
                    setEditorOpen(false);
                    pushToast(`Duplicated "${title.trim()}"`, { canUndo: true });
                  }}
                >
                  <Copy size={14} /> Duplicate
                </button>
              </div>
            ) : (
              <span />
            )}
            <div className="dp-row" style={{ gap: 6 }}>
              <button type="button" className="dp-btn" onClick={requestEditorClose}>
                Cancel
              </button>
              <button type="submit" form="dp-cal-event-form" className="dp-btn dp-btn-primary" disabled={editorHasInvalidField}
                title={editorHasInvalidField ? 'Fix the highlighted number first' : undefined}>
                Save Event
              </button>
            </div>
          </div>
        }
      >
        <form id="dp-cal-event-form" className="dp-stack" onSubmit={guardForm('form-1', handleSaveEvent)}>
          {/* Editable Templates */}
          <div className="dp-row" style={{ gap: 6 }}>
            {EVENT_TEMPLATES.map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  if (!title) setTitle(tpl.name);
                  setEmoji(tpl.emoji);
                  setColor(tpl.color);
                  setStyle(tpl.style);
                  setEndTime(minutesToTime(timeToMinutes(startTime) + tpl.duration));
                }}
              >
                {tpl.emoji} {tpl.name}
              </button>
            ))}
          </div>

          {/* Basic Fields Upfront */}
          <input
            autoFocus
            required
            className="dp-input"
            placeholder="Event title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <div className="dp-grid-2" style={{ gap: 10 }}>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">Start Date</span>
              <input type="date" className="dp-input" value={startDate} onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value); }} />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">End Date</span>
              <input type="date" className="dp-input" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>

          {!allDay && (
            <div className="dp-row">
              <input type="time" className="dp-input" style={{ width: 130 }} value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              <span>→</span>
              <input type="time" className="dp-input" style={{ width: 130 }} value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              {[15, 30, 45, 60, 90, 120].map((d) => (
                <button
                  key={d}
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const endTot = timeToMinutes(startTime) + d;
                    if (endTot >= 1440) {
                      setEndDate(addDaysIso(startDate, Math.floor(endTot / 1440)));
                      setEndTime(minutesToTime(endTot % 1440));
                    } else {
                      setEndDate(startDate);
                      setEndTime(minutesToTime(endTot));
                    }
                  }}
                >
                  {d}m
                </button>
              ))}
            </div>
          )}

          {dstCheck?.ambiguousOrSkipped && (
            <div className="dp-banner" style={{ margin: 0 }}>
              ⚠️ {dstCheck.warning} Will resolve safely to {dstCheck.resolvedTime}.
            </div>
          )}

          {/* Calendar Layer Selector */}
          <label className="dp-row" style={{ gap: 8 }}>
            <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Calendar Layer:</span>
            <select
              aria-label="Calendar layer"
              className="dp-select"
              style={{ width: 'auto', flex: 1 }}
              value={selectedCalId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedCalId(nextId);
                const layer = calendars.find((c) => c.id === nextId);
                if (layer && !editingId) setColor(layer.color);
              }}
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name}
                </option>
              ))}
            </select>
          </label>

          {/* Visual Selectable Event Category Chips + Custom Category Creator */}
          <div className="dp-stack" style={{ gap: 6 }}>
            <div className="dp-between">
              <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Category (pick a preset below or type any custom category)</span>
              <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" onClick={() => setShowAddCat((v) => !v)}>
                + Save New Preset
              </button>
            </div>
            <input
              list="dp-event-cats"
              className="dp-input"
              placeholder="Pick or type any category…"
              value={category}
              onChange={(e) => {
                const val = e.target.value;
                setCategory(val);
                const match = settings.eventCategories.find((c) => c.name.toLowerCase() === val.toLowerCase());
                if (match) {
                  setColor(match.color);
                  setEmoji(match.emoji);
                }
              }}
            />
            <datalist id="dp-event-cats">
              {settings.eventCategories.map((c) => <option key={c.id} value={c.name} />)}
            </datalist>
            <div className="dp-row" style={{ gap: 5 }}>
              {settings.eventCategories.map((cat) => {
                const active = category === cat.name;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`dp-btn dp-btn-sm ${active ? 'dp-btn-primary' : ''}`}
                    style={
                      active
                        ? { background: cat.color, borderColor: cat.color, color: '#fff' }
                        : { borderInlineStart: `3px solid ${cat.color}` }
                    }
                    onClick={() => {
                      setCategory(cat.name);
                      setColor(cat.color);
                      setEmoji(cat.emoji);
                    }}
                  >
                    {cat.emoji} {cat.name}
                  </button>
                );
              })}
            </div>
            {showAddCat && (
              <div className="dp-row" style={{ gap: 6 }}>
                <input
                  className="dp-input"
                  style={{ width: 52, textAlign: 'center' }}
                  value={newCatEmoji}
                  onChange={(e) => setNewCatEmoji(e.target.value)}
                  aria-label="Category emoji"
                />
                <input
                  className="dp-input"
                  style={{ flex: 1 }}
                  placeholder="New category name (e.g., Kids Sports)…"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                />
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={() => {
                    const nm = newCatName.trim();
                    if (!nm) return;
                    const created = {
                      id: `cat_${Date.now().toString(36)}`,
                      name: nm,
                      emoji: newCatEmoji.trim() || '🏷️',
                      color,
                    };
                    void patchSettings({ eventCategories: [...settings.eventCategories, created] });
                    setCategory(created.name);
                    setEmoji(created.emoji);
                    setNewCatName('');
                    setShowAddCat(false);
                    pushToast(`Added category "${created.name}"`);
                  }}
                >
                  Save Category
                </button>
              </div>
            )}
          </div>

          <div className="dp-row">
            <label className="dp-row" style={{ gap: 5, fontSize: '0.84rem' }}>
              <span className="dp-muted">Color:</span>
              <input type="color" aria-label="Event color" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            <label className="dp-row" style={{ gap: 5, fontSize: '0.84rem' }}>
              <span className="dp-muted">Remind:</span>
              <select
                aria-label="Event notification lead time"
                className="dp-select"
                style={{ width: 'auto', padding: '3px 8px' }}
                value={reminderLeadMin}
                onChange={(e) => setReminderLeadMin(Number(e.target.value))}
              >
                <option value={-1}>No reminder</option>
                <option value={0}>At start time</option>
                <option value={5}>5 min before</option>
                <option value={10}>10 min before</option>
                <option value={15}>15 min before</option>
                <option value={30}>30 min before</option>
                <option value={60}>1 hour before</option>
              </select>
            </label>
            <label className="dp-row">
              <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
              <span>All-day</span>
            </label>
          </div>

          {/* Per-Event Specific Notification & Sound Overrides (Defaults to Global Settings) */}
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, fontSize: '0.82rem' }}>
              <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={evNotifyEnabled} onChange={(e) => setEvNotifyEnabled(e.target.checked)} />
                <strong>Notify for this event</strong>
              </label>
              <label className="dp-row" style={{ gap: 5 }}>
                <span className="dp-muted">Sound:</span>
                <select
                  aria-label="Per-event alert sound"
                  className="dp-select"
                  style={{ width: 'auto', padding: '3px 8px' }}
                  value={evCustomSound}
                  onChange={(e) => setEvCustomSound(e.target.value)}
                >
                  <option value="default">Use Default ({settings.notificationPrefs.chimeStyle})</option>
                  <option value="bell">🔔 Bell Chime</option>
                  <option value="soft">🌿 Soft Tone</option>
                  <option value="marimba">🎵 Marimba</option>
                  <option value="bright">✨ Bright Chime</option>
                  <option value="classic_alarm">⏰ Classic Alarm</option>
                  {ALARM_RINGTONES.map((rt) => (
                    <option key={rt.id} value={rt.id}>{rt.emoji} {rt.name}</option>
                  ))}
                  {(settings.customRingtones ?? []).map((cr) => (
                    <option key={cr.hash} value={`blob:${cr.hash}`}>🎶 {cr.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const vol = (evCustomVolume !== '' ? Number(evCustomVolume) : settings.notificationPrefs.volume) / 100;
                    const snd = evCustomSound === 'default' ? settings.notificationPrefs.chimeStyle : evCustomSound;
                    if (['soft', 'bell', 'marimba', 'classic_alarm', 'woodblock', 'bright'].includes(snd)) {
                      audioEngine.playChime(snd as 'bell', vol);
                    } else {
                      void audioEngine.playRingtoneOnce(snd, vol);
                    }
                  }}
                >
                  ▶
                </button>
              </label>
              <div style={{ width: 150 }}>
                <PercentageInput
                  label={`Vol % (blank = ${settings.notificationPrefs.volume}%)`}
                  min={0}
                  max={100}
                  allowEmpty
                  placeholder={String(settings.notificationPrefs.volume)}
                  value={evCustomVolume.trim() === '' ? null : Number(evCustomVolume)}
                  onCommit={(v) => setEvCustomVolume(v === null ? '' : String(v))}
                  onValidityChange={(ok) => markEditorField('volume', ok)}
                />
              </div>
            </div>
          </div>

          {/* Family Sharing & Important Notice Controls */}
          <div className="dp-card dp-stack" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
            <div className="dp-row" style={{ gap: 12 }}>
              <label className="dp-row" style={{ fontSize: '0.84rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={sharedWithAll} onChange={(e) => setSharedWithAll(e.target.checked)} />
                <span>🏡 Share with Everyone (Family)</span>
              </label>
              <label className="dp-row" style={{ fontSize: '0.84rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={isImportant} onChange={(e) => setIsImportant(e.target.checked)} />
                <span>★ Mark Important Notice</span>
              </label>
            </div>
            {!sharedWithAll && settings.familyProfiles.length > 1 && (
              <div className="dp-row" style={{ gap: 6, fontSize: '0.8rem' }}>
                <span className="dp-muted">Or share with specific members:</span>
                {settings.familyProfiles.map((prof) => {
                  const checked = sharedWithProfileIds.includes(prof.id);
                  return (
                    <label key={prof.id} className="dp-row" style={{ gap: 4, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSharedWithProfileIds((prev) =>
                            e.target.checked ? [...prev, prof.id] : prev.filter((id) => id !== prof.id)
                          )
                        }
                      />
                      <span>{prof.emoji} {prof.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* Progressive Disclosure: Advanced Fields Behind More Options */}
          <details className="dp-details">
            <summary>More options (Recurrence, IANA Timezone, Buffer Wings, Style, Location & Notes)</summary>
            <div className="dp-stack" style={{ marginTop: 12 }}>
              <div className="dp-grid-3" style={{ gap: 8 }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Style</span>
                  <select className="dp-select" value={style} onChange={(e) => setStyle(e.target.value as 'soft' | 'filled' | 'outline')}>
                    <option value="soft">Soft</option>
                    <option value="filled">Filled</option>
                    <option value="outline">Outline</option>
                  </select>
                </label>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Status</span>
                  <select className="dp-select" value={eventStatus} onChange={(e) => setEventStatus(e.target.value as 'confirmed' | 'tentative' | 'canceled')}>
                    <option value="confirmed">Confirmed</option>
                    <option value="tentative">Tentative</option>
                    <option value="canceled">Canceled</option>
                  </select>
                </label>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Importance</span>
                  <select className="dp-select" value={importance} onChange={(e) => setImportance(e.target.value as 'normal' | 'must_do' | 'optional')}>
                    <option value="normal">Normal</option>
                    <option value="must_do">Must-Do (Calm Mode)</option>
                    <option value="optional">Optional</option>
                  </select>
                </label>
              </div>

              <div className="dp-grid-2" style={{ gap: 8 }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">IANA Timezone</span>
                  <select className="dp-select" value={timeZone} onChange={(e) => setTimeZone(e.target.value)} disabled={floating}>
                    {COMMON_TIMEZONES.map((z) => (
                      <option key={z} value={z}>{z}</option>
                    ))}
                  </select>
                </label>
                <label className="dp-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                  <input type="checkbox" checked={floating} onChange={(e) => setFloating(e.target.checked)} />
                  <span>Floating local date (never shifts when traveling)</span>
                </label>
              </div>

              <div className="dp-grid-3" style={{ gap: 8 }}>
                <IntegerInput label="Prep Buffer (m)" min={0} max={180} value={prepMin} onCommit={(v) => { if (v !== null) setPrepMin(v); }} onValidityChange={(ok) => markEditorField('prep', ok)} />
                <IntegerInput label="Travel Buffer (m)" min={0} max={180} value={travelMin} onCommit={(v) => { if (v !== null) setTravelMin(v); }} onValidityChange={(ok) => markEditorField('travel', ok)} />
                <IntegerInput label="Decompress (m)" min={0} max={180} value={decompressMin} onCommit={(v) => { if (v !== null) setDecompressMin(v); }} onValidityChange={(ok) => markEditorField('decompress', ok)} />
              </div>

              <div className="dp-grid-2" style={{ gap: 8 }}>
                <input className="dp-input" placeholder="Location" value={location} onChange={(e) => setLocation(e.target.value)} />
                <input className="dp-input" placeholder="HTTPS URL" value={url} onChange={(e) => setUrl(e.target.value)} />
              </div>

              {/* Recurrence Builder with live 5-occurrence preview */}
              <div className="dp-card dp-stack" style={{ padding: 10 }}>
                <div className="dp-row">
                  <select
                    aria-label="Recurrence frequency"
                    className="dp-select"
                    style={{ width: 'auto' }}
                    value={recurFreq}
                    onChange={(e) => setRecurFreq(e.target.value as typeof recurFreq)}
                  >
                    <option value="none">Does not repeat</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                  {recurFreq !== 'none' && (
                    <>
                      <span>Every</span>
                      <div style={{ width: 84 }}>
                        <IntegerInput label="Repeat interval" hideLabel min={1} max={99} value={recurInterval} onCommit={(v) => { if (v !== null) setRecurInterval(v); }} onValidityChange={(ok) => markEditorField('interval', ok)} />
                      </div>
                      <label className="dp-row">
                        <input type="checkbox" checked={recurSkipWeekends} onChange={(e) => setRecurSkipWeekends(e.target.checked)} />
                        <span>Skip weekends</span>
                      </label>
                      <input type="date" aria-label="Repeat until" className="dp-input" style={{ width: 'auto' }} value={recurUntil} onChange={(e) => setRecurUntil(e.target.value)} />
                    </>
                  )}
                </div>
                {recurFreq === 'weekly' && (
                  <div className="dp-row">
                    {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((lbl, idx) => (
                      <button
                        key={lbl}
                        type="button"
                        className={`dp-btn dp-btn-sm ${recurWeekdays.includes(idx) ? 'dp-btn-primary' : ''}`}
                        onClick={() =>
                          setRecurWeekdays((prev) =>
                            prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx].sort()
                          )
                        }
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}
                {recurPreview.length > 0 && (
                  <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                    Next 5 occurrences: {recurPreview.join(' · ')}
                  </div>
                )}
              </div>

              <textarea className="dp-textarea" placeholder="Notes / agenda…" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </details>

          {editingId && (() => {
            const curEv = events.find((ev) => ev.id === editingId);
            return curEv ? (
              <RelatedRecordsPanel
                record={curEv}
                compact
                defaultNoteDateIso={startDate}
                onNavigate={() => setEditorOpen(false)}
              />
            ) : null;
          })()}
        </form>
      </ModalDialog>
      <ConfirmSheet open={editorDiscardOpen} title={editingId ? 'Discard changes to this event?' : 'Discard this event?'}
        message="Your changes in this form have not been saved." confirmLabel="Discard" cancelLabel="Keep editing"
        onCancel={() => setEditorDiscardOpen(false)}
        onConfirm={() => { setEditorDiscardOpen(false); setEditorOpen(false); }} />

      {/* Recurring Scope Prompt Modal (Section 08.03) */}
      <ModalDialog
        open={Boolean(pendingScopeEdit)}
        onClose={() => setPendingScopeEdit(null)}
        sheet={isPhone}
        title={pendingScopeEdit?.mode === 'delete' ? 'Delete Recurring Event — Choose Scope' : 'Edit Recurring Event — Choose Scope'}
      >
        <p className="dp-muted" style={{ margin: 0 }}>
          {pendingScopeEdit?.mode === 'delete'
            ? `Remove just this occurrence (${pendingScopeEdit?.occDate}), this and all following occurrences, or the entire series?`
            : `Apply this change to just this occurrence (${pendingScopeEdit?.occDate}), this and all following occurrences, or the entire series?`}
        </p>
        <div className="dp-stack">
          {(
            [
              ['this', 'This occurrence only'],
              ['following', 'This and following occurrences'],
              ['series', 'Entire series'],
            ] as Array<[RecurringEditScope, string]>
          ).map(([scope, label]) => (
            <button
              key={scope}
              type="button"
              className={`dp-btn ${pendingScopeEdit?.mode === 'delete' && scope === 'series' ? 'dp-btn-danger' : ''}`}
              onClick={async () => {
                if (!pendingScopeEdit) return;
                if (pendingScopeEdit.mode === 'delete') {
                  await applyRecurringEventDelete(pendingScopeEdit.masterId, pendingScopeEdit.occDate, scope);
                  setPendingScopeEdit(null);
                  pushToast(`Removed recurring event (${label})`, { canUndo: true });
                } else if (pendingScopeEdit.patch) {
                  await applyRecurringEventEdit(
                    pendingScopeEdit.masterId,
                    pendingScopeEdit.occDate,
                    scope,
                    pendingScopeEdit.patch
                  );
                  setPendingScopeEdit(null);
                  pushToast(`Updated recurring event (${label})`, { canUndo: true });
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Conflict Inspector Modal (Section 07.02) */}
      <ModalDialog open={conflictOpen} onClose={() => setConflictOpen(false)} sheet={isPhone} title="Conflict Inspector">
        {allConflicts.length === 0 ? (
          <p className="dp-muted">No overlapping time windows in the current range.</p>
        ) : (
          <div className="dp-stack">
            {allConflicts.map((c, idx) => (
              <div key={idx} className="dp-card dp-between" style={{ padding: 10 }}>
                <div>
                  <strong>{c.titles.join(' ↔ ')}</strong>
                  <div className="dp-muted" style={{ fontSize: '0.82rem' }}>
                    {c.dateIso} · Overlap window: {minutesToTime(c.startMin)} – {minutesToTime(c.endMin)}
                  </div>
                </div>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => {
                    const ev = events.find((e) => e.id === c.eventIds[0]);
                    if (ev) {
                      setConflictOpen(false);
                      openEditEvent(ev, c.dateIso);
                    }
                  }}
                >
                  Edit Event
                </button>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>
      {/* Compact Day Agenda Preview Modal (when calendarDateClickAction === 'preview') */}
      <ModalDialog
        open={Boolean(previewDateIso)}
        onClose={() => setPreviewDateIso(null)}
        sheet={isPhone}
        title={previewDateIso ? `Day Agenda · ${formatDateLocalized(previewDateIso, settings.locale, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}` : 'Day Agenda'}
        footer={
          previewDateIso ? (
            <div className="dp-between" style={{ width: '100%', gap: 8, flexWrap: 'wrap' }}>
              <div className="dp-row" style={{ gap: 6 }}>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => { const d = previewDateIso; setPreviewDateIso(null); openNewEvent(d); }}>
                  + New Event
                </button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => { setPreviewDateIso(null); setActiveView('tasks'); }}>
                  Open Tasks
                </button>
              </div>
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-btn-primary"
                onClick={() => {
                  const d = previewDateIso;
                  setPreviewDateIso(null);
                  openPeriodSpread('day', d);
                }}
              >
                Open Full Daily Spread →
              </button>
            </div>
          ) : undefined
        }
      >
        {previewDateIso && (() => {
          const snap = computeDaySnapshot(previewDateIso, records, { visibleCalendarIds, logicalToday });
          return (
            <div className="dp-stack" style={{ gap: 10 }}>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="dp-pill">Events: {snap.events.length}</span>
                <span className="dp-pill">Tasks: {snap.tasksDo.length}</span>
                <span className="dp-pill">Chores due: {snap.choresDue.length}</span>
                <span className="dp-pill">Notes: {snap.notes.length}</span>
              </div>
              {snap.events.length === 0 && snap.tasksDo.length === 0 && snap.choresDue.length === 0 ? (
                <p className="dp-muted" style={{ margin: 0 }}>Nothing scheduled on {previewDateIso} yet. Open Daily Spread to start planning.</p>
              ) : (
                <div className="dp-stack" style={{ gap: 6 }}>
                  {snap.events.slice(0, 6).map((ev) => (
                    <div key={ev.id} className="dp-between" style={{ padding: '4px 8px', borderRadius: 6, background: 'var(--dp-surface-2)' }}>
                      <span>{ev.payload.emoji || '📌'} {ev.title}</span>
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>{ev.payload.allDay ? 'All day' : `${ev.payload.startTime}–${ev.payload.endTime}`}</span>
                    </div>
                  ))}
                  {snap.tasksDo.slice(0, 6).map((t) => (
                    <div key={t.id} className="dp-between" style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--dp-border)' }}>
                      <span>{t.status === 'done' ? '✓' : '○'} {t.title}</span>
                      <span className="dp-pill">Task</span>
                    </div>
                  ))}
                  {snap.choresDue.slice(0, 4).map((c) => (
                    <div key={c.id} className="dp-between" style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--dp-border)' }}>
                      <span>✨ {c.title}</span>
                      <span className="dp-pill">{c.payload.room}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
      </ModalDialog>

      {/* Date Context Menu (Desktop Right-Click & Mobile Long-Press) */}
      <ModalDialog
        open={Boolean(dateContextMenu)}
        onClose={() => setDateContextMenu(null)}
        sheet={isPhone}
        title={dateContextMenu ? `Actions for ${dateContextMenu.dateIso}` : 'Date Actions'}
      >
        {dateContextMenu && (
          <div className="dp-stack" style={{ gap: 6 }}>
            <button
              type="button"
              className="dp-btn dp-btn-primary"
              onClick={() => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                openPeriodSpread('day', d);
              }}
            >
              Open Daily Spread ({dateContextMenu.dateIso})
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={() => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                openPeriodSpread('week', d);
              }}
            >
              Open Weekly Spread
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={() => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                openPeriodSpread('month', d);
              }}
            >
              Open Monthly Spread
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={() => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                openNewEvent(d);
              }}
            >
              + New Event on {dateContextMenu.dateIso}
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={async () => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                const created = await createIndependentDailyNote(d, `Note for ${d}`, {
                  workspaceId: settings.activeWorkspaceId,
                  ownerProfileId: settings.activeProfileId === 'all' ? null : settings.activeProfileId,
                });
                setSelectedNoteId(created.id);
                setActiveDate(d);
                setActiveView('notes');
              }}
            >
              + New Independent Note for {dateContextMenu.dateIso}
            </button>
            <button
              type="button"
              className="dp-btn"
              onClick={async () => {
                const d = dateContextMenu.dateIso;
                setDateContextMenu(null);
                await createRecord('task', `Task for ${d}`, { subtasks: [] }, { doDate: d });
                setActiveDate(d);
                setActiveView('tasks');
                pushToast(`Created task for ${d}`, { canUndo: true });
              }}
            >
              + New Task for {dateContextMenu.dateIso}
            </button>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};
