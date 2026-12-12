import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  createDefaultSettings,
  createId,
  db,
  DEFAULT_AI_CONFIG,
  DEFAULT_AUDIO_ROUTING_PREFS,
  DEFAULT_ENTITLEMENT_STATE,
  DEFAULT_GPU_CONFIG,
  DEFAULT_HOME_ASSISTANT_CONFIG,
  DEFAULT_MOBILE_NAV_CONFIG,
  DEFAULT_MODULE_PREFS,
  DEFAULT_MUSIC_CONFIG,
  DEFAULT_SYNC_POLICY,
  getDevicePrefs,
  getOrInitSettings,
  getStorageHealth,
  mergeSettingsObject,
  requestPersistentStorage,
  saveDevicePrefs,
  subscribeDevicePrefs,
  updateSettings,
  type DeviceLocalPrefs,
  type StorageHealth,
} from './db';
import { subscribeCredentialStorage } from './credentialStore';
import { filterRecordsByViewScope, isRecordVisibleForProfile } from './recordVisibility';
import { evaluateAutomations, registerAutomationRuntime } from './automations';
import { applyStopwatchCommand } from './stopwatchService';
import { computeLogicalDateIso, ensureTemporal, formatTimeDisplay } from './temporal';
import { dueEventReminders } from './eventReminders';
import { parseSettingsHash } from './settingsCategories';
import { parseViewHash } from './phoneModeMatrix';
import { computeGuardedTheme, relativeLuminance, THEME_PRESETS } from '../data/themes';
import {
  batchApplyChanges,
  updateRecord,
  MAX_UNDO_STEPS,
  performRedo,
  performUndo,
  performUndoEntries,
  purgeExpiredTrash,
  subscribeUndoStack,
} from './repository';
import {
  DEFAULT_TOAST_LIMITS,
  PHONE_TOAST_LIMITS,
  ToastManager,
  type ToastItem,
  type ToastLimits,
  type ToastOptions,
} from './toastManager';
import {
  getSyncState,
  runSyncCycle,
  startSyncDaemon,
  stopSyncDaemon,
  subscribeSyncState,
  type SyncStateSnapshot,
} from './sync';
import { connectionManager } from './connectionManager';
import { formatNotificationContent } from './notificationCategories';
import {
  cancelNativeChronometerGroupSummary,
  cancelNativeChronometerNotification,
  cancelNativeNotification,
  clearPersistentStatusNotification,
  fireLocalAlert,
  formatChronometerDuration,
  getAllLiveStopwatches,
  getLiveStopwatchSnapshot,
  hasNativeChronometerPlugin,
  scheduleNativeNotification,
  sendNativeImmediateNotification,
  subscribeLiveStopwatch,
  subscribeNativeChronometerActions,
  upsertNativeChronometerNotification,
  upsertPersistentStatusNotification,
} from './nativeAlarms';
import {
  alarmIneligibility,
  canAlarmRingNow,
  cancelManagedTimer,
  claimAlarmOccurrence,
  completeOnceAlarm,
  drainNativeAlarmRoute,
  getNativeAlarmSnoozes,
  hasNativeAlarmLedger,
  ingestNativePendingSkips,
  ingestNativeUnpins,
  readNativeAlarmRegistry,
  reconcileAlarms,
  refreshNativeUpcomingAlarms,
  scheduleManagedTimer,
  setTrackedAlarmSnooze,
  snoozeManagedAlarm,
  startAlarmAuthority,
} from './alarmAuthority';
import { audioCoordinator, type PlanadayAudioCategory } from './audioCoordinator';
import { parseAlarmRoute, requestAlarmOpen } from './alarmPins';
import { alarmVolumePercent } from './alarmVolume';
import { ALARM_LATE_GRACE_MS, alarmRingingLimitMs } from '../../server/alarmOccurrenceState.js';
import { claimLocalAlarm, confirmLocalAlarmDelivery, holdAlarmDelivery, persistMissedAlarm, queueLocalAlarmSnooze, recoverOverdueAlarms, settleLocalAlarmDelivery, type AlarmOccurrenceRef } from './alarmRuntime';
import { startAlarmDeadline } from './alarmDeadline';
import {
  alarmOccurrenceKey,
  alarmScheduleRevision,
  computeMonotonicCountdownRemainingMs,
  computeUpcomingAlarmsInWindow,
  doesAlarmMatchMoment,
  isAlarmOccurrenceSkipped,
  nextAutoRepeatEndMs,
  normalizeAlarmPayload,
  normalizeUpcomingAlarmWindowHours,
  snoozeOccurrenceKey,
} from './alarmSchedule';
import { isChoreDueForReminder } from './choreEngine';
import { partitionRenderableRecords } from './recordValidation';
import { installBackNavigation, setBackHistory } from './backNavigation';
import { capabilityForPresentation, presentationModeChoice, presentationModeDefinition, type PresentationModeId } from './presentationMode';
import { buildLayoutInput, resolveShellLayout, type LayoutResolutionInput, type DeviceLayoutPrefs, type LayoutProfile } from './layout/layoutPrefs';
import { LayoutDocumentError, planLayoutWrite } from './layout/layoutDocument';
import { commitLayoutChange } from './layout/layoutHistory';
import { useLayoutPreview } from './layout/layoutPreview';
import type {
  AppSettings,
  CalendarEventPayload,
  ChorePayload,
  LifeRecord,
  ModuleId,
  NavView,
  RecordType,
  SyncConflict,
} from './types';
import { timerRestartState, type TimerRestartState } from './timerRestartState';

// Prompt 2.4.1A1 (OWNER-FIX-03): toasts come from the one notification manager (toastManager.ts).
export type { ToastItem, ToastOptions } from './toastManager';

export interface RunningTimer {
  id: string;
  label: string;
  durationSec: number;
  targetEndMs: number | null; // null when paused
  remainingSecWhenPaused: number;
  kind: 'countdown' | 'pomodoro' | 'interval' | 'cooking' | 'stopwatch';
  linkedRecordId?: string | null;
  startedAtIso: string;
  customSound?: string; // optional per-timer sound override
  customVolume?: number | null; // optional per-timer volume override (0..100)
}

export { isRecordVisibleForProfile } from './recordVisibility';

type RecordOpenRequest = { type: RecordType; id: string };

export type PlannerPeriod = 'week' | 'month' | 'year' | 'agenda';

export interface CalendarUiState {
  mode: 'timeline' | 'month' | 'agenda';
  rangeDays: number;
  positionMode: 'ahead' | 'around' | 'before';
  scrollTop: number;
  search: string;
  categoryFilter: string;
  chipFilter: 'all' | 'upcoming' | 'important' | 'shared' | 'recurring';
}

export interface ReceiptLaunchRequest {
  tab?: 'scan' | 'library' | 'catalog' | 'analytics';
  receiptId?: string | null;
}

export interface QuarantinedRecord {
  record: LifeRecord;
  issue: string;
}

const EMPTY_QUARANTINE: QuarantinedRecord[] = [];

interface AppContextValue {
  ready: boolean;
  settings: AppSettings;
  patchSettings: (patch: Partial<AppSettings>) => Promise<void>;
  logicalToday: string;
  activeDate: string;
  setActiveDate: (dateIso: string) => void;
  activeView: NavView;
  setActiveView: (view: NavView) => void;
  plannerPeriod: PlannerPeriod;
  setPlannerPeriod: (period: PlannerPeriod) => void;
  openPeriodSpread: (period: 'day' | 'week' | 'month' | 'year' | 'calendar', dateIso?: string) => void;
  canGoBack: boolean;
  goBack: () => void;
  calendarUiState: CalendarUiState;
  setCalendarUiState: React.Dispatch<React.SetStateAction<CalendarUiState>>;
  recentViews: NavView[];
  devicePrefs: DeviceLocalPrefs;
  patchDevicePrefs: (patch: Partial<Omit<DeviceLocalPrefs, 'id'>>) => Promise<void>;
  /** Prompt 2.1 (PHONE-02): the presentation mode in effect on this device. */
  presentationMode: PresentationModeId;
  /** Saves a presentation mode for this device and the capability it implies; nothing else changes. */
  setPresentationMode: (mode: PresentationModeId) => Promise<void>;
  /**
   * Prompt 2.4 (UX-24-J3, UX-24-K3): what layout resolution reads. `layoutInput` includes an active preview;
   * `savedLayoutInput` is what is stored. The shell's mode is `presentationMode`; modules resolve their own.
   */
  layoutInput: LayoutResolutionInput;
  savedLayoutInput: LayoutResolutionInput;
  layoutContextKey: string;
  deviceLayout: DeviceLayoutPrefs;
  layoutProfiles: LayoutProfile[];
  inspectedRecordId: string | null;
  setInspectedRecordId: (id: string | null) => void;
  activeCustomTabId: string | null;
  openCustomTab: (tabId: string) => void;
  records: LifeRecord[];
  allWorkspaceRecords: LifeRecord[];
  allRecordsIncludingTrash: LifeRecord[];
  trashedRecords: LifeRecord[];
  /** Prompt 2.0 (KI-114-2): stored items that cannot be shown safely. They are kept apart from every view until repaired. */
  recordsNeedingRepair: QuarantinedRecord[];
  openConflicts: SyncConflict[];
  syncState: SyncStateSnapshot;
  triggerSyncNow: () => Promise<void>;
  storageHealth: StorageHealth | null;
  toasts: ToastItem[];
  pushToast: (message: string, opts?: ToastOptions) => void;
  dismissToast: (id: string) => void;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  // Overlays
  quickCaptureOpen: boolean;
  setQuickCaptureOpen: (v: boolean) => void;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
  zenOpen: boolean;
  setZenOpen: (v: boolean) => void;
  zenFocusText: string;
  setZenFocusText: (s: string) => void;
  // Persistent mini-bar timers (persisted as records type='timer' so they survive refresh!)
  runningTimers: RunningTimer[];
  updateTimerState: TimerRestartState | null;
  startCountdownTimer: (
    label: string,
    durationSec: number,
    kind?: RunningTimer['kind'],
    linkedRecordId?: string | null,
    opts?: { customSound?: string; customVolume?: number | null }
  ) => Promise<string>;
  toggleTimerPause: (timerId: string) => Promise<void>;
  extendTimer: (timerId: string, addSec: number) => Promise<void>;
  adjustTimer: (timerId: string, deltaSec: number) => Promise<void>;
  restartTimer: (timerId: string, startPaused?: boolean) => Promise<void>;
  dismissTimer: (timerId: string) => Promise<void>;
  isModuleEnabled: (mod: ModuleId) => boolean;
  selectedNoteId: string | null;
  setSelectedNoteId: (id: string | null) => void;
  recordToOpen: RecordOpenRequest | null;
  setRecordToOpen: (request: RecordOpenRequest | null) => void;
  notesInitialTab: 'all' | 'daily' | 'period' | 'graph';
  setNotesInitialTab: (tab: 'all' | 'daily' | 'period' | 'graph') => void;
  openDailyNotesArchive: (dateIso?: string) => void;
  selectedProjectId: string | null;
  setSelectedProjectId: (id: string | null) => void;
  selectedPdfId: string | null;
  setSelectedPdfId: (id: string | null) => void;
  openPdfInStudio: (pdfRecordId: string) => void;
  receiptLaunchRequest: ReceiptLaunchRequest | null;
  openReceiptScanner: (req?: ReceiptLaunchRequest) => void;
  clearReceiptLaunchRequest: () => void;
  selectedEventId: string | null;
  setSelectedEventId: (id: string | null) => void;
  openEventInCalendar: (eventId: string, dateIso?: string) => void;
  canInstallPwa: boolean;
  triggerInstallPwa: () => Promise<boolean>;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (v: boolean) => void;
  ringingAlarm: LifeRecord | null;
  triggerAlarmRing: (alarm: LifeRecord) => void;
  dismissRingingAlarm: (openToday?: boolean) => void;
  snoozeRingingAlarm: (minutes?: number) => void;
  notifyUser: (
    kind: 'timer' | 'alarm' | 'event' | 'chore' | 'stopwatch',
    title: string,
    body: string,
    override?: { customSound?: string; customVolume?: number | null }
  ) => void;
}

/** How long the open planner waits for Android's exact timer callback before ringing a finished timer itself. */
const NATIVE_TIMER_LEAD_MS = 2500;

const AppContext = createContext<AppContextValue | null>(null);
const SyncStateContext = createContext<SyncStateSnapshot | null>(null);
const ToastsListContext = createContext<ToastItem[]>([]);
interface ToastActions {
  pushToast: (message: string, opts?: ToastOptions) => void;
  dismissToast: (id: string) => void;
  /** Undoes exactly the action (or batch) the notification reports. */
  undoToast: (id: string) => Promise<void>;
  pauseToast: (id: string) => void;
  resumeToast: (id: string) => void;
  latestToastsRef: React.MutableRefObject<ToastItem[]>;
}
const ToastActionsContext = createContext<ToastActions | null>(null);
const EMPTY_RECORDS: LifeRecord[] = [];
const EMPTY_CONFLICTS: SyncConflict[] = [];

/**
 * Returns the previous array reference whenever every element's (id, rev, updatedAt) matches,
 * preventing unrelated record writes (e.g., typing a Note) from invalidating Alarm/Event/Timer slices.
 */
function useStableRecordSlice<T extends LifeRecord>(items: T[]): T[] {
  const prevRef = React.useRef<T[]>(items);
  const prev = prevRef.current;
  if (
    prev.length === items.length &&
    items.every((item, idx) => {
      const p = prev[idx];
      return p === item || (p.id === item.id && p.rev === item.rev && p.updatedAt === item.updatedAt);
    })
  ) {
    return prev;
  }
  prevRef.current = items;
  return items;
}

/** Phone presentation, or the narrow mobile shell: one routine notification at a time. */
function currentToastLimits(): ToastLimits {
  if (typeof document === 'undefined') return DEFAULT_TOAST_LIMITS;
  const root = document.documentElement;
  if (root.dataset.presentation === 'phone') return PHONE_TOAST_LIMITS;
  if (root.dataset.mobileLayout !== 'desktop_zoom' && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 860px)').matches) return PHONE_TOAST_LIMITS;
  return DEFAULT_TOAST_LIMITS;
}

const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const managerRef = React.useRef<ToastManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = new ToastManager({
      getLimits: currentToastLimits,
      undoEntries: (entryIds, label) => performUndoEntries(entryIds, label),
      maxUndoEntries: MAX_UNDO_STEPS,
      createId: () => createId('toast'),
    });
  }
  const manager = managerRef.current;
  const toasts = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  const latestToastsRef = React.useRef<ToastItem[]>(toasts);
  latestToastsRef.current = toasts;

  useEffect(() => {
    const unsubscribe = subscribeUndoStack(manager.handleUndoStackEvent);
    // A backgrounded app's timers may have been held back; expire what is overdue when it returns.
    const onVisibility = () => { if (document.visibilityState === 'visible') manager.sweep(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [manager]);

  const pushToast = useCallback((message: string, opts?: ToastOptions) => { manager.push(message, opts); }, [manager]);
  const dismissToast = useCallback((id: string) => manager.dismiss(id), [manager]);
  const undoToast = useCallback(async (id: string) => { await manager.undo(id); }, [manager]);

  const actions = useMemo<ToastActions>(
    () => ({ pushToast, dismissToast, undoToast, pauseToast: manager.pause, resumeToast: manager.resume, latestToastsRef }),
    [pushToast, dismissToast, undoToast, manager],
  );

  return (
    <ToastActionsContext.Provider value={actions}>
      <ToastsListContext.Provider value={toasts}>{children}</ToastsListContext.Provider>
    </ToastActionsContext.Provider>
  );
};

const SyncStateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [syncState, setSyncState] = useState<SyncStateSnapshot>(() => getSyncState());
  useEffect(() => subscribeSyncState(setSyncState), []);
  return <SyncStateContext.Provider value={syncState}>{children}</SyncStateContext.Provider>;
};

/** Prompt 2.1 (NAV-02): the scroll position of the module content, kept with each module history entry. */
function readContentScroll(): number {
  if (typeof document === 'undefined') return 0;
  const content = document.querySelector<HTMLElement>('.dp-content');
  return Math.round(content && content.scrollTop > 0 ? content.scrollTop : window.scrollY || 0);
}

/** Restores a module's scroll position once its content has rendered tall enough (lazy modules load first). */
function restoreContentScroll(top: number): void {
  if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') return;
  let frames = 0;
  const apply = () => {
    const content = document.querySelector<HTMLElement>('.dp-content');
    const scroller = content && content.scrollHeight > content.clientHeight ? content : null;
    const room = scroller ? scroller.scrollHeight - scroller.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
    if (room >= top || frames > 30) {
      if (scroller) scroller.scrollTop = top;
      else window.scrollTo({ top });
      return;
    }
    frames++;
    requestAnimationFrame(apply);
  };
  requestAnimationFrame(apply);
}

export function applySettingsToDocument(settings: AppSettings, presentation?: PresentationModeId) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const preset = THEME_PRESETS.find((t) => t.id === settings.themePresetId);
  const authoredTokens = settings.customTokens ?? preset?.tokens ?? THEME_PRESETS[0].tokens;
  const prefersDark = settings.colorScheme === 'dark' || (
    settings.colorScheme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  );
  const authoredDark = relativeLuminance(authoredTokens.paper) < 0.25;
  const fallback = prefersDark ? THEME_PRESETS.find(theme => theme.id === 'midnight-studio')! : THEME_PRESETS[0];
  const tokens = authoredDark === Boolean(prefersDark) ? authoredTokens : {
    ...fallback.tokens,
    // Quick Accent may explicitly select the preset's own value. Keep it across scheme changes.
    primaryAccent: authoredTokens.primaryAccent,
    secondaryAccent: authoredTokens.secondaryAccent,
  };
  const minRatio = settings.contrastLevel === 'AAA' ? 7.0 : 4.5;
  const computed = computeGuardedTheme(tokens, minRatio);

  root.style.setProperty('--dp-canvas', tokens.canvas);
  root.style.setProperty('--dp-paper', tokens.paper);
  root.style.setProperty('--dp-surface-2', tokens.secondarySurface);
  root.style.setProperty('--dp-ink', computed.guardedPrimaryInk);
  root.style.setProperty('--dp-muted', computed.guardedMutedInk);
  root.style.setProperty('--dp-accent', tokens.primaryAccent);
  root.style.setProperty('--dp-accent-2', tokens.secondaryAccent);
  root.style.setProperty('--dp-highlight', tokens.highlight);
  root.style.setProperty('--dp-border', tokens.border);
  root.style.setProperty('--dp-on-accent', computed.onPrimaryAccent);
  root.style.setProperty('--dp-on-accent-2', computed.onSecondaryAccent);
  root.style.setProperty('--dp-on-highlight', computed.onHighlight);
  const scale = Math.max(0.8, Math.min(1.3, (settings.uiScalePct ?? 100) / 100));
  root.style.setProperty('--dp-ui-scale', String(scale));
  root.style.setProperty('--dp-font-size', `${Math.round(Math.max(12, Math.min(24, settings.fontSizePx)) * scale * 10) / 10}px`);
  root.style.setProperty('--dp-line-height', String(settings.lineHeight));

  const radiusMap = {
    sharp: ['3px', '5px', '8px'],
    soft: ['6px', '11px', '16px'],
    cozy: ['12px', '18px', '24px'],
  };
  const [rSm, rMd, rLg] = radiusMap[settings.cardRadius ?? 'soft'] ?? radiusMap.soft;
  root.style.setProperty('--dp-radius-sm', rSm);
  root.style.setProperty('--dp-radius-md', rMd);
  root.style.setProperty('--dp-radius-lg', rLg);

  // Prompt 2.1 (PHONE-02): Phone Mode uses the mobile shell (bottom navigation, single column) at every width.
  const mode = presentation ?? (settings.interfaceMode === 'simple' ? 'simple' : 'advanced');
  root.dataset.presentation = mode;
  const layoutMode = presentationModeDefinition(mode).layout === 'mobile' ? 'portrait' : settings.mobileLayoutMode ?? 'adaptive';
  root.dataset.mobileLayout = layoutMode;
  root.dataset.colorScheme = settings.colorScheme;
  root.dataset.palette = computed.isDark ? 'dark' : 'light';
  root.dataset.fontPairing = settings.fontPairing;
  root.dataset.density = settings.density;
  root.dataset.paperGrain = String(settings.paperGrain);
  root.dataset.bookSpine = String(settings.bookSpineShadow);
  root.dataset.binderTabs = String(settings.binderTabs);
  root.dataset.reducedMotion = String(settings.reducedMotion);
  root.dir = settings.rtl ? 'rtl' : 'ltr';

  if (settings.plannerTitle) {
    document.title = `${settings.plannerTitle} — Personal & Professional Planner`;
  }

  // Update mobile viewport meta dynamically so Desktop Layout allows smooth pinch-to-zoom & pan on phones!
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp) {
    vp.setAttribute(
      'content',
      layoutMode === 'desktop_zoom'
        ? 'width=1240, initial-scale=0.35, minimum-scale=0.2, maximum-scale=3.0, user-scalable=yes, viewport-fit=cover'
        : 'width=device-width, initial-scale=1.0, viewport-fit=cover'
    );
  }
}

const AppCoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const toastActions = useContext(ToastActionsContext)!;
  const { pushToast, dismissToast, latestToastsRef } = toastActions;
  const [ready, setReady] = useState(false);
  const [activeView, setActiveViewRaw] = useState<NavView>('calendar');
  // Prompt 2.4.1A1: a navigation made before the stored settings arrive (View alarm in a pinned notification, the upcoming
  // alarms summary, a deep link) wins over the start-up view, which otherwise replaced it on a cold start.
  const navigatedBeforeBootRef = React.useRef(false);
  const [plannerPeriod, setPlannerPeriod] = useState<PlannerPeriod>('week');
  const [navHistory, setNavHistory] = useState<Array<{ view: NavView; date: string; period: PlannerPeriod; customTabId: string | null; scrollTop?: number }>>([]);
  const navHistoryRef = React.useRef(navHistory);
  navHistoryRef.current = navHistory;
  const [recentViews, setRecentViews] = useState<NavView[]>([]);
  const [devicePrefs, setDevicePrefs] = useState<DeviceLocalPrefs>({ id: 'device-prefs' });
  const layoutPreview = useLayoutPreview();
  const devicePresentationMode = devicePrefs.presentationMode;
  const deviceLayoutPrefs = devicePrefs.layout;
  const [inspectedRecordId, setInspectedRecordId] = useState<string | null>(null);
  const [calendarUiState, setCalendarUiState] = useState<CalendarUiState>({
    mode: 'timeline',
    rangeDays: 7,
    positionMode: 'ahead',
    scrollTop: 0,
    search: '',
    categoryFilter: 'all',
    chipFilter: 'all',
  });
  const [activeCustomTabId, setActiveCustomTabId] = useState<string | null>(null);
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [zenOpen, setZenOpen] = useState(false);
  const [zenFocusText, setZenFocusText] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [recordToOpen, setRecordToOpen] = useState<RecordOpenRequest | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [notesInitialTab, setNotesInitialTab] = useState<'all' | 'daily' | 'period' | 'graph'>('all');
  const [selectedPdfId, setSelectedPdfId] = useState<string | null>(null);
  const [receiptLaunchRequest, setReceiptLaunchRequest] = useState<ReceiptLaunchRequest | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [ringingAlarm, setRingingAlarm] = useState<LifeRecord | null>(null);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);
  const firedAlertsRef = React.useRef<Set<string>>(new Set());
  const scheduledChoreRemindersRef = React.useRef<Set<string>>(new Set());
  const choreRemindersSeededRef = React.useRef<{ day: string; ids: Set<string> }>({ day: '', ids: new Set() });
  const lastMinuteCheckedRef = React.useRef<string>('');

  const [credentialRefresh, setCredentialRefresh] = useState(0);
  useEffect(() => subscribeCredentialStorage(() => setCredentialRefresh(value => value + 1)), []);
  const liveSettings = useLiveQuery(() => db.settings.get('app-settings'), [credentialRefresh]);
  const [bootSettings, setBootSettings] = useState<AppSettings | null>(null);
  const [inFlightSettingsPatches, setInFlightSettingsPatches] = useState<Array<{ id: number; patch: Partial<AppSettings> }>>([]);
  const settingsPatchSeqRef = React.useRef(0);
  const [completedSettingsSeq, setCompletedSettingsSeq] = useState(0);

  useEffect(() => {
    // Once Dexie emits a fresh liveSettings snapshot after completed writes, prune those optimistic patches cleanly.
    const committed = completedSettingsSeq;
    if (committed > 0) {
      setInFlightSettingsPatches((prev) => {
        // A live query may have emitted before the write promise resolved. Compare the aggregate committed fields.
        if (!liveSettings) return prev;
        const patches = prev.filter(item => item.id <= committed);
        if (!patches.length) return prev;
        const expected = patches.reduce((acc, item) => mergeSettingsObject(acc, item.patch), liveSettings);
        if (JSON.stringify(expected) !== JSON.stringify(liveSettings)) return prev;
        const next = prev.filter((item) => item.id > committed);
        return next.length === prev.length ? prev : next;
      });
    }
  }, [liveSettings, completedSettingsSeq]);

  const [defaults] = useState(createDefaultSettings);
  const settings = useMemo<AppSettings>(() => {
    const hydrated = liveSettings ?? bootSettings;
    const base: AppSettings = !hydrated
      ? defaults
      : {
          ...defaults,
          ...hydrated,
          familyProfiles: hydrated.familyProfiles?.length ? hydrated.familyProfiles : defaults.familyProfiles,
          activeProfileId: hydrated.activeProfileId || 'all',
          eventCategories: hydrated.eventCategories?.length ? hydrated.eventCategories : defaults.eventCategories,
          customTabs: Array.isArray(hydrated.customTabs) ? hydrated.customTabs : [],
          plannerTitle:
            !hydrated.plannerTitle || hydrated.plannerTitle === 'Dayplana' ? 'Planaday' : hydrated.plannerTitle,
          cardRadius: hydrated.cardRadius || 'soft',
          mobileLayoutMode: hydrated.mobileLayoutMode || 'adaptive',
          uiScalePct: typeof hydrated.uiScalePct === 'number' ? hydrated.uiScalePct : 100,
          hiddenSidebarViews: Array.isArray(hydrated.hiddenSidebarViews) ? hydrated.hiddenSidebarViews : [],
          syncFallbackUrl: hydrated.syncFallbackUrl ?? '',
          weatherEnabled: hydrated.weatherEnabled ?? true,
          weatherLocationName: hydrated.weatherLocationName ?? '',
          weatherLat: hydrated.weatherLat ?? null,
          weatherLon: hydrated.weatherLon ?? null,
          weatherUnit: hydrated.weatherUnit ?? 'F',
          cachedWeather: hydrated.cachedWeather ?? null,
          factTopicFilter: hydrated.factTopicFilter ?? 'All',
          customTimerPresets: Array.isArray(hydrated.customTimerPresets) ? hydrated.customTimerPresets : [],
          customMoods: Array.isArray(hydrated.customMoods) ? hydrated.customMoods : [],
          customDiaryPrompts: Array.isArray(hydrated.customDiaryPrompts) ? hydrated.customDiaryPrompts : [],
          customThoughtPrompts: Array.isArray(hydrated.customThoughtPrompts) ? hydrated.customThoughtPrompts : [],
          customRingtones: Array.isArray(hydrated.customRingtones) ? hydrated.customRingtones : [],
          customNotebooks: Array.isArray(hydrated.customNotebooks) ? hydrated.customNotebooks : [],
          customMealFavorites: Array.isArray(hydrated.customMealFavorites) ? hydrated.customMealFavorites : [],
          defaultCurrency: hydrated.defaultCurrency || 'USD',
          startupView: hydrated.startupView ?? defaults.startupView,
          calendarDateClickAction: hydrated.calendarDateClickAction ?? 'open_day',
          spreadPreferences: {
            ...defaults.spreadPreferences,
            ...(hydrated.spreadPreferences ?? {}),
          },
          mobilePrimaryTabs: hydrated.mobilePrimaryTabs?.length ? hydrated.mobilePrimaryTabs : defaults.mobilePrimaryTabs,
          mobileNavCustomLabels: hydrated.mobileNavCustomLabels ?? {},
          mobileNavFavorites: Array.isArray(hydrated.mobileNavFavorites) ? hydrated.mobileNavFavorites : [],
          mobileNavRecentViews: Array.isArray(hydrated.mobileNavRecentViews) ? hydrated.mobileNavRecentViews : [],
          mobileNavScope: hydrated.mobileNavScope ?? 'synced',
          calendarPrefs: {
            ...defaults.calendarPrefs!,
            ...(hydrated.calendarPrefs ?? {}),
          },
          notificationPrefs: {
            ...defaults.notificationPrefs,
            ...(hydrated.notificationPrefs ?? {}),
            audioRouting: {
              ...DEFAULT_AUDIO_ROUTING_PREFS,
              ...(hydrated.notificationPrefs?.audioRouting ?? {}),
            },
            categoryPrefs: {
              ...(hydrated.notificationPrefs?.categoryPrefs ?? {}),
            },
          },
          syncPolicy: {
            ...DEFAULT_SYNC_POLICY,
            ...(hydrated.syncPolicy ?? {}),
            selectiveWorkspaceIds: Array.isArray(hydrated.syncPolicy?.selectiveWorkspaceIds)
              ? hydrated.syncPolicy!.selectiveWorkspaceIds
              : [],
          },
          gpuConfig: {
            ...DEFAULT_GPU_CONFIG,
            ...(hydrated.gpuConfig ?? {}),
          },
          modulePrefs: {
            ...DEFAULT_MODULE_PREFS,
            ...(hydrated.modulePrefs ?? {}),
          },
          interfaceMode: hydrated.interfaceMode ?? 'advanced',
          simpleModeOverrides: { ...(hydrated.simpleModeOverrides ?? {}) },
          carryForwardTasksInSimpleMode: hydrated.carryForwardTasksInSimpleMode ?? false,
          activeViewScope: hydrated.activeViewScope ?? 'combined',
          signedInUserId: hydrated.signedInUserId ?? null,
          signedInUsername: hydrated.signedInUsername ?? null,
          signedInDisplayName: hydrated.signedInDisplayName ?? null,
          signedInRole: hydrated.signedInRole ?? null,
          entitlement: {
            ...DEFAULT_ENTITLEMENT_STATE,
            ...(hydrated.entitlement ?? {}),
          },
          mobileNavConfig: {
            ...DEFAULT_MOBILE_NAV_CONFIG,
            ...(hydrated.mobileNavConfig ?? {}),
          },
          homeAssistantConfig: {
            ...DEFAULT_HOME_ASSISTANT_CONFIG,
            ...(hydrated.homeAssistantConfig ?? {}),
          },
          aiConfig: {
            ...DEFAULT_AI_CONFIG,
            ...(hydrated.aiConfig ?? {}),
            endpoint: hydrated.aiConfig?.endpoint || hydrated.aiEndpoint || DEFAULT_AI_CONFIG.endpoint,
            defaultModel: hydrated.aiConfig?.defaultModel || hydrated.aiModel || DEFAULT_AI_CONFIG.defaultModel,
          },
          musicConfig: {
            ...DEFAULT_MUSIC_CONFIG,
            ...(hydrated.musicConfig ?? {}),
            servers: Array.isArray(hydrated.musicConfig?.servers) ? hydrated.musicConfig!.servers : [],
            autoDownloadPlaylistIds: Array.isArray(hydrated.musicConfig?.autoDownloadPlaylistIds)
              ? hydrated.musicConfig!.autoDownloadPlaylistIds
              : [],
          },
        };
    const merged = inFlightSettingsPatches.reduce((acc, item) => mergeSettingsObject(acc, item.patch), base);
    // Prompt 2.1 (PHONE-02): an explicit presentation choice on this device decides the capability it implies, so
    // Phone always has the full Advanced capability even if a restored workspace preference says Simple.
    // Prompt 2.4: the shell's mode comes from the layout resolution (device default, layout profile, workspace).
    const capability = capabilityForPresentation(resolveShellLayout(buildLayoutInput(merged, { presentationMode: devicePresentationMode, layout: deviceLayoutPrefs }, layoutPreview).effective).mode);
    return merged.interfaceMode === capability ? merged : { ...merged, interfaceMode: capability };
  }, [liveSettings, bootSettings, inFlightSettingsPatches, defaults, devicePresentationMode, deviceLayoutPrefs, layoutPreview]);
  const layoutAssembly = useMemo(
    () => buildLayoutInput(
      { interfaceMode: settings.interfaceMode, layoutProfiles: settings.layoutProfiles, familyProfiles: settings.familyProfiles, activeProfileId: settings.activeProfileId },
      { presentationMode: devicePresentationMode, layout: deviceLayoutPrefs },
      layoutPreview,
    ),
    [settings.interfaceMode, settings.layoutProfiles, settings.familyProfiles, settings.activeProfileId, devicePresentationMode, deviceLayoutPrefs, layoutPreview],
  );
  const presentationMode = resolveShellLayout(layoutAssembly.effective).mode;

  const [logicalToday, setLogicalToday] = useState<string>(() =>
    computeLogicalDateIso(Date.now(), settings.dayBoundaryHour, settings.defaultTimeZone)
  );
  const [activeDate, setActiveDate] = useState<string>(logicalToday);

  // Boot Temporal, settings, persistent storage, trash cleanup, and sync daemon
  // CONT-008: Never block initial UI mount on optional browser storage permission prompts (e.g. Firefox persist())!
  useEffect(() => {
    let mounted = true;
    (async () => {
      await ensureTemporal();
      const s = await getOrInitSettings();
      if (!mounted) return;
      setBootSettings(s);
      const todayNow = computeLogicalDateIso(Date.now(), s.dayBoundaryHour, s.defaultTimeZone);
      setLogicalToday(todayNow);
      setActiveDate(todayNow);
      // Prompt 2.4: a deep link the app was opened with (`#settings/...`, `#view/<id>`) wins over the start-up view, which
      // otherwise replaced it as soon as settings loaded.
      const hash = typeof window === 'undefined' ? '' : window.location.hash;
      const deepLinked = parseSettingsHash(hash).isSettings || parseViewHash(hash) !== null;
      if (s.startupView && !deepLinked && !navigatedBeforeBootRef.current) setActiveViewRaw(s.startupView);
      setReady(true);

      // Load optional device-local overrides + maintenance non-blocking after UI mounts. Later changes made outside
      // React (an Unpin tapped in an Android notification) arrive through subscribeDevicePrefs below.
      void getDevicePrefs().then((dPrefs) => {
        if (mounted) setDevicePrefs(dPrefs);
      }).catch(() => undefined);

      // Run maintenance, optional persistent storage request & sync non-blocking after UI is interactive
      void Promise.allSettled([
        requestPersistentStorage(2500),
        purgeExpiredTrash(),
      ]).then(async () => {
        if (!mounted) return;
        const health = await getStorageHealth();
        if (mounted) setStorageHealth(health);
      });
      connectionManager.installNetworkListeners();
      await startSyncDaemon();
    })();
    return () => {
      mounted = false;
      stopSyncDaemon();
    };
  }, []);

  // Recompute logicalToday dynamically on timer tick, focus, and visibilitychange
  useEffect(() => {
    const recompute = () => {
      const next = computeLogicalDateIso(Date.now(), settings.dayBoundaryHour, settings.defaultTimeZone);
      setLogicalToday((prev) => {
        if (prev !== next) {
          setActiveDate((cur) => (cur === prev ? next : cur));
          return next;
        }
        return prev;
      });
    };
    recompute();
    const id = window.setInterval(recompute, 15000);
    window.addEventListener('focus', recompute);
    document.addEventListener('visibilitychange', recompute);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', recompute);
      document.removeEventListener('visibilitychange', recompute);
    };
  }, [settings.dayBoundaryHour, settings.defaultTimeZone]);

  // Apply theme tokens, color scheme & page title live (WCAG 2.4.2)
  const documentSettingsKey = JSON.stringify([presentationMode, settings.themePresetId, settings.customTokens, settings.contrastLevel, settings.uiScalePct, settings.fontSizePx, settings.lineHeight, settings.cardRadius, settings.mobileLayoutMode, settings.colorScheme, settings.fontPairing, settings.density, settings.paperGrain, settings.bookSpineShadow, settings.binderTabs, settings.reducedMotion, settings.rtl, settings.plannerTitle]);
  useEffect(() => {
    applySettingsToDocument(settings, presentationMode);
    if (settings.colorScheme !== 'system') return;
    const preference = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!preference) return;
    const update = () => applySettingsToDocument(settings, presentationMode);
    if (preference.addEventListener) {
      preference.addEventListener('change', update);
      return () => preference.removeEventListener('change', update);
    }
    preference.addListener(update);
    return () => preference.removeListener(update);
    // All document-affecting fields are represented in the signature above.
  }, [documentSettingsKey]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const viewTitle = activeView === 'today' ? 'Daily Spread'
      : activeView === 'planner' ? `${plannerPeriod.charAt(0).toUpperCase() + plannerPeriod.slice(1)} Spread`
        : activeView.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
    document.title = `${viewTitle} | ${settings.plannerTitle || 'Planaday'}`;
  }, [activeView, plannerPeriod, settings.plannerTitle]);

  // Subscribe to online reconnect auto-flush + PWA install prompt
  useEffect(() => {
    const onOnline = () => {
      void runSyncCycle(fetch, { manual: false });
    };
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  // Selective indexed queries from IndexedDB (eliminates global full-table toArray() fan-out across workspaces)
  const workspaceRecordsStored =
    useLiveQuery(
      () => db.records.where('workspaceId').equals(settings.activeWorkspaceId).toArray(),
      [settings.activeWorkspaceId]
    ) ?? EMPTY_RECORDS;
  // Prompt 2.0 (KI-114-2): one damaged item must not take down the shell, reminders or every view. Items that fail the
  // shared record check are kept apart here, listed for repair, and never deleted or rewritten automatically.
  const workspacePartition = useMemo(() => partitionRenderableRecords(workspaceRecordsStored), [workspaceRecordsStored]);
  const workspaceRecordsAll = workspacePartition.usable;
  // Also include records explicitly shared with this user across workspaces (server-enforced sharePermission)
  const sharedCrossWorkspaceStored =
    useLiveQuery(
      () =>
        db.records
          .filter(
            (r) =>
              !r.deletedAt &&
              r.workspaceId !== settings.activeWorkspaceId &&
              (r.sharePermission === 'read' || r.sharePermission === 'edit')
          )
          .toArray(),
      [settings.activeWorkspaceId]
    ) ?? EMPTY_RECORDS;
  const sharedPartition = useMemo(() => partitionRenderableRecords(sharedCrossWorkspaceStored), [sharedCrossWorkspaceStored]);
  const sharedCrossWorkspaceRecords = sharedPartition.usable;
  const openConflicts = useLiveQuery(() => db.syncConflicts.filter((c) => !c.resolved).toArray(), []) ?? EMPTY_CONFLICTS;
  const allRecordsIncludingTrash = workspaceRecordsAll;

  const allWorkspaceRecords = useMemo(() => {
    const activeOwn = workspaceRecordsAll.filter((r) => !r.deletedAt);
    if (sharedCrossWorkspaceRecords.length === 0) return activeOwn;
    const seen = new Set(activeOwn.map((r) => r.id));
    const merged = [...activeOwn];
    for (const s of sharedCrossWorkspaceRecords) {
      if (!seen.has(s.id)) merged.push(s);
    }
    return merged;
  }, [workspaceRecordsAll, sharedCrossWorkspaceRecords]);

  // Respect active Family Member Profile AND Personal / Shared / Combined view scope
  const records = useMemo(() => {
    const profileScoped = allWorkspaceRecords.filter((r) => isRecordVisibleForProfile(r, settings.activeProfileId));
    return filterRecordsByViewScope(profileScoped, settings.activeViewScope ?? 'combined');
  }, [allWorkspaceRecords, settings.activeProfileId, settings.activeViewScope]);

  // Pre-memoized active slices with referential stability so unrelated edits never cascade into timers/alarms/notifications
  const rawActiveAlarms = useMemo(
    () => records.filter((r) => r.type === 'alarm' && r.status === 'active'),
    [records]
  );
  const activeAlarms = useStableRecordSlice(rawActiveAlarms);

  // Every stored alarm of this account. The visible workspace, profile or view scope does not decide what may ring.
  const loadedAlarmRows = useLiveQuery(() => db.records.where('type').equals('alarm').toArray(), []);
  const storedAlarmRows = loadedAlarmRows ?? EMPTY_RECORDS;
  const alarmPartition = useMemo(() => partitionRenderableRecords(storedAlarmRows), [storedAlarmRows]);
  const storedAlarms = useStableRecordSlice(alarmPartition.usable);
  const rawRunnableAlarms = useMemo(
    () => storedAlarms.filter((r) => isRecordVisibleForProfile(r, settings.activeProfileId) && !alarmIneligibility(r, settings)),
    [storedAlarms, settings]
  );
  const runnableAlarms = useStableRecordSlice(rawRunnableAlarms);

  const rawActiveEvents = useMemo(
    () => records.filter((r) => r.type === 'event' && r.status === 'active') as Array<LifeRecord<CalendarEventPayload>>,
    [records]
  );
  const activeEvents = useStableRecordSlice(rawActiveEvents);

  const rawActiveChores = useMemo(
    () => records.filter((r) => r.type === 'chore' && r.status === 'active') as Array<LifeRecord<ChorePayload>>,
    [records]
  );
  const activeChores = useStableRecordSlice(rawActiveChores);

  const rawActiveMeds = useMemo(
    () => records.filter((r) => r.type === 'medication' && r.status === 'active'),
    [records]
  );
  const activeMeds = useStableRecordSlice(rawActiveMeds);

  const rawTrashedRecords = useMemo(
    () =>
      workspaceRecordsAll.filter(
        (r) =>
          Boolean(r.deletedAt) &&
          isRecordVisibleForProfile(r, settings.activeProfileId)
      ),
    [workspaceRecordsAll, settings.activeProfileId]
  );
  const trashedRecords = useStableRecordSlice(rawTrashedRecords);

  // Timers persisted in IndexedDB across workspaces via selective `type` index so concurrent countdowns survive switch/reload
  const storedActiveTimerRecords =
    useLiveQuery(
      () => db.records.where('type').equals('timer').filter((r) => !r.deletedAt && r.status === 'active').toArray(),
      []
    );
  const timerPartition = useMemo(() => partitionRenderableRecords(storedActiveTimerRecords ?? EMPTY_RECORDS), [storedActiveTimerRecords]);
  const updateTimerState = useMemo(() => {
    if (storedActiveTimerRecords === undefined) return null;
    const state = timerRestartState(storedActiveTimerRecords);
    return { ...state, unknown: state.unknown || timerPartition.quarantined.length > 0 };
  }, [storedActiveTimerRecords, timerPartition]);
  const rawActiveTimerRecords = timerPartition.usable;
  const recordsNeedingRepair = useMemo(() => {
    const groups = [workspacePartition.quarantined, sharedPartition.quarantined, alarmPartition.quarantined, timerPartition.quarantined];
    if (groups.every(group => group.length === 0)) return EMPTY_QUARANTINE;
    const byId = new Map<string, QuarantinedRecord>();
    for (const group of groups) for (const item of group) {
      const key = typeof item.record?.id === 'string' ? item.record.id : `#${byId.size}`;
      if (!byId.has(key)) byId.set(key, item);
    }
    return [...byId.values()];
  }, [workspacePartition, sharedPartition, alarmPartition, timerPartition]);
  const stableActiveTimerRecords = useStableRecordSlice(rawActiveTimerRecords);
  const runningTimers = useMemo<RunningTimer[]>(() => {
    return stableActiveTimerRecords.map((r) => {
      const p = r.payload as unknown as RunningTimer;
      return {
        id: r.id,
        label: r.title,
        durationSec: p.durationSec ?? 300,
        targetEndMs: p.targetEndMs ?? null,
        remainingSecWhenPaused: p.remainingSecWhenPaused ?? p.durationSec ?? 300,
        kind: p.kind ?? 'countdown',
        linkedRecordId: p.linkedRecordId ?? null,
        startedAtIso: p.startedAtIso ?? r.createdAt,
        customSound: p.customSound,
        customVolume: p.customVolume ?? null,
      };
    });
  }, [stableActiveTimerRecords]);

  const previewRingRef = React.useRef(false);
  const localSnoozesInFlight = useRef(new Set<string>());
  const lastLocalAlarmTick = useRef<number | undefined>(undefined);
  const nextAlarmRecovery = useRef<number | undefined>(undefined);
  const alarmRecoveryInFlight = useRef(false);
  const localRing = useRef<{ alarmId: string; occurrence?: AlarmOccurrenceRef; release?: () => void } | null>(null);
  const ringDeadline = useRef<{ alarmId: string; cancel: () => void } | null>(null);
  const clearRingDeadline = useCallback((alarmId?: string) => {
    if (!ringDeadline.current || (alarmId && ringDeadline.current.alarmId !== alarmId)) return;
    ringDeadline.current.cancel();
    ringDeadline.current = null;
  }, []);
  useEffect(() => () => {
    const active = localRing.current;
    localRing.current = null;
    clearRingDeadline();
    active?.release?.();
    if (active && !hasNativeAlarmLedger()) void audioCoordinator.stopAlertLoop(active.alarmId);
  }, [clearRingDeadline]);

  const settleRing = useCallback((alarmId?: string) => {
    const active = localRing.current;
    if (!active || (alarmId && active.alarmId !== alarmId)) return;
    localRing.current = null;
    if (active.occurrence) {
      void settleLocalAlarmDelivery(active.alarmId, active.occurrence).catch(() => undefined).finally(() => active.release?.());
    } else active.release?.();
  }, []);

  const startLocalSnooze = useCallback(async (alarm: LifeRecord, atMs: number, revision: string) => {
    if (await snoozeManagedAlarm(alarm.id, atMs)) return;
    await queueLocalAlarmSnooze(alarm.id, atMs, revision);
    setTrackedAlarmSnooze(alarm.id, atMs);
  }, []);

  const ringAlarm = useCallback(
    async (alarm: LifeRecord, preview: boolean, occurrence?: AlarmOccurrenceRef) => {
      const payload = alarm.payload as Record<string, unknown>;
      const p = normalizeAlarmPayload(payload);
      const vol01 = alarmVolumePercent(p.volume) / 100;
      const previous = localRing.current;
      if (previous?.alarmId === alarm.id && previous.occurrence?.key === occurrence?.key && previous.occurrence?.atMs === occurrence?.atMs) return;
      const delivery: NonNullable<typeof localRing.current> = { alarmId: alarm.id, occurrence };
      localRing.current = delivery;
      clearRingDeadline();
      if (previous) {
        await audioCoordinator.stopAlertLoop(previous.alarmId);
        if (previous.occurrence) {
          void persistMissedAlarm(previous.alarmId, previous.occurrence, 'interrupted')
            .then(() => settleLocalAlarmDelivery(previous.alarmId, previous.occurrence!))
            .catch(() => undefined).finally(() => previous.release?.());
        } else previous.release?.();
        if (localRing.current !== delivery) return;
      }
      if (occurrence && !hasNativeAlarmLedger()) {
        const release = await holdAlarmDelivery(alarm.id, occurrence.key);
        if (!release || localRing.current !== delivery) {
          release?.();
          if (localRing.current === delivery) localRing.current = null;
          return;
        }
        delivery.release = release;
      }
      previewRingRef.current = preview;
      setRingingAlarm(alarm);
      const limit = occurrence && !preview ? alarmRingingLimitMs(payload.ringingLimitV1, settings.notificationPrefs.alarmMaxRingMinutes) : 0;
      let liveNotice: Notification | undefined;
      let expired = false;
      if (occurrence && limit > 0 && !hasNativeAlarmLedger()) {
        const expiry = startAlarmDeadline(limit, () => {
          if (localRing.current !== delivery) return;
          expired = true;
          localRing.current = null;
          clearRingDeadline(alarm.id);
          void audioCoordinator.stopAlertLoop(alarm.id);
          if (typeof navigator !== 'undefined') navigator.vibrate?.(0);
          setRingingAlarm(shown => shown?.id === alarm.id ? null : shown);
          void (async () => {
            const first = await persistMissedAlarm(alarm.id, occurrence, 'duration_expired');
            await settleLocalAlarmDelivery(alarm.id, occurrence);
            if (!first) return;
            if (settings.notificationPrefs.osPushEnabled !== false && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                const missed = new Notification('Missed alarm', { tag: `planaday:missed:${alarm.id}:${occurrence.key}`, silent: true });
                missed.onclick = () => {
                  window.focus();
                  requestAlarmOpen({ kind: 'alarm', alarmId: alarm.id });
                  setActiveView('alarms');
                  missed.close();
                };
              } catch { /* the missed occurrence is already saved */ }
            }
            if (settings.notificationPrefs.alarmAutoSnoozeOnExpiry === true && p.maxSnoozes > 0 && !occurrence.key.startsWith('snooze:')) {
              await startLocalSnooze(alarm, Date.now() + p.snoozeMin * 60_000, occurrence.revision);
            }
          })().catch(() => pushToast('Could not save the missed alarm.', { priority: 'alert' })).finally(() => delivery.release?.());
        });
        const cancel = () => {
          expiry.cancel();
          document.removeEventListener('visibilitychange', expiry.check);
          window.removeEventListener('focus', expiry.check);
          liveNotice?.close();
        };
        ringDeadline.current = { alarmId: alarm.id, cancel };
        document.addEventListener('visibilitychange', expiry.check);
        window.addEventListener('focus', expiry.check);
      }
      if (!hasNativeAlarmLedger() && settings.notificationPrefs.vibrateEnabled !== false && p.vibrate !== false && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate?.([400, 200, 400, 200, 400]);
        } catch {
          // optional
        }
      }
      if (
        !hasNativeAlarmLedger() && settings.notificationPrefs.osPushEnabled !== false &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          liveNotice = new Notification(`⏰ ${alarm.title}`, { body: `Scheduled alarm at ${p.time} (${p.profile})`, icon: '/icons/icon.svg', silent: true });
        } catch {
          // fallback handled by modal + audio loop
        }
      }
      const playback = await audioCoordinator.startAlertLoop({
        alertId: alarm.id,
        category: 'alarm',
        title: `⏰ ${alarm.title}`,
        body: `Scheduled alarm at ${p.time} (${p.profile})`,
        soundId: p.ringtone || 'sunrise_harp',
        volume01: vol01,
        rampSec: p.volumeRampSec ?? 20,
        vibrate: settings.notificationPrefs.vibrateEnabled !== false && p.vibrate !== false,
        prefs: settings.notificationPrefs,
        delivery: occurrence && {
          ...occurrence, maxRingMs: limit,
          autoSnooze: settings.notificationPrefs.alarmAutoSnoozeOnExpiry === true && p.maxSnoozes > 0,
        },
      });
      if (localRing.current !== delivery) return;
      if (occurrence && playback.started) await confirmLocalAlarmDelivery(alarm.id, occurrence, limit);
      // Starting the sound takes time. The alarm may have been deleted or switched off while it did.
      if (expired || (!preview && !(await canAlarmRingNow(alarm.id)))) {
        if (localRing.current !== delivery) return;
        settleRing(alarm.id);
        await audioCoordinator.stopAlertLoop(alarm.id);
        clearRingDeadline(alarm.id);
        setRingingAlarm((current) => (current?.id === alarm.id ? null : current));
      }
    },
    [clearRingDeadline, pushToast, settings.notificationPrefs, settleRing, startLocalSnooze]
  );

  // The Ring buttons in the planner are tests of the sound. They work for alarms that are off.
  const triggerAlarmRing = useCallback((alarm: LifeRecord) => {
    if (!ringingAlarm || previewRingRef.current) void ringAlarm(alarm, true);
  }, [ringAlarm, ringingAlarm]);

  // Stop an alarm that is deleted or switched off while it rings, here or on another device.
  useEffect(() => {
    if (!ringingAlarm || previewRingRef.current) return;
    const id = ringingAlarm.id;
    let current = true;
    void canAlarmRingNow(id).then((live) => {
      if (!current || live) return;
      settleRing(id);
      clearRingDeadline(id);
      void audioCoordinator.stopAlertLoop(id);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(0);
      setRingingAlarm((shown) => (shown?.id === id ? null : shown));
    });
    return () => { current = false; };
  }, [clearRingDeadline, ringingAlarm, settleRing, storedAlarms, openConflicts, settings.notificationsEnabled, settings.notificationPrefs]);

  const dismissRingingAlarm = useCallback(
    (openToday = false) => {
      settleRing(ringingAlarm?.id);
      clearRingDeadline(ringingAlarm?.id);
      void audioCoordinator.stopAlertLoop(ringingAlarm?.id);
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate?.(0);
        } catch {
          // ignore
        }
      }
      const dismissedId = ringingAlarm?.id;
      const dismissedTitle = ringingAlarm?.title || 'Alarm';
      if (dismissedId) setTrackedAlarmSnooze(dismissedId, null);
      setRingingAlarm(null);
      void refreshNativeUpcomingAlarms();
      if (openToday) {
        setActiveView('today');
        pushToast('Alarm dismissed — ready for Today Spread!');
      } else {
        pushToast('Alarm dismissed');
      }
      void evaluateAutomations('alarm_dismissed', {
        subjectName: dismissedTitle,
        todayIso: logicalToday,
      }).catch(() => undefined);
    },
    [clearRingDeadline, pushToast, ringingAlarm, logicalToday, settleRing]
  );

  const snoozeRingingAlarm = useCallback(
    (minutes?: number) => {
      const current = ringingAlarm;
      const preview = previewRingRef.current;
      settleRing(current?.id);
      clearRingDeadline(current?.id);
      void audioCoordinator.stopAlertLoop(current?.id);
      setRingingAlarm(null);
      if (!current) return;
      const p = normalizeAlarmPayload(current.payload as Record<string, unknown>);
      const snoozeM = Math.max(1, minutes ?? p.snoozeMin ?? 9);
      const fireAt = Date.now() + snoozeM * 60 * 1000;
      const revision = alarmScheduleRevision(current.payload as Record<string, unknown>);
      void (async () => {
        if (!preview) {
          await startLocalSnooze(current, fireAt, revision);
          return;
        }
        window.setTimeout(() => {
          void (async () => {
            const stored = await db.records.get(current.id);
            if (!stored || stored.deletedAt) return;
            await ringAlarm(stored, true);
          })();
        }, snoozeM * 60 * 1000);
      })().catch(() => pushToast('Could not save the alarm snooze.', { priority: 'alert' }));
      pushToast(`Snoozed "${current.title}" for ${snoozeM} min`);
    },
    [clearRingDeadline, ringingAlarm, ringAlarm, pushToast, settleRing, startLocalSnooze]
  );

  useEffect(() => subscribeDevicePrefs((prefs) => setDevicePrefs(prefs)), []);
  const openNativeSnoozeRef = useRef(snoozeRingingAlarm);
  const nativeDialogAlarmIdRef = useRef(ringingAlarm?.id);
  const nativeDialogOccurrenceRef = useRef<number | undefined>(undefined);
  openNativeSnoozeRef.current = snoozeRingingAlarm;
  nativeDialogAlarmIdRef.current = ringingAlarm?.id;

  // Follow the Android alarm: its lock-screen buttons, per-occurrence skip actions, deep links, and deliveries.
  useEffect(() => {
    // Prompt 2.4.1A1: View alarm in a pinned notification, and the pinned summary.
    const openAlarmRoute = (route: string | null | undefined) => {
      const request = parseAlarmRoute(route);
      if (!request) return;
      requestAlarmOpen(request);
      setActiveView('alarms');
    };
    const openUpcoming = () => {
      try {
        window.sessionStorage.setItem('planaday:alarms-open-upcoming', '1');
      } catch {
        // ignore storage limits
      }
      setActiveView('alarms');
      window.dispatchEvent(new CustomEvent('planaday:alarms-show-upcoming'));
    };
    const onOpenUpcomingEvent = () => openUpcoming();
    window.addEventListener('planaday:open-upcoming-alarms', onOpenUpcomingEvent);
    void drainNativeAlarmRoute().then((route) => {
      if (route === 'alarms:upcoming') openUpcoming();
      else openAlarmRoute(route);
    });
    const unsub = audioCoordinator.subscribeNativeAlarmEvents((ev) => {
      const clear = () => {
        const known = localRing.current?.alarmId === ev.alertId ? localRing.current.occurrence?.atMs : nativeDialogOccurrenceRef.current;
        if (ev.occurrenceAtMs !== undefined && known !== undefined && known !== ev.occurrenceAtMs) return;
        nativeDialogOccurrenceRef.current = undefined;
        settleRing(ev.alertId);
        clearRingDeadline(ev.alertId);
        setRingingAlarm((shown) => (shown?.id === ev.alertId ? null : shown));
        void audioCoordinator.stopAlertLoop(ev.alertId, ev.occurrenceAtMs);
      };
      if (ev.action === 'open_upcoming') {
        openUpcoming();
      } else if (ev.action === 'open_route') {
        // Take the pending route too, so it is not opened a second time later.
        void drainNativeAlarmRoute().then((route) => openAlarmRoute(route ?? ev.route));
      } else if (ev.action === 'unpin_notification' && ev.alertId) {
        void (async () => {
          const changed = await ingestNativeUnpins([{ alarmId: ev.alertId, atMs: ev.timestampMs ?? Date.now() }]);
          if (changed > 0) pushToast('Unpinned from notifications. The alarm is unchanged.');
          void reconcileAlarms();
        })();
      } else if (ev.action === 'skip_occurrence' && ev.localKey) {
        void (async () => {
          const applied = await ingestNativePendingSkips([{
            alarmId: ev.alertId,
            localKey: ev.localKey!,
            atMs: ev.occurrenceAtMs ?? 0,
            skippedAtMs: ev.skippedAtMs ?? ev.timestampMs ?? Date.now(),
            revision: ev.revision,
          }]);
          if (applied > 0) pushToast('Skipped alarm occurrence', { canUndo: false });
          void reconcileAlarms();
        })();
      } else if (ev.action === 'dismiss' || ev.action === 'missed') {
        setTrackedAlarmSnooze(ev.alertId, null);
        clear();
        void reconcileAlarms();
      } else if (ev.action === 'snooze') {
        if (ev.handled) {
          clear();
          void reconcileAlarms();
        } else if (nativeDialogAlarmIdRef.current === ev.alertId) {
          openNativeSnoozeRef.current();
        }
      } else if (ev.action === 'fired') {
        setTrackedAlarmSnooze(ev.alertId, null);
        void (async () => {
          const live = await canAlarmRingNow(ev.alertId);
          if (!live) return;
          const registry = await readNativeAlarmRegistry().catch(() => null);
          if (registry?.activeAlertId === ev.alertId) {
            nativeDialogOccurrenceRef.current = ev.occurrenceAtMs;
            previewRingRef.current = false;
            setRingingAlarm(live);
          }
          void reconcileAlarms();
        })();
      }
    });
    return () => {
      window.removeEventListener('planaday:open-upcoming-alarms', onOpenUpcomingEvent);
      unsub();
    };
  }, [clearRingDeadline, pushToast, settleRing]);

  const notifyUser = useCallback(
    (
      kind: 'timer' | 'alarm' | 'event' | 'chore' | 'stopwatch',
      title: string,
      body: string,
      override?: { customSound?: string; customVolume?: number | null; audioCategory?: PlanadayAudioCategory; dedupeKey?: string }
    ) => {
      const prefs = settings.notificationPrefs;
      if (!settings.notificationsEnabled || !prefs.enabled) return;
      if (kind === 'timer' && !prefs.notifyTimers) return;
      if (kind === 'alarm' && !prefs.notifyAlarms) return;
      if (kind === 'event' && !prefs.notifyEvents) return;
      if (kind === 'chore' && !prefs.notifyChores) return;
      if (kind === 'stopwatch' && !prefs.notifyStopwatch) return;

      // Respect Quiet Hours for non-alarm notifications (alarms always wake!)
      if (kind !== 'alarm' && prefs.quietHoursEnabled && prefs.quietHoursStart && prefs.quietHoursEnd) {
        const now = new Date();
        const cur = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const s = prefs.quietHoursStart;
        const e = prefs.quietHoursEnd;
        const inQuiet = s <= e ? cur >= s && cur < e : cur >= s || cur < e;
        if (inQuiet) {
          pushToast(`🌙 (Quiet Hours) ${title}: ${body}`, { priority: 'alert' });
          return;
        }
      }

      if (prefs.vibrateEnabled !== false && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate?.([150, 80, 150]);
        } catch {
          // optional
        }
      }

      const effVolume =
        typeof override?.customVolume === 'number' && Number.isFinite(override.customVolume)
          ? override.customVolume
          : prefs.volume;
      const effSound = override?.customSound && override.customSound !== 'default' ? override.customSound : prefs.chimeStyle;
      const audioCategory: PlanadayAudioCategory =
        override?.audioCategory ??
        (kind === 'alarm'
          ? 'alarm'
          : kind === 'timer'
            ? 'timer_completion'
            : kind === 'stopwatch'
              ? 'stopwatch_lap'
              : 'reminder');

      if (prefs.soundEnabled !== false && effVolume > 0) {
        void audioCoordinator.playCategoryBurst({
          category: audioCategory,
          soundId: effSound,
          volume01: alarmVolumePercent(effVolume) / 100,
          dedupeKey: override?.dedupeKey ?? `${kind}:${title}`,
          prefs,
        });
      }
      const categoryId =
        kind === 'alarm'
          ? 'alarms'
          : kind === 'timer'
            ? override?.audioCategory === 'pomodoro_completion'
              ? 'focus'
              : 'timers'
            : kind === 'stopwatch'
              ? 'stopwatch'
              : 'reminders';
      const formatted = formatNotificationContent(categoryId, title, body, prefs);
      fireLocalAlert(formatted.title, formatted.body, prefs.chimeStyle, { ...prefs, soundEnabled: false });
      // Prompt 2.4.1A1 (OWNER-FIX-03): reminders outrank routine notifications and are never coalesced away.
      pushToast(`🔔 ${formatted.title}: ${formatted.body}`, { priority: 'alert' });
    },
    [settings.notificationsEnabled, settings.notificationPrefs, pushToast]
  );

  const patchSettings = useCallback(async (patch: Partial<AppSettings>) => {
    // Apply synchronously so controlled checkboxes & selects (e.g. Calendar Adaptive Text) respond immediately
    // without reverting while IndexedDB commits asynchronously (R-0005 / CAL-002).
    const opId = ++settingsPatchSeqRef.current;
    // A new address must be saved and verified before authenticated integrations can see it.
    if (patch.syncServerUrl === undefined && patch.syncFallbackUrl === undefined && patch.syncFallbackEndpoints === undefined &&
        patch.syncAuthToken === undefined && patch.ntfyPushUrl === undefined) {
      setInFlightSettingsPatches((prev) => [...prev, { id: opId, patch }]);
    }
    try {
      await updateSettings(patch);
      setCompletedSettingsSeq(prev => Math.max(prev, opId));
      if (
        patch.operatingMode !== undefined ||
        patch.syncServerUrl !== undefined ||
        patch.syncFallbackUrl !== undefined ||
        patch.syncFallbackEndpoints !== undefined ||
        patch.syncAuthToken !== undefined ||
        patch.syncPolicy !== undefined
      ) {
        connectionManager.installNetworkListeners();
      await startSyncDaemon();
      }

    } catch (err) {
      setInFlightSettingsPatches((prev) => prev.filter((item) => item.id !== opId));
      throw err;
    }
  }, []);

  // Phase 6: Schedule-Based Automatic Workspace Layout Switching (Section 18.4)
  useEffect(() => {
    if (!settings.autoWorkspaceScheduleEnabled || settings.manualWorkspaceOverrideId) return;
    const evaluateSchedule = () => {
      const now = new Date();
      const wd = now.getDay();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const match = (settings.workspaceSchedules ?? []).find(
        (s) => s.days.includes(wd) && hhmm >= s.startTime && hhmm < s.endTime
      );
      if (match && match.workspaceId !== settings.activeWorkspaceId) {
        void patchSettings({
          activeWorkspaceId: match.workspaceId,
          ...(match.clockDesign && settings.clockConfig ? { clockConfig: { ...settings.clockConfig, design: match.clockDesign } } : {}),
        });
      }
    };
    evaluateSchedule();
    const id = window.setInterval(evaluateSchedule, 60_000);
    return () => window.clearInterval(id);
  }, [
    settings.autoWorkspaceScheduleEnabled,
    settings.manualWorkspaceOverrideId,
    settings.workspaceSchedules,
    settings.activeWorkspaceId,
    settings.clockConfig,
    patchSettings,
  ]);

  const triggerSyncNow = useCallback(async () => {
    await runSyncCycle(fetch, { manual: true });
    const h = await getStorageHealth();
    setStorageHealth(h);
  }, []);

  const undo = useCallback(async () => {
    const res = await performUndo();
    if (res.ok) pushToast(`Undid: ${res.label}`);
    else if (res.changed) pushToast('Could not undo this action because an affected item changed or is unavailable.', { tone: 'warn' });
    else pushToast('Nothing to undo');
  }, [pushToast]);

  const redo = useCallback(async () => {
    const res = await performRedo();
    if (res.ok) pushToast(`Redid: ${res.label}`);
    else if (res.changed) pushToast('Could not redo this action because an affected item changed or is unavailable.', { tone: 'warn' });
    else pushToast('Nothing to redo');
  }, [pushToast]);

  const timerAnchorsRef = React.useRef<Map<string, { targetEndMs: number; anchorPerfMs: number; remainingAtAnchorMs: number }>>(new Map());
  const nowPerf = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());

  const startCountdownTimer = useCallback(
    async (
      label: string,
      durationSec: number,
      kind: RunningTimer['kind'] = 'countdown',
      linkedRecordId: string | null = null,
      opts?: { customSound?: string; customVolume?: number | null }
    ) => {
      const isStopwatch = kind === 'stopwatch';
      if (!isStopwatch && (!Number.isFinite(durationSec) || durationSec <= 0)) throw new Error('Invalid timer duration');
      const safeSec = isStopwatch ? 0 : Math.max(1, Math.round(durationSec));
      const now = Date.now();
      const targetEndMs = isStopwatch ? now : now + safeSec * 1000;
      const id = createId('tmr');
      const nowIso = new Date(now).toISOString();
      const rec: LifeRecord = {
        id,
        workspaceId: settings.activeWorkspaceId,
        type: 'timer',
        title: label,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        tags: [],
        links: linkedRecordId ? [{ targetId: linkedRecordId, relation: 'scheduled_from' }] : [],
        payload: {
          durationSec: safeSec,
          targetEndMs,
          remainingSecWhenPaused: safeSec,
          kind,
          linkedRecordId,
          startedAtIso: nowIso,
          customSound: opts?.customSound && opts.customSound !== 'default' ? opts.customSound : undefined,
          customVolume: typeof opts?.customVolume === 'number' ? opts.customVolume : null,
        },
        rev: 1,
        deviceId: settings.deviceId,
      };
      await batchApplyChanges(isStopwatch ? 'Started live timer' : 'Started timer', async () => [{ recordId: id, before: null, after: rec }], { skipUndo: true });
      if (!isStopwatch) {
        timerAnchorsRef.current.set(id, { targetEndMs, anchorPerfMs: nowPerf(), remainingAtAnchorMs: safeSec * 1000 });
      }
      if (!isStopwatch && settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers) {
        await scheduleManagedTimer({
          timerId: id,
          label,
          remainingMs: safeSec * 1000,
          targetWallMs: targetEndMs,
          category: kind === 'pomodoro' || kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
          customSound: opts?.customSound,
          customVolume: opts?.customVolume ?? null,
        });
      }
      if (isStopwatch) {
        pushToast(`Started live timer: ${label}`);
      } else {
        const mins = Math.floor(safeSec / 60);
        const secs = safeSec % 60;
        const fmt = mins > 0 ? `${mins}m${secs ? ` ${secs}s` : ''}` : `${secs}s`;
        pushToast(`Started timer: ${label} (${fmt})`);
      }
      void evaluateAutomations('timer_started', {
        subjectName: label,
        category: kind,
        todayIso: logicalToday,
        idempotencyKey: `tmr_start:${id}`,
      }).catch(() => undefined);
      return id;
    },
    [settings.activeWorkspaceId, settings.deviceId, settings.notificationsEnabled, settings.notificationPrefs.enabled, settings.notificationPrefs.notifyTimers, pushToast, logicalToday]
  );

  const toggleTimerPause = useCallback(async (timerId: string) => {
    const existingAnchor = timerAnchorsRef.current.get(timerId);
    const updated = await updateRecord<RunningTimer>(timerId, rec => {
      if (rec.type !== 'timer' || rec.deletedAt || rec.status !== 'active') return rec;
      const p = rec.payload;
      const now = Date.now();
      if (p.kind === 'stopwatch') {
        return {
          ...rec,
          payload: p.targetEndMs !== null
            ? { ...p, targetEndMs: null, remainingSecWhenPaused: Math.max(0, Math.round((now - p.targetEndMs) / 1000)) }
            : { ...p, targetEndMs: now - Math.max(0, p.remainingSecWhenPaused) * 1000 },
        };
      }
      if (p.targetEndMs !== null) {
        const remMs = existingAnchor && existingAnchor.targetEndMs === p.targetEndMs
          ? computeMonotonicCountdownRemainingMs(existingAnchor.remainingAtAnchorMs, existingAnchor.anchorPerfMs, nowPerf())
          : Math.max(0, p.targetEndMs - now);
        return { ...rec, payload: { ...p, targetEndMs: null, remainingSecWhenPaused: Math.max(0, Math.ceil(remMs / 1000)) } };
      }
      const nextRemSec = Math.max(1, p.remainingSecWhenPaused);
      return { ...rec, payload: { ...p, targetEndMs: now + nextRemSec * 1000 } };
    }, { skipUndo: true });
    if (!updated || updated.type !== 'timer' || updated.status !== 'active' || updated.deletedAt) return;
    if (updated.payload.kind === 'stopwatch') return;
    if (updated.payload.targetEndMs === null) {
      timerAnchorsRef.current.delete(timerId);
      await cancelManagedTimer(timerId, 'paused');
    } else {
      const remMs = Math.max(1000, updated.payload.remainingSecWhenPaused * 1000);
      timerAnchorsRef.current.set(timerId, { targetEndMs: updated.payload.targetEndMs, anchorPerfMs: nowPerf(), remainingAtAnchorMs: remMs });
      if (settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers) {
        await scheduleManagedTimer({
          timerId,
          label: updated.title,
          remainingMs: remMs,
          targetWallMs: updated.payload.targetEndMs,
          category: updated.payload.kind === 'pomodoro' || updated.payload.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
          customSound: updated.payload.customSound,
          customVolume: updated.payload.customVolume ?? null,
        });
      }
    }
  }, [settings.notificationsEnabled, settings.notificationPrefs.enabled, settings.notificationPrefs.notifyTimers]);

  const extendTimer = useCallback(async (timerId: string, addSec: number) => {
    if (!Number.isFinite(addSec) || addSec <= 0) return;
    const existingAnchor = timerAnchorsRef.current.get(timerId);
    const updated = await updateRecord<RunningTimer>(timerId, rec => {
      if (rec.type !== 'timer' || rec.deletedAt || rec.status !== 'active') return rec;
      const p = rec.payload;
      const curRemMs = p.targetEndMs === null
        ? p.remainingSecWhenPaused * 1000
        : (existingAnchor && existingAnchor.targetEndMs === p.targetEndMs
            ? computeMonotonicCountdownRemainingMs(existingAnchor.remainingAtAnchorMs, existingAnchor.anchorPerfMs, nowPerf())
            : Math.max(0, p.targetEndMs - Date.now()));
      const nextRemMs = curRemMs + addSec * 1000;
      return {
        ...rec, payload: {
          ...p, durationSec: p.durationSec + addSec,
          targetEndMs: p.targetEndMs === null ? null : Date.now() + nextRemMs,
          remainingSecWhenPaused: Math.ceil(nextRemMs / 1000)
        }
      };
    }, { skipUndo: true });
    if (updated?.type === 'timer' && updated.status === 'active' && !updated.deletedAt && updated.payload.targetEndMs !== null) {
      const remMs = Math.max(1000, updated.payload.targetEndMs - Date.now());
      timerAnchorsRef.current.set(timerId, { targetEndMs: updated.payload.targetEndMs, anchorPerfMs: nowPerf(), remainingAtAnchorMs: remMs });
      if (settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers) {
        await scheduleManagedTimer({
          timerId,
          label: updated.title,
          remainingMs: remMs,
          targetWallMs: updated.payload.targetEndMs,
          category: updated.payload.kind === 'pomodoro' || updated.payload.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
          customSound: updated.payload.customSound,
          customVolume: updated.payload.customVolume ?? null,
        });
      }
    }
  }, [settings.notificationsEnabled, settings.notificationPrefs.enabled, settings.notificationPrefs.notifyTimers]);

  const adjustTimer = useCallback(async (timerId: string, deltaSec: number) => {
    if (!Number.isFinite(deltaSec) || deltaSec === 0) return;
    if (deltaSec > 0) {
      await extendTimer(timerId, deltaSec);
      return;
    }
    const existingAnchor = timerAnchorsRef.current.get(timerId);
    const now = Date.now();
    const updated = await updateRecord<RunningTimer>(timerId, rec => {
      if (rec.type !== 'timer' || rec.deletedAt || rec.status !== 'active' || rec.payload.kind === 'stopwatch') return rec;
      const p = rec.payload;
      const nextDuration = Math.max(5, p.durationSec + deltaSec);
      const curRemMs = p.targetEndMs === null
        ? p.remainingSecWhenPaused * 1000
        : (existingAnchor && existingAnchor.targetEndMs === p.targetEndMs
            ? computeMonotonicCountdownRemainingMs(existingAnchor.remainingAtAnchorMs, existingAnchor.anchorPerfMs, nowPerf())
            : Math.max(0, p.targetEndMs - now));
      const nextRemMs = Math.max(1000, curRemMs + deltaSec * 1000);
      const nextEnd = p.targetEndMs === null ? null : now + nextRemMs;
      const nextRem = Math.max(1, Math.ceil(nextRemMs / 1000));
      return { ...rec, payload: { ...p, durationSec: nextDuration, targetEndMs: nextEnd, remainingSecWhenPaused: nextRem } };
    }, { skipUndo: true });
    if (updated?.type === 'timer' && updated.status === 'active' && !updated.deletedAt && updated.payload.targetEndMs !== null) {
      const remMs = Math.max(1000, updated.payload.targetEndMs - Date.now());
      timerAnchorsRef.current.set(timerId, { targetEndMs: updated.payload.targetEndMs, anchorPerfMs: nowPerf(), remainingAtAnchorMs: remMs });
      if (settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers) {
        await scheduleManagedTimer({
          timerId,
          label: updated.title,
          remainingMs: remMs,
          targetWallMs: updated.payload.targetEndMs,
          category: updated.payload.kind === 'pomodoro' || updated.payload.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
          customSound: updated.payload.customSound,
          customVolume: updated.payload.customVolume ?? null,
        });
      }
    }
  }, [extendTimer, settings.notificationsEnabled, settings.notificationPrefs.enabled, settings.notificationPrefs.notifyTimers]);

  const restartTimer = useCallback(async (timerId: string, startPaused = false) => {
    const now = Date.now();
    const updated = await updateRecord<RunningTimer>(timerId, rec => {
      if (rec.type !== 'timer' || rec.deletedAt || rec.status !== 'active') return rec;
      const p = rec.payload;
      if (p.kind === 'stopwatch') {
        return { ...rec, payload: { ...p, targetEndMs: startPaused ? null : now, remainingSecWhenPaused: 0, startedAtIso: new Date(now).toISOString() } };
      }
      const dur = Math.max(1, p.durationSec || 60);
      return { ...rec, payload: { ...p, targetEndMs: startPaused ? null : now + dur * 1000, remainingSecWhenPaused: dur, startedAtIso: new Date(now).toISOString() } };
    }, { skipUndo: true });
    if (!updated || updated.type !== 'timer' || updated.payload.kind === 'stopwatch') return;
    if (updated.payload.targetEndMs === null) {
      timerAnchorsRef.current.delete(timerId);
      await cancelManagedTimer(timerId, 'restarted_paused');
    } else {
      const remMs = Math.max(1000, (updated.payload.durationSec || 60) * 1000);
      timerAnchorsRef.current.set(timerId, { targetEndMs: updated.payload.targetEndMs, anchorPerfMs: nowPerf(), remainingAtAnchorMs: remMs });
      if (settings.notificationsEnabled && settings.notificationPrefs.enabled && settings.notificationPrefs.notifyTimers) {
        await scheduleManagedTimer({
          timerId,
          label: updated.title,
          remainingMs: remMs,
          targetWallMs: updated.payload.targetEndMs,
          category: updated.payload.kind === 'pomodoro' || updated.payload.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
          customSound: updated.payload.customSound,
          customVolume: updated.payload.customVolume ?? null,
        });
      }
    }
  }, [settings.notificationsEnabled, settings.notificationPrefs.enabled, settings.notificationPrefs.notifyTimers]);

  const dismissTimer = useCallback(async (timerId: string) => {
    timerAnchorsRef.current.delete(timerId);
    await batchApplyChanges('Finished timer', async () => {
      const rec = await db.records.get(timerId);
      if (!rec || rec.deletedAt || rec.type !== 'timer' || rec.status !== 'active') return [];
      const p = rec.payload as unknown as RunningTimer;
      const now = Date.now();
      const activeSeconds = p.kind === 'stopwatch'
        ? Math.max(0, p.targetEndMs === null ? p.remainingSecWhenPaused : Math.round((now - p.targetEndMs) / 1000))
        : Math.max(0, Math.min(p.durationSec, p.durationSec - (p.targetEndMs === null ? p.remainingSecWhenPaused : Math.max(0, Math.ceil((p.targetEndMs - now) / 1000)))));
      const timestamp = new Date(now).toISOString();
      await db.timeLedger.put({
        id: createId('tlog'), workspaceId: rec.workspaceId,
        sourceType: p.kind === 'pomodoro' ? 'pomodoro' : p.kind === 'interval' ? 'interval' : p.kind === 'stopwatch' ? 'stopwatch' : 'timer',
        label: rec.title, linkedRecordId: p.linkedRecordId ?? null, startedAt: p.startedAtIso || rec.createdAt,
        endedAt: timestamp, activeSeconds, date: logicalToday
      });
      return [{ recordId: rec.id, before: rec, after: { ...rec, status: 'done', updatedAt: timestamp, rev: rec.rev + 1, deviceId: settings.deviceId } }];
    }, { skipUndo: true });
    await cancelManagedTimer(timerId, 'dismissed');
    await cancelNativeChronometerNotification(timerId);
  }, [logicalToday, settings.deviceId]);

  // Timer deadlines and alarms tick every second when active so foreground alerts never wait on a 5-second poll.
  useEffect(() => {
    const intervalMs = (runningTimers.some(t => t.targetEndMs !== null) || runnableAlarms.length > 0) ? 1000 : 5000;
    const tick = () => {
      const prefs = settings.notificationPrefs;
      if (!settings.notificationsEnabled || !prefs.enabled) return;

      const nowMs = Date.now();
      const perfNow = nowPerf();
      const d = new Date(nowMs);
      const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

      // 1. Timers (monotonic in-session countdown tracking, honors per-timer customSound & customVolume + optional auto-repeat!)
      if (prefs.notifyTimers && runningTimers.length > 0) {
        for (const t of runningTimers) {
          if (t.kind === 'stopwatch') continue;
          if (t.targetEndMs === null) {
            timerAnchorsRef.current.delete(t.id);
            continue;
          }
          let anchor = timerAnchorsRef.current.get(t.id);
          if (!anchor || anchor.targetEndMs !== t.targetEndMs) {
            const initialRem = t.targetEndMs - nowMs;
            // If timer was already past due on load within the 15s window, allow expiry; if older, skip stale fire.
            if (t.targetEndMs <= nowMs && nowMs - t.targetEndMs >= 15000) continue;
            anchor = { targetEndMs: t.targetEndMs, anchorPerfMs: perfNow, remainingAtAnchorMs: initialRem };
            timerAnchorsRef.current.set(t.id, anchor);
          }
          const remainingMs = anchor.remainingAtAnchorMs - Math.max(0, perfNow - anchor.anchorPerfMs);
          // Android's exact callback rings the timer with its full-screen alert. Give it the first 2.5 s, as for alarms.
          const nativeLead = hasNativeAlarmLedger() && remainingMs > -NATIVE_TIMER_LEAD_MS;
          if (remainingMs <= 0 && !nativeLead) {
            const key = `tmr:${t.id}:${t.targetEndMs}`;
            if (!firedAlertsRef.current.has(key)) {
              firedAlertsRef.current.add(key);
              void (async () => {
                const isSameRound = (record: LifeRecord | undefined) => record?.type === 'timer'
                  && record.status === 'active' && !record.deletedAt && record.payload.targetEndMs === t.targetEndMs;
                if (!isSameRound(await db.records.get(t.id))) return;
                // On Android only one of the planner and the native callback sounds the completion.
                const plannerRings = !hasNativeAlarmLedger() || await claimAlarmOccurrence(t.id, t.targetEndMs!);
                if (!isSameRound(await db.records.get(t.id))) return;
                const autoRepeat = Boolean(settings.modulePrefs?.defaultTimerAutoRepeat && t.kind === 'countdown' && t.durationSec > 0);
                if (plannerRings) notifyUser(
                  'timer',
                  `Timer Finished: ${t.label}`,
                  autoRepeat ? 'Auto-repeating countdown now. Tap Stop in Planaday anytime.' : 'Tap to stop or add time in Planaday.',
                  {
                    customSound: t.customSound,
                    customVolume: t.customVolume ?? null,
                    audioCategory: t.kind === 'pomodoro' || t.kind === 'interval' ? 'pomodoro_completion' : 'timer_completion',
                    dedupeKey: `tmr_done:${t.id}:${t.targetEndMs}`,
                  }
                );
                void evaluateAutomations('focus_timer_ended', {
                  subjectName: t.label,
                  category: t.kind,
                  todayIso: logicalToday,
                  idempotencyKey: `tmr_auto:${t.id}:${t.targetEndMs}`,
                }).catch(() => undefined);
                if (autoRepeat) {
                  // The next round starts when the last one ended, not when the planner noticed, so the
                  // native lead (and any tick delay) does not push every later round back.
                  const nextAnchorPerfMs = nowPerf();
                  const nextAnchorWallMs = Date.now();
                  const elapsedSinceTick = Math.max(0, nextAnchorPerfMs - perfNow);
                  const previousEndMs = Math.round(nextAnchorWallMs + remainingMs - elapsedSinceTick);
                  const nextEndMs = nextAutoRepeatEndMs(previousEndMs, t.durationSec * 1000, nextAnchorWallMs);
                  const updated = await updateRecord<RunningTimer>(t.id, (cur) =>
                    cur.type === 'timer' && cur.status === 'active' && !cur.deletedAt && cur.payload.targetEndMs === t.targetEndMs
                      ? { ...cur, payload: { ...cur.payload, targetEndMs: nextEndMs, remainingSecWhenPaused: t.durationSec } }
                      : cur, { skipUndo: true });
                  if (!updated || updated.status !== 'active' || updated.deletedAt || updated.payload.targetEndMs !== nextEndMs) return;
                  const nextRemainingMs = nextEndMs - nextAnchorWallMs;
                  timerAnchorsRef.current.set(t.id, { targetEndMs: nextEndMs, anchorPerfMs: nextAnchorPerfMs, remainingAtAnchorMs: nextRemainingMs });
                  await scheduleManagedTimer({
                    timerId: t.id,
                    label: t.label,
                    remainingMs: nextRemainingMs - Math.max(0, nowPerf() - nextAnchorPerfMs),
                    targetWallMs: nextEndMs,
                    category: 'timer_completion',
                    customSound: t.customSound,
                    customVolume: t.customVolume ?? null,
                  });
                }
              })().catch(console.error);
            }
          }
        }
      }

      if (!hasNativeAlarmLedger() && prefs.notifyAlarms && ready && loadedAlarmRows !== undefined && runnableAlarms.length > 0) {
        const last = lastLocalAlarmTick.current;
        lastLocalAlarmTick.current = nowMs;
        if (!alarmRecoveryInFlight.current && (last === undefined || nowMs - last > 60_000 || nowMs >= (nextAlarmRecovery.current ?? Infinity))) {
          alarmRecoveryInFlight.current = true;
          nextAlarmRecovery.current = undefined;
          void recoverOverdueAlarms(runnableAlarms, nowMs, async (alarm, occurrence) => {
            const live = await canAlarmRingNow(alarm.id);
            if (!live || alarmScheduleRevision(live.payload) !== occurrence.revision || isAlarmOccurrenceSkipped(live.payload, occurrence.key)) return;
            if (!(await claimLocalAlarm(live.id, occurrence, nowMs))) return;
            await ringAlarm(live, false, occurrence);
            if (live.payload.scheduleType === 'once') await completeOnceAlarm(live.id, occurrence.atMs, occurrence.revision);
          }).then(next => { nextAlarmRecovery.current = next; })
            .catch(() => { nextAlarmRecovery.current = nowMs + 60_000; })
            .finally(() => { alarmRecoveryInFlight.current = false; });
        }
      }
      for (const snooze of devicePrefs.alarmDelivery?.snoozes ?? []) {
        if (snooze.atMs > nowMs) continue;
        const key = snoozeOccurrenceKey(snooze.atMs);
        const pendingKey = JSON.stringify([snooze.alarmId, key]);
        if (localSnoozesInFlight.current.has(pendingKey)) continue;
        localSnoozesInFlight.current.add(pendingKey);
        void (async () => {
          const occurrence = { key, atMs: snooze.atMs, revision: snooze.revision };
          if (!(await claimLocalAlarm(snooze.alarmId, occurrence, nowMs))) {
            setDevicePrefs(await getDevicePrefs());
            return;
          }
          setTrackedAlarmSnooze(snooze.alarmId, null);
          const alarm = await canAlarmRingNow(snooze.alarmId);
          const payload = alarm?.payload as Record<string, unknown> | undefined;
          if (!alarm || !payload || alarmScheduleRevision(payload) !== snooze.revision || isAlarmOccurrenceSkipped(payload, key)) return;
          if (nowMs - snooze.atMs > ALARM_LATE_GRACE_MS) await persistMissedAlarm(alarm.id, occurrence, 'overdue');
          else await ringAlarm(alarm, false, occurrence);
        })().catch(() => undefined).finally(() => localSnoozesInFlight.current.delete(pendingKey));
      }

      // Minute-boundary gate: skip alarm/event/chore/medication scans if we already checked this HH:MM
      const calDateIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const minuteKey = `${calDateIso}:${hhmm}`;
      const occurrenceMs = new Date(d).setSeconds(0, 0);
      // On Android with native exact scheduling, give AlarmManager a 2.5s lead window so native setAlarmClock
      // remains the primary delivery path (with full native timing telemetry and full-screen lock-screen UI).
      const nativeLeadActive = hasNativeAlarmLedger() && (nowMs - occurrenceMs < 2500);
      if (lastMinuteCheckedRef.current === minuteKey) return;
      if (nativeLeadActive && prefs.notifyAlarms && runnableAlarms.length > 0) return;
      lastMinuteCheckedRef.current = minuteKey;
      // Prompt 2.4.1A4 (D-A4-006): the planner's day as of this check. The logicalToday state follows the clock only every
      // 15 seconds, so at the first minute of a day it still named the previous day, and the minute gate above then
      // closed that minute: its reminders never came.
      const dayNow = computeLogicalDateIso(nowMs, settings.dayBoundaryHour, settings.defaultTimeZone);

      // 2. Smart Alarms (respects scheduled one-time dates, repeat days of week, & chosen ringtone!)
      if (prefs.notifyAlarms && runnableAlarms.length > 0) {
        const weekday = d.getDay();
        for (const a of runnableAlarms) {
          const rawP = a.payload as Record<string, unknown>;
          const p = normalizeAlarmPayload(rawP);
          if (p.skipNext && doesAlarmMatchMoment({ ...rawP, skipNext: false }, calDateIso, weekday, hhmm)) {
            const key = `alm:${a.id}:${calDateIso}:${hhmm}`;
            if (!firedAlertsRef.current.has(key)) {
              firedAlertsRef.current.add(key);
              void updateRecord(a.id, current => ({ ...current, payload: { ...current.payload, skipNext: false, ...(p.scheduleType === 'once' ? { enabled: false } : {}) } }), { skipUndo: true }).catch(console.error);
            }
            continue;
          }
          if (doesAlarmMatchMoment(rawP, calDateIso, weekday, hhmm)) {
            const key = `alm:${a.id}:${calDateIso}:${hhmm}`;
            if (!firedAlertsRef.current.has(key)) {
              firedAlertsRef.current.add(key);
              void (async () => {
                const live = await canAlarmRingNow(a.id);
                if (!live || !doesAlarmMatchMoment(live.payload as Record<string, unknown>, calDateIso, weekday, hhmm)) return;
                // Android may already be ringing this occurrence. It then reports it through its own event.
                const payload = live.payload as Record<string, unknown>;
                if (await claimAlarmOccurrence(a.id, occurrenceMs)) {
                  const occurrence = { key: alarmOccurrenceKey(calDateIso, p.time), atMs: occurrenceMs, revision: alarmScheduleRevision(payload) };
                  if (await claimLocalAlarm(a.id, occurrence, nowMs)) await ringAlarm(live, false, occurrence);
                }
                // Automatically turn off one-time alarms after they fire
                if (payload.scheduleType === 'once') await completeOnceAlarm(a.id, occurrenceMs, alarmScheduleRevision(payload));
              })().catch(console.error);
            }
          }
        }
      }

      // 3. Upcoming Calendar Events (honors per-event notifyEnabled, lead time, sound, & volume!)
      // Prompt 2.4.1A4 (D-A4-006): due reminders are found by instant (dueEventReminders), so reminders at midnight, leads
      // that reach back past midnight, the days the clocks change and a later day start all remind once, on time.
      if (prefs.notifyEvents && activeEvents.length > 0) {
        for (const ev of activeEvents) {
          if (ev.payload.notifyEnabled === false) continue;
          if (ev.payload.allDay || !ev.payload.startTime) continue;
          const occurrence = { startDate: ev.payload.startDate, startTime: ev.payload.startTime, recurrence: ev.recurrence };
          for (const started of dueEventReminders(occurrence, [0], nowMs)) {
            const autoStartKey = `ev_auto_start:${ev.id}:${started.occurrenceDate}`;
            if (!firedAlertsRef.current.has(autoStartKey)) {
              firedAlertsRef.current.add(autoStartKey);
              void evaluateAutomations('calendar_event_started', {
                subjectName: ev.title,
                category: ev.category,
                tags: ev.tags,
                todayIso: dayNow,
                timeHHMM: hhmm,
                idempotencyKey: autoStartKey,
              }).catch(() => undefined);
            }
          }
          const leads = ev.payload.remindersMin?.length ? ev.payload.remindersMin : [prefs.eventLeadMinutes];
          for (const { lead, occurrenceDate } of dueEventReminders(occurrence, leads, nowMs)) {
            const key = `ev:${ev.id}:${occurrenceDate}:${lead}`;
            if (!firedAlertsRef.current.has(key)) {
              firedAlertsRef.current.add(key);
              const whenText = lead === 0 ? 'starting now' : `starts in ${lead}m (${ev.payload.startTime})`;
              notifyUser(
                'event',
                `Upcoming Event: ${ev.title}`,
                `${whenText}${ev.payload.location ? ` · ${ev.payload.location}` : ''}`,
                {
                  customSound: ev.payload.customSound,
                  customVolume: ev.payload.customVolume ?? null,
                }
              );
            }
          }
        }
      }

      // 4. Daily Chore Reminder Digest + Per-Chore Specific Reminder Times!
      if (prefs.notifyChores && activeChores.length > 0) {
        if (hhmm === prefs.choreReminderTime) {
          const key = `chores:${dayNow}:${prefs.choreReminderTime}`;
          if (!firedAlertsRef.current.has(key)) {
            const due = activeChores.filter(
              (c) => !c.payload.customReminderTime && isChoreDueForReminder(c.payload, dayNow)
            );
            if (due.length > 0) {
              firedAlertsRef.current.add(key);
              notifyUser(
                'chore',
                `${due.length} Chore${due.length === 1 ? '' : 's'} Due Today`,
                due.slice(0, 3).map((c) => c.title).join(', ')
              );
            }
          }
        }
        for (const c of activeChores) {
          if (c.payload.paused || c.payload.notifyEnabled === false) continue;
          if (c.payload.customReminderTime && c.payload.customReminderTime === hhmm && isChoreDueForReminder(c.payload, dayNow)) {
            const key = `chore:${c.id}:${dayNow}:${hhmm}`;
            if (!firedAlertsRef.current.has(key)) {
              firedAlertsRef.current.add(key);
              notifyUser('chore', `Chore Reminder: ${c.title}`, `Due today in ${c.payload.room}`, {
                customSound: c.payload.customSound,
              });
            }
          }
        }
      }

      // 6. Recurring Scheduled Time Automations (evaluated once per minute boundary)
      void evaluateAutomations('scheduled_time', {
        weekday: d.getDay(),
        timeHHMM: hhmm,
        todayIso: dayNow,
        idempotencyKey: `sched:${calDateIso}:${hhmm}`,
      }).catch(() => undefined);

      // 5. Scheduled Medication Reminders (primary & optional 2nd time of day)
      if (prefs.notifyAlarms && activeMeds.length > 0) {
        for (const m of activeMeds) {
          const mp = m.payload as {
            dose?: string;
            timeOfDay?: string;
            secondTimeOfDay?: string;
            reminderEnabled?: boolean;
            takenLog?: Array<{ date: string; timeHHMM?: string }>;
            skippedLog?: Array<{ date: string }>;
          };
          if (mp.reminderEnabled === false) continue;
          const skippedToday = (mp.skippedLog ?? []).some((s) => s.date === dayNow);
          if (skippedToday) continue;
          const times = [mp.timeOfDay, mp.secondTimeOfDay].filter((t): t is string => Boolean(t));
          for (const medTime of times) {
            if (medTime === hhmm) {
              const key = `med:${m.id}:${dayNow}:${medTime}`;
              if (!firedAlertsRef.current.has(key)) {
                firedAlertsRef.current.add(key);
                notifyUser(
                  'alarm',
                  `Medication Reminder: ${m.title}`,
                  `Time to take ${mp.dose || 'your dose'} (${medTime})`
                );
              }
            }
          }
        }
      }
    };

    tick();
    const id = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [runningTimers, runnableAlarms, activeEvents, activeChores, activeMeds, ready, loadedAlarmRows, logicalToday, settings.dayBoundaryHour, settings.defaultTimeZone, settings.notificationsEnabled, settings.notificationPrefs, settings.modulePrefs?.defaultTimerAutoRepeat, devicePrefs.alarmDelivery?.snoozes, notifyUser, ringAlarm]);

  useEffect(() => { startAlarmAuthority(); }, []);

  // Keep the Android schedule equal to the stored alarms and running timers: at start, after any change (including
  // sync, which stores records without the repository hook), and on return.
  const runningTimerKey = useMemo(() => runningTimers.filter(t => t.kind !== 'stopwatch' && t.targetEndMs !== null)
    .map(t => t.id).sort().join('|'), [runningTimers]);
  useEffect(() => {
    void reconcileAlarms();
  }, [storedAlarms, runningTimerKey, openConflicts, settings.notificationsEnabled, settings.notificationPrefs, settings.activeProfileId, settings.signedInUserId, settings.timeFormat]);
  useEffect(() => {
    const onReturn = () => { if (!document.hidden) void reconcileAlarms(); };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, []);

  // Schedule native Capacitor alerts for today's upcoming events (depends strictly on activeEvents)
  useEffect(() => {
    const prefs = settings.notificationPrefs;
    if (!settings.notificationsEnabled || !prefs.enabled || !prefs.notifyEvents) return;
    const nowMs = Date.now();
    for (const ev of activeEvents) {
      if (ev.payload.allDay || !ev.payload.startTime || ev.payload.startDate !== logicalToday) continue;
      const [hh, mm] = ev.payload.startTime.split(':').map(Number);
      const fireDate = new Date();
      fireDate.setHours(hh || 0, (mm || 0) - prefs.eventLeadMinutes, 0, 0);
      if (fireDate.getTime() > nowMs) {
        void scheduleNativeNotification(
          `ev-${ev.id}-${logicalToday}`,
          `Upcoming Event: ${ev.title}`,
          prefs.eventLeadMinutes === 0 ? 'Starting now' : `Starts in ${prefs.eventLeadMinutes} min`,
          fireDate.getTime()
        );
      }
    }
  }, [activeEvents, logicalToday, settings.notificationsEnabled, settings.notificationPrefs]);

  // Schedule native Capacitor alerts for today's Due Chores & Medication Reminders
  useEffect(() => {
    const prefs = settings.notificationPrefs;
    // Prompt 1.3A: a chore reminder that no longer applies (completed, rescheduled, skipped, snoozed, paused,
    // trashed or switched off) is cancelled instead of being left to fire.
    const wantedChoreReminders = new Set<string>();
    // After a restart the set of reminders scheduled earlier is unknown, so the first time each possible reminder for
    // today is seen (including chores that load or sync in later) it is treated as scheduled; the ones no longer
    // wanted are then cancelled once.
    const seeded = choreRemindersSeededRef.current;
    if (seeded.day !== logicalToday) {
      seeded.day = logicalToday;
      seeded.ids = new Set();
    }
    const seedReminder = (id: string) => {
      if (seeded.ids.has(id)) return;
      seeded.ids.add(id);
      scheduledChoreRemindersRef.current.add(id);
    };
    seedReminder(`chores-digest-${logicalToday}`);
    for (const c of activeChores) {
      if (c.payload.customReminderTime) seedReminder(`chore-${c.id}-${logicalToday}`);
    }
    const cancelObsoleteChoreReminders = () => {
      for (const id of scheduledChoreRemindersRef.current) {
        if (!wantedChoreReminders.has(id)) void cancelNativeNotification(id);
      }
      scheduledChoreRemindersRef.current = wantedChoreReminders;
    };
    if (!settings.notificationsEnabled || !prefs.enabled) {
      cancelObsoleteChoreReminders();
      return;
    }
    const nowMs = Date.now();
    if (prefs.notifyChores && activeChores.length > 0) {
      const digestChores = activeChores.filter(
        (c) => !c.payload.customReminderTime && isChoreDueForReminder(c.payload, logicalToday)
      );
      if (digestChores.length > 0 && prefs.choreReminderTime) {
        const [ch, cm] = prefs.choreReminderTime.split(':').map(Number);
        const fire = new Date();
        fire.setHours(ch || 9, cm || 0, 0, 0);
        if (fire.getTime() > nowMs) {
          wantedChoreReminders.add(`chores-digest-${logicalToday}`);
          void scheduleNativeNotification(
            `chores-digest-${logicalToday}`,
            `${digestChores.length} Chore${digestChores.length === 1 ? '' : 's'} Due Today`,
            digestChores.slice(0, 3).map((c) => c.title).join(', '),
            fire.getTime()
          );
        }
      }
      for (const c of activeChores) {
        if (!c.payload.customReminderTime || !isChoreDueForReminder(c.payload, logicalToday)) continue;
        const [ch, cm] = c.payload.customReminderTime.split(':').map(Number);
        const fire = new Date();
        fire.setHours(ch || 9, cm || 0, 0, 0);
        if (fire.getTime() > nowMs) {
          wantedChoreReminders.add(`chore-${c.id}-${logicalToday}`);
          void scheduleNativeNotification(
            `chore-${c.id}-${logicalToday}`,
            `Chore Reminder: ${c.title}`,
            `Due today in ${c.payload.room}`,
            fire.getTime()
          );
        }
      }
    }
    cancelObsoleteChoreReminders();
    if (prefs.notifyAlarms && activeMeds.length > 0) {
      for (const m of activeMeds) {
        const mp = m.payload as { dose?: string; timeOfDay?: string; secondTimeOfDay?: string; reminderEnabled?: boolean; skippedLog?: Array<{ date: string }> };
        if (mp.reminderEnabled === false) continue;
        if ((mp.skippedLog ?? []).some((s) => s.date === logicalToday)) continue;
        for (const medTime of [mp.timeOfDay, mp.secondTimeOfDay].filter((t): t is string => Boolean(t))) {
          const [mh, mm] = medTime.split(':').map(Number);
          const fire = new Date();
          fire.setHours(mh || 8, mm || 0, 0, 0);
          if (fire.getTime() > nowMs) {
            void scheduleNativeNotification(
              `med-${m.id}-${logicalToday}-${medTime}`,
              `Medication Reminder: ${m.title}`,
              `Time to take ${mp.dose || 'your dose'} (${medTime})`,
              fire.getTime()
            );
          }
        }
      }
    }
  }, [activeChores, activeMeds, logicalToday, settings.notificationsEnabled, settings.notificationPrefs]);

  // Live silent ongoing / lock-screen status notifications (Current Time, Running Timers, Stopwatch, Next Alarm)
  const persistentSigRef = React.useRef<Record<string, string>>({});
  const [liveStopwatchRev, setLiveStopwatchRev] = useState(0);
  useEffect(() => subscribeLiveStopwatch(() => setLiveStopwatchRev((v) => v + 1)), []);
  useEffect(() => {
    const prefs = settings.notificationPrefs;
    const masterOn = Boolean(settings.notificationsEnabled && prefs.enabled);
    const countdowns = runningTimers.filter((t) => t.kind !== 'stopwatch');
    const stopwatches = runningTimers.filter((t) => t.kind === 'stopwatch');

    const formatShortDuration = (totalSec: number): string => {
      const s = Math.max(0, Math.floor(totalSec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const remS = s % 60;
      if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
      if (m > 0) return `${m}m ${String(remS).padStart(2, '0')}s`;
      return `${remS}s`;
    };

    const formatClockInZone = (nowDate: Date, timeZone: string): { timeText: string; dateText: string } => {
      try {
        const timeText = new Intl.DateTimeFormat(settings.locale || 'en-US', {
          timeZone,
          hour: 'numeric',
          minute: '2-digit',
          hour12: settings.timeFormat !== '24h',
        }).format(nowDate);
        const dateText = new Intl.DateTimeFormat(settings.locale || 'en-US', {
          timeZone,
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        }).format(nowDate);
        return { timeText, dateText };
      } catch {
        const hhmm = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;
        return {
          timeText: formatTimeDisplay(hhmm, settings.timeFormat),
          dateText: nowDate.toDateString(),
        };
      }
    };

    const publishOrClear = (slot: 'clock' | 'timer' | 'stopwatch' | 'alarm', payload: { title: string; body: string } | null) => {
      const nextSig = payload ? `${payload.title}|${payload.body}` : '';
      if (persistentSigRef.current[slot] === nextSig) return;
      persistentSigRef.current[slot] = nextSig;
      if (payload) {
        void upsertPersistentStatusNotification(slot, payload.title, payload.body);
      } else {
        void clearPersistentStatusNotification(slot);
      }
    };

    const syncStatusSlots = () => {
      const nowMs = Date.now();
      const nowDate = new Date(nowMs);

      // 1. Current Time & Date
      if (masterOn && prefs.persistentClockNotification) {
        const primary = formatClockInZone(nowDate, settings.defaultTimeZone);
        const parts = [`${settings.defaultTimeZone}`];
        if (settings.secondaryTimeZone) {
          const sec = formatClockInZone(nowDate, settings.secondaryTimeZone);
          parts.push(`${settings.secondaryTimeZone}: ${sec.timeText}`);
        }
        publishOrClear('clock', {
          title: `🕒 ${primary.timeText} · ${primary.dateText}`,
          body: parts.join(' • '),
        });
      } else {
        publishOrClear('clock', null);
      }

      // 2. Running / Active Countdown Timers (Large custom RemoteViews + Native Android OS Chronometer -> zero 1s JS polling!)
      const useNativeChrono = hasNativeChronometerPlugin();
      const nextChronoIds = new Set<string>();
      const timerActions = prefs.timerNotificationActions?.length ? prefs.timerNotificationActions : (['pause_resume', 'add_quick', 'stop'] as const);
      const swActions = prefs.stopwatchNotificationActions?.length ? prefs.stopwatchNotificationActions : (['pause_resume', 'lap', 'reset'] as const);
      const quickAddSec = Math.max(5, prefs.timerQuickAddSec ?? 60);
      const liveTimeEnabled = prefs.liveChronometerEnabled !== false;
      const useCustomLayout = prefs.timerCustomLayoutEnabled !== false;
      const showProgressBar = prefs.timerShowProgressBar !== false;
      const lockScreenVisible = prefs.timerLockScreenVisible !== false;
      const groupMode = prefs.timerGroupMode ?? 'individual';

      if (useNativeChrono) {
        publishOrClear('timer', null);
        if (masterOn && prefs.persistentTimerNotification && countdowns.length > 0) {
          for (const t of countdowns) {
            nextChronoIds.add(t.id);
            const running = t.targetEndMs !== null;
            const remSec = running ? Math.max(0, Math.ceil((t.targetEndMs! - nowMs) / 1000)) : t.remainingSecWhenPaused;
            const elapsedSec = Math.max(0, (t.durationSec || remSec) - remSec);
            const finishClock = running ? formatClockInZone(new Date(t.targetEndMs!), settings.defaultTimeZone).timeText : 'Paused';
            const staticLabel = formatChronometerDuration(remSec);
            const sig = `chrono:${t.id}:${t.label}:${running}:${t.targetEndMs ?? remSec}:${timerActions.join(',')}:${quickAddSec}:${useCustomLayout}:${showProgressBar}:${groupMode}:${liveTimeEnabled}:${lockScreenVisible}`;
            if (persistentSigRef.current[`c:${t.id}`] !== sig) {
              persistentSigRef.current[`c:${t.id}`] = sig;
              void upsertNativeChronometerNotification({
                id: t.id,
                kind: 'timer',
                title: `${t.label || 'Timer'}${running ? '' : ' (Paused)'}`,
                body: running ? `Ends at ${finishClock}` : `Paused · ${staticLabel} remaining`,
                subText: t.kind === 'pomodoro' ? 'Pomodoro' : t.kind === 'interval' ? 'Interval' : 'Countdown',
                linkedRecordId: t.linkedRecordId ?? null,
                running,
                countDown: true,
                ongoing: true,
                baseEpochMs: running ? t.targetEndMs! : nowMs + remSec * 1000,
                actions: [...timerActions],
                liveTimeEnabled,
                useCustomLayout,
                showProgressBar,
                lockScreenVisible,
                groupMode,
                quickAddSec,
                progressMaxSec: Math.max(1, t.durationSec || remSec),
                progressElapsedSec: elapsedSec,
                staticTimeLabel: staticLabel,
              });
            }
          }
        }
      } else if (masterOn && prefs.persistentTimerNotification && countdowns.length > 0) {
        const sorted = [...countdowns].sort((a, b) => {
          const aRem = a.targetEndMs !== null ? a.targetEndMs - nowMs : a.remainingSecWhenPaused * 1000;
          const bRem = b.targetEndMs !== null ? b.targetEndMs - nowMs : b.remainingSecWhenPaused * 1000;
          return aRem - bRem;
        });
        const lead = sorted[0];
        const remSec = lead.targetEndMs !== null
          ? Math.max(0, Math.ceil((lead.targetEndMs - nowMs) / 1000))
          : lead.remainingSecWhenPaused;
        const finishClock = lead.targetEndMs !== null
          ? formatClockInZone(new Date(lead.targetEndMs), settings.defaultTimeZone).timeText
          : 'Paused';
        const extraCount = sorted.length > 1 ? ` · +${sorted.length - 1} more` : '';
        publishOrClear('timer', {
          title: `⏲️ ${lead.label || 'Timer'} — ${formatShortDuration(remSec)} left`,
          body: lead.targetEndMs !== null
            ? `Ends at ${finishClock}${extraCount}`
            : `Paused${extraCount}`,
        });
      } else {
        publishOrClear('timer', null);
      }

      // 3. Running / Active Stopwatches (Native Android OS Chronometer for ALL simultaneous stopwatches when available!)
      const allLiveSuiteSw = getAllLiveStopwatches();
      if (useNativeChrono) {
        publishOrClear('stopwatch', null);
        if (masterOn && prefs.persistentStopwatchNotification) {
          for (const sw of allLiveSuiteSw) {
            const swId = sw.id || 'primary_stopwatch';
            nextChronoIds.add(swId);
            const elapsedSec = sw.running && sw.startedAtMs !== null
              ? Math.max(0, Math.floor((nowMs - sw.startedAtMs) / 1000))
              : Math.max(0, Math.floor(sw.elapsedMsWhenPaused / 1000));
            const startedText = sw.running && sw.startedAtMs !== null
              ? `Running since ${formatClockInZone(new Date(sw.startedAtMs), settings.defaultTimeZone).timeText}`
              : `Paused at ${formatShortDuration(elapsedSec)}`;
            const lapSuffix = sw.lapCount > 0 ? ` · ${sw.lapCount} lap${sw.lapCount === 1 ? '' : 's'}` : '';
            const lastLapText = sw.lastLapMs && sw.lastLapMs > 0 ? formatChronometerDuration(Math.round(sw.lastLapMs / 1000)) : '';
            const staticLabel = formatChronometerDuration(elapsedSec);
            const sig = `chrono:${swId}:${sw.label}:${sw.running}:${sw.startedAtMs ?? elapsedSec}:${sw.lapCount}:${lastLapText}:${swActions.join(',')}:${useCustomLayout}:${groupMode}:${liveTimeEnabled}`;
            if (persistentSigRef.current[`c:${swId}`] !== sig) {
              persistentSigRef.current[`c:${swId}`] = sig;
              void upsertNativeChronometerNotification({
                id: swId,
                kind: 'stopwatch',
                title: `${sw.label || 'Stopwatch'}${sw.running ? '' : ' (Paused)'}`,
                body: `${startedText}${lapSuffix}`,
                subText: 'Stopwatch',
                running: sw.running,
                countDown: false,
                ongoing: true,
                baseEpochMs: sw.running && sw.startedAtMs !== null ? sw.startedAtMs : nowMs - elapsedSec * 1000,
                actions: [...swActions],
                liveTimeEnabled,
                useCustomLayout,
                showProgressBar: false,
                lockScreenVisible,
                groupMode,
                lapCount: sw.lapCount,
                lastLapText,
                staticTimeLabel: staticLabel,
              });
            }
          }
          for (const sw of stopwatches) {
            nextChronoIds.add(sw.id);
            const running = sw.targetEndMs !== null;
            const elapsedSec = running ? Math.max(0, Math.floor((nowMs - sw.targetEndMs!) / 1000)) : sw.remainingSecWhenPaused;
            const startedText = running
              ? `Running since ${formatClockInZone(new Date(sw.targetEndMs!), settings.defaultTimeZone).timeText}`
              : `Paused at ${formatShortDuration(elapsedSec)}`;
            const sig = `chrono:${sw.id}:${sw.label}:${running}:${sw.targetEndMs ?? elapsedSec}:${swActions.join(',')}`;
            if (persistentSigRef.current[`c:${sw.id}`] !== sig) {
              persistentSigRef.current[`c:${sw.id}`] = sig;
              void upsertNativeChronometerNotification({
                id: sw.id,
                kind: 'stopwatch',
                title: `⏱️ ${sw.label || 'Task Timer'}${running ? '' : ` — ${formatShortDuration(elapsedSec)} (Paused)`}`,
                body: startedText,
                subText: 'Task Stopwatch',
                linkedRecordId: sw.linkedRecordId ?? null,
                running,
                countDown: false,
                ongoing: true,
                baseEpochMs: running ? sw.targetEndMs! : nowMs - elapsedSec * 1000,
                actions: [...swActions],
              });
            }
          }
        }
        // Cancel any previously active native chronometer notifications that are no longer active
        for (const prevKey of Object.keys(persistentSigRef.current)) {
          if (!prevKey.startsWith('c:')) continue;
          const cid = prevKey.slice(2);
          if (!nextChronoIds.has(cid)) {
            delete persistentSigRef.current[prevKey];
            void cancelNativeChronometerNotification(cid);
          }
        }
        if (nextChronoIds.size === 0) {
          void cancelNativeChronometerGroupSummary();
        }
      } else {
        const currentSuiteSw = allLiveSuiteSw[0] ?? getLiveStopwatchSnapshot();
        if (masterOn && prefs.persistentStopwatchNotification && currentSuiteSw && (currentSuiteSw.running || currentSuiteSw.elapsedMsWhenPaused > 0)) {
          const elapsedSec = currentSuiteSw.running && currentSuiteSw.startedAtMs !== null
            ? Math.max(0, Math.floor((nowMs - currentSuiteSw.startedAtMs) / 1000))
            : Math.max(0, Math.floor(currentSuiteSw.elapsedMsWhenPaused / 1000));
          const startedText = currentSuiteSw.running && currentSuiteSw.startedAtMs !== null
            ? `Running since ${formatClockInZone(new Date(currentSuiteSw.startedAtMs), settings.defaultTimeZone).timeText}`
            : 'Paused';
          const lapSuffix = currentSuiteSw.lapCount > 0 ? ` · ${currentSuiteSw.lapCount} lap${currentSuiteSw.lapCount === 1 ? '' : 's'}` : '';
          publishOrClear('stopwatch', {
            title: `⏱️ ${currentSuiteSw.label || 'Stopwatch'} — ${formatShortDuration(elapsedSec)}`,
            body: `${startedText}${lapSuffix}${allLiveSuiteSw.length > 1 ? ` · +${allLiveSuiteSw.length - 1} more` : ''}`,
          });
        } else if (masterOn && prefs.persistentStopwatchNotification && stopwatches.length > 0) {
          const sw = stopwatches.find((s) => s.targetEndMs !== null) ?? stopwatches[0];
          const elapsedSec = sw.targetEndMs !== null
            ? Math.max(0, Math.floor((nowMs - sw.targetEndMs) / 1000))
            : sw.remainingSecWhenPaused;
          const startedText = sw.targetEndMs !== null
            ? `Running since ${formatClockInZone(new Date(sw.targetEndMs), settings.defaultTimeZone).timeText}`
            : 'Paused';
          publishOrClear('stopwatch', {
            title: `⏱️ ${sw.label || 'Stopwatch'} — ${formatShortDuration(elapsedSec)}`,
            body: `${startedText}${stopwatches.length > 1 ? ` · ${stopwatches.length} active` : ''}`,
          });
        } else {
          publishOrClear('stopwatch', null);
        }
      }

      // 4. Rolling Upcoming Alarms Overview
      // On Android with the native alarm ledger, PlanadayUpcomingAlarmNotifier natively manages the silent
      // grouped summary + per-occurrence "Skip this one" child notifications with event-driven boundary refreshes
      // and immediate cancellation on fire/dismiss/snooze/skip/edit/delete/reboot. Always clear legacy slot 910004
      // so stale JS-rendered "Rings in 15m" banners never persist when the app is backgrounded or closed.
      const nativeLedgerHandlesUpcoming = hasNativeAlarmLedger();
      if (nativeLedgerHandlesUpcoming) {
        publishOrClear('alarm', null);
      } else if (masterOn && prefs.persistentUpcomingAlarmNotification && activeAlarms.length > 0) {
        const windowHours = normalizeUpcomingAlarmWindowHours(prefs.upcomingAlarmWindowHours);
        const upcoming = computeUpcomingAlarmsInWindow(activeAlarms, nowDate, windowHours, {
          snoozesByAlarmId: getNativeAlarmSnoozes(),
        });
        if (upcoming.length > 0) {
          const earliest = upcoming[0];
          const formattedTime = formatTimeDisplay(earliest.time, settings.timeFormat);
          const dayLabel = earliest.dateIso === logicalToday ? 'Today' : earliest.dateIso;
          const extra = upcoming.length > 1 ? ` · +${upcoming.length - 1} more in ${windowHours}h` : '';
          publishOrClear('alarm', {
            title: upcoming.length === 1
              ? `⏰ Upcoming Alarm: ${earliest.title} (${formattedTime})`
              : `⏰ ${upcoming.length} upcoming alarms in next ${windowHours}h`,
            body: `${dayLabel} · ${earliest.isSnoozed ? 'Snoozed · ' : ''}Rings ${earliest.countdownText}${extra}`,
          });
        } else {
          publishOrClear('alarm', null);
        }
      } else {
        publishOrClear('alarm', null);
      }
    };

    syncStatusSlots();

    const hasActiveSuiteSw = getAllLiveStopwatches().some((s) => s.running);
    const nativeChronoHandlesTimers = hasNativeChronometerPlugin();
    const nativeLedgerHandlesUpcoming = hasNativeAlarmLedger();
    const needsTick = masterOn && (
      Boolean(prefs.persistentClockNotification) ||
      (!nativeLedgerHandlesUpcoming && Boolean(prefs.persistentUpcomingAlarmNotification && activeAlarms.length > 0)) ||
      (!nativeChronoHandlesTimers && Boolean(prefs.persistentTimerNotification) && countdowns.some((t) => t.targetEndMs !== null)) ||
      (!nativeChronoHandlesTimers && Boolean(prefs.persistentStopwatchNotification) && (hasActiveSuiteSw || stopwatches.some((s) => s.targetEndMs !== null)))
    );
    if (!needsTick) return;

    const tickMs = (!nativeChronoHandlesTimers && (hasActiveSuiteSw || countdowns.some((t) => t.targetEndMs !== null) || stopwatches.some((s) => s.targetEndMs !== null)))
      ? 15000
      : 30000;
    const id = window.setInterval(syncStatusSlots, tickMs);
    document.addEventListener('visibilitychange', syncStatusSlots);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', syncStatusSlots);
    };
  }, [
    activeAlarms,
    liveStopwatchRev,
    logicalToday,
    runningTimers,
    settings.defaultTimeZone,
    settings.locale,
    settings.notificationPrefs,
    settings.notificationsEnabled,
    settings.secondaryTimeZone,
    settings.timeFormat,
  ]);

  // Handle native Android lock-screen chronometer action button taps (Pause/Resume, Stop, Reset, Lap, +1m, -1m, Restart, Open)
  useEffect(() => {
    return subscribeNativeChronometerActions((ev) => {
      const isLiveSuiteSw = ev.id === 'primary_stopwatch' || ev.id.startsWith('extra_sw_');
      if (ev.action === 'open') {
        if (ev.linkedRecordId) {
          const linkedId = ev.linkedRecordId;
          const fallbackView = ev.kind === 'stopwatch' ? 'stopwatch' : 'timers';
          void db.records.get(linkedId).then((rec) => {
            if (rec && !rec.deletedAt && rec.workspaceId === settings.activeWorkspaceId &&
                isRecordVisibleForProfile(rec, settings.activeProfileId)) {
              setRecordToOpen({ type: rec.type, id: rec.id });
              setActiveViewRaw(rec.type === 'task' ? 'tasks' : fallbackView);
            } else {
              setActiveViewRaw(fallbackView);
            }
          }).catch(() => setActiveViewRaw(fallbackView));
        } else {
          setActiveViewRaw(ev.kind === 'stopwatch' ? 'stopwatch' : 'timers');
        }
        return;
      }
      if (isLiveSuiteSw) {
        void applyStopwatchCommand(ev.id, ev.action, ev.timestampMs ?? Date.now()).catch(() => undefined);
        return;
      }
      if (ev.action === 'pause_resume') void toggleTimerPause(ev.id);
      else if (ev.action === 'stop') void dismissTimer(ev.id);
      else if (ev.action === 'reset') void restartTimer(ev.id, true);
      else if (ev.action === 'restart') void restartTimer(ev.id, false);
      else if (ev.action === 'add_quick') void adjustTimer(ev.id, ev.deltaSec ?? settings.notificationPrefs.timerQuickAddSec ?? 60);
      else if (ev.action === 'sub_quick') void adjustTimer(ev.id, ev.deltaSec ?? -(settings.notificationPrefs.timerQuickAddSec ?? 60));
      else if (ev.action === 'add_1m') void adjustTimer(ev.id, 60);
      else if (ev.action === 'sub_1m') void adjustTimer(ev.id, -60);
    });
  }, [toggleTimerPause, dismissTimer, restartTimer, adjustTimer, settings.notificationPrefs.timerQuickAddSec, settings.activeWorkspaceId, settings.activeProfileId]);

  const setActiveView = useCallback((nextView: NavView) => {
    navigatedBeforeBootRef.current = true;
    // Prompt 2.1 (NAV-02): Back returns to the same place in the previous module.
    const scrollTop = readContentScroll();
    setActiveViewRaw((prevView) => {
      if (prevView !== nextView) {
        setNavHistory((prev) => [...prev.slice(-19), { view: prevView, date: activeDate, period: plannerPeriod, customTabId: activeCustomTabId, scrollTop }]);
        if (typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
          try {
            window.history.pushState({ planadayView: nextView, planadayDate: activeDate }, '');
          } catch {
            // ignore in sandboxed/file protocols
          }
        }
      }
      return nextView;
    });
    if (nextView !== 'custom_tab') {
      setRecentViews((prev) => [nextView, ...prev.filter((v) => v !== nextView)].slice(0, 6));
    }
  }, [activeDate, plannerPeriod, activeCustomTabId]);

  // Register live UI runtime callbacks so automation rules execute real navigation, timers & notifications!
  useEffect(() => {
    return registerAutomationRuntime({
      navigate: (view) => setActiveView(view),
      startTimer: (label, durationSec, kind = 'countdown') => startCountdownTimer(label, durationSec, kind),
      notify: (title, body) => {
        pushToast(`${title}: ${body}`, { priority: 'alert' });
        void sendNativeImmediateNotification(title, body);
      },
    });
  }, [setActiveView, startCountdownTimer, pushToast]);

  const goBack = useCallback(() => {
    const target = navHistoryRef.current[navHistoryRef.current.length - 1];
    if (!target) return;
    setNavHistory((prev) => prev.slice(0, -1));
    setActiveViewRaw(target.view);
    setActiveDate(target.date);
    setPlannerPeriod(target.period);
    setActiveCustomTabId(target.customTabId);
    restoreContentScroll(target.scrollTop ?? 0);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('popstate', goBack);
    return () => window.removeEventListener('popstate', goBack);
  }, [goBack]);

  // Prompt 2.1 (NAV-02): system Back, the mouse back button and Alt+Left share one dispatcher; module history is its
  // last step before the platform's own root behavior.
  useEffect(() => { installBackNavigation(); }, []);
  useEffect(() => { setBackHistory(navHistory.length, goBack); }, [navHistory.length, goBack]);
  // History from another account, workspace or profile is never offered by Back.
  const historyScope = `${settings.signedInUserId ?? ''}|${settings.activeWorkspaceId ?? ''}|${settings.activeProfileId ?? ''}`;
  const historyScopeRef = React.useRef(historyScope);
  useEffect(() => {
    if (historyScopeRef.current === historyScope) return;
    historyScopeRef.current = historyScope;
    setNavHistory([]);
  }, [historyScope]);

  const openPeriodSpread = useCallback(
    (period: 'day' | 'week' | 'month' | 'year' | 'calendar', dateIso?: string) => {
      if (dateIso) setActiveDate(dateIso);
      if (period === 'calendar') {
        setActiveView('calendar');
      } else if (period === 'day') {
        setActiveView('today');
      } else {
        setPlannerPeriod(period);
        setActiveView('planner');
      }
    },
    [setActiveView]
  );

  const patchDevicePrefs = useCallback(async (patch: Partial<Omit<DeviceLocalPrefs, 'id'>>) => {
    const saved = await saveDevicePrefs(patch);
    setDevicePrefs(saved);
  }, []);

  const setPresentationMode = useCallback(async (mode: PresentationModeId) => {
    const choice = presentationModeChoice(mode);
    const key = layoutAssembly.key;
    if (key === 'default') await patchDevicePrefs(choice.device);
    else {
      // Prompt 2.4 (UX-24-D5): with several family profiles, each keeps its own application-wide default.
      // Prompt 2.4.1A4: written as a change onto the stored layout, verified and snapshotted (layoutDocument.ts).
      const base = layoutAssembly.saved.context;
      const context = { ...base, defaultMode: mode };
      try {
        await commitLayoutChange({
          kind: 'layout', summary: `Layout for this person set to ${mode}`,
          plan: current => {
            const write = planLayoutWrite(current.layout, key, base, context);
            return write.changed ? { patch: { layout: write.document as unknown as DeviceLocalPrefs['layout'] }, migrations: write.migrations } : null;
          },
        });
      } catch (error) {
        if (error instanceof LayoutDocumentError) { pushToast(error.message, { tone: 'danger' }); return; }
        throw error;
      }
    }
    await patchSettings(choice.settings);
  }, [patchDevicePrefs, patchSettings, layoutAssembly, pushToast]);

  const openEventInCalendar = useCallback((eventId: string, dateIso?: string) => {
    if (dateIso) setActiveDate(dateIso);
    setSelectedEventId(eventId);
    setActiveView('calendar');
  }, [setActiveView]);

  const openDailyNotesArchive = useCallback((dateIso?: string) => {
    if (dateIso) setActiveDate(dateIso);
    setNotesInitialTab('daily');
    setActiveView('notes');
  }, [setActiveView]);

  const openPdfInStudio = useCallback((pdfRecordId: string) => {
    setSelectedPdfId(pdfRecordId);
    setActiveView('pdf_studio');
  }, [setActiveView]);

  const openReceiptScanner = useCallback((req: ReceiptLaunchRequest = { tab: 'scan' }) => {
    setReceiptLaunchRequest(req);
    setActiveView('receipts');
  }, [setActiveView]);

  const clearReceiptLaunchRequest = useCallback(() => {
    setReceiptLaunchRequest(null);
  }, []);

  const openCustomTab = useCallback((tabId: string) => {
    setActiveCustomTabId(tabId);
    setActiveView('custom_tab');
  }, [setActiveView]);

  const triggerInstallPwa = useCallback(async () => {
    if (!installPrompt) return false;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === 'accepted') setInstallPrompt(null);
    return res.outcome === 'accepted';
  }, [installPrompt]);

  const isModuleEnabled = useCallback(
    (mod: ModuleId) => settings.enabledModules[mod] !== false,
    [settings.enabledModules]
  );

  // Global keyboard map — automatically disabled while typing in text inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const mod = e.ctrlKey || e.metaKey;
      const dialogOpen = Boolean(document.querySelector('dialog[open]'));
      if (mod && e.key.toLowerCase() === 'k') {
        if (dialogOpen && !paletteOpen) return;
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }

      // Prompt 2.4.1: Ctrl+, (Cmd+, on a Mac) opens Settings from any layout, a recovery path no customization can hide.
      if (mod && !e.altKey && e.key === ',') {
        if (dialogOpen) return;
        e.preventDefault();
        setActiveView('settings');
        return;
      }
      if (dialogOpen) return;
      if (mod && !inInput && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) void redo();
        else void undo();
        return;
      }

      if (e.key === 'Escape') {
        if (zenOpen) setZenOpen(false);
        return;
      }

      if (inInput || mod || e.altKey) return;

      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setQuickCaptureOpen(true);
      } else if (e.key === '/') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        setActiveDate(logicalToday);
        setActiveView('today');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [logicalToday, undo, redo, zenOpen, paletteOpen]);

  const canInstallPwa = Boolean(installPrompt);
  const contextValue = useMemo<AppContextValue>(
    () => ({
      ready,
      settings,
      patchSettings,
      logicalToday,
      activeDate,
      setActiveDate,
      activeView,
      setActiveView,
      plannerPeriod,
      setPlannerPeriod,
      openPeriodSpread,
      canGoBack: navHistory.length > 0,
      goBack,
      calendarUiState,
      setCalendarUiState,
      recentViews,
      devicePrefs,
      patchDevicePrefs,
      presentationMode,
      setPresentationMode,
      layoutInput: layoutAssembly.effective,
      savedLayoutInput: layoutAssembly.saved,
      layoutContextKey: layoutAssembly.key,
      deviceLayout: layoutAssembly.device,
      layoutProfiles: layoutAssembly.profiles,
      inspectedRecordId,
      setInspectedRecordId,
      activeCustomTabId,
      openCustomTab,
      records,
      allWorkspaceRecords,
      allRecordsIncludingTrash,
      trashedRecords,
      recordsNeedingRepair,
      openConflicts,
      get syncState() {
        return getSyncState();
      },
      triggerSyncNow,
      storageHealth,
      get toasts() {
        return latestToastsRef.current;
      },
      pushToast,
      dismissToast,
      undo,
      redo,
      quickCaptureOpen,
      setQuickCaptureOpen,
      searchOpen,
      setSearchOpen,
      paletteOpen,
      setPaletteOpen,
      zenOpen,
      setZenOpen,
      zenFocusText,
      setZenFocusText,
      runningTimers,
      updateTimerState,
      startCountdownTimer,
      toggleTimerPause,
      extendTimer,
      adjustTimer,
      restartTimer,
      dismissTimer,
      isModuleEnabled,
      selectedNoteId,
      setSelectedNoteId,
      recordToOpen,
      setRecordToOpen,
      notesInitialTab,
      setNotesInitialTab,
      openDailyNotesArchive,
      selectedProjectId,
      setSelectedProjectId,
      selectedPdfId,
      setSelectedPdfId,
      openPdfInStudio,
      receiptLaunchRequest,
      openReceiptScanner,
      clearReceiptLaunchRequest,
      selectedEventId,
      setSelectedEventId,
      openEventInCalendar,
      canInstallPwa,
      triggerInstallPwa,
      mobileMenuOpen,
      setMobileMenuOpen,
      ringingAlarm,
      triggerAlarmRing,
      dismissRingingAlarm,
      snoozeRingingAlarm,
      notifyUser,
    }),
    [
      ready,
      settings,
      patchSettings,
      logicalToday,
      activeDate,
      activeView,
      setActiveView,
      plannerPeriod,
      openPeriodSpread,
      navHistory.length,
      goBack,
      calendarUiState,
      recentViews,
      devicePrefs,
      patchDevicePrefs,
      presentationMode,
      setPresentationMode,
      layoutAssembly,
      inspectedRecordId,
      activeCustomTabId,
      openCustomTab,
      records,
      allWorkspaceRecords,
      allRecordsIncludingTrash,
      trashedRecords,
      recordsNeedingRepair,
      openConflicts,
      triggerSyncNow,
      storageHealth,
      latestToastsRef,
      pushToast,
      dismissToast,
      undo,
      redo,
      quickCaptureOpen,
      searchOpen,
      paletteOpen,
      zenOpen,
      zenFocusText,
      runningTimers,
      updateTimerState,
      startCountdownTimer,
      toggleTimerPause,
      extendTimer,
      adjustTimer,
      restartTimer,
      dismissTimer,
      isModuleEnabled,
      selectedNoteId,
      recordToOpen,
      notesInitialTab,
      openDailyNotesArchive,
      selectedProjectId,
      selectedPdfId,
      openPdfInStudio,
      receiptLaunchRequest,
      openReceiptScanner,
      clearReceiptLaunchRequest,
      selectedEventId,
      openEventInCalendar,
      canInstallPwa,
      triggerInstallPwa,
      mobileMenuOpen,
      ringingAlarm,
      triggerAlarmRing,
      dismissRingingAlarm,
      snoozeRingingAlarm,
      notifyUser,
    ]
  );

  return <AppContext.Provider value={contextValue}>{children}</AppContext.Provider>;
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ToastProvider>
    <SyncStateProvider>
      <AppCoreProvider>{children}</AppCoreProvider>
    </SyncStateProvider>
  </ToastProvider>
);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function useSyncState(): SyncStateSnapshot {
  const ctx = useContext(SyncStateContext);
  return ctx ?? getSyncState();
}

export function useToasts(): ToastItem[] {
  return useContext(ToastsListContext);
}

/** Prompt 2.4.1A1 (OWNER-FIX-03): notification actions for the notification region. */
export function useToastActions(): ToastActions {
  const actions = useContext(ToastActionsContext);
  if (!actions) throw new Error('useToastActions must be used inside AppProvider');
  return actions;
}
