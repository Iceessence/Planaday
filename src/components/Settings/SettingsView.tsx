import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  Bell,
  ChevronRight,
  Clock,
  Download,
  HardDrive,
  LayoutGrid,
  Music2,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Users,
  Volume2,
} from 'lucide-react';
import { IntegerInput, SearchInput } from '../Common/Fields';
import { SafeInput } from '../Common/SafeTextEditor';
import { ListRow, StateMessage } from '../Common/Mobile';
import { useActionConfirmation } from '../Common/ActionConfirmation';
import { useBackHandler } from '../../core/backNavigation';
import {
  SETTINGS_CATEGORIES,
  SETTINGS_GROUPS,
  buildSettingsHash,
  categoryForTab,
  parseSettingsHash,
  resolveSettingsCategory,
  searchSettingsCategories,
  type SettingsCategoryDef,
  type SettingsCategoryId,
  type SettingsTabId,
} from '../../core/settingsCategories';
import { useApp, useSyncState } from '../../core/AppContext';
import {
  computeGuardedTheme,
  relativeLuminance,
  parseThemePack,
  serializeThemePack,
  THEME_PRESETS,
  type DensityMode,
  type FontPairing,
  type PaperMaterial,
  type ThemeTokens,
} from '../../data/themes';
import {
  exportFullJsonBackup,
  exportFullZipBackup,
  importJsonBackup,
  importZipBackup,
  saveDirectToDiskFolder,
  summarizeBackupContents,
  triggerBrowserDownload,
  type BackupContentsSummary,
} from '../../core/backup';
import { formatByteSize } from '../../core/storageDiagnostics';
import {
  fetchServerStorageInfo,
  describeSyncAddress,
  formatServerTestResult,
  normalizeServerUrl,
  resolveConflict,
  prepareSyncAddressChange,
  resolveSyncAuthenticationBase,
  testServerConnection,
  triggerServerSqliteBackup,
  type ServerStorageInfo,
} from '../../core/sync';
import { compactOutbox, wipeSampleData } from '../../core/repository';
import { applyOnboardingPreset, ONBOARDING_PRESETS } from '../../data/sampleData';
import { audioEngine } from '../../core/audio';
import {
  audioCoordinator,
  type NativeAudioDiagnostics,
  type PlanadayAudioCategory,
} from '../../core/audioCoordinator';
import { db, getOrInitSettings, DEFAULT_AUDIO_ROUTING_PREFS, DEFAULT_MUSIC_CONFIG } from '../../core/db';
import { activateAccount, signOutAccount } from '../../core/accountSession';
import {
  checkNativeExactAlarmStatus,
  detectRuntimePlatform,
  openNativeExactAlarmSettings,
  requestAlarmNotificationPermission,
  sendNativeImmediateNotification,
  syncPushConfigToServer,
} from '../../core/nativeAlarms';
import { PLANADAY_RELEASE } from '../../core/releaseInfo';
import { hasPendingCredentialRotation, rotateDeviceCredential } from '../../core/credentialRotation';
import { DAILY_NOTES_MODES } from '../../core/dailyNotes';
import { ADVANCED_FEATURE_CATALOG, enableSmartHomeNavigation, isSimpleMode, isSmartHomeInNavigation } from '../../core/interfaceMode';
import { presentationPlatform, selectablePresentationModes, shouldRecommendPhoneMode } from '../../core/presentationMode';
import {
  FREE_EDITION_FEATURES,
  getBuildDistributionChannel,
  getEffectivePlanTier,
  isPlayBillingAvailable,
  PLANADAY_PRICING_DRAFT,
  PRO_FEATURE_CATALOG,
  purchasePlayProLifetime,
  restorePlayPurchases,
  verifySignedOwnerLicense,
} from '../../core/entitlements';
import type { AdvancedFeatureKey, AppSettings, DailyNotesMode, InterfaceMode, ItemTitleClickAction, MobileNavLayoutConfig, ModuleCustomizationPrefs, SyncFallbackEndpoint } from '../../core/types';
import { DEFAULT_GPU_CONFIG, DEFAULT_MOBILE_NAV_CONFIG, DEFAULT_MODULE_PREFS, DEFAULT_SYNC_POLICY } from '../../core/db';
import { DEFAULT_MOBILE_PRIMARY_TABS, MOBILE_NAV_LABEL_MAP } from '../Shell/MobileNav';
import { AlarmReliabilityPanel } from './AlarmReliabilityPanel';
import { NotificationCategoriesPanel } from './NotificationCategoriesPanel';
import { AndroidAlarmVolume } from '../Common/AndroidAlarmVolume';
import { AndroidReliabilityPanel } from './AndroidReliabilityPanel';
import { StorageDiagnosticsPanel } from './StorageDiagnosticsPanel';
import { SoftwareUpdatesPanel } from './SoftwareUpdatesPanel';
import { ConnectionManagerPanel } from './ConnectionManagerPanel';
import { RestorePanel } from './RestorePanel';
import { AlarmRecoveryPanel, RecordRepairPanel } from './RecoveryPanels';
import { AuthorizedDevices, type DeviceAction, type DeviceSignIn } from './AuthorizedDevices';
import type { ChimeStyle, FamilyProfile, ModuleId, NavView, OperatingMode, SyncMode } from '../../core/types';

const PAPER_OPTIONS: Array<{ id: PaperMaterial; label: string }> = [
  { id: 'dot-grid-5mm', label: '5mm Dot-Grid' },
  { id: 'warm-cream', label: 'Warm Cream' },
  { id: 'kraft', label: 'Kraft Paper' },
  { id: 'charcoal-dot', label: 'Charcoal Dot-Grid' },
  { id: 'graph', label: 'Graph Grid' },
  { id: 'college-ruled', label: 'College Ruled' },
  { id: 'wide-ruled', label: 'Wide Ruled' },
  { id: 'blank', label: 'Blank Archival' },
];

const QUICK_ACCENTS = ['#a97434', '#4f7a65', '#3b6ea5', '#b5453a', '#6b5ca5', '#c96f53', '#2f7a78', '#b05a84'];

const CHIME_STYLES: Array<{ id: ChimeStyle; label: string }> = [
  { id: 'bell', label: 'Warm Bell (2-tone)' },
  { id: 'soft', label: 'Soft Chime (1-tone)' },
  { id: 'marimba', label: 'Warm Marimba Arpeggio' },
  { id: 'classic_alarm', label: 'Classic Beep Alarm (Loud)' },
  { id: 'woodblock', label: 'Crisp Woodblock' },
  { id: 'bright', label: 'Bright Rising Chime' },
];

const AudioPlayerSettings = React.lazy(() => import('../../modules/music/MusicSoundSettings').then(module => ({ default: module.MusicSoundSettings })));

const MODULE_META: Array<{ id: ModuleId; label: string; group: string; optional?: boolean }> = [
  { id: 'calendar', label: 'Flow Calendar', group: 'Core' },
  { id: 'quick_glance', label: 'Quick Glance Dashboard', group: 'Core' },
  { id: 'task_calendar', label: 'Intelligent Task Calendar', group: 'Core' },
  { id: 'digital_planner', label: 'Physical-Style Digital Planner', group: 'Core' },
  { id: 'reports', label: 'Advanced Reports & Analytics', group: 'Core' },
  { id: 'lab', label: 'Comprehensive Laboratory Management', group: 'Professional Workspace' },
  { id: 'smart_home', label: 'Smart Home (Home Assistant)', group: 'Integrations', optional: true },
  { id: 'music', label: 'Music (Navidrome)', group: 'Integrations', optional: true },
  { id: 'calculator', label: 'Calculator, Lab Math, 2D/3D Graph & Converters', group: 'Create & Math' },
  { id: 'spreadsheets', label: 'Integrated Spreadsheets & Live Data Sheets', group: 'Create & Math' },
  { id: 'presentations', label: 'Presentation Creator & Presenter View', group: 'Create & Math' },
  { id: 'kanban', label: 'Universal Kanban Boards (Live Tasks + Custom)', group: 'Create & Math' },
  { id: 'whiteboard', label: 'Infinite Whiteboard & Visual Canvas', group: 'Create & Math' },
  { id: 'projects', label: 'Creative Projects & Custom Record Builder', group: 'Create & Math' },
  { id: 'game_dev', label: 'Game Development Workspace', group: 'Create & Math' },
  { id: 'book_writing', label: 'Book Writing & Story Continuity Studio', group: 'Create & Math' },
  { id: 'code_studio', label: 'Sandboxed Code Editor & Unit Test Runner', group: 'Create & Math' },
  { id: 'photo_studio', label: 'Camera, Photo Library & Non-Destructive Editor', group: 'Create & Math' },
  { id: 'scanner', label: 'Physical Note Scanner & Handwriting OCR Studio', group: 'Create & Math' },
  { id: 'pdf_studio', label: 'Integrated PDF Reader, Editor & Secure Redaction Studio', group: 'Create & Math' },
  { id: 'files', label: 'Universal Document & File Hub', group: 'Create & Math' },
  { id: 'tasks', label: 'Tasks & Subtasks', group: 'Core' },
  { id: 'chores', label: 'Completion-Based Chores', group: 'Core' },
  { id: 'notes', label: 'Rich Notes & WikiLinks', group: 'Core' },
  { id: 'thoughts', label: 'Thought Inbox', group: 'Core' },
  { id: 'diary', label: 'Diary & Reflection', group: 'Core' },
  { id: 'events', label: 'Birthdays & Countdowns', group: 'Core' },
  { id: 'time', label: 'Time Suite (Clock/Timers/Alarms)', group: 'Core' },
  { id: 'kitchen', label: 'Kitchen OS (Recipes/Pantry/Meals)', group: 'Core' },
  { id: 'goals', label: 'Goals & Milestones', group: 'Optional Life-OS', optional: true },
  { id: 'habits', label: 'Habits & Routines', group: 'Optional Life-OS', optional: true },
  { id: 'household', label: 'Household & Effort Fairness', group: 'Optional Life-OS', optional: true },
  { id: 'health', label: 'Health, Medication & Fitness', group: 'Optional Life-OS', optional: true },
  { id: 'finance', label: 'Personal Finance, Bills & Warranties', group: 'Optional Life-OS', optional: true },
  { id: 'learning', label: 'Spaced Review & Learning', group: 'Optional Life-OS', optional: true },
  { id: 'media', label: 'Media Shelf & Hobby Projects', group: 'Optional Life-OS', optional: true },
  { id: 'travel', label: 'Travel, Packing & Party Hosting', group: 'Optional Life-OS', optional: true },
  { id: 'people', label: 'People, Keep-in-Touch & Gifts', group: 'Optional Life-OS', optional: true },
  { id: 'home_assets', label: 'Home Assets, Vehicles, Pets, Plants & Storage', group: 'Optional Life-OS', optional: true },
  { id: 'ai', label: 'Optional Local / BYOK AI Assistant', group: 'Optional Life-OS', optional: true },
];

/** Keep slider drag events local; persist once when the gesture ends. */
function CommitRange({ value, onCommit, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value);
  const pending = useRef<number | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  useEffect(() => { if (pending.current === null) setDraft(value); }, [value]);
  const flush = () => { if (pending.current !== null) { const next = pending.current; pending.current = null; commitRef.current(next); } };
  useEffect(() => () => { if (pending.current !== null) { const next = pending.current; pending.current = null; commitRef.current(next); } }, []);
  return <span className="dp-row" style={{ gap: 6, flex: 1 }}><input {...props} type="range" value={draft} onChange={(e) => { const next = Number(e.currentTarget.value); pending.current = next; setDraft(next); }} onPointerUp={flush} onPointerCancel={flush} onKeyUp={flush} onBlur={flush} /><output className="dp-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>{draft}</output></span>;
}

// Prompt 2.0 (KI-114-2): a conflict row may hold a damaged copy from another device; show it without assuming shape.
const conflictText = (value: unknown): string => (typeof value === 'string' ? value : '');
function conflictPayloadPreview(record: unknown): string {
  const payload = record && typeof record === 'object' ? (record as { payload?: unknown }).payload : undefined;
  try {
    return (JSON.stringify(payload ?? null, null, 2) ?? 'null').slice(0, 400);
  } catch {
    return '(this copy could not be shown)';
  }
}

/** Prompt 2.4 (UX-24-D1): inside the Settings Center, SettingsView shows one tab's content without its own navigation. */
export interface SettingsViewProps {
  embedded?: { tab: SettingsTabId; anchorId?: string };
}

export const SettingsView: React.FC<SettingsViewProps> = ({ embedded }) => {
  const askToConfirm = useActionConfirmation();
  const syncState = useSyncState();
  const {
    settings,
    patchSettings,
    presentationMode,
    setPresentationMode,
    devicePrefs,
    patchDevicePrefs,
    triggerSyncNow,
    openConflicts,
    storageHealth,
    pushToast,
    logicalToday,
    openCustomTab,
    setActiveView,
    updateTimerState,
    ringingAlarm,
    records,
  } = useApp();
  const updateAlarmPayloads = useMemo(() => records
    .filter((r) => r.type === 'alarm' && r.status === 'active' && (r.payload as { enabled?: boolean }).enabled !== false)
    .map((r) => r.payload as Record<string, unknown>), [records]);

  const isPhone = !embedded && presentationMode === 'phone';
  const initialTarget = useMemo(() => {
    if (embedded) return null;
    try {
      const pending = window.sessionStorage?.getItem('planaday.pending-settings-tab');
      if (pending) {
        window.sessionStorage.removeItem('planaday.pending-settings-tab');
        const resolved = resolveSettingsCategory(pending);
        if (resolved) return resolved;
      }
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      const fromHash = parseSettingsHash(window.location.hash);
      if (fromHash.category) return fromHash.category;
    }
    return null;
  }, []);

  const [ownTab, setTab] = useState<SettingsTabId>(() => initialTarget?.tab ?? 'theme');
  const tab = embedded ? embedded.tab : ownTab;
  const [activeCategoryId, setActiveCategoryId] = useState<SettingsCategoryId | null>(() =>
    initialTarget ? initialTarget.id : (isPhone ? null : 'appearance')
  );
  const explicitCategoryRef = useRef<boolean>(Boolean(initialTarget));
  const [settingsSearch, setSettingsSearch] = useState('');
  const pendingAnchorRef = useRef<string | null>(embedded?.anchorId ?? initialTarget?.anchorId ?? null);
  const embeddedAnchor = embedded?.anchorId;
  useEffect(() => { if (embeddedAnchor) pendingAnchorRef.current = embeddedAnchor; }, [embeddedAnchor]);

  useEffect(() => {
    if (isPhone && !explicitCategoryRef.current && activeCategoryId !== null) {
      setActiveCategoryId(null);
    }
  }, [isPhone, activeCategoryId]);

  const setHashSafely = useCallback((nextHash: string) => {
    if (typeof window === 'undefined') return;
    try {
      if (window.location.hash !== nextHash) {
        window.history?.replaceState?.(null, '', nextHash);
      }
    } catch {
      // ignore opaque origins
    }
  }, []);

  const openCategory = useCallback((category: SettingsCategoryDef, opts?: { updateHash?: boolean }) => {
    explicitCategoryRef.current = true;
    setTab(category.tab);
    setActiveCategoryId(category.id);
    pendingAnchorRef.current = category.anchorId ?? null;
    if (opts?.updateHash !== false) setHashSafely(buildSettingsHash(category.id));
  }, [setHashSafely]);

  const closePhoneCategory = useCallback(() => {
    explicitCategoryRef.current = false;
    setActiveCategoryId(null);
    pendingAnchorRef.current = null;
    setHashSafely(buildSettingsHash(null));
  }, [setHashSafely]);

  useEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor) return;
    pendingAnchorRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      document.getElementById(anchor)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [tab, activeCategoryId, embeddedAnchor]);

  useBackHandler(
    isPhone && activeCategoryId !== null,
    'detail',
    () => {
      if (!isPhone || activeCategoryId === null) return false;
      closePhoneCategory();
      return true;
    },
  );

  useEffect(() => {
    if (embedded) return undefined;
    const onSwitchTab = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      const resolved = resolveSettingsCategory(detail);
      if (resolved) openCategory(resolved);
    };
    const onHashChange = () => {
      const parsed = parseSettingsHash(window.location.hash);
      if (!parsed.isSettings) return;
      if (parsed.category) {
        openCategory(parsed.category, { updateHash: false });
      } else if (isPhone) {
        setActiveCategoryId(null);
      }
    };
    window.addEventListener('planaday:open-settings-tab', onSwitchTab);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('planaday:open-settings-tab', onSwitchTab);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [embedded, isPhone, openCategory]);

  const matchedCategories = useMemo(() => searchSettingsCategories(settingsSearch), [settingsSearch]);
  const activeCategory = useMemo(
    () => (activeCategoryId ? SETTINGS_CATEGORIES.find((c) => c.id === activeCategoryId) ?? categoryForTab(tab) : null),
    [activeCategoryId, tab],
  );
  const showDetailContent = Boolean(embedded) || !isPhone || activeCategoryId !== null;

  const categoryIcon = (id: SettingsCategoryId): React.ReactNode => {
    switch (id) {
      case 'appearance': return <Palette size={18} />;
      case 'notifications': return <Bell size={18} />;
      case 'music': return <Music2 size={18} />;
      case 'accounts': return <Users size={18} />;
      case 'modules': return <LayoutGrid size={18} />;
      case 'connections': return <RefreshCw size={18} />;
      case 'integrations': return <Plug size={18} />;
      case 'sync': return <HardDrive size={18} />;
      case 'security': return <Shield size={18} />;
      case 'diagnostics': return <Activity size={18} />;
      case 'backups': return <Download size={18} />;
      case 'schedule': return <Clock size={18} />;
      case 'updates': return <Sparkles size={18} />;
      case 'plan': return <Award size={18} />;
    }
  };
  const [ownerLicenseInput, setOwnerLicenseInput] = useState('');
  const [licenseStatusMsg, setLicenseStatusMsg] = useState('');
  const [billingBusy, setBillingBusy] = useState(false);
  const [exactAlarmStatus, setExactAlarmStatus] = useState<'granted' | 'denied' | 'unsupported'>('unsupported');
  const [addMobileTabKey, setAddMobileTabKey] = useState<string>('today');
  const [dragMobileIdx, setDragMobileIdx] = useState<number | null>(null);

  useEffect(() => {
    if (tab !== 'notifications') return;
    void checkNativeExactAlarmStatus().then(setExactAlarmStatus);
  }, [tab]);
  const [newWsName, setNewWsName] = useState('');
  const [newProfName, setNewProfName] = useState('');
  const [newProfEmoji, setNewProfEmoji] = useState('😊');
  const [newProfColor, setNewProfColor] = useState('#4f7a65');
  const [newProfRole, setNewProfRole] = useState<FamilyProfile['role']>('member');
  const [newCatName, setNewCatName] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState('🏷️');
  const [newCatColor, setNewCatColor] = useState('#3b6ea5');
  const [newTabName, setNewTabName] = useState('');
  const [newTabEmoji, setNewTabEmoji] = useState('✨');
  const [newTabColor, setNewTabColor] = useState('#a97434');
  const [syncPrimaryDraft, setSyncPrimaryDraft] = useState(settings.syncServerUrl || '');
  const [syncFallbackDraft, setSyncFallbackDraft] = useState(settings.syncFallbackUrl || '');
  const [syncExtraDrafts, setSyncExtraDrafts] = useState<SyncFallbackEndpoint[]>(settings.syncFallbackEndpoints ?? []);
  const [syncTestOutput, setSyncTestOutput] = useState('');
  const [syncTesting, setSyncTesting] = useState(false);
  const syncLock = useRef(false);
  const authLock = useRef(false);
  const backupLock = useRef(false);
  const [localBackupBusy, setLocalBackupBusy] = useState(false);
  const [moduleQuery, setModuleQuery] = useState('');
  const [serverStorage, setServerStorage] = useState<ServerStorageInfo | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<Record<string, unknown> | null>(null);
  const [gpuBenchmark, setGpuBenchmark] = useState<Record<string, unknown> | null>(null);
  const [gpuBusy, setGpuBusy] = useState(false);

  // Server Security & Device Pairing state (PD-004 / PF-04)
  const [authStatus, setAuthStatus] = useState<{
    authEnabled: boolean;
    ownerInitialized: boolean;
    setupCodeRequired?: boolean;
    version?: string;
    revision?: string;
    syncProtocolVersion?: number;
    authenticated: boolean;
    principal?: { tokenId: string; deviceId: string; label: string; role: string } | null;
  } | null>(null);
  const [authPassphrase, setAuthPassphrase] = useState('');
  const [authSetupCode, setAuthSetupCode] = useState('');
  const [setupOwnerName, setSetupOwnerName] = useState('');
  const [pushCheck, setPushCheck] = useState<{
    destination: string; lastAttempt: string | null; lastSuccess: string | null;
    lastFailure: string | null; failureReason: string | null; retryStatus: string; attempts: number;
  } | null>(null);
  const [pushCheckMessage, setPushCheckMessage] = useState('');
  const [pushCheckBusy, setPushCheckBusy] = useState(false);
  const [authDeviceLabel, setAuthDeviceLabel] = useState('My Device');
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [generatedPairCode, setGeneratedPairCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [deviceList, setDeviceList] = useState<{
    devices: DeviceSignIn[]; canRemove: boolean; canRename: boolean; serverId?: string; savedBase: string; ownerTokenId: string;
    authToken: AppSettings['syncAuthToken'];
  } | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [rotationPending, setRotationPending] = useState(false);
  const [rotationMessage, setRotationMessage] = useState('');
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void hasPendingCredentialRotation(db).then(value => { if (active) setRotationPending(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [settings.syncAuthToken, authBusy]);

  async function replaceDeviceSignIn() {
    if (authLock.current || syncLock.current) return;
    authLock.current = true;
    setAuthBusy(true);
    setRotationMessage('');
    try {
      await rotateDeviceCredential(db);
      const saved = await getOrInitSettings();
      setRotationMessage('This device’s old sign-in can no longer connect. Your planner data and other devices were kept.');
      await refreshAuthStatus(saved.syncAuthToken);
      await triggerSyncNow();
    } catch (error) {
      setRotationMessage(error instanceof Error && error.name !== 'TypeError' && error.name !== 'TimeoutError' && error.name !== 'SyntaxError'
        ? error.message : 'The connection was interrupted. Retry to resume the replacement from protected storage.');
    } finally {
      authLock.current = false;
      setAuthBusy(false);
    }
  }

  // Auth requests must use the saved server, never an untested address draft.
  const savedBase = normalizeServerUrl(settings.syncServerUrl || '');
  const activeSyncBase = () => resolveSyncAuthenticationBase(settings);
  const authRequest = useRef<AbortController | null>(null);
  const authScope = useRef({ base: savedBase, settings });
  authScope.current = { base: savedBase, settings };
  useEffect(() => {
    setPushCheck(null);
    setPushCheckMessage('');
    setAuthSetupCode('');
    setSetupOwnerName('');
  }, [savedBase, settings.syncAuthToken]);

  async function checkPushDelivery(sendTest: boolean) {
    if (pushCheckBusy) return;
    setPushCheckBusy(true);
    setPushCheckMessage('');
    const scope = authScope.current;
    const current = () => authScope.current.base === scope.base && authScope.current.settings.syncAuthToken === scope.settings.syncAuthToken;
    try {
      if (!scope.settings.syncAuthToken) throw new Error('Sign in as the server owner to see notification diagnostics.');
      const base = await resolveSyncAuthenticationBase(scope.settings);
      if (!current()) return;
      const init: RequestInit = {
        redirect: 'error', headers: { Authorization: `Bearer ${scope.settings.syncAuthToken}` },
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(16000) : undefined,
      };
      if (sendTest) {
        const response = await fetch(`${base}/api/push-config/test`, { ...init, method: 'POST' });
        const result = await response.json() as { ok?: boolean; error?: string };
        if (!current()) return;
        setPushCheckMessage(response.ok && result.ok ? 'Notification service accepted the test.' : result.error || 'Test delivery failed.');
      }
      const res = await fetch(`${base}/api/push-config/diagnostics`, init);
      if (!res.ok) throw new Error(res.status === 403 ? 'Sign in as the server owner to see notification diagnostics.' : 'Server notification diagnostics are unavailable.');
      const result = await res.json();
      if (current()) setPushCheck(result);
    } catch (error) {
      if (current()) setPushCheckMessage(error instanceof Error && error.name !== 'TypeError' ? error.message : 'Server notification diagnostics are unavailable.');
    } finally {
      setPushCheckBusy(false);
    }
  }
  const refreshAuthStatus = useCallback(async (tokenOverride?: string) => {
    authRequest.current?.abort();
    const controller = new AbortController(); authRequest.current = controller;
    const scope = authScope.current;
    const token = tokenOverride ?? scope.settings.syncAuthToken;
    const headers: Record<string, string> = {};
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const current = () => authRequest.current === controller && authScope.current.base === scope.base &&
      authScope.current.settings.signedInServerId === scope.settings.signedInServerId;
    try {
      // Independent Prompt 1.10 review: the token goes only to an address that proved it holds this sign-in. When no
      // address accepts the token (revoked or replaced), read the status without it so the sign-in form still appears.
      let base: string;
      try {
        base = await resolveSyncAuthenticationBase({ ...scope.settings, syncAuthToken: token ?? '' });
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch (err) {
        if (!token) throw err;
        base = await resolveSyncAuthenticationBase({ ...scope.settings, syncAuthToken: '' });
      }
      if (!current()) return;
      const res = await fetch(`${base}/api/auth/status`, { headers, signal: controller.signal, redirect: 'error' });
      if (!res.ok) throw new Error('Auth status unavailable');
      const data = await res.json();
      if (typeof data.version !== 'string') {
        const legacyHealth = await testServerConnection(base);
        if (legacyHealth.ok && (!data.serverId || legacyHealth.serverId === data.serverId)) {
          data.version = legacyHealth.version;
          data.revision = legacyHealth.revision;
          data.syncProtocolVersion = legacyHealth.syncProtocolVersion;
        }
      }
      if (!current()) return;
      setAuthStatus(data);
      if (data.authenticated && data.principal?.role === 'owner') {
        const dRes = await fetch(`${base}/api/auth/devices`, { headers, signal: controller.signal, redirect: 'error' });
        if (dRes.ok) {
          const dJson = await dRes.json();
          if (!current()) return;
          if (Array.isArray(dJson.devices)) {
            setDeviceList({ devices: dJson.devices, canRemove: dJson.canRemoveDevices === true, canRename: dJson.canRenameDevices === true,
              serverId: typeof data.serverId === 'string' ? data.serverId : undefined,
              savedBase: scope.base, ownerTokenId: data.principal.tokenId, authToken: token });
            return;
          }
        }
      }
      if (current()) setDeviceList(null);
    } catch {
      if (current()) { setAuthStatus(null); setDeviceList(null); }
    } finally { window.clearTimeout(timeout); }
  }, []);
  useEffect(() => {
    if (tab !== 'sync' && tab !== 'updates') return;
    setAuthStatus(null); setDeviceList(null); setGeneratedPairCode(null);
    void refreshAuthStatus();
    return () => { authRequest.current?.abort(); authRequest.current = null; };
  }, [tab, savedBase, settings.syncFallbackUrl, settings.syncFallbackEndpoints, settings.syncAuthToken,
    settings.signedInServerId, settings.lastSyncServerId, syncState.activeServerUrl, refreshAuthStatus]);
  const changeDevice = async (action: DeviceAction, device: DeviceSignIn, label?: string): Promise<boolean> => {
    if (authLock.current || syncLock.current || !deviceList || deviceList.savedBase !== savedBase ||
        deviceList.authToken !== settings.syncAuthToken || deviceList.ownerTokenId !== authStatus?.principal?.tokenId ||
        (action === 'remove' && !deviceList.canRemove) || (action === 'rename' && !deviceList.canRename)) return false;
    authLock.current = true; setAuthBusy(true);
    try {
      const scope = authScope.current;
      const base = await resolveSyncAuthenticationBase({
        ...scope.settings,
        signedInServerId: deviceList.serverId ?? scope.settings.signedInServerId,
      });
      const latest = authScope.current;
      if (latest.base !== scope.base || latest.settings.syncAuthToken !== deviceList.authToken ||
          latest.settings.signedInServerId !== scope.settings.signedInServerId ||
          latest.settings.lastSyncServerId !== scope.settings.lastSyncServerId) return false;
      const path = {
        revoke: '/api/auth/revoke', remove: '/api/auth/devices/remove', rename: '/api/auth/devices/rename',
      }[action];
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        redirect: 'error',
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12000) : undefined,
        headers: {
          'Content-Type': 'application/json',
          ...(settings.syncAuthToken ? { Authorization: `Bearer ${settings.syncAuthToken}` } : {}),
        },
        body: JSON.stringify({ tokenId: device.tokenId, label }),
      });
      const result = await res.json();
      if (!res.ok || !result.ok) {
        pushToast(result.error || 'Could not update this device sign-in.', { tone: 'warn' });
        return false;
      }
      pushToast({ revoke: 'Device access revoked.', remove: 'Device sign-in removed.', rename: 'Device renamed.' }[action]);
      await refreshAuthStatus();
      return true;
    } catch {
      pushToast('Could not reach the server. Refresh Auth to verify the device list.', { tone: 'warn' });
      return false;
    } finally {
      authLock.current = false; setAuthBusy(false);
    }
  };
  useEffect(() => {
    if (tab !== 'sync') return;
    let cancelled = false, pending = false;
    setServerStorage(null);
    const refresh = async () => {
      if (cancelled || pending || document.hidden) return;
      pending = true;
      try { const info = await fetchServerStorageInfo(); if (!cancelled) setServerStorage(info); }
      catch { if (!cancelled) setServerStorage(null); }
      finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [tab, settings.syncServerUrl, settings.syncFallbackUrl, settings.syncFallbackEndpoints, settings.syncAuthToken]);
  // Reflect saved addresses changed in the top bar without overwriting ongoing edits on unrelated renders.
  useEffect(() => { setSyncPrimaryDraft(settings.syncServerUrl || ''); }, [settings.syncServerUrl]);
  useEffect(() => { setSyncFallbackDraft(settings.syncFallbackUrl || ''); }, [settings.syncFallbackUrl]);
  useEffect(() => { setSyncExtraDrafts(settings.syncFallbackEndpoints ?? []); }, [settings.syncFallbackEndpoints]);
  const editSyncAlternate = (index: number, patch: Partial<SyncFallbackEndpoint>) => {
    setSyncExtraDrafts(current => current.map((endpoint, i) => i === index ? { ...endpoint, ...patch } : endpoint));
  };
  const moveSyncAlternate = (index: number, offset: number) => {
    setSyncExtraDrafts(current => {
      const next = [...current];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  };
  const runLocalBackup = async (action: () => Promise<void>) => {
    if (backupLock.current) return;
    backupLock.current = true; setLocalBackupBusy(true);
    try { await action(); }
    catch (err) { pushToast(err instanceof Error ? err.message : 'Backup operation failed.', { tone: 'warn' }); }
    finally { backupLock.current = false; setLocalBackupBusy(false); }
  };
  const visibleModules = useMemo(() => {
    const words = moduleQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return MODULE_META.filter((m) => words.every((w) => `${m.label} ${m.group} ${m.id}`.toLowerCase().includes(w)));
  }, [moduleQuery]);

  const importPreferencesRef = useRef<HTMLInputElement | null>(null);
  const importThemeRef = useRef<HTMLInputElement | null>(null);

  const guarded = useMemo(() => tab === 'theme' ? computeGuardedTheme(settings.customTokens, settings.contrastLevel === 'AAA' ? 7.0 : 4.5) : null, [tab, settings.customTokens, settings.contrastLevel]);
  const runtimeInfo = useMemo(() => detectRuntimePlatform(), []);
  const [audioDiag, setAudioDiag] = useState<NativeAudioDiagnostics | null>(null);
  const [testingAudioCat, setTestingAudioCat] = useState<string>('');
  const [exportSummary, setExportSummary] = useState<BackupContentsSummary | null>(null);
  useEffect(() => {
    if (tab !== 'export') return;
    let active = true;
    void summarizeBackupContents().then((summary) => {
      if (active) setExportSummary(summary);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [tab, records.length]);
  const np = settings.notificationPrefs;

  const updateNotif = (patch: Partial<typeof np>) => {
    void patchSettings({ notificationPrefs: { ...np, ...patch } });
  };

  const updateToken = (key: keyof ThemeTokens, value: string) => {
    const customTokens = { ...settings.customTokens, [key]: value };
    void patchSettings(key === 'paper'
      ? { customTokens, colorScheme: relativeLuminance(customTokens.paper) < 0.25 ? 'dark' : 'light' }
      : { customTokens });
  };

  // Settings-only import. Full restores go through RestorePanel (preview, categories, report, undo).
  const handleBackupImport = async (file: File, preferencesOnly = true) => {
    try {
      if (/\.zip$/i.test(file.name)) await importZipBackup(file, { preferencesOnly });
      else await importJsonBackup(await file.text(), { preferencesOnly });
      pushToast('Restored appearance, navigation, and planner preferences.');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Backup import failed', { tone: 'danger' });
    }
  };

  const handleThemeImport = async (file: File) => {
    try {
      const txt = await file.text();
      const pack = parseThemePack(txt);
      await patchSettings({
        customTokens: pack.tokens,
        colorScheme: relativeLuminance(pack.tokens.paper) < 0.25 ? 'dark' : 'light',
        paperMaterial: pack.paper ?? settings.paperMaterial,
      });
      pushToast(`Applied theme pack "${pack.name}"`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Invalid .dmtheme file', { tone: 'danger' });
    }
  };

  return (
    <div className={embedded ? 'dp-settings-embedded dp-stack' : 'dp-paper-sheet'} data-paper={embedded ? undefined : settings.paperMaterial} style={embedded ? { gap: 12 } : { padding: isPhone ? 'var(--dp-space-3)' : 'var(--dp-space-5)' }}>
      {embedded ? null : isPhone ? (
        activeCategoryId === null ? (
          <div className="dp-stack" style={{ gap: 12 }} data-testid="settings-phone-root">
            <div>
              <h2 style={{ margin: 0 }}>Settings</h2>
              <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                Appearance, notifications, music, accounts, connections, security, recovery, backups &amp; updates.
              </p>
            </div>
            <SearchInput
              label="Search settings"
              hideLabel
              placeholder="Search updates, backups, alarms, security…"
              value={settingsSearch}
              onChange={setSettingsSearch}
            />
            {settingsSearch.trim() ? (
              matchedCategories.length === 0 ? (
                <StateMessage
                  kind="empty"
                  title="No matching settings"
                  detail={`No settings section matched "${settingsSearch.trim()}".`}
                  action={
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSettingsSearch('')}>
                      Clear Search
                    </button>
                  }
                />
              ) : (
                <div className="dp-card dp-stack" style={{ padding: 6, gap: 2 }}>
                  {matchedCategories.map((cat) => (
                    <ListRow
                      key={cat.id}
                      leading={categoryIcon(cat.id)}
                      title={cat.title}
                      subtitle={cat.description}
                      trailing={<ChevronRight size={18} aria-hidden="true" />}
                      onOpen={() => openCategory(cat)}
                      openLabel={`Open ${cat.title}`}
                    />
                  ))}
                </div>
              )
            ) : (
              SETTINGS_GROUPS.map((group) => (
                <section key={group.id} className="dp-stack" style={{ gap: 6 }} aria-label={group.title}>
                  <h3 className="dp-muted" style={{ margin: '4px 4px 0', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {group.title}
                  </h3>
                  <div className="dp-card dp-stack" style={{ padding: 6, gap: 2 }}>
                    {SETTINGS_CATEGORIES.filter((c) => c.group === group.id).map((cat) => (
                      <ListRow
                        key={cat.id}
                        leading={categoryIcon(cat.id)}
                        title={cat.title}
                        subtitle={cat.description}
                        trailing={<ChevronRight size={18} aria-hidden="true" />}
                        onOpen={() => openCategory(cat)}
                        openLabel={`Open ${cat.title}`}
                      />
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        ) : (
          <div className="dp-settings-subhead" data-testid="settings-phone-detail">
            <button
              type="button"
              className="dp-btn dp-btn-sm"
              aria-label="Back to Settings"
              onClick={closePhoneCategory}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Settings
            </button>
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>{activeCategory?.title ?? 'Settings'}</h2>
              <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{buildSettingsHash(activeCategory?.id ?? null)}</div>
            </div>
          </div>
        )
      ) : (
        <div className="dp-stack" style={{ marginBottom: 16, gap: 10 }}>
          <div className="dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2>Settings, Notifications, Family Profiles &amp; Personalization</h2>
              <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
                Local IndexedDB + blob storage (subject to device quota) · Automatic OKLCH contrast guard
              </p>
            </div>
            <div style={{ minWidth: 240, maxWidth: 320, flex: '1 1 240px' }}>
              <SearchInput
                label="Search settings"
                hideLabel
                placeholder="Search settings, backups, security…"
                value={settingsSearch}
                onChange={setSettingsSearch}
              />
            </div>
          </div>
          {settingsSearch.trim() ? (
            <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }} role="region" aria-label="Settings search results">
              {matchedCategories.length === 0 ? (
                <div className="dp-between" style={{ gap: 8 }}>
                  <span className="dp-muted">No settings matched &ldquo;{settingsSearch.trim()}&rdquo;.</span>
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setSettingsSearch('')}>Clear</button>
                </div>
              ) : (
                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {matchedCategories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className={`dp-btn dp-btn-sm ${activeCategoryId === cat.id ? 'dp-btn-primary' : ''}`}
                      onClick={() => openCategory(cat)}
                    >
                      {cat.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="dp-row" style={{ gap: 5, flexWrap: 'wrap' }}>
              {(
                [
                  ['theme', 'Theme & Style'],
                  ['notifications', 'Notifications & Sound'],
                  ['profiles', 'Family Profiles'],
                  ['modules', 'Tabs & Modules'],
                  ['integrations', 'Integrations'],
                  ['music', 'Music'],
                  ['connections', 'Connections & Failover'],
                  ['sync', '3-Mode Sync & Storage'],
                  ['schedule', 'Clock & Rollover'],
                  ['plan', 'Plan & Licensing'],
                  ['export', 'Backup & Export'],
                  ['updates', 'Software Updates'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`dp-btn dp-btn-sm ${tab === id ? 'dp-btn-primary' : ''}`}
                  aria-pressed={tab === id}
                  onClick={() => openCategory(categoryForTab(id))}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showDetailContent && tab === 'updates' && (
        <SoftwareUpdatesPanel
          serverVersion={authStatus?.version ?? null}
          simpleMode={isSimpleMode(settings)}
          lastBackupAt={devicePrefs.lastLocalBackupAt ?? null}
          backupBusy={localBackupBusy}
          onCreateBackup={() => runLocalBackup(async () => {
            const zip = await exportFullZipBackup();
            triggerBrowserDownload(zip, `planaday-full-backup-${logicalToday}.zip`, 'application/zip');
            await patchDevicePrefs({ lastLocalBackupAt: new Date().toISOString(), lastLocalBackupFormat: 'zip' });
            pushToast('Downloaded full ZIP backup (records + blobs).');
          })}
          runningTimers={updateTimerState?.running ?? 0}
          alarmRinging={!!ringingAlarm}
          alarmPayloads={updateAlarmPayloads}
          pendingSyncCount={syncState.pendingCount}
        />
      )}

      {/* --- TAB: NOTIFICATIONS, VOLUME, LEAD TIMES & CHIME STYLES --- */}
      {showDetailContent && tab === 'connections' && <ConnectionManagerPanel />}
      {showDetailContent && tab === 'music' && <React.Suspense fallback={<p className="dp-muted">Loading music settings…</p>}>
        <AudioPlayerSettings musicCfg={{ ...DEFAULT_MUSIC_CONFIG, ...settings.musicConfig }}
          onPatch={patch => void patchSettings({ musicConfig: { ...DEFAULT_MUSIC_CONFIG, ...settings.musicConfig, ...patch } })} />
      </React.Suspense>}

      {showDetailContent && tab === 'integrations' && (
        <div className="dp-stack">
          <div className="dp-card dp-between" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h3 style={{ margin: 0 }}>Unified Connection Manager &amp; Automatic Failover</h3>
              <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                Manage LAN, Tailscale, MagicDNS, and HTTPS endpoints for Planaday Sync, Navidrome, Home Assistant, Ollama/AI, GPU OCR, and notifications from one place.
              </p>
            </div>
            <button type="button" className="dp-btn dp-btn-primary" onClick={() => openCategory(categoryForTab('connections'))}>
              Open Connection Manager
            </button>
          </div>
          <div className="dp-card dp-stack">
          <h3>Smart Home (Home Assistant)</h3>
          <p className="dp-muted">Open Smart Home to manage your connection, dashboards, and pinned devices.</p>
          <div className="dp-row">
            <button type="button" className="dp-btn dp-btn-primary" onClick={() => setActiveView('smart_home')}>
              Open Smart Home
            </button>
            <button type="button" className="dp-btn" disabled={isSmartHomeInNavigation(settings)}
              onClick={() => void patchSettings(enableSmartHomeNavigation(settings)).catch(() => pushToast('Could not save Smart Home navigation.', { tone: 'warn' }))}>
              Show Smart Home in navigation
            </button>
          </div>
          </div>
        </div>
      )}

      {showDetailContent && tab === 'notifications' && (
        <div className="dp-stack">
          <AndroidReliabilityPanel />
          <AlarmReliabilityPanel />
          <NotificationCategoriesPanel
            settings={settings}
            onPatchSettings={patchSettings}
            pushToast={pushToast}
          />
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <div className="dp-between">
              <h4><Bell size={16} /> Master Notification &amp; Sound Controls</h4>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  onClick={async () => {
                    const ok = await requestAlarmNotificationPermission();
                    const exact = await checkNativeExactAlarmStatus();
                    setExactAlarmStatus(exact);
                    pushToast(
                      ok
                        ? exact === 'denied'
                          ? 'OS Notifications enabled! Tap "Allow Exact Alarms" next for locked-screen precision.'
                          : 'OS Notifications enabled!'
                        : 'Notification permission denied — check Android App Info → Notifications.'
                    );
                  }}
                >
                  Enable OS / Lock-Screen Notifications
                </button>
                {detectRuntimePlatform().platform === 'capacitor-native' && exactAlarmStatus !== 'unsupported' && (
                  <button
                    type="button"
                    className={`dp-btn dp-btn-sm ${exactAlarmStatus === 'granted' ? '' : 'dp-btn-primary'}`}
                    onClick={async () => {
                      const next = await openNativeExactAlarmSettings();
                      setExactAlarmStatus(next);
                      pushToast(
                        next === 'granted'
                          ? 'Exact Alarms enabled for locked-screen alerts!'
                          : 'Opened Android Alarms & Reminders setting — toggle Planaday ON.'
                      );
                    }}
                  >
                    {exactAlarmStatus === 'granted' ? 'Exact Alarms ✓' : 'Allow Exact Alarms'}
                  </button>
                )}
              </div>
            </div>

            <div className="dp-row" style={{ gap: 16 }}>
              <label className="dp-row" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={np.enabled && settings.notificationsEnabled}
                  onChange={(e) => {
                    void patchSettings({
                      notificationsEnabled: e.target.checked,
                      notificationPrefs: { ...np, enabled: e.target.checked },
                    });
                  }}
                />
                <strong>Enable All Alerts</strong>
              </label>
              <label className="dp-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={np.soundEnabled} onChange={(e) => updateNotif({ soundEnabled: e.target.checked })} />
                <span>Play Sound Chime</span>
              </label>
              <label className="dp-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={np.osPushEnabled} onChange={(e) => updateNotif({ osPushEnabled: e.target.checked })} />
                <span>Show OS / System Banner</span>
              </label>
              <label className="dp-row" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={np.vibrateEnabled !== false} onChange={(e) => updateNotif({ vibrateEnabled: e.target.checked })} />
                <span>Vibrate on Phone</span>
              </label>
            </div>

            {/* Quiet Hours + Live Test Notification */}
            <div className="dp-card dp-between" style={{ padding: 10, background: 'var(--dp-surface-2)', flexWrap: 'wrap', gap: 8 }}>
              <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap', fontSize: '0.84rem' }}>
                <label className="dp-row" style={{ cursor: 'pointer', gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(np.quietHoursEnabled)}
                    onChange={(e) => updateNotif({ quietHoursEnabled: e.target.checked })}
                  />
                  <strong>🌙 Quiet Hours (silences non-alarm alerts):</strong>
                </label>
                <input
                  type="time"
                  aria-label="Quiet hours start"
                  className="dp-input"
                  style={{ width: 118 }}
                  value={np.quietHoursStart || '22:00'}
                  onChange={(e) => updateNotif({ quietHoursStart: e.target.value })}
                />
                <span className="dp-muted">to</span>
                <input
                  type="time"
                  aria-label="Quiet hours end"
                  className="dp-input"
                  style={{ width: 118 }}
                  value={np.quietHoursEnd || '07:00'}
                  onChange={(e) => updateNotif({ quietHoursEnd: e.target.value })}
                />
              </div>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    if (np.soundEnabled && np.volume > 0) audioEngine.playChime(np.chimeStyle, np.volume / 100);
                    const isNative = detectRuntimePlatform().platform === 'capacitor-native';
                    if (isNative) {
                      const ok = await requestAlarmNotificationPermission();
                      if (!ok) {
                        pushToast('Android notification permission is off — enable Notifications in App Info.', { tone: 'warn' });
                        return;
                      }
                      const sent = await sendNativeImmediateNotification(
                        'Planaday Test Alert',
                        'Android OS notifications and sound are working on this phone!',
                        0
                      );
                      pushToast(
                        sent
                          ? '🔔 Native Android notification sent! Pull down your notification bar.'
                          : 'Could not schedule native Android notification — check App Info → Notifications.',
                        { tone: sent ? 'info' : 'warn' }
                      );
                      return;
                    }
                    if (np.osPushEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                      try {
                        new Notification('Planaday Test Alert', { body: 'Notifications and sound are working on this device!' });
                      } catch {
                        // fallback toast below
                      }
                    }
                    pushToast(
                      np.soundEnabled
                        ? '🔔 Test notification fired! (Check OS banner & volume)'
                        : '🔔 Test notification fired (sound chime is muted in settings).'
                    );
                  }}
                >
                  🔔 Send Test Notification
                </button>
                {detectRuntimePlatform().platform === 'capacitor-native' && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const ok = await requestAlarmNotificationPermission();
                      if (!ok) {
                        pushToast('Enable Android notification permission first.', { tone: 'warn' });
                        return;
                      }
                      const sent = await sendNativeImmediateNotification(
                        'Planaday Lock-Screen Test',
                        'Locked-screen background notifications are working!',
                        5000
                      );
                      pushToast(
                        sent
                          ? '🔒 Lock your screen now — test alert will arrive in 5 seconds!'
                          : 'Could not schedule 5-second test alert.',
                        { tone: sent ? 'info' : 'warn' }
                      );
                    }}
                  >
                    🔒 Test Lock-Screen (5s)
                  </button>
                )}
              </div>
            </div>

            <div className="dp-grid-2" style={{ gap: 12 }}>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">
                  <Volume2 size={14} style={{ verticalAlign: '-2px' }} /> Alarm &amp; Notification Loudness (%)
                </span>
                <CommitRange
                  
                  min={0}
                  max={100}
                  step={5}
                  value={np.volume}
                  onCommit={(next) => updateNotif({ volume: next })}
                />
              </label>

              <div className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Alert Sound Style</span>
                <div className="dp-row">
                  <select
                    aria-label="Chime style"
                    className="dp-select"
                    style={{ flex: 1 }}
                    value={np.chimeStyle}
                    onChange={(e) => updateNotif({ chimeStyle: e.target.value as ChimeStyle })}
                  >
                    {CHIME_STYLES.map((cs) => (
                      <option key={cs.id} value={cs.id}>{cs.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() => { if (np.volume > 0) audioEngine.playChime(np.chimeStyle, np.volume / 100); }}
                  >
                    ▶ Preview ({np.volume}%)
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>What Notifies You &amp; How Much Before</h4>
            <div className="dp-grid-2" style={{ gap: 12 }}>
              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <strong>📅 Calendar Events</strong>
                  <input type="checkbox" checked={np.notifyEvents} onChange={(e) => updateNotif({ notifyEvents: e.target.checked })} />
                </label>
                <div style={{ maxWidth: 220 }}>
                  <IntegerInput
                    label="Notify before event"
                    min={0}
                    max={180}
                    unit="min before"
                    value={np.eventLeadMinutes}
                    onCommit={(next) => { if (next !== null) updateNotif({ eventLeadMinutes: next }); }}
                  />
                </div>
                <div className="dp-row" style={{ gap: 4 }}>
                  {[0, 5, 10, 15, 30, 60].map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`dp-btn dp-btn-sm ${np.eventLeadMinutes === m ? 'dp-btn-primary' : ''}`}
                      onClick={() => updateNotif({ eventLeadMinutes: m })}
                    >
                      {m === 0 ? 'At start' : `${m}m`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <strong>🧹 Due &amp; Overdue Chores</strong>
                  <input type="checkbox" checked={np.notifyChores} onChange={(e) => updateNotif({ notifyChores: e.target.checked })} />
                </label>
                <label className="dp-row" style={{ fontSize: '0.84rem' }}>
                  <span className="dp-muted">Daily chore reminder time:</span>
                  <input
                    type="time"
                    className="dp-input"
                    style={{ width: 124 }}
                    value={np.choreReminderTime}
                    onChange={(e) => updateNotif({ choreReminderTime: e.target.value })}
                  />
                </label>
              </div>

              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <strong>⏱️ Stopwatch Milestones</strong>
                  <input type="checkbox" checked={np.notifyStopwatch} onChange={(e) => updateNotif({ notifyStopwatch: e.target.checked })} />
                </label>
                <div style={{ maxWidth: 220 }}>
                  <IntegerInput
                    label="Chime every"
                    min={0}
                    max={240}
                    unit="min (0 = off)"
                    value={np.stopwatchIntervalMin}
                    onCommit={(next) => { if (next !== null) updateNotif({ stopwatchIntervalMin: next }); }}
                  />
                </div>
              </div>

              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <strong>⏲️ Timers &amp; Pomodoros</strong>
                  <input type="checkbox" checked={np.notifyTimers} onChange={(e) => updateNotif({ notifyTimers: e.target.checked })} />
                </label>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <strong>⏰ Smart Alarms &amp; Medications</strong>
                  <input type="checkbox" checked={np.notifyAlarms} onChange={(e) => updateNotif({ notifyAlarms: e.target.checked })} />
                </label>
              </div>
            </div>
          </div>

          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <strong>Live Ongoing &amp; Lock-Screen Status Notifications (Silent)</strong>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Keep live status cards quietly pinned in your Android notification shade &amp; lock screen without playing sound chimes.
            </p>
            <div className="dp-grid-2">
              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <span>
                    <strong>🕒 Current Time &amp; Date</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>Shows your live clock, date &amp; time zone</div>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(np.persistentClockNotification)}
                    onChange={(e) => updateNotif({ persistentClockNotification: e.target.checked })}
                  />
                </label>
              </div>
              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <span>
                    <strong>⏱️ Active Stopwatch</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>Shows elapsed time while stopwatch runs</div>
                  </span>
                  <input
                    type="checkbox"
                    checked={np.persistentStopwatchNotification !== false}
                    onChange={(e) => updateNotif({ persistentStopwatchNotification: e.target.checked })}
                  />
                </label>
              </div>
              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <span>
                    <strong>⏲️ Running Countdown Timers</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>Shows remaining time &amp; finish clock time</div>
                  </span>
                  <input
                    type="checkbox"
                    checked={np.persistentTimerNotification !== false}
                    onChange={(e) => updateNotif({ persistentTimerNotification: e.target.checked })}
                  />
                </label>
              </div>
              <div className="dp-card dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)' }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <span>
                    <strong>⏰ Upcoming Alarms Overview ({np.upcomingAlarmWindowHours ?? 12}h window)</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                      Silent grouped rolling list of alarms (with per-occurrence &ldquo;Skip this one&rdquo; on Android; in-app management on Windows/web). Configure window &amp; pre-alarm reminders in Clock &amp; Alarms settings.
                    </div>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(np.persistentUpcomingAlarmNotification)}
                    onChange={(e) => updateNotif({ persistentUpcomingAlarmNotification: e.target.checked })}
                  />
                </label>
              </div>
            </div>

            {/* Large Live Timer & Stopwatch Notification Customization */}
            <div className="dp-card dp-stack" style={{ padding: 12, gap: 10, background: 'var(--dp-surface-2)' }}>
              <strong>⏲️ Large Live Timer &amp; Stopwatch Notification Layout</strong>
              <p className="dp-muted" style={{ margin: 0, fontSize: '0.8rem' }}>
                Uses native Android OS Chronometers and large tabular digits (38sp expanded) without 1-second JS polling.
              </p>
              <div className="dp-row" style={{ flexWrap: 'wrap', gap: 12 }}>
                <label className="dp-row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={np.liveChronometerEnabled !== false}
                    onChange={(e) => updateNotif({ liveChronometerEnabled: e.target.checked })}
                  />
                  Live continuously ticking OS chronometer
                </label>
                <label className="dp-row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={np.timerCustomLayoutEnabled !== false}
                    onChange={(e) => updateNotif({ timerCustomLayoutEnabled: e.target.checked })}
                  />
                  Large custom notification layout
                </label>
                <label className="dp-row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={np.timerShowProgressBar !== false}
                    onChange={(e) => updateNotif({ timerShowProgressBar: e.target.checked })}
                  />
                  Show countdown progress bar
                </label>
                <label className="dp-row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={np.timerLockScreenVisible !== false}
                    onChange={(e) => updateNotif({ timerLockScreenVisible: e.target.checked })}
                  />
                  Visible on lock screen
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Quick-Add / Subtract Increment</span>
                  <select
                    className="dp-select"
                    value={String(np.timerQuickAddSec ?? 60)}
                    onChange={(e) => updateNotif({ timerQuickAddSec: Math.max(5, Number(e.target.value) || 60) })}
                  >
                    <option value="15">15 seconds</option>
                    <option value="30">30 seconds</option>
                    <option value="60">1 minute (default)</option>
                    <option value="300">5 minutes</option>
                    <option value="600">10 minutes</option>
                    {![15, 30, 60, 300, 600].includes(np.timerQuickAddSec ?? 60) && (
                      <option value={String(np.timerQuickAddSec)}>{np.timerQuickAddSec}s (custom)</option>
                    )}
                  </select>
                </label>
                <IntegerInput
                  label="Custom Quick-Add (seconds)"
                  min={5}
                  max={3600}
                  unit="s"
                  value={np.timerQuickAddSec ?? 60}
                  onCommit={(next) => { if (next !== null) updateNotif({ timerQuickAddSec: next }); }}
                />
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Simultaneous Timers Display</span>
                  <select
                    className="dp-select"
                    value={np.timerGroupMode ?? 'individual'}
                    onChange={(e) => updateNotif({ timerGroupMode: e.target.value as 'individual' | 'grouped' })}
                  >
                    <option value="individual">Individual Notifications</option>
                    <option value="grouped">Grouped Under Planaday Summary</option>
                  </select>
                </label>
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Completed Timer Behavior</span>
                  <select
                    className="dp-select"
                    value={np.timerCompletedBehavior ?? 'alert_until_dismissed'}
                    onChange={(e) => updateNotif({ timerCompletedBehavior: e.target.value as 'alert_until_dismissed' | 'auto_clear' | 'keep_summary' })}
                  >
                    <option value="alert_until_dismissed">Alert until dismissed</option>
                    <option value="keep_summary">Keep completed summary</option>
                    <option value="auto_clear">Auto-clear after alert</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Native Android Audio Routing (USAGE_ALARM vs Notification vs Media) + Alarm-Music Coordination */}
            {(() => {
              const ar = { ...DEFAULT_AUDIO_ROUTING_PREFS, ...(np.audioRouting ?? {}) };
              const updateAudioRouting = (patch: Partial<typeof ar>) =>
                updateNotif({ audioRouting: { ...ar, ...patch } });
              const runCategoryTest = async (cat: PlanadayAudioCategory, label: string, soundId: string) => {
                setTestingAudioCat(cat);
                const res = await audioCoordinator.playCategoryBurst({
                  category: cat,
                  soundId,
                  volume01: Math.max(0.1, (np.volume ?? 75) / 100),
                  prefs: np,
                  coordinateMusic: cat === 'alarm' || cat === 'timer_completion' || cat === 'pomodoro_completion',
                });
                pushToast(
                  `Tested ${label} via ${res.usedNative ? `Android native AudioAttributes (${res.stream.toUpperCase()} stream)` : `Web Audio (${res.stream} category)`}`
                );
                setTimeout(() => setTestingAudioCat(''), 1200);
              };
              return (
                <div className="dp-card dp-stack" style={{ padding: 14, gap: 10, background: 'var(--dp-surface-2)' }}>
                  <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong>🔊 Native Android Audio Stream Routing &amp; Alarm–Music Coordination</strong>
                      <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                        Wake-up alarms use the Android Alarm stream. Each alarm has its own playback volume. Choose the stream for other alerts below.
                      </div>
                    </div>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={async () => {
                        const d = await audioCoordinator.getNativeAudioDiagnostics();
                        setAudioDiag(d);
                        pushToast(d.nativeAvailable ? 'Refreshed read-only Android audio stream diagnostics.' : 'Running in browser/desktop mode (native Android stream diagnostics available in APK).');
                      }}
                    >
                      Inspect OS Audio Streams
                    </button>
                  </div>

                  {audioDiag && (
                    <div className="dp-card" style={{ padding: 10, fontSize: '0.8rem' }}>
                      {audioDiag.nativeAvailable ? (
                        <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                          <span>⏰ Alarm Stream: <strong>{audioDiag.alarmVolume}/{audioDiag.alarmMaxVolume}</strong></span>
                          <span>🔔 Notification Stream: <strong>{audioDiag.notificationVolume}/{audioDiag.notificationMaxVolume}</strong></span>
                          <span>🎵 Media Stream: <strong>{audioDiag.mediaVolume}/{audioDiag.mediaMaxVolume}</strong></span>
                          <span>Exact Alarms: <strong>{audioDiag.canScheduleExactAlarms ? 'Granted' : 'Needs Permission'}</strong></span>
                          <span>Notifications: <strong>{audioDiag.notificationsEnabled ? 'Enabled' : 'Blocked'}</strong></span>
                        </div>
                      ) : (
                        <span className="dp-muted">Web/Desktop runtime detected — Android hardware stream inspection activates inside the Android app.</span>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>⏰ Alarms</strong>
                      <AndroidAlarmVolume />
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'alarm'} onClick={() => void runCategoryTest('alarm', 'Alarm', 'sunrise_harp')}>
                        Test Alarm Stream
                      </button>
                    </div>

                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>⏲️ Countdown Timer Completion</strong>
                      <select className="dp-select" value={ar.timerCompletionStream} onChange={(e) => updateAudioRouting({ timerCompletionStream: e.target.value as 'alarm' | 'notification' | 'media' })}>
                        <option value="alarm">System Alarm Volume (USAGE_ALARM)</option>
                        <option value="notification">System Notification Volume</option>
                      </select>
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'timer_completion'} onClick={() => void runCategoryTest('timer_completion', 'Timer Completion', 'classic_bell')}>
                        Test Timer Stream
                      </button>
                    </div>

                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>🍅 Pomodoro &amp; Interval Completion</strong>
                      <select className="dp-select" value={ar.pomodoroCompletionStream} onChange={(e) => updateAudioRouting({ pomodoroCompletionStream: e.target.value as 'alarm' | 'notification' })}>
                        <option value="alarm">System Alarm Volume (USAGE_ALARM)</option>
                        <option value="notification">System Notification Volume</option>
                      </select>
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'pomodoro_completion'} onClick={() => void runCategoryTest('pomodoro_completion', 'Pomodoro', 'marimba')}>
                        Test Pomodoro Stream
                      </button>
                    </div>

                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>⏱️ Stopwatch Lap Sound</strong>
                      <select className="dp-select" value={ar.stopwatchLapStream} onChange={(e) => updateAudioRouting({ stopwatchLapStream: e.target.value as 'notification' | 'media' })}>
                        <option value="notification">System Notification Volume</option>
                        <option value="media">System Media Volume</option>
                      </select>
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'stopwatch_lap'} onClick={() => void runCategoryTest('stopwatch_lap', 'Stopwatch Lap', 'woodblock')}>
                        Test Stopwatch Lap
                      </button>
                    </div>

                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>📅 Ordinary Reminders &amp; Chores</strong>
                      <select className="dp-select" value={ar.remindersStream} onChange={(e) => updateAudioRouting({ remindersStream: e.target.value as 'notification' | 'alarm' | 'media' })}>
                        <option value="notification">System Notification Volume</option>
                        <option value="alarm">System Alarm Volume</option>
                      </select>
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'reminder'} onClick={() => void runCategoryTest('reminder', 'Reminder', 'bell')}>
                        Test Reminder Stream
                      </button>
                    </div>

                    <div className="dp-card dp-stack" style={{ padding: 10, gap: 6 }}>
                      <strong>🎵 Music &amp; Soundscapes</strong>
                      <span className="dp-muted" style={{ fontSize: '0.78rem' }}>Always routed via System Media Volume (USAGE_MEDIA)</span>
                      <button type="button" className="dp-btn dp-btn-sm" disabled={testingAudioCat === 'music'} onClick={() => void runCategoryTest('music', 'Music / Media', 'bright')}>
                        Test Media Stream
                      </button>
                    </div>
                  </div>

                  <div className="dp-card dp-stack" style={{ padding: 10, gap: 8 }}>
                    <strong>When an Alarm or Timer Fires During Music Playback</strong>
                    <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <select
                        className="dp-select"
                        aria-label="Alarm and music interaction policy"
                        value={ar.alarmMusicPolicy}
                        onChange={(e) => updateAudioRouting({ alarmMusicPolicy: e.target.value as 'pause' | 'duck' | 'continue' | 'fade_out' })}
                      >
                        <option value="duck">Temporarily lower (duck) music volume</option>
                        <option value="pause">Pause music during alert</option>
                        <option value="fade_out">Fade music out smoothly</option>
                        <option value="continue">Continue music at current volume</option>
                      </select>
                      {ar.alarmMusicPolicy === 'duck' && (
                        <label className="dp-row" style={{ gap: 6 }}>
                          Duck to {ar.duckLevelPct}%:
                          <input
                            type="range"
                            min={5}
                            max={75}
                            value={ar.duckLevelPct}
                            onChange={(e) => updateAudioRouting({ duckLevelPct: Number(e.target.value) })}
                          />
                        </label>
                      )}
                      <label className="dp-row" style={{ gap: 6 }}>
                        <input
                          type="checkbox"
                          checked={ar.autoResumeMusicAfterAlert}
                          onChange={(e) => updateAudioRouting({ autoResumeMusicAfterAlert: e.target.checked })}
                        />
                        Auto-resume music after dismissing alert (only if music was already playing)
                      </label>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="dp-card dp-stack" style={{ padding: 14, background: 'var(--dp-surface-2)' }}>
            <strong>
              Background Push Relay ({runtimeInfo.canWakeWhenBrowserClosed ? 'Native App Active ✓' : 'Works When Chrome Is Closed via Docker + ntfy'})
            </strong>
            <div className="dp-row">
              <input
                className="dp-input"
                style={{ flex: 2 }}
                type="password"
                aria-label="Notification relay address"
                autoComplete="off"
                placeholder="https://ntfy.sh/your-private-topic"
                value={relayDraft ?? settings.ntfyPushUrl ?? ''}
                onChange={(e) => setRelayDraft(e.target.value)}
              />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={async () => {
                  const destination = (relayDraft ?? settings.ntfyPushUrl ?? '').trim();
                  try {
                    if (relayDraft !== null) await patchSettings({ ntfyPushUrl: destination });
                    const result = await syncPushConfigToServer(settings.syncServerUrl, destination, settings.defaultTimeZone, np);
                    setRelayDraft(null);
                    pushToast(result === 'saved' ? 'Notification preferences saved on the relay.' : result === 'temporary'
                      ? 'The relay will use this address until it restarts. Configure its server key to keep it.'
                      : 'Saved on this device. Check the relay’s HTTPS connection and server key to enable background delivery.');
                  } catch { pushToast('Protected storage could not save the notification address.', { tone: 'warn' }); }
                }}
              >
                Sync Rules to Docker Server
              </button>
            </div>
            {settings.legacyNotificationMayBeExposed && (
              <p className="dp-muted">An older backup may contain your previous relay address. Create a new private topic or access token with your provider, update subscribers, save it here, and verify delivery before retiring the old access.</p>
            )}
            <div className="dp-row" style={{ flexWrap: 'wrap' }}>
              <button type="button" className="dp-btn dp-btn-sm" disabled={pushCheckBusy} onClick={() => void checkPushDelivery(false)}>Delivery diagnostics</button>
              <button type="button" className="dp-btn dp-btn-sm" disabled={pushCheckBusy} onClick={() => void checkPushDelivery(true)}>Send test notification</button>
            </div>
            {pushCheckMessage && <span role="status">{pushCheckMessage}</span>}
            {pushCheck && (
              <dl>
                <dt>Destination</dt><dd>{pushCheck.destination}</dd>
                <dt>Latest attempt</dt><dd>{pushCheck.lastAttempt ? new Date(pushCheck.lastAttempt).toLocaleString() : 'None'}</dd>
                <dt>Latest success</dt><dd>{pushCheck.lastSuccess ? new Date(pushCheck.lastSuccess).toLocaleString() : 'None'}</dd>
                <dt>Latest failure</dt><dd>{pushCheck.lastFailure ? new Date(pushCheck.lastFailure).toLocaleString() : 'None'} {pushCheck.failureReason}</dd>
                <dt>Retry status</dt><dd>{pushCheck.retryStatus} ({pushCheck.attempts} attempts)</dd>
              </dl>
            )}
          </div>
        </div>
      )}

      {/* --- TAB: FAMILY MEMBER PROFILES & SHARING --- */}
      {showDetailContent && tab === 'profiles' && (
        <div className="dp-stack">
          <div id="dp-settings-profiles" className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4><Users size={16} /> Family Member Profiles &amp; Cross-Profile Sharing</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
              Create profiles for everyone in your household. Switch between <strong>Everyone (Family)</strong> or an individual profile from the Top Bar.
              Items marked <strong>🏡 Share with Family</strong> appear across all shared profiles, and <strong>★ Important</strong> items pin to the top of Home &amp; Today!
            </p>

            <form
              className="dp-row"
              onSubmit={(e) => {
                e.preventDefault();
                const name = newProfName.trim();
                if (!name) return;
                const prof: FamilyProfile = {
                  id: `prof_${Date.now().toString(36)}`,
                  name,
                  emoji: newProfEmoji.trim() || '😊',
                  color: newProfColor,
                  role: newProfRole,
                };
                void patchSettings({ familyProfiles: [...settings.familyProfiles, prof] });
                setNewProfName('');
                pushToast(`Added family profile "${prof.name}"`);
              }}
            >
              <input className="dp-input" style={{ width: 52, textAlign: 'center' }} value={newProfEmoji} onChange={(e) => setNewProfEmoji(e.target.value)} aria-label="Profile emoji" />
              <input className="dp-input" style={{ flex: 2 }} placeholder="Family member name (e.g., Sarah, Leo, Dad)…" value={newProfName} onChange={(e) => setNewProfName(e.target.value)} />
              <select aria-label="Role" className="dp-select" style={{ width: 'auto' }} value={newProfRole} onChange={(e) => setNewProfRole(e.target.value as FamilyProfile['role'])}>
                <option value="parent">Parent / Admin</option>
                <option value="member">Member</option>
                <option value="kid">Kid</option>
              </select>
              <input type="color" aria-label="Profile color" value={newProfColor} onChange={(e) => setNewProfColor(e.target.value)} />
              <button type="submit" className="dp-btn dp-btn-primary dp-btn-sm"><Plus size={14} /> Add Profile</button>
            </form>

            <div className="dp-grid-2" style={{ gap: 10 }}>
              {settings.familyProfiles.map((prof) => {
                const isActive = settings.activeProfileId === prof.id;
                return (
                  <div key={prof.id} className="dp-card dp-between" style={{ padding: 12, borderInlineStart: `4px solid ${prof.color}` }}>
                    <div>
                      <strong>{prof.emoji} {prof.name}</strong>{' '}
                      <span className="dp-pill">{prof.role}</span>
                      {isActive && <span className="dp-pill highlight" style={{ marginInlineStart: 6 }}>Active</span>}
                    </div>
                    <div className="dp-row" style={{ gap: 6 }}>
                      <button
                        type="button"
                        className={`dp-btn dp-btn-sm ${isActive ? 'dp-btn-primary' : ''}`}
                        onClick={() => void patchSettings({ activeProfileId: isActive ? 'all' : prof.id })}
                      >
                        {isActive ? 'Viewing' : 'Switch To'}
                      </button>
                      {settings.familyProfiles.length > 1 && (
                        <button
                          type="button"
                          className="dp-icon-btn"
                          title="Delete profile"
                          onClick={() => {
                            const next = settings.familyProfiles.filter((p) => p.id !== prof.id);
                            void patchSettings({
                              familyProfiles: next,
                              activeProfileId: settings.activeProfileId === prof.id ? 'all' : settings.activeProfileId,
                            });
                            pushToast(`Removed profile "${prof.name}"`);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div id="dp-settings-workspaces" className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>Workspaces (Separate Planners like Personal / Work / Home)</h4>
            <div className="dp-row">
              {settings.workspaces.map((ws) => (
                <span key={ws.id} className="dp-pill">
                  {ws.emoji} {ws.name}
                  {settings.workspaces.length > 1 && ws.id !== settings.activeWorkspaceId && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-ghost dp-btn-sm"
                      style={{ padding: '0 4px', marginInlineStart: 4 }}
                      onClick={() => void patchSettings({ workspaces: settings.workspaces.filter((x) => x.id !== ws.id) })}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="dp-row">
              <input
                className="dp-input"
                style={{ maxWidth: 260 }}
                placeholder="New workspace name (e.g., Studio)"
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
              />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  const name = newWsName.trim();
                  if (!name) return;
                  const id = `ws_${Date.now().toString(36)}`;
                  void patchSettings({
                    workspaces: [...settings.workspaces, { id, name, emoji: '📒', color: '#4f7a65' }],
                    activeWorkspaceId: id,
                  });
                  setNewWsName('');
                  pushToast(`Created workspace "${name}"`);
                }}
              >
                Add Workspace
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- TAB: THEME, BRANDING, EVENT CATEGORIES & PERSONALIZATION --- */}
      {showDetailContent && tab === 'theme' && (
        <div className="dp-stack">
          {/* Prompt 2.4: inside the Settings Center the layout choice lives in Presentation modes. */}
          {!embedded && (
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h4 style={{ margin: 0 }}>Interface Mode</h4>
                <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                  Saved for this device. Switching modes never deletes or hides your saved data, drafts, alarms or music, and works for both Free and Pro/Owner users.
                </p>
              </div>
            </div>
            {/* Prompt 2.1 (PHONE-02): the delivered presentation modes; Phone has every Advanced feature in a mobile layout. */}
            <div className="dp-presentation-modes" role="radiogroup" aria-label="Interface mode for this device">
              {selectablePresentationModes().map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={presentationMode === mode.id}
                  className={`dp-card dp-presentation-mode${presentationMode === mode.id ? ' active' : ''}`}
                  onClick={() => void setPresentationMode(mode.id)}
                >
                  <strong>{mode.id === 'simple' ? '🌿' : mode.id === 'phone' ? '📱' : '⚡'} {mode.label}</strong>
                  <span className="dp-muted">{mode.description}</span>
                </button>
              ))}
            </div>
            {shouldRecommendPhoneMode(presentationPlatform(), devicePrefs.presentationMode) && !devicePrefs.phoneModeRecommendationDismissed && (
              <div className="dp-banner" role="note">
                <span>Phone Mode is designed for this phone: every Advanced feature with bottom navigation, sheets and system Back.</span>
                <button type="button" className="dp-btn dp-btn-sm dp-btn-primary" onClick={() => void setPresentationMode('phone')}>Use Phone Mode</button>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void patchDevicePrefs({ phoneModeRecommendationDismissed: true })}>Not now</button>
              </div>
            )}
            {(settings.interfaceMode ?? 'advanced') === 'simple' && (
              <div className="dp-stack" style={{ gap: 8, paddingTop: 8, borderTop: '1px dashed var(--dp-border)', fontSize: '0.83rem' }}>
                <strong>Selectively Enable Individual Advanced Features While Staying in Simple Mode</strong>
                <div className="dp-grid-2" style={{ gap: 8 }}>
                  {ADVANCED_FEATURE_CATALOG.map((feat) => {
                    const checked =
                      feat.key === 'task_carry_forward'
                        ? Boolean(settings.carryForwardTasksInSimpleMode || settings.simpleModeOverrides?.task_carry_forward)
                        : Boolean(settings.simpleModeOverrides?.[feat.key]);
                    return (
                      <label
                        key={feat.key}
                        className="dp-card dp-row"
                        style={{ padding: '8px 10px', background: 'var(--dp-surface-2)', cursor: 'pointer', alignItems: 'flex-start', gap: 8 }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const on = e.target.checked;
                            const nextOverrides: Partial<Record<AdvancedFeatureKey, boolean>> = {
                              ...(settings.simpleModeOverrides ?? {}),
                              [feat.key]: on,
                            };
                            void patchSettings({
                              simpleModeOverrides: nextOverrides,
                              ...(feat.key === 'task_carry_forward' ? { carryForwardTasksInSimpleMode: on } : {}),
                            });
                          }}
                        />
                        <span>
                          <strong>{feat.label}</strong>
                          <div className="dp-muted" style={{ fontSize: '0.76rem' }}>{feat.description}</div>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          )}

          {/* Custom Planner Name, Card Roundness & Quick Accent Swatches */}
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>Personal Branding, Shape &amp; Accent</h4>
            <div className="dp-grid-3" style={{ gap: 10 }}>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Custom Planner Name</span>
                {/* Prompt 2.2: saved once when the field is left, never per keystroke. */}
                <SafeInput
                  className="dp-input"
                  recordKey="settings:plannerTitle"
                  externalValue={settings.plannerTitle ?? ''}
                  onCommit={async (plannerTitle) => { await patchSettings({ plannerTitle }); }}
                  placeholder="Planaday"
                />
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Card Corner Style</span>
                <select
                  className="dp-select"
                  value={settings.cardRadius}
                  onChange={(e) => void patchSettings({ cardRadius: e.target.value as 'sharp' | 'soft' | 'cozy' })}
                >
                  <option value="sharp">Crisp Archival Paper</option>
                  <option value="soft">Soft Rounded (Default)</option>
                  <option value="cozy">Cozy Pill Curves</option>
                </select>
              </label>
              <div className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Quick Accent Color</span>
                <div className="dp-row" style={{ gap: 5 }}>
                  {QUICK_ACCENTS.map((col) => (
                    <button
                      key={col}
                      type="button"
                      aria-label={`Set accent ${col}`}
                      aria-pressed={settings.customTokens.primaryAccent === col}
                      onClick={() => updateToken('primaryAccent', col)}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: '50%',
                        background: col,
                        border: settings.customTokens.primaryAccent === col ? '2px solid var(--dp-ink)' : '1px solid var(--dp-border)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Custom accent color"
                    value={settings.customTokens.primaryAccent}
                    onChange={(e) => updateToken('primaryAccent', e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="dp-section-title">
            <span>Theme Studio Presets (8 Built-in + OKLCH Contrast Guard)</span>
            <div className="dp-row">
              <span className="dp-pill">Paper Contrast: {guarded?.paperContrast.toFixed(1)}:1</span>
              <span className="dp-pill">Button Contrast: {guarded?.accentContrast.toFixed(1)}:1</span>
              <select
                aria-label="WCAG contrast target"
                className="dp-select"
                style={{ width: 'auto', padding: '3px 8px' }}
                value={settings.contrastLevel}
                onChange={(e) => void patchSettings({ contrastLevel: e.target.value as 'AA' | 'AAA' })}
              >
                <option value="AA">WCAG AA (4.5:1)</option>
                <option value="AAA">WCAG AAA (7.0:1)</option>
              </select>
            </div>
          </div>

          <div className="dp-grid-3">
            {THEME_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="dp-card"
                style={{
                  textAlign: 'start',
                  cursor: 'pointer',
                  borderColor: settings.themePresetId === preset.id ? 'var(--dp-accent)' : undefined,
                  borderWidth: settings.themePresetId === preset.id ? 2 : 1,
                }}
                onClick={() =>
                  void patchSettings({
                    themePresetId: preset.id,
                    customTokens: { ...preset.tokens },
                    paperMaterial: preset.defaultPaper,
                    colorScheme: preset.isDark ? 'dark' : 'light',
                  })
                }
              >
                <div className="dp-between" style={{ marginBottom: 6 }}>
                  <strong>{preset.name}</strong>
                  <div className="dp-row" style={{ gap: 4 }}>
                    {[preset.tokens.paper, preset.tokens.primaryAccent, preset.tokens.secondaryAccent].map((c, i) => (
                      <span
                        key={i}
                        style={{
                          width: 14,
                          height: 14,
                          borderRadius: '50%',
                          background: c,
                          border: '1px solid var(--dp-border)',
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div className="dp-muted" style={{ fontSize: '0.8rem' }}>
                  {preset.description}
                </div>
              </button>
            ))}
          </div>

          <div className="dp-grid-2">
            <div className="dp-card dp-stack">
              <h4>Paper Surface &amp; Tactile Details</h4>
              <div className="dp-row">
                {PAPER_OPTIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`dp-btn dp-btn-sm ${settings.paperMaterial === p.id ? 'dp-btn-primary' : ''}`}
                    aria-pressed={settings.paperMaterial === p.id}
                    onClick={() => void patchSettings({ paperMaterial: p.id })}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <label className="dp-row">
                <input type="checkbox" checked={settings.paperGrain} onChange={(e) => void patchSettings({ paperGrain: e.target.checked })} />
                <span>Subtle SVG paper grain texture</span>
              </label>
              <label className="dp-row">
                <input type="checkbox" checked={settings.bookSpineShadow} onChange={(e) => void patchSettings({ bookSpineShadow: e.target.checked })} />
                <span>Open-book center spine shadow</span>
              </label>
              <label className="dp-row">
                <input type="checkbox" checked={settings.binderTabs} onChange={(e) => void patchSettings({ binderTabs: e.target.checked })} />
                <span>Colored binder divider tabs</span>
              </label>
              <label className="dp-row">
                <input type="checkbox" checked={settings.reducedMotion} onChange={(e) => void patchSettings({ reducedMotion: e.target.checked })} />
                <span>Reduced motion</span>
              </label>
              <label className="dp-row">
                <input type="checkbox" checked={settings.rtl} onChange={(e) => void patchSettings({ rtl: e.target.checked })} />
                <span>Right-to-Left (RTL) layout mirroring</span>
              </label>
            </div>

            <div className="dp-card dp-stack">
              <h4>Typography, Density &amp; Color Scheme</h4>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Color Scheme</span>
                <select className="dp-select" value={settings.colorScheme} onChange={(e) => void patchSettings({ colorScheme: e.target.value as 'light' | 'dark' | 'system' })}>
                  <option value="system">System Automatic</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Font Pairing</span>
                <select className="dp-select" value={settings.fontPairing} onChange={(e) => void patchSettings({ fontPairing: e.target.value as FontPairing })}>
                  <option value="editorial-serif">Editorial Serif + Sans</option>
                  <option value="neo-grotesk">Neo-Grotesk Modern</option>
                  <option value="friendly-rounded">Friendly Rounded</option>
                  <option value="cozy-handwritten">Cozy Handwritten Headings</option>
                  <option value="crisp-monospace">Crisp Monospace</option>
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Global Font Scale (12–24 px)</span>
                <CommitRange  min={12} max={24} value={settings.fontSizePx} onCommit={(next) => void patchSettings({ fontSizePx: next })} />
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span className="dp-muted">Density Mode</span>
                <select className="dp-select" value={settings.density} onChange={(e) => void patchSettings({ density: e.target.value as DensityMode })}>
                  <option value="airy">Airy</option>
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </label>
            </div>
          </div>

          {/* Event Categories Manager */}
          <div id="dp-settings-categories" className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>Custom Event Categories ({settings.eventCategories.length})</h4>
            <div className="dp-row" style={{ gap: 6 }}>
              {settings.eventCategories.map((cat) => (
                <span key={cat.id} className="dp-pill" style={{ borderInlineStart: `3px solid ${cat.color}` }}>
                  {cat.emoji} {cat.name}
                  {settings.eventCategories.length > 1 && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-ghost dp-btn-sm"
                      style={{ padding: '0 4px', marginInlineStart: 4 }}
                      onClick={() => void patchSettings({ eventCategories: settings.eventCategories.filter((c) => c.id !== cat.id) })}
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="dp-row">
              <input className="dp-input" style={{ width: 52, textAlign: 'center' }} value={newCatEmoji} onChange={(e) => setNewCatEmoji(e.target.value)} aria-label="New category emoji" />
              <input className="dp-input" style={{ flex: 1 }} placeholder="Add event category (e.g., Kids Sports, Appointments)…" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} />
              <input type="color" aria-label="New category color" value={newCatColor} onChange={(e) => setNewCatColor(e.target.value)} />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  const nm = newCatName.trim();
                  if (!nm) return;
                  void patchSettings({
                    eventCategories: [...settings.eventCategories, { id: `cat_${Date.now().toString(36)}`, name: nm, emoji: newCatEmoji.trim() || '🏷️', color: newCatColor }],
                  });
                  setNewCatName('');
                  pushToast(`Added event category "${nm}"`);
                }}
              >
                + Add Category
              </button>
            </div>
          </div>

          <details className="dp-details">
            <summary>Custom Color Tokens &amp; .dmtheme Export / Import</summary>
            <div className="dp-grid-3" style={{ marginTop: 12 }}>
              {(Object.keys(settings.customTokens) as Array<keyof ThemeTokens>).map((tok) => (
                <label key={tok} className="dp-between" style={{ fontSize: '0.85rem' }}>
                  <span>{tok}</span>
                  <input type="color" value={settings.customTokens[tok]} onChange={(e) => updateToken(tok, e.target.value)} />
                </label>
              ))}
            </div>
            <div className="dp-row" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  const text = serializeThemePack(settings.themePresetId, settings.customTokens, settings.paperMaterial);
                  triggerBrowserDownload(text, `planaday-${settings.themePresetId}.dmtheme`, 'application/json');
                }}
              >
                Export .dmtheme Pack
              </button>
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => importThemeRef.current?.click()}>
                Import .dmtheme Pack
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={() => {
                  const preset = THEME_PRESETS.find((p) => p.id === settings.themePresetId) ?? THEME_PRESETS[0];
                  void patchSettings({ customTokens: { ...preset.tokens } });
                  pushToast(`Reset custom colors to "${preset.name}" defaults.`);
                }}
              >
                Reset Colors to Preset
              </button>
              <input
                ref={importThemeRef}
                type="file"
                accept=".dmtheme,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleThemeImport(f);
                  e.target.value = '';
                }}
              />
            </div>
          </details>

          {/* Prompt 2.4: these values are registered settings, shown on each module's settings page in the Settings Center. */}
          {!embedded && (
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>Interaction, Scroll &amp; Module Behavior Preferences</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Saved on this installation. Each module's settings page in Settings shows the same values.
            </p>
            {(() => {
              const mp: ModuleCustomizationPrefs = { ...DEFAULT_MODULE_PREFS, ...(settings.modulePrefs ?? {}) };
              const patchMp = (patch: Partial<ModuleCustomizationPrefs>) =>
                void patchSettings({ modulePrefs: { ...mp, ...patch } });
              const cal = settings.calendarPrefs;
              return (
                <div className="dp-grid-2" style={{ gap: 10, fontSize: '0.84rem' }}>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">When clicking a Task&apos;s words</span>
                    <select
                      aria-label="Global task title click behavior"
                      className="dp-select"
                      value={mp.taskTitleClickAction}
                      onChange={(e) => patchMp({ taskTitleClickAction: e.target.value as ItemTitleClickAction })}
                    >
                      <option value="edit_title">Edit title inline (won&apos;t check off)</option>
                      <option value="open_details">Open full details</option>
                      <option value="toggle_done">Check off / toggle done</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">When clicking a Chore&apos;s words</span>
                    <select
                      aria-label="Global chore title click behavior"
                      className="dp-select"
                      value={mp.choreTitleClickAction}
                      onChange={(e) => patchMp({ choreTitleClickAction: e.target.value as ItemTitleClickAction })}
                    >
                      <option value="edit_title">Edit title inline (won&apos;t mark done)</option>
                      <option value="open_details">Open chore details</option>
                      <option value="toggle_done">Mark done today</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Calendar Vertical Scrolling</span>
                    <select
                      aria-label="Global calendar vertical scroll"
                      className="dp-select"
                      value={cal?.verticalScrollMode ?? 'full_page'}
                      onChange={(e) =>
                        void patchSettings({
                          calendarPrefs: { ...(cal ?? {}), verticalScrollMode: e.target.value as 'full_page' | 'inner_scroll' } as AppSettings['calendarPrefs'],
                        })
                      }
                    >
                      <option value="full_page">Full Calendar on Page (No Inner Scroll)</option>
                      <option value="inner_scroll">Compact Inner Scroll Box (68vh)</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Calendar Horizontal Columns</span>
                    <select
                      aria-label="Global calendar horizontal scroll"
                      className="dp-select"
                      value={cal?.horizontalScrollMode ?? 'scroll'}
                      onChange={(e) =>
                        void patchSettings({
                          calendarPrefs: { ...(cal ?? {}), horizontalScrollMode: e.target.value as 'scroll' | 'fit' } as AppSettings['calendarPrefs'],
                        })
                      }
                    >
                      <option value="scroll">Horizontal Scroll (Wide Columns)</option>
                      <option value="fit">Fit All Columns to Screen Width</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Default Note Editor Mode</span>
                    <select
                      aria-label="Global default note view mode"
                      className="dp-select"
                      value={mp.defaultNoteViewMode}
                      onChange={(e) => patchMp({ defaultNoteViewMode: e.target.value as ModuleCustomizationPrefs['defaultNoteViewMode'] })}
                    >
                      <option value="edit">Edit Only</option>
                      <option value="split">Split (Edit + Live Preview)</option>
                      <option value="preview">Rich Preview</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Stopwatch Precision</span>
                    <select
                      aria-label="Global stopwatch precision"
                      className="dp-select"
                      value={mp.stopwatchPrecision}
                      onChange={(e) => patchMp({ stopwatchPrecision: e.target.value as 'centiseconds' | 'seconds' })}
                    >
                      <option value="centiseconds">0.01s (Centiseconds)</option>
                      <option value="seconds">1s (Whole Seconds)</option>
                    </select>
                  </label>
                </div>
              );
            })()}
          </div>
          )}
        </div>
      )}

      {/* --- TAB: CUSTOM SIDEBAR TABS & MODULE TOGGLES --- */}
      {showDetailContent && tab === 'modules' && (
        <div className="dp-stack">
          {/* Custom Sidebar Tabs Creator */}
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>My Custom Sidebar Tabs ({settings.customTabs.length})</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Build your own standalone tabs that live directly in your sidebar with filtered Events, Tasks, Chores, Notes, Trackers, Timers &amp; Links.
            </p>
            <div className="dp-row">
              <input className="dp-input" style={{ width: 52, textAlign: 'center' }} value={newTabEmoji} onChange={(e) => setNewTabEmoji(e.target.value)} aria-label="Custom tab emoji" />
              <input className="dp-input" style={{ flex: 2 }} placeholder="New custom tab name (e.g., Fitness Hub, School, Garden)…" value={newTabName} onChange={(e) => setNewTabName(e.target.value)} />
              <input type="color" aria-label="Custom tab color" value={newTabColor} onChange={(e) => setNewTabColor(e.target.value)} />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={() => {
                  const nm = newTabName.trim();
                  if (!nm) return;
                  const id = `ctab_${Date.now().toString(36)}`;
                  void patchSettings({
                    customTabs: [
                      ...settings.customTabs,
                      {
                        id,
                        name: nm,
                        emoji: newTabEmoji.trim() || '✨',
                        color: newTabColor,
                        layout: 'grid',
                        widgets: [
                          { id: `wid_${Date.now().toString(36)}_1`, type: 'tasks', title: `${nm} Checklist` },
                          { id: `wid_${Date.now().toString(36)}_2`, type: 'note', title: `${nm} Scratchpad`, noteContent: '' },
                        ],
                      },
                    ],
                  });
                  setNewTabName('');
                  openCustomTab(id);
                  pushToast(`Created custom tab "${nm}"!`);
                }}
              >
                <Plus size={14} /> Create Custom Tab
              </button>
            </div>
            {settings.customTabs.length > 0 && (
              <div className="dp-row" style={{ gap: 6 }}>
                {settings.customTabs.map((ct) => (
                  <div key={ct.id} className="dp-pill" style={{ borderInlineStart: `3px solid ${ct.color}` }}>
                    <button type="button" className="dp-btn dp-btn-ghost dp-btn-sm" style={{ padding: 0 }} onClick={() => openCustomTab(ct.id)}>
                      {ct.emoji} {ct.name}
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-ghost dp-btn-sm"
                      style={{ padding: '0 4px', marginInlineStart: 4 }}
                      onClick={() => void patchSettings({ customTabs: settings.customTabs.filter((x) => x.id !== ct.id) })}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p id="dp-settings-enabled-modules" className="dp-muted" style={{ margin: 0 }}>
            Hide any module in 1 click without deleting underlying data. Active timers or alarms remain running in the mini-bar.
          </p>
          <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <input className="dp-input" aria-label="Search modules" placeholder="Find a module…" value={moduleQuery} onChange={(e) => setModuleQuery(e.target.value)} style={{ flex: '1 1 180px' }} />
            <span className="dp-muted" role="status">{visibleModules.length} modules · {MODULE_META.filter((m) => settings.enabledModules[m.id] !== false).length} enabled</span>
            {moduleQuery && <button type="button" className="dp-btn dp-btn-sm" onClick={() => setModuleQuery('')}>Clear</button>}
          </div>
          <div className="dp-grid-2">
            {visibleModules.map((m) => (
              <div key={m.id} className="dp-card dp-stack" style={{ padding: 12 }}>
                <label className="dp-between" style={{ cursor: 'pointer' }}>
                  <div>
                    <strong>{m.label}</strong>
                    <div className="dp-muted" style={{ fontSize: '0.78rem' }}>{m.group}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={m.id === 'smart_home' ? isSmartHomeInNavigation(settings) : settings.enabledModules[m.id] !== false}
                    onChange={(e) =>
                      void patchSettings(m.id === 'smart_home' && e.target.checked ? enableSmartHomeNavigation(settings) : {
                        enabledModules: { ...settings.enabledModules, [m.id]: e.target.checked },
                      })
                    }
                  />
                </label>
                {m.id === 'smart_home' && (
                  <button type="button" className="dp-btn dp-btn-sm" onClick={() => setActiveView('smart_home')}>Open Smart Home</button>
                )}
              </div>
            ))}
          </div>

          {/* 4 User-Selectable Mobile Layout Modes & Scaling */}
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <h4>📱 Phone &amp; Tablet Layout Mode + Interface Scale</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              Choose how Planaday behaves on phones and remember it automatically across sessions.
            </p>
            <div className="dp-grid-2" style={{ gap: 8 }}>
              {(
                [
                  ['adaptive', '📱 Adaptive Mobile (Default)', 'Automatically adapts to screen width with thumb-friendly controls & full-width editors.'],
                  ['portrait', '↕️ Portrait Only', 'Locks into a clean vertical single-column phone experience even if rotated.'],
                  ['portrait_landscape', '🔄 Portrait & Landscape', 'Stacks vertically in portrait and switches to side-by-side split view in landscape.'],
                  ['desktop_zoom', '🖥️ Desktop Layout (Pinch-to-Zoom)', 'Shows the full desktop sidebar & wide multi-column workspace with pinch-to-zoom and panning.'],
                ] as const
              ).map(([modeId, title, desc]) => (
                <button
                  key={modeId}
                  type="button"
                  className="dp-card"
                  style={{
                    textAlign: 'start',
                    padding: 10,
                    cursor: 'pointer',
                    borderColor: (settings.mobileLayoutMode ?? 'adaptive') === modeId ? 'var(--dp-accent)' : undefined,
                    borderWidth: (settings.mobileLayoutMode ?? 'adaptive') === modeId ? 2 : 1,
                  }}
                  onClick={() => {
                    void patchSettings({ mobileLayoutMode: modeId });
                    pushToast(`Layout mode set to ${title}`);
                  }}
                >
                  <strong style={{ fontSize: '0.88rem' }}>{title}</strong>
                  <div className="dp-muted" style={{ fontSize: '0.78rem', marginTop: 4 }}>{desc}</div>
                </button>
              ))}
            </div>
            <label className="dp-row" style={{ gap: 10, fontSize: '0.84rem', marginTop: 4 }}>
              <span className="dp-muted">Interface Scale (%)</span>
              <CommitRange
                
                min={80}
                max={130}
                step={5}
                style={{ flex: 1, maxWidth: 240 }}
                value={settings.uiScalePct ?? 100}
                onCommit={(next) => void patchSettings({ uiScalePct: next })}
              />
              <button type="button" className="dp-btn dp-btn-sm" onClick={() => void patchSettings({ uiScalePct: 100 })}>
                Reset 100%
              </button>
            </label>
          </div>

          {/* Planning Hub & Startup Preferences */}
          <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
            <h4>Planning Hub &amp; Startup Preferences</h4>
            <div className="dp-grid-2" style={{ gap: 10 }}>
              <label className="dp-stack" style={{ gap: 4, fontSize: '0.84rem' }}>
                <span className="dp-muted">Startup Landing View</span>
                <select
                  aria-label="Startup Landing View"
                  className="dp-select"
                  value={settings.startupView ?? 'calendar'}
                  onChange={(e) => void patchSettings({ startupView: e.target.value as NavView })}
                >
                  <option value="calendar">Flow Calendar (Recommended Hub)</option>
                  <option value="today">Today / Daily Spread</option>
                  <option value="planner">Week / Month / Year</option>
                  <option value="home">Home Dashboard</option>
                  <option value="notes">Notes &amp; Graph</option>
                  <option value="tasks">Tasks</option>
                  <option value="chores">Chores</option>
                  <option value="quick_glance">Quick Glance</option>
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 4, fontSize: '0.84rem' }}>
                <span className="dp-muted">Calendar Date Click Action</span>
                <select
                  aria-label="Calendar Date Click Action"
                  className="dp-select"
                  value={settings.calendarDateClickAction ?? 'open_day'}
                  onChange={(e) =>
                    void patchSettings({ calendarDateClickAction: e.target.value as 'open_day' | 'preview' })
                  }
                >
                  <option value="open_day">Open Daily Spread (Single Click)</option>
                  <option value="preview">Open Quick Day Agenda Preview</option>
                </select>
              </label>
            </div>
          </div>

          {/* Android & Mobile Bottom Navigation Bar Customizer (1–2 Rows, up to 12 Visible Tabs) */}
          {(() => {
            const scope = settings.mobileNavScope === 'device' ? 'device' : 'synced';
            const navCfg: MobileNavLayoutConfig = {
              ...DEFAULT_MOBILE_NAV_CONFIG,
              ...(scope === 'device' && devicePrefs.mobileNavConfig
                ? devicePrefs.mobileNavConfig
                : (settings.mobileNavConfig ?? {})),
            };
            const maxSlots = navCfg.rows * navCfg.iconsPerRow - (navCfg.showMoreButton ? 1 : 0);
            const effectiveMaxPinned = Math.max(2, Math.min(12, maxSlots));
            const rawList = scope === 'device' && devicePrefs.mobilePrimaryTabs?.length
              ? devicePrefs.mobilePrimaryTabs
              : settings.mobilePrimaryTabs;
            const pinnedTabs = (rawList?.length ? rawList : [...DEFAULT_MOBILE_PRIMARY_TABS]).slice(0, 12);
            const customLabels = scope === 'device'
              ? (devicePrefs.mobileNavCustomLabels ?? {})
              : (settings.mobileNavCustomLabels ?? {});
            const writeTabs = (nextTabs: string[], nextLabels?: Record<string, string>) => {
              if (scope === 'device') {
                void patchDevicePrefs({
                  mobilePrimaryTabs: nextTabs,
                  ...(nextLabels !== undefined ? { mobileNavCustomLabels: nextLabels } : {}),
                });
              } else {
                void patchSettings({
                  mobilePrimaryTabs: nextTabs,
                  ...(nextLabels !== undefined ? { mobileNavCustomLabels: nextLabels } : {}),
                });
              }
            };
            const writeNavCfg = (patch: Partial<MobileNavLayoutConfig>) => {
              const merged = { ...navCfg, ...patch };
              if (scope === 'device') {
                void patchDevicePrefs({ mobileNavConfig: merged });
              } else {
                void patchSettings({ mobileNavConfig: merged });
              }
            };
            const availableChoices: Array<{ key: string; label: string }> = [
              ...Object.entries(MOBILE_NAV_LABEL_MAP).map(([view, label]) => ({ key: view, label })),
              ...settings.customTabs.map((ct) => ({ key: `custom:${ct.id}`, label: `${ct.emoji} ${ct.name}` })),
            ].filter((c) => !pinnedTabs.includes(c.key));
            const labelFor = (key: string) => {
              if (customLabels[key]?.trim()) return customLabels[key].trim();
              if (key.startsWith('custom:')) {
                const ct = settings.customTabs.find((x) => x.id === key.slice(7));
                return ct?.name ?? 'Custom Tab';
              }
              return MOBILE_NAV_LABEL_MAP[key] ?? key;
            };
            const effectiveAddKey = availableChoices.some((c) => c.key === addMobileTabKey)
              ? addMobileTabKey
              : (availableChoices[0]?.key ?? '');

            return (
              <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
                <div className="dp-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div>
                    <h4 style={{ margin: 0 }}>Android &amp; Mobile Bottom Navigation (1–2 Rows)</h4>
                    <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
                      Configure 1 or 2 rows, 3–6 icons per row (up to 12 modules across 2 rows), icon size, labels, collapsible 2nd row, and optional More menu.
                    </p>
                  </div>
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`dp-btn dp-btn-sm ${scope === 'synced' ? 'dp-btn-primary' : ''}`}
                      onClick={() => void patchSettings({ mobileNavScope: 'synced' })}
                    >
                      Synced Across Devices
                    </button>
                    <button
                      type="button"
                      className={`dp-btn dp-btn-sm ${scope === 'device' ? 'dp-btn-primary' : ''}`}
                      onClick={() => {
                        void patchSettings({ mobileNavScope: 'device' });
                        if (!devicePrefs.mobilePrimaryTabs?.length) {
                          void patchDevicePrefs({
                            mobilePrimaryTabs: [...pinnedTabs],
                            mobileNavCustomLabels: { ...customLabels },
                            mobileNavConfig: { ...navCfg },
                          });
                        }
                      }}
                    >
                      This Device Only
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        writeTabs([...DEFAULT_MOBILE_PRIMARY_TABS], {});
                        writeNavCfg({ ...DEFAULT_MOBILE_NAV_CONFIG });
                        pushToast('Reset mobile bottom bar defaults');
                      }}
                    >
                      Reset Defaults
                    </button>
                  </div>
                </div>

                {/* Layout Controls: Rows, Icons/Row, Icon Size, Label Mode, More Button, Collapsible 2nd Row */}
                <div className="dp-row" style={{ gap: 10, flexWrap: 'wrap', fontSize: '0.82rem' }}>
                  <label className="dp-row" style={{ gap: 5 }}>
                    <span className="dp-muted">Rows:</span>
                    <select
                      aria-label="Mobile navigation rows"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={navCfg.rows}
                      onChange={(e) => writeNavCfg({ rows: Number(e.target.value) === 2 ? 2 : 1 })}
                    >
                      <option value={1}>1 Row</option>
                      <option value={2}>2 Rows (8–12 tabs)</option>
                    </select>
                  </label>
                  <label className="dp-row" style={{ gap: 5 }}>
                    <span className="dp-muted">Icons / Row:</span>
                    <select
                      aria-label="Mobile navigation icons per row"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={navCfg.iconsPerRow}
                      onChange={(e) => writeNavCfg({ iconsPerRow: Number(e.target.value) as 3 | 4 | 5 | 6 })}
                    >
                      <option value={3}>3 per row</option>
                      <option value={4}>4 per row</option>
                      <option value={5}>5 per row</option>
                      <option value={6}>6 per row</option>
                    </select>
                  </label>
                  <label className="dp-row" style={{ gap: 5 }}>
                    <span className="dp-muted">Icon Size:</span>
                    <select
                      aria-label="Mobile navigation icon size"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={navCfg.iconSize}
                      onChange={(e) => writeNavCfg({ iconSize: e.target.value as MobileNavLayoutConfig['iconSize'] })}
                    >
                      <option value="compact">Compact</option>
                      <option value="normal">Normal</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                  <label className="dp-row" style={{ gap: 5 }}>
                    <span className="dp-muted">Layout:</span>
                    <select
                      aria-label="Mobile navigation label mode"
                      className="dp-select"
                      style={{ width: 'auto' }}
                      value={navCfg.labelMode}
                      onChange={(e) => writeNavCfg({ labelMode: e.target.value as MobileNavLayoutConfig['labelMode'] })}
                    >
                      <option value="icon_and_label">Icon + Label</option>
                      <option value="icon_only">Icon Only (Compact)</option>
                    </select>
                  </label>
                  <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={navCfg.showMoreButton}
                      onChange={(e) => writeNavCfg({ showMoreButton: e.target.checked })}
                    />
                    <span>Show More Button</span>
                  </label>
                  {navCfg.rows === 2 && (
                    <label className="dp-row" style={{ gap: 5, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={navCfg.secondaryRowCollapsed}
                        onChange={(e) => writeNavCfg({ secondaryRowCollapsed: e.target.checked })}
                      />
                      <span>Start with 2nd Row Collapsed</span>
                    </label>
                  )}
                </div>

                {/* Live Multi-Row Mobile Bottom Bar Preview */}
                <div
                  aria-label="Live mobile bottom navigation preview"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${navCfg.iconsPerRow}, minmax(0, 1fr))`,
                    gap: 4,
                    padding: '8px 6px',
                    borderRadius: 12,
                    border: '1px solid var(--dp-border)',
                    background: 'var(--dp-surface-2)',
                    textAlign: 'center',
                    fontSize: '0.76rem',
                    fontWeight: 600,
                  }}
                >
                  {pinnedTabs.slice(0, effectiveMaxPinned).map((key, idx) => (
                    <div
                      key={key}
                      style={{
                        padding: '6px 4px',
                        borderRadius: 8,
                        background: idx === 0 ? 'color-mix(in oklch, var(--dp-accent) 16%, transparent)' : 'var(--dp-paper)',
                        color: idx === 0 ? 'var(--dp-accent)' : 'var(--dp-ink)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {labelFor(key)}
                    </div>
                  ))}
                  {navCfg.showMoreButton && (
                    <div
                      style={{
                        padding: '6px 4px',
                        borderRadius: 8,
                        border: '1px dashed var(--dp-border)',
                        color: 'var(--dp-muted)',
                      }}
                    >
                      More
                    </div>
                  )}
                </div>

                {/* Pinned Tab Rows (Reorder + Rename + Remove) */}
                <div className="dp-stack" style={{ gap: 6 }}>
                  {pinnedTabs.map((key, idx) => {
                    const defaultLabel = key.startsWith('custom:')
                      ? (settings.customTabs.find((x) => x.id === key.slice(7))?.name ?? 'Custom Tab')
                      : (MOBILE_NAV_LABEL_MAP[key] ?? key);
                    return (
                      <div
                        key={key}
                        draggable
                        onDragStart={() => setDragMobileIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragMobileIdx === null || dragMobileIdx === idx) return;
                          const next = [...pinnedTabs];
                          const [moved] = next.splice(dragMobileIdx, 1);
                          next.splice(idx, 0, moved);
                          setDragMobileIdx(null);
                          writeTabs(next);
                        }}
                        className="dp-between"
                        style={{
                          padding: '6px 8px',
                          borderRadius: 8,
                          border: '1px solid var(--dp-border)',
                          background: 'var(--dp-surface-2)',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div className="dp-row" style={{ gap: 8, flex: '1 1 220px' }}>
                          <span className="dp-pill">#{idx + 1}</span>
                          <strong style={{ fontSize: '0.82rem' }}>{defaultLabel}</strong>
                          {/* Prompt 2.2: the label is saved after a typing pause or when the field is left, never per keystroke. */}
                          <SafeInput
                            className="dp-input"
                            style={{ width: 130, padding: '4px 8px', fontSize: '0.8rem' }}
                            aria-label={`Custom label for ${defaultLabel}`}
                            placeholder="Short label…"
                            recordKey={`settings:mobileNavLabel.${scope}.${key}`}
                            externalValue={customLabels[key] ?? ''}
                            onCommit={(label) => {
                              const nextLabels = { ...customLabels };
                              if (label) nextLabels[key] = label;
                              else delete nextLabels[key];
                              writeTabs(pinnedTabs, nextLabels);
                            }}
                          />
                        </div>
                        <div className="dp-row" style={{ gap: 4 }}>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Move ${defaultLabel} left`}
                            disabled={idx === 0}
                            onClick={() => {
                              const next = [...pinnedTabs];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              writeTabs(next);
                            }}
                          >
                            ←
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-sm"
                            aria-label={`Move ${defaultLabel} right`}
                            disabled={idx === pinnedTabs.length - 1}
                            onClick={() => {
                              const next = [...pinnedTabs];
                              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                              writeTabs(next);
                            }}
                          >
                            →
                          </button>
                          <button
                            type="button"
                            className="dp-btn dp-btn-danger dp-btn-sm"
                            aria-label={`Remove ${defaultLabel} from mobile bar`}
                            disabled={pinnedTabs.length <= 2}
                            onClick={() => {
                              if (pinnedTabs.length <= 2) return;
                              writeTabs(pinnedTabs.filter((x) => x !== key));
                            }}
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Add Tab Bar (up to 12 pinned across 2 rows) */}
                <div className="dp-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <select
                    aria-label="Choose tab to add to mobile bottom bar"
                    className="dp-select"
                    style={{ width: 'auto', minWidth: 200 }}
                    value={effectiveAddKey}
                    onChange={(e) => setAddMobileTabKey(e.target.value)}
                  >
                    {availableChoices.map((choice) => (
                      <option key={choice.key} value={choice.key}>{choice.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    disabled={pinnedTabs.length >= effectiveMaxPinned || !effectiveAddKey}
                    onClick={() => {
                      if (!effectiveAddKey || pinnedTabs.length >= effectiveMaxPinned || pinnedTabs.includes(effectiveAddKey)) return;
                      writeTabs([...pinnedTabs, effectiveAddKey]);
                    }}
                  >
                    <Plus size={14} /> Add Tab ({pinnedTabs.length}/{effectiveMaxPinned})
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Phase 6: Creation Disclosure Mode & Schedule-Based Automatic Workspace Layouts (Sections 18.3 & 18.4) */}
          <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
            <h4>🧩 Creation Complexity Mode &amp; Schedule-Based Workspace Switching</h4>
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 10, fontSize: '0.84rem' }}>
              <label className="dp-row" style={{ gap: 6 }}>
                <span className="dp-muted">Creation Mode:</span>
                <select
                  className="dp-select"
                  style={{ width: 'auto' }}
                  value={settings.creationMode ?? 'standard'}
                  onChange={(e) => void patchSettings({ creationMode: e.target.value as 'simple' | 'standard' | 'advanced' })}
                >
                  <option value="simple">Simple (Minimal fields by default)</option>
                  <option value="standard">Standard (Expandable advanced options)</option>
                  <option value="advanced">Advanced (Show full fields immediately)</option>
                </select>
              </label>
              <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.autoWorkspaceScheduleEnabled)}
                  onChange={(e) => void patchSettings({ autoWorkspaceScheduleEnabled: e.target.checked, manualWorkspaceOverrideId: null })}
                />
                <span>Auto-switch Workspace by Time-of-Day Schedule</span>
              </label>
              {settings.manualWorkspaceOverrideId && (
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void patchSettings({ manualWorkspaceOverrideId: null })}>
                  Clear Manual Override
                </button>
              )}
            </div>
            <div className="dp-grid-2" style={{ gap: 8 }}>
              {(settings.workspaceSchedules ?? []).map((sch) => (
                <div key={sch.id} className="dp-card dp-between" style={{ padding: 10, gap: 8, borderInlineStart: `4px solid ${sch.color}` }}>
                  <div style={{ fontSize: '0.82rem' }}>
                    <strong>{sch.emoji} {sch.name}</strong>
                    <div className="dp-muted">
                      {sch.startTime}–{sch.endTime} · Workspace: {settings.workspaces.find((w) => w.id === sch.workspaceId)?.name ?? sch.workspaceId}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`dp-btn dp-btn-sm ${settings.manualWorkspaceOverrideId === sch.id ? 'dp-btn-primary' : ''}`}
                    onClick={() => {
                      void patchSettings({
                        activeWorkspaceId: sch.workspaceId,
                        manualWorkspaceOverrideId: sch.id,
                        ...(sch.clockDesign && settings.clockConfig ? { clockConfig: { ...settings.clockConfig, design: sch.clockDesign } } : {}),
                      });
                      pushToast(`Activated "${sch.name}" layout (manual override)`);
                    }}
                  >
                    Activate Now
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Hide Individual Extra Sidebar Items */}
          <details className="dp-details">
            <summary>Hide / Show Individual Utility Sidebar Links</summary>
            <div className="dp-row" style={{ marginTop: 10, gap: 8 }}>
              {(['all_in_one', 'history', 'spaces', 'rituals', 'insights', 'automations', 'guide'] as NavView[]).map((v) => {
                const hidden = settings.hiddenSidebarViews.includes(v);
                return (
                  <label key={v} className="dp-row" style={{ cursor: 'pointer', fontSize: '0.84rem' }}>
                    <input
                      type="checkbox"
                      checked={!hidden}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? settings.hiddenSidebarViews.filter((x) => x !== v)
                          : [...settings.hiddenSidebarViews, v];
                        void patchSettings({ hiddenSidebarViews: next });
                      }}
                    />
                    <span style={{ textTransform: 'capitalize' }}>{v.replace('_', ' ')}</span>
                  </label>
                );
              })}
            </div>
          </details>

          <div className="dp-card dp-stack">
            <h4>Curated Starter Presets &amp; Sample Data</h4>
            <div className="dp-row">
              {ONBOARDING_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={async () => {
                    await applyOnboardingPreset(p.id, { loadSamples: false, logicalToday });
                    pushToast(`Applied "${p.name}" preset`);
                  }}
                >
                  Apply {p.name}
                </button>
              ))}
              <button
                type="button"
                className="dp-btn dp-btn-danger dp-btn-sm"
                onClick={async () => {
                  const removed = await wipeSampleData();
                  pushToast(`Removed ${removed} sample records (your own data was untouched).`);
                }}
              >
                1-Click Wipe Sample Data
              </button>
            </div>
          </div>
        </div>
      )}

      {showDetailContent && tab === 'sync' && (
        <div className="dp-stack">
          <div className="dp-grid-3">
            {(
              [
                [
                  'docker-sync',
                  'Mode 1 — Docker Sync Server',
                  'Auto-sync phone & computer over LAN/Tailscale/HTTPS via /data SQLite + SSE live push + CORS-free recipe proxy.',
                ],
                [
                  'offline-phone',
                  'Mode 2 — Offline Phone PWA',
                  '100% standalone on-device IndexedDB + blobs with offline change queueing when no server is configured.',
                ],
                [
                  'offline-computer',
                  'Mode 3 — Offline Computer',
                  '100% standalone desktop operation with direct disk folder backup and 1-click JSON/ZIP export, no Docker required.',
                ],
              ] as Array<[OperatingMode, string, string]>
            ).map(([mode, title, desc]) => (
              <button
                key={mode}
                type="button"
                className="dp-card"
                style={{
                  textAlign: 'start',
                  cursor: 'pointer',
                  borderColor: settings.operatingMode === mode ? 'var(--dp-accent)' : undefined,
                  borderWidth: settings.operatingMode === mode ? 2 : 1,
                }}
                onClick={() => void patchSettings({ operatingMode: mode })}
              >
                <strong>{title}</strong>
                <p className="dp-muted" style={{ margin: '6px 0 0', fontSize: '0.82rem' }}>
                  {desc}
                </p>
              </button>
            ))}
          </div>

          <div className="dp-card dp-stack">
            <div className="dp-between">
              <h4>Sync Status &amp; LAN + Tailscale Failover</h4>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="dp-pill">
                  Status: {syncState.status}
                  {syncState.activeServerUrl ? ` (${syncState.activeServerUrl})` : ''} · Queued ops: {syncState.pendingCount}
                </span>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => openCategory(categoryForTab('connections'))}>
                  Manage All Connections
                </button>
              </div>
            </div>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              For the <strong>Android APK</strong> or <strong>Windows Desktop App</strong>, enter your Docker server&apos;s LAN IP below
              (e.g. <code>http://planner.example:3000</code>) and optionally its <strong>Tailscale URL</strong> (e.g. <code>http://100.x.y.z:3000</code>) as a fallback so it syncs seamlessly both at home and away!
            </p>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">
                Primary Server URL (Home Wi-Fi / LAN — leave blank only when opened in a browser served directly by Docker)
              </span>
              <input
                className="dp-input"
                placeholder="http://planner.example:3000"
                disabled={syncTesting || authBusy} inputMode="url" autoCapitalize="none" spellCheck={false}
                value={syncPrimaryDraft}
                onChange={(e) => setSyncPrimaryDraft(e.target.value)}
              />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted">
                Fallback / Tailscale Server URL (auto-used whenever you are away from home Wi-Fi)
              </span>
              <input
                className="dp-input"
                placeholder="http://100.x.y.z:3000 or https://remote.example"
                disabled={syncTesting || authBusy} inputMode="url" autoCapitalize="none" spellCheck={false}
                value={syncFallbackDraft}
                onChange={(e) => setSyncFallbackDraft(e.target.value)}
              />
            </label>
            <div className="dp-stack" style={{ gap: 8 }}>
              {syncExtraDrafts.map((endpoint, index) => (
                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }} key={index}>
                  <label className="dp-row">
                    <input type="checkbox" checked={endpoint.enabled} disabled={syncTesting || authBusy}
                      onChange={event => editSyncAlternate(index, { enabled: event.target.checked })} />
                    Enable fallback {index + 2}
                  </label>
                  <input className="dp-input" aria-label={`Fallback ${index + 2} address`}
                    placeholder="https://planner.example.com" type="text" inputMode="url" autoCapitalize="none"
                    spellCheck={false} value={endpoint.url} disabled={syncTesting || authBusy}
                    onChange={event => editSyncAlternate(index, { url: event.target.value })} />
                  <button type="button" className="dp-btn dp-btn-sm"
                    disabled={!endpoint.url.trim() || syncTesting || authBusy}
                    onClick={async () => {
                      if (syncLock.current) return;
                      syncLock.current = true;
                      setSyncTesting(true);
                      try {
                        const result = await testServerConnection(endpoint.url);
                        const expected = settings.signedInServerId ?? settings.lastSyncServerId;
                        setSyncTestOutput(expected && result.ok && result.serverId !== expected
                          ? 'That endpoint could not be verified for the saved Planaday server.'
                          : formatServerTestResult(result));
                      } finally {
                        syncLock.current = false;
                        setSyncTesting(false);
                      }
                    }}>Test fallback {index + 2}</button>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label={`Move fallback ${index + 2} earlier`}
                    disabled={index === 0 || syncTesting || authBusy} onClick={() => moveSyncAlternate(index, -1)}>↑</button>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label={`Move fallback ${index + 2} later`}
                    disabled={index === syncExtraDrafts.length - 1 || syncTesting || authBusy} onClick={() => moveSyncAlternate(index, 1)}>↓</button>
                  <button type="button" className="dp-btn dp-btn-sm" aria-label={`Remove fallback ${index + 2}`}
                    disabled={syncTesting || authBusy} onClick={() => setSyncExtraDrafts(current => current.filter((_, i) => i !== index))}>Remove</button>
                </div>
              ))}
              <button type="button" className="dp-btn dp-btn-sm" style={{ alignSelf: 'start' }} disabled={syncTesting || authBusy}
                onClick={() => setSyncExtraDrafts(current => [...current, { url: '', enabled: true }])}>Add another fallback</button>
            </div>
            <div className="dp-row">
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                disabled={syncTesting || authBusy}
                onClick={async () => {
                  if (syncLock.current) return;
                  syncLock.current = true; setSyncTesting(true); setSyncTestOutput('');
                  try {
                    const { patch, checks } = await prepareSyncAddressChange(settings, syncPrimaryDraft, syncFallbackDraft, { extra: syncExtraDrafts });
                    const savedAddressesChanged = patch.syncServerUrl !== settings.syncServerUrl ||
                      JSON.stringify(patch.syncFallbackUrl) !== JSON.stringify(settings.syncFallbackUrl) ||
                      JSON.stringify(patch.syncFallbackEndpoints ?? settings.syncFallbackEndpoints) !== JSON.stringify(settings.syncFallbackEndpoints);
                    if (settings.syncAuthToken && savedAddressesChanged && !await askToConfirm({
                      title: 'Approve these server addresses?',
                      message: 'Planaday will use your saved sign-in with these manually approved addresses. Only approve addresses you control. Prefer HTTPS, especially away from your trusted LAN.',
                      confirmLabel: 'Approve addresses',
                    })) return;
                    await patchSettings(patch);
                    setSyncTestOutput([...checks.map(formatServerTestResult), 'Addresses saved. Unavailable endpoints will be checked again before use.'].join('\n'));
                    if (patch.syncAuthToken === '' && settings.syncAuthToken) pushToast('Primary server changed. Pair this device again if required.');
                    if (checks.some(check => check.ok)) await triggerSyncNow();
                  } catch (err) { setSyncTestOutput(err instanceof Error ? err.message : 'Connection setup failed.'); }
                  finally { syncLock.current = false; setSyncTesting(false); }
                }}
              >
                {syncTesting ? 'Testing…' : 'Save & Test Connection'}
              </button>
              <button type="button" className="dp-btn" disabled={syncTesting || syncState.status === 'syncing'} onClick={() => void triggerSyncNow().catch(() => pushToast('Sync request failed.', { tone: 'warn' }))}>
                Sync Now
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={async () => {
                  const res = await compactOutbox();
                  pushToast(`Compacted queue: ${res.before} → ${res.after} ops (${res.removed} redundant removed)`);
                  await triggerSyncNow();
                }}
              >
                Compact Queue
              </button>
              {syncState.lastSyncAt && (
                <span className="dp-muted" style={{ fontSize: '0.82rem' }}>
                  Last synced: {new Date(syncState.lastSyncAt).toLocaleString()}
                  {typeof syncState.lastSyncDurationMs === 'number' ? ` (${syncState.lastSyncDurationMs}ms)` : ''}
                </span>
              )}
              {syncState.serverReachable && syncState.activeServerUrl && (
                <span className="dp-pill">Connected via {describeSyncAddress(syncState.activeServerUrl)} · {syncState.activeServerUrl}</span>
              )}
              {syncState.errorMessage && (
                <span style={{ color: 'var(--dp-danger)', fontSize: '0.82rem' }}>{syncState.errorMessage}</span>
              )}
            </div>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: '0.78rem' }}>
              <button type="button" className="dp-pill" title="Open Software Updates" aria-label={`Planaday version ${PLANADAY_RELEASE.version}. Open Software Updates`} onClick={() => openCategory(categoryForTab('updates'))} style={{ cursor: 'pointer' }}>
                {runtimeInfo.platform === 'capacitor-native' ? 'Android' : runtimeInfo.platform === 'electron-desktop' ? 'Windows' : 'Browser'} v{PLANADAY_RELEASE.version}
                {PLANADAY_RELEASE.revision ? ` · ${PLANADAY_RELEASE.revision.slice(0, 7)}` : ''} · Sync {PLANADAY_RELEASE.syncProtocolVersion} · Local schema {PLANADAY_RELEASE.indexedDbSchemaVersion}
              </button>
              {authStatus?.version && <span className="dp-pill">
                Server v{authStatus.version}{authStatus.revision ? ` · ${authStatus.revision.slice(0, 7)}` : ''}
                {authStatus.syncProtocolVersion === undefined ? '' : ` · Sync ${authStatus.syncProtocolVersion}`}
              </span>}
              <span className="dp-pill">Queue Size: {syncState.pendingCount} ops ({((syncState.queueBytesEstimate ?? 0) / 1024).toFixed(1)} KB)</span>
              {syncState.serverId && (
                <span className="dp-pill">Server ID: {syncState.serverId.slice(0, 12)} (Epoch {syncState.syncEpoch ?? 1})</span>
              )}
              {typeof syncState.lastSyncedOpsCount === 'number' && (
                <span className="dp-pill">Last Push: {syncState.lastSyncedOpsCount} op(s)</span>
              )}
              {(syncState.pendingBlobUploads ?? 0) > 0 && (
                <span className="dp-pill">Pending Blob Uploads: {syncState.pendingBlobUploads}</span>
              )}
              {(syncState.pendingBlobDownloads ?? 0) > 0 && (
                <span className="dp-pill">Pending Blob Downloads: {syncState.pendingBlobDownloads}</span>
              )}
              {(syncState.failedBlobTransfers ?? 0) > 0 && (
                <span className="dp-pill" style={{ borderColor: 'var(--dp-danger)', color: 'var(--dp-danger)' }}>
                  Failed Blob Transfers: {syncState.failedBlobTransfers}
                </span>
              )}
              {(syncState.compactedOpsTotal ?? 0) > 0 && (
                <span className="dp-pill highlight">Coalesced {syncState.compactedOpsTotal} duplicate ops</span>
              )}
            </div>
            {(syncState.blobReceipts?.length ?? 0) > 0 && (
              <details className="dp-details">
                <summary>Attachment Transfer Receipts ({syncState.blobReceipts?.length ?? 0} recent)</summary>
                <div className="dp-stack" style={{ marginTop: 8, gap: 4, fontSize: '0.76rem' }}>
                  {(syncState.blobReceipts ?? []).slice(0, 10).map((rc, idx) => (
                    <div key={`${rc.hash}-${idx}`} className="dp-between">
                      <code>{rc.direction.toUpperCase()} {rc.hash.slice(0, 14)}…</code>
                      <span style={{ color: rc.status === 'failed' ? 'var(--dp-danger)' : 'var(--dp-ok)' }}>
                        {rc.status}{rc.error ? ` — ${rc.error}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            {syncTestOutput && (
              <pre role="status" className="dp-card" style={{ margin: 0, padding: 10, whiteSpace: 'pre-wrap', fontSize: '0.8rem', background: 'var(--dp-surface-2)' }}>
                {syncTestOutput}
              </pre>
            )}
          </div>

          {/* v4.2.0 §3 Activity-Aware Intelligent Sync Policy & Constraints Dashboard */}
          {(() => {
            const sp = { ...DEFAULT_SYNC_POLICY, ...(settings.syncPolicy ?? {}) };
            const updatePolicy = (patch: Partial<typeof sp>) =>
              void patchSettings({ syncPolicy: { ...sp, ...patch } });
            return (
              <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h4>⚡ Intelligent Activity-Aware Sync Policy (True Offline-First)</h4>
                    <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
                      All edits save instantly to on-device IndexedDB first. Background sync waits until you pause interacting so typing and drawing never lag.
                    </p>
                  </div>
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="dp-pill" style={{ borderColor: 'var(--dp-ok)' }}>Local Save: Instant ✓</span>
                    <span className="dp-pill">Mode: {sp.mode}</span>
                    {syncState.nextAutoSyncAt && (
                      <span className="dp-pill highlight">
                        Next Auto-Sync: {new Date(syncState.nextAutoSyncAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                </div>

                {syncState.syncDeferredReason && (
                  <div className="dp-card" style={{ padding: '8px 10px', background: 'var(--dp-surface-2)', fontSize: '0.8rem' }}>
                    <strong>Sync Scheduler Status:</strong> {syncState.syncDeferredReason}
                  </div>
                )}

                <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {(
                    [
                      ['smart', 'Smart Inactivity (Recommended)'],
                      ['manual', 'Manual Sync Only'],
                      ['scheduled', 'Scheduled Interval'],
                      ['continuous', 'Continuous (Instant)'],
                      ['offline', 'Completely Offline'],
                    ] as Array<[SyncMode, string]>
                  ).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      type="button"
                      className={`dp-btn dp-btn-sm ${sp.mode === modeId ? 'dp-btn-primary' : ''}`}
                      onClick={() => updatePolicy({ mode: modeId })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="dp-grid-3" style={{ gap: 10, fontSize: '0.82rem' }}>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Inactivity wait before sync (sec)</span>
                    <CommitRange
                      min={3}
                      max={60}
                      value={sp.inactivityDelaySec}
                      onCommit={(next) => updatePolicy({ inactivityDelaySec: next || 10 })}
                    />
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Max postponement cap (sec)</span>
                    <CommitRange
                      min={30}
                      max={600}
                      step={15}
                      value={sp.maxDelaySec}
                      onCommit={(next) => updatePolicy({ maxDelaySec: next || 120 })}
                    />
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Scheduled interval (min)</span>
                    <CommitRange
                      min={5}
                      max={120}
                      step={5}
                      value={sp.scheduledIntervalMin}
                      onCommit={(next) => updatePolicy({ scheduledIntervalMin: next || 15 })}
                    />
                  </label>
                </div>

                <div className="dp-row" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.83rem' }}>
                  <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sp.wifiOnly}
                      onChange={(e) => updatePolicy({ wifiOnly: e.target.checked })}
                    />
                    <span>Wi-Fi Only (defer background sync on cellular)</span>
                  </label>
                  <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sp.chargingOnly}
                      onChange={(e) => updatePolicy({ chargingOnly: e.target.checked })}
                    />
                    <span>Charging Only (defer background sync on battery)</span>
                  </label>
                </div>

                <div className="dp-stack" style={{ gap: 4, fontSize: '0.8rem' }}>
                  <span className="dp-muted">
                    Selective Workspace Sync ({sp.selectiveWorkspaceIds.length === 0 ? 'All Workspaces Synced' : `${sp.selectiveWorkspaceIds.length} Selected`}):
                  </span>
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className={`dp-btn dp-btn-sm ${sp.selectiveWorkspaceIds.length === 0 ? 'dp-btn-primary' : ''}`}
                      onClick={() => updatePolicy({ selectiveWorkspaceIds: [] })}
                    >
                      All Workspaces
                    </button>
                    {settings.workspaces.map((ws) => {
                      const selected = sp.selectiveWorkspaceIds.includes(ws.id);
                      return (
                        <button
                          key={ws.id}
                          type="button"
                          className={`dp-btn dp-btn-sm ${selected ? 'dp-btn-primary' : ''}`}
                          onClick={() => {
                            const next = selected
                              ? sp.selectiveWorkspaceIds.filter((id) => id !== ws.id)
                              : [...sp.selectiveWorkspaceIds, ws.id];
                            updatePolicy({ selectiveWorkspaceIds: next });
                          }}
                        >
                          {ws.emoji} {ws.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* v4.2.0 §6 Optional Self-Hosted NVIDIA RTX 5050 GPU Acceleration & Privacy Controls */}
          {(() => {
            const gpu = { ...DEFAULT_GPU_CONFIG, ...(settings.gpuConfig ?? {}) };
            const updateGpu = (patch: Partial<typeof gpu>) =>
              void patchSettings({ gpuConfig: { ...gpu, ...patch } });
            const fetchGpu = async (path: string, method: 'GET' | 'POST' = 'GET') => {
              const base = await activeSyncBase();
              const headers: Record<string, string> = {};
              if (settings.syncAuthToken) headers.Authorization = `Bearer ${settings.syncAuthToken}`;
              const res = await fetch(`${base}${path}`, { method, headers, redirect: 'error' });
              return (await res.json()) as Record<string, unknown>;
            };
            return (
              <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
                <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <h4>🚀 Optional Self-Hosted GPU Acceleration (NVIDIA RTX 5050 / CUDA)</h4>
                    <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
                      Accelerates heavy handwriting OCR, document enhancement, and embeddings via <code>docker-compose.gpu.yml</code>. Routine typing &amp; local database work never touch the GPU. Always falls back gracefully to offline on-device execution.
                    </p>
                  </div>
                  <div className="dp-row" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      disabled={gpuBusy}
                      onClick={async () => {
                        setGpuBusy(true);
                        try {
                          const data = await fetchGpu('/api/gpu/status', 'GET');
                          setGpuStatus(data);
                          pushToast(data.available ? `GPU Ready: ${String(data.deviceName ?? 'CUDA')}` : 'GPU service offline — local fallback active');
                        } catch {
                          setGpuStatus({ available: false, reason: 'Sync server unreachable — using local device mode.' });
                        } finally {
                          setGpuBusy(false);
                        }
                      }}
                    >
                      Check GPU Status
                    </button>
                    <button
                      type="button"
                      className="dp-btn dp-btn-primary dp-btn-sm"
                      disabled={gpuBusy}
                      onClick={async () => {
                        setGpuBusy(true);
                        try {
                          const data = await fetchGpu('/api/gpu/benchmark', 'POST');
                          setGpuBenchmark(data);
                          pushToast(data.available === false ? 'GPU unavailable — benchmark skipped' : 'Completed CPU vs. GPU benchmark!');
                        } catch {
                          pushToast('Could not reach GPU benchmark endpoint', { tone: 'warn' });
                        } finally {
                          setGpuBusy(false);
                        }
                      }}
                    >
                      Run CPU vs. GPU Benchmark
                    </button>
                  </div>
                </div>

                <div className="dp-row" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.82rem' }}>
                  <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={gpu.enabled} onChange={(e) => updateGpu({ enabled: e.target.checked })} />
                    <strong>Enable Self-Hosted GPU Offloading</strong>
                  </label>
                  <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={gpu.privacyOptIn} onChange={(e) => updateGpu({ privacyOptIn: e.target.checked })} />
                    <span>Privacy Opt-In: allow sending scans/PDF pages to my self-hosted GPU container</span>
                  </label>
                  <label className="dp-row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input type="checkbox" checked={gpu.preferLocalFallback} onChange={(e) => updateGpu({ preferLocalFallback: e.target.checked })} />
                    <span>Auto-fallback to offline on-device OCR if GPU is offline</span>
                  </label>
                </div>

                <div className="dp-grid-2" style={{ gap: 10, fontSize: '0.82rem' }}>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">Preferred GPU OCR Model</span>
                    <select
                      className="dp-select"
                      value={gpu.preferredModel}
                      onChange={(e) => updateGpu({ preferredModel: e.target.value as typeof gpu.preferredModel })}
                    >
                      <option value="auto">Auto (PaddleOCR → VLM fallback)</option>
                      <option value="paddleocr">PaddleOCR (Fast printed + structured tables)</option>
                      <option value="vlm_handwriting">VLM Document / Messy Handwriting Mode</option>
                    </select>
                  </label>
                  <label className="dp-stack" style={{ gap: 4 }}>
                    <span className="dp-muted">VRAM Memory Cap (MB, recommended 6144 MB for 8GB RTX 5050)</span>
                    <CommitRange
                      min={2048}
                      max={8192}
                      step={512}
                      value={gpu.memoryLimitMb}
                      onCommit={(next) => updateGpu({ memoryLimitMb: next || 6144 })}
                    />
                  </label>
                </div>

                {gpuStatus && (
                  <div className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.8rem' }}>
                    {gpuStatus.available ? (
                      <span>
                        <strong>GPU service online</strong> · {String(gpuStatus.deviceName ?? 'Host')} · CUDA:{' '}
                        {gpuStatus.cudaAvailable ? `Available (${String(gpuStatus.cudaVersion ?? 'runtime detected')})` : 'CPU fallback'} · VRAM:{' '}
                        {String(gpuStatus.vramUsedMb ?? 0)} / {String(gpuStatus.vramTotalMb ?? 0)} MB · Active Jobs:{' '}
                        {String(gpuStatus.activeJobs ?? 0)}
                      </span>
                    ) : (
                      <span>
                        <strong>On-Device Mode:</strong> {String(gpuStatus.reason ?? 'GPU container not configured — on-device offline OCR active.')}
                      </span>
                    )}
                  </div>
                )}

                {gpuBenchmark && gpuBenchmark.available !== false && (
                  <div className="dp-card" style={{ padding: 10, background: 'var(--dp-surface-2)', fontSize: '0.8rem' }}>
                    <strong>Benchmark ({String(gpuBenchmark.deviceName ?? 'Host')}):</strong> CPU: {String(gpuBenchmark.cpuMs ?? '—')} ms
                    {gpuBenchmark.gpuMs != null ? ` · GPU: ${String(gpuBenchmark.gpuMs)} ms (${String(gpuBenchmark.speedupFactor ?? '—')}× speedup)` : ' · No completed CUDA measurement'}
                    {typeof gpuBenchmark.workload === 'string' && <div className="dp-muted">{gpuBenchmark.workload}</div>}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Server Authentication, Device Pairing & Token Revocation (PD-004 / PF-04) */}
          <div id="dp-settings-security" className="dp-card dp-stack" style={{ padding: 14 }}>
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h4>🔐 Server Authentication &amp; Device Pairing</h4>
                <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
                  Protect your self-hosted sync server with an owner passphrase, short-lived pairing codes, and per-device revocable tokens.
                </p>
              </div>
              <div className="dp-row" style={{ gap: 6 }}>
                <span className="dp-pill">
                  {authStatus
                    ? authStatus.authEnabled
                      ? authStatus.authenticated
                        ? `Authenticated (${authStatus.principal?.role ?? 'device'}) ✓`
                        : 'Auth Required — Sign In or Pair'
                      : 'Authentication disabled by server configuration'
                    : 'Server Offline / Standalone'}
                </span>
                <button type="button" className="dp-btn dp-btn-sm" onClick={() => void refreshAuthStatus()}>
                  Refresh Auth
                </button>
              </div>
            </div>

            <div className="dp-grid-2" style={{ gap: 10, fontSize: '0.82rem' }}>
              <div className="dp-card dp-stack" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
                <strong>{authStatus?.ownerInitialized ? 'Owner Sign-In' : 'Set up the server owner'}</strong>
                {!authStatus?.ownerInitialized && authStatus?.setupCodeRequired && (
                  <>
                    <label className="dp-stack">
                      Owner name
                      <input className="dp-input" value={setupOwnerName} maxLength={180} onChange={event => setSetupOwnerName(event.target.value)} />
                    </label>
                    <label className="dp-stack">
                      One-time setup code from the Docker container logs
                      <input className="dp-input" type="password" autoComplete="off" aria-label="Server setup code"
                        value={authSetupCode} onChange={event => setAuthSetupCode(event.target.value)} />
                    </label>
                  </>
                )}
                <input
                  className="dp-input"
                  placeholder="This device name (e.g., Pixel Phone, Home PC)"
                  value={authDeviceLabel}
                  onChange={(e) => setAuthDeviceLabel(e.target.value)}
                />
                <input
                  type="password"
                  className="dp-input"
                  autoComplete="current-password" aria-label="Owner passphrase"
                  placeholder="Owner passphrase (min 8 characters)"
                  value={authPassphrase}
                  onChange={(e) => setAuthPassphrase(e.target.value)}
                />
                <div className="dp-row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary dp-btn-sm"
                    disabled={authBusy || syncTesting || !authStatus || authPassphrase.length < 8 ||
                      (!authStatus.ownerInitialized && authStatus.setupCodeRequired === true && !authSetupCode.trim())}
                    onClick={async () => {
                      if (authLock.current || syncLock.current) return;
                      authLock.current = true; setAuthBusy(true);
                      try {
                        const endpoint = authStatus?.ownerInitialized ? '/api/auth/signin' : '/api/auth/setup';
                        // The passphrase request carries no token, so a stale or revoked token must not block it.
                        const base = await resolveSyncAuthenticationBase({ ...settings, syncAuthToken: '' });
                        const res = await fetch(`${base}${endpoint}`, {
                          method: 'POST',
                          redirect: 'error',
                          signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12000) : undefined,
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            passphrase: authPassphrase,
                            setupCode: authStatus?.ownerInitialized ? undefined : authSetupCode.trim(),
                            ownerName: authStatus?.ownerInitialized ? undefined : setupOwnerName.trim() || 'Owner',
                            deviceId: settings.deviceId,
                            deviceLabel: authDeviceLabel.trim() || 'Primary Device',
                          }),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.token) {
                          pushToast(data.error || 'Authentication failed', { tone: 'danger' });
                        } else {
                          if (authScope.current.base !== savedBase) throw new Error('Server changed during authentication.');
                          setAuthSetupCode('');
                          if ((await activateAccount(base, data.token)).reloading) return;
                          setAuthPassphrase('');
                          pushToast(authStatus?.ownerInitialized ? 'Signed in and saved device token!' : 'Server protection enabled & device paired!', { tone: 'ok' });
                          await refreshAuthStatus(data.token);
                          await triggerSyncNow();
                        }
                      } catch {
                        pushToast('Could not reach sync server for authentication.', { tone: 'warn' });
                      } finally {
                        authLock.current = false; setAuthBusy(false);
                      }
                    }}
                  >
                    {authStatus?.ownerInitialized ? 'Sign In This Device' : 'Enable Auth & Pair Owner'}
                  </button>
                  {settings.syncAuthToken && (
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm" disabled={authBusy || syncTesting}
                      onClick={async () => {
                        if (authLock.current || syncLock.current) return;
                        authLock.current = true; setAuthBusy(true);
                        try { await signOutAccount(); }
                        catch { pushToast('Could not sign out of this account.', { tone: 'warn' }); }
                        finally { authLock.current = false; setAuthBusy(false); }
                      }}
                    >
                      Sign Out{settings.signedInDisplayName ? ` of ${settings.signedInDisplayName}` : ''}
                    </button>
                  )}
                </div>
              </div>

              <div className="dp-card dp-stack" style={{ padding: 10, gap: 6, background: 'var(--dp-surface-2)' }}>
                <strong>Pair Additional Devices (10-Min Code)</strong>
                <div className="dp-row" style={{ gap: 6 }}>
                  <input
                    className="dp-input"
                    style={{ flex: 1, minWidth: 0 }}
                    aria-label="Pairing code" autoComplete="one-time-code"
                    placeholder="Enter pairing code from owner device…"
                    value={pairCodeInput}
                    onChange={(e) => setPairCodeInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    disabled={authBusy || syncTesting || !pairCodeInput.trim()}
                    onClick={async () => {
                      if (authLock.current || syncLock.current) return;
                      authLock.current = true; setAuthBusy(true);
                      try {
                        // Pairing sends a pairing code, not the token, so a stale or revoked token must not block it.
                        const base = await resolveSyncAuthenticationBase({ ...settings, syncAuthToken: '' });
                        const res = await fetch(`${base}/api/auth/pair`, {
                          method: 'POST',
                          redirect: 'error',
                          signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12000) : undefined,
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            code: pairCodeInput.trim(),
                            deviceId: settings.deviceId,
                            deviceLabel: authDeviceLabel.trim() || 'Paired Device',
                          }),
                        });
                        const data = await res.json();
                        if (!res.ok || !data.token) {
                          pushToast(data.error || 'Invalid or expired pairing code', { tone: 'danger' });
                        } else {
                          if (authScope.current.base !== savedBase) throw new Error('Server changed during authentication.');
                          if ((await activateAccount(base, data.token)).reloading) return;
                          setPairCodeInput('');
                          pushToast('Device paired successfully!', { tone: 'ok' });
                          await refreshAuthStatus(data.token);
                          await triggerSyncNow();
                        }
                      } catch {
                        pushToast('Failed to reach server for pairing.', { tone: 'warn' });
                      } finally {
                        authLock.current = false; setAuthBusy(false);
                      }
                    }}
                  >
                    Redeem Code
                  </button>
                </div>
                {authStatus?.authenticated && authStatus.principal?.role === 'owner' && (
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm" disabled={authBusy || syncTesting}
                      onClick={async () => {
                        if (authLock.current || syncLock.current) return;
                        authLock.current = true; setAuthBusy(true);
                        try {
                        const res = await fetch(`${await activeSyncBase()}/api/auth/pair-code`, {
                          method: 'POST',
                          redirect: 'error',
                          signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(12000) : undefined,
                          headers: {
                            'Content-Type': 'application/json',
                            ...(settings.syncAuthToken ? { Authorization: `Bearer ${settings.syncAuthToken}` } : {}),
                          },
                          body: JSON.stringify({ label: 'Paired Device', role: 'owner', ttlMinutes: 10 }),
                        });
                        const data = await res.json();
                        if (res.ok && data.code) {
                          setGeneratedPairCode({ code: data.code, expiresAt: data.expiresAt });
                          pushToast('Pairing code generated. Share it only with a trusted device.');
                        } else {
                          pushToast(data.error || 'Could not generate pairing code', { tone: 'warn' });
                        }
                        } catch { pushToast('Server authorization action failed.', { tone: 'warn' }); } finally { authLock.current = false; setAuthBusy(false); }
                      }}
                    >
                      Generate Pairing Code
                    </button>
                    {generatedPairCode && (
                      <span className="dp-pill highlight">
                        Code: <strong>{generatedPairCode.code}</strong> (expires {new Date(generatedPairCode.expiresAt).toLocaleTimeString()})
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {(settings.syncAuthToken || rotationPending || settings.legacySignInMayBeExposed) && (
              <div className="dp-stack">
                <strong>Replace this device’s sign-in</strong>
                {settings.legacySignInMayBeExposed && <p className="dp-muted">An older backup may contain a usable copy of this sign-in. Replacing it makes that copy unusable. Review and revoke any other unused authorizations in Authorized Devices.</p>}
                <p className="dp-muted">Use your saved HTTPS server address. Your account, planner data, and other devices stay connected. If the update is interrupted, select Resume replacement to continue.</p>
                <button type="button" className="dp-btn dp-btn-sm" disabled={authBusy || syncTesting}
                  onClick={() => void replaceDeviceSignIn()}>{rotationPending ? 'Resume replacement' : 'Replace sign-in'}</button>
                {rotationMessage && <p role="status">{rotationMessage}</p>}
              </div>
            )}

            {deviceList && deviceList.savedBase === savedBase && deviceList.authToken === settings.syncAuthToken &&
              deviceList.ownerTokenId === authStatus?.principal?.tokenId && deviceList.devices.length > 0 && (
              <AuthorizedDevices key={deviceList.ownerTokenId} devices={deviceList.devices}
                currentTokenId={deviceList.ownerTokenId} canRemove={deviceList.canRemove} canRename={deviceList.canRename}
                busy={authBusy || syncTesting} onAction={changeDevice} />
            )}
          </div>

          {/* Live Storage & Backup Architecture Dashboard (Local Device vs Docker + TrueNAS) */}
          <div className="dp-card dp-stack" style={{ padding: 14 }}>
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h4>Where Your Data Is Stored &amp; Server SQLite Backups</h4>
                <p className="dp-muted" style={{ margin: '2px 0 0', fontSize: '0.8rem' }}>
                  Local edits save first to your device&apos;s IndexedDB, then sync to your self-hosted Docker SQLite + TrueNAS blob mount.
                </p>
              </div>
              <div className="dp-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  onClick={() => void fetchServerStorageInfo().then(setServerStorage)}
                >
                  Refresh Info
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  disabled={backupBusy || !serverStorage}
                  onClick={async () => {
                    if (backupLock.current) return;
                    backupLock.current = true; setBackupBusy(true);
                    try {
                    const res = await triggerServerSqliteBackup();
                    if (res.ok) {
                      pushToast(`Backed up SQLite snapshot (${((res.sizeBytes ?? 0) / 1024).toFixed(1)} KB) to TrueNAS blobs/db-backups!`);
                      void fetchServerStorageInfo().then(setServerStorage);
                    } else {
                      pushToast(res.error || 'Backup failed', { tone: 'warn' });
                    }
                    } catch { pushToast('Server backup failed.', { tone: 'warn' }); } finally { backupLock.current = false; setBackupBusy(false); }
                  }}
                >
                  {backupBusy ? 'Backing up…' : 'Backup SQLite to TrueNAS Now'}
                </button>
              </div>
            </div>

            <div className="dp-grid-2" style={{ gap: 10, fontSize: '0.82rem' }}>
              <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
                <strong>📱 This Device (Offline-First IndexedDB)</strong>
                <span className="dp-muted">Records use IndexedDB. Release history and some preferences use localStorage.</span>
                {storageHealth && (
                  <span className="dp-muted">
                    Persistent: {storageHealth.persisted ? 'Granted ✓' : 'Best-Effort'} · Used:{' '}
                    {(storageHealth.usageBytes / (1024 * 1024)).toFixed(2)} MB
                    {storageHealth.quotaBytes > 0 ? ` / ${(storageHealth.quotaBytes / (1024 * 1024)).toFixed(0)} MB` : ''}
                  </span>
                )}
                <span className="dp-muted">Survives app crashes, restarts &amp; offline travel.</span>
              </div>

              <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)' }}>
                <strong>🗄️ Server (Docker Volume + TrueNAS Blobs)</strong>
                {serverStorage ? (
                  <>
                    {serverStorage.version && <span className="dp-muted">
                      Server v{serverStorage.version}{serverStorage.revision ? ` · ${serverStorage.revision.slice(0, 7)}` : ''}
                    </span>}
                    <span className="dp-muted">
                      SQLite: <code>{serverStorage.sqlitePath}</code> ({(serverStorage.sqliteSizeBytes / 1024).toFixed(1)} KB · {serverStorage.recordCount} records)
                    </span>
                    <span className="dp-muted">
                      Blobs (TrueNAS): <code>{serverStorage.blobsDir}</code> ({serverStorage.blobCount} files · {(serverStorage.blobTotalBytes / (1024 * 1024)).toFixed(2)} MB)
                    </span>
                    <span className="dp-muted">
                      Connected Live Devices (SSE): <strong>{serverStorage.sseClientCount}</strong> · Auto-backups saved: <strong>{serverStorage.backups.length}</strong>
                    </span>
                  </>
                ) : (
                  <span className="dp-muted">Connect your Docker server above to inspect live SQLite &amp; TrueNAS backup paths.</span>
                )}
              </div>
            </div>
          </div>

          <div id="dp-settings-diagnostics" className="dp-stack">
            <StorageDiagnosticsPanel serverStorage={serverStorage} />
            <AlarmRecoveryPanel />
            <RecordRepairPanel />
          </div>

          {openConflicts.length > 0 && (
            <div className="dp-card dp-stack" style={{ borderColor: 'var(--dp-warn)' }}>
              <h4>Sync Conflicts ({openConflicts.length}) — Side-by-Side Merge</h4>
              {openConflicts.map((c) => (
                <div key={c.id} className="dp-stack" style={{ padding: 12, background: 'var(--dp-surface-2)', borderRadius: 8 }}>
                  <strong>{conflictText(c.localRecord?.title) || conflictText(c.remoteRecord?.title) || 'Untitled item'}</strong>
                  <div className="dp-grid-2">
                    <div>
                      <div className="dp-pill">This Device ({conflictText(c.localRecord?.updatedAt).slice(0, 19) || 'unknown time'})</div>
                      <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.8rem' }}>
                        {conflictPayloadPreview(c.localRecord)}
                      </pre>
                    </div>
                    <div>
                      <div className="dp-pill">Other Device ({conflictText(c.remoteRecord?.updatedAt).slice(0, 19) || 'unknown time'})</div>
                      <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.8rem' }}>
                        {conflictPayloadPreview(c.remoteRecord)}
                      </pre>
                    </div>
                  </div>
                  <div className="dp-row">
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void resolveConflict(c.id, 'keep-local')}>
                      Keep This Device
                    </button>
                    <button type="button" className="dp-btn dp-btn-sm" onClick={() => void resolveConflict(c.id, 'keep-remote')}>
                      Keep Other Device
                    </button>
                    <button type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => void resolveConflict(c.id, 'keep-both')}>
                      Keep Both (Save Conflict Copy)
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showDetailContent && tab === 'schedule' && (
        <div className="dp-grid-2">
          <div className="dp-card dp-stack">
            <h4>Logical Day Boundary (Night Owl Rollover)</h4>
            <p className="dp-muted" style={{ fontSize: '0.84rem', margin: 0 }}>
              Current logical Today: <strong>{logicalToday}</strong>. Recomputes live on timer tick &amp; tab focus.
            </p>
            {/* The Settings Center already renders the registered controls above this panel. */}
            {!embedded && <>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span>Rollover Hour</span>
                <select className="dp-select" value={settings.dayBoundaryHour} onChange={(e) => void patchSettings({ dayBoundaryHour: Number(e.target.value) })}>
                  <option value={0}>Midnight (00:00)</option>
                  <option value={1}>1:00 AM</option>
                  <option value={2}>2:00 AM</option>
                  <option value={3}>3:00 AM (Night Owl)</option>
                  <option value={4}>4:00 AM (Night Owl)</option>
                  <option value={5}>5:00 AM</option>
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span>Daily Capacity Warning Threshold (hours)</span>
                <CommitRange  min={3} max={14} value={settings.dailyCapacityHours} onCommit={(next) => void patchSettings({ dailyCapacityHours: next })} />
              </label>
            </>}
            <label className="dp-stack" style={{ gap: 4 }}>
              <span>Daily Notes mode</span>
              <select className="dp-select" value={settings.dailyNotesMode ?? 'both'} onChange={(event) => {
                void patchSettings({ dailyNotesMode: event.target.value as DailyNotesMode })
                  .catch(() => pushToast('Could not save the Daily Notes mode.', { tone: 'warn' }));
              }}>
                {DAILY_NOTES_MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>

          <div className="dp-card dp-stack">
            <h4>Calendar &amp; Locale Formatting</h4>
            {/* The Settings Center already renders the registered controls above this panel. */}
            {!embedded && <>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span>Week Starts On</span>
                <select className="dp-select" value={settings.weekStartsOn} onChange={(e) => void patchSettings({ weekStartsOn: Number(e.target.value) as 0 | 1 })}>
                  <option value={1}>Monday</option>
                  <option value={0}>Sunday</option>
                </select>
              </label>
              <label className="dp-stack" style={{ gap: 4 }}>
                <span>Time Display</span>
                <select className="dp-select" value={settings.timeFormat} onChange={(e) => void patchSettings({ timeFormat: e.target.value as '12h' | '24h' })}>
                  <option value="12h">12-Hour (AM/PM)</option>
                  <option value="24h">24-Hour</option>
                </select>
              </label>
            </>}
            <label className="dp-stack" style={{ gap: 4 }}>
              <span>Locale (MM/DD vs DD/MM)</span>
              <select className="dp-select" value={settings.locale} onChange={(e) => void patchSettings({ locale: e.target.value })}>
                <option value="en-US">English (US — MM/DD/YYYY)</option>
                <option value="en-GB">English (UK — DD/MM/YYYY)</option>
                <option value="de-DE">Deutsch (DD.MM.YYYY)</option>
                <option value="fr-FR">Français (DD/MM/YYYY)</option>
                <option value="ja-JP">日本語 (YYYY/MM/DD)</option>
                <option value="ar-EG">العربية (RTL)</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span>Default Currency (Finance, Bills &amp; Receipts)</span>
              <select
                className="dp-select"
                value={settings.defaultCurrency || 'USD'}
                onChange={(e) => void patchSettings({ defaultCurrency: e.target.value })}
              >
                <option value="USD">USD ($) — US Dollar</option>
                <option value="EUR">EUR (€) — Euro</option>
                <option value="GBP">GBP (£) — British Pound</option>
                <option value="CAD">CAD ($) — Canadian Dollar</option>
                <option value="AUD">AUD ($) — Australian Dollar</option>
                <option value="JPY">JPY (¥) — Japanese Yen</option>
                <option value="CHF">CHF — Swiss Franc</option>
                <option value="MXN">MXN ($) — Mexican Peso</option>
                <option value="INR">INR (₹) — Indian Rupee</option>
              </select>
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span>Default Time Zone (Calendar &amp; Clock)</span>
              <select
                className="dp-select"
                value={settings.defaultTimeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles'}
                onChange={(e) => void patchSettings({ defaultTimeZone: e.target.value })}
              >
                {Array.from(
                  new Set([
                    settings.defaultTimeZone,
                    Intl.DateTimeFormat().resolvedOptions().timeZone,
                    'America/Los_Angeles',
                    'America/Denver',
                    'America/Chicago',
                    'America/New_York',
                    'America/Anchorage',
                    'Pacific/Honolulu',
                    'Europe/London',
                    'Europe/Berlin',
                    'Europe/Paris',
                    'Asia/Tokyo',
                    'Australia/Sydney',
                    'UTC',
                  ].filter(Boolean))
                ).map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {showDetailContent && tab === 'export' && (
        <div className="dp-stack">
          <div className="dp-card dp-stack">
            <h4>Portable Export Center (Works Across All 3 Operating Modes)</h4>
            {localBackupBusy && <p role="status" className="dp-muted">Working on backup…</p>}
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.86rem' }}>
              Export or restore your entire database—including records, revisions, time logs, pending offline sync changes, stopwatches, alarms/timers, music history/ratings/smart playlists, and binary blobs.
            </p>
            {exportSummary && (
              <div className="dp-card dp-stack" style={{ padding: 10, gap: 4, background: 'var(--dp-surface-2)', fontSize: '0.82rem' }}>
                <strong>What this backup will include</strong>
                <span>
                  {exportSummary.records} record(s) · {exportSummary.revisions} revision(s) · {exportSummary.timeLedger} time entries ·{' '}
                  {exportSummary.blobs} attachment blob(s) ({formatByteSize(exportSummary.blobBytes)}) ·{' '}
                  <strong>{exportSummary.pendingOutboxOps}</strong> pending offline sync op(s)
                </span>
                <span>
                  Native state: {exportSummary.stopwatches} stopwatch(es), {exportSummary.activeTimers} active/paused timer(s), {exportSummary.alarms} alarm(s)
                  {exportSummary.customSoundBlobs ? ` (${exportSummary.customSoundBlobs} custom sound blob(s))` : ''} ·{' '}
                  Music: {exportSummary.musicEvents} listen(s), {exportSummary.musicRatings} rating(s), {exportSummary.musicSmartPlaylists} smart playlist(s)
                </span>
                <span className="dp-muted">
                  Excluded by design: credentials/tokens/device keys, OS handles/monotonic clocks, and{' '}
                  {exportSummary.excludedOfflineDownloads > 0
                    ? `${exportSummary.excludedOfflineDownloads} offline music audio download(s) (${formatByteSize(exportSummary.excludedOfflineDownloadBytes)})`
                    : 'offline music audio downloads & regenerable caches'}{' '}
                  (re-downloaded from your music server to keep backups portable).
                </span>
              </div>
            )}
            <div className="dp-row">
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                disabled={localBackupBusy}
                onClick={() => void runLocalBackup(async () => {
                  const zip = await exportFullZipBackup();
                  triggerBrowserDownload(zip, `planaday-full-backup-${logicalToday}.zip`, 'application/zip');
                  await patchDevicePrefs({ lastLocalBackupAt: new Date().toISOString(), lastLocalBackupFormat: 'zip' });
                  pushToast('Downloaded full ZIP backup (records + blobs).');
                })}
              >
                1-Click Full ZIP Backup (with Blobs)
              </button>
              <button
                type="button"
                className="dp-btn"
                disabled={localBackupBusy}
                onClick={() => void runLocalBackup(async () => {
                  const json = await exportFullJsonBackup();
                  triggerBrowserDownload(json, `planaday-backup-${logicalToday}.json`, 'application/json');
                  await patchDevicePrefs({ lastLocalBackupAt: new Date().toISOString(), lastLocalBackupFormat: 'json' });
                  pushToast('Downloaded JSON backup.');
                })}
              >
                1-Click JSON Export
              </button>
              <button
                type="button"
                className="dp-btn"
                disabled={localBackupBusy}
                onClick={() => void runLocalBackup(async () => {
                  try {
                    const res = await saveDirectToDiskFolder();
                    await patchDevicePrefs({ lastLocalBackupAt: new Date().toISOString(), lastLocalBackupFormat: 'folder' });
                    pushToast(`Saved ${res.filename} (${res.method})`);
                  } catch (err) {
                    if (err instanceof DOMException && err.name === 'AbortError') pushToast('Folder selection canceled');
                    else throw err;
                  }
                })}
              >
                Direct Disk Folder Backup (Desktop)
              </button>
              <button type="button" className="dp-btn" disabled={localBackupBusy} onClick={() => importPreferencesRef.current?.click()}>
                Restore appearance and planner preferences
              </button>
              <input ref={importPreferencesRef} type="file" accept=".json,.zip" hidden onChange={e => {
                const file = e.target.files?.[0];
                if (file) void runLocalBackup(() => handleBackupImport(file, true));
                e.target.value = '';
              }} />
            </div>
          </div>

          <RestorePanel disabled={localBackupBusy} />

          <div className="dp-card dp-stack">
            <h4>Storage Identity &amp; Diagnostics</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Inspect your local storage origin, schema version, record and outbox counts, backup timestamps, and configured remote sync server (read-only).
            </p>
            <div>
              <button type="button" className="dp-btn" onClick={() => openCategory(categoryForTab('sync'))}>
                Open Storage Diagnostics (3-Mode Sync &amp; Storage)
              </button>
            </div>
          </div>

          <div className="dp-card dp-stack">
            <h4>Print-to-Paper</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              Print any Today, Week, Month, Recipe Card, or Packing List with ink-friendly margins and zero clipped UI chrome.
            </p>
            <div>
              <button type="button" className="dp-btn" onClick={() => window.print()}>
                Print Current View / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {showDetailContent && tab === 'plan' && (
        <div className="dp-stack">
          <div className="dp-card dp-stack" style={{ padding: 16 }}>
            <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h4 style={{ margin: 0 }}>
                  Current Edition: {getEffectivePlanTier(settings) === 'pro' ? 'Planaday Pro' : 'Planaday Free'}
                </h4>
                <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.84rem' }}>
                  Distribution: <strong>{getBuildDistributionChannel() === 'play_store' ? 'Google Play Store' : 'Self-Hosted'}</strong>
                  {settings.entitlement?.source ? ` · Source: ${settings.entitlement.source}` : ''}
                  {settings.entitlement?.ownerSubject ? ` · Licensed to: ${settings.entitlement.ownerSubject}` : ''}
                </p>
              </div>
              <span className={`dp-pill ${getEffectivePlanTier(settings) === 'pro' ? 'highlight' : ''}`}>
                {getEffectivePlanTier(settings) === 'pro' ? '✓ Pro Active' : 'Free Edition'}
              </span>
            </div>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              <strong>Your Data Is Never Held Hostage:</strong> Interface Mode (Simple vs. Advanced) is independent of your plan. Even if a Pro subscription or upgrade is not active, you ALWAYS retain full read access and 1-click JSON/ZIP/CSV/Markdown export of all your existing records.
            </p>
          </div>

          <div className="dp-grid-2" style={{ gap: 12 }}>
            <div className="dp-card dp-stack" style={{ padding: 14 }}>
              <h4 style={{ margin: 0 }}>Planaday Free (Always Useful Offline)</h4>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.84rem', lineHeight: 1.6 }}>
                {FREE_EDITION_FEATURES.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="dp-card dp-stack" style={{ padding: 14 }}>
              <h4 style={{ margin: 0 }}>Planaday Pro</h4>
              <ul style={{ margin: 0, paddingInlineStart: 18, fontSize: '0.83rem', lineHeight: 1.55 }}>
                {PRO_FEATURE_CATALOG.map((item) => (
                  <li key={item.key}>
                    <strong>{item.label}:</strong> {item.description}
                  </li>
                ))}
              </ul>
              <div className="dp-muted" style={{ fontSize: '0.78rem' }}>
                Pricing Model Status: {PLANADAY_PRICING_DRAFT.note}
              </div>
              <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary dp-btn-sm"
                  disabled={billingBusy}
                  onClick={async () => {
                    setBillingBusy(true);
                    try {
                      const res = await purchasePlayProLifetime();
                      if (res.ok && res.entitlement) {
                        await patchSettings({ entitlement: res.entitlement });
                        pushToast('Planaday Pro Lifetime unlocked!', { tone: 'ok' });
                      } else {
                        pushToast(res.error || 'Google Play Billing unavailable in this build.', { tone: 'warn' });
                      }
                    } finally {
                      setBillingBusy(false);
                    }
                  }}
                >
                  {isPlayBillingAvailable() ? 'Upgrade to Pro (Google Play)' : 'Upgrade via Google Play (Android Store Build)'}
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-sm"
                  disabled={billingBusy}
                  onClick={async () => {
                    setBillingBusy(true);
                    try {
                      const res = await restorePlayPurchases();
                      if (res.restored && res.entitlement) {
                        await patchSettings({ entitlement: res.entitlement });
                        pushToast('Restored Planaday Pro purchase!', { tone: 'ok' });
                      } else {
                        if (res.entitlement && settings.entitlement?.source === 'play_billing') {
                          await patchSettings({ entitlement: res.entitlement });
                        }
                        pushToast(res.error || 'No purchases to restore.', { tone: 'info' });
                      }
                    } finally {
                      setBillingBusy(false);
                    }
                  }}
                >
                  Restore Purchases
                </button>
              </div>
            </div>
          </div>

          {/* Secure Cryptographic Founder / Owner License & Self-Hosted Owner Verification */}
          <div className="dp-card dp-stack" style={{ padding: 14, gap: 10 }}>
            <h4 style={{ margin: 0 }}>Founder / Owner Entitlement (Cryptographically Verified)</h4>
            <p className="dp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              No hardcoded passwords or client-side bypass switches. Verify your owner entitlement either via an Ed25519 signed license certificate (generated offline with <code>scripts/sign-owner-license.mjs</code>) or by authenticating against your own self-hosted Planaday Docker server as Owner.
            </p>
            <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input
                className="dp-input"
                style={{ flex: 1, minWidth: 220 }}
                aria-label="Signed Ed25519 Owner License Certificate"
                placeholder="pldlic1.<payload>.<signature>"
                value={ownerLicenseInput}
                onChange={(e) => setOwnerLicenseInput(e.target.value)}
              />
              <button
                type="button"
                className="dp-btn dp-btn-primary dp-btn-sm"
                onClick={async () => {
                  const res = await verifySignedOwnerLicense(ownerLicenseInput);
                  if (res.valid && res.payload) {
                    await patchSettings({
                      entitlement: {
                        tier: 'pro',
                        source: 'signed_owner_license',
                        distributionChannel: getBuildDistributionChannel(),
                        ownerSubject: res.payload.sub,
                        ownerLabel: res.payload.sub,
                        verifiedAt: new Date().toISOString(),
                        expiresAt: res.payload.expiresAt ?? null,
                      },
                    });
                    setLicenseStatusMsg(`Verified Ed25519 Owner License for ${res.payload.sub}.`);
                    setOwnerLicenseInput('');
                    pushToast(`Activated Founder/Owner Pro license (${res.payload.sub})`, { tone: 'ok' });
                  } else {
                    setLicenseStatusMsg(res.error || 'License verification failed.');
                    pushToast(res.error || 'Invalid owner license certificate.', { tone: 'warn' });
                  }
                }}
              >
                Verify &amp; Activate Certificate
              </button>
              <button
                type="button"
                className="dp-btn dp-btn-sm"
                onClick={async () => {
                  const headers: Record<string, string> = {};
                  if (settings.syncAuthToken?.trim()) headers.Authorization = `Bearer ${settings.syncAuthToken.trim()}`;
                  try {
                    // Independent Prompt 1.10 review: verified address only; the request carries the sign-in token.
                    const base = await resolveSyncAuthenticationBase(settings);
                    const res = await fetch(`${base}/api/auth/status`, { headers, redirect: 'error', credentials: 'omit' });
                    const data = (await res.json()) as { ok?: boolean; ownerEntitlement?: boolean; principal?: { displayName?: string } };
                    if (res.ok && data.ok && data.ownerEntitlement) {
                      await patchSettings({
                        entitlement: {
                          tier: 'pro',
                          source: 'self_hosted_owner',
                          distributionChannel: getBuildDistributionChannel(),
                          ownerSubject: data.principal?.displayName || 'Self-Hosted Owner',
                          ownerLabel: data.principal?.displayName || 'Self-Hosted Owner',
                          verifiedAt: new Date().toISOString(),
                          expiresAt: null,
                        },
                      });
                      setLicenseStatusMsg('Verified self-hosted Docker server owner account.');
                      pushToast('Verified Self-Hosted Owner Pro entitlement!', { tone: 'ok' });
                    } else {
                      setLicenseStatusMsg('Server did not confirm an authenticated Owner token. Sign in as Owner in 3-Mode Sync first.');
                      pushToast('Sign in as Owner in 3-Mode Sync first.', { tone: 'warn' });
                    }
                  } catch {
                    setLicenseStatusMsg('Could not reach your self-hosted sync server.');
                  }
                }}
              >
                Verify Self-Hosted Docker Owner
              </button>
            </div>
            {licenseStatusMsg && (
              <div className="dp-muted" role="status" style={{ fontSize: '0.82rem' }}>
                {licenseStatusMsg}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
